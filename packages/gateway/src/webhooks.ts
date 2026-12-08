import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { API_BASE, DeliveryReceipt, ErrorCode, type Webhook, type WebhookInput } from '@aic/protocol';
import type { Db } from './db';
import type { MonitorService } from './monitor';
import type { SecretService } from './secrets';
import { getRole } from './roles';
import { hidePaths, redactorFor } from './long-memory';
import { wrapProvenance } from './security/provenance';
import { AppError, Errors, newId } from './util';

interface HookRow { id:string; project_id:string; role_id:string|null; name:string; merge_builds:number; enabled:number; revision:number; retired:number; secret_id:string }
const hash = (bytes:Buffer|string) => createHash('sha256').update(bytes).digest('hex');
const equals = (left:string,right:string) => timingSafeEqual(Buffer.from(hash(left),'hex'),Buffer.from(hash(right),'hex'));
const fields = 'id,delivery_id AS deliveryId,hook_id AS hookId,at,status';
const states:Readonly<Record<string,string>> = Object.freeze({queued:'排队中',running:'构建中',success:'构建成功',failed:'构建失败',cancelled:'已取消'});
export const hookBodyLimit = 64 * 1024;

export class Webhooks {
  private windows = new Map<string,{until:number;count:number}>();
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
    for(const [key,window] of this.windows) if(window.until<=at) this.windows.delete(key);
    const window=this.windows.get(id)??{until:at+60_000,count:0};
    if(window.count>=30) throw Errors.rateLimited('该钩子每分钟最多接收 30 次，请稍后重投');
    window.count++;
    this.windows.set(id,window);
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
    this.limit(id);
    const secret=await this.secrets.read(row.secret_id);
    const signature=headers.get('x-hub-signature-256');
    if(!secret || !(signature!==null ? equals(signature,'sha256='+createHmac('sha256',secret).update(raw).digest('hex'))
        : equals(headers.get('authorization')??'','Bearer '+secret))) throw Errors.unauthorized('钩子凭据无效');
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
    const redactor=await redactorFor(this.secrets,text);
    const reference=wrapProvenance('external_data','本地构建通知',hidePaths(redactor.text(text)));
    return this.db.tx(()=>{
      // 等待解密与脱敏期间可能发生停用、轮换、删除或相同投递。
      const current=this.active(id);
      if(current.revision!==row.revision) throw Errors.unauthorized('钩子凭据或状态已变化');
      const old=this.db.get<DeliveryReceipt & {fingerprint:string}>('SELECT '+fields+',fingerprint FROM webhook_deliveries WHERE hook_id=? AND delivery_id=?',id,deliveryId);
      if(old) {
        if(old.fingerprint!==fingerprint) throw Errors.conflict('这个投递 ID 已用于另一份正文');
        return DeliveryReceipt.parse(old);
      }
      const at=this.now();
      let status:DeliveryReceipt['status']='accepted';
      try {this.monitor.assertCanStartTurn(row.role_id?getRole(this.db,row.role_id).agent:null,'webhook',at);} catch(error) {
        if(!(error instanceof AppError && error.body.code===ErrorCode.UsageCapExceeded)) throw error;
        status='budget_blocked';
      }
      const receipt={id:newId('delivery'),hookId:id,deliveryId,at,status};
      const buildHash=status==='accepted' && row.merge_builds && typeof json.buildKey==='string' && json.buildKey.trim() && json.buildKey.length<=128 ? hash(json.buildKey):null;
      const group=buildHash ? this.db.get<{id:string}>('SELECT id FROM webhook_deliveries WHERE hook_id=? AND build_hash=? AND group_id=id AND at>? ORDER BY rowid DESC LIMIT 1',id,buildHash,at-300_000):undefined;
      const result=status==='budget_blocked'?'已达额度，未受理':typeof json.status==='string' && Object.hasOwn(states,json.status)?states[json.status]!:'收到外部资料';
      const groupId=group?.id??receipt.id;
      this.db.run('INSERT INTO webhook_deliveries(id,hook_id,delivery_id,fingerprint,at,status,build_hash,group_id,result,reference) VALUES(?,?,?,?,?,?,?,?,?,?)',
        receipt.id,id,deliveryId,fingerprint,at,status,buildHash,groupId,result,status==='accepted'?reference:'');
      const notify=status==='budget_blocked' || ['success','failed','cancelled'].some(value=>value===json.status);
      this.db.afterCommit(()=>this.changed(row.project_id,id,groupId,notify));
      return receipt;
    });
  }
  history(id:string,group:string|null,before:number|null) {
    this.row(id);
    const rows=this.db.all<DeliveryReceipt & {position:number;groupId:string;reference:string;result:string}>(
      'SELECT '+fields+',rowid AS position,group_id AS groupId,result,reference FROM webhook_deliveries WHERE hook_id=? AND (? IS NULL OR group_id=?) AND (? IS NULL OR rowid<?) ORDER BY rowid DESC LIMIT 21',id,group,group,before,before);
    return {items:rows.slice(0,20).map(({position,...row})=>row),nextCursor:rows.length>20?String(rows[19]!.position):null};
  }
}
