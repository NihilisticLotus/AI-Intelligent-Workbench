import { closeTestBrowser } from './edge-test-exit.mts';
// 长记录在真实 Edge 的首屏、滚动归位、离线审批与长会审验收。
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {RoleInput,Task} from '../../packages/protocol/src/index';
import {saveRole} from '../../packages/gateway/src/roles';
import {MemorySecretStore} from '../../packages/gateway/src/secrets';
import {startLanGateway} from '../../packages/gateway/test/fixtures/lan-gateway';
import {edgePages,until} from './edge-test-page.mts';

const root=mkdtempSync(path.join(tmpdir(),'aic-history-b-')), profile=path.join(root,'edge');
const gw=await startLanGateway({approvalTimeoutMs:10000,webDist:path.resolve(import.meta.dirname,'../../apps/web/dist'),secretStore:new MemorySecretStore()},path.join(root,'gateway'));
const s=gw.gw.services,{page,errors,close}=edgePages(root);
const edge=spawn(process.env.AIC_TEST_BROWSER??path.join(process.env['ProgramFiles(x86)']??'','Microsoft/Edge/Application/msedge.exe'),
  ['--headless=new','--no-first-run','--disable-sync','--disable-background-networking','--disable-gpu','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
try{
  const dir=path.join(root,'project');mkdirSync(dir);writeFileSync(path.join(dir,'关卡.txt'),'灰盒场景\n');
  for(const args of [['init','-b','main'],['add','.'],['commit','-m','离线灰盒']]) await s.workspaces.git.checked(args,{cwd:dir});
  const project=s.projects.create({name:'灰盒验收区',path:dir}),token=await gw.pair('本轮离线夹具');
  const post=(url:string,body:unknown)=>gw.api('POST',url,{token,body});
  async function task(prompt:string,deferPrompt=true) {
    const result=await post('/tasks',{projectId:project.id,permission:'ask',agent:'fake',prompt,deferPrompt});
    assert.equal(result.status,201,result.text);return Task.parse(result.json);
  }
  const long=await task('关卡灰盒调试记录');
  for(let i=1;i<=360;i++)s.events.append({taskId:long.id,sessionId:null,type:'message.user',data:{messageId:'scene-'+i,text:'第'+i+'轮 · 检查平台高度与落地手感'}});
  const roles=['主策','玩法设计'].map(name=>saveRole(s.db,RoleInput.parse({name,agent:'fake',permission:'readonly'})).id);
  const room=await post('/rooms',{projectId:project.id,title:'灰盒关卡长会审',roleIds:roles,leadId:roles[0]});
  assert.equal(room.status,201,room.text);
  const roomId=room.json.taskId;
  const makePosts=(text:string)=>JSON.stringify([{taskId:roomId,roleId:roles[0],kind:'reply',files:[],text}]);
  const topic=(n:number)=>'第'+n+'轮 · 灰盒手感会审';
  const huge='入口走廊支持返程，'.repeat(4100)+'本轮发言末尾';
  for(let n=1;n<=20;n++)s.db.run("INSERT INTO room_rounds(id,room_id,text,mode,state,posts) VALUES(?,?,?,'lead','done',?)",
    'round-'+n,roomId,topic(n),makePosts(n===20?huge:'移动与跳跃验证完成'));
  s.db.run("UPDATE room_rounds SET state='paused',note=? WHERE id=?",'待制作人决定：返回走廊要保持多宽？','round-20');
  const portFile=path.join(profile,'DevToolsActivePort');await until(()=>existsSync(portFile),'Edge 启动');
  const pc=await page('http://127.0.0.1:'+readFileSync(portFile,'utf8').split(/\r?\n/)[0],1360);
  // 临时 Edge 中真实断开 WS；可延迟一次真实 REST 响应，以观察请求在途期间的界面。
  await pc.send('Page.addScriptToEvaluateOnNewDocument',{source:`
    const Native=window.WebSocket;window.testSockets=[];window.WebSocket=class extends Native{
      constructor(...args){if(window.testOffline)throw Error('断线夹具');super(...args);window.testSockets.push(this);}
    };
    const fetchReal=window.fetch.bind(window);window.fetch=async(...args)=>{
      const response=await fetchReal(...args);
      if(window.holdUrl && response.url.includes(window.holdUrl)){
        window.holdUrl='';await new Promise(ok=>{window.releaseRequest=ok;});
      }
      return response;
    };`});
  s.auth.newPairingCode();
  await pc.send('Page.navigate',{url:'http://127.0.0.1:'+gw.port+'/#pair='+encodeURIComponent(gw.code())});
  await pc.check(pc.el('.app'));
  const go=async(id:string,title:string)=>{await pc.read('location.hash='+JSON.stringify('#/t/'+id));await pc.check("document.querySelector('main h1')?.innerText==="+JSON.stringify(title));};
  await go(long.id,long.title);await pc.visible('第360轮');
  assert.equal(await pc.read("document.querySelectorAll('.stream [data-history-seq]').length"),96);
  assert.equal(await pc.read("document.querySelector('.stream').innerText.includes('第1轮 ·')"),false);
  const initialRequests=pc.requests.filter(url=>url.endsWith('/tasks/'+long.id+'/history')).length;assert.equal(initialRequests,1);
  const point="(()=>{const el=document.querySelector('.stream'),top=el.getBoundingClientRect().top;const rows=Array.from(el.querySelectorAll('[data-history-seq]'));const row=rows.find(r=>r.getBoundingClientRect().bottom>top&&r.getBoundingClientRect().top<top+el.clientHeight);return row&&{seq:Number(row.dataset.historySeq),offset:row.getBoundingClientRect().top-top};})()";
  await pc.read("document.querySelector('.stream').scrollTop=0");await delay(180);
  const before=await pc.read(point);
  await pc.press('加载更早对话');await pc.check("document.querySelectorAll('.stream [data-history-seq]').length>96");
  const after=await pc.read("document.querySelector('[data-history-seq=\""+before.seq+"\"]').getBoundingClientRect().top-document.querySelector('.stream').getBoundingClientRect().top");
  assert(Math.abs(after-before.offset)<3,'前翻后原行偏移 '+before.offset+' → '+after);
  await pc.read("document.querySelectorAll('.stream [data-history-seq]')[23].scrollIntoView({block:'center',behavior:'instant'})");await delay(220);
  const saved=await pc.read(point);
  await go(roomId,'灰盒关卡长会审');await pc.visible(topic(20));
  assert.equal(await pc.read("document.querySelectorAll('.room-round').length"),8);
  await go(long.id,long.title);await pc.check("document.querySelector('.stream [data-history-seq]')");
  await until(async()=>{const p=await pc.read(point);return p.seq===saved.seq&&Math.abs(p.offset-saved.offset)<3;},'切回原行与偏移');
  await pc.send('Page.reload');await pc.check("document.querySelector('.stream [data-history-seq]')");
  await until(async()=>{const p=await pc.read(point);return p.seq===saved.seq&&Math.abs(p.offset-saved.offset)<3;},'刷新恢复阅读行与偏移');
  assert(pc.requests.some(url=>url.includes('/history?anchor='+saved.seq)));
  await pc.shot('history-b-reading');
  await go(roomId,'灰盒关卡长会审');await pc.visible(topic(20));
  await pc.read("window.holdUrl='/room/history?before='");
  await pc.press('加载更早讨论');await pc.check("typeof window.releaseRequest==='function'");
  // 超过完成轮的 4.5 秒轮询间隔，旧页响应回来后仍须显示。
  await delay(4800);await pc.read("window.releaseRequest();window.releaseRequest=null");
  await pc.check("document.querySelectorAll('.room-round').length===16");
  await pc.visible('待制作人决定：返回走廊要保持多宽？');
  await pc.press('展开本轮');await pc.visible('入口走廊支持返程');
  s.db.run('UPDATE room_rounds SET posts=? WHERE id=?',makePosts('变更后：'+huge),'round-20');
  await pc.press('展开下一段发言');await pc.visible('本轮发言或子任务已更新，请重新展开本轮');
  await pc.press('展开本轮');await pc.visible('变更后：');
  await pc.press('展开下一段发言');await pc.check("document.querySelectorAll('.room-round:last-of-type section').length===2");
  await pc.press('收起右侧面板');
  await pc.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await pc.read("document.querySelector('.room-round:last-of-type header').scrollIntoView({block:'start',behavior:'instant'})");
  await pc.check("(()=>{const h=document.querySelector('.room-round:last-of-type h3'),r=h.getBoundingClientRect();return h.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));})()");
  assert.equal(await pc.read('document.documentElement.scrollWidth<=window.innerWidth'),true);
  await pc.shot('history-b-room-mobile');
  await pc.send('Emulation.setDeviceMetricsOverride',{width:1360,height:900,deviceScaleFactor:1,mobile:false});
  const approvalTask=await task('检查即将到期的修改请求',false);
  const approval=await until(()=>s.tasks.listApprovals('pending').find(a=>a.taskId===approvalTask.id),'离线审批形成');
  await go(approvalTask.id,approvalTask.title);
  const card=pc.el('#ap-'+approval.id);
  await pc.check(card+"?.querySelector('button.attn:not(:disabled)')");
  await pc.read("window.testOffline=true;window.testSockets.forEach(ws=>ws.close())");
  await pc.visible('正在等待同步');assert.equal(await pc.read(card+"?.querySelector('button.attn').disabled"),true);
  await until(()=>s.tasks.listApprovals('expired').some(a=>a.id===approval.id),'断线时真实审批过期');
  await pc.read("window.holdUrl='/api/v1/approvals';window.testOffline=false");
  await pc.check("typeof window.releaseRequest==='function'");
  await pc.visible('正在核对待审批状态');await pc.read("window.releaseRequest();window.releaseRequest=null");
  await pc.check("!document.querySelector('.history-sync')");
  const folded="document.querySelector('.process:not([open]) .approval.resolved')?.closest('details.process')?.querySelector(':scope > summary')";
  if(await pc.read('!!('+folded+')')){
    // 键盘与鼠标可同样展开原生详情，聚焦后由 Edge 处理 Enter。
    await pc.read(folded+".focus()");
    for(const type of ['keyDown','keyUp']) await pc.send('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  }
  const detail=await pc.read("Array.from(document.querySelectorAll('.approval.resolved')).map(e=>({text:e.textContent,open:e.closest('details')?.open}))");
  assert(detail.some((v:{text:string})=>v.text.includes('已过期')),'审批实际回执 '+JSON.stringify(detail));
  assert.equal(await pc.read("document.querySelectorAll('.approval button.attn:not(:disabled)').length"),0);
  const retry=await task('跨度超过首屏的回合');
  const source='将起跳平台向前移动两格';
  s.events.append({taskId:retry.id,sessionId:null,type:'message.user',data:{messageId:'retry-source',text:source}});
  for(let n=0;n<130;n++)s.events.append({taskId:retry.id,sessionId:null,type:'session.notice',data:{level:'info',text:'检查灰盒区段 '+n}});
  for(const message of ['先前已解除的错误','当前失败的灰盒检查'])s.events.append({taskId:retry.id,sessionId:null,type:'error',
    data:{error:{code:'agent.protocol_error',message,hint:'核对灰盒的目标位置。',actions:[{label:'再试一次',action:'task.retry'}]}}});
  s.tasks.roomStatus(retry.id,'paused');
  await go(retry.id,retry.title);await pc.visible('当前失败的灰盒检查');
  const oldError="Array.from(document.querySelectorAll('.stream-alert')).find(e=>e.innerText.includes('先前已解除的错误'))";
  const liveError="Array.from(document.querySelectorAll('.stream-alert')).find(e=>e.innerText.includes('当前失败的灰盒检查'))";
  assert.equal(await pc.read(oldError+".innerText.includes('再试一次')"),false);
  assert.equal(await pc.read("document.querySelector('.stream').innerText.includes("+JSON.stringify(source)+")"),false);
  await pc.click("Array.from(("+liveError+").querySelectorAll('button')).find(b=>b.innerText.trim()==='再试一次')");
  await until(()=>s.db.get<{n:number}>("SELECT COUNT(*) AS n FROM events WHERE task_id=? AND type='message.user' AND json_extract(payload,'$.text')=?",retry.id,source)?.n===2,'离线演示 Agent 收到真正的原指令');
  assert(pc.requests.some(url=>url.endsWith('/'+retry.id+'/history/latest-user')));
  assert.deepEqual(errors,[]);
  console.log('HISTORY_B_OK',JSON.stringify({root,initialEvents:96,seededEvents:360,initialRoom:8,loadedRoom:16,preservedOffset:saved.offset}));
} finally {
  close();
  try { await closeTestBrowser(edge, profile); } finally { await gw.stop(); }
}
