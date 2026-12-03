import {
  AutomationRuleInput, AutomationReminder, type AutomationRule, type AutomationUpdate, type AutomationRunRequest,
  type AutomationRun, type AutomationRunPage, type AutomationDecision, type AutomationEnable, ErrorCode,
} from '@aic/protocol';
import type { Db } from './db';
import type { MonitorService } from './monitor';
import { AppError, Errors, newId } from './util';
import { hashText } from './long-memory';
import { dueAutomationTimes, nextAutomationTimes } from './automation-clock';
import { applyAutomationProposal, prepareAutomationAction, type ActionResult } from './automation-actions';

type RuleRow = { id: string; input: string; revision: number; enabled: number; previewed: number; archived_at: number | null; reminder_key: string | null;
  next_at: number | null; created_at: number; updated_at: number };
type RunRow = AutomationRun & { signature: string; proposal: string | null };
const runColumns = `id, rule_id AS ruleId, project_id AS projectId, revision, source, status, message, at,
  finished_at AS finishedAt, task_id AS taskId`;
const ruleColumns = 'id,input,revision,enabled,previewed,archived_at,reminder_key,next_at,created_at,updated_at';
const approvalLifetime = 2 * 3600_000;

function ruleFromRow(row: RuleRow): AutomationRule {
  return { ...JSON.parse(row.input) as AutomationRuleInput, id: row.id, revision: row.revision,
    enabled: !!row.enabled, archived: row.archived_at !== null, reminder: row.reminder_key !== null,
    previewed: !!row.previewed, nextAt: row.next_at, createdAt: row.created_at, updatedAt: row.updated_at };
}

export class AutomationService {
  onChanged?: (ruleId: string, runId: string | null, pending: boolean, taskId: string | null) => void;

  constructor(private db: Db, private monitor: Pick<MonitorService, 'assertCanStartTurn'>, private now = Date.now) {}

  private notify(ruleId: string, run: AutomationRun | null = null, taskId: string | null = null) {
    this.db.afterCommit(() => this.onChanged?.(ruleId, run?.id ?? null, run?.status === 'pending', taskId));
  }

  root(projectId: string): string {
    const project = this.db.get<{path: string}>('SELECT path FROM projects WHERE id=?', projectId);
    if (!project) throw Errors.notFound('项目不存在，请重新选择项目');
    return project.path;
  }

  list(projectId?: string, archived = false): AutomationRule[] {
    if (projectId) this.root(projectId);
    const where = 'archived_at IS ' + (archived ? 'NOT NULL' : 'NULL');
    const rows = this.db.all<RuleRow>(`SELECT ${ruleColumns} FROM automation_rules WHERE ${where}
      ${projectId ? 'AND project_id=?' : ''} ORDER BY created_at DESC,id DESC`, ...(projectId ? [projectId] : []));
    return rows.map(ruleFromRow);
  }

  activeRules(): AutomationRule[] {
    return this.db.all<RuleRow>(`SELECT ${ruleColumns} FROM automation_rules WHERE enabled=1 ORDER BY next_at,id`).map(ruleFromRow);
  }

  get(id: string): AutomationRule {
    const row = this.db.get<RuleRow>(`SELECT ${ruleColumns} FROM automation_rules WHERE id=?`, id);
    if (!row) throw Errors.notFound('找不到该自动化规则');
    return ruleFromRow(row);
  }

  private current(id: string, revision: number) {
    const rule = this.get(id);
    if (rule.archived) throw Errors.conflict('规则已归档，仍可查看以往运行');
    if (rule.revision !== revision) throw Errors.conflict('规则已更新，请刷新后重新核对');
    return rule;
  }

  private validate(input: AutomationRuleInput) {
    const data = AutomationRuleInput.parse(input);
    this.root(data.projectId);
    if (data.action.kind === 'task_check' && !this.db.get('SELECT id FROM tasks WHERE id=? AND project_id=?', data.action.taskId, data.projectId)) {
      throw Errors.badRequest('请选择本项目内的任务');
    }
    return data;
  }

  create(input: AutomationRuleInput): AutomationRule {
    return this.insertRule(input);
  }

  private insertRule(input: AutomationRuleInput, reminder?: {key: string; minutes: number}): AutomationRule {
    const data = this.validate(input);
    if (!reminder && this.db.get<{n: number}>('SELECT count(*) AS n FROM automation_rules WHERE project_id=? AND archived_at IS NULL AND reminder_key IS NULL', data.projectId)!.n >= 500) {
      throw Errors.conflict('这个项目已有 500 条普通规则，可先归档已用完的规则');
    }
    const id = newId('auto');
    const at = this.now();
    this.db.run('INSERT INTO automation_rules(id,project_id,input,revision,created_at,updated_at,reminder_key,reminder_minutes) VALUES(?,?,?,1,?,?,?,?)',
      id, data.projectId, JSON.stringify(data), at, at, reminder?.key ?? null, reminder?.minutes ?? null);
    this.notify(id);
    return this.get(id);
  }

  update(id: string, { revision, input }: AutomationUpdate) {
    return this.db.tx(() => {
      const rule = this.current(id, revision);
      if (rule.reminder) throw Errors.conflict('任务回查绑定原任务和只读动作，需要修改时可取消并重新设置');
      const data = this.validate(input);
      if (data.projectId !== rule.projectId) throw Errors.badRequest('请在另一个项目中新建规则');
      this.db.run(`UPDATE automation_rules SET input=?,revision=revision+1,enabled=0,previewed=0,
        next_at=NULL,file_cursor=NULL,updated_at=? WHERE id=?`, JSON.stringify(data), this.now(), id);
      this.invalidate(id, '规则已修改，原审批已失效。请重新试跑并确认。');
      this.notify(id);
      return this.get(id);
    });
  }

  archive(id: string, revision: number) {
    return this.db.tx(() => {
      this.current(id, revision);
      this.invalidate(id, '规则已归档，原审批已失效。');
      const at = this.now();
      this.db.run(`UPDATE automation_rules SET revision=revision+1,enabled=0,archived_at=?,next_at=NULL,
        file_cursor=NULL,updated_at=? WHERE id=?`, at, at, id);
      this.notify(id);
      return this.get(id);
    });
  }

  enable(id: string, { revision, enabled }: AutomationEnable, fileBaseline?: string) {
    return this.db.tx(() => {
      const rule = this.current(id, revision);
      if (rule.enabled === enabled) {
        if (!enabled) this.invalidate(id, '规则已暂停，原审批已失效。');
        return rule;
      }
      if (enabled && !rule.previewed) throw Errors.conflict('请先试跑当前版本，核对预览后再启用');
      if (enabled && rule.trigger.kind === 'files' && !fileBaseline) throw Errors.conflict('请核对监控文件夹后再启用');
      const at = this.now();
      const next = enabled ? nextAutomationTimes(rule.trigger, at, at, 1)[0] ?? null : null;
      if (enabled && !next && rule.trigger.kind !== 'files') throw Errors.conflict('这条规则已没有未来的运行时间，请修改日期后再试跑');
      this.invalidate(id, enabled ? '启用状态已变更，请按新的运行重新审批。' : '规则已暂停，原审批已失效。');
      this.db.run(`UPDATE automation_rules SET revision=revision+1,enabled=?,next_at=?,file_cursor=?,updated_at=?,
        archived_at=CASE WHEN reminder_key IS NOT NULL AND ?=0 THEN ? END WHERE id=?`,
        enabled ? 1 : 0, next, enabled && rule.trigger.kind === 'files' ? fileBaseline! : null, at, enabled ? 1 : 0, at, id);
      this.notify(id);
      return this.get(id);
    });
  }

  private expire() {
    const now = this.now();
    const old = this.db.all<{id: string; rule_id: string}>(`SELECT id,rule_id FROM automation_runs
      WHERE status='pending' AND at<=?`, now - approvalLifetime);
    if (!old.length) return;
    this.db.tx(() => {
      this.db.run(`UPDATE automation_runs SET status='stale',message='审批已达到 2 小时有效期，请重新发起。',finished_at=?,proposal=NULL
        WHERE status='pending' AND at<=?`, now, now - approvalLifetime);
      for (const row of old) this.notify(row.rule_id, this.receipt(row.id));
    });
  }

  private invalidate(id: string, message: string) {
    const pending = this.db.get<{id: string}>("SELECT id FROM automation_runs WHERE rule_id=? AND status='pending'", id);
    if (!pending) return;
    this.db.run("UPDATE automation_runs SET status='stale',message=?,finished_at=?,proposal=NULL WHERE id=?", message, this.now(), pending.id);
    this.notify(id, this.receipt(pending.id));
  }

  private receipt(id: string): AutomationRun {
    return this.db.get<AutomationRun>(`SELECT ${runColumns} FROM automation_runs WHERE id=?`, id)!;
  }

  findRun(id: string, runId: string): AutomationRun {
    this.expire();
    const receipt = this.db.get<AutomationRun>(`SELECT ${runColumns} FROM automation_runs WHERE rule_id=? AND id=?`, id, runId);
    if (!receipt) throw Errors.notFound('未找到这条规则的运行回执');
    return receipt;
  }

  runs(id: string): AutomationRun[] {
    this.get(id);
    this.expire();
    const recent = this.db.all<AutomationRun>(`SELECT ${runColumns} FROM automation_runs WHERE rule_id=? ORDER BY rowid DESC LIMIT 200`, id);
    if (recent.length === 200 && !recent.some(run => run.status === 'pending')) {
      const pending = this.db.get<AutomationRun>(`SELECT ${runColumns} FROM automation_runs WHERE rule_id=? AND status='pending'`, id);
      if (pending) recent.push(pending);
    }
    return recent;
  }

  runsPage(id: string, beforeId?: string, limit = 100): AutomationRunPage {
    this.get(id);
    this.expire();
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw Errors.badRequest('每次可读取 1 至 200 条运行记录');
    const cursor = beforeId ? this.db.get<{rowid:number}>('SELECT rowid FROM automation_runs WHERE id=? AND rule_id=?', beforeId, id) : undefined;
    if (beforeId && !cursor) throw Errors.badRequest('运行历史的位置无效，请重新打开账本');
    const items = this.db.all<AutomationRun>(`SELECT ${runColumns} FROM automation_runs WHERE rule_id=? ${cursor ? 'AND rowid<?' : ''}
      ORDER BY rowid DESC LIMIT ?`, id, ...(cursor ? [cursor.rowid] : []), limit + 1);
    const hasMore = items.length > limit;
    if (hasMore) items.pop();
    return {items, nextCursor: hasMore ? items[items.length - 1]!.id : null};
  }

  pending(): AutomationRun[] {
    this.expire();
    return this.db.all<AutomationRun>(`SELECT ${runColumns} FROM automation_runs WHERE status='pending' ORDER BY at,id`);
  }

  pendingAttention() {
    this.expire();
    return this.db.all<{id:string; ruleId:string; projectId:string; ruleName:string; message:string; at:number}>(
      `SELECT r.id,r.rule_id AS ruleId,r.project_id AS projectId,json_extract(a.input,'$.name') AS ruleName,
        r.message,r.at FROM automation_runs r JOIN automation_rules a ON a.id=r.rule_id
        WHERE r.status='pending' ORDER BY r.at,r.id`);
  }

  private existing(id: string, key: string, signature: string) {
    const previous = this.db.get<{id: string; signature: string}>('SELECT id,signature FROM automation_runs WHERE rule_id=? AND occurrence_key=?', id, key);
    if (previous && previous.signature !== signature) throw Errors.conflict('这次运行编号已经用于不同参数，请核对原回执');
    return previous && this.receipt(previous.id);
  }

  private record(rule: AutomationRule, key: string, signature: string, source: AutomationRun['source'], result: ActionResult) {
    const id = newId('run');
    const at = this.now();
    this.db.run(`INSERT INTO automation_runs(id,rule_id,project_id,revision,occurrence_key,signature,source,status,message,at,finished_at,task_id,proposal)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, rule.id, rule.projectId, rule.revision, key, signature, source, result.status, result.message,
      at, result.status === 'pending' ? null : at, result.taskId, result.proposal ? JSON.stringify(result.proposal) : null);
    const receipt = this.receipt(id);
    this.notify(rule.id, receipt);
    return receipt;
  }

  private budget(source: AutomationRun['source']): string | null {
    try {
      // 内置动作不使用任何 Agent，只参与全局额度阀门。
      this.monitor.assertCanStartTurn(null, source === 'manual' ? 'manual' : 'automation', this.now());
      return null;
    } catch (error) {
      if (error instanceof AppError && error.body.code === ErrorCode.UsageCapExceeded) return error.message;
      throw error;
    }
  }

  private fire(rule: AutomationRule, key: string, signature: string, source: AutomationRun['source'], changes?: number, scheduledAt?: number) {
    const previous = this.existing(rule.id, key, signature);
    if (previous) return previous;
    const skip = (message: string) => this.record(rule, key, signature, source, {status: 'skipped', message, taskId: null});
    if (source !== 'preview') {
      const cap = this.budget(source);
      if (cap) return skip(cap);
      this.expire();
      if (this.db.get("SELECT id FROM automation_runs WHERE rule_id=? AND status='pending'", rule.id)) {
        return skip('上一运行还在等待电脑审批，本次已跳过。');
      }
    }
    const result = prepareAutomationAction(this.db, rule, scheduledAt ?? this.now(), changes);
    if (source !== 'preview') return this.record(rule, key, signature, source, result);
    this.db.run('UPDATE automation_rules SET previewed=1 WHERE id=?', rule.id);
    const impact = rule.action.kind === 'memory_digest' ? '正式运行先由电脑批准，再生成待审记忆建议。' : '正式运行只读取任务状态。';
    return this.record(rule, key, signature, source, {status: 'succeeded', message: '试跑预览，未执行动作。' + impact + result.message, taskId: result.taskId});
  }

  run(id: string, { revision, requestId, mode }: AutomationRunRequest) {
    return this.db.tx(() => {
      this.expire();
      const key = 'request:' + requestId;
      const signature = JSON.stringify([revision, mode]);
      const previous = this.existing(id, key, signature);
      if (previous) return previous;
      const rule = this.current(id, revision);
      if (mode === 'manual' && !rule.previewed) throw Errors.conflict('请先在网页试跑当前版本，再执行');
      return this.fire(rule, key, signature, mode);
    });
  }

  decide(id: string, runId: string, { revision, allow }: AutomationDecision, deviceId: string) {
    this.expire();
    return this.db.tx(() => {
      const row = this.db.get<RunRow>(`SELECT ${runColumns},proposal FROM automation_runs WHERE rule_id=? AND id=?`, id, runId);
      if (!row) throw Errors.notFound('未找到这次运行');
      if (row.revision !== revision) throw Errors.conflict('页面中的审批已经变更，请刷新');
      if (row.status !== 'pending') {
        const decided = this.db.get('SELECT 1 FROM automation_runs WHERE id=? AND decided_by IS NOT NULL', runId);
        if (decided && allow === (row.status !== 'rejected')) return this.receipt(runId);
        throw Errors.conflict('这次运行已处理或已过期，请刷新');
      }
      const rule = this.current(id, revision);
      const proposal: NonNullable<ActionResult['proposal']> = JSON.parse(row.proposal!);
      const cap = allow && this.budget(row.source);
      let status: AutomationRun['status'] = 'rejected';
      let message = '电脑已拒绝，本次没有写入。';
      if (cap) { status = 'skipped'; message = cap; }
      else if (allow) ({status, message} = applyAutomationProposal(this.db, rule, proposal));
      this.db.run('UPDATE automation_runs SET status=?,message=?,finished_at=?,decided_by=?,proposal=NULL WHERE id=?',
        status, message, this.now(), deviceId, runId);
      const receipt = this.receipt(runId);
      this.notify(id, receipt, status === 'succeeded' ? receipt.taskId : null);
      return receipt;
    });
  }

  replay(id: string, { requestId, revision, mode }: AutomationRunRequest) {
    this.expire();
    return this.existing(id, 'request:' + requestId, JSON.stringify([revision, mode])) ?? null;
  }

  lastClockDispatchAt(): number | null {
    return this.db.get<{at: number | null}>(`SELECT max(at) AS at FROM automation_runs
      WHERE source IN ('schedule','catchup') AND occurrence_key GLOB 'schedule:*'`)!.at;
  }

  /** 调度器与浏览器同用一个事务账本。先核对读到的游标；回拨系统时间或重启不会复用旧时段。 */
  clock(id: string, revision: number, firstDue: number, now = this.now()): {ran: boolean} {
    return this.db.tx(() => {
      const row = this.db.get<RuleRow>('SELECT * FROM automation_rules WHERE id=? AND revision=? AND enabled=1 AND next_at=?', id, revision, firstDue);
      if (!row || firstDue > now) return { ran: false };
      const rule = ruleFromRow(row);
      const due = dueAutomationTimes(rule.trigger, firstDue, now);
      if (due.missed > 0) {
        const key = 'missed:' + revision + ':' + firstDue;
        this.record(rule, key, key, 'catchup', {status: 'skipped', taskId: null,
          message: `因电脑休眠或工作台未运行，合并记录 ${due.missed} 次已跳过的定时点。`});
      }
      if (due.latest !== null) {
        const key = 'schedule:' + revision + ':' + due.latest;
        this.fire(rule, key, key, due.missed > 0 || now - due.latest > 60_000 ? 'catchup' : 'schedule', undefined, due.latest);
      }
      this.db.run(`UPDATE automation_rules SET next_at=?,enabled=?,
        archived_at=CASE WHEN reminder_key IS NOT NULL AND ? IS NULL THEN ? END WHERE id=?`,
        due.next, due.next === null ? 0 : 1, due.next, now, id);
      this.notify(id);
      return { ran: due.latest !== null };
    });
  }

  fileCursor(id: string, revision: number): string | null {
    return this.db.get<{file_cursor: string | null}>('SELECT file_cursor FROM automation_rules WHERE id=? AND revision=? AND enabled=1', id, revision)?.file_cursor ?? null;
  }

  baselineFiles(id: string, revision: number, fingerprint: string) {
    this.db.run('UPDATE automation_rules SET file_cursor=? WHERE id=? AND enabled=1 AND revision=? AND file_cursor IS NULL', fingerprint, id, revision);
  }

  files(id: string, revision: number, occurrenceKey: string, changeCount: number, fingerprint: string) {
    return this.db.tx(() => {
      const row = this.db.get<RuleRow>('SELECT * FROM automation_rules WHERE id=? AND revision=? AND enabled=1', id, revision);
      if (!row) return null;
      const rule = ruleFromRow(row);
      if (rule.trigger.kind !== 'files') return null;
      const key = 'files:' + revision + ':' + occurrenceKey;
      const signature = JSON.stringify([changeCount, hashText(fingerprint)]);
      const previous = this.existing(id, key, signature);
      if (previous) return previous;
      const receipt = this.fire(rule, key, signature, 'files', changeCount);
      this.db.run('UPDATE automation_rules SET file_cursor=? WHERE id=?', fingerprint, id);
      return receipt;
    });
  }

  watchError(id: string, revision: number, message: string) {
    this.db.tx(() => {
      const row = this.db.get<RuleRow>('SELECT * FROM automation_rules WHERE id=? AND enabled=1 AND revision=?', id, revision);
      if (!row) return;
      const rule = ruleFromRow(row);
      const reason = '文件监控已暂停。' + message;
      this.invalidate(id, '文件监控已暂停，原审批已失效。');
      const key = 'watch-error:' + revision;
      this.record(rule, key, key, 'files', {status: 'failed', taskId: null, message: reason});
      this.db.run('UPDATE automation_rules SET revision=revision+1,enabled=0,previewed=0,file_cursor=NULL,updated_at=? WHERE id=?', this.now(), id);
      this.notify(id);
    });
  }

  reminders(taskId: string) {
    return this.db.all<RuleRow>(`SELECT * FROM automation_rules WHERE reminder_key IS NOT NULL AND enabled=1
      AND json_extract(input,'$.action.taskId')=? ORDER BY next_at,id`, taskId).map(ruleFromRow);
  }

  createReminder(taskId: string, minutes: number, requestId: string) {
    AutomationReminder.parse({minutes, requestId});
    return this.db.tx(() => {
      const task = this.db.get<{project_id: string}>('SELECT project_id FROM tasks WHERE id=?', taskId);
      if (!task) throw Errors.notFound('原任务已移除');
      const key = taskId + ':' + requestId;
      const existing = this.db.get<{id: string; reminder_minutes: number}>('SELECT id,reminder_minutes FROM automation_rules WHERE project_id=? AND reminder_key=?', task.project_id, key);
      if (existing) {
        if (existing.reminder_minutes !== minutes) throw Errors.conflict('这次回查编号已经用于其他时间');
        return this.get(existing.id);
      }
      const input: AutomationRuleInput = {projectId: task.project_id, name: '稍后回查任务',
        trigger: {kind: 'once', at: this.now() + minutes * 60_000}, action: {kind: 'task_check', taskId},
        keepAwake: false, triage: 'always'};
      const rule = this.insertRule(input, {key, minutes});
      this.run(rule.id, {revision: rule.revision, requestId, mode: 'preview'});
      return this.enable(rule.id, {revision: rule.revision, enabled: true});
    });
  }
}
