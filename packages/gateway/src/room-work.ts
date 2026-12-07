import { createHash } from 'node:crypto';
import { RoomWork, RoomReceipt, type RoomWorkQuery, type RoomReply, type AnswerQuestion, type RoomResume } from '@aic/protocol';
import type { Services } from './services';
import { Errors, newId } from './util';
import { getRole } from './roles';
import { hidePaths } from './long-memory';
import { DeliveryLedger } from './room-deliveries';

export const digest = (text:string) => createHash('sha256').update(text).digest('hex');
type Attempt = RoomWork['attempts'][number];
type Question = RoomWork['questions'][number];
const attemptFields='id,task_id AS taskId,role_id AS roleId,stage,previous_id AS previousId,state,revision,reason';
const questionFields='q.id,a.task_id AS taskId,a.role_id AS roleId,a.id AS attemptId,q.revision,q.text,q.options,q.state,q.answer';

export class RoomLedger {
  private listeners=new Set<()=>void>();
  readonly deliveries:DeliveryLedger;
  constructor(private s:Services,readonly roomId:string,readonly roundId:string){
    this.deliveries=new DeliveryLedger(s,roomId,roundId,(id,history)=>this.checkRoleAccess(id,history),()=>this.changed());
  }
  private get db(){return this.s.db;}
  wake(){for(const resolve of this.listeners)resolve();this.listeners.clear();}
  wait(){return new Promise<void>(resolve=>this.listeners.add(resolve));}
  private changed(questionId?:string){
    this.s.events.append({type:'room.work_changed',taskId:this.roomId,sessionId:null,
      data:{roundId:this.roundId,...(questionId?{questionId}:{})}});
    this.db.afterCommit(()=>this.wake());
  }
  private owner(){
    const row=this.db.get<{open:number;stopping:number}>('SELECT open,stopping FROM team_rounds WHERE round_id=? AND room_id=?',this.roundId,this.roomId);
    if(!row)throw Errors.notFound('找不到这轮团队工作');
    return row;
  }
  snapshot(query:RoomWorkQuery={}):RoomWork{
    const owner=this.owner();
    const attempts=this.db.all<Attempt>(`SELECT ${attemptFields} FROM room_attempts WHERE rowid IN
      (SELECT max(rowid) FROM room_attempts WHERE round_id=? GROUP BY task_id UNION
       SELECT rowid FROM (SELECT rowid FROM room_attempts WHERE round_id=? ORDER BY rowid DESC LIMIT 32))
      ORDER BY rowid`,this.roundId,this.roundId);
    type QuestionRow=Omit<Question,'options'>&{options:string;seq:number};
    const sql='SELECT q.rowid AS seq,'+questionFields+' FROM room_questions q JOIN room_attempts a ON a.id=q.attempt_id WHERE a.round_id=?';
    const page=this.db.all<QuestionRow>(sql+' AND q.state<>\'pending\' AND (? IS NULL OR q.rowid<?) ORDER BY q.rowid DESC LIMIT 9',this.roundId,query.before??null,query.before??null);
    const before=page.length>8?page[7]!.seq:null;
    const pinned=this.db.all<QuestionRow>(sql+" AND (q.state='pending' OR q.id=?) ORDER BY q.rowid",this.roundId,query.questionId??null);
    const questions=new Map([...pinned,...page.slice(0,8)].map(q=>[q.id,q]));
    const hasDeliveries=!!this.db.get('SELECT 1 FROM room_jobs WHERE round_id=? LIMIT 1',this.roundId);
    return RoomWork.parse({open:!!owner.open,stopping:!!owner.open&&!!owner.stopping,before,attempts,...(hasDeliveries?{hasDeliveries}:{}),questions:[...questions.values()].map(q=>({...q,options:JSON.parse(q.options)}))});
  }
  private insert(taskId:string,roleId:string,stage:string,previousId:string|null){
    const id=newId('attempt');
    this.db.run("INSERT INTO room_attempts(id,round_id,task_id,role_id,stage,previous_id,state) VALUES(?,?,?,?,?,?,'ready')",id,this.roundId,taskId,roleId,stage,previousId);
    return id;
  }
  first(taskId:string,roleId:string,stage:string){
    const row=this.db.get<{id:string}>('SELECT id FROM room_attempts WHERE round_id=? AND task_id=? AND stage=? AND previous_id IS NULL',this.roundId,taskId,stage);
    return row?.id??this.insert(taskId,roleId,stage,null);
  }
  read(id:string){
    return this.db.get<Attempt & {reply:string|null}>('SELECT '+attemptFields+',reply FROM room_attempts WHERE id=? AND round_id=?',id,this.roundId)!;
  }
  next(id:string){
    return this.db.get<{id:string;answer:string|null;text:string|null}>('SELECT a.id,q.answer,q.text FROM room_attempts a LEFT JOIN room_questions q ON q.attempt_id=a.previous_id WHERE a.previous_id=?',id);
  }
  checkAccess(taskId:string){
    this.checkRoleAccess(taskId);
    if(this.s.tasks.get(taskId).agent==='independent')this.s.independentRuntime.assertReady(taskId);
  }
  private checkRoleAccess(taskId:string,history=false){
    const current=this.s.tasks.get(taskId);
    if(!history && (current.workspace?.state!=='ready' || ['discarded','merged'].includes(current.status)))throw Errors.invalidState('请核对岗位的工作副本');
    const ancestors=this.db.all<{roleId:string}>('WITH RECURSIVE chain(id) AS (SELECT ? UNION SELECT l.parent_id FROM task_links l JOIN chain ON l.task_id=chain.id) SELECT t.role_id AS roleId FROM tasks t JOIN chain ON t.id=chain.id',taskId);
    const tools=this.s.mcp.taskConnections(taskId,current.agent).servers;
    const skills=this.s.skills.taskSkills(taskId,current.agent).skills;
    for(const item of ancestors){
      const role=getRole(this.db,item.roleId);
      if(!role.enabled)throw Errors.forbidden('岗位已停用，请在电脑上核对岗位');
      if(role.permission==='readonly' && current.permission!=='readonly')throw Errors.forbidden('岗位权限已收紧，原任务不能按旧权限续办');
      if(tools.some(t=>t.activeForTask&&!role.serverIds.includes(t.id)) || skills.some(t=>t.activeForTask&&!role.skillIds.includes(t.id)))
        throw Errors.forbidden('岗位的工具或技能授权已收紧，请核对本支授权');
    }
  }
  claim(attempt:Attempt,prompt:string,inputs:Parameters<DeliveryLedger['claim']>[1]=[]){
    this.db.tx(()=>{
      const changed=this.db.run("UPDATE room_attempts SET state='running',settled=0,input_hash=?,revision=revision+1,reason='' WHERE id=? AND state='ready'",digest(prompt),attempt.id).changes;
      if(!changed)throw Errors.conflict('这次岗位执行已被认领');
      this.deliveries.claim(attempt.id,inputs);
      this.changed();
    });
  }
  blockIfReady(id:string,reason:string){
    return this.db.tx(()=>{
      const blocked=this.db.get<{task_id:string}>("UPDATE room_attempts SET state='blocked',reason=?,revision=revision+1 WHERE id=? AND state='ready' RETURNING task_id",reason,id);
      if(!blocked)return false;
      if(blocked.task_id!==this.roomId && this.db.get("SELECT 1 FROM tasks WHERE id=? AND status IN ('draft','waiting','queued','review','failed')",blocked.task_id))
        this.s.tasks.roomStatus(blocked.task_id,'paused');
      this.pause(reason);
      this.changed();
      return true;
    });
  }
  failSettled(id:string){
    return this.db.tx(()=>{
      const reason='本次续办未完成，岗位已收尾，可核对后重试';
      const updated=this.db.run("UPDATE room_attempts SET state='failed',reason=?,revision=revision+1 WHERE id=? AND state='running' AND settled=1",reason,id);
      if(!updated.changes)return false;
      this.pause(reason);
      this.changed();
      return true;
    });
  }
  private pause(reason:string){
    this.db.run("UPDATE room_rounds SET state='paused',note=? WHERE id=?",reason,this.roundId);
    this.s.tasks.roomStatus(this.roomId,'paused');
  }
  complete(attempt:Attempt,reply:RoomReply,savePost:()=>void,roleName:string,progress?:string|null,output?:Awaited<ReturnType<DeliveryLedger['output']>>){
    this.db.tx(()=>{
      if(this.deliveries.job(attempt.taskId)){
        const source=this.read(attempt.id),owner=this.owner();
        if(source?.taskId!==attempt.taskId||source.state!=='running'||!owner.open||owner.stopping)throw Errors.conflict('来源尝试已结束');
        if(output)this.deliveries.publish(attempt.taskId,attempt.id,output);
      }
      savePost();
      this.db.run('UPDATE room_attempts SET state=?,reply=?,revision=revision+1 WHERE id=?',
        reply.question?'question':'done',JSON.stringify(reply),attempt.id);
      let id:string|undefined;
      if(reply.question){
        id=newId('question');
        const options=(reply.options??[]).map(label=>({id:newId('choice'),label}));
        this.db.run("INSERT INTO room_questions(id,attempt_id,text,options,state,created_at) VALUES(?,?,?,?,'pending',?)",
          id,attempt.id,reply.question,JSON.stringify(options),Date.now());
        this.s.tasks.roomStatus(attempt.taskId,'paused');
        this.pause('岗位需要制作人决定：'+reply.question);
        this.s.events.append({type:'session.notice',taskId:this.roomId,sessionId:null,
          data:{id,level:'warn',text:'待你决定：'+roleName+' 请示 — '+reply.question.slice(0,200)}});
      }
      if(progress!==undefined)this.recordProgress(attempt.id,progress);
      this.changed(id);
    });
    this.checkProgress();
  }
  private recordProgress(key:string,value:string|null){
    if(this.db.get('SELECT 1 FROM room_progress WHERE round_id=? AND key=?',this.roundId,key))return;
    const advanced=value!==null&&!this.db.get('SELECT 1 FROM room_progress WHERE round_id=? AND result=?',this.roundId,value);
    this.db.run('INSERT INTO room_progress(round_id,key,result) VALUES(?,?,?)',this.roundId,key,value);
    this.db.run('UPDATE team_rounds SET stalled=CASE WHEN ? THEN 0 ELSE stalled+1 END WHERE round_id=?',Number(advanced),this.roundId);
  }
  duplicate(key:string){
    this.db.tx(()=>this.recordProgress(key,null));
    this.checkProgress();
  }
  checkProgress(){
    const stalled=this.db.get<{stalled:number}>('SELECT stalled FROM team_rounds WHERE round_id=?',this.roundId)!.stalled;
    if(stalled>=2)throw Errors.invalidState('连续两次没有新进展，请制作人调整任务');
  }
  private priorReceipt(device:string,requestId:string,signature:string){
    const owner=this.owner();
    if(!this.db.get('SELECT 1 FROM devices WHERE id=? AND revoked=0',device))throw Errors.forbidden('设备已撤销');
    const prior=this.db.get<{signature:string;result:string}>('SELECT signature,result FROM room_work_receipts WHERE round_id=? AND device_id=? AND request_id=?',this.roundId,device,requestId);
    if(prior){
      if(prior.signature!==signature)throw Errors.conflict('该请求已使用不同参数提交');
      return RoomReceipt.parse(JSON.parse(prior.result));
    }
    if(!owner.open||owner.stopping)throw Errors.conflict('本轮已经关闭或正在停止');
    return null;
  }
  private receive(device:string,requestId:string,signature:string,action:()=>{attemptId:string;answer?:string}){
    return this.db.tx(()=>{
      const prior=this.priorReceipt(device,requestId,signature);
      if(prior)return prior;
      const result=RoomReceipt.parse({requestId,...action()});
      this.db.run('INSERT INTO room_work_receipts VALUES(?,?,?,?,?)',this.roundId,device,requestId,signature,JSON.stringify(result));
      const remaining=this.db.get<{note:string}>(`SELECT '岗位需要制作人决定：'||q.text AS note FROM room_questions q
        JOIN room_attempts a ON a.id=q.attempt_id WHERE a.round_id=? AND q.state='pending'
        UNION ALL SELECT a.reason FROM room_attempts a WHERE a.round_id=? AND a.state IN ('unknown','blocked','failed')
          AND NOT EXISTS (SELECT 1 FROM room_attempts next WHERE next.previous_id=a.id) LIMIT 1`,this.roundId,this.roundId);
      this.db.run('UPDATE room_rounds SET state=?,note=? WHERE id=?',remaining?'paused':'running',remaining?.note??'',this.roundId);
      if(!remaining&&this.s.tasks.get(this.roomId).status==='paused')this.s.tasks.roomStatus(this.roomId,'waiting');
      this.changed();
      return result;
    });
  }
  async answer(id:string,body:AnswerQuestion,device:string){
    const signature=digest(JSON.stringify([id,body.revision,body.text,body.optionId]));
    const prior=this.priorReceipt(device,body.requestId,signature);
    if(prior)return prior;
    const q=this.db.get<{state:string;revision:number;options:string;attempt_id:string;task_id:string}>(
      'SELECT q.*,a.task_id FROM room_questions q JOIN room_attempts a ON q.attempt_id=a.id WHERE q.id=? AND a.round_id=?',id,this.roundId);
    if(!q)throw Errors.notFound('找不到本轮的请示');
    if(q.revision!==body.revision||q.state!=='pending')throw Errors.conflict('本问题已处理，请查看生效答复');
    const options=JSON.parse(q.options) as Question['options'];
    let value=body.optionId?options.find(o=>o.id===body.optionId)?.label:body.text;
    if(!value || (options.length&&!body.optionId))throw Errors.badRequest('请提交本问题提供的选项或答复');
    for(const taskId of new Set([this.roomId,q.task_id])){
      const clean=await this.s.longMemory.historyCleaner(taskId);
      value=await clean(value);
    }
    const answer=hidePaths(value);
    return this.receive(device,body.requestId,signature,()=>{
      const updated=this.db.run("UPDATE room_questions SET state='answered',answer=?,revision=revision+1 WHERE id=? AND state='pending' AND revision=?",answer,id,body.revision);
      if(!updated.changes)throw Errors.conflict('本问题已处理，请查看生效答复');
      const a=this.read(q.attempt_id);
      return {attemptId:this.insert(a.taskId,a.roleId,a.stage,a.id),answer};
    });
  }
  resume(taskId:string,body:RoomResume,device:string){
    return this.receive(device,body.requestId,digest(JSON.stringify(['resume',taskId,body.attemptId,body.revision])),()=>{
      const a=this.db.get<Attempt>('SELECT '+attemptFields+' FROM room_attempts WHERE round_id=? AND task_id=? ORDER BY rowid DESC LIMIT 1',this.roundId,taskId);
      if(!a||a.id!==body.attemptId||a.revision!==body.revision||!['blocked','failed'].includes(a.state))throw Errors.conflict('请重新查看执行状态');
      this.checkAccess(taskId);
      this.s.monitor.assertCanStartTurn(this.s.tasks.get(taskId).agent,'delegated',undefined,taskId);
      if(a.state==='failed'){
        if(!this.db.get('SELECT 1 FROM room_attempts WHERE id=? AND settled=1',a.id))throw Errors.conflict('上一尝试的停止结果仍待核对');
        return {attemptId:this.insert(taskId,a.roleId,a.stage,a.id)};
      }
      this.db.run("UPDATE room_attempts SET state='ready',reason='',revision=revision+1 WHERE id=?",a.id);
      return {attemptId:a.id};
    });
  }
  stopping(){
    this.db.tx(()=>{
      this.db.run('UPDATE team_rounds SET stopping=1 WHERE round_id=?',this.roundId);
      this.db.run("UPDATE room_rounds SET note='正在停止，等待活动岗位收尾' WHERE id=?",this.roundId);
      this.db.run("UPDATE room_questions SET state='closed',revision=revision+1 WHERE state='pending' AND attempt_id IN (SELECT id FROM room_attempts WHERE round_id=?)",this.roundId);
      this.changed();
    });
  }
  finish(state:'done'|'paused'|'cancelled'){
    this.db.run("UPDATE room_attempts SET state='unknown',reason='执行结果待核对',revision=revision+1 WHERE round_id=? AND state='running' AND settled=0",this.roundId);
    const uncertain=!!this.db.get("SELECT 1 FROM room_attempts WHERE round_id=? AND state='unknown'",this.roundId);
    this.db.run('UPDATE team_rounds SET open=?,stopping=CASE WHEN ? THEN 1 ELSE stopping END WHERE round_id=?',Number(uncertain),Number(uncertain),this.roundId);
    this.db.run(`UPDATE room_attempts SET state=?,revision=revision+1 WHERE round_id=? AND state='question' AND id IN
      (SELECT attempt_id FROM room_questions WHERE state IN ('pending','closed'))`,state==='cancelled'?'cancelled':'failed',this.roundId);
    this.db.run("UPDATE room_attempts SET state=?,revision=revision+1 WHERE round_id=? AND state IN ('ready','blocked','running')",state==='cancelled'?'cancelled':'failed',this.roundId);
    this.db.run("UPDATE room_questions SET state='closed',revision=revision+1 WHERE state='pending' AND attempt_id IN (SELECT id FROM room_attempts WHERE round_id=?)",this.roundId);
    this.changed();
    return uncertain;
  }
}
