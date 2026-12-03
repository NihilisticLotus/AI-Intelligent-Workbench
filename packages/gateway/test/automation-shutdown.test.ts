import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { makeProject, startGw, testGate } from './helpers';
import * as folderWatch from '../src/automation-watch';

it('关闭期间的网页文件试跑不会在数据库释放后继续写回执', async () => {
  const gw = await startGw();
  const entered = testGate(), resume = testGate(), finished = testGate();
  const order: string[] = [];
  let scan: ReturnType<typeof vi.spyOn> | undefined;
  try {
    const token = await gw.pair();
    const project = await makeProject(gw, token);
    mkdirSync(path.join(project.path,'关卡'));
    const body = {projectId:project.id,name:'关卡文件',trigger:{kind:'files',folder:'关卡',extensions:['csv'],debounceSeconds:1},
      action:{kind:'project_report'},triage:'always',keepAwake:false};
    const saved = await gw.api('POST','/automations',{token,body});
    expect(saved.status).toBe(201);
    const {db,automations} = gw.gw.services;
    const originalClose = db.close.bind(db), originalRun = automations.run.bind(automations);
    vi.spyOn(db,'close').mockImplementation(()=>{order.push('关库');originalClose();});
    vi.spyOn(automations,'run').mockImplementation((...args)=>{order.push('写回执');return originalRun(...args);});
    scan = vi.spyOn(folderWatch,'scanAutomationFiles').mockImplementation(async () => {
      entered.open();await resume.wait;finished.open();return '[]';
    });
    const request = gw.api('POST','/automations/'+saved.json.id+'/run',{token,body:{requestId:'slow',revision:1,mode:'preview'}})
      .catch(()=>null);
    await entered.wait;
    await gw.gw.close({deadlineMs:1});
    resume.open();await finished.wait;await request;await new Promise<void>(resolve=>setImmediate(resolve));
    await gw.gw.close();
    expect(order.indexOf('关库')).toBeGreaterThanOrEqual(0);
    expect(order.slice(order.indexOf('关库')+1)).not.toContain('写回执');
  } finally {
    resume.open();scan?.mockRestore();await gw.stop();
  }
},15_000);

it('退出时等待已经受理的 B 批次文件已阅查询再关闭数据库（ISSUE-0246）', async () => {
  const gw = await startGw();
  const entered = testGate(), resume = testGate(), finished = testGate();
  const order: string[] = [];
  let result: Awaited<ReturnType<typeof gw.gw.services.workspaces.listFileReviews>> | undefined;
  try {
    const token = await gw.pair();
    const project = await makeProject(gw, token);
    const task = await gw.gw.services.tasks.create({projectId:project.id,agent:'fake',permission:'readonly',prompt:'关服时核对文件已阅',deferPrompt:true});
    const {db,workspaces} = gw.gw.services;
    const originalClose = db.close.bind(db), originalReviews = workspaces.listFileReviews.bind(workspaces);
    vi.spyOn(db,'close').mockImplementation(() => {order.push('关库');originalClose();});
    vi.spyOn(workspaces,'listFileReviews').mockImplementation(async id => {
      entered.open();await resume.wait;
      order.push('读取已阅');
      try { result = await originalReviews(id);return result; }
      finally { finished.open(); }
    });
    const request = gw.api('GET','/tasks/'+task.id+'/changes/reviews',{token}).catch(() => null);
    await Promise.race([entered.wait, request.then(value => { throw Error('已阅查询提前结束，HTTP ' + value?.status + '：' + value?.json?.message); })]);
    // 即使超过退出期限、HTTP 客户端已经断开，宿主继续存活时原请求仍可完成读取。
    await gw.gw.close({deadlineMs:1});
    resume.open();await finished.wait;await request;await gw.gw.close();
    expect(order).toEqual(['读取已阅','关库']);
    expect(result).toEqual({items:[]});
  } finally { resume.open();await gw.stop(); }
},20_000);
