import type { AutomationRule, AutomationRun, MemoryInput, TaskStatus } from '@aic/protocol';
import type { Db } from './db';
import { hashText } from './long-memory';
import { automationDayBounds } from './automation-clock';
import { newId } from './util';

const statusLabels: Record<TaskStatus, string> = {
  draft: '草稿', queued: '排队中', running: '运行中', waiting: '等待审批', paused: '已暂停',
  review: '待验收', merged: '已合并', discarded: '已丢弃', failed: '失败', interrupted: '已中断',
};
type TaskSnapshot = { id: string; status: TaskStatus };
type Counts = { total: number; active: number; attention: number };
export type ActionResult = {
  status: 'succeeded' | 'pending' | 'skipped' | 'failed'; message: string; taskId: string | null;
  proposal?: { taskId: string; projectId: string; revision: number; permission: 'suggest_only'; draft: MemoryInput };
};

/** 只读取已登记的状态与数字。文件内容、任务原文和岗位指令均不成为动作参数。 */
export function prepareAutomationAction(db: Db, rule: AutomationRule, at: number, changes?: number): ActionResult {
  const counts = db.get<Counts>(
    `SELECT count(*) AS total, count(*) FILTER (WHERE status IN ('running','queued')) AS active,
      count(*) FILTER (WHERE status IN ('waiting','failed','interrupted','review')) AS attention
     FROM tasks WHERE project_id=?`, rule.projectId)!;
  const reading = `项目当前共 ${counts.total} 项任务，运行或排队 ${counts.active} 项，需要过目 ${counts.attention} 项。`;
  const fileNote = changes === undefined ? '' : `本批有 ${changes} 项文件变化。`;
  const target = rule.action.kind === 'task_check'
    ? db.get<TaskSnapshot>('SELECT id,status FROM tasks WHERE id=? AND project_id=?', rule.action.taskId, rule.projectId)
    : undefined;
  if (rule.action.kind === 'task_check' && !target) {
    return { status: 'skipped', message: '原任务已移除，已跳过回查。', taskId: null };
  }
  const hasAttention = target ? ['waiting', 'review', 'failed', 'interrupted'].includes(target.status) : counts.attention > 0;
  if (rule.triage === 'when_attention' && !hasAttention) {
    return { status: 'skipped', message: fileNote + '巡检无异常，当前没有需要过目的任务。', taskId: target?.id ?? null };
  }
  if (rule.action.kind === 'project_report') return { status: 'succeeded', message: fileNote + reading, taskId: null };
  if (target) return { status: 'succeeded', message: fileNote + '原任务当前状态为「' + statusLabels[target.status] + '」。', taskId: target.id };

  const zone = 'timeZone' in rule.trigger ? rule.trigger.timeZone : Intl.DateTimeFormat().resolvedOptions().timeZone;
  const day = automationDayBounds(at, zone);
  // 按真实的发生时间核对。次日继续操作同一任务后，昨晚的事件仍能证明当日进展。
  const latest = db.get<{id: string; changed: number; finished: number}>(`WITH activity(id,stamp) AS (
    SELECT id,last_activity_at FROM tasks WHERE project_id=? AND last_activity_at>=? AND last_activity_at<?
    UNION ALL SELECT t.id,e.ts FROM events e JOIN tasks t ON e.task_id=t.id WHERE t.project_id=? AND e.replay=0
      AND e.type IN ('task.created','task.updated','message.user','message.done') AND e.ts>=? AND e.ts<?
  ), by_task AS (SELECT id,max(stamp) AS last FROM activity GROUP BY id)
  SELECT b.id,count(*) OVER () AS changed,
    count(*) FILTER (WHERE t.status='merged' AND t.finished_at>=? AND t.finished_at<?) OVER () AS finished
    FROM by_task b JOIN tasks t ON t.id=b.id ORDER BY b.last DESC,b.id DESC LIMIT 1`,
    rule.projectId,day.start,day.end,rule.projectId,day.start,day.end,day.start,day.end);
  if (!latest) return { status: 'skipped', message: '该日期没有任务进展，已跳过生成记忆建议。', taskId: null };
  const [year, month, dateOfMonth] = day.date.split('-').map(Number);
  const date = `${year} 年 ${month} 月 ${dateOfMonth} 日`;
  const draft: MemoryInput = { category: 'reusable_playbook', title: date + '项目复盘',
    content: `${date}有 ${latest.changed} 项任务更新，其中 ${latest.finished} 项在当天合并。${reading}` };
  return { status: 'pending', message: fileNote + '等待电脑批准在关联任务生成待审记忆建议。' + draft.content, taskId: latest.id,
    proposal: { projectId: rule.projectId, revision: rule.revision, taskId: latest.id, permission: 'suggest_only', draft } };
}

/** 写入与决定回执使用同一事务。只生成候选，正式记忆沿用任务原有的独立审批。 */
export function applyAutomationProposal(db: Db, rule: AutomationRule, proposal: NonNullable<ActionResult['proposal']>): Pick<AutomationRun,'status'|'message'> {
  const task = db.get('SELECT id FROM tasks WHERE id=? AND project_id=?', proposal.taskId, rule.projectId);
  if (!task || rule.action.kind !== 'memory_digest' || rule.revision !== proposal.revision ||
    rule.projectId !== proposal.projectId || proposal.permission !== 'suggest_only') {
    return {status:'stale', message:'审批目标已变化，请重新试跑。'};
  }
  const contentHash = hashText(proposal.draft.content);
  const inserted = db.run(`INSERT INTO memory_suggestions(id,task_id,draft,content_hash) VALUES(?,?,?,?)
    ON CONFLICT(task_id,content_hash) DO NOTHING`, newId('suggest'), proposal.taskId, JSON.stringify(proposal.draft), contentHash);
  if (inserted.changes) return {status:'succeeded', message:'已批准，待审记忆建议可在关联任务中核对。'};
  const existing = db.get<{status:string}>('SELECT status FROM memory_suggestions WHERE task_id=? AND content_hash=?', proposal.taskId, contentHash)!;
  return {status:'skipped', message: existing.status === 'pending' ? '相同摘要已有待审建议，请在关联任务中核对。' : '相同摘要的建议已处理，本次没有新增建议。'};
}
