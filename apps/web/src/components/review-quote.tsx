import { useEffect, useState } from 'react';
import { DiffCommentComparison, type DiffComment, type WorkspaceFileDiff } from '@aic/protocol';
import { api } from '../state/app';
import { formatApiError } from './ui';

export function readQuoteComparison(taskId: string, commentId: string) {
  return api.request('GET', '/tasks/' + encodeURIComponent(taskId) + '/diff-comments/' + encodeURIComponent(commentId) + '/comparison',
    { parse: DiffCommentComparison });
}

export function ComparisonColumns({ value, diff, label, refresh }: {
  value: DiffCommentComparison; diff: WorkspaceFileDiff; label: string; refresh: () => void;
}) {
  const blocked = diff.reviewBlockedReason ?? diff.hiddenReason;
  if (!blocked && value.patchHash !== (diff.patchHash ?? null)) {
    return <p role="status">{value.reason || '当前文件版本已变化。'}请刷新后核对。 <button type="button" className="btn sm" onClick={refresh}>刷新改动和意见</button></p>;
  }
  const original = blocked ? null : value.original, current = blocked ? null : value.current;
  return <>
    {(blocked || value.reason) && <p role="status">{blocked ?? value.reason}</p>}
    <div className="review-comparison-columns">
      <section><strong>批注时摘录</strong><pre>{original === null ? '原行内容已隐藏。' : original || '（空行）'}</pre></section>
      <section><strong>当前差异 · {label}</strong><pre>{current === null ? '当前没有可公开的同位摘录。' : current || '（空行）'}</pre></section>
    </div>
  </>;
}

function ComparisonRead({ comment, diff, label, refresh }: {
  comment: DiffComment; diff: WorkspaceFileDiff; label: string; refresh: () => void;
}) {
  const [value, setValue] = useState<DiffCommentComparison | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void readQuoteComparison(comment.taskId, comment.id).then(reply => { if (live) setValue(reply); })
      .catch(e => { if (live) setError(formatApiError(e)); });
    return () => { live = false; };
  }, [comment.taskId, comment.id, attempt]);
  if (error) return <p role="alert">{error} <button type="button" className="btn sm" onClick={() => {
    setError(''); setAttempt(previous => previous + 1);
  }}>重新读取对照</button></p>;
  if (!value) return <p role="status">正在核对引用与当前行…</p>;
  return <ComparisonColumns value={value} diff={diff} label={label} refresh={refresh}/>;
}

export function ReviewQuoteComparison({ comment, diff, label, revision, refresh }: {
  comment: DiffComment; diff: WorkspaceFileDiff | null; label: string; revision: number; refresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const key = JSON.stringify([comment.taskId,comment.id,comment.updatedAt,comment.outdated,comment.filePath,
    diff?.file.path,diff?.patchHash,diff?.hiddenReason,diff?.reviewBlockedReason,revision]);
  return <details className="review-compare" onToggle={e => setOpen(e.currentTarget.open)}><summary>对照引用与当前行</summary>
    {open && (diff && diff.file.path === comment.filePath
      ? <ComparisonRead key={key} comment={comment} diff={diff} label={label} refresh={refresh}/>
      : <p role="status">正在核对当前文件版本…</p>)}
  </details>;
}
