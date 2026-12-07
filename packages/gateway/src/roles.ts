import { Role, RoleInput, type CreateTaskBody } from '@aic/protocol';
import type { z } from 'zod';
import type { Db } from './db';
import { Errors,newId } from './util';

export function findRole(db: Db, id: string) {
  const row = db.get<{config:string}>('SELECT config FROM roles WHERE id=?',id);
  if (!row) return null;
  const skillIds=db.all<{skill_id:string}>('SELECT skill_id FROM role_skills WHERE role_id=? ORDER BY position',id).map(r=>r.skill_id);
  const serverIds=db.all<{server_id:string}>('SELECT server_id FROM role_servers WHERE role_id=? ORDER BY position',id).map(r=>r.server_id);
  return Role.parse({ ...JSON.parse(row.config),id,skillIds,serverIds });
}
export function getRole(db: Db, id: string) {
  const role=findRole(db,id);
  if(!role)throw Errors.notFound('岗位已删除或不存在');
  return role;
}

export function listRoles(db: Db) {
  return db.all<{id:string}>('SELECT id FROM roles ORDER BY rowid').map(r => getRole(db,r.id));
}
export function saveRole(db: Db, config: RoleInput, id = newId('role')) {
  const {skillIds,serverIds,...settings}=config;
  if (settings.agent==='independent' && settings.enabled && !settings.independent) throw Errors.badRequest('请先选择独立服务与模型');
  if (settings.agent!=='independent' && settings.independent) throw Errors.badRequest('独立服务配置只用于独立 Agent');
  if (!['fake','independent'].includes(settings.agent) && !['ask','readonly'].includes(settings.permission)) throw Errors.badRequest('第三方 Agent 支持只读或需审批');
  return db.tx(()=>{
    db.run('INSERT INTO roles(id,config) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET config=excluded.config',id,JSON.stringify(settings));
    for (const [table,column,resources,ids] of [
      ['role_skills','skill_id','skills',skillIds],['role_servers','server_id','mcp_servers',serverIds],
    ] as const) {
      db.run(`DELETE FROM ${table} WHERE role_id=?`,id);
      [...new Set(ids)].forEach((key,position)=>{
        if (!db.get(`SELECT id FROM ${resources} WHERE id=?`,key)) throw Errors.badRequest('绑定的技能或工具已删除');
        db.run(`INSERT INTO ${table}(role_id,${column},position) VALUES(?,?,?)`,id,key,position);
      });
    }
    return getRole(db,id);
  });
}

export function inheritRole(body: z.infer<typeof CreateTaskBody>, role: Role) {
  if (!role.enabled) throw Errors.invalidState('这个岗位已停用');
  return { ...body, agent: role.agent, model: role.independent ? null : role.model, effort: role.independent ? null : role.effort, permission: role.permission,
    profileId: null, independent: role.independent ?? undefined };
}

/** 任务保存派发时的绑定集合，后续新增工具或删除岗位都不能意外扩大授权。 */
export function roleBindings(db: Db, taskId: string, kind: 'skillIds'|'serverIds'): Set<string> | null {
  const row = db.get<{role_config:string|null}>('SELECT role_config FROM tasks WHERE id=?',taskId);
  if (!row?.role_config) return null;
  const bound=new Set(Role.parse(JSON.parse(row.role_config))[kind]);
  if (!bound.size) return bound;
  const tools=kind==='serverIds';
  // 快照限定初始授权；运行期间祖先临时停用或失去挂载资格也要立即生效。
  const withheld=db.all<{id:string}>(`WITH RECURSIVE ancestors(id) AS (
    SELECT parent_id FROM task_links WHERE task_id=?
    UNION SELECT l.parent_id FROM task_links l JOIN ancestors a ON l.task_id=a.id
  ) SELECT DISTINCT resource.id FROM ancestors a JOIN tasks parent ON parent.id=a.id
    CROSS JOIN ${tools?'mcp_servers':'skills'} resource
    LEFT JOIN ${tools?'task_mcp_overrides':'task_skill_overrides'} o
      ON o.task_id=a.id AND o.${tools?'server_id':'skill_id'}=resource.id
    WHERE o.disabled=1 OR (json_array_length(resource.agents_json)>0 AND NOT EXISTS
      (SELECT 1 FROM json_each(resource.agents_json) WHERE value=parent.agent))`,taskId);
  for (const resource of withheld) bound.delete(resource.id);
  return bound;
}
