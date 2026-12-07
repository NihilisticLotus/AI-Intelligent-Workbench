import { CreateTaskBody, Room, RoomReply, type CreateRoom, type Role, type RoomTurn } from '@aic/protocol';
import type { Services } from './services';
import { findRole, getRole } from './roles';
import { clipBytes } from './handoff/budget';
import { taskFiles } from './task-files';
import { readRoomRound } from './room-history';
import { AppError, Errors, newId } from './util';
import { wrapProvenance } from './security/provenance';
import { RoomLedger, digest } from './room-work';
import { hidePaths } from './long-memory';
import { namedBatch } from './room-deliveries';

type Round = Room['rounds'][number];
type Post = Round['posts'][number];
type RoundRow = Pick<Round,'id'|'text'|'mode'|'state'|'note'> & {posts:string};
type Order = RoomReply['delegates'][number];
const normalize = (value:string) => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ');

const requestIdentity=(order:Order)=>order.workKey?'work:'+order.workKey:order.roleId+'\n'+normalize(order.prompt);

export function decodeRoomReply(raw:string):RoomReply {
  const text=raw.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i,'$1');
  if (!text.startsWith('{')) throw Errors.invalidState('岗位未返回约定的结论或请示格式，请制作人查看发言任务');
  try { return RoomReply.parse(JSON.parse(text)); }
  catch { throw Errors.invalidState('岗位返回的协作指令格式无效，已暂停等待制作人'); }
}

export class Rooms {
  private active=new Map<string,RoomRound>();
  constructor(private s:Services) {
    s.db.run("UPDATE room_rounds SET state='paused', note='服务重启，本轮已停止，请核对已有结果。' WHERE state='running' AND id NOT IN (SELECT round_id FROM team_rounds WHERE open=1)");
    s.db.run(`UPDATE room_attempts SET state=CASE WHEN settled=1 THEN 'failed' ELSE 'unknown' END,
      reason=CASE WHEN settled=1 THEN '上一执行已收尾，可核对后重试' ELSE '执行结果待核对' END,revision=revision+1 WHERE state='running'`);
    for(const row of s.db.all<{room_id:string;round_id:string;stopping:number}>('SELECT * FROM team_rounds WHERE open=1')){
      const room=this.get(row.room_id,4)!;
      const round=room.rounds.find(r=>r.id===row.round_id)!;
      room.rounds=room.rounds.filter(r=>r.id!==row.round_id);
      const restored=new RoomRound(s,room,{text:round.text,mode:'lead',split:true},round);
      if(row.stopping)restored.stop('cancelled','制作人已停止本轮讨论');
      this.launch(restored,room.taskId);
    }
  }
  ledger(root:string,id:string){
    const round=this.active.get(root);
    return round?.id===id && round.ledger ? round.ledger:new RoomLedger(this.s,root,id);
  }
  private launch(round:RoomRound,root:string){
    this.active.set(root,round);
    round.done=round.run().finally(()=>this.active.delete(root));
  }
  get(taskId:string,maxRounds?:number):Room|null {
    const room=this.s.db.get<{lead_id:string;members:string}>('SELECT * FROM rooms WHERE task_id=?',taskId);
    if (!room) return null;
    const rows=maxRounds===undefined ? this.s.db.all<RoundRow>('SELECT * FROM room_rounds WHERE room_id=? ORDER BY rowid',taskId)
      : this.s.db.all<RoundRow>('SELECT * FROM room_rounds WHERE room_id=? ORDER BY rowid DESC LIMIT ?',taskId,maxRounds).reverse();
    return Room.parse({taskId,title:this.s.tasks.get(taskId).title,leadId:room.lead_id,members:JSON.parse(room.members),
      rounds:rows.map(r=>readRoomRound(this.s.db,r))});
  }
  async create(input:CreateRoom) {
    const members=input.roleIds.map(id=>{
      const role=getRole(this.s.db,id); if (!role.enabled) throw Errors.invalidState('请选用已启用的岗位');
      return {id,name:role.name};
    });
    const root=await this.s.tasks.create(CreateTaskBody.parse({projectId:input.projectId,title:input.title,roleId:input.leadId,prompt:input.title,deferPrompt:true}),{
      constrain:role=>({...role,permission:role.permission==='readonly'?'readonly':input.permission}),
      link:id=>{this.s.db.run('INSERT INTO rooms(task_id,lead_id,members) VALUES(?,?,?)',id,input.leadId,JSON.stringify(members));},
    });
    return this.get(root.id)!;
  }
  start(taskId:string,input:RoomTurn,recent=false) {
    const room=this.get(taskId,3);
    if (!room) throw Errors.notFound('找不到讨论室');
    const parent=this.s.tasks.get(taskId);
    if (parent.workspace?.state!=='ready') throw Errors.invalidState('请先处理主任务的工作副本，再开始讨论');
    if (this.busy(taskId) || ['running','queued','waiting','merged','discarded'].includes(parent.status)) throw Errors.invalidState('当前任务不能开始新一轮讨论');
    if (input.targetId && !room.members.some(m=>m.id===input.targetId)) throw Errors.badRequest('点名岗位必须是本室成员');
    const round=this.s.db.tx(()=>new RoomRound(this.s,room,input));
    this.launch(round,taskId);
    return this.get(taskId,recent?1:undefined)!;
  }
  private activeRound(taskId:string) {
    const root=this.active.get(taskId);
    if (root) return root;
    const link=this.s.db.get<{room_id:string;round_id:string}>('SELECT room_id,round_id FROM room_rounds JOIN task_links ON room_rounds.id=round_id WHERE task_links.task_id=?',taskId);
    const round=link && this.active.get(link.room_id);
    return round && round.id===link?.round_id ? round : undefined;
  }
  busy(taskId:string) { return !!this.activeRound(taskId) || !!this.s.db.get('SELECT 1 FROM team_rounds WHERE open=1 AND (room_id=? OR round_id=(SELECT round_id FROM task_links WHERE task_id=?))',taskId,taskId); }
  cancel(taskId:string) {
    const round=this.activeRound(taskId);
    round?.stop('cancelled','制作人已停止本轮讨论');
    return round?.done;
  }
  async close() {
    const rounds=[...this.active.values()];
    rounds.forEach(r=>r.shutdown());
    await Promise.allSettled(rounds.map(r=>r.done));
  }
}

class RoomRound {
  readonly id:string;
  readonly ledger?:RoomLedger;
  private readonly restored:boolean;
  private suspending=false;
  done?:Promise<void>;
  private stopped?:{state:'cancelled'|'paused';note:string};
  private tasks=new Set<string>();
  private requests=new Set<string>();
  private results=new Set<string>();
  private stalled=0;
  private posts:Post[]=[];
  private questionNotice?:string;
  constructor(private s:Services,private room:Room,private input:RoomTurn,restored?:Round) {
    this.restored=!!restored;
    this.id=restored?.id??newId('round');
    this.tasks.add(room.taskId);
    if(!restored)s.db.run("INSERT INTO room_rounds(id,room_id,text,mode,state) VALUES(?,?,?,?,'running')",this.id,room.taskId,input.text,input.mode);
    if(input.split){
      if(!restored)s.db.run('INSERT INTO team_rounds(round_id,room_id) VALUES(?,?)',this.id,room.taskId);
      this.ledger=new RoomLedger(s,room.taskId,this.id);
      if(restored){this.posts=restored.posts;for(const child of restored.children)this.tasks.add(child.taskId);}
    }
  }
  shutdown(){
    this.suspending=!!this.ledger && !this.stopped;
    this.stop('cancelled','服务关闭，本轮已停止');
  }
  stop(state:'cancelled'|'paused',note:string) {
    if (this.stopped) return;
    this.stopped={state,note};
    if(!this.suspending && state==='cancelled')this.ledger?.stopping();
    this.ledger?.wake();
    for (const id of this.tasks) this.s.tasks.abortTurn(id);
  }
  private check() {
    if (this.stopped) throw Errors.invalidState('讨论已停止');
    this.ledger?.checkProgress();
  }
  private progress(advanced:boolean) {
    this.stalled=advanced?0:this.stalled+1;
    if (this.stalled>=2) throw Errors.invalidState('连续两次没有新进展，请制作人调整任务');
  }
  private async speak(taskId:string,roleId:string,prompt:string,stage:'讨论'|'拆单'|'汇总',mayDelegate:boolean):Promise<RoomReply> {
    this.check();
    const ledger=this.ledger;
    if(!ledger)return this.invoke(taskId,roleId,prompt,stage,mayDelegate);
    let id=ledger.first(taskId,roleId,stage);
    let topic=prompt;
    for(;;){
      this.check();
      const a=ledger.read(id);
      if(a.state==='done')return RoomReply.parse(JSON.parse(a.reply!));
      if(a.state==='question'||a.state==='failed'){
        const next=ledger.next(id);
        if(next){
          if(next.answer!==null)topic=prompt+'\n本岗位此前请示：'+next.text+'\n制作人对此问题的答复：'+next.answer;
          id=next.id;continue;
        }
      }
      if(a.state==='ready'){

        try{
          ledger.checkAccess(taskId);
          const reply=await this.invoke(taskId,roleId,topic,stage,mayDelegate,a);
          if(!reply.question)return reply;
        }catch(error){
          if(this.stopped)throw error;
          // 名额与权限可以在排队中变化。只有尚未调用的尝试能保留为同一条待办。
          if(error instanceof AppError && [403,404,409,429].includes(error.status) && ledger.blockIfReady(id,error.message))continue;
          if(a.previousId && ledger.failSettled(id))continue;
          throw error;
        }
        continue;
      }
      if(a.state==='unknown'){
        this.s.db.run("UPDATE room_rounds SET state='paused',note='执行结果待核对' WHERE id=?",this.id);
        this.s.tasks.roomStatus(taskId,'paused');
      }
      await ledger.wait();
    }
  }
  private async invoke(taskId:string,roleId:string,prompt:string,stage:'讨论'|'拆单'|'汇总',mayDelegate:boolean,attempt?:ReturnType<RoomLedger['read']>) {
    this.check();
    const prior=this.room.rounds.slice(-3).map(r=>({议题:r.text,结论:r.posts.at(-1)?.text,请示:r.note}));
    // 拆单时告诉主理人各岗位实际负责什么、使用哪个模型及请求上限。
    const members=mayDelegate ? this.room.members.flatMap(member=>{
      const role=findRole(this.s.db,member.id);
      if(!role?.enabled)return [];
      return [{...member,persona:role.persona.slice(0,500),agent:role.agent,model:role.independent?.selection.modelId??role.model,
        maxRequests:role.independent?.requestBudget.maxRequests,enabled:role.enabled}];
    }) : this.room.members;
    const job=this.ledger?.deliveries.job(taskId);
    const reading=job && JSON.parse(job.needs).length>0;
    const context={stage,roleId,topic:prompt,previous:job?'':JSON.stringify(prior).slice(0,8000),members,mayDelegate};
    const instruction='按岗位职责回答。只返回 JSON，summary 写结论，progress 表示是否取得新进展。需要制作人决定时把问题写入 question。'
      +(mayDelegate?'确需拆单时用 delegates 数组，每项含 roleId 与 prompt，可设 parallel 为 true。':'本次仅发言，不可转派。');
    const after=this.s.events.lastSeq();
    const batchHelp=stage==='拆单'&&attempt?' 若工作有前置，给同批每项唯一 workKey（字母开头），needs 列出同批前置 workKey，file 可指定该岗位允许交付的相对文件名，省略时只交付结论。由 Gateway 核验版本后交给下游。':'';
    const content=instruction+batchHelp+(reading?' 仅核对收到的材料，在 summary 记录结论。':'')+(attempt?' 可给问题附 options 字符串数组供制作人选择。':'')+'\n协作输入 '+JSON.stringify(context);
    const input=wrapProvenance('delegated','讨论室调度',content);
    const resumed=attempt && (attempt.previousId!==null || attempt.revision>1);
    const automatic=this.restored || !!resumed || stage==='汇总' || this.posts.length>0;
    const selected=reading?await this.ledger!.deliveries.prepare(job):null;
    this.check();
    await this.s.tasks.roomTurn(taskId,input,automatic,
      attempt ? {
        check:()=>{this.check();this.ledger!.checkAccess(taskId);},
        ...(selected && job?{verifyInputs:async()=>{
          const verified=await this.ledger!.deliveries.prepare(job);
          if(JSON.stringify(verified.inputs)!==JSON.stringify(selected.inputs))throw Errors.conflict('依据在排队期间变化，请重新核对');
          this.check();
          return wrapProvenance('external_data','指定版本的岗位交付',JSON.stringify(verified.contents));
        }}:{}),
        claim:actual=>this.ledger!.claim(attempt,actual,selected?.contents),
        settled:()=>{this.s.db.run("UPDATE room_attempts SET settled=1 WHERE id=? AND state='running'",attempt.id);},
      } : undefined);
    this.check();
    const reply=decodeRoomReply(this.s.events.completedMessages(taskId,1,after)[0]?.text ?? '');
    const changes=await this.s.tasks.workspaceOperation(taskId,m=>m.diff(taskId));
    const paths=new Set([...changes.files.map(f=>f.path),...taskFiles(this.s.db,taskId).map(f=>f.path)]);
    const clean=await this.s.longMemory.historyCleaner(taskId);
    const files=await Promise.all([...paths].slice(0,100).map(path=>clean(path)));
    for (const order of reply.delegates){
      order.prompt=await clean(order.prompt);
      if(order.file && await clean(order.file)!==order.file)throw Errors.invalidState('交付文件名无法安全引用');
    }
    const summaryText=reply.summary ? await clean(reply.summary) : '';
    const questionText=reply.question ? await clean(reply.question) : '';
    const result=questionText && summaryText && questionText!==summaryText
      ? `${summaryText}\n\n请示：${questionText}`
      : (questionText || summaryText);
    this.check();
    const savePost=()=>{
      this.posts.push({taskId,roleId,text:result,kind:questionText?'question':stage==='汇总'?'summary':'reply',files});
      this.s.db.run('UPDATE room_rounds SET posts=? WHERE id=?',JSON.stringify(this.posts),this.id);
    };
    if(attempt && this.ledger){
      if(reply.options)reply.options=await Promise.all(reply.options.map(async v=>hidePaths(await clean(v))));
      if(reply.summary)reply.summary=summaryText;
      if(reply.question)reply.question=hidePaths(questionText);
      const roleName=reply.question?hidePaths(await clean(this.room.members.find(m=>m.id===roleId)?.name??'岗位')):'';
      this.check();
      if(!questionText && reply.delegates.length && !mayDelegate)throw Errors.invalidState('本轮没有开放继续委派，已停止');
      const key=normalize(result+' '+files.join(' '));
      const progress=stage==='讨论' && mayDelegate && !questionText ? (reply.progress&&key?digest(key):null):undefined;
      const output=job?await this.ledger.deliveries.output(taskId,reply):null;
      this.check();
      this.ledger.complete(attempt,reply,savePost,roleName,progress,output);
      return reply;
    }else savePost();
    if (questionText) {
      this.s.tasks.roomStatus(taskId,'paused');
      const roleName=this.room.members.find(m=>m.id===roleId)?.name??'岗位';
      this.questionNotice=`待你决定：${roleName} 请示 — ${questionText.slice(0,200)}`;
      throw Errors.invalidState('岗位需要制作人决定：'+questionText);
    }
    // 固定名单会审与最终汇总有明确终点；只有自动拆出的工作计入无进展熔断。
    if (stage==='讨论' && mayDelegate) {
      const key=normalize(result+' '+files.join(' '));
      this.progress(reply.progress && !!key && !this.results.has(key));
      this.results.add(key);
    }
    if (reply.delegates.length && !mayDelegate) throw Errors.invalidState('本轮没有开放继续委派，已停止');
    return reply;
  }
  private duplicate(parentId:string,position:number){
    if(this.ledger)this.ledger.duplicate('duplicate:'+parentId+':'+position);
    else this.progress(false);
  }
  private async delegate(parentId:string,path:string[],order:Order,allowSplit:boolean,position=0) {
    this.check();
    if (!this.room.members.some(m=>m.id===order.roleId)) throw Errors.invalidState('委派目标不在本室');
    if (path.includes(order.roleId) || path.length>2) throw Errors.invalidState('委派形成循环或超过两层，已停止');
    const key=requestIdentity(order);
    const requestKey=this.ledger?digest(key):null;
    // 具名工作的绑定与子任务同时写入。旧 v39 轮次的 request_key 由文案生成，也按原绑定恢复。
    const existing=requestKey && (order.workKey
      ? this.s.db.get<{task_id:string;parent_id:string}>('SELECT l.task_id,l.parent_id FROM room_jobs j JOIN task_links l ON l.task_id=j.task_id AND l.round_id=j.round_id WHERE j.round_id=? AND j.work_key=?',this.id,order.workKey)
      : this.s.db.get<{task_id:string;parent_id:string}>('SELECT task_id,parent_id FROM task_links WHERE round_id=? AND request_key=?',this.id,requestKey));
    if (this.requests.has(key) || (existing && existing.parent_id!==parentId)) { this.duplicate(parentId,position); return; }
    if (this.requests.size>=6) throw Errors.invalidState('本轮已达到六次委派上限，请制作人确认下一步');
    this.requests.add(key);
    this.s.tasks.roomStatus(parentId,'waiting');
    const parent=this.s.tasks.get(parentId);
    const constrain=(role:Role):Role=>{
      const tools=this.s.mcp.taskConnections(parentId,parent.agent).servers.filter(v=>v.activeForTask);
      const skills=this.s.skills.taskSkills(parentId,parent.agent).skills.filter(v=>v.activeForTask);
      return {...role,permission:order.needs?.length||parent.permission==='readonly'||role.permission==='readonly'?'readonly':'ask',
        serverIds:role.serverIds.filter(id=>tools.some(s=>s.id===id)),skillIds:role.skillIds.filter(id=>skills.some(s=>s.id===id))};
    };
    const child=existing?this.s.tasks.get(existing.task_id):await this.s.tasks.create(CreateTaskBody.parse({projectId:parent.projectId,roleId:order.roleId,title:order.prompt.slice(0,100),prompt:order.prompt,source:'delegated',deferPrompt:true}),{
      constrain,link:id=>{
        this.check();
        if(this.ledger && this.s.db.get<{n:number}>('SELECT count(*) AS n FROM task_links WHERE round_id=?',this.id)!.n>=6)
          throw Errors.invalidState('本轮已达到六次委派上限，请制作人确认下一步');
        this.s.db.run('INSERT INTO task_links(task_id,parent_id,round_id,role_id,request_key) VALUES(?,?,?,?,?)',id,parentId,this.id,order.roleId,requestKey);
        if(order.workKey)this.ledger!.deliveries.bind(order.workKey,id);
        this.tasks.add(id);
      },
    });
    this.check();
    if (child.workspace?.state!=='ready' || !['worktree','copy'].includes(child.workspace.kind)) throw Errors.invalidState('子任务工作副本尚未就绪');
    if(order.needs?.length && this.ledger){
      const job=this.ledger.deliveries.job(child.id)!;
      while(this.ledger.deliveries.waiting(job)){this.check();await this.ledger.wait();}
    }
    const result=await this.speak(child.id,order.roleId,order.prompt,'讨论',allowSplit);
    if (result.delegates.length) {
      await this.dispatch(child.id,[...path,order.roleId],result);
      await this.speak(child.id,order.roleId,this.material(order.prompt,child.id),'汇总',false);
      this.s.tasks.roomStatus(child.id,'review');
    }
  }
  private async dispatch(parentId:string,path:string[],reply:RoomReply) {
    const named=namedBatch(reply.delegates,this.room.members.map(m=>m.id),this.room.leadId);
    if(named){
      if(!this.ledger || parentId!==this.room.taskId)throw Errors.invalidState('具名拆单只能由本轮主理人发起');
      this.ledger.deliveries.register(named);
    }
    const orders=named??reply.delegates;
    const run=(o:Order)=>this.delegate(parentId,path,o,!named,orders.indexOf(o));
    if (!reply.parallel) { for (const o of orders) await run(o); return; }
    // 并行拆单前先按与串行一致的规则去重与切齐 6 次上限，避免批次内重复或超限项抢先中断首个合法子任务。
    const seenInBatch=new Set<string>();
    const unique:Order[]=[];
    const duplicates:Order[]=[];
    for (const order of orders) {
      const key=requestIdentity(order);
      if (this.requests.has(key) || seenInBatch.has(key)) { duplicates.push(order); continue; }
      seenInBatch.add(key);
      unique.push(order);
    }
    const roomLeft=Math.max(0,6-this.requests.size);
    const toRun=unique.slice(0,roomLeft);
    const overflowed=unique.length>roomLeft;
    if (toRun.length) {
      const results=await Promise.allSettled(toRun.map(o=>run(o).catch(err=>{this.stop('paused',err instanceof Error?err.message:'委派失败');throw err;})));
      const failure=results.find(r=>r.status==='rejected'); if (failure?.status==='rejected') throw failure.reason;
    }
    for (const order of duplicates) this.duplicate(parentId,reply.delegates.indexOf(order));
    if (overflowed) throw Errors.invalidState('本轮已达到六次委派上限，请制作人确认下一步');
  }
  private material(topic:string,parentId=this.room.taskId) {
    let posts=this.posts;
    if (parentId!==this.room.taskId) {
      const children=this.s.db.all<{task_id:string}>('SELECT task_id FROM task_links WHERE round_id=? AND parent_id=?',this.id,parentId);
      const scope=new Set([parentId,...children.map(child=>child.task_id)]);
      posts=posts.filter(post=>scope.has(post.taskId));
    }
    // 给每次发言留出份额；裁剪字段后再编码，末位岗位和 JSON 边界都能保留。
    const share=Math.max(64,Math.floor(48000/Math.max(1,posts.length))-2);
    const notes=posts.map(post=>{
      const note={岗位:post.roleId,结论:post.text,文件:post.files};
      for (let budget=Math.floor(share/2);budget>0&&JSON.stringify(note).length>share;budget=Math.floor(budget/2)) {
        note.结论=clipBytes(post.text,budget);
        let used=0;
        note.文件=post.files.filter(file=>{used+=JSON.stringify(file).length+1;return used<=budget;});
        if(note.文件.length<post.files.length)note.文件.push('…（其余文件已省略）');
      }
      if (JSON.stringify(note).length>share) { note.文件=[]; note.结论=clipBytes(post.text,Math.max(0,share-48)); }
      return note;
    });
    return topic+'\n岗位发言与文件改动（引用）\n'+JSON.stringify(notes);
  }
  async run() {
    const {taskId,leadId,members}=this.room;
    const {mode,targetId,text,split}=this.input;
    try {
      if (mode==='review') {
        for (const member of members) {
          const topic=this.material(text);
          if (member.id===leadId) await this.speak(taskId,leadId,topic,'讨论',false);
          else await this.delegate(taskId,[leadId],{roleId:member.id,prompt:topic},false);
        }
        await this.speak(taskId,leadId,this.material(text),'汇总',false);
      } else if (mode==='mention' && targetId!==leadId) {
        await this.delegate(taskId,[leadId],{roleId:targetId!,prompt:text},false);
      } else {
        const reply=await this.speak(taskId,leadId,text,split?'拆单':'讨论',split);
        if (reply.delegates.length) {
          await this.dispatch(taskId,[leadId],reply);
          await this.speak(taskId,leadId,this.material(text),'汇总',false);
        }
      }
      this.check();
      this.s.db.tx(()=>{
        this.s.db.run("UPDATE room_rounds SET state='done',note='' WHERE id=?",this.id);
        this.ledger?.finish('done');
      });
    } catch (error) { this.stop('paused',error instanceof Error?error.message:'讨论中断，请查看任务'); }
    finally {
      if(this.suspending)return;
      if (this.stopped) for (const id of this.tasks) {
        if (id!==taskId && ['waiting','draft'].includes(this.s.tasks.get(id).status)) this.s.tasks.roomStatus(id,'paused');
      }
      this.s.db.tx(() => {
        if (this.stopped) {
          const unknown=this.ledger?.finish(this.stopped.state);
          this.s.db.run('UPDATE room_rounds SET state=?,note=? WHERE id=?',unknown?'paused':this.stopped.state,unknown?'停止结果待核对':this.stopped.note,this.id);
        }
        this.s.tasks.roomStatus(taskId,this.stopped?'paused':'review');
        if (this.stopped?.state==='paused' && this.questionNotice) {
          this.s.events.append({type:'session.notice',taskId,sessionId:null,data:{level:'warn',text:this.questionNotice}});
        }
      });
    }
  }
}
