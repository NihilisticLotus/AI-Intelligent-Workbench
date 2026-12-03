import { closeTestBrowser } from './edge-test-exit.mts';
// 第 2.7 步真实 Edge 验收。两份浏览器会话、内存凭据与一次性 Git 项目。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { RoleInput } from '../../packages/protocol/src/index';
import { saveRole } from '../../packages/gateway/src/roles';
import { MemorySecretStore } from '../../packages/gateway/src/secrets';
import { startLanGateway, LAN_ALIAS, LAN_SELECTION } from '../../packages/gateway/test/fixtures/lan-gateway';
import { edgePages, until } from './edge-test-page.mts';

const root = mkdtempSync(path.join(tmpdir(), 'aic-automations-c-'));
const profile = path.join(root, 'edge');
const gateway = await startLanGateway({webDist:path.resolve(import.meta.dirname,'../../apps/web/dist'),secretStore:new MemorySecretStore()},path.join(root,'gateway'));
const edge = spawn(process.env.AIC_TEST_BROWSER ?? path.join(process.env['ProgramFiles(x86)']!, 'Microsoft/Edge/Application/msedge.exe'),
  ['--headless=new','--disable-background-networking','--disable-gpu','--no-first-run','--disable-sync','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],
  {windowsHide:true,stdio:'ignore'});
const {page,errors,close} = edgePages(root);
type Browser = Awaited<ReturnType<typeof page>>;
const marker = (id:string) => '[data-testid="'+id+'"]';
const hit = (p:Browser,id:string) => p.click(p.el(marker(id)));
async function pick(p:Browser,id:string,value:string) {
  const selector = p.el(marker(id));
  await p.check(selector);
  const keys = await p.read('Array.from('+selector+'.options).map(x=>x.value)');
  const index = (keys as string[]).indexOf(value);
  assert.ok(index>=0,'没有所选选项 '+value);
  await p.read(selector+'.focus()');
  for(const key of ['Home',...Array<string>(index).fill('ArrowDown')]){
    const code=key==='Home'?36:40;
    for(const type of ['keyDown','keyUp']) await p.send('Input.dispatchKeyEvent',{type,key,code:key,windowsVirtualKeyCode:code});
  }
  await p.check(selector+'.value==='+JSON.stringify(value));
}
async function number(p:Browser,selector:string,number:string) {
  await p.click(p.el(selector));
  for(const type of ['keyDown','keyUp']) await p.send('Input.dispatchKeyEvent',{type,key:'a',code:'KeyA',windowsVirtualKeyCode:65,modifiers:2});
  await p.send('Input.insertText',{text:number});
  await p.check(p.el(selector)+'.value==='+JSON.stringify(number));
}
const chooseRule = (p:Browser,name:string) => p.click("Array.from(document.querySelectorAll('.au-rule')).find(b=>b.querySelector('strong')?.textContent==="+JSON.stringify(name)+")");
const autoUrl = '#/p/pages.automations';
const navigate = (p:Browser,hash:string) => p.read('location.hash='+JSON.stringify(hash));
let desktop:Browser|undefined;
try {
  const dir = path.join(root,'project'), tables=path.join(dir,'策划配表');
  mkdirSync(tables,{recursive:true});const csv=path.join(tables,'敌人.csv');
  writeFileSync(csv,'敌人,生命\n石像,100\n');
  const s=gateway.gw.services;
  for(const args of [['init','-b','main'],['add','.'],['commit','-m','离线关卡配表']]) await s.workspaces.git.checked(args,{cwd:dir});
  const project=s.projects.create({name:'关卡制作',path:dir});
  const disposableDir=path.join(root,'disposable');mkdirSync(disposableDir);
  writeFileSync(path.join(disposableDir,'保留.txt'),'移除登记后仍在');
  const disposable=s.projects.create({name:'临时归档项目',path:disposableDir});
  const disposableRule=s.automations.create({projectId:disposable.id,name:'待移除规则',trigger:{kind:'interval',minutes:60},action:{kind:'project_report'},keepAwake:false,triage:'always'});
  s.automations.run(disposableRule.id,{mode:'preview',requestId:'before-confirm',revision:disposableRule.revision});
  const token=await gateway.pair('离线验收');
  const task=await gateway.api('POST','/tasks',{token,body:{projectId:project.id,agent:'fake',permission:'readonly',prompt:'核对首关的敌人生命',deferPrompt:true}});
  assert.equal(task.status,201,task.text);
  const portFile=path.join(profile,'DevToolsActivePort');
  await until(()=>existsSync(portFile),'独立 Edge 启动');
  const debug='http://127.0.0.1:'+readFileSync(portFile,'utf8').split(/\r?\n/)[0];
  const pc=desktop=await page(debug,1360);
  const origin=(host:string)=>'http://'+host+':'+gateway.port;
  s.auth.newPairingCode();
  await pc.send('Page.navigate',{url:origin('127.0.0.1')+'/#pair='+encodeURIComponent(gateway.code())});
  await pc.check(pc.el('.app'));await pc.click(pc.el('a[href="'+autoUrl+'"]'));
  await pick(pc,'automation-project',project.id);
  const name='每分钟巡检';
  await hit(pc,'automation-new');await pc.input('#au-name',name);await pick(pc,'automation-trigger','interval');
  await number(pc,'#au-rule-form input[type=number]','1');
  await pc.check("document.querySelector('.au-next p')?.innerText.includes('·')");
  await pc.shot('schedule-form');await hit(pc,'automation-save');
  await pc.check(pc.el(marker('automation-enable'))+'?.disabled');
  await hit(pc,'automation-preview');await pc.visible('试跑 · 已完成');await hit(pc,'automation-enable');
  await pc.check(pc.el(marker('automation-pause')));
  const scheduled=s.automations.list(project.id).find(r=>r.name===name)!;assert(scheduled.enabled);
  await hit(pc,'automation-run');await pc.visible('手动运行 · 已完成');

  const fileName='策划表保存巡检';
  await hit(pc,'automation-new');await pc.input('#au-name',fileName);await pick(pc,'automation-trigger','files');
  await pc.press('选择文件夹');await pc.press('策划配表');await pc.press('使用此文件夹');
  await number(pc,'#au-rule-form input[type=number]','1');
  await hit(pc,'automation-save');await pc.check("document.querySelector('.au-details h2')?.innerText==="+JSON.stringify(fileName));
  await hit(pc,'automation-preview');await hit(pc,'automation-enable');await pc.check(pc.el(marker('automation-pause')));
  const fileRule=s.automations.list(project.id).find(r=>r.name===fileName)!;
  for(const hp of [110,115,120]) {writeFileSync(csv,'敌人,生命\n石像,'+hp+'\n');await delay(100);}
  await pc.visible('文件变化 · 已完成');
  assert.equal(s.automations.runs(fileRule.id).filter(r=>r.source==='files').length,1);
  await pc.shot('file-receipt');await hit(pc,'automation-pause');await pc.check(pc.el(marker('automation-enable')));

  const roles=['关卡策划','数值设计'].map(name=>saveRole(s.db,RoleInput.parse({name,agent:'fake',permission:'readonly'})).id);
  const room=await gateway.api('POST','/rooms',{token,body:{projectId:project.id,title:'首关数值会审',roleIds:roles,leadId:roles[0]}});
  assert.equal(room.status,201,room.text);
  await pc.press('用每日复盘模板');await hit(pc,'automation-save');await pc.check("document.querySelector('.au-details h2')?.innerText==='每日复盘与记忆整理'");
  await hit(pc,'automation-preview');await hit(pc,'automation-run');await pc.visible('手动运行 · 等待电脑审批');
  assert.equal(s.db.all('SELECT id FROM memory_suggestions').length,0);
  await pc.shot('pending-action');await hit(pc,'automation-reject');await hit(pc,'automation-confirm-decision');
  await pc.visible('手动运行 · 已拒绝');
  await hit(pc,'automation-run');await pc.check(pc.el(marker('automation-approve')));
  const waiting=s.automations.pending().find(r=>r.projectId===project.id)!;
  for(let i=0;i<101;i++) s.automations.run(waiting.ruleId,{revision:waiting.revision,mode:'preview',requestId:'history-'+i});
  assert(!s.automations.runsPage(waiting.ruleId).items.some(r=>r.id===waiting.id));
  await navigate(pc,'#/');await pc.click("document.querySelector('button[aria-label^=\"等你处理：1 项\"]')");
  await pc.check(pc.el(marker('automation-approve')));await hit(pc,'automation-approve');await hit(pc,'automation-confirm-decision');
  await pc.visible('手动运行 · 已完成');
  assert.equal(s.db.all('SELECT id FROM memory_suggestions').length,1);
  assert.equal(s.db.all('SELECT id FROM memory_entries').length,0);
  await pc.shot('approval-receipt');
  const target=room.json.taskId;
  const link="Array.from(document.querySelectorAll('.au-runs li')).find(row=>row.innerText.includes('手动运行 · 已完成'))?.querySelector('a')";
  await pc.check(link);
  assert.equal(await pc.read('('+link+').getAttribute("href")'),'#/t/'+target);
  await pc.click(link);
  const suggestions="Array.from(document.querySelectorAll('.learning-task details > summary')).find(el=>el.innerText.includes('顺手存入长期记忆'))";
  await pc.click(suggestions);await pc.visible('追加到项目记忆');await pc.shot('room-proposal');
  await pc.press('忽略建议');

  await navigate(pc,'#/t/'+task.json.id);await hit(pc,'reminder-open');await number(pc,'#au-delay','30');
  await hit(pc,'reminder-submit');await pc.visible('30 分钟后回查');await pc.shot('task-reminder');
  await hit(pc,'reminder-cancel');await pc.check('!'+pc.el(marker('reminder-cancel')));
  assert.equal(s.automations.reminders(task.json.id).length,0);

  assert.equal((await gateway.api('PUT','/access/lan',{token,body:LAN_SELECTION})).status,200);
  const code=await gateway.api('POST','/pairing/local-code',{token});
  const phone=await page(debug,390);await phone.send('Page.navigate',{url:origin(LAN_ALIAS)});
  await phone.input('#lan-pair-code',code.json.code);await phone.press('配对');
  await pc.send('Page.bringToFront');await pc.press('允许');
  await phone.send('Page.bringToFront');await phone.check(phone.el('.app'));
  await navigate(phone,autoUrl);await chooseRule(phone,fileName);await phone.visible('文件变化 · 已完成');
  assert.equal(await phone.read("document.querySelectorAll('[data-testid=automation-new],[data-testid=automation-run],[data-testid=automation-approve]').length"),0);
  assert.equal(await phone.read('document.documentElement.scrollWidth<=innerWidth+1'),true);
  await phone.shot('paired-overview');
  await phone.read("document.querySelector('[data-testid=automation-runs]').scrollIntoView({block:'center',behavior:'instant'})");
  await phone.shot('paired-ledger');
  await phone.send('Emulation.setDeviceMetricsOverride',{width:320,height:750,deviceScaleFactor:1,mobile:true});
  await phone.check("document.querySelector('.bottomnav')?.clientWidth===320");
  assert(await phone.read("(()=>{const nav=document.querySelector('.bottomnav');return nav.scrollWidth===nav.clientWidth&&Array.from(nav.children).every(a=>a.getBoundingClientRect().width>=44)})()"),'320px 底栏应能同时触达全部入口');

  // 让项目中真实的下一分钟到点，不能用手动运行冒充定时发生。
  const remaining=Math.max(0,scheduled.nextAt!-Date.now());
  if(remaining>0) await delay(remaining);
  await pc.send('Page.bringToFront');await navigate(pc,autoUrl);await chooseRule(pc,name);await pc.visible('定时 · 已完成');
  await hit(pc,'automation-pause');await pc.check(pc.el(marker('automation-enable')));
  const sources=s.automations.runs(scheduled.id).map(r=>r.source);
  assert(sources.includes('preview')&&sources.includes('manual')&&sources.includes('schedule'));
  await pc.shot('schedule-ledger');
  await chooseRule(pc,fileName);await pc.press('归档规则');
  const current=s.automations.get(fileRule.id);
  s.automations.update(current.id,{revision:current.revision,input:{projectId:current.projectId,name:current.name,action:current.action,trigger:current.trigger,triage:'when_attention',keepAwake:false}});
  await pc.visible('规则已在别处更新');
  assert(await pc.read("Array.from(document.querySelectorAll('dialog[open] button')).find(b=>b.innerText==='确认归档').disabled"));
  await pc.press('取消');await pc.press('归档规则');await pc.press('确认归档');
  await pc.press('已归档');await chooseRule(pc,fileName);await pc.visible('文件变化 · 已完成');
  assert.equal(await pc.read('!!'+pc.el(marker('automation-run'))),false);
  const more=pc.el('button[aria-label="“临时归档项目”的更多操作"]');
  const previewRemoval=async()=>{
    const head=pc.el('section[aria-label="临时归档项目"] .proj-head');
    await pc.check(head);
    const point=await pc.read("(()=>{const el="+head+";el.scrollIntoView({block:'nearest'});const box=el.getBoundingClientRect();return {x:box.left+15,y:box.top+box.height/2}})()");
    await pc.send('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
    await pc.click(more);await pc.press('从列表中移除…');await pc.check(pc.button('移除项目并删除账本'));
  };
  await previewRemoval();await pc.shot('removal-scope');
  s.automations.run(disposableRule.id,{mode:'preview',requestId:'after-confirm',revision:disposableRule.revision});
  await pc.press('移除项目并删除账本');
  const removedPath='/api/v1/projects/'+disposable.id;
  await until(()=>pc.receipts.some(r=>r.path===removedPath&&r.method==='DELETE'&&r.status===409),'已变化的项目移除范围');
  assert.equal(s.automations.runs(disposableRule.id).length,2);
  await previewRemoval();await pc.press('移除项目并删除账本');
  await until(()=>pc.receipts.some(r=>r.path===removedPath&&r.method==='DELETE'&&r.status===200),'重新核对最新范围后移除临时登记');
  assert.equal(readFileSync(path.join(disposableDir,'保留.txt'),'utf8'),'移除登记后仍在');
  assert.deepEqual(errors,[]);
  console.log('AUTOMATIONS_C_OK',JSON.stringify({root,scheduled:sources,files:s.automations.runs(fileRule.id).filter(r=>r.source==='files').length,proposals:1,phoneWidth:390}));
} catch(error) {
  if(desktop) {console.error(String(await desktop.read('document.querySelector("main")?.innerText')).slice(-600));await desktop.shot('failure');}
  throw error;
} finally {
  close();
  try { await closeTestBrowser(edge, profile); } finally { await gateway.stop(); }
}
