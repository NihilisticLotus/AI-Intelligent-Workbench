import { Fragment, useEffect, useMemo, useState } from 'react';
import { Role, type DiffComment, type Task, type WorkspaceChanges, type WorkspaceDiffLine, type WorkspaceFileDiff } from '@aic/protocol';
import { api } from '../state/app';
import { useStore } from '../state/store';
import { changeFocus } from '../state/details';
import { asApiError, confirmDialog, formatApiError } from './ui';
import { toast, toastError } from '../state/ui';
import { changeLabels, parseWorkspaceDiff, resolveChangeTarget } from '../lib/workspace-diff';
import { WorkspaceActions } from './workspace-actions';
import { LatestTurnReview, UnavailableFileDiff, WorkspaceTableReview } from './workspace-review';
import { learningRequest } from './learning-controls';

interface DraftAnchor {
  filePath: string;
  side: 'new' | 'old';
  oldLine: number | null;
  newLine: number | null;
  lineKind: 'add' | 'remove' | 'context';
  lineText: string;
  patchHash?: string;
}

const statusLabel: Record<DiffComment['status'], string> = {
  draft: '待发送',
  sent: '已交回修订',
  resolved: '已解决',
};

function anchorMatchesLine(comment: DiffComment, line: WorkspaceDiffLine): boolean {
  if (line.kind === 'header' || line.kind === 'note') return false;
  if (comment.side === 'new') return comment.newLine !== null && line.newLine === comment.newLine;
  return comment.oldLine !== null && line.oldLine === comment.oldLine;
}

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

  useEffect(() => {
    if (!focus) return;
    setScope('task'); setTablePath(null);
    if (focus.path) setChoice({ path: focus.path, reported: true });
    changeFocus.set(current => current === focus ? null : current);
  }, [focus]);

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
    let live = true; setDiff(null); setDiffError(null);
    if (!selected || !ready || !isolated || showTurn || showTable) return;
    void api.taskFileDiff(task.id, selected).then(value => { if (live) { setDiff(value); setDiffError(null); } }).catch(e => { if (live) setDiffError(asApiError(e).message); });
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

  const parsedLines = useMemo(() => (diff?.patch ? parseWorkspaceDiff(diff.patch) : []), [diff?.patch]);

  const { inlineByIndex, unanchoredComments } = useMemo(() => {
    const byIndex = new Map<number, DiffComment[]>();
    const placed = new Set<string>();
    if (selected && parsedLines.length) {
      for (const c of comments) {
        if (c.filePath !== selected) continue;
        const idx = parsedLines.findIndex((line) => anchorMatchesLine(c, line));
        if (idx >= 0) {
          const bucket = byIndex.get(idx) ?? [];
          bucket.push(c);
          byIndex.set(idx, bucket);
          placed.add(c.id);
        }
      }
    }
    const unanchored = comments.filter((c) => !placed.has(c.id));
    return { inlineByIndex: byIndex, unanchoredComments: unanchored };
  }, [comments, parsedLines, selected]);

  const draftComments = comments.filter((c) => c.status === 'draft');
  const activeDrafts = draftComments.filter((c) => !c.outdated);
  const outdatedDrafts = draftComments.filter((c) => c.outdated);
  const outdatedCount = comments.filter((c) => c.outdated && c.status !== 'resolved').length;
  const deletedEdit = editing !== null && !comments.some(c => c.id === editing.id);

  if (!isolated) return <div className="empty"><h3>旧任务没有独立副本</h3><p>请在“详细 → 输出”查看工具记录。</p></div>;
  function reread() {
    setCommentError(null);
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
    if (!anchor || !draftBody.trim() || savingComment) return;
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
        body: draftBody.trim(),
      });
      setAnchor(null);
      setDraftBody('');
      setNeedOutdatedConfirm(false);
      setCommentsRev((n) => n + 1);
      toast('已保存改动行意见');
    } catch (e) {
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

  function openLineComposer(line: WorkspaceDiffLine) {
    if (!selected || line.kind === 'header' || line.kind === 'note' || finished) return;
    const side: 'new' | 'old' = line.kind === 'remove' ? 'old' : 'new';
    setAnchor({
      filePath: selected,
      side,
      oldLine: line.oldLine,
      newLine: line.newLine,
      lineKind: line.kind,
      lineText: line.text.slice(0, 4000),
      patchHash: diff?.patchHash,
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
    const lineRef = c.side === 'new' ? `新行 ${c.newLine}` : `原行 ${c.oldLine}`;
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
      {c.outdated && c.lineText ? <code className="diff-comment-quote">原引用行：{c.lineText}</code> : null}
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

  return <div className="changes-panel">
    {scopeBar}
    <div className="changes-heading"><strong>相对 {task.workspace?.kind === 'copy' ? '任务开始前' : task.workspace?.baseBranch ?? '任务基准'} 的全部改动</strong><span><b className="stat-add">+{changes?.added ?? '—'}</b> <b className="stat-del">−{changes?.removed ?? '—'}</b></span></div>
    {task.workspace?.kind === 'copy' ? <p className="d-note changes-note">截至最新快照；每轮结束或还原文件后更新。</p> : null}
    {error ? <p className="changes-note" role="alert">改动读取失败：{error}</p> : null}
    {commentError || readError ? <p className="changes-note" role="alert">{commentError || readError} <button type="button" className="btn ghost sm" onClick={reread}>重新读取改动和意见</button></p> : null}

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

    {changes && requested && !selected ? <p className="changes-note" role="status">{requested.reported ? '该文件尚未出现在实际改动中。' : '所选文件已不在当前改动中。'}可以刷新或从列表选择文件。</p> : null}
    {!changes ? <p className="changes-note" role="status">正在读取实际改动…</p> : !changes.files.length ? <p className="changes-note">工作副本没有改动。</p> : <>
      <ul className="changes-files" aria-label="改动文件">{changes.files.map(f => {
        const fileCount = comments.filter(c => c.filePath === f.path && c.status !== 'resolved').length;
        return <li key={f.path}><button type="button" className={selected === f.path ? 'selected' : ''} aria-pressed={selected === f.path} onClick={() => { setChoice({ path: f.path, reported: false }); setDiffError(null); if (f.path !== selected) setTablePath(null); }}>
          <span className={'change-mark change-' + f.status} title={changeLabels[f.status]}>{f.status}</span><span className="change-path">{f.path}<small>{f.oldPath ? `原路径：${f.oldPath}` : changeLabels[f.status]}{fileCount ? ` · ${fileCount} 条意见` : ''}</small></span>
          <span className="change-stats">{f.tooLarge ? '文件过大' : f.binary ? '二进制' : <><span className="stat-add">+{f.added}</span> <span className="stat-del">−{f.removed}</span></>}</span>
        </button></li>;
      })}</ul>
      {current ? <section className="change-detail" aria-label="文件差异"><div className="change-file-head"><strong>{selected}</strong>{!showTable && <button type="button" className="btn sm ghost" disabled={busy || !!error || task.workspace?.largeFiles?.includes(current.oldPath ?? current.path)} onClick={() => void restore()}>{restoring ? '正在还原…' : '还原文件'}</button>}</div>
        {/\.(csv|tsv)$/i.test(current.path) && <div className="review-toolbar">
          <div className="work-view-switch" role="group" aria-label="文件查看方式">
            <button type="button" aria-pressed={!showTable} onClick={() => setTablePath(null)}>文本差异</button>
            <button type="button" aria-pressed={showTable} onClick={() => setTablePath(current.path)}>配表预览</button>
          </div>
        </div>}
        {busy && !showTable ? <p className="d-note changes-note">{restoring ? '正在还原副本文件…' : '任务运行中或已结束时不能还原文件。'}</p> : null}
        {showTable ? (error
          ? <p className="changes-note" role="status">尚未核实当前副本，配表已收起。 <button type="button" className="btn sm" onClick={reread}>重新读取配表</button></p>
          : <WorkspaceTableReview key={current.path} taskId={task.id} path={current.path} revision={JSON.stringify([changes.revision, reviewReload])} retry={reread} />) :
        diffError ? <p className="changes-note" role="alert">{diffError}</p> : !diff || diff.file.path !== selected ? <p className="changes-note" role="status">正在读取文件差异…</p> : diff.patch === null ? <UnavailableFileDiff diff={diff} /> : <div className="diff-scroll" tabIndex={0} aria-label="差异内容"><table className="diff-table"><thead><tr><th>原行</th><th>新行</th><th>批注</th><th>内容</th></tr></thead><tbody>{parsedLines.map((line, index) => {
          const commentable = !finished && !isRoomRoot && line.kind !== 'header' && line.kind !== 'note';
          const lineNo = line.kind === 'remove' ? line.oldLine : line.newLine;
          const isAnchoring = !!anchor && anchor.filePath === selected && anchor.side === (line.kind === 'remove' ? 'old' : 'new')
            && anchor.oldLine === line.oldLine && anchor.newLine === line.newLine;
          const lineComments = inlineByIndex.get(index) ?? [];
          return <Fragment key={index}>
            <tr className={'diff-' + line.kind}>
              <td>{line.oldLine}</td>
              <td>{line.newLine}</td>
              <td className="diff-add-col">{commentable ? <button type="button" className="diff-add-btn" disabled={savingComment} aria-label={`在第 ${lineNo} 行添加意见`} title="在这一行添加修改意见" onClick={() => openLineComposer(line)}>+</button> : null}</td>
              <td><code><span aria-hidden="true">{line.kind === 'add' ? '+' : line.kind === 'remove' ? '−' : ' '}</span>{line.text}</code></td>
            </tr>
            {isAnchoring ? <tr className="diff-comment-row"><td colSpan={4}>
              <div className="diff-comment-composer">
                <label className="sr-only" htmlFor="diff-comment-input">输入这一行的修改意见</label>
                <textarea id="diff-comment-input" rows={2} maxLength={4000} disabled={savingComment} placeholder={`写下对 ${selected} 第 ${lineNo} 行的修改意见…（Enter 保存，Shift+Enter 换行）`} value={draftBody}
                  onChange={e => setDraftBody(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Escape') { e.preventDefault(); setAnchor(null); setDraftBody(''); }
                    else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void saveNewComment(); }
                  }} />
                <div className="diff-comment-actions">
                  <button type="button" className="btn sm" disabled={savingComment} onClick={() => { setAnchor(null); setDraftBody(''); }}>取消</button>
                  <button type="button" className="btn primary sm" disabled={savingComment || !draftBody.trim()} onClick={() => void saveNewComment()}>{savingComment ? '保存中…' : '保存意见'}</button>
                </div>
              </div>
            </td></tr> : null}
            {lineComments.length > 0 ? <tr className="diff-comment-row"><td colSpan={4}>{lineComments.map(c => renderCommentCard(c, false))}</td></tr> : null}
          </Fragment>;
        })}</tbody></table></div>}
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
