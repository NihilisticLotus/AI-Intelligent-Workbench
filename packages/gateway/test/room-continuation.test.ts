import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RoleInput, RoomWork } from '@aic/protocol';
import { getRole, saveRole } from '../src/roles';
import { openDb } from '../src/db';
import { restoreV37 } from './fixtures/schema-v31';
import path from 'node:path';
import { MemorySecretStore } from '../src/secrets';
import { makeProject, startGw, testGate, type TestGw } from './helpers';

let gw: TestGw, token: string, roomId: string, roles: string[];
let first:TestGw;
const api = (method:string, path:string, body?:unknown) => gw.api(method,path,{token,body});
beforeEach(async () => {
  gw=first=await startGw({secretStore:new MemorySecretStore()});
  token=await gw.pair();
  await api('PATCH','/agents/fake',{concurrencyLimit:3});
  const project=await makeProject(gw,token);
  const git=gw.gw.services.workspaces.git;
  await git.checked(['init','-b','main'],{cwd:project.path});
  await git.checked(['commit','--allow-empty','-m','离线工作树基线'],{cwd:project.path});
  roles=['主理人','数值','程序'].map(name=>saveRole(gw.gw.services.db,RoleInput.parse({name,agent:'fake'})).id);
  const room=await api('POST','/rooms',{projectId:project.id,title:'闪避调参',roleIds:roles,leadId:roles[0]});
  expect(room.status).toBe(201);
  roomId=room.json.taskId;
});
afterEach(async()=>{await gw.stop();if(gw!==first)await first.stop();vi.restoreAllMocks();});

function setup(twoQuestions:boolean,writeOnContinue=false) {
  const release=testGate(),calls:string[]=[];
  const s=gw.gw.services, adapter=s.agents.get('fake')!, spawn=adapter.spawn.bind(adapter);
  vi.spyOn(adapter,'spawn').mockImplementation(async opts=>{
    const conn=await spawn(opts);
    conn.prompt=async(input,signal)=>{
      const {stage,roleId,topic}=JSON.parse(input.text.match(/^协作输入 (.+)$/m)![1]!);
      calls.push(roleId);
      if(roleId===roles[2]) await Promise.race([release.wait,new Promise<void>(r=>{
        if(signal.aborted)r();else signal.addEventListener('abort',()=>r(),{once:true});
      })]);
      if(signal.aborted)return {stopReason:'cancelled'};
      if(writeOnContinue&&roleId===roles[1]&&topic.includes('制作人对此问题的答复')){
        await opts.host.requestPermission({toolId:'edit',title:'写入闪避配表',reason:'修改选择的帧数',detail:'dodge.csv',cwd:opts.cwd,
          operation:{tool:'edit',command:null,paths:['dodge.csv'],complete:true,deletion:false},
          options:[{id:'allow',kind:'allow_once',label:'允许一次'},{id:'reject',kind:'reject_once',label:'拒绝'}]},signal);
      }
      const reply=stage==='拆单'?{summary:'拆分',parallel:true,delegates:[
        {roleId:roles[1],prompt:'检查无敌帧'},{roleId:roles[2],prompt:'检查参数'}]}:
        roleId===roles[1] && topic==='检查无敌帧'?{question:'6 帧还是 8 帧？'}:
        twoQuestions && roleId===roles[2] && topic==='检查参数'?{question:'选择哪组参数？'}:{summary:'完成'+roleId};
      opts.host.update({kind:'message',messageId:'m',text:JSON.stringify(reply)});
      opts.host.update({kind:'message_done',messageId:'m'});
      return {stopReason:'end_turn',usage:{inputTokens:12,outputTokens:8,totalTokens:20,thoughtTokens:null,cacheReadTokens:null,cacheWriteTokens:null}};
    };
    return conn;
  });
  return {release,calls};
}
const base=()=>'/tasks/'+roomId+'/room';
async function begin(){
  const res=await api('POST',base(),{mode:'lead',split:true,text:'调整闪避手感'});
  expect(res.status,res.text).toBe(202);
  return res.json.rounds.at(-1).id as string;
}
const attention=async()=>(await api('GET','/attention')).json.items.filter((i:{roomId:string})=>i.roomId===roomId);
const work=async(round:string)=>RoomWork.parse((await api('GET',base()+'/rounds/'+round+'/work')).json);
async function waitingBranch(writeOnContinue=false){
  const fixture=setup(false,writeOnContinue);
  const round=await begin();
  fixture.release.open();
  await vi.waitFor(async()=>{
    const w=await work(round);
    expect(w.questions).toHaveLength(1);
    expect(w.attempts.some(a=>a.roleId===roles[2]&&a.state==='done')).toBe(true);
  },{timeout:15000});
  const q=(await work(round)).questions[0]!;
  return {...fixture,round,q,answerPath:base()+'/rounds/'+round+'/questions/'+q.id+'/answer'};
}
async function reopen(){
  await gw.gw.close();
  gw=await startGw({secretStore:new MemorySecretStore()},first.dataDir);
}
const answer={requestId:'唯一答复',revision:1,text:'8 帧'};
it.each([false,true])('岗位有独立请示，迟到的兄弟分支仍交付或请示 %s',async both=>{
  const {release,calls}=setup(both);
  try {
    const round=await begin();
    await vi.waitFor(async()=>expect((await attention()).length).toBe(1),{timeout:12000});
    release.open();
    await vi.waitFor(async()=>{
      const posts=(await api('GET',base())).json.rounds[0].posts;
      expect(posts.some((p:{roleId:string})=>p.roleId===roles[2])).toBe(true);
    },{timeout:5000});
    const items=await attention();
    expect(items).toHaveLength(both?2:1);
    const question=items.find((i:{summary:string})=>i.summary.includes('帧'));
    const path=base()+'/rounds/'+round+'/questions/'+question.questionId+'/answer';
    const body={requestId:'桌面请求',revision:1,text:'8 帧'};
    const other={...body,requestId:'第二台设备',text:'6 帧'};
    const device=await gw.pair('第二台设备');
    const [a,b]=await Promise.all([api('POST',path,body),gw.api('POST',path,{token:device,body:other})]);
    expect([a.status,b.status].sort()).toEqual([200,409]);
    expect((await gw.api('POST',path,{token:a.status===200?token:device,body:a.status===200?body:other})).json).toEqual(a.status===200?a.json:b.json);
    await vi.waitFor(()=>expect(calls.filter(r=>r===roles[1])).toHaveLength(2),{timeout:12000});
    expect(calls.filter(r=>r===roles[2])).toHaveLength(1);
    expect(await attention()).toHaveLength(both?1:0);
  } finally {release.open();}
},30000);

it('重启后答复原任务，保留已完成分支、副本和回执',async()=>{
  const {round,q,answerPath}=await waitingBranch();
  const workspace=gw.gw.services.tasks.get(q.taskId).workspace!.path;
  const before=(await work(round)).attempts.filter(a=>a.roleId===roles[2]);
  await reopen();
  expect(await attention()).toHaveLength(1);
  expect((await api('POST',base(),{mode:'lead',text:'新一轮'})).status).toBe(409);
  const reply=await api('POST',answerPath,answer);
  expect(reply.status,reply.text).toBe(200);
  await vi.waitFor(async()=>expect((await work(round)).open).toBe(false),{timeout:15000});
  const w=await work(round);
  expect(w.attempts.filter(a=>a.roleId===roles[2])).toEqual(before);
  expect(w.attempts.filter(a=>a.roleId===roles[1]).map(a=>[a.taskId,a.state])).toEqual([[q.taskId,'question'],[q.taskId,'done']]);
  expect(gw.gw.services.tasks.get(q.taskId).workspace?.path).toBe(workspace);
  expect((await api('POST',answerPath,answer)).json).toEqual(reply.json);
  expect((await api('POST',answerPath,{...answer,text:'改答复'})).status).toBe(409);
},35000);

it.each(['停用','额度','权限'] as const)('接受决定后按当前%s重新检查，恢复后才使用原入队意图',async kind=>{
  const {round,q,answerPath}=await waitingBranch(),s=gw.gw.services;
  const role=getRole(s.db,roles[1]!);
  let clear:()=>void;
  if(kind==='额度'){
    const cap=s.monitor.upsertRule({scope:'global',agent:null,period:'daily',enabled:true,enforcement:'block_unattended',maxTokens:1,maxCostMicros:null,currency:'USD'});
    clear=()=>{s.monitor.deleteRule(cap.rule.id);};
  }else{
    saveRole(s.db,{...role,...(kind==='停用'?{enabled:false}:{permission:'readonly'})},role.id);
    clear=()=>{saveRole(s.db,role,role.id);};
  }
  const reply=await api('POST',answerPath,answer);
  expect(reply.status).toBe(200);
  await vi.waitFor(async()=>expect((await work(round)).attempts.find(a=>a.id===reply.json.attemptId)?.state).toBe('blocked'),{timeout:5000});
  const a=(await work(round)).attempts.find(a=>a.id===reply.json.attemptId)!;
  const body={attemptId:a.id,revision:a.revision,requestId:'原任务续办'};
  const route=base()+'/rounds/'+round+'/work/'+q.taskId+'/resume';
  expect((await api('POST',route,body)).status).toBeGreaterThanOrEqual(400);
  clear();
  expect((await api('POST',route,{...body,attemptId:'旧尝试'})).status).toBe(409);
  expect((await api('POST',route,body)).json.attemptId).toBe(a.id);
  await vi.waitFor(async()=>expect((await work(round)).open).toBe(false),{timeout:15000});
},35000);

it('取消、设备撤销与错误归属的答复都不能唤醒岗位',async()=>{
  const {round,q,answerPath,calls}=await waitingBranch();
  const other=await gw.pair('可撤销设备');
  expect((await api('POST',answerPath.replace(base(),'/tasks/'+q.taskId+'/room'),answer)).status).toBe(404);
  const device=gw.gw.services.auth.listDevices(null).find(d=>d.name==='可撤销设备')!;
  gw.gw.services.auth.revoke(device.id,device.id);
  expect((await gw.api('POST',answerPath,{token:other,body:answer})).status).toBe(401);
  expect((await api('POST',base()+'/stop')).status).toBe(200);
  expect((await api('POST',answerPath,answer)).status).toBe(409);
  const stopped=await work(round);
  expect(stopped.questions[0]?.state).toBe('closed');
  expect(stopped.attempts.find(a=>a.id===q.attemptId)?.state).toBe('cancelled');
  expect(calls.filter(r=>r===roles[1])).toHaveLength(1);
},30000);

it('业务答复后写入仍需独立审批，取消原轮会排空待批回合',async()=>{
  const {answerPath,round,q}=await waitingBranch(true),s=gw.gw.services;
  expect((await api('POST',answerPath,answer)).status).toBe(200);
  await vi.waitFor(()=>expect(s.db.get("SELECT id FROM approvals WHERE task_id=? AND status='pending'",q.taskId)).toBeDefined(),{timeout:15000});
  expect((await work(round)).questions[0]?.answer).toBe('8 帧');
  await api('POST',base()+'/stop');
  expect(s.db.get("SELECT id FROM approvals WHERE task_id=? AND status='pending'",q.taskId)).toBeUndefined();
  expect((await work(round)).open).toBe(false);
},30000);

it('取消先于答复事务提交时，迟到的请求无续办回执',async()=>{
  const {answerPath,q,round}=await waitingBranch(),entered=testGate(),release=testGate();
  const service=gw.gw.services.longMemory,clean=service.historyCleaner.bind(service);
  vi.spyOn(service,'historyCleaner').mockImplementationOnce(async id=>{entered.open();await release.wait;return clean(id);});
  const response=api('POST',answerPath,answer);
  try{await entered.wait;await api('POST',base()+'/stop');}finally{release.open();}
  expect((await response).status).toBe(409);
  expect((await work(round)).attempts.some(a=>a.previousId===q.attemptId)).toBe(false);
},30000);

it('续办排队后收紧岗位权限，实际发送前再核验',async()=>{
  const {q,round,answerPath,calls}=await waitingBranch(),s=gw.gw.services;
  const gate=testGate(),queued=testGate(),acquire=s.agentSvc.acquire.bind(s.agentSvc);
  vi.spyOn(s.agentSvc,'acquire').mockImplementation(async(...args)=>{
    if(args[3]?.taskId===q.taskId){queued.open();await gate.wait;}
    return acquire(...args);
  });
  try{
    expect((await api('POST',answerPath,answer)).status).toBe(200);
    await queued.wait;
    expect((await work(round)).attempts.find(a=>a.previousId===q.attemptId)?.state).toBe('ready');
    const role=getRole(s.db,q.roleId);saveRole(s.db,{...role,permission:'readonly'},role.id);
  }finally{gate.open();}
  await vi.waitFor(async()=>expect((await work(round)).attempts.find(a=>a.previousId===q.attemptId)?.state).toBe('blocked'),{timeout:10000});
  expect(calls.filter(r=>r===q.roleId)).toHaveLength(1);
},30000);

it('续办失败但已确认收尾时，电脑可在原任务显式重试',async()=>{
  const {round,q,answerPath,calls}=await waitingBranch(),adapter=gw.gw.services.agents.get('fake')!;
  const spawn=adapter.spawn.bind(adapter);
  adapter.spawn=async opts=>{
    adapter.spawn=spawn;
    const conn=await spawn(opts);
    conn.prompt=async()=>({stopReason:'error'});
    return conn;
  };
  const receipt=await api('POST',answerPath,answer);
  expect(receipt.status).toBe(200);
  await vi.waitFor(async()=>expect((await work(round)).attempts.find(a=>a.id===receipt.json.attemptId)?.state).toBe('failed'),{timeout:10000});
  const a=(await work(round)).attempts.find(a=>a.id===receipt.json.attemptId)!;
  expect((await api('POST',base()+'/rounds/'+round+'/work/'+q.taskId+'/resume',{attemptId:a.id,revision:a.revision,requestId:'确认重试'})).status).toBe(200);
  await vi.waitFor(async()=>expect((await work(round)).open).toBe(false),{timeout:15000});
  expect((await work(round)).attempts.find(next=>next.previousId===a.id)).toMatchObject({taskId:q.taskId,state:'done'});
  expect(calls.filter(role=>role===roles[2])).toHaveLength(1);
},30000);

it('适配器未确认关闭时，保留未知尝试并封住重复派发',async()=>{
  const {round,q,answerPath,calls}=await waitingBranch(),adapter=gw.gw.services.agents.get('fake')!;
  const spawn=adapter.spawn.bind(adapter);
  adapter.spawn=async opts=>{
    const conn=await spawn(opts);
    const close=conn.close.bind(conn);
    conn.close=async()=>{conn.close=close;throw Error('验收中模拟收尾失败');};
    return conn;
  };
  const reply=await api('POST',answerPath,answer);
  expect(reply.status).toBe(200);
  await vi.waitFor(async()=>{
    const w=await work(round);
    expect(w.stopping).toBe(true);
    expect(w.attempts.find(a=>a.id===reply.json.attemptId)?.state).toBe('unknown');
  },{timeout:10000});
  expect((await api('POST',answerPath,answer)).json).toEqual(reply.json);
  expect((await api('POST',base(),{mode:'lead',text:'再开一轮'})).status).toBe(409);
  expect(calls.filter(role=>role===q.roleId)).toHaveLength(2);
},30000);

it.each(['ready','running','settled'] as const)('答复已入账后在派发边界 %s 恢复',async boundary=>{
  const {round,q}=await waitingBranch();
  await gw.gw.close();
  const db=openDb(path.join(gw.dataDir,'data.db'));
  try{
    db.tx(()=>{
      db.run("UPDATE room_questions SET state='answered',answer='8 帧',revision=2 WHERE id=?",q.id);
      db.run(`INSERT INTO room_attempts(id,round_id,task_id,role_id,stage,previous_id,state,settled)
        VALUES('续办',?,?,?,?,?,?,?)`,round,q.taskId,q.roleId,'讨论',q.attemptId,boundary==='ready'?'ready':'running',Number(boundary==='settled'));
    });
  }finally{db.close();}
  await reopen();
  if(boundary==='ready'){
    await vi.waitFor(async()=>expect((await work(round)).open).toBe(false),{timeout:15000});
    expect((await work(round)).attempts.find(a=>a.id==='续办')!.state).toBe('done');
  }else{
    const a=(await work(round)).attempts.find(a=>a.id==='续办')!;
    expect(a.state).toBe(boundary==='running'?'unknown':'failed');
    const route=base()+'/rounds/'+round+'/work/'+q.taskId+'/resume';
    const reply=await api('POST',route,{attemptId:a.id,revision:a.revision,requestId:'重试'});
    if(boundary==='running'){
      expect(reply.status).toBe(409);
      await api('POST',base()+'/stop');
      expect((await work(round)).open).toBe(true);
      expect((await work(round)).attempts.some(n=>n.previousId===a.id)).toBe(false);
    }else{
      expect(reply.status,reply.text).toBe(200);
      await vi.waitFor(async()=>expect((await work(round)).open).toBe(false),{timeout:15000});
      expect((await work(round)).attempts.at(-2)?.previousId).toBe(a.id);
    }
  }
},35000);

it('v37 迁移后旧轮仍可读且无可伪造的请示，重复开库保留记录',async()=>{
  const s=gw.gw.services;
  s.db.run("INSERT INTO room_rounds(id,room_id,text,mode,state,posts) VALUES('旧轮',?,'旧议题','lead','paused',?)",roomId,JSON.stringify([{taskId:roomId,roleId:roles[0],text:'旧请示',kind:'question',files:[]}]));
  await gw.gw.close();
  const file=path.join(gw.dataDir,'data.db'),old=openDb(file);
  try{old.exec(restoreV37);}finally{old.close();}
  for(let i=0;i<2;i++){
    const db=openDb(file);
    try{expect(db.get('PRAGMA user_version')).toEqual({user_version:38});expect(db.all('SELECT id FROM room_questions')).toEqual([]);}
    finally{db.close();}
  }
  await reopen();
  expect((await attention())[0]?.summary).toContain('旧请示');
  expect((await api('GET',base()+'/rounds/'+encodeURIComponent('旧轮')+'/work')).status).toBe(404);
});
