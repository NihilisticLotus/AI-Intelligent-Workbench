import { closeTestBrowser } from './edge-test-exit.mts';
// Orca 第一批合入能力离线浏览器实操验收脚本（临时 Git 仓库 + 临时 Gateway + 隔离 Edge 配置，零付费调用）。
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { RoleInput } from '../../packages/protocol/src/index';
import { saveRole } from '../../packages/gateway/src/roles';
import { MemorySecretStore } from '../../packages/gateway/src/secrets';
import { WsClient } from '../../packages/gateway/test/helpers';
import { LAN_ALIAS, LAN_SELECTION, startLanGateway } from '../../packages/gateway/test/fixtures/lan-gateway';

const root = mkdtempSync(path.join(tmpdir(), 'aic-orca-browser-'));
const assetsDir = process.env.AIC_ORCA_ASSETS_DIR || path.join(root, 'shots');
mkdirSync(assetsDir, { recursive: true });
const browser = process.env.AIC_TEST_BROWSER
  || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync);
if (!browser) throw Error('请用 AIC_TEST_BROWSER 指定本机 Chromium 浏览器');

const projectDir = path.join(root, 'project');
const profile = path.join(root, 'browser');
mkdirSync(projectDir);
const gitEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' };
const git = (args: string[]) => execFileSync('git', args, { cwd: projectDir, env: gitEnv, stdio: 'pipe', windowsHide: true });
git(['init', '-b', 'main']);
writeFileSync(path.join(projectDir, 'jump.txt'), 'gravity = 9.8\njumpSpeed = 10\n');
const curveName = '关卡曲线.txt';
const curveBase = Array.from({length:260}, (_,i) => '第 ' + (i+1) + ' 关，音量 5');
const curveEdit = curveBase.map((line,i) => (i>=3 && i<=5 || i===11 || i>=19 && i<220) ? line.replace('音量 5','音量 7') : line);
writeFileSync(path.join(projectDir, curveName), curveBase.join('\n') + '\n');
git(['add', 'jump.txt', curveName]);
git(['-c', 'user.name=验收', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', '初始曲线']);

const t = await startLanGateway(
  { webDist: path.resolve(import.meta.dirname, '../../apps/web/dist'), secretStore: new MemorySecretStore() },
  path.join(root, 'gateway'),
);
const s = t.gw.services;
const project = s.projects.create({ name: '跳跃手感离线项目', path: projectDir });
const leadRole = saveRole(s.db, RoleInput.parse({ name: '主策', permission: 'ask', model: 'demo-fast' }));
const numRole = saveRole(s.db, RoleInput.parse({ name: '数值设计', permission: 'ask', model: 'demo-fast' }));

const edge = spawn(
  browser,
  ['--headless=new', '--no-first-run', '--disable-sync', '--disable-background-networking', '--disable-gpu', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'],
  { windowsHide: true, stdio: 'ignore' },
);

let socket: WebSocket | undefined;
let diagnose: () => Promise<string> = async () => '';

async function until<T>(test: () => Promise<T> | T, label: string, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  do {
    const value = await test();
    if (value) return value;
    await delay(100);
  } while (Date.now() < deadline);
  throw Error('等待超时：' + label + ' ' + await diagnose());
}

try {
  const portFile = path.join(profile, 'DevToolsActivePort');
  await until(() => existsSync(portFile), '浏览器启动');
  const debug = 'http://127.0.0.1:' + readFileSync(portFile, 'utf8').split(/\r?\n/)[0];
  const tab = await (await fetch(debug + '/json/new?about:blank', { method: 'PUT' })).json();
  const ws = (socket = new WebSocket(tab.webSocketDebuggerUrl));
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(Error('浏览器连接失败'));
  });
  let seq = 0;
  const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  const errors: string[] = [];
  const commentRequests=new Set<string>(), commentResponses:number[]=[];
  ws.onmessage = (event) => {
    const msg = JSON.parse(String(event.data));
    const p = pending.get(msg.id);
    if (p) {
      pending.delete(msg.id);
      if (msg.error) p.reject(Error(msg.error.message));
      else p.resolve(msg.result);
    }
    if(msg.method==='Network.requestWillBeSent' && msg.params.request.method==='POST' && new URL(msg.params.request.url).pathname.endsWith('/diff-comments'))
      commentRequests.add(msg.params.requestId);
    if(msg.method==='Network.responseReceived' && commentRequests.has(msg.params.requestId)) commentResponses.push(msg.params.response.status);
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
  };
  const send = (method: string, params: object = {}) =>
    new Promise<any>((resolve, reject) => {
      pending.set(++seq, { resolve, reject });
      ws.send(JSON.stringify({ method, params, id: seq }));
    });
  async function evaluate(expression: string) {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description);
    return r.result.value;
  }
  const view = '(Array.from(document.querySelectorAll("dialog[open]")).at(-1)||document)';
  diagnose = async () => JSON.stringify({ errors: errors.slice(-2), view: await evaluate(`({
    hash:location.hash,text:(${view}.innerText??document.body.innerText).slice(0,500),
    changes:document.querySelector('.changes-panel')?.innerText.slice(0,1200)
  })`) });
  const button = (label: string) =>
    `Array.from(${view}.querySelectorAll('button')).find(x=>x.getClientRects().length&&!x.disabled&&(x.innerText.trim()===${JSON.stringify(label)}||x.getAttribute('aria-label')===${JSON.stringify(label)}))`;
  const buttonIncludes = (part: string) =>
    `Array.from(${view}.querySelectorAll('button')).find(x=>x.getClientRects().length&&!x.disabled&&x.innerText.includes(${JSON.stringify(part)}))`;
  async function click(selector: string) {
    const point = await until(
      () =>
        evaluate(
          `(()=>{const el=${selector};if(!el)return null;el.scrollIntoView({block:'nearest'});const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return el.contains(document.elementFromPoint(x,y))?{x,y}:null})()`,
        ),
      selector,
    );
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
    }
  }
  const press = (label: string) => click(button(label));
  async function type(selector: string, value: string) {
    await until(async () => {
      await click(selector);
      return evaluate('document.activeElement===(' + selector + ')');
    }, '输入焦点 ' + selector);
    await send('Input.insertText', { text: value });
  }
  const element = (selector: string) => 'document.querySelector(' + JSON.stringify(selector) + ')';
  const check = (expression: string) => until(() => evaluate('!!(' + expression + ')'), expression);
  const size = (width: number, height: number) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  const shot = async (name: string) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    const out = path.join(root, name + '.png');
    writeFileSync(out, Buffer.from(r.data, 'base64'));
    copyFileSync(out, path.join(assetsDir, name + '.png'));
  };

  await send('Runtime.enable');
  await send('Page.enable');
  await size(1380, 900);
  s.auth.newPairingCode();
  await send('Page.navigate', { url: 'http://127.0.0.1:' + t.port + '/#pair=' + encodeURIComponent(t.code()) });
  await check("document.querySelector('.app')");

  // 1. 创建讨论室并点名「数值设计」生成子任务
  await evaluate('location.hash="#/new"');
  await press('新建讨论室');
  await check(view + '.querySelectorAll("fieldset input").length===2');
  await type(element('#room-title'), '跳跃参数修订会审');
  for (let i = 0; i < 2; i++) {
    const cb = view + '.querySelectorAll("fieldset input")[' + i + ']';
    await until(async () => {
      if (await evaluate(cb + '?.checked')) return true;
      await click(cb);
      await delay(120);
      return evaluate(cb + '?.checked');
    }, '选中岗位 ' + i);
  }
  await press('创建讨论室');
  await check("document.querySelector('.room-options select')");
  await evaluate(`(()=>{const sel=document.querySelector('.room-options select');sel.value='mention';sel.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await check("document.querySelectorAll('.room-options select').length===2");
  await evaluate(`(()=>{const sel=document.querySelectorAll('.room-options select')[1];sel.value=${JSON.stringify(numRole.id)};sel.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await type(element('#prompt'), '请调整跳跃初速度并给出改动');
  // 演示适配器本身不写文件。夹具在真实回合内同步落盘，比较范围由 Gateway 采集。
  const offFirstEdit = s.events.bus.on(event => {
    if (event.type !== 'message.done' || !event.taskId) return;
    const task = s.tasks.get(event.taskId);
    if (task.roleId === numRole.id && task.workspace?.path) {
      writeFileSync(path.join(task.workspace.path, 'jump.txt'), 'gravity = 9.8\njumpSpeed = 12\n');
    }
  });
  try {
    await press('发送');
    await check("document.querySelector('.room-round')?.innerText.includes('已完成')");
  } finally { offFirstEdit(); }

  // 在子任务独立 Git worktree 中制造真实文件改动
  const childId = s.db.get<{ task_id: string }>('SELECT task_id FROM task_links LIMIT 1')!.task_id;
  const childWorktree = s.tasks.get(childId).workspace!.path!;
  assert.match(readFileSync(path.join(childWorktree, 'jump.txt'), 'utf8'), /jumpSpeed = 12/);

  // 2. 从讨论室「子任务进度」直接点击「查看改动」进入子任务 Diff 面板
  await click(element('.room-round summary'));
  await check("document.body.innerText.includes('查看改动')");
  await click(button('查看改动'));
  await check("document.querySelector('.diff-table')?.innerText.includes('jumpSpeed = 12')");

  // 3. 在改动行（新行 2）添加行级意见并保存
  await click("document.querySelector('tr.diff-add .diff-add-btn')");
  await type(element('#diff-comment-input'), '起跳初速度偏低，改成 15 再测手感');
  await press('最近完成轮');
  await check("document.querySelector('ul[aria-label=\"最近完成轮的改动文件\"]')?.innerText.includes('jump.txt')");
  await press('任务累计');
  await check("document.querySelector('#diff-comment-input')?.value.includes('起跳初速度偏低')");
  // 不主动发刷新事件，模拟用户仍看着旧差异时，副本已被另一个编辑器改写。
  writeFileSync(path.join(childWorktree, 'jump.txt'), 'gravity = 9.8\njumpSpeed = 13\n');
  await send('Network.enable');
  await press('保存意见');
  await check("document.querySelector('.changes-panel [role=alert]')?.innerText.includes('差异已经变化')");
  await check("document.querySelector('#diff-comment-input')?.value.includes('起跳初速度偏低')");
  await shot('review-anchor-conflict');
  await press('重新读取改动和意见');
  const reselectedRow="Array.from(document.querySelectorAll('.diff-table tr.diff-add')).find(row=>row.querySelector('code')?.textContent.trim()==='+jumpSpeed = 13')";
  const composer="document.querySelector('.diff-comment-composer')";
  await check("("+reselectedRow+") && "+composer+"?.innerText.includes('原差异已变化')");
  assert.deepEqual(commentResponses,[409]);
  assert.equal(await evaluate(composer+".querySelector('.primary')?.disabled"),true,'已失效行不能保存旧意见');
  await click(element('#diff-comment-input'));
  for(const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  assert.equal(await evaluate(element('#diff-comment-input')+".value"),'起跳初速度偏低，改成 15 再测手感');
  await click("("+reselectedRow+").querySelector('.diff-add-btn')");
  await check("("+reselectedRow+")?.classList.contains('review-selected-row') && ("+reselectedRow+").nextElementSibling?.contains("+composer+") && !"+composer+".querySelector('.primary').disabled");
  await press('保存意见');
  await check("document.querySelector('.diff-comment-card')?.innerText.includes('起跳初速度偏低，改成 15 再测手感')");
  assert.deepEqual(commentResponses,[409,201],'旧位置由 Gateway 拦截一次，新位置保存一次');
  await shot('diff-comment-inline');

  // 4. 一键「交回「数值设计」修订」，并在子任务审批后完成修订回合
  let approvedCount = 0;
  const tableName = '音效参数.csv';
  const extraHeaders = Array.from({ length: 35 }, (_, i) => '备用参数' + (i + 1));
  const tableData = '\uFEFF参数,音量,说明,计算式,' + extraHeaders.join(',') + '\r\n跳跃,0.75,"起跳,落地\n同一条说明",=1+2\r\n';
  const offApprove = s.events.bus.on((ev) => {
    if (ev.type === 'tool.start' && ev.taskId === childId && ev.data.kind === 'edit') {
      writeFileSync(path.join(childWorktree, tableName), tableData);
    }
    if (ev.type === 'approval.requested' && ev.taskId === childId && ev.data.approval.status === 'pending') {
      const allow = ev.data.approval.options.find((o) => o.kind === 'allow_once');
      if (allow) {
        approvedCount++;
        queueMicrotask(() => { void s.tasks.approve(ev.data.approval.id, allow.id, undefined, 'local-browser-test'); });
      }
    }
  });
  try {
    await click(buttonIncludes('交回「数值设计」修订'));
    await check("document.querySelector('.diff-comment-badge.status-sent')?.innerText.includes('已交回修订')");
    await s.tasks.idle();
    assert.ok(approvedCount > 0, '子任务修订应触发并经过审批');
  } finally {
    offApprove();
  }
  const userMsgs = s.events.read({ taskId: childId, after: 0, limit: 300 }).filter((e) => e.type === 'message.user');
  assert.ok(userMsgs.some((e) => e.type === 'message.user' && e.data.text.includes('起跳初速度偏低，改成 15 再测手感')), '反馈应精准送达原子任务');

  // 同一子任务连续两轮；最新轮范围与累计清单分开，配表和行批注各有入口。
  const latestFiles = element('ul[aria-label="最近完成轮的改动文件"]');
  const currentFiles = element('ul[aria-label="改动文件"]');
  const table = element('.workspace-table');
  const chooseFile = (name: string) => click(`Array.from(${currentFiles}?.querySelectorAll('button') ?? []).find(el=>el.textContent.includes(${JSON.stringify(name)}))`);
  await press('最近完成轮');
  await check(latestFiles + '?.innerText.includes(' + JSON.stringify(tableName) + ')');
  assert.equal(await evaluate(latestFiles + ".innerText.includes('jump.txt')"), false);
  await shot('recent-turn-summary');
  await press('任务累计');
  await check(currentFiles + "?.innerText.includes('jump.txt')");
  await chooseFile(tableName);
  await press('配表预览');
  await check(table + "?.innerText.includes('0.75')");
  assert.equal(await evaluate(`Array.from(${table}.querySelectorAll('td')).some(cell=>cell.textContent==='起跳,落地\\n同一条说明')`), true);
  assert.equal(await evaluate(`Array.from(${table}.querySelectorAll('td')).some(cell=>cell.textContent==='=1+2')`), true);
  await check("document.querySelector('.changes-panel')?.innerText.includes('预览已截断')");
  await shot('table-preview-desktop');
  await press('文本差异');
  await check("document.querySelector('.diff-table')?.innerText.includes('0.75')");
  const privateTable = '发行复核.csv';
  writeFileSync(path.join(childWorktree, privateTable), '名称,token\n关卡音效,仅供离线核验\n');
  await press('刷新');
  await chooseFile(privateTable);
  await check("document.querySelector('.change-detail')?.innerText.includes('已隐藏文本差异')");
  assert.equal(await evaluate("document.querySelector('.change-detail').innerText.includes('仅供离线核验')"), false);
  await shot('protected-table-diff');
  await press('配表预览');
  await check(table + "?.innerText.includes('关卡音效') && " + table + "?.innerText.includes('***')");
  assert.equal(await evaluate(table + ".innerText.includes('仅供离线核验')"), false);
  await chooseFile('jump.txt');
  await check("document.querySelector('.diff-table')?.innerText.includes('jumpSpeed = 13')");

  // 5. 边界验收：再写一条草稿意见，随后文件再次变化 -> 刷新 Diff 看到明确「文件已变更，原行位置可能已偏移」提示与默认拦截
  await click(`document.querySelector('button[aria-label="在第 1 行添加意见"]')`);
  await type(element('#diff-comment-input'), '重力系数微调到 10.2');
  await press('保存意见');
  await check("document.body.innerText.includes('重力系数微调到 10.2')");

  // 第二台已配对设备只改批注，Git 树和任务事件序列保持原状。
  s.auth.newPairingCode();
  const reviewer = await t.pair('第二位离线审阅者');
  const commentsUrl = '/tasks/' + childId + '/diff-comments';
  const otherView = await t.api('GET', commentsUrl, { token: reviewer });
  const draft = otherView.json.items.find((c: { body: string }) => c.body === '重力系数微调到 10.2');
  assert.ok(draft);
  const edit = await t.api('PATCH', commentsUrl + '/' + draft.id, { token: reviewer, body: { body: '重力改为 10.3，第二次核对', expectedUpdatedAt: draft.updatedAt } });
  assert.equal(edit.status, 200);
  await press('刷新');
  await check("document.querySelector('.changes-panel')?.innerText.includes('重力改为 10.3，第二次核对')");
  assert.equal(await evaluate("document.querySelector('.changes-panel').innerText.includes('重力系数微调到 10.2')"), false);
  await shot('refreshed-comment');

  // 本页编辑时另一台设备抢先保存。先核对两份正文，再显式按看到的版本提交。
  const savedCard = "Array.from(document.querySelectorAll('.diff-comment-card')).find(c => c.querySelector('.diff-comment-body')?.textContent === '重力改为 10.3，第二次核对')";
  await click(`Array.from((${savedCard}).querySelectorAll('button')).find(b => b.textContent === '编辑')`);
  const editor = element('textarea[aria-label="编辑改动意见"]');
  await click(editor);
  await evaluate(editor + '.select()');
  await send('Input.insertText', { text: '本页试跑后取 10.5' });
  const concurrent = await t.api('PATCH', commentsUrl + '/' + draft.id, {
    token: reviewer, body: { body: '另一页复测后取 10.4', expectedUpdatedAt: edit.json.updatedAt },
  });
  assert.equal(concurrent.status, 200);
  await press('保存修改');
  await check("document.querySelector('.changes-panel [role=alert]')?.innerText.includes('其他页面更改')");
  await press('重新读取改动和意见');
  await check("document.querySelector('.diff-comment-edit [role=status]')?.innerText.includes('另一页复测后取 10.4')");
  assert.equal(await evaluate(editor + '.value'), '本页试跑后取 10.5');
  await shot('comment-edit-conflict');
  await press('按当前版本保存');
  await check("Array.from(document.querySelectorAll('.diff-comment-body')).some(c => c.textContent === '本页试跑后取 10.5')");
  const afterConflict = await t.api('GET', commentsUrl, { token: reviewer });
  const savedEdit = afterConflict.json.items.find((c: { id: string }) => c.id === draft.id);
  assert.equal(savedEdit?.body, '本页试跑后取 10.5');

  // 他页删除正在编辑的意见后，刷新和选行都只保留本页文字，明确保存才创建新记录。
  const editedCard = "Array.from(document.querySelectorAll('.diff-comment-card')).find(c => c.querySelector('.diff-comment-body')?.textContent === '本页试跑后取 10.5')";
  await click(`Array.from((${editedCard}).querySelectorAll('button')).find(b => b.textContent === '编辑')`);
  await click(editor);
  await evaluate(editor + '.select()');
  const retainedText = '保留本页推敲的跳跃意见';
  await send('Input.insertText', { text: retainedText });
  const removed = await t.api('DELETE', commentsUrl + '/' + draft.id + '?expectedUpdatedAt=' + savedEdit.updatedAt, { token: reviewer });
  assert.equal(removed.status, 200);
  await press('刷新');
  await check("document.querySelector('section[aria-label=已删除批注的本页改稿]')?.innerText.includes('原批注已被删除')");
  assert.equal(await evaluate(element('textarea[aria-label=保留的批注改稿]') + '.value'), retainedText);
  await shot('comment-edit-deleted');
  await click("document.querySelector('tr.diff-add button[aria-label=\"在第 2 行添加意见\"]')");
  await check(element('#diff-comment-input') + '?.value === ' + JSON.stringify(retainedText));
  const beforeCreate = await t.api('GET', commentsUrl, { token: reviewer });
  assert.equal(beforeCreate.json.items.some((c: { id: string; body: string }) => c.id === draft.id || c.body === retainedText), false);
  await press('保存意见');
  await check("Array.from(document.querySelectorAll('.diff-comment-body')).some(c => c.textContent === " + JSON.stringify(retainedText) + ')');
  const afterCreate = await t.api('GET', commentsUrl, { token: reviewer });
  assert.equal(afterCreate.json.items.some((c: { id: string }) => c.id === draft.id), false);
  const recovered = afterCreate.json.items.filter((c: { body: string }) => c.body === retainedText);
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].newLine, 2);

  writeFileSync(path.join(childWorktree, 'jump.txt'), 'gravity = 11.5\njumpSpeed = 15\nairControl = 0.8\n');
  await s.tasks.refreshChanges(childId);
  await press('刷新');
  await check("document.body.innerText.includes('文件已变更，原行位置可能已偏移')");
  await click(buttonIncludes('交回「数值设计」修订'));
  await check("document.body.innerText.includes('仍发送旧意见')");
  await shot('diff-comment-outdated');

  // 桌面审阅多行、折叠和分段。在真实 Git 基准上留下一份有版本的已阅标记。
  writeFileSync(path.join(childWorktree,curveName),curveEdit.join('\n') + '\n');
  await press('刷新');
  await chooseFile(curveName);
  await press('并排对照');
  await check("document.querySelector('.diff-table.review-split')");
  await click(buttonIncludes('行上下文'));
  await press('下一段');
  await press('上一段');
  await press('选择多行');
  await press('选取新文件第 4 行');
  await press('选取新文件第 6 行');
  const sample = '曲线离线样例记号';
  await s.secrets.save(sample);
  const curveNote = '第 4 至 6 关的音量需要复听';
  await type(element('#diff-comment-input'), curveNote + '，参考 ' + sample + '。试听 “/样例/声音 样本.wav” 后确认。');
  await press('保存意见');
  await check("Array.from(document.querySelectorAll('.diff-comment-card')).some(c=>c.innerText.includes(" + JSON.stringify(curveNote) + "))");
  await press('标为已阅');
  await check(button('撤销已阅'));
  await shot('range-split-reviewed');
  const rangeList = await t.api('GET', commentsUrl, {token:reviewer});
  assert.equal(rangeList.json.items.find((c: {body:string}) => c.body.includes(curveNote))?.endLine,6);

  await press('导出意见摘要');
  const pickNote = "Array.from(document.querySelectorAll('dialog[open] label')).find(l=>l.innerText.includes(" + JSON.stringify(curveNote) + ")).querySelector('input')";
  await click(pickNote);
  await press('预览摘要');
  const summaryText = "document.querySelector('.review-summary-dialog textarea')";
  await check(summaryText + "?.value.includes('4 至 6') || " + summaryText + "?.value.includes('4至6')");
  const previewText = await evaluate(summaryText + '.value');
  assert.ok(previewText.includes(curveNote) && previewText.includes('***') && !previewText.includes(sample));
  assert.ok(previewText.includes('试听 “（已隐藏路径）” 后确认。') && !previewText.includes('/样例/'));
  assert.ok(!previewText.includes('音量 7') && !previewText.includes('jump.txt'));
  // 隔离剪贴板接收端，核对浏览器交给平台的完整文字，不改动正在使用的系统剪贴板。
  await evaluate("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{window.__reviewCopy=value}}});true");
  await press('复制摘要');
  await check("document.querySelector('.review-summary-dialog [role=status]')?.innerText.includes('已复制')");
  assert.equal(await evaluate('window.__reviewCopy'),previewText);
  await shot('range-summary-preview');
  await press('关闭摘要');

  // 6. 看板多工作树视图：显示岗位名与讨论室子任务标签 + 查看改动入口
  await press('看板');
  await check("document.querySelector('.board-scroll')?.innerText.includes('岗位：数值设计')");
  await check("document.querySelector('.board-scroll')?.innerText.includes('讨论室子任务')");
  await evaluate(`(()=>{const el=document.querySelector('.board-scroll');if(el)el.scrollLeft=el.scrollWidth;})()`);
  await delay(150);
  await shot('board-roles');

  // 7. 离开提醒 / 「等你处理」聚合验证：注入一条讨论室岗位请示，确认徽标更新、点击回到讨论室现场
  const roomId = s.db.get<{ task_id: string }>('SELECT task_id FROM rooms LIMIT 1')!.task_id;
  s.db.run(
    "INSERT INTO room_rounds(id,room_id,text,mode,state,note,posts) VALUES(?,?,?,'lead','paused',?,?)",
    'round_q_demo',
    roomId,
    '确认二段跳手感方向',
    '岗位需要制作人决定：偏向硬核精准还是爽快连跳？',
    JSON.stringify([{ taskId: childId, roleId: numRole.id, text: '偏向硬核精准还是爽快连跳？', kind: 'question', files: [] }]),
  );
  // 聚合接口暂时不可达时，旧徽标不能冒充已同步；通过网页重试恢复。
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['*/api/v1/attention*'] });
  s.events.append({
    type: 'session.notice',
    taskId: roomId,
    sessionId: null,
    data: { level: 'warn', text: '待你决定：数值设计 请示 — 偏向硬核精准还是爽快连跳？' },
  });
  await check("document.querySelector('.sidebar')?.innerText.includes('待办未同步 · 重试')");
  await send('Network.setBlockedURLs', { urls: [] });
  await press('待办未同步 · 重试');
  await check("document.querySelector('.sidebar .sb-item.attn .badge')?.innerText.trim()==='1'");
  await click(`document.querySelector('.sidebar .sb-item.attn')`);
  await check("document.querySelector('.room-history')?.innerText.includes('偏向硬核精准还是爽快连跳？')");

  // 8. 390×844 手机窄屏深色检查（无横向溢出、0 控制台异常）
  await size(390, 844);
  await delay(200);
  const closeSide = await evaluate(`!!document.querySelector('.side button[aria-label="收起右侧面板"]')`);
  if (closeSide) await click(`document.querySelector('.side button[aria-label="收起右侧面板"]')`);
  await delay(200);
  const overflowDark = await evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1');
  assert.equal(overflowDark, true, '390 窄屏深色模式不应横向溢出');
  await shot('mobile-390-dark');
  // 使用第二个回环地址模拟局域网监听，经过真实配对、电脑确认和手机端 Cookie + 设备密钥登录。
  s.auth.newPairingCode();
  const localToken = await t.pair('验收电脑');
  assert.equal((await t.api('PUT', '/access/lan', { token: localToken, body: LAN_SELECTION })).status, 200);
  const computer = await WsClient.connect(t.port, localToken);
  try {
    await computer.call({ op: 'subscribe', data: { lastSeq: s.events.lastSeq() } });
    // 本机浏览器仍保持连接，手机用独立地址与设备身份。
    const desktopTab = await fetch(debug + '/json/new?' + encodeURIComponent('http://127.0.0.1:' + t.port), { method: 'PUT' });
    assert.equal(desktopTab.ok, true);
    // 保活标签已取得前台，将后续点按和截图交还给正在模拟手机的标签。
    await send('Page.bringToFront');
    const pairing = await t.api('POST', '/pairing/local-code', { token: localToken });
    assert.equal(pairing.status, 200);
    await send('Page.navigate', { url: 'http://' + LAN_ALIAS + ':' + t.port + '/' });
    await type(element('#lan-pair-code'), pairing.json.code);
    await press('配对');
    const request = await computer.waitEvent(e => e.type === 'pairing.requested');
    const decision = await t.api('POST', '/pairing/requests/' + request.data.id + '/decision', { token: localToken, body: { allow: true } });
    assert.equal(decision.status, 200);
    await check("document.querySelector('.app')");
    await evaluate('location.hash=' + JSON.stringify('#/t/' + roomId));
    await check("document.querySelector('.room-options select')?.disabled");
    await check("document.querySelector('.room-options')?.innerText.includes('请在电脑上设置')");
    assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'), true);
    await shot('paired-lan-room');
    await evaluate('location.hash=' + JSON.stringify('#/t/' + childId));
    await check("document.querySelector('#prompt')");
    if (!await evaluate("!!document.querySelector('.side')")) await press('显示右侧面板');
    await click(element('#st-diff'));
    await press('最近完成轮');
    await check(latestFiles + '?.innerText.includes(' + JSON.stringify(tableName) + ')');
    await press('任务累计');
    // ISSUE-0216：手指按下后补丁刚好返回，抬起时仍须命中同一个预览按钮。
    let heldPatch: string | undefined;
    const holdPatch = (event: MessageEvent) => {
      const message = JSON.parse(String(event.data));
      if (message.method === 'Fetch.requestPaused') heldPatch = message.params.requestId;
    };
    ws.addEventListener('message', holdPatch);
    try {
      await send('Fetch.enable', { patterns: [{ urlPattern: '*/changes/file*' + encodeURIComponent(tableName), requestStage: 'Response' }] });
      await chooseFile(tableName);
      await until(() => heldPatch, '等待配表的文本补丁');
      const preview = button('配表预览');
      const point = await evaluate(`(()=>{const el=${preview};el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
      await send('Input.dispatchMouseEvent', { type:'mousePressed', ...point, button:'left', clickCount:1 });
      await send('Fetch.continueRequest', { requestId:heldPatch });
      await check("document.querySelector('.change-detail .review-mark-control button')");
      const stillUnderPointer = await evaluate(`(${preview}).contains(document.elementFromPoint(${point.x},${point.y}))`);
      await send('Input.dispatchMouseEvent', { type:'mouseReleased', ...point, button:'left', clickCount:1 });
      assert.equal(stillUnderPointer, true, '补丁返回后，手机上的配表预览仍须留在按下的位置');
    } finally {
      await send('Fetch.disable');
      ws.removeEventListener('message', holdPatch);
    }
    await check(table + "?.innerText.includes('0.75')");
    const scroll = element('[role="region"][aria-label="配表内容"]');
    assert.equal(await evaluate(`(()=>{const el=${scroll};el.scrollLeft=120;return el.scrollLeft>0})()`), true, '超宽配表应允许表内横滚');
    assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'), true);
    await evaluate(scroll + '.scrollLeft=0');
    await shot('table-preview-lan-390');
    unlinkSync(path.join(childWorktree, tableName));
    await press('刷新');
    await check("document.querySelector('.changes-panel')?.innerText.includes('所选文件已不在当前改动中')");
    assert.equal(await evaluate("!!document.querySelector('.change-detail')"), false);
    assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'), true);
    await shot('removed-selection-lan');
    await chooseFile(curveName);
    await check(button('撤销已阅'));
    const changedCurve = [...curveEdit];
    changedCurve[3] = '第 4 关，音量改为 9';
    writeFileSync(path.join(childWorktree,curveName),changedCurve.join('\n') + '\n');
    await press('刷新');
    await check(currentFiles + "?.innerText.includes('需重新审阅')");
    await check("document.querySelector('.diff-table') && !document.querySelector('.diff-table.review-split')");
    const staleCard = "Array.from(document.querySelectorAll('.diff-comment-card.is-outdated')).find(c=>c.innerText.includes(" + JSON.stringify(curveNote) + "))";
    await check(staleCard);
    await click(staleCard + "?.querySelector('summary')");
    await check(staleCard + ".querySelector('.review-compare')?.innerText.includes('音量改为 9')");
    const oldPane = staleCard + ".querySelector('.review-compare pre')";
    await check(oldPane + "?.textContent.includes('第 4 关，音量 7')");
    await shot('range-reopened-lan');
    // 新受保护的样例不应从已关闭再打开的历史对照中返回。
    await click(staleCard + ".querySelector('summary')");
    const {id: protectedSampleId} = await s.secrets.save(curveEdit[3]!);
    await click(staleCard + ".querySelector('summary')");
    await check(staleCard + ".querySelector('.review-compare')?.innerText.match(/隐藏|保护/)");
    assert.ok(!(await evaluate(staleCard + ".querySelector('.review-compare').innerText")).includes(curveEdit[3]));
    s.secrets.delete(protectedSampleId);
    await press('选择多行');
    await press('选取原文件第 4 行');
    await press('选取原文件第 5 行');
    const mobileNote = '手机核对旧音量';
    await type(element('#diff-comment-input'),mobileNote);
    await press('保存意见');
    await check("Array.from(document.querySelectorAll('.diff-comment-card')).some(c=>c.innerText.includes(" + JSON.stringify(mobileNote) + "))");
    const fromPhone = await t.api('GET',commentsUrl,{token:reviewer});
    const oldRange = fromPhone.json.items.find((c:{body:string})=>c.body===mobileNote);
    assert.ok(oldRange?.side==='old' && oldRange.oldLine===4 && oldRange.endLine===5);
    await press('导出意见摘要');
    await click(pickNote);
    await press('预览摘要');
    await check(summaryText + "?.value.includes('位置需复核')");
    await evaluate("Object.defineProperty(navigator,'clipboard',{configurable:true,value:undefined});true");
    await press('复制摘要');
    await check("document.querySelector('.review-summary-dialog [role=status]')?.innerText.includes('已选中摘要')");
    assert.equal(await evaluate(summaryText + '.selectionEnd - ' + summaryText + '.selectionStart'),(await evaluate(summaryText + '.value')).length);
    assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'),true);
    await shot('range-summary-lan');
  } finally {
    await computer.close();
  }
  assert.deepEqual(errors, [], '浏览器运行期间不应出现未捕获异常');
  console.log('ORCA_BROWSER_OK', JSON.stringify({ assetsDir, approvedCount, projectId: project.id, leadRole: leadRole.id, numRole: numRole.id }));
} finally {
  socket?.close();
  try { await closeTestBrowser(edge, profile); } finally { await t.stop(); }
}
