import { createHash } from 'node:crypto';
import { MemoryEntry, MemoryInput, MemoryState, memoryLabels, type Role } from '@aic/protocol';
import type { Db } from './db';
import type { SecretService } from './secrets';
import { HandoffRedactor } from './handoff/redact';
import { wrapProvenance } from './security/provenance';
import { scanSkillPackage } from './skills/scanner';
import { Errors, newId } from './util';

export const hashText = (text:string) => createHash('sha256').update(text).digest('hex');
const columns = 'id,project_id AS projectId,category,title,content,content_hash AS contentHash,links_json,hit_count AS hitCount,last_used_at AS lastUsedAt,archived_at AS archivedAt,updated_at AS updatedAt';
const limitFor = (project:string|null) => project === null ? 1400 : 2200;
const size = (text:string) => [...text].length;
const line = (m:MemoryInput) => `- ${m.title}：${m.content}`;
const entry = (row:Record<string,unknown>) => {
  const {links_json,...fields}=row;
  return MemoryEntry.parse({...fields,links:JSON.parse(String(links_json))});
};
export function safeInstructions(text:string) {
  const report=scanSkillPackage([{path:'SKILL.md',content:text}]);
  const finding=report.findings.find(f=>f.severity==='danger');
  if (finding) throw Errors.badRequest('安全扫描拦截了此内容：'+finding.title);
}
export async function redactorFor(secrets:SecretService|undefined,text:string) {
  return new HandoffRedactor(await secrets?.forRedaction(text) ?? []);
}
export function hidePaths(text:string) {
  return text.replace(/(?:file:\/\/\/|[a-z]:[\\/]|\\\\|~[\\/]|(?<!\w)\/(?!\/))[^\r\n，。；<>]*/gi,'（已隐藏路径）');
}
type Revision = {id:number;entryId:string;title:string;action:string;at:number;before_json:string|null;undo_of:number|null};

export class LongMemory {
  historyRedactor?: (taskId:string)=>Promise<{clean:(text:string)=>Promise<string>}>;
  async historyCleaner(taskId:string) {
    if (this.historyRedactor) return (await this.historyRedactor(taskId)).clean;
    return async (text:string)=>(await redactorFor(this.secrets,text)).text(text);
  }
  constructor(readonly db:Db, readonly secrets?:SecretService) {}
  active(project:string|null) {
    return this.db.all(`SELECT ${columns} FROM memory_entries WHERE project_id IS ? AND archived_at IS NULL ORDER BY rowid`,project).map(entry);
  }
  get(id:string) {
    const row=this.db.get(`SELECT ${columns} FROM memory_entries WHERE id=?`,id);
    if (!row) throw Errors.notFound('找不到这条记忆');
    return entry(row);
  }
  private history(project:string|null) {
    return this.db.all<Revision>(`SELECT r.id,r.entry_id AS entryId,r.title,r.action,r.at,r.before_json,r.undo_of FROM memory_revisions r
      JOIN memory_entries e ON e.id=r.entry_id WHERE e.project_id IS ? ORDER BY r.id DESC`,project);
  }
  state(project:string|null):MemoryState {
    const items=this.active(project);
    const history=this.history(project);
    const undone=new Set(history.map(r=>r.undo_of));
    const seen=new Set<string>();
    const revisions=history.map(r=>{
      const canUndo=r.undo_of===null && !undone.has(r.id) && !seen.has(r.entryId);
      if (canUndo) seen.add(r.entryId);
      return {id:String(r.id),entryId:r.entryId,title:r.title,action:r.action,at:r.at,canUndo};
    });
    const candidates=items.flatMap(m=>{
      const duplicate=items.some(other=>other.id!==m.id && (other.contentHash===m.contentHash || other.title===m.title));
      const cold=m.hitCount===0 || (m.lastUsedAt??m.updatedAt)<Date.now()-30*86400000;
      return duplicate || cold ? [{id:m.id,reason:duplicate?'标题或正文重复':m.hitCount===0?'尚未被检索命中':'近 30 天未命中'}] : [];
    });
    const markdown=Object.entries(memoryLabels).flatMap(([category,label])=>{
      const group=items.filter(m=>m.category===category);
      return group.length ? ['## '+label,...group.map(line),''] : [];
    }).join('\n');
    return {items,revisions,used:size(items.map(line).join('\n')),limit:limitFor(project),markdown,candidates};
  }
  async clean(input:MemoryInput) {
    safeInstructions(input.title+'\n'+input.content);
    const redact=await redactorFor(this.secrets,input.title+'\n'+input.content);
    return MemoryInput.parse({...input,title:redact.text(input.title),content:redact.text(input.content)});
  }
  async write(project:string|null,input:MemoryInput,id?:string) {
    const clean=await this.clean(input);
    return this.db.tx(()=>this.put(project,clean,id));
  }
  put(project:string|null,input:MemoryInput,id?:string) {
    if ((input.category==='producer_pref') !== (project===null)) throw Errors.badRequest('制作人偏好只保存在全局区域');
    if (project!==null && !this.db.get('SELECT id FROM projects WHERE id=?',project)) throw Errors.notFound('项目不存在');
    const before=id?this.get(id):null;
    if (before && (before.projectId!==project || before.archivedAt!==null)) throw Errors.conflict('记忆范围或状态已变化');
    const key=id??newId('memory');
    this.save(key,project,input,null);
    this.record(key,input.title,before?'编辑':'新增',before);
    return this.get(key);
  }
  private save(id:string,project:string|null,input:MemoryInput,archived:number|null) {
    const links=[...new Set([...input.content.matchAll(/\[\[([^\[\]\r\n]{1,100})\]\]/g)].map(m=>m[1]!.trim()).filter(Boolean))];
    this.db.run(`INSERT INTO memory_entries(id,project_id,category,title,content,content_hash,links_json,archived_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET category=excluded.category,title=excluded.title,content=excluded.content,
      content_hash=excluded.content_hash,links_json=excluded.links_json,archived_at=excluded.archived_at,updated_at=excluded.updated_at`,
      id,project,input.category,input.title,input.content,hashText(input.content),JSON.stringify(links),archived,Date.now());
    const used=size(this.active(project).map(line).join('\n'));
    if (used>limitFor(project)) throw Errors.badRequest(`容量超出 ${used-limitFor(project)} 字，请先缩短正文或归档记忆（上限 ${limitFor(project)} 字）`);
  }
  private record(id:string,title:string,action:string,before:MemoryEntry|null,undoOf:number|null=null) {
    this.db.run('INSERT INTO memory_revisions(entry_id,title,action,before_json,undo_of,at) VALUES(?,?,?,?,?,?)',id,title,action,before?JSON.stringify(before):null,undoOf,Date.now());
  }
  archive(id:string,action='归档') {
    this.db.tx(()=>{
      const before=this.get(id);
      if (before.archivedAt!==null) throw Errors.conflict('记忆已经归档');
      this.db.run('UPDATE memory_entries SET archived_at=?,updated_at=? WHERE id=?',Date.now(),Date.now(),id);
      this.record(id,before.title,action,before);
    });
  }
  async undo(project: string | null, revision: string) {
    const record = this.history(project).find(item => String(item.id) === revision);
    const canUndo = () => this.state(project).revisions.some(item => item.id === revision && item.canUndo);
    if (!record || !canUndo()) throw Errors.conflict('请先撤销这条记忆较新的修改');
    const previous = record.before_json ? MemoryEntry.parse(JSON.parse(record.before_json)) : null;
    const current = this.get(record.entryId);
    const { category, title, content } = previous ?? current;
    const input = { category, title, content };
    const restored = previous && previous.archivedAt === null ? await this.clean(input) : input;
    this.db.tx(() => {
      if (!canUndo()) throw Errors.conflict('修订已变更，请刷新历史');
      this.save(current.id, project, restored, previous ? previous.archivedAt : Date.now());
      this.record(current.id, current.title, '撤销'+record.action, current, record.id);
    });
  }
  async tidy(project:string|null,ids:string[],action:'archive'|'merge') {
    const items=[...new Set(ids)].map(id=>this.get(id));
    if (items.some(m=>m.projectId!==project || m.archivedAt!==null)) throw Errors.badRequest('只能整理当前区域的有效记忆');
    const first=items[0]!;
    if (action==='merge' && items.length<2) throw Errors.badRequest('请选择至少两条记忆合并');
    const merged=action==='merge' ? await this.clean({category:first.category,title:first.title,content:[...new Set(items.map(m=>m.content))].join('\n')}) : null;
    this.db.tx(()=>{
      for (const item of items) if (JSON.stringify(this.get(item.id))!==JSON.stringify(item)) throw Errors.conflict('条目已变化，请刷新');
      for (const item of merged?items.slice(1):items) this.archive(item.id);
      if (merged) this.put(project,merged,first.id);
    });
  }
  freeze(taskId:string,sessionId:string) {
    const existing=this.db.get<{memory_prefix:string|null}>('SELECT memory_prefix FROM sessions WHERE id=? AND task_id=?',sessionId,taskId);
    if (!existing) throw Errors.notFound('会话不属于当前任务');
    if (existing.memory_prefix!==null) return existing.memory_prefix;
    // v31 及更早的独立会话已经发过消息，当时的长期记忆前缀为空。
    if (this.db.get('SELECT 1 FROM independent_turns WHERE session_id=? LIMIT 1',sessionId)) {
      this.db.run("UPDATE sessions SET memory_prefix='' WHERE id=?",sessionId);
      return '';
    }
    const task=this.db.get<{project_id:string;role_config:string|null}>('SELECT project_id,role_config FROM tasks WHERE id=?',taskId);
    if (!task) return '';
    const persona=task.role_config?(JSON.parse(task.role_config) as Role).persona:'';
    const notes=[...this.active(null),...this.active(task.project_id)].map(line).join('\n');
    const prefix=[persona&&wrapProvenance('delegated','岗位职责',persona),notes&&wrapProvenance('external_data','会话启动时的长期记忆',notes)].filter(Boolean).join('\n');
    this.db.run('UPDATE sessions SET memory_prefix=? WHERE id=? AND task_id=? AND memory_prefix IS NULL',prefix,sessionId,taskId);
    return prefix;
  }
  async search(taskId:string,raw:string,sessionId?:string) {
    const wrap=(s:string)=>wrapProvenance('external_data','项目记忆与历史检索',s);
    const q=raw.replace(/[\u0000-\u001f]/g,' ').trim().slice(0,120);
    const task=this.db.get<{project_id:string}>('SELECT project_id FROM tasks WHERE id=?',taskId);
    if (!q || !task) return wrap('请提供检索词与有效任务');
    const full=size(q)>=3;
    const pattern=full?'"'+q.replaceAll('"','""')+'"':q;
    const memoryFilter=full?'memory_fts MATCH ?':'instr(memory_fts.title||memory_fts.content,?)>0';
    const historyFilter=full?'session_search_fts MATCH ?':'instr(f.text,?)>0';
    const hits=this.db.all<{id:string}>(`SELECT e.id FROM memory_fts JOIN memory_entries e ON e.rowid=memory_fts.rowid
      WHERE (e.project_id IS NULL OR e.project_id=?) AND e.archived_at IS NULL AND ${memoryFilter} ORDER BY ${full?'rank':'e.rowid'} LIMIT 8`,task.project_id,pattern).map(r=>this.get(r.id));
    const scope=[...this.active(null),...this.active(task.project_id)];
    const neighbours=scope.filter(n=>!hits.some(h=>h.id===n.id) && hits.some(h=>h.links.includes(n.title)||n.links.includes(h.title))).slice(0,8);
    const found=[...hits,...neighbours];
    const fragments=this.db.all<{text:string;taskId:string}>(`SELECT f.text,f.task_id AS taskId FROM session_search_fts f JOIN tasks t ON t.id=f.task_id
      WHERE t.project_id=? AND ${historyFilter} AND (t.id<>? OR (? IS NOT NULL AND (
        EXISTS(SELECT 1 FROM events e WHERE e.seq=f.rowid AND e.session_id<>?) OR
        (f.rowid%3=-1 AND EXISTS(SELECT 1 FROM independent_checkpoints c WHERE c.rowid=(-f.rowid-1)/3 AND c.session_id<>?)) OR
        (f.rowid%3=-2 AND EXISTS(SELECT 1 FROM handoffs h WHERE h.rowid=(-f.rowid-2)/3 AND h.from_session_id<>?))
      ))) ORDER BY ${full?'rank':'f.rowid DESC'} LIMIT 8`,task.project_id,pattern,taskId,sessionId??null,sessionId??null,sessionId??null,sessionId??null);
    const text=[...found.map(line),...fragments.map(f=>f.text)].join('\n');
    const redact=await redactorFor(this.secrets,text);
    this.db.tx(()=>found.forEach(m=>this.db.run('UPDATE memory_entries SET hit_count=hit_count+1,last_used_at=? WHERE id=?',Date.now(),m.id)));
    const lines=found.map(m=>hidePaths(redact.text(line(m))));
    const cleaners=new Map<string,(text:string)=>Promise<string>>();
    for (const f of fragments) {
      if (!cleaners.has(f.taskId)) cleaners.set(f.taskId,await this.historyCleaner(f.taskId));
      const clean=await cleaners.get(f.taskId)!(f.text);
      lines.push('历史片段：'+hidePaths(clean).slice(0,800));
    }
    return wrap(lines.join('\n')||'没有匹配的记忆或历史片段');
  }
}
