import { afterEach, expect, it } from 'vitest';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { AttentionSummary, AutomationFolderListing, AutomationRule, AutomationRun, FeatureKey } from '@aic/protocol';
import { makeProject, type TestGw } from './helpers';
import { LAN_ALIAS, LAN_SELECTION, startLanGateway } from './fixtures/lan-gateway';

let gateway: TestGw | undefined;
afterEach(async () => { await gateway?.stop(); gateway = undefined; });

async function setup() {
  const gw = gateway = await startLanGateway();
  const token = await gw.pair('制作电脑');
  const project = await makeProject(gw, token);
  const call = (method:string, url:string, body?:unknown) => gw.api(method,url,{token,body});
  const input = {projectId:project.id,name:'关卡巡检',action:{kind:'project_report'},triage:'always',keepAwake:false,
    trigger:{kind:'interval',minutes:30}};
  return {gw,token,project,call,input};
}

it('设备鉴权覆盖自动化，配对端可读账本，选择文件夹与所有更改须回电脑',async () => {
  const {gw,token,project,call,input} = await setup();
  expect((await call('GET','/hello')).json.features[FeatureKey.PageAutomations]).toBe(true);
  const add = await call('POST','/automations',input);
  expect(add.status).toBe(201);
  const rule = AutomationRule.parse(add.json);
  const remote = await gw.pair('只读设备');
  expect((await call('PUT','/access/lan',LAN_SELECTION)).status).toBe(200);
  const reads = ['/automations?projectId='+project.id, '/automations/'+rule.id+'/runs','/automations/'+rule.id+'/schedule','/attention'];
  for (const url of reads) {
    expect((await gw.api('GET',url)).status).toBe(401);
    expect((await gw.api('GET',url,{token,headers:{origin:'https://invalid.example'}})).status).toBe(403);
    expect((await gw.api('GET',url,{token,headers:{host:'invalid.example'}})).status).toBe(403);
    expect((await gw.api('GET',url,{token:remote,loopback:LAN_ALIAS})).status).toBe(200);
  }
  const simulation = await gw.api('POST','/automations/preview-schedule',{token:remote,loopback:LAN_ALIAS,body:{trigger:input.trigger}});
  expect(simulation.json.times).toHaveLength(3);
  const routes = [['POST','/automations'],['PATCH','/automations/'+rule.id],
    ['POST','/automations/'+rule.id+'/enabled'],['POST','/automations/'+rule.id+'/run'],['POST','/automations/'+rule.id+'/archive'],
    ['POST','/automations/'+rule.id+'/runs/sample/decision'],['POST','/tasks/sample/automation-reminders'],
    ['GET','/projects/'+project.id+'/automation-folders']];
  for (const [method,url] of routes) {
    expect((await gw.api(method!,url!,{token:remote,loopback:LAN_ALIAS,body:method==='GET'?undefined:{}})).status).toBe(403);
  }
});

it('文件夹清单只出现相对目录，回包丢失后同次试跑仍可查到，新的试跑核实目录现状', async () => {
  const {project,call,input} = await setup();
  const folder = path.join(project.path,'配表');
  mkdirSync(folder); mkdirSync(path.join(project.path,'.hidden'));
  writeFileSync(path.join(folder,'战斗.csv'),'名称,速度\n');
  const listed = await call('GET','/projects/'+project.id+'/automation-folders');
  expect(AutomationFolderListing.parse(listed.json)).toMatchObject({folder:'.',items:[{name:'配表',folder:'配表'}]});
  expect(listed.text).not.toContain(project.path);
  const add = await call('POST','/automations',{...input,trigger:{kind:'files',folder:'配表',extensions:['csv'],debounceSeconds:1}});
  const rule = AutomationRule.parse(add.json);
  const url = '/automations/'+rule.id+'/run';
  const request = {revision:rule.revision,mode:'preview',requestId:'initial'};
  const first = AutomationRun.parse((await call('POST',url,request)).json);
  renameSync(folder,path.join(project.path,'已移动'));
  expect((await call('POST',url,request)).json.id).toBe(first.id);
  expect((await call('POST',url,{...request,requestId:'second'})).status).toBe(404);
  expect((await call('POST',url,{...request,mode:'manual'})).status).toBe(409);
  expect((await call('POST','/automations/'+rule.id+'/enabled',{revision:rule.revision,enabled:true})).status).toBe(404);
  expect((await call('GET','/automations/'+rule.id+'/runs')).json.items).toHaveLength(1);
});

it('写动作进待你决定，远端不能批准，修改后旧请求失效，两次确认至多创建一条待审建议', async () => {
  const {gw,call,input} = await setup();
  const task = await call('POST','/tasks',{projectId:input.projectId,agent:'fake',permission:'readonly',prompt:'晨间核对',deferPrompt:true});
  expect(task.status).toBe(201);
  const rule = AutomationRule.parse((await call('POST','/automations',{...input,action:{kind:'memory_digest'}})).json);
  const runPath = '/automations/'+rule.id+'/run';
  const execute = (revision:number,id:string,mode:string) => call('POST',runPath,{revision,requestId:id,mode});
  await execute(rule.revision,'p','preview');
  const run = AutomationRun.parse((await execute(rule.revision,'m','manual')).json);
  expect(run.status).toBe('pending');
  const queue = AttentionSummary.parse((await call('GET','/attention')).json);
  expect(queue.approvalCount).toBe(1);
  expect(queue.items[0]).toMatchObject({kind:'automation',ruleId:rule.id,runId:run.id,projectId:input.projectId});
  const changed = AutomationRule.parse((await call('PATCH','/automations/'+rule.id,{revision:rule.revision,input:{...input,name:'晨间建议',action:{kind:'memory_digest'}}})).json);
  const decision = (id:string,revision:number) => call('POST','/automations/'+rule.id+'/runs/'+id+'/decision',{revision,allow:true});
  const stale = await decision(run.id,rule.revision);
  expect([409,200]).toContain(stale.status);
  if (stale.status===200) expect(stale.json.status).toBe('stale');
  expect((await call('GET','/attention')).json.items).toHaveLength(0);
  await execute(changed.revision,'p2','preview');
  const fresh = AutomationRun.parse((await execute(changed.revision,'m2','manual')).json);
  const responses = await Promise.all([decision(fresh.id,changed.revision),decision(fresh.id,changed.revision)]);
  expect(responses.some(r=>r.status===200 && r.json.status==='succeeded')).toBe(true);
  expect(gw.gw.services.db.all('SELECT id FROM memory_suggestions')).toHaveLength(1);
  expect(gw.gw.services.db.all('SELECT id FROM memory_entries')).toHaveLength(0);
});
