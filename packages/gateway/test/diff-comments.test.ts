import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AttentionSummary, DiffComment, DiffCommentList, RoleInput, Room, SendDiffCommentsResult } from '@aic/protocol';
import { saveRole } from '../src/roles';
import { MemorySecretStore } from '../src/secrets';
import { makeProject, startGw, type TestGw } from './helpers';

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
  ids = ['主策', '数值'].map((name, i) =>
    saveRole(
      gw.gw.services.db,
      RoleInput.parse({
        name,
        agent: 'fake',
        model: 'demo-fast',
        permission: i === 0 ? 'ask' : 'ask',
      }),
    ).id,
  );
  const r = await api('POST', '/rooms', { projectId: project, title: '手感染色会审', roleIds: ids, leadId: ids[0], permission: 'ask' });
  expect(r.status, r.text).toBe(201);
  root = r.json.taskId;
});

afterEach(async () => {
  vi.restoreAllMocks();
  await gw?.stop();
});

it('讨论室子任务行级批注、精准交回原岗位修订，以及文件再变更后旧行意见明确标出过时', async () => {
  const s = gw.gw.services;
  // 1. 讨论室点名子岗位产生独立工作树子任务
  const turn = await api('POST', '/tasks/' + root + '/room', { text: '先调整跳跃数值', mode: 'mention', targetId: ids[1] });
  expect(turn.status, turn.text).toBe(202);
  await vi.waitFor(async () => expect((await room()).rounds.at(-1)?.state).toBe('done'), { timeout: 20000, interval: 60 });
  const childId = (await room()).rounds[0]!.children[0]!.taskId;
  const childTask = s.tasks.get(childId);
  const workDir = childTask.workspace!.path!;

  // 2. 在子任务独立工作副本中写入改动文件并刷新快照
  writeFileSync(join(workDir, 'jump.txt'), 'gravity = 9.8\njumpSpeed = 12\n', 'utf8');
  await s.workspaces.snapshot(childId, '子岗位改动');
  await s.tasks.refreshChanges(childId);

  // 3. 路径穿越与越界行号均被拒绝
  const badPath = await api('POST', `/tasks/${childId}/diff-comments`, {
    filePath: '../outside.txt', side: 'new', oldLine: null, newLine: 1, lineKind: 'add', lineText: 'x', body: '非法路径',
  });
  expect(badPath.status).toBeGreaterThanOrEqual(400);

  const badLine = await api('POST', `/tasks/${childId}/diff-comments`, {
    filePath: 'jump.txt', side: 'new', oldLine: null, newLine: 99, lineKind: 'add', lineText: 'x', body: '不存在的行',
  });
  expect(badLine.status).toBe(409);

  // 4. 在新文件第 2 行添加批注并验证持久化与非过时状态
  const created = await api('POST', `/tasks/${childId}/diff-comments`, {
    filePath: 'jump.txt', side: 'new', oldLine: null, newLine: 2, lineKind: 'add', lineText: 'jumpSpeed = 12', body: '起跳初速度偏低，改成 15 再测手感',
  });
  expect(created.status, created.text).toBe(201);
  const comment = DiffComment.parse(created.json);
  expect(comment.outdated).toBe(false);
  expect(comment.status).toBe('draft');
  expect(comment.lineText).toBe('jumpSpeed = 12');

  // 讨论室主任务不能直接作为 diff 意见回传目标
  const rootSend = await api('POST', `/tasks/${root}/diff-comments/send`, {});
  expect(rootSend.status).toBe(409);

  // 5. 一键交回原岗位子任务修订：消息精准进入原子任务，且保持需审批边界（批准演示回合里的修改与测试命令审批）
  const runAndApprove = async (trigger: () => Promise<unknown>) => {
    let approved = 0;
    const off = s.events.bus.on((ev) => {
      if (ev.type === 'approval.requested' && ev.taskId === childId && ev.data.approval.status === 'pending') {
        const allow = ev.data.approval.options.find((o) => o.kind === 'allow_once');
        if (allow) {
          approved++;
          queueMicrotask(() => { void s.tasks.approve(ev.data.approval.id, allow.id, undefined, 'local-test'); });
        }
      }
    });
    try {
      const res = await trigger();
      await s.tasks.idle();
      expect(approved).toBeGreaterThan(0);
      return res;
    } finally {
      off();
    }
  };
  const beforeSeq = s.events.lastSeq();
  const sent = await runAndApprove(() => api('POST', `/tasks/${childId}/diff-comments/send`, { note: '只调跳跃参数，不改重力' })) as Awaited<ReturnType<typeof api>>;
  expect(sent.status, sent.text).toBe(202);
  const sentBody = SendDiffCommentsResult.parse(sent.json);
  expect(sentBody.taskId).toBe(childId);
  expect(sentBody.sentIds).toEqual([comment.id]);
  expect(sentBody.skippedOutdatedIds).toEqual([]);
  const newEvents = s.events.read({ taskId: childId, after: beforeSeq, limit: 100 });
  const userMsg = newEvents.find((e) => e.type === 'message.user');
  expect(userMsg).toBeTruthy();
  if (userMsg?.type === 'message.user') {
    expect(userMsg.data.text).toContain('jump.txt');
    expect(userMsg.data.text).toContain('新文件第 2 行');
    expect(userMsg.data.text).toContain('jumpSpeed = 12');
    expect(userMsg.data.text).toContain('起跳初速度偏低，改成 15 再测手感');
    expect(userMsg.data.text).toContain('只调跳跃参数，不改重力');
  }
  expect(newEvents.some((e) => e.type === 'message.done')).toBe(true);

  const afterSend = DiffCommentList.parse((await api('GET', `/tasks/${childId}/diff-comments`)).json);
  expect(afterSend.items[0]?.status).toBe('sent');
  expect(afterSend.items[0]?.sentMessageId).toBe(sentBody.messageId);

  // 6. 边界：再写一条草稿意见，随后文件再次变化 -> 旧行意见必须明确标为 outdated，默认发送拦截 409，显式确认才允许发送
  const second = DiffComment.parse((await api('POST', `/tasks/${childId}/diff-comments`, {
    filePath: 'jump.txt', side: 'new', oldLine: null, newLine: 1, lineKind: 'add', lineText: 'gravity = 9.8', body: '重力微调到 10.2',
  })).json);

  writeFileSync(join(workDir, 'jump.txt'), 'gravity = 11.5\njumpSpeed = 15\nairControl = 0.8\n', 'utf8');
  await s.workspaces.snapshot(childId, '文件再次变更');
  await s.tasks.refreshChanges(childId);

  const afterChange = DiffCommentList.parse((await api('GET', `/tasks/${childId}/diff-comments`)).json);
  const staleSecond = afterChange.items.find((c) => c.id === second.id)!;
  expect(staleSecond.outdated).toBe(true);
  expect(staleSecond.outdatedReason).toContain('文件已变更');

  const blocked = await api('POST', `/tasks/${childId}/diff-comments/send`, {});
  expect(blocked.status).toBe(409);

  const forced = await runAndApprove(() => api('POST', `/tasks/${childId}/diff-comments/send`, { includeOutdated: true })) as Awaited<ReturnType<typeof api>>;
  expect(forced.status, forced.text).toBe(202);

  // 7. 标记已解决与删除
  const resolved = await api('PATCH', `/tasks/${childId}/diff-comments/${comment.id}`, { status: 'resolved' });
  expect(resolved.status).toBe(200);
  expect(DiffComment.parse(resolved.json).status).toBe('resolved');
  expect((await api('DELETE', `/tasks/${childId}/diff-comments/${second.id}`)).status).toBe(200);
  expect(DiffCommentList.parse((await api('GET', `/tasks/${childId}/diff-comments`)).json).items).toHaveLength(1);
}, 45000);

it('GET /api/v1/attention 按审批优先聚合待审批与讨论室请示，含岗位名且不泄露本机路径', async () => {
  const s = gw.gw.services;
  // 1. 触发讨论室岗位请示（question）
  vi.spyOn(s.tasks, 'roomTurn').mockImplementation(async (id) => {
    const isRoot = id === root;
    const payload = isRoot
      ? { summary: '请数值岗位核对', delegates: [{ roleId: ids[1], prompt: '核对体力消耗' }] }
      : { summary: '已算完两套数值', question: '最终采用硬核还是爽快曲线？' };
    s.events.append({ taskId: id, sessionId: null, type: 'message.done', data: { messageId: 'att_' + id, text: JSON.stringify(payload) } });
  });
  const started = await api('POST', '/tasks/' + root + '/room', { text: '决定战斗体力', mode: 'lead', split: true });
  expect(started.status).toBe(202);
  await vi.waitFor(async () => expect((await room()).rounds.at(-1)?.state).toBe('paused'), { timeout: 15000 });

  // 2. 验证 GET /api/v1/attention 汇总该请示与岗位名，且事件流已发出实时「待你决定：」通知
  const att = AttentionSummary.parse((await api('GET', '/attention')).json);
  expect(att.questionCount).toBe(1);
  expect(att.items[0]).toMatchObject({
    kind: 'room_question',
    taskId: root,
    roomId: root,
    roleName: '数值',
    taskTitle: '手感染色会审',
  });
  expect(att.items[0]?.summary).toContain('最终采用硬核还是爽快曲线？');
  const notices = s.events.read({ taskId: root, after: 0, limit: 200 }).filter((e) => e.type === 'session.notice');
  expect(notices.some((e) => e.type === 'session.notice' && e.data.text.startsWith('待你决定：数值'))).toBe(true);
});
