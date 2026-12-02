import { useEffect, useMemo, useRef, useState } from 'react';
import { Role, type DiffComment, type Task, type WorkspaceChanges, type WorkspaceFileDiff } from '@aic/protocol';
import { api, useApp } from '../state/app';
import { useStore } from '../state/store';
import { changeFocus } from '../state/details';
import { asApiError, confirmDialog, formatApiError } from './ui';
import { toast, toastError } from '../state/ui';
import { changeLabels, parseWorkspaceDiff, resolveChangeTarget } from '../lib/workspace-diff';
import { WorkspaceActions } from './workspace-actions';
import { LatestTurnReview, UnavailableFileDiff, WorkspaceTableReview } from './workspace-review';
import { learningRequest } from './learning-controls';
import type { ReviewSelection } from '../lib/review-lines';
import { ReviewDiff } from './review-diff';
import { ReviewQuoteComparison } from './review-quote';
import { useFileReviewMarks } from './file-review-marks';
import { ReviewSummary } from './review-summary';

interface DraftAnchor {
  filePath: string;
  side: 'new' | 'old';
  oldLine: number | null;
  newLine: number | null;
  lineKind: 'add' | 'remove' | 'context';
  lineText: string;
  patchHash?: string;
  outdated?: boolean;
  endLine?: number;
}

const statusLabel: Record<DiffComment['status'], string> = {
  draft: '待发送',
  sent: '已交回修订',
  resolved: '已解决',
};

export function ChangesPanel({ task, changes, error, refresh }: { task: Task; changes: WorkspaceChanges | null; error: string | null; refresh: () => void }) {
  const [scope, setScope] = useState<'task' | 'turn'>('task');
  const [tablePath, setTablePath] = useState<string | null>(null);
  const [reviewReload, setReviewReload] = useState(0);
  const [choice, setChoice] = useState<{ path: string; reported: boolean } | null>(null);
  const [diff, setDiff] = useState<WorkspaceFileDiff | null>(null);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);

  // Diff 行级评审意见状态（借鉴 Orca Review AI Output，按 AI Console /api/v1 原生持久化）
  const [comments, setComments] = useState<DiffComment[]>([]);
  const [commentsRev, setCommentsRev] = useState(0);
  const [readError, setReadError] = useState<string | null>(null);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [anchor, setAnchor] = useState<DraftAnchor | null>(null);
  const [draftBody, setDraftBody] = useState('');
  const [savingComment, setSavingComment] = useState(false);
  const [editing, setEditing] = useState<DiffComment | null>(null);
  const [editBody, setEditBody] = useState('');
  const [sendNote, setSendNote] = useState('');
  const [sending, setSending] = useState(false);
  const [needOutdatedConfirm, setNeedOutdatedConfirm] = useState(false);
  const [roleName, setRoleName] = useState<string | null>(null);

  const fileHeading = useRef<HTMLElement>(null);
  const missingFile = useRef<HTMLParagraphElement>(null);
  const focus = useStore(changeFocus, s => s?.taskId === task.id ? s : null);
  const isolated = ['worktree', 'copy'].includes(task.workspace?.kind ?? '');
  const ready = task.workspace?.state === 'ready';
  const isRoomRoot = task.roomId === task.id;
  const busy = ['running', 'waiting', 'queued', 'merged', 'discarded'].includes(task.status) || restoring;
  const finished = ['merged', 'discarded'].includes(task.status);
  const requested = focus && focus.path ? { path: focus.path, reported: true } : choice;
  const selected = requested
    ? resolveChangeTarget(changes?.files ?? [], requested.path, task.workspace?.path ?? null)
    : changes?.files[0]?.path ?? null;
  const showTurn = scope === 'turn' && !focus;
  const showTable = !focus && selected !== null && tablePath === selected;
  const connection = useApp(s => s.conn);
  const reviews = useFileReviewMarks(task.id, isolated && ready && !showTurn && changes && !error
    ? JSON.stringify([changes.revision, reviewReload, connection]) : null);
  const marks = useMemo(() => new Map(reviews.current?.items?.map(mark => [mark.path, mark])), [reviews.current]);

  useEffect(() => {
    if (!focus) return;
    setScope('task'); setTablePath(null);
    if (focus.path) {
      setChoice({ path: focus.path, reported: true });
      const target = fileHeading.current ?? missingFile.current;
      if (!target && !error && ready && isolated) return;
      target?.focus();
    }
    changeFocus.set(current => current === focus ? null : current);
  }, [focus, changes, error, ready, isolated]);

  useEffect(() => {
    let live = true;
    setRoleName(null);
    if (!task.roleId) return;
    void learningRequest('GET', `/roles/${encodeURIComponent(task.roleId)}`, Role)
      .then((role) => { if (live) setRoleName(role.name); })
      .catch(() => { /* 岗位可能已删除，退回通用称呼 */ });
    return () => { live = false; };
  }, [task.roleId]);

  useEffect(() => {
    let live = true; setDiffError(null);
    if (!selected || !ready || !isolated || showTurn || showTable) { setDiff(null); return; }
    // 手动刷新及后到的文件清单可先后读取同一版本。保留正在点选的行，待结果到达才替换。
    setDiff(previous => previous?.file.path === selected ? previous : null);
    void api.taskFileDiff(task.id, selected).then(value => { if (live) { setDiff(value); setDiffError(null); } })
      .catch(e => { if (live) { setDiff(null); setDiffError(asApiError(e).message); } });
    return () => { live = false; };
  }, [task.id, selected, changes, ready, isolated, showTurn, showTable, reviewReload]);

  useEffect(() => {
    let live = true;
    if (!isolated || !ready || showTurn) return;
    void api.listDiffComments(task.id)
      .then((res) => { if (live) { setComments(res.items); setReadError(null); } })
      .catch((e) => { if (live) setReadError(asApiError(e).message); });
    return () => { live = false; };
  }, [task.id, isolated, ready, showTurn, changes, commentsRev, reviewReload]);

  const currentDiff = !showTable && !error && diff?.file.path === selected ? diff : null;
  const parsedLines = useMemo(() => (currentDiff?.patch ? parseWorkspaceDiff(currentDiff.patch) : []), [currentDiff?.patch]);
  const locations = useMemo(() => {
    const old = new Map<number,number>(), next = new Map<number,number>();
    parsedLines.forEach((line,i) => {
      if (line.oldLine !== null) old.set(line.oldLine,i);
      if (line.newLine !== null) next.set(line.newLine,i);
    });
    return { old, new:next };
  }, [parsedLines]);

  const { inlineByIndex, unanchoredComments } = useMemo(() => {
    const byIndex = new Map<number, DiffComment[]>();
    const placed = new Set<string>();
    if (selected && currentDiff?.patchHash) {
      for (const c of comments) {
        if (c.filePath !== selected || c.outdated || c.patchHash !== currentDiff.patchHash) continue;
        const number = c.side === 'old' ? c.oldLine : c.newLine;
        const idx = number !== null ? locations[c.side].get(number) : undefined;
        if (idx !== undefined) {
          const bucket = byIndex.get(idx) ?? [];
          bucket.push(c);
          byIndex.set(idx, bucket);
          placed.add(c.id);
        }
      }
    }
    const unanchored = comments.filter((c) => !placed.has(c.id));
    return { inlineByIndex: byIndex, unanchoredComments: unanchored };
  }, [comments, currentDiff?.patchHash, locations, selected]);
  const commentRows = useMemo(() => new Set(inlineByIndex.keys()), [inlineByIndex]);

  const draftComments = comments.filter((c) => c.status === 'draft');
  const activeDrafts = draftComments.filter((c) => !c.outdated);
  const outdatedDrafts = draftComments.filter((c) => c.outdated);
  const outdatedCount = comments.filter((c) => c.outdated && c.status !== 'resolved').length;
  const deletedEdit = editing !== null && !comments.some(c => c.id === editing.id);

  if (!isolated) return <div className="empty"><h3>旧任务没有独立副本</h3><p>请在“详细 → 输出”查看工具记录。</p></div>;
  function reread() {
    setCommentError(null);
    if (!reviews.action?.busy) reviews.clearError();
    setReviewReload(n => n + 1);
    if (!showTurn) refresh();
  }
  const scopeBar = <div className="review-toolbar">
    <div className="work-view-switch" role="group" aria-label="改动范围">
      <button type="button" aria-pressed={!showTurn} onClick={() => setScope('task')}>任务累计</button>
      <button type="button" aria-pressed={showTurn} onClick={() => setScope('turn')}>最近完成轮</button>
    </div>
    <button type="button" className="btn ghost sm" onClick={reread}>刷新</button>
  </div>;
  if (showTurn) return <div className="changes-panel">{scopeBar}<LatestTurnReview task={task} reload={reviewReload} retry={reread} /></div>;
  if (!ready) return <div className="changes-panel">{scopeBar}<div className="empty"><h3>{task.workspace?.operation?.removedAt?'工作副本已清理':'工作副本尚未准备好'}</h3><p>{task.workspace?.operation?.removedAt?'任务记录仍保留。':'请在“详细 → 环境”查看原因或完成复制确认。'}</p></div></div>;

  async function restore() {
    if (!selected || !await confirmDialog({ title: '还原文件', ok: '还原文件', danger: true, body: <><p>将 {selected} 还原到任务开始时的内容；新增文件会从副本中删除。</p><p>该文件在副本中的改动将丢失。原项目文件不受影响。</p></> })) return;
    setRestoring(true);
    try { await api.restoreWorkspaceFile(task.id, selected); setDiffError(null); refresh(); }
    catch (e) { const err = asApiError(e); setDiffError(formatApiError(err)); toastError(err); }
    finally { setRestoring(false); }
  }

  async function saveNewComment() {
    if (!anchor || anchorIndex === null || !draftBody.trim() || savingComment) return;
    setSavingComment(true);
    setCommentError(null);
    try {
      await api.createDiffComment(task.id, {
        filePath: anchor.filePath,
        patchHash: anchor.patchHash,
        side: anchor.side,
        oldLine: anchor.oldLine,
        newLine: anchor.newLine,
        lineKind: anchor.lineKind,
        lineText: anchor.lineText,
        ...(anchor.endLine !== undefined && { endLine: anchor.endLine }),
        body: draftBody.trim(),
      });
      setAnchor(null);
      setDraftBody('');
      setNeedOutdatedConfirm(false);
      setCommentsRev((n) => n + 1);
      toast('已保存改动行意见');
    } catch (e) {
      if (asApiError(e).code==='resource.conflict') setAnchor(previous=>previous===anchor ? {...anchor,outdated:true} : previous);
      setCommentError(formatApiError(e));
    } finally {
      setSavingComment(false);
    }
  }

  async function saveEditComment(current: DiffComment) {
    if (editing?.id !== current.id || !editBody.trim() || savingComment) return;
    setSavingComment(true);
    setCommentError(null);
    try {
      await api.patchDiffComment(task.id, current.id, { body: editBody.trim(), expectedUpdatedAt: current.updatedAt });
      setEditing(null);
      setEditBody('');
      setCommentsRev((n) => n + 1);
    } catch (e) {
      setCommentError(formatApiError(e));
    } finally {
      setSavingComment(false);
    }
  }

  async function toggleResolve(c: DiffComment) {
    setCommentError(null);
    try {
      await api.patchDiffComment(task.id, c.id, { status: c.status === 'resolved' ? 'draft' : 'resolved', expectedUpdatedAt: c.updatedAt });
      setCommentsRev((n) => n + 1);
    } catch (e) {
      setCommentError(formatApiError(e));
    }
  }

  async function removeComment(comment: DiffComment) {
    setCommentError(null);
    try {
      await api.deleteDiffComment(task.id, comment.id, comment.updatedAt);
      setCommentsRev((n) => n + 1);
    } catch (e) {
      setCommentError(formatApiError(e));
    }
  }

  async function sendFeedback(includeOutdated = false) {
    if (sending || busy || isRoomRoot || !draftComments.length) return;
    setSending(true);
    setCommentError(null);
    try {
      const selected = (includeOutdated || !activeDrafts.length ? draftComments : activeDrafts).slice(0, 50);
      const res = await api.sendDiffComments(task.id, {
        includeOutdated,
        commentIds: selected.map(c => c.id),
        expectedVersions: Object.fromEntries(selected.map(c => [c.id, c.updatedAt])),
        ...(sendNote.trim() ? { note: sendNote.trim() } : {}),
      });
      setSendNote('');
      setNeedOutdatedConfirm(false);
      setCommentsRev((n) => n + 1);
      const targetLabel = roleName ? `岗位「${roleName}」` : '原任务';
      const skipText = res.skippedOutdatedIds.length ? `（已跳过 ${res.skippedOutdatedIds.length} 条文件已变更的旧意见）` : '';
      toast(`已将 ${res.sentIds.length} 条修改意见交回${targetLabel}修订${skipText}`);
    } catch (e) {
      const err = asApiError(e);
      if (!includeOutdated && err.code === 'resource.conflict' && outdatedDrafts.length > 0) {
        setNeedOutdatedConfirm(true);
      }
      setCommentError(err.message);
      setCommentsRev(n => n + 1);
    } finally {
      setSending(false);
    }
  }

  function openLineComposer({index, side, endLine}: ReviewSelection) {
    const line = parsedLines[index];
    if (!selected || !line || !currentDiff?.patchHash || line.kind === 'header' || line.kind === 'note' || finished) return;
    setAnchor({
      filePath: selected,
      side,
      oldLine: line.oldLine,
      newLine: line.newLine,
      lineKind: line.kind,
      lineText: line.text.slice(0, 4000),
      patchHash: currentDiff.patchHash,
      endLine,
    });
    if (deletedEdit) {
      setDraftBody(editBody);
      setEditing(null);
      setEditBody('');
    } else if (anchor?.filePath !== selected) setDraftBody('');
    setCommentError(null);
  }

  function renderCommentCard(c: DiffComment, showFile = false) {
    const isEditing = editing?.id === c.id;
    const changedWhileEditing = isEditing && editing.updatedAt !== c.updatedAt;
    const number = c.side === 'new' ? c.newLine : c.oldLine;
    const lineRef = (c.side === 'new' ? '新行 ' : '原行 ') + number + (c.endLine ? '–' + c.endLine : '');
    return <div key={c.id} className={'diff-comment-card' + (c.outdated ? ' is-outdated' : '') + (c.status === 'resolved' ? ' is-resolved' : '')}>
      <div className="diff-comment-meta">
        {showFile ? <strong className="mono">{c.filePath}</strong> : null}
        <span>{lineRef}</span>
        <span className={'diff-comment-badge status-' + c.status}>{statusLabel[c.status]}</span>
        {c.outdated ? <span className="diff-comment-badge is-stale" role="status">文件已变更，原行位置可能已偏移</span> : null}
        <span className="grow" />
        {!finished && !isEditing ? <>
          <button type="button" className="btn ghost sm" disabled={savingComment || deletedEdit} onClick={() => { setEditing(c); setEditBody(c.body); }}>编辑</button>
          <button type="button" className="btn ghost sm" onClick={() => void toggleResolve(c)}>{c.status === 'resolved' ? '重新打开' : '已解决'}</button>
          <button type="button" className="btn ghost sm" onClick={() => void removeComment(c)}>删除</button>
        </> : null}
      </div>
      {c.outdated && c.outdatedReason ? <p className="diff-comment-stale-note">{c.outdatedReason}</p> : null}
      {selected === c.filePath && <ReviewQuoteComparison comment={c} diff={currentDiff} label={lineRef} revision={reviewReload} refresh={reread} />}
      {isEditing ? <div className="diff-comment-edit">
        {changedWhileEditing && <div role="status">
          <p>其他页面已更改这条意见。请核对已保存的正文，再决定是否保存下面的改稿。</p>
          <p className="diff-comment-body">{c.body}</p>
        </div>}
        <textarea rows={2} maxLength={4000} disabled={savingComment} value={editBody} onChange={e => setEditBody(e.target.value)} aria-label="编辑改动意见" />
        <div className="diff-comment-actions">
          <button type="button" className="btn sm" disabled={savingComment} onClick={() => { setEditing(null); setEditBody(''); }}>取消</button>
          <button type="button" className="btn primary sm" disabled={savingComment || !editBody.trim()} onClick={() => void saveEditComment(c)}>{changedWhileEditing ? '按当前版本保存' : '保存修改'}</button>
        </div>
      </div> : <p className="diff-comment-body">{c.body}</p>}
    </div>;
  }

  const current = changes?.files.find(f => f.path === selected);
  const sendLabel = roleName ? `交回「${roleName}」修订` : '交回当前岗位修订';
  function fileState(path: string) {
    const mark = marks.get(path);
    if (mark?.state === 'reviewed' && currentDiff?.file.path === path && mark.patchHash !== currentDiff.patchHash) return 'outdated';
    return mark?.state;
  }
  const activeAnchor = anchor && selected === anchor.filePath ? anchor : null;
  const startNumber = activeAnchor?.side === 'old' ? activeAnchor.oldLine : activeAnchor?.newLine;
  const anchorIndex = activeAnchor && !activeAnchor.outdated && activeAnchor.patchHash === currentDiff?.patchHash && startNumber != null
    ? locations[activeAnchor.side].get(startNumber) ?? null : null;
  const composer = activeAnchor && <div className="diff-comment-composer">
    <label htmlFor="diff-comment-input">{activeAnchor.side === 'old' ? '原文件' : '新文件'}第 {startNumber}{activeAnchor.endLine && '–' + activeAnchor.endLine} 行的意见</label>
    {anchorIndex === null && <span className="d-note">原差异已变化。可保留文字，重新选择改动行。</span>}
    <textarea id="diff-comment-input" rows={2} maxLength={4000} disabled={savingComment} placeholder="写下修改意见…" value={draftBody}
      onChange={e => setDraftBody(e.target.value)}
      onKeyDown={e => {
        if (e.key === 'Escape') { e.preventDefault(); setAnchor(null); setDraftBody(''); }
        else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void saveNewComment(); }
      }} />
    <div className="diff-comment-actions">
      <button type="button" className="btn sm" disabled={savingComment} onClick={() => { setAnchor(null); setDraftBody(''); }}>取消</button>
      <button type="button" className="btn primary sm" disabled={anchorIndex === null || savingComment || !draftBody.trim()} onClick={() => void saveNewComment()}>{savingComment ? '保存中…' : '保存意见'}</button>
    </div>
  </div>;

  return <div className="changes-panel">
    {scopeBar}
    <div className="changes-heading"><strong>相对 {task.workspace?.kind === 'copy' ? '任务开始前' : task.workspace?.baseBranch ?? '任务基准'} 的全部改动</strong><span><b className="stat-add">+{changes?.added ?? '—'}</b> <b className="stat-del">−{changes?.removed ?? '—'}</b></span></div>
    {task.workspace?.kind === 'copy' ? <p className="d-note changes-note">截至最新快照；每轮结束或还原文件后更新。</p> : null}
    {error ? <p className="changes-note" role="alert">改动读取失败：{error}</p> : null}
    {commentError || readError ? <p className="changes-note" role="alert">{commentError || readError} <button type="button" className="btn ghost sm" onClick={reread}>重新读取改动和意见</button></p> : null}
    {reviews.current?.error && <p className="changes-note" role="alert">已阅记录读取失败。{reviews.current.error} <button type="button" className="btn ghost sm" onClick={reread}>重新读取已阅记录</button></p>}
    {reviews.action?.error && reviews.action.path === selected && <p className="changes-note" role="alert">{reviews.action.error} <button type="button" className="btn ghost sm" onClick={reread}>重新核对当前版本</button></p>}

    {deletedEdit && !showTable && <section className="diff-comment-edit" aria-label="已删除批注的本页改稿">
      <p role="status">原批注已被删除，本页改稿仍保留。{finished ? '任务已结束，可以复制下方文字。' : '点当前差异中某一行旁的「+」，核对后点“保存意见”新建批注。'}</p>
      <textarea rows={2} maxLength={4000} aria-label="保留的批注改稿" value={editBody} onChange={e => setEditBody(e.target.value)} />
      <div className="diff-comment-actions">
        <button type="button" className="btn sm" onClick={() => { setEditing(null); setEditBody(''); }}>放弃本页改稿</button>
      </div>
    </section>}

    {!showTable && !isRoomRoot && (draftComments.length > 0 || outdatedCount > 0) ? (
      <section className="diff-feedback-bar" aria-label="改动行意见汇总">
        <div className="diff-feedback-head">
          <span>
            {draftComments.length > 0
              ? `有 ${draftComments.length} 条待交回的改动意见${outdatedDrafts.length ? `（其中 ${outdatedDrafts.length} 条文件已变更）` : ''}`
              : `有 ${outdatedCount} 条历史意见对应的文件已变更`}
          </span>
          {draftComments.length > 0 ? (
            <button type="button" className="btn primary sm" disabled={sending || busy} onClick={() => void sendFeedback(false)}>
              {sending ? '正在交回…' : `${sendLabel}（${Math.min(50, activeDrafts.length || draftComments.length)} 条）`}
            </button>
          ) : null}
        </div>
        {draftComments.length > 0 ? (
          <input className="input diff-feedback-note" maxLength={4000} placeholder="可选：给原岗位的总体补充说明…" value={sendNote} onChange={e => setSendNote(e.target.value)} disabled={sending || busy} />
        ) : null}
        {task.permission === 'readonly' && draftComments.length > 0 ? (
          <p className="d-note">当前任务为只读权限，交回后岗位会给出修改方案说明而不会直接改写文件。</p>
        ) : null}
        {needOutdatedConfirm && outdatedDrafts.length > 0 ? (
          <div className="diff-feedback-stale-confirm" role="status">
            <span>所选旧意见对应的文件已经变化，建议核对新差异。如果确认仍要发回给原岗位参考：</span>
            <button type="button" className="btn attn sm" disabled={sending || busy} onClick={() => void sendFeedback(true)}>仍发送旧意见</button>
          </div>
        ) : null}
      </section>
    ) : null}

    {!showTable && comments.length > 0 && <ReviewSummary taskId={task.id} comments={comments} onRefresh={reread} />}
    {changes && requested && !selected ? <p ref={missingFile} tabIndex={-1} className="changes-note" role="status">{requested.reported ? '该文件尚未出现在实际改动中。' : '所选文件已不在当前改动中。'}可以刷新或从列表选择文件。</p> : null}
    {!changes ? <p className="changes-note" role="status">正在读取实际改动…</p> : !changes.files.length ? <p className="changes-note">工作副本没有改动。</p> : <>
      <ul className="changes-files" aria-label="改动文件">{changes.files.map(f => {
        const fileCount = comments.filter(c => c.filePath === f.path && c.status !== 'resolved').length;
        return <li key={f.path}><button type="button" className={selected === f.path ? 'selected' : ''} aria-pressed={selected === f.path} onClick={() => { setChoice({ path: f.path, reported: false }); setDiffError(null); if (f.path !== selected) setTablePath(null); }}>
          <span className={'change-mark change-' + f.status} title={changeLabels[f.status]}>{f.status}</span><span className="change-path">{f.path}<small>{f.oldPath ? `原路径：${f.oldPath}` : changeLabels[f.status]}{fileCount ? ` · ${fileCount} 条意见` : ''}</small></span>
          {fileState(f.path) && <span className={'review-file-state ' + fileState(f.path)}>{fileState(f.path) === 'reviewed' ? '已阅' : '需重新审阅'}</span>}
          <span className="change-stats">{f.tooLarge ? '文件过大' : f.binary ? '二进制' : <><span className="stat-add">+{f.added}</span> <span className="stat-del">−{f.removed}</span></>}</span>
        </button></li>;
      })}</ul>
      {current ? <section ref={fileHeading} tabIndex={-1} className="change-detail" aria-label="文件差异"><div className="change-file-head"><strong>{selected}</strong>{!showTable && <button type="button" className="btn sm ghost" disabled={busy || !!error || task.workspace?.largeFiles?.includes(current.oldPath ?? current.path)} onClick={() => void restore()}>{restoring ? '正在还原…' : '还原文件'}</button>}</div>
        {/\.(csv|tsv)$/i.test(current.path) && <div className="review-toolbar">
          <div className="work-view-switch" role="group" aria-label="文件查看方式">
            <button type="button" aria-pressed={!showTable} onClick={() => setTablePath(null)}>文本差异</button>
            <button type="button" aria-pressed={showTable} onClick={() => setTablePath(current.path)}>配表预览</button>
          </div>
        </div>}
        {currentDiff?.reviewBlockedReason && <p className="d-note changes-note">{currentDiff.reviewBlockedReason}</p>}
        {!finished && currentDiff?.patchHash && !currentDiff.reviewBlockedReason && <div className="review-mark-control">
          <button type="button" className="btn sm" disabled={!reviews.current?.items || reviews.action?.busy} onClick={() => void reviews.change({
            path:current.path, patchHash:currentDiff.patchHash!, reviewed:fileState(current.path) !== 'reviewed',
          })}>{fileState(current.path) === 'reviewed' ? '撤销已阅' : '标为已阅'}</button>
          {fileState(current.path) === 'outdated' && <span>文件已变更，请重新核对。</span>}
        </div>}
        {busy && !showTable ? <p className="d-note changes-note">{restoring ? '正在还原副本文件…' : '任务运行中或已结束时不能还原文件。'}</p> : null}
        {showTable ? (error
          ? <p className="changes-note" role="status">尚未核实当前副本，配表已收起。 <button type="button" className="btn sm" onClick={reread}>重新读取配表</button></p>
          : <WorkspaceTableReview key={current.path} taskId={task.id} path={current.path} revision={JSON.stringify([changes.revision, reviewReload])} retry={reread} />) :
        error ? <p className="changes-note" role="status">尚未核实当前副本，请刷新后查看差异。</p> :
        diffError ? <p className="changes-note" role="alert">{diffError}</p> :
        !currentDiff ? <p className="changes-note" role="status">正在读取文件差异…</p> :
        currentDiff.patch === null ? <UnavailableFileDiff diff={currentDiff} /> :
        <ReviewDiff key={JSON.stringify([current.path, currentDiff.patchHash])} lines={parsedLines} canComment={!finished && !isRoomRoot && !!currentDiff.patchHash}
          saving={savingComment} composer={composer} anchorIndex={anchorIndex} anchorSide={activeAnchor?.side} anchorEnd={activeAnchor?.endLine}
          commentRows={commentRows} renderComments={i => inlineByIndex.get(i)?.map(c => renderCommentCard(c))} select={openLineComposer} />}
      </section> : null}
    </>}

    {!showTable && unanchoredComments.length > 0 ? (
      <section className="diff-unanchored" aria-label="其他或已偏移的行级意见">
        <h3>其他文件或已偏移的改动意见（{unanchoredComments.length}）</h3>
        {unanchoredComments.map(c => renderCommentCard(c, true))}
      </section>
    ) : null}

    {!showTable && <WorkspaceActions task={task} changes={changes} refresh={refresh}/>}
  </div>;
}
