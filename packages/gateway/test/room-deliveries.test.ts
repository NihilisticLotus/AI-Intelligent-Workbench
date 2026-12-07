import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {RoleInput} from '@aic/protocol';
import {writeFileSync} from 'node:fs';
import path from 'node:path';
import {getRole,saveRole} from '../src/roles';
import {RoomLedger} from '../src/room-work';
import {openDb,SCHEMA_VERSION} from '../src/db';
import {restoreV38} from './fixtures/schema-v31';
import {MemorySecretStore} from '../src/secrets';
import {makeProject,startGw,testGate,type TestGw} from './helpers';

let gw:TestGw,token:string,root:string,roles:string[],project:{id:string;path:string};
const api=(method:string,route:string,body?:unknown)=>gw.api(method,route,{token,body});
beforeEach(async()=>{
  gw=await startGw({secretStore:new MemorySecretStore()});token=await gw.pair();
  await api('PATCH','/agents/fake',{concurrencyLimit:4});
  project=await makeProject(gw,token);
  roles=['主理人','数值','程序','QA'].map(name=>saveRole(gw.gw.services.db,RoleInput.parse({name,agent:'fake'})).id);
});
afterEach(async()=>{await gw.stop();vi.restoreAllMocks();});

type Order={roleId:string;prompt:string;workKey:string;needs?:string[];file?:string};
const orders=():Order[]=>[
  {roleId:roles[1]!,prompt:'调整闪避配表',workKey:'balance',file:'dodge.csv'},
  {roleId:roles[2]!,prompt:'修改程序判定',workKey:'code',file:'dodge.ts'},
  {roleId:roles[3]!,prompt:'核对两项材料',workKey:'qa',needs:['balance','code']},
];

async function start(batch:Order[],lastRole?:string,ask=false){
  const room=await api('POST','/rooms',{projectId:project.id,title:'闪避验版',roleIds:roles,leadId:roles[0]});
  expect(room.status).toBe(201);root=room.json.taskId;
  const adapter=gw.gw.services.agents.get('fake')!,spawn=adapter.spawn.bind(adapter);
  const gate=testGate(),calls:{role:string;text:string}[]=[];
  const service=gw.gw.services.tasks,roomTurn=service.roomTurn.bind(service);
  vi.spyOn(service,'roomTurn').mockImplementation(async(task,...args)=>{
    if(lastRole && service.get(task).roleId===lastRole)await gate.wait;
    return roomTurn(task,...args);
  });
  vi.spyOn(adapter,'spawn').mockImplementation(async opts=>{
    const conn=await spawn(opts);
    conn.prompt=async(input,signal)=>{
      const {roleId,stage}=JSON.parse(input.text.match(/^协作输入 (.+)$/m)![1]!);
      calls.push({role:roleId,text:input.text});

      if(signal.aborted)return {stopReason:'cancelled'};
      if(roleId===roles[1]){
        writeFileSync(path.join(opts.cwd,'dodge.csv'),'name,frames\ndodge,8\n');
        writeFileSync(path.join(opts.cwd,'notes.txt'),'仅在数值副本的材料');
        writeFileSync(path.join(opts.cwd,'restricted.csv'),'password,value\ndemo,private\n');
      }
      if(roleId===roles[2])writeFileSync(path.join(opts.cwd,'dodge.ts'),'export const frames = 8;\n');
      const reply=stage==='拆单'?{summary:'分工',delegates:batch,parallel:true}:ask && roleId===roles[1]?{question:'是否采用 8 帧？'}:{summary:roleId===roles[3]?'两份材料一致':'完成工作'};
      opts.host.update({kind:'message',messageId:'result',text:JSON.stringify(reply)});opts.host.update({kind:'message_done',messageId:'result'});
      return {stopReason:'end_turn'};
    };return conn;
  });
  const turn=await api('POST','/tasks/'+root+'/room',{text:'验证闪避',mode:'lead',split:true});
  expect(turn.status).toBe(202);
  const round=turn.json.rounds.at(-1).id as string;
  const route='/tasks/'+root+'/room/rounds/'+round;
  const state=async()=>(await api('GET',route+'/deliveries')).json;
  return {gate,calls,round,route,state};
}

it('内置演示 Agent 从普通主理人入口完成具名岗位验版',async()=>{
  const created=await api('POST','/rooms',{projectId:project.id,title:'离线验版',roleIds:roles,leadId:roles[0]});
  const route='/tasks/'+created.json.taskId+'/room';
  const res=await api('POST',route,{text:'让 QA 等数值和程序交付后验版',mode:'lead',split:true});
  expect(res.status).toBe(202);
  const round=route+'/rounds/'+res.json.rounds.at(-1).id;
  await vi.waitFor(async()=>expect((await api('GET',round+'/work')).json.open).toBe(false),{timeout:22000});
  const qa=(await api('GET',round+'/deliveries')).json.jobs.find((j:{roleId:string})=>j.roleId===roles[3]);
  expect(qa.reviewed).toBe(true);expect(qa.inputs.map((i:{kind:string})=>i.kind)).toEqual(['summary','summary']);
},30000);

it('v38 旧轮迁移两次开库保留尝试，不凭历史发言生成交付',async()=>{
  const {round,route}=await start([]);
  await vi.waitFor(async()=>expect((await api('GET',route+'/work')).json.open).toBe(false),{timeout:10000});
  await gw.gw.close();
  const file=path.join(gw.dataDir,'data.db'),old=openDb(file);
  const original=old.all('SELECT id,reply FROM room_attempts WHERE round_id=?',round);
  expect(original).toHaveLength(1);
  try{old.exec(restoreV38);}finally{old.close();}
  for(let i=0;i<2;i++){
    const db=openDb(file);
    try{
      expect(db.get('PRAGMA user_version')).toEqual({user_version:SCHEMA_VERSION});
      expect(db.all('SELECT id,reply FROM room_attempts WHERE round_id=?',round)).toEqual(original);
      expect(db.all('SELECT * FROM room_jobs')).toEqual([]);expect(db.all('PRAGMA foreign_key_check')).toEqual([]);
    }finally{db.close();}
  }
});

it('一支交付一支请示后重启，只消费新尝试，迟到的旧报告不能替换交付',async()=>{
  const {state,round,route}=await start(orders(),undefined,true);
  await vi.waitFor(async()=>{
    expect((await state()).jobs.find((j:{key:string})=>j.key==='code')?.version).toBeTruthy();
    expect((await api('GET',route+'/work')).json.questions).toHaveLength(1);
  },{timeout:15000});
  const original=gw,code=(await state()).jobs.find((j:{key:string})=>j.key==='code');
  const q=(await api('GET',route+'/work')).json.questions[0];
  await original.gw.close();
  gw=await startGw({secretStore:new MemorySecretStore()},original.dataDir);
  try{
    expect((await api('POST',route+'/questions/'+q.id+'/answer',{revision:q.revision,requestId:'同意配表',text:'8 帧'})).status).toBe(200);
    await vi.waitFor(async()=>expect((await state()).jobs.find((j:{key:string})=>j.key==='qa')?.reviewed).toBe(true),{timeout:20000});
    const jobs=(await state()).jobs,source=jobs.find((j:{key:string})=>j.key==='balance');
    expect(jobs.find((j:{key:string})=>j.key==='code').attemptId).toBe(code.attemptId);
    expect(source.attemptId).not.toBe(q.attemptId);
    const ledger=new RoomLedger(gw.gw.services,root,round),old=ledger.read(q.attemptId);
    expect(()=>ledger.complete(old,{summary:'旧报告',progress:true,delegates:[],parallel:false},()=>{},'',undefined,
      {version:'0'.repeat(64),preview:'旧材料',reason:''})).toThrow();
    expect(()=>ledger.complete(old,{question:'迟到的请示',progress:true,delegates:[],parallel:false},()=>{},'数值')).toThrow();
    expect((await state()).jobs.find((j:{key:string})=>j.key==='balance').version).toBe(source.version);
    const role=getRole(gw.gw.services.db,source.roleId);
    saveRole(gw.gw.services.db,{...role,enabled:false},role.id);
    const qa=(await state()).jobs.find((j:{key:string})=>j.key==='qa');
    expect(qa.outdated).toBe(true);expect(qa.inputs).toHaveLength(2);
    expect(qa.excerpts.map((e:{key:string})=>e.key)).not.toContain('balance');
    expect(gw.gw.services.db.get<{n:number}>('SELECT count(*) AS n FROM room_inputs')!.n).toBe(1);
  }finally{await gw.stop();gw=original;}
},45000);

it('回收来源副本后保留原结论，撤销来源权限后只保留实收指纹',async()=>{
  const {route,state}=await start(orders());
  await vi.waitFor(async()=>expect((await api('GET',route+'/work')).json.open).toBe(false),{timeout:20000});
  const jobs=(await state()).jobs,balance=jobs.find((j:{key:string})=>j.key==='balance');
  const before=jobs.find((j:{key:string})=>j.key==='qa');
  expect(before.conclusion).toBe('两份材料一致');
  expect((await api('POST','/tasks/'+balance.taskId+'/discard')).status).toBe(200);
  const qa=async()=>(await state()).jobs.find((j:{key:string})=>j.key==='qa');
  const retired=await qa();
  expect(retired.inputs).toEqual(before.inputs);expect(retired.outdated).toBe(true);
  expect(retired.excerpts.map((entry:{key:string})=>entry.key)).toEqual(['code']);
  expect(retired.conclusion).toBe(before.conclusion);
  const role=getRole(gw.gw.services.db,balance.roleId);
  saveRole(gw.gw.services.db,{...role,enabled:false},role.id);
  const revoked=await qa();
  expect(revoked.inputs).toEqual(before.inputs);expect(revoked.conclusion).toBe('');
  expect(revoked.excerpts.map((entry:{key:string})=>entry.key)).toEqual(['code']);
},35000);

it.each(['自依赖','间接环','跨轮标识','同标识冲突'])('整批拒绝%s，保留零条子任务和模型调用',async problem=>{
  const batch=orders();
  if(problem==='自依赖')batch[1]!.needs=['code'];
  if(problem==='间接环')batch[0]!.needs=['qa'];
  if(problem==='跨轮标识'){
    const prior=await start([{...orders()[0]!,workKey:'other-round-work'}]);
    await vi.waitFor(async()=>expect((await api('GET',prior.route+'/work')).json.open).toBe(false),{timeout:10000});
    vi.restoreAllMocks();
    batch[2]!.needs=['other-round-work'];
  }
  if(problem==='同标识冲突')batch[1]!.workKey='balance';
  const {round,calls,state}=await start(batch);
  await vi.waitFor(()=>expect(gw.gw.services.db.get<{open:number}>('SELECT open FROM team_rounds WHERE round_id=?',round)!.open).toBe(0),{timeout:10000});
  expect(calls.map(c=>c.role)).toEqual([roles[0]]);
  expect((await state()).jobs).toHaveLength(0);
  expect(gw.gw.services.db.get<{n:number}>('SELECT count(*) AS n FROM task_links WHERE round_id=?',round)!.n).toBe(0);
},20000);

it.each(['缺文件','含受保护内容'])('%s 的材料保持不可读，QA 不会启动',async scenario=>{
  const batch=orders();
  batch[0]!.file=scenario==='缺文件'?'missing.csv':'restricted.csv';
  const {route,calls,state}=await start(batch);
  await vi.waitFor(async()=>expect((await api('GET',route+'/work')).json.attempts.some((a:{state:string})=>a.state==='blocked')).toBe(true),{timeout:25000});
  const job=(await state()).jobs.find((j:{key:string})=>j.key==='balance');
  expect(job.current).toBeNull();expect(job.preview).toBe('');
  expect(calls.filter(c=>c.role===roles[3])).toHaveLength(0);
  expect((await api('POST','/tasks/'+root+'/room/stop')).status).toBe(200);
},35000);

it('排队中换版先阻止派发，电脑选定新版本后才按指纹继续',async()=>{
  const s=gw.gw.services,acquire=s.agentSvc.acquire.bind(s.agentSvc),entered=testGate(),release=testGate();
  vi.spyOn(s.agentSvc,'acquire').mockImplementation(async(...args)=>{
    const id=args[3]?.taskId;
    if(id&&s.tasks.get(id).roleId===roles[3]){entered.open();await release.wait;}
    return acquire(...args);
  });
  const {route,calls,state}=await start(orders());
  try{
    await entered.wait;
    const source=(await state()).jobs.find((j:{key:string})=>j.key==='balance');
    writeFileSync(path.join(s.tasks.get(source.taskId).workspace!.path!,'dodge.csv'),'name,frames\ndodge,6\n');
  }finally{release.open();}
  await vi.waitFor(async()=>expect((await api('GET',route+'/work')).json.attempts.some((a:{state:string})=>a.state==='blocked')).toBe(true),{timeout:12000});
  expect(calls.filter(c=>c.role===roles[3])).toHaveLength(0);
  const source=(await state()).jobs.find((j:{key:string})=>j.key==='balance');
  const select=route+'/deliveries/balance/select',body={attemptId:source.attemptId,previous:source.version,version:source.current};
  expect((await api('POST',select,{...body,attemptId:'迟到的旧尝试'})).status).toBe(409);
  expect((await api('POST',select,{...body,previous:'0'.repeat(64)})).status).toBe(409);
  expect((await api('POST',select,body)).status).toBe(200);
  const attempt=(await api('GET',route+'/work')).json.attempts.find((a:{state:string})=>a.state==='blocked');
  expect((await api('POST',route+'/work/'+attempt.taskId+'/resume',{attemptId:attempt.id,revision:attempt.revision,requestId:'继续验版'})).status).toBe(200);
  await vi.waitFor(async()=>expect((await state()).jobs.find((j:{key:string})=>j.key==='qa').reviewed).toBe(true),{timeout:15000});
  const qa=calls.filter(c=>c.role===roles[3]);expect(qa).toHaveLength(1);expect(qa[0]!.text).toContain('dodge,6');
  expect((await state()).jobs.find((j:{key:string})=>j.key==='qa').inputs[0].version).toBe(source.current);
},55000);

it.each(['worktree','copy'])('两份固定版本到齐才派发 QA 一次，保留旧版依据 %s',async kind=>{
  if(kind==='worktree'){
    const git=gw.gw.services.workspaces.git;
    await git.checked(['init','-b','main'],{cwd:project.path});
    await git.checked(['commit','--allow-empty','-m','验版基线'],{cwd:project.path});
  }
  const batch=orders(),last=kind==='copy'?1:2;
  const {gate,calls,state}=await start([...batch,batch[0]!],roles[last]);
  try{
    await vi.waitFor(async()=>expect((await state()).jobs?.filter((j:{version:string|null})=>j.version)).toHaveLength(1),{timeout:15000});
    expect(calls.filter(c=>c.role===roles[3])).toHaveLength(0);
  }finally{gate.open();}
  await vi.waitFor(async()=>expect((await state()).jobs.find((j:{key:string})=>j.key==='qa')?.reviewed).toBe(true),{timeout:15000});
  const jobs=(await state()).jobs,qa=jobs.find((j:{key:string})=>j.key==='qa');
  expect(jobs).toHaveLength(3);expect(qa.inputs).toHaveLength(2);
  expect(calls.filter(c=>c.role===roles[3])).toHaveLength(1);
  const prompt=calls.find(c=>c.role===roles[3])!.text;
  expect(prompt).toContain('dodge,8');expect(prompt).toContain('export const frames');expect(prompt).not.toContain('仅在数值副本的材料');
  const prod=jobs.find((j:{key:string})=>j.key==='balance');
  expect(gw.gw.services.tasks.get(prod.taskId).workspace!.kind).toBe(kind);
  writeFileSync(path.join(gw.gw.services.tasks.get(prod.taskId).workspace!.path!,'dodge.csv'),'name,frames\ndodge,6\n');
  const after=(await state()).jobs.find((j:{key:string})=>j.key==='qa');
  expect(after.outdated).toBe(true);expect(after.inputs).toEqual(qa.inputs);
  expect(after.conclusion).toBe('两份材料一致');
  expect(after.excerpts.find((e:{key:string})=>e.key==='balance').text).toContain('dodge,8');
  expect(gw.gw.services.tasks.get(qa.taskId).permission).toBe('readonly');
},45000);
