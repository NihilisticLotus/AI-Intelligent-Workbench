import { afterEach, describe, expect, it } from 'vitest';
import { MemorySecretStore } from '../src/secrets';
import { AccessConfirmRequest } from '@aic/protocol';
import { makeProject, WsClient } from './helpers';
import { LAN_ALIAS, LAN_SELECTION, startLanGateway } from './fixtures/lan-gateway';

let gateway: Awaited<ReturnType<typeof startLanGateway>> | undefined;
afterEach(async () => { await gateway?.stop(); gateway = undefined; });

describe('项目移除预览与自动化回执（ISSUE-0241）', () => {
  it('无任务但有运行历史时，旧入口和直接服务调用都不能抹掉规则与回执', async () => {
    const g = gateway = await startLanGateway({secretStore: new MemorySecretStore()});
    const token = await g.pair();
    const project = await makeProject(g, token);
    const service = g.gw.services.automations;
    const rule = service.create({ projectId:project.id,name:'配表巡检',trigger:{kind:'interval',minutes:5},
      action:{kind:'project_report'},keepAwake:false,triage:'always' });
    service.run(rule.id,{revision:1,requestId:'dry',mode:'preview'});
    const url = '/projects/' + project.id;
    expect((await g.api('DELETE',url,{token})).status).toBe(409);
    expect(() => g.gw.services.projects.delete(project.id)).toThrow('预览');
    const initial = await g.api('GET',url+'/removal-preview',{token});
    expect(initial.status).toBe(200);
    expect(initial.json).toMatchObject({taskCount:0,ruleCount:1,enabledCount:0,pendingCount:0,runCount:1});
    const current = service.enable(rule.id,{revision:1,enabled:true});
    expect((await g.api('DELETE',url+'?revision='+initial.json.revision,{token})).status).toBe(409);
    const enabled = (await g.api('GET',url+'/removal-preview',{token})).json;
    expect(enabled.enabledCount).toBe(1);
    service.run(rule.id,{revision:current.revision,requestId:'again',mode:'preview'});
    expect((await g.api('DELETE',url+'?revision='+enabled.revision,{token})).status).toBe(409);
    expect(service.runs(rule.id)).toHaveLength(2);
    const final = (await g.api('GET',url+'/removal-preview',{token})).json;
    expect((await g.api('DELETE',url+'?revision='+final.revision,{token})).status).toBe(200);
    expect(service.list()).toHaveLength(0);
  });

  it('配对手机发起时，电脑看到本次永久删除范围，等待批准期间新增回执后须重新预览', async () => {
    const g = gateway = await startLanGateway({secretStore:new MemorySecretStore()});
    const token = await g.pair('电脑'), phone = await g.pair('配对测试手机');
    const project = await makeProject(g,token);
    const s = g.gw.services.automations;
    const rule = s.create({projectId:project.id,name:'只读巡检',trigger:{kind:'interval',minutes:5},
      action:{kind:'project_report'},keepAwake:false,triage:'always'});
    s.run(rule.id,{revision:1,mode:'preview',requestId:'first'});
    expect((await g.api('PUT','/access/lan',{token,body:LAN_SELECTION})).status).toBe(200);
    const ws = await WsClient.connect(g.port,token);
    try {
      await ws.call({op:'subscribe',data:{lastSeq:0}});
      const url = '/projects/'+project.id;
      const remote = {token:phone,loopback:LAN_ALIAS} as const;
      const preview = await g.api('GET',url+'/removal-preview',remote);
      const request = g.api('DELETE',url+'?revision='+preview.json.revision,remote);
      const prompt = AccessConfirmRequest.parse((await ws.waitEvent(event => event.type==='access.confirm_requested')).data);
      expect(prompt.objectName).toContain('永久删除 1 条自动化规则');
      expect(prompt.objectName).toContain('1 笔运行记录');
      s.run(rule.id,{revision:1,mode:'manual',requestId:'another'});
      expect((await g.api('POST','/access/confirmations/'+prompt.id+'/decision',{token,body:{allow:true}})).status).toBe(200);
      expect((await request).status).toBe(409);
      expect(s.runs(rule.id)).toHaveLength(2);
    } finally { await ws.close(); }
  });
});
