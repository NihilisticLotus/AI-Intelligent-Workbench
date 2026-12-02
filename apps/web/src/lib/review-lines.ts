import { DIFF_COMMENT_MAX_LINES, type DiffCommentSide, type WorkspaceDiffLine } from '@aic/protocol';

export const reviewPageSize = 80;

export interface ReviewRow {
  old: number | null;
  new: number | null;
  meta: number | null;
}

// 保留原补丁下标；并排后的显示位置不会用于计算批注行号。
export function reviewRows(lines: WorkspaceDiffLine[], split: boolean): ReviewRow[] {
  const rows: ReviewRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (split && line.kind === 'remove') {
      const firstOld = i;
      while (lines[i]?.kind === 'remove') i++;
      const firstNew = i;
      while (lines[i]?.kind === 'add') i++;
      const count = Math.max(firstNew - firstOld, i - firstNew);
      for (let offset = 0; offset < count; offset++) {
        rows.push({
          old: firstOld + offset < firstNew ? firstOld + offset : null,
          new: firstNew + offset < i ? firstNew + offset : null,
          meta: null,
        });
      }
    } else {
      rows.push({ old: line.oldLine !== null ? i : null, new: line.newLine !== null ? i : null,
        meta: line.oldLine === null && line.newLine === null ? i : null });
      i++;
    }
  }
  return rows;
}

export function reviewLineNo(line: WorkspaceDiffLine, side: DiffCommentSide) {
  return side === 'old' ? line.oldLine : line.newLine;
}

export interface ReviewPoint { index: number; side: DiffCommentSide }
export type ReviewSelection = ReviewPoint & { endLine?: number };

export function selectReviewRange(lines: WorkspaceDiffLine[], start: ReviewPoint, end: ReviewPoint): ReviewSelection | string {
  if (start.side !== end.side) return '请选择同一侧的结束行，或重新选择起点。';
  const low = Math.min(start.index, end.index), high = Math.max(start.index, end.index);
  const first = lines[low], last = lines[high];
  const firstNo = first && reviewLineNo(first, start.side), lastNo = last && reviewLineNo(last, end.side);
  if (firstNo == null || lastNo == null) return '请选择有行号的改动。';
  if (lastNo - firstNo + 1 > DIFF_COMMENT_MAX_LINES) return '一次最多可批注 ' + DIFF_COMMENT_MAX_LINES + ' 行，请缩短选区。';
  let next = firstNo;
  for (let i = low; i <= high; i++) {
    const line = lines[i]!;
    if (line.kind === 'header') return '这两行之间有未显示的内容，请在同一段差异内选择。';
    const number = reviewLineNo(line, start.side);
    if (number === null) continue;
    if (number !== next) return '所选行号不连续，请在同一段差异内选择。';
    next++;
  }
  return { side: start.side, index: low, ...(low !== high && { endLine: lastNo }) };
}
