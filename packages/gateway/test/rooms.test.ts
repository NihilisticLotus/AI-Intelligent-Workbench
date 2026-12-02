import {createServer} from 'node:http';
import {existsSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import { CreateMcpServerBody, CreateSkillBody, CreateRoom, RoleInput, Room, type RoomReply } from '@aic/protocol';
import { getRole, saveRole } from '../src/roles';
import { MemorySecretStore } from '../src/secrets';
import { startGw,makeProject,testGate,type TestGw } from './helpers';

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
function replies(fn:(id:string,i:number,input:string)=>Partial<RoomReply>) {
  let count=0;
  vi.spyOn(gw.gw.services.tasks,'roomTurn').mockImplementation(async (id,input)=>{
    const r=fn(id,count++,input);
    gw.gw.services.events.append({taskId:id,sessionId:null,type:'message.done',data:{messageId:'fixture'+count,text:JSON.stringify({summary:'结论'+count,...r})}});
  });
}
it('长会审首屏按字节与轮数取最近轮，旧页和单轮大段保留身份与全文',async()=>{
  const text='中文🔊发言'.repeat(10000), note='请决定角色的起跳距离 · '+'后续事项🔊'.repeat(4800);
  const db=gw.gw.services.db, path='/tasks/'+root+'/room/history';
  for(let i=1;i<=18;i++) {
    db.run("INSERT INTO room_rounds(id,room_id,text,mode,state,posts) VALUES(?,?,?,'lead','done',?)",'轮'+i,root,'议题'+i,
      JSON.stringify([{taskId:root,roleId:ids[0],kind:'reply',files:[],text:i===18 ? text:'已核对'}]));
  }
  db.run("UPDATE room_rounds SET state='paused',note=? WHERE id=?",note,'轮18');
  const front=await api('GET',path);
  expect(front.status).toBe(200);
  expect(Buffer.byteLength(front.text)).toBeLessThan(96*1024);
  expect(front.json.entries).toHaveLength(8);
  expect(front.json.entries.at(-1)).toMatchObject({round:{id:'轮18',posts:[]},abbreviated:true});
  const prev=await api('GET',path+'?before='+front.json.before);
  expect(prev.json.current).toMatchObject({state:'paused',note:Array.from(note).slice(0,500).join('')});
  expect(prev.json.entries.at(-1).seq).toBeLessThan(front.json.entries[0].seq);
  const again=await api('GET',path+'?after='+prev.json.after);
  expect(again.json.entries.map((e:{seq:number})=>e.seq)).toEqual(front.json.entries.map((e:{seq:number})=>e.seq));
  let offset:number|null=0, revision:string|undefined, all='', joinedNote='';
  do {
    const result=await api('GET',path+'/'+encodeURIComponent('轮18')+'/section?offset='+offset+(revision?'&revision='+revision:''));
    expect(result.status).toBe(200);
    expect(Buffer.byteLength(result.text)).toBeLessThan(96*1024);
    all+=result.json.round.posts.map((p:{text:string})=>p.text).join('');
    joinedNote+=result.json.round.note;
    revision=result.json.revision;
    offset=result.json.nextOffset;
  }while(offset!==null);
  expect(all).toBe(text);
  expect(joinedNote).toBe(note);
  expect((await api('GET',path+'?anchor=99999999')).status).toBe(404);
  expect((await api('GET',path+'/'+encodeURIComponent('不存在')+'/section')).status).toBe(404);
});

it('续读中岗位追加发言时，旧讨论分段返回冲突；重新展开可取回完整新版本',async()=>{
  const db=gw.gw.services.db, id='open-round', path='/tasks/'+root+'/room/history/'+id+'/section';
  const post={taskId:root,roleId:ids[0],kind:'reply',files:[],text:'第一份方案'};
  db.run("INSERT INTO room_rounds(id,room_id,text,mode,state,note,posts) VALUES(?,?,?,'lead','running',?,?)",id,root,'议题','请制作人确认',JSON.stringify([post]));
  const head=await api('GET',path);
  const continuation=(offset:number,version:string|undefined)=>path+'?offset='+offset+(version?'&revision='+version:'');
  expect(head.json.round.posts[0].text).toBe('第一份方案');
  expect((await api('GET',continuation(head.json.nextOffset,head.json.revision))).json.round.note).toBe('请制作人确认');
  db.run('UPDATE room_rounds SET posts=? WHERE id=?',JSON.stringify([post,{...post,text:'追加的第二份方案'}]),id);
  const old=await api('GET',continuation(head.json.nextOffset,head.json.revision));
  expect(old.status).toBe(409);
  expect((await api('GET',path+'?offset=1')).status).toBe(400);
  const current=await api('GET',path);
  expect(current.json.revision).toMatch(/^[a-f0-9]{64}$/);
  expect(current.json.revision).not.toBe(head.json.revision);
  const next=await api('GET',continuation(current.json.nextOffset,current.json.revision));
  expect(next.json.round.posts[0].text).toBe('追加的第二份方案');
  const end=await api('GET',continuation(next.json.nextOffset,next.json.revision));
  expect(end.json).toMatchObject({round:{note:'请制作人确认'},nextOffset:null,revision:current.json.revision});
});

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
it('会审允许岗位意见相同，名单中间的主理人仍在最后独立汇总',async()=>{
  const r=await api('POST','/rooms',{projectId:project,title:'共识会审',roleIds:ids,leadId:ids[2]});
  root=r.json.taskId;replies(()=>({summary:'同意按本轮验收条件执行',progress:false}));
  await start({mode:'review'});const round=await finish();
  expect(round.state,round.note).toBe('done');expect(round.posts.map(p=>p.roleId)).toEqual([...ids,ids[2]]);
  expect(round.posts.at(-1)?.kind).toBe('summary');
});
it('主理人收到每一位岗位的长意见，汇总引用保留完整结构',async()=>{
  let topic='';
  replies((_,i,input)=>{
    if(i===ids.length)topic=JSON.parse(input.match(/^协作输入 (.+)$/m)![1]!).topic;
    return {summary:'开头'+i+'甲'.repeat(15800)+'收尾'+i};
  });
  await start({mode:'review'});const round=await finish();
  expect(round.state,round.note).toBe('done');
  const notes=JSON.parse(topic.split('岗位发言与文件改动（引用）\n').at(-1)!);
  expect(notes.map((p:{岗位:string})=>p.岗位)).toEqual(ids);
  for(let i=0;i<ids.length;i++)expect(notes[i].结论).toMatch(new RegExp('开头'+i+'[\\s\\S]*收尾'+i));
});
it('额度耗尽仍允许制作人点名，自动拆出的子任务在启动前被拦截',async()=>{
  const s=gw.gw.services;
  s.monitor.upsertRule({scope:'global',agent:null,period:'daily',maxTokens:1,maxCostMicros:null,currency:'USD',enforcement:'block_unattended',enabled:true});
  await start({});expect((await finish()).state).toBe('done');
  await start({mode:'mention',targetId:ids[1]});expect((await finish()).state).toBe('done');
  await start({split:true});const r=await finish();
  expect(r.state).toBe('paused');expect(r.note).toContain('上限');
  for(const child of r.children)expect(s.db.get('SELECT id FROM sessions WHERE task_id=?',child.taskId)).toBeUndefined();
},30000);
it('子岗位汇总只读取本支结论，主理人能看到所有分支',async()=>{
  const order=(i:number)=>({roleId:ids[i]!,prompt:'核对岗位 '+i});
  let branch='',final='';
  replies((_,i,input)=>{
    if(i===0)return {delegates:[order(1),order(2)]};
    if(i===1)return {summary:'独立分支独有意见'};
    if(i===2)return {delegates:[order(3)]};
    if(i===3)return {summary:'孙岗位独有意见'};
    if(i===4)branch=input;else final=input;
    return {};
  });
  await start({split:true});const r=await finish();expect(r.state,r.note).toBe('done');
  expect(branch).toContain('孙岗位独有意见');expect(branch).not.toContain('独立分支独有意见');
  expect(final).toContain('独立分支独有意见');expect(final).toContain('孙岗位独有意见');
});
it('两项不同的自动委派都报告无进展时暂停',async()=>{
  replies((_,i)=>i===0?{delegates:ids.slice(1).map(roleId=>({roleId,prompt:'核对各自职责'}))}:{progress:false});
  await start({split:true});const r=await finish();
  expect(r.state).toBe('paused');expect(r.note).toContain('两次没有新进展');expect(r.children).toHaveLength(2);
});
it('父副本等待确认时，点名发言也须先等待制作人处理',async()=>{
  const s=gw.gw.services;
  s.db.run("INSERT INTO workspace_preparations(task_id,state,defer_prompt) VALUES (?,'confirmation_required',1)",root);
  const res=await api('POST','/tasks/'+root+'/room',{text:'请评审',mode:'mention',targetId:ids[1]});
  expect(res.status).toBe(409);expect((await room()).rounds).toHaveLength(0);
});
it('父岗位和子岗位取挂载交集，祖先停用工具后已建子任务同步失去授权',async()=>{
  const s=gw.gw.services;
  const shared=await s.mcp.create(CreateMcpServerBody.parse({name:'共用工具',transport:'stdio',command:'node',args:['--version'],enabled:true}));
  const extra=await s.mcp.create(CreateMcpServerBody.parse({name:'子岗位额外工具',transport:'stdio',command:'node',args:['--version'],enabled:true}));
  for(const [i,servers] of [[0,[shared.id]],[1,[shared.id,extra.id]]] as const){
    const {id,...config}=getRole(s.db,ids[i]!);saveRole(s.db,{...config,serverIds:[...servers]},id);
  }
  const skill=s.skills.create(CreateSkillBody.parse({name:'公共验收表',markdown:'逐项核对表格'}));
  for(const roleId of ids.slice(0,3)){
    const role=getRole(s.db,roleId!);saveRole(s.db,{...role,skillIds:[skill.id]},role.id);
  }
  const r=await api('POST','/rooms',{projectId:project,title:'权限交集',roleIds:ids,leadId:ids[0]});
  root=r.json.taskId;
  await start({mode:'mention',targetId:ids[1]});const child=(await finish()).children[0]!.taskId;
  const effective=()=>s.mcp.taskConnections(child,'fake').servers.filter(v=>v.activeForTask).map(v=>v.id);
  expect(effective()).toEqual([shared.id]);s.mcp.setTaskOverrides(root,'fake',[shared.id]);expect(effective()).toEqual([]);
  s.mcp.setTaskOverrides(child,'fake',[]);expect(effective()).toEqual([]);
  replies((_,i)=>i<2?{delegates:[{roleId:ids[i+1]!,prompt:'第'+i+'层验收'}]}:{});
  await start({split:true});const round=await finish(),grandchild=round.children[1]!;
  expect(grandchild).toMatchObject({parentId:round.children[0]!.taskId,permission:'readonly'});
  expect(s.skills.activeSkillsFor(grandchild.taskId,'fake').map(k=>k.id)).toEqual([skill.id]);
  s.skills.setTaskOverrides(root,'fake',[skill.id]);s.skills.setTaskOverrides(grandchild.taskId,'fake',[]);
  expect(s.skills.activeSkillsFor(grandchild.taskId,'fake')).toEqual([]);
});
it('同一轮最多六次，重复请求去重并在连续两次无进展后请示',async()=>{
  replies((id,i)=>id===root&&i===0?{delegates:Array.from({length:7},(_,n)=>({roleId:ids[1]!,prompt:'验收'+n}))}:{});
  await start({split:true});let r=await finish();expect(r.note).toContain('六次');expect(r.children).toHaveLength(6);
  vi.restoreAllMocks();
  replies((id,i)=>id===root&&i===0?{delegates:['验收','验收','验收'].map(prompt=>({roleId:ids[1]!,prompt}))}:{});
  await start({split:true});r=await finish();expect(r.children).toHaveLength(1);expect(r.note).toContain('两次没有新进展');
},60000);
it.each(['cycle','depth','human'] as const)('委派保护 %s',async kind=>{
  replies((_,i)=>kind==='human'&&i===1?{summary:undefined,question:'预算应由谁批准？'}:{delegates:[{roleId:ids[kind==='cycle'&&i===1?0:i+1]!,prompt:'评审'+i}]});
  await start({split:true});const r=await finish();
  expect(r.state).toBe('paused');expect(gw.gw.services.tasks.get(root).status).toBe('paused');
  expect(r.children).toHaveLength(kind==='depth'?2:1);
  expect(r.note).toContain(kind==='human'?'预算应由谁批准':kind==='cycle'?'循环':'两层');
  if(kind==='human') {
    expect(r.posts.at(-1)?.kind).toBe('question');expect(r.children[0]?.status).toBe('paused');
  }
});
it('子岗位的实际写入由继承权限裁决，父任务停止时撤销未决审批',async()=>{
  const s=gw.gw.services,adapter=s.agents.get('fake')!,spawn=adapter.spawn.bind(adapter);
  const file='评审结论.txt';
  vi.spyOn(adapter,'spawn').mockImplementation(async options=>{
    const conn=await spawn(options),prompt=conn.prompt.bind(conn);
    conn.prompt=async(input,signal)=>{
      if(input.text.includes('"stage":"讨论"')){
        const outcome=await options.host.requestPermission({toolId:'write-review',title:'写入评审结论',reason:'验收子岗位权限',
          detail:file,cwd:options.cwd,operation:{tool:'edit',command:null,paths:[file],complete:true,deletion:false},
          options:[{id:'allow',kind:'allow_once',label:'允许一次'},{id:'reject',kind:'reject_once',label:'拒绝'}]},signal);
        if(outcome.outcome==='selected'&&outcome.optionId==='allow')writeFileSync(join(options.cwd,file),'验收意见');
      }
      return prompt(input,signal);
    };return conn;
  });
  await start({mode:'mention',targetId:ids[1]});const first=await finish();
  expect(first.state,first.note).toBe('done');
  const child=first.children[0]!.taskId;
  expect(s.events.read({taskId:child,after:0,limit:300}).some(e=>e.type==='session.notice'&&e.data.text.includes('已拒绝操作'))).toBe(true);
  expect(existsSync(join(s.tasks.get(child).workspace!.path!,file))).toBe(false);
  const created=await api('POST','/rooms',{projectId:project,title:'待批取消',roleIds:ids.slice(1),leadId:ids[1]});root=created.json.taskId;
  await start({mode:'mention',targetId:ids[2]});
  await vi.waitFor(()=>expect(s.db.get("SELECT id FROM approvals WHERE status='pending'")).toBeTruthy(),{timeout:15000});
  await s.tasks.cancel(root);
  expect(s.db.get("SELECT id FROM approvals WHERE status='pending'")).toBeUndefined();
  const ended=await finish();expect(ended.state).toBe('cancelled');expect(ended.children[0]?.status).toBe('paused');
  expect(existsSync(join(s.tasks.get(ended.children[0]!.taskId).workspace!.path!,file))).toBe(false);
},45000);
it('父任务停止会中断所有并行活动子任务，收尾期间不会启动汇总',async()=>{
  const s=gw.gw.services,adapter=s.agents.get('fake')!,spawn=adapter.spawn.bind(adapter);
  let active=0,cancelled=0;
  const cleanup=testGate();
  vi.spyOn(adapter,'spawn').mockImplementation(async options=>{
    const conn=await spawn(options),prompt=conn.prompt.bind(conn);
    conn.prompt=async(input,signal)=>{
      if(!input.text.includes('"stage":"讨论"')) return prompt(input,signal);
      active++;
      await new Promise<void>(resolve=>{if(signal.aborted) resolve();else signal.addEventListener('abort',()=>resolve(),{once:true});});
      cancelled++;await cleanup.wait;return {stopReason:'cancelled'};
    };return conn;
  });
  await start({split:true});
  await vi.waitFor(()=>expect(active).toBeGreaterThan(0),{timeout:15000});
  expect((await api('POST','/tasks/'+root+'/room',{text:'并发请求',mode:'lead'})).status).toBe(409);
  let acknowledged=false;
  const stop=api('POST','/tasks/'+root+'/room/stop').then(res=>{acknowledged=true;return res;});
  try {
    await vi.waitFor(()=>expect(cancelled).toBeGreaterThan(0));
    expect(acknowledged).toBe(false);
    expect((await room()).rounds[0]!.state).toBe('running');
  } finally {cleanup.open();await stop;}
  expect((await stop).status).toBe(200);expect(s.tasks.roomLifecycle!.busy(root)).toBe(false);
  await vi.waitFor(async()=>{const r=(await room()).rounds[0]!;expect(r.state).toBe('cancelled');expect(r.children.every(c=>!['queued','running','waiting'].includes(c.status))).toBe(true);});
  expect(cancelled).toBe(active);expect((await room()).rounds[0]!.posts.some(p=>p.kind==='summary')).toBe(false);
},30000);
it('取消根任务时，正在运行的孙岗位和等待它的父岗位一起收尾',async()=>{
  const s=gw.gw.services,adapter=s.agents.get('fake')!,spawn=adapter.spawn.bind(adapter),started=testGate();
  vi.spyOn(adapter,'spawn').mockImplementation(async options=>{
    const conn=await spawn(options),prompt=conn.prompt.bind(conn);
    conn.prompt=async(input,signal)=>{
      const match=input.text.match(/^协作输入 (.+)$/m);if(!match)return prompt(input,signal);
      const {roleId}=JSON.parse(match[1]!);
      if(roleId===ids[2]){
        started.open();
        await new Promise<void>(resolve=>{if(signal.aborted)resolve();else signal.addEventListener('abort',()=>resolve(),{once:true});});
        return {stopReason:'cancelled'};
      }
      const next=roleId===ids[0]?ids[1]:ids[2];
      options.host.update({kind:'message',messageId:'拆单',text:JSON.stringify({summary:'拆给'+next,delegates:[{roleId:next,prompt:'评估'+next}]})});
      options.host.update({kind:'message_done',messageId:'拆单'});return {stopReason:'end_turn'};
    };return conn;
  });
  await start({split:true});await started.wait;
  const active=(await room()).rounds[0]!;
  expect(active.children).toHaveLength(2);expect(active.children[1]?.parentId).toBe(active.children[0]?.taskId);
  expect(active.children.map(c=>c.status)).toEqual(['waiting','running']);
  await s.tasks.cancel(root);
  const r=(await room()).rounds[0]!;
  expect(r.state).toBe('cancelled');expect(r.children.map(c=>c.status)).toEqual(['paused','paused']);
  expect(r.posts.some(p=>p.kind==='summary')).toBe(false);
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
    const marker='fixture-sensitive-value-in-review';
    await s.secrets.save(marker);
    s.events.append({taskId:child.id,sessionId:null,type:'message.user',data:{messageId:'截断检查',text:'a'.repeat(3990)+marker+' 后续内容'}});
    const quote='只读选区的预算标记';
    const tail=s.events.lastSeq(),url='/tasks/'+child.id+'/side-chat';
    const answer=await api('POST',url,{question:'文件改了什么？',quote,file:'跳跃.txt'});
    expect(answer.status,answer.text).toBe(201);expect(requests).toHaveLength(2);
    expect(JSON.stringify(requests[1])).not.toContain('fixture-se');expect(JSON.stringify(requests[1])).toContain('***');
    expect(requests[1]).not.toHaveProperty('tools');expect(JSON.stringify(requests[1])).toContain('差异专用文本');expect(JSON.stringify(requests[1])).toContain(quote);
    expect((await api('POST',url,{question:'超过侧聊请求上限'})).status).toBe(409);
    expect(requests).toHaveLength(2);expect(s.events.lastSeq()).toBe(tail);
  } finally {server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
},45000);
it('侧聊只读引用且单独持久化，不增加主任务事件、会话、账本、全文索引或草稿',async()=>{
  const s=gw.gw.services;
  const snapshot=()=>['events','sessions','task_memory','task_drafts','session_search_fts'].map(t=>s.db.get('SELECT count(*) AS n FROM '+t));
  const before=snapshot(),path='/tasks/'+root+'/side-chat';
  const reads=vi.spyOn(s.db,'all');
  const r=await api('POST',path,{question:'侧聊专用问题',quote:'跳跃曲线'});
  expect(r.status,r.text).toBe(201);expect(r.json.answer).toContain('跳跃曲线');
  const sideReads=reads.mock.calls.map(([sql])=>sql).filter(sql=>sql.includes('FROM side_threads'));
  expect(sideReads).toHaveLength(1);expect(sideReads[0]).toMatch(/ORDER BY rowid DESC LIMIT 6/);
  expect((await api('GET',path)).json).toEqual([r.json]);expect(snapshot()).toEqual(before);
  expect((await api('POST',path,{question:'查看文件',file:'../外部文件'})).status).toBeGreaterThanOrEqual(400);
  expect((await api('GET',path)).json).toHaveLength(1);
});
