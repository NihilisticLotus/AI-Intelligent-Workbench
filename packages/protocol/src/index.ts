import { WorkspaceChangeTotals } from './workspaces';
import { TaskWorkspace, WorkspaceGlobs } from './workspaces';
// AI Console 共享协议：Gateway 与所有客户端（浏览器、以后的桌面软件和手机应用）共用的类型与校验。
// 规则见 docs/plan-phase1.md 第 2 节：只通过 /api/v1 的 REST + WebSocket 对接；类型只在这里定义一次。
import { z } from 'zod';
import { AccessConfirmRequest, AccessConfirmResolved, AccessPrompt, DeviceSource, LanPairingPending, LanPairingRequest, LanPairingResolved } from './access';
export * from './access';
export * from './workspaces';
export * from './automations';
export * from './webhooks';
export * from './project-removal';
export * from './permissions';
export * from './security';
export * from './monitor';
export * from './mcp';
export * from './skills';
export * from './roles';
export * from './memory';
import { AlwaysAllowConfirmation } from './permissions';
import { TaskSource } from './monitor';

export const PROTOCOL_VERSION = 1;
export const API_BASE = '/api/v1';

// ---------- 基础类型 ----------
/** 不透明 ID：客户端不解析、不拼接 */
export const Id = z.string().min(1).max(64);
/** 毫秒时间戳 */
export const Ts = z.number().int().nonnegative();

export const AgentKind = z.enum(['fake', 'claude', 'codex', 'codebuddy', 'zcode', 'workbuddy', 'antigravity', 'independent']);
export type AgentKind = z.infer<typeof AgentKind>;

export * from './rooms';
export * from './diff-comments';

export const PermissionLevel = z.enum(['readonly', 'ask', 'workspace', 'full']);
export type PermissionLevel = z.infer<typeof PermissionLevel>;

export const TaskStatus = z.enum(['draft', 'queued', 'running', 'waiting', 'paused', 'review', 'merged', 'discarded', 'failed', 'interrupted']);
export type TaskStatus = z.infer<typeof TaskStatus>;

// ---------- 错误 ----------
/** 统一错误格式：message 给用户看，actions 是界面可直接渲染的按钮 */
export const ErrorAction = z.object({ label: z.string(), action: z.string(), args: z.record(z.string(), z.unknown()).optional() });
export const ApiError = z.object({
  code: z.string(),            // 机器可读，如 'auth.invalid_token'
  message: z.string(),         // 发生了什么
  hint: z.string().optional(), // 怎么处理
  retryAt: Ts.optional(),
  serverTime: Ts.optional(),
  actions: z.array(ErrorAction).default([]),
});
export type ApiError = z.infer<typeof ApiError>;
export const ErrorCode = {
  Unauthorized: 'auth.unauthorized',
  ForbiddenOrigin: 'auth.forbidden_origin',
  BadRequest: 'request.invalid',
  NotFound: 'resource.not_found',
  Conflict: 'resource.conflict',
  Internal: 'server.internal',
  AgentUnavailable: 'agent.unavailable',
  // 1.1 新增（只加不改）
  ForbiddenHost: 'auth.forbidden_host',       // Host 头不是 127.0.0.1:<端口> / localhost:<端口>
  Forbidden: 'auth.forbidden',                // 已登录但无权做这件事（例如非本机请求配对码）
  PairingInvalid: 'pairing.invalid_code',     // 配对码错误、过期或已用过
  PairingLocked: 'pairing.locked',
  AccessConfirmationRequired: 'access.confirmation_required',
  RateLimited: 'request.rate_limited',
  PayloadTooLarge: 'request.too_large',
  InvalidState: 'task.invalid_state',         // 任务当前状态不允许该操作（如正在执行时再次发送）
  // 1.2 新增（phase-1.md 6.6.3）
  AgentAuthRequired: 'agent.auth_required',   // 登录失效：任务暂停，按钮“去登录”
  AgentQuotaExceeded: 'agent.quota_exceeded', // 额度或限流：任务暂停，按钮“换模型”“换账号”
  AgentCrashed: 'agent.crashed',              // Agent 进程意外退出：按钮“继续”
  AgentStartTimeout: 'agent.start_timeout',   // 启动或握手超时：按钮“再试一次”“测试连接”
  AgentProtocolError: 'agent.protocol_error',
  AgentFailed: 'agent.failed',                // 1.1 已在用，这里补上常量
  PermissionLevelUnavailable: 'permission.level_unavailable', // 真实 Agent 本步只开放“只读”“需审批”
  ProfileInUse: 'profile.in_use',
  SecretUnavailable: 'secret.unavailable',
  SessionNotRecoverable: 'session.not_recoverable',
  AgentNoResponse: 'agent.no_response',
  AttachmentUnsupported: 'attachment.unsupported',
  AttachmentTooLarge: 'attachment.too_large',
  AttachmentTooMany: 'attachment.too_many',
  AttachmentNotFound: 'attachment.not_found',
  AttachmentBadType: 'attachment.bad_type',
  AttachmentReadFailed: 'attachment.read_failed',
  AgentNativeConfiguration: 'agent.native_configuration',
  IndependentDiscoveryFailed: 'independent.discovery_failed',
  UsageCapExceeded: 'usage.cap_exceeded',
} as const;

/**
 * 1.2 新增：ApiError.actions[].action 的已知取值，界面据此渲染成可以直接点的按钮。
 * 命名沿用 1.1 已经在用的 'agents.login'、'task.cancel'、'pairing.start'。
 * args 里常见的键：kind（AgentKind）、profileId、taskId。客户端遇到不认识的 action 提示刷新界面。
 */
export const ErrorActionKey = {
  Retry: 'retry',
  Reload: 'reload',
  OpenAgents: 'open_agents',
  OpenSettings: 'open_settings',
  OpenMonitor: 'open_monitor',
  PairingStart: 'pairing.start',
  /** 去登录 / 重新登录：打开 Agent 页对应的 Agent（args.kind）和账号（args.profileId） */
  Login: 'agents.login',
  /** 测试连接（args.kind） */
  TestAgent: 'agents.test',
  /**
   * 确认后强制登录（CodeBuddy 已登录时换账号会同时退出 WorkBuddy 里的账号）。
   * args：kind、methodId、profileId（可选）。客户端先二次确认，再带 force: true 调 POST /agents/:kind/login
   */
  LoginForce: 'agents.login_force',
  /** 停止（args.taskId） */
  Cancel: 'task.cancel',
  /** 继续：发一条“继续”，Gateway 收到消息时自动恢复会话（args.taskId） */
  Continue: 'task.continue',
  /** 恢复会话：同 Continue，文案不同 */
  Resume: 'task.resume',
  /** 再试一次：把最后一条消息重新发一遍（启动超时等，args.taskId） */
  RetryTask: 'task.retry',
  /** 换模型：打开输入框的切换器（args.taskId） */
  SwitchModel: 'task.switch_model',
  /** 换账号：打开切换器的账号一栏；没有别的账号时去 Agent 页添加（args.taskId） */
  SwitchProfile: 'task.switch_profile',
} as const;

// ---------- 握手 ----------
export const Hello = z.object({
  server: z.literal('ai-console-gateway'),
  version: z.string(),
  protocol: z.number().int(),
  /** 功能开关：客户端据此决定显示哪些功能，后续阶段新增功能只加开关 */
  features: z.record(z.string(), z.boolean()),
  machine: z.object({ id: Id, name: z.string(), os: z.string() }),
  device: z.object({ id: Id, name: z.string(), kind: z.enum(['browser', 'desktop', 'mobile']), source: DeviceSource.optional() }),
  lastSeq: z.number().int().nonnegative(),
  /** 1.1 新增：每次 Gateway 启动都会变的标识；客户端据此判断服务是否重启过 */
  bootId: z.string().optional(),
  lastExit: z.object({ clean: z.boolean(), at: Ts, reason: z.string().nullable() }).nullable().optional(),
  lanConnection: z.boolean().optional(),
});
export type Hello = z.infer<typeof Hello>;

// ---------- 实体 ----------
export const Project = z.object({
  id: Id, name: z.string(), path: z.string(), isGit: z.boolean(),
  defaultAgent: AgentKind.nullable(), createdAt: Ts,
  branch: z.string().nullable().optional(),
  ignoreGlobs: WorkspaceGlobs.optional(), carryGlobs: WorkspaceGlobs.optional(),
});
export type Project = z.infer<typeof Project>;

export const SavedEnvironment = z.object({ id: Id, name: z.string().trim().min(1).max(200), projectId: Id, branch: z.string().max(200).nullable() }).strict();
export type SavedEnvironment = z.infer<typeof SavedEnvironment>;
export const CreateEnvironmentBody = SavedEnvironment.omit({ id: true });
export type CreateEnvironmentBody = z.infer<typeof CreateEnvironmentBody>;

export const Group = z.object({ id: Id, name: z.string(), ord: z.number().int(), createdAt: Ts });
export type Group = z.infer<typeof Group>;

export const TaskQueueState = z.object({ scope: z.enum(['agent', 'project']), key: Id, position: z.number().int().positive(), total: z.number().int().positive() });
export type TaskQueueState = z.infer<typeof TaskQueueState>;
export const MoveQueuedTaskBody = z.object({ position: z.number().int().positive() }).strict();
export type MoveQueuedTaskBody = z.infer<typeof MoveQueuedTaskBody>;
export const TaskActivity = z.object({ startedAt: Ts, action: z.string().max(500) });
export type TaskActivity = z.infer<typeof TaskActivity>;

export const Task = z.object({
  roleId: Id.nullable().optional(), roomId: Id.optional(),
  id: Id, projectId: Id, groupId: Id.nullable(), title: z.string(), prompt: z.string(),
  status: TaskStatus, permission: PermissionLevel,
  permissionLevels: z.array(PermissionLevel).optional(),
  queue: TaskQueueState.optional(), activity: TaskActivity.optional(),
  agent: AgentKind, model: z.string().nullable(), effort: z.string().nullable(),
  autoAllowLowRisk: z.boolean(), autoMergeOnPass: z.boolean(),
  lastActivityAt: Ts, createdAt: Ts, updatedAt: Ts,
  /** 1.2 新增：任务使用的账号；空 = 该 Agent 的默认账号 */
  profileId: Id.nullable().optional(),
  source: TaskSource.optional(),
  independent: z.lazy(() => IndependentTaskReference).optional(),
  workspace: TaskWorkspace.optional(),
});
export type Task = z.infer<typeof Task>;

export const ModelInfo = z.object({ id: z.string(), name: z.string(), contextWindow: z.number().int().nullable(), vision: z.boolean().nullable().optional() });
export type ModelInfo = z.infer<typeof ModelInfo>;

// ---------- 1.2 新增：Agent 的登录方式、能力、账号概要（phase-1.md 6.6.1） ----------
/** 归一化后的登录方式：browser 在浏览器里授权；apiKey 用账号配置里的密钥；external_app 去别的应用里登录（WorkBuddy） */
export const AuthMethod = z.object({
  id: z.string(), name: z.string(), description: z.string().nullable(),
  flow: z.enum(['browser', 'apiKey', 'external_app']),
});
export type AuthMethod = z.infer<typeof AuthMethod>;
/** 换模型的方式：configOption / unstableSetModel 为会话内切换（H0）；none 要结束进程再恢复会话（H1） */
export const ModelSwitch = z.enum(['configOption', 'unstableSetModel', 'none']);
export type ModelSwitch = z.infer<typeof ModelSwitch>;
export const AgentCaps = z.object({
  loadSession: z.boolean(), resume: z.boolean(), close: z.boolean(),
  modelSwitch: ModelSwitch, thoughts: z.boolean(),
  modes: z.array(z.object({ id: z.string(), name: z.string() })),
  prompt: z.object({ image: z.boolean(), audio: z.boolean(), embeddedContext: z.boolean() }),
  mcp: z.object({ http: z.boolean(), sse: z.boolean() }).optional(),
});
export type AgentCaps = z.infer<typeof AgentCaps>;
export const ProfileKind = z.enum(['subscription', 'apiKey', 'customEndpoint']);
export type ProfileKind = z.infer<typeof ProfileKind>;
/** AgentInfo 里的账号概要（卡片上显示用；完整信息走 /profiles） */
export const ProfileSummary = z.object({
  id: Id, name: z.string(), kind: ProfileKind, isDefault: z.boolean(),
  loggedIn: z.boolean().nullable(),
  /**
   * 1.2 审查后新增：会话存在哪（不透明的键，客户端只比较是否相等）。
   * 和任务当前账号的值相同 → 换账号后能恢复原来的会话；不同 → 需要交接（之后的版本），Gateway 会拒绝
   */
  sessionStore: z.string().optional(),
  /** 当前账号的模型与能力缓存；旧服务端没有这些字段时，客户端继续兼容 Agent 级列表。 */
  models: z.array(ModelInfo).optional(),
  efforts: z.array(z.string()).nullable().optional(),
  caps: AgentCaps.optional(),
  modelsSource: z.enum(['session', 'cache', 'manual', 'none']).optional(),
});
export type ProfileSummary = z.infer<typeof ProfileSummary>;

export const AgentInfo = z.object({
  kind: AgentKind, displayName: z.string(),
  status: z.enum(['ready', 'needs_login', 'not_installed', 'error', 'disabled']),
  version: z.string().nullable(), verified: z.boolean(),
  models: z.array(ModelInfo), efforts: z.array(z.string()).nullable(),
  message: z.string().nullable(),
  // 1.2 新增（全部可选，老客户端可以忽略）
  adapterVersion: z.string().nullable().optional(),
  engineVersion: z.string().nullable().optional(),
  engineSource: z.enum(['bundled', 'local', 'app']).optional(),
  /** 只用于展示的文本，客户端不解析、不拼接 */
  engineLocation: z.string().nullable().optional(),
  authMethods: z.array(AuthMethod).optional(),
  caps: AgentCaps.optional(),
  /** 模型列表从哪来：session 当前会话、cache 能力缓存、manual 手填、none 还没有（首次使用后显示） */
  modelsSource: z.enum(['session', 'cache', 'manual', 'none']).optional(),
  runningSessions: z.number().int().nonnegative().optional(),
  concurrencyLimit: z.number().int().positive().optional(),
  checkedAt: Ts.optional(),
  profiles: z.array(ProfileSummary).optional(),
  /** 1.2 审查后新增：这个 Agent 现在能选的权限级别（Gateway 按它校验）；没有这个字段时客户端退回自己的默认规则 */
  permissionLevels: z.array(PermissionLevel).optional(),
  /** 新任务默认用的模型、思考强度（Agent 设置）；null 表示用 Agent 自己的默认值 */
  defaultModel: z.string().nullable().optional(),
  defaultEffort: z.string().nullable().optional(),
  /**
   * 工作区里的 Agent 设置文件（hooks、自动允许规则，例如 .claude/settings.json）是否生效：
   * ignored 不加载；trusted_only 只在用户在 Agent 里信任过的项目加载；loaded 会加载
   */
  workspaceConfig: z.enum(['ignored', 'trusted_only', 'loaded']).optional(),
  /**
   * 2026-11-07 新增：用户是否启用了这个 Agent（Agent 页的开关，design.md 6.7）。
   * false 时 Gateway 不检测、不探测、不接新任务，status 为 disabled；没有这个字段的老 Gateway 当作 true
   */
  enabled: z.boolean().optional(),
  /** 2026-11-07 新增：装了但这个版本还不能在工作台里用（WorkBuddy 精简引擎、ZCode 等桥接）；status 仍为 error，message 写明原因 */
  unsupported: z.boolean().optional(),
  modelFailures: z.array(z.object({ profileId: Id.nullable(), model: z.string(), reason: z.string(), at: Ts })).optional(),
  /** 第三方 Agent 沿用自身配置，工作台不管理其 API 或登录。 */
  usesNativeConfig: z.boolean().optional(),
});
export type AgentInfo = z.infer<typeof AgentInfo>;

/** 模型报告优先，其次使用 Agent 报告；没有报告就保持未知。 */
export function visionOf(info: Pick<AgentInfo, 'models' | 'caps'> | undefined, modelId: string | null): boolean | null {
  return info?.models.find((m) => m.id === modelId)?.vision ?? info?.caps?.prompt.image ?? null;
}

export const AttachmentInfo = z.object({
  id: Id, name: z.string().max(255), mime: z.string(), size: z.number().int().nonnegative(),
  kind: z.enum(['image', 'file']), width: z.number().int().positive().nullable(), height: z.number().int().positive().nullable(), createdAt: Ts,
});
export type AttachmentInfo = z.infer<typeof AttachmentInfo>;
/** 仅服务端和适配器之间传递，路径不返回客户端。 */
export type PromptAttachment = Pick<AttachmentInfo, 'kind' | 'mime' | 'name' | 'width' | 'height'> & { path: string; uri: string; attachmentId?: string };
export type PromptInput = { text: string; attachments?: PromptAttachment[]; resources?: {uri:string;text:string}[] };

export const Approval = z.object({
  id: Id, taskId: Id, sessionId: Id,
  title: z.string(),          // “Claude Code 请求执行命令”
  reason: z.string(),         // Agent 给出的理由
  detail: z.string(),         // 命令或文件路径，完整显示
  cwd: z.string().nullable(),
  options: z.array(z.object({ id: z.string(), label: z.string(), kind: z.enum(['allow_once', 'allow_always', 'reject_once', 'reject_always']) })),
  status: z.enum(['pending', 'allowed', 'rejected', 'expired']),
  decidedBy: Id.nullable(), createdAt: Ts, expiresAt: Ts.nullable(),
  independentToolId: Id.optional(),
  canAlwaysAllow: z.boolean().optional(),
  /** 1.1 新增：处理这条审批的设备名（显示“由 xxx 处理”用） */
  decidedByName: z.string().nullable().optional(),
});
export type Approval = z.infer<typeof Approval>;

// ---------- 事件（服务端 → 客户端） ----------
const Base = { seq: z.number().int().positive(), ts: Ts, taskId: Id.nullable(), sessionId: Id.nullable() };
const ev = <T extends string, D extends z.ZodTypeAny>(type: T, data: D) => z.object({ ...Base, type: z.literal(type), data });

/** 每项只保留上游报告的非负安全整数，null 表示未报告。 */
const TokenCount = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable();
export const TurnTokenUsage = z.object({
  inputTokens: TokenCount, outputTokens: TokenCount, thoughtTokens: TokenCount,
  cacheReadTokens: TokenCount, cacheWriteTokens: TokenCount, totalTokens: TokenCount,
}).strict();
export type TurnTokenUsage = z.infer<typeof TurnTokenUsage>;
export const TurnUsage = TurnTokenUsage.extend({ source: z.enum(['agent', 'independent']) }).strict();
export type TurnUsage = z.infer<typeof TurnUsage>;
/** 每个字段有真实报告的轮数；可选以兼容旧 Gateway。 */
export const UsageReportedCounts = z.object({
  inputTokens: z.number().int().nonnegative(), outputTokens: z.number().int().nonnegative(),
  thoughtTokens: z.number().int().nonnegative(), cacheReadTokens: z.number().int().nonnegative(),
  cacheWriteTokens: z.number().int().nonnegative(), totalTokens: z.number().int().nonnegative(),
}).strict();
export type UsageReportedCounts = z.infer<typeof UsageReportedCounts>;
export const TaskUsage = z.object({
  reportedCounts: UsageReportedCounts.optional(),
  segments: z.array(z.object({
    sessionId: Id.nullable(), agent: AgentKind, model: z.string().nullable(), startedAt: Ts,
    turns: z.number().int().nonnegative(), reportedTurns: z.number().int().nonnegative(), totals: TurnUsage,
  }).strict()),
  total: TurnUsage, turns: z.number().int().nonnegative(), reportedTurns: z.number().int().nonnegative(),
}).strict();
export type TaskUsage = z.infer<typeof TaskUsage>;

export const ToolKind = z.enum(['read', 'search', 'edit', 'create', 'delete', 'execute', 'fetch', 'think', 'other']);
export const ToolFile = z.object({ path: z.string().min(1), added: TokenCount, removed: TokenCount, created: z.boolean() }).strict();
export type ToolFile = z.infer<typeof ToolFile>;
export const MemoryFact = z.discriminatedUnion('kind', [
  z.object({ kind: z.enum(['goal','constraint','decision','issue','next']), content: z.string() }),
  z.object({ kind: z.literal('plan'), content: z.array(z.object({ text: z.string(), status: z.enum(['pending','in_progress','completed']) })) }),
  z.object({ kind: z.literal('file'), content: ToolFile.extend({ operation: z.enum(['create','edit','delete']) }) }),
  z.object({ kind: z.literal('command'), content: z.object({ command: z.string(), ok: z.boolean(), output: z.string() }) }),
]);
export type MemoryFact = z.infer<typeof MemoryFact>;
/** 独立运行时向本机账本提供的命令结果；不放入广播事件。 */
export type MemoryCommandResult = Extract<MemoryFact,{kind:'command'}>['content'];
export const TaskMemoryItem = MemoryFact.and(z.object({
  id: Id, taskId: Id, sessionId: Id.nullable(), source: z.enum(['auto','user','llm']),
  sourceSeq: z.number().int().positive().nullable(), pinned: z.boolean(), supersededBy: Id.nullable(), createdAt: Ts, updatedAt: Ts,
}));
export type TaskMemoryItem = z.infer<typeof TaskMemoryItem>;
export const TaskMemoryList = z.object({ items: z.array(TaskMemoryItem) }).strict();
export const AddTaskConstraint = z.union([
  z.object({ kind: z.literal('constraint'), sourceSeq: z.number().int().positive() }).strict(),
  z.object({ kind: z.literal('constraint'), content: z.string().min(1).max(65536) }).strict(),
]);
export type AddTaskConstraint = z.infer<typeof AddTaskConstraint>;

export const HandoffLevel = z.enum(['H2','H3','H4']);
export type HandoffLevel = z.infer<typeof HandoffLevel>;
export const HandoffTarget = z.object({ agent: AgentKind, model: z.string().min(1).max(512).optional(), effort: z.string().max(200).optional() }).strict();
export type HandoffTarget = z.infer<typeof HandoffTarget>;
const handoffParty = z.object({ agent: AgentKind, model: z.string().nullable(), sessionId: Id.nullable() });
const handoffFile = z.object({ path: z.string(), operation: z.string(), added: TokenCount, removed: TokenCount, oldPath: z.string().optional() });
const handoffCommand = z.object({ seq: z.number().int(), command: z.string(), ok: z.boolean(), output: z.string() });
export const HandoffNarrative = z.object({
  attempts: z.array(z.string()).optional(), decisions: z.array(z.string()).optional(),
  openIssues: z.array(z.string()).optional(), current: z.string().optional(),
}).strict();
export type HandoffNarrative = z.infer<typeof HandoffNarrative>;
export const HandoffDocument = HandoffNarrative.extend({
  meta: z.object({ taskId: Id, from: handoffParty, to: handoffParty, level: HandoffLevel, checkpoint: z.string().nullable(),
    fromSeq: z.number().int().nullable(), toSeq: z.number().int().nullable() }),
  intent: z.object({ goal: z.string(), constraints: z.array(z.string()) }),
  userMessages: z.array(z.object({ seq: z.number().int(), text: z.string() })), corrections: z.array(z.string()),
  tasks: z.array(z.object({ text: z.string(), status: z.enum(['pending','in_progress','completed']) })),
  files: z.object({ changed: z.array(handoffFile), read: z.array(z.object({path:z.string(),count:z.number().int().positive()})) }),
  vcs: z.object({ branch: z.string().nullable(), baseBranch: z.string().nullable(), baseRef: z.string().nullable(),
    changed: z.array(handoffFile), commits: z.array(z.object({id:z.string(),title:z.string()})) }),
  commands: z.object({ items: z.array(handoffCommand), lastTest: handoffCommand.nullable() }),
  env: z.object({ workspace: z.string().nullable(), branch: z.string().nullable() }),
}).strict();
export type HandoffDocument = z.infer<typeof HandoffDocument>;
export interface TranscriptLine {
  seq?: number;
  session: string | null;
  agent: AgentKind;
  at: number;
  role: '用户' | '助手' | '工具';
  text: string;
  output?: string;
  failed?: boolean;
  env?: boolean;
}

export const HistoryQuery = z.discriminatedUnion('name', [
  z.object({ name: z.literal('search'), arguments: z.object({query: z.string().trim().min(1).max(500)}).strict() }).strict(),
  z.object({ name: z.literal('get_events'), arguments: z.object({
    fromSeq: z.number().int().nonnegative(), toSeq: z.number().int().nonnegative(),
  }).strict().refine(range => range.toSeq >= range.fromSeq, '结束序号不能早于开始序号') }).strict(),
  z.object({ name: z.literal('get_file_at'), arguments: z.object({
    checkpoint: z.string().min(1).max(200), path: z.string().min(1).max(1024),
  }).strict() }).strict(),
  z.object({ name: z.literal('list_decisions'), arguments: z.object({}).strict() }).strict(),
]);
export type HistoryQuery = z.infer<typeof HistoryQuery>;
export interface HistoryGrant { taskId: string; sessionId: string; handoffId: string }
export const HandoffQuality = z.object({
  restatement: z.object({text:z.string(),matched:z.boolean(),corrected:z.boolean()}).optional(),
  warnings: z.array(z.string()).optional(),
  historyCalls: z.number().int().nonnegative().optional(),
  /** 生成这份交接时，接收会话是否配有本任务的只读历史工具。 */
  historyAvailable: z.boolean().optional(),
  added: z.array(z.string()), inconsistent: z.array(z.string()), redactions: z.number().int().nonnegative(),
  coveragePassed: z.boolean(), consistencyPassed: z.boolean(), window: z.number().positive(), estimatedTokens: z.number().nonnegative(),
  windowConfirmation: z.boolean().optional(),
  summaryFailure: z.enum(['summary','probe']).optional(),
  probe: z.object({passed:z.number().int(),total:z.number().int(),
    items:z.array(z.object({question:z.string(),passed:z.boolean()})).max(8).optional()}).optional(),
}).strict();
export type HandoffQuality = z.infer<typeof HandoffQuality>;
export const HandoffPreview = z.object({ document: HandoffDocument, markdown: z.string(), level: HandoffLevel, quality: HandoffQuality }).strict();
export type HandoffPreview = z.infer<typeof HandoffPreview>;
export const HandoffProgressStep = z.enum(['generate','coverage','consistency','probe','send']);
export type HandoffProgressStep = z.infer<typeof HandoffProgressStep>;
export const HandoffSendOptions = z.object({
  forceH2:z.boolean().optional(), confirmedId:Id.optional(), markdown:z.string().max(2_000_000).optional(),
}).strict();
export type HandoffSendOptions = z.infer<typeof HandoffSendOptions>;
export const CheckpointRestorePreview = z.object({files:z.array(z.string()),skipped:z.array(z.string()),revision:z.string()}).strict();
export const HandoffReturnBody = HandoffSendOptions.pick({confirmedId:true,markdown:true}).extend({restoreRevision:z.string().optional()}).strict();
export type HandoffReturnBody = z.infer<typeof HandoffReturnBody>;
export const HandoffActionResult = z.union([z.object({taskId:Id,level:z.literal('H1')}),
  z.object({taskId:Id,messageId:Id,pendingHandoffId:Id.optional()})]);
export const HandoffRecord = HandoffPreview.extend({
  latestSent:z.boolean().optional(),
  id:Id,ordinal:z.number().int().positive(),createdAt:Ts,edited:z.boolean(),state:z.enum(['prepared','sent','failed','returned','cancelled']),
}).strict();
export type HandoffRecord = z.infer<typeof HandoffRecord>;
export const TaskFile = ToolFile.extend({ sessionId: Id.nullable(), name: z.string(), directory: z.string(), updatedAt: Ts, source: z.enum(['agent', 'independent']) }).strict();
export type TaskFile = z.infer<typeof TaskFile>;
export const EventEnvelope = z.discriminatedUnion('type', [
  ev('pairing.requested', LanPairingRequest),
  ev('pairing.resolved', LanPairingResolved),
  ev('access.confirm_requested', AccessConfirmRequest),
  ev('access.confirm_resolved', AccessConfirmResolved),
  ev('access.lan_suspended', z.object({})),
  ev('room.work_changed', z.object({roundId:Id,questionId:Id.optional()})),
  ev('webhook.changed', z.object({ projectId: Id, hookId: Id, groupId: Id, notify: z.boolean() })),
  ev('automation.changed', z.object({ ruleId:Id,runId:Id.nullable(),pending:z.boolean() })),
  ev('task.created', z.object({ task: Task })),
  ev('task.updated', z.object({ task: Task })),
  ev('task.deleted', z.object({ id: Id })),
  ev('task.changes_updated', WorkspaceChangeTotals),
  ev('task.memory_updated', z.object({}).strict()),
  ev('task.file_restored', z.object({path:z.string()}).strict()),
  ev('session.started', z.object({
    agent: AgentKind, model: z.string().nullable(),
    /** 1.2 新增：会话使用的账号；resumed 表示这次是恢复原来的会话（H1） */
    profileId: Id.nullable().optional(), resumed: z.boolean().optional(),
  })),
  ev('session.ended', z.object({ reason: z.string() })),
  ev('handoff.progress',z.object({handoffId:Id,step:HandoffProgressStep,status:z.enum(['running','done','skipped','failed'])})),
  ev('session.handoff',z.object({handoffId:Id,fromSession:Id.nullable(),toSession:Id,from:AgentKind,to:AgentKind,level:HandoffLevel,quality:HandoffQuality})),
  ev('message.user', z.object({ messageId: Id, text: z.string(), attachments: z.array(AttachmentInfo).max(10).optional() })),
  ev('turn.usage', z.object({ messageId: Id, usage: TurnUsage }).strict()),
  ev('message.delta', z.object({ messageId: Id, text: z.string() })),
  ev('message.done', z.object({ messageId: Id, text: z.string().optional() })),
  ev('thought.delta', z.object({ messageId: Id, text: z.string() })),
  ev('tool.start', z.object({ toolId: Id, kind: ToolKind, title: z.string(), target: z.string().nullable() })),
  ev('tool.update', z.object({ toolId: Id, title: z.string().optional(), target: z.string().nullable().optional(), kind: ToolKind.optional(), files: z.array(ToolFile).optional() })),
  ev('tool.output', z.object({ toolId: Id, text: z.string() })),
  /** rejected（1.1 新增）：用户在审批里拒绝，工具没有执行；界面按“未执行”显示，不当成故障 */
  ev('tool.end', z.object({ toolId: Id, ok: z.boolean(), summary: z.string().nullable(), rejected: z.boolean().optional() })),
  ev('plan.update', z.object({ items: z.array(z.object({ text: z.string(), status: z.enum(['pending', 'in_progress', 'completed']) })) })),
  ev('approval.requested', z.object({ approval: Approval })),
  ev('approval.resolved', z.object({
    approvalId: Id, status: Approval.shape.status, decidedBy: Id.nullable(), optionId: z.string().nullable(),
    /** 1.1 新增：处理设备的名称 */
    decidedByName: z.string().nullable().optional(),
  })),
  ev('session.config', z.object({
    model: z.string().nullable(), effort: z.string().nullable(), permission: PermissionLevel.optional(),
    /** 1.2 新增：Agent 自己的模式 id；当前会话可选的模型和思考强度（efforts 为 null 表示不能调节） */
    agentMode: z.string().nullable().optional(),
    models: z.array(ModelInfo).optional(),
    efforts: z.array(z.string()).nullable().optional(),
  })),
  ev('agent.status', z.object({ agent: AgentInfo })),
  ev('error', z.object({ error: ApiError })),
  // 1.2 新增
  /** 登录进度（全局事件，taskId 为空）。authUrl 只放过了白名单的授权链接 */
  ev('agent.login', z.object({
    loginId: Id, kind: AgentKind, profileId: Id.nullable().optional(),
    state: z.enum(['started', 'waiting_browser', 'need_code', 'succeeded', 'failed', 'cancelled']),
    authUrl: z.string().optional(), message: z.string().optional(),
  })),
  ev('session.usage', z.object({
    used: z.number().nonnegative(), size: z.number().nonnegative(),
    cost: z.object({ amount: z.number(), currency: z.string() }).optional(),
  })),
  /** 降级、恢复失败、强度被重置等需要告诉用户的情况：对话里的灰色提示行 */
  ev('session.notice', z.object({ level: z.enum(['info', 'warn']), text: z.string(), id: Id.optional() })),
  /** 目录变化只带身份，不携带地址、凭据、能力原文或工具内容。 */
  ev('independent.catalog_changed', z.object({
    scope: z.enum(['service', 'model', 'default', 'network']), action: z.enum(['created', 'updated', 'deleted']),
    serviceId: Id.nullable(), modelId: Id.nullable(),
  }).strict()),
  ev('independent.task_changed', z.object({ revision: z.number().int().positive() }).strict()),
]);
export type EventEnvelope = z.infer<typeof EventEnvelope>;
export type EventType = EventEnvelope['type'];
// 首屏和前后历史共用限额。超大的单条事件只给元信息，制作人展开时分段取回。
export const HISTORY_PAGE_EVENTS = 96;
export const HISTORY_PAGE_BYTES = 128 * 1024;
export const HISTORY_PART_BYTES = 24 * 1024;
const historySeq = z.number().int().positive();
export const TaskHistoryQuery = z.object({
  before: z.coerce.number().int().positive().optional(),
  after: z.coerce.number().int().nonnegative().optional(),
  anchor: z.coerce.number().int().positive().optional(),
  through: z.coerce.number().int().nonnegative().optional(),
}).strict().refine(q => [q.before, q.after, q.anchor].filter(value => value !== undefined).length <= 1,
  '请一次只指定一个历史位置');
export type TaskHistoryQuery = z.infer<typeof TaskHistoryQuery>;
export const HistoryOversizedEvent = z.object({
  seq: historySeq, ts: Ts, taskId: Id, sessionId: Id.nullable(),
  type: z.enum(EventEnvelope.options.map(event => event.shape.type.value)),
  payloadBytes: z.number().int().positive(),
});
export type HistoryOversizedEvent = z.infer<typeof HistoryOversizedEvent>;
export const TaskHistoryPage = z.object({
  // 较旧的网页仍可翻过它不认识的事件，前后游标来自服务端原始序号。
  items: z.array(EventEnvelope.nullable().catch(null)).max(HISTORY_PAGE_EVENTS).transform(rows => rows.filter(row => row !== null)),
  oversized: z.array(HistoryOversizedEvent.nullable().catch(null)).max(HISTORY_PAGE_EVENTS).transform(rows => rows.filter(row => row !== null)),
  before: historySeq.nullable(), after: historySeq.nullable(),
  snapshotSeq: z.number().int().nonnegative(), splitTurn: z.boolean(),
});
export type TaskHistoryPage = z.infer<typeof TaskHistoryPage>;
export const TaskHistoryPartQuery = z.object({offset: z.coerce.number().int().nonnegative().default(0)}).strict();
export const TaskHistoryPart = z.object({
  seq: historySeq, offset: z.number().int().nonnegative(), nextOffset: z.number().int().positive().nullable(),
  base64: z.string().min(1).max(HISTORY_PART_BYTES / 3 * 4),
});
export type TaskHistoryPart = z.infer<typeof TaskHistoryPart>;
export type EventOf<T extends EventType> = Extract<EventEnvelope, { type: T }>;
/** 写入事件库前的形态（seq 由服务端分配） */
export type NewEvent = { [K in EventType]: Omit<EventOf<K>, 'seq' | 'ts'> & { ts?: number } }[EventType];

// ---------- 指令（客户端 → 服务端，经 WebSocket） ----------
const op = <T extends string, D extends z.ZodTypeAny>(name: T, data: D) => z.object({ id: Id, op: z.literal(name), data });
export const ClientOp = z.discriminatedUnion('op', [
  /**
   * 订阅：从 lastSeq 之后补发，再推实时事件。
   * taskIds 不传：收全部事件（网页默认用法）；
   * taskIds 传数组：只收全局事件（taskId 为空）、列表里任务的事件，以及所有任务的 task.created / task.updated / approval.*（侧栏和审批提醒要用）。
   * 每条连接只有一个订阅，重复 subscribe 以最后一次为准。
   */
  op('subscribe', z.object({ lastSeq: z.number().int().nonnegative(), taskIds: z.array(Id).optional() })),
  op('prompt', z.object({ taskId: Id, text: z.string().max(100_000), attachments: z.array(Id).max(10).optional(), target:HandoffTarget.optional(), handoff:HandoffSendOptions.optional() })
    .refine((v) => !!v.text.trim() || !!v.attachments?.length, '文字和附件至少提供一个')),
  op('cancel', z.object({ taskId: Id })),
  op('approve', z.object({ approvalId: Id, optionId: z.string(), note: z.string().max(2000).optional(), alwaysAllow: AlwaysAllowConfirmation.optional() })),
  op('switch', z.object({
    taskId: Id, agent: AgentKind.optional(), model: z.string().optional(), effort: z.string().optional(),
    /** 1.2 新增：同一 Agent 换账号 */
    profileId: Id.optional(),
  })),
  op('ping', z.object({})),
]);
export type ClientOp = z.infer<typeof ClientOp>;

/** 服务端对每条指令的回应；重复的 id 返回同样的结果、不重复执行 */
export const ServerFrame = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ack'), id: Id, ok: z.boolean(), error: ApiError.optional(), result: z.unknown().optional() }),
  z.object({ kind: z.literal('event'), event: EventEnvelope }),
  z.object({
    kind: z.literal('replayed'), upToSeq: z.number().int().nonnegative(),
    /** 1.1 新增：本次启动的标识（同 Hello.bootId）。变了说明服务重启过，断线前未确认的指令不要按原 id 重发 */
    bootId: z.string().optional(),
    /** 1.1 新增：客户端给的 lastSeq 比服务端最大 seq 还大（数据库被重置或换了）：客户端应清空本地事件状态，重新拉快照 */
    reset: z.boolean().optional(),
    /** 已配对的本机浏览器在补发结束时对齐待确认队列，含订阅游标之前仍待处理的请求。 */
    pendingAccess: z.array(AccessPrompt).optional(),
  }),
  z.object({ kind: z.literal('pong'), ts: Ts }),
]);
export type ServerFrame = z.infer<typeof ServerFrame>;

// ---------- REST 请求体 ----------
export const CreateProjectBody = z.object({ name: z.string().trim().min(1).max(200), path: z.string().min(1).max(1000) });
export const CreateTaskBody = z.object({
  roleId: Id.optional(),
  projectId: Id, groupId: Id.nullable().optional(), prompt: z.string().max(100_000),
  title: z.string().max(200).optional(), agent: AgentKind.optional(), model: z.string().nullable().optional(),
  effort: z.string().nullable().optional(), permission: PermissionLevel.default('ask'),
  /** 1.2 新增 */
  profileId: Id.nullable().optional(),
  attachments: z.array(Id).max(10).optional(),
  deferPrompt: z.boolean().optional(),
  source: TaskSource.optional(),
  independent: z.lazy(() => IndependentTaskOptions).optional(),
}).refine(v => !!v.agent || !!v.roleId, '请选择岗位或 Agent').transform(v => ({ ...v, agent: v.agent ?? 'fake' as const })).refine((v) => !!v.prompt.trim() || !!v.attachments?.length || v.deferPrompt === true, '文字和附件至少提供一个');
export const PatchTaskBody = z.object({
  title: z.string().max(200).optional(), groupId: Id.nullable().optional(), permission: PermissionLevel.optional(),
  autoAllowLowRisk: z.boolean().optional(), autoMergeOnPass: z.boolean().optional(),
  /** 1.2 新增 */
  profileId: Id.nullable().optional(),
});
export const CreateGroupBody = z.object({ name: z.string().trim().min(1).max(100) });
export const PatchGroupBody = z.object({ name: z.string().trim().min(1).max(100).optional(), ord: z.number().int().optional() });
export const EventsQuery = z.object({ after: z.coerce.number().int().nonnegative().default(0), limit: z.coerce.number().int().min(1).max(2000).default(500) });
/** 分页：游标而不是页码 */
export const Page = <T extends z.ZodTypeAny>(item: T) => z.object({ items: z.array(item), nextCursor: z.string().nullable() });

/** 本机会话令牌在浏览器里的存放：HttpOnly Cookie 名前缀；以后桌面和手机用 Authorization: Bearer */
export const SESSION_COOKIE = 'aic_session';
/**
 * 1.1 新增：实际使用的 Cookie 名带实例标识（由 Gateway 的数据目录决定），
 * 同一台电脑上不同端口、不同数据目录的 Gateway 不会互相覆盖 Cookie。
 */
export const sessionCookieName = (instanceId: string) => `${SESSION_COOKIE}_${instanceId}`;
/**
 * 1.1 新增：浏览器设备密钥。配对时随响应返回一次，网页存在按“源”（含端口）隔离的本地存储里，
 * 每个请求放在这个头里；只有 Cookie + 密钥同时正确才算通过。Cookie 被同机其他端口的服务拿到也没用。
 */
export const KEY_HEADER = 'x-aic-key';
/** WebSocket 子协议：浏览器不能给 WebSocket 加请求头，凭据经子协议传递；服务端只回选 WS_SUBPROTOCOL */
export const WS_SUBPROTOCOL = 'aic.v1';
export const WS_KEY_PROTOCOL_PREFIX = 'aic-key.';
export const WS_BEARER_PROTOCOL_PREFIX = 'aic-bearer.';
export const AUTH_HEADER = 'authorization';

// ======================================================================
// 1.1 新增（Gateway 第一版）。只加不改，保持向后兼容。
// ======================================================================

/** /hello 里 features 的已知键；客户端遇到不认识的键直接忽略 */
export const AutomationFolderListing = z.object({
  folder: z.string(), parent: z.string().nullable(),
  items: z.array(z.object({name:z.string(),folder:z.string()})), truncated: z.boolean(),
});
export type AutomationFolderListing = z.infer<typeof AutomationFolderListing>;
export const AutomationSchedulePreview = z.object({ times: z.array(Ts).max(3) }).strict();
export type AutomationSchedulePreview = z.infer<typeof AutomationSchedulePreview>;
export const AutomationFolderQuery = z.object({ folder:z.string().max(512).default('.') }).strict();
export const AutomationListQuery = z.object({ projectId:Id.optional(), archived:z.enum(['true','false']).optional() }).strict();
export const AutomationRunPageQuery = z.object({cursor:Id.optional()}).strict();

export const FeatureKey = {
  TaskUsage: 'taskUsage',
  FakeAgent: 'agents.fake',          // 演示 Agent
  RealAgents: 'agents.real',         // 1.2 起
  Approvals: 'approvals',
  Groups: 'groups',
  FsBrowse: 'fs.browse',
  Worktrees: 'workspace.worktree',   // 1.3 起
  Handoff: 'context.handoff',        // 1.4 起
  RoleLearning: 'roles.learning',
  TaskMemory: 'context.task_memory',
  Lan: 'access.lan',                 // 1.5 起
  RoomWork: 'rooms.work',
  RoomDeliveries: 'rooms.deliveries',
  WebhookBrief: 'automations.webhook_brief',
  SideChat: 'chat.side',             // 第 2.6 步侧聊抽屉与选中文字入口
  // 后续阶段的页面入口（侧栏按这些开关显示）；1.1 全部未开启
  PageAssets: 'pages.assets',
  PageGenerate: 'pages.generate',
  PageAutomations: 'pages.automations',
  PageMonitor: 'pages.monitor',
  PageCapabilities: 'pages.capabilities',
  // 1.2 新增
  Profiles: 'agents.profiles',       // 账号配置（订阅登录 / API Key / 自定义地址）
  // 2026-11-07 新增
  AgentToggle: 'agents.toggle',      // Agent 启用开关（PATCH /agents/:kind { enabled }）
  Drafts: 'tasks.draft',             // 任务草稿按任务保存（GET / PUT /tasks/:id/draft）
  IndependentCatalog: 'independent.catalog', // 独立服务和模型配置，不表示执行器已就绪
  IndependentRuntime: 'independent.runtime',
  IndependentDiscovery: 'independent.discovery',
} as const;

// ---------- 设备与配对 ----------
export const DeviceKind = z.enum(['browser', 'desktop', 'mobile']);
export type DeviceKind = z.infer<typeof DeviceKind>;
export const Device = z.object({
  id: Id, name: z.string(), kind: DeviceKind,
  lastIp: z.string().nullable(), lastSeen: Ts.nullable(), pairedAt: Ts,
  /** 是否就是发起这次请求的设备 */
  current: z.boolean(),
  source: DeviceSource.optional(),
});
export type Device = z.infer<typeof Device>;

/** POST /pairing/start 的返回：配对码本身只打印在电脑的终端窗口里，不经网络返回 */
export const PairingStartResult = z.object({ expiresAt: Ts });
export type PairingStartResult = z.infer<typeof PairingStartResult>;

export const PairingCompleteBody = z.object({
  code: z.string().trim().min(4).max(16),
  deviceName: z.string().trim().min(1).max(100),
  kind: DeviceKind.default('browser'),
  /** cookie：浏览器（令牌写进 HttpOnly Cookie，响应里不带令牌）；bearer：桌面 / 手机应用（令牌在响应里返回一次） */
  tokenDelivery: z.enum(['cookie', 'bearer']).default('cookie'),
});
export type PairingCompleteBody = z.infer<typeof PairingCompleteBody>;
export const PairingCompleteResult = z.object({
  device: Device,
  /** tokenDelivery=bearer 时返回的设备令牌 */
  token: z.string().optional(),
  /** 1.1 新增：tokenDelivery=cookie 时返回的设备密钥，之后放在 KEY_HEADER 里 */
  key: z.string().optional(),
});
export type PairingCompleteResult = z.infer<typeof PairingCompleteResult>;

export const LanPairingStatus = z.discriminatedUnion('status', [
  LanPairingPending,
  z.object({ status: z.enum(['rejected', 'expired', 'unavailable', 'claimed']) }),
  z.object({ status: z.literal('paired'), device: Device, key: z.string() }),
]);
export type LanPairingStatus = z.infer<typeof LanPairingStatus>;

// ---------- 项目 ----------
export const PatchProjectBody = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  defaultAgent: AgentKind.nullable().optional(),
  ignoreGlobs: WorkspaceGlobs.optional(), carryGlobs: WorkspaceGlobs.optional(),
});
export type PatchProjectBody = z.infer<typeof PatchProjectBody>;

// ---------- 文件夹浏览（只列目录） ----------
export const FsBrowseQuery = z.object({
  path: z.string().min(1).max(1000).optional(),
  /** 1.1 新增：分页游标（上一页的 nextCursor），不透明 */
  cursor: z.string().max(2000).optional(),
  limit: z.coerce.number().int().min(1).max(2000).default(500),
});
export const FsEntry = z.object({
  name: z.string(),
  /** 不透明路径：原样传回 /fs/browse 或 POST /projects，客户端不要自己拼接 */
  path: z.string(),
  kind: z.enum(['drive', 'home', 'dir']),
  isGit: z.boolean(),
});
export type FsEntry = z.infer<typeof FsEntry>;
export const FsBrowseResult = z.object({
  /** 当前目录；null 表示“根”（盘符和常用位置） */
  path: z.string().nullable(),
  /** 上一级；null 表示已经在根，返回根列表请不带 path 调用 */
  parent: z.string().nullable(),
  entries: z.array(FsEntry),
  /** 1.1 新增：还有更多子文件夹时给出游标；null 或缺省表示已经列完 */
  nextCursor: z.string().nullable().optional(),
});
export type FsBrowseResult = z.infer<typeof FsBrowseResult>;

// ---------- 任务列表 ----------
export const TasksQuery = z.object({
  projectId: Id.optional(),
  groupId: Id.optional(),
  /** '1' 表示只要未分类的任务（groupId 为空） */
  ungrouped: z.enum(['0', '1']).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export const ApprovalsQuery = z.object({ status: Approval.shape.status.optional() });

// ---------- WebSocket ack 的 result ----------
export const SubscribeResult = z.object({ upToSeq: z.number().int().nonnegative() });
export const PromptResult = z.object({ taskId: Id, messageId: Id, pendingHandoffId:Id.optional() });
export const ApproveResult = z.object({ approval: Approval });
export const SwitchResult = z.object({ task: Task });
export const CancelResult = z.object({ taskId: Id });
export const PingResult = z.object({});

/** WebSocket 关闭码：4401 令牌失效或设备被吊销（客户端应回到配对页，不要重连） */
export const WS_CLOSE_UNAUTHORIZED = 4401;

// ======================================================================
// 1.2 新增（接入真实 Agent，phase-1.md 6.6）。只加不改，保持向后兼容。
// ======================================================================

// ---------- 账号（不含密钥明文） ----------
export const AuthHeader = z.enum(['x-api-key', 'bearer']);
export const AgentProfile = z.object({
  id: Id, agent: AgentKind, name: z.string(), kind: ProfileKind,
  /** shared：用 Agent 默认的配置目录（本机已有的登录）；isolated：AI Console 单独的目录 */
  configDir: z.enum(['shared', 'isolated']),
  baseUrl: z.string().nullable(), authHeader: AuthHeader.nullable(),
  models: z.array(ModelInfo),
  /** 接口永远不返回密钥明文：只有是否已保存和末 4 位 */
  hasSecret: z.boolean(), secretHint: z.string().nullable(),
  isDefault: z.boolean(), loggedIn: z.boolean().nullable(),
  /** 只有源码依据、没有实测的组合（CodeBuddy 的 API Key 和自定义地址），界面标“实验” */
  experimental: z.boolean(),
  lastTestAt: Ts.nullable(), lastTestOk: z.boolean().nullable(),
  createdAt: Ts, updatedAt: Ts,
  /** 旧的第三方认证配置仅保留待清理，不能用于任务、测试或刷新模型。 */
  retired: z.boolean().optional(),
});
export type AgentProfile = z.infer<typeof AgentProfile>;

/** baseUrl：https://，或者 http:// 加 127.0.0.1 / localhost */
export const isAllowedBaseUrl = (s: string): boolean => {
  try {
    const u = new URL(s);
    if (u.protocol === 'https:') return true;
    return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
  } catch { return false; }
};
const BaseUrl = z.string().max(500).refine(isAllowedBaseUrl, { message: '地址必须是 https://，或者 http://127.0.0.1 / http://localhost' });

export const CreateProfileBody = z.object({
  agent: AgentKind, name: z.string().trim().min(1).max(100), kind: ProfileKind,
  configDir: z.enum(['shared', 'isolated']).optional(),
  baseUrl: BaseUrl.optional(), authHeader: AuthHeader.optional(),
  /** 只在请求体里出现一次，Gateway 收到后立即加密，不进日志 */
  apiKey: z.string().min(1).max(4000).optional(),
  models: z.array(ModelInfo).max(200).optional(),
});
export type CreateProfileBody = z.infer<typeof CreateProfileBody>;
export const PatchProfileBody = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  configDir: z.enum(['shared', 'isolated']).optional(),
  baseUrl: BaseUrl.optional(), authHeader: AuthHeader.optional(),
  /** 传入就整个替换 */
  apiKey: z.string().min(1).max(4000).optional(),
  models: z.array(ModelInfo).max(200).optional(),
  isDefault: z.literal(true).optional(),
});
export type PatchProfileBody = z.infer<typeof PatchProfileBody>;
export const ProfilesQuery = z.object({ agent: AgentKind.optional() });

// ---------- 登录、测试、Agent 设置 ----------
export const AgentLoginBody = z.object({
  profileId: Id.optional(),
  /** AgentInfo.authMethods 里的 id；CodeBuddy 另有 workbuddy-app（启动 WorkBuddy） */
  methodId: z.string().min(1).max(100),
  /** CodeBuddy 已登录时必须带上（会同时退出 WorkBuddy 里的账号） */
  force: z.boolean().optional(),
});
export type AgentLoginBody = z.infer<typeof AgentLoginBody>;
export const AgentLoginResult = z.object({ loginId: Id });
export const AgentLoginCodeBody = z.object({ code: z.string().trim().min(1).max(2000) });
export const WORKBUDDY_APP_METHOD = 'workbuddy-app';

export const AgentTestBody = z.object({
  profileId: Id.optional(),
  /** 多发一条“只回复 OK”，会产生少量费用 */
  sendMessage: z.boolean().optional(),
});
export const AgentTestStep = z.object({ ts: Ts, label: z.string(), ok: z.boolean(), ms: z.number().nonnegative(), detail: z.string().optional() });
export const AgentTestResult = z.object({ ok: z.boolean(), steps: z.array(AgentTestStep) });
export type AgentTestResult = z.infer<typeof AgentTestResult>;

export const PatchAgentBody = z.object({
  concurrencyLimit: z.number().int().min(1).max(4).optional(),
  /** 只对 Claude 有效：bundled 适配器自带的引擎；local 本机安装的 Claude Code */
  engine: z.enum(['bundled', 'local']).optional(),
  /** 新任务默认用的模型、思考强度；null 恢复为 Agent 自己的默认值 */
  defaultModel: z.string().min(1).max(200).nullable().optional(),
  defaultEffort: z.string().min(1).max(50).nullable().optional(),
  /** 2026-11-07 新增：启用 / 关闭这个 Agent */
  enabled: z.boolean().optional(),
});
export type PatchAgentBody = z.infer<typeof PatchAgentBody>;

// ---------- 任务草稿（输入框里没发出去的文字和注释，按任务保存，换设备也在；design.md 15.2） ----------
export const DraftAnnotation = z.object({
  id: z.string().min(1).max(40),
  /** 选中的原文（显示用，可能截断） */
  text: z.string().max(4001),
  /** 原文在对话文字里的完整内容和大致位置，恢复时按它重新定位；找不到就只保留注释 */
  raw: z.string().max(4001).optional(),
  pos: z.number().int().min(-1).optional(),
  comment: z.string().max(2000),
});
export type DraftAnnotation = z.infer<typeof DraftAnnotation>;
export const TaskDraft = z.object({
  text: z.string().max(100_000),
  annotations: z.array(DraftAnnotation).max(50),
  attachments: z.array(Id).max(10).optional(),
  expiredAttachments: z.boolean().optional(),
  updatedAt: Ts.nullable(),
});
export type TaskDraft = z.infer<typeof TaskDraft>;
/** PUT /tasks/:id/draft：文字为空且没有注释时等于删除草稿 */
export const PutTaskDraftBody = TaskDraft.omit({ updatedAt: true, expiredAttachments: true });
export type PutTaskDraftBody = z.infer<typeof PutTaskDraftBody>;
export const RedetectResult = z.object({ items: z.array(AgentInfo) });

/** 只表示“成功”的响应（取消登录、提交授权码等） */
export const OkResult = z.object({ ok: z.literal(true) });
export type OkResult = z.infer<typeof OkResult>;
/** DELETE /profiles/:id：keptDir 为 true 表示账号专属的配置目录保留在磁盘上（没有删除） */
export const DeleteProfileResult = z.object({ ok: z.literal(true), keptDir: z.boolean() });
export type DeleteProfileResult = z.infer<typeof DeleteProfileResult>;

/** 真实 Agent 第 1.2 步开放的权限级别（工作区内自动、全自动等 1.3 有了工作副本再开放） */
export const REAL_AGENT_PERMISSIONS: readonly PermissionLevel[] = ['readonly', 'ask'];

// ---------- 独立 Agent：命令与工具持久意图（只追加，不改变旧任务和事件） ----------
const CommandArgument = z.string().max(32_768).refine((s) => !s.includes('\0'), { message: '命令参数不能包含空字符' });
/** 规范化后交给审批与执行的命令；环境和工作目录只由 Gateway 提供。 */
export const IndependentCommandSpec = z.object({
  program: CommandArgument.refine((s) => s.length > 0, { message: '需要可执行文件' }),
  args: z.array(CommandArgument).max(256),
  timeoutMs: z.number().int().min(1).max(600_000),
  maxOutputBytes: z.number().int().min(1024).max(1024 * 1024),
}).strict();
export type IndependentCommandSpec = z.infer<typeof IndependentCommandSpec>;

export const IndependentCommandOutcome = z.object({
  reason: z.enum(['completed', 'cancelled', 'timed_out', 'output_limit', 'start_failed', 'interrupted']),
  exitCode: z.number().int().nullable(),
  outputBytes: z.number().int().nonnegative(),
  truncated: z.boolean(),
  durationMs: z.number().nonnegative(),
});
export type IndependentCommandOutcome = z.infer<typeof IndependentCommandOutcome>;
/** 输出仅给工具调用方；不自动写入事件、审计或进程登记。 */
export const IndependentCommandResult = IndependentCommandOutcome.extend({ stdout: z.string(), stderr: z.string() });
export type IndependentCommandResult = z.infer<typeof IndependentCommandResult>;
/** 仅供 Gateway 可信宿主使用；公开命令参数不能提高输出捕获限额。 */
export interface IndependentCommandHostOptions {
  cwd: string; signal?: AbortSignal; redact?: readonly string[];
  onStarted?(process: { pid: number; startedAt: number }): void | Promise<void>;
  captureLimitBytes?: number;
}
export interface IndependentExecutorObserver {
  started(process: { pid: number; startedAt: number }): void | Promise<void>;
  exited(pid: number): void;
}

export const IndependentToolState = z.enum(['pending', 'approved', 'rejected', 'running', 'succeeded', 'failed', 'cancelled', 'interrupted']);
export type IndependentToolState = z.infer<typeof IndependentToolState>;
/** hash 覆盖规范化参数、工作区和审批基准；记录不保存密钥、附件正文或工具原始参数。 */
export const IndependentToolIntent = z.object({
  taskId: Id, sessionId: Id, turnId: Id,
  callId: z.string().min(1).max(200), toolName: z.string().min(1).max(100),
  inputHash: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export type IndependentToolIntent = z.infer<typeof IndependentToolIntent>;
export const IndependentToolRecord = IndependentToolIntent.extend({
  id: Id, state: IndependentToolState, createdAt: Ts, updatedAt: Ts,
  pid: z.number().int().positive().nullable(), processStartedAt: Ts.nullable(),
  outcome: IndependentCommandOutcome.nullable(),
  fileOutcome: z.lazy(() => IndependentFileWriteOutcome).optional(),
});
export type IndependentToolRecord = z.infer<typeof IndependentToolRecord>;

// ---------- 独立 Agent：服务、模型与逐字段能力证据 ----------
export const IndependentApiProtocol = z.enum(['chat_completions', 'responses', 'anthropic_messages']);
export type IndependentApiProtocol = z.infer<typeof IndependentApiProtocol>;
/** 不接受查询参数中的凭据；明文 HTTP 仅允许显式配置的本机服务。 */
export const IndependentBaseUrl = z.string().min(1).max(2000).refine((value) => {
  try {
    if (/[\s\\\x00-\x1f\x7f]/.test(value)) return false;
    const u = new URL(value);
    return !u.username && !u.password && !u.search && !u.hash &&
      (u.protocol === 'https:' || u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname));
  } catch { return false; }
}, { message: '需要无凭据、查询参数和片段的 HTTPS 地址，本机服务可用 HTTP' });
const IndependentName = z.string().trim().min(1).max(100);
const IndependentKey = z.string().min(8).max(8192).regex(/^[^\s\x00-\x1f\x7f]+$/, '密钥不能包含空白或控制字符');
const Revision = z.number().int().positive();
const ServiceConfig = z.object({
  name: IndependentName, protocol: IndependentApiProtocol, baseUrl: IndependentBaseUrl,
  authentication: z.enum(['api_key', 'none']), apiVersion: z.string().min(1).max(100).nullable(),
  providerId: z.string().min(1).max(100).nullable(), plan: z.string().min(1).max(100).nullable(), enabled: z.boolean(),
}).strict();
export const CreateIndependentServiceBody = ServiceConfig.extend({ apiKey: IndependentKey.optional() }).strict();
export type CreateIndependentServiceBody = z.infer<typeof CreateIndependentServiceBody>;
export const PatchIndependentServiceBody = ServiceConfig.partial().extend({ expectedRevision: Revision, apiKey: IndependentKey.nullable().optional() }).strict();
export type PatchIndependentServiceBody = z.infer<typeof PatchIndependentServiceBody>;
export const IndependentService = ServiceConfig.extend({
  id: Id, revision: Revision, configRevision: Revision, hasSecret: z.boolean(), secretHint: z.string().nullable(), createdAt: Ts, updatedAt: Ts,
}).strict();
export type IndependentService = z.infer<typeof IndependentService>;

const CapabilityLimit = z.number().int().positive().max(1_000_000_000).nullable();
const CapabilityFlag = z.boolean().nullable();
const CapabilityList = z.array(z.string().min(1).max(100)).max(32).refine((v) => new Set(v).size === v.length, '能力列表不能重复').nullable();
const CapabilityShape = {
  contextWindow: CapabilityLimit, inputLimit: CapabilityLimit, outputLimit: CapabilityLimit,
  imageInput: CapabilityFlag, tools: CapabilityFlag, streaming: CapabilityFlag, streamUsage: CapabilityFlag, structuredOutput: CapabilityFlag,
  thinking: CapabilityFlag, thinkingCanDisable: CapabilityFlag, effortLevels: CapabilityList, defaultEffort: z.string().min(1).max(100).nullable(),
  thinkingBudgetMin: z.number().int().nonnegative().max(1_000_000_000).nullable(), thinkingBudgetMax: CapabilityLimit,
  inputModalities: CapabilityList, outputModalities: CapabilityList,
};
export const IndependentCapabilityValues = z.object(CapabilityShape).strict();
export type IndependentCapabilityValues = z.infer<typeof IndependentCapabilityValues>;
export const IndependentCapabilityField = IndependentCapabilityValues.keyof();
export type IndependentCapabilityField = z.infer<typeof IndependentCapabilityField>;
/** null 表示恢复自动值，不把未知转成 false 或零。 */
export const IndependentCapabilityPatch = IndependentCapabilityValues.partial();
export type IndependentCapabilityPatch = z.infer<typeof IndependentCapabilityPatch>;
const CapabilityValue = z.union([z.boolean(), z.number().int().nonnegative().max(1_000_000_000), z.string().min(1).max(100), z.array(z.string().min(1).max(100)).max(32)]).nullable();
export const IndependentCapabilityScope = z.object({
  serviceId: Id, configRevision: Revision, protocol: IndependentApiProtocol,
  apiVersion: ServiceConfig.shape.apiVersion, providerId: ServiceConfig.shape.providerId, plan: ServiceConfig.shape.plan, remoteModelId: z.string().min(1).max(200),
}).strict();
export type IndependentCapabilityScope = z.infer<typeof IndependentCapabilityScope>;
export const IndependentCapabilityEvidence = z.object({
  id: Id, field: IndependentCapabilityField, value: CapabilityValue,
  kind: z.enum(['manual', 'endpoint', 'official', 'catalog', 'observation']), scope: IndependentCapabilityScope,
  sourceUrl: IndependentBaseUrl.nullable(), sourceVersion: z.string().min(1).max(200), fieldPath: z.string().min(1).max(200),
  observedAt: Ts, expiresAt: Ts.nullable(),
}).strict().superRefine((v, ctx) => {
  if (!CapabilityShape[v.field].safeParse(v.value).success) ctx.addIssue({ code: 'custom', path: ['value'], message: '能力字段与值的类型不一致' });
  if (v.expiresAt !== null && v.expiresAt < v.observedAt) ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: '失效时间早于获取时间' });
});
export type IndependentCapabilityEvidence = z.infer<typeof IndependentCapabilityEvidence>;
export const IndependentCapabilityResolution = z.object({
  field: IndependentCapabilityField, value: CapabilityValue, sourceKind: IndependentCapabilityEvidence.shape.kind.nullable(),
  conflict: z.boolean(), stale: z.boolean(), evidenceIds: z.array(Id),
}).strict();
export type IndependentCapabilityResolution = z.infer<typeof IndependentCapabilityResolution>;
export const CreateIndependentModelBody = z.object({ remoteModelId: z.string().min(1).max(200), name: IndependentName }).strict();
export type CreateIndependentModelBody = z.infer<typeof CreateIndependentModelBody>;
export const PatchIndependentModelBody = z.object({ expectedRevision: Revision, name: IndependentName.optional(), enabled: z.boolean().optional() }).strict();
export type PatchIndependentModelBody = z.infer<typeof PatchIndependentModelBody>;
export const PatchIndependentOverridesBody = z.object({ expectedRevision: Revision, expectedConfigRevision: Revision.optional(), values: IndependentCapabilityPatch }).strict();
export type PatchIndependentOverridesBody = z.infer<typeof PatchIndependentOverridesBody>;
export const IndependentModel = z.object({
  id: Id, serviceId: Id, remoteModelId: z.string(), name: z.string(), enabled: z.boolean(), revision: Revision,
  capabilities: z.array(IndependentCapabilityResolution), evidence: z.array(IndependentCapabilityEvidence), createdAt: Ts, updatedAt: Ts,
}).strict();
export type IndependentModel = z.infer<typeof IndependentModel>;
export const IndependentSelection = z.object({ serviceId: Id, modelId: Id }).strict();
export type IndependentSelection = z.infer<typeof IndependentSelection>;
export const IndependentDefault = z.object({ selection: IndependentSelection.nullable() }).strict();
/**
 * 独立 Agent 的网络设置（2026-11-09，ISSUE-0053）。allowFakeIpProxy：本机代理 fake-ip 模式把供应商域名解析到 198.18.0.0/15 时，
 * 是否允许元数据读取和模型请求连接这个网段。默认 false；只放行域名解析结果，不放行直接填写的 IP、其他私网、回环或公共目录。
 */
export const IndependentNetworkSettings = z.object({ allowFakeIpProxy: z.boolean() }).strict();
export type IndependentNetworkSettings = z.infer<typeof IndependentNetworkSettings>;
export type IndependentDefault = z.infer<typeof IndependentDefault>;
export const IndependentModelBinding = IndependentSelection.extend({ taskId: Id, configRevision: Revision, modelRevision: Revision, createdAt: Ts }).strict();
export type IndependentModelBinding = z.infer<typeof IndependentModelBinding>;

// 独立发现只返回规范化的候选与证据，不接受远端路由或认证模板。
export const DiscoverIndependentModelsBody = z.object({ expectedConfigRevision: Revision, includeCatalog: z.boolean(), source: z.enum(['service', 'configured']).optional() }).strict();
export type DiscoverIndependentModelsBody = z.infer<typeof DiscoverIndependentModelsBody>;
export const IndependentDiscoveredModel = CreateIndependentModelBody.extend({ evidence: z.array(IndependentCapabilityEvidence).max(256) }).strict();
export type IndependentDiscoveredModel = z.infer<typeof IndependentDiscoveredModel>;
export const IndependentDiscoverySnapshot = z.object({
  id: Id, serviceId: Id, configRevision: Revision, items: z.array(IndependentDiscoveredModel).max(500),
  source: DiscoverIndependentModelsBody.shape.source,
  skipped: z.number().int().nonnegative(), pageCount: z.number().int().nonnegative().max(10), requestCount: z.number().int().nonnegative().max(11),
  fetchedAt: Ts, expiresAt: Ts, includeCatalog: z.boolean(), notices: z.array(z.string().max(300)).max(32),
}).strict();
export type IndependentDiscoverySnapshot = z.infer<typeof IndependentDiscoverySnapshot>;
export const IndependentDiscoveryParseFailure = z.enum(['data_not_array', 'data_limit', 'duplicate_id', 'pagination_state', 'pagination_cursor']);
export type IndependentDiscoveryParseFailure = z.infer<typeof IndependentDiscoveryParseFailure>;
/**
 * data_not_array 时响应根结构的固定分类（2026-11-09，ISSUE-0029）。只描述 JSON 形状，不含任何字段名、值或正文：
 * 根不是对象（array / string / number / boolean / null），或对象里 data 的类型（缺失 / null / object / string / number / boolean），
 * 以及对象有没有常见的错误标记（顶层存在 error、code、msg、message 之一，只记有或没有，不记是哪个、值是什么）。
 */
export const IndependentDiscoveryRootShape = z.object({
  root: z.enum(['object', 'array', 'string', 'number', 'boolean', 'null']),
  data: z.enum(['missing', 'null', 'object', 'string', 'number', 'boolean']).nullable(),
  errorMarker: z.boolean().nullable(),
  topLevelKeys: z.number().int().nonnegative().max(10_000).nullable(),
}).strict();
export type IndependentDiscoveryRootShape = z.infer<typeof IndependentDiscoveryRootShape>;
// 诊断只包含固定分类、尝试计数与已确认状态，不接收上游正文、字段名或响应头。
export const IndependentDiscoveryDiagnostics = z.object({
  stage: z.enum(['prepare', 'service_request', 'service_parse', 'catalog_request', 'snapshot']),
  serviceRequests: z.number().int().nonnegative().max(10),
  publicCatalogRequests: z.number().int().nonnegative().max(1),
  parsedPages: z.number().int().nonnegative().max(10),
  httpStatus: z.number().int().min(100).max(599).nullable(),
  parseFailure: IndependentDiscoveryParseFailure.optional(),
  /** 只在 parseFailure 为 data_not_array 时出现（2026-11-09 追加，可选） */
  rootShape: IndependentDiscoveryRootShape.optional(),
}).strict().refine(v => v.parseFailure === undefined || (v.stage === 'service_parse' && v.httpStatus === 200 && v.serviceRequests > 0), '解析分类必须对应已收到的服务模型列表')
  .refine(v => v.rootShape === undefined || v.parseFailure === 'data_not_array', '根结构分类只对应列表结构不符')
  .refine(v => { const s = v.rootShape; if (!s) return true; const inner = [s.data, s.errorMarker, s.topLevelKeys]; return s.root === 'object' ? inner.every((x) => x !== null) : inner.every((x) => x === null); }, '对象内的分类只在根是对象时出现，且三项要么全有要么全无');
export type IndependentDiscoveryDiagnostics = z.infer<typeof IndependentDiscoveryDiagnostics>;
export const IndependentDiscoveryState = z.object({
  snapshot: IndependentDiscoverySnapshot.nullable(), stale: z.boolean(),
  lastError: z.object({ message: z.string().max(300), at: Ts, diagnostics: IndependentDiscoveryDiagnostics.optional() }).strict().nullable(),
}).strict();
export type IndependentDiscoveryState = z.infer<typeof IndependentDiscoveryState>;
export const ImportIndependentModelsBody = z.object({
  snapshotId: Id, expectedConfigRevision: Revision,
  remoteModelIds: z.array(CreateIndependentModelBody.shape.remoteModelId).min(1).max(500).refine((v) => new Set(v).size === v.length, '模型不能重复'),
}).strict();
export type ImportIndependentModelsBody = z.infer<typeof ImportIndependentModelsBody>;
export const ImportIndependentModelsResult = z.object({ items: z.array(IndependentModel).max(500), nextCursor: z.null() }).strict();
export type ImportIndependentModelsResult = z.infer<typeof ImportIndependentModelsResult>;

// ---------- 独立 Agent：持久会话与 SDK 无关的回合循环 ----------
const IndependentText = z.string().max(1024 * 1024);
const IndependentCallId = z.string().min(1).max(200).regex(/^[^\x00-\x1f\x7f]+$/);
/** 先用有界迭代核对 JSON，避免工具参数被隐式转换或携带非 JSON 值。 */
export const IndependentToolArguments = z.unknown().refine((input) => {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return false;
  const pending: { value: unknown; depth: number }[] = [{ value: input, depth: 0 }];
  let nodes = 0;
  while (pending.length) {
    const { value, depth } = pending.pop()!;
    if (++nodes > 10_000 || depth > 16) return false;
    if (value === null || typeof value === 'boolean' || typeof value === 'string') continue;
    if (typeof value === 'number') { if (!Number.isFinite(value)) return false; continue; }
    if (typeof value !== 'object') return false;
    if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return false;
    for (const [key, child] of Object.entries(value)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) return false;
      pending.push({ value: child, depth: depth + 1 });
    }
  }
  return new TextEncoder().encode(JSON.stringify(input)).length <= 256 * 1024;
}, '工具参数必须为有界 JSON，不进行类型转换').pipe(z.record(z.string(), z.unknown()));
export type IndependentToolArguments = z.infer<typeof IndependentToolArguments>;
export const IndependentUsage = z.object({
  inputTokens: z.number().int().nonnegative().nullable(), outputTokens: z.number().int().nonnegative().nullable(),
  cacheReadTokens: z.number().int().nonnegative().nullable(), cacheWriteTokens: z.number().int().nonnegative().nullable(),
  thoughtTokens: TokenCount.optional(), totalTokens: TokenCount.optional(),
}).strict();
export type IndependentUsage = z.infer<typeof IndependentUsage>;
export const IndependentToolCall = z.object({
  id: IndependentCallId, name: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_-]{0,99}$/), arguments: IndependentToolArguments,
}).strict();
export type IndependentToolCall = z.infer<typeof IndependentToolCall>;
export const IndependentUserMessage = z.object({
  role: z.literal('user'), text: IndependentText,
  attachments: z.array(z.object({ attachmentId: Id }).strict()).max(10),
}).strict();
export type IndependentUserMessage = z.infer<typeof IndependentUserMessage>;
export const IndependentAssistantMessage = z.object({
  role: z.literal('assistant'), text: IndependentText, toolCalls: z.array(IndependentToolCall).max(64),
  stopReason: z.enum(['complete', 'tool_calls', 'length', 'error', 'cancelled']), usage: IndependentUsage,
  // 上游签名 / item ID 等续传资料由相应传输适配器编码；不发送到事件或审计。
  continuation: z.string().max(256 * 1024).optional(),
}).strict().refine((m) => new Set(m.toolCalls.map((c) => c.id)).size === m.toolCalls.length
  && (m.stopReason === 'tool_calls' ? m.toolCalls.length > 0 : m.toolCalls.length === 0), '工具调用身份或终止原因不一致');
export type IndependentAssistantMessage = z.infer<typeof IndependentAssistantMessage>;
export const IndependentToolMessage = z.object({
  role: z.literal('tool'), callId: IndependentCallId, name: IndependentToolCall.shape.name, text: IndependentText,
  outcome: z.enum(['ok', 'error', 'rejected', 'cancelled', 'interrupted', 'budget_exceeded']),
}).strict();
export type IndependentToolMessage = z.infer<typeof IndependentToolMessage>;
export const IndependentConversationMessage = z.union([IndependentUserMessage, IndependentAssistantMessage, IndependentToolMessage]);
export type IndependentConversationMessage = z.infer<typeof IndependentConversationMessage>;
export const IndependentRunLimits = z.object({
  maxModelCalls: z.number().int().min(1).max(100), maxToolCalls: z.number().int().min(0).max(500),
  maxOutputTokens: z.number().int().min(1).max(10_000_000), timeoutMs: z.number().int().min(1).max(3_600_000),
  // 本地 JSON 字节保护，不能作为模型 token 窗口的声明。
  maxContextBytes: z.number().int().min(1024).max(8 * 1024 * 1024),
}).strict();
export type IndependentRunLimits = z.infer<typeof IndependentRunLimits>;
export const IndependentTurnStop = z.enum(['completed', 'model_error', 'tool_error', 'model_limit', 'tool_limit',
  'output_limit', 'usage_unknown', 'context_limit', 'configuration_changed', 'cancelled', 'timed_out', 'interrupted', 'request_budget']);
export type IndependentTurnStop = z.infer<typeof IndependentTurnStop>;
export const IndependentTurnRecord = z.object({
  id: Id, taskId: Id, sessionId: Id, binding: IndependentModelBinding, limits: IndependentRunLimits,
  status: z.enum(['running', 'completed', 'failed', 'cancelled', 'interrupted']),
  phase: z.enum(['ready', 'model', 'tools']), revision: Revision,
  modelCalls: z.number().int().nonnegative(), toolCalls: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative().nullable(), stop: IndependentTurnStop.nullable(),
  createdAt: Ts, updatedAt: Ts,
}).strict();
export type IndependentTurnRecord = z.infer<typeof IndependentTurnRecord>;
export const IndependentConversationEntry = z.object({
  sessionId: Id, turnId: Id, seq: z.number().int().positive(), message: IndependentConversationMessage,
  previousHash: z.string().regex(/^[a-f0-9]{64}$/), hash: z.string().regex(/^[a-f0-9]{64}$/), createdAt: Ts,
}).strict();
export type IndependentConversationEntry = z.infer<typeof IndependentConversationEntry>;
export const IndependentContextCheckpoint = z.object({
  id: Id, sessionId: Id, throughSeq: z.number().int().positive(), sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
  summary: IndependentText, createdAt: Ts,
}).strict();
export type IndependentContextCheckpoint = z.infer<typeof IndependentContextCheckpoint>;
/** 发送前的输入检查策略；本地上限和图片估算不是模型规格或供应商账单。 */
export const IndependentContextPolicy = z.object({
  mode: z.enum(['local', 'endpoint']),
  safetyTokens: z.number().int().min(0).max(1_000_000).optional(),
  localInputLimit: z.number().int().positive().max(1_000_000_000).optional(),
  imageTokensPerImage: z.number().int().positive().max(100_000_000).optional(),
}).strict();
export type IndependentContextPolicy = z.infer<typeof IndependentContextPolicy>;
export const IndependentContextReport = z.object({
  requestHash: z.string().regex(/^[a-f0-9]{64}$/), method: z.enum(['local_bytes', 'endpoint']),
  estimatedInputTokens: z.number().int().nonnegative().max(1_000_000_000_000).nullable(),
  imageCount: z.number().int().nonnegative().max(20_000), imageTokensPerImage: z.number().int().positive().max(100_000_000).nullable(),
  outputTokens: z.number().int().positive().max(10_000_000), safetyTokens: z.number().int().min(0).max(1_000_000),
  modelInputLimit: z.number().int().positive().nullable(), contextWindow: z.number().int().positive().nullable(),
  localInputLimit: z.number().int().positive().nullable(), counterRequests: z.number().int().min(0).max(1),
  status: z.enum(['ready', 'input_unknown', 'limits_unknown', 'input_exceeded', 'window_exceeded']),
}).strict();
export type IndependentContextReport = z.infer<typeof IndependentContextReport>;
/** 本地预算按每次 POST 保守预留；人工金额不代表供应商账单或计费上限。 */
const IndependentMoneyMicros = z.number().int().min(0).max(1_000_000_000_000);
export const IndependentRequestBudget = z.object({
  maxRequests: z.number().int().min(1).max(1000),
  money: z.object({
    currency: z.string().regex(/^[A-Z]{3}$/), maxReservedMicros: IndependentMoneyMicros,
    modelCeilingMicros: IndependentMoneyMicros.nullable(), counterCeilingMicros: IndependentMoneyMicros.nullable(),
  }).strict().nullable(),
}).strict();
export type IndependentRequestBudget = z.infer<typeof IndependentRequestBudget>;
export const HandoffSummaryBudget = IndependentRequestBudget.extend({maxRequests:z.number().int().min(1).max(1_000_000_000)});
export const HandoffSettings = z.object({
  confirmBeforeSend:z.boolean(), summaryModel:IndependentSelection.nullable().optional(), summaryBudget:HandoffSummaryBudget.optional(),
}).strict();
export type HandoffSettings = z.infer<typeof HandoffSettings>;
export const HandoffSummaryUsage = z.object({
  count:z.number().int().nonnegative(),reserved:z.number().int().nonnegative(),pending:z.number().int().nonnegative(),
}).strict();
export type HandoffSummaryUsage = z.infer<typeof HandoffSummaryUsage>;
export const HandoffProbeAnswers = z.object({answers:z.array(z.string()).min(5).max(8)}).strict();
export const IndependentRequestAttempt = z.object({
  purpose: z.literal('handoff_summary').optional(),
  kind: z.enum(['model', 'counter']), requestHash: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export type IndependentRequestAttempt = z.infer<typeof IndependentRequestAttempt>;
export const IndependentRequestFailure = z.enum(['request', 'network', 'cancelled', 'timed_out', 'limit', 'context',
  'protocol', 'authentication', 'quota', 'upstream', 'interrupted']);
export type IndependentRequestFailure = z.infer<typeof IndependentRequestFailure>;
/**
 * protocol 失败的固定分类（2026-11-09，ISSUE-0054）：只说明哪一类严格校验没通过，不含上游正文、字段值或工具参数。
 * shape：结构不是预期的对象 / 字符串 / 数组；error_payload：上游在成功响应或事件里带了 error；
 * unknown_item：未知的输出项 / 内容块 / 事件类型；tool_arguments：工具参数不是合法 JSON 或不符合规范；
 * reasoning_missing：带工具调用时 reasoning 缺少 encrypted_content 或 signature；status_mismatch：终态事件和状态不一致；
 * event_order：流式事件顺序或索引不合法；duplicate_result：同一请求收到第二个结果；no_result：流结束仍没有终态；
 * invalid_json：正文不是合法 JSON；transport：内容编码、类型或长度不符；message_invalid：组装后的助手消息不符合协议。
 */
export const IndependentProtocolDetail = z.enum(['shape', 'error_payload', 'unknown_item', 'tool_arguments', 'reasoning_missing',
  'status_mismatch', 'event_order', 'duplicate_result', 'no_result', 'invalid_json', 'transport', 'message_invalid']);
export type IndependentProtocolDetail = z.infer<typeof IndependentProtocolDetail>;
/** network 失败的固定细分（ISSUE-0058），只说明本地地址规则的结论，不含解析结果或上游内容。fake_ip_proxy：域名解析到本机代理的 fake-ip 网段且开关未打开。 */
export const IndependentNetworkDetail = z.enum(['fake_ip_proxy']);
export type IndependentNetworkDetail = z.infer<typeof IndependentNetworkDetail>;
export const IndependentRequestSettlement = z.object({
  outcome: z.enum(['succeeded', 'failed', 'interrupted']), failure: IndependentRequestFailure.nullable(),
  usage: IndependentUsage.nullable(), countedInputTokens: z.number().int().min(0).max(1_000_000_000_000).nullable(),
  /** 只在 failure 为 protocol 时可选出现；旧记录没有 */
  protocolDetail: IndependentProtocolDetail.optional(),
  /** 只在 failure 为 network 时可选出现；旧记录没有 */
  networkDetail: IndependentNetworkDetail.optional(),
}).strict().refine((v) => v.outcome === 'succeeded' ? v.failure === null : v.failure !== null && v.usage === null && v.countedInputTokens === null,
  '失败或中断请求不能伪造用量').refine((v) => v.protocolDetail === undefined || v.failure === 'protocol', '协议细分只对应 protocol 失败')
  .refine((v) => v.networkDetail === undefined || v.failure === 'network', '网络细分只对应 network 失败');
export type IndependentRequestSettlement = z.infer<typeof IndependentRequestSettlement>;
export const IndependentRequestRecord = z.object({
  id: Id, taskId: Id, ordinal: z.number().int().min(1).max(1000), binding: IndependentModelBinding,
  attempt: IndependentRequestAttempt, status: z.enum(['reserved', 'succeeded', 'failed', 'interrupted']),
  settlement: IndependentRequestSettlement.nullable(), reservedMicros: IndependentMoneyMicros.nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/).nullable(), createdAt: Ts, updatedAt: Ts,
}).strict();
export const HandoffSummaryRequest = IndependentRequestRecord.extend({ordinal:z.number().int().positive()});
export type IndependentRequestRecord = z.infer<typeof IndependentRequestRecord>;
export const IndependentRequestBudgetSnapshot = z.object({
  binding: IndependentModelBinding, policy: IndependentRequestBudget,
  attemptedRequests: z.number().int().min(0).max(1000), pendingRequests: z.number().int().min(0).max(1000),
  remainingRequests: z.number().int().min(0).max(1000), reservedMicros: IndependentMoneyMicros.nullable(),
  remainingMicros: IndependentMoneyMicros.nullable(),
  // 目前不接供应商账单；usage 与人工预留均不能冒充实际金额。
  actualCostMicros: z.null(),
  revision: Revision.optional(),
}).strict();
export type IndependentRequestBudgetSnapshot = z.infer<typeof IndependentRequestBudgetSnapshot>;
/** 可信宿主必须同步落盘后才允许 POST；不能在回调里另发模型请求。 */
export interface IndependentRequestAccounting {
  reserve(binding: IndependentModelBinding, attempt: IndependentRequestAttempt): string;
  settle(id: string, result: IndependentRequestSettlement): void;
}
/** 内部模型传输参数；不猜测档位或将一种协议的预算转换成另一种。 */
export const IndependentGenerationOptions = z.object({
  effort: z.string().min(1).max(100).optional(), stream: z.boolean().optional(),
  thinking: z.object({ mode: z.enum(['enabled', 'disabled', 'adaptive']), budgetTokens: z.number().int().min(1024).max(10_000_000).optional() }).strict().optional(),
  chatTokenLimitField: z.enum(['max_completion_tokens', 'max_tokens']).optional(),
}).strict();
export type IndependentGenerationOptions = z.infer<typeof IndependentGenerationOptions>;
/** 正式独立任务的显式配置；不接受凭据、路径或工具执行策略。 */
export const IndependentFileToolVersion = z.enum(['combined_v1', 'separate_v2']);
export type IndependentFileToolVersion = z.infer<typeof IndependentFileToolVersion>;
export const IndependentTaskOptions = z.object({
  selection: IndependentSelection, generation: IndependentGenerationOptions, context: IndependentContextPolicy,
  limits: IndependentRunLimits, requestBudget: IndependentRequestBudget,
  /** 新任务由宿主持久化版本；历史配置缺省时保留原合并工具，执行后不可切换。 */
  fileToolVersion: IndependentFileToolVersion.optional(),
}).strict();
export type IndependentTaskOptions = z.infer<typeof IndependentTaskOptions>;
export const IndependentTaskReference = IndependentSelection.extend({ revision: Revision }).strict();
export type IndependentTaskReference = z.infer<typeof IndependentTaskReference>;
export const PutIndependentTaskBody = z.object({ expectedRevision: Revision, options: IndependentTaskOptions }).strict();
export type PutIndependentTaskBody = z.infer<typeof PutIndependentTaskBody>;
export const IndependentRecoveryBody = z.object({ expectedRevision: Revision, acknowledged: z.literal(true) }).strict();
export type IndependentRecoveryBody = z.infer<typeof IndependentRecoveryBody>;
export const IndependentTaskState = z.object({
  revision: Revision, options: IndependentTaskOptions, binding: IndependentModelBinding,
  budget: IndependentRequestBudgetSnapshot, recoveryRequired: z.boolean(),
  lastTurn: IndependentTurnRecord.nullable(), context: IndependentContextReport.nullable(),
  requests: z.array(IndependentRequestRecord).max(1000), tools: z.array(IndependentToolRecord).max(200),
  checkpoint: IndependentContextCheckpoint.nullable().optional(),
}).strict();
export type IndependentTaskState = z.infer<typeof IndependentTaskState>;
export const IndependentHistoryQuery = z.object({ after: z.coerce.number().int().nonnegative().default(0), limit: z.coerce.number().int().min(1).max(100).default(20) });
export const IndependentCheckpointBody = z.object({ throughSeq: z.number().int().positive(), expectedTailHash: z.string().regex(/^[a-f0-9]{64}$/), summary: z.string().trim().min(1).max(100_000) }).strict();
export type IndependentCheckpointBody = z.infer<typeof IndependentCheckpointBody>;
export const IndependentRebindConfirmation = z.object({ previousBinding: IndependentModelBinding, tailHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export type IndependentRebindConfirmation = z.infer<typeof IndependentRebindConfirmation>;
export const IndependentModelToolDefinition = z.object({
  name: IndependentToolCall.shape.name, description: z.string().min(1).max(4000),
  parameters: IndependentToolArguments.refine((v) => v.type === 'object', '工具参数 schema 必须为 object'),
}).strict();
export type IndependentModelToolDefinition = z.infer<typeof IndependentModelToolDefinition>;
export const IndependentModelRequest = z.object({
  binding: IndependentModelBinding, systemPrompt: IndependentText, checkpoint: IndependentContextCheckpoint.nullable(),
  messages: z.array(IndependentConversationMessage).min(1).max(2000), maxOutputTokens: z.number().int().positive().max(10_000_000),
  tools: z.array(IndependentModelToolDefinition).max(64).optional(), generation: IndependentGenerationOptions.optional(),
}).strict();
export type IndependentModelRequest = z.infer<typeof IndependentModelRequest>;
/** 附件解析由宿主按任务归属提供，传输层不接受路径或远程图片 URL。 */
const boundedBase64 = (max: number) => z.string().max(max).refine((s) => s.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(s), '需要有效的 base64 编码');
export const IndependentModelAttachment = z.object({
  attachmentId: Id, name: z.string().max(255), kind: z.enum(['image', 'text']), mime: z.string().max(100),
  base64: boundedBase64(28 * 1024 * 1024),
}).strict();
export type IndependentModelAttachment = z.infer<typeof IndependentModelAttachment>;
/** 附件句柄宿主的私有消息，不用于 REST 或公开事件。 */
export const IndependentAttachmentHostRequest = z.object({
  dataDirectory: z.string().min(1).max(1000), taskId: Id, attachmentId: Id,
  sha256: z.string().regex(/^[a-f0-9]{64}$/), size: z.number().int().min(0).max(20 * 1024 * 1024),
  maxBytes: z.number().int().min(1).max(20 * 1024 * 1024),
}).strict();
export type IndependentAttachmentHostRequest = z.infer<typeof IndependentAttachmentHostRequest>;
export const IndependentAttachmentHostReply = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), data: boundedBase64(28 * 1024 * 1024), hash: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  z.object({ ok: z.literal(false), reason: z.enum(['forbidden','not_found','busy','conflict','too_large','io_error']) }).strict(),
]);
export type IndependentAttachmentHostReply = z.infer<typeof IndependentAttachmentHostReply>;
export const AttachmentSnapshot = z.object({ info: AttachmentInfo, sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export type AttachmentSnapshot = z.infer<typeof AttachmentSnapshot>;
export const IndependentModelDelta = z.object({ type: z.enum(['text_delta', 'thinking_delta']), text: z.string().max(1024 * 1024) }).strict();
export type IndependentModelDelta = z.infer<typeof IndependentModelDelta>;
export interface IndependentModelDriverConfig {
  tools?: IndependentModelToolDefinition[]; generation?: IndependentGenerationOptions;
  context?: IndependentContextPolicy;
  accounting?: IndependentRequestAccounting;
  /** 同步交给可信宿主持久化；失败时不能继续生成，不作为公开内容事件。 */
  onContext?: (binding: IndependentModelBinding, report: IndependentContextReport) => void;
  loadAttachment?: (taskId: string, attachmentId: string, signal: AbortSignal) => Promise<IndependentModelAttachment>;
  onDelta?: (binding: IndependentModelBinding, delta: IndependentModelDelta) => void;
  timeoutMs?: number;
}
/** 仅供 Gateway 内部传输 / 工具适配器使用；没有凭据和网络默认值。 */
export interface IndependentModelDriver {
  checkBinding(binding: IndependentModelBinding): void | Promise<void>;
  complete(request: IndependentModelRequest, signal: AbortSignal): Promise<IndependentAssistantMessage>;
  /** 实际网络 driver 用于取消后等待资源收尾；旧 driver 可不提供。 */
  waitForIdle?(binding: IndependentModelBinding): Promise<void>;
}
/** 可信宿主只在助手消息已持久化后发布完整结果。 */
export interface IndependentTurnObserver {
  assistant(turn: IndependentTurnRecord, reply: IndependentAssistantMessage): void;
}
export interface IndependentToolDriver {
  /** 收到取消后实际关闭工具资源再 settle；循环等待该 promise，不将信号当作收尾。 */
  execute(call: IndependentToolCall, identity: { taskId: string; sessionId: string; turnId: string }, signal: AbortSignal): Promise<IndependentToolMessage>;
}

// ---------- 独立 Agent：项目文本工具与修改凭据 ----------
export const IndependentRelativePath = z.string().min(1).max(1000).refine((s) => {
  if (s.startsWith('/') || /[\\:\x00-\x1f\x7f]/.test(s)) return false;
  return s.split('/').every((part) => part.length > 0 && part !== '.' && part !== '..' && part.length <= 200
    && !/[. ]$/.test(part) && !/[<>"|?*]/.test(part)
    && !/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part));
}, '需要工作区内使用正斜杠的相对路径');
export type IndependentRelativePath = z.infer<typeof IndependentRelativePath>;
export const IndependentFileWriteSpec = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('create'), path: IndependentRelativePath, content: z.string().max(512 * 1024), createParents: z.boolean() }).strict(),
  z.object({ kind: z.literal('replace'), path: IndependentRelativePath, expectedHash: z.string().regex(/^[a-f0-9]{64}$/),
    oldText: z.string().min(1).max(512 * 1024), newText: z.string().max(512 * 1024) }).strict(),
]);
export type IndependentFileWriteSpec = z.infer<typeof IndependentFileWriteSpec>;
/** 分开的模型工具不让模型提供操作判别字段；校验后由宿主映射到原有写入规格。 */
export const IndependentCreateFileArguments = IndependentFileWriteSpec.options[0].omit({ kind: true });
export type IndependentCreateFileArguments = z.infer<typeof IndependentCreateFileArguments>;
export const IndependentReplaceTextArguments = IndependentFileWriteSpec.options[1].omit({ kind: true });
export type IndependentReplaceTextArguments = z.infer<typeof IndependentReplaceTextArguments>;
export const IndependentFileWriteOutcome = z.object({
  status: z.enum(['written', 'conflict', 'cancelled', 'interrupted', 'failed']), path: IndependentRelativePath,
  beforeHash: z.string().regex(/^[a-f0-9]{64}$/).nullable(), afterHash: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  receiptId: Id.nullable(), durationMs: z.number().nonnegative(), message: z.string().max(300),
}).strict();
export type IndependentFileWriteOutcome = z.infer<typeof IndependentFileWriteOutcome>;
export const IndependentFileReceipt = z.object({
  id: Id, toolId: Id, taskId: Id, sessionId: Id, path: IndependentRelativePath,
  workspaceHash: z.string().regex(/^[a-f0-9]{64}$/), beforeHash: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  afterHash: z.string().regex(/^[a-f0-9]{64}$/), state: z.enum(['prepared', 'written', 'unknown']),
  createdAt: Ts, updatedAt: Ts,
}).strict();
export type IndependentFileReceipt = z.infer<typeof IndependentFileReceipt>;
/** 审批核对的私有正文，只通过受鉴权的按需读取交给界面，不进入事件或日志。 */
export const IndependentFileProposal = z.object({
  record: IndependentToolRecord, kind: z.enum(['create', 'replace']), path: IndependentRelativePath,
  beforeText: z.string().max(512 * 1024).nullable(), afterText: z.string().max(512 * 1024),
  beforeHash: z.string().regex(/^[a-f0-9]{64}$/).nullable(), afterHash: z.string().regex(/^[a-f0-9]{64}$/),
  workspaceHash: z.string().regex(/^[a-f0-9]{64}$/), rulesFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export type IndependentFileProposal = z.infer<typeof IndependentFileProposal>;
export const IndependentApprovalDetail = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('file'), proposal: IndependentFileProposal }).strict(),
  z.object({ kind: z.literal('command'), record: IndependentToolRecord, spec: IndependentCommandSpec,
    warning: z.string().max(1000) }).strict(),
]);
export type IndependentApprovalDetail = z.infer<typeof IndependentApprovalDetail>;
export const IndependentHistoryPage = z.object({ items: z.array(IndependentConversationEntry).max(100), nextCursor: z.number().int().nullable() });
export type IndependentHistoryPage = z.infer<typeof IndependentHistoryPage>;
export const IndependentFileReadSpec = z.object({ path: IndependentRelativePath,
  startLine: z.number().int().min(1).max(1_000_000), maxLines: z.number().int().min(1).max(1000),
}).strict();
export type IndependentFileReadSpec = z.infer<typeof IndependentFileReadSpec>;
export const IndependentFileReadResult = z.object({ path: IndependentRelativePath,
  sha256: z.string().regex(/^[a-f0-9]{64}$/), fileId: z.string().min(1).max(100), size: z.number().int().nonnegative(),
  text: z.string().max(64 * 1024), startLine: z.number().int().positive(), endLine: z.number().int().nonnegative(),
  totalLines: z.number().int().nonnegative(), truncated: z.boolean(), bom: z.boolean(),
  lineEnding: z.enum(['lf', 'crlf', 'cr', 'mixed', 'none']),
}).strict();
export type IndependentFileReadResult = z.infer<typeof IndependentFileReadResult>;
export const IndependentFileListSpec = z.object({ directory: IndependentRelativePath.nullable(), query: z.string().max(200),
  maxEntries: z.number().int().min(1).max(2000),
}).strict();
export type IndependentFileListSpec = z.infer<typeof IndependentFileListSpec>;
export const IndependentFileListResult = z.object({ paths: z.array(IndependentRelativePath).max(2000),
  skipped: z.number().int().nonnegative(), truncated: z.boolean(),
}).strict();
export type IndependentFileListResult = z.infer<typeof IndependentFileListResult>;
export const IndependentFileSearchSpec = z.object({ directory: IndependentRelativePath.nullable(), query: z.string().min(1).max(2000),
  caseSensitive: z.boolean(), maxMatches: z.number().int().min(1).max(200),
}).strict();
export type IndependentFileSearchSpec = z.infer<typeof IndependentFileSearchSpec>;
export const IndependentFileSearchResult = z.object({ matches: z.array(z.object({ path: IndependentRelativePath,
  line: z.number().int().positive(), text: z.string().max(1000), textTruncated: z.boolean(),
}).strict()).max(200), scannedFiles: z.number().int().nonnegative(), scannedBytes: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(), truncated: z.boolean(),
}).strict();
export type IndependentFileSearchResult = z.infer<typeof IndependentFileSearchResult>;
export const IndependentProjectRules = z.object({ files: z.array(z.object({ path: IndependentRelativePath, sha256: z.string().regex(/^[a-f0-9]{64}$/),
  text: z.string().max(256 * 1024),
}).strict()).max(33), fingerprint: z.string().regex(/^[a-f0-9]{64}$/), complete: z.boolean(), notices: z.array(z.string().max(300)).max(33),
}).strict();
export type IndependentProjectRules = z.infer<typeof IndependentProjectRules>;
export const IndependentProjectRulesSpec = z.object({ target: IndependentRelativePath.nullable() }).strict();
export const IndependentFileApprovalDecision = z.object({ approved: z.boolean(), reason: z.string().max(2000) }).strict();
export type IndependentFileApprovalDecision = z.infer<typeof IndependentFileApprovalDecision>;
/** 固定宿主 IPC，不进入公开事件；base64 只为可靠传输，不代表加密。 */
export const IndependentFileFailureReason = z.enum(['forbidden', 'not_found', 'busy', 'conflict', 'too_large', 'binary', 'io_error', 'cancelled', 'interrupted']);
export type IndependentFileFailureReason = z.infer<typeof IndependentFileFailureReason>;
const FileHostFailure = z.object({ ok: z.literal(false), reason: IndependentFileFailureReason }).strict();
export const IndependentFileHostReadReply = z.union([FileHostFailure, z.object({ ok: z.literal(true),
  data: z.string().max(1024 * 1024).regex(/^[A-Za-z0-9+/]*={0,2}$/), hash: z.string().regex(/^[a-f0-9]{64}$/), fileId: z.string().regex(/^[a-f0-9]{8}-[a-f0-9]{16}$/),
}).strict()]);
export const IndependentFileHostWriteReply = z.union([FileHostFailure, z.object({ ok: z.literal(true), hash: z.string().regex(/^[a-f0-9]{64}$/) }).strict()]);
export const IndependentFileHostSearchReply = z.union([FileHostFailure, z.object({ ok: z.literal(true), found: z.object({
  Matches: z.array(z.object({ Path: IndependentRelativePath, TextBase64: z.string().max(8000), Line: z.number().int().positive(), TextTruncated: z.boolean() }).strict()).max(200),
  ScannedFiles: z.number().int().nonnegative().max(2000), ScannedBytes: z.number().int().nonnegative().max(16 * 1024 * 1024), Skipped: z.number().int().nonnegative(), Truncated: z.boolean(),
}).strict() }).strict()]);
export const IndependentFileHostRulesReply = z.union([FileHostFailure, z.object({ ok: z.literal(true), items: z.array(z.union([
  FileHostFailure.extend({ path: IndependentRelativePath }),
  z.object({ path: IndependentRelativePath, ok: z.literal(true), data: z.string().max(512 * 1024).regex(/^[A-Za-z0-9+/]*={0,2}$/),
    hash: z.string().regex(/^[a-f0-9]{64}$/), fileId: z.string().regex(/^[a-f0-9]{8}-[a-f0-9]{16}$/) }).strict(),
])).max(33) }).strict()]);
/** 修改前的规则与原文共用一次受控宿主；两部分仍分别按原合同校验。 */
export const IndependentFileHostSnapshotReply = z.union([FileHostFailure, z.object({ ok: z.literal(true),
  rules: IndependentFileHostRulesReply, original: IndependentFileHostReadReply,
}).strict()]);
