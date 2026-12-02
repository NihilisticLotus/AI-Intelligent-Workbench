import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { DiffComment, ReviewSummaryPreview } from '@aic/protocol';
import { MemorySecretStore } from '../src/secrets';
import { makeProject, startGw, type TestGw } from './helpers';

let gw: TestGw;
afterEach(async () => { vi.restoreAllMocks(); await gw?.stop(); });

async function setup() {
  gw = await startGw({ secretStore: new MemorySecretStore() });
  const token = await gw.pair(), project = await makeProject(gw, token), s = gw.gw.services;
  const createTask = () => gw.api('POST', '/tasks', { token, body: { projectId: project.id, agent:'fake', prompt:'审阅测试', deferPrompt:true } });
  const task = (await createTask()).json, id: string = task.id;
  const filename = '跳跃.txt', url = '/tasks/' + id + '/diff-comments';
  writeFileSync(path.join(task.workspace.path, filename),'只在文件里的示例行\n另一行\n');
  await s.workspaces.snapshot(id, '配表审阅');
  const add = async (body: string, line: number) => {
    const r = await gw.api('POST', url, { token, body: { filePath:filename, side:'new', newLine:line, oldLine:null, lineKind:'add', body } });
    expect(r.status).toBe(201);
    return DiffComment.parse(r.json);
  };
  const preview = (items: Array<{ id: string; updatedAt: number }>) =>
    gw.api('POST', url + '/preview', { token, body:{ items:items.map(c => ({ id:c.id, updatedAt:c.updatedAt })) } });
  return { id, url, token, s, createTask, add, preview };
}

it('只导出指定任务的选定意见；不复制源码，正文先脱敏，预览不改变任务与意见', async () => {
  const { id, token, s, url, add, createTask, preview } = await setup();
  const sample = '仅供离线导出的样例', session = '轮内临时样例';
  await s.secrets.save(sample);
  vi.spyOn(s.tasks, 'sessionSecrets').mockReturnValue([session]);
  const first = await add('复核比例 ' + sample + '\n' + session + '\n保存于 C:/sample/scene',1);
  const second = await add('只选这次对照',2);
  const unselected = await add('其余意见不应被复制',2);
  const result = await preview([second, first]);
  expect(result.status).toBe(200);
  const { text } = ReviewSummaryPreview.parse(result.json);
  expect(text).toContain('跳跃.txt');
  expect(text.indexOf(second.body)).toBeLessThan(text.indexOf('复核比例'));
  expect(text).toContain('***');
  expect(text).toContain('已隐藏路径');
  for (const value of [sample,session,'C:/sample','只在文件里的示例行',unselected.body]) expect(text).not.toContain(value);
  expect(s.tasks.get(id).status).toBe('draft');
  expect(s.db.get<{status:string}>('SELECT status FROM diff_comments WHERE id=?', first.id)?.status).toBe('draft');
  expect((await gw.api('POST',url + '/preview',{body:{ items:[{id:first.id,updatedAt:first.updatedAt}] }})).status).toBe(401);
  const other = (await createTask()).json.id;
  expect((await gw.api('POST','/tasks/' + other + '/diff-comments/preview',{token,body:{items:[{id:first.id,updatedAt:first.updatedAt}]}})).status).toBe(404);
  expect((await preview([first,first])).status).toBe(400);
});

it('生成过程中被编辑的旧版本不能复制，超出字节预算可减选后重新预览', async () => {
  const { s, id, add, preview } = await setup();
  const original = await add('从其他页面修改的正文',1);
  const read = s.secrets.forRedaction.bind(s.secrets);
  const spy = vi.spyOn(s.secrets,'forRedaction').mockImplementation(async text => {
    if (text.includes(original.body)) s.db.run('UPDATE diff_comments SET body=?,updated_at=updated_at+1 WHERE id=?','已换稿',original.id);
    return read(text);
  });
  expect((await preview([original])).status).toBe(409);
  spy.mockRestore();
  expect((await preview([original])).status).toBe(409);
  const many = Array.from({ length:6 }, (_,i) => ({ id:'summary-fixture-' + i, updatedAt:1 }));
  for (const item of many) s.db.run(`INSERT INTO diff_comments
    (id,task_id,file_path,side,new_line,line_kind,line_text,patch_hash,body,status,created_at,updated_at)
    VALUES(?,?,'旧文件.txt','new',1,'add','不公开原行','旧版本',?,'draft',1,1)`, item.id,id,'文'.repeat(4000));
  const large = await preview(many);
  expect(large.status).toBe(400);
  expect(large.text).toContain('减少');
  const one = await preview(many.slice(0,1));
  expect(one.status).toBe(200);
  expect(one.json.text).toContain('位置需复核');
  expect(one.json.text).not.toContain('不公开原行');
});

it('复制摘要前遮住反引号和中文引号中的绝对路径，并保留后续意见', async () => {
  const { add, preview } = await setup();
  const comment = await add('比较 `/样例/音乐 示范.wav` 和 “/样例/关卡，初版.asset” 的版本。\n参照 `Assets/说明.md`。', 1);
  const result = await preview([comment]);
  expect(result.status).toBe(200);
  const { text } = ReviewSummaryPreview.parse(result.json);
  expect(text).toContain('比较 `（已隐藏路径）` 和 “（已隐藏路径）” 的版本。\n参照 `Assets/说明.md`。');
  expect(text).not.toContain('/样例/');
});

it('读取期间登记为凭据的意见不能进入摘要，刷新后可读脱敏结果', async () => {
  const { add, preview, s } = await setup();
  const sample = '后来登记的示例';
  const item = await add('核对' + sample, 1);
  const read = s.secrets.forRedaction.bind(s.secrets);
  let changed = false;
  const spy = vi.spyOn(s.secrets, 'forRedaction').mockImplementation(async content => {
    const saved = await read(content);
    if (!changed && content.includes(item.body)) {
      changed = true;
      await s.secrets.save(sample);
    }
    return saved;
  });
  const stale = await preview([item]);
  expect(stale.status).toBe(409);
  expect(stale.text).not.toContain(sample);
  spy.mockRestore();
  const fresh = await preview([item]);
  expect(fresh.status).toBe(200);
  expect(fresh.json.text).not.toContain(sample);
});
