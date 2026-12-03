import { WorkspaceRetention, WorkspaceOperationResult, WorkspaceChanges, WorkspaceFileDiff, WorkspaceTurnChanges, WorkspaceTablePreview, type MergeWorkspaceBody } from '@aic/protocol';
import { PermissionRuleSet, PermissionRulePreview, type PutPermissionRulesBody, type PatchProjectBody } from '@aic/protocol';
// REST 客户端：所有请求都走 /api/v1，统一处理错误格式 ApiError。
// 只认一个基础地址 baseUrl（默认同源 ''）；以后局域网或外网访问时只是换这个地址。
// 凭据由 getAuthHeaders 提供（见 credentials.ts）：浏览器是 HttpOnly Cookie（credentials: 'include'）+ X-AIC-Key，
// 桌面和手机应用是 Authorization: Bearer。
import {
  AttachmentInfo, AgentInfo, AgentLoginResult, AgentProfile, AgentTestResult, API_BASE, ApiError, Approval, DeleteProfileResult, Device, ErrorCode, EventEnvelope,
  FsBrowseResult, Group, Hello, OkResult, Page, PairingCompleteResult, PairingStartResult, Project, ProjectRemovalPreview, RedetectResult, Task, TaskDraft,
  type AgentKind, type AgentLoginBody, type CreateProfileBody, type DeviceKind, type PatchAgentBody, type PatchProfileBody, type PutTaskDraftBody,
} from '@aic/protocol';
import { z } from 'zod';
import { CheckpointRestorePreview, HandoffActionResult, HandoffRecord, HandoffSettings, HandoffSummaryUsage, type HandoffReturnBody, TaskMemoryList } from '@aic/protocol';
import { TaskUsage, TaskFile, SavedEnvironment, type CreateEnvironmentBody } from '@aic/protocol';
import {
  IndependentService, IndependentModel, IndependentDefault, IndependentNetworkSettings, IndependentDiscoveryState, ImportIndependentModelsResult,
  IndependentTaskState, IndependentHistoryPage, IndependentApprovalDetail, type IndependentTaskOptions, type IndependentCheckpointBody,
  type CreateIndependentServiceBody, type PatchIndependentServiceBody, type CreateIndependentModelBody,
  type PatchIndependentModelBody, type PatchIndependentOverridesBody, type DiscoverIndependentModelsBody, type ImportIndependentModelsBody,
} from '@aic/protocol';
import {
  AccessAuditEntry, LanPairingCode, LanPairingPending, LanPairingStatus, LanState, MonitorOverview, RevokeLanResult,
  SecurityStatus, UsageCapEvaluation, type PutLanBody, type UpsertUsageCapBody,
  McpParseResult, McpServerSummary, McpTestResult, TaskMcpConnections,
  type CreateMcpServerBody, type PatchMcpServerBody, type PutTaskMcpOverridesBody,
  ImportLocalSkillsResult, SkillDetail, SkillLocalScanResult, SkillScanReport, SkillSummary, TaskSkillsState,
  type CreateSkillBody, type ImportLocalSkillsBody, type PatchSkillBody, type PutTaskSkillOverridesBody,
  type ScanLocalSkillsBody, type ScanSkillContentBody,
  AttentionSummary, DiffComment, DiffCommentList, SendDiffCommentsResult,
  type CreateDiffCommentBody, type PatchDiffCommentBody, type SendDiffCommentsBody,
} from '@aic/protocol';

/** 客户端自己产生的错误码（网络断开、超时等），不在服务端协议里 */
export const ClientErrorCode = {
  Network: 'client.network',
  BadResponse: 'client.bad_response',
  Offline: 'client.offline',
  AckTimeout: 'client.ack_timeout',
  /** 断线期间服务重启了：断线前没收到回应的指令不再重发，交给用户确认 */
  ServerRestarted: 'client.server_restarted',
} as const;

/** 带 ApiError 的异常：界面直接展示 message / hint，并把 actions 渲染成按钮 */
export class ApiRequestError extends Error {
  readonly error: ApiError;
  readonly status: number;
  constructor(error: ApiError, status = 0) {
    super(error.message);
    this.error = error;
    this.status = status;
  }
  get code() { return this.error.code; }
}

export function toApiError(e: unknown): ApiError {
  if (e instanceof ApiRequestError) return e.error;
  return { code: ClientErrorCode.Network, message: '出了点问题', hint: e instanceof Error ? e.message : String(e), actions: [] };
}

export interface HttpClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  /** 每个请求附带的鉴权头（设备密钥或 Bearer 令牌） */
  getAuthHeaders?: () => Record<string, string>;
  /** 收到 401 时回调（令牌失效或设备被吊销），界面据此回到配对页 */
  onUnauthorized?: (err: ApiError) => void;
}

type Query = Record<string, string | number | undefined | null>;

async function allPages<T>(read: (cursor: string | null) => Promise<{ items: T[]; nextCursor: string | null }>): Promise<T[]> {
  const result: T[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const page = await read(cursor);
    result.push(...page.items);
    cursor = page.nextCursor;
    if (cursor !== null) {
      if (seen.has(cursor)) throw new ApiRequestError({ code: ClientErrorCode.BadResponse, message: '列表分页没有前进，请刷新后重试', actions: [] });
      seen.add(cursor);
    }
  } while (cursor !== null);
  return result;
}

/** 列表接口统一是协议里的分页格式 { items, nextCursor } */
const listOf = <T extends z.ZodTypeAny>(item: T) => ({
  parse(raw: unknown): { items: z.infer<T>[]; nextCursor: string | null } {
    return Page(item).parse(raw) as { items: z.infer<T>[]; nextCursor: string | null };
  },
});

/** 单个实体直接返回（不包一层） */
const oneOf = <T extends z.ZodTypeAny>(schema: T) => ({
  parse(raw: unknown): z.infer<T> { return schema.parse(raw); },
});

/**
 * 历史事件分页：逐条解析，不认识的事件（新版 Gateway 加的类型）跳过，和 WebSocket 一样处理（phase-1.md 第 2 节）。
 * 只有分页外壳不对时才报错。rawCount、lastSeq 按原始条数算，分页不会因为跳过的事件卡住
 */
export function parseEventPage(raw: unknown): { items: EventEnvelope[]; nextCursor: string | null; rawCount: number; lastSeq: number | null; skipped: number } {
  const shell = Page(z.unknown()).parse(raw);
  const items: EventEnvelope[] = [];
  let lastSeq: number | null = null;
  for (const it of shell.items) {
    const seq = (it as { seq?: unknown } | null)?.seq;
    if (typeof seq === 'number') lastSeq = seq;
    const p = EventEnvelope.safeParse(it);
    if (p.success) items.push(p.data);
  }
  return { items, nextCursor: shell.nextCursor, rawCount: shell.items.length, lastSeq, skipped: shell.items.length - items.length };
}

export class HttpClient {
  readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly opts: HttpClientOptions;

  constructor(opts: HttpClientOptions = {}) {
    this.opts = opts;
    this.baseUrl = (opts.baseUrl ?? '').replace(/\/+$/, '');
    this.fetchImpl = opts.fetchImpl ?? ((...a) => globalThis.fetch(...a));
  }

  /** WebSocket 地址：同源时由当前页面地址推导 */
  wsUrl(): string {
    const base = this.baseUrl || (typeof location !== 'undefined' ? location.origin : 'http://127.0.0.1:17890');
    return base.replace(/^http/, 'ws') + API_BASE + '/ws';
  }

  async request<T = unknown>(method: string, path: string, opts: { query?: Query; body?: unknown; parse?: { parse(raw: unknown): T } } = {}): Promise<T> {
    let url = this.baseUrl + API_BASE + path;
    if (opts.query) {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(opts.query)) if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
      const s = qs.toString();
      if (s) url += '?' + s;
    }
    const headers: Record<string, string> = { accept: 'application/json', ...this.opts.getAuthHeaders?.() };
    if (opts.body !== undefined) headers['content-type'] = 'application/json';

    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method, headers, credentials: 'include',
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      });
    } catch {
      throw new ApiRequestError({
        code: ClientErrorCode.Network, message: '连不上 AI Console 服务',
        hint: '确认启动脚本的窗口还开着；关掉了就重新双击“启动 AI Console”。', actions: [{ label: '重试', action: 'retry' }],
      });
    }

    const text = await res.text();
    let data: unknown = undefined;
    if (text) {
      try { data = JSON.parse(text); } catch { data = undefined; }
    }
    if (!res.ok) {
      const parsed = ApiError.safeParse(data);
      const err: ApiError = parsed.success ? parsed.data : {
        code: res.status === 401 ? ErrorCode.Unauthorized : ClientErrorCode.BadResponse,
        message: res.status === 401 ? '这台设备还没有配对' : `服务返回了错误（${res.status}）`,
        actions: [],
      };
      if (res.status === 401) this.opts.onUnauthorized?.(err);
      throw new ApiRequestError(err, res.status);
    }
    if (!opts.parse) return data as T;
    try {
      return opts.parse.parse(data);
    } catch (e) {
      throw new ApiRequestError({
        code: ClientErrorCode.BadResponse, message: '服务返回的数据和界面版本不匹配',
        hint: '刷新页面；还不行就重新启动 AI Console。' + (e instanceof Error ? `（${e.message.slice(0, 200)}）` : ''),
        actions: [{ label: '刷新页面', action: 'reload' }],
      }, res.status);
    }
  }

  attachmentInfo(taskId: string, id: string) { return this.request('GET', `/tasks/${encodeURIComponent(taskId)}/attachments/${encodeURIComponent(id)}/info`, { parse: AttachmentInfo }); }
  async attachmentBlob(taskId: string, id: string): Promise<Blob> {
    const res = await this.fetchImpl(this.baseUrl + API_BASE + `/tasks/${encodeURIComponent(taskId)}/attachments/${encodeURIComponent(id)}`, { credentials: 'include', headers: this.opts.getAuthHeaders?.() });
    if (!res.ok) {
      let raw: unknown;
      try { raw = await res.json(); } catch { raw = undefined; }
      const parsed = ApiError.safeParse(raw);
      const body = parsed.success ? parsed.data : { code: res.status === 401 ? ErrorCode.Unauthorized : 'server.internal', message: res.status === 401 ? '这台设备的令牌已失效' : `读取附件失败（HTTP ${res.status}）`, actions: [] };
      if (res.status === 401) this.opts.onUnauthorized?.(body);
      throw new ApiRequestError(body, res.status);
    }
    return res.blob();
  }
  uploadAttachment(taskId: string, file: File, progress: (n: number) => void, signal?: AbortSignal): Promise<AttachmentInfo> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', this.baseUrl + API_BASE + `/tasks/${encodeURIComponent(taskId)}/attachments`); xhr.withCredentials = true;
      xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream'); xhr.setRequestHeader('X-AIC-Filename', encodeURIComponent(file.name));
      for (const [key,value] of Object.entries(this.opts.getAuthHeaders?.() ?? {})) xhr.setRequestHeader(key,value);
      xhr.upload.onprogress = (ev) => { if(ev.lengthComputable) progress(Math.round(ev.loaded / ev.total * 100)); };
      const abort = () => xhr.abort(); const cleanup = () => signal?.removeEventListener('abort', abort);
      xhr.onload = () => {
        cleanup();
        let data: unknown;
        try { data = JSON.parse(xhr.responseText); } catch { data = undefined; }
        if (xhr.status >= 200 && xhr.status < 300) {
          try { resolve(AttachmentInfo.parse(data)); } catch { reject(new Error('上传响应无法识别')); }
          return;
        }
        const parsed = ApiError.safeParse(data);
        const error = parsed.success ? parsed.data : { code: xhr.status === 401 ? ErrorCode.Unauthorized : 'server.internal', message: xhr.status === 401 ? '这台设备的令牌已失效' : `上传附件失败（HTTP ${xhr.status}）`, actions: [] };
        if (xhr.status === 401) this.opts.onUnauthorized?.(error);
        reject(new ApiRequestError(error, xhr.status));
      };
      xhr.onerror = () => { cleanup(); reject(new Error('附件上传失败，请检查连接后重试')); }; xhr.onabort = () => { cleanup(); reject(new Error('附件上传已取消')); };
      if(signal?.aborted) { reject(new Error('附件上传已取消'));return; }signal?.addEventListener('abort',abort,{once:true});xhr.send(file);
    });
  }

  // ---------- 具体接口 ----------
  independentServices() { return this.request('GET', '/independent/services', { parse: listOf(IndependentService) }).then((r) => r.items); }
  independentService(id: string) { return this.request('GET', `/independent/services/${encodeURIComponent(id)}`, { parse: IndependentService }); }
  createIndependentService(body: CreateIndependentServiceBody) { return this.request('POST', '/independent/services', { body, parse: IndependentService }); }
  patchIndependentService(id: string, body: PatchIndependentServiceBody) { return this.request('PATCH', `/independent/services/${encodeURIComponent(id)}`, { body, parse: IndependentService }); }
  deleteIndependentService(id: string) { return this.request('DELETE', `/independent/services/${encodeURIComponent(id)}`, { parse: OkResult }); }
  independentModels(id: string) { return this.request('GET', `/independent/services/${encodeURIComponent(id)}/models`, { parse: listOf(IndependentModel) }).then((r) => r.items); }
  independentModel(sid: string, mid: string) { return this.request('GET', `/independent/services/${encodeURIComponent(sid)}/models/${encodeURIComponent(mid)}`, { parse: IndependentModel }); }
  createIndependentModel(id: string, body: CreateIndependentModelBody) { return this.request('POST', `/independent/services/${encodeURIComponent(id)}/models`, { body, parse: IndependentModel }); }
  patchIndependentModel(sid: string, mid: string, body: PatchIndependentModelBody) { return this.request('PATCH', `/independent/services/${encodeURIComponent(sid)}/models/${encodeURIComponent(mid)}`, { body, parse: IndependentModel }); }
  deleteIndependentModel(sid: string, mid: string) { return this.request('DELETE', `/independent/services/${encodeURIComponent(sid)}/models/${encodeURIComponent(mid)}`, { parse: OkResult }); }
  patchIndependentOverrides(sid: string, mid: string, body: PatchIndependentOverridesBody) { return this.request('PATCH', `/independent/services/${encodeURIComponent(sid)}/models/${encodeURIComponent(mid)}/overrides`, { body, parse: IndependentModel }); }
  independentDefault() { return this.request('GET', '/independent/default', { parse: IndependentDefault }); }
  putIndependentDefault(body: IndependentDefault) { return this.request('PUT', '/independent/default', { body, parse: IndependentDefault }); }
  independentNetwork() { return this.request('GET', '/independent/network', { parse: IndependentNetworkSettings }); }
  putIndependentNetwork(body: IndependentNetworkSettings) { return this.request('PUT', '/independent/network', { body, parse: IndependentNetworkSettings }); }
  independentDiscovery(id: string) { return this.request('GET', `/independent/services/${encodeURIComponent(id)}/discovery`, { parse: IndependentDiscoveryState }); }
  discoverIndependentModels(id: string, body: DiscoverIndependentModelsBody) { return this.request('POST', `/independent/services/${encodeURIComponent(id)}/discovery`, { body, parse: IndependentDiscoveryState }); }
  importIndependentModels(id: string, body: ImportIndependentModelsBody) { return this.request('POST', `/independent/services/${encodeURIComponent(id)}/models/import`, { body, parse: ImportIndependentModelsResult }); }
  hello() { return this.request('GET', '/hello', { parse: Hello }); }
  securityStatus() { return this.request('GET', '/security/status', { parse: SecurityStatus }); }
  monitorOverview() { return this.request('GET', '/monitor/overview', { parse: MonitorOverview }); }
  monitorCaps() { return this.request('GET', '/monitor/caps', { parse: listOf(UsageCapEvaluation) }).then((r) => r.items); }
  saveMonitorCap(body: UpsertUsageCapBody) { return this.request('PUT', '/monitor/caps', { body, parse: UsageCapEvaluation }); }
  deleteMonitorCap(id: string) { return this.request('DELETE', `/monitor/caps/${encodeURIComponent(id)}`, { parse: OkResult }); }
  mcpServers() { return this.request('GET', '/mcp/servers', { parse: listOf(McpServerSummary) }).then((r) => r.items); }
  parseMcp(input: string) { return this.request('POST', '/mcp/parse', { body: { input }, parse: McpParseResult }); }
  createMcpServer(body: CreateMcpServerBody) { return this.request('POST', '/mcp/servers', { body, parse: McpServerSummary }); }
  patchMcpServer(id: string, body: PatchMcpServerBody) { return this.request('PATCH', `/mcp/servers/${encodeURIComponent(id)}`, { body, parse: McpServerSummary }); }
  deleteMcpServer(id: string) { return this.request('DELETE', `/mcp/servers/${encodeURIComponent(id)}`, { parse: OkResult }); }
  testMcpServer(id: string) { return this.request('POST', `/mcp/servers/${encodeURIComponent(id)}/test`, { body: {}, parse: McpTestResult }); }
  taskMcp(taskId: string) { return this.request('GET', `/tasks/${encodeURIComponent(taskId)}/mcp`, { parse: TaskMcpConnections }); }
  putTaskMcp(taskId: string, body: PutTaskMcpOverridesBody) { return this.request('PUT', `/tasks/${encodeURIComponent(taskId)}/mcp`, { body, parse: TaskMcpConnections }); }
  skills() { return this.request('GET', '/skills', { parse: listOf(SkillSummary) }).then((r) => r.items); }
  skill(id: string) { return this.request('GET', `/skills/${encodeURIComponent(id)}`, { parse: SkillDetail }); }
  scanSkillContent(body: ScanSkillContentBody) { return this.request('POST', '/skills/scan-content', { body, parse: SkillScanReport }); }
  createSkill(body: CreateSkillBody) { return this.request('POST', '/skills', { body, parse: SkillDetail }); }
  patchSkill(id: string, body: PatchSkillBody) { return this.request('PATCH', `/skills/${encodeURIComponent(id)}`, { body, parse: SkillDetail }); }
  deleteSkill(id: string) { return this.request('DELETE', `/skills/${encodeURIComponent(id)}`, { parse: OkResult }); }
  scanLocalSkills(body: ScanLocalSkillsBody) { return this.request('POST', '/skills/scan-local', { body, parse: SkillLocalScanResult }); }
  importLocalSkills(body: ImportLocalSkillsBody) { return this.request('POST', '/skills/import-local', { body, parse: ImportLocalSkillsResult }); }
  taskSkills(taskId: string) { return this.request('GET', `/tasks/${encodeURIComponent(taskId)}/skills`, { parse: TaskSkillsState }); }
  putTaskSkills(taskId: string, body: PutTaskSkillOverridesBody) { return this.request('PUT', `/tasks/${encodeURIComponent(taskId)}/skills`, { body, parse: TaskSkillsState }); }
  pairingStart() { return this.request('POST', '/pairing/start', { body: {}, parse: PairingStartResult }); }
  /** kind / tokenDelivery 由 Platform 决定：浏览器要 Cookie + 设备密钥，桌面和手机要 Bearer 令牌 */
  pairingComplete(code: string, deviceName: string, kind: DeviceKind, tokenDelivery: 'cookie' | 'bearer') {
    return this.request('POST', '/pairing/complete', { body: { code, deviceName, kind, tokenDelivery }, parse: PairingCompleteResult });
  }
  devices() { return this.request('GET', '/devices', { parse: listOf(Device) }).then((r) => r.items); }
  revokeDevice(id: string) { return this.request('DELETE', `/devices/${encodeURIComponent(id)}`); }
  revokeLanDevices() { return this.request('DELETE', '/devices/lan', { parse: RevokeLanResult }); }
  lanState() { return this.request('GET', '/access/lan', { parse: LanState }); }
  putLan(body: PutLanBody) { return this.request('PUT', '/access/lan', { body, parse: LanState }); }
  updateLanFirewall() { return this.request('POST', '/access/lan/firewall', { parse: LanState }); }
  accessAudit(cursor?: string) { return this.request('GET', '/access/audit', { query: { cursor }, parse: listOf(AccessAuditEntry) }); }
  localPairingCode() { return this.request('POST', '/pairing/local-code', { parse: LanPairingCode }); }
  lanPairingComplete(code: string, deviceName: string) {
    return this.request('POST', '/pairing/complete', { body: { code, deviceName, kind: 'browser', tokenDelivery: 'cookie' }, parse: LanPairingPending });
  }
  lanPairingStatus(id: string) { return this.request('GET', `/pairing/requests/${encodeURIComponent(id)}`, { parse: LanPairingStatus }); }
  decideLanPairing(id: string, allow: boolean) {
    return this.request('POST', `/pairing/requests/${encodeURIComponent(id)}/decision`, { body: { allow }, parse: OkResult });
  }
  decideRemoteAction(id: string, allow: boolean) {
    return this.request('POST', `/access/confirmations/${encodeURIComponent(id)}/decision`, { body: { allow }, parse: OkResult });
  }

  projects() { return this.request('GET', '/projects', { parse: listOf(Project) }).then((r) => r.items); }
  environments() { return this.request('GET', '/environments', { parse: listOf(SavedEnvironment) }).then((r) => r.items); }
  saveEnvironment(body: CreateEnvironmentBody) { return this.request('POST', '/environments', { body, parse: oneOf(SavedEnvironment) }); }
  deleteEnvironment(id: string) { return this.request('DELETE', `/environments/${encodeURIComponent(id)}`, { parse: oneOf(OkResult) }); }
  taskUsage(id: string) { return this.request('GET', `/tasks/${encodeURIComponent(id)}/usage`, { parse: oneOf(TaskUsage) }); }
  taskChanges(id: string) { return this.request('GET', `/tasks/${encodeURIComponent(id)}/changes`, { parse: oneOf(WorkspaceChanges) }); }
  latestTurnChanges(id: string) { return this.request('GET', `/tasks/${encodeURIComponent(id)}/changes/latest-turn`, { parse: oneOf(WorkspaceTurnChanges) }); }
  workspaceTablePreview(id: string, path: string) { return this.request('GET', `/tasks/${encodeURIComponent(id)}/changes/table`, { query: { path }, parse: oneOf(WorkspaceTablePreview) }); }
  taskFileDiff(id: string, path: string) { return this.request('GET', `/tasks/${encodeURIComponent(id)}/changes/file`, { query: { path }, parse: oneOf(WorkspaceFileDiff) }); }
  restoreWorkspaceFile(id: string, path: string) { return this.request('POST', `/tasks/${encodeURIComponent(id)}/changes/restore`, { body: { path }, parse: oneOf(WorkspaceChanges) }); }
  mergeWorkspace(id:string,body:MergeWorkspaceBody) {return this.request('POST',`/tasks/${encodeURIComponent(id)}/merge`,{body,parse:oneOf(WorkspaceOperationResult)});}
  discardWorkspace(id:string) {return this.request('POST',`/tasks/${encodeURIComponent(id)}/discard`,{parse:oneOf(WorkspaceOperationResult)});}
  rollbackWorkspace(id:string) {return this.request('POST',`/tasks/${encodeURIComponent(id)}/rollback`,{parse:oneOf(WorkspaceOperationResult)});}
  openWorkspace(id:string) {return this.request('POST',`/tasks/${encodeURIComponent(id)}/workspace/open`,{parse:oneOf(OkResult)});}
  workspaceRetention() {return this.request('GET','/settings/workspaces',{parse:oneOf(WorkspaceRetention)});}
  setWorkspaceRetention(body:WorkspaceRetention) {return this.request('PUT','/settings/workspaces',{body,parse:oneOf(WorkspaceRetention)});}
  taskFiles(id: string) { return this.request('GET', `/tasks/${encodeURIComponent(id)}/files`, { parse: listOf(TaskFile) }).then((r) => r.items); }
  handoffSettings() {return this.request('GET','/settings/handoff',{parse:HandoffSettings});}
  saveHandoffSettings(body:HandoffSettings) {return this.request('PUT','/settings/handoff',{body,parse:HandoffSettings});}
  summaryUsage() {return this.request('GET','/settings/handoff/usage',{parse:HandoffSummaryUsage});}
  private handoffPath(taskId:string,id:string) {return '/tasks/'+encodeURIComponent(taskId)+'/handoff/'+encodeURIComponent(id);}
  handoff(taskId:string,id:string) {return this.request('GET',this.handoffPath(taskId,id),{parse:HandoffRecord});}
  restorePreview(taskId:string,id:string) {return this.request('GET',this.handoffPath(taskId,id)+'/restore',{parse:CheckpointRestorePreview});}
  cancelHandoff(taskId:string,id:string) {return this.request('DELETE',this.handoffPath(taskId,id),{parse:HandoffRecord});}
  handoffAction(taskId:string,id:string,action:'return'|'redo',body:HandoffReturnBody) {
    return this.request('POST',this.handoffPath(taskId,id)+'/'+action,{body,parse:HandoffActionResult});
  }
  createIndependentConfig(id:string,body:IndependentTaskOptions) {
    return this.request('POST','/tasks/'+encodeURIComponent(id)+'/independent',{body,parse:IndependentTaskState});
  }
  taskMemory(id: string) { return this.request('GET', `/tasks/${encodeURIComponent(id)}/memory`, { parse:oneOf(TaskMemoryList) }); }
  markConstraint(id: string, sourceSeq: number) {
    return this.request('POST', `/tasks/${encodeURIComponent(id)}/memory`, { body:{kind:'constraint',sourceSeq}, parse:oneOf(TaskMemoryList) });
  }
  createProject(name: string, path: string) { return this.request('POST', '/projects', { body: { name, path }, parse: oneOf(Project) }); }
  patchProject(id: string, body: PatchProjectBody) { return this.request('PATCH', `/projects/${encodeURIComponent(id)}`, { body, parse: oneOf(Project) }); }
  projectRules(id:string) {return this.request('GET',`/projects/${encodeURIComponent(id)}/rules`,{parse:oneOf(PermissionRuleSet)});}
  putProjectRules(id:string,body:PutPermissionRulesBody) {return this.request('PUT',`/projects/${encodeURIComponent(id)}/rules`,{body,parse:oneOf(PermissionRuleSet)});}
  approvalRule(id:string) {return this.request('GET',`/approvals/${encodeURIComponent(id)}/rule`,{parse:oneOf(PermissionRulePreview)});}
  projectRemovalPreview(id: string) {
    return this.request('GET', `/projects/${encodeURIComponent(id)}/removal-preview`, { parse: ProjectRemovalPreview });
  }
  deleteProject(id: string, revision?: string) {
    return this.request('DELETE', `/projects/${encodeURIComponent(id)}`, { query: { revision } });
  }
  /** 只列文件夹；子文件夹很多时分页，cursor 传上一页的 nextCursor */
  browse(path?: string | null, cursor?: string | null) {
    return this.request('GET', '/fs/browse', { query: { path: path ?? undefined, cursor: cursor ?? undefined }, parse: FsBrowseResult });
  }

  groups() { return this.request('GET', '/groups', { parse: listOf(Group) }).then((r) => r.items); }
  createGroup(name: string) { return this.request('POST', '/groups', { body: { name }, parse: oneOf(Group) }); }
  patchGroup(id: string, body: { name?: string; ord?: number }) { return this.request('PATCH', `/groups/${encodeURIComponent(id)}`, { body, parse: oneOf(Group) }); }
  deleteGroup(id: string) { return this.request('DELETE', `/groups/${encodeURIComponent(id)}`); }

  /** 任务列表：按游标翻完所有页 */
  async tasks(query: { projectId?: string; groupId?: string } = {}): Promise<Task[]> {
    return allPages<Task>(cursor => this.request('GET', '/tasks', { query: { ...query, cursor }, parse: listOf(Task) }));
  }
  task(id: string) { return this.request('GET', `/tasks/${encodeURIComponent(id)}`, { parse: oneOf(Task) }); }
  moveTaskQueue(id: string, position: number) { return this.request('POST', `/tasks/${encodeURIComponent(id)}/queue`, { body: { position }, parse: oneOf(Task) }); }
  deleteTask(id:string) {return this.request('DELETE',`/tasks/${encodeURIComponent(id)}`,{parse:oneOf(OkResult)});}
  createTask(body: {
    projectId: string; groupId: string | null; prompt: string; title?: string; roleId?: string;
    agent: string; model: string | null; effort: string | null; permission: string;
    /** 1.2：不传或 null 表示用该 Agent 的默认账号 */
    profileId?: string | null; deferPrompt?: boolean; attachments?: string[];
    independent?: IndependentTaskOptions;
  }) { return this.request('POST', '/tasks', { body, parse: oneOf(Task) }); }
  prepareWorkspace(id: string) { return this.request('POST', `/tasks/${encodeURIComponent(id)}/workspace/prepare`, { body: { confirmLargeCopy: true }, parse: oneOf(Task) }); }
  patchTask(id: string, body: { title?: string; groupId?: string | null; permission?: string; profileId?: string | null }) {
    return this.request('PATCH', `/tasks/${encodeURIComponent(id)}`, { body, parse: oneOf(Task) });
  }
  /** 任务历史事件：after 之后最多 limit 条（不认识的事件类型跳过） */
  taskEvents(id: string, after: number, limit = 500) {
    return this.request('GET', `/tasks/${encodeURIComponent(id)}/events`, { query: { after, limit }, parse: { parse: parseEventPage } });
  }
  agents() { return this.request('GET', '/agents', { parse: listOf(AgentInfo) }).then((r) => r.items); }

  // ---------- 1.2：真实 Agent、登录、账号（phase-1.md 6.6.2） ----------
  /** 任务草稿（输入框里没发出去的文字和注释） */
  getDraft(taskId: string) { return this.request('GET', `/tasks/${encodeURIComponent(taskId)}/draft`, { parse: TaskDraft }); }
  putDraft(taskId: string, body: PutTaskDraftBody) { return this.request('PUT', `/tasks/${encodeURIComponent(taskId)}/draft`, { body, parse: TaskDraft }); }
  /** 重新检测全部 Agent（版本、登录、能力缓存失效） */
  redetectAgents() { return this.request('POST', '/agents/redetect', { body: {}, parse: RedetectResult }).then((r) => r.items); }
  /** 返回值以服务端为准：给了 AgentInfo 就用，否则返回 null，由调用方重新拉 /agents */
  patchAgent(kind: AgentKind, body: PatchAgentBody) {
    return this.request('PATCH', `/agents/${encodeURIComponent(kind)}`, { body }).then((raw) => {
      const p = AgentInfo.safeParse(raw);
      return p.success ? p.data : null;
    });
  }
  startLogin(kind: AgentKind, body: AgentLoginBody) {
    return this.request('POST', `/agents/${encodeURIComponent(kind)}/login`, { body, parse: AgentLoginResult });
  }
  cancelLogin(kind: AgentKind, loginId: string) {
    return this.request('POST', `/agents/${encodeURIComponent(kind)}/login/${encodeURIComponent(loginId)}/cancel`, { body: {}, parse: OkResult });
  }
  sendLoginCode(kind: AgentKind, loginId: string, code: string) {
    return this.request('POST', `/agents/${encodeURIComponent(kind)}/login/${encodeURIComponent(loginId)}/code`, { body: { code }, parse: OkResult });
  }
  testAgent(kind: AgentKind, body: { profileId?: string; sendMessage?: boolean }) {
    return this.request('POST', `/agents/${encodeURIComponent(kind)}/test`, { body, parse: AgentTestResult });
  }
  /** 账号列表：按游标翻完所有页 */
  async profiles(agent?: AgentKind): Promise<AgentProfile[]> {
    return allPages<AgentProfile>(cursor => this.request('GET', '/profiles', { query: { agent, cursor }, parse: listOf(AgentProfile) }));
  }
  /** apiKey 只在这个请求体里出现一次；响应里只有 hasSecret 和末 4 位 */
  createProfile(body: CreateProfileBody) { return this.request('POST', '/profiles', { body, parse: oneOf(AgentProfile) }); }
  patchProfile(id: string, body: PatchProfileBody) { return this.request('PATCH', `/profiles/${encodeURIComponent(id)}`, { body, parse: oneOf(AgentProfile) }); }
  /** keptDir：账号的独立配置目录（登录信息）保留在磁盘上，界面据此提示 */
  deleteProfile(id: string) { return this.request('DELETE', `/profiles/${encodeURIComponent(id)}`, { parse: DeleteProfileResult }); }
  clearRetiredProfileSecret(id: string) { return this.request('DELETE', `/profiles/${encodeURIComponent(id)}/secret`, { parse: oneOf(AgentProfile) }); }
  refreshProfileModels(id: string) { return this.request('POST', `/profiles/${encodeURIComponent(id)}/models/refresh`, { body: {}, parse: oneOf(AgentProfile) }); }
  pendingApprovals() { return this.request('GET', '/approvals', { query: { status: 'pending' }, parse: listOf(Approval) }).then((r) => r.items); }
  independentTask(id: string) { return this.request('GET', `/tasks/${encodeURIComponent(id)}/independent`, { parse: IndependentTaskState }); }
  configureIndependentTask(id: string, expectedRevision: number, options: IndependentTaskOptions) {
    return this.request('PUT', `/tasks/${encodeURIComponent(id)}/independent`, { body: { expectedRevision, options }, parse: IndependentTaskState });
  }
  recoverIndependentTask(id: string, expectedRevision: number) {
    return this.request('POST', `/tasks/${encodeURIComponent(id)}/independent/recover`, { body: { expectedRevision, acknowledged: true }, parse: IndependentTaskState });
  }
  independentHistory(id: string, after = 0) { return this.request('GET', `/tasks/${encodeURIComponent(id)}/independent/history`, { query: { after, limit: 20 }, parse: IndependentHistoryPage }); }
  checkpointIndependentTask(id: string, body: IndependentCheckpointBody) {
    return this.request('POST', `/tasks/${encodeURIComponent(id)}/independent/checkpoint`, { body, parse: IndependentTaskState });
  }
  independentApproval(id: string, toolId: string) { return this.request('GET', `/tasks/${encodeURIComponent(id)}/independent/approvals/${encodeURIComponent(toolId)}`, { parse: IndependentApprovalDetail }); }
  attention() { return this.request('GET', '/attention', { parse: AttentionSummary }); }
  listDiffComments(taskId: string, path?: string) {
    return this.request('GET', `/tasks/${encodeURIComponent(taskId)}/diff-comments`, { query: path ? { path } : undefined, parse: DiffCommentList });
  }
  createDiffComment(taskId: string, body: CreateDiffCommentBody) {
    return this.request('POST', `/tasks/${encodeURIComponent(taskId)}/diff-comments`, { body, parse: DiffComment });
  }
  patchDiffComment(taskId: string, commentId: string, body: PatchDiffCommentBody) {
    return this.request('PATCH', `/tasks/${encodeURIComponent(taskId)}/diff-comments/${encodeURIComponent(commentId)}`, { body, parse: DiffComment });
  }
  deleteDiffComment(taskId: string, commentId: string, expectedUpdatedAt?: number) {
    return this.request('DELETE', `/tasks/${encodeURIComponent(taskId)}/diff-comments/${encodeURIComponent(commentId)}`, { query: { expectedUpdatedAt }, parse: oneOf(OkResult) });
  }
  sendDiffComments(taskId: string, body: SendDiffCommentsBody = { includeOutdated: false }) {
    return this.request('POST', `/tasks/${encodeURIComponent(taskId)}/diff-comments/send`, { body, parse: SendDiffCommentsResult });
  }
}
