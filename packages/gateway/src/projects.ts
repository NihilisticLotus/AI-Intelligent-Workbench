// 项目与分组
import { createHash } from 'node:crypto';
import type { AgentKind, Group, PatchProjectBody, Project, ProjectRemovalPreview } from '@aic/protocol';
import type { Db } from './db';
import { validateProjectDir } from './fsbrowse';
import type { TaskService } from './tasks';
import { Errors, newId, now } from './util';
import { projectBranch } from './project-branch';

type ProjectRow = { id: string; name: string; path: string; is_git: number; default_agent: string | null; created_at: number; ignore_globs: string | null; carry_globs: string | null };
type GroupRow = { id: string; name: string; ord: number; created_at: number };

const toProject = (r: ProjectRow): Project => ({
  ignoreGlobs: JSON.parse(r.ignore_globs ?? '[]'), carryGlobs: JSON.parse(r.carry_globs ?? '[]'),
  id: r.id, name: r.name, path: r.path, isGit: !!r.is_git, branch: projectBranch(r.path), defaultAgent: r.default_agent as AgentKind | null, createdAt: r.created_at,
});
const toGroup = (r: GroupRow): Group => ({ id: r.id, name: r.name, ord: r.ord, createdAt: r.created_at });

export class ProjectService {
  constructor(private db: Db) {}

  list(): Project[] { return this.db.all<ProjectRow>('SELECT * FROM projects ORDER BY created_at').map(toProject); }

  get(id: string): Project {
    const r = this.db.get<ProjectRow>('SELECT * FROM projects WHERE id = ?', id);
    if (!r) throw Errors.notFound('找不到这个项目');
    return toProject(r);
  }

  create(input: { name: string; path: string }): Project {
    const { path, isGit } = validateProjectDir(input.path);
    // Windows 路径不区分大小写
    if (this.db.get('SELECT id FROM projects WHERE lower(path) = lower(?)', path)) {
      throw Errors.conflict('这个文件夹已经添加过了');
    }
    const id = newId('p');
    this.db.run('INSERT INTO projects (id, name, path, is_git, created_at) VALUES (?, ?, ?, ?, ?)', id, input.name.trim(), path, isGit ? 1 : 0, now());
    return this.get(id);
  }

  patch(id: string, body: PatchProjectBody): Project {
    return this.db.tx(() => {
      if (body.name !== undefined) this.db.run('UPDATE projects SET name = ? WHERE id = ?', body.name.trim(), id);
      if (body.defaultAgent !== undefined) this.db.run('UPDATE projects SET default_agent = ? WHERE id = ?', body.defaultAgent, id);
      if (body.ignoreGlobs !== undefined) this.db.run('UPDATE projects SET ignore_globs=? WHERE id=?', JSON.stringify(body.ignoreGlobs), id);
      if (body.carryGlobs !== undefined) this.db.run('UPDATE projects SET carry_globs=? WHERE id=?', JSON.stringify(body.carryGlobs), id);
      return this.get(id);
    });
  }

  /** 对照将被级联移除的规则和回执。用规则版本、发生记录与待批数识别预览之后的变化。 */
  removalPreview(id: string): ProjectRemovalPreview {
    const project = this.db.get<{name:string}>('SELECT name FROM projects WHERE id=?', id);
    if (!project) throw Errors.notFound('找不到这个项目');
    const taskCount = this.db.get<{n:number}>('SELECT COUNT(*) AS n FROM tasks WHERE project_id=?', id)!.n;
    const rules = this.db.all<{id:string; revision:number; enabled:number; runs:number; last:number; pending:number}>(
      `SELECT a.id,a.revision,a.enabled,count(r.id) AS runs,coalesce(max(r.rowid),0) AS last,
       count(r.id) FILTER (WHERE r.status='pending') AS pending FROM automation_rules a
       LEFT JOIN automation_runs r ON r.rule_id=a.id WHERE a.project_id=? GROUP BY a.id ORDER BY a.id`, id);
    const hooks=this.db.all<{id:string;revision:number;receipts:number}>(`SELECT w.id,w.revision,count(d.id) AS receipts FROM webhooks w
      LEFT JOIN webhook_deliveries d ON d.hook_id=w.id WHERE w.project_id=? GROUP BY w.id ORDER BY w.id`,id);
    const revision = createHash('sha256').update(JSON.stringify([id,project.name,taskCount,rules,hooks])).digest('hex');
    return { projectId:id, name:project.name, taskCount, ruleCount:rules.length, revision,
      ...(hooks.length?{hookCount:hooks.length,deliveryCount:hooks.reduce((n,h)=>n+h.receipts,0)}:{}),
      enabledCount:rules.reduce((n,r) => n+r.enabled,0), runCount:rules.reduce((n,r) => n+r.runs,0),
      pendingCount:rules.reduce((n,r) => n+r.pending,0) };
  }

  checkRemoval(id: string, revision?: string) {
    const scope = this.removalPreview(id);
    if (scope.taskCount) throw Errors.conflict(`项目下还有 ${scope.taskCount} 个任务，暂时不能移除`, '请先处理完这些任务');
    if ((revision !== undefined || scope.ruleCount > 0 || !!scope.hookCount) && revision !== scope.revision) {
      throw Errors.conflict('请重新预览项目移除范围，再确认自动化规则和运行记录的永久删除。');
    }
    return scope;
  }

  delete(id: string, revision?: string) {
    this.db.tx(() => {
      this.checkRemoval(id,revision);
      this.db.run('DELETE FROM projects WHERE id=?',id);
    });
  }
}

export class GroupService {
  constructor(private db: Db, private tasks: TaskService) {}

  list(): Group[] { return this.db.all<GroupRow>('SELECT * FROM task_groups ORDER BY ord, created_at').map(toGroup); }

  get(id: string): Group {
    const r = this.db.get<GroupRow>('SELECT * FROM task_groups WHERE id = ?', id);
    if (!r) throw Errors.notFound('找不到这个分组');
    return toGroup(r);
  }

  create(name: string): Group {
    const ord = (this.db.get<{ m: number | null }>('SELECT MAX(ord) AS m FROM task_groups')?.m ?? -1) + 1;
    const id = newId('g');
    this.db.run('INSERT INTO task_groups (id, name, ord, created_at) VALUES (?, ?, ?, ?)', id, name.trim(), ord, now());
    return this.get(id);
  }

  patch(id: string, body: { name?: string | undefined; ord?: number | undefined }): Group {
    return this.db.tx(() => {
      if (body.name !== undefined) this.db.run('UPDATE task_groups SET name = ? WHERE id = ?', body.name.trim(), id);
      if (body.ord !== undefined) this.db.run('UPDATE task_groups SET ord = ? WHERE id = ?', body.ord, id);
      return this.get(id);
    });
  }

  /** 删除分组：任务不删除，groupId 置空，并为每个受影响的任务推送 task.updated */
  delete(id: string) {
    this.get(id);
    this.db.tx(() => {
      const ids = this.db.all<{ id: string }>('SELECT id FROM tasks WHERE group_id = ?', id).map((r) => r.id);
      this.db.run('UPDATE tasks SET group_id = NULL, updated_at = ? WHERE group_id = ?', now(), id);
      this.db.run('DELETE FROM task_groups WHERE id = ?', id);
      for (const taskId of ids) this.tasks.emitUpdated(taskId);
    });
  }
}
