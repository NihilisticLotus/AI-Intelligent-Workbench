import { closeTestBrowser } from './edge-test-exit.mts';
// 离线浏览器验收。每次使用临时项目、Gateway 和浏览器配置；仅连接回环地址。
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {CreateTaskBody,RoleInput} from '../../packages/protocol/src/index';
import {saveRole} from '../../packages/gateway/src/roles';
import {MemorySecretStore} from '../../packages/gateway/src/secrets';
import {testGate} from '../../packages/gateway/test/helpers';
import {startLanGateway} from '../../packages/gateway/test/fixtures/lan-gateway';

const root=mkdtempSync(path.join(tmpdir(),'aic-room-browser-'));
const browser=process.env.AIC_TEST_BROWSER || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync);
if (!browser) throw Error('请用 AIC_TEST_BROWSER 指定本机 Chromium 浏览器');
const projectDir=path.join(root,'project'),profile=path.join(root,'browser');
mkdirSync(projectDir);
const gitEnv={...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null'};
const git=(args:string[])=>execFileSync('git',args,{cwd:projectDir,env:gitEnv,stdio:'pipe',windowsHide:true});
git(['init','-b','main']);writeFileSync(path.join(projectDir,'jump.txt'),'跳跃力度 7.5\n');
git(['add','jump.txt']);git(['-c','user.name=验收','-c','user.email=fixture@example.invalid','commit','-m','初始曲线']);
const t=await startLanGateway({webDist:path.resolve(import.meta.dirname,'../../apps/web/dist'),secretStore:new MemorySecretStore()},path.join(root,'gateway'));
const s=t.gw.services,project=s.projects.create({name:'跳跃手感离线项目',path:projectDir});
for(const [i,name] of ['主策','数值设计','程序评审'].entries()) saveRole(s.db,RoleInput.parse({name,permission:i===0?'readonly':'ask',model:i===1?'demo-deep':'demo-fast'}));
const edge=spawn(browser,['--headless=new','--no-first-run','--disable-sync','--disable-background-networking','--disable-gpu','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
let socket:WebSocket|undefined;
let diagnose:()=>Promise<string>=async()=>'';
async function until<T>(test:()=>Promise<T>|T,label:string) {
  const deadline=Date.now()+30000;
  do { const value=await test();if(value)return value;await delay(100); } while(Date.now()<deadline);
  throw Error('等待超时：'+label+' '+await diagnose());
}
try {
  const portFile=path.join(profile,'DevToolsActivePort');
  await until(()=>existsSync(portFile),'浏览器启动');
  const debug='http://127.0.0.1:'+readFileSync(portFile,'utf8').split(/\r?\n/)[0];
  const tab=await (await fetch(debug+'/json/new?about:blank',{method:'PUT'})).json();
  const ws=socket=new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise<void>((resolve,reject)=>{ws.onopen=()=>resolve();ws.onerror=()=>reject(Error('浏览器连接失败'));});
  let seq=0;const pending=new Map<number,{resolve:(v:any)=>void;reject:(e:Error)=>void}>();
  const errors:string[]=[];
  let onRequestPaused:((request:{requestId:string;request:{method:string}})=>void)|undefined;
  ws.onmessage=event=>{
    const msg=JSON.parse(String(event.data)),p=pending.get(msg.id);
    if(p){pending.delete(msg.id);if(msg.error)p.reject(Error(msg.error.message));else p.resolve(msg.result);}
    if(msg.method==='Fetch.requestPaused')onRequestPaused?.(msg.params);
    if(msg.method==='Runtime.exceptionThrown')errors.push(msg.params.exceptionDetails.text);
  };
  const send=(method:string,params:object={})=>new Promise<any>((resolve,reject)=>{pending.set(++seq,{resolve,reject});ws.send(JSON.stringify({method,params,id:seq}));});
  async function evaluate(expression:string) {
    const r=await send('Runtime.evaluate',{expression,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description);return r.result.value;
  }
  const view='(Array.from(document.querySelectorAll("dialog[open]")).at(-1)||document)';
  diagnose=async()=>String(await evaluate(`JSON.stringify({view:(${view}.innerText??'').slice(-400),inputs:Array.from(${view}.querySelectorAll('input,textarea')).filter(x=>x.getClientRects().length).map(x=>[x.type,x.type==='checkbox'?x.checked:x.value.slice(0,40)])})`));
  const button=(label:string)=>`Array.from(${view}.querySelectorAll('button')).find(x=>x.getClientRects().length&&!x.disabled&&(x.innerText.trim()===${JSON.stringify(label)}||x.getAttribute('aria-label')===${JSON.stringify(label)}))`;
  async function click(selector:string) {
    const point=await until(()=>evaluate(`(()=>{const el=${selector};if(!el)return null;el.scrollIntoView({block:'nearest'});const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
      return el.contains(document.elementFromPoint(x,y))?{x,y}:null})()`),selector);
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
    for (const type of ['mousePressed','mouseReleased']) await send('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});
  }
  const press=(label:string)=>click(button(label));
  async function type(selector:string,value:string) {
    await until(async()=>{await click(selector);return evaluate('document.activeElement===('+selector+')');},'输入焦点 '+selector);
    await send('Input.insertText',{text:value});
  }
  const element=(selector:string)=>'document.querySelector('+JSON.stringify(selector)+')';
  const check=(expression:string)=>until(()=>evaluate('!!('+expression+')'),expression);
  const size=(width:number,height:number)=>send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<600});
  const shot=async(name:string)=>{const r=await send('Page.captureScreenshot',{format:'png'});writeFileSync(path.join(root,name+'.png'),Buffer.from(r.data,'base64'));};
  const navigate=async(hash:string)=>{await evaluate('location.hash='+JSON.stringify(hash));await delay(250);};
  await send('Runtime.enable');await send('Page.enable');await size(1380,900);
  s.auth.newPairingCode();
  await send('Page.navigate',{url:'http://127.0.0.1:'+t.port+'/#pair='+encodeURIComponent(t.code())});
  await check("document.querySelector('.app')");await navigate('#/new');
  await press('新建讨论室');await check(view+'.querySelectorAll("fieldset input").length===3');await type(element('#room-title'),'跳跃手感会审');
  await check(element('#room-title')+".value==='跳跃手感会审'");
  for (let i=0;i<3;i++) {
    const checkbox=view+'.querySelectorAll("fieldset input")['+i+']';
    await until(async()=>{
      if (await evaluate(checkbox+'?.checked')) return true;
      await click(checkbox);await delay(150);return evaluate(checkbox+'?.checked');
    },'选中岗位 '+i);
  }
  await press('创建讨论室');await click(element('.room-options input'));
  await type(element('#prompt'),'拆分跳跃手感评审，汇总验收条件。');await press('发送');
  await check("document.querySelector('.room-round')?.innerText.includes('已完成')");
  await click(element('.room-round summary'));await shot('room');
  const id=s.db.get<{task_id:string}>('SELECT task_id FROM rooms')!.task_id;
  const children=s.db.all<{task_id:string}>('SELECT task_id FROM task_links').map(c=>s.tasks.get(c.task_id));
  assert.equal(children.length,2);assert(children.every(c=>c.permission==='readonly'&&c.workspace?.kind==='worktree'));
  assert.equal(new Set([s.tasks.get(id),...children].map(t=>t.workspace?.path)).size,3);
  const count=(id:string)=>s.db.get<{n:number}>('SELECT COUNT(*) AS n FROM events WHERE task_id=?',id)!.n;
  await type(element('#prompt'),'保留已有草稿');await delay(1100);
  const before=count(id);
  // 控制离线回复的到达时间，覆盖发送后立即关掉并重开抽屉的操作。
  const adapter=s.agents.get('fake')!,spawnFake=adapter.spawn.bind(adapter);
  let asked=false;
  const answer=testGate();
  adapter.spawn=async options=>{
    const conn=await spawnFake(options),prompt=conn.prompt.bind(conn);
    conn.prompt=async(input,signal)=>{
      if(input.text.startsWith('侧聊演示 ')){asked=true;await answer.wait;}
      return prompt(input,signal);
    };return conn;
  };
  try {
    await press('侧聊');await type(element('#side-question'),'独立验收问题');await press('发送侧聊问题');
    await until(()=>asked,'侧聊问题抵达离线 Agent');await press('关闭');await press('侧聊');
    assert.equal(await evaluate(element('#side-question')+'.value'),'独立验收问题');
    assert.equal(await evaluate(view+'.querySelector("button.primary").disabled'),true);
    assert.equal(count(id),before);
    await check("getComputedStyle(document.querySelector('dialog.side-chat')).opacity==='1'");await shot('review-side-pending');
  } finally {answer.open();adapter.spawn=spawnFake;}
  await check('!!('+button('采纳到主任务草稿')+')');await shot('side-chat');await press('关闭');assert.equal(count(id),before);
  await send('Page.reload',{ignoreCache:true});await press('侧聊');await press('采纳到主任务草稿');
  await check("document.querySelector('#prompt')?.value.startsWith('保留已有草稿\\n\\n关于')");
  await until(()=>s.db.get<{text:string}>('SELECT text FROM task_drafts WHERE task_id=?',id)?.text.includes('独立验收问题'),'采纳草稿已保存');
  assert.equal(count(id),before);
  const roomHash=await evaluate('location.hash');
  const mode=element('.room-options select');
  const setSelect=async(selector:string,value:string)=>{await evaluate(`(()=>{const el=${selector};el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('change',{bubbles:true}));})()`);};
  async function submitRound(topic:string) {
    await click(element('#prompt'));
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'a',code:'KeyA',modifiers:2,windowsVirtualKeyCode:65});
    await send('Input.dispatchKeyEvent',{type:'keyUp',key:'a',code:'KeyA',modifiers:2,windowsVirtualKeyCode:65});
    await send('Input.insertText',{text:topic});await press('发送');
  }
  async function nextRound(topic:string,state='已完成') {
    await submitRound(topic);
    await check("Array.from(document.querySelectorAll('.room-round')).some(r=>r.querySelector('h3')?.textContent==="+JSON.stringify(topic)+"&&r.innerText.includes("+JSON.stringify(state)+"))");
    return s.db.get<{posts:string}>('SELECT posts FROM room_rounds WHERE room_id=? ORDER BY rowid DESC LIMIT 1',id)!.posts;
  }
  const members=JSON.parse(s.db.get<{members:string}>('SELECT members FROM rooms WHERE task_id=?',id)!.members) as {id:string}[];
  await setSelect(mode,'mention');await check("document.querySelectorAll('.room-options select').length===2");
  await setSelect("document.querySelectorAll('.room-options select')[1]",members[1]!.id);
  assert.deepEqual(JSON.parse(await nextRound('只请数值设计回答')).map((p:{roleId:string})=>p.roleId),[members[1]!.id]);
  await setSelect(mode,'review');
  assert.deepEqual(JSON.parse(await nextRound('请所有岗位分别给出意见')).map((p:{roleId:string})=>p.roleId),[...members.map(m=>m.id),members[0]!.id]);

  // 用可控离线回复在同一网页确认请示浮出、停止后的子任务状态及下一轮可用性。
  let workingChild=false;
  adapter.spawn=async options=>{
    const conn=await spawnFake(options),prompt=conn.prompt.bind(conn);
    conn.prompt=async(input,signal)=>{
      const data=input.text.match(/^协作输入 (.+)$/m);
      if(data){
        const {topic,stage}=JSON.parse(data[1]!);
        if(stage==='讨论'&&topic==='需要制作人确认预算'){
          options.host.update({kind:'message',messageId:'question',text:JSON.stringify({question:'本轮预算选哪一档？'})});
          options.host.update({kind:'message_done',messageId:'question'});
          return {stopReason:'end_turn'};
        }
        if(stage==='讨论'&&topic.includes('浏览器停止父任务')){
          workingChild=true;
          await new Promise<void>(resolve=>{if(signal.aborted)resolve();else signal.addEventListener('abort',()=>resolve(),{once:true});});
          return {stopReason:'cancelled'};
        }
      }
      return prompt(input,signal);
    };return conn;
  };
  try {
    await setSelect(mode,'mention');
    await setSelect("document.querySelectorAll('.room-options select')[1]",members[1]!.id);
    await nextRound('需要制作人确认预算','待制作人处理');
    await check("Array.from(document.querySelectorAll('.room-round section')).some(el=>el.innerText.includes('请示制作人')&&el.innerText.includes('本轮预算选哪一档'))");
    await evaluate("Array.from(document.querySelectorAll('.room-round')).at(-1).scrollIntoView({block:'center'})");
    await check("Array.from(document.querySelectorAll('.room-round')).at(-1).querySelector('details summary').textContent.includes('0/1')");
    await shot('review-question');
    await setSelect(mode,'lead');
    const splitControl=element('.room-options input');
    if(!await evaluate(splitControl+'.checked'))await click(splitControl);
    await submitRound('浏览器停止父任务');
    await until(()=>workingChild,'子岗位进入活动状态');await press('停止讨论');
    await check("Array.from(document.querySelectorAll('.room-round')).at(-1)?.innerText.includes('已停止')");
    const stopped=s.db.get<{id:string;posts:string}>("SELECT id,posts FROM room_rounds WHERE room_id=? AND state='cancelled' ORDER BY rowid DESC LIMIT 1",id)!;
    assert(s.db.all<{status:string}>('SELECT t.status FROM tasks t JOIN task_links l ON l.task_id=t.id WHERE l.round_id=?',stopped.id).every(c=>c.status==='paused'));
    assert(!JSON.parse(stopped.posts).some((p:{kind:string})=>p.kind==='summary'));
    await click(splitControl);
    assert.deepEqual(JSON.parse(await nextRound('仅主理人回复')).map((p:{roleId:string})=>p.roleId),[members[0]!.id]);
  } finally {adapter.spawn=spawnFake;}

  // 在主线发送已发起、尚未确认的窗口点采纳，草稿和侧聊回答都应保留。
  let pausedRequest='';
  onRequestPaused=event=>{
    if(event.request.method==='POST' && new URL(event.request.url).pathname === '/api/v1/tasks/'+id+'/room')pausedRequest=event.requestId;
    else void send('Fetch.continueRequest',{requestId:event.requestId});
  };
  await send('Fetch.enable',{patterns:[{urlPattern:'*/api/v1/tasks/'+id+'/room*',requestStage:'Request'}]});
  try {
    await submitRound('发送中核对草稿');
    await until(()=>pausedRequest,'主线发送暂缓确认');
    await press('侧聊');await press('采纳到主任务草稿');
    await check(view+".querySelector('[role=alert]')?.textContent.includes('请等主输入框可编辑')");
    assert.equal(await evaluate(element('#prompt')+'.value'),'发送中核对草稿');
    assert.equal(await evaluate(element('#prompt')+'.disabled'),true);
    await press('关闭');
  } finally {
    if(pausedRequest)await send('Fetch.continueRequest',{requestId:pausedRequest});
    await send('Fetch.disable');onRequestPaused=undefined;
  }
  await check("Array.from(document.querySelectorAll('.room-round')).at(-1)?.innerText.includes('发送中核对草稿')&&Array.from(document.querySelectorAll('.room-round')).at(-1)?.innerText.includes('已完成')");
  assert(!s.events.completedMessages(id,100,0,true).some(m=>m.text.includes('独立验收问题')));
  for(const width of [360,430]) for(const theme of ['light','dark']) {
    await size(width,830);await navigate('#/settings');
    await click('document.querySelectorAll("input[name=theme]")['+(theme==='light'?1:0)+']');
    await navigate(roomHash);await check("document.querySelector('.room-round')");
    const cover=element('aside.side button[aria-label="收起右侧面板"]');
    if (await evaluate('!!('+cover+')')) await click(cover);
    assert.equal(await evaluate('document.documentElement.dataset.theme'),theme);
    assert((await evaluate('document.documentElement.scrollWidth'))<=width);
    await press('侧聊');await check('!!('+button('采纳到主任务草稿')+')');
    assert((await evaluate(view+'.scrollWidth'))<=width);
    if(width===360&&theme==='light'||width===430&&theme==='dark')await shot('mobile-'+width+'-'+theme);
    await press('关闭');
  }
  await size(1380,900);
  const task=await s.tasks.create(CreateTaskBody.parse({projectId:project.id,agent:'fake',permission:'ask',prompt:'核对跳跃参数'}));
  await until(()=>s.tasks.get(task.id).status==='waiting','主任务进入待审批');
  writeFileSync(path.join(s.tasks.get(task.id).workspace!.path!,'jump.txt'),'跳跃力度 8.2\n');
  // 把测试写文件对应的改动事件落库，再记录侧聊开始前的主线边界。
  await s.tasks.refreshChanges(task.id);
  const activeCount=count(task.id), activeSeq=s.events.lastSeq();
  await navigate('#/t/'+task.id);
  const message=element('.msg .text');
  await check(message);await evaluate(message+".scrollIntoView({block:'center'})");await delay(300);
  await evaluate(`(()=>{const el=${message},range=document.createRange();range.selectNodeContents(el);const sel=getSelection();sel.removeAllRanges();sel.addRange(range);el.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));})()`);
  await check('!!('+button('在侧边聊天中提问')+')');
  await press('在侧边聊天中提问');await check(view+'.querySelector("blockquote")');
  await check("Array.from("+view+".querySelectorAll('select option')).some(o=>o.value==='jump.txt')");
  await evaluate(`(()=>{const el=${view}.querySelector('select');el.value='jump.txt';el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await type(element('#side-question'),'核对所选文本与跳跃文件');
  await press('发送侧聊问题');await check('!!('+button('采纳到主任务草稿')+')');
  assert.equal(count(task.id),activeCount,JSON.stringify(s.events.read({taskId:task.id,after:activeSeq,limit:20}).map(e=>e.type)));
  assert.equal(s.tasks.get(task.id).status,'waiting');
  assert.equal(s.db.get<{file:string}>("SELECT json_extract(entry,'$.file') AS file FROM side_threads WHERE task_id=?",task.id)?.file,'jump.txt');
  await shot('side-reference');await press('关闭');await s.tasks.cancel(task.id);
  assert.deepEqual(errors,[]);console.log('浏览器验收通过。讨论室事件数 '+before+'，截图目录 '+root);
} finally {
  socket?.close();
  try { await closeTestBrowser(edge, profile); } finally { await t.stop(); }
}
