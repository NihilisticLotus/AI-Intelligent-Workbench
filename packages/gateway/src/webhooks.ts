import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { API_BASE, DeliveryReceipt, ErrorCode, type Webhook, type WebhookInput } from '@aic/protocol';
import type { Db } from './db';
import type { MonitorService } from './monitor';
import type { SecretService } from './secrets';
import { getRole } from './roles';
import { hidePaths, redactorFor } from './long-memory';
import { deliveryKey, deliveryLabel } from './webhook-identifiers';
import { wrapProvenance } from './security/provenance';
import { AppError, Errors, newId } from './util';

interface HookRow { id:string; project_id:string; role_id:string|null; name:string; merge_builds:number; enabled:number; revision:number; retired:number; secret_id:string }
const hash = (bytes:Buffer|string) => createHash('sha256').update(bytes).digest('hex');
const equals = (left:string,right:string) => timingSafeEqual(Buffer.from(hash(left),'hex'),Buffer.from(hash(right),'hex'));
const fields = 'id,display_id AS deliveryId,hook_id AS hookId,at,status';
const states:Readonly<Record<string,string>> = Object.freeze({queued:'排队中',running:'构建中',success:'构建成功',failed:'构建失败',cancelled:'已取消'});
export const hookBodyLimit = 64 * 1024;

export class Webhooks {
  constructor(private db:Db, private secrets:SecretService, private monitor:MonitorService, private port:()=>number,
    private changed:(projectId:string,hookId:string,groupId:string,notify:boolean)=>void, private now=Date.now) {}

  private row(id:string) {
    const row=this.db.get<HookRow>('SELECT * FROM webhooks WHERE id=?',id);
    if (!row) throw Errors.notFound('外部通知地址已失效');
    return row;
  }
  private view(row:HookRow):Webhook {
    return {id:row.id,projectId:row.project_id,roleId:row.role_id,name:row.name,
      retired:!!row.retired,mergeBuilds:!!row.merge_builds,enabled:!!row.enabled,revision:row.revision,
      url:'http://127.0.0.1:'+this.port()+API_BASE+'/hooks/'+row.id};
  }
  list(projectId:string) {
    return this.db.all<HookRow>('SELECT * FROM webhooks WHERE project_id=? ORDER BY rowid DESC',projectId).map(r=>this.view(r));
  }
  async create(input:WebhookInput) {
    const secret=randomBytes(32).toString('base64url');
    const persist=await this.secrets.prepare(secret);
    return this.db.tx(()=>{
      if (!this.db.get('SELECT id FROM projects WHERE id=?',input.projectId)) throw Errors.notFound('项目已移除');
      if (input.roleId) getRole(this.db,input.roleId);
      const id=newId('hook');
      this.db.run('INSERT INTO webhooks(id,project_id,role_id,name,merge_builds,secret_id) VALUES(?,?,?,?,?,?)',
        id,input.projectId,input.roleId,input.name,Number(input.mergeBuilds),persist().id);
      return {hook:this.view(this.row(id)),secret};
    });
  }
  private revision(id:string,revision:number) {
    const row=this.row(id);
    if (row.retired) throw Errors.notFound('所属岗位已移除，原地址已失效');
    if (revision!==row.revision) throw Errors.conflict('钩子已变化，请刷新后重试');
    return row;
  }
  async rotate(id:string,revision:number) {
    this.revision(id,revision);
    const secret=randomBytes(32).toString('base64url');
    const persist=await this.secrets.prepare(secret);
    return this.db.tx(()=>{
      const row=this.revision(id,revision);
      this.db.run('UPDATE webhooks SET secret_id=?,revision=revision+1 WHERE id=?',persist().id,id);
      this.secrets.delete(row.secret_id);
      return {hook:this.view(this.row(id)),secret};
    });
  }
  enable(id:string,revision:number,enabled:boolean) {
    this.revision(id,revision);
    this.db.run('UPDATE webhooks SET enabled=?,revision=revision+1 WHERE id=?',Number(enabled),id);
    return this.view(this.row(id));
  }
  private active(id:string) {
    const row=this.row(id);
    if (!row.enabled || (row.role_id && !getRole(this.db,row.role_id).enabled)) throw Errors.notFound('外部通知地址已停用');
    return row;
  }
  private limit(id:string) {
    const at=this.now();
    this.db.tx(()=>{
      this.db.run('DELETE FROM webhook_requests WHERE hook_id=? AND at<=?',id,at-60_000);
      const count=this.db.get<{n:number}>('SELECT COUNT(*) AS n FROM webhook_requests WHERE hook_id=?',id)!.n;
      if(count>=30) throw Errors.rateLimited('该钩子每分钟最多接收 30 次，请稍后重投');
      this.db.run('INSERT INTO webhook_requests(hook_id,at) VALUES(?,?)',id,at);
    });
  }
  async simulate(id:string) {
    const row=this.active(id);
    const secret=await this.secrets.read(row.secret_id);
    const raw=Buffer.from(JSON.stringify({deliveryId:newId('demo'),buildKey:'sample',status:'success',message:'模拟构建已完成'}));
    return this.receive(id,raw,new Headers({'content-type':'application/json',authorization:'Bearer '+secret}));
  }
  async receive(id:string,raw:Buffer,headers:Headers) {
    if(raw.length>hookBodyLimit) throw Errors.tooLarge('单次外部通知最多 64 KB');
    const row=this.active(id);
    const signature=headers.get('x-hub-signature-256');
    const authorization=headers.get('authorization')??'';
    if(signature!==null ? !/^sha256=[0-9a-f]{64}$/.test(signature) : !/^Bearer [A-Za-z0-9_-]{43}$/.test(authorization))
      throw Errors.unauthorized('钩子凭据无效');
    const secret=await this.secrets.read(row.secret_id);
    if(!secret || !(signature!==null ? equals(signature,'sha256='+createHmac('sha256',secret).update(raw).digest('hex'))
        : equals(authorization,'Bearer '+secret))) throw Errors.unauthorized('钩子凭据无效');
    const verifyRevision=()=>{
      if(this.active(id).revision!==row.revision) throw Errors.unauthorized('钩子凭据或状态已变化');
    };
    verifyRevision();
    this.limit(id);
    const fingerprint=hash(raw);
    const text=raw.toString('utf8');
    let json:Record<string,unknown>={};
    const isJson=headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()==='application/json';
    if(isJson || (signature && text.trimStart().startsWith('{'))) {
      let parsed:unknown;
      try { parsed=JSON.parse(text); } catch {if(isJson) throw Errors.badRequest('投递正文不是有效的 JSON');}
      if(parsed && typeof parsed==='object' && !Array.isArray(parsed)) json=parsed as Record<string,unknown>;
    }
    // HMAC 只信任签名覆盖的正文 ID；纯文本按正文指纹去重。
    const deliveryId=json.deliveryId??(!signature?headers.get('x-delivery-id'):null)??fingerprint;
    if(typeof deliveryId!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(deliveryId)) throw Errors.badRequest('投递 ID 须为 1 至 128 位字母、数字、下划线或连字符');
    const key=deliveryKey(deliveryId);
    // 查重、预算与写回执在同一个事务内。只有待受理的新资料需要等待脱敏。
    const record=(material?:{reference:string;label:string})=>this.db.tx(()=>{
      verifyRevision();
      const old=this.db.get<DeliveryReceipt & {fingerprint:string}>('SELECT '+fields+',fingerprint FROM webhook_deliveries WHERE hook_id=? AND delivery_id=?',id,key);
      if(old) {
        if(old.fingerprint!==fingerprint) throw Errors.conflict('这个投递 ID 已用于另一份正文');
        return DeliveryReceipt.parse({...old,deliveryId});
      }
      const at=this.now();
      let status:DeliveryReceipt['status']='accepted';
      try {this.monitor.assertCanStartTurn(row.role_id?getRole(this.db,row.role_id).agent:null,'webhook',at);} catch(error) {
        if(!(error instanceof AppError && error.body.code===ErrorCode.UsageCapExceeded)) throw error;
        status='budget_blocked';
      }
      if(status==='accepted' && !material) return;
      const receipt={id:newId('delivery'),hookId:id,deliveryId,at,status};
      const buildHash=status==='accepted' && row.merge_builds && typeof json.buildKey==='string' && json.buildKey.trim() && json.buildKey.length<=128 ? hash(json.buildKey):null;
      const group=buildHash ? this.db.get<{id:string}>('SELECT id FROM webhook_deliveries WHERE hook_id=? AND build_hash=? AND group_id=id AND at>? AND at<=? ORDER BY rowid DESC LIMIT 1',id,buildHash,at-300_000,at):undefined;
      const result=status==='budget_blocked'?'已达额度，未受理':typeof json.status==='string' && Object.hasOwn(states,json.status)?states[json.status]!:'收到外部资料';
      const groupId=group?.id??receipt.id;
      const terminal=['success','failed','cancelled'].some(value=>value===json.status);
      this.db.run('INSERT INTO webhook_deliveries(id,hook_id,delivery_id,display_id,fingerprint,at,status,build_hash,group_id,result,reference,is_terminal) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
        receipt.id,id,key,material?.label??deliveryLabel(this.db,deliveryId),fingerprint,at,status,buildHash,groupId,result,status==='accepted'?material!.reference:'',Number(terminal));
      const notify=status==='budget_blocked' || terminal;
      this.db.afterCommit(()=>this.changed(row.project_id,id,groupId,notify));
      return receipt;
    });
    const existing=record();
    if(existing) return existing;
    let redactor;
    try {
      redactor=await redactorFor(this.secrets,deliveryId+'\n'+text);
    } catch(error) {
      // 等待凭据期间，另一请求可能已经提交回执或预算已经耗尽。
      const decided=record();
      if(decided) return decided;
      throw error;
    }
    return record({label:redactor.text(deliveryId),
      reference:wrapProvenance('external_data','本地构建通知',hidePaths(redactor.text(text)))})!;
  }
  history(id:string,group:string|null,before:number|null) {
    this.row(id);
    const rows=this.db.all<DeliveryReceipt & {position:number;groupId:string;reference:string;result:string}>(
      'SELECT '+fields+',rowid AS position,group_id AS groupId,result,reference FROM webhook_deliveries WHERE hook_id=? AND (? IS NULL OR group_id=?) AND (? IS NULL OR rowid<?) ORDER BY rowid DESC LIMIT 21',id,group,group,before,before);
    const items=rows.slice(0,20).map(({position,...row})=>{
      // 脱敏后的文本单独展示。旧客户端仍可用合法的回执 ID 识别这条记录。
      return row.deliveryId.includes('*') ? {...row,deliveryId:row.id,displayId:row.deliveryId} : row;
    });
    return {items,nextCursor:rows.length>20?String(rows[19]!.position):null};
  }
}
