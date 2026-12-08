// 工作副本 Diff 行级评审意见服务与跨岗位「待你决定」聚合：
// - 设计借鉴 stablyai/orca @ 95a979a34d0d65be4a8237f9f090f337cf2bf886（MIT 许可）的 diff-comments 与 NeedsYou 思路，按 AI Console 架构独立实现。
// - 严禁返回本机路径或密钥；所有回传修订严格复用原任务的 TaskService.prompt（保留岗位人设、模型、权限上限与工作副本隔离）。
import { wrapProvenance } from './security/provenance';
import { hidePaths, redactorFor } from './long-memory';
import { HandoffRedactor } from './handoff/redact';
import { hideWorkspacePaths } from './workspace-table';
import {
  AttentionSummary,
  CreateDiffCommentBody,
  DiffComment,
  DiffCommentComparison,
  DiffCommentList,
  PatchDiffCommentBody,
  SendDiffCommentsBody,
  SendDiffCommentsResult,
  type AttentionItem,
} from '@aic/protocol';
import type { Services } from './services';
import { Errors, newId, now } from './util';

type DiffCommentRow = {
  id: string;
  task_id: string;
  file_path: string;
  side: 'new' | 'old';
  old_line: number | null;
  new_line: number | null;
  end_line: number | null;
  excerpt_verified: number;
  line_kind: 'add' | 'remove' | 'context';
  line_text: string;
  patch_hash: string;
  body: string;
  status: 'draft' | 'sent' | 'resolved';
  sent_at: number | null;
  sent_message_id: string | null;
  created_at: number;
  updated_at: number;
};

interface ParsedPatchLine {
  hunk: number;
  kind: 'add' | 'remove' | 'context';
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

export function parsePatchLines(patch: string): ParsedPatchLine[] {
  const lines: ParsedPatchLine[] = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  let hunkNumber = 0;
  for (const text of patch.replace(/\n$/, '').split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
      hunkNumber++;
    } else if (inHunk && text.startsWith('+')) {
      lines.push({ hunk: hunkNumber, kind: 'add', oldLine: null, newLine: newLine++, text: text.slice(1) });
    } else if (inHunk && text.startsWith('-')) {
      lines.push({ hunk: hunkNumber, kind: 'remove', oldLine: oldLine++, newLine: null, text: text.slice(1) });
    } else if (inHunk && text.startsWith(' ')) {
      lines.push({ hunk: hunkNumber, kind: 'context', oldLine: oldLine++, newLine: newLine++, text: text.slice(1) });
    } else if (text.startsWith('\\')) {
      // 文件末尾无换行标记，不影响行号
    } else {
      inHunk = false;
    }
  }
  return lines;
}

function freshness(comment: DiffComment, patchHash?: string) {
  if (!patchHash) return { outdated: true, outdatedReason: '该文件当前已无可批注的文本差异，或任务已经结束' };
  if (patchHash === comment.patchHash) return { outdated: false, outdatedReason: null };
  return { outdated: true, outdatedReason: '文件已变更，请核对原行位置与内容' };
}

function boundedExcerpt(text: string, range: boolean): string {
  if (text.length <= 4000) return text;
  const marker = range ? '\n…（摘录已截断）' : '';
  return text.slice(0, 4000 - marker.length).replace(/[\uD800-\uDBFF]$/, '') + marker;
}

// 行号来自所选侧；两次读取共用同一取段规则，另一侧独有的行没有这个坐标。
function patchRange(patch: string, side: DiffComment['side'], start: number, end: number) {
  const lines = parsePatchLines(patch);
  const key = side === 'new' ? 'newLine' : 'oldLine';
  const at = lines.findIndex(line => line[key] === start);
  const first = lines[at];
  if (!first) return null;
  const selected = [first.text];
  for (let i = at + 1; selected.length < end - start + 1; i++) {
    const line = lines[i];
    if (!line || line.hunk !== first.hunk) return null;
    const number = line[key];
    if (number === null) continue;
    if (number !== start + selected.length) return null;
    selected.push(line.text);
  }
  return { first, text: selected.join('\n') };
}

function reviewComment(comment: DiffComment, hash: string | undefined, redact: HandoffRedactor) {
  const state = freshness(comment, hash);
  // 旧记录只保存当时的文件名。改扩展名、删除或结束任务后无法从它核实原行的公开范围。
  const lineText = state.outdated ? '（原行内容已隐藏，请核对当前文件）'
    : boundedExcerpt(hideWorkspacePaths(redact.text(comment.lineText, comment.filePath)), comment.endLine !== undefined);
  return { ...comment, ...state, lineText, filePath: redact.text(comment.filePath) };
}

export function diffCommentLocation(comment: DiffComment): string {
  const start = comment.side === 'new' ? comment.newLine : comment.oldLine;
  const lines = comment.endLine === undefined ? String(start) : start + ' 至 ' + comment.endLine;
  return (comment.side === 'new' ? '新文件第 ' : '原文件第 ') + lines + ' 行';
}

/** 将多条行级意见整理为确定性、引用安全的中文修订提示，供交回原岗位执行。 */
export function formatDiffFeedbackPrompt(comments: readonly DiffComment[], note?: string): string {
  const blocks = comments.map((c, idx) => {
    const loc = diffCommentLocation(c);
    const kindLabel = c.endLine !== undefined ? '连续区间' : c.lineKind === 'add' ? '新增行' : c.lineKind === 'remove' ? '删除行' : '上下文行';
    const snippet = c.outdated ? '' : c.lineText;
    const shortSnippet = snippet.length > 300 ? snippet.slice(0, 299) + '…' : snippet;
    const reference = c.endLine === undefined
      ? '参考行内容：`' + shortSnippet.replace(/\r?\n/g, ' ').replace(/`/g, "'") + '`'
      : '参考区间内容：\n' + shortSnippet;
    const staleTag = c.outdated ? '\n提示：该文件此后有变动，请先核对最新代码再定位修改。' : '';
    return [
      `${idx + 1}. 改动位置`,
      wrapProvenance('external_data', '工作副本差异', [
        `文件：${c.filePath}`,
        `位置：${loc}（${kindLabel}）`,
        ...(snippet ? [reference] : []),
      ].join('\n')),
      wrapProvenance('producer', '制作人行级意见', c.body) + staleTag,
    ].join('\n');
  });
  return [
    '制作人在检查本任务工作副本的改动差异时留下了以下行级修改意见，请按意见逐项核对并修订：',
    ...(note?.trim() ? [`\n总体补充说明：${note.trim()}`] : []),
    '',
    blocks.join('\n\n'),
    '',
    '完成后请简述每条意见的处理结果与改动位置。',
  ].join('\n');
}

function rowToComment(row: DiffCommentRow): DiffComment {
  return DiffComment.parse({
    id: row.id,
    taskId: row.task_id,
    filePath: row.file_path,
    side: row.side,
    oldLine: row.old_line,
    newLine: row.new_line,
    ...(row.end_line == null ? {} : { endLine: row.end_line }),
    lineKind: row.line_kind,
    lineText: row.line_text,
    patchHash: row.patch_hash,
    body: row.body,
    status: row.status,
    sentAt: row.sent_at,
    sentMessageId: row.sent_message_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

export class DiffComments {
  constructor(private s: Services) {}

  private async commentRedactor(taskId: string, text: string, before?: readonly string[]) {
    // 系统保管库可以异步解密；单条引文不能沿用期间已经变化的凭据集合。
    const stored = before ? await this.s.secrets.forStableRedaction(text) : await this.s.secrets.forRedaction(text);
    return new HandoffRedactor([...stored, ...before ?? [], ...this.s.tasks.sessionSecrets(taskId)]);
  }

  private getRow(taskId: string, commentId: string): DiffCommentRow {
    const row = this.s.db.get<DiffCommentRow>(
      'SELECT * FROM diff_comments WHERE id = ? AND task_id = ?',
      commentId,
      taskId,
    );
    if (!row) throw Errors.notFound('找不到这条改动意见');
    return row;
  }

  private requireOpen(taskId: string) {
    if (['merged', 'discarded'].includes(this.s.tasks.get(taskId).status)) {
      throw Errors.invalidState('任务已结束，不能再更改意见');
    }
  }

  private async livePatches(taskId: string, paths: readonly string[]) {
    if (!paths.length) return new Map<string, string | undefined>();
    const task = this.s.tasks.get(taskId);
    if (['merged', 'discarded'].includes(task.status) || task.workspace?.state !== 'ready') {
      return new Map<string, string | undefined>();
    }
    return this.s.tasks.workspaceOperation(taskId, manager => manager.fileDiffs(taskId, paths, diff => diff.patchHash));
  }

  private async reviewRows(taskId: string, rows: DiffCommentRow[]): Promise<DiffComment[]> {
    if (!rows.length) return [];
    const comments = rows.map(rowToComment);
    const patches = await this.livePatches(taskId, comments.map(c => c.filePath));
    const redact = await this.commentRedactor(taskId, comments.map(c => c.filePath + '\n' + c.lineText).join('\n'));
    return comments.map(comment => reviewComment(comment, patches.get(comment.filePath), redact));
  }

  async listSelected(taskId: string, ids: readonly string[]): Promise<DiffComment[]> {
    this.s.tasks.getRow(taskId);
    const rows = this.s.db.all<DiffCommentRow>(
      `SELECT c.* FROM json_each(?) choice JOIN diff_comments c ON c.id = choice.value
       WHERE c.task_id = ? ORDER BY choice.key`, JSON.stringify(ids), taskId,
    );
    if (rows.length !== ids.length) throw Errors.notFound('所选意见中有条目不存在');
    return this.reviewRows(taskId, rows);
  }

  async list(taskId: string, filePath?: string) {
    this.s.tasks.getRow(taskId);
    const rows = filePath
      ? this.s.db.all<DiffCommentRow>(
        'SELECT * FROM diff_comments WHERE task_id = ? AND file_path = ? ORDER BY created_at ASC, rowid ASC',
        taskId,
        filePath,
      )
      : this.s.db.all<DiffCommentRow>(
        'SELECT * FROM diff_comments WHERE task_id = ? ORDER BY created_at ASC, rowid ASC',
        taskId,
      );
    return DiffCommentList.parse({ items: await this.reviewRows(taskId, rows) });
  }

  async comparison(taskId: string, commentId: string): Promise<DiffCommentComparison> {
    const row = this.getRow(taskId, commentId);
    const unavailable = (reason: string, patchHash: string | null = null): DiffCommentComparison => ({
      original: null, current: null, reason, outdated: row.patch_hash !== patchHash, patchHash,
    });
    const ready = () => {
      const task = this.s.tasks.get(taskId);
      return task.workspace?.state === 'ready' && !['merged', 'discarded'].includes(task.status);
    };
    if (!ready()) return unavailable('工作副本不可读或任务已结束，已隐藏引用。');
    const before = this.s.tasks.sessionSecrets(taskId);
    const source = await this.s.tasks.workspaceOperation(taskId, m => m.commentSource(taskId, row.file_path));
    const hash = source?.diff.patchHash ?? null;
    if (!source || !source.diff.patch || !hash || source.inspectionText === null) {
      return unavailable('无法核对同一份可公开的普通文本文件，已隐藏引用。', hash);
    }
    const start = row.side === 'new' ? row.new_line : row.old_line;
    const range = start === null ? null : patchRange(source.diff.patch, row.side, start, row.end_line ?? start);
    if (!range) return unavailable('当前差异没有原位置的完整区间，已隐藏引用。', hash);
    if (range.text.length > 4000) return unavailable('当前区间超过引文上限，已隐藏引用。', hash);
    const evidence = [source.inspectionText, row.line_text, range.text].join('\n');
    const redact = await this.commentRedactor(taskId, evidence, before);
    if (!ready() || this.getRow(taskId, commentId).updated_at !== row.updated_at) throw Errors.conflict('核对期间任务或意见已变化，请刷新后重试');
    if (redact.text(evidence) !== evidence || hideWorkspacePaths(row.line_text) !== row.line_text) {
      return unavailable('引文或当前文件含有受保护的信息，已隐藏引用。', hash);
    }
    // 未留资格的旧记录只能提供当前行。列表、导出、发回岗位始终使用既有的过时保护。
    const verified = row.excerpt_verified === 1;
    return { original: verified ? row.line_text : null, current: range.text, reason: verified ? null : '原摘录未保存可核对的来源，已隐藏原文。',
      outdated: row.patch_hash !== hash, patchHash: hash };
  }

  async create(taskId: string, raw: CreateDiffCommentBody) {
    const input = CreateDiffCommentBody.parse(raw);
    const task = this.s.tasks.get(taskId);
    if (['merged', 'discarded'].includes(task.status)) {
      throw Errors.invalidState('任务已结束，不能再新增改动意见');
    }
    const before = this.s.tasks.sessionSecrets(taskId);
    const source = await this.s.tasks.workspaceOperation(taskId, (m) => m.commentSource(taskId, input.filePath));
    if (!source) throw Errors.conflict('该文件不在当前改动中，请刷新后重新选行');
    const diff = source.diff;
    if (diff.file.path !== input.filePath) throw Errors.forbidden('文件名含有受保护的信息，不能添加意见');
    if (diff.patch === null) {
      throw Errors.badRequest('该文件没有可批注的文本差异');
    }
    const coordinate = input.side === 'new' ? 'newLine' : 'oldLine';
    const start = input[coordinate]!;
    const range = patchRange(diff.patch, input.side, start, input.endLine ?? start);
    if (!range || range.first.kind !== input.lineKind
        || input.patchHash !== undefined && input.patchHash !== diff.patchHash
        || input.lineText !== undefined && input.lineText !== range.first.text.slice(0, 4000)) {
      throw Errors.conflict('这段差异已经变化，请刷新后重新选择同一片段中的连续行');
    }
    const { first: matchedLine, text } = range;
    const redact = await this.commentRedactor(taskId, (source.inspectionText ?? diff.file.path) + '\n' + text, before);
    const excerpt = boundedExcerpt(hideWorkspacePaths(redact.text(text, diff.file.path)), input.endLine !== undefined);
    const verified = source.inspectionText !== null && excerpt === text && redact.text(source.inspectionText) === source.inspectionText;
    this.requireOpen(taskId);
    const t = now();
    const id = newId('dc');
    this.s.db.run(
      `INSERT INTO diff_comments
       (id, task_id, file_path, side, old_line, new_line, end_line, line_kind, line_text, excerpt_verified, patch_hash, body, status, sent_at, sent_message_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', NULL, NULL, ?, ?)`,
      id,
      taskId,
      diff.file.path,
      input.side,
      matchedLine.oldLine,
      matchedLine.newLine,
      input.endLine ?? null,
      matchedLine.kind,
      excerpt,
      verified ? 1 : 0,
      diff.patchHash!,
      input.body,
      t,
      t,
    );
    return DiffComment.parse(reviewComment(rowToComment(this.getRow(taskId, id)), diff.patchHash, redact));
  }

  async patch(taskId: string, commentId: string, raw: PatchDiffCommentBody) {
    const input = PatchDiffCommentBody.parse(raw);
    this.requireOpen(taskId);
    const existing = this.getRow(taskId, commentId);
    if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== existing.updated_at) {
      throw Errors.conflict('这条意见已在其他页面更改，请刷新后核对');
    }
    const nextBody = input.body ?? existing.body;
    // 编辑正文时若原意见曾已发送，重置为 draft 方便重新交回修订
    const nextStatus = input.status ?? (input.body !== undefined && existing.status === 'sent' ? 'draft' : existing.status);
    const clearSent = nextStatus === 'draft';
    const t = Math.max(now(), existing.updated_at + 1);
    this.s.db.run(
      `UPDATE diff_comments
       SET body = ?, status = ?, sent_at = ?, sent_message_id = ?, updated_at = ?
       WHERE id = ? AND task_id = ?`,
      nextBody,
      nextStatus,
      clearSent ? null : existing.sent_at,
      clearSent ? null : existing.sent_message_id,
      t,
      commentId,
      taskId,
    );
    const updated = rowToComment(this.getRow(taskId, commentId));
    const patches = await this.livePatches(taskId, [updated.filePath]);
    const redact = await this.commentRedactor(taskId, updated.filePath + '\n' + updated.lineText);
    return DiffComment.parse(reviewComment(updated, patches.get(updated.filePath), redact));
  }

  remove(taskId: string, commentId: string, expectedUpdatedAt?: number) {
    this.requireOpen(taskId);
    const row = this.getRow(taskId, commentId);
    if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== row.updated_at) throw Errors.conflict('这条意见已在其他页面更改，请刷新后核对');
    this.s.db.run('DELETE FROM diff_comments WHERE id = ? AND task_id = ?', commentId, taskId);
    return { ok: true };
  }

  async send(taskId: string, raw: SendDiffCommentsBody) {
    const input = SendDiffCommentsBody.parse(raw);
    if (this.s.db.get('SELECT 1 FROM rooms WHERE task_id = ?', taskId)) {
      throw Errors.invalidState('请先打开具体子任务的改动页面，再把意见交回对应岗位');
    }
    const all = (await this.list(taskId)).items;
    const selected = input.commentIds
      ? input.commentIds.map((cid) => {
        const found = all.find((item) => item.id === cid);
        if (!found) throw Errors.notFound('所选意见中有条目不存在');
        return found;
      })
      : all.filter((item) => item.status === 'draft');

    if (!selected.length) {
      throw Errors.badRequest('当前没有待发送的改动意见');
    }

    if (selected.some(c => c.status !== 'draft' || input.expectedVersions && input.expectedVersions[c.id] !== c.updatedAt)) {
      throw Errors.conflict('所选意见已在其他页面更改或发送，请刷新后核对');
    }
    const skippedOutdatedIds = selected.filter((c) => c.outdated && !input.includeOutdated).map((c) => c.id);
    const toSend = selected.filter((c) => !c.outdated || input.includeOutdated);

    if (!toSend.length) {
      throw Errors.conflict('所选意见对应的文件已变更，原行位置可能已偏移；请先核对最新改动，或确认后选择“仍发送旧意见”');
    }

    const promptText = formatDiffFeedbackPrompt(toSend, input.note);
    const sentIds = toSend.map(c => c.id);
    // 回执与 message.user 在同一事务提交；比较读取时的版本后才允许启动任务。
    const receipt = (messageId: string) => {
      const t = now();
      for (const comment of toSend) {
        const update = this.s.db.run(
          `UPDATE diff_comments SET status = 'sent', sent_at = ?, sent_message_id = ?, updated_at = MAX(?, updated_at + 1)
           WHERE id = ? AND task_id = ? AND status = 'draft' AND updated_at = ?`,
          t, messageId, t, comment.id, taskId, comment.updatedAt,
        );
        if (!update.changes) throw Errors.conflict('所选意见已在其他页面更改，请刷新后核对');
      }
    };
    const result = await this.s.tasks.prompt(taskId, promptText, [], undefined, {}, undefined, undefined, 'manual', false, receipt);
    return SendDiffCommentsResult.parse({
      taskId,
      messageId: result.messageId,
      sentIds,
      skippedOutdatedIds,
    });
  }
}

/** 聚合全局「待你决定」项：审批优先，其次待制作人拍板的讨论室请示（不暴露任何本机路径或密钥）。 */
export function collectAttention(s: Services) {
  const approvals = s.db.all<AttentionItem>(`
    SELECT 'approval:' || a.id AS id, 'approval' AS kind, a.task_id AS taskId,
      COALESCE(room.task_id, rr.room_id) AS roomId, a.id AS approvalId,
      COALESCE(json_extract(role.config,'$.name'), json_extract(t.role_config,'$.name')) AS roleName,
      t.title AS taskTitle, json_extract(a.request_json,'$.title') AS summary, a.created_at AS createdAt
    FROM approvals a JOIN tasks t ON t.id=a.task_id LEFT JOIN roles role ON role.id=t.role_id
    LEFT JOIN rooms room ON room.task_id=t.id LEFT JOIN task_links link ON link.task_id=t.id
    LEFT JOIN room_rounds rr ON rr.id=link.round_id
    WHERE a.status='pending' ORDER BY a.created_at, a.rowid
  `);
  const questions = s.db.all<AttentionItem>(`
    SELECT 'room_question:' || rr.id AS id, 'room_question' AS kind, t.id AS taskId, t.id AS roomId,
      NULL AS approvalId, COALESCE(json_extract(role.config,'$.name'), member.value ->> '$.name') AS roleName,
      t.title AS taskTitle, COALESCE(NULLIF(rr.note,''),json_extract(rr.posts,'$[#-1].text')) AS summary,
      t.updated_at AS createdAt
    FROM rooms r JOIN tasks t ON t.id=r.task_id
    JOIN room_rounds rr ON rr.rowid=(SELECT MAX(x.rowid) FROM room_rounds x WHERE x.room_id=r.task_id)
    LEFT JOIN roles role ON role.id=json_extract(rr.posts,'$[#-1].roleId')
    LEFT JOIN json_each(r.members) member ON member.value ->> '$.id'=json_extract(rr.posts,'$[#-1].roleId')
    LEFT JOIN workspace_operations op ON op.task_id=t.id
    WHERE rr.state='paused' AND json_extract(rr.posts,'$[#-1].kind')='question'
      AND NOT EXISTS(SELECT 1 FROM team_rounds WHERE round_id=rr.id)
      AND t.status NOT IN ('merged','discarded')
      AND COALESCE(json_extract(op.record_json,'$.state'),'') NOT IN ('applied','merged','rolled_back','discarded')
    ORDER BY t.updated_at DESC, rr.rowid DESC
  `);
  const automationApprovals = s.automations.pendingAttention().map(run => ({
    id: 'automation:' + run.id, kind: 'automation' as const, taskId: null, roomId: null, approvalId: null,
    roleName: null, projectId: run.projectId, ruleId: run.ruleId, runId: run.id,
    taskTitle: run.ruleName, summary: run.message, createdAt: run.at,
  }));
  const teamQuestions=s.db.all<AttentionItem>(`SELECT 'room_question:'||q.id AS id,'room_question' AS kind,
    r.room_id AS taskId,r.room_id AS roomId,r.round_id AS roundId,q.id AS questionId,NULL AS approvalId,
    json_extract(t.role_config,'$.name') AS roleName,root.title AS taskTitle,q.text AS summary,q.created_at AS createdAt
    FROM room_questions q JOIN room_attempts a ON a.id=q.attempt_id JOIN team_rounds r ON r.round_id=a.round_id
    JOIN tasks t ON t.id=a.task_id JOIN tasks root ON root.id=r.room_id
    WHERE r.open=1 AND r.stopping=0 AND q.state='pending' ORDER BY q.created_at,q.rowid`);
  const items = [...approvals, ...automationApprovals, ...questions,...teamQuestions];
  return {items,approvalCount:approvals.length+automationApprovals.length,questionCount:questions.length+teamQuestions.length};
}

export async function buildAttentionSummary(s: Services) {
  const {items,approvalCount,questionCount}=collectAttention(s);
  const redact = await redactorFor(s.secrets, items.map(i => [i.roleName, i.taskTitle, i.summary].join('\n')).join('\n'));
  const clean = (text: string) => hidePaths(redact.text(text));
  return AttentionSummary.parse({
    items: items.map(i => ({ ...i, roleName: i.roleName && clean(i.roleName), taskTitle: clean(i.taskTitle),
      summary: clean(i.summary.replace(/^岗位需要制作人决定：/, '')).slice(0, 200) })),
    approvalCount, questionCount,
  });
}
