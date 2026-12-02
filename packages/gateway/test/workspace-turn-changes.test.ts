import { readdir, writeFile, readFile, mkdtemp, truncate, utimes, open, unlink, mkdir, rmdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemorySecretStore } from '../src/secrets';
import { makeProject, startGw, testGate, type TestGw } from './helpers';

let gateway:TestGw|undefined;
afterEach(async () => { await gateway?.stop(); gateway = undefined; });

async function setup(kind:'copy'|'worktree', seed?: (root: string) => Promise<void>) {
  const gw = gateway = await startGw({secretStore:new MemorySecretStore()});
  const {tasks,workspaces,agents,db} = gw.gw.services;
  const project = await makeProject(gw,await gw.pair());
  await writeFile(path.join(project.path,'速度.txt'),'4\n');
  await writeFile(path.join(project.path,'音量.txt'),'5\n');
  await seed?.(project.path);
  const source = {cwd:project.path};
  if (kind === 'worktree') {
    await workspaces.git.checked(['init','-b','main'],source);
    await workspaces.git.checked(['add','.'],source);
    await workspaces.git.checked(['commit','-m','创建离线项目'],source);
  }
  const task = await tasks.create({projectId:project.id,agent:'fake',permission:'workspace',prompt:'',deferPrompt:true});
  expect(task.workspace?.kind).toBe(kind);
  const adapter = agents.get('fake')!, spawn = adapter.spawn.bind(adapter);
  let action: (cwd:string) => Promise<void> = async () => {};
  let stopReason:'error'|'cancelled'|'end_turn' = 'end_turn';
  vi.spyOn(adapter,'spawn').mockImplementation(async options => {
    const connection = await spawn(options);
    connection.prompt = async () => { await action(options.cwd); return {stopReason}; };
    return connection;
  });
  async function turn(edit:(cwd:string) => Promise<void>, ends:typeof stopReason = 'end_turn') {
    action = edit;
    stopReason = ends;
    const receipt = await tasks.prompt(task.id,'进行离线配表核对');
    await tasks.idle();
    return receipt.messageId;
  }
  return {gw,project,task,tasks,workspaces,db,turn};
}

describe('按最近正常完成轮核对工作副本',{timeout:90000},() => {
  it.each(['worktree','copy'] as const)('%s 两轮编辑分别归属，取消和失败保留上次结果，空轮不沿用旧文件',async kind => {
    const {gw,task,project,tasks,workspaces,db,turn} = await setup(kind);
    const latest = () => tasks.latestTurnChanges(task.id);
    expect(latest()).toMatchObject({status:'unavailable',messageId:null});
    const first = await turn(cwd => writeFile(path.join(cwd,'速度.txt'),'8\n'));
    expect(latest()).toMatchObject({status:'ready',messageId:first,totalFiles:1,files:[{path:'速度.txt',status:'M'}]});
    const second = await turn(cwd => writeFile(path.join(cwd,'音量.txt'),'9\n'));
    const expected = latest();
    expect(expected).toMatchObject({status:'ready',messageId:second,totalFiles:1,added:1,removed:1,
      truncated:false,files:[{path:'音量.txt',status:'M'}]});
    expect((await workspaces.diff(task.id)).files.map(f => f.path).sort()).toEqual(['速度.txt','音量.txt'].sort());
    expect(await readFile(path.join(project.path,'音量.txt'),'utf8')).toBe('5\n');
    if (kind === 'worktree') {
      const opts = {cwd:task.workspace!.path!};
      expect((await workspaces.git.checked(['diff','--cached','--name-only'],opts)).toString()).toBe('');
      const oid = (await workspaces.git.checked(['hash-object','--stdin'],{...opts,input:'9\n'})).toString().trim();
      expect((await workspaces.git.run(['cat-file','-e',oid],opts)).code).not.toBe(0);
      expect((await readdir(gw.dataDir)).some(f => f.startsWith('turn-comparison-'))).toBe(false);
    }
    await turn(async () => {},'error');
    expect(latest()).toEqual(expected);
    await turn(async () => {},'cancelled');
    expect(latest()).toEqual(expected);
    const empty = await turn(async () => {});
    expect(latest()).toMatchObject({status:'ready',messageId:empty,totalFiles:0,files:[],added:0,removed:0});
    expect(db.all('SELECT task_id FROM workspace_latest_turn')).toEqual([{task_id:task.id}]);
  });

  it('缺少本轮起点时显示新轮的不可用原因，且不阻断任务',async () => {
    const {tasks,workspaces,task,turn} = await setup('copy');
    await turn(cwd => writeFile(path.join(cwd,'速度.txt'),'6\n'));
    vi.spyOn(workspaces,'beginTurnComparison').mockRejectedValueOnce(new Error('临时对象不可用'));
    const messageId = await turn(cwd => writeFile(path.join(cwd,'音量.txt'),'7\n'));
    expect(tasks.latestTurnChanges(task.id)).toMatchObject({status:'unavailable',messageId,reason:expect.stringContaining('可核对')});
    expect(tasks.get(task.id).status).toBe('review');
    expect(() => tasks.latestTurnChanges('不存在的任务')).toThrow();
  });

  it('计算摘要期间停止，已发布的上一轮保留，任务最终暂停',async () => {
    const {tasks,workspaces,task,turn} = await setup('copy');
    await turn(cwd => writeFile(path.join(cwd,'速度.txt'),'6\n'));
    const previous = tasks.latestTurnChanges(task.id);
    const started = testGate(), resume = testGate();
    vi.spyOn(workspaces,'beginTurnComparison').mockResolvedValueOnce({
      finish:async () => { started.open(); await resume.wait; return []; }, close:async () => {},
    });
    const ended = turn(async () => {});
    await started.wait;
    try { expect(tasks.latestTurnChanges(task.id)).toEqual(previous); await tasks.cancel(task.id); }
    finally { resume.open(); }
    await ended;
    expect(tasks.get(task.id).status).toBe('paused');
    expect(tasks.latestTurnChanges(task.id)).toEqual(previous);
  });

  it('大型游戏资源在额外读取内容前触发本轮体积上限',async () => {
    const {task,workspaces} = await setup('worktree');
    const asset = path.join(task.workspace!.path!,'大型场景.asset');
    await writeFile(asset,'');
    await truncate(asset,64*1024*1024+1);
    await expect(workspaces.beginTurnComparison(task.id)).rejects.toMatchObject({code:'workspace.turn_limit'});
  });

  it('导入器保留大小和修改时间覆盖大型资产时，最近轮与累计版本都能观察到变化',async () => {
    const {task,workspaces,tasks,turn} = await setup('worktree');
    const name = '手感资源.bin', asset = path.join(task.workspace!.path!, name);
    const originalDate = new Date('2020-01-01T00:00:00Z');
    await writeFile(asset, '');
    await truncate(asset, 51 * 1024 * 1024);
    await utimes(asset, originalDate, originalDate);
    const before = await workspaces.diff(task.id);
    await turn(async () => {
      const handle = await open(asset, 'r+');
      try { await handle.write(Buffer.from('B'), 0, 1, 0); } finally { await handle.close(); }
      await utimes(asset, originalDate, originalDate);
    });
    expect(tasks.latestTurnChanges(task.id)).toMatchObject({status:'ready', totalFiles:1, files:[{path:name,status:'M',tooLarge:true}]});
    expect((await workspaces.diff(task.id)).revision).not.toBe(before.revision);
  });

  it('工作树中把已跟踪文件换成同名目录再换回文件，两个方向均能逐项审阅',async () => {
    const {tasks,workspaces,task,turn} = await setup('worktree');
    const name = '速度.txt', child = name + '/新版.csv';
    await turn(async cwd => {
      await unlink(path.join(cwd,name));
      await mkdir(path.join(cwd,name));
      await writeFile(path.join(cwd,child),'数值\n8\n');
    });
    const added = expect.objectContaining({path:child,status:'A'}), removed = expect.objectContaining({path:name,status:'D'});
    expect(tasks.latestTurnChanges(task.id)).toMatchObject({status:'ready',totalFiles:2,files:expect.arrayContaining([added,removed])});
    expect((await workspaces.diff(task.id)).files).toEqual(expect.arrayContaining([added,removed]));
    await turn(async cwd => {
      await unlink(path.join(cwd,child));
      await rmdir(path.join(cwd,name));
      await writeFile(path.join(cwd,name),'4\n');
    });
    expect(tasks.latestTurnChanges(task.id)).toMatchObject({status:'ready',totalFiles:2,files:expect.arrayContaining([
      expect.objectContaining({path:child,status:'D'}), expect.objectContaining({path:name,status:'A'}),
    ])});
    expect((await workspaces.diff(task.id)).files).toEqual([]);
  });

  it.each(['文件改目录','目录改文件'] as const)('%s 时打开单文件补丁只显示选中的普通内容', async direction => {
    const name = '索引[12].txt', child = name + '/颜色.csv';
    async function writeDirectory(root: string) {
      await mkdir(path.join(root, name));
      await writeFile(path.join(root, child), '名称,颜色\n山地,金色\n');
    }
    const writeDocument = (root: string) => writeFile(path.join(root, name), '场景索引说明\n');
    const toDirectory = direction === '文件改目录';
    const { task, workspaces } = await setup('worktree', toDirectory ? writeDocument : writeDirectory);
    const root = task.workspace!.path!;
    if (toDirectory) {
      await unlink(path.join(root, name));
      await writeDirectory(root);
    } else {
      await unlink(path.join(root, child));
      await rmdir(path.join(root, name));
      await writeDocument(root);
    }
    const diff = await workspaces.fileDiff(task.id, name);
    expect(diff.patch).toContain((toDirectory ? '-' : '+') + '场景索引说明');
    expect(diff.patch).not.toContain('山地,金色');
    const childDiff = await workspaces.fileDiff(task.id, child);
    expect(childDiff.patch).toContain((toDirectory ? '+' : '-') + '山地,金色');
    expect(childDiff.patch).not.toContain('场景索引说明');
  });

  it.each([true, false])('改名两端互为祖孙时保留两个名字，并排除旁边的配表（移入目录 %s）', async intoDirectory => {
    const name = '布景', nested = name + '/说明[1].txt', sibling = name + '/颜色.csv';
    async function writeDirectory(root: string) {
      await mkdir(path.join(root, name));
      await writeFile(path.join(root, nested), '布景参考稿\n');
      await writeFile(path.join(root, sibling), '名称,颜色\n雪原,白色\n');
    }
    const writeDocument = (root: string) => writeFile(path.join(root, name), '布景参考稿\n');
    const { task, workspaces } = await setup('worktree', intoDirectory ? writeDocument : writeDirectory);
    const root = task.workspace!.path!;
    if (intoDirectory) {
      await unlink(path.join(root, name));
      await writeDirectory(root);
    } else {
      await unlink(path.join(root, nested));
      await unlink(path.join(root, sibling));
      await rmdir(path.join(root, name));
      await writeDocument(root);
    }
    const from = intoDirectory ? name : nested, to = intoDirectory ? nested : name;
    const diff = await workspaces.fileDiff(task.id, to);
    expect(diff.file).toMatchObject({ status:'R', path:to, oldPath:from });
    expect(diff.patch).toContain('rename from ' + from + '\n');
    expect(diff.patch).toContain('rename to ' + to + '\n');
    expect(diff.patch).not.toContain('雪原,白色');
  });

  it('大型资源缩小后与另一份删除文件内容相同，最近轮仍列出两条实际改动',async () => {
    const {task,tasks,turn} = await setup('worktree');
    const asset = path.join(task.workspace!.path!, '场景.txt');
    await writeFile(asset, '');
    await truncate(asset, 51 * 1024 * 1024);
    await turn(async cwd => {
      await unlink(path.join(cwd,'速度.txt'));
      await writeFile(asset,'4\n');
    });
    expect(tasks.latestTurnChanges(task.id)).toMatchObject({status:'ready',totalFiles:2,removed:1,files:expect.arrayContaining([
      expect.objectContaining({path:'场景.txt',status:'M',tooLarge:true}),
      expect.objectContaining({path:'速度.txt',status:'D',removed:1}),
    ])});
    await turn(async cwd => {
      await writeFile(path.join(cwd,'速度.txt'),'4\n');
      await truncate(asset, 51 * 1024 * 1024);
      await rename(path.join(cwd,'音量.txt'), path.join(cwd,'背景音乐.txt'));
    });
    expect(tasks.latestTurnChanges(task.id)).toMatchObject({status:'ready',totalFiles:3,added:1,files:expect.arrayContaining([
      expect.objectContaining({path:'场景.txt',status:'M',tooLarge:true}),
      expect.objectContaining({path:'速度.txt',status:'A',added:1}),
      expect.objectContaining({path:'背景音乐.txt',oldPath:'音量.txt',status:'R'}),
    ])});
  });

  it('只保存脱敏文件名，截断清单仍显示全轮总数与行数',async () => {
    const {tasks,workspaces,task,turn,db,gw} = await setup('copy');
    const sample = 'sk-demonstrationOnly12345';
    const stub = Array.from({length:201},(_,i) => ({path:sample+i+'.txt',status:'A' as const,added:1,removed:0,binary:false,tooLarge:false,beforeSize:0,afterSize:1}));
    vi.spyOn(workspaces,'beginTurnComparison').mockResolvedValueOnce({finish:async () => stub,close:async () => {}});
    await turn(async () => {});
    const summary = tasks.latestTurnChanges(task.id);
    expect(summary).toMatchObject({status:'ready',totalFiles:201,added:201,removed:0,truncated:true});
    expect(summary.status === 'ready' && summary.files).toHaveLength(200);
    expect(db.get<{summary_json:string}>('SELECT summary_json FROM workspace_latest_turn WHERE task_id=?',task.id)!.summary_json).not.toContain(sample);
    await gw.gw.services.secrets.save('q');
    const wide = stub.map((file,i) => ({...file,path:'q'.repeat(195)+i+'.txt'}));
    vi.spyOn(workspaces,'beginTurnComparison').mockResolvedValueOnce({finish:async () => wide,close:async () => {}});
    await turn(async () => {});
    const expanded = tasks.latestTurnChanges(task.id);
    expect(expanded).toMatchObject({status:'ready',totalFiles:201,added:201,truncated:true});
    if (expanded.status !== 'ready') throw new Error('缺少脱敏后的文件元数据');
    expect(expanded.files.length).toBeLessThan(200);
    expect(Buffer.byteLength(JSON.stringify(expanded.files))).toBeLessThanOrEqual(64*1024);
  });

  it('在启动恢复时回收异常退出留下的本轮私有对象',async () => {
    const {gw,workspaces} = await setup('worktree');
    const abandoned = await mkdtemp(path.join(gw.dataDir,'turn-comparison-'));
    await writeFile(path.join(abandoned,'样本'),'临时比较');
    await workspaces.recoverOperations();
    expect(await readdir(gw.dataDir)).not.toContain(path.basename(abandoned));
  });
});
