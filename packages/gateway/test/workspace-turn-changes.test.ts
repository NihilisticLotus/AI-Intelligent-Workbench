import { readdir, writeFile, readFile, mkdtemp, truncate } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemorySecretStore } from '../src/secrets';
import { makeProject, startGw, testGate, type TestGw } from './helpers';

let gateway:TestGw|undefined;
afterEach(async () => { await gateway?.stop(); gateway = undefined; });

async function setup(kind:'copy'|'worktree') {
  const gw = gateway = await startGw({secretStore:new MemorySecretStore()});
  const {tasks,workspaces,agents,db} = gw.gw.services;
  const project = await makeProject(gw,await gw.pair());
  await writeFile(path.join(project.path,'速度.txt'),'4\n');
  await writeFile(path.join(project.path,'音量.txt'),'5\n');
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
