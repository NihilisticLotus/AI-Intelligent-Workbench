// 工作副本 Diff 行级评审意见服务与跨岗位「待你决定」聚合：
// - 设计借鉴 stablyai/orca @ 95a979a34d0d65be4a8237f9f090f337cf2bf886（MIT 许可）的 diff-comments 与 NeedsYou 思路，按 AI Console 架构独立实现。
// - 严禁返回本机路径或密钥；所有回传修订严格复用原任务的 TaskService.prompt（保留岗位人设、模型、权限上限与工作副本隔离）。
import { wrapProvenance } from './security/provenance';
import { hidePaths, redactorFor } from './long-memory';
import { HandoffRedactor } from './handoff/redact';
import {
  AttentionSummary,
  CreateDiffCommentBody,
  DiffComment,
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
  for (const text of patch.replace(/\n$/, '').split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
    } else if (inHunk && text.startsWith('+')) {
      lines.push({ kind: 'add', oldLine: null, newLine: newLine++, text: text.slice(1) });
    } else if (inHunk && text.startsWith('-')) {
      lines.push({ kind: 'remove', oldLine: oldLine++, newLine: null, text: text.slice(1) });
    } else if (inHunk && text.startsWith(' ')) {
      lines.push({ kind: 'context', oldLine: oldLine++, newLine: newLine++, text: text.slice(1) });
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

function reviewComment(comment: DiffComment, hash: string | undefined, redact: HandoffRedactor) {
  const state = freshness(comment, hash);
  // 旧记录只保存当时的文件名。改扩展名、删除或结束任务后无法从它核实原行的公开范围。
  const lineText = state.outdated ? '（原行内容已隐藏，请核对当前文件）' : redact.text(comment.lineText, comment.filePath);
  return { ...comment, ...state, lineText, filePath: redact.text(comment.filePath) };
}

/** 将多条行级意见整理为确定性、引用安全的中文修订提示，供交回原岗位执行。 */
export function formatDiffFeedbackPrompt(comments: readonly DiffComment[], note?: string): string {
  const blocks = comments.map((c, idx) => {
    const loc = c.side === 'new'
      ? `新文件第 ${c.newLine} 行`
      : `原文件第 ${c.oldLine} 行`;
    const kindLabel = c.lineKind === 'add' ? '新增行' : c.lineKind === 'remove' ? '删除行' : '上下文行';
    const snippet = c.lineText.replace(/\r?\n/g, ' ').slice(0, 300);
    const staleTag = c.outdated ? '\n提示：该文件此后有变动，请先核对最新代码再定位修改。' : '';
    return [
      `${idx + 1}. 改动位置`,
      wrapProvenance('external_data', '工作副本差异', [
        `文件：${c.filePath}`,
        `位置：${loc}（${kindLabel}）`,
        ...(snippet ? [`参考行内容：\`${snippet.replace(/`/g, "'")}\``] : []),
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

  private async commentRedactor(taskId: string, text: string) {
    const stored = await this.s.secrets.forRedaction(text);
    return new HandoffRedactor([...stored, ...this.s.tasks.sessionSecrets(taskId)]);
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
    const comments = rows.map(rowToComment);
    const patches = await this.livePatches(taskId, comments.map((c) => c.filePath));
    const redact = await this.commentRedactor(taskId, comments.map(c => c.filePath + '\n' + c.lineText).join('\n'));
    const enriched = comments.map(comment => reviewComment(comment, patches.get(comment.filePath), redact));
    return DiffCommentList.parse({ items: enriched });
  }

  async create(taskId: string, raw: CreateDiffCommentBody) {
    const input = CreateDiffCommentBody.parse(raw);
    const task = this.s.tasks.get(taskId);
    if (['merged', 'discarded'].includes(task.status)) {
      throw Errors.invalidState('任务已结束，不能再新增改动意见');
    }
    const diff = await this.s.tasks.workspaceOperation(taskId, (m) => m.fileDiff(taskId, input.filePath));
    if (diff.patch === null) {
      throw Errors.badRequest('该文件没有可批注的文本差异');
    }
    const lines = parsePatchLines(diff.patch);
    const matchedLine = lines.find((line) =>
      input.side === 'new'
        ? line.newLine === input.newLine && line.newLine !== null
        : line.oldLine === input.oldLine && line.oldLine !== null,
    );
    if (!matchedLine || matchedLine.kind !== input.lineKind
        || input.patchHash !== undefined && input.patchHash !== diff.patchHash
        || input.lineText !== undefined && input.lineText !== matchedLine.text.slice(0, 4000)) {
      throw Errors.conflict('这段差异已经变化，请刷新后重新选择改动行');
    }
    const redact = await this.commentRedactor(taskId, diff.file.path + '\n' + matchedLine.text);
    const excerpt = redact.text(matchedLine.text, diff.file.path).slice(0, 4000);
    this.requireOpen(taskId);
    const t = now();
    const id = newId('dc');
    this.s.db.run(
      `INSERT INTO diff_comments
       (id, task_id, file_path, side, old_line, new_line, line_kind, line_text, patch_hash, body, status, sent_at, sent_message_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', NULL, NULL, ?, ?)`,
      id,
      taskId,
      diff.file.path,
      input.side,
      matchedLine.oldLine,
      matchedLine.newLine,
      matchedLine.kind,
      excerpt,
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
export async function buildAttentionSummary(s: Services) {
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
      AND t.status NOT IN ('merged','discarded')
      AND COALESCE(json_extract(op.record_json,'$.state'),'') NOT IN ('applied','merged','rolled_back','discarded')
    ORDER BY t.updated_at DESC, rr.rowid DESC
  `);
  const items = [...approvals, ...questions];
  const redact = await redactorFor(s.secrets, items.map(i => [i.roleName, i.taskTitle, i.summary].join('\n')).join('\n'));
  const clean = (text: string) => hidePaths(redact.text(text));
  return AttentionSummary.parse({
    items: items.map(i => ({ ...i, roleName: i.roleName && clean(i.roleName), taskTitle: clean(i.taskTitle),
      summary: clean(i.summary.replace(/^岗位需要制作人决定：/, '')).slice(0, 200) })),
    approvalCount: approvals.length, questionCount: questions.length,
  });
}
