import { renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AttentionSummary, DiffComment, DiffCommentList, RoleInput, Room, SendDiffCommentsResult } from '@aic/protocol';
import { formatDiffFeedbackPrompt, DiffComments } from '../src/diff-comments';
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
  let stateAtNotice: string | undefined;
  const detach = s.events.bus.on(e => {
    if (e.type === 'session.notice' && e.data.text.startsWith('待你决定：')) {
      stateAtNotice = s.db.get<{ state: string }>('SELECT state FROM room_rounds WHERE room_id=? ORDER BY rowid DESC LIMIT 1', root)?.state;
    }
  });
  const started = await api('POST', '/tasks/' + root + '/room', { text: '决定战斗体力', mode: 'lead', split: true });
  expect(started.status).toBe(202);
  await vi.waitFor(async () => expect((await room()).rounds.at(-1)?.state).toBe('paused'), { timeout: 15000 });

  // 2. 验证 GET /api/v1/attention 汇总该请示与岗位名，且事件流已发出实时「待你决定：」通知
  detach();
  expect(stateAtNotice).toBe('paused');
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

async function feedbackFixture() {
  const task = await api('POST', '/tasks', { projectId: project, agent: 'fake', permission: 'readonly', title: '行批注', prompt: '复核', deferPrompt: true });
  expect(task.status, task.text).toBe(201);
  const id = task.json.id as string;
  const work = gw.gw.services.tasks.get(id).workspace!.path!;
  writeFileSync(join(work, 'speed.txt'), 'speed = 12\n');
  await gw.gw.services.workspaces.snapshot(id, '初始意见');
  const path = `/tasks/${id}/diff-comments`;
  const anchor = { filePath: 'speed.txt', side: 'new', oldLine: null, newLine: 1, lineKind: 'add', lineText: 'speed = 12', body: '复核速度' };
  return { id, path, work, anchor };
}

it('保存前同一行已换内容时拒绝旧锚，保留制作人修改机会', async () => {
  const { id, path, work, anchor } = await feedbackFixture();
  writeFileSync(join(work, 'speed.txt'), 'speed = 16\n');
  await gw.gw.services.workspaces.snapshot(id, '调整速度');
  expect((await api('POST', path, anchor)).status).toBe(409);
  expect((await api('GET', path)).json.items).toEqual([]);
});

it('第二个标签页不能覆盖、删除或发送已经编辑过的版本', async () => {
  const { path, anchor } = await feedbackFixture();
  const c = DiffComment.parse((await api('POST', path, anchor)).json);
  const item = path + '/' + c.id;
  const first = await api('PATCH', item, { body: '新意见', expectedUpdatedAt: c.updatedAt });
  expect(first.status).toBe(200);
  expect((await api('PATCH', item, { body: '旧编辑', expectedUpdatedAt: c.updatedAt })).status).toBe(409);
  expect((await api('DELETE', item + '?expectedUpdatedAt=' + c.updatedAt)).status).toBe(409);
  expect((await api('POST', path + '/send', { commentIds: [c.id], expectedVersions: { [c.id]: c.updatedAt } })).status).toBe(409);
  expect((await api('GET', path)).json.items[0].body).toBe('新意见');
});

it('回执写入失败时同一次发送不留下用户消息，也不启动岗位', async () => {
  const { id, path, anchor } = await feedbackFixture();
  const c = DiffComment.parse((await api('POST', path, anchor)).json);
  const s = gw.gw.services;
  s.db.exec("CREATE TEMP TRIGGER fail_receipt BEFORE UPDATE OF sent_message_id ON diff_comments BEGIN SELECT RAISE(ABORT,'模拟写入失败'); END");
  const seq = s.events.lastSeq();
  expect((await api('POST', path + '/send', { commentIds: [c.id] })).status).toBe(500);
  expect(s.events.read({ taskId: id, after: seq, limit: 100 }).some(e => e.type === 'message.user')).toBe(false);
  expect(s.tasks.get(id).status).toBe('draft');
  expect((await api('GET', path)).json.items[0].status).toBe('draft');
});

it('发送复查期间编辑正文则拦截旧版本，已解决或重复选择不能重发', async () => {
  const { id, path, anchor } = await feedbackFixture();
  const c = DiffComment.parse((await api('POST', path, anchor)).json);
  const s = gw.gw.services;
  const service = new DiffComments(s);
  const read = service.list.bind(service);
  vi.spyOn(service, 'list').mockImplementationOnce(async (...args) => {
    const snapshot = await read(...args);
    await service.patch(id, c.id, { body: '另一标签页已修改' });
    return snapshot;
  });
  await expect(service.send(id, { includeOutdated: false })).rejects.toThrow();
  expect((await api('POST', path + '/send', { commentIds: [c.id, c.id] })).status).toBe(400);
  await api('PATCH', path + '/' + c.id, { status: 'resolved' });
  expect((await api('POST', path + '/send', { commentIds: [c.id] })).status).toBe(409);
});

it('交回时文件名和原行只作参考，制作人的意见独立保留', async () => {
  const { path, anchor } = await feedbackFixture();
  const c = DiffComment.parse((await api('POST', path, anchor)).json);
  const prompt = formatDiffFeedbackPrompt([c]);
  expect(prompt).toContain('<<<AIC-SOURCE:external_data>>>');
  expect(prompt.indexOf(c.lineText)).toBeLessThan(prompt.indexOf('<<<AIC-END:external_data>>>'));
  expect(prompt.indexOf(c.body)).toBeGreaterThan(prompt.indexOf('<<<AIC-END:external_data>>>'));
});

it('待决定批量读取时对标题、岗位和摘要脱敏，归档后的请示不再占用待办', async () => {
  const s = gw.gw.services;
  const fixtureValue = '测试内存凭据样本12345';
  await s.secrets.save(fixtureValue);
  const question = '请核对 C:/demo/private/scene.txt';
  s.db.run('UPDATE tasks SET title=? WHERE id=?', '审核 '+fixtureValue, root);
  s.db.run("INSERT INTO room_rounds(id,room_id,text,mode,state,note,posts) VALUES(?,?,'议题','lead','paused',?,?)",
    'round_fixture', root, question, JSON.stringify([{ kind: 'question', taskId: root, roleId: ids[0], text: question }]));
  const response = await api('GET', '/attention');
  expect(response.json.questionCount).toBe(1);
  expect(response.text).not.toContain(fixtureValue);
  expect(response.text).not.toContain('private/scene.txt');
  s.db.run("UPDATE tasks SET status='discarded' WHERE id=?", root);
  expect((await api('GET', '/attention')).json.questionCount).toBe(0);
});

it('文本变二进制、删除、改名、回滚及结束后旧意见均不能直接交回', async () => {
  const { id, path, work, anchor } = await feedbackFixture();
  const c = DiffComment.parse((await api('POST', path, anchor)).json);
  const s = gw.gw.services;
  for (const change of [
    () => writeFileSync(join(work, 'speed.txt'), Buffer.from([0, 1, 2])),
    () => renameSync(join(work, 'speed.txt'), join(work, 'renamed.txt')),
    () => unlinkSync(join(work, 'renamed.txt')),
  ]) {
    change();
    await s.workspaces.snapshot(id, '复核边界');
    expect((await api('GET', path)).json.items[0].outdated).toBe(true);
    expect((await api('POST', path + '/send', { commentIds: [c.id] })).status).toBe(409);
  }
  s.db.run("UPDATE tasks SET status='merged' WHERE id=?", id);
  expect((await api('PATCH', path + '/' + c.id, { status: 'resolved' })).status).toBe(409);
  expect((await api('DELETE', path + '/' + c.id)).status).toBe(409);
});

it('长行以 patch 指纹验证同前缀的旧页面，同文件多条意见只读取一次比较树', async () => {
  const { id, path, work, anchor } = await feedbackFixture();
  const prefix = 'A'.repeat(4000);
  const s = gw.gw.services;
  writeFileSync(join(work, 'speed.txt'), prefix + '1\n');
  await s.workspaces.snapshot(id, '长行一');
  const original = await api('GET', `/tasks/${id}/changes/file?path=speed.txt`);
  const payload = { ...anchor, lineText: prefix, patchHash: original.json.patchHash };
  expect((await api('POST', path, payload)).status).toBe(201);
  expect((await api('POST', path, payload)).status).toBe(201);
  writeFileSync(join(work, 'speed.txt'), prefix + '2\n');
  await s.workspaces.snapshot(id, '长行二');
  expect((await api('POST', path, payload)).status).toBe(409);
  const batch = vi.spyOn(s.workspaces, 'fileDiffs');
  expect((await api('GET', path)).json.items.every((c: DiffComment) => c.outdated)).toBe(true);
  expect(batch).toHaveBeenCalledTimes(1);
});

it('区间只引用同一片段中所选侧的行，持久化脱敏摘录，旧版与跨片段选择会被拦截', async () => {
  const s = gw.gw.services;
  const original = ['第一段', '旧冷却', '收尾', ...Array.from({ length: 20 }, (_, i) => '场景' + i), '旧尾段'];
  const name = '平衡.txt';
  writeFileSync(join(s.projects.get(project).path, name), original.join('\n') + '\n');
  const { id, work, path } = await feedbackFixture();
  const secret = '离线合成素材来源';
  await s.secrets.save(secret);
  const current = [...original];
  current[1] = '新冷却 ' + secret + ' C:/demo/素材';
  current[current.length - 1] = '新尾段';
  writeFileSync(join(work, name), current.join('\n') + '\n');
  await s.workspaces.snapshot(id, '区间意见');
  const patch = await api('GET', '/tasks/' + id + '/changes/file?path=' + encodeURIComponent(name));
  expect(patch.status).toBe(200);
  const start = { filePath: name, side: 'new', oldLine: 1, newLine: 1, lineKind: 'context', lineText: '第一段',
    patchHash: patch.json.patchHash, endLine: 3, body: '核对这一段' };
  const newer = await api('POST', path, start);
  expect(newer.status, newer.text).toBe(201);
  expect(newer.json).toMatchObject({ endLine: 3, lineText: '第一段\n新冷却 *** （已隐藏路径）\n收尾' });
  const stored = s.db.get<{line_text: string}>('SELECT line_text FROM diff_comments WHERE id=?', newer.json.id)!;
  expect(stored.line_text).toBe(newer.json.lineText);
  const older = await api('POST', path, { ...start, side: 'old' });
  expect(older.status, older.text).toBe(201);
  expect(older.json.lineText).toBe('第一段\n旧冷却\n收尾');
  expect((await api('POST', path, { ...start, endLine: original.length })).status).toBe(409);
  const selected = await new DiffComments(s).listSelected(id, [older.json.id, newer.json.id]);
  expect(selected.map(c => c.id)).toEqual([older.json.id, newer.json.id]);
  expect(formatDiffFeedbackPrompt([selected[0]!])).toContain('第一段\n旧冷却\n收尾');
  expect(formatDiffFeedbackPrompt([{ ...selected[0]!, outdated: true }])).not.toContain('旧冷却');
  await expect(new DiffComments(s).listSelected(root, [newer.json.id])).rejects.toThrow('不存在');
  const sent = await api('POST', path + '/send', { commentIds: [newer.json.id] });
  expect(sent.status).toBe(202);
  const msg = s.events.read({ taskId: id, after: 0, limit: 100 }).find(e => e.type === 'message.user' && e.data.text.includes('核对这一段'));
  expect(msg?.type === 'message.user' && msg.data.text).toContain('新文件第 1 至 3 行');
  expect(JSON.stringify(msg)).not.toContain(secret);
  await s.tasks.idle();
  current[1] = '复核中的另一版本';
  writeFileSync(join(work, name), current.join('\n') + '\n');
  await s.workspaces.snapshot(id, '只改中间行');
  expect((await api('POST', path, start)).status).toBe(409);
  const stale = (await api('GET', path)).json.items;
  expect(stale).toHaveLength(2);
  expect(stale.every((c: DiffComment) => c.outdated && c.endLine === 3 && c.lineText.includes('已隐藏'))).toBe(true);
  expect(JSON.stringify(stale)).not.toContain('旧冷却');
});

it('长区间先完整打码再截取摘录，保留普通算式并提示截断', async () => {
  const s = gw.gw.services, { id, work, path, anchor } = await feedbackFixture();
  const secret = '离线专用长区间样例';
  await s.secrets.save(secret);
  const lines = ['speed = 12', '=6 / 2', '甲'.repeat(3965) + secret + '🧭'.repeat(70)];
  writeFileSync(join(work, anchor.filePath), lines.join('\n') + '\n');
  await s.workspaces.snapshot(id, '长摘录');
  const patch = await api('GET', '/tasks/' + id + '/changes/file?path=speed.txt');
  const result = await api('POST', path, { ...anchor, endLine: 3, patchHash: patch.json.patchHash });
  expect(result.status, result.text).toBe(201);
  const excerpt = result.json.lineText;
  expect(excerpt.length).toBeLessThanOrEqual(4000);
  expect(excerpt).toContain('=6 / 2');
  expect(excerpt).not.toContain(secret.slice(0, 5));
  expect(excerpt).toContain('***');
  expect(excerpt).toMatch(/…（摘录已截断）$/);
  expect(excerpt.isWellFormed()).toBe(true);
});
