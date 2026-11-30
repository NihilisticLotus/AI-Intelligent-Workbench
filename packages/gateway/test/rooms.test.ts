import {createServer} from 'node:http';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import { CreateMcpServerBody, CreateRoom, RoleInput, Room, type RoomReply } from '@aic/protocol';
import { getRole, saveRole } from '../src/roles';
import { MemorySecretStore } from '../src/secrets';
import { startGw,makeProject,type TestGw } from './helpers';

let gw:TestGw,token:string,project:string,ids:string[],root:string;
const api=(method:string,path:string,body?:unknown)=>gw.api(method,path,{token,body});
const room=async()=>Room.parse((await api('GET','/tasks/'+root+'/room')).json);
beforeEach(async()=>{
  gw=await startGw({secretStore:new MemorySecretStore()});token=await gw.pair();
  project=(await makeProject(gw,token)).id;
  ids=['主策','数值','技术','音效'].map((name,i)=>saveRole(gw.gw.services.db,RoleInput.parse({name,agent:'fake',model:i===1?'demo-deep':'demo-fast',permission:i===0?'readonly':'full'})).id);
  const r=await api('POST','/rooms',{projectId:project,title:'会审',roleIds:ids,leadId:ids[0]});
  expect(r.status,r.text).toBe(201);root=r.json.taskId;
});
afterEach(async()=>{vi.restoreAllMocks();await gw?.stop();});
async function start(body:object) {
  const r=await api('POST','/tasks/'+root+'/room',{text:'评审跳跃',mode:'lead',...body});
  expect(r.status,r.text).toBe(202);
}
async function finish() {
  await vi.waitFor(async()=>expect((await room()).rounds.at(-1)?.state).not.toBe('running'),{timeout:20000,interval:70});
  return (await room()).rounds.at(-1)!;
}
function replies(fn:(id:string,i:number)=>Partial<RoomReply>) {
  let count=0;
  vi.spyOn(gw.gw.services.tasks,'roomTurn').mockImplementation(async id=>{
    const r=fn(id,count++);
    gw.gw.services.events.append({taskId:id,sessionId:null,type:'message.done',data:{messageId:'fixture'+count,text:JSON.stringify({summary:'结论'+count,...r})}});
  });
}
it('成员范围与点名只能来自当前讨论室',async()=>{
  const body={projectId:project,title:'审查',roleIds:ids,leadId:ids[0]};
  for(const roleIds of [[ids[0]],[ids[0],ids[0]],Array.from({length:6},(_,i)=>String(i))]) expect(CreateRoom.safeParse({...body,roleIds}).success).toBe(false);
  expect((await api('POST','/tasks/'+root+'/room',{mode:'mention',targetId:'外部',text:'你好'})).status).toBe(400);
});
it('演示 Agent 实际执行三种发言规则、按岗位路由，子任务独享副本且无法提高权限',async()=>{
  await start({});expect((await finish()).posts.map(p=>p.roleId)).toEqual([ids[0]]);
  await start({mode:'mention',targetId:ids[1]});const targeted=await finish();
  expect(targeted.posts.map(p=>p.roleId)).toEqual([ids[1]]);
  const child=targeted.children[0]!,s=gw.gw.services;
  expect(s.tasks.get(child.taskId)).toMatchObject({model:'demo-deep',permission:'readonly',source:'delegated',roomId:root});
  expect(s.tasks.get(child.taskId).workspace?.path).not.toBe(s.tasks.get(root).workspace?.path);
  expect((await api('PATCH','/tasks/'+child.taskId,{permission:'workspace'})).status).toBe(403);
  await start({mode:'review'});const all=await finish();
  expect(all.posts.map(p=>p.roleId)).toEqual([...ids,ids[0]]);expect(all.posts.at(-1)?.kind).toBe('summary');
},60000);
it('父岗位和子岗位取挂载交集，祖先停用工具后已建子任务同步失去授权',async()=>{
  const s=gw.gw.services;
  const shared=await s.mcp.create(CreateMcpServerBody.parse({name:'共用工具',transport:'stdio',command:'node',args:['--version'],enabled:true}));
  const extra=await s.mcp.create(CreateMcpServerBody.parse({name:'子岗位额外工具',transport:'stdio',command:'node',args:['--version'],enabled:true}));
  for(const [i,servers] of [[0,[shared.id]],[1,[shared.id,extra.id]]] as const){
    const {id,...config}=getRole(s.db,ids[i]!);saveRole(s.db,{...config,serverIds:[...servers]},id);
  }
  const r=await api('POST','/rooms',{projectId:project,title:'权限交集',roleIds:ids,leadId:ids[0]});
  root=r.json.taskId;
  await start({mode:'mention',targetId:ids[1]});const child=(await finish()).children[0]!.taskId;
  const effective=()=>s.mcp.taskConnections(child,'fake').servers.filter(v=>v.activeForTask).map(v=>v.id);
  expect(effective()).toEqual([shared.id]);s.mcp.setTaskOverrides(root,'fake',[shared.id]);expect(effective()).toEqual([]);
  s.mcp.setTaskOverrides(child,'fake',[]);expect(effective()).toEqual([]);
});
it('同一轮最多六次，重复请求去重并在连续两次无进展后请示',async()=>{
  replies((id,i)=>id===root&&i===0?{delegates:Array.from({length:7},(_,n)=>({roleId:ids[1]!,prompt:'验收'+n}))}:{});
  await start({split:true});let r=await finish();expect(r.note).toContain('六次');expect(r.children).toHaveLength(6);
  vi.restoreAllMocks();
  replies((id,i)=>id===root&&i===0?{delegates:['验收','验收','验收'].map(prompt=>({roleId:ids[1]!,prompt}))}:{});
  await start({split:true});r=await finish();expect(r.children).toHaveLength(1);expect(r.note).toContain('两次没有新进展');
},60000);
it.each(['cycle','depth','human'] as const)('委派保护 %s',async kind=>{
  replies((_,i)=>kind==='human'&&i===1?{question:'预算应由谁批准？'}:{delegates:[{roleId:ids[kind==='cycle'&&i===1?0:i+1]!,prompt:'评审'+i}]});
  await start({split:true});const r=await finish();
  expect(r.state).toBe('paused');expect(gw.gw.services.tasks.get(root).status).toBe('paused');
  expect(r.children).toHaveLength(kind==='depth'?2:1);
  expect(r.note).toContain(kind==='human'?'预算应由谁批准':kind==='cycle'?'循环':'两层');
  if(kind==='human') expect(r.posts.at(-1)?.kind).toBe('question');
});
it('父任务停止会中断所有并行活动子任务，收尾期间不会启动汇总',async()=>{
  const s=gw.gw.services,adapter=s.agents.get('fake')!,spawn=adapter.spawn.bind(adapter);
  let active=0,cancelled=0;
  vi.spyOn(adapter,'spawn').mockImplementation(async options=>{
    const conn=await spawn(options),prompt=conn.prompt.bind(conn);
    conn.prompt=async(input,signal)=>{
      if(!input.text.includes('"stage":"讨论"')) return prompt(input,signal);
      active++;
      await new Promise<void>(resolve=>{if(signal.aborted) resolve();else signal.addEventListener('abort',()=>resolve(),{once:true});});
      cancelled++;return {stopReason:'cancelled'};
    };return conn;
  });
  await start({split:true});
  await vi.waitFor(()=>expect(active).toBeGreaterThan(0),{timeout:15000});
  expect((await api('POST','/tasks/'+root+'/room',{text:'并发请求',mode:'lead'})).status).toBe(409);
  await s.tasks.cancel(root);await s.tasks.idle();
  await vi.waitFor(async()=>{const r=(await room()).rounds[0]!;expect(r.state).toBe('cancelled');expect(r.children.every(c=>!['queued','running','waiting'].includes(c.status))).toBe(true);});
  expect(cancelled).toBe(active);expect((await room()).rounds[0]!.posts.some(p=>p.kind==='summary')).toBe(false);
},30000);
it('离线模型按子岗位配置请求一次，文件摘要回传；侧聊复用辅助额度且没有工具和主线写入',async()=>{
  const s=gw.gw.services,requests:Record<string,unknown>[]=[];
  const server=createServer((req,res)=>{void (async()=>{
    const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));
    requests.push(JSON.parse(Buffer.concat(chunks).toString()));
    res.writeHead(200,{'content-type':'application/json'});
    res.end(JSON.stringify({choices:[{index:0,message:{role:'assistant',content:requests.length===1?'{"summary":"独立数值岗位已完成评审"}':'辅助模型已核对引用的差异'},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:6}}));
  })().catch(()=>res.destroy());});
  await new Promise<void>(ok=>server.listen(0,'127.0.0.1',ok));
  try {
    const service=await s.independent.createService({name:'离线专岗',baseUrl:'http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1',authentication:'none',protocol:'chat_completions',apiVersion:null,enabled:true,providerId:null,plan:null});
    const model=s.independent.createModel(service.id,{name:'审查夹具',remoteModelId:'fixture'});
    s.independent.overrides(service.id,model.id,{expectedRevision:model.revision,values:{tools:true,contextWindow:100000}});
    const selection={serviceId:service.id,modelId:model.id};
    saveRole(s.db,RoleInput.parse({name:'离线数值',agent:'independent',permission:'workspace',independent:{selection,generation:{},context:{mode:'local'},limits:{maxModelCalls:1,maxToolCalls:0,maxOutputTokens:512,maxContextBytes:500000,timeoutMs:30000},requestBudget:{maxRequests:1,money:null}}}),ids[1]);
    await start({mode:'mention',targetId:ids[1]});const r=await finish();
    expect(r.state,r.note).toBe('done');expect(r.posts[0]?.text).toContain('独立数值');
    const child=s.tasks.get(r.children[0]!.taskId);expect(child).toMatchObject({agent:'independent',permission:'readonly'});
    expect(s.independentRuntime.state(child.id).options.requestBudget.maxRequests).toBe(1);
    s.tasks.handoffs!.settings({confirmBeforeSend:true,summaryModel:selection,summaryBudget:{maxRequests:1,money:null}});
    writeFileSync(join(child.workspace!.path!,'跳跃.txt'),'差异专用文本');
    await s.workspaces.snapshot(child.id,'离线文件引用');
    const tail=s.events.lastSeq(),url='/tasks/'+child.id+'/side-chat';
    const answer=await api('POST',url,{question:'文件改了什么？',file:'跳跃.txt'});
    expect(answer.status,answer.text).toBe(201);expect(requests).toHaveLength(2);
    expect(requests[1]).not.toHaveProperty('tools');expect(JSON.stringify(requests[1])).toContain('差异专用文本');
    expect((await api('POST',url,{question:'超过侧聊请求上限'})).status).toBe(409);
    expect(requests).toHaveLength(2);expect(s.events.lastSeq()).toBe(tail);
  } finally {server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
},45000);
it('侧聊只读引用且单独持久化，不增加主任务事件、会话、账本、全文索引或草稿',async()=>{
  const s=gw.gw.services;
  const snapshot=()=>['events','sessions','task_memory','task_drafts','session_search_fts'].map(t=>s.db.get('SELECT count(*) AS n FROM '+t));
  const before=snapshot(),path='/tasks/'+root+'/side-chat';
  const r=await api('POST',path,{question:'侧聊专用问题',quote:'跳跃曲线'});
  expect(r.status,r.text).toBe(201);expect(r.json.answer).toContain('跳跃曲线');
  expect((await api('GET',path)).json).toEqual([r.json]);expect(snapshot()).toEqual(before);
  expect((await api('POST',path,{question:'查看文件',file:'../外部文件'})).status).toBeGreaterThanOrEqual(400);
  expect((await api('GET',path)).json).toHaveLength(1);
});
