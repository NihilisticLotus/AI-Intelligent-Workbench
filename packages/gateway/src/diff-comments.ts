// 工作副本 Diff 行级评审意见服务与跨岗位「待你决定」聚合：
// - 设计借鉴 stablyai/orca @ 95a979a34d0d65be4a8237f9f090f337cf2bf886（MIT 许可）的 diff-comments 与 NeedsYou 思路，按 AI Console 架构独立实现。
// - 严禁返回本机路径或密钥；所有回传修订严格复用原任务的 TaskService.prompt（保留岗位人设、模型、权限上限与工作副本隔离）。
import { createHash } from 'node:crypto';
import {
  AttentionSummary,
  CreateDiffCommentBody,
  DiffComment,
  DiffCommentList,
  PatchDiffCommentBody,
  SendDiffCommentsBody,
  SendDiffCommentsResult,
  type AttentionItem,
  type Role,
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

export function hashDiffPatch(patch: string): string {
  return createHash('sha256').update(patch, 'utf8').digest('hex');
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

export function evaluateCommentOutdated(
  comment: Pick<DiffComment, 'side' | 'oldLine' | 'newLine' | 'lineText' | 'patchHash'>,
  currentPatch: string | null,
): { outdated: boolean; outdatedReason: string | null } {
  if (currentPatch === null) {
    return { outdated: true, outdatedReason: '该文件当前已无文本改动（可能已修订或还原）' };
  }
  if (hashDiffPatch(currentPatch) === comment.patchHash) {
    return { outdated: false, outdatedReason: null };
  }
  const lines = parsePatchLines(currentPatch);
  const match = lines.find((line) =>
    comment.side === 'new'
      ? line.newLine === comment.newLine && line.newLine !== null
      : line.oldLine === comment.oldLine && line.oldLine !== null,
  );
  if (match && match.text === comment.lineText) {
    return { outdated: true, outdatedReason: '文件其他位置已再次变更，请核对原意见是否仍适用' };
  }
  return { outdated: true, outdatedReason: '文件已变更，原行位置或内容已发生变化' };
}

/** 将多条行级意见整理为确定性、引用安全的中文修订提示，供交回原岗位执行。 */
export function formatDiffFeedbackPrompt(comments: readonly DiffComment[], note?: string): string {
  const blocks = comments.map((c, idx) => {
    const loc = c.side === 'new'
      ? `新文件第 ${c.newLine} 行`
      : `原文件第 ${c.oldLine} 行（已删除）`;
    const kindLabel = c.lineKind === 'add' ? '新增行' : c.lineKind === 'remove' ? '删除行' : '上下文行';
    const snippet = c.lineText.replace(/\r?\n/g, ' ').slice(0, 300);
    const staleTag = c.outdated ? '\n提示：该文件此后有变动，请先核对最新代码再定位修改。' : '';
    return [
      `${idx + 1}. 文件：${c.filePath}`,
      `   位置：${loc}（${kindLabel}）`,
      ...(snippet ? [`   参考行内容：\`${snippet.replace(/`/g, "'")}\``] : []),
      `   修改意见：${c.body}${staleTag}`,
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

  private getRow(taskId: string, commentId: string): DiffCommentRow {
    const row = this.s.db.get<DiffCommentRow>(
      'SELECT * FROM diff_comments WHERE id = ? AND task_id = ?',
      commentId,
      taskId,
    );
    if (!row) throw Errors.notFound('找不到这条改动意见');
    return row;
  }

  private async livePatches(taskId: string, filePaths: readonly string[]): Promise<Map<string, string | null>> {
    const patches = new Map<string, string | null>();
    if (!filePaths.length) return patches;
    const task = this.s.tasks.get(taskId);
    if (!['worktree', 'copy'].includes(task.workspace?.kind ?? '') || task.workspace?.state !== 'ready') {
      for (const fp of filePaths) patches.set(fp, null);
      return patches;
    }
    const unique = [...new Set(filePaths)];
    let changedSet: Set<string> | null = null;
    try {
      const summary = await this.s.tasks.workspaceOperation(taskId, (m) => m.diff(taskId));
      changedSet = new Set(summary.files.map((f) => f.path));
    } catch {
      changedSet = null;
    }
    for (const fp of unique) {
      if (changedSet && !changedSet.has(fp)) {
        patches.set(fp, null);
        continue;
      }
      try {
        const fileDiff = await this.s.tasks.workspaceOperation(taskId, (m) => m.fileDiff(taskId, fp));
        patches.set(fp, fileDiff.patch);
      } catch {
        patches.set(fp, null);
      }
    }
    return patches;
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
    const enriched = comments.map((comment) => {
      const state = evaluateCommentOutdated(comment, patches.get(comment.filePath) ?? null);
      return { ...comment, ...state };
    });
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
    if (!matchedLine) {
      throw Errors.conflict('该行已不在当前差异中，请刷新差异后重新选择改动行');
    }
    const t = now();
    const id = newId('dc');
    const patchHash = hashDiffPatch(diff.patch);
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
      matchedLine.text.slice(0, 4000),
      patchHash,
      input.body,
      t,
      t,
    );
    return DiffComment.parse({
      ...rowToComment(this.getRow(taskId, id)),
      outdated: false,
      outdatedReason: null,
    });
  }

  async patch(taskId: string, commentId: string, raw: PatchDiffCommentBody) {
    const input = PatchDiffCommentBody.parse(raw);
    const existing = this.getRow(taskId, commentId);
    const nextBody = input.body ?? existing.body;
    // 编辑正文时若原意见曾已发送，重置为 draft 方便重新交回修订
    const nextStatus = input.status ?? (input.body !== undefined && existing.status === 'sent' ? 'draft' : existing.status);
    const clearSent = input.body !== undefined && existing.status === 'sent';
    const t = now();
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
    return DiffComment.parse({
      ...updated,
      ...evaluateCommentOutdated(updated, patches.get(updated.filePath) ?? null),
    });
  }

  remove(taskId: string, commentId: string) {
    this.getRow(taskId, commentId);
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

    const skippedOutdatedIds = selected.filter((c) => c.outdated && !input.includeOutdated).map((c) => c.id);
    const toSend = selected.filter((c) => !c.outdated || input.includeOutdated);

    if (!toSend.length) {
      throw Errors.conflict('所选意见对应的文件已变更，原行位置可能已偏移；请先核对最新改动，或确认后选择“仍发送旧意见”');
    }

    const promptText = formatDiffFeedbackPrompt(toSend, input.note);
    const result = await this.s.tasks.prompt(taskId, promptText);
    const t = now();
    const sentIds = toSend.map((c) => c.id);
    this.s.db.tx(() => {
      for (const id of sentIds) {
        this.s.db.run(
          "UPDATE diff_comments SET status = 'sent', sent_at = ?, sent_message_id = ?, updated_at = ? WHERE id = ? AND task_id = ?",
          t,
          result.messageId,
          t,
          id,
          taskId,
        );
      }
    });
    return SendDiffCommentsResult.parse({
      taskId,
      messageId: result.messageId,
      sentIds,
      skippedOutdatedIds,
    });
  }
}

/** 聚合全局「待你决定」项：审批优先，其次待制作人拍板的讨论室请示（不暴露任何本机路径或密钥）。 */
export function buildAttentionSummary(s: Services) {
  const roleNameOf = (taskId: string, explicitRoleId?: string | null): string | null => {
    const row = s.db.get<{ role_id: string | null; role_config: string | null }>(
      'SELECT role_id, role_config FROM tasks WHERE id = ?',
      taskId,
    );
    const targetRoleId = explicitRoleId ?? row?.role_id;
    if (targetRoleId) {
      const live = s.db.get<{ config: string }>('SELECT config FROM roles WHERE id = ?', targetRoleId);
      if (live) {
        try { return (JSON.parse(live.config) as Pick<Role, 'name'>).name ?? null; } catch { /* ignore */ }
      }
    }
    if (row?.role_config) {
      try { return (JSON.parse(row.role_config) as Pick<Role, 'name'>).name ?? null; } catch { /* ignore */ }
    }
    return null;
  };

  const items: AttentionItem[] = [];
  const pendingApprovals = s.tasks.listApprovals('pending');
  for (const a of pendingApprovals) {
    let taskTitle = '任务';
    let roomId: string | null = null;
    try {
      const t = s.tasks.get(a.taskId);
      taskTitle = t.title;
      roomId = t.roomId ?? null;
    } catch { /* 任务可能刚被删 */ }
    items.push({
      id: 'approval:' + a.id,
      kind: 'approval',
      taskId: a.taskId,
      roomId,
      approvalId: a.id,
      roleName: roleNameOf(a.taskId),
      taskTitle,
      summary: a.title,
      createdAt: a.createdAt,
    });
  }

  // 读取所有最近一轮处于 paused 且最新发言为 question 的讨论室（尚未开启新轮次）
  const roomRows = s.db.all<{
    room_id: string;
    round_id: string;
    state: string;
    note: string;
    posts: string;
    title: string;
    updated_at: number;
  }>(`
    SELECT rr.room_id, rr.id AS round_id, rr.state, rr.note, rr.posts, t.title, t.updated_at
    FROM room_rounds rr
    JOIN tasks t ON t.id = rr.room_id
    WHERE rr.rowid = (SELECT MAX(r2.rowid) FROM room_rounds r2 WHERE r2.room_id = rr.room_id)
      AND rr.state = 'paused'
    ORDER BY t.updated_at DESC
  `);

  let questionCount = 0;
  for (const r of roomRows) {
    let posts: Array<{ roleId: string; text: string; kind: string }> = [];
    try { posts = JSON.parse(r.posts) as typeof posts; } catch { continue; }
    const last = posts.at(-1);
    if (!last || last.kind !== 'question') continue;
    questionCount++;
    items.push({
      id: 'room_question:' + r.round_id,
      kind: 'room_question',
      taskId: r.room_id,
      roomId: r.room_id,
      approvalId: null,
      roleName: roleNameOf(r.room_id, last.roleId),
      taskTitle: r.title,
      summary: (r.note || last.text).replace(/^岗位需要制作人决定：/, '').slice(0, 200),
      createdAt: r.updated_at,
    });
  }

  return AttentionSummary.parse({
    items,
    approvalCount: pendingApprovals.length,
    questionCount,
  });
}
