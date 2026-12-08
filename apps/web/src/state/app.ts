// 应用状态与操作：启动、配对、REST 快照、WebSocket 实时事件、各种用户操作。
// 网页界面也只是 /api/v1 的普通客户端，这里不做任何“只有本机才能用”的捷径。
import { openAutomationRun, openDelivery } from './automation-navigation';
import {
  TaskHistoryPage, TaskHistoryPart, EventEnvelope as HistoryEnvelope, HistoryOversizedEvent,
  PromptResult, type HandoffTarget, type HandoffSendOptions, ErrorCode, type AgentKind, type AgentLoginBody, type AgentProfile, type ApiError, type CreateProfileBody, type Device,
  type EventEnvelope, type Group, type Hello, type PatchAgentBody, type PatchProfileBody, type PermissionLevel,
  type AttentionItem, type LanPairingStatus, type Project, type Task,
} from '@aic/protocol';
import { ApiRequestError, HttpClient, toApiError } from '../api/http';
import { Credentials } from '../api/credentials';
import { WsClient, type ConnState } from '../api/ws';
import { guessDeviceName } from '../lib/format';
import { imageCache } from '../lib/image-cache';
import { platform } from '../platform';
import { registerWorkspaceOpener } from '../platform/browser';
import {
  applyAgentSnapshot, applyApprovalSnapshot, applyEvents, applyTaskSnapshot, emptyCore, mergeRestTask, type CoreState,
} from './core';
import { createStore, useStore } from './store';
import { discardSessionDrafts } from './drafts';
import { createFlusher } from './flush';
import { authenticatedStartup } from '../api/credentials';
import { isBriefQuiet, viewingNotice } from './brief-notices';
import { announce, navigate, routeStore } from './ui';
import { readPosition, savePosition } from './reading-position';
import { setPref } from './prefs';
import { requestFocusApproval } from '../components/focus';
import { isLanHostname, isRemoteAccess, pairCodeFromHash, updateAccessPrompts, type AccessPrompt } from '../lib/lan-access';

export type BootState = 'loading' | 'unpaired' | 'ready' | 'error';

export interface AppState extends CoreState {
  boot: BootState;
  /** 启动或配对失败时显示的错误 */
  bootError: ApiError | null;
  /** 配对页：已请求过新配对码（显示“看终端窗口里的配对码”和输入框） */
  pairRequested: boolean;
  initialPairCode: string;
  hello: Hello | null;
  conn: ConnState;
  projects: Project[];
  groups: Group[];
  /** 任务历史是否已经从 REST 取回 */
  history: Record<string, 'loading' | 'done' | 'error'>;
  historyPages: Record<string, HistoryWindow>;
  approvalSync: 'checking' | 'ready' | 'error';
  devices: Device[] | null;
  /** 1.2：各 Agent 的账号列表（按需从 /profiles 拉取，没拉过时没有这个键） */
  profiles: Partial<Record<AgentKind, AgentProfile[]>>;
  /** 目录事件只令快照失效，不覆盖正在编辑的表单。 */
  independentCatalogVersion: number;
}

export const appStore = createStore<AppState>({
  ...emptyCore(), boot: 'loading', bootError: null, pairRequested: false, initialPairCode: '', hello: null, conn: 'idle',
  projects: [], groups: [], history: {}, historyPages: {}, approvalSync: 'checking', devices: null, profiles: {}, independentCatalogVersion: 0,
});
export const useApp = <S>(sel: (s: AppState) => S) => useStore(appStore, sel);
export const useRemoteAccess = () => useApp((s) => isRemoteAccess(s.hello));
export const accessPromptStore = createStore<AccessPrompt[]>([]);
export const lanSuspendedSeq = createStore(0);
export const pairingUsedSeq = createStore(0);
export const attentionVersion = createStore(0);
export const roomWorkVersion = createStore(0);
export const roomQuestionTarget = createStore<{roomId:string;roundId:string;questionId?:string}|null>(null);
export const dismissAccessPrompt = (id: string) => accessPromptStore.set((items) => items.filter(({ request }) => request.id !== id));
const set = (fn: (s: AppState) => AppState) => appStore.set(fn);

/** 设备凭据：存哪里、要哪种都由 Platform 决定，界面代码不碰 */
export const creds = new Credentials(platform.secureStorage, platform.tokenDelivery);

export const api = new HttpClient({
  baseUrl: platform.baseUrl,
  getAuthHeaders: () => creds.headers(),
  onUnauthorized: () => toUnpaired(),
});

let ws: WsClient | null = null;
registerWorkspaceOpener(async taskId=>{await api.openWorkspace(taskId);});

// ---------- 实时事件：每帧合并一次，流式输出时不会每个字都触发一次渲染 ----------
let queue: EventEnvelope[] = [];
const scheduleFlush = createFlusher({
  raf: (run) => typeof requestAnimationFrame !== 'undefined' ? requestAnimationFrame(run) : undefined,
  setTimeout: (run,ms)=>setTimeout(run,ms), visibility: () => typeof document !== 'undefined' && document.visibilityState === 'visible', flush: flushEvents,
});
function enqueueEvent(ev: EventEnvelope) { queue.push(ev); scheduleFlush(); }
function flushEvents() {
  if (!queue.length) return;
  const batch = queue;
  queue = [];
  const before = appStore.get();
  set((s) => ({ ...s, ...applyEvents(s, batch, 'ws') }));
  sideEffects(before, batch);
}

/** 桌面提示和读屏播报只使用 Gateway 已脱敏的待办快照。过期事件不再播报。 */
export async function notifyPendingAttention(approvals: Set<string>, rooms: Set<string>, automationRuns = new Set<string>()) {
  if (!approvals.size && !rooms.size && !automationRuns.size) return;
  const snapshot = await api.attention();
  for (const item of snapshot.items) {
    const approval = item.kind !== 'room_question';
    if (item.kind === 'automation') {
      if (!automationRuns.has(item.runId)) continue;
    } else if (item.approvalId ? !approvals.has(item.approvalId) : !rooms.has(item.questionId??item.taskId)) continue;
    if (isBriefQuiet(appStore.get().hello?.device.id??'') || viewingNotice(item.id)) continue;
    const subject = [item.roleName, item.taskTitle].filter(Boolean).join(' · ');
    const title = (approval ? '有审批等你处理' : '岗位需要你决定') + (subject ? ' · ' + subject : '');
    announce(title + '：' + item.summary);
    void platform.notify({ title, body: item.summary, tag: item.id, onClick: () => openAttentionItem(item) });
  }
}

export function openAttentionItem(item: AttentionItem) {
  if (item.kind === 'automation') {
    openAutomationRun(item.projectId, item.ruleId, item.runId);
    return;
  }
  setPref('workView', 'chat');
  if(item.kind==='room_question' && item.roomId && item.roundId)roomQuestionTarget.set(()=>({roomId:item.roomId!,roundId:item.roundId!,questionId:item.questionId}));
  navigate({ page: 'task', taskId: item.taskId });
  if (item.approvalId) requestFocusApproval(item.approvalId);
}

/** 事件带来的界面副作用：播报、系统通知 */
function sideEffects(before: AppState, batch: EventEnvelope[]) {
  if (batch.some((ev) => ev.type === 'independent.catalog_changed')) {
    set((s) => ({ ...s, independentCatalogVersion: s.independentCatalogVersion + 1 }));
    void refreshAgents().catch(() => { /* 目录页保留错误提示，断线后由完整快照恢复。 */ });
  }
  const approvals = new Set<string>();
  const rooms = new Set<string>();
  const automationRuns = new Set<string>();
  const deliveries=new Map<string,{projectId:string;hookId:string;groupId:string}>();
  for (const ev of batch) {
    if(ev.type==='webhook.changed') {attentionVersion.set(v=>v+1);if(ev.data.notify) deliveries.set(ev.data.groupId,ev.data);}
    if(ev.type==='room.work_changed'){
      roomWorkVersion.set(n=>n+1);
      attentionVersion.set(n=>n+1);
    }
    if (ev.type === 'automation.changed') {
      attentionVersion.set(v => v + 1);
      if (ev.data.pending && ev.data.runId) automationRuns.add(ev.data.runId);
    }
    if (ev.type === 'access.lan_suspended') lanSuspendedSeq.set(() => ev.seq);
    if (ev.type === 'pairing.requested') pairingUsedSeq.set(() => ev.seq);
    const prompts = accessPromptStore.get();
    const next = updateAccessPrompts(prompts, ev);
    if (next !== prompts) accessPromptStore.set(() => next);
    if (next.length > prompts.length && ev.type === 'pairing.requested') {
      void platform.notify({ title: '有新设备请求连接', body: ev.data.name, tag: ev.data.id });
    }
    if (next.length > prompts.length && ev.type === 'access.confirm_requested') {
      void platform.notify({ title: '有远程操作等你确认', body: ev.data.deviceName, tag: ev.data.id });
    }
    if (ev.type === 'approval.requested' && !before.approvals[ev.data.approval.id] && ev.data.approval.status === 'pending') {
      approvals.add(ev.data.approval.id);
      attentionVersion.set((v) => v + 1);
    }
    if (ev.type === 'approval.resolved') {
      attentionVersion.set((v) => v + 1);
    }
    if (ev.type === 'session.notice' && ev.taskId && ev.data.text.startsWith('待你决定：')) {
      rooms.add(ev.data.id??ev.taskId);
      attentionVersion.set((v) => v + 1);
    }
    if (ev.type === 'task.updated' && ev.taskId && appStore.get().tasks[ev.taskId]?.roomId === ev.taskId) {
      attentionVersion.set((v) => v + 1);
    }
    if (ev.type === 'message.done') announce('消息完成');
    // 1.2：登录完成后刷新账号列表（登录状态变了）；Agent 状态变化时已经拉过的账号列表也刷新一次
    if (ev.type === 'agent.login') {
      const d = ev.data;
      const prev = before.logins[d.loginId];
      if (prev?.state !== d.state && (d.state === 'succeeded' || d.state === 'failed')) {
        announce(d.state === 'succeeded' ? '登录成功' : '登录没有完成');
        if (appStore.get().profiles[d.kind]) void loadProfiles(d.kind).catch(() => { /* 下次再说 */ });
      }
    }
    if (ev.type === 'agent.status' && appStore.get().profiles[ev.data.agent.kind]) {
      void loadProfiles(ev.data.agent.kind).catch(() => { /* 下次再说 */ });
    }
  }
  for(const d of deliveries.values()) {
    const tag='delivery:'+d.groupId;
    if(isBriefQuiet(appStore.get().hello?.device.id??'') || viewingNotice(tag) || viewingNotice('hook:'+d.hookId)) continue;
    void platform.notify({title:'构建通知有新回执',body:'打开投递记录查看结果',tag,onClick:()=>openDelivery(d.projectId,d.hookId,d.groupId)});
  }
  void notifyPendingAttention(approvals, rooms, automationRuns).catch(() => { /* 无可核对的摘要；侧栏提供重试。 */ });
}

// ---------- 启动 ----------
let booting: Promise<void> | null = null;
/** 同一时间只跑一次启动流程（React 开发模式会把 effect 执行两次，配对码只能用一次） */
export function boot(): Promise<void> {
  booting ??= doBoot().finally(() => { booting = null; });
  return booting;
}
async function doBoot() {
  imageCache.clear();
  set((s) => ({ ...s, boot: 'loading', bootError: null }));
  if (!creds.isLoaded) await creds.load();
  // 1) 地址栏带 #pair=<配对码>：先清掉地址栏里的配对码；已有有效凭据就直接进入，不重复配对
  //    （每次启动脚本都会带新码打开浏览器，重复配对会不断产生新设备、留下无人持有的旧令牌）
  const code = pairCodeFromHash(location.hash);
  if (code !== null) {
    history.replaceState(null, '', location.pathname + location.search);
    routeStore.set(() => ({ page: 'home' }));
    let hello: Hello | null = null;
    if (creds.has) {
      try { hello = await api.hello(); } catch (e) {
        if (!(e instanceof ApiRequestError && e.status === 401)) { set((s) => ({ ...s, boot: 'error', bootError: toApiError(e) })); return; }
      }
    }
    if (hello) { await startOrFail(hello); return; }
    if (isLanHostname(location.hostname)) {
      toUnpaired(code);
      return;
    }
    try {
      await pairWith(code);
    } catch (e) {
      set((s) => ({ ...s, boot: 'unpaired', bootError: toApiError(e) }));
      return;
    }
  }
  await authenticatedStartup(creds.has, () => startOrFail(), toUnpaired);
}

async function startOrFail(hello?: Hello) {
  try {
    await start(hello);
  } catch (e) {
    if (e instanceof ApiRequestError && e.status === 401) { toUnpaired(); return; }
    set((s) => ({ ...s, boot: 'error', bootError: toApiError(e) }));
  }
}

/** 用配对码配对，并按 Platform 保存凭据 */
async function pairWith(code: string) {
  const r = await api.pairingComplete(code.trim(), guessDeviceName(), platform.kind, platform.tokenDelivery);
  await creds.save(r);
}

/** 取 /hello 和各种快照，然后连 WebSocket */
async function start(prefetched?: Hello) {
  const hello = prefetched ?? await api.hello();
  const atSeq = hello.lastSeq;
  const [projects, groups, tasks, agents, approvals] = await Promise.all([
    api.projects(), api.groups(), api.tasks(), api.agents(), api.pendingApprovals(),
  ]);
  set((s) => {
    let core: CoreState = { ...s, wsSeq: Math.max(s.wsSeq, atSeq) };
    core = applyTaskSnapshot(core, tasks, atSeq);
    core = applyApprovalSnapshot(core, approvals, atSeq);
    core = applyAgentSnapshot(core, agents, atSeq);
    return { ...s, ...core, hello, projects, groups, boot: 'ready', bootError: null, pairRequested: false, initialPairCode: '' };
  });
  connectWs();
}

function connectWs() {
  ws?.stop();
  ws = new WsClient({
    url: () => api.wsUrl(),
    protocols: () => creds.wsProtocols(),
    getLastSeq: () => appStore.get().wsSeq,
    initialBootId: appStore.get().hello?.bootId ?? null,
    onEvent: enqueueEvent,
    onSkippedSeq: (seq) => set((s) => (seq > s.wsSeq ? { ...s, wsSeq: seq } : s)),
    onReplayed: (upToSeq, info) => {
      flushEvents();
      // 服务端的数据库被重置或换了（seq 比我们记得的小）：清空本地事件状态，重新拉快照
      if (info.reset || upToSeq < appStore.get().wsSeq) void resetAndRestart();
      else {
        set((s) => {
          const wsSeq = Math.max(s.wsSeq, upToSeq);
          const logins = info.restarted ? {} : s.logins;
          return wsSeq === s.wsSeq && logins === s.logins ? s : { ...s, wsSeq, logins };
        });
        const pending = info.pendingAccess;
        if (pending) accessPromptStore.set(() => pending);
        void recheckApprovals();
        if (info.restarted) {
          void Promise.all([api.hello(), api.agents()]).then(([hello, agents]) => {
            set((s) => {
              let core: CoreState = s;
              core = applyAgentSnapshot(core, agents, hello.lastSeq);
              return { ...s, ...core, hello };
            });
          }).catch(() => {});
        }
      }
    },
    onState: (conn) => {
      set((s) => ({ ...s, conn }));
      if (conn !== 'online') { approvalGeneration++; set(s => ({...s, approvalSync:'checking'})); }
      if (conn === 'unauthorized') toUnpaired();
      if (conn === 'online') void resyncAfterReconnect();
    },
    probe: async () => { try { await api.hello(); return true; } catch (e) { return e instanceof ApiRequestError && e.code !== 'client.network'; } },
    onConnectFailure: (attempt) => {
      // 浏览器看不到握手失败的 HTTP 状态码：连续失败时用 /hello 判断是不是令牌失效
      if (attempt === 2 || attempt % 5 === 0) api.hello().catch(() => { /* 401 会走 onUnauthorized */ });
    },
  });
  ws.start();
}

/** 重连后：事件已由 lastSeq 补齐；项目、分组不走事件，顺手刷新一次 */
let firstOnline = true;
async function resyncAfterReconnect() {
  if (firstOnline) { firstOnline = false; return; }
  try {
    const [projects, groups] = await Promise.all([api.projects(), api.groups()]);
    set((s) => ({ ...s, projects, groups }));
  } catch { /* 下次再说 */ }
}

async function resetAndRestart() {
  historyGeneration++;
  discardSessionDrafts();
  imageCache.clear();
  ws?.stop();
  ws = null;
  queue = [];
  accessPromptStore.set(() => []);
  firstOnline = true;
  set((s) => ({ ...s, ...emptyCore(), history: {}, historyPages:{}, approvalSync:'checking', devices: null, profiles: {} }));
  await startOrFail();
}

function toUnpaired(initialPairCode?: string) {
  historyGeneration++;
  discardSessionDrafts();
  imageCache.clear();
  ws?.stop();
  ws = null;
  queue = [];
  firstOnline = true;
  accessPromptStore.set(() => []);
  // 凭据已失效（或设备被吊销）：清掉本地保存的密钥 / 令牌
  void creds.clear();
  set((s) => (s.boot === 'unpaired' && initialPairCode === undefined ? s :
    { ...s, ...emptyCore(), hello: null, projects: [], groups: [], history: {}, historyPages:{}, approvalSync:'checking', profiles: {}, devices: null,
      boot: 'unpaired', conn: 'idle', pairRequested: false, bootError: null, initialPairCode: initialPairCode ?? '' }));
}

// ---------- 配对 ----------
export async function requestPairingCode(): Promise<ApiError | null> {
  try {
    await api.pairingStart();
    set((s) => ({ ...s, pairRequested: true, bootError: null }));
    return null;
  } catch (e) {
    return toApiError(e);
  }
}
export async function completePairing(code: string): Promise<ApiError | null> {
  try {
    ws?.stop();
    ws = null;
    await pairWith(code);
    await start();
    return null;
  } catch (e) {
    return toApiError(e);
  }
}

export const submitLanPairing = (code: string) => api.lanPairingComplete(code, guessDeviceName(undefined, 'lan'));

export async function finishLanPairing(result: Extract<LanPairingStatus, { status: 'paired' }>) {
  await creds.save({ device: result.device, key: result.key });
  await startOrFail();
}

let approvalGeneration = 0;
export async function recheckApprovals() {
  const generation = ++approvalGeneration;
  set(s=>({...s,approvalSync:'checking'}));
  try {
    const hello = await api.hello();
    const pending = await api.pendingApprovals();
    if (generation === approvalGeneration) set(s=>({...s,...applyApprovalSnapshot(s,pending,hello.lastSeq),approvalSync:'ready'}));
  } catch {
    if (generation === approvalGeneration) set(s=>({...s,approvalSync:'error'}));
  }
}

// ---------- 任务历史 ----------
interface HistoryWindow {
  before: number | null;
  after: number | null;
  snapshotSeq: number;
  firstSeq: number;
  lastSeq: number;
  latestStart: number;
  oversized: HistoryOversizedEvent[];
  splitTurn: boolean;
  loading: boolean;
}
let historyGeneration = 0;
function addHistoryPage(s: AppState, taskId: string, page: TaskHistoryPage, direction?: 'before' | 'after', current?:TaskHistoryPage) {
  const previous = direction ? s.historyPages[taskId] : undefined;
  const missing = new Map((previous?.oversized ?? []).map(row => [row.seq,row]));
  for (const row of page.oversized) missing.set(row.seq,row);
  // 历史用于阅读；当前任务与待审批以启动快照及实时事件为准，翻到旧请示不能将它重新激活。
  const logs = applyEvents(s, current ? [...page.items,...current.items] : page.items, 'history').logs;
  const seqs = [...page.items,...page.oversized].map(row => row.seq);
  const present = new Set(logs[taskId]?.map(row=>row.seq));
  const window:HistoryWindow = {
    before: direction === 'after' && previous ? previous.before : page.before,
    after: direction === 'before' && previous ? previous.after : page.after,
    snapshotSeq:page.snapshotSeq, loading:false,
    latestStart:previous?.latestStart ?? Math.min(...[...(current??page).items,...(current??page).oversized].map(e=>e.seq),page.snapshotSeq+1),
    splitTurn:direction === 'after' && previous ? previous.splitTurn : page.splitTurn,
    firstSeq:Math.min(previous?.firstSeq ?? Infinity, ...seqs),
    lastSeq:Math.max(previous?.lastSeq ?? 0, ...seqs),
    oversized:[...missing.values()].filter(row=>!present.has(row.seq)).sort((a,b)=>a.seq-b.seq),
  };
  return {...s, logs, history:{...s.history,[taskId]:'done' as const},historyPages:{...s.historyPages,[taskId]:window}};
}

export async function loadHistory(taskId: string, latest = false) {
  const generation = historyGeneration, state = appStore.get(), st = state.history[taskId];
  if (st === 'loading' || (!latest && st === 'done')) return;
  const device = state.hello?.device.id ?? '';
  const point = !latest && readPosition(device,taskId);
  if (latest) savePosition(device,taskId,null);
  set(s=>({...s,history:{...s.history,[taskId]:'loading'}}));
  const path = '/tasks/' + encodeURIComponent(taskId) + '/history';
  try {
    let page:TaskHistoryPage;
    try { page = await api.request('GET',path,{parse:TaskHistoryPage,query:point ? {anchor:point.seq} : {}}); }
    catch (e) {
      if (!point || !(e instanceof ApiRequestError) || e.status !== 404 || generation !== historyGeneration) throw e;
      savePosition(device,taskId,null);
      page = await api.request('GET',path,{parse:TaskHistoryPage});
    }
    // 从旧行恢复时另取一页最新上下文，让执行操作只使用当前轮的错误、模型与提示词。
    const current=point && page.after!==null ? await api.request('GET',path,{parse:TaskHistoryPage,query:{through:page.snapshotSeq}}) : undefined;
    if (generation === historyGeneration) set(s=>addHistoryPage(s,taskId,page,undefined,current));
  } catch (e) {
    if (generation !== historyGeneration) return;
    set(s=>({...s,history:{...s.history,[taskId]:'error'}}));
    throw e;
  }
}

export async function extendHistory(taskId: string, direction: 'before' | 'after') {
  const state=appStore.get(), prev=state.historyPages[taskId], cursor=prev?.[direction];
  if (!prev || cursor == null || prev.loading || state.history[taskId] !== 'done') return;
  const busy={...prev,loading:true};
  set(s=>({...s,historyPages:{...s.historyPages,[taskId]:busy}}));
  try {
    const page=await api.request('GET','/tasks/'+encodeURIComponent(taskId)+'/history',{
      query:{[direction]:cursor,through:prev.snapshotSeq},parse:TaskHistoryPage});
    if (page[direction] !== null && (direction==='before' ? page.before! >= cursor : page.after! <= cursor)) throw Error('对话分页没有前进，请重新读取。');
    set(s=>s.historyPages[taskId]===busy ? addHistoryPage(s,taskId,page,direction) : s);
  } finally {
    set(s=>s.historyPages[taskId]===busy ? {...s,historyPages:{...s.historyPages,[taskId]:prev}} : s);
  }
}

/** 阅读和重试共用事件分段校验；只有用户主动操作才下载正文。 */
async function readHistoryEvent(taskId:string, row:HistoryOversizedEvent, signal?:AbortSignal, progress?:(bytes:number)=>void) {
  const generation=historyGeneration, bytes=new Uint8Array(row.payloadBytes);
  let offset=0;
  while (!signal?.aborted && generation===historyGeneration) {
    const part=await api.request('GET','/tasks/'+encodeURIComponent(taskId)+'/history/'+row.seq+'/part',{query:{offset},parse:TaskHistoryPart});
    if (signal?.aborted || generation!==historyGeneration) return;
    const raw=atob(part.base64);
    if (part.seq!==row.seq || part.offset!==offset || !raw.length || offset+raw.length>bytes.length) throw Error('长记录分段不一致，请重试。');
    for (let i=0;i<raw.length;i++) bytes[offset+i]=raw.charCodeAt(i);
    offset+=raw.length; progress?.(offset);
    if (part.nextOffset===null) {
      if (offset!==bytes.length) throw Error('长记录不完整，请重试。');
      return HistoryEnvelope.parse({...row,data:JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))});
    }
    if (part.nextOffset!==offset) throw Error('长记录游标不连续，请重试。');
  }
}

export async function readLongEvent(taskId:string, row:HistoryOversizedEvent, signal:AbortSignal, progress:(bytes:number)=>void) {
  const event=await readHistoryEvent(taskId,row,signal,progress);
  if(!event || signal.aborted) return;
  set(s=>{
    const window=s.historyPages[taskId];
    if (!window?.oversized.some(v=>v.seq===row.seq)) return s;
    return {...s,logs:applyEvents(s,[event],'history').logs,historyPages:{...s.historyPages,[taskId]:{
      ...window,oversized:window.oversized.filter(v=>v.seq!==row.seq)}}};
  });
}

/** 最新一轮本身可能跨数页；通过 Gateway 定位其用户发言，不使用屏幕上旧轮的内容重试。 */
export async function retryPromptText(taskId:string) {
  const generation=historyGeneration;
  const row=await api.request('GET','/tasks/'+encodeURIComponent(taskId)+'/history/latest-user',{parse:HistoryOversizedEvent.nullable()});
  if(!row) return null;
  if(generation!==historyGeneration || row.taskId!==taskId || row.type!=='message.user') throw Error('任务状态已变化，请重新打开任务。');
  const cached=appStore.get().logs[taskId]?.find(e=>e.seq===row.seq);
  const event=cached??await readHistoryEvent(taskId,row);
  if (event?.type!=='message.user' || generation!==historyGeneration) throw Error('无法读取这一轮发言，请重新打开任务。');
  if (appStore.get().logs[taskId]?.some(e=>e.type==='message.user' && e.seq>row.seq)) throw Error('已有更新的发言，请核对后再试。');
  return event.data.text;
}
const retries=new Map<string,Promise<boolean>>();
export function retryTask(taskId:string) {
  const active=retries.get(taskId);
  if(active) return active;
  const result=retryPromptText(taskId).then(async text=>{
    if(!text) return false;
    if(['running','waiting','queued'].includes(appStore.get().tasks[taskId]?.status??'')) throw Error('Agent 正在工作，等这一轮结束再试。');
    await sendPrompt(taskId,text);
    return true;
  }).finally(()=>retries.delete(taskId));
  retries.set(taskId,result);
  return result;
}

// ---------- 指令（WebSocket） ----------
const notConnected = () => Promise.reject(new ApiRequestError({ code: 'client.offline', message: '还没有连上服务', actions: [] }));
export const sendPrompt = (taskId: string, text: string, attachments?: string[], target?:HandoffTarget, handoff?:HandoffSendOptions) =>
  ws ? ws.request('prompt', { taskId, text, attachments, target, handoff }, target?180_000:undefined).then(value=>PromptResult.parse(value)) : notConnected();
export const cancelTask = (taskId: string) => (ws ? ws.request('cancel', { taskId }) : notConnected());
export const approve = (approvalId: string, optionId: string, note?: string, alwaysAllow?:import('@aic/protocol').AlwaysAllowConfirmation) =>
  ws && ws.state === 'online' && appStore.get().approvalSync === 'ready' && appStore.get().approvals[approvalId]?.status === 'pending' ? ws.request('approve', { approvalId, optionId, ...(note ? { note } : {}), ...(alwaysAllow ? { alwaysAllow } : {}) },
    alwaysAllow && isRemoteAccess(appStore.get().hello) ? 125_000 : undefined) : notConnected();
export const switchConfig = (taskId: string, patch: { model?: string; effort?: string; profileId?: string }) =>
  ws ? ws.request('switch', { taskId, ...patch }) : notConnected();

// ---------- REST 操作 ----------
const upsert = <T extends { id: string }>(list: T[], item: T) =>
  list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item];

/**
 * 用接口返回的任务更新本地。REST 响应不带 seq，可能比已经到达的 WebSocket 事件旧
 * （例如 PATCH 期间任务刚变成“等待审批”）：本地已经有这条任务的事件时以事件为准，
 * 服务端每次修改都会推 task.updated；只有本地还没有这条任务时才写入。
 */
export function putTask(t: Task) {
  set((s) => ({ ...s, ...mergeRestTask(s, t) }));
}

export async function createTask(body: Parameters<HttpClient['createTask']>[0]) {
  const t = await api.createTask(body);
  putTask(t);
  return t;
}
export async function patchTask(id: string, body: { title?: string; groupId?: string | null; permission?: PermissionLevel; profileId?: string | null }) {
  const t = await api.patchTask(id, body);
  putTask(t);
  return t;
}
export async function createProject(name: string, path: string) {
  const p = await api.createProject(name, path);
  set((s) => ({ ...s, projects: upsert(s.projects, p) }));
  return p;
}
export async function renameProject(id: string, name: string) {
  const p = await api.patchProject(id, { name });
  set((s) => ({ ...s, projects: upsert(s.projects, p) }));
}
export async function saveProjectSettings(id:string,body:import('@aic/protocol').PatchProjectBody) {
  const p=await api.patchProject(id,body);set(s=>({...s,projects:upsert(s.projects,p)}));return p;
}
export async function removeProject(id: string, revision: string) {
  await api.deleteProject(id, revision);
  set((s) => {
    const tasks = Object.fromEntries(Object.entries(s.tasks).filter(([, t]) => t.projectId !== id));
    return { ...s, projects: s.projects.filter((p) => p.id !== id), tasks };
  });
}
export async function createGroup(name: string) {
  const g = await api.createGroup(name);
  set((s) => ({ ...s, groups: upsert(s.groups, g) }));
  return g;
}
export async function renameGroup(id: string, name: string) {
  const g = await api.patchGroup(id, { name });
  set((s) => ({ ...s, groups: upsert(s.groups, g) }));
}
export async function deleteGroup(id: string) {
  await api.deleteGroup(id);
  // 服务端把这些任务的 groupId 置空；本地同步做一次，随后的 task.updated 事件会再确认
  set((s) => {
    const tasks = { ...s.tasks };
    for (const [k, t] of Object.entries(tasks)) if (t.groupId === id) tasks[k] = { ...t, groupId: null };
    return { ...s, groups: s.groups.filter((g) => g.id !== id), tasks };
  });
}
export async function refreshAgents() {
  const agents = await api.agents();
  set((s) => ({ ...s, ...applyAgentSnapshot(s, agents, s.wsSeq) }));
}

// ---------- 1.2：真实 Agent、登录、账号 ----------
/** 重新检测全部 Agent。连的是还没有 /agents/redetect 的旧版 Gateway 时退回重新读取列表 */
export async function redetectAgents() {
  let agents;
  try {
    agents = await api.redetectAgents();
  } catch (e) {
    if (!(e instanceof ApiRequestError && e.status === 404)) throw e;
    agents = await api.agents();
  }
  set((s) => ({ ...s, ...applyAgentSnapshot(s, agents, s.wsSeq) }));
  // 登录状态可能变了：已经拉过的账号列表一并刷新
  await Promise.all(Object.keys(appStore.get().profiles).map((k) => loadProfiles(k as AgentKind).catch(() => undefined)));
}
export async function patchAgent(kind: AgentKind, body: PatchAgentBody) {
  const a = await api.patchAgent(kind, body);
  if (a) {
    set((s) => ({ ...s, agents: s.agents.map((x) => (x.kind === kind ? a : x)) }));
  } else {
    await refreshAgents();
  }
}
export async function loadProfiles(kind: AgentKind) {
  const list = await api.profiles(kind);
  set((s) => ({ ...s, profiles: { ...s.profiles, [kind]: list.filter((p) => p.agent === kind) } }));
  return list;
}
const putProfile = (p: AgentProfile) => set((s) => {
  let list = upsert(s.profiles[p.agent] ?? [], p);
  // 设为默认后，同一个 Agent 的其他账号不再是默认
  if (p.isDefault) list = list.map((x) => (x.id !== p.id && x.isDefault ? { ...x, isDefault: false } : x));
  return { ...s, profiles: { ...s.profiles, [p.agent]: list } };
});
/** 账号变了：AgentInfo.profiles（卡片、新建任务、切换器用的账号概要）以服务端为准，重新读一次 /agents（只读缓存，不触发探测） */
const refreshAgentsQuietly = () => { void refreshAgents().catch(() => { /* 等下一次 agent.status */ }); };
export async function createProfile(body: CreateProfileBody) {
  const p = await api.createProfile(body);
  putProfile(p);
  refreshAgentsQuietly();
  return p;
}
export async function patchProfile(id: string, body: PatchProfileBody) {
  const p = await api.patchProfile(id, body);
  putProfile(p);
  // 默认账号变了：卡片上的账号概要由 agent.status 更新，这里顺手拉一次列表保证一致
  if (body.isDefault) await loadProfiles(p.agent).catch(() => undefined);
  if (body.isDefault || body.name !== undefined) refreshAgentsQuietly();
  return p;
}
/** 返回 Gateway 给的 keptDir：账号的独立配置目录是否保留在磁盘上 */
export async function deleteProfile(p: AgentProfile): Promise<{ keptDir: boolean }> {
  const r = await api.deleteProfile(p.id);
  set((s) => ({ ...s, profiles: { ...s.profiles, [p.agent]: (s.profiles[p.agent] ?? []).filter((x) => x.id !== p.id) } }));
  refreshAgentsQuietly();
  return { keptDir: r.keptDir };
}
export async function refreshProfileModels(id: string) {
  const p = await api.refreshProfileModels(id);
  putProfile(p);
  return p;
}
export async function clearRetiredProfileSecret(id: string) {
  const p = await api.clearRetiredProfileSecret(id);
  putProfile(p);
  return p;
}
export const startLogin = (kind: AgentKind, body: AgentLoginBody) => api.startLogin(kind, body);
export const cancelLogin = (kind: AgentKind, loginId: string) => api.cancelLogin(kind, loginId);
export const sendLoginCode = (kind: AgentKind, loginId: string, code: string) => api.sendLoginCode(kind, loginId, code);
export async function testAgent(kind: AgentKind, body: { profileId?: string; sendMessage?: boolean }) {
  const r = await api.testAgent(kind, body);
  // 测试结果会写回账号的 lastTestAt / lastTestOk；测试时读到的模型列表会进能力缓存，卡片也刷新一次
  if (appStore.get().profiles[kind]) void loadProfiles(kind).catch(() => undefined);
  refreshAgentsQuietly();
  return r;
}
export async function loadDevices() {
  const devices = await api.devices();
  set((s) => ({ ...s, devices }));
}
export async function revokeDevice(id: string) {
  await api.revokeDevice(id);
  set((s) => ({ ...s, devices: s.devices?.filter((d) => d.id !== id) ?? null }));
}

export function isUnauthorized(err: ApiError) { return err.code === ErrorCode.Unauthorized; }
