import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RoleInput, Room, type RoomReply } from '@aic/protocol';
import { saveRole } from '../src/roles';
import { clipBytes } from '../src/handoff/budget';
import { MemorySecretStore } from '../src/secrets';
import { makeProject, startGw, testGate, type TestGw } from './helpers';

let gw: TestGw;
let token: string;
let project: string;
let ids: string[];
let root: string;

const api = (method: string, path: string, body?: unknown) => gw.api(method, path, { token, body });
const room = async () => Room.parse((await api('GET', '/tasks/' + root + '/room')).json);

beforeEach(async () => {
  gw = await startGw({ secretStore: new MemorySecretStore() });
  token = await gw.pair();
  project = (await makeProject(gw, token)).id;
  ids = ['主策', '数值', '技术', '音效'].map((name, i) =>
    saveRole(
      gw.gw.services.db,
      RoleInput.parse({
        name,
        agent: 'fake',
        model: i === 1 ? 'demo-deep' : 'demo-fast',
        permission: i === 0 ? 'readonly' : 'ask',
      }),
    ).id,
  );
  const r = await api('POST', '/rooms', { projectId: project, title: '复审验证室', roleIds: ids, leadId: ids[0] });
  expect(r.status, r.text).toBe(201);
  root = r.json.taskId;
});

afterEach(async () => {
  vi.restoreAllMocks();
  await gw?.stop();
});

async function start(body: object) {
  const r = await api('POST', '/tasks/' + root + '/room', { text: '复审议题', mode: 'lead', ...body });
  expect(r.status, r.text).toBe(202);
}

async function finish() {
  await vi.waitFor(async () => expect((await room()).rounds.at(-1)?.state).not.toBe('running'), {
    timeout: 20000,
    interval: 50,
  });
  return (await room()).rounds.at(-1)!;
}

function replies(fn: (id: string, i: number, input: string) => Partial<RoomReply>) {
  let count = 0;
  vi.spyOn(gw.gw.services.tasks, 'roomTurn').mockImplementation(async (id, input) => {
    const r = fn(id, count++, input);
    gw.gw.services.events.append({
      taskId: id,
      sessionId: null,
      type: 'message.done',
      data: { messageId: 'rev' + count, text: JSON.stringify({ summary: '结论' + count, ...r }) },
    });
  });
}

it('并行拆单含重复请求时，首个合法子任务应完成发言，随后去重并按无进展熔断', async () => {
  replies((id, i) =>
    id === root && i === 0
      ? { parallel: true, delegates: ['核对跳台', '核对跳台', '核对跳台'].map((prompt) => ({ roleId: ids[1]!, prompt })) }
      : { summary: '已完成首份跳台核对' },
  );
  await start({ split: true });
  const r = await finish();
  expect(r.children).toHaveLength(1);
  expect(r.posts.some((p) => p.roleId === ids[1] && p.text.includes('已完成首份跳台核对'))).toBe(true);
  expect(r.state).toBe('paused');
  expect(r.note).toContain('两次没有新进展');
}, 30000);

it('并行拆单超过六次上限时，前六项应正常完成，第七项不建任务并暂停请示', async () => {
  replies((id, i) =>
    id === root && i === 0
      ? { parallel: true, delegates: Array.from({ length: 7 }, (_, n) => ({ roleId: ids[1]!, prompt: '并行检查' + n })) }
      : { summary: '并行完成' + i },
  );
  await start({ split: true });
  const r = await finish();
  expect(r.children).toHaveLength(6);
  expect(r.posts.filter((p) => p.roleId === ids[1])).toHaveLength(6);
  expect(r.state).toBe('paused');
  expect(r.note).toContain('六次');
}, 30000);

it('子岗位同时返回分析 summary 与请示 question 时，制作人应同时看到分析结论与具体问题', async () => {
  replies((_, i) =>
    i === 0
      ? { delegates: [{ roleId: ids[1]!, prompt: '评估体力消耗' }] }
      : { summary: '已测算轻攻与重攻两套数值曲线', question: '最终偏向硬核还是爽快节奏？' },
  );
  await start({ split: true });
  const r = await finish();
  expect(r.state).toBe('paused');
  const post = r.posts.at(-1)!;
  expect(post.kind).toBe('question');
  expect(post.text).toContain('已测算轻攻与重攻两套数值曲线');
  expect(post.text).toContain('最终偏向硬核还是爽快节奏？');
  expect(r.note).toContain('最终偏向硬核还是爽快节奏？');
});

it('空闲讨论室主任务拒绝绕过讨论室直接发送主线 prompt', async () => {
  await expect(gw.gw.services.tasks.prompt(root, '绕过讨论室直接发消息')).rejects.toMatchObject({ status: 409 });
});

it('并发上限为 1 且并行拆单有子任务排队时，停止父任务返回前排队与执行中后代全部收尾且旧轮不写汇总', async () => {
  const s = gw.gw.services;
  await api('PATCH', '/agents/fake', { concurrencyLimit: 1 });
  const adapter = s.agents.get('fake')!;
  const spawn = adapter.spawn.bind(adapter);
  const runningStarted = testGate();
  let runningAborted = false;
  vi.spyOn(adapter, 'spawn').mockImplementation(async (options) => {
    const conn = await spawn(options);
    const prompt = conn.prompt.bind(conn);
    conn.prompt = async (input, signal) => {
      if (input.text.includes('"stage":"拆单"')) {
        options.host.update({
          kind: 'message',
          messageId: 'split',
          text: JSON.stringify({
            summary: '并行委派两项',
            parallel: true,
            delegates: [
              { roleId: ids[1]!, prompt: '并行子项一' },
              { roleId: ids[2]!, prompt: '并行子项二' },
            ],
          }),
        });
        options.host.update({ kind: 'message_done', messageId: 'split' });
        return { stopReason: 'end_turn' };
      }
      if (input.text.includes('"stage":"讨论"')) {
        runningStarted.open();
        await new Promise<void>((resolve) => {
          if (signal?.aborted) resolve();
          else signal?.addEventListener('abort', () => resolve(), { once: true });
        });
        runningAborted = true;
        return { stopReason: 'cancelled' };
      }
      return prompt(input, signal);
    };
    return conn;
  });

  await start({ split: true });
  await runningStarted.wait;
  await vi.waitFor(async () => {
    const r = (await room()).rounds[0]!;
    expect(r.children).toHaveLength(2);
    expect(r.children.map((c) => c.status).sort()).toEqual(['queued', 'running']);
  }, { timeout: 15000 });

  const stopRes = await api('POST', '/tasks/' + root + '/room/stop');
  expect(stopRes.status).toBe(200);
  expect(runningAborted).toBe(true);
  const stoppedRound = (await room()).rounds[0]!;
  expect(stoppedRound.state).toBe('cancelled');
  expect(stoppedRound.children.map((c) => c.status)).toEqual(['paused', 'paused']);
  expect(stoppedRound.posts.some((p) => p.kind === 'summary')).toBe(false);
}, 30000);

it('clipBytes 对极小字节预算也能安全返回不越界', () => {
  const out = clipBytes('一二三四五六七八九十', 8);
  expect(Buffer.byteLength(out)).toBeLessThanOrEqual(8);
});
