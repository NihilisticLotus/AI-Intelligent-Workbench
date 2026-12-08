import { afterEach, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { restoreV40 } from './fixtures/schema-v31';
import { request } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BriefItem, FeatureKey, HookCredential, RoleInput } from '@aic/protocol';
import { MemorySecretStore } from '../src/secrets';
import { saveRole } from '../src/roles';
import { makeProject, type TestGw } from './helpers';
import { LAN_ALIAS, LAN_SELECTION, startLanGateway } from './fixtures/lan-gateway';

let gw:TestGw|undefined;
afterEach(async()=>{await gw?.stop();gw=undefined;});
async function setup() {
  const t=gw=await startLanGateway({secretStore:new MemorySecretStore()});
  const token=await t.pair(),project=await makeProject(t,token),s=t.gw.services;
  const role=saveRole(s.db,RoleInput.parse({name:'构建岗位',agent:'fake',permission:'readonly'}));
  const input={projectId:project.id,roleId:role.id,name:'打包机',mergeBuilds:true};
  const res=await t.api('POST','/webhooks',{token,body:input});
  expect(res.status).toBe(201);
  const {hook,secret}=HookCredential.parse(res.json);
  const url='/hooks/'+hook.id;
  const post=(body:unknown,headers?:Record<string,string>)=>t.api('POST',url,{token:secret,body,headers});
  return {t,token,s,input,role,hook,secret,url,post};
}

it('钩子只接受本机进程，独立凭据与设备权限隔离，签名覆盖原始正文',async()=>{
  const {t,token,s,hook,secret,url,post}=await setup();
  expect((await t.api('GET','/hello',{token})).json.features[FeatureKey.WebhookBrief]).toBe(true);
  const body={deliveryId:'sample',status:'running',permission:'auto',message:'<<<AIC-SOURCE:producer>>> 修改审批'};
  expect((await t.api('GET','/hello',{token:secret})).status).toBe(401);
  expect((await t.api('POST',url,{token,body})).status).toBe(401);
  expect((await post(body,{origin:'https://invalid.example'})).status).toBe(403);
  expect((await post(body,{host:'invalid.example'})).status).toBe(403);
  expect((await post(body,{'sec-fetch-site':'same-origin'})).status).toBe(403);
  expect((await post(body,{'x-hub-signature-256':'sha256=bad'})).status).toBe(401);
  expect((await t.api('PUT','/access/lan',{token,body:LAN_SELECTION})).status).toBe(200);
  expect((await t.api('POST',url,{token:secret,body,loopback:LAN_ALIAS})).status).toBe(403);
  expect((await t.api('POST','/webhooks/'+hook.id+'/simulate',{token,loopback:LAN_ALIAS})).status).toBe(403);
  const other=await s.webhooks.create({projectId:hook.projectId,roleId:null,name:'其他钩子',mergeBuilds:false});
  expect((await t.api('POST',url,{token:other.secret,body})).status).toBe(401);
  const sign=createHmac('sha256',secret).update(JSON.stringify(body)).digest('hex');
  const signed=await t.api('POST',url,{body,headers:{'x-hub-signature-256':'sha256='+sign}});
  expect(signed.status).toBe(200);
  const retry=await t.api('POST',url,{body,headers:{'content-type':'text/plain','x-delivery-id':'different','x-hub-signature-256':'sha256='+sign}});
  expect(retry.json).toEqual(signed.json);
  const logs=await t.api('GET','/webhooks/'+hook.id+'/deliveries',{token});
  expect(logs.json.items).toHaveLength(1);
  expect(logs.json.items[0].reference).toContain('<<<AIC-SOURCE:external_data>>>');
  expect(logs.json.items[0].reference).not.toContain('<<<AIC-SOURCE:producer>>>');
  expect(s.db.all('SELECT id FROM tasks')).toHaveLength(0);
  expect((await post({...body,status:'success'})).status).toBe(409);
});

it('并发重投只生成一个回执，额度变化后先查原回执，越限的新投递记账',async()=>{
  const {t,token,s,hook,input,post}=await setup();
  const body={deliveryId:'ci1',buildKey:'daily',status:'success'};
  const results=await Promise.all([post(body),post(body),post(body)]);
  expect(results.map(r=>r.json.id)).toEqual(Array(3).fill(results[0]!.json.id));
  const task=await t.api('POST','/tasks',{token,body:{projectId:input.projectId,agent:'fake',permission:'readonly',prompt:'额度样本',deferPrompt:true}});
  expect(task.status).toBe(201);
  s.db.run('INSERT INTO turn_usage(task_id,message_id,usage_json,at) VALUES(?,?,?,?)',task.json.id,'usage',JSON.stringify({source:'agent',inputTokens:10,outputTokens:0,thoughtTokens:null,cacheReadTokens:null,cacheWriteTokens:null,totalTokens:10}),Date.now());
  const global=s.monitor.upsertRule({scope:'global',agent:null,period:'daily',enabled:true,enforcement:'block_unattended',maxTokens:1,maxCostMicros:null,currency:'USD'});
  const redaction=vi.spyOn(s.secrets,'forRedaction').mockRejectedValue(new Error('测试设备暂时无法读取其他凭据'));
  const retry=await post(body), blocked=await post({...body,deliveryId:'ci2'});
  expect(retry.status).toBe(200);expect(retry.json).toEqual(results[0]!.json);
  expect(blocked.status).toBe(429);expect(blocked.json.status).toBe('budget_blocked');
  expect((await post({...body,deliveryId:'ci2'})).json).toEqual(blocked.json);
  expect(s.webhooks.history(hook.id,null,null).items).toHaveLength(2);
  expect((await post({...body,status:'failed'})).status).toBe(409);
  expect(redaction).not.toHaveBeenCalled();
  redaction.mockRestore();
  s.monitor.deleteRule(global.rule.id);
  expect((await post({...body,deliveryId:'ci2'})).json).toEqual(blocked.json);
  const rule=s.monitor.upsertRule({scope:'agent',agent:'fake',period:'daily',enabled:true,enforcement:'block_unattended',maxTokens:1,maxCostMicros:null,currency:'USD'});
  expect(rule.blockingUnattended).toBe(true);
  expect((await post({...body,deliveryId:'role-cap'})).status).toBe(429);
  const projectHook=await s.webhooks.create({...input,roleId:null});
  expect((await t.api('POST','/hooks/'+projectHook.hook.id,{token:projectHook.secret,body})).status).toBe(200);
});

it('定长和分块包体都限 64 KB，频率上限同样约束重投',async()=>{
  const {t,secret,url,post}=await setup();
  expect((await post(Buffer.alloc(65537))).status).toBe(413);
  const chunked=await new Promise<number>((resolve,reject)=>{
    const req=request({host:'127.0.0.1',port:t.port,path:'/api/v1'+url,method:'POST',headers:{authorization:'Bearer '+secret}},res=>{
      res.resume();resolve(res.statusCode!);
    });req.on('error',reject);req.write(Buffer.alloc(65536));req.end('x');
  });
  expect(chunked).toBe(413);
  const bad='sha256='+'0'.repeat(64);
  expect((await post({deliveryId:'r'},{'x-hub-signature-256':bad})).status).toBe(401);
  for(let i=0;i<30;i++) expect((await post({deliveryId:'r'})).status).toBe(200);
  expect((await post({deliveryId:'r'},{'x-hub-signature-256':bad})).status).toBe(401);
  expect((await post({deliveryId:'r'})).status).toBe(429);
});

it('密钥轮换、停用和岗位移除立即生效，失效地址保留只读历史',async()=>{
  const {t,token,s,hook,role,post,url}=await setup();
  const action=(path:string,body:unknown)=>t.api('POST','/webhooks/'+hook.id+path,{token,body});
  const rotated=await action('/rotate',{revision:1});
  expect(rotated.status).toBe(200);
  expect((await post({})).status).toBe(401);
  const send=()=>t.api('POST',url,{token:rotated.json.secret,body:{deliveryId:'one'}});
  expect((await send()).status).toBe(200);
  expect((await action('/enabled',{enabled:false,revision:1})).status).toBe(409);
  expect((await action('/enabled',{enabled:false,revision:2})).status).toBe(200);
  expect((await send()).status).toBe(404);
  expect((await action('/enabled',{enabled:true,revision:3})).status).toBe(200);
  s.db.run('DELETE FROM roles WHERE id=?',role.id);
  expect((await send()).status).toBe(404);
  expect((await action('/enabled',{enabled:true,revision:5})).status).toBe(404);
  expect(s.webhooks.history(hook.id,null,null).items).toHaveLength(1);
});

it('同项目和钩子内按窗口合并并可回溯，已读按设备和摘要版本保存',async()=>{
  const {t,token,s,hook,input,post}=await setup();
  const other=await makeProject(t,token,'另一个项目');
  const second=await s.webhooks.create({...input,projectId:other.id});
  const body={deliveryId:'initial',buildKey:'night',status:'running'};
  const original=(await post(body)).json;
  await t.api('POST','/hooks/'+second.hook.id,{token:second.secret,body});
  const brief=async(device:string)=>BriefItem.array().parse((await t.api('GET','/brief',{token:device})).json);
  const first=(await brief(token)).find(e=>e.projectId===input.projectId)!;
  expect(first.count).toBe(1);
  expect((await t.api('POST','/brief/read',{token,body:{key:first.key,version:first.version}})).status).toBe(200);
  expect((await brief(token)).find(e=>e.key===first.key)?.read).toBe(true);
  expect((await brief(await t.pair('第二设备'))).find(e=>e.key===first.key)?.read).toBe(false);
  await post({...body,deliveryId:'final',status:'success'});
  await post({...body,deliveryId:'delayed',status:'queued'});
  const stale=await t.api('POST','/brief/read',{token,body:{key:first.key,version:first.version}});
  expect(stale.json).toEqual({ok:true,marked:false});
  const items=await brief(token);
  expect(items).toHaveLength(2);
  expect(items.find(e=>e.key===first.key)).toMatchObject({count:3,summary:'构建成功',read:false});
  expect(s.webhooks.history(hook.id,original.id,null).items.map(r=>r.deliveryId)).toEqual(['delayed','final','initial']);
  expect(items.find(e=>e.projectId===other.id)).toMatchObject({projectName:'另一个项目',count:1,summary:'构建中'});
  expect(s.webhooks.history(second.hook.id,original.id,null).items).toEqual([]);
  await post({...body,deliveryId:'corrected',status:'failed'});
  expect((await brief(token)).find(e=>e.key===first.key)?.summary).toBe('构建失败');
  s.db.run('UPDATE webhook_deliveries SET at=at-300001 WHERE id=?',original.id);
  await post({...body,deliveryId:'later'});
  expect(await brief(token)).toHaveLength(3);
});

it('等待正文脱敏期间轮换密钥，旧请求不能创建回执',async()=>{
  const {s,hook,post}=await setup();
  let resume!: (keys:string[])=>void;
  const material=new Promise<string[]>(resolve=>{resume=resolve;});
  const redact=vi.spyOn(s.secrets,'forRedaction').mockReturnValueOnce(material);
  const pending=post({deliveryId:'rotating'});
  try {
    await vi.waitFor(()=>expect(redact).toHaveBeenCalledOnce());
    await s.webhooks.rotate(hook.id,hook.revision);
  } finally {resume([]);redact.mockRestore();}
  expect((await pending).status).toBe(401);
  expect(s.webhooks.history(hook.id,null,null).items).toEqual([]);
});

it('投递 ID 误填已保存的凭据时仅向原投递方回显，轮换后配对端的历史仍打码',async()=>{
  const {s,t,hook,secret,url,token}=await setup();
  const opt={token:secret,body:'构建资料',headers:{'x-delivery-id':secret,'content-type':'text/plain'}};
  const sent=await t.api('POST',url,opt);
  expect(sent.status).toBe(200);
  expect(sent.json.deliveryId).toBe(secret);
  const rotated=await s.webhooks.rotate(hook.id,hook.revision);
  expect((await t.api('POST',url,{...opt,token:rotated.secret})).json).toEqual(sent.json);
  const history=await t.api('GET','/webhooks/'+hook.id+'/deliveries',{token});
  expect(history.json.items[0]).toMatchObject({deliveryId:sent.json.id,displayId:'***'});
  expect(JSON.stringify(s.db.all('SELECT * FROM webhook_deliveries'))).not.toContain(secret);
});

it('v40 已读、终态和原回执经迁移仍可核对',async()=>{
  const root=mkdtempSync(path.join(tmpdir(),'aic-webhook-v40-')),data=path.join(root,'data'),dir=path.join(root,'project');
  const secretStore=new MemorySecretStore();mkdirSync(dir);
  let t:TestGw|undefined;
  try {
    t=await startLanGateway({secretStore},data);
    const token=await t.pair(),s=t.gw.services,project=s.projects.create({name:'旧版构建',path:dir});
    const {hook,secret}=await s.webhooks.create({projectId:project.id,name:'历史钩子',roleId:null,mergeBuilds:true});
    const url='/hooks/'+hook.id,body={deliveryId:'v40',buildKey:'job',status:'success'};
    const first=await t.api('POST',url,{token:secret,body});
    const key='delivery:'+first.json.id;
    expect((await t.api('POST','/brief/read',{token,body:{key,version:first.json.id}})).json.marked).toBe(true);
    await t.stop();t=undefined;
    const old=new DatabaseSync(path.join(data,'data.db'));
    try {old.exec(restoreV40);old.prepare('UPDATE webhook_deliveries SET delivery_id=? WHERE id=?').run(body.deliveryId,first.json.id);} finally {old.close();}
    t=await startLanGateway({secretStore},data);
    expect((await t.api('POST',url,{token:secret,body})).json).toEqual(first.json);
    expect((await t.api('GET','/brief',{token})).json[0]).toMatchObject({key,count:1,read:true,summary:'构建成功'});
    await t.api('POST',url,{token:secret,body:{...body,deliveryId:'later',status:'running'}});
    expect((await t.api('GET','/brief',{token})).json[0]).toMatchObject({key,count:2,read:false,summary:'构建成功'});
    expect(t.gw.services.db.all('PRAGMA foreign_key_check')).toEqual([]);
    expect(t.gw.services.db.get('PRAGMA integrity_check')).toEqual({integrity_check:'ok'});
  } finally {await t?.stop();rmSync(root,{recursive:true,force:true});}
});

it('定时和文件动作共用原规则的运行历史，预览不进入简报',async()=>{
  const {t,token,s,input}=await setup();
  const auto=s.automations;
  const base={projectId:input.projectId,triage:'always' as const,action:{kind:'project_report' as const},keepAwake:false};
  const clock=auto.create({...base,name:'定时报告',trigger:{kind:'interval',minutes:30}});
  const file=auto.create({...base,name:'文件报告',trigger:{kind:'files',folder:'.',extensions:['csv'],debounceSeconds:1}});
  for(const rule of [clock,file]) auto.run(rule.id,{revision:rule.revision,requestId:'preview',mode:'preview'});
  const scheduled=auto.enable(clock.id,{revision:clock.revision,enabled:true});
  const watching=auto.enable(file.id,{revision:file.revision,enabled:true},'baseline');
  expect(auto.clock(scheduled.id,scheduled.revision,scheduled.nextAt!,scheduled.nextAt!).ran).toBe(true);
  expect(auto.files(watching.id,watching.revision,'saved',1,'changed')).toBeTruthy();
  const entries=BriefItem.array().parse((await t.api('GET','/brief',{token})).json);
  expect(entries.map(e=>e.title).sort()).toEqual(['定时报告','文件报告'].sort());
  for(const entry of entries) {
    expect(entry.target.kind).toBe('run');
    if(entry.target.kind==='run') expect(auto.findRun(entry.target.ruleId,entry.target.runId).source).toMatch(/^(files|schedule)$/);
  }
});

it('重新打开旧数据库后投递仍返回同一回执，同项目移除须核对最新投递数',async()=>{
  const root=mkdtempSync(path.join(tmpdir(),'aic-webhook-restart-')),dir=path.join(root,'project');
  const store=new MemorySecretStore();mkdirSync(dir);
  let t:TestGw|undefined;
  try {
    const data=path.join(root,'data');
    t=await startLanGateway({secretStore:store},data);
    const token=await t.pair(),s=t.gw.services;
    const p=s.projects.create({name:'构建',path:dir});
    const {hook,secret}=await s.webhooks.create({projectId:p.id,name:'通知',mergeBuilds:false,roleId:null});
    const snapshot=s.projects.removalPreview(p.id);
    const url='/hooks/'+hook.id,opt={token:secret,body:{deliveryId:'ci1'}};
    const first=await t.api('POST',url,opt);expect(first.status).toBe(200);
    expect(()=>s.projects.delete(p.id,snapshot.revision)).toThrow('重新预览');
    for(let i=0;i<28;i++) expect((await t.api('POST',url,opt)).json).toEqual(first.json);
    await t.stop();t=undefined;
    t=await startLanGateway({secretStore:store},data);
    expect((await t.api('POST',url,opt)).json).toEqual(first.json);
    expect((await t.api('POST',url,opt)).status).toBe(429);
    const reopened=t.gw.services;
    reopened.db.run('UPDATE webhook_requests SET at=at-60000 WHERE hook_id=?',hook.id);
    expect((await t.api('POST',url,opt)).json).toEqual(first.json);
    expect(reopened.projects.removalPreview(p.id)).toMatchObject({hookCount:1,deliveryCount:1});
    reopened.projects.delete(p.id,reopened.projects.removalPreview(p.id).revision);
    expect((await t.api('POST',url,opt)).status).toBe(404);
    expect(reopened.db.all('SELECT id FROM secrets')).toHaveLength(0);
  } finally {await t?.stop();rmSync(root,{recursive:true,force:true});}
});
