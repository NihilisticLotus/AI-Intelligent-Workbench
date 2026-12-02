import { CreateTaskBody, Room, RoomReply, type CreateRoom, type Role, type RoomTurn } from '@aic/protocol';
import type { Services } from './services';
import { getRole } from './roles';
import { clipBytes } from './handoff/budget';
import { taskFiles } from './task-files';
import { readRoomRound } from './room-history';
import { Errors, newId } from './util';
import { wrapProvenance } from './security/provenance';

type Round = Room['rounds'][number];
type Post = Round['posts'][number];
type RoundRow = Pick<Round,'id'|'text'|'mode'|'state'|'note'> & {posts:string};
type Order = RoomReply['delegates'][number];
const normalize = (value:string) => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ');

export function decodeRoomReply(raw:string):RoomReply {
  const text=raw.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i,'$1');
  if (!text.startsWith('{')) throw Errors.invalidState('岗位未返回约定的结论或请示格式，请制作人查看发言任务');
  try { return RoomReply.parse(JSON.parse(text)); }
  catch { throw Errors.invalidState('岗位返回的协作指令格式无效，已暂停等待制作人'); }
}

export class Rooms {
  private active=new Map<string,RoomRound>();
  constructor(private s:Services) {
    s.db.run("UPDATE room_rounds SET state='paused', note='服务重启，本轮已停止，请核对已有结果。' WHERE state='running'");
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
    if (this.active.has(taskId) || ['running','queued','waiting','merged','discarded'].includes(parent.status)) throw Errors.invalidState('当前任务不能开始新一轮讨论');
    if (input.targetId && !room.members.some(m=>m.id===input.targetId)) throw Errors.badRequest('点名岗位必须是本室成员');
    const round=new RoomRound(this.s,room,input);
    this.active.set(taskId,round);
    round.done=round.run().finally(()=>this.active.delete(taskId));
    return this.get(taskId,recent?1:undefined)!;
  }
  private activeRound(taskId:string) {
    const root=this.active.get(taskId);
    if (root) return root;
    const link=this.s.db.get<{room_id:string;round_id:string}>('SELECT room_id,round_id FROM room_rounds JOIN task_links ON room_rounds.id=round_id WHERE task_links.task_id=?',taskId);
    const round=link && this.active.get(link.room_id);
    return round && round.id===link?.round_id ? round : undefined;
  }
  busy(taskId:string) { return !!this.activeRound(taskId); }
  cancel(taskId:string) {
    const round=this.activeRound(taskId);
    round?.stop('cancelled','制作人已停止本轮讨论');
    return round?.done;
  }
  async close() {
    const rounds=[...this.active.values()];
    rounds.forEach(r=>r.stop('cancelled','服务关闭，本轮已停止'));
    await Promise.allSettled(rounds.map(r=>r.done));
  }
}

class RoomRound {
  readonly id=newId('round');
  done?:Promise<void>;
  private stopped?:{state:'cancelled'|'paused';note:string};
  private tasks=new Set<string>();
  private requests=new Set<string>();
  private results=new Set<string>();
  private stalled=0;
  private posts:Post[]=[];
  private questionNotice?:string;
  constructor(private s:Services,private room:Room,private input:RoomTurn) {
    this.tasks.add(room.taskId);
    s.db.run("INSERT INTO room_rounds(id,room_id,text,mode,state) VALUES(?,?,?,?,'running')",this.id,room.taskId,input.text,input.mode);
  }
  stop(state:'cancelled'|'paused',note:string) {
    if (this.stopped) return;
    this.stopped={state,note};
    for (const id of this.tasks) this.s.tasks.abortTurn(id);
  }
  private check() { if (this.stopped) throw Errors.invalidState('讨论已停止'); }
  private progress(advanced:boolean) {
    this.stalled=advanced?0:this.stalled+1;
    if (this.stalled>=2) throw Errors.invalidState('连续两次没有新进展，请制作人调整任务');
  }
  private async speak(taskId:string,roleId:string,prompt:string,stage:'讨论'|'拆单'|'汇总',mayDelegate:boolean) {
    this.check();
    const prior=this.room.rounds.slice(-3).map(r=>({议题:r.text,结论:r.posts.at(-1)?.text,请示:r.note}));
    // 拆单时告诉主理人各岗位实际负责什么、使用哪个模型及请求上限。
    const members=mayDelegate ? this.room.members.map(member=>{
      const role=getRole(this.s.db,member.id);
      return {...member,persona:role.persona.slice(0,500),agent:role.agent,model:role.independent?.selection.modelId??role.model,
        maxRequests:role.independent?.requestBudget.maxRequests,enabled:role.enabled};
    }).filter(member=>member.enabled) : this.room.members;
    const context={stage,roleId,topic:prompt,previous:JSON.stringify(prior).slice(0,8000),members,mayDelegate};
    const instruction='按岗位职责回答。只返回 JSON，summary 写结论，progress 表示是否取得新进展。需要制作人决定时把问题写入 question。'
      +(mayDelegate?'确需拆单时用 delegates 数组，每项含 roleId 与 prompt，可设 parallel 为 true。':'本次仅发言，不可转派。');
    const after=this.s.events.lastSeq();
    const content=instruction+'\n协作输入 '+JSON.stringify(context);
    await this.s.tasks.roomTurn(taskId,wrapProvenance('delegated','讨论室调度',content),stage==='汇总' || this.posts.length>0);
    this.check();
    const reply=decodeRoomReply(this.s.events.completedMessages(taskId,1,after)[0]?.text ?? '');
    const changes=await this.s.tasks.workspaceOperation(taskId,m=>m.diff(taskId));
    const paths=new Set([...changes.files.map(f=>f.path),...taskFiles(this.s.db,taskId).map(f=>f.path)]);
    const clean=await this.s.longMemory.historyCleaner(taskId);
    const files=await Promise.all([...paths].slice(0,100).map(path=>clean(path)));
    for (const order of reply.delegates) order.prompt=await clean(order.prompt);
    const summaryText=reply.summary ? await clean(reply.summary) : '';
    const questionText=reply.question ? await clean(reply.question) : '';
    const result=questionText && summaryText && questionText!==summaryText
      ? `${summaryText}\n\n请示：${questionText}`
      : (questionText || summaryText);
    this.check();
    this.posts.push({taskId,roleId,text:result,kind:questionText?'question':stage==='汇总'?'summary':'reply',files});
    this.s.db.run('UPDATE room_rounds SET posts=? WHERE id=?',JSON.stringify(this.posts),this.id);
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
  private async delegate(parentId:string,path:string[],order:Order,allowSplit:boolean) {
    this.check();
    if (!this.room.members.some(m=>m.id===order.roleId)) throw Errors.invalidState('委派目标不在本室');
    if (path.includes(order.roleId) || path.length>2) throw Errors.invalidState('委派形成循环或超过两层，已停止');
    const key=order.roleId+'\n'+normalize(order.prompt);
    if (this.requests.has(key)) { this.progress(false); return; }
    if (this.requests.size>=6) throw Errors.invalidState('本轮已达到六次委派上限，请制作人确认下一步');
    this.requests.add(key);
    this.s.tasks.roomStatus(parentId,'waiting');
    const parent=this.s.tasks.get(parentId);
    const constrain=(role:Role):Role=>{
      const tools=this.s.mcp.taskConnections(parentId,parent.agent).servers.filter(v=>v.activeForTask);
      const skills=this.s.skills.taskSkills(parentId,parent.agent).skills.filter(v=>v.activeForTask);
      return {...role,permission:parent.permission==='readonly'||role.permission==='readonly'?'readonly':'ask',
        serverIds:role.serverIds.filter(id=>tools.some(s=>s.id===id)),skillIds:role.skillIds.filter(id=>skills.some(s=>s.id===id))};
    };
    const child=await this.s.tasks.create(CreateTaskBody.parse({projectId:parent.projectId,roleId:order.roleId,title:order.prompt.slice(0,100),prompt:order.prompt,source:'delegated',deferPrompt:true}),{
      constrain,link:id=>{
        this.check();
        this.s.db.run('INSERT INTO task_links(task_id,parent_id,round_id,role_id) VALUES(?,?,?,?)',id,parentId,this.id,order.roleId);
        this.tasks.add(id);
      },
    });
    this.check();
    if (child.workspace?.state!=='ready' || !['worktree','copy'].includes(child.workspace.kind)) throw Errors.invalidState('子任务工作副本尚未就绪');
    const result=await this.speak(child.id,order.roleId,order.prompt,'讨论',allowSplit);
    if (result.delegates.length) {
      await this.dispatch(child.id,[...path,order.roleId],result);
      await this.speak(child.id,order.roleId,this.material(order.prompt,child.id),'汇总',false);
      this.s.tasks.roomStatus(child.id,'review');
    }
  }
  private async dispatch(parentId:string,path:string[],reply:RoomReply) {
    const run=(o:Order)=>this.delegate(parentId,path,o,true);
    if (!reply.parallel) { for (const o of reply.delegates) await run(o); return; }
    // 并行拆单前先按与串行一致的规则去重与切齐 6 次上限，避免批次内重复或超限项抢先中断首个合法子任务。
    const seenInBatch=new Set<string>();
    const unique:Order[]=[];
    let duplicates=0;
    for (const order of reply.delegates) {
      const key=order.roleId+'\n'+normalize(order.prompt);
      if (this.requests.has(key) || seenInBatch.has(key)) { duplicates++; continue; }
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
    for (let i=0;i<duplicates;i++) this.progress(false);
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
      this.s.db.run("UPDATE room_rounds SET state='done' WHERE id=?",this.id);
    } catch (error) { this.stop('paused',error instanceof Error?error.message:'讨论中断，请查看任务'); }
    finally {
      if (this.stopped) for (const id of this.tasks) {
        if (id!==taskId && ['waiting','draft'].includes(this.s.tasks.get(id).status)) this.s.tasks.roomStatus(id,'paused');
      }
      this.s.db.tx(() => {
        if (this.stopped) this.s.db.run('UPDATE room_rounds SET state=?,note=? WHERE id=?',this.stopped.state,this.stopped.note,this.id);
        this.s.tasks.roomStatus(taskId,this.stopped?'paused':'review');
        if (this.stopped?.state==='paused' && this.questionNotice) {
          this.s.events.append({type:'session.notice',taskId,sessionId:null,data:{level:'warn',text:this.questionNotice}});
        }
      });
    }
  }
}
