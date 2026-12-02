import { renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { MemorySecretStore } from '../src/secrets';
import { makeProject, startGw, type TestGw } from './helpers';

let gateway: TestGw | undefined;
afterEach(async () => { await gateway?.stop(); gateway = undefined; });

async function fixture() {
  const t = gateway = await startGw({ secretStore: new MemorySecretStore() });
  const token = await t.pair();
  const project = await makeProject(t, token);
  for (const name of ['改列.csv', '删除.tsv', '旧名.csv']) {
    const sep = name.endsWith('.tsv') ? '\t' : ',';
    writeFileSync(path.join(project.path, name), ['名称', 'token'].join(sep) + '\n' + ['夜景', '离线演示值'].join(sep) + '\n');
  }
  writeFileSync(path.join(project.path,'内部样例名.csv'), '参数,值\n音量,2\n');
  const git = t.gw.services.workspaces.git;
  for (const args of [['init','-b','main'], ['add','--all'], ['commit','-m','基准']]) await git.checked(args, { cwd: project.path });
  const created = await t.api('POST','/tasks',{ token, body: { projectId: project.id, prompt: '复核配表', agent: 'fake', deferPrompt: true } });
  expect(created.status).toBe(201);
  const id: string = created.json.id, base = '/tasks/' + id, root: string = created.json.workspace.path;
  const api = (method: string, suffix: string, body?: object) => t.api(method, base + suffix, { token, body });
  const diff = (name: string) => api('GET', '/changes/file?path=' + encodeURIComponent(name));
  return { api, diff, id, root, db: t.gw.services.db };
}

it('新增、删除、去掉敏感列或改扩展名时，两侧配表共同决定文本差异能否公开', async () => {
  const { api, diff, root } = await fixture();
  writeFileSync(path.join(root,'改列.csv'), '名称,颜色\n夜景,蓝\n');
  unlinkSync(path.join(root,'删除.tsv'));
  renameSync(path.join(root,'旧名.csv'),path.join(root,'改名.txt'));
  renameSync(path.join(root,'内部样例名.csv'),path.join(root,'普通新名.csv'));
  await gateway!.gw.services.secrets.save('内部样例名');
  writeFileSync(path.join(root,'发行.csv'), '名称,token\n音效,只供离线核对\n');
  writeFileSync(path.join(root,'普通.csv'), '名称,倍率\n夜景,=2+1\n');
  for (const name of ['改列.csv','删除.tsv','改名.txt','发行.csv']) {
    const res = await diff(name);
    expect(res.status).toBe(200);
    expect(res.json.patch === null, name).toBe(true);
    expect(res.json.hiddenReason).toEqual(expect.any(String));
    expect(res.json.patchHash).toBeUndefined();
  }
  expect((await diff('普通.csv')).json.patch).toContain('=2+1');
  const renamed = await diff('普通新名.csv');
  expect(renamed.json.patch).toBeNull();
  expect(renamed.text).not.toContain('内部样例名');
  expect((await api('GET','/changes/table?path=' + encodeURIComponent('改列.csv'))).json.rows).toContainEqual(['夜景','蓝']);
  const anchor = { filePath: '发行.csv', side: 'new', oldLine: null, newLine: 2, lineKind: 'add', body: '核对音效' };
  expect((await api('POST','/diff-comments',anchor)).status).toBe(400);
  expect((await api('POST','/side-chat',{ file:'发行.csv', quote:'', question:'看一下这个表' })).status).toBe(400);
  expect((await api('POST','/diff-comments',{ ...anchor, filePath:'普通.csv' })).json.lineText).toBe('夜景,=2+1');
});

it('历史批注检索和编辑都保留制作人正文，同时隐藏无法重新核对的配表摘录', async () => {
  const { api, id, root, db } = await fixture();
  writeFileSync(path.join(root,'改列.csv'), '名称,token\n夜景,新的离线演示值\n');
  await gateway!.gw.services.secrets.save('仅供离线历史名');
  db.run(`INSERT INTO diff_comments(id,task_id,file_path,side,new_line,line_kind,line_text,patch_hash,body,status,created_at,updated_at)
    VALUES(?,?,'仅供离线历史名.csv','new',2,'add',?,'旧版本','复核颜色','draft',1,1)`, 'dc_history',id,'夜景,历史样例摘录');
  const list = await api('GET','/diff-comments');
  expect(list.status).toBe(200);
  expect(list.json.items[0]).toMatchObject({ outdated:true, body:'复核颜色' });
  expect(list.text).not.toContain('历史样例摘录');
  expect(list.text).not.toContain('仅供离线历史名');
  const edit = await api('PATCH','/diff-comments/dc_history',{ body:'改为复核灯光' });
  expect(edit.status).toBe(200);
  expect(edit.json.body).toBe('改为复核灯光');
  expect(edit.text).not.toContain('历史样例摘录');
  expect(edit.text).not.toContain('仅供离线历史名');
  expect((await api('POST','/diff-comments/send',{ commentIds:['dc_history'] })).status).toBe(409);
  const sent = await api('POST','/diff-comments/send',{ commentIds:['dc_history'], includeOutdated:true });
  expect(sent.status).toBe(202);
  const feedback = gateway!.gw.services.events.read({ taskId:id, after:0, limit:100 }).find(e => e.type === 'message.user' && e.data.text.includes('改为复核灯光'));
  expect(feedback).toBeDefined();
  expect(JSON.stringify(feedback)).not.toContain('历史样例摘录');
  expect(JSON.stringify(feedback)).not.toContain('仅供离线历史名');
});
