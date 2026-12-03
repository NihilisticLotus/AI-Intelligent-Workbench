import { closeTestBrowser } from './edge-test-exit.mts';
// B 批次的真实 Edge 验收；Git 项目、浏览器身份和演示运行数据均在本次临时目录。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { edgePages, until } from './edge-test-page.mts';
import { Task } from '../../packages/protocol/src/index';
import { MemorySecretStore } from '../../packages/gateway/src/secrets';
import { startLanGateway, LAN_ALIAS, LAN_SELECTION } from '../../packages/gateway/test/fixtures/lan-gateway';

const root = mkdtempSync(path.join(tmpdir(), 'aic-workbench-b-'));
const profile = path.join(root, 'edge');
const origin = (address: string) => 'http://' + address + ':' + t.port;
const t = await startLanGateway({ approvalTimeoutMs: 300_000, webDist: path.resolve(import.meta.dirname, '../../apps/web/dist'), secretStore: new MemorySecretStore() }, path.join(root, 'gateway'));
const s = t.gw.services;
const edge = spawn(process.env.AIC_TEST_BROWSER ?? path.join(process.env['ProgramFiles(x86)'] ?? process.env.ProgramFiles ?? '', 'Microsoft/Edge/Application/msedge.exe'),
  ['--headless=new','--no-first-run','--disable-sync','--disable-background-networking','--disable-gpu','--remote-debugging-port=0','--user-data-dir=' + profile, 'about:blank'], { windowsHide:true, stdio:'ignore' });
const {page,errors,close}=edgePages(root);

try {
  const token=await t.pair('验收操作台');
  async function project(name:string,git:boolean) {
    const dir=path.join(root,name);mkdirSync(dir);
    writeFileSync(path.join(dir,'曲线.txt'),'原始值 5\n');
    if(git)for(const args of [['init','-b','main'],['add','.'],['commit','-m','离线基线']]) await s.workspaces.git.checked(args,{cwd:dir});
    return s.projects.create({name,path:dir});
  }
  const a=await project('关卡制作',true), b=await project('声音制作',false);
  async function create(projectId:string,title:string,defer=true) {
    const r=await t.api('POST','/tasks',{token,body:{projectId,prompt:title,permission:'ask',agent:'fake',deferPrompt:defer}});
    assert.equal(r.status,201,r.text); return Task.parse(r.json);
  }
  async function applied(title:string,name:string) {
    const task=await create(a.id,title);
    writeFileSync(path.join(task.workspace!.path!,name),'离线成品\n');
    const r=await t.api('POST','/tasks/'+task.id+'/merge',{token,body:{strategy:'squash',message:title}});
    assert.equal(r.json.status,'merged',r.text);
    return task;
  }
  const clean=await applied('已交付音效','音效甲.txt'), drift=await applied('已交付动画','动画乙.txt');
  s.events.append({type:'message.user',taskId:clean.id,sessionId:null,data:{messageId:'sound-receipt',text:'音效成品交付记录'}});
  const conflict=await create(a.id,'冲突定位');
  writeFileSync(path.join(a.path,'曲线.txt'),'原项目改为 6\n');
  for(const args of [['add','曲线.txt'],['commit','-m','制作人改动']]) await s.workspaces.git.checked(args,{cwd:a.path});
  writeFileSync(path.join(conflict.workspace!.path!,'曲线.txt'),'副本改为 9\n');
  const merge=await t.api('POST','/tasks/'+conflict.id+'/merge',{token,body:{strategy:'squash',message:'冲突验收'}});
  assert.equal(merge.json.status,'conflict',merge.text);
  const sound=await create(b.id,'试听脚步声');
  const long=await create(a.id,'关卡长会话',false);
  const pending=await until(()=>s.tasks.listApprovals('pending').find(v=>v.taskId===long.id),'演示岗位真实待审批');
  const events = Array.from({length:480},(_,i)=>'关卡记录 '+String(i+1).padStart(3,'0'));
  for(const [i,text] of events.entries())s.events.append({type:'message.user',taskId:long.id,sessionId:null,data:{messageId:'curve-'+i,text}});
  const portFile=path.join(profile,'DevToolsActivePort');
  await until(()=>existsSync(portFile),'Edge 启动');
  const debug='http://127.0.0.1:'+readFileSync(portFile,'utf8').split(/\r?\n/)[0];
  const pc=await page(debug,1440);
  s.auth.newPairingCode();await pc.send('Page.navigate',{url:origin('127.0.0.1')+'/#pair='+encodeURIComponent(t.code())});
  await pc.check(pc.el('.app'));
  const go=async(p:typeof pc,id:string)=>{await p.read('location.hash='+JSON.stringify('#/t/'+id));await p.check("document.querySelector('main h1')?.textContent==="+JSON.stringify(s.tasks.get(id).title));await p.check(p.el('#prompt'));};
  async function selectProject(p:typeof pc,projectId:string){
    if(await p.read("innerWidth < 768 && !document.querySelector('.app.sb-drawer')"))await p.press('任务列表');
    await p.press('切换项目');
    const field=p.el("dialog[open][aria-label='切换项目'] select");
    await p.check(field+"?.options.length && Array.from("+field+".options).some(o=>o.value==="+JSON.stringify(projectId)+")");
    const index=await p.read(field+".focus();Array.from("+field+".options).findIndex(o=>o.value==="+JSON.stringify(projectId)+")");
    await p.check(field+"===document.activeElement");
    const keys=[{key:'Home',code:36},...Array.from({length:index},()=>({key:'ArrowDown',code:40}))];
    for(const k of keys)for(const type of ['keyDown','keyUp'])await p.send('Input.dispatchKeyEvent',{type,key:k.key,code:k.key,windowsVirtualKeyCode:k.code});
    await p.check(field+"?.value==="+JSON.stringify(projectId));
  }
  async function switchTo(p:typeof pc,projectId:string,action:string){
    await selectProject(p,projectId);
    await p.press(action);
  }
  await go(pc,long.id);await pc.visible('关卡记录 480');
  assert.equal(await pc.read("document.querySelector('.stream').innerText.includes('关卡记录 001')"),false);
  assert.ok(pc.requests.some(url=>url.includes('/tasks/'+long.id+'/history')));
  assert.equal(pc.requests.some(url=>url.includes('/tasks/'+long.id+'/events?after=0')),false);
  await pc.shot('recent-desktop');
  await pc.press('跳到审批');
  await pc.check("document.getElementById("+JSON.stringify('ap-'+pending.id)+")");
  await pc.shot('early-approval');
  await go(pc,sound.id);await pc.input('#prompt','保留脚步声草稿');
  await switchTo(pc,a.id,'返回上次任务');
  await pc.check("location.hash.endsWith("+JSON.stringify(long.id)+")");
  await switchTo(pc,b.id,'返回上次任务');
  await pc.check("document.querySelector('#prompt')?.value==='保留脚步声草稿'");
  await selectProject(pc,a.id);
  await pc.shot('switch-project');
  await pc.press('查看工作副本');
  async function choose(p:typeof pc,title:string){
    const box="Array.from(document.querySelectorAll('dialog[open].reclaim-dialog .reclaim-list label')).find(l=>l.querySelector('strong')?.textContent==="+JSON.stringify(title)+")?.querySelector('input:not(:disabled)')";
    await p.click(box);await p.check("("+box+")?.checked");
  }
  await choose(pc,clean.title);await choose(pc,drift.title);await pc.press('预览回收');await pc.check(pc.button('确认回收（2）'));
  await pc.shot('preview-desktop');
  writeFileSync(path.join(drift.workspace!.path!,'制作人临时笔记.txt'),'保留这份\n');
  await pc.press('确认回收（2）');await pc.visible('本次回收已结束');
  assert.equal(existsSync(clean.workspace!.path!),false);
  assert.equal(readFileSync(path.join(drift.workspace!.path!,'制作人临时笔记.txt'),'utf8'),'保留这份\n');
  assert.equal(existsSync(long.workspace!.path!),true);
  assert.equal(readFileSync(path.join(a.path,'音效甲.txt'),'utf8'),'离线成品\n');
  await pc.shot('reclaim-results');await pc.press('关闭');
  await go(pc,clean.id);await pc.visible('音效成品交付记录');await pc.visible('任务已结束，不能继续对话');
  await go(pc,conflict.id);
  if(!await pc.read("!!document.querySelector('#st-diff')"))await pc.press('显示右侧面板');
  await pc.click(pc.el('#st-diff'));await pc.press('查看冲突文件 曲线.txt');
  await pc.check("document.querySelector('.change-detail')?.contains(document.activeElement) || document.activeElement?.classList.contains('change-detail')");
  await pc.visible('副本改为 9');await pc.shot('conflict-file');
  assert.equal(readFileSync(path.join(a.path,'曲线.txt'),'utf8'),'原项目改为 6\n');
  // 手机上发起敏感动作，电脑端实际拒绝，副本仍可核对。
  const mobileTarget=await applied('手机回收验证','手机样例.txt');
  assert.equal((await t.api('PUT','/access/lan',{token,body:LAN_SELECTION})).status,200);
  const code=await t.api('POST','/pairing/local-code',{token});
  const phone=await page(debug,390);
  await phone.send('Page.navigate',{url:origin(LAN_ALIAS)});
  await phone.input('#lan-pair-code',code.json.code);await phone.press('配对');
  await pc.send('Page.bringToFront');await pc.check(pc.el('dialog.lan-dialog'));await pc.press('允许');await phone.send('Page.bringToFront');await phone.check(phone.el('.app'));
  await go(phone,sound.id);
  await switchTo(phone,a.id,'查看工作副本');
  await choose(phone,mobileTarget.title);await phone.press('预览回收');await phone.press('确认回收（1）');
  await pc.send('Page.bringToFront');await pc.press('拒绝');
  await phone.send('Page.bringToFront');await phone.visible('本次回收已结束');await phone.visible('拒绝');
  assert.ok(existsSync(mobileTarget.workspace!.path!));
  assert.equal(await phone.read("document.querySelector('.reclaim-dialog').innerText.includes('。。')"),false);
  assert.ok(await phone.read('document.documentElement.scrollWidth <= innerWidth+1'));await phone.shot('reclaim-phone');
  const inventory='/api/v1/projects/'+a.id+'/workspace-reclaims', action='/api/v1/tasks/'+mobileTarget.id+'/workspace/reclaim';
  const replies=(method:string,path:string)=>phone.receipts.filter(r=>r.method===method && r.path===path);
  const inventoryReads=replies('GET',inventory).length, previews=replies('GET',action).length;
  assert.equal(previews,1);assert.equal(replies('POST',action).length,1);assert(replies('POST',action)[0]!.status>=400);
  // 暂缓第二次真实响应的交付，确认等待期不会提供上一份清单的勾选与预览。
  await phone.read(`(()=>{
    // 即使旧选项在一帧内被撤下，DOM 的增删记录也能保留它曾重新出现的证据。
    window.oldOptionsDuringReload=0;
    window.inventoryObserver=new MutationObserver(records=>{
      for(const change of records)for(const node of change.addedNodes){
        if(node instanceof Element)window.oldOptionsDuringReload+=Number(node.matches('input[type=checkbox]'))+node.querySelectorAll('input[type=checkbox]').length;
      }
    });
    window.inventoryObserver.observe(document.querySelector('.reclaim-dialog'),{subtree:true,childList:true});
    const original=window.fetch;
    window.fetch=async(...args)=>{
      const response=await original.apply(window,args);
      if(new URL(response.url).pathname===${JSON.stringify(inventory)}){
        window.fetch=original;
        await new Promise(ok=>window.releaseInventory=ok);
      }
      return response;
    };
  })()`);
  await phone.press('刷新清单');
  await phone.check("typeof window.releaseInventory==='function'");
  await phone.visible('正在读取项目副本');
  assert.equal(await phone.read("document.querySelectorAll('dialog.reclaim-dialog label input').length"),0);
  assert.equal(await phone.read("Array.from(document.querySelectorAll('dialog.reclaim-dialog button')).find(b=>b.innerText==='预览回收')?.disabled"),true);
  assert.equal(replies('GET',action).length,previews);
  assert.equal(await phone.read("window.inventoryObserver.disconnect();window.oldOptionsDuringReload"),0,'第二份清单到达前不能重新挂载旧选项');
  await phone.read("window.releaseInventory();delete window.releaseInventory");
  await until(()=>replies('GET',inventory).length>inventoryReads && replies('GET',inventory).at(-1)?.status===200,'手机重新读取副本清单');
  await choose(phone,mobileTarget.title);await phone.press('预览回收');
  await until(()=>replies('GET',action).length===previews+1 && replies('GET',action).at(-1)?.status===200,'手机第二次只读预览回执');
  await phone.check(phone.el('ul[aria-label="逐项核对结果"]'));
  const confirmed=await phone.read('document.querySelector(".reclaim-dialog").innerText');
  assert.ok(confirmed.includes('确认回收（1）'),confirmed);
  await phone.press('确认回收（1）');
  await pc.send('Page.bringToFront');await pc.press('允许');
  await phone.send('Page.bringToFront');await phone.visible('本次回收已结束');
  assert.equal(existsSync(mobileTarget.workspace!.path!),false);
  assert.equal(replies('POST',action).length,2);assert.equal(replies('POST',action)[1]!.status,200);
  assert.ok(existsSync(drift.workspace!.path!));
  assert.deepEqual(errors,[]);
  console.log('WORKBENCH_B_OK',JSON.stringify({root,historyEvents:events.length}));
} finally {
  close();
  try { await closeTestBrowser(edge, profile); } finally { await t.stop(); }
}
