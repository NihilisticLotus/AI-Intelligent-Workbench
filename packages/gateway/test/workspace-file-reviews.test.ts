import { restoreV36 } from './fixtures/schema-v31';
import { renameSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceFileReviews } from '@aic/protocol';
import { openDb, SCHEMA_VERSION } from '../src/db';
import { MemorySecretStore } from '../src/secrets';
import { makeProject, WsClient, type TestGw } from './helpers';
import { LAN_ALIAS, LAN_SELECTION, startLanGateway } from './fixtures/lan-gateway';

let gateway: TestGw | undefined;
afterEach(async () => { await gateway?.stop(); gateway = undefined; });

async function setup(kind: 'worktree' | 'copy' = 'worktree') {
  const t = gateway = await startLanGateway({ secretStore: new MemorySecretStore() });
  const token = await t.pair(), project = await makeProject(t, token);
  const name = '角色.txt';
  writeFileSync(path.join(project.path, name), '角色甲\n' + '初始技能\n'.repeat(8));
  const manager = t.gw.services.workspaces;
  if (kind === 'worktree') {
    for (const args of [['init','-b','main'],['add','--all'],['commit','-m','起始版本']]) await manager.git.checked(args, { cwd:project.path });
  }
  const create = () => t.api('POST','/tasks',{ token, body:{ projectId:project.id, prompt:'核对角色', agent:'fake', deferPrompt:true } });
  const task = await create();
  expect(task.status).toBe(201);
  const { id, workspace } = task.json;
  const changes = '/tasks/' + id + '/changes', reviews = changes + '/reviews';
  const write = (file: string, value: string) => writeFileSync(path.join(workspace.path, file), value);
  const update = (value: string) => write(name, value + '\n' + '初始技能\n'.repeat(8));
  const diff = async (file = name) => (await t.api('GET', changes + '/file?path=' + encodeURIComponent(file), { token })).json;
  const mark = (hash: string, reviewed = true, file = name) => t.api('PUT', reviews, { token, body:{ path:file, patchHash:hash, reviewed } });
  const list = async () => WorkspaceFileReviews.parse((await t.api('GET',reviews,{token})).json).items;
  return { t, token, name, manager, create, id, root: workspace.path as string, reviews, write, update, diff, mark, list };
}

it.each(['worktree','copy'] as const)('已阅只对应任务内相对路径的同一公开补丁，副本类型 %s', async kind => {
  const f = await setup(kind);
  const snapshot = () => kind === 'copy' ? f.manager.snapshot(f.id,'演示快照') : Promise.resolve();
  const edits = vi.spyOn(f.manager.git,'checked');
  expect(await f.list()).toEqual([]);
  expect(edits).not.toHaveBeenCalled();
  f.update('角色乙'); await snapshot();
  const first = (await f.diff()).patchHash;
  expect((await f.mark(first)).json).toEqual({ path:f.name, patchHash:first, state:'reviewed' });
  expect((await f.mark(first)).status).toBe(200);
  f.write('其他.txt','本次额外改动\n'); await snapshot();
  expect(await f.list()).toEqual([{ path:f.name, patchHash:first, state:'reviewed' }]);
  f.update('角色丙');
  if (kind === 'copy') expect(await f.list()).toEqual([{ path:f.name, patchHash:first, state:'reviewed' }]);
  await snapshot();
  expect((await f.mark(first)).status).toBe(409);
  expect(await f.list()).toEqual([{ path:f.name, patchHash:first, state:'outdated' }]);
  const second = (await f.diff()).patchHash;
  expect((await f.mark(second)).status).toBe(200);
  f.update('角色乙'); await snapshot();
  expect((await f.mark(first,false)).status).toBe(409);
  expect(await f.list()).toEqual([{ path:f.name, patchHash:second, state:'outdated' }]);
  f.update('角色丙'); await snapshot();
  expect(await f.list()).toEqual([{ path:f.name, patchHash:second, state:'reviewed' }]);
  expect((await f.mark(second,false)).json.state).toBe('unreviewed');
  expect(await f.list()).toEqual([]);
});

it('改名、敏感范围变化和任务切换不继承标记；账本无文件名和正文', async () => {
  const f = await setup();
  f.update('角色乙');
  const first = (await f.diff()).patchHash;
  await f.mark(first);
  const other = await f.create();
  writeFileSync(path.join(other.json.workspace.path,f.name), '角色乙\n' + '初始技能\n'.repeat(8));
  expect((await f.t.api('GET','/tasks/' + other.json.id + '/changes/reviews',{token:f.token})).json).toEqual({ items:[] });
  const renamed = '新角色.txt';
  renameSync(path.join(f.root,f.name),path.join(f.root,renamed));
  expect((await f.mark(first)).status).toBe(409);
  expect(await f.list()).toEqual([{ path:renamed, patchHash:first, state:'outdated' }]);
  const current = (await f.diff(renamed)).patchHash;
  expect((await f.mark(first,true,renamed)).status).toBe(409);
  expect((await f.mark(current,true,renamed)).status).toBe(200);
  await f.t.gw.services.secrets.save('新角色');
  expect(await f.list()).toEqual([]);
  expect((await f.mark(current,true,renamed)).status).toBe(403);
  const records = f.t.gw.services.db.all('SELECT * FROM workspace_file_reviews WHERE task_id=?',f.id);
  expect(records).toHaveLength(2);
  for (const row of records) expect(row).toEqual({ task_id:f.id, path_hash:expect.stringMatching(/^[a-f0-9]{64}$/), patch_hash:expect.stringMatching(/^[a-f0-9]{64}$/) });

  f.write('发行.csv','名称,token\n样本,离线字段\n');
  expect((await f.diff('发行.csv')).patch).toBeNull();
  expect((await f.mark(first,true,'发行.csv')).status).toBe(409);
  f.write('.env.local','LEVEL=demo\n');
  const config = await f.diff('.env.local');
  expect(config.reviewBlockedReason).toContain('受保护');
  expect((await f.mark(config.patchHash,true,'.env.local')).status).toBe(403);
});

it('已配对设备读写审阅，来源和任务终态约束生效', async () => {
  const f = await setup();
  f.update('角色乙');
  const patchHash = (await f.diff()).patchHash, body = { path:f.name, patchHash, reviewed:true };
  for (const method of ['GET','PUT']) {
    expect((await f.t.api(method,f.reviews,{body})).status).toBe(401);
    expect((await f.t.api(method,f.reviews,{token:f.token,body,headers:{origin:'https://outside.invalid'}})).status).toBe(403);
    expect((await f.t.api(method,f.reviews,{token:f.token,body,headers:{host:'outside.invalid'}})).status).toBe(403);
  }
  expect((await f.mark('长度不正确')).status).toBe(400);
  expect((await f.mark(patchHash,true,'../角色.txt')).status).toBe(400);
  expect((await f.t.api('PUT','/access/lan',{token:f.token,body:LAN_SELECTION})).status).toBe(200);
  const desktop = await WsClient.connect(f.t.port,f.token);
  try {
    await desktop.call({ op:'subscribe', data:{ lastSeq: f.t.gw.services.events.lastSeq() } });
    const code = await f.t.api('POST','/pairing/local-code',{token:f.token});
    const request = await f.t.api('POST','/pairing/complete',{loopback:LAN_ALIAS, body:{code:code.json.code,deviceName:'审阅手机'}});
    expect(request.status).toBe(202);
    const grant = '/pairing/requests/' + request.json.id;
    expect((await f.t.api('POST',grant + '/decision',{token:f.token,body:{allow:true}})).status).toBe(200);
    const phone = await f.t.api('GET',grant,{loopback:LAN_ALIAS});
    expect(phone.json.device.source).toBe('lan');
    const cookie = String(phone.headers['set-cookie']).split(';')[0]!;
    expect((await f.t.api('PUT',f.reviews,{loopback:LAN_ALIAS,cookie,key:phone.json.key,body})).status).toBe(200);
  } finally { await desktop.close(); }
  expect(await f.list()).toEqual([{ path:f.name,patchHash,state:'reviewed' }]);
  f.t.gw.services.db.run("UPDATE tasks SET status='merged' WHERE id=?",f.id);
  expect(await f.list()).toEqual([]);
  expect((await f.mark(patchHash,false)).status).toBe(409);
});

it('多文件读取途中会话凭据轮换时整批重试，刷新后只返回仍可展示的名称', async () => {
  const f = await setup(), safeName = '音效.txt';
  f.update('角色乙'); f.write(safeName, '音效乙\n');
  for (const name of [f.name,safeName]) expect((await f.mark((await f.diff(name)).patchHash,true,name)).status).toBe(200);
  const keys: string[] = [];
  vi.spyOn(f.t.gw.services.tasks,'sessionSecrets').mockImplementation(() => keys);
  const secrets = f.t.gw.services.secrets, original = secrets.forRedaction.bind(secrets);
  const rotating = vi.spyOn(secrets,'forRedaction').mockImplementation(async text => {
    if (text.includes(safeName) && text.includes('diff --git')) keys.push('角色');
    return original(text);
  });
  const interrupted = await f.t.api('GET',f.reviews,{token:f.token});
  expect(interrupted.status).toBe(409);
  expect(interrupted.text).not.toContain(f.name);
  rotating.mockRestore();
  expect((await f.list()).map(item => item.path)).toEqual([safeName]);
});

it('v35 单行批注升级后保持原值，重开保留已阅指纹并随任务删除', async () => {
  const f = await setup(), file = path.join(f.t.dataDir,'v35-review.db');
  openDb(file).close();
  const old = new DatabaseSync(file);
  try {
    old.exec(restoreV36 + 'DROP TABLE workspace_file_reviews; ALTER TABLE diff_comments DROP COLUMN end_line; ALTER TABLE diff_comments DROP COLUMN excerpt_verified; PRAGMA user_version=35;');
    old.exec("INSERT INTO tasks(id, project_id, title, prompt, status, permission_level, agent, last_activity_at, created_at, updated_at) VALUES('old','p','旧任务','原内容','review','ask','fake',1,1,1)");
    old.exec("INSERT INTO diff_comments(id,task_id,file_path,side,new_line,line_kind,line_text,patch_hash,body,created_at,updated_at) VALUES('c','old','音效.txt','new',2,'add','音量','旧版','复核',1,1)");
  } finally { old.close(); }
  const migrated = openDb(file);
  try {
    expect(migrated.get('PRAGMA user_version')).toEqual({user_version:SCHEMA_VERSION});
    expect(migrated.get("SELECT new_line,end_line,excerpt_verified,body FROM diff_comments WHERE id='c'")).toEqual({new_line:2,end_line:null,excerpt_verified:0,body:'复核'});
    expect(() => migrated.run("UPDATE diff_comments SET end_line=1 WHERE id='c'")).toThrow();
    migrated.run('INSERT INTO workspace_file_reviews(task_id,path_hash,patch_hash) VALUES(?,?,?)','old','a'.repeat(64),'b'.repeat(64));
  } finally { migrated.close(); }
  const reopened = openDb(file);
  try {
    expect(reopened.get('SELECT patch_hash FROM workspace_file_reviews')?.patch_hash).toBe('b'.repeat(64));
    reopened.run("DELETE FROM tasks WHERE id='old'");
    expect(reopened.all('SELECT * FROM workspace_file_reviews')).toEqual([]);
  } finally { reopened.close(); }
});
