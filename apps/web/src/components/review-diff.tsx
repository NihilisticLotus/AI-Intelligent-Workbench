import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { DiffCommentSide, WorkspaceDiffLine } from '@aic/protocol';
import { reviewLineNo, reviewPageSize, reviewRows, selectReviewRange,
  type ReviewPoint, type ReviewRow, type ReviewSelection } from '../lib/review-lines';

interface Props {
  lines: WorkspaceDiffLine[];
  canComment: boolean;
  saving: boolean;
  composer: ReactNode;
  anchorIndex: number | null;
  anchorSide?: DiffCommentSide;
  anchorEnd?: number;
  commentRows: ReadonlySet<number>;
  renderComments: (index: number) => ReactNode;
  select: (selection: ReviewSelection) => void;
}

const compactQuery = '(max-width: 767px)';


export function ReviewDiff({ lines, canComment, saving, composer, anchorIndex, anchorSide, anchorEnd, commentRows, renderComments, select }: Props) {
  const [compact, setCompact] = useState(() => typeof matchMedia === 'function' && matchMedia(compactQuery).matches);
  const [preferSplit, setPreferSplit] = useState(false);
  const [page, setPage] = useState(0);
  const [unfolded, setUnfolded] = useState<Set<number>>(() => new Set());
  const [rangeMode, setRangeMode] = useState(false);
  const [start, setStart] = useState<ReviewPoint | null>(null);
  const [warning, setWarning] = useState('');
  useEffect(() => {
    const media = window.matchMedia(compactQuery);
    const sync = () => setCompact(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  const split = preferSplit && !compact;
  const rows = useMemo(() => reviewRows(lines, split), [lines, split]);
  const pages = Math.max(1, Math.ceil(rows.length / reviewPageSize));
  const annotatedPages = useMemo(() => {
    const pagesWithComments = new Set<number>();
    if (commentRows.size && rows.length > reviewPageSize) {
      rows.forEach((row,i) => {
        if ((row.old !== null && commentRows.has(row.old)) || (row.new !== null && commentRows.has(row.new))) {
          pagesWithComments.add(Math.floor(i / reviewPageSize));
        }
      });
    }
    return [...pagesWithComments];
  }, [rows, commentRows]);
  const currentPage = Math.min(page, pages - 1);
  const shown = rows.slice(currentPage * reviewPageSize, (currentPage + 1) * reviewPageSize);
  const hasInlineComposer = anchorIndex !== null && shown.some(row => row.old === anchorIndex || row.new === anchorIndex);
  const columns = split ? 2 : 4;
  const anchorStart = anchorIndex !== null && anchorSide ? reviewLineNo(lines[anchorIndex]!, anchorSide) : null;
  function setRange(value: boolean) {
    setRangeMode(value); setStart(null); setWarning('');
  }
  function choose(index: number, side: DiffCommentSide) {
    if (!rangeMode) { select({ index, side }); return; }
    if (!start) { setStart({ index, side }); return; }
    const selection = selectReviewRange(lines, start, { index, side });
    if (typeof selection === 'string') { setWarning(selection); return; }
    setRange(false);
    select(selection);
  }
  function lineButton(index: number, side: DiffCommentSide, range: boolean) {
    const number = reviewLineNo(lines[index]!, side);
    if (number === null) return null;
    const sideText = side === 'old' ? '原文件' : '新文件';
    return <button type="button" className={range ? 'review-line-number' : 'diff-add-btn'} disabled={saving}
      aria-label={range ? '选取' + sideText + '第 ' + number + ' 行' : split ? '在' + sideText + '第 ' + number + ' 行添加意见' : '在第 ' + number + ' 行添加意见'}
      aria-pressed={range ? start?.index === index && start.side === side : undefined}
      title={range ? '选择' + sideText + '第 ' + number + ' 行' : '在这一行添加修改意见'}
      onClick={() => choose(index, side)}>{range ? number : '+'}</button>;
  }
  function splitCell(index: number | null, side: DiffCommentSide) {
    if (index === null) return <td className="review-split-cell is-empty" />;
    const line = lines[index]!;
    return <td className={'review-split-cell diff-' + line.kind}><div className="review-split-line">
      <span className="review-line-left">{rangeMode && canComment ? lineButton(index, side, true) : <>{reviewLineNo(line, side)} {canComment && lineButton(index, side, false)}</>}</span>
      <code>{line.text || ' '}</code></div></td>;
  }
  function renderRow(row: ReviewRow) {
    const index = row.meta ?? row.old ?? row.new!;
    const line = lines[index]!;
    const children = [row.old, row.new].filter((v,i,a): v is number => v !== null && a.indexOf(v) === i);
    const anchored = anchorIndex !== null && children.includes(anchorIndex);
    const sideIndex = anchorSide && row[anchorSide];
    const number = sideIndex != null && anchorSide ? reviewLineNo(lines[sideIndex]!, anchorSide) : null;
    const inRange = anchorStart !== null && number !== null && number >= anchorStart && number <= (anchorEnd ?? anchorStart);
    const hasStart = start !== null && row[start.side] === start.index;
    return <Fragment key={index}>
      {row.meta !== null ? <tr className={'diff-' + line.kind}><td className="review-diff-meta" colSpan={columns}><code>{line.text}</code></td></tr>
      : split ? <tr className={inRange || hasStart ? 'review-selected-row' : undefined}>{splitCell(row.old,'old')}{splitCell(row.new,'new')}</tr>
      : <tr className={'diff-' + line.kind + (inRange || hasStart ? ' review-selected-row' : '')}>
        <td>{rangeMode && canComment ? lineButton(index,'old',true) : line.oldLine}</td>
        <td>{rangeMode && canComment ? lineButton(index,'new',true) : line.newLine}</td>
        <td className="diff-add-col">{canComment && !rangeMode && lineButton(index,line.kind === 'remove' ? 'old' : 'new',false)}</td>
        <td><code><span aria-hidden="true">{line.kind === 'add' ? '+' : line.kind === 'remove' ? '−' : ' '}</span>{line.text}</code></td>
      </tr>}
      {anchored && composer && <tr className="diff-comment-row"><td colSpan={columns}>{composer}</td></tr>}
      {children.filter(i => commentRows.has(i)).map(i => <tr key={i} className="diff-comment-row"><td colSpan={columns}>{renderComments(i)}</td></tr>)}
    </Fragment>;
  }

  const content: ReactNode[] = [];
  for (let i = 0; i < shown.length;) {
    const row = shown[i]!;
    if (row.old === null || row.old !== row.new) { content.push(renderRow(row)); i++; continue; }
    let end = i + 1;
    while (end < shown.length && shown[end]!.old !== null && shown[end]!.old === shown[end]!.new) end++;
    const middle = shown.slice(i + 1, end - 1);
    if (middle.length && !middle.some(item => item.old === anchorIndex || item.old === start?.index || commentRows.has(item.old!))) {
      const key = middle[0]!.old!, open = unfolded.has(key);
      content.push(renderRow(row), <tr key={'fold-' + key}><td className="review-fold" colSpan={columns}>
        <button type="button" className="btn ghost sm" aria-expanded={open} onClick={() => setUnfolded(previous => {
          const next = new Set(previous); if (open) next.delete(key); else next.add(key); return next;
        })}>{open ? '收起' : '展开'} {middle.length} 行上下文</button></td></tr>);
      if (open) content.push(...middle.map(renderRow));
      content.push(renderRow(shown[end - 1]!));
    } else content.push(...shown.slice(i,end).map(renderRow));
    i = end;
  }

  return <div className="file-review-diff">
    <div className="review-toolbar">
      {!compact && <div className="work-view-switch" role="group" aria-label="文本对照方式">
        <button type="button" aria-pressed={!split} onClick={() => { setPreferSplit(false); setPage(0); }}>单栏</button>
        <button type="button" aria-pressed={split} onClick={() => { setPreferSplit(true); setPage(0); }}>并排对照</button>
      </div>}
      {canComment && <button type="button" className="btn sm" aria-pressed={rangeMode} onClick={() => setRange(!rangeMode)}>{rangeMode ? '取消选区' : '选择多行'}</button>}
    </div>
    {rangeMode && <div className="review-selection-info" role="status">
      {warning || (start ? '已选' + (start.side === 'old' ? '原文件' : '新文件') + '第 ' + reviewLineNo(lines[start.index]!, start.side) + ' 行，请点同侧的结束行号。' : '依次点同一侧的起始和结束行号。')}
      {start && <button type="button" className="btn ghost sm" onClick={() => setRange(true)}>重选起点</button>}
    </div>}
    {pages > 1 && <nav className="review-pager" aria-label="差异分段">
      <span>第 {currentPage + 1} / {pages} 段</span>
      <button type="button" className="btn sm" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>上一段</button>
      <button type="button" className="btn sm" disabled={currentPage + 1 === pages} onClick={() => setPage(currentPage + 1)}>下一段</button>
      {annotatedPages.length > 0 && <select aria-label="跳至有意见的分段" value="" onChange={e => setPage(Number(e.target.value))}>
        <option value="" disabled>跳至有意见的分段</option>
        {annotatedPages.map(p => <option key={p} value={p}>第 {p + 1} 段</option>)}
      </select>}
    </nav>}
    {!hasInlineComposer && composer}
    {rows.length ? <div className="diff-scroll" tabIndex={0} role="region" aria-label="差异内容"><table className={'diff-table' + (split ? ' review-split' : '')}>
      <thead>{split ? <tr><th scope="col">原文件</th><th scope="col">新文件</th></tr> : <tr><th scope="col">原行</th><th scope="col">新行</th><th scope="col">批注</th><th scope="col">内容</th></tr>}</thead>
      <tbody>{content}</tbody></table></div> : <p className="changes-note">本次改动没有可逐行批注的内容。</p>}
  </div>;
}
