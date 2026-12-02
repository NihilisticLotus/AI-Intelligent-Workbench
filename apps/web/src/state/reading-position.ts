/** 仅读取本标签页里当前设备的阅读坐标，不保存对话正文。 */
export interface ReadingPosition { seq: number; offset: number }
const prefix = 'aic.reading.v1.';

export function readPosition(device: string, task: string): ReadingPosition | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(prefix + JSON.stringify([device,task])) || 'null');
    return value && Number.isSafeInteger(value.seq) && value.seq > 0 && Number.isFinite(value.offset) ? value : null;
  } catch { return null; }
}
export function savePosition(device: string, task: string, position: ReadingPosition | null) {
  const key = prefix + JSON.stringify([device,task]);
  try {
    if (position) sessionStorage.setItem(key,JSON.stringify(position));
    else sessionStorage.removeItem(key);
  } catch { /* 浏览器存储不可用时仍可在当前页面阅读。 */ }
}

export function captureReading(el: HTMLElement): ReadingPosition | null {
  const top = el.getBoundingClientRect().top;
  for (const row of el.querySelectorAll<HTMLElement>('[data-history-seq]')) {
    const rect = row.getBoundingClientRect();
    if (rect.bottom > top && rect.top < top + el.clientHeight) {
      return { seq: Number(row.dataset.historySeq), offset: rect.top - top };
    }
  }
  return null;
}

export function restoreReading(el: HTMLElement, point: ReadingPosition) {
  const rows = Array.from(el.querySelectorAll<HTMLElement>('[data-history-seq]'));
  const exact = rows.find(row => Number(row.dataset.historySeq) === point.seq);
  // 按段展开可能把相邻工具和回复并成同一轮。保住位置最近的可读行。
  const row = exact ?? rows.findLast(row => Number(row.dataset.historySeq) <= point.seq) ?? rows[0];
  if (row) el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - point.offset;
  return !!row;
}
