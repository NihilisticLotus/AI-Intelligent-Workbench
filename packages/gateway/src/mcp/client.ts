// MCP Stdio 与 Streamable HTTP JSON-RPC 2.0 客户端（第 2.3-R 步升级）：
// - stdio：复用 StdioMcpPool 常驻单实例进程池（含 Windows npx/npm 安全解析、空闲回收、2 MB 单行上限与 45 秒看门狗）；
// - http：接入 2.1 统一出站门禁、完整兼容 Streamable HTTP SSE（event: message + data:）、notifications/initialized 与 Mcp-Session-Id 复用；
// - tools/list：自动处理 nextCursor 游标分页（带最大页数与工具数上限防死循环）；
// - 工具返回：密钥脱敏 + UTF-16 安全头尾摘要截断（配套沙盒溢出分页回查提示）+ 2.1 external_data 防注入围栏。
import { createHash } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { StringDecoder } from 'node:string_decoder';
import { McpToolInfo, type McpTestStep } from '@aic/protocol';
import type { ProcessRegistry } from '../processes';
import { assertEgressUrl, createPinnedLookup, type EgressPolicyOptions } from '../security/egress';
import { wrapProvenance } from '../security/provenance';
import { Errors } from '../util';
import { safeSliceHead, safeSliceTail } from './overflow';
import { MCP_PROTOCOL_VERSION, StdioMcpPool } from './pool';

export const MCP_DEFAULT_TIMEOUT_MS = 45_000;
export const MCP_MAX_RESULT_CHARS = 8_000;
export const MCP_MAX_HTTP_BYTES = 1024 * 1024;
export const MCP_MAX_TOOLS_PER_SERVER = 500;
export const MCP_MAX_LIST_PAGES = 10;
const HTTP_SESSION_TTL_MS = 10 * 60_000;

export interface McpRuntimeConfig {
  id: string;
  name: string;
  transport: 'stdio' | 'http';
  command: string | null;
  args: string[];
  url: string | null;
  env: Record<string, string>;
  headers: Record<string, string>;
}

export interface McpClientOptions {
  processes?: ProcessRegistry;
  stdioPool?: StdioMcpPool;
  httpSessions?: HttpMcpSessionStore;
  /** 本次探测结束后是否保留常驻进程（例如已停用服务测试完立即回收） */
  keepWarm?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  egress?: EgressPolicyOptions;
}

interface JsonRpcResponse {
  jsonrpc?: unknown;
  id?: unknown;
  result?: unknown;
  error?: { code?: number; message?: string };
}

/** MCP 服务的凭据只用于传输，回显在工具正文或清单时同样需要打码。 */
function redactMcpSecrets(text: string, secrets: readonly string[]): string {
  for (const secret of [...new Set(secrets)].filter(Boolean).sort((a, b) => b.length - a.length)) {
    text = text.split(secret).join('***');
  }
  return text;
}

interface HttpSessionEntry {
  fingerprint: string;
  sessionId: string | null;
  lastUsedAt: number;
}

/** HTTP Streamable MCP 会话缓存：复用 Mcp-Session-Id 避免每次 tools/call 重复握手。 */
export class HttpMcpSessionStore {
  private sessions = new Map<string, HttpSessionEntry>();
  private initializing = new Map<string, { fingerprint: string; abort: AbortController; ready: Promise<HttpSessionEntry> }>();

  private fingerprint(cfg: McpRuntimeConfig): string {
    const sortedHeaders = Object.entries(cfg.headers).sort(([a], [b]) => a.localeCompare(b));
    return createHash('sha256').update(JSON.stringify({ url: cfg.url, headers: sortedHeaders })).digest('hex');
  }

  private get(cfg: McpRuntimeConfig): HttpSessionEntry | undefined {
    const entry = this.sessions.get(cfg.id);
    if (!entry) return undefined;
    if (Date.now() - entry.lastUsedAt > HTTP_SESSION_TTL_MS || entry.fingerprint !== this.fingerprint(cfg)) {
      this.sessions.delete(cfg.id);
      return undefined;
    }
    entry.lastUsedAt = Date.now();
    return entry;
  }

  session(cfg: McpRuntimeConfig, initialize: (signal: AbortSignal) => Promise<string | null>, expired?: HttpSessionEntry): Promise<HttpSessionEntry> {
    const cached = this.get(cfg);
    if (cached && cached !== expired) return Promise.resolve(cached);
    if (cached) this.sessions.delete(cfg.id);
    const fingerprint = this.fingerprint(cfg);
    const pending = this.initializing.get(cfg.id);
    if (pending?.fingerprint === fingerprint) return pending.ready;
    pending?.abort.abort();
    const abort = new AbortController();
    const ready = initialize(abort.signal).then((sessionId) => {
      if (abort.signal.aborted) throw new Error('MCP HTTP 握手已取消');
      const entry = { fingerprint, sessionId, lastUsedAt: Date.now() };
      this.sessions.set(cfg.id, entry);
      return entry;
    }).finally(() => {
      if (this.initializing.get(cfg.id)?.abort === abort) this.initializing.delete(cfg.id);
    });
    this.initializing.set(cfg.id, { fingerprint, abort, ready });
    return ready;
  }

  evict(serverId: string): void {
    this.sessions.delete(serverId);
    this.initializing.get(serverId)?.abort.abort();
    this.initializing.delete(serverId);
  }

  clearAll(): void {
    for (const id of this.initializing.keys()) this.evict(id);
    this.sessions.clear();
  }
}

function normalizeToolsBatch(raw: unknown, secrets: readonly string[]): { tools: McpToolInfo[]; nextCursor: string | null } {
  const rec = raw && typeof raw === 'object' ? (raw as { tools?: unknown; nextCursor?: unknown }) : {};
  if (!Array.isArray(rec.tools)) throw new Error('MCP 返回的工具清单格式无效');
  const list = rec.tools;
  const out: McpToolInfo[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.name !== 'string' || !obj.name.trim()) continue;
    if (redactMcpSecrets(obj.name, secrets) !== obj.name) continue;
    const description = typeof obj.description === 'string' ? redactMcpSecrets(obj.description, secrets).slice(0, 1000) : '';
    const rawSchema = obj.inputSchema && typeof obj.inputSchema === 'object' && !Array.isArray(obj.inputSchema)
      ? (obj.inputSchema as Record<string, unknown>)
      : { type: 'object', properties: {} };
    const schemaText = JSON.stringify(rawSchema);
    const safeSchema = secrets.some((secret) => secret &&
      (schemaText.includes(secret) || schemaText.includes(JSON.stringify(secret).slice(1, -1))))
      ? { type: 'object', properties: {} } : rawSchema;
    out.push(McpToolInfo.parse({
      name: obj.name.trim().slice(0, 128),
      description,
      inputSchema: safeSchema,
    }));
  }
  const nextCursor = typeof rec.nextCursor === 'string' && rec.nextCursor.length ? rec.nextCursor : null;
  return { tools: out, nextCursor };
}

/** 自动翻页拉取 tools/list（兼容 nextCursor，带最大页数与总数上限防死循环）。 */
async function listAllTools(
  fetchPage: (cursor?: string) => Promise<unknown>,
  secrets: readonly string[],
): Promise<{ tools: McpToolInfo[]; pages: number; capped: boolean }> {
  const seenNames = new Set<string>();
  const seenCursors = new Set<string>();
  const all: McpToolInfo[] = [];
  let cursor: string | undefined;
  let pages = 0;
  let capped = false;

  while (pages < MCP_MAX_LIST_PAGES) {
    pages++;
    const raw = await fetchPage(cursor);
    const batch = normalizeToolsBatch(raw, secrets);
    for (const tool of batch.tools) {
      if (seenNames.has(tool.name)) continue;
      seenNames.add(tool.name);
      all.push(tool);
      if (all.length >= MCP_MAX_TOOLS_PER_SERVER) {
        capped = true;
        return { tools: all, pages, capped };
      }
    }
    if (!batch.nextCursor) return { tools: all, pages, capped };
    if (seenCursors.has(batch.nextCursor)) throw new Error('MCP 工具清单返回了重复游标');
    seenCursors.add(batch.nextCursor);
    cursor = batch.nextCursor;
  }

  if (cursor && pages >= MCP_MAX_LIST_PAGES) capped = true;
  return { tools: all, pages, capped };
}

function extractCallText(rawResult: unknown): { text: string; isError: boolean } {
  if (!rawResult || typeof rawResult !== 'object') {
    return { text: String(rawResult ?? ''), isError: false };
  }
  const rec = rawResult as { content?: unknown; isError?: unknown };
  const isError = rec.isError === true;
  if (Array.isArray(rec.content)) {
    const parts: string[] = [];
    for (const block of rec.content) {
      if (!block || typeof block !== 'object') continue;
      const b = block as Record<string, unknown>;
      if (b.type === 'text' && typeof b.text === 'string') {
        parts.push(b.text);
      } else if (b.type === 'resource' && b.resource && typeof b.resource === 'object') {
        const res = b.resource as Record<string, unknown>;
        if (typeof res.text === 'string') parts.push(res.text);
      } else {
        try { parts.push(JSON.stringify(b)); } catch { /* 忽略不可序列化块 */ }
      }
    }
    return { text: parts.join('\n'), isError };
  }
  try {
    return { text: JSON.stringify(rawResult), isError };
  } catch {
    return { text: String(rawResult), isError };
  }
}

/**
 * 统一封装 MCP 工具返回（第 2.3-R 步升级）：
 * 1) 先剥除本次注入的明文密钥，再决定是否存入溢出缓存；
 * 2) 超出 8,000 字符采用 UTF-16 安全「头尾摘要」截断（默认保留前 70% + 后 30%），避免丢掉关键末尾报错；
 * 3) 若提供了 overflowId，附上分页回查工具提示（aic_mcp__read_output，零本机路径）；
 * 4) 包裹 2.1 的 external_data 防伪信封（information only），防范间接提示词注入。
 */
export function formatMcpToolResult(
  serverName: string,
  toolName: string,
  rawResult: unknown,
  secrets: readonly string[],
  maxChars = MCP_MAX_RESULT_CHARS,
  onOverflow?: (redactedText: string) => string | null,
): { text: string; isError: boolean; truncated: boolean; originalChars: number; overflowId: string | null } {
  const { text: extracted, isError } = extractCallText(rawResult);
  const redacted = redactMcpSecrets(extracted, secrets);
  const originalChars = redacted.length;
  const truncated = originalChars > maxChars;
  let overflowId: string | null = null;
  let body: string;

  if (truncated) {
    overflowId = onOverflow ? onOverflow(redacted) : null;
    const readHint = overflowId
      ? `如需查看中间省略内容，请调用 aic_mcp__read_output（outputId="${overflowId}"，指定 offset 与 limit，单次最多读取 8,000 字符）。`
      : '如需其余内容请缩小查询范围。';

    if (maxChars >= 200) {
      const headBudget = Math.floor(maxChars * 0.7);
      const tailBudget = maxChars - headBudget;
      const head = safeSliceHead(redacted, headBudget);
      const tail = safeSliceTail(redacted, tailBudget);
      const omitted = Math.max(0, originalChars - head.length - tail.length);
      body = `【MCP 返回已自动限流截断：原始长度 ${originalChars} 字符，已保留头部 ${head.length} 字符与尾部 ${tail.length} 字符（中间省略 ${omitted} 字符）；${readHint}】\n${head}\n\n……（中间省略 ${omitted} 字符，起始偏移 offset=${head.length}）……\n\n${tail}`;
    } else {
      const head = safeSliceHead(redacted, maxChars);
      body = `【MCP 返回已自动限流截断：原始长度 ${originalChars} 字符，已保留前 ${head.length} 字符；${readHint}】\n${head}\n……（以下省略 ${originalChars - head.length} 字符）`;
    }
  } else {
    body = redacted || '（工具返回为空）';
  }

  const fenced = wrapProvenance('external_data', `MCP 工具 ${serverName} / ${toolName}`, body);
  return { text: fenced, isError, truncated, originalChars, overflowId };
}

/**
 * 解析 MCP Streamable HTTP 返回体：
 * 同时兼容 application/json 与 text/event-stream（含 event: message / 注释行 / 多事件流）。
 */
export function parseHttpMcpBody(
  rawText: string,
  contentType: string,
  expectedId?: number,
): JsonRpcResponse {
  const trimmed = rawText.trim();
  const looksLikeSse = /\btext\/event-stream\b/i.test(contentType)
    || /^(?:event:|data:|:)/m.test(trimmed);

  if (!looksLikeSse) {
    try {
      const json = matchResponse(JSON.parse(trimmed), expectedId);
      if (json) return json;
    } catch {
      throw new Error('MCP HTTP 服务返回的内容不是有效的 JSON-RPC 响应');
    }
    throw new Error('MCP HTTP 返回的响应与请求不匹配');
  }

  const response = new McpEventStream(expectedId).push(rawText);
  if (response) return response;
  throw new Error('MCP HTTP SSE 响应中未找到匹配的 JSON-RPC 消息');
}

function matchResponse(raw: unknown, expectedId?: number): JsonRpcResponse | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const value = raw as JsonRpcResponse;
  if (value.jsonrpc !== '2.0' || (expectedId !== undefined && value.id !== expectedId)) return undefined;
  if (Object.hasOwn(value, 'result') === Object.hasOwn(value, 'error')) return undefined;
  return value;
}

class McpEventStream {
  private line = '';
  private skipLf = false;
  private data: string[] = [];

  constructor(private expectedId?: number) {}

  push(text: string): JsonRpcResponse | undefined {
    let start = 0;
    if (this.skipLf && text.length) {
      if (text[0] === '\n') start = 1;
      this.skipLf = false;
    }
    const eol = /\r\n|\r|\n/g;
    eol.lastIndex = start;
    for (let match = eol.exec(text); match; match = eol.exec(text)) {
      const line = this.line + text.slice(start, match.index);
      this.line = '';
      start = eol.lastIndex;
      this.skipLf = match[0] === '\r' && start === text.length;
      if (line.startsWith('data:')) this.data.push(line.slice(5).replace(/^ /, ''));
      else if (!line && this.data.length) {
        const payload = this.data.join('\n');
        this.data = [];
        try {
          const response = matchResponse(JSON.parse(payload), this.expectedId);
          if (response) return response;
        } catch { /* 非 JSON 事件不影响后续响应 */ }
      }
    }
    this.line += text.slice(start);
    return undefined;
  }
}

class HttpStatusError extends Error {
  constructor(public statusCode: number, message: string) {
    super(message);
  }
}

/** 经 2.1 统一出站门禁发送一次 HTTP MCP JSON-RPC 2.0 POST 请求。 */
async function postHttpMcp(
  cfg: McpRuntimeConfig,
  opts: McpClientOptions,
  payload: Record<string, unknown>,
  sessionHeader?: string | null,
  isNotification = false,
): Promise<{ json: JsonRpcResponse; sessionId: string | null; statusCode: number }> {
  if (!cfg.url) throw Errors.badRequest('MCP 服务缺少远程地址');
  const timeoutMs = opts.timeoutMs ?? MCP_DEFAULT_TIMEOUT_MS;
  const parsed = new URL(cfg.url);
  const hostNoBrackets = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const isLoopbackExplicit = hostNoBrackets === '127.0.0.1' || hostNoBrackets === '::1';
  const policy: EgressPolicyOptions = {
    allowLocalhost: hostNoBrackets === 'localhost',
    allowExplicitPrivateIp: isLoopbackExplicit,
    ...opts.egress,
  };
  assertEgressUrl(parsed, policy);
  const pinnedLookup = createPinnedLookup(parsed, policy);
  const body = JSON.stringify(payload);
  const reqFn = parsed.protocol === 'https:' ? httpsRequest : httpRequest;
  const headers: Record<string, string> = {
    ...cfg.headers,
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'content-length': String(Buffer.byteLength(body)),
    'mcp-protocol-version': MCP_PROTOCOL_VERSION,
  };
  if (sessionHeader) headers['mcp-session-id'] = sessionHeader;

  return new Promise((resolve, reject) => {
    const expectedId = typeof payload.id === 'number' ? payload.id : undefined;
    const req = reqFn(parsed, {
      method: 'POST',
      agent: false,
      headers,
      lookup: pinnedLookup,
    }, (res) => {
      const statusCode = res.statusCode ?? 0;
      const nextSession = typeof res.headers['mcp-session-id'] === 'string'
        ? res.headers['mcp-session-id'] : sessionHeader ?? null;
      res.on('error', reject);
      if (statusCode >= 300 && statusCode < 400) {
        res.destroy();
        return reject(new Error('MCP 远程服务返回了重定向，安全策略已拒绝跟随'));
      }
      if (!statusCode || statusCode >= 400) {
        res.destroy();
        return reject(new HttpStatusError(statusCode, `MCP HTTP 服务返回错误状态（HTTP ${statusCode}）`));
      }
      if (isNotification) {
        resolve({ json: { result: {} }, sessionId: nextSession, statusCode });
        res.destroy();
        return;
      }
      const ct = typeof res.headers['content-type'] === 'string' ? res.headers['content-type'] : '';
      const stream = /\btext\/event-stream\b/i.test(ct) ? new McpEventStream(expectedId) : null;
      const decoder = new StringDecoder('utf8');
      const chunks: Buffer[] = [];
      let bytes = 0;
      res.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > MCP_MAX_HTTP_BYTES) {
          res.destroy(new Error(`MCP HTTP 响应超过大小上限（${MCP_MAX_HTTP_BYTES} 字节）`));
          return;
        }
        if (!stream) {
          chunks.push(chunk);
          return;
        }
        const json = stream.push(decoder.write(chunk));
        if (json) {
          resolve({ json, sessionId: nextSession, statusCode });
          res.destroy();
        }
      });
      res.on('end', () => {
        try {
          const json = stream ? stream.push(decoder.end()) : parseHttpMcpBody(Buffer.concat(chunks).toString('utf8'), ct, expectedId);
          if (!json) throw new Error('MCP HTTP SSE 响应中未找到匹配的 JSON-RPC 消息');
          resolve({ json, sessionId: nextSession, statusCode });
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      });
    });

    const onAbort = () => req.destroy(new Error('MCP 调用已取消'));
    const timer = setTimeout(() => req.destroy(new Error(`MCP HTTP 响应超过 ${Math.round(timeoutMs / 1000)} 秒超时`)), timeoutMs);
    timer.unref();
    req.on('error', reject);
    req.on('close', () => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
    });
    if (opts.signal?.aborted) {
      onAbort();
      return;
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    req.end(body);
  });
}

async function initializeHttpMcp(cfg: McpRuntimeConfig, opts: McpClientOptions): Promise<string | null> {
  const initRes = await postHttpMcp(cfg, opts, {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'ai-console', version: '0.1.0' } },
  });
  if (Object.hasOwn(initRes.json, 'error')) throw new Error('MCP HTTP 握手失败');
  // 遵循 MCP Streamable HTTP 规范发送 notifications/initialized
  await postHttpMcp(cfg, opts, { jsonrpc: '2.0', method: 'notifications/initialized' }, initRes.sessionId, true);
  return initRes.sessionId;
}

/** 测试 MCP 连接：执行 initialize + notifications/initialized + 分页 tools/list，返回分步中文日志与工具清单。 */
export async function probeMcpServer(
  cfg: McpRuntimeConfig,
  opts: McpClientOptions = {},
): Promise<{ steps: McpTestStep[]; tools: McpToolInfo[] }> {
  const steps: McpTestStep[] = [];
  const timeoutMs = opts.timeoutMs ?? MCP_DEFAULT_TIMEOUT_MS;
  const secrets = [...Object.values(cfg.env), ...Object.values(cfg.headers)];

  if (cfg.transport === 'stdio') {
    if (!cfg.command) throw Errors.badRequest('MCP 服务缺少启动命令');
    const ownPool = !opts.stdioPool;
    const pool = opts.stdioPool ?? new StdioMcpPool({ processes: opts.processes });
    const spec = { id: cfg.id, name: cfg.name, command: cfg.command, args: cfg.args, env: cfg.env };
    try {
      steps.push({ step: '启动服务', ok: true, detail: '已使用隔离环境连接到本机服务' });
      const { tools, pages, capped } = await listAllTools((cursor) =>
        pool.rpc(spec, 'tools/list', cursor ? { cursor } : {}, { timeoutMs, signal: opts.signal }), secrets,
      );
      steps.push({ step: '协议握手', ok: true, detail: 'MCP initialize 与 initialized 握手成功（已加入常驻共享池）' });
      const extra = [
        pages > 1 ? `分页 ${pages} 页` : '',
        capped ? `达到单服务上限 ${MCP_MAX_TOOLS_PER_SERVER}` : '',
        tools.length > 40 ? '超过 40 个，调用时将自动折叠为渐进式搜索' : '',
      ].filter(Boolean).join('，');
      steps.push({ step: '读取工具清单', ok: true, detail: `发现 ${tools.length} 个工具${extra ? `（${extra}）` : ''}` });
      return { steps, tools };
    } finally {
      if (ownPool || opts.keepWarm === false) {
        await pool.evict(cfg.id);
      }
    }
  }

  // HTTP 传输
  steps.push({ step: '地址检查', ok: true, detail: '通过安全出站检查' });

  let reqSeq = 2;
  const { tools, pages, capped } = await listAllTools(async (cursor) => {
    return callHttpMcp(cfg, opts, {
      jsonrpc: '2.0',
      id: reqSeq++,
      method: 'tools/list',
      params: cursor ? { cursor } : {},
    });
  }, secrets);
  steps.push({ step: '协议握手', ok: true, detail: 'MCP HTTP 握手成功' });
  const extra = [
    pages > 1 ? `分页 ${pages} 页` : '',
    capped ? `达到单服务上限 ${MCP_MAX_TOOLS_PER_SERVER}` : '',
    tools.length > 40 ? '超过 40 个，调用时将自动折叠为渐进式搜索' : '',
  ].filter(Boolean).join('，');
  steps.push({ step: '读取工具清单', ok: true, detail: `发现 ${tools.length} 个工具${extra ? `（${extra}）` : ''}` });
  if (opts.keepWarm === false) opts.httpSessions?.evict(cfg.id);
  return { steps, tools };
}

/** 调用一次 MCP 工具（优先复用常驻 Stdio 进程池或 HTTP 会话），返回原始 JSON-RPC result。 */
export async function invokeMcpTool(
  cfg: McpRuntimeConfig,
  toolName: string,
  args: Record<string, unknown>,
  opts: McpClientOptions = {},
): Promise<unknown> {
  const timeoutMs = opts.timeoutMs ?? MCP_DEFAULT_TIMEOUT_MS;

  if (cfg.transport === 'stdio') {
    if (!cfg.command) throw Errors.badRequest('MCP 服务缺少启动命令');
    const ownPool = !opts.stdioPool;
    const pool = opts.stdioPool ?? new StdioMcpPool({ processes: opts.processes });
    const spec = { id: cfg.id, name: cfg.name, command: cfg.command, args: cfg.args, env: cfg.env };
    try {
      return await pool.rpc(spec, 'tools/call', { name: toolName, arguments: args }, { timeoutMs, signal: opts.signal });
    } finally {
      if (ownPool) await pool.evict(cfg.id);
    }
  }

  return callHttpMcp(cfg, opts, {
    jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: toolName, arguments: args },
  });
}

async function callHttpMcp(cfg: McpRuntimeConfig, opts: McpClientOptions, payload: Record<string, unknown>): Promise<unknown> {
  const store = opts.httpSessions ?? new HttpMcpSessionStore();
  const initialize = (signal: AbortSignal) => initializeHttpMcp(cfg, { ...opts, signal });
  if (opts.signal?.aborted) throw new Error('MCP 调用已取消');
  const session = await store.session(cfg, initialize);
  const callOnce = async (entry: HttpSessionEntry) => {
    const callRes = await postHttpMcp(cfg, opts, payload, entry.sessionId);
    if (Object.hasOwn(callRes.json, 'error')) throw new Error('MCP 服务返回了工具调用错误');
    return callRes.json.result;
  };

  try {
    return await callOnce(session);
  } catch (err) {
    // MCP 用带会话标识的 404 通知会话过期。普通参数错误不重试，避免重复执行。
    if (session.sessionId && err instanceof HttpStatusError && err.statusCode === 404 && !opts.signal?.aborted) {
      return callOnce(await store.session(cfg, initialize, session));
    }
    throw err;
  }
}
