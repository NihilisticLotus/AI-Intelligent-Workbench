import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  HISTORY_PAGE_BYTES, HISTORY_PAGE_EVENTS, HISTORY_PART_BYTES, TaskHistoryPage, TaskHistoryPart,
  type Approval, type EventEnvelope, type Task,
} from '@aic/protocol';
import { makeProject, startGw, WsClient, type TestGw } from './helpers';

let t: TestGw, token: string, projectId: string;
beforeEach(async () => {
  t = await startGw();
  token = await t.pair();
  projectId = (await makeProject(t, token)).id;
});
afterEach(async () => { await t.stop(); });

async function task(run = false) {
  const response = await t.api('POST', '/tasks', { token, body: {
    projectId, prompt: '调整落地手感', agent: 'fake', permission: 'ask', deferPrompt: !run,
  } });
  expect(response.status).toBe(201);
  return (response.json as Task).id;
}
async function page(id: string, query = '') {
  const result = await t.api('GET', '/tasks/' + id + '/history' + query, { token });
  expect(result.status).toBe(200);
  expect(Buffer.byteLength(result.text)).toBeLessThanOrEqual(HISTORY_PAGE_BYTES);
  const value = TaskHistoryPage.parse(result.json);
  expect(value.items.length + value.oversized.length).toBeLessThanOrEqual(HISTORY_PAGE_EVENTS);
  return value;
}
function seedTurn(id: string, label: string, events: number, width = 10) {
  const store = t.gw.services.events;
  const message = (type: 'message.user' | 'message.delta' | 'message.done', text: string) => store.append({
    taskId: id, sessionId: null, type, data: { messageId: label, text },
  }).seq;
  const seqs = [message('message.user', label)];
  for (let i = 0; i < events; i++) seqs.push(message('message.delta', '关'.repeat(width)));
  seqs.push(message('message.done', '结束' + label));
  return seqs;
}
const seqs = (p: TaskHistoryPage) => [...p.items, ...p.oversized].map(event => event.seq).sort((a, b) => a - b);

it('超长回合失败后能按需定位本任务的最后一条制作人指令', async () => {
  const id = await task(), other = await task();
  const latest = (target:string) => t.api('GET','/tasks/'+target+'/history/latest-user',{token});
  const empty=await latest(id);
  expect(empty.status).toBe(200);
  expect(empty.json).toBeNull();
  seedTurn(id,'旧指令',3);
  const turn=seedTurn(id,'恢复本轮的镜头',HISTORY_PAGE_EVENTS+30);
  t.gw.services.events.append({taskId:id,sessionId:null,type:'error',data:{error:{code:'agent.connection',message:'演示连接已中断',actions:[]}}});
  const foreign=seedTurn(other,'另一个任务的指令',2);
  expect(seqs(await page(id))).not.toContain(turn[0]);
  const header=await latest(id);
  expect(header.json).toMatchObject({taskId:id,seq:turn[0],type:'message.user'});
  expect(header.json).not.toHaveProperty('data');
  expect((await latest(other)).json.seq).toBe(foreign[0]);
  const part=await t.api('GET','/tasks/'+id+'/history/'+header.json.seq+'/part',{token});
  expect(JSON.parse(Buffer.from(part.json.base64,'base64').toString('utf8')).text).toBe('恢复本轮的镜头');
});

it('首屏优先完整的最近回合，双向翻页连续，另一任务和快照后的事件不串入', async () => {
  const id = await task(), other = await task();
  const first = seedTurn(id, '很早的一轮', 65);
  for (let i = 0; i < 8; i++) seedTurn(id, '前期会审' + i, 62);
  const foreign = seedTurn(other, '别的项目', 3);
  const middle = seedTurn(id, '第二轮', 59);
  const latest = seedTurn(id, '最近一轮', 52);
  const head = await page(id);
  expect(seqs(head)).toEqual(latest);
  expect(head.splitTurn).toBe(false);
  expect(head.after).toBeNull();
  const snapshot = head.snapshotSeq;
  // 基线网页通过这个保留的兼容接口从头读取；第一页 500 条还看不到最新意见。
  const legacy = await t.api('GET', '/tasks/' + id + '/events?after=0&limit=500', { token });
  expect(legacy.json.items).toHaveLength(500);
  expect(legacy.json.items.at(-1).seq).toBeLessThan(latest[0]!);
  expect(legacy.json.nextCursor).not.toBeNull();
  seedTurn(id, '迟到的通知', 3);
  const expected = t.gw.services.events.read({ taskId: id, after: 0, limit: 2000 })
    .filter(event => event.seq <= snapshot).map(event => event.seq);
  const anchor = middle[20]!;
  const focused = await page(id, '?anchor=' + anchor + '&through=' + snapshot);
  expect(seqs(focused)).toContain(anchor);
  const all = seqs(focused);
  let earlier = focused;
  while (earlier.before !== null) {
    earlier = await page(id, '?before=' + earlier.before + '&through=' + snapshot);
    all.unshift(...seqs(earlier));
  }
  let later = focused;
  while (later.after !== null) {
    later = await page(id, '?after=' + later.after + '&through=' + snapshot);
    all.push(...seqs(later));
  }
  expect(all).toEqual(expected);
  expect(all).toContain(first[0]);
  expect(all).not.toContain(foreign[0]);
  expect((await t.api('GET', '/tasks/' + id + '/history?anchor=' + foreign[0], { token })).status).toBe(404);
  expect((await t.api('GET', '/tasks/' + id + '/history?after=1&before=9', { token })).status).toBe(400);
  expect((await t.api('GET', '/tasks/' + id + '/history?through=' + (t.gw.services.events.lastSeq() + 1), { token })).status).toBe(409);
  expect((await t.api('GET', '/tasks/' + id + '/history')).status).toBe(401);
  expect((await t.api('GET', '/tasks/' + id + '/history', { token, headers: { origin: 'https://example.invalid' } })).status).toBe(403);
});

it('单回合超出字节预算会分段，单事件的大段内容按字节原样取回', async () => {
  const id = await task(), other = await task();
  const turn = seedTurn(id, '超长的一轮', 17, 9000);
  const text = '🔊第九关保持原样\n'.repeat(8400);
  const data = { messageId: '音效设计', text };
  const event = t.gw.services.events.append({ taskId: id, sessionId: null, type: 'message.done', data });
  const head = await page(id);
  expect(head.splitTurn).toBe(true);
  expect(head.items.length).toBeLessThan(turn.length);
  expect(head.oversized).toMatchObject([{ seq: event.seq, payloadBytes: Buffer.byteLength(JSON.stringify(data)) }]);
  const parts: Buffer[] = [];
  let offset: number | null = 0;
  while (offset !== null) {
    const result = await t.api('GET', '/tasks/' + id + '/history/' + event.seq + '/part?offset=' + offset, { token });
    const part = TaskHistoryPart.parse(result.json);
    expect(part.offset).toBe(offset);
    const chunk = Buffer.from(part.base64, 'base64');
    expect(chunk.length).toBeLessThanOrEqual(HISTORY_PART_BYTES);
    parts.push(chunk);
    offset = part.nextOffset;
  }
  expect(JSON.parse(Buffer.concat(parts).toString('utf8'))).toEqual(data);
  const path = '/history/' + event.seq + '/part';
  expect((await t.api('GET', '/tasks/' + id + path)).status).toBe(401);
  expect((await t.api('GET', '/tasks/' + other + path, { token })).status).toBe(404);
  expect((await t.api('GET', '/tasks/' + id + path + '?offset=' + head.oversized[0]!.payloadBytes, { token })).status).toBe(400);
});

it('冷开从当前水位订阅，旧未决审批可直接核对，离线期间处理的决定只补发一次', async () => {
  const watching = await WsClient.connect(t.port, token);
  let reopened: WsClient | undefined;
  try {
    await watching.call({ op: 'subscribe', data: { lastSeq: t.gw.services.events.lastSeq() } });
    const id = await task(true);
    const pending = await watching.waitEvent(event => event.taskId === id && event.type === 'approval.requested');
    const approval = (pending as Extract<EventEnvelope, { type: 'approval.requested' }>).data.approval;
    seedTurn(id, '长会审', 120);
    const hello = await t.api('GET', '/hello', { token });
    const head = await page(id);
    expect(seqs(head)).not.toContain(pending.seq);
    const snapshot = () => t.api('GET', '/approvals?status=pending', { token });
    expect((await snapshot()).json.items.some((p: Approval) => p.id === approval.id)).toBe(true);
    reopened = await WsClient.connect(t.port, token);
    await reopened.call({ op: 'subscribe', data: { lastSeq: hello.json.lastSeq } });
    expect(reopened.events().every(event => event.seq > hello.json.lastSeq)).toBe(true);
    await reopened.close();
    await watching.call({ op: 'cancel', data: { taskId: id } });
    await watching.waitEvent(event => event.taskId === id && event.type === 'approval.resolved');
    expect((await snapshot()).json.items.some((p: Approval) => p.id === approval.id)).toBe(false);
    reopened = await WsClient.connect(t.port, token);
    await reopened.call({ op: 'subscribe', data: { lastSeq: hello.json.lastSeq } });
    expect(reopened.events().filter(event => event.type === 'approval.resolved' && event.data.approvalId === approval.id)).toHaveLength(1);
    expect(reopened.events().every(event => event.seq > hello.json.lastSeq)).toBe(true);
  } finally {
    await reopened?.close();
    await watching.close();
  }
});
