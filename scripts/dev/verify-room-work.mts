// 两个独立的浏览器设备会话分别从本机与配对监听进入同一轮，模型只用离线夹具。
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {RoleInput} from '../../packages/protocol/src/index';
import {saveRole} from '../../packages/gateway/src/roles';
import {MemorySecretStore} from '../../packages/gateway/src/secrets';
import {startLanGateway,LAN_SELECTION,LAN_ALIAS} from '../../packages/gateway/test/fixtures/lan-gateway';
import {edgePages,until} from './edge-test-page.mts';
import {closeTestBrowser} from './edge-test-exit.mts';
import {testGate} from '../../packages/gateway/test/helpers';
import {verifyDeliveries} from './room-deliveries-check.mts';

const root=mkdtempSync(path.join(tmpdir(),'aic-room-work-'));
const profile=path.join(root,'edge'),dir=path.join(root,'project');mkdirSync(dir);
const t=await startLanGateway({secretStore:new MemorySecretStore(),webDist:path.resolve(import.meta.dirname,'../../apps/web/dist')},path.join(root,'gateway'));
const launchEdge=()=>spawn(process.env.AIC_TEST_BROWSER??path.join(process.env['ProgramFiles(x86)']!,'Microsoft/Edge/Application/msedge.exe'),
  ['--headless=new','--no-first-run','--disable-sync','--disable-background-networking','--disable-gpu','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],
  {windowsHide:true,stdio:'ignore'});
let edge=launchEdge();
async function debugOrigin(){
  const portFile=path.join(profile,'DevToolsActivePort');
  for(let attempt=0;;attempt++){
    await until(()=>existsSync(portFile)&&readFileSync(portFile,'utf8').includes('\n'),'Edge 启动');
    const origin='http://127.0.0.1:'+readFileSync(portFile,'utf8').split(/\r?\n/)[0];
    try{
      const response=await fetch(origin+'/json/version');
      assert.ok(response.ok);
      return origin;
    }catch(error){
      // Windows 偶尔为 Edge 分到 Fetch 的保留端口（如 6000）。让浏览器重新申请。
      if(attempt>=2 || !(error instanceof Error) || !(error.cause instanceof Error) || error.cause.message!=='bad port')throw error;
      await closeTestBrowser(edge,profile);
      rmSync(portFile,{force:true});edge=launchEdge();
    }
  }
}
const {page,errors,close}=edgePages(root);
const releaseAnswer=testGate();
try{
  const token=await t.pair(),s=t.gw.services;
  const project=s.projects.create({name:'闪避参数验证',path:dir});
  const roles=['主理人','数值','程序'].map(name=>saveRole(s.db,RoleInput.parse({name,agent:'fake',permission:'readonly'})).id);
  const created=await t.api('POST','/rooms',{token,body:{title:'闪避调参',projectId:project.id,roleIds:roles,leadId:roles[0]}});
  assert.equal(created.status,201,created.text);
  const room=created.json.taskId;
  const adapter=s.agents.get('fake')!,spawnFake=adapter.spawn.bind(adapter),calls:string[]=[];
  let budgetScenario=false;
  adapter.spawn=async opts=>{
    const conn=await spawnFake(opts),originalPrompt=conn.prompt.bind(conn);
    conn.prompt=async(input,signal)=>{
      if(input.text.startsWith('侧聊演示 '))return originalPrompt(input,signal);
      const {roleId,stage,topic}=JSON.parse(input.text.match(/^协作输入 (.+)$/m)![1]!);
      calls.push(roleId);
      const orders=[{roleId:roles[1],prompt:'检查无敌帧'},{roleId:roles[2],prompt:'检查参数边界'}];
      const reply=stage==='拆单'?{summary:'核对岗位参数',parallel:true,delegates:budgetScenario?orders.slice(0,1):orders}:
        topic==='检查无敌帧'?{question:'选择 6 帧还是 8 帧？',options:['6 帧','8 帧']}:
        topic==='检查参数边界'?{question:'要验证哪个输入？'}:{summary:'已完成核对'};
      opts.host.update({kind:'message',messageId:'fixture',text:JSON.stringify(reply)});
      opts.host.update({kind:'message_done',messageId:'fixture'});
      return {stopReason:'end_turn',usage:{inputTokens:12,outputTokens:8,totalTokens:20,thoughtTokens:null,cacheReadTokens:null,cacheWriteTokens:null}};
    };return conn;
  };
  const debug=await debugOrigin();
  const pc=await page(debug,1440),phone=await page(debug,390);
  // 关闭实际页面的 WS，保留页面和表单，随后允许用生产重连流程重新连接。
  await pc.send('Page.addScriptToEvaluateOnNewDocument',{source:`const NativeSocket=window.WebSocket;
    window.WebSocket=class extends NativeSocket {
      constructor(...args){if(window.holdRoomSocket)throw Error('验收期间暂时离线');super(...args);window.roomSocket=this;}
    };`});
  const local='http://127.0.0.1:'+t.port;
  s.auth.newPairingCode();await pc.send('Page.navigate',{url:local+'/#pair='+t.code()});await pc.check(pc.el('.app'));
  assert.equal((await t.api('PUT','/access/lan',{token,body:LAN_SELECTION})).status,200);
  const code=await t.api('POST','/pairing/local-code',{token});
  await phone.send('Page.navigate',{url:'http://'+LAN_ALIAS+':'+t.port});
  await phone.input('#lan-pair-code',code.json.code);await phone.press('配对');await pc.press('允许');await phone.check(phone.el('.app'));
  for(const p of [pc,phone]){await p.read('location.hash='+JSON.stringify('#/t/'+room));await p.check(p.el('.room-options'));}
  await pc.click(pc.el('.room-options input[type=checkbox]'));await pc.input('#prompt','调整闪避手感');await pc.press('发送');
  const forms="Array.from(document.querySelectorAll('form.room-question'))";
  const card=(name:string)=>forms+".find(f=>f.getAttribute('aria-label')==="+JSON.stringify(name+'的请示')+")";
  const active=(name:string)=>card(name)+"?.querySelector('button:not(:disabled)')";
  await phone.check(card('数值')+"?.querySelector('select')");
  await pc.check(card('程序')+"?.querySelector('textarea')");
  await pc.press('侧聊');
  await pc.input('#side-question','如果选择 8 帧会怎样？');
  await pc.press('发送侧聊问题');await pc.check(pc.button('采纳到主任务草稿'));await pc.press('关闭');
  s.events.append({type:'session.notice',taskId:room,sessionId:null,data:{level:'info',text:'构建通知建议选择 6 帧'}});
  assert.equal(s.db.get<{n:number}>("SELECT count(*) AS n FROM room_questions WHERE state='pending'")!.n,2);
  assert.equal(s.db.get<{n:number}>('SELECT count(*) AS n FROM room_work_receipts')!.n,0);
  await pc.press('等你处理：2 项');
  await pc.check("document.querySelectorAll('dialog .attention-item').length===2");
  await pc.click("Array.from(document.querySelectorAll('dialog .attention-item')).find(n=>n.innerText.includes('哪个输入'))?.querySelector('button')");
  await pc.check("document.activeElement==="+card('程序'));
  await pc.input('form[aria-label="程序的请示"] textarea','待定的电脑草稿');
  await pc.read('window.holdRoomSocket=true;window.roomSocket.close()');
  await pc.visible('正在同步问题，草稿已保留');
  assert.ok(await pc.read(card('程序')+".querySelector('button').disabled"));
  await pc.read('window.holdRoomSocket=false');
  await pc.check(active('程序'));
  assert.equal(await pc.read(card('程序')+".querySelector('textarea').value"),'待定的电脑草稿');
  await pc.read("document.documentElement.dataset.theme='light'");
  await pc.shot('team-desktop');
  await phone.read("document.documentElement.dataset.theme='dark'");
  await phone.click(card('数值')+".querySelector('select')");
  for(const key of ['End','Enter'])for(const type of ['keyDown','keyUp'])await phone.send('Input.dispatchKeyEvent',{type,key,windowsVirtualKeyCode:key==='End'?35:13});
  await phone.check(active('数值'));
  await pc.read(card('数值')+".querySelector('select').focus()");
  await pc.send('Page.bringToFront');
  for(const type of ['keyDown','keyUp'])await pc.send('Input.dispatchKeyEvent',{type,key:'ArrowDown',windowsVirtualKeyCode:40});
  await pc.check(active('数值'));
  const cleaner=s.longMemory.historyCleaner.bind(s.longMemory);
  let first=true;
  s.longMemory.historyCleaner=async id=>{
    if(first && id===room){first=false;await releaseAnswer.wait;}
    return cleaner(id);
  };
  await pc.click(active('数值'));
  await until(()=>!first,'桌面答复进入事务前的读取');
  await phone.click(active('数值'));
  await until(()=>phone.receipts.find(r=>r.path.endsWith('/answer')),'手机提交');
  assert.equal(phone.receipts.find(r=>r.path.endsWith('/answer'))!.status,200);
  releaseAnswer.open();s.longMemory.historyCleaner=cleaner;
  await until(()=>pc.receipts.some(r=>r.path.endsWith('/answer')&&r.status===409),'桌面收到争答回执');
  await pc.visible('已答复 · 8 帧');await phone.visible('已答复 · 8 帧');
  await phone.input('form[aria-label="程序的请示"] textarea','负数输入');
  await phone.send('Page.bringToFront');
  await phone.read(active('程序')+'.focus()');
  await phone.check('document.activeElement==='+active('程序'));
  for(const type of ['rawKeyDown','keyUp'])await phone.send('Input.dispatchKeyEvent',{type,key:' ',code:'Space',windowsVirtualKeyCode:32});
  await pc.visible('已答复 · 负数输入');await pc.visible('本页草稿');
  await phone.visible('已完成核对');
  await phone.check('document.documentElement.scrollWidth<=innerWidth+1');
  assert.ok(await phone.read("document.querySelector('.room-options select').disabled"));
  await phone.read(card('程序')+".scrollIntoView({block:'center'})");await phone.shot('team-paired');
  await phone.send('Page.reload');await phone.visible('已答复 · 负数输入');
  await until(()=>s.db.get("SELECT id FROM room_rounds WHERE room_id=? AND state='done'",room),'主理人汇总完成');
  const receipts=s.db.get<{n:number}>('SELECT count(*) AS n FROM room_work_receipts')!.n;
  assert.equal(receipts,2);assert.equal(calls.filter(x=>x===roles[1]).length,2);assert.equal(calls.filter(x=>x===roles[2]).length,2);
  const firstCalls=calls.length;
  assert.equal(firstCalls,6);
  // 第一轮从待办定位过程序岗位。另开一轮应自动显示新问题。
  budgetScenario=true;
  await pc.input('#prompt','验证额度恢复');await pc.press('发送');
  await pc.check(card('数值')+"?.querySelector('select')");
  await phone.check(card('数值')+"?.querySelector('select')");
  const cap=s.monitor.upsertRule({scope:'global',agent:null,period:'daily',enabled:true,
    enforcement:'block_unattended',maxTokens:1,maxCostMicros:null,currency:'USD'});
  await phone.click(card('数值')+".querySelector('select')");
  for(const key of ['End','Enter'])for(const type of ['keyDown','keyUp'])await phone.send('Input.dispatchKeyEvent',{type,key,windowsVirtualKeyCode:key==='End'?35:13});
  await phone.click(active('数值'));
  await pc.check(pc.button('继续此任务'));await phone.visible('待核对后继续');
  assert.ok(!await phone.read(phone.button('继续此任务')));
  assert.equal(calls.length-firstCalls,2);
  await pc.check("document.querySelector('.history-sync')?.innerText.includes('每日上限')");
  await pc.read("document.querySelector('.team-work').scrollIntoView({block:'center'})");await pc.shot('team-budget');
  // 另一岗位上一轮已交付，现在从班底删除。额度恢复后仍能续办数值原任务。
  assert.equal((await t.api('DELETE','/learning/roles/'+roles[2],{token})).status,200);
  s.monitor.deleteRule(cap.rule.id);
  await pc.press('继续此任务');
  await until(()=>s.db.get<{n:number}>("SELECT count(*) AS n FROM room_rounds WHERE room_id=? AND state='done'",room)!.n===2,'额度恢复后的原任务完成');
  assert.equal(calls.length-firstCalls,4);
  assert.equal(calls.slice(firstCalls).filter(role=>role===roles[2]).length,0);
  assert.equal(s.db.get<{n:number}>('SELECT count(*) AS n FROM room_work_receipts')!.n,4);
  await pc.check("Array.from(document.querySelectorAll('.team-work .room-work-row')).some(row=>row.innerText.includes('数值')&&row.innerText.includes('已完成'))");
  await pc.check("!document.querySelector('.history-sync') && !("+pc.button('停止讨论')+")");
  await pc.read("document.querySelector('.team-work').scrollIntoView({block:'center'})");await pc.shot('review-resumed');
  assert.deepEqual(errors,[]);
  console.log('ROOM_WORK_OK',JSON.stringify({root,receipts,calls:firstCalls,budgetCalls:calls.length-firstCalls}));
  await verifyDeliveries(t,token,project.id,pc,phone);
  assert.deepEqual(errors,[]);
}finally{
  releaseAnswer.open();
  close();
  try{await closeTestBrowser(edge,profile);}finally{await t.stop();}
}
