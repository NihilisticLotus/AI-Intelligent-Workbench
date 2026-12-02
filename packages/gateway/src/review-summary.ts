import { REVIEW_SUMMARY_MAX_BYTES, type ReviewSummaryPreview, type ReviewSummaryRequest } from '@aic/protocol';
import { DiffComments, diffCommentLocation } from './diff-comments';
import { HandoffRedactor } from './handoff/redact';
import type { Services } from './services';
import { Errors } from './util';
import { hideWorkspacePaths } from './workspace-table';

const statusNames = { draft: '待交回', sent: '已交回修订', resolved: '已解决' } as const;

/** 摘要只导出制作人选中的意见、位置与状态，不携带补丁正文或副本宿主路径。 */
export async function previewReviewSummary(s: Services, comments: DiffComments, taskId: string, input: ReviewSummaryRequest): Promise<ReviewSummaryPreview> {
  const ids = input.items.map(item => item.id);
  const sessionAtStart = s.tasks.sessionSecrets(taskId);
  const selected = await comments.listSelected(taskId, ids);
  const versions = new Map(input.items.map(item => [item.id, item.updatedAt]));
  const changed = () => Errors.conflict('所选意见已发生变化，请刷新改动面板并重新选择。');
  if (selected.some(item => versions.get(item.id) !== item.updatedAt)) throw changed();

  const content = selected.map(item => item.filePath + '\n' + item.body).join('\n');
  const stored = await s.secrets.forStableRedaction(content);
  const redact = new HandoffRedactor([...stored, ...sessionAtStart, ...s.tasks.sessionSecrets(taskId)]);
  const blocks = selected.map((item, index) => {
    const file = /[\\:\u0000-\u001f]/.test(item.filePath) || item.filePath.startsWith('/') || item.filePath.split('/').includes('..')
      ? '（已隐藏路径）' : redact.text(item.filePath);
    const status = statusNames[item.status] + (item.outdated ? '，位置需复核' : '');
    return `${index + 1}. ${file} · ${diffCommentLocation(item)} · ${status}\n${hideWorkspacePaths(redact.text(item.body))}`;
  });
  const text = '改动审阅意见（' + blocks.length + ' 条）\n\n' + blocks.join('\n\n');
  if (Buffer.byteLength(text, 'utf8') > REVIEW_SUMMARY_MAX_BYTES) throw Errors.badRequest('摘要超过 64 KiB，请减少所选意见后再预览。');
  // 读取比较树与保管库均为异步操作。发送响应前复核本任务条目仍是制作人勾选的版本。
  const rows = s.db.all<{ id: string; updated_at: number }>(
    'SELECT id,updated_at FROM diff_comments WHERE task_id=? AND id IN (' + ids.map(() => '?').join(',') + ')', taskId, ...ids,
  );
  if (rows.length !== ids.length || rows.some(row => versions.get(row.id) !== row.updated_at)) throw changed();
  return { text };
}
