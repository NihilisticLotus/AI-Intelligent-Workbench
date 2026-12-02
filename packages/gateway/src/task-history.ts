import {
  HISTORY_PAGE_BYTES, HISTORY_PAGE_EVENTS, HISTORY_PART_BYTES,
  type EventEnvelope, type HistoryOversizedEvent, type TaskHistoryPage, type TaskHistoryPart, type TaskHistoryQuery,
} from '@aic/protocol';
import type { Db } from './db';
import { Errors } from './util';

type Header = HistoryOversizedEvent;
type Entry = { header: Header; bytes: number; oversized: boolean };
// 页壳、游标与数组分隔符也在 128 KiB 的预算内。
const contentBudget = HISTORY_PAGE_BYTES - 512;
const columns = 'seq, ts, task_id AS taskId, session_id AS sessionId, type, octet_length(payload) AS payloadBytes';

/** 重试时只定位当前任务的最近指令。长回合可能已经把该指令挤出最新一页。 */
export function latestUserHeader(db:Db,taskId:string):Header|null {
  return db.get<Header>(`SELECT ${columns} FROM events WHERE task_id=? AND type='message.user' ORDER BY seq DESC LIMIT 1`,taskId) ?? null;
}

function measure(header: Header): Entry {
  const { payloadBytes, ...envelope } = header;
  const bytes = Buffer.byteLength(JSON.stringify({ ...envelope, data: null })) - 4 + payloadBytes;
  const oversized = bytes > contentBudget;
  return { header, bytes: oversized ? Buffer.byteLength(JSON.stringify(header)) : bytes, oversized };
}

/** 只用索引及列长选择连续区间，再取一页实际正文。事件只追加，through 固定翻页期间的上界。 */
export function taskHistoryPage(db: Db, taskId: string, q: TaskHistoryQuery, latest: number): TaskHistoryPage {
  const snapshotSeq = q.through ?? latest;
  if (snapshotSeq > latest) throw Errors.conflict('历史记录已变化，请重新打开任务。');
  const page: TaskHistoryPage = { items: [], oversized: [], before: null, after: null, snapshotSeq, splitTurn: false };

  function headers(condition: string, cursor: number, order: 'ASC' | 'DESC') {
    return db.all<Header>(`SELECT ${columns} FROM events WHERE task_id=? AND seq<=? AND seq ${condition} ?
      ORDER BY seq ${order} LIMIT ?`, taskId, snapshotSeq, cursor, HISTORY_PAGE_EVENTS).map(measure);
  }
  const backwards = q.after === undefined
    ? q.before !== undefined ? headers('<', q.before, 'DESC') : headers('<=', q.anchor ?? snapshotSeq, 'DESC')
    : [];
  const forwards = q.anchor !== undefined || q.after !== undefined ? headers('>', q.anchor ?? q.after!, 'ASC') : [];
  if (q.anchor !== undefined && backwards[0]?.header.seq !== q.anchor) throw Errors.notFound('找不到这条任务记录');

  // 定位旧阅读行时先保住该行，再向两边取邻近记录。一侧预算用尽后仍可用另一侧的空间。
  const left: Entry[] = [], right: Entry[] = [];
  let bytes = 0, previous = 0, following = 0;
  while (left.length + right.length < HISTORY_PAGE_EVENTS && (previous < backwards.length || following < forwards.length)) {
    const takePrevious = previous < backwards.length && (following >= forwards.length || left.length <= right.length);
    const item = takePrevious ? backwards[previous]! : forwards[following]!;
    if (bytes + item.bytes > contentBudget) {
      if (takePrevious) previous = backwards.length;
      else following = forwards.length;
    } else {
      bytes += item.bytes;
      if (takePrevious) { left.push(item); previous++; }
      else { right.push(item); following++; }
    }
  }
  let window = left.reverse().concat(right);
  if (!window.length) return page;

  const previousExists = !!db.get('SELECT 1 FROM events WHERE task_id=? AND seq<? LIMIT 1', taskId, window[0]!.header.seq);
  const next = db.get<{ type: string }>('SELECT type FROM events WHERE task_id=? AND seq>? AND seq<=? ORDER BY seq LIMIT 1',
    taskId, window[window.length - 1]!.header.seq, snapshotSeq);
  // 只裁掉将由下一页返回的一端，防止前后翻页遗漏。单轮本身超限时保留整段。
  if (q.after === undefined && previousExists && window[0]!.header.type !== 'message.user') {
    const start = window.findIndex(item => item.header.type === 'message.user');
    if (start > 0 && (q.anchor === undefined || window[start]!.header.seq <= q.anchor)) window = window.slice(start);
  }
  let endsMidTurn = !!next && next.type !== 'message.user';
  if ((q.after !== undefined || q.anchor !== undefined) && endsMidTurn) {
    let end = window.length - 1;
    while (end > 0 && window[end]!.header.type !== 'message.user') end--;
    if (end > 0 && (q.anchor === undefined || window[end]!.header.seq > q.anchor)) {
      window = window.slice(0, end);
      endsMidTurn = false;
    }
  }
  if (previousExists) page.before = window[0]!.header.seq;
  if (next) page.after = window[window.length - 1]!.header.seq;
  page.splitTurn = previousExists && window[0]!.header.type !== 'message.user' || endsMidTurn;

  const ids = window.filter(item => !item.oversized).map(item => item.header.seq);
  const payloads = ids.length ? db.all<{seq: number; payload: string}>(
    `SELECT seq,payload FROM events WHERE task_id=? AND seq IN (${ids.map(() => '?').join(',')})`, taskId, ...ids,
  ) : [];
  const bySeq = new Map(payloads.map(row => [row.seq, row.payload]));
  for (const entry of window) {
    if (entry.oversized) page.oversized.push(entry.header);
    else {
      const { payloadBytes: _, ...header } = entry.header;
      page.items.push({ ...header, data: JSON.parse(bySeq.get(header.seq)!) } as EventEnvelope);
    }
  }
  return page;
}

/** 响应固定字节范围，直到最后一段才由客户端解码完整 JSON；中文跨段不会丢字。 */
export function taskHistoryPart(db: Db, taskId: string, seq: number, offset: number): TaskHistoryPart {
  if (!Number.isSafeInteger(seq) || seq <= 0) throw Errors.badRequest('事件序号无效');
  const row = db.get<{ total: number; chunk: Uint8Array }>(`SELECT octet_length(payload) AS total,
    substr(CAST(payload AS BLOB),?,?) AS chunk FROM events WHERE task_id=? AND seq=?`,
    offset + 1, HISTORY_PART_BYTES, taskId, seq);
  if (!row) throw Errors.notFound('找不到这条任务记录');
  if (offset >= row.total) throw Errors.badRequest('已超出本条记录的末尾');
  const end = offset + row.chunk.length;
  return { seq, offset, nextOffset: end < row.total ? end : null, base64: Buffer.from(row.chunk).toString('base64') };
}
