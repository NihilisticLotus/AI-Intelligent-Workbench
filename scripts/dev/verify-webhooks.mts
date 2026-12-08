// 用真实本机监听与独立配对的窄屏 Edge 验收离桌流程；所有岗位仅使用离线 Agent。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { RoleInput } from '../../packages/protocol/src/index';
import { saveRole } from '../../packages/gateway/src/roles';
import { MemorySecretStore } from '../../packages/gateway/src/secrets';
import { startLanGateway, LAN_ALIAS, LAN_SELECTION } from '../../packages/gateway/test/fixtures/lan-gateway';
import { closeTestBrowser } from './edge-test-exit.mts';
import { edgePages, until } from './edge-test-page.mts';

const root=mkdtempSync(path.join(tmpdir(),'aic-brief-')),profile=path.join(root,'edge'),dir=path.join(root,'project');
mkdirSync(dir);
const t=await startLanGateway({secretStore:new MemorySecretStore(),webDist:path.resolve(import.meta.dirname,'../../apps/web/dist')},path.join(root,'gateway'));
const edge=spawn(process.env.AIC_TEST_BROWSER??path.join(process.env['ProgramFiles(x86)']!,'Microsoft/Edge/Application/msedge.exe'),
  ['--headless=new','--no-first-run','--disable-sync','--disable-background-networking','--disable-gpu','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],
  {windowsHide:true,stdio:'ignore'});
const {page,errors,close}=edgePages(root);
type Browser=Awaited<ReturnType<typeof page>>;
const home=async(p:Browser)=>{await p.read("location.hash='#/'");await p.check(p.el('.away-brief'));};
const row=(snippet:string)=>"Array.from(document.querySelectorAll('.away-brief li')).find(el=>el.innerText.includes("+JSON.stringify(snippet)+"))";
const within=(expr:string,label:string)=>"Array.from(("+expr+")?.querySelectorAll('button')??[]).find(b=>b.innerText==="+JSON.stringify(label)+")";

try {
  const s=t.gw.services,token=await t.pair(),project=s.projects.create({name:'夜间构建',path:dir});
  const roles=['主理人','数值'].map(name=>saveRole(s.db,RoleInput.parse({name,agent:'fake',permission:'readonly'})).id);
  const created=await t.api('POST','/rooms',{token,body:{title:'构建前复核',projectId:project.id,roleIds:roles,leadId:roles[0]}});
  assert.equal(created.status,201,created.text);
  const room=created.json.taskId;
  const fake=s.agents.get('fake')!,start=fake.spawn.bind(fake);
  fake.spawn=async options=>{
    const conn=await start(options);
    conn.prompt=async input=>{
      const {stage,topic}=JSON.parse(input.text.match(/^协作输入 (.+)$/m)![1]!);
      const answer=stage==='拆单'?{summary:'复核参数',parallel:true,delegates:[{roleId:roles[1],prompt:'选择验收帧数'}]}:
        topic==='选择验收帧数'?{question:'构建采用多少帧？'}:{summary:'完成参数复核'};
      options.host.update({kind:'message',messageId:'fixture',text:JSON.stringify(answer)});
      options.host.update({kind:'message_done',messageId:'fixture'});return {stopReason:'end_turn'};
    };return conn;
  };
  const portFile=path.join(profile,'DevToolsActivePort');
  await until(()=>existsSync(portFile)&&readFileSync(portFile,'utf8').includes('\n'),'Edge 启动');
  const debug='http://127.0.0.1:'+readFileSync(portFile,'utf8').split(/\r?\n/)[0];
  const pc=await page(debug,1440),phone=await page(debug,390);
  // Edge 无头模式没有 Windows 通知中心，以一个可点击的通知接收器核对实际网页订阅。
  await pc.send('Page.addScriptToEvaluateOnNewDocument',{source:`window.testNotices=[];
    Object.defineProperty(window,'Notification',{configurable:true,value:class {
      static permission='granted';
      constructor(title,options){this.tag=options.tag;window.testNotices.push(this);}
      close(){}
    }});`});
  const local='http://127.0.0.1:'+t.port;
  s.auth.newPairingCode();await pc.send('Page.navigate',{url:local+'/#pair='+t.code()});await pc.check(pc.el('.app'));
  await pc.click(pc.el('a[href="#/p/pages.automations"]'));await pc.press('外部通知（Webhook）');await pc.press('新建本地钩子');
  await pc.input('dialog input[maxlength="80"]','夜间打包机');await pc.click(pc.el('dialog input[type=checkbox]'));await pc.press('创建钩子');
  await pc.check(pc.el('input[aria-label="新密钥"]'));
  const initialSecret=await pc.read(pc.el('input[aria-label="新密钥"]')+'.value');
  await pc.press('已保存');
  await pc.send('Browser.grantPermissions',{origin:local,permissions:['clipboardReadWrite','clipboardSanitizedWrite']});
  await pc.press('复制回调地址');await pc.visible('已复制');
  const hookUrl=await pc.read('navigator.clipboard.readText()');
  assert.equal(hookUrl,s.webhooks.list(project.id)[0]!.url);
  await pc.press('发送模拟测试通知');await pc.visible('构建成功');await pc.click(pc.el('.au-runs details summary'));await pc.visible('AIC-SOURCE:external_data');
  await pc.shot('webhook-history');
  await pc.press('重置密钥');await pc.press('确认重置');await pc.check(pc.el('input[aria-label="新密钥"]'));
  const secret=await pc.read(pc.el('input[aria-label="新密钥"]')+'.value');assert.notEqual(secret,initialSecret);
  await pc.press('已保存');
  const body=(id:string,status:string)=>JSON.stringify({deliveryId:id,buildKey:'night-07',status});
  const post=(raw:string,key:string)=>fetch(hookUrl,{method:'POST',body:raw,headers:{'content-type':'application/json',
    'x-hub-signature-256':'sha256='+createHmac('sha256',key).update(raw).digest('hex')}});
  assert.equal((await post(body('stage1','running'),initialSecret)).status,401);
  await pc.press('停用钩子');await pc.check(pc.button('启用钩子'));assert.equal((await post(body('stage1','running'),secret)).status,404);
  await pc.press('启用钩子');await pc.check(pc.button('停用钩子'));
  await home(pc);await pc.click(pc.el('.away-brief input[type=checkbox]'));
  assert.equal((await post(body('stage1','running'),secret)).status,200);
  const accepted=await (await post(body('stage2','success'),secret)).json();
  assert.deepEqual(await (await post(body('stage2','success'),secret)).json(),accepted);
  const previous=row('2 笔投递');await pc.check(previous);
  // 保留浏览器已发出的旧版本阅读请求，服务器收到新进度后再放行真实 HTTP。
  await pc.read(`window.fetch=((send)=>async (input,options)=>{
    if(String(input).endsWith('/brief/read') && !window.readDelayed) {
      window.readDelayed=true;
      await new Promise(resolve=>{window.releaseRead=resolve;});
    }
    return send(input,options);
  })(window.fetch.bind(window));`);
  await pc.click(within(previous,'标为已读'));await pc.check("typeof window.releaseRead==='function'");
  assert.equal((await post(body('late-stage','queued'),secret)).status,200);
  await pc.read('window.releaseRead()');await pc.visible('这条简报已有更新');
  const otherDir=path.join(root,'other');mkdirSync(otherDir);
  const newProject=await t.api('POST','/projects',{token,body:{name:'独立构建项目',path:otherDir}});
  assert.equal(newProject.status,201);
  const other=newProject.json;
  const foreign=await s.webhooks.create({name:'另一台打包机',projectId:other.id,roleId:null,mergeBuilds:true});
  assert.equal((await t.api('POST','/hooks/'+foreign.hook.id,{token:foreign.secret,body:JSON.parse(body('stage2','failed'))})).status,200);
  const batch=row('3 笔投递');
  await pc.check(batch+"?.innerText.includes('构建成功')");
  await pc.check(row('另一台打包机')+"?.innerText.includes('独立构建项目') && "+row('另一台打包机')+"?.innerText.includes('构建失败') && "+row('另一台打包机')+"?.innerText.includes('1 笔投递')");
  await pc.read("document.documentElement.dataset.theme='light'");
  await pc.click(within(batch,'标为已读'));
  await pc.check(batch+"?.innerText.includes('本设备已读')");
  assert.equal((await t.api('PUT','/access/lan',{token,body:LAN_SELECTION})).status,200);
  const code=await t.api('POST','/pairing/local-code',{token});
  await phone.send('Page.navigate',{url:'http://'+LAN_ALIAS+':'+t.port});
  await phone.input('#lan-pair-code',code.json.code);await phone.press('配对');await pc.press('允许');await phone.check(phone.el('.app'));await home(phone);
  await phone.read("document.documentElement.dataset.theme='dark'");
  await phone.check(batch+"?.innerText.includes('未读')");await phone.click(within(batch,'查看记录'));
  await phone.visible('stage1');await phone.visible('stage2');
  assert.equal(await phone.read('!!'+phone.button('重置密钥')),false);
  assert.equal(await phone.read("document.querySelectorAll('.hook-panel .au-runs li').length"),3);
  await home(phone);
  const begin=await t.api('POST','/tasks/'+room+'/room',{token,body:{mode:'lead',split:true,text:'核对夜间构建参数'}});
  assert.equal(begin.status,202,begin.text);
  const q=row('构建采用多少帧');await pc.check(q);await pc.click(within(q,'标为已读'));
  await pc.check(q+"?.innerText.includes('待决定') && "+q+"?.innerText.includes('本设备已读')");
  await phone.check(q+"?.innerText.includes('未读')");await phone.shot('phone-brief');
  assert(await phone.read('document.documentElement.scrollWidth<=innerWidth'));
  await phone.click(within(q,'前往处理'));await phone.input('form.room-question textarea','8 帧');
  await phone.read(phone.el('form.room-question button')+'.focus()');
  for(const type of ['rawKeyDown','keyUp']) await phone.send('Input.dispatchKeyEvent',{type,key:' ',code:'Space',windowsVirtualKeyCode:32});
  await phone.visible('已答复 · 8 帧');
  const done=row('可查看原轮记录');await pc.check(done);await pc.check("!"+within(q,'前往处理'));
  await until(()=>s.db.get<{open:number}>('SELECT open FROM team_rounds WHERE room_id=?',room)?.open===0,'原轮岗位完成续办');
  await pc.check(done+"?.innerText.includes('未读')");await pc.shot('desktop-brief');await pc.click(within(done,'查看记录'));await pc.visible('已答复 · 8 帧');
  assert.equal(await pc.read("document.querySelector('form.room-question textarea')"),null);
  await home(pc);assert.equal(await pc.read(pc.el('.away-brief input[type=checkbox]')+'.checked'),true);
  await pc.check("window.testNotices.filter(n=>n.tag.startsWith('delivery:')).length===0");
  await pc.click(pc.el('.away-brief input[type=checkbox]'));
  await phone.send('Page.bringToFront');
  const terminal=JSON.stringify({deliveryId:'notice',buildKey:'independent',status:'failed'});
  const notified=await (await post(terminal,secret)).json();
  await pc.check("window.testNotices.some(n=>n.tag==="+JSON.stringify('delivery:'+notified.id)+")");
  await pc.read("window.testNotices.find(n=>n.tag==="+JSON.stringify('delivery:'+notified.id)+").onclick()");
  await pc.visible('构建失败');await pc.visible('查看全部投递');await pc.visible('notice');
  await pc.send('Page.bringToFront');await pc.check('document.hasFocus()');
  assert.equal((await post(JSON.stringify({deliveryId:'notice-confirmed',buildKey:'independent',status:'failed'}),secret)).status,200);
  await pc.visible('notice-confirmed');
  assert.equal(await pc.read("window.testNotices.filter(n=>n.tag==="+JSON.stringify('delivery:'+notified.id)+").length"),1);
  const rule=s.automations.create({projectId:project.id,name:'已归档的夜间巡检',action:{kind:'project_report'},
    trigger:{kind:'interval',minutes:30},triage:'always',keepAwake:false});
  s.automations.run(rule.id,{revision:rule.revision,requestId:'preview',mode:'preview'});
  const active=s.automations.enable(rule.id,{revision:rule.revision,enabled:true});
  assert(s.automations.clock(rule.id,active.revision,active.nextAt!,active.nextAt!).ran);
  s.automations.archive(rule.id,active.revision);
  await home(pc);await pc.click(within(row(rule.name),'查看记录'));
  await pc.visible('定时 · 已完成');
  await pc.check("document.activeElement?.matches('.au-runs li')");
  await pc.check(pc.button('已归档')+"?.getAttribute('aria-pressed')==='true'");
  const digest=s.automations.create({projectId:project.id,name:'离桌复盘审批',action:{kind:'memory_digest'},
    trigger:{kind:'interval',minutes:30},triage:'always',keepAwake:false});
  s.automations.run(digest.id,{revision:digest.revision,requestId:'preview',mode:'preview'});
  const pending=s.automations.run(digest.id,{revision:digest.revision,requestId:'manual',mode:'manual'});
  assert.equal(pending.status,'pending');
  // 使用隔离数据库将发生时间调到两小时前，过期裁决由生产账本执行。
  s.db.run('UPDATE automation_runs SET at=? WHERE id=?',Date.now()-121*60000,pending.id);
  await home(phone);await phone.press('刷新简报');await phone.click(within(row(digest.name),'查看记录'));
  await phone.visible('审批已达到 2 小时有效期');assert.equal(s.automations.findRun(digest.id,pending.id).status,'stale');
  assert.deepEqual(errors,[]);console.log('WEBHOOK_BRIEF_OK',JSON.stringify({root,desktop:1440,phone:390,groupReceipts:3,projects:2,answers:1}));
} finally {close();try {await closeTestBrowser(edge,profile);} finally {await t.stop();}}
