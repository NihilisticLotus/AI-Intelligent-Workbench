// 在已经配对的两个真实 Edge 页面中交付两支工作，再核对旧结论的实收版本。
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import path from 'node:path';
import {RoleInput} from '../../packages/protocol/src/index';
import {saveRole} from '../../packages/gateway/src/roles';
import {testGate,type TestGw} from '../../packages/gateway/test/helpers';
import {until,edgePages} from './edge-test-page.mts';

type Page=Awaited<ReturnType<ReturnType<typeof edgePages>['page']>>;
export async function verifyDeliveries(t:TestGw,token:string,projectId:string,pc:Page,phone:Page){
  const s=t.gw.services;
  const roles=['主理人','数值','程序','QA'].map(name=>saveRole(s.db,RoleInput.parse({name,agent:'fake',permission:'ask'})).id);
  const created=await t.api('POST','/rooms',{token,body:{title:'闪避版本核对',projectId,roleIds:roles,leadId:roles[0]}});
  assert.equal(created.status,201);const room=created.json.taskId;
  await t.api('PATCH','/agents/fake',{token,body:{concurrencyLimit:4}});
  const program=testGate(),queued=testGate(),runQA=testGate();
  const adapter=s.agents.get('fake')!,spawn=adapter.spawn.bind(adapter);
  // 普通复制副本按项目共用执行名额；在争取名额之前控制两支的先后顺序。
  const turn=s.tasks.roomTurn.bind(s.tasks);
  s.tasks.roomTurn=async(id,...args)=>{
    if(s.tasks.get(id).roleId===roles[2])await program.wait;
    return turn(id,...args);
  };
  const acquire=s.agentSvc.acquire.bind(s.agentSvc);
  s.agentSvc.acquire=async(...args)=>{
    const id=args[3]?.taskId;
    if(id && s.tasks.get(id).roleId===roles[3]){queued.open();await runQA.wait;}
    return acquire(...args);
  };
  const calls:{role:string;text:string}[]=[];
  adapter.spawn=async opts=>{
    const conn=await spawn(opts);
    conn.prompt=async(input,signal)=>{
      const {roleId,stage}=JSON.parse(input.text.match(/^协作输入 (.+)$/m)![1]!);
      calls.push({role:roleId,text:input.text});
      if(roleId===roles[1])writeFileSync(path.join(opts.cwd,'dodge.csv'),'name,frames\ndodge,8\n');
      if(roleId===roles[2]){

        writeFileSync(path.join(opts.cwd,'dodge.ts'),'export const frames = 8;\n');
      }
      const reply=stage==='拆单'?{summary:'QA 核对数值与程序的交付',parallel:true,delegates:[
        {roleId:roles[1],prompt:'闪避无敌帧配表',workKey:'balance',file:'dodge.csv'},
        {roleId:roles[2],prompt:'闪避判定差异',workKey:'code',file:'dodge.ts'},
        {roleId:roles[3],prompt:'核对闪避改动',workKey:'qa',needs:['balance','code']},
      ]}:{summary:roleId===roles[3]?'已核对配表与判定的版本差异':'已交付'};
      opts.host.update({kind:'message',messageId:'result',text:JSON.stringify(reply)});opts.host.update({kind:'message_done',messageId:'result'});
      return {stopReason:'end_turn'};
    };
    return conn;
  };
  const card=(role:string)=>"Array.from(document.querySelectorAll('.room-delivery')).find(el=>el.querySelector('strong')?.innerText.startsWith("+JSON.stringify(role+' ·')+"))";
  const uiButton=(role:string,label:string)=>"Array.from(("+card(role)+")?.querySelectorAll('button')??[]).find(b=>!b.disabled&&b.innerText==="+JSON.stringify(label)+")";
  try{
    for(const page of [pc,phone]){await page.read('location.hash='+JSON.stringify('#/t/'+room));await page.check(page.el('.room-options'));}
    await pc.click(pc.el('.room-options input[type=checkbox]'));await pc.input('#prompt','数值和程序先交付，再由 QA 核对版本');await pc.press('发送');
    await pc.check(card('数值')+"?.innerText.includes('已交付')");await phone.check(card('QA')+"?.innerText.includes('等待前置交付')");
    assert.equal(calls.filter(c=>c.role===roles[3]).length,0);
    program.open();await queued.wait;
    const producer=s.db.get<{task_id:string}>("SELECT task_id FROM room_jobs WHERE round_id IN(SELECT id FROM room_rounds WHERE room_id=?) AND work_key='balance'",room)!;
    const file=path.join(s.tasks.get(producer.task_id).workspace!.path!,'dodge.csv');
    writeFileSync(file,'name,frames\ndodge,6\n');runQA.open();
    await pc.check(pc.button('继续此任务'));await pc.click(card('数值')+".querySelector('summary')");
    await pc.check(card('数值')+"?.innerText.includes('交付版本已变化')");
    const waiting=s.db.get<{status:string}>("SELECT t.status FROM room_jobs j JOIN tasks t ON t.id=j.task_id JOIN room_rounds r ON r.id=j.round_id WHERE j.work_key='qa' AND r.room_id=?",room);
    assert.equal(waiting?.status,'paused');
    await pc.read(card('数值')+".scrollIntoView({block:'center',behavior:'instant'})");await pc.shot('review-version-changed');
    await phone.click(card('数值')+".querySelector('summary')");
    assert.ok(!await phone.read(uiButton('数值','选用当前版本')));
    await pc.click(uiButton('数值','选用当前版本'));
    const selection=await until(()=>pc.receipts.find(r=>r.path.endsWith('/balance/select')),'电脑选用新版本的服务端回执');
    assert.equal(selection.status,200);
    await pc.check("!Array.from(("+card('数值')+").querySelectorAll('button')).some(b=>b.innerText==='选用当前版本')");
    await pc.press('继续此任务');
    await pc.check(card('QA')+"?.innerText.includes('已核对材料')");
    await pc.click(card('数值')+".querySelector('summary')");await pc.click(card('QA')+".querySelector('summary')");
    await pc.check(card('QA')+"?.innerText.includes('dodge,6')");await pc.check(card('QA')+"?.innerText.includes('export const frames')");
    await pc.read(card('QA')+".scrollIntoView({block:'center'})");await pc.shot('deliveries-desktop');
    const qa=calls.filter(c=>c.role===roles[3]);assert.equal(qa.length,1);assert.ok(qa[0]!.text.includes('dodge,6'));
    await pc.read('window.holdRoomSocket=true;window.roomSocket.close()');
    await pc.visible('连接恢复后可重新核对材料。');
    // 重连时单独延后交付读取，确认上一连接缓存的摘录必须等读取成功才能重新显示。
    await pc.read(`(() => {
      const fetchReal=window.fetch.bind(window);
      const gate=new Promise(resolve=>{window.releaseDeliveryRead=resolve;});
      window.fetch=async(...args)=>{
        if(new URL(args[0]?.url??args[0],location.href).pathname.endsWith('/deliveries')){
          window.deliveryReadPending=true;await gate;
        }
        return fetchReal(...args);
      };
      window.restoreDeliveryRead=()=>{window.fetch=fetchReal;window.releaseDeliveryRead();};
      window.holdRoomSocket=false;
    })()`);
    try{
      await pc.check('window.deliveryReadPending');
      await pc.visible('正在核对交付依据…');
      assert.equal(await pc.read("document.querySelector('.room-deliveries')?.innerText.includes('dodge,6')"),false);
    }finally{await pc.read('window.restoreDeliveryRead()');}
    await pc.check(card('QA')+"?.innerText.includes('已核对材料')");
    if(!await pc.read(card('QA')+".querySelector('details').open"))await pc.click(card('QA')+".querySelector('summary')");
    await pc.check(card('QA')+"?.innerText.includes('dodge,6')");
    writeFileSync(file,'name,frames\ndodge,7\n');
    await phone.press('刷新依据');await phone.check(card('QA')+"?.innerText.includes('依据已更新')");
    await phone.send('Page.bringToFront');
    const summary=card('QA')+".querySelector('summary')";
    await phone.read(summary+".focus()");await phone.check("document.activeElement==="+summary);
    assert.equal(await phone.read(card('QA')+".querySelector('details').open"),false);
    for(const type of ['rawKeyDown','keyUp'])await phone.send('Input.dispatchKeyEvent',{type,key:' ',code:'Space',windowsVirtualKeyCode:32});
    await phone.check(card('QA')+"?.querySelector('details').open");
    await phone.check(card('QA')+"?.innerText.includes('dodge,6')");await phone.check('document.documentElement.scrollWidth<=innerWidth+1');
    await phone.check(card('QA')+"?.innerText.includes('当时的结论')");
    await phone.read(card('QA')+".scrollIntoView({block:'start',behavior:'instant'})");await phone.shot('deliveries-paired');
    await phone.click(card('QA')+".querySelector('details > div a')");
    await until(()=>phone.read('location.hash==='+JSON.stringify('#/t/'+producer.task_id)),'进入数值来源任务');
    const persisted=s.db.get<{n:number}>('SELECT count(*) AS n FROM room_inputs i JOIN room_attempts a ON a.id=i.attempt_id JOIN room_rounds r ON r.id=a.round_id WHERE r.room_id=?',room)!.n;
    assert.equal(persisted,1);assert.equal(calls.length,5);
    assert.equal((await t.api('POST','/tasks/'+producer.task_id+'/discard',{token})).status,200);
    await pc.press('刷新依据');
    await pc.check(card('数值')+"?.innerText.includes('交付材料不可读')");
    await pc.check(card('QA')+"?.innerText.includes('当前无法打开这份原始材料')");
    await pc.check(card('QA')+"?.innerText.includes('当时的结论')");
    await pc.check("!("+card('QA')+"?.innerText.includes('dodge,6'))");
    console.log('ROOM_DELIVERIES_OK',JSON.stringify({calls:calls.length,qaCalls:qa.length,inputs:2,oldFrames:6,currentFrames:7,recycledConclusion:true,reconnectVerified:true}));
  }finally{program.open();runQA.open();s.tasks.roomTurn=turn;s.agentSvc.acquire=acquire;adapter.spawn=spawn;}
}
