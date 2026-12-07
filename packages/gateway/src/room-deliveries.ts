import {createHash} from 'node:crypto';
import {RoomDeliveries,type RoomReply,type SelectRoomDelivery} from '@aic/protocol';
import type {Services} from './services';
import {Errors} from './util';
import {clipBytes} from './handoff/budget';
import {hidePaths} from './long-memory';
import {sanitizeProvenanceText} from './security/provenance';
import {protectedTablePath,workspaceRelative} from './workspaces';

type Order=RoomReply['delegates'][number];
type PublicJob=RoomDeliveries['jobs'][number];
type Input=PublicJob['inputs'][number];
type Job={key:string;roleId:string;title:string;needs:string;file:string|null;taskId:string|null;attemptId:string|null;version:string|null};
type Material={version:string|null;preview:string;reason:string};
const fields='work_key AS key,role_id AS roleId,title,needs,file,task_id AS taskId,attempt_id AS attemptId,version';
const missing=(reason:string):Material=>({version:null,preview:'',reason});
const fingerprint=(value:string)=>createHash('sha256').update(value).digest('hex');
const dependencies=(job:Job)=>JSON.parse(job.needs) as string[];
const kind=(file:string|null):PublicJob['kind']=>file?(/\.(csv|tsv)$/i.test(file)?'table':'diff'):'summary';

function redactMaterialPaths(text:string,sourceKind:Input['kind']){
  if(sourceKind==='summary')return hidePaths(text);
  // 判断路径时忽略两侧有空白的除号和带空白的行注释符；保留实际交付的代码。
  const probe=text.replace(/\/\/(?=[ \t])|(?<=[ \t])\/(?=[ \t])/g,' ');
  return hidePaths(probe)===probe?text:'（已隐藏路径）';
}

/** 依赖图在登记前已验无环；同一个间接来源只复核一次。 */
function lineage(job:Job,all:Job[]):Job[]{
  const sources=new Set<Job>();
  function visit(source:Job){
    if(sources.has(source))return;
    sources.add(source);
    for(const key of dependencies(source))visit(all.find(item=>item.key===key)!);
  }
  visit(job);
  return [...sources];
}

/** 只接受本次根拆单声明的标识。校验完整个图以后才允许创建子任务。 */
export function namedBatch(orders:Order[],members:readonly string[],lead:string){
  if(!orders.some(o=>o.workKey!==undefined||o.needs!==undefined||o.file!==undefined))return null;
  const byKey=new Map<string,Order>(),requests=new Set<string>();
  for(const order of orders){
    if(!order.workKey || !members.includes(order.roleId) || order.roleId===lead)throw Errors.invalidState('具名拆单需要本室的子岗位和工作标识');
    const needs=[...new Set(order.needs??[])].sort();
    const normalized={...order,needs};
    const prior=byKey.get(order.workKey);
    if(prior){
      if(JSON.stringify(prior)!==JSON.stringify(normalized))throw Errors.invalidState('同一工作标识出现了不同指令');
      continue;
    }
    const signature=JSON.stringify([order.roleId,order.prompt.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' '),order.file??null,needs]);
    if(requests.has(signature))throw Errors.invalidState('重复工作使用了不同的标识');
    requests.add(signature);
    if(order.file && (workspaceRelative(order.file)!==order.file || protectedTablePath(order.file) || order.file.split('/').some(s=>s.startsWith('.'))))
      throw Errors.invalidState('交付文件不在允许引用的范围');
    byKey.set(order.workKey,normalized);
  }
  if(byKey.size>6)throw Errors.invalidState('本轮最多委派六项工作');
  const visiting=new Set<string>(),done=new Set<string>();
  function visit(key:string){
    if(done.has(key))return;
    const order=byKey.get(key);
    if(!order)throw Errors.invalidState('前置工作必须在同一轮同一批拆单中声明');
    if(visiting.has(key))throw Errors.invalidState('工作之间有循环依赖');
    visiting.add(key);for(const need of order.needs??[])visit(need);
    visiting.delete(key);done.add(key);
  }
  for(const key of byKey.keys())visit(key);
  // 串行指令也遵循拓扑顺序，相互独立的工作保留声明顺序。
  return [...done].map(key=>byKey.get(key)!);
}

export class DeliveryLedger {
  constructor(private s:Services,private root:string,private round:string,private checkSource:(task:string,history?:boolean)=>void,private changed:()=>void){}
  private get db(){return this.s.db;}
  private jobs(){
    return this.db.all<Job>('SELECT '+fields+' FROM room_jobs WHERE round_id=? ORDER BY rowid',this.round);
  }
  job(task:string){
    return this.db.get<Job>('SELECT '+fields+' FROM room_jobs WHERE round_id=? AND task_id=?',this.round,task);
  }
  private owner(){
    const row=this.db.get<{open:number;stopping:number;state:string}>('SELECT t.open,t.stopping,r.state FROM team_rounds t JOIN room_rounds r ON r.id=t.round_id WHERE t.round_id=? AND t.room_id=?',this.round,this.root);
    if(!row)throw Errors.notFound('找不到本轮团队工作');
    return row;
  }
  register(orders:Order[]){
    this.db.tx(()=>{
      const existing=this.jobs();
      if(existing.length)return; // 根尝试已落库，重启时重放的是同一份不可变拆单。
      for(const o of orders)this.db.run('INSERT INTO room_jobs(round_id,work_key,role_id,title,needs,file) VALUES(?,?,?,?,?,?)',
        this.round,o.workKey!,o.roleId,o.prompt,JSON.stringify(o.needs),o.file??null);
      this.changed();
    });
  }
  bind(key:string,task:string){
    this.db.run('UPDATE room_jobs SET task_id=? WHERE round_id=? AND work_key=? AND task_id IS NULL',task,this.round,key);
  }
  waiting(job:Job){
    const jobs=this.jobs();
    return dependencies(job).some(key=>!jobs.find(j=>j.key===key)?.attemptId);
  }
  private async material(job:Job,sources:Job[],summary?:string,history=false):Promise<Material>{
    if(!job.taskId || (!job.attemptId && summary===undefined))return missing('等待岗位交付');
    try{
      const readers=new Set([job.taskId,this.root]);
      for(const source of sources){
        if(!source.taskId)return missing('缺少材料的来源任务');
        this.checkSource(source.taskId,history);
        readers.add(source.taskId);
      }
      let evidence:string,identity:string;
      if(job.file){
        const diff=await this.s.tasks.workspaceOperation(job.taskId,m=>m.fileDiff(job.taskId!,job.file!,true));
        const start=diff.patch?.indexOf('\n@@');
        if(!diff.patch || !diff.patchHash || start==null || start<0 || diff.reviewBlockedReason || diff.file.oldPath || diff.file.status==='D' ||
          /^(?:(?:new file|deleted file|new|old) mode|index [^\n]+) 120000$/m.test(diff.patch.slice(0,start)))
          return missing('文件缺失或差异无法安全引用');
        evidence=diff.patch.slice(start+1);identity=diff.patchHash;
      }else{
        if(summary===undefined){
          const row=this.db.get<{reply:string}>("SELECT reply FROM room_attempts WHERE id=? AND round_id=? AND task_id=? AND state='done'",job.attemptId!,this.round,job.taskId);
          if(!row)return missing('来源尝试没有交付');
          summary=(JSON.parse(row.reply) as RoomReply).summary??'';
        }
        evidence=summary;identity='summary';
      }
      for(const task of readers){
        const clean=await this.s.longMemory.historyCleaner(task);
        if(job.file && await clean(job.file)!==job.file)return missing('文件名无法安全引用');
        evidence=redactMaterialPaths(await clean(evidence),kind(job.file));
      }
      // 以原 v39 规则标识来源版本，回执则保存适配器实际接收的信封正文。
      const original=clipBytes(evidence.trim(),4000);
      const preview=clipBytes(sanitizeProvenanceText(original),4000);
      if(!preview.trim() || /\*\*\*|（已隐藏路径）/.test(preview))return missing('材料脱敏后无法核对');
      if(preview!==original){
        for(const task of readers){
          const clean=await this.s.longMemory.historyCleaner(task);
          if(redactMaterialPaths(await clean(preview),kind(job.file))!==preview)return missing('材料脱敏后无法核对');
        }
      }
      for(const source of sources)this.checkSource(source.taskId!,history);
      return {version:fingerprint(JSON.stringify([kind(job.file),job.file,identity,original])),preview,reason:''};
    }catch{return missing('材料不可读，请核对来源权限和工作副本');}
  }
  private async available(job:Job,all:Job[],cache:Map<string,Material>){
    const known=cache.get(job.key);
    if(known)return known;
    let value=await this.material(job,lineage(job,all));
    if(value.version && job.attemptId){
      const receipt=this.db.get<{inputs:string}>('SELECT inputs FROM room_inputs WHERE attempt_id=?',job.attemptId);
      for(const ref of JSON.parse(receipt?.inputs??'[]') as Input[]){
        const source=all.find(j=>j.key===ref.key);
        if(!source || (await this.available(source,all,cache)).version!==ref.version){
          value=missing('该交付所用的依据已更新或不可读');break;
        }
      }
    }
    cache.set(job.key,value);return value;
  }
  async output(task:string,reply:RoomReply){
    const job=this.job(task);
    if(!job || reply.question)return null;
    return this.material(job,lineage(job,this.jobs()),reply.summary??'');
  }
  publish(task:string,attempt:string,material:Material){
    const updated=this.db.run('UPDATE room_jobs SET attempt_id=?,version=? WHERE round_id=? AND task_id=? AND attempt_id IS NULL',
      attempt,material.version,this.round,task);
    if(!updated.changes)throw Errors.conflict('该工作已经由其他尝试交付');
  }
  async prepare(job:Job){
    const all=this.jobs(),cache=new Map<string,Material>(),inputs:Input[]=[],contents:{source:Input;excerpt:string}[]=[];
    for(const key of dependencies(job)){
      const source=all.find(j=>j.key===key)!;
      const material=await this.available(source,all,cache);
      if(!material.version)throw Errors.invalidState(material.reason);
      if(material.version!==source.version)throw Errors.conflict('依据已更新，请在电脑核对并选用当前版本');
      const ref={key,taskId:source.taskId!,attemptId:source.attemptId!,kind:kind(source.file),version:material.version};
      inputs.push(ref);contents.push({source:ref,excerpt:material.preview});
    }
    return {inputs,contents};
  }
  claim(attempt:string,contents:{source:Input;excerpt:string}[]){
    if(!contents.length)return;
    const inputs=contents.map(item=>item.source),jobs=this.jobs(),checked=new Set<string>();
    const check=(ref:Input)=>{
      const source=jobs.find(job=>job.key===ref.key);
      if(!source || source.taskId!==ref.taskId || source.attemptId!==ref.attemptId || source.version!==ref.version)
        throw Errors.conflict('选用的依据已变化，请重新核对');
      if(checked.has(ref.key))return;
      checked.add(ref.key);
      this.checkSource(ref.taskId);
      const receipt=this.db.get<{inputs:string}>('SELECT inputs FROM room_inputs WHERE attempt_id=?',ref.attemptId);
      for(const prior of JSON.parse(receipt?.inputs??'[]') as Input[])check(prior);
    };
    for(const ref of inputs)check(ref);
    this.db.run('INSERT INTO room_inputs(attempt_id,inputs,evidence) VALUES(?,?,?)',attempt,JSON.stringify(inputs),
      JSON.stringify(contents.map(item=>({key:item.source.key,text:item.excerpt}))));
  }
  async snapshot(){
    this.owner();
    const jobs=this.jobs(),materials=new Map<string,Material>();
    const origins=new Map(jobs.map(job=>[job.key,lineage(job,jobs)]));
    for(const job of jobs)await this.available(job,jobs,materials);
    const rows=await Promise.all(jobs.map(async job=>{
      const material=materials.get(job.key)!;
      const row=this.db.get<{inputs:string;evidence:string}>(`SELECT i.inputs,i.evidence FROM room_inputs i JOIN room_attempts a ON a.id=i.attempt_id
        WHERE a.task_id=? AND a.round_id=? AND (? IS NULL OR a.id=?) ORDER BY a.rowid DESC LIMIT 1`,job.taskId,this.round,job.attemptId,job.attemptId);
      const inputs:Input[]=JSON.parse(row?.inputs??'[]');
      const excerpts:PublicJob['excerpts']=[];
      for(const item of JSON.parse(row?.evidence??'[]') as PublicJob['excerpts']){
        const ref=inputs.find(i=>i.key===item.key);
        if(!ref || !materials.get(ref.key)?.version)continue;
        // 旧回执存的是加来源信封前的原文。展示当时发给适配器的正文，保留原指纹。
        const received=sanitizeProvenanceText(item.text);
        let safe=received;
        const readers=origins.get(ref.key)!.map(source=>source.taskId!);
        for(const id of [this.root,...readers])safe=redactMaterialPaths(await (await this.s.longMemory.historyCleaner(id))(safe),ref.kind);
        if(safe===received)excerpts.push({key:item.key,text:received});
      }
      const reviewed=!!job.attemptId&&inputs.length>0;
      const conclusion=reviewed?(await this.material({...job,file:null},origins.get(job.key)!,undefined,true)).preview:'';
      return {key:job.key,title:job.title,roleId:job.roleId,needs:dependencies(job),taskId:job.taskId,attemptId:job.attemptId,
        kind:kind(job.file),file:material.version?job.file:null,version:job.version,current:material.version,preview:material.preview,reason:material.reason,inputs,
        excerpts,reviewed,conclusion,outdated:inputs.some(i=>materials.get(i.key)?.version!==i.version)};
    }));
    // 各岗位的文件异步核对；返回前再核查本批所有来源，防止晚到的停用仍显示旧摘录。
    const withheld=new Set<string>(),revoked=new Set<string>();
    for(const job of rows){
      if(!job.taskId){withheld.add(job.key);revoked.add(job.key);continue;}
      try{this.checkSource(job.taskId);}catch{
        withheld.add(job.key);
        try{this.checkSource(job.taskId,true);}catch{revoked.add(job.key);}
      }
    }
    const affected=(key:string,keys:Set<string>)=>origins.get(key)!.some(source=>keys.has(source.key));
    for(const job of rows){
      if(!job.taskId)continue;
      if(affected(job.key,withheld)){
        job.current=null;job.preview='';job.file=null;job.reason='来源权限或副本已变化';
      }
      if(affected(job.key,revoked))job.conclusion='';
      job.excerpts=revoked.has(job.key)?[]:job.excerpts.filter(item=>!affected(item.key,withheld));
      if(job.inputs.some(item=>affected(item.key,withheld)))job.outdated=true;
    }
    return RoomDeliveries.parse({jobs:rows});
  }
  async select(key:string,body:SelectRoomDelivery,device:string){
    this.owner();
    const job=this.jobs().find(j=>j.key===key);
    if(!job || !job.attemptId || job.attemptId!==body.attemptId)throw Errors.conflict('请重新核对来源尝试');
    const value=await this.available(job,this.jobs(),new Map());
    if(!value.version || value.version!==body.version)throw Errors.conflict('待选材料已变化或不可读，请刷新依据');
    this.db.tx(()=>{
      const owner=this.owner();
      if(owner.stopping||(!owner.open&&owner.state!=='done'))throw Errors.conflict('本轮已停止');
      if(!this.db.get('SELECT 1 FROM devices WHERE id=? AND revoked=0',device))throw Errors.forbidden('设备已撤销');
      this.checkSource(job.taskId!);
      const updated=this.db.run('UPDATE room_jobs SET version=? WHERE round_id=? AND work_key=? AND attempt_id=? AND (version IS ? OR version=?)',
        body.version,this.round,key,body.attemptId,body.previous,body.version);
      if(!updated.changes)throw Errors.conflict('选用的版本已经变化');
      this.changed();
    });
    return {version:body.version};
  }
}
