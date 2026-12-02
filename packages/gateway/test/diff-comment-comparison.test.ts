import { renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { DiffCommentComparison } from '@aic/protocol';
import { MemorySecretStore } from '../src/secrets';
import { makeProject, startGw, type TestGw } from './helpers';

let gw: TestGw | undefined;
afterEach(async () => { vi.restoreAllMocks(); await gw?.stop(); gw = undefined; });

async function setup(name = '跳跃.cs', base = '重力\n起跳 10\n落地\n') {
  const t = gw = await startGw({ secretStore: new MemorySecretStore() });
  const token = await t.pair(), project = await makeProject(t, token), s = t.gw.services;
  writeFileSync(join(project.path, name), base);
  const task = await t.api('POST', '/tasks', {token, body:{projectId:project.id,agent:'fake',permission:'readonly',deferPrompt:true,prompt:'核对手感'}});
  expect(task.status).toBe(201);
  const id = task.json.id, dir = task.json.workspace.path, root = '/tasks/' + id;
  const api = (method: string, suffix: string, body?: object) => t.api(method, root + suffix, { token, body });
  const save = async (content: string | Buffer) => {
    writeFileSync(join(dir, name), content);
    await s.workspaces.snapshot(id, '复核改动');
  };
  const comment = async () => {
    const patch = await api('GET', '/changes/file?path=' + encodeURIComponent(name));
    const result = await api('POST','/diff-comments',{filePath:name,side:'new',newLine:1,oldLine:1,lineKind:'context',endLine:3,
      lineText:'重力',patchHash:patch.json.patchHash,body:'请给这段跳跃做复核'});
    expect(result.status, result.text).toBe(201);
    return { id:result.json.id, get:() => api('GET','/diff-comments/' + result.json.id + '/comparison') };
  };
  return { t, id, dir, name, save, comment, s, api, token };
}

it('同一普通文件修订后按需对照旧引文与当前行，普通列表与显式回传仍隐藏过期旧文', async () => {
  const f = await setup();
  await f.save('重力\n起跳 12\n落地\n');
  const note = await f.comment();
  const fresh = await note.get();
  expect(fresh.status).toBe(200);
  expect(DiffCommentComparison.parse(fresh.json)).toMatchObject({original:'重力\n起跳 12\n落地',current:'重力\n起跳 12\n落地',outdated:false,reason:null});
  await f.save('重力\n起跳 15\n落地\n');
  const updated = await note.get();
  expect(DiffCommentComparison.parse(updated.json)).toMatchObject({original:'重力\n起跳 12\n落地',current:'重力\n起跳 15\n落地',outdated:true,reason:null});
  const list = await f.api('GET','/diff-comments');
  expect(list.text).not.toContain('起跳 12');
  expect((await f.api('POST','/diff-comments/send',{commentIds:[note.id],includeOutdated:true})).status).toBe(202);
  const msg = f.s.events.read({taskId:f.id,after:0,limit:100}).find(e => e.type === 'message.user' && e.data.text.includes('请给这段跳跃做复核'));
  expect(msg).toBeDefined();
  expect(JSON.stringify(msg)).not.toContain('起跳 12');
  await f.s.tasks.idle();
  expect((await f.t.api('GET','/tasks/' + f.id + '/diff-comments/' + note.id + '/comparison')).status).toBe(401);
});

it('旧库、凭据新增、文件不再可比、缺失或任务结束均不会释放旧摘录', async () => {
  const f = await setup();
  await f.save('重力\n起跳样例十二\n落地\n');
  const note = await f.comment();
  await f.save('重力\n起跳样例十五\n落地\n');
  f.s.db.run('UPDATE diff_comments SET excerpt_verified=0 WHERE id=?',note.id);
  const legacy = await note.get();
  expect(legacy.json.original).toBeNull();
  expect(legacy.text).not.toContain('起跳样例十二');
  f.s.db.run('UPDATE diff_comments SET excerpt_verified=1 WHERE id=?',note.id);
  const secret = await f.s.secrets.save('起跳样例十二');
  const confidential = await note.get();
  expect(confidential.json.original).toBeNull();
  expect(confidential.text).not.toContain('起跳样例十二');
  f.s.secrets.delete(secret.id);
  // 引入敏感标记后，即使所选区间仍然存在也不再具备对照资格。
  await f.save('重力\n起跳样例十五\n落地\n' + Array(15).fill('普通说明').join('\n') + '\ntoken=离线占位\n');
  expect((await note.get()).json.original).toBeNull();
  await f.save('重力\n' + '经过修改的跳跃'.repeat(800) + '\n落地\n');
  expect((await note.get()).json.original).toBeNull();
  await f.save('简化为一行\n');
  expect((await note.get()).json.original).toBeNull();
  await f.save(Buffer.from([1,0,2]));
  expect((await note.get()).json.original).toBeNull();
  renameSync(join(f.dir,f.name), join(f.dir,'已改名.cs'));
  await f.s.workspaces.snapshot(f.id,'改名');
  expect((await note.get()).json.original).toBeNull();
  unlinkSync(join(f.dir,'已改名.cs'));
  await f.s.workspaces.snapshot(f.id,'删除');
  expect((await note.get()).json.original).toBeNull();
  await f.save('重力\n另一个文件\n落地\n');
  expect((await note.get()).json.original).toBeNull();
  f.s.db.run("UPDATE tasks SET status='discarded' WHERE id=?",f.id);
  expect((await note.get()).json.original).toBeNull();
});

it.each([
  { title: '未进入补丁的敏感行', name: '跳跃.cs', tail: '\n' + '普通说明\n'.repeat(12) + 'token=合成样例\n', line: '起跳样例' },
  { title: '公开配表', name: '跳跃.csv', tail: '', line: '起跳样例' },
  { title: '超过保存上限的区间', name: '跳跃.txt', tail: '', line: '较长的样例'.repeat(900) },
  { title: '含已有打码标记的来源', name: '跳跃.txt', tail: '\n***\n', line: '起跳样例' },
])('$title 不取得跨版本原文资格', async ({ name, tail, line }) => {
  const f = await setup(name, '重力\n起跳 10\n落地\n' + tail);
  await f.save('重力\n' + line + '\n落地\n' + tail);
  const patch = await f.api('GET', '/changes/file?path=' + encodeURIComponent(name));
  expect(patch.json.patch).not.toContain('token=合成样例');
  const note = await f.comment();
  expect(f.s.db.get<{excerpt_verified:number}>('SELECT excerpt_verified FROM diff_comments WHERE id=?',note.id)?.excerpt_verified).toBe(0);
  await f.save('重力\n起跳调整后\n落地\n' + tail);
  expect((await note.get()).json.original).toBeNull();
});
