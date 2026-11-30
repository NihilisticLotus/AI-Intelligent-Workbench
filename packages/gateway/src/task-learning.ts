import { CreateSkillBody, MemoryInput, SkillProposal, TaskLearning } from '@aic/protocol';
import type { Db } from './db';
import { LongMemory, hashText, redactorFor } from './long-memory';
import type { SkillService } from './skills/service';
import { Errors,newId } from './util';

type Trace = { type:string; text:string; title:string; ok:number|null };
function recent(db:Db,taskId:string):Trace[] {
  return db.all<Trace>(`SELECT e.type,coalesce((SELECT text FROM session_search_fts WHERE rowid=e.seq),'') AS text,
    coalesce((SELECT json_extract(s.payload,'$.title') FROM events s WHERE e.type='tool.end' AND s.task_id=e.task_id
      AND s.session_id IS e.session_id AND s.type='tool.start' AND s.seq<e.seq AND json_extract(s.payload,'$.toolId')=json_extract(e.payload,'$.toolId')
      ORDER BY s.seq DESC LIMIT 1),'') AS title,json_extract(e.payload,'$.ok') AS ok
    FROM events e WHERE task_id=? AND replay=0 AND type IN ('tool.end','message.done','message.user') ORDER BY seq DESC LIMIT 100`,taskId).reverse();
}
const compact=(s:string)=>s.trim().slice(0,300);
const pitfall=/踩坑|失败|报错|避坑|注意|异常|不能|记得/;
const decision=/决定|约定|统一|必须|采用|铁律|规范|验收|确认|优先/;

/** 生成候选不调用模型。调用方在原操作事务内落库，未确认的条目永远不进入冻结前缀。 */
export async function prepareSuggestions(memory:LongMemory,taskId:string,summary='') {
  const rows=recent(memory.db,taskId);
  const lines=[...rows.flatMap(r=>r.type==='tool.end' && r.ok===0 ? ['工具失败：'+(r.title||'执行工具')+' '+r.text] : r.text.split(/[\n。]/)),...summary.split(/[\n。]/)];
  const project = memory.db.get<{project_id:string}>('SELECT project_id FROM tasks WHERE id=?',taskId);
  const existing = new Set(project ? memory.active(project.project_id).map(entry=>entry.contentHash) : []);
  for (const row of memory.db.all<{content_hash:string}>('SELECT content_hash FROM memory_suggestions WHERE task_id=?',taskId)) existing.add(row.content_hash);
  const drafts:MemoryInput[]=[];
  const clean=await memory.historyCleaner(taskId);
  for (const raw of [...new Set(lines)].reverse()) {
    if (drafts.length>=6) break;
    if (!raw || (!pitfall.test(raw)&&!decision.test(raw))) continue;
    const content=compact(await clean(raw));
    const hash=hashText(content);
    if (!content || existing.has(hash)) continue;
    existing.add(hash);
    drafts.push({title:content.slice(0,32),content,category:pitfall.test(content)?'pitfall_tool':'project_rule'});
  }
  return ()=>{
    const project=memory.db.get<{project_id:string}>('SELECT project_id FROM tasks WHERE id=?',taskId);
    if (!project) return;
    const existing=new Set(memory.active(project.project_id).map(e=>e.contentHash));
    for (const draft of drafts) {
      const hash=hashText(draft.content);
      if (!existing.has(hash)) memory.db.run('INSERT OR IGNORE INTO memory_suggestions(id,task_id,draft,content_hash) VALUES(?,?,?,?)',newId('suggest'),taskId,JSON.stringify(draft),hash);
    }
  };
}

export class TaskLessons {
  constructor(readonly memory:LongMemory, readonly skills:SkillService) {}
  private get db() { return this.memory.db; }
  proposal(id:string) {
    const row=this.db.get(`SELECT id,name,target_id AS targetId,before_text AS before,markdown,scan_json,status,task_id AS taskId FROM skill_proposals WHERE id=?`,id);
    if (!row) throw Errors.notFound('技能草稿已清除');
    return SkillProposal.parse({...row,scan:JSON.parse(String(row.scan_json))});
  }
  state(taskId:string):TaskLearning {
    const task=this.db.get<{status:string;created_at:number;last_activity_at:number}>('SELECT * FROM tasks WHERE id=?',taskId);
    if (!task) throw Errors.notFound('任务不存在');
    const calls=this.db.get<{n:number}>("SELECT count(*) AS n FROM events WHERE task_id=? AND type='tool.start' AND replay=0",taskId)!.n;
    return {complex:['review','merged','failed','discarded'].includes(task.status) && (calls>=5 || task.last_activity_at-task.created_at>=15*60000),
      suggestions:this.db.all<{id:string;draft:string}>("SELECT id,draft FROM memory_suggestions WHERE task_id=? AND status='pending' ORDER BY rowid",taskId).map(r=>({...MemoryInput.parse(JSON.parse(r.draft)),id:r.id})),
      proposals:this.db.all<{id:string}>("SELECT id FROM skill_proposals WHERE task_id=? AND status='draft' ORDER BY rowid DESC",taskId).map(r=>this.proposal(r.id))};
  }
  async decideSuggestion(id:string,accept:boolean) {
    const row=this.db.get<{draft:string;project_id:string}>(`SELECT s.draft,t.project_id FROM memory_suggestions s JOIN tasks t ON t.id=s.task_id WHERE s.id=? AND s.status='pending'`,id);
    if (!row) throw Errors.conflict('这条建议已经处理');
    const draft=accept?await this.memory.clean(MemoryInput.parse(JSON.parse(row.draft))):null;
    this.db.tx(()=>{
      if (!this.db.run("UPDATE memory_suggestions SET status=? WHERE id=? AND status='pending'",accept?'accepted':'discarded',id).changes) throw Errors.conflict('建议已经处理');
      if (draft && !this.memory.active(row.project_id).some(m=>m.content===draft.content)) this.memory.put(row.project_id,draft);
    });
  }
  async propose(source:{taskId:string}|{memoryId:string},targetId?:string) {
    const target=targetId?this.skills.verifiedSkill(targetId):null;
    let name:string,body:string;
    if ('taskId' in source) {
      const task=this.db.get<{title:string}>('SELECT title FROM tasks WHERE id=?',source.taskId);
      if (!task) throw Errors.notFound('任务不存在');
      const clean=await this.memory.historyCleaner(source.taskId);
      name=(await clean(task.title)).slice(0,70)+'复盘';
      const rows=recent(this.db,source.taskId);
      for (const row of rows) {
        row.title=await clean(row.title);
        row.text=await clean(row.text);
      }
      const successes=rows.filter(r=>r.type==='tool.end' && r.ok).map(r=>compact(r.title+' '+r.text));
      const failures=rows.filter(r=>r.type==='tool.end' && !r.ok).map(r=>compact(r.title+' '+r.text));
      const decisions=rows.flatMap(r=>r.type==='tool.end'?[]:r.text.split(/[。\n]/)).filter(s=>decision.test(s)||pitfall.test(s)).map(compact);
      const section=(lines:string[],fallback:string)=>[...new Set(lines.filter(Boolean))].slice(-12).map((s,i)=>(i+1)+'. '+s).join('\n')||fallback;
      body='## 成功步骤\n'+section(successes,'尚无成功工具记录，请在复用前补充验证。')+'\n\n## 避坑与复核\n'+section(failures,'没有记录到工具失败。')+'\n\n## 决策与验收\n'+section(decisions,'沿用任务验收要求。');

    } else {
      const m=this.memory.get(source.memoryId);
      if (m.category!=='reusable_playbook' || m.archivedAt!==null) throw Errors.badRequest('只能把有效的可复用套路提炼为技能');
      // 关闭审核弹窗后，再次点击同一套路即可继续处理尚未采纳的草稿。
      const pending=this.db.get<{id:string}>("SELECT id FROM skill_proposals WHERE memory_id=? AND target_id IS ? AND status='draft' ORDER BY rowid DESC LIMIT 1",m.id,targetId??null);
      if (pending) return this.proposal(pending.id);
      name=m.title; body=m.content;
    }
    const redact=await redactorFor(this.memory.secrets,[name,body,target?.name,target?.markdown].join('\n'));
    name=redact.text(name);
    const before=redact.text(target?.markdown??'');
    const markdown=redact.text((target?before+'\n\n':'# '+name+'\n\n')+body);
    const scan=this.skills.scanContent({markdown,skillId:targetId,extraFiles:[]});
    const id=newId('proposal');
    this.db.run(`INSERT INTO skill_proposals(id,task_id,memory_id,target_id,base_hash,name,before_text,markdown,scan_json) VALUES(?,?,?,?,?,?,?,?,?)`,
      id,'taskId' in source?source.taskId:null,'memoryId' in source?source.memoryId:null,targetId??null,target?.contentHash??null,target?redact.text(target.name):name,before,markdown,JSON.stringify(scan));
    return this.proposal(id);
  }
  async decideProposal(id:string,accept:boolean) {
    if (accept) {
      const draft = this.proposal(id);
      const fields = [draft.name, draft.markdown];
      const redact = await redactorFor(this.memory.secrets, fields.join('\n'));
      if (fields.some(field => redact.text(field) !== field)) throw Errors.conflict('草稿需要重新脱敏，请丢弃后重新提炼');
    }
    return this.db.tx(()=>{
      const p=this.proposal(id);
      if (p.status!=='draft') throw Errors.conflict('这条草稿已处理');
      if (!accept) {this.db.run('DELETE FROM skill_proposals WHERE id=?',id);return;}
      if (p.targetId && this.skills.verifiedSkill(p.targetId).contentHash!==this.db.get('SELECT base_hash FROM skill_proposals WHERE id=?',id)?.base_hash) throw Errors.conflict('技能已修改，请重新生成草稿');
      const scan=this.skills.scanContent({markdown:p.markdown,skillId:p.targetId??undefined,extraFiles:[]});
      if (scan.riskLevel==='danger' || scan.hasScripts) throw Errors.badRequest('安全扫描发现高危内容或可执行脚本，无法采纳');
      const skill=p.targetId?this.skills.patch(p.targetId,{markdown:p.markdown}):this.skills.create(CreateSkillBody.parse({name:p.name,markdown:p.markdown}));
      this.db.run("UPDATE skill_proposals SET status='accepted',result_id=?,result_hash=? WHERE id=?",skill.id,skill.contentHash,id);
    });
  }
}
