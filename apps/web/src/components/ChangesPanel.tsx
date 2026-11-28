import { useEffect, useState } from 'react';
import type { Task, WorkspaceChanges, WorkspaceFileDiff } from '@aic/protocol';
import { api } from '../state/app';
import { useStore } from '../state/store';
import { changeFocus } from '../state/details';
import { asApiError, confirmDialog, formatApiError } from './ui';
import { toastError } from '../state/ui';
import { changeLabels, parseWorkspaceDiff, resolveChangeTarget } from '../lib/workspace-diff';
import { WorkspaceActions } from './workspace-actions';

export function ChangesPanel({ task, changes, error, refresh }: { task: Task; changes: WorkspaceChanges | null; error: string | null; refresh: () => void }) {
  const [choice, setChoice] = useState<{ path: string; reported: boolean } | null>(null);
  const [diff, setDiff] = useState<WorkspaceFileDiff | null>(null);
  const [diffError, setDiffError] = useState<string | null>(null), [restoring, setRestoring] = useState(false);
  const focus = useStore(changeFocus, s => s?.taskId === task.id ? s : null);
  const isolated = ['worktree', 'copy'].includes(task.workspace?.kind ?? '');
  const ready = task.workspace?.state === 'ready';
  const busy = ['running', 'waiting', 'queued', 'merged', 'discarded'].includes(task.status) || restoring;
  const requested = focus ? { path: focus.path, reported: true } : choice;
  const selected = requested?.reported && changes
    ? resolveChangeTarget(changes.files, requested.path, task.workspace?.path ?? null)
    : (changes?.files.find(f => f.path === requested?.path) ?? changes?.files[0])?.path ?? null;
  useEffect(() => {
    if (!focus) return;
    setChoice({ path: focus.path, reported: true });
    changeFocus.set(current => current === focus ? null : current);
  }, [focus]);
  useEffect(() => {
    let live = true; setDiff(null); setDiffError(null);
    if (!selected || !ready || !isolated) return;
    void api.taskFileDiff(task.id, selected).then(value => { if (live) { setDiff(value); setDiffError(null); } }).catch(e => { if (live) setDiffError(asApiError(e).message); });
    return () => { live = false; };
  }, [task.id, selected, changes, ready, isolated]);
  if (!isolated) return <div className="empty"><h3>旧任务没有独立副本</h3><p>请在“详细 → 输出”查看工具记录。</p></div>;
  if (!ready) return <div className="empty"><h3>{task.workspace?.operation?.removedAt?'工作副本已清理':'工作副本尚未准备好'}</h3><p>{task.workspace?.operation?.removedAt?'任务记录仍保留。':'请在“详细 → 环境”查看原因或完成复制确认。'}</p></div>;
  async function restore() {
    if (!selected || !await confirmDialog({ title: '还原文件', ok: '还原文件', danger: true, body: <><p>将 {selected} 还原到任务开始时的内容；新增文件会从副本中删除。</p><p>该文件在副本中的改动将丢失。原项目文件不受影响。</p></> })) return;
    setRestoring(true);
    try { await api.restoreWorkspaceFile(task.id, selected); setDiffError(null); refresh(); }
    catch (e) { const err = asApiError(e); setDiffError(formatApiError(err)); toastError(err); }
    finally { setRestoring(false); }
  }
  const current = changes?.files.find(f => f.path === selected);
  return <div className="changes-panel">
    <div className="changes-heading"><strong>相对 {task.workspace?.kind === 'copy' ? '任务开始前' : task.workspace?.baseBranch ?? '任务基准'} 的全部改动</strong><span><b className="stat-add">+{changes?.added ?? '—'}</b> <b className="stat-del">−{changes?.removed ?? '—'}</b></span><button type="button" className="btn ghost sm" onClick={refresh}>刷新</button></div>
    {task.workspace?.kind === 'copy' ? <p className="d-note changes-note">截至最新快照；每轮结束或还原文件后更新。</p> : null}
    {error ? <p className="changes-note" role="alert">改动读取失败：{error}</p> : null}
    {changes && requested?.reported && !selected ? <p className="changes-note" role="status">该文件尚未出现在实际改动中。可以刷新或从列表选择文件。</p> : null}
    {!changes ? <p className="changes-note" role="status">正在读取实际改动…</p> : !changes.files.length ? <p className="changes-note">工作副本没有改动。</p> : <>
      <ul className="changes-files" aria-label="改动文件">{changes.files.map(f => <li key={f.path}><button type="button" className={selected === f.path ? 'selected' : ''} aria-pressed={selected === f.path} onClick={() => { setChoice({ path: f.path, reported: false }); setDiffError(null); }}>
        <span className={'change-mark change-' + f.status} title={changeLabels[f.status]}>{f.status}</span><span className="change-path">{f.path}<small>{f.oldPath ? `原路径：${f.oldPath}` : changeLabels[f.status]}</small></span>
        <span className="change-stats">{f.tooLarge ? '文件过大' : f.binary ? '二进制' : <><span className="stat-add">+{f.added}</span> <span className="stat-del">−{f.removed}</span></>}</span>
      </button></li>)}</ul>
      {current ? <section className="change-detail" aria-label="文件差异"><div className="change-file-head"><strong>{selected}</strong><button type="button" className="btn sm ghost" disabled={busy || !!error || task.workspace?.largeFiles?.includes(current.oldPath ?? current.path)} onClick={() => void restore()}>{restoring ? '正在还原…' : '还原文件'}</button></div>
        {busy ? <p className="d-note changes-note">{restoring ? '正在还原副本文件…' : '任务运行中或已结束时不能还原文件。'}</p> : null}
        {diffError ? <p className="changes-note" role="alert">{diffError}</p> : !diff || diff.file.path !== selected ? <p className="changes-note" role="status">正在读取文件差异…</p> : diff.patch === null ? <p className="changes-note">{diff.file.tooLarge ? '文件过大，不显示文本差异' : '二进制文件'} · {diff.file.beforeSize.toLocaleString()} → {diff.file.afterSize.toLocaleString()} 字节</p> : <div className="diff-scroll" tabIndex={0} aria-label="差异内容"><table className="diff-table"><thead><tr><th>原行</th><th>新行</th><th>内容</th></tr></thead><tbody>{parseWorkspaceDiff(diff.patch).map((line, index) => <tr key={index} className={'diff-' + line.kind}><td>{line.oldLine}</td><td>{line.newLine}</td><td><code><span aria-hidden="true">{line.kind === 'add' ? '+' : line.kind === 'remove' ? '−' : ' '}</span>{line.text}</code></td></tr>)}</tbody></table></div>}
      </section> : null}
    </>}
    <WorkspaceActions task={task} changes={changes} refresh={refresh}/>
  </div>;
}
