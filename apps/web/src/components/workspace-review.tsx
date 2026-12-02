import { useCallback, useEffect, useState } from 'react';
import type { Task, WorkspaceFileDiff, WorkspaceTablePreview, WorkspaceTurnChanges } from '@aic/protocol';
import { changeLabels } from '../lib/workspace-diff';
import { api, useApp } from '../state/app';
import { formatApiError } from './ui';

export function LatestTurnSummary({ summary }: { summary: WorkspaceTurnChanges }) {
  if (summary.status === 'unavailable') return <p className="changes-note" role="status">{summary.reason}</p>;
  return <>
    <div className="changes-heading">
      <strong>本轮改动 · {summary.totalFiles} 个文件</strong>
      <span><b className="stat-add">+{summary.added}</b> <b className="stat-del">−{summary.removed}</b></span>
    </div>
    <p className="d-note changes-note">
      {new Date(summary.completedAt).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' })} 完成。逐行核对或添加意见请切换到任务累计。
    </p>
    {summary.truncated && <p className="changes-note" role="status">文件较多，清单已截断，显示其中 {summary.files.length} 个。</p>}
    {summary.totalFiles === 0 ? <p className="changes-note">这一轮没有文件改动。</p> :
      <ul className="changes-files turn-files" aria-label="最近完成轮的改动文件">
        {summary.files.map((file, index) => <li key={index}>
          <span className={'change-mark change-' + file.status} aria-hidden="true">{file.status}</span>
          <span className="change-path">{file.path}<small>{changeLabels[file.status]}{file.oldPath && ` · 原路径：${file.oldPath}`}</small></span>
          <span className="change-stats">{file.tooLarge ? '文件过大' : file.binary ? '二进制' : <><span className="stat-add">+{file.added}</span> <span className="stat-del">−{file.removed}</span></>}</span>
        </li>)}
      </ul>}
  </>;
}

export function TableContents({ preview }: { preview: WorkspaceTablePreview }) {
  if (preview.status === 'unavailable') return <p className="changes-note" role="status">{preview.reason}</p>;
  if (!preview.rows.length) return <p className="changes-note">配表为空。</p>;
  const columns = Math.max(...preview.rows.map(row => row.length));
  return <>
    <p className="d-note changes-note">当前副本 · 只读 · 已显示 {preview.rows.length} 行
      {preview.truncated && '。预览已截断，可切换到文本差异继续核对。'}
    </p>
    <div className="workspace-table-scroll" role="region" tabIndex={0} aria-label="配表内容">
      <table className="workspace-table" aria-label={preview.path}>
        <thead><tr><th scope="col">行</th>
          {Array.from({ length: columns }, (_, index) => <th key={index} scope="col">列 {index + 1}</th>)}
        </tr></thead>
        <tbody>{preview.rows.map((row, index) => <tr key={index}>
          <th scope="row">{index + 1}</th>
          {row.map((cell, column) => <td key={column}>{cell}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
  </>;
}

export function UnavailableFileDiff({ diff }: { diff: WorkspaceFileDiff }) {
  const reason = diff.hiddenReason ?? (diff.file.tooLarge ? '文件过大，不显示文本差异' : '二进制文件');
  return <p className="changes-note" role="status">{reason} · {diff.file.beforeSize.toLocaleString()} → {diff.file.afterSize.toLocaleString()} 字节</p>;
}

function useReviewRead<T>(read: () => Promise<T>, revision: string) {
  const [reply, setReply] = useState<{ revision: string; result: { value: T } | { error: string } } | null>(null);
  useEffect(() => {
    let live = true;
    void read().then(value => { if (live) setReply({ revision, result: { value } }); })
      .catch(error => { if (live) setReply({ revision, result: { error: formatApiError(error) } }); });
    return () => { live = false; };
  }, [read, revision]);
  return reply?.revision === revision ? reply.result : null;
}

export function LatestTurnReview({ task, reload, retry }: { task: Task; reload: number; retry: () => void }) {
  const connection = useApp(s => s.conn);
  const read = useCallback(() => api.latestTurnChanges(task.id), [task.id]);
  const result = useReviewRead(read, JSON.stringify([task.status, task.status === 'review' && task.updatedAt, connection, reload]));
  if (!result) return <p className="changes-note" role="status">正在读取最近完成轮…</p>;
  if ('error' in result) return <p className="changes-note" role="alert">回合摘要读取失败：{result.error} <button type="button" className="btn sm" onClick={retry}>重新读取摘要</button></p>;
  return <LatestTurnSummary summary={result.value} />;
}

export function WorkspaceTableReview({ taskId, path, revision, retry }: { taskId: string; path: string; revision: string; retry: () => void }) {
  const read = useCallback(() => api.workspaceTablePreview(taskId, path), [taskId, path]);
  const result = useReviewRead(read, revision);
  if (!result) return <p className="changes-note" role="status">正在读取配表…</p>;
  if ('error' in result) return <p className="changes-note" role="alert">配表读取失败：{result.error} <button type="button" className="btn sm" onClick={retry}>重新读取配表</button></p>;
  return <TableContents preview={result.value} />;
}
