# 第一阶段开发计划：本机浏览器版

> 2026-11-06 · 依据 `docs/design/design.md` v0.4、`docs/design/ui-design.md`、`docs/prototype/`
> 2026-11-08 用户澄清认证归属：第三方 Agent 沿用自身配置；AI Console 独立 Agent 使用工作台自定义 API 与模型。最新规则见 9.15～9.32，覆盖第 6 节及 9.11 中代登录、API 账号替换的旧要求；架构 v0.4.22、界面 v0.3.12。正式独立任务、策略预算和审批 / 恢复网页已接入本机夹具验证；智谱真实文本、创建审批、流式替换、Flash 图片 / 换模型续接及 HTTP 取消 / 重启恢复通过，一次供应商目录预览结构失败、原配置保留；已有模型的真实匿名公共目录精确匹配与上下文 1000000（catalog）识别已通过，旧工具失败原因仍调查（ISSUE-0042），两份旧工作台密钥已按用户授权清理，目录与历史保留（ISSUE-0028 fixed），部分真实场景仍未完成（ISSUE-0029）。9.27 补充 DeepSeek Harness 框架参考，尚未接入其运行包；9.28 实现文件工具拆分与历史兼容，9.29 修正同配置重新应用的续传身份。各历史小节的“未接入”表示当次进度，以最新验收为准。
> 2026-11-08 重新规划（用户要求：原型和设计改动较多，1.1 不动，从 1.2 起按现在的进度重新排）：1.2 判定为已通过，遗留项并入新的 1.3；原型 2026-11-07 的改动（轻量化、上下文与 token 统计、“详细”面板、新建任务起始页、对话导航条、统一的模型选择器、附件与图片）拆成新的 1.3、1.4；原来的 1.3～1.5 顺延为 1.5～1.7。进度盘点见第 7 节，原因见 devlog 2026-11-08。
> 范围：在本机浏览器里使用的完整工作台。桌面软件（Tauri）、手机应用、外网访问放到后续阶段，但从第一行代码开始就按“多端共用同一套接口”来写，以后接入不需要返工。

## 1. 阶段划分

| 步 | 状态 | 内容 | 对应设计 | 完成标准 |
|---|---|---|---|---|
| 1.1 骨架 | 已完成 | 工程结构、共享协议包、Gateway（HTTP + WebSocket、令牌鉴权、事件库）、假 Agent、网页外壳（侧栏、对话、右侧面板）、双击启动脚本 | 2、3、10、13、14、15、16.4 | 双击启动后浏览器自动打开；和假 Agent 完成一次带工具调用和审批的对话；刷新页面、断网重连后对话完整恢复 |
| 1.2 接入真实 Agent | 已通过，遗留项并入 1.3 | ACP 客户端；Claude Code、Codex、CodeBuddy 适配器；能力探测；Agent 管理页；账号配置；会话内换模型和思考强度；启用开关；草稿与注释；回复按轮显示 | 6、7.4（H0/H1） | 三个 Agent 都能在网页里登录、选模型、完成对话、换模型不丢上下文（验收见 `docs/acceptance/step-1.2.md`，未验证项见第 7.2 节） |
| 1.3 稳定、补验与输入框 | 已通过（2026-11-12），ISSUE-0015 根因转为观察项 | 稳定性、统一选择器、附件、第三方配置边界、独立多服务模型与任务闭环；三家真实识图与换模型、独立 Agent 真实对话与工具审批、沙盒首次启动均已真实验证，见 9.38 与 step-1.3 结论 | design 6.4、15.2、17；ui 5.5、6.1、6.5、6.16 | 见 8.1、9.15～9.30 及 step-1.3 最新记录 |
| 1.4 界面改版与用量 | 已完成（2026-11-13，第 10.16 节；原生拖入补充验收见 ISSUE-0070） | 轻量化样式；新建任务起始页；右侧“详细”（环境、计划、上下文、会话 token 用量、连接、输出）；上下文圆环；每轮用量；对话导航条；账号额度和上下文明细的调研 | design 15.1、15.5；ui 6.11～6.15 | 第 10.15 节五项通过；详细证据见 step-1.4 |
| 1.5 任务与工作区 | 已完成（2026-11-15，按批准范围）；真实补验缺口见 11.15 与 step-1.5 | git worktree；非 git 项目的影子快照；改动（diff）面板；合并 / 丢弃 / 回滚；权限规则和“总是允许”；演示 / 独立隔离任务开放“工作区内自动 / 全自动”（第三方延期）；看板；“详细 → 输出”改为工作副本的改动 | 8、9、13 | 在 git 项目和非 git 项目各完成一个改代码的任务，并分别合并和回滚 |
| 1.6 上下文与交接 | 已完成；第 12.13 节六项通过，真实分轮续做及原生切回见 12.14 | 任务账本、`.aic/TASK.md`、自动交接 H2–H4、覆盖校验、`aic_history` 工具、交接分隔条；换 Agent 发送消息时才交接；换账号已由 9.15 与 9.29 覆盖 | 7；ui 6.5、6.8 | 同一任务从 Claude Code 交接到 Codex，全程不弹窗，交接后继续完成且不重复已做的改动；选了别的 Agent 但没发消息时不交接、可以撤销 |
| 1.7 局域网浏览器 | 已完成（2026-11-29 手机真机与 Windows UAC 验收通过，[ISSUE-0149](../issues/ISSUE-0149-lan-phone-acceptance.md) 关闭，见 [step-1.7](../acceptance/step-1.7.md#2026-11-29-阶段-7手机真机验收通过第-17-步结项)） | 局域网开关、防火墙规则、配对码、设备管理；网页手机端适配（2026-11-19 补充） | 16、15.3；ui 8 | 在手机浏览器上配对后完成一次审批；已有页面在手机浏览器上可用 |
| 1.8 Antigravity 与 ZCode、Codex 更新支持及测试 | 已完成（2026-11-26，结论见第 14.5 节与 [step-1.8](../acceptance/step-1.8.md)） | 新增 Google Antigravity 官方 `agy acp` 适配器；通过受控 `zcode-acp-server` 接入新版 ZCode；升级 `codex-acp` 适配新版 Codex 并复核配置兼容；补齐离线契约测试、真实冒烟与跨 Agent 交接测试 | design 6、7.4、9；ui 5.5、6.1、6.5 | Antigravity、新版 ZCode、新版 Codex 均能在网页里检测、选模型、带审批完成对话，并互相完成一次自动交接 |

编号对照（2026-11-08 之前的记录里写的步号）：原 1.3 → 1.5，原 1.4 → 1.6，原 1.5 → 1.7。旧的验收记录、devlog、问题单不改写；仍未关闭的问题单在时间线里追加新目标。

后续阶段（不在本计划内）：监控和调用统计（用 1.4 的用量数据）、自动化、快速判断、能力中心（MCP / Skill，“详细 → 连接”的完整列表在这里）、侧聊、资产和三维预览、媒体生成、桌面软件、手机应用、外网中转。ZCode 桥接（ISSUE-0020）已于 2026-11-26 提入本计划第 1.8 步；第二阶段的取舍、安全前提与分步计划见 [phase-2.md](phase-2.md)（配套调研见 [../research/openmausbot-openmanus.md](../research/openmausbot-openmanus.md)）。

排序理由：1.3 先把已有功能修稳、验实，界面和用量统计是用户最近反复确认的需求，所以 1.3、1.4 排在工作区之前；“输出”一节和改动面板依赖工作副本，交接依赖任务账本和工作副本的 diff，所以工作区在交接前面。

## 2. 接口规则（所有阶段都必须遵守）

这些规则保证以后加桌面软件、手机应用、外网访问时，Gateway 和网页不用改。

1. 客户端只通过一套接口访问 Gateway：REST `/api/v1/*` 加一条 WebSocket `/api/v1/ws`。网页界面也是这套接口的普通客户端，没有任何“只有本机网页能用”的捷径。
2. 接口带版本号。`GET /api/v1/hello` 返回服务端版本、协议版本、功能开关和本机信息。客户端连上后先调用它，按功能开关决定显示哪些功能。
3. 所有类型定义只写在 `packages/protocol` 一处，Gateway 和网页都从这里引用。请求和事件在边界上用 zod 校验，不信任客户端传来的任何数据。
4. 鉴权从第一天就有：每个请求都必须带令牌，本机也不例外。同时校验 Host 和 Origin 头，不开 CORS。令牌按设备发放，设备列表里可以吊销（16.3、16.4）。
5. 实时数据只走事件：每个事件都有全局递增的 `seq`。客户端重连时带上 `lastSeq`，服务端补发缺失的事件。客户端发出的每条指令都带 `id`，服务端用 `ack` 回应，重复的 `id` 不会重复执行。事件类型只增不改：客户端必须忽略不认识的事件类型（WebSocket 推送和 `GET /tasks/:id/events` 历史分页都一样，逐条解析、跳过不认识的，不能让整页失败；分页按原始条数和 `seq` 翻页）。
6. 客户端不接触本机路径和进程：选文件夹走 `GET /fs/browse`，读文件走 `GET /tasks/:id/files/*`，大文件用 HTTP Range。客户端代码里不出现 Windows 路径拼接。
7. 和运行环境相关的能力（通知、选文件夹、在 IDE 中打开、打开外部链接、复制到剪贴板、安全存储）都封装在网页的 `Platform` 接口里。现在只实现浏览器版本，以后桌面软件和手机应用各自提供一份实现。
8. 统一错误格式：`{ code, message, hint, actions[] }`。`message` 写给用户看，`actions` 是界面可以直接渲染的按钮，例如“重新登录”。
9. ID 一律是不透明字符串，时间一律是毫秒时间戳，文本一律 UTF-8。分页用游标，不用页码。
10. 不在接口里假设网络位置：客户端只认一个基础地址。以后通过局域网或外网中转访问时，只是换了这个地址。

## 3. 技术选择（已核对版本，2026-11-06）

| 部分 | 选择 | 说明 |
|---|---|---|
| 工程管理 | npm workspaces | 本机没有 pnpm；npm 11 的 workspaces 够用，不需要另外安装 |
| 语言 | TypeScript 5.9.3 | 不用刚发布的 7.0，等生态跟上再说 |
| Gateway | Node 24 + Hono 4 + `@hono/node-server` + `ws` | — |
| 存储 | Node 内置的 `node:sqlite` | 不需要编译原生模块，Windows 上没有安装问题。目前还是实验特性，用一层薄封装隔离，必要时可以换成 better-sqlite3 |
| ACP | `@agentclientprotocol/sdk` 2.4.0；`claude-agent-acp` 0.100.0；`codex-acp` 2.5.0 | 锁定版本 |
| 网页 | React 19 + Vite + TypeScript；样式沿用原型的设计令牌 | 原型的视觉和交互是验收依据 |
| 测试 | Vitest；接口契约测试用假 Agent | — |
| 启动 | `启动 AI Console.bat`：检查依赖 → 启动 Gateway → 打开浏览器 | 用户不需要敲命令 |

## 4. 工程结构

```
AI_Console/
├─ packages/
│  ├─ protocol/   共享类型、zod 模式、事件定义、错误码
│  ├─ gateway/    本地服务：API、事件库、会话、Agent 适配器
│  └─ adapters/   （1.2 起）各 Agent 适配器；1.1 先放 fake
├─ apps/
│  └─ web/        网页界面（Vite + React）
├─ docs/        设计、调研、计划、原型、验收、开发笔记、问题收纳（规则见 .agent/records.md）
└─ 启动 AI Console.bat
```

## 5. 每一步怎么做、怎么验收

- 先写协议（`packages/protocol`），再并行写 Gateway 和网页。两边只靠协议对接。
- 每一步结束都做三件事：自动测试全部通过；在浏览器里按完成标准实际点一遍；独立审查（找 bug、找接口规则违例、找安全问题）。
- 数据库结构从 1.1 起就用版本号迁移，后面加表不需要删库。
- 代码进 git，在分支上提交，用户确认后快进合并到 main 并推送到 GitHub（规则见 `.agent/commit-convention.md`）。

## 6. 1.2 实现规格

> 认证归属更正（2026-11-08）：本节保留 1.2 实施时的规格供追溯。6.3 的工作台代登录、6.4 的按第三方 Agent 注入工作台 API 账号，以及相应界面和补验要求，已被用户在 9.15 确认的新边界覆盖，不得继续按旧规格新增认证或开展 API 账号替换测试。未被覆盖的接口、安全和任务规则继续有效。

> 2026-11-08 注：1.2 已通过，本节保留为当时的规格。文中“第 1.3 步”“第 1.4 步”按新编号分别是 1.5、1.6（见第 1 节编号对照）；6.9 里没验证的项改在 1.3 完成（8.1）。
> 2026-11-06 · 依据：本文第 1.2 步与第 2 节；design.md 6、7.4、9；ISSUE-0001；三个 Agent 的本机实测（未调用 `session/prompt`，未验证项汇总在 6.9）。
> 实测环境：Windows 11、Node 24.14；claude-agent-acp 0.100.0（自带 claude.exe 2.1.316）、codex-acp 2.5.0（自带 codex 0.165.0）、CodeBuddy 引擎 2.115.0。

### 6.1 总体与约束

- 新建 `packages/adapters`（`@aic/adapters`），Gateway 依赖它。适配器接口从 `packages/gateway/src/agents/registry.ts` 移到 `packages/adapters/src/types.ts`；`registry.ts` 只保留 `AgentRegistry`，并重新导出这些类型，Gateway 里现有的引用路径不变。演示 Agent `fake.ts` 一并移入（第 4 节已约定），行为不变。
- 依赖精确锁定：`@agentclientprotocol/sdk` 2.4.0、`@agentclientprotocol/claude-agent-acp` 0.100.0、`@agentclientprotocol/codex-acp` 2.5.0。适配器的传递依赖里带着引擎（`@anthropic-ai/claude-agent-sdk` 与 `-win32-x64` 0.3.316，`@openai/codex` 与 `-win32-x64` ^0.165.0），在根 `package.json` 的 `overrides` 里钉成精确版本，并在验收记录里写下 lockfile 中的实际版本。
  - 安装时不得使用 `--omit=optional`，否则没有 win32 二进制。
  - codex-acp 自带一份嵌套的 SDK ~2.1.0，和我们的 2.4.0 并存，不处理。
  - 自带的 claude.exe 约 335MB，只在 `node_modules` 里，不进仓库。
- SDK 2.4.0 已删除 `ClientSideConnection`。客户端统一这样写：`acp.client({ name, version }).onRequest(...).onNotification(...).connect(acp.ndJsonStream(Writable.toWeb(stdin), Readable.toWeb(stdout)))`，得到长连接（`.agent / .closed / .close()`）。handler 收到的是 ctx，参数在 `ctx.params`。`session/resume`、`session/close`、`session/set_config_option` 等从 `@agentclientprotocol/sdk/unstable` 引入；`session/set_model` 不在 `methods` 常量里，用字符串调用。
- 本步任务的 cwd 直接是项目目录（工作副本在 1.3 才有）。真实 Agent 默认权限为“需审批”，并且只开放“只读”和“需审批”两档（6.3.4）。
- 注入 MCP：本步 `mcpServers` 一律传 `[]`（`aic_history` 在 1.4）。以后注入的服务名一律带 `aic-` 前缀，因为 Codex 会静默跳过与用户配置同名的服务（ISSUE-0001）。
- 凭据边界：Gateway 和适配器不读取、不复制任何 Agent 自己的凭据文件（`~/.claude`、`~/.codex/auth.json`、`~/.codebuddy`、`~/.workbuddy`）。登录状态只通过 Agent 自己的命令或 ACP 方法判断，并且只取“是否已登录 / 登录方式”这类字段。

### 6.2 `packages/adapters` 结构

```
packages/adapters/
├─ package.json
├─ src/
│  ├─ index.ts            createAdapters()、类型导出
│  ├─ types.ts            AgentAdapter / AgentConnection / AgentUpdate / AgentCaps（自 gateway 迁入并扩展）
│  ├─ fake.ts             演示 Agent（自 gateway 迁入）
│  ├─ verified.ts         已验证版本表
│  ├─ redact.ts           日志与错误文本脱敏
│  ├─ acp/
│  │  ├─ launch.ts        启动方式解析、spawn、进程树清理
│  │  ├─ connection.ts    AcpConnection：进程 + ACP 客户端 + 超时 + stderr
│  │  ├─ session.ts       AcpSession：实现 AgentConnection，三家共用
│  │  ├─ updates.ts       session/update → AgentUpdate
│  │  ├─ permissions.ts   request_permission 选项归一化
│  │  ├─ config.ts        configOptions 解析（按 category 找模型、思考强度、模式）
│  │  └─ errors.ts        ACP 错误 → ApiError（登录失效、额度、找不到会话）
│  ├─ claude/index.ts
│  ├─ codex/index.ts
│  └─ codebuddy/index.ts
└─ test/
   ├─ fixtures/fake-acp-agent.mjs   假 ACP Agent 进程（6.8）
   ├─ *.test.ts                     契约测试
   └─ real.smoke.test.ts            真实 Agent 冒烟（AIC_REAL_AGENTS=1 才运行）
```

在 1.1 的接口上只增不改：

- `SpawnOptions` 增加 `env`（Gateway 算好的账号环境变量，6.4）、`resume?: { agentSessionId }`、`signal?`。
- `AgentConnection` 增加：`caps`；`config()`，返回当前的模型、思考强度、模式及各自的可选项（`SessionConfigState`）；`onExit(cb)`，进程意外退出时回调；`resumed`，表示这次是恢复的还是新建的。
- `AgentUpdate` 增加 `usage { used, size, cost? }`、`mode { modeId }`、`config_options { state }`、`notice { level, text }`。
- `buildEnv(profile, secret: string | null)`：密钥由 Gateway 解密后传入，适配器不接触密钥存储。
- `DetectResult` 增加 `adapterVersion`、`engineVersion`、`engineSource`（`bundled` / `local` / `app`）、`verified`、`authMethods`（归一化后的登录方式，6.3）。

#### 6.2.1 AcpConnection（三家共用）

启动（`launch.ts`）：

- 一律用 Gateway 自己的 Node 运行 js 入口：`spawn(process.execPath, [入口 js, ...args], { shell: false, windowsHide: true, stdio: 'pipe', cwd, env })`。
  - Claude：`require.resolve('@agentclientprotocol/claude-agent-acp/dist/index.js')`。
  - Codex：`require.resolve('@agentclientprotocol/codex-acp/dist/index.js')`。
  - CodeBuddy：`%LOCALAPPDATA%\Programs\WorkBuddy\resources\app.asar.unpacked\cli\dist\codebuddy.js`，参数 `--acp`。
- 不启动 `.cmd` / `.bat`。Node 24 不经 shell 启动 `.cmd` 会报 EINVAL（CVE-2024-27980 的修复），而 `shell: true` 有命令注入风险。遇到 npm shim 时，解析出它最终执行的 js 入口或 exe 再启动。例如 `CLAUDE_CODE_EXECUTABLE` 只能指向 `claude.exe`，不能指向 `claude` / `claude.cmd`。
- 环境变量：以 `process.env` 为底，先删掉会串号的变量，再叠加 `SpawnOptions.env`。删除清单：`ANTHROPIC_*`、`CLAUDE_CODE_USE_*`、`CLAUDE_CONFIG_DIR`、`CLAUDE_CODE_EXECUTABLE`、`OPENAI_*`、`CODEX_*`、`CODEBUDDY_*`、`NO_BROWSER`、`SSH_CONNECTION` / `SSH_CLIENT` / `SSH_TTY`、`CLAUDE_CODE_REMOTE`、`APP_SERVER_LOGS`、`ACC_PRODUCT_CONFIG*`。这样用户在命令行里用 `claude-api` 之类工具设的全局变量不会混进来，`SSH_*` 也不会让 Claude 只剩 TUI 登录。
- 日志里只写入口、参数和环境变量的名字，不写值。

进程树清理：

- 进程树：Claude 是 node → claude.exe → MCP；Codex 是 node → node(codex.js) → codex.exe → MCP；CodeBuddy 是 node → MCP。实测结束顶层进程后子进程都退出了，但仍要兜底。
- `close()` 的顺序：支持 `session/close` 就先调用（-32002 视为成功）→ 关闭 stdin → 等 3 秒 → `child.kill()` → 再等 2 秒还在，就 `execFile('taskkill', ['/PID', pid, '/T', '/F'])`。
- Gateway 退出时（SIGINT、SIGTERM、`beforeExit`、未捕获异常），对所有存活的 Agent 进程同步执行 `taskkill /T /F`。
- 新表 `agent_processes(pid, created_at, agent, session_id)` 记录启动过的进程。Gateway 下次启动时，对仍然存在且创建时间一致的 pid 执行 `taskkill /T /F`，然后清表。创建时间用 `Get-CimInstance Win32_Process` 的 `CreationDate` 核对，防止 pid 被复用后误杀。

stderr：

- 按行读取，每行截断到 2000 字符，经 `redact.ts` 脱敏后写进 Gateway 日志，前缀 `[agent:<kind>:<sessionId>]`。内存里保留最后 200 行，供崩溃诊断用。stderr 不进事件库，也不发给客户端。
- 脱敏规则：本次启动注入的每个密钥原文；`sk-[A-Za-z0-9_-]{16,}`；`Bearer\s+\S+`；`(api[_-]?key|token|secret|password)\W*[:=]\s*\S+`。命中的一律替换为 `***`。事件里的 `error.message` 也走同一个函数。
- stdout 只应有 NDJSON。出现非 JSON 行时记一条警告（前 200 字符，脱敏后），跳过该行，不断开连接。

超时：

| 阶段 | 超时 | 超时后 |
|---|---|---|
| 进程启动到 `initialize` 返回 | 30 秒（实测 0.3–1.4 秒，留出首次启动的余量） | 结束进程树，报 `agent.start_timeout` |
| `session/new` | 60 秒（Codex 还要在后台拉起 10 多个全局 MCP） | 同上 |
| `session/resume` / `session/load` | 60 秒 | 同上，然后按“无法恢复”处理（6.5.4） |
| `set_config_option` / `set_mode` | 15 秒 | 报错，界面保留切换前的值 |
| `session/prompt` | 不设总超时 | 用户点 [停止] 时发 `session/cancel`；10 秒内没有返回就结束进程树 |

initialize：

- clientCapabilities 为 `{ fs: { readTextFile: false, writeTextFile: false }, terminal: false }`；Claude 额外加 `auth: { terminal: true }`，否则拿不到 authMethods。
- 三家都请求 `protocolVersion: 1`，不启用 ACP v2。

Agent 发来的请求和通知：

- 只处理 `session/request_permission`。`fs/*`、`terminal/*` 没有声明，收到就回 -32601；`elicitation/*` 本步也回 -32601，表单卡片放到后续。
- `onNotification('*')` 接住所有私有通知（`_auth/status_update`、`_codebuddy.ai/*` 等）。认识的交给适配器处理，不认识的只记类型名，不报错。

#### 6.2.2 session/update → 协议事件

| ACP `sessionUpdate` | AgentUpdate | 协议事件 | 规则 |
|---|---|---|---|
| `agent_message_chunk` | `message` | `message.delta` | 只取 `content.type == "text"`；图片、资源块写成“[图片]”“[附件：名称]”。有 `messageId` 就用；没有就由 AcpSession 为每段连续回复生成一个。遇到其他类型的更新或回合结束时补发 `message_done` → `message.done` |
| `agent_thought_chunk` | `thought` | `thought.delta` | 同上。收到第一条后把 `caps.thoughts` 置为 true，写回能力缓存 |
| `user_message_chunk` | — | — | 正常回合里丢弃（用户消息已由 Gateway 记录）；`session/load` 回放期间同样丢弃（6.5.4） |
| `tool_call` | `tool_start` | `tool.start` | `toolCallId` 加会话前缀作为 toolId，避免跨会话撞号。kind：read→read，edit / move→edit，delete→delete，search→search，execute→execute，fetch→fetch，think→think，其他（含 switch_mode、缺省）→other。target 取 `locations[0].path`，没有时依次取 `rawInput.command` / `file_path` / `path`，都没有为 null。如果 status 已经是 completed / failed，紧接着补一条 `tool_end` |
| `tool_call_update` | `tool_output` / `tool_end` | `tool.output` / `tool.end` | content 里的 text 块 → `tool.output`；diff 块 → `tool.output`，内容写“修改 <path>（+a −b）”，diff 正文留给 1.3 的 diff 面板；terminal 块不会出现（没有声明 terminal）。status completed → `ok=true`；failed → `ok=false`；如果这个工具的审批被拒绝过，带 `rejected: true`。toolCallId 没见过时，先补一条 `tool.start`（title 用 update 里的 title，没有就写“工具调用”）。只改 title 的 update 丢弃 |
| `plan` | `plan` | `plan.update` | `entries[].content / status` 直接对应，priority 丢弃 |
| `usage_update` | `usage` | `session.usage`（新增） | `{ used, size, cost? }`。7.4 换模型时据此判断新模型的窗口够不够 |
| `current_mode_update` | `mode` | `session.config`（新增可选字段 `agentMode`） | 同时检查模式漂移：Agent 的模式比当前权限级别映射到的模式更宽松时（例如退出计划模式时选了 bypass），立即用 `set_mode` 改回映射值，并发一条 `notice` |
| `config_option_update` | `config_options` | `session.config`（新增可选字段 `models`、`efforts`） | 用推送的全量 configOptions 覆盖 AcpSession 的配置状态。CodeBuddy 一次切换可能连发 2–3 条，100ms 内的合并成一条事件 |
| `available_commands_update` | — | — | 只把命令名存进能力缓存，本步界面不用 |
| `session_info_update` | — | — | 只用来识别 CodeBuddy 的回放边界（`_meta["codebuddy.ai/historyReplay"]` 的 start / end），其余丢弃 |
| 未知类型 | — | — | 不报错。日志记一条 debug（只记类型名），按类型计数存进能力缓存的 `unknownUpdates`，Agent 测试页能看到 |

回合结束时 stopReason 的映射：end_turn→end_turn，cancelled→cancelled，refusal→refusal；max_tokens 和 max_turn_requests 也映射为 end_turn，另发一条 `notice`：“回复达到长度上限，可以让它继续”。

#### 6.2.3 request_permission → 工作台审批

每个请求生成一张 `approval.requested` 卡片：

- title 用 `toolCall.title`；没有时按工具生成，例如“Claude Code 请求执行命令”。CodeBuddy 的请求里没有 title 和 kind，用 `_meta["codebuddy.ai/toolName"]` 生成。
- detail 是完整的命令或文件路径（来自 `rawInput`），cwd 是任务目录。
- 用户点击后，回传 Agent 给的原始 `optionId`。

选项 kind 的对应关系：

| Agent 给的 kind | 卡片 kind | 说明 |
|---|---|---|
| `allow_once` | `allow_once` | |
| `allow_always` | `allow_always` | 本步隐藏，见下 |
| `reject_once` | `reject_once` | |
| `reject_always` | `reject_always` | 本步隐藏 |
| `allow`（CodeBuddy 沙箱拦截时用的非标准值） | optionId 含 `session` 或 `always` → `allow_always`，否则 `allow_once` | 归一化后按上面的规则显示 |
| `reject`（同上） | `reject_once` | |
| 其他未知值 | 丢弃该选项并记警告 | 一个可选项都不剩时，自动选一个 reject 类选项（没有就回 `cancelled`），并发 `error` 事件说明 |

- 隐藏“总是”类选项有两个原因：本步还没有自己的规则引擎（ISSUE-0006）；Agent 自己的“总是允许”会写进它的配置文件（例如 Claude 的 `allow-with-updates` 会改 settings），违反 design 6.4“不修改用户的全局配置”。例外：没有任何 `allow_once` 时保留 allow_always。例如 Claude 退出计划模式时，只显示 allow_once 的 `exit-plan-default`，其余 `exit-plan-*` 都不显示。
- 如果 SDK 2.4.0 对非标准 kind 做 schema 校验并拒绝请求，就改用 `onRequest('*')` 宽松接收，再自己校验。假 Agent 的 `nonstandard-kinds` 场景（6.8）锁定这个行为。
- 权限级别层面的自动决定（两层同时生效，取更严格的一方，design 9.3）：
  - 只读：所有请求自动选 reject 类选项，不弹卡片，对话里记为 `tool.end rejected`。
  - 需审批：全部弹卡片。
- 超时沿用 1.1 的 30 分钟，到期回 `cancelled`，任务暂停。Agent 进程崩溃或 Gateway 退出时，未决审批一律 `expired`。
- 用户填写的拒绝理由（`note`）ACP 不支持回传，本步只存在审批记录里。

#### 6.2.4 能力探测与缓存

- 新表 `agent_caps(agent, profile_id, adapter_version, engine_version, caps_json, catalog_json, commands_json, probed_at)`，主键 `(agent, profile_id)`。
- `caps_json` 由 initialize 结果和 session/new 的返回推导：
  - `loadSession`、`resume / list / close / fork`：取自 `sessionCapabilities`。
  - `modelSwitch`：有 category 为 model 的 configOption → `configOption`；只有 `models` 字段 → `unstableSetModel`；都没有 → `none`。
  - `modes`、`prompt`、`mcp`：照抄。
  - `extensions`：私有前缀，例如 `_codebuddy.ai/*`。
  - `thoughts`：收到第一条思考后更新。
- `catalog_json` 是最近一次拿到的模型列表、思考强度列表和模式列表（6.3.2）。
- 缓存失效条件：adapter 或引擎版本变了；用户点了 [重新检测]；距上次探测超过 24 小时（design 6.6 的每日探测）。
- 每次真实的 `session/new` / `resume` 都顺带刷新缓存，不额外花钱。
- 已验证版本表（`verified.ts`）：claude-agent-acp 0.100.0 + claude 2.1.316；codex-acp 2.5.0 + codex 0.165.0；CodeBuddy 2.115.0。版本不在表里时照常使用，但 `verified=false`，卡片标黄“未验证版本”（design 6.3）。

### 6.3 三个适配器

#### 6.3.1 总表

| | Claude Code | Codex | CodeBuddy |
|---|---|---|---|
| 启动 | `node claude-agent-acp/dist/index.js` | `node codex-acp/dist/index.js` | `node <WorkBuddy>/…/cli/dist/codebuddy.js --acp` |
| 引擎 | 默认用适配器自带的 claude.exe（版本和适配器一起锁定、一起测过）。Agent 设置里可以改成“使用本机 Claude Code”：注入 `CLAUDE_CODE_EXECUTABLE=<npm 全局>\node_modules\@anthropic-ai\claude-code\bin\claude.exe`。两者读同一个配置目录，登录态共享 | 只用适配器自带的 codex 0.165，不设 `CODEX_PATH`。本机全局 0.120 读不了当前的 `~/.codex/config.toml`（ISSUE-0009）；两者共用 `CODEX_HOME`，登录态相同 | WorkBuddy 内置引擎。找不到时扫描 `%LOCALAPPDATA%\Programs` 下的同名目录（design 6.3），仍找不到就让用户点选安装目录 |
| detect：是否安装 | 适配器包能 resolve，并且引擎 exe 存在 | 适配器包能 resolve，并且自带的 `codex.js` 存在 | `codebuddy.js` 存在 |
| detect：版本 | adapter 读 `package.json`；引擎执行 `claude.exe --version` | adapter 读 `package.json`；引擎读 `@openai/codex/package.json` | 读 `cli/package.json` 的 `version` |
| detect：是否已登录 | `claude.exe auth status --json`，只解析 `loggedIn`、`authMethod`、`apiProvider`，其余字段丢弃，stdout 不写日志；运行时再以 `_auth/status_update` 的 `kind` 校正（`none` 表示未登录） | `node codex.js login status`，只用正则匹配 `^Logged in using (ChatGPT|an API key)`，不写日志；运行时以 session/new 是否返回 -32000 为准 | initialize 后调用扩展方法 `_codebuddy.ai/getUserInfo`，看有没有 `userInfo.userId`；结果只保留“已登录”这个布尔值，不存用户信息。这个检查要启动一次引擎，结果缓存 10 分钟，只在 Gateway 启动、[重新检测] 和登录完成时执行（ISSUE-0008） |
| 登录方式（来自 initialize） | `claude-ai-login`（订阅）、`console-login`（Console，按 API 计费），type 都是 terminal | `chat-gpt`、`api-key` | `iOA`、`external`（Google / GitHub）、`internal`（微信）、`selfhosted`（企业域名） |
| 模型 | configOption `model`（default / opus / fable / sonnet / haiku）；未登录时也能拿到 | configOption `model`；本机只有 1 项，来自用户自定义的 provider | configOption `model`（auto、glm-5.1 等）；`models.availableModels[]._meta` 带 supportsImages / supportsReasoning |
| 思考强度 | configOption `effort`，category `thought_level`；选项随模型变化 | configOption `reasoning_effort`，category `thought_level` | configOption `thought_level`；选项随模型变化，非法组合会报 -32603 |
| 其他配置项 | `ultracode`（model_config）、`agent`（人格）：本步不显示，保持默认 | `collaboration_mode`：本步不显示，保持 default | `sandbox`：本步不显示，保持 Agent 默认值 |
| 恢复 | `resume`（首选）、`load` | `resume`（首选）、`load` | 只用 `load`（sessionCapabilities 没有声明 resume / close / list） |
| 关闭 | `session/close` | `session/close` | 不支持，只能结束进程 |
| 每个进程的会话数 | 1（统一按每个任务会话一个进程） | 1 | 1（引擎内部只有一个 `sessionDeferred`，并发 session/new 可能冲突） |

#### 6.3.2 模型和思考强度（三家共用）

- 一律按 category 找配置项，不写死 id：category `model` 是模型，`thought_level` 是思考强度，`mode` 是模式。
- 列表来源的优先级：
  1. 当前会话最新的 configOptions（session/new、resume、每次 set 的返回、`config_option_update` 推送）。
  2. 能力缓存里的 `catalog_json`。
  3. 旧字段 `models.availableModels`。Codex 的旧字段是 `<model>[<effort>]` 组合 id，要拆开：方括号前是模型，方括号里是强度，去重后使用。
  4. 都没有：模型列表为空，界面只显示“Agent 默认模型”（`model = null`，不下发）；思考强度为 null，界面不提供调节。
- 没有会话时（新建任务的下拉框）从缓存取。缓存为空时：
  - Claude：自动做一次探测会话。session/new 不花钱、不需要登录，cwd 是 `.aic-data/probe/<随机>`，用完删除。
  - Codex、CodeBuddy：不自动探测。前者会拉起全部全局 MCP，后者需要登录，且登录态脆弱（ISSUE-0008）。只在用户点 [测试连接] 或 [重新检测]，以及第一次真实会话时探测；在那之前界面显示“首次使用后显示模型列表”。
- 思考强度的可选项随模型变化：每次切换模型后，以返回的 configOptions 为准重新渲染。如果原来选的强度不在新列表里，改用新的 `currentValue`，并发 `notice`：“新模型不支持 xx，已改为 yy”。
- 切换（H0，design 7.4）：
  - `caps.modelSwitch == 'configOption'` → `session/set_config_option { configId: <model 项的 id>, value }`。
  - `unstableSetModel` → `session/set_model`。
  - `none` → 走 H1：结束进程 → 带新参数重启 → resume / load → 重新下发配置。
  - 每次 set 返回全量 configOptions，直接覆盖会话状态，并发 `session.config`。
  - 非法值（-32602 / -32603）：保留原值，把 Agent 给的说明放进 `error.hint`。
- 恢复之后重新下发一遍任务保存的模型、思考强度和模式。实测 Codex 在没跑过回合的情况下 resume 后，配置会回到默认值。

#### 6.3.3 登录

总原则：用户在界面上点一个按钮完成登录，不出现命令行窗口。能用 ACP `authenticate` 就用；需要浏览器授权的，由 Gateway 在本机打开浏览器，同时把授权链接推给界面（`agent.login` 事件），界面显示“浏览器没有自动打开？点这里”。

| Agent | 方法 | 做法 | 已知限制 |
|---|---|---|---|
| Claude | `claude-ai-login` / `console-login`（terminal 类型，ACP `authenticate` 不支持） | Gateway 以隐藏子进程运行 authMethod 里声明的参数：`node <adapter>/dist/index.js --cli auth login --claudeai`（或 `--console`），注入账号的环境变量，不注入 `NO_BROWSER` / `SSH_*`。CLI 会打开浏览器走 OAuth，回调到 localhost。Gateway 从 stdout 里只提取 `https://claude.ai/`、`https://console.anthropic.com/`、`https://platform.claude.com/` 开头的链接推给界面，其余输出不记录。进程退出码为 0 后再跑一次 `auth status` 确认。最长等 10 分钟，界面有 [取消] | 是否会要求在终端里按回车或粘贴授权码，没有实测（ISSUE-0007）。如果需要粘贴，界面显示输入框，经 `POST …/login/:id/code` 写入子进程的 stdin。完全走不通时，引导用户添加“官方 API Key”账号 |
| Codex | `chat-gpt` | ACP `authenticate { methodId: 'chat-gpt' }`。适配器先检查现有的 ChatGPT 登录，有效就直接返回；否则用本机默认浏览器打开授权页，等完成通知后返回 | 浏览器开在 Gateway 所在的电脑上。手机或局域网场景要用 `chat-gpt-device-code`（需要客户端支持 URL elicitation），放到 1.5 |
| Codex | `api-key` | 不调用 `authenticate`，因为它会把密钥写进 `CODEX_HOME/auth.json`。改用账号配置（6.4）在启动时注入 | — |
| CodeBuddy | `external` / `internal` / `iOA` | ACP `authenticate { methodId }`。引擎会先发 `_codebuddy.ai/authUrl` 通知（转成 `agent.login` 事件推给界面），再打开系统浏览器，等用户登录完才返回。返回里的 `_meta["codebuddy.ai/userinfo"]` 只取“是否有 userId”，其余丢弃 | 对已登录的用户调用 `authenticate` 会先登出。所以只在 getUserInfo 确认未登录时才显示 [登录]；“换账号”要二次确认，文案写明“会同时退出 WorkBuddy 里的账号”（两者共用 `~/.codebuddy`）。另提供 [在 WorkBuddy 中登录]：由 Gateway 启动 WorkBuddy.exe，用户在 WorkBuddy 里登录后回来点 [重新检测] |
| CodeBuddy | `selfhosted` | 本步不提供：企业域名怎么传入，源码里没有确认 | 记在 ISSUE-0008 |

- 登录的生命周期：`POST /agents/:kind/login` 返回 `loginId` → 事件 `agent.login`（started → waiting_browser → succeeded / failed / cancelled，可能带 `authUrl`）→ 完成后重新 detect，并推送 `agent.status`。同一个 Agent 同时只允许一个登录流程，重复请求返回进行中的那个 `loginId`。
- 登出：本步不做（ACP 有 `logout` 能力，放到账号管理完善时再做）。

#### 6.3.4 权限级别 → Agent 模式

| 级别 | Claude | Codex | CodeBuddy | 本步是否开放 |
|---|---|---|---|---|
| 只读 | `plan` | `read-only` | `plan` | 开放；Gateway 另外自动拒绝所有权限请求（6.2.3） |
| 需审批（默认） | `default` | `read-only`（on-request：写文件和越出沙箱的命令都要申请，正好对应“修改、执行要审批”；`workspace-write` 下工作区内的修改不会询问，不符合 9.1） | `default` | 开放 |
| 工作区内自动 | `acceptEdits` | `workspace-write` | `acceptEdits` | 不开放 |
| 全自动 | `bypassPermissions` | `agent-full-access` | `bypassPermissions`（不用 `fullAccess`） | 不开放 |

- 本步不开放后两档。原因：cwd 就是项目目录，没有工作副本可以丢弃；而且 Agent 在这两档下不再发权限请求，Gateway 的“始终禁止”清单拦不住（规则引擎在 1.3）。真实 Agent 的任务选这两档时，接口返回 `permission.level_unavailable`，界面把这两档置灰，并提示“第 1.3 步有了工作副本后开放”。演示 Agent 不受影响。
- 不使用的模式：Claude 的 `auto`，Codex 的 `agent`（auto_review），CodeBuddy 的 `auto`、`dontAsk`、`fullAccess`。
- 模式用 `session/set_config_option { configId: <mode 项的 id> }` 设置，失败时退回 `session/set_mode`。会话建立、恢复、改权限级别后都要设置一次，并且以 `current_mode_update` 校验（模式漂移的处理见 6.2.2）。
- Claude 的初始模式会受用户 settings 里 `permissions.defaultMode` 影响，所以 session/new 之后总是显式设置一次，不依赖默认值。
- 待实测：Codex 在 Windows 上的 `read-only` 沙箱是否真能拦住写操作（6.9）。拦不住的话，需审批级别改用 Gateway 自动拒绝 + 卡片的组合，并开问题单。

### 6.4 账号配置（design.md 6.4）

#### 6.4.1 表结构（数据库迁移 v3，只追加）

```sql
CREATE TABLE agent_profiles (
  id TEXT PRIMARY KEY, agent TEXT NOT NULL, name TEXT NOT NULL,
  kind TEXT NOT NULL,              -- 'subscription' | 'apiKey' | 'customEndpoint'
  config_dir TEXT NOT NULL,        -- 'shared'：用 Agent 的默认配置目录；'isolated'：.aic-data/profiles/<id>/
  base_url TEXT,                   -- customEndpoint 必填
  auth_header TEXT,                -- customEndpoint：'x-api-key' | 'bearer'
  models_json TEXT,                -- 手填或从 /models 拉取的模型列表
  secret_id TEXT,                  -- 指向 secrets.id；subscription 为空
  is_default INTEGER NOT NULL DEFAULT 0,
  last_test_at INTEGER, last_test_ok INTEGER,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_profiles_default ON agent_profiles(agent) WHERE is_default = 1;
CREATE TABLE secrets (
  id TEXT PRIMARY KEY, scheme TEXT NOT NULL,  -- 'dpapi-user-v1'
  blob TEXT NOT NULL,                         -- base64 密文
  hint TEXT NOT NULL,                         -- 末 4 位，界面显示“结尾 …7Q2c”
  created_at INTEGER NOT NULL
);
CREATE TABLE agent_processes (pid INTEGER NOT NULL, created_at TEXT NOT NULL, agent TEXT NOT NULL, session_id TEXT);
-- agent_caps 见 6.2.4；tasks 增加 profile_id（可空，空 = 该 Agent 的默认账号）
ALTER TABLE tasks ADD COLUMN profile_id TEXT;
```

- 每个 Agent 首次检测时自动建一个默认账号“本机登录”（`subscription`，`config_dir = shared`），也就是用户在这台电脑上已有的登录状态。CodeBuddy 的这个账号显示为“沿用 WorkBuddy 登录”。
- 删除账号：有运行中的会话时拒绝（`profile.in_use`）；引用它的任务改为使用默认账号；对应的 secrets 一并删除；`isolated` 的目录保留，界面提示可以手动删除（避免误删会话记录）。
- `sessions.profile_id` 1.1 已有，开始写入。

#### 6.4.2 各类账号注入的环境变量

只在启动 Agent 进程时注入（`SpawnOptions.env`），不写进任何配置文件，不修改用户的全局配置。所有账号都先经过 6.2.1 的删除清单，再注入下表的变量。

| | 订阅登录 | 官方 API Key | 自定义地址（第三方中转） |
|---|---|---|---|
| Claude | `shared`：不注入；`isolated`（第二个订阅账号）：`CLAUDE_CONFIG_DIR=<profile 目录>/claude`，然后在这个目录里走 6.3.3 的登录 | `ANTHROPIC_API_KEY=<密钥>`；配置目录 `shared`，保留用户的设置、技能和 MCP | `ANTHROPIC_BASE_URL=<base_url>`；鉴权头为 x-api-key 时注入 `ANTHROPIC_API_KEY`，为 bearer 时注入 `ANTHROPIC_AUTH_TOKEN`；如果手填了模型，注入 `ANTHROPIC_CUSTOM_MODEL_OPTION=<第一个模型>` |
| Codex | `shared`：不注入（`CODEX_HOME` 默认 `~/.codex`，和 Codex 桌面版共用）；`isolated`：`CODEX_HOME=<profile 目录>/codex`，在这个目录里走 chat-gpt 登录 | `CODEX_HOME=<profile 目录>/codex`；`CODEX_CONFIG` 里声明一个 provider `aic`（`base_url` 为官方地址，`env_key: "AIC_PROVIDER_KEY"`），并注入 `AIC_PROVIDER_KEY=<密钥>` | 同左，`base_url` 换成用户填的地址，`wire_api` 由用户选（默认 `responses`） |
| CodeBuddy | `shared`：不注入（沿用 WorkBuddy）；`isolated`：`CODEBUDDY_CONFIG_DIR=<profile 目录>/codebuddy` | `CODEBUDDY_API_KEY=<密钥>`（实验性） | `CODEBUDDY_BASE_URL` + `CODEBUDDY_API_KEY`（或 `CODEBUDDY_AUTH_TOKEN`）（实验性） |

- Codex 的 API Key 方案用 provider 的 `env_key` 从环境变量读密钥，目的是不让密钥落盘。`CODEX_CONFIG` 与用户 config.toml 的合并方式还没有实测（6.9）；实测不通时退回“在 isolated `CODEX_HOME` 里调用 `authenticate api-key`”，这样密钥会以 Codex 自己的格式存在 `.aic-data/profiles/<id>/codex/auth.json`，需在界面和问题单里写明。
- CodeBuddy 的 API Key 和自定义地址只有源码依据，没有实测，界面标“实验”。
- 自定义地址的模型列表：先请求 `<base_url>/models`（10 秒超时，带同一个密钥）；拿不到就用手填列表。账号卡片上有 [刷新模型列表]。
- 账号环境变量的值不进日志、不进事件；日志里只写变量名。

#### 6.4.3 密钥存储：Windows DPAPI

- 实现：`SecretStore` 接口有两个实现。`DpapiSecretStore` 用于 win32；`MemorySecretStore` 只用于测试。非 Windows 平台第一阶段不支持保存密钥（返回 `secret.unavailable`）。
- 加密：`execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', <固定脚本>])`。脚本里 `Add-Type -AssemblyName System.Security`，然后调用 `[System.Security.Cryptography.ProtectedData]::Protect(bytes, entropy, 'CurrentUser')`。
  - 明文和 entropy 通过 stdin 传入（base64），绝不放在命令行参数里，因为命令行参数在进程列表里谁都能看到。
  - 输出 base64 密文到 stdout；解密的流程对称。
  - entropy 是安装时生成的 32 字节随机数，存在 `meta` 表里。这样密文同时绑定 Windows 用户和这份数据目录。
  - 用 Windows PowerShell 5.1（系统自带），不依赖 PowerShell 7。不用 `ConvertTo-SecureString`：底层同样是 DPAPI，但取回明文还要绕道 `Marshal`，脚本更长，并不更安全。
- 解密时机：只在启动 Agent 进程、请求 `/models`、[测试连接] 时解密。明文只存在于传给 `spawn` 的 env 对象和这次请求里，不缓存，不写日志。
- 为什么不用 Windows 凭据管理器：Node 没有原生绑定，常用的 keytar 需要编译原生模块，而且已经不再维护，违背“不需要编译原生模块”的选择（第 3 节）；`cmdkey` 能写不能读；PowerShell 自带的命令里没有读取凭据的命令，要靠第三方模块或 WinRT 的 `PasswordVault`，在 5.1 和 7 之间行为不一致。凭据管理器底层也是用户级 DPAPI，换成它并不会更安全。
- 安全性：
  - 能防住的：数据库文件被复制到别的电脑或别的 Windows 用户下、进了备份或网盘、被误提交——这些情况下密文都解不开。
  - 防不住的：以同一 Windows 用户身份运行的恶意程序可以调用 DPAPI 解密（凭据管理器也一样）。这一点在设置页的“安全说明”里写明。
  - 接口不返回明文：GET 只返回 `hasSecret` 和 `hint`（末 4 位）；修改密钥只能整个替换。
- 原型 agents.html 里“保存在 Windows 凭据管理器”的文案，实现时改为“已加密保存在本机（Windows 数据保护）”。

### 6.5 Gateway 的变化

#### 6.5.1 会话运行时

- `AgentRegistry` 注册 fake、claude、codex、codebuddy 四个适配器。`TaskService.ensureRuntime` 不变，仍是 `adapterFor → spawn → probeCapabilities`，只是多了几步：
  - 解析任务的账号（`tasks.profile_id`，为空用默认账号）。
  - 解密密钥，调用 `buildEnv`。
  - 查上一个会话：同一个任务存在 `sessions` 记录，且 `agent_session_id` 非空、agent 和账号都相同时，带上 `resume`（6.5.4）。
- 测试时通过 `createServices({ adapters })` 注入假 Agent，默认测试不注册真实适配器（6.8）。
- 并发上限：每个 Agent 同时最多 2 个会话进程（Agent 设置里可以改为 1–4）。超出时任务进入 `queued`，有进程空出来就按排队顺序启动。
- 空闲回收：会话 30 分钟没有活动（没有回合、没有未决审批）就关闭进程，下次发消息时自动恢复（6.5.4）。会话不结束，只是进程没了。
- `/hello` 的功能开关：`agents.real = true`；新增 `agents.profiles = true`。

#### 6.5.2 cwd 与权限

- cwd 直接用项目目录（1.3 起改为工作副本）。
- 新建任务时，选了真实 Agent，界面在发送按钮上方显示：“这个任务会直接修改项目里的文件（第 1.3 步起改为在独立的工作副本里修改）。”
- 权限默认“需审批”，只开放“只读”和“需审批”（6.3.4）。`POST /tasks` 和 `PATCH /tasks/:id` 对真实 Agent 校验这一点，不满足时返回 `permission.level_unavailable`。

#### 6.5.3 异常处理

| 情况 | 识别方式 | 任务状态 | 界面 |
|---|---|---|---|
| 进程意外退出 | `child.on('exit')`，且不是我们主动关闭的 | 回合进行中 → `interrupted`；空闲 → 不变 | `error`：`agent.crashed`，“Claude Code 意外退出”，按钮 [继续]（重新发消息时自动恢复会话）。stderr 的最后 200 行写进 Gateway 日志，不进事件。未决审批改为 `expired`。会话记录 `status = ended`，`agent_session_id` 保留，用于恢复 |
| 启动或握手超时 | 6.2.1 的超时表 | `failed` | `agent.start_timeout`，按钮 [再试一次]、[测试连接] |
| 登录失效 | ACP 错误码 -32000 / authRequired；CodeBuddy 的 `data.category == "auth"`；Claude 推送 `_auth/status_update` 且 kind 为 none | `paused` | `agent.auth_required`，按钮 [去登录]（打开 Agent 页对应的账号）。同时推送 `agent.status`（`needs_login`），这个 Agent 的能力缓存里登录状态失效 |
| 额度或限流 | 错误信息或 `data` 里匹配 `rate.?limit\|quota\|usage limit\|429\|insufficient\|credit\|余额\|额度` | `paused` | `agent.quota_exceeded`，能解析出重置时间就写进 `hint`；按钮 [换模型]、[换账号] |
| 会话不存在 | resume / load 返回 -32002 或 Resource not found | 不变 | 见 6.5.4 |
| 其他 ACP 错误 | 其余 JSON-RPC 错误 | `failed` | `agent.failed`（1.1 已有）；message 经过脱敏 |

不自动重试，不自动换账号或模型。额度错误后任务暂停（design 10.1 的 TaskScheduler 职责），等用户决定。

#### 6.5.4 重启后恢复（H1）

- Gateway 启动时：沿用 1.1 的 `recoverOnStartup`（运行中的任务改为 `interrupted`，未决审批作废），另外清理遗留的 Agent 进程（6.2.1）。不在启动时预先拉起 Agent。
- 用户在中断或空闲回收过的任务里发下一条消息时，`ensureRuntime` 执行恢复：
  1. `caps.resume` 为真 → `session/resume { sessionId: agent_session_id, cwd, mcpServers: [] }`。Agent 不回放历史，Gateway 的事件库里本来就有完整对话。
  2. 否则 `caps.loadSession` 为真 → `session/load`。回放期间收到的 `session/update` 全部丢弃，直到 load 返回；CodeBuddy 另外用 historyReplay 的 start / end 标记界定回放范围。
  3. 恢复成功后重新下发模型、思考强度、模式（6.3.2），新的 `sessions` 记录写 `parent_session_id`，`session.started` 带 `resumed: true`。
  4. 返回 -32002 / Resource not found（例如 Claude 从没 prompt 过的会话），或恢复超时：新建会话，并发 `session.notice`：“原来的会话无法恢复，已新建会话；Agent 不记得之前的对话。”（自动交接 H2 在 1.4 做，到时候这里改为走交接。）
- 换账号（同一个 Agent）：结束进程 → 用新账号的环境变量重启 → resume。如果新账号的配置目录不同、会话不存在，本步直接返回 `session.not_recoverable`，提示“换账号需要交接，第 1.4 步提供”。
- 跨 Agent 切换：沿用 1.1 的行为，返回 `agent.unavailable`（1.4 做）。

### 6.6 接口（全部写在 `packages/protocol`，只增不改）

已有字段一律不改名、不改类型；新增字段都是 optional，老客户端可以忽略。

#### 6.6.1 类型

```ts
// AgentInfo 增加的可选字段
adapterVersion?: string | null;  engineVersion?: string | null;
engineSource?: 'bundled' | 'local' | 'app';
engineLocation?: string | null;  // 只用于展示的文本，客户端不解析、不拼接
authMethods?: { id: string; name: string; description: string | null;
                flow: 'browser' | 'apiKey' | 'external_app' }[];
caps?: { loadSession; resume; close; modelSwitch; thoughts; modes: {id,name}[];
         prompt: {image,audio,embeddedContext} };
modelsSource?: 'session' | 'cache' | 'manual' | 'none';
runningSessions?: number;  concurrencyLimit?: number;
checkedAt?: Ts;
profiles?: ProfileSummary[];     // 该 Agent 的账号概要

// 账号（不含密钥明文）
AgentProfile = { id, agent: AgentKind, name, kind: 'subscription'|'apiKey'|'customEndpoint',
                 configDir: 'shared'|'isolated', baseUrl: string|null, authHeader: 'x-api-key'|'bearer'|null,
                 models: ModelInfo[], hasSecret: boolean, secretHint: string|null,
                 isDefault: boolean, loggedIn: boolean|null, experimental: boolean,
                 lastTestAt: Ts|null, lastTestOk: boolean|null, createdAt: Ts, updatedAt: Ts }

AgentTestResult = { ok: boolean; steps: { ts: Ts; label: string; ok: boolean; ms: number; detail?: string }[] }

// Task 增加 profileId?: Id | null；CreateTaskBody、PatchTaskBody、switch 指令增加 profileId?
```

ModelInfo 不改：`contextWindow` 来自 configOption 时为 null，等模型资料表（design 6.6）再填。

#### 6.6.2 REST

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/agents` | 已有。返回的 AgentInfo 带上 6.6.1 的扩展字段；读缓存，不触发探测 |
| POST | `/agents/redetect` | 重新检测全部 Agent（版本、登录、能力缓存失效）。返回 `{ items: AgentInfo[] }`，同时为每个 Agent 推送 `agent.status` |
| POST | `/agents/:kind/login` | body：`{ profileId?, methodId }`；`methodId` 用 AgentInfo.authMethods 里的 id，CodeBuddy 另有 `workbuddy-app`（启动 WorkBuddy）。返回 202 `{ loginId }`，进度走 `agent.login` 事件。CodeBuddy 已登录时返回 409 `resource.conflict`，必须带 `force: true`（界面二次确认后）才执行 |
| POST | `/agents/:kind/login/:loginId/cancel` | 取消登录，结束登录子进程 |
| POST | `/agents/:kind/login/:loginId/code` | body：`{ code }`；给需要粘贴授权码的登录流程（ISSUE-0007 的备选） |
| POST | `/agents/:kind/test` | body：`{ profileId?, sendMessage?: boolean }`。依次执行：找到引擎 → initialize → session/new（临时目录，不注入 MCP）→ 读模型列表 → 关闭。`sendMessage: true` 时多发一条“只回复 OK”（会产生少量费用，界面按钮写“发送测试消息（会产生少量费用）”）。返回 `AgentTestResult`，对应原型里的测试日志 |
| PATCH | `/agents/:kind` | body：`{ concurrencyLimit?, engine?: 'bundled' \| 'local' }`（`engine` 只对 Claude 有效） |
| GET | `/profiles` | query：`agent?`。返回 `Page<AgentProfile>` |
| POST | `/profiles` | body：`{ agent, name, kind, configDir?, baseUrl?, authHeader?, apiKey?, models? }`。`apiKey` 只在请求体里出现一次，Gateway 收到后立即 DPAPI 加密，不进日志、不进审计详情。`baseUrl` 必须是 `https://`，或者 `http://` 加 127.0.0.1 / localhost |
| PATCH | `/profiles/:id` | 同上，字段都可选；`apiKey` 传入就整个替换；`isDefault: true` 设为默认账号 |
| DELETE | `/profiles/:id` | 有运行中的会话时返回 409 `profile.in_use`；默认的“本机登录”账号不能删除 |
| POST | `/profiles/:id/models/refresh` | 只对自定义地址：请求 `<baseUrl>/models`，返回更新后的 AgentProfile |

全部接口沿用 1.1 的鉴权（设备令牌 + Host + Origin），请求体用 zod 校验。登录、建账号、删账号、改密钥写审计日志（`audit_log`），详情里只写账号 ID 和名称。

#### 6.6.3 事件与指令

| 事件 | data | 说明 |
|---|---|---|
| `agent.login`（新增） | `{ loginId, kind, profileId, state: 'started'\|'waiting_browser'\|'need_code'\|'succeeded'\|'failed'\|'cancelled', authUrl?, message? }` | 全局事件（taskId 为空）。`authUrl` 只放从 Agent 输出里提取并且过了白名单的链接 |
| `session.usage`（新增） | `{ used, size, cost?: { amount, currency } }` | 来自 `usage_update` |
| `session.notice`（新增） | `{ level: 'info'\|'warn', text }` | 降级、恢复失败、强度被重置等需要告诉用户的情况，显示为对话里的灰色提示行 |
| `session.started`（扩展） | 增加可选的 `profileId`、`resumed` | |
| `session.config`（扩展） | 增加可选的 `agentMode`、`models: ModelInfo[]`、`efforts: string[] \| null` | 切换器用 `models`、`efforts` 渲染当前会话的可选项 |
| `agent.status`（已有） | — | 检测结果、登录状态变化时推送 |
| `switch` 指令（扩展） | 增加可选的 `profileId` | 同 Agent 换账号（6.5.4） |

ErrorCode 增加：`agent.auth_required`、`agent.quota_exceeded`、`agent.crashed`、`agent.start_timeout`、`agent.protocol_error`、`permission.level_unavailable`、`profile.in_use`、`secret.unavailable`、`session.not_recoverable`。FeatureKey 增加 `agents.profiles`。

### 6.7 界面（参照 `docs/prototype/agents.html` 和 workbench.html 的切换器）

- Agent 管理页：每个 Agent 一张卡片，显示状态（就绪 / 需要登录 / 未安装 / 出错）、版本（未验证时标黄）、引擎来源、账号、运行中的会话数。顶部有 [重新检测] 和“上次检测：…”。
- 详情区：
  - 账号列表，[添加账号] 下面三种方式：订阅登录 / 官方 API Key / 自定义地址。密钥输入框是 password 类型，保存后只显示结尾 4 位。
  - 登录进行中显示“已在浏览器中打开授权页面”和备用链接，[取消]；需要授权码时显示输入框。
  - 默认模型、并发上限、引擎（仅 Claude：自带 / 本机）。
  - [测试连接] 和测试日志。
- 工作台切换器（H0）：模型和思考强度两个下拉框，选项来自 `session.config.models / efforts`（没有会话时用 AgentInfo 里的缓存）。切换后等 ack；失败时恢复原值，并显示 error 的 message。思考强度为 null 时隐藏强度下拉框。
- 新建任务：真实 Agent 下“工作区内自动”和“全自动”置灰，并显示原因；发送按钮上方显示“会直接修改项目文件”的提示（6.5.2）。
- 所有错误按 `actions` 渲染按钮（[去登录]、[换模型]、[继续]）。网页不拼本机路径：引擎位置只显示 AgentInfo 的 `engineLocation` 文本。

### 6.8 测试策略

默认的 `npm test` 不启动任何真实 Agent，不联网，不花钱。

假 ACP Agent 进程（`packages/adapters/test/fixtures/fake-acp-agent.mjs`）：

- 用 `@agentclientprotocol/sdk` 2.4.0 的 Agent 端（`acp.agent()` / `AgentApp`）写成一个真正的子进程，走和真实 Agent 一样的 `AcpConnection`（spawn、NDJSON、stderr、超时、进程树清理）。
- 剧本通过环境变量 `AIC_FAKE_SCENARIO=<剧本 JSON 路径>` 传入。剧本描述 initialize 的返回、configOptions，以及每轮 prompt 依次发出的 update、权限请求和结束方式。

| 场景 | 覆盖的内容 |
|---|---|
| `basic` | 消息、思考、tool_call / tool_call_update（含 diff、失败）、plan、usage_update → 6.2.2 每一行的事件；未知 sessionUpdate 类型被计数、不报错 |
| `permission` | allow_once / allow_always / reject_once 的显示与隐藏规则；回传原始 optionId；拒绝后 `tool.end rejected`；只读级别自动拒绝；30 分钟超时回 `cancelled`（用假时钟） |
| `nonstandard-kinds` | CodeBuddy 式的 `kind: "allow" / "reject"` 能被接收和归一化；全是未知 kind 时自动拒绝 |
| `switch` | set_config_option 返回全量 configOptions；思考强度选项随模型变化，原强度失效时改用 currentValue 并发 `session.notice`；非法值报错后保留原值；只有 `models` 旧字段时走 `session/set_model`；Codex 式的 `<model>[<effort>]` 组合 id 能拆开 |
| `mode-drift` | Agent 自己把模式改宽后，Gateway 用 set_mode 改回 |
| `crash` | 回合中 `process.exit(1)` → `agent.crashed`、任务 `interrupted`、未决审批 `expired`；下一条消息触发 resume |
| `grandchild` | 假 Agent 再拉起一个子进程；`close()` 和 Gateway 退出后两个进程都不在（Windows 上用 `tasklist` 核对） |
| `hang` | initialize 不返回 → 30 秒超时（测试里把超时改小）→ 进程树被结束 |
| `noise` | stdout 夹杂非 JSON 行、stderr 输出含 `sk-…` 和注入密钥的行 → 连接不断，日志里只有 `***` |
| `auth` | session/new 返回 -32000 → `agent.auth_required`、任务 `paused`、`agent.status` 变为需要登录 |
| `quota` | prompt 返回额度错误 → `agent.quota_exceeded`、任务 `paused` |
| `resume` | resume 成功（不回放，重新下发配置）；resume 返回 -32002 → 新建会话并发 `session.notice`；只支持 load 时回放期间的 update 被丢弃 |

其他测试：

- Gateway 集成测试：用假 Agent 进程注册成一个真实形态的适配器，经 WebSocket 走完“建任务 → 对话 → 审批 → 换模型 → 崩溃 → 恢复”，断言事件序列和 1.1 的契约一致。
- 协议包：新增 schema 的正反例；老版本事件（没有新字段）仍能通过校验。
- 账号与密钥：`MemorySecretStore` 下的 REST 契约（响应里永远没有明文，`hint` 正确）；env 构建是纯函数，逐格对照 6.4.2 的表；删除清单生效。
- DPAPI：只在 win32 上运行（其他平台跳过）。往返加解密一致；数据库文件里搜不到明文；PowerShell 的命令行参数里没有明文。
- 真实 Agent 冒烟测试 `real.smoke.test.ts`：只在 `AIC_REAL_AGENTS=1` 时运行，可用 `AIC_REAL_AGENTS_ONLY=claude,codex` 只跑一部分。每个 Agent：detect → initialize → session/new（临时目录，“需审批”，注入 `aic-echo` 只检查能否拉起）→ 一条“只回复 OK” → 一条“新建 hello.txt”（应出现一次审批，允许后文件确实生成）→ 切换模型和思考强度 → 再一条“只回复 OK” → close → resume（不再发消息）。每个 Agent 最多 3 条极短的消息；让模型调用 `aic-echo` 工具不在冒烟测试里做（联调时为控制费用调整，见 devlog 2026-11-06“第 1.2 步联调与真实冒烟”）。结果写进验收记录，不进默认测试。会产生少量费用，运行前在验收记录里注明。

### 6.9 未验证项与问题单

以下都需要真实 prompt 才能确认，放进冒烟测试和 1.2 验收：

- 三家：未登录时 prompt 的错误形态；已有对话的会话能否 resume / load；resume 后切换过的配置是否保留；模型能否真正调用注入的 MCP 工具（ISSUE-0001）；实际弹出的权限选项。
- Claude：订阅登录能否完全在后台子进程里完成（ISSUE-0007）；用 API Key 时 `auth status` 是否显示为 API 计费。
- Codex：`read-only` 沙箱在 Windows 上能否拦住写操作（6.3.4）；`CODEX_CONFIG` 与用户 config.toml 的合并方式，以及 `env_key` 方案（6.4.2）。
- CodeBuddy：登录态为什么会在探测中失效、我们的检查会不会让 WorkBuddy 掉线（ISSUE-0008）；API Key 环境变量；一个进程能否跑多个会话。

问题单（本次新开）：

- ISSUE-0007：Claude 订阅登录没有 ACP authenticate，只能由 Gateway 代跑 `auth login` 子进程，能否全程图形化未实测。
- ISSUE-0008：CodeBuddy 登录态在探测中失效，并与 WorkBuddy 共用登录。
- ISSUE-0009：本机全局 codex 0.120 读不了当前的 config.toml，改用 codex-acp 自带的 0.165（design.md 6.1 写的“用 `CODEX_PATH` 指向本机版本”待更新）。
- ISSUE-0001 的实测结论已追加到该问题单的时间线。

### 6.10 开发顺序

1. 协议包：6.6 的类型、事件、错误码，以及测试。
2. `packages/adapters`：接口迁移、AcpConnection、映射、假 ACP Agent 和契约测试（6.8 全部场景先通过）。
3. 三个适配器的 detect / login / 模型 / 权限映射；冒烟测试脚本。
4. Gateway：迁移 v3、账号与 DPAPI、REST、运行时接入、异常处理、恢复。
5. 网页：Agent 管理页、账号、登录流程、切换器、新建任务的提示。
6. 冒烟测试（`AIC_REAL_AGENTS=1`）与浏览器验收，写 `docs/acceptance/step-1.2.md`，6.9 里没通过的项开问题单。

## 7. 进度盘点（2026-11-08）

依据：代码现状、`docs/acceptance/step-1.1.md`、`step-1.2.md`、`step-1.3.md` 与问题总表；分段进度、源码基线与实际费用边界以验收和开发笔记的追加记录为准。1.3 仍是部分通过；已有模型公共目录精确识别及 Claude 原生图片 / 拒绝 / 切换 / 重启续接已通过，旧密钥已清理；干净 Windows 与历史根因仍按问题单保留。

### 7.1 正式版已经有的

| 部分 | 现状 |
|---|---|
| Gateway | `/api/v1` REST / WebSocket、seq 补发、任务 / 草稿 / 审批、附件、自有服务 / 模型 / 发现、正式独立任务 / 原始记录 / 恢复；数据库增量迁移到 v12，保留完整会话、工具意图、文件修改凭据与逐请求预算 |
| 鉴权 | 配对码、设备令牌、Host / Origin 校验、设备列表和吊销；只监听 127.0.0.1 |
| 适配器 | Claude Code、Codex、CodeBuddy 新建 / 恢复会话、模型 / 强度、图片和工具映射；第三方沿用自身配置与登录，不再由工作台代登录或替换 API；WorkBuddy 完整引擎与 ZCode 桥接限制仍在 |
| 自有服务与认证 | 独立 Agent 可管理多个服务 / 模型、能力来源 / 未知 / 冲突、发现预览与人工修订，Key 由产品 DPAPI 保存；第三方旧配置停用，可单独清理工作台密钥并保留历史绑定；两份真实旧工作台密钥已按授权清理，目录保留不操作（ISSUE-0028 fixed、9.30） |
| 网页 | 统一 Agent / 模型 / 思考强度选择器；粘贴 / 选择 / 拖入附件、草稿与能力拦截；独立任务策略 / 预算、私有审批详情、原始记录 / 人工总结与中断核对；失败后停止片段进度。工作副本、交接和 1.4 的完整界面改版尚未提供 |
| 用量 | ACP `session.usage` 已有基础读取；独立任务显示实际返回 token、输入估算与累计次数 / 人工金额预留。供应商实际金额仍未知；1.4 的每轮展示、上下文明细与额度调研未完成 |
| 测试 | 最近源码 `2857f15`：protocol 54 / gateway 484 / adapters 72 / web 103，合计 713 通过、3 项真实冒烟默认跳过；typecheck / build 通过。后续仅文档与获批真实补验证据，未重复运行 |

### 7.2 1.2 没验证或没修完的（并入 1.3）

| 项 | 问题单 |
|---|---|
| 原生 Windows Chrome 最小化后实际等待 610014ms 发送，619199ms 真实 CodeBuddy 审批到达；用户确认通知、恢复无刷新卡片并拒绝，文件未创建；真实同场景通过，修复 726e7ef，详见 step-1.3 最新节 | ISSUE-0014（fixed） |
| 异常日志、down 提示与恢复已验证；用户物理关闭记录正常 SIGHUP，另一次受控退出的内嵌页提示计时 1618ms 通过；原始意外退出根因未查明 | ISSUE-0015 |
| 用户已取消 Claude 登录；代登录与第三方 API 替换按新边界停止。独立真实文本、创建审批、流式替换、Flash 图片 / 换模型续接及 HTTP 取消 / 重启恢复、Coding Plan 带工具调用与标准 Key 模型列表通过；旧工具失败原因已复现确认；两份旧工作台密钥已清理，目录和历史按授权保留 | ISSUE-0007、0013、0026（wontfix：旧认证路线取消）；ISSUE-0028、0029、0042（fixed / 关闭），见 9.36 |
| 原生 Claude 新合成任务的拒绝写入、sonnet / low 切换及 Gateway 重启后同一会话 / 配置 / 暗号恢复通过，结合既有 Codex / CodeBuddy 证据关闭；原实现 d57e73b，详见 step-1.3 最新节 | ISSUE-0012（fixed） |
| 额度提示与无回应停止已修复；假 ACP 实际时钟 60668ms 提醒、600517ms 自动停止已补验，默认回归通过；真实 Claude 额度请求未重发验证 | ISSUE-0021、ISSUE-0022（fixed） |
| Claude 工具行标题更新已修复；假 ACP 与本轮原生真实 Write 的 tool.update / 合成路径标题均通过 | ISSUE-0011（fixed） |
| 模型能否真正调用注入的 MCP 工具 | ISSUE-0001（随 1.6 的 `aic_history` 一起验） |
| 独立副本按锁文件安装通过；2026-11-11 在 Windows 沙盒实测无 Node 中文提示 / 下载页与无依赖自动安装 / 构建 / 打开浏览器均通过；配对前 401 已修复 | ISSUE-0004、ISSUE-0005（fixed） |
| WorkBuddy 精简引擎能否驱动 | ISSUE-0016（不阻塞，可推迟） |

### 7.3 原型有、正式版还没有的（2026-11-07 的改动）

| 原型 | 正式版现状 | 放在 |
|---|---|---|
| 统一选择器：第一级 Agent，二级模型 · 思考强度（ui 6.5） | 新建与对话已共用；第三方原生配置与独立服务分开。Codex / CodeBuddy 真实切换保留上下文通过；独立 glm-5.3 → Flash / max 原文标记续接通过；Claude 原生 sonnet / low 和重启续接通过；原生 Codex 软件默认 gpt-5.6-sol → 用户指定 gpt-6-luna 两条短消息均成功，真实失败模型标记仍未验证 | 1.3 已实现，真实补验部分通过 |
| 附件与图片：粘贴、拖入、选择；模型看不了图时警告并拦下（ui 6.16） | 上传、预览、持久草稿与能力拦截已接入；Claude / Codex / CodeBuddy 真实合成图识别均已通过，旧 Claude 额度失败记录保留；独立 Flash 真实合成图片识别通过；Windows 系统拖入和刷新恢复经用户人工确认，未发送草稿已只读核对（见 step-1.3 最新节） | 1.3 已实现，真实补验部分通过 |
| 轻量化样式（ui 6.11） | 旧样式 | 1.4 |
| 新建任务起始页（ui 6.15） | 对话框 | 1.4 |
| 右侧“详细”：环境、计划、上下文、会话 token 用量、连接、输出，可折叠（ui 6.13） | 右侧只有“计划”“改动”（改动是占位） | 1.4（“输出”完整版在 1.5） |
| 上下文圆环、每轮用量（ui 6.12） | 没有 | 1.4 |
| 对话导航条（ui 6.14） | 没有 | 1.4 |
| 换 Agent 发送时才交接（ui 6.5） | 换 Agent 置灰（交接没做） | 1.6 |

### 7.4 还没开始的

工作区（worktree、影子快照、改动面板、合并 / 丢弃 / 回滚、权限规则、看板）、交接、局域网，按第 1 节排在 1.5～1.7。

## 8. 新步骤的范围

1.3、1.4 的详细实现规格在开工前另写（像第 6 节那样），这里先定范围和完成标准。

### 8.1 第 1.3 步：稳定、补验与输入框

> 详细实现规格见第 9 节（2026-11-08）。下面是范围摘要。
> 此后用户澄清的认证与独立 Agent 范围见 9.15；未完成该整改前不能宣布本步全部通过。

做什么：

1. 稳定性：ISSUE-0014 用真实审批复测；ISSUE-0015 找到退出原因（兜底日志已加），Gateway 被结束时网页提示“工作台服务已停止”并能一键重启；ISSUE-0011 标题更新。
2. 补验 1.2：按 7.2、9.11、9.15 的最新边界用真实 Agent 跑一遍；第三方沿用软件自身认证，自定义 API 只用于工作台独立 Agent。需要用户配合时先记消息预算和费用再确认，不再开展工作台代登录或第三方 API 账号替换。通过的关单，不通过的修。
3. 统一选择器：按 ui 6.5 改写输入框的切换器，新建任务对话框也用它（起始页在 1.4，组件直接复用）；思考强度在新建任务里也能选，`POST /tasks` 增加可选的 `effort`。
4. 附件与图片（ui 6.16、design 15.2）：
   - 协议只增不改：`prompt` 指令和 `POST /tasks` 增加可选的 `attachments`（先上传，再按 id 引用）；新增 `POST /tasks/:id/attachments`（大小、数量、类型校验，存在 `.aic-data/` 下，按任务清理）；`AgentInfo` / 模型信息带 `vision: true | false | null`。
   - 适配器把图片转成 ACP 的 image 内容块，其他文件转成资源链接；Agent 没声明 `promptCapabilities.image` 时 Gateway 拒绝带图片的消息（`attachment.unsupported`），不悄悄丢掉。
   - 网页：粘贴、拖入、选择；缩略图、看大图、删除；看不了图时警告、拦下、推荐能看图的模型。
5. 换 Agent 在 1.3 仍不可用（交接在 1.6），选择器里照旧标明原因。
6. 界面和错误提示里写的步号按新编号改（网页和 Gateway 里共 20 来处“第 1.3 / 1.4 / 1.5 步”，分别改为 1.5 / 1.6 / 1.7），最好改成不写步号的说法，例如“有了工作副本后开放”。

完成标准：

- Claude Code、Codex 各在网页里完成一次带截图的对话（Ctrl+V 粘贴），回复里能说出图片内容；选一个看不了图的模型时被拦下并能一键换成能看图的模型。
- CodeBuddy 在网页里完成一次对话、换一次模型（2026-11-08 补验已通过，1.3 改完输入框后再跑一次）。
- 7.2 里除 ISSUE-0001、ISSUE-0016 外的项都有真实验证结果（通过，或开了新问题单）。Codex 的恢复会话、拒绝审批、网页对话已在 2026-11-08 补验通过；Claude 因账号额度用完没测到，留在本步。
- 窗口被遮挡 10 分钟后，新的审批卡片仍会出现；Gateway 被结束后网页 3 秒内给出提示。
- 回合 60 秒没有任何事件时界面有提示，10 分钟自动停止（ISSUE-0022）；额度错误的提示读得通（ISSUE-0021）。
- 自动测试、类型检查、构建全部通过；第 9.12 节列出的新测试都在。

### 8.2 第 1.4 步：界面改版与用量

> 详细实现规格见第 10 节（2026-11-12）。下面是范围摘要。

做什么：

1. 轻量化样式（ui 6.11），以原型 `lite.css` 为准，所有页面统一。
2. 新建任务起始页（ui 6.15）：替换对话框，所有“新建任务”入口打开它；快捷入口、Agent 推荐（推荐先用简单规则，快速判断在后续阶段）。
3. 右侧“详细”（ui 6.13）：
   - 环境：本机、项目和路径、分支；[存为常用] 保存一组“设备 · 项目 · 分支”，新建任务时可选。
   - 计划：沿用现在的计划。
   - 上下文：总量和窗口来自 `session.usage`；分类明细 Agent 不报告时只显示总量，不编造（design 15.5）。
   - 会话 token 用量：整个会话所有轮次的累计。需要适配器接每轮 `PromptResponse.usage`，协议新增 `TurnUsage` 和 `GET /tasks/:id/usage`，按会话段汇总；没报告的段写“未报告”。
   - 连接：本任务可用的 MCP 和状态（这一步先列出 Agent 报告的和工作台注入的，[重新连接] 只对工作台注入的服务有效；完整的能力中心在后续阶段）。
   - 输出：这一步先列出 Agent 改过的文件（来自工具调用的 diff），1.5 有了工作副本后改为工作副本的改动。
   - 每节可以折叠，默认只展开计划和上下文。
4. 输入框的上下文圆环和每轮用量小字（ui 6.12）。
5. 对话导航条（ui 6.14）。
6. 调研：订阅账号的周期额度、上下文分类明细能否拿到（Claude Code `/context`、zcode-acp 的配额接口思路），结论写进 `docs/research/`，拿不到的界面写“额度未知”。

完成标准：

- 和原型逐项对照：起始页、详细面板六节（含折叠和默认展开）、圆环悬停文字、每轮用量、导航条（悬停预览、点击跳转、键盘操作）都在真实 Agent 的任务里能用；深浅两套主题都看过。
- 用 Claude Code 连续对话 3 轮，“会话 token 用量”合计等于每轮用量之和；圆环数字与 `session.usage` 一致；中途交接或换 Agent 不在本步，只验证单段会话。
- 没报告用量的 Agent（如果有）显示“未报告”，不显示 0。

### 8.3 第 1.5～1.7 步

范围同第 1 节，开工前各自写实现规格。1.5 的规格见第 11 节（2026-11-15），1.6 的规格见第 12 节（2026-11-16），1.7 的规格见第 13 节（2026-11-19）。1.6 额外包含原型里“换 Agent 发送时才交接、可撤销”的交互（ui 6.5），以及恢复 1.2 遗留的“换账号需要交接”。

## 9. 1.3 实现规格

> 2026-11-08 · 依据：本文 8.1；ui-design.md 6.5、6.16；design.md 15.2、17；问题单 ISSUE-0004、0005、0007、0011～0015、0021、0022；`docs/acceptance/step-1.2.md`“补验（2026-11-08）”一节；原型 `docs/prototype/assets/interact.js`（`aicAgentPicker`）、`attach.js`。
> 代码现状核对到 2026-11-08 的 main（提交 7eb16a6 之后）。下文的 `文件:行号` 是当天的位置，改动后以函数名为准。

### 9.1 总体与约束

- 第 2 节接口规则全部适用。协议只增不改：新字段一律可选，新事件和错误码只追加；老客户端忽略不认识的字段和事件。
- 本步不碰工作副本、交接、局域网。换 Agent 仍不可用（1.6），选择器里照旧说明原因，但说法改成不写步号（9.10）。
- 新增依赖前先确认仍在维护，锁精确版本。本步预计不需要新的运行时依赖：上传用 Hono 自带的 `c.req.parseBody()` / `arrayBuffer()`；图片尺寸和类型靠文件头魔数判断，不引入图片库。
- 凭据边界不变：不读取、不复制任何 Agent 自己的凭据文件；附件文件不进日志，日志里只写文件名、大小、类型。
- 默认 `npm test` 不启动真实 Agent、不联网、不花钱。真实验证写在 9.11，单独执行。

### 9.2 工作分解

| # | 工作 | 主要文件 | 问题单 |
|---|---|---|---|
| A | 实时事件在窗口被遮挡时不停（复测与补测试） | `apps/web/src/state/app.ts` | ISSUE-0014 |
| B | Gateway 退出：找原因、网页提示、一键重启 | `packages/gateway/src/server.ts`、`crash-log.ts`，`apps/web/src/api/ws.ts`，启动脚本 | ISSUE-0015 |
| C | 回合长时间没有事件：提醒与自动取消 | `packages/gateway/src/tasks.ts`（`runTurn`） | ISSUE-0022 |
| D | 额度错误提示、不支持的模型 | `packages/adapters/src/acp/errors.ts`，`codex/index.ts` | ISSUE-0021，补验发现 |
| E | 工具行标题更新 | `packages/adapters/src/acp/updates.ts`，协议 | ISSUE-0011 |
| F | 统一的 Agent · 模型 · 思考强度选择器 | `apps/web/src/components/Composer.tsx`、`NewTaskDialog.tsx`，新组件 | — |
| G | 附件与图片 | 协议、Gateway 新路由、`acp/session.ts`、网页新组件 | — |
| H | 旧步号文字、配对前 401、启动脚本首次运行 | 见 9.10 | ISSUE-0004、0005 |
| I | 真实补验：登录、API Key、Claude、遮挡 10 分钟 | 验收记录 | ISSUE-0007、0012、0013、0014 |

建议顺序：E、D、C（适配器和 Gateway 的小改，先把错误和卡住的问题修好）→ A、B → G 的协议和 Gateway → G 的适配器 → F → G 的网页 → H → I。F 和 G 的网页部分都改输入框，同一个人做，避免冲突。

### 9.3 A：实时事件在窗口被遮挡时不停（ISSUE-0014）

现状：`apps/web/src/state/app.ts:56-69` 的 `enqueueEvent` 已改为 rAF 和 `setTimeout` 谁先到谁执行（可见时 100ms，不可见时 16ms），`done` 防止重复执行。2026-11-08 补验在“页面可见、没有焦点、面板在后台”时审批卡片正常出现。

要做：

1. 把调度逻辑拆成可测试的纯函数，例如 `apps/web/src/state/flush.ts` 导出 `createFlusher({ raf, setTimeout, visibility, flush })`，`app.ts` 里只组装。不改行为。
2. 单元测试（node 环境，注入假的 raf / setTimeout）：raf 永远不调用时 100ms 内 flush；raf 先到时只 flush 一次；不可见时 16ms 内 flush；连续入队 1000 条只 flush 一次。
3. 审批到来时除了渲染卡片，再调用 `Platform.notify`（已有接口）发系统通知，标题“有审批等你处理”，正文是审批标题；页面有焦点时不发。用户拒绝过通知权限时静默。
4. 真实复测见 9.11 第 4 项。

### 9.4 B：Gateway 退出（ISSUE-0015）

现状：`crash-log.ts` 已记录 `unhandledRejection`（ERROR，继续运行）和 `uncaughtException`（FATAL，退出），写 `<数据目录>/logs/gateway.log`；`server.ts:302/319/327` 记录启动、已启动、正常退出。网页只有“正在重新连接…”，不知道 Gateway 已经不在了。

要做：

1. 补齐退出记录：`process.on('exit', code)` 记录退出码；关掉控制台窗口的 `SIGHUP` 已经处理（`server.ts:334-336`，3 秒内停止），在它和 SIGINT、SIGTERM 里各记一条 INFO 写明原因（“控制台窗口被关闭”“按了 Ctrl+C”“收到结束信号”）；`SIGBREAK`（Ctrl+Break）按 SIGINT 处理。每条带 pid 和已运行时长。
2. 启动时检查上一次的结尾：读 `gateway.log` 最后一条，如果是“启动”或“已启动”而没有对应的“退出”，记一条 WARN“上次运行没有正常退出（pid N，最后记录在 …）”。这条信息也放进 `GET /hello` 的可选字段 `lastExit: { clean: boolean, at: number, reason: string | null } | null`，网页设置页“关于”里显示。
   - 文件与终端都执行现有脱敏规则。致命异常、启动失败、任务、HTTP / WebSocket 和事件订阅者的兜底错误只输出脱敏后的异常文本 / 堆栈，不直接展开异常对象的附带字段；任务出口同时使用本轮已知密钥原文。HTTP 不记录原始请求路径，避免路径混入请求数据。保留原错误返回、状态和收尾语义，不由本项推断旧退出根因（2026-11-08，ISSUE-0049）。
3. 网页判断“服务已停止”：`ws.ts` 连续连接失败达到 3 次后（现有 0.5 / 1 秒退避，约 1.5 秒），用 `fetch(baseUrl + '/api/v1/hello')` 探测；连不上（网络错误，不是 401）时 `ConnState` 新增 `'down'`（只增），界面：
   - 输入框上方的提示改为“工作台服务已停止，对话不会丢。双击桌面上的“启动 AI Console”可以重新打开；打开后这里会自动恢复。”；
   - 输入框上方用错误底色、警告图标、独立标题和 `role="alert"`，避免被原 Agent 错误淹没；输入框占位同步写“工作台服务已停止，重新启动后可以继续发送”，不继续称为正在重连（2026-11-08 用户补验反馈，ISSUE-0045）；
   - 侧栏状态点变红，文字“服务已停止”；
   - 之后每 5 秒探测一次，恢复后自动重连并补齐事件（沿用 `resyncAfterReconnect`）。
   - “一键重启”：浏览器页面没法拉起本机进程（接口规则 7：不绕过接口），所以本步只做提示和自动恢复；真正的一键重启放在桌面软件（Tauri 托盘）里，`Platform` 增加可选方法 `restartGateway?(): Promise<boolean>`，浏览器版不提供，界面有这个方法时才显示 [重新启动] 按钮。
4. 测试：Gateway 测试里起一个 Gateway、停掉，检查 `gateway.log` 有退出记录；再起一个，`/hello` 的 `lastExit.clean` 为 true。人为写入一条没有退出记录的日志后启动，`clean` 为 false。网页：`ws.ts` 的状态机测试（已有 `api/ws.test.ts`），连续失败 + 探测失败进入 `down`，探测成功回到 `connecting`。
5. 真实复测：开发预览里停止 Gateway，网页 3 秒内显示“工作台服务已停止”；重新启动后自动恢复，对话完整。
6. 子进程管道兜底（2026-11-09，ISSUE-0052）：所有用 `stdio: 'pipe'` 启动的子进程，三条管道都要挂 `error` 监听（`launch.ts` 的 `guardStdio`，`spawnAgent` 自动调用）。子进程被外部结束时写 stdin 会 EPIPE，没有监听会变成未捕获异常、整个 Gateway 退出。新增子进程时同样处理；只修已复现的机制，不据此宣称 ISSUE-0015 的原始根因已查明。

### 9.5 C：回合长时间没有事件（ISSUE-0022）

现状：`tasks.ts` 的 `runTurn`（约 :561）等 `rt.conn.prompt()` 返回，期间不看有没有事件。补验时 Claude 额度用完，3 分 25 秒才报 429；恢复会话后第二次 2 分钟以上没有任何事件。

要做：

1. 每个回合记录最后一次收到 Agent 事件的时间（任何 `session/update`、权限请求都算；我们自己发的 `task.updated` 不算）。等待审批期间不计时。
2. 60 秒没有事件：发 `session.notice`（level `warn`）：“Agent 已经 1 分钟没有回应，可能在重试或网络不稳定。可以继续等，也可以停止这一轮。”。之后每 2 分钟更新一次同一条提示（用固定的 notice id 替换，不堆叠，见 ISSUE-0018 的做法），写明已等待多久。
3. 10 分钟没有事件：自动 `session/cancel`，任务暂停，发 `error`，错误码新增 `agent.no_response`（`ErrorCode.AgentNoResponse`，HTTP 504），message“Agent 10 分钟没有回应，这一轮已停止”，hint“可以重新发送，或换个模型 / 账号”，actions `[重试] [换模型]`。
4. 两个时间做成 `TaskServiceOptions` 的可选项（默认 60 秒、10 分钟），测试里改小。
5. 网页：“正在处理 · N 秒”在收到这条 notice 后变成琥珀色，旁边一个 [停止] 按钮（已有停止功能，放到这里方便点）。
6. 查 claude-agent-acp 0.100.0 和自带 claude.exe 2.1.316 有没有缩短上游重试的设置（环境变量或 `_meta.claudeCode.options`），有就设成最多重试 2 次；结论写进 ISSUE-0022。只看源码和文档，不读凭据。
7. 测试：假 ACP Agent 的剧本加 `sleep` 步（已有）模拟长时间不发事件，用假时钟验证 notice、替换、自动取消、错误码；等待审批时不触发。

### 9.6 D：额度提示与不支持的模型（ISSUE-0021，补验发现）

1. `packages/adapters/src/acp/errors.ts` 的 `quotaHint()`：只在捕获的内容像时间时才用。认可的格式：ISO 时间、`HH:MM`（可带时区）、`in N (seconds|minutes|hours|days)`、`N (s|m|h)`、`after <星期几或日期>`。其余一律用固定 hint“额度或调用频率达到上限，可以稍后再试，或换个模型 / 账号”。单元测试用补验时的原文：
   `API Error: Request rejected (429) · upstream account quota usage limit has been reached; wait for quota to reset or use an account with available quota`，期望得到固定 hint。另加 3 条能解析出时间的正例。
2. 上游拒绝模型：Codex 选 gpt-5.5 时，回复正文是上游 400 原文（“The 'gpt-5.5' model is not supported when using Codex with a ChatGPT account”），任务进入“待验收”。处理：
   - 适配器在回合结束时，如果这一轮只有一段消息、没有工具调用，并且文本匹配已知的上游错误模式（`model is not supported`、`upstream_status: HTTP 4\d\d`、`API Error: Request rejected`），把它当成错误：发 `error`（`agent.failed`，或额度类的 `agent.quota_exceeded`），任务暂停而不是“待验收”；原文保留在消息里。
   - 这个“文本里的错误”规则放在一个表里（`errors.ts` 的 `TEXT_ERROR_PATTERNS`），每条都有测试，避免误判正常回复：只在整段回复以这些前缀开头、长度小于 600 字时才判定。
   - 会话内切换被上游明确拒绝也写入失败记录：仅当请求另一模型、返回 invalid_value、实际模型没有切过去时，归到运行会话账号并发布状态；模型已生效后的思考强度失败、额度错误不标记模型不支持。保留原配置和错误，不自动重发（2026-11-08 完成审计，ISSUE-0046）。
   - 2026-11-08 实际补验更正（ISSUE-0048）：原生 Codex 会先发 `kind=think`、标题恰为 `Compact conversation`、无目标的自动压缩，再把 CC Switch 的代理拒绝作为普通正文返回。新增完整封套规则：整段以固定 `CC Switch local proxy failed while handling Codex endpoint /responses.` 开头，HTTP 400、固定 ChatGPT 账号模型不支持原因，前后模型一致且等于当前模型，长度仍小于 600。仅这条 Codex 封套可豁免该种自动压缩；有其他工具、压缩后类型 / 标题 / 目标变化、多段消息、引用解释或其他 HTTP 状态均不扩大识别。旧模式仍要求零工具，保留原文、暂停与实际账号失败标记，不重试、不改第三方代理或认证。
   - 模型列表：不做按账号过滤（ACP 拿不到账号能用哪些模型）。选了一次失败的模型后，在这个账号下记住“上次失败：不支持”，切换器里这个模型后面标灰字“上次失败”，鼠标悬停显示原因。存在 `agent_caps.catalog_json` 旁边的新列不划算，用新表 `model_failures(agent, profile_id, model, reason, at)`（和 9.9.2 的 `attachments` 表放在同一个迁移 v5 里，只追加）。

### 9.7 E：工具行标题更新（ISSUE-0011）

现状：`updates.ts:151-164` 处理 `tool_call_update`，第一次见到的 id 才发 `tool_start`；之后只改 `title` 的更新被丢弃（:160 的注释），Claude 的工具行停在“Preparing file…”。

要做：

1. 协议新增事件 `tool.update`：`{ toolId, title?: string, target?: string | null, kind?: ToolKind }`（只增；字段都可选，只带变化的部分）。
2. 适配器：已见过的 id 收到带 `title`（或 `locations`、`kind`）的更新且和上次不同时，发 `tool_update`；内容和状态照旧走 `tool.output` / `tool.end`。
3. Gateway 照常写库、推送。网页 `state/core.ts` 处理 `tool.update`：更新时间线里对应的工具行；老事件流里没有它也不影响。
4. 测试：适配器契约测试（剧本里先 `tool_call` 标题“Preparing file…”再 `tool_call_update` 改标题）；网页 core 测试；协议正反例。

### 9.8 F：统一的 Agent · 模型 · 思考强度选择器（ui-design 6.5）

参照原型 `docs/prototype/assets/interact.js` 的 `aicAgentPicker`（和 `new-task.js` 里的调用）。现状：`Composer.tsx:165-335` 的 `Switcher` 是一块弹出层（Agent 列表、账号、模型、思考强度分段放在一起），`NewTaskDialog.tsx` 里是三个 `<select>`。

新组件 `apps/web/src/components/AgentPicker.tsx`：

- 触发按钮：`徽标 Agent名 模型名 · 思考 X ▾`。思考强度为 null（Agent 不支持）时不显示“· 思考 X”。`title` 显示当前账号。
- 第一级菜单（`role="menu"`）：只列已启用的 Agent（`isEnabled`），外加当前任务的 Agent（即使后来被关掉）。每行：徽标、名称，右侧是
  - 当前 Agent：`模型 · 思考 X ✓`；
  - 状态不是就绪：状态文字（“需要登录”“登录已过期”“未连接”），琥珀色；
  - 其他：`N 个模型`。
  - 末尾一行提示：“换模型、账号、思考强度都保留完整上下文。换 Agent 需要交接，现在还不能直接换。”（1.6 做完交接后改为“发送时才交接”）。
- 鼠标移到某个 Agent（或按 →）在旁边展开二级菜单，内容自上而下：
  1. 模型（`menuitemradio`），当前打勾。模型的数据用 `pickModels(info, session)`（已有）。新建任务的第三方原生列表另提供“Agent 自己的默认模型”，选择后 POST 中 model 为 null、不下发模型配置；已有会话不提供此项（ISSUE-0047）。
  2. 思考强度：`pickEfforts(info, session)` 不为 null 时用分段按钮（`role="radiogroup"`）；为 null 时写“由模型自己决定，这里不能调”。CodeBuddy 的列表末尾有 `enabled`（补验看到：`minimal, low, medium, high, xhigh, max, enabled`，当前值是 `enabled`），显示为“自动”，放在最前面。
  3. 账号：只在“当前 Agent 且有多个账号”时出现，沿用 `profileSwitchKind` 的规则（存放位置不同的账号置灰，说明原因）。
  4. 看不了图的模型后面标“不能看图”（9.9 的 `vision === false`），上次失败的模型标“上次失败”（9.6）。
- 打开时自动展开当前 Agent 的二级菜单，焦点在当前 Agent 那一行。
- 行为：
  - 当前 Agent 的思考强度：点了立即生效（发 `switch`），菜单不关；
  - 当前 Agent 的模型：发 `switch`，菜单关闭；
  - 其他 Agent：在对话里选择时显示一个说明对话框“换 Agent 需要交接，会在之后的版本提供；现在可以用这个 Agent 新建任务”，带 [用它新建任务]（预填当前任务的描述）和 [取消]；在新建任务里选择则直接生效（新任务还没有会话）。
  - 正在执行时换模型：沿用现有的 `switchNeedsTurnEnd` + `choiceDialog`（等这一步结束 / 立即中断）。
  - 失败时恢复原值，显示 error 的 message（沿用现有 `ErrorNotice`）。
- 收起：再点一次按钮、Esc（二级菜单里先回到一级，再按一次关闭）、点外面。
- 键盘：一级 ↑↓ 移动、→ / Enter 进二级；二级 ↑↓、← 返回、Enter 选择、Space 选思考强度。全部有 `aria-expanded`、`aria-haspopup`。
- 放置：按钮在屏幕下半部分时向上开，否则向下；二级菜单放在一级右边，放不下就放左边，且不超出屏幕。
- 输入框里的旧 `Switcher` 换成它；账号按钮不再单独显示。`NewTaskDialog` 的三个 `<select>` 换成它（`POST /tasks` 已支持 `model`、`effort`、`profileId`，不需要改接口）。
- 测试（web 是 node 环境，没有 DOM）：把“第一级每行显示什么、二级有哪些项、点了发什么”写成纯函数 `lib/picker.ts`，覆盖：当前 Agent 显示、状态文字、`enabled` 显示为“自动”、思考强度为 null、多账号、不能看图标注、上次失败标注、其他 Agent 在对话里和在新建任务里的不同行为。

### 9.9 G：附件与图片（ui-design 6.16、design 15.2）

参照原型 `docs/prototype/assets/attach.js`。

#### 9.9.1 协议（全部只增）

```ts
// 附件：先上传，再在消息里按 id 引用
export const AttachmentInfo = z.object({
  id: Id,                       // 'att_' 开头的不透明 id
  name: z.string().max(255),    // 显示用的文件名（服务端清洗过）
  mime: z.string(),             // 服务端按文件头判断的类型，不信客户端给的
  size: z.number().int(),
  kind: z.enum(['image', 'file']),
  width: z.number().int().nullable(),   // 图片才有
  height: z.number().int().nullable(),
  createdAt: z.number().int(),
});
// prompt 指令：增加可选 attachments（id 列表，最多 10 个）
op('prompt', z.object({ taskId: Id, text: z.string().max(100_000), attachments: z.array(Id).max(10).optional() }))
// text 由 min(1) 改为：text 和 attachments 至少有一个（用 superRefine，老客户端只发 text 不受影响）
// CreateTaskBody：增加可选 attachments（同上）
// message.user 事件：增加可选 attachments: AttachmentInfo[]
// 模型能不能看图：ModelInfo 增加可选 vision: boolean | null
```

- 能不能看图的判断顺序：`ModelInfo.vision`（Agent 报告了模型级信息时）→ `AgentInfo.caps.prompt.image`（ACP initialize 的 `promptCapabilities.image`）→ null（未知）。工具函数 `visionOf(info, modelId): true | false | null` 写在 `packages/protocol`，两边共用。
  - 2026-11-08 实现核查：CodeBuddy 的 `toAcpModelInfo` 在模型 `_meta.supportsImages` 中明确报告图片能力，`_codebuddy.ai/models/refresh` 和会话模型列表共用它；解析明确的布尔值到 `ModelInfo.vision`。没有这个字段的模型保持未知并按上述顺序回退，不按模型名猜测。源码依据和真实验证边界见验收记录。
- 新增错误码：`attachment.unsupported`（415，Agent 不能看图）、`attachment.too_large`（413）、`attachment.too_many`（400）、`attachment.not_found`（404）、`attachment.bad_type`（415）。

#### 9.9.2 Gateway

- 新路由 `POST /tasks/:id/attachments`：请求体是文件本身（`Content-Type` 为文件类型，`X-AIC-Filename` 头带 URL 编码的文件名），不用 multipart，便于流式写盘和统一限制。
  - 这个路由单独设 body 上限 20 MB（`app.ts:87` 的全局 1 MB 限制对它放开，其他路由不变）。
  - 文件类型按文件头判断：PNG、JPEG、GIF、WebP 判为图片，并读出宽高；其他按文本 / 二进制判为 file。拒绝可执行文件头（MZ、ELF）。SVG 当作 file，不当图片（避免脚本）。
  - 每个任务最多 50 个附件、总计 200 MB，超出返回 `attachment.too_many`。
  - 存放：`<数据目录>/attachments/<taskId>/<attId>`，文件名只用 id，原文件名存在库里。新表 `attachments(id, task_id, name, mime, size, kind, width, height, sha256, created_at, used_at)`（迁移 v5，和 9.6 的 `model_failures` 同一个迁移）。
  - 返回 `AttachmentInfo`。
- `GET /tasks/:id/attachments/:attId`：返回文件内容（`Content-Type` 用库里的 mime，图片之外一律 `Content-Disposition: attachment`，加 `X-Content-Type-Options: nosniff`），给网页显示缩略图和大图用。鉴权同其他接口。
- 元数据路由 `GET /tasks/:id/attachments/:attId/info` 返回 `AttachmentInfo`，供刷新后恢复草稿；同样校验令牌、Host、Origin 和任务归属。
- 发送：`prompt` 和 `POST /tasks` 带 `attachments` 时，Gateway 校验每个 id 都属于这个任务、文件存在；有图片且 `visionOf` 为 false 时返回 `attachment.unsupported`（message “X · 模型 看不了图片”，actions `[换模型]`）。为 null 时照常发送（网页那边已经问过用户）。
- 清理：任务删除时删掉整个目录；上传后 24 小时没有被任何消息引用的附件删除（启动时和每小时检查一次）。
- `message.user` 事件里带 `attachments`（只有元数据，不带内容）。
- 日志：只写 id、大小、类型，不写文件名之外的内容；文件名经过脱敏函数。

#### 9.9.3 适配器

- `AgentAdapter` 的 `prompt(text, signal)` 改为 `prompt(input: { text: string; attachments?: PromptAttachment[] }, signal)`，`PromptAttachment = { kind, mime, name, path, uri }`；旧签名的调用点一并改（fake 适配器、测试）。
- ACP（`acp/session.ts:270`）：`prompt` 数组依次放：
  - 文本块 `{ type: 'text', text }`（文本为空时省略）；
  - 每张图片一个 `{ type: 'image', mimeType, data: <base64> }`（ACP 规范的 ImageContent；单张 base64 前不超过 5 MB，更大的先在 Gateway 拒绝或缩小，本步先拒绝并提示“图片太大，最大 5 MB”）；
  - 每个文件一个 `{ type: 'resource_link', uri: 'file:///…', name, mimeType }`（Agent 在本机，可以直接读路径）。Agent 声明 `embeddedContext` 且是小文本文件（< 256 KB）时，改用 `{ type: 'resource', resource: { uri, text, mimeType } }`。
- Agent 没声明 `promptCapabilities.image` 却收到图片：适配器再检查一次，抛 `AgentError('attachment.unsupported')`，不发出去。
- 假 ACP Agent：`session/prompt` 处理（fixture :168）已经记录参数，契约测试核对 content 数组的形状和 base64 长度。
- 演示 Agent（fake）：收到图片时回复“收到 N 张图片：文件名、宽 × 高”，方便在不花钱的情况下演示。

#### 9.9.4 网页

新组件 `apps/web/src/components/Attachments.tsx`，`Composer` 和 `NewTaskDialog` 共用：

- 三种加法：输入框上 `paste`（剪贴板里有文件时加为附件；同时有文字时文字照常粘贴）、拖入（拖入时输入框高亮）、[附件] 按钮（`<input type="file" multiple>`，不再置灰）。
- 选中后立即上传（`POST /tasks/:id/attachments`）；新建任务时还没有任务 id，先暂存在内存里，任务建好后再上传并随第一条消息发送（`POST /tasks` 带 `attachments` 需要任务 id，所以新建任务的流程是：建任务（不带附件、`prompt` 先不发）→ 上传 → 发 `prompt`）。为此 `CreateTaskBody` 增加可选 `deferPrompt: boolean`，为 true 时只建任务不启动回合。
- 输入框里显示附件：图片缩略图（`GET` 回来的地址）、文件名、大小，上传中显示进度，失败显示原因和 [重试]；点缩略图看大图；× 删除（只从这条消息里去掉，服务端的文件按 24 小时规则清理）。
- 粘贴的截图没有文件名时，用“截图-时分秒.png”。
- 能不能看图：用 `visionOf(info, model)`：
  - false：输入框上方琥珀提示“X · 模型 看不了图片，这 N 张图片发过去它收不到”，缩略图描琥珀边；按钮 [换成 Y]（同 Agent 能看图的模型优先；没有时不推荐别的 Agent，因为换 Agent 要交接）和 [去掉图片]；点发送被拦下，提示条晃一下（减少动态效果时改为描边）。
  - null：提示“没有报告能不能看图片，可能收不到”，多一个 [仍然发送]。
  - 换模型后提示随之更新。
- 对话里你的消息显示附件：图片缩略图（最多 120 × 90，点开看大图），文件显示为一行带图标的文件名；图片地址同样走 `GET` 接口。
- 每个任务的输入框附件和草稿一起保存？不保存：附件已经上传在服务端，草稿只多存一个附件 id 列表（`TaskDraft` 增加可选 `attachments: Id[]`），刷新后恢复缩略图；24 小时清理规则对草稿里的附件也适用，过期的从草稿里去掉并提示。`GET /draft` 可选返回 `expiredAttachments: true` 告知本次移除了过期引用；该字段只在响应里出现。
- 纯函数测试（`lib/attachments.ts`）：粘贴事件的文件筛选、截图命名、超限判断、`visionOf` 的提示文案和推荐模型。

### 9.10 H：零碎修复

1. 旧步号文字（ISSUE-0004 之外的 20 处，2026-11-08 盘点）：
   - 第 1.3 步（工作副本）：`Composer.tsx:113`（附件按钮，本步本来就要改掉）、`dialogs.tsx:59`、`NewTaskDialog.tsx:188`、`SidePanel.tsx:88`、`:93`、`TaskView.tsx:57`、`lib/agents.ts:57`（`PERM_LOCKED_REASON`）、`:66`（`DIRECT_EDIT_WARNING`）、`packages/gateway/src/tasks.ts:250`。
   - 第 1.4 步（交接）：`Composer.tsx:284`、`:285`、`:299`、`:328`、`lib/agents.ts:107`、`:117`、`packages/adapters/src/types.ts:296`、`packages/gateway/src/tasks.ts:496`、`:646`、`:673`、`:674`、`:721`、`packages/protocol/src/index.ts:159`。
   - 第 1.5 步（局域网）：`SettingsPage.tsx:59`。
   - 改法：界面和错误提示不写步号，说做完什么之后开放，例如“有了独立工作副本后开放”“换 Agent 需要交接，之后的版本提供”“局域网访问之后的版本提供”。代码注释可以写新步号（1.5 / 1.6 / 1.7）。改完 `grep -rn "第 1\.[3-5] 步" apps packages` 应该只剩注释。
2. 配对前控制台 401（ISSUE-0005）：网页启动时先检查本地凭据；没有凭据时直接显示配对页，有凭据时再调 `GET /hello`（仍校验设备令牌、Host 和 Origin）。不再发明知缺少令牌的请求。测试：`api/credentials.test.ts` 或新建的启动流程纯函数测试，覆盖“没有凭据时不发需要令牌的请求”。
3. 启动脚本首次运行（ISSUE-0004）：在 Windows 沙盒（如果用户电脑开着这个功能）或一个新建的空用户目录里实测两条路径：删掉 `node_modules` 后双击（应自动 `npm ci` 并打开浏览器）；PATH 里没有 Node 时双击（应弹出中文提示并打开下载页）。不能在本机删 Node；做不了沙盒就把这一项留在问题单里，验收记录写“未验证”。

### 9.11 I：真实补验（需要用户配合）

> 2026-11-08 更正：第 2、3 项的工作台代登录与第三方 API 账号替换不再执行；第 8 项的 Claude 账号替换也不再按旧方案执行。改按 9.15 验证第三方自身配置与工作台独立 Agent，既有真实结果只追加记录，不作废或改写。用户已要求结束本轮 Claude 登录。

先在验收记录里写明预计的消息条数和费用，用户同意后再跑。每个 Agent 最多 5 条极短的消息，都在空的临时目录里。

| # | 项 | 怎么做 | 需要用户 | 问题单 |
|---|---|---|---|---|
| 1 | Claude 网页对话、恢复、拒绝审批 | 照 2026-11-08 对 Codex 的做法（暗号 → 拒绝新建文件 → 会话内换模型问暗号 → 重启 Gateway 后问暗号） | Claude 账号额度恢复 | ISSUE-0012 |
| 2 | 网页登录流程 | 三家各在“未登录”状态下点 [登录]，记录是否需要任何终端输入、要多久、取消是否有效。未登录状态由用户准备：建议用 Agent 管理里“添加账号 → 订阅登录”新建一个账号（工作台给它单独的配置目录，见 6.4.2），这样不影响用户现在的登录 | 用户在浏览器里完成授权 | ISSUE-0013、ISSUE-0007 |
| 3 | API Key / 自定义地址账号 | 用户提供一个测试用的、额度很小的 API Key；在 Agent 管理里添加，发一条“只回复 OK”，确认用的是这个 Key（Claude `auth status` 显示 API 计费；Codex 的 `env_key` 方案生效）；然后删除账号，确认 DPAPI 密钥和账号目录都被清掉 | API Key | ISSUE-0013 |
| 4 | 窗口被遮挡 10 分钟后审批卡片出现 | 浏览器打开任务，把窗口最小化或被别的窗口完全挡住 10 分钟，期间由另一个任务（或接口）触发一次真实审批；恢复窗口时卡片已经在，系统通知也出现过 | 用户的电脑不进入睡眠 | ISSUE-0014 |
| 5 | Gateway 被结束后的提示 | 关掉 Gateway 的控制台窗口，网页 3 秒内显示“工作台服务已停止”；重新双击启动后自动恢复 | — | ISSUE-0015 |
| 6 | 回合没有回应的提示 | 用假 ACP Agent 演示即可（真实 Agent 很难稳定复现）；如果 Claude 额度又用完，顺便看真实表现 | — | ISSUE-0022 |
| 7 | 带截图的对话 | Claude、Codex、CodeBuddy 各 Ctrl+V 一张截图，问“图里写了什么”；再选一个 `vision === false` 的模型（如果有）看是否被拦下 | — | — |
| 8 | 统一选择器 | 三家各换一次模型和思考强度（CodeBuddy 的“自动”）、Claude 换一次账号（需要第二个账号时和第 3 项一起做） | — | — |

做完：通过的关单（时间线写验收记录的位置和提交哈希）；不通过的修，修不了的开新问题单。

### 9.12 测试清单（默认 `npm test` 里）

| 包 | 新增 |
|---|---|
| protocol | `prompt` 只有附件、只有文字、两者都没有（应失败）；`AttachmentInfo`、`tool.update`、`ModelInfo.vision` 正反例；`visionOf` 的三种来源；老事件（没有新字段）仍然通过 |
| adapters | `quotaHint` 补验原文与 3 条正例；`TEXT_ERROR_PATTERNS` 的命中与不误判；`tool_update`（标题变化）；`session/prompt` 的 content 数组（文字 + 图片 base64 + resource_link + 小文本 resource）；没声明图片能力时拒绝；fake 适配器回复图片信息 |
| gateway | 上传：类型按文件头判断、SVG 当文件、可执行文件拒绝、20 MB 上限、每任务 50 个上限、文件名清洗、`GET` 的响应头；发送：附件不属于这个任务、图片发给不能看图的 Agent、`deferPrompt`；清理：24 小时未引用删除、删任务删目录；无回应：60 秒提示、提示替换不堆叠、10 分钟自动取消、等待审批不计时；退出记录与 `lastExit`；致命 / 启动 / 任务 / HTTP / WebSocket / 订阅者错误终端脱敏和附带对象省略；迁移 v5 |
| web | `flush.ts` 调度；`ws.ts` 的 `down` 状态；`picker.ts` 的显示和行为；`attachments.ts` 的筛选、命名、提示；`core.ts` 处理 `tool.update` 和带附件的 `message.user`；没有凭据时不发需要令牌的请求 |

### 9.13 验收记录

写 `docs/acceptance/step-1.3.md`（模板 `.agent/templates/acceptance.md`），包括：8.1 完成标准逐条打勾；9.11 每一项的真实结果（含消息条数和费用）；自动测试、类型检查、构建的结果；浏览器里的操作步骤和截图（截图放 `docs/acceptance/assets/`）；没通过、没验证的项和问题单。

### 9.14 开发顺序

1. 协议（9.6 的错误码、9.7 的 `tool.update`、9.9.1 全部）和测试。
2. 适配器：E、D、9.9.3；契约测试。
3. Gateway：C、B、9.9.2、迁移 v5；集成测试。
4. 网页：A、B 的界面、F、9.9.4、H 的 1 和 2。
5. `npm run typecheck`、`npm test`、`npm run build` 全部通过后，开发预览里用演示 Agent 把界面走一遍（截图）。
6. 9.11 真实补验（和用户约好时间），9.10 第 3 项，写验收记录，关单或开新单。
7. 本次按用户明确要求直接在原分支 main 分段提交，不再新建分支；用户后续已明确要求提交推送，按该授权推送 main，不改写历史。提交格式沿用 `.agent/commit-convention.md`，每个代码提交均通过测试。

### 9.15 用户澄清：第三方配置与工作台独立 Agent（2026-11-08）

用户要求：无论哪家 Agent，都使用它们自己的设置，工作台不替换或更改其 API、登录；工作台有自己的一套 Agent 使用自定义 API。添加自定义模型保留原有认证和模型。配套设计为 design.md 6.4、ui-design.md 5.5 / 6.5；实现缺口见 ISSUE-0029。

#### 已确定的边界

1. 第三方 Agent：沿用自身配置，通过自身能力报告模型（包括其已配置并暴露的自定义模型）；工作台只做任务会话操作，不注入工作台 Key / Base URL，不代登录、登出或替换账号，不读写、复制凭据文件。
2. 工作台独立 Agent：单独的执行者，使用工作台管理的 API 服务与模型；有自己的会话、工具与审批。现有演示 Agent 不算独立 Agent 实现；将第三方进程换成 API 认证也不算完成。
3. 服务、模型分别管理：添加服务和添加模型均为追加，不覆盖原认证、模型或默认选项。第三方模型与工作台模型目录不串用。API 失败不回退第三方订阅或另一服务。
   - 2026-11-08 用户补充：必须支持多个 API 服务与多个模型，自动识别上下文大小、图片、思考强度等能力，参考 CCSwitch；固有能力与选型按专项调研补齐，见 9.16。
4. 工作台配置仍通过 `/api/v1` 管理，Key 使用 DPAPI；所有新类型只在 protocol 中定义，并保持协议只增不改。客户端不直连上游服务；默认测试离线、不启动真实 Agent、不花钱。
5. 旧的工作台测试账号停止使用，列明来源与状态；其迁移 / 清理只涉及工作台自己的数据，不读取或操作第三方凭据。测试账号尚未清理时必须明确记录。

#### 调整顺序与实现缺口

1. 本次先同步架构、界面设计、计划、真实验收和问题单；保留历史结果，停止旧认证补验。
2. 整改第三方适配器与管理界面，移除工作台替换其 API / 登录的入口和启动注入链路；增加回归测试，保证沿用软件设置、任务内换模型不改全局默认。
3. 为独立 Agent 补充具体执行器方案：可复用独立引擎或实现工作台执行逻辑，但必须满足上述配置与认证隔离。引擎、首批上游协议、工具执行和迁移规格尚未确定，不因本次需求澄清擅自安装引擎或引入依赖。
4. 按协议 → 执行器 / Gateway → 网页 → 自动测试 → 演示 → 真实补验实现。新增真实调用先更新消息预算与费用并获得用户同意；本轮已有消息仍计入原上限，不自动重发。

#### 新验收边界

- 接入第三方 Agent 前后，其自身认证、API 配置及原有模型保持不变；只通过软件自身状态与会话能力核对，不读取凭据文件。
- 工作台独立 Agent 在不依赖第三方订阅认证的条件下，通过自有 API 服务完成一次短对话和一次可拒绝的工具审批；出错不使用其他账号兜底。
- 添加第二个自定义模型后，第一个模型和原服务仍可选；默认值仅在用户明确设置时改变，密钥不出现在接口读取结果、日志、事件和截图中。
- 工作台服务与原有第三方配置相互独立；删除工作台测试服务的清理范围明确，第三方登录和模型保持不变。删除策略未落实不记为通过。
- 类型检查、默认测试、构建及界面实操均通过；按实际完成范围记录。第三方原生配置界面与 Agent 管理原型已验证，独立执行器及其服务 / 模型管理界面和原型仍标记未验证；不沿用早期“所有界面尚未调整”的状态。

#### 第三方边界整改接口与迁移（2026-11-08）

- AgentInfo 可选追加 `usesNativeConfig`；真实第三方适配器返回 true、`authMethods: []`。管理页显示软件自身配置说明，模型和强度仅来自原生会话能力，不展示工作台认证切换。
- AgentProfile 可选追加 `retired`。原版本保存的第三方非本机账号只读保留，标为停用，不出现在任务选择器；默认解析只选择本机配置。创建、编辑、登录、测试和刷新旧账号均返回追加的 `agent.native_configuration`（409），在读写密钥或启动进程前阻断。
- 若旧任务上一个会话曾使用停用账号，即使任务的 profileId 为空，也阻止恢复；不悄悄改用本机登录计费。旧任务、会话和密钥不自动删除或迁移。旧删除逻辑会把任务改到默认账号，先停用该清理入口；具体清理方案继续由 ISSUE-0028 跟踪。
- 启动第三方进程保留其 API、认证和配置目录环境，只清理工作台旧认证请求及宿主嵌套会话标识。工作台不创建第三方配置目录；会话换模型基于完整继承环境合并，保留原 provider，无法解析配置时停止。原有任务权限保护和用户设置来源不因整改而放宽。
- 本次只完成第三方边界这一段；AI Console 独立 Agent 的执行器与自有 API 配置功能仍待实现，不能以移除旧入口代替整体完成。

### 9.16 独立 Agent 专项调研后的需求细化（2026-11-08）

用户明确要求多个 API、多模型及上下文 / 图片 / 思考强度等自动识别，并授权多路子智能体调研。成果见 [独立 Agent 总报告](../research/independent-agent.md) 及其三个专项报告。以下补充目标与验证门槛，未把源码调研当作实现完成；具体共享类型、路由、数据库迁移和引擎版本须在离线验证后补成可实施契约。

#### 配置与模型能力

1. API 服务与服务内模型分别管理。相同模型 ID 可在两个服务下具有不同能力；任务固定所选服务、模型、协议及配置修订。创建 / 导入 / 刷新按主键追加或合并，不替换用户已有模型、手动值及默认项；切换默认值是明确的单独操作。
2. 先读取所选上游的有据元数据，随后按精确的服务 / 协议 / 套餐 / 模型匹配官方规格和公共目录。字段独立保留自动值、人工覆盖、来源版本、日期、适用范围、冲突和过期状态。目录和示例地址不参与凭据路由，也不触发安装、脚本或工具执行。
3. 至少表达总窗口、最大输入、最大输出、图片 / 模态、工具调用、推理控制、流式与 usage。布尔能力区分支持 / 不支持 / 未知，数值未知保持 null；思考开关、effort 枚举、预算各有语义，不能猜同一套档位。保留已有 ModelInfo 字段，仅追加可选信息，所有新类型只在 protocol 定义。
4. 当前协议、执行器和权限与模型能力共同决定可用操作。模型声明不能启用尚未实现的传输或工具。切换模型后重新校验参数、图片与预算；缺失元数据不自动得出不支持，兼容默认也不包装成已支持。
5. 发现和刷新不发送模型消息，不以长上下文或图片试探测极限。design 6.6 原有用户决定的“模型资料联网调研”是独立后台任务，使用其明确选定的服务与预算，单列调用；不把它混入元数据刷新，也不取消原有需求。真实能力验证必须另列目标、条件、上游请求次数和费用，等待用户授权；一次成功只能记录该样本成功。默认 npm test 使用固定 fixture 与假模型，不能请求实时目录或启动真实 Agent。

#### 固有能力与接入门槛

- 首个可用独立执行器应实现完整工具循环、项目规则与搜索读取、受控修改和冲突检查、经审批的命令 / 验证、取消与进程树收尾、持久化恢复、可回查压缩、附件、状态和用量。不能用仅聊天、假文件改动或只有调用工具的样例代替。
- 复用已有 Gateway 任务 / 事件 / 审批 / DPAPI；执行器、模型传输、会话记录、工具环境分开。工具不得继承工作台服务密钥，不能读取第三方凭据或自动执行项目 hooks。候选 SDK 不默认加载 CLI、原生工具、登录发现、用户扩展或全局配置。
- 引擎选择先做离线假模型验证，检查协议流、审批、拒绝无副作用、取消、恢复、服务密钥与地址不回退。通过后才确定依赖和精确版本；维护与许可证核查不等于运行验证。自建和复用的对比见专项报告。
- 任意命令的 Windows 文件 / 网络权限隔离单独验证；cwd、环境白名单和审批不能代替系统沙箱。未实现、未验证时明确实际保护范围，不能声称工具无法访问工作区外文件。
- worktree / 合并 / 回滚沿用 1.5，跨 Agent 交接和项目记忆沿用 1.6，MCP / Skill 与专用游戏工具沿用能力中心计划；分别标记状态，不宣称模型 API 天然具备这些执行能力。

#### 新增离线与界面验收

| 范围 | 必须覆盖 |
|---|---|
| 多服务 / 多模型 | 两服务各两个模型；重名 ID 隔离；追加与刷新保留原项、人工 false、默认值；停用 / 删除不让任务换服务计费 |
| 能力发现 | 只含 ID、完整字段、分页、空字段、未知 schema、坏条目、缓存过期、同级冲突、目录失效、准确匹配和无法匹配；手动覆盖可恢复自动值 |
| 协议与预算 | 不同 API 的窗口语义 / 推理参数；图片与工具三态；换模型重新校验；流中断 usage 不计为零；工具调用与结果成对 |
| 执行循环 | 假模型驱动真实临时文件搜索 / 修改与命令；审批拒绝未执行；旧内容冲突不覆盖；输出截断有提示；预算 / 调用次数上限可见 |
| 取消与恢复 | 流式、命令、审批期间取消或重启；不残留进程，不自动重放副作用不明的工具，保留拒绝理由与原始记录 |
| 网络与凭据 | `/api/v1` 令牌 / Host / Origin；密钥仅用于所选服务；目录不接收凭据 / 任务，不改变请求目标；重定向与恶意目录不能外泄密钥或执行内容 |
| 界面 | 添加两服务、批量 / 手动加模型、查看能力来源、刷新冲突、手动修订、换模型更新强度、工具审批、停止和恢复均实际操作 |

第 9.12 原清单仍需满足；本节是新独立 Agent 的补充，当前均未记为通过。实际实现和真实补验继续追加 step-1.3，ISSUE-0029 保持 investigating。

#### 2026-11-08 第一轮离线验证进度

新增开发验证脚本 `scripts/dev/verify-independent-agent.mjs`，仅加载忽略目录中固定的 Pi 1.5.0 候选。27 项假模型与临时文件场景通过，覆盖三种模拟协议、工具续传、部分审批 / 取消 / 恢复接缝；具体结果与八组门槛缺口见 [step-1.3](../acceptance/step-1.3.md#独立执行器第一轮离线验证2026-11-08)。这是候选验证进展，不是正式引擎选型通过；项目运行依赖未变，独立 Agent 未实现。SDK 默认参数转换、error 终态、缺 usage 零值及 Messages beta 路径的正式适配由 ISSUE-0030 跟踪；真实命令进程树、崩溃恢复、路径与上下文等验证仍须继续。

### 9.17 独立工具执行与恢复的基础契约（2026-11-08）

这是 9.16 门槛的实现细化，不代表引擎已选定或正式独立 Agent 已开放。先实现不依赖 SDK 的 Gateway 命令执行与持久意图，再与模型循环、审批和界面整合。

- protocol 只追加 IndependentCommandSpec / Outcome / Result、IndependentToolIntent / State / Record。命令为程序与 argv、时限和输出上限；严格校验原始值，不接受调用方夹带环境和工作目录。Gateway 提供并校验绝对程序、工作区与私有配置目录；命令不经过隐式 shell。
- 工具记录绑定 task / session / turn / call 和规范化输入 SHA-256，重复身份但输入或工具不同报冲突。先 pending，再审批；执行只能原子地从 approved 进入 running。终态不可被晚到结果覆写；拒绝或取消前的操作不能执行。
- 持久记录只保存身份、指纹、状态、进程身份和无正文的结果概要；不保存 Key、附件正文、原始 argv 或 stdout / stderr。模型上下文与工具完整结果的持久化另行整合，不能把本表当作已完成会话恢复。
- 新迁移 v6 只追加独立工具表，旧迁移不改。恢复将遗留 pending / approved / running 标为 interrupted，保留已完成终态；不在恢复函数中启动或重放命令。待核对副作用保持未知，不自动重试。
- Windows 命令宿主采用 Job Object，并先将宿主纳入带 KILL_ON_JOB_CLOSE 的作业，再启动获准命令；普通子孙由作业收尾，父链中途退出也不能仅依赖递归枚举。宿主进程登记持久化完成后才通过 stdin 发启动数据；取消、超时、输出超限和父进程断开均停止作业。行为须由本机测试证明，不能仅凭 API 设计记为通过。
- 宿主将子进程 stdout / stderr 编码为数据帧，与 started / exit / host_error 控制帧区分；命令正文无法伪造宿主结果。正常非零退出与宿主中断、命令未启动分别表达，不能单靠宿主退出码把 125 猜成启动失败；输出上限统计解码后的原始字节，不把传输编码长度算为工具输出。
- 工作目录、私有 HOME、环境白名单和作业对象只处理配置与进程生命周期，不是文件 / 网络沙箱；不承诺恶意命令无法访问工作区外文件。服务 Key 不进入命令环境，输出只返回工具调用方，不自动进入日志 / 事件；正式权限与内容展示仍须后续集成。
- 验证覆盖正常 / 非零命令、参数边界、输出超限、取消与超时、真实子孙进程、命令父进程先退出、宿主被结束、登记失败前不启动、父进程断开、跨进程重开数据库与持久化故障位置。本轮阶段性通过的项目追加到 step-1.3，不开放新的真实调用。

Windows 机制依据：[Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)、[CreateProcessW](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-createprocessw)。作业不替代权限隔离，WMI 创建等绕开普通继承链的路径仍需单独处理，不能扩大进程测试的证明范围。

#### 2026-11-08 基础组件实现进度

已在 Gateway 落地 command-host / commands / command-tool / tool-journal 及迁移 v6；35 项新增默认测试覆盖本节所列普通进程生命周期、严格审批绑定、持久化故障与跨进程恢复。实际结果见 step-1.3 新增节。未接入正式任务 / 审批 API、模型循环、完整会话与界面，不能把这一段视为 9.16 八组门槛整体通过。正常退出尝试删除当次私有 HOME；崩溃或清理失败遗留目录的后续管理尚未接入，仍由 ISSUE-0029 跟踪。

### 9.18 独立服务、模型与能力目录的实现契约（2026-11-08）

按 9.16 的多服务 / 多模型要求实现工作台自己的目录，不复用第三方 profiles。首批配置协议为 chat_completions、responses、anthropic_messages；保存这些协议不表示模型执行路径已经就绪，具体运行与请求语义继续按离线门槛接入。

- protocol 追加 IndependentService / Model、创建 / 修订请求、能力字段 / 证据 / 解析结果、默认选择和任务绑定；旧 AgentKind / ModelInfo 不改变。hello 分别报告 independent.catalog 与 independent.runtime，配置能力不能冒充可执行任务。
- 路由前缀为 `/api/v1/independent`。services 支持 GET / POST，services/:serviceId 支持 GET / PATCH / DELETE；其 models 支持 GET / POST，models/:modelId 支持 GET / PATCH / DELETE，PATCH models/:modelId/overrides 管理人工值。GET / PUT default 显式读取 / 设置 / 清空默认选择；不因添加、导入或失败自动选第一个模型。普通列表返回 items / nextCursor，目录先限制最多 100 个服务、每服务 500 个模型，完整返回且 nextCursor 为 null。
- 服务保存名称、协议、地址、鉴权方式（api_key / none）、API 版本、provider 身份与套餐、启用状态。地址只接受无用户信息 / 查询 / 片段的 HTTPS，显式本机服务可用 HTTP；不从目录改变目标。Key 只写，复用 DPAPI，读取只含 hasSecret / secretHint。无认证必须明确选择 none；缺 Key 的 api_key 服务不能运行，不使用环境变量兜底。
- 新迁移 v7 只追加独立 services / models / task bindings。服务 revision 用于乐观并发，configRevision 只在路由 / 凭据 / API 版本 / provider / 套餐变动时增加，重命名和启用不改变能力范围；模型独立 revision。密钥异步加密后再次核对 revision，冲突时清理本次新密文，不覆盖其他请求。删除只触及工作台本服务和密钥；任务绑定存在时拒绝删除，不改绑其他服务。停用和配置修订导致原绑定失效，后续运行须明确核对，不悄悄换路由。
- 模型以服务内原样 remoteModelId 唯一；本地模型 ID 不透明。添加重复 ID 幂等返回旧模型，保留名称、人工值、启用和默认选择。没有路由允许远端模型数据夹带 auth / URL / 包名 / 执行模板。
- 每个能力字段独立存值和证据：contextWindow / inputLimit / outputLimit、图片 / 模态、工具 / 流式 / 流用量 / 结构化输出、thinking / canDisable / effort 列表 / 默认 effort / 预算上下限。数值或布尔未知保留 null，不补猜测窗口或通用档位。证据绑定服务、configRevision、协议、API 版本、provider、套餐和远端模型 ID，含来源 / 版本 / 原字段路径 / 获取与失效日期。
- 人工覆盖按字段保存，null 清除此字段覆盖、恢复自动值；刷新不删除覆盖。自动优先级为 endpoint → official → catalog；observation 只保留有限样本，不当作通用能力。先选适用范围，再按来源优先级，同级内优先新鲜证据；低级目录即使较新也不能覆盖高级接口声明的限制。同级不同来源冲突返回未知并标 conflict，不能取最后下载或最大窗口。选中级别只有过期证据时保留值并标 stale；旧 configRevision 的证据保留可查但不生效。
- 来源证据入口先供 Gateway 内部的已校验元数据适配器使用，不给客户端提供伪装接口声明的写入入口。相同范围、来源种类、URL 和字段路径的刷新替换该来源当前值，其他来源保留；每字段最多 16 个来源，限制存储体积。未来发现解析器须覆盖坏条目、分页、未知 schema 与安全网络边界；本段不启动网络元数据刷新或付费探测，不把手填目录记成自动识别已完成。
- `independent.catalog_changed` 全局事件只带 scope / action / serviceId / modelId；变更与事件先持久化，再通知。每个 REST 请求继续经过令牌 / Host / Origin。凭据不进事件、审计详情或错误原文；审计仅身份。正式网页配置进度见下，在线发现和模型循环仍须后续实现并实操验收。

验证至少覆盖两服务各两个模型 / 重名 ID、追加与重复添加不覆盖、人工 false / 清除 / 多源冲突与过期、范围变动失效、默认项不自动改变、密钥加密 / 轮换 / 并发冲突 / 失败脱敏、任务绑定阻止删除与不回退、迁移保留旧表，以及每组路由的鉴权和事件内容边界。

#### 2026-11-08 后端实现进度

目录 REST、存储 v7、逐字段证据解析、手动修订、默认选择与内部任务绑定已实现；配置 API 不进行上游发现、模型调用或第三方凭据操作。内部 credentials 仅按固定任务绑定解密所选服务 Key，解密后再核对修订，不从环境或其他服务兜底。REST 变更审计含设备 ID 和条目身份，不含配置正文。事件与业务在同一事务落盘，使用提交后通知；嵌套事务以保存点保护，外层回滚不发布事件（ISSUE-0031）。25 项新增默认测试的结果见 step-1.3。实际 DPAPI 仍复用原 SecretService，本段测试使用内存密钥存储；正式 GUI、在线发现、付费能力验证和独立执行器均未在本段实现或验收。

#### 2026-11-08 网页目录实现进度与并发补充

- Agent 管理页单列独立配置区，不扩展旧 AgentKind 或将未完成执行器加入任务选择器。多服务、三种协议、每服务多模型、编辑 / 停用 / 删除、显式设置 / 清空默认值、全部 16 字段能力与来源、逐字段人工覆盖 / 恢复自动已接入同一 REST。密钥密码框只写，读取只显示加密状态与 hint；修改鉴权为 none 前明确确认清除原 Key。
- 目录事件与重连触发 REST 重读；迟到快照不能覆盖后发请求或离开页面后的状态。刷新不重置打开中的编辑表单。写冲突不重试、不覆盖、不清输入；用户明确载入最新版本后重新编辑。高级范围变化保留旧证据可查、显示不生效。
- PATCH overrides 追加可选 expectedConfigRevision（协议只增不改），正式网页始终传入；事务内同时校验模型 revision 和服务 configRevision。否则服务路由改变但模型 revision 不变时，旧能力表单可能将人工值写入新范围（ISSUE-0032）。旧调用不传仍兼容，不宣称所有旧客户端获得此保护。
- 浏览器实操、默认自动测试和限制逐项记录在 step-1.3。原型同步多服务 / 模型及手动能力演示，不收集密钥、不联网。在线获取列表 / 元数据识别、付费能力验证、任务模型绑定确认界面、完整独立执行循环与恢复仍未验证，不关闭 ISSUE-0029 / 0030。

### 9.19 独立模型发现、预览与导入契约（2026-11-08）

本节实现 9.16 的元数据发现入口，不等于开放独立执行器。配置网页以外的任务、付费验证与第三方认证边界不变。

- protocol 仅追加 `independent.discovery` 功能开关、发现请求 / 快照 / 状态 / 候选与导入类型、`independent.discovery_failed` 错误码。新增 GET / POST `/api/v1/independent/services/:serviceId/discovery`、POST 其 `models/import`；全部继续统一鉴权。客户端不能提供能力证据、路由或认证模板。
- GET 只读持久缓存，打开网页或弹窗不发上游请求；POST refresh 显式携带 expectedConfigRevision / includeCatalog。迁移 v8 只追加 discoveries 表，每服务保留当前规范化快照、固定失败摘要和尝试时间，不保存响应原文或凭据。TTL 24 小时，失败保留旧快照并标不可导入；配置修订变化、快照过期或身份不同同样禁止导入。每服务同时只允许一次刷新，成功后间隔至少 10 秒、失败后至少 30 秒，不自动重试；重启保留缓存和退避。退出取消在途读取，不落盘迟到结果。
- 请求仅在用户保存的基础地址下追加 `/models`；Chat Completions / Responses 使用本服务 Bearer Key；Messages 使用本服务 x-api-key 和明确配置的日期格式 anthropic-version，limit=100 / after_id 分页，不自行修改保存版本。Messages 最多 10 页，合计最多预览 500 模型，截断或坏条目有提示；未知分页只保留本页并提示，绝不跟随远端 next / links。所有服务请求与可选目录总计最多 11 次；每次最多 15 秒，刷新整体 30 秒，不发推理消息。
- 标准 OpenAI 模型列表只取 ID / 名称，不从名称或任意扩展猜能力。Messages 的 2026-10-21 声明将 max_input_tokens 记为最大输入、max_tokens 记为最大输出；image_input / structured_outputs / thinking 的显式布尔值及完整 effort 档位按字段解析，不将最大输入当总窗口。其他 Messages 版本只识别 ID 并提示。DeepSeek / OpenRouter 的专有扩展仅在对应官方地址与已接入协议解析；前者使用 context_window / max_output_tokens / modalities / effort，后者取模型顶层 context_length / modalities 和显式 tools 支持，不将 top_provider 限制套到实际账号。
- 可选公共来源仅固定 `https://models.dev/experimental/v2.0/api.json?type=chat`。v1 丢失协议语义，不降级采用。按 providerId、原样模型 ID、协议键及完整基础地址精确匹配；未实现的 api.path、模板地址、缺 provider、配置了目录未说明的套餐 / 独立 API 版本时不套用。只补 limit / 模态（包括 image MIME）/ tools.supported / structured_output / stream_usage / reasoning.supported / effort / 明确的默认 effort；开关可否关闭、预算单位及一般 streaming 未核实时留未知。目录仍是 catalog 等级，不能覆盖接口或人工值，更不能决定网络地址或加载 SDK。
- 公共客户端无服务 Header / Cookie / 任务 / 文件，固定 HTTPS 443 / 路径 / 参数，不走代理环境与全局连接池。服务只用选中服务凭据；连接前校验 DNS 全部地址，直接用同批已验证地址建立连接。拒绝私网、链路本地、保留地址、IPv4 映射绕过和重定向。明确配置的 localhost 或本地 / 私网 IP 仅在该服务原地址例外，不允许普通域名解析到私网扩大范围；localhost 只连回环。
- 响应须为 HTTP 200 JSON；头部最多 16 KiB。压缩前与解压后分别限制：服务 4 MiB、公共目录 16 MiB；JSON 深度最多 24，服务最多 50 万节点、目录 100 万节点，拒绝危险原型键，坏压缩 / 截断 / 超限整体拒绝。公开目录当前约 9.6 MB，50 万节点不足，100 万节点经本机真实匿名读取验证；不因失败取消限制。证据沿用已有无查询 URL 协议，分页参数不作来源身份，实际目录固定筛选由本地解析器版本限定；来源版本含解析器标识和响应 SHA-256，摘要不等于发布者可信证明。
- 导入携带服务配置修订、服务器快照 ID 与唯一勾选模型 ID。事务内核对范围 / 新鲜度后按服务内原样 ID 追加或合并，仅接纳服务器保存的规范化来源；保留已有名称、启用、默认和人工值，不能把其他服务的同名模型合并。任一项失败全批回滚，事务提交后才通知目录变化。
- 正式弹窗显示当前地址 / 修订、上限、缓存日期、截断 / 失败、候选来源和当前值，支持搜索 / 勾选 / 全选筛选结果 / 清空 / 批量导入。获取和导入均明确点击，错误聚焦，Esc 返回入口；409 后保留勾选但锁定旧提交，用户明确载入最新配置后清空勾选、重新获取。原型只演示虚构数据，不联网。

默认测试须覆盖安全 HTTP、精确字段语义、只含 ID、坏条目与未知结构、分页 / 上限 / 重复、缓存 / 退避 / 重开、范围变更 / 并发 / 退出、凭据隔离、批量原子回滚、人工覆盖与默认保留及三组新路由鉴权；GUI 验收与真实服务未验证项单列到 step-1.3。本段没有 SDK / 新依赖、后台定时发现或 ETag / 304 重验证；这些不是已验收能力。

### 9.20 独立执行循环与完整会话的基础契约（2026-11-08）

按 9.16 的工具循环 / 恢复门槛实现 Gateway 自有控制层；候选 SDK 只能作为后续模型传输适配器，不能拥有审批、重试或自动工具执行权。本节不因内部假模型运行成功就开放正式独立 Agent，也不提前决定 Pi 依赖。

- protocol 仅追加用户 / 助手 / 工具消息、严格 JSON 工具调用、可空 usage、回合预算与终态、带链式摘要的原始消息、压缩检查点和内部 driver 契约。附件只存 attachmentId 引用；签名 / 上游 item ID 续传资料只由适配器编码，绑定原服务，不进入事件或审计。未知 usage 不转换为零；工具参数保持原值，由实际工具的严格 schema 再校验，不使用 SDK 自动转换。
- 新迁移 v9 追加回合、原始会话记录与压缩检查点。回合绑定任务 / 会话与原模型配置快照，保留系统提示、调用次数、输出 token、预算、阶段与原因；每会话同一时间只允许一个运行回合。运行器先原子取得持久所有权，其他实例不能重复发请求。调用计数先落盘，助手完整回复落盘后才执行工具，工具结果落盘后才请求下一轮；任何持久化失败向上抛出，不伪装完成或自动重试。
- 工具调用 ID 在同一回合唯一，结果按声明顺序且名称 / ID 对应；每项仅派发一次。工具 driver 负责连接既有审批与工具意图，循环不自动批准或绕过它。工具拒绝 / 错误作为配对结果回给模型；取消、预算或恢复时为尚未完成的调用补充明确未完成结果，不把副作用不明记为成功，也不自动重放。
- 每次模型 / 工具操作前核对固定绑定，停用或修订停止本轮，不改用默认模型或其他凭据。maxModelCalls、maxToolCalls、maxOutputTokens、整体时限与本地上下文 JSON 字节上限独立执行；字节限制不是模型 token 窗口。输出 token 不明时不得自动继续下一次计费请求，完整最终回复仍可保留其未知用量。实际货币费用、模型 token 估算和图片参数继续由正式传输 / 任务层实现。
- 原始消息顺序编号并以 SHA-256 链校验，不覆盖旧消息。会话最多 2000 条 / 24 MiB，每条最多 2 MiB；到界暂停，不能默默丢历史。显式压缩只在无运行回合且完整终态回合边界建立检查点，记录原始截至 seq / 摘要与 summary，保留全部原文可回查；不截断工具调用 / 结果对。此接口不暗中请求总结模型，也不声称已验证模型总结质量。
- 恢复仅在旧运行器与命令收尾后由宿主明确调用：将遗留回合标为 interrupted，补齐未完成工具的中断结果、释放旧所有权，保留原请求尝试和未知用量；不自动继续请求或执行。取消会触发 driver 的 AbortSignal，迟到回复不得覆写终态。driver 必须实际遵守取消并关闭资源；循环的迟到隔离本身不证明上游停止计费或命令已结束。
- 默认测试使用假 driver 与真实临时数据库 / 命令，覆盖工具多轮、参数不转换、拒绝无副作用、调用 / 输出 / 上下文 / 时限预算、未知用量、绑定变更、双实例、数据库故障、跨进程恢复、工具配对、原始记录与压缩回查。正式三协议传输、文件搜索 / 冲突修改、项目规则、真实附件、网页审批 / 恢复尚须另行接入和验证，不修改 independent.runtime=false。

#### 2026-11-08 内部循环实现进度

conversation / turn-engine 与迁移 v9 已实现，新增 42 项默认测试通过：包括 4 个跨进程崩溃位置、三处持久化故障、真实临时命令允许 / 拒绝 / 取消与接近 24 MiB 的原文保留。工具取消必须等待 driver 实际收尾，期间不释放会话运行资格；首次模型回调前已登记活动项，关闭不会漏过首轮。模型请求的迟到隔离不代替传输资源关闭。请求前为最大回复与 64 项中断结果保留容量，不能压缩后绕过原始记录上限。driver 的正式三协议接入、文件工具、项目规则、附件、完整网页仍未实现；SDK 候选未选定、无新增依赖，本段完整验证结果追加 step-1.3。

### 9.21 独立项目文本工具、规则与修改凭据（2026-11-08）

这是 9.16 工具闭环的内部实现细化。先连接 Gateway 自有文件 driver 与既有循环，再接正式模型传输和网页审批；不开放 independent.runtime，不加载第三方 CLI 配置或认证。

- protocol 只追加文件定位 / 读取 / 搜索、创建 / 替换、私有审批正文、规则、修改结果 / 凭据及固定宿主 IPC 类型；既有工具记录只追加可选 fileOutcome，旧命令记录不出现此字段。迁移 v10 只追加结果列与文件凭据表，不改旧迁移和会话原文。没有新 REST 路由或事件；后续对私有审批正文的按需读取必须继续走受鉴权 `/api/v1`。
- 路径只接纳工作区内的正斜杠相对路径，拒绝遍历、空段、ADS、设备 / UNC、Windows 保留名及尾点 / 空格。受保护目录包括各家 Agent 配置、凭据常见文件 / 扩展、.git、.aic-data；实际 Gateway 数据目录按配置排除，不能仅靠目录名。仅访问本机普通磁盘目录，根目录不得为磁盘根或凭据目录。所有安全测试只操作临时虚构夹具，不读真实凭据。
- 定位采用有界目录枚举，仅返回普通单链接文件；默认跳过生成目录、重解析点和私有目录。深度最多 32、枚举最多 10000 项 / 30 秒，最多返回 2000 路径且路径 JSON 合计约 63 KiB，截断显式标记；目录元数据枚举本身不是系统沙箱。内容仅通过固定 Windows 宿主读取，单文件最多 512 KiB，UTF-8 严格解码、不含 NUL；返回原始字节 SHA-256、文件身份、BOM / 换行、行号和截断。每次读取最多 1000 行 / 64 KiB 文本，不把截断后的文本当完整修改基准。
- 内容搜索为按行字面匹配，支持明确大小写开关，不执行项目程序、正则或钩子。单批最多 2000 文件 / 16 MiB，最多 200 命中；每片段最多 1000 字符，所有片段合计最多 64 KiB。二进制、超限或不可安全打开的文件跳过并计数，截断明确。片段围绕首次命中，不能返回长行开头而漏掉实际命中。
- 规则从根 AGENTS.md 到目标父目录依次读取，最多 33 文件 / 合计 256 KiB，缺失允许，其余失败标不完整。文件摘要和顺序形成规则指纹；仅作为模型指令文本，不执行其中命令 / hooks，也不读取用户级 Agent 设置。规则不完整不得准备修改。规则在准备和执行前分别重读；这不是跨多个规则文件和目标文件的原子事务。
- 创建不得覆盖已有目标，只有明确 createParents 才创建缺失父目录；替换必须携带原始字节摘要和仅匹配一处的原文，重叠匹配也拒绝。替换字符串按字面处理，保留原 BOM 和未修改部分的换行；最终仍限制 512 KiB。Gateway 审批绑定严格参数、工作区身份、规则指纹、审批基准及前后摘要，任何变化重新审批；拒绝与取消不得派发写入，晚到放行失效。模型参数不能提供绕过审批策略。
- 固定 PowerShell / C# 宿主由仓库可信代码提供，复用既有命令作业和私有环境；模型不能指定宿主脚本。请求正文只在本次私有请求文件与管道传输，不进入 argv、事件或日志。启动前登记 PID；操作结束后等待作业收尾并清理本次请求，崩溃遗留清理仍由 ISSUE-0029 跟踪。每次宿主最多 30 秒 / 1 MiB 输出；没有新增依赖或全局安装。
- 宿主以目录句柄固定从磁盘根到工作区及目标父目录，拒绝重解析点；以最终路径和文件类型核对实际文件，拒绝既有多硬链接。已有目标只申请读取与 DELETE、仅共享读取，在同一只读句柄核对摘要，始终不改旧 inode 的正文。新建同目录随机 `.aic-stage-` 文件使用 CREATE_NEW，先设置 FileDispositionInfo 的 delete-pending，再通过 FileStandardLinkInformation 验证可访问链接为零、含 pending 的总链接为一、非目录；任何不支持或不满足都在写正文前拒绝。屏障后才写入并 Flush(true)，清除屏障后绝不再写正文。不是 FILE_FLAG_DELETE_ON_CLOSE，也不是在原位写入前多查一次链接数。依据 [MS-FSA 删除标记](https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-fsa/386d9ec5-e0f6-4853-b175-c05be01419e0)、[新增链接算法](https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-fsa/891bb8eb-89f8-46ca-80b7-9f5d4e8b5583) 和 [总链接信息](https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-fscc/a459c580-db65-4e49-bbb5-562268ae271a)；本机 NTFS 夹具实测不代替全部文件系统验证，也不提供任意命令的文件或网络隔离。
- 替换将旧目标经持有的句柄移到随机 `.aic-old-` 名，再清除暂存 pending、经句柄重命名到目标；所有重命名 ReplaceIfExists=false，并核对最终路径。成功后仅删除旧保留名；竞争者占名时不覆盖。两次移名**不是崩溃原子事务**，可能留下缺失目标、旧旁路文件或已封存的暂存文件；旧目标已移走或新目标已发布后的错误返回 interrupted，保留人工核对，不自动恢复。暂存和保留前缀在定位、读取与修改策略中均拒绝，不让模型自行重放或恢复。路径缓冲区按 [FILE_RENAME_INFO](https://learn.microsoft.com/en-us/windows/win32/api/winbase/ns-winbase-file_rename_info) 设置不含 NUL 的长度，并额外提供 NUL 终止。
- 替换复制原所有者、组和 DACL；验证受保护与继承 ACL 的实际权限字节及保护位，不以 SDDL 自动继承提示位的变化冒充权限变化。不承诺保留 SACL 审计、文件 ID 或原始时间等全部元数据；只读、压缩、加密、稀疏及其他未支持属性拒绝，含 Zone.Identifier 等额外数据流也拒绝，不悄悄丢弃。新建沿用父目录权限。已创建父目录可能保留，正式 GUI 的备份核对和中断恢复另行接入。
- 执行前先提交 running 意图，再在私有 SQLite 专用表原子保存原始 BLOB 与 prepared 凭据，成功才写文件。原文不进入意图概要 / 事件 / 日志；凭据只含任务 / 会话 / 工具、相对路径、工作区和前后摘要、状态与时间。创建的原文为 null。保存原文用于人工核对，不自动回滚、重放或覆盖用户后续修改。成功记 written，不明记 unknown；备份或结果持久化失败向宿主传播，不伪装成功。
- 启动恢复只有在旧宿主收尾后执行，将 prepared 凭据标 unknown，旧工具意图按既有规则标 interrupted；不访问项目文件、不自动修复。工具明确返回 interrupted 时先保存真实结果，再停止本轮模型续传（ISSUE-0034），不能让模型在人工核对前再次请求未定操作。正式网页恢复、备份查看 / 手动恢复及整体启动整合尚未实现，不能宣称用户已能在界面恢复。

默认验证包括严格协议、文本 / 输出界限、字面搜索、项目规则顺序与失败、目录联接 / 硬链接 / 凭据与实际数据目录保护、独占文件冲突、审批前后变化与最终宿主摘要检查、BOM / CRLF / 美元文本、创建与父目录、拒绝 / 取消 / 晚到审批、备份 / 收尾故障、未知状态恢复、v9 迁移及假模型操作真实临时文件闭环。并发补验须使用实际生产宿主源码的临时测试副本，在明确阶段暂停并尝试旧目标新链接、屏障前别名、预开属性 / 零权限 / 文件 ID 句柄的原生普通及扩展 POSIX 链接、屏障后的路径 / ID 打开、封存后的别名、目标抢占及真正取消暂存写入宿主；原生调用须有可用阳性对照。生产代码不得带测试暂停开关。真实断电、其他文件系统、正式模型、真实图片、完整 UI 和付费补验继续单列未验证。

#### 并发硬链接整改与开放边界（ISSUE-0035）

本机反例确认原位写入加共享锁不能覆盖新增别名，因此改为上述正文封存与两阶段发布。旧文件在校验后出现外部别名时仍保留原文，暂存屏障前已有别名则拒绝写，屏障中低权限与文件 ID 旁路须实际拒绝，清除屏障后新增别名不再遭后续正文写入。恢复和目标抢占明确留在未定状态，不用自动覆盖来凑成功。逐项实际验证与修复提交记录到 step-1.3 / ISSUE-0035；当前 driver 仍仅内部，independent.runtime=false 且没有正式文件接口 / 任务入口，系统级命令隔离及正式恢复界面继续由 ISSUE-0029 跟踪。

### 9.22 独立模型三协议传输与私有续传（2026-11-08）

在已验证的自有循环与文件工具之上实现正式传输组件；不因回环假接口通过就开放独立任务。Pi 继续只作调研候选，不引入发行包或认证发现。采用 Node 内置 HTTP 和各协议编码，避免 SDK 默认参数转换、默认零用量和 beta 查询改变已保存路由；无新运行依赖。正式任务、权限、事件和附件服务另行接入，independent.runtime 保持 false。

- protocol 只追加生成选项、工具定义、请求、宿主附件与文本增量类型；旧模型 driver 的 request 既有字段不变，新 tools / generation 可选，新增 waitForIdle 可选。生成选项区分 effort、Messages thinking 模式 / token 预算、流开关及 Chat token 限额字段，不互相转换。工具 schema 必须为有界 JSON 对象，不携带实现、环境或自动放行。
- 每次 complete 至多一个 POST，严格保留基础路径后追加 chat/completions、responses 或 messages。服务 Key 只来自固定任务绑定，发送前后及流回调核对修订，停用 / 改配置停止；不读环境 Key、不用全局代理池、Cookie、目录认证模板或其他服务。Messages 必须有明确日期版本，仅 x-api-key / anthropic-version，无隐含 beta 查询或 Header；另两协议仅用该服务 Bearer。HTTP 状态、连接和解析错误使用固定摘要，不保留上游错误正文。
- 沿用元数据请求的连接时 DNS 全候选检查和固定解析结果；本地例外只来自用户明确保存的 IP / localhost。无重定向、重试或额外能力探测。请求 JSON 最多 24 MiB、响应最多 16 MiB、头部 16 KiB；要求 identity 编码、JSON 或 SSE。默认整体连接时限 120 秒、宿主可选 1～600000 毫秒，仍受回合总时限控制；超时涵盖等响应头和整个响应体。
- SSE 严格 UTF-8，支持 CR / LF、跨片 CRLF、多行 data 和注释；单事件 1 MiB、最多 100000 事件。Chat 必须 finish_reason 加 [DONE]，Messages 必须完成块生命周期、停止原因及 message_stop，Responses 必须完整终态事件且外层类型与内层状态一致，completed 不得同时含 error；EOF 不算成功，不把半截参数交给工具。响应未来无关事件可忽略，未知内容类型 / 工具类型、错误事件、错序或坏 JSON 拒绝。实际工具授权仍由 Gateway driver 和审批决定。
- Chat 使用单一 choice 0 和标准函数工具，逐 index 拼接 name / arguments，原始参数严格解析且不转换类型；流末 usage 单列接纳。标准输出上限字段为 max_completion_tokens，兼容服务可明确选择 max_tokens，不依据模型名猜测。仅在有据 streamUsage=true 时默认开启带 include_usage 的流；无流用量证据则默认完整 JSON，用户明确选流仍可保留缺 usage 的未知结果，不把兼容默认或一次成功写成能力证据。返回的 reasoning_content 仅作为同服务私有续传，不据此自动开启思考。
- Responses 使用 store=false、显式请求 reasoning.encrypted_content，回传原始 reasoning / function_call / message output item 与 function_call_output，不使用 previous_response_id 或托管工具。完整终态输出为参数依据，流中的片段不能授权工具；带工具且 reasoning 缺加密内容拒绝续传。Messages 保留 thinking / redacted_thinking / text / tool_use 的原顺序和签名，工具结果转换为 user tool_result、拒绝 / 错误保留 is_error。预算 enabled 至少 1024 且小于本次 max_tokens，adaptive / disabled 不夹带预算；effort 放 output_config，工具 JSON schema 放 input_schema，不发送 OpenAI 字段。
- 能力检查按当前修订的非冲突 / 未过期值：工具与图片必须明确 true，档位必须有据且原样匹配，预算遵守已知边界。模型 outputLimit 与本轮剩余输出预算取较小上限；不能把本地 JSON 字节限制当模型 token 窗口。实际 token 输入估算、图片成本 / 总窗口核验和货币预算在正式任务层继续实现，本段不宣称完成。
- 宿主附件 callback 必须按 taskId / attachmentId 取值，传输不接受本机路径或远程 URL。图片只发已验证的四种 MIME / 文件头，单张 5 MiB；文本附件严格 UTF-8、无 NUL、单个 512 KiB。能力未知 / 不符、身份错配、坏内容和总请求超限在 POST 前拒绝；内容只进当前上游请求，原始会话只留引用。正式 AttachmentService 的受限读取和任务归属联通尚未验收，夹具内容不是实际用户图片能力证明。
- 私有 continuation 以有界信封保存原始必要块，绑定服务 / 模型修订、原始消息前缀、系统 / checkpoint、工具定义与可见内容身份；不跨服务发送，不因旧签名不符就偷偷删块续传。哈希只作一致性检查，不是对本机数据库篡改的认证。普通长文本不为保存不必要 output 副本而受 256 KiB 续传限额约束。变更提示或压缩导致原始前缀改变时停止，正式任务层须提供明确上下文切换策略，不能自动修补供应商签名。
- usage 的每字段缺失为 null，实际零为零；Messages 的累计输出取最后一次，不相加，原始 input_tokens 与缓存计数分列，不跨协议直接当作同一计费口径。取消 / 流错误未得到完整用量时仍为未知；完整回复先交持久循环，工具仅在原文落盘后执行。公开增量只有文本 / 思考摘要，不含原始工具参数、签名或附件编码；已知服务 Key 跨片脱敏，若上游最终回显 Key 则整次拒绝进入工具或持久会话，不能静默篡改签名内容。
- 实际 driver 必须在连接 close 后 settle，循环取消后调用 waitForIdle 等待其收尾再保存终态和释放会话；旧 driver 没有该可选方法仍保留原迟到隔离，不宣称它获得实际网络收尾保证。改配置导致的请求停止在循环记录 configuration_changed。默认验证包括真实回环 HTTP、逐字节 SSE、三协议工具 / 续传 / 用量、坏流与体积 / DNS / 认证边界、取消 / 超时、参数不转换、HTTP 假模型接持久循环与取消所有权反例。正式 UI、真实服务、真实图片和实际货币用量仍单列未验证。

### 9.23 上传附件的受限读取与模型输入（2026-11-08）

这是 9.22 附件 callback 与实际上传存储的内部整合，不开放正式独立任务。原生 Agent 自身认证 / 设置保持原样；原生附件 resolve 的路径机制不在本节整改或证明范围。independent.runtime 继续 false。

- protocol 仅追加附件快照、私有宿主请求 / 回传、可信命令宿主选项及 attachment.read_failed 错误码。私有请求只含数据根、任务 / 附件 ID、上传大小与 SHA-256，不含 Key 或正文；不作为 REST 输入。现有附件下载仍经 `/api/v1/tasks/:id/attachments/:attId`，继续逐次校验设备令牌 / Host / Origin，没有网页路径拼接。
- AttachmentService.snapshot 仅查本任务数据库身份，不先走普通 get / exists 跟随磁盘路径。受限宿主只接受固定生成的 taskId / attId，从本机盘根到数据目录、attachments 和任务目录逐层持有不可删除的目录句柄，拒绝重解析点；文件检查最终路径、普通文件与单一硬链接，拒绝预先存在的写句柄。大小符合快照且不超上限后才分配并读取字节，同一读取过程核对上传 SHA-256。Node 再核对回传大小 / 摘要和数据库完整快照，变化即停止；正文和原始异常不进入公开错误。
- 通用下载保留 20 MiB 上传范围；模型仅接图片最多 5 MiB 或严格 UTF-8 文本最多 512 KiB，按既有 sniff 检查类型 / 图片宽高与快照一致，不将任意二进制当文本。模型输入至多 50 个唯一附件、解码合计 16 MiB，仍受 24 MiB JSON 请求限制；这些数值用于内存与传输保护，不代表模型 token 规格、图片成本或总窗口验算。
- 模型 loader 复用同一受限读取，不接受路径 / URL，读取完成与身份复核后才标记引用已使用；普通下载不改变 used_at。三协议只接当前请求的内联图片 / 文本，原始消息只留附件 ID。能力仍经 9.22 检查；不因文件可读就认为当前模型能看图。
- 使用已有 Windows Job 命令宿主承载只读 PowerShell / C#，没有新运行依赖、SDK 或原生 Agent 登录发现；私有输出捕获上限至 32 MiB 以容纳 20 MiB base64，公开 IndependentCommandSpec 的 1 MiB 限制不变，客户端不能传私有限额。输出按块收集、终态一次拼接。读取宿主同时最多两个、等待最多 32 个，满额固定失败；取消等待不启动宿主，活动读取取消及服务关闭均等待实际作业收尾。单次宿主时限 30 秒。
- 私有请求文件只放身份元数据，结束清理当次已核对范围的 run 目录；内容仅经本次管道与目标模型请求。清理失败仍可能留下私有元数据，不宣称崩溃后全部清理；不读取 / 删除旧 profiles。读取失败返回固定 409 attachment.read_failed，路径、外部文件内容、宿主异常不进入响应 / 日志 / 事件。
- 既有 base64 整组重复正则对合法 5 MiB 输入实际栈溢出（ISSUE-0038），改为有界字符串、长度整除四与字母表 / 末尾填充检查；保留原可接受编码语法，不靠扩大栈或缩小承诺图片限额规避。旧下载跟随联接且不复核上传摘要的反例独立记录 ISSUE-0039；不能只保护新增模型 callback 而保留同一附件的下载旁路。
- 验证包括临时 SQLite / 实际上传、完整 5 MiB PNG、20 MiB 二进制、跨任务、摘要 / 大小 / 缺失、两层目录联接、硬链接、写占用、回传后元数据变化、队列限额、实际持锁宿主的取消 / 服务关闭、三协议回环内联请求和原始引用、HTTP 认证与固定错误。队列调度使用受控 executor，不冒充 35 个真实宿主并发。实际浏览器复用既有演示任务查看缩略图 / 大图，不发送新消息。

仅本机 Windows / NTFS 夹具验证，不提供其他平台不安全回退，也不是任意命令的系统沙箱或完整图片编解码器。正式任务 / 审批 / 恢复界面、输入 token / 总窗口及货币预算、用户真实模型与真实视觉补验继续单列未完成 / 未验证；默认测试不联网、不启动真实 Agent、不花钱。

### 9.24 独立模型输入预检与计数契约（2026-11-08）

实现 9.16 / 9.22 的输入量检查基础，不把传输字节限制包装成精确模型 token。本节是内部实现；正式任务、策略持久化、预检与未知提示 GUI、货币预算尚未接入，independent.runtime 继续 false。

- protocol 只追加 IndependentContextPolicy / Report 及可选 driver 配置 context / onContext，不改变旧请求必填字段。策略明确选 local 或 endpoint，允许独立设置本地输入上限、安全预留及本地单图估算；不接受计数 URL、认证、脚本或任意 tokenizer。报告只含完整最终请求 SHA-256、方法、估算总量 / 未知、图片出现次数 / 人工估算、模型输入 / 总窗口 / 本地上限、实际输出预留、安全量与决定，不含原文或附件编码。
- 正式运行层必须明确提供并持久化策略、向用户展示来源与未知；本轮只实现内部可选接缝，旧内部调用不传时沿用原行为，不能宣称全部现有请求都已强制预检。onContext 是可信宿主的同步记录回调，抛错即停止生成，不发布内容事件；报告与绑定提供副本，修改报告不能改变已计算决定。正式运行层的持久记录与失败处理仍须后续验证。
- 最大输入与总窗口分别使用当前范围、未过期且无冲突的能力值，人工能力修订继续走现有目录。模型最大输入或本地输入上限校验输入估算加安全预留；总窗口校验再加最终实际发送的 max_output_tokens / max_completion_tokens / max_tokens。输出上限已经按模型 outputLimit 夹取，思考已包含在协议输出上限时不重复预留。边界相等可发，超过停止，不偷偷缩短输出、丢历史或删签名。
- 没有模型输入 / 总窗口且没有明确本地上限时直接 limits_unknown，不把正文送往计数或生成。只知道部分模型规格时其余继续为 null；本地上限不回填模型规格，不承诺未知总窗口已验证。未知图片成本则 input_unknown，超过输入 / 总窗口分别记 input_exceeded / window_exceeded，循环保留 context_limit，不重试或调工具。
- local 不发额外网络请求：对最终协议输入中的系统 / 摘要、完整消息、工具 schema、文本附件包装和私有续传 JSON，按一个 UTF-8 字节估一个 token；这是有意偏保守的启发式，不能承诺任意供应商 tokenizer 的数学上界。仅剥离消息图像块中的 base64 / data URL；工具 schema 与字符串不按外形递归删改。没有图片时图像估算为零；有图片而未填单图估算则未知，填写后按出现次数累计，不能只按唯一附件数少算重复引用。默认安全预留 2048，可明确调整；本地结果和人工图像值不能显示为官方计数或账单。
- endpoint 必须由调用方显式启用，不自动探测支持情况；它会额外向所选服务发送含正文 / 图片的计数请求。Responses 仅追加 responses/input_tokens，Messages 仅追加 messages/count_tokens，保留已配置基础路径、同一任务凭据及版本。仅传同一最终输入、工具、思考配置与原始续传，不传生成上限 / stream / store 等无关控制；Chat 没有已接入的计数协议，直接拒绝，不能切到 Responses 或本地假装成功。目录不控制路径。
- 计数结果必须为有界非负安全整数；Responses 还要求 object=response.input_tokens。真实零保留，缺失 / 小数 / 字符串 / 坏类型拒绝。报告的接口总量不拆猜图像 token，不改 actual usage 或能力证据。无元数据上限时也不能仅凭拿到计数宣称能放入模型。供应商接口计数仍标为预估，不是缓存计费或最终账单。
- 计数沿用生成连接的 DNS、固定凭据、无代理 / Cookie、无重定向 / 重试、内容与连接限制；不允许 SSE 计数。失败、取消、超时或配置变化后不生成、不切服务 / 协议、不降级估算。计数和生成共享同一连接总时限，活动所有权与 waitForIdle 覆盖两者；回调记录后及生成前重新核对绑定。每次 complete 最多一条计数加一条生成 POST，这是 9.22 单条生成 POST 规则的显式可选补充，不是额外模型推理；请求与费用预算将由正式任务层分别记录，不能只按用户消息数统计。
- 最终协议 JSON 在预检 / 网络之前边编码边检查 24 MiB，避免重复大附件引用先分配巨大完整字符串再失败；保留 JSON 正常文本 / 包装 / 数组语义，未知非 JSON 值拒绝。单附件与唯一附件的限制不替代实际重复展开后的请求限制。

离线验证覆盖三协议本地估算、字段未知 / 冲突 / 过期、边界相等、输出夹取、图片重复 / 未知 / 明确估算、文本 / 工具 / 摘要 / 私有续传、同服务回环计数、坏计数 / HTTP 错误 / 取消 / 总时限、配置修订与同步记录失败、持久循环每轮重算和拒绝理由、超体积提前停止。正式策略 GUI、货币预算、真实接口准确性 / 图片处理与缓存计费尚未验证，无新增运行依赖、数据库迁移或真实模型调用。

官方依据（2026-11-08 阅读）：[OpenAI input_tokens](https://developers.openai.com/api/reference/resources/responses/subresources/input_tokens/methods/count)、[OpenAI 图片与窗口](https://developers.openai.com/api/docs/guides/images-vision)、[Messages 计数](https://platform.claude.com/docs/en/build-with-claude/token-counting)。兼容服务不因声明 Responses / Messages 就被视为已支持这些路径；本轮仅回环夹具，不使用用户 Key。

### 9.25 逐请求持久记账与人工金额预留（2026-11-08）

细化 9.16 / 9.24 的请求预算基础：现有回合 modelCalls 统计循环尝试，不能代替计数与生成各自的网络尝试记录。本节接入实际 HTTP driver 的可选可信宿主接缝；正式任务与预算 GUI 尚未装配，independent.runtime 仍为 false。

- protocol 只追加请求预算、尝试、结算、记录、快照和同步记账接口，driver 追加可选 accounting，回合停止原因末尾追加 request_budget。旧必填字段与调用行为不变；正式运行层必须持久设置预算并提供记账对象，不能因接口可选就省略正式任务保护。
- 数据库 v11 只追加任务级预算与尝试表。预算绑定完整的服务 / 模型 / 配置修订，首次创建持久化；相同配置重复装配幂等，不清空记录，不允许借不同参数或换绑定悄悄重置额度。补充额度、换模型绑定与多币种历史的显式用户流程仍待实现，不在本节提供删除重建捷径。
- 每个任务最多 1000 次尝试，计数与生成各占一次，工具续传的下一轮继续累计。最终完整协议正文只存 SHA-256，记录顺序、种类、绑定、状态与时间，不存 Key、正文、URL、附件或上游错误原文。同一正文再次调用是新尝试，不能按摘要去重而少计潜在收费。
- 每次 POST 前在 BEGIN IMMEDIATE 事务中检查次数 / 余额并写入 reserved。可信记账装配还检查已经离开所有外层事务，未提交不能交回请求身份或结算成功；数据库错误停止发送，不改走其他服务。预留只证明允许尝试，不能证明供应商收到请求；DNS / 本地启动失败也保守占用次数，不自动退款。
- money 为 null 时只限制次数，金额保持未知；设置金额限额时必须明确三字母币种、总人工预留上限，以及计数 / 生成各自的单次人工预留。金额为整数微单位，一单位货币等于 1000000 微单位，不做汇率转换或自动猜价。单次预留 null 表示未知，启用金额限额时阻止该类请求；明确填写零可以保留，但不构成免费服务的证据。
- 预留金额是用户填写的本地保护参数，不是供应商承诺、已发生费用或精确预测；供应商实际收费可能超过填写值。实际金额 actualCostMicros 保持 null，token usage 只记录上游实际返回值，计数只记录 countedInputTokens，不能相互冒充。没有接价格目录、缓存价格、账单 API 或自动按 token 结算，不因收到 usage 就显示精确金额。
- 计数与生成分别在网络和完整协议检查后结算 succeeded / failed；失败原因只有固定枚举，失败与中断的 usage / 计数保持未知。计数真零保留。取消、超时、HTTP 错误、半流或配置变化都不退次数和金额；计数成功但后续预检或预算失败也不抹去已发生尝试，不发送生成、不换本地模式。
- 结算先落盘再交回模型结果。结算写盘失败不再假写 failed 或重发，保留 reserved 供核对；终态只允许完全相同的结算幂等，迟到结果不能覆盖。恢复仅在旧连接收尾后显式将 reserved 标为 interrupted，额度继续占用；不能由列表读取触发恢复或在恢复中自动请求。
- 次数 / 人工金额预留不足时在网络前报固定预算错误，循环保存 request_budget 终态，不追加工具副作用、不跨服务兜底。回合 modelCalls 仍可能包含在网络前被阻止的尝试，与请求账本数量语义不同；界面接入时须分别显示。

离线验证包括三协议发送前持久记录与完整正文摘要、同服务计数单列、计数后次数 / 金额耗尽、未知与明确零、反复失败、取消 / 超时、半流、未知 usage、宿主记录失败、外层事务 / 回滚、两个驱动争用最后次数、双数据库连接共享余额、终态幂等 / 串账、v10 升级与子进程在预留后崩溃。这里只验证回环假接口和临时数据库；正式任务装配、预算设置 / 停止 / 恢复 GUI、用户真实费用与真实补验仍未验证，没有新运行依赖或真实模型调用。

### 9.26 正式独立任务宿主、网页与恢复（2026-11-08）

本节把 9.17～9.25 内部组件接入正式任务，更新各节历史进度；不改变第三方 Agent 的配置归属。实现选用自有循环 / 受限 HTTP driver，无新增运行依赖、不加载候选 SDK 默认工具或第三方登录。

- protocol 追加 independent AgentKind、可选 CreateTaskBody.independent / Task.independent / Approval.independentToolId、independent.task_changed 和可选 message.done.text；既有事件和请求仍有效。完整响应同时发布原有 message.delta，旧客户端可以显示。生成流片段只作进度，助手正式记录在完整终态校验后提交。
- 正式独立任务强制显式 IndependentTaskOptions（服务 / 模型、生成参数、输入预检、回合上限、请求预算）。只允许 readonly / ask，不接纳原生 profile、隐式切换或客户端路径。模型工具能力未知时不启用工具；用户可核对能力或把工具次数设为 0。思考强度、Messages 思考开关与预算按实际适用能力重新校验，不在协议之间猜测转换。
- Gateway 在任务启动前校验当前绑定与恢复标记；每次计数 / 生成强制接记账和预检。连接取消、回合超时、配置变更等待实际资源收尾，未定工具 / 请求保留核对状态。独立命令宿主同时登记全局进程表，登记失败不派发命令，重启先处理遗留进程。
- SQLite v12 仅追加任务配置 / 修订 / 恢复状态 / 预检报告、预算修订、每次请求原绑定和币种快照；v11 升级保留原预算与请求。任务空闲时应用新配置使用预期修订，保留旧请求快照、全部额度与原始记录；已有请求后不能更换币种或金额记账方式，不允许缩减到已占额度以下。
- 独立任务保持一个会话身份。明确应用模型 / 服务后继续可移植原文，去除不适用于新绑定的供应商专用续传；原始专用资料仍私有留存。人工总结绑定最新尾摘要与完整终态回合边界，保留所有原文，不自动调用总结模型。
- 图片能力从独立目录生成任务 AgentInfo，已知 false 时在发布用户消息前拒绝。推荐换模型打开自有配置并预填候选，不调用原生切换接口；明确应用后发布既有 session.config，立即覆盖上一轮会话模型，保留未发送文字和附件。

| 路由（统一 /api/v1 前缀） | 行为 |
|---|---|
| GET /tasks/:id/independent | 配置修订、绑定、预检、累计预算、最近回合、最多 1000 条请求与最近 200 条工具概要、当前人工总结 |
| PUT /tasks/:id/independent | expectedRevision + options；空闲时关闭旧资源并应用，历史额度不清零 |
| POST /tasks/:id/independent/recover | expectedRevision + acknowledged:true；等待遗留进程处理，只补记中断，不重放 |
| GET /tasks/:id/independent/history | after / limit，默认 20、最多 100；不公开签名 / 加密续传资料 |
| POST /tasks/:id/independent/checkpoint | throughSeq + expectedTailHash + summary；完整边界与尾摘要匹配才保存 |
| GET /tasks/:id/independent/approvals/:toolId | 仅本任务当前审批的文件前后文或命令原始参数；审批结束后不可再取 |

所有入口继续逐请求校验设备令牌、Host、Origin；正文、附件、原始 argv / stdout 不写事件。网页批准前先成功读取本次私有详情，拒绝不要求先读取；Enter 不能绕过查看。权限变更和停止后再次核对，迟到批准不能执行。命令用本机权限，Windows 作业只负责进程收尾，不宣称文件 / 网络沙箱。

网页提供新建配置、空闲换模型 / 补预算、预检未知与超限原因、请求 / 工具记录、停止、显式中断确认、原始记录和人工总结。初始控制值明确为每回合 5 次模型 / 10 次工具、4096 输出 token、300000 毫秒、1 MiB 正文、安全余量 1024、任务 10 次请求、金额未设；这些是可修改的本地停止策略，不是模型规格或收费承诺。无已知模型输入限制又未填人工上限时停止，不使用上述正文限制冒充 token 窗口。

离线闭环须用正式 REST / TaskService → 自有 HTTP driver → 真临时文件 / 命令，覆盖放行、拒绝、只读、审批和命令停止、换绑定保留历史额度、坏流不提交助手正文、未知预检零 POST、人工总结、v11 升级和显式中断确认。浏览器实际操作与本机受控接口只能证明产品链路，不能替代用户真实服务、视觉、计费、所有文件系统 / 断电或系统沙箱验证。真实补验须先在验收记录列消息、请求和费用预算，并等待用户确认。ISSUE-0028 / 0029 / 0030 继续追踪剩余项。

任务进入 review / paused / interrupted / failed / merged / discarded 时，时间线关闭尚无 message.done 的文字与思考进度，保留已见片段及错误提示；关闭进度不补发确认事件、不写入独立会话，也不推断请求成功或退款。queued / running / waiting 仍保留进行状态。真实补验首次暴露的工具兼容失败单独跟踪 ISSUE-0042；本条显示整改对应 ISSUE-0043、ui-design v0.3.7，具体执行与费用记录见 step-1.3 最新节。

### 9.27 DeepSeek Harness 参考与离线核查路线（2026-11-08）

用户建议独立 Agent 框架参考 DeepSeek Harness。调研固定源码 fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159，结论与来源见 [专题报告](../research/deepseek-harness.md)、design 6.4.6；本节记录后续参考方向，不表示已采用其运行包，也不修改 9.26 的现有行为。

- 先对照模型工具 schema 的根属性、必填、条件约束与宿主验证，使用三个协议的假接口捕获最终 JSON；空参数、错分支和非法额外字段不能到达审批或执行。ISSUE-0042 的顶层联合仅为兼容疑点；不能凭候选设计断言根因、自动补参或放宽校验。
- 对照每次请求的绑定 / 能力快照和不可变输入，工具最终拒绝与取消等待实际收尾。未来增加诊断时区分失败尝试、界面进度和正式会话，只持久化明确允许的私有信息，不把上游正文 / headers / 附件复制到日志或公开事件。
- 上下文整理保留原始来源与工具配对；自动总结、图片卸载和子 Agent 仍属后续设计，额外模型请求必须纳入任务持久预算。默认测试继续离线，不用真实调用验证研究结论。
- 保留能力未知、人工上限、固定服务认证和图片能力拦截；不继承候选未知窗口回退、隐式认证发现或默认重试。直接采用任何包之前须完成最小装配、精确依赖、许可证、请求记账及 Windows 生命周期验证，不能直接启动完整 CLI 代替当前宿主。

本轮仅完成源码 / 文档研究与设计同步，没有实现上述新增诊断或运行包装配，没有新增真实请求；付费诊断仍按既有失败即停与单独确认范围处理。1.3 仍部分通过，ISSUE-0042 / 0028 / 0029 的状态不变。

### 9.28 分开的文件工具声明与历史续传兼容（2026-11-08）

本节落实 9.27 的工具定义离线核对，保持 9.26 的宿主与安全边界，不采用外部运行包。

- protocol 仅追加可选 IndependentTaskOptions.fileToolVersion 和两组独立参数规格；旧 IndependentFileWriteSpec 的联合含义保持不变。新建配置由宿主持久化 separate_v2；历史缺省按 combined_v1，旧客户端省略版本更新时保留已有版本。已有回合或请求后拒绝切换版本，事务不修改绑定、额度或上下文。
- separate_v2 将 write_file 拆为 create_file / replace_text，参数由共享协议中原创建 / 替换分支去掉 kind 得到；声明和执行共用规格。三个协议最终发送的根结构均有 object、properties、全部 required 与 additionalProperties:false，没有顶层 oneOf / anyOf；具体必填字段见 design 6.4.7。
- 严格验证后才由宿主补固定 kind 并复用原文件审批 / 摘要 / 唯一匹配保护。空对象、非法额外字段、未声明工具和只读均不能写入；未知工具响应以协议失败占用请求额度，不提交助手或工具结果。网页继续查看本次私有详情后才允许批准。
- combined_v1 保留原工具名称、描述、顺序及完整 JSON，包含原联合结构，保护既有私有续传指纹；不迁移历史消息或清空请求账本。

离线测试覆盖三协议真实 HTTP 捕获、严格参数、正式 REST 默认版本、历史缺省、旧客户端更新不降级、创建 / 读取 / 摘要替换、两次审批、只读与未声明工具、执行后版本切换冲突。另按 app 配置在 17890 实际操作新服务 / 模型 / 项目 / 任务、拒绝与批准、累计 4 次本机夹具生成。未新增运行依赖；未请求真实服务，不能据此关闭 ISSUE-0042。

### 9.29 同配置应用与私有续传身份（2026-11-08）

ISSUE-0044 的离线反例确认：仅保存任务预算也会重写绑定创建时间，旧私有续传仍被选入上下文，但完整绑定 scope 校验拒绝下一请求。修正规则如下。

- catalog.rebind 在事务内先核对预期旧绑定全部字段，再核对当前服务 / 模型可用性。selection 和 configRevision / modelRevision 均相同时返回原完整绑定；真实修订或模型变化仍更新绑定，并继续拒绝旧快照。
- conversation.context 对助手专用续传的适用性增加 createdAt 比较。已有历史绑定时间不一致时只移除当前输入中的专用资料，保留可移植原文，原始消息、摘要和私有资料不改写；不放宽 modelWire 的 scope / prefix / identity 校验。
- 正式任务仅调整预算后可继续同模型的实际私有续传；已有请求与逐次快照继续累计，不清空额度、不发送额外探测或自动重试。已使用文件工具版本的切换禁令继续有效。

自动回归包括绑定完整身份保持 / 修订变化 / 过期快照拒绝，历史时间相同与不同时的上下文筛选及原始记录不变，以及正式 TaskService → 假 HTTP 两轮、补预算后私有 reasoning_content 原样续传和账本累计。该修复不证明或关闭 ISSUE-0042 的真实服务兼容失败，不新增真实调用。

### 9.30 旧停用配置的工作台密钥清理（2026-11-08）

针对 ISSUE-0028，先实现可单独操作且不改变认证归属的清理范围，不推定旧目录可以删除。9.11 的旧账号整目录删除规则不适用于此操作；第三方凭据目录仍不读取或操作，整个配置删除入口继续阻断。

- 追加 `DELETE /api/v1/profiles/:id/secret`，响应复用 AgentProfile；不改变已有类型、事件或删除账号接口的含义。校验设备令牌、Host、Origin 和浏览器设备密钥。
- 仅支持 usesNativeConfig 的非本机停用配置；运行中、其他账号或自有服务共享密钥引用时拒绝。在同一同步事务中删除工作台 secrets 密文、清空该配置 secret_id、写仅含配置 ID 的审计；故障全部回滚，无密钥时重复清理安全。
- 不解密、不启动进程、不请求网络，不修改任务 / 会话 profileId，不移除停用身份。清理后的旧任务继续被拒绝恢复，不回退本机认证；配置元数据、目录及历史保留。此处只表示逻辑删除数据库密文，不承诺 SQLite WAL / 备份的安全擦除。
- 管理页确认框明确配置名称、不可撤销和保留范围，默认焦点为取消；处理中禁用按钮，失败保留状态并显示错误，成功提示、更新卡片并隐藏清理按钮。原型用虚构状态演示同一交互，不保存密钥。
- 默认测试覆盖历史绑定 / 文件保留、重复操作、错误回滚、范围限制、共享引用及鉴权。按 app 配置启动 17890，用可丢弃的合成 DPAPI 密钥验证取消、确认与刷新，不以此授权真实清理。随后用户明确批准仅清两份旧工作台密钥、保留全部目录及历史绑定；正式网页执行与只读核对通过，见 step-1.3 最新记录，ISSUE-0028 按此边界 fixed。目录不删除，不宣称第三方凭据全部清空或数据库安全擦除。

### 9.31 目录失败的有限诊断（2026-11-08）

一次真实目录结构失败暴露了后续定位证据不足。本节只补齐安全诊断，不放宽列表解析、不增加探测或真实调用，不从历史通用错误反推其 HTTP 状态。

- 协议仅追加可选 `IndependentDiscoveryState.lastError.diagnostics`，类型在 protocol：stage 为 prepare / service_request / service_parse / catalog_request / snapshot，另有 serviceRequests（0～10）、publicCatalogRequests（0～1）、parsedPages（0～10）与 httpStatus（100～599 或 null）。固定枚举没有任意上游文本、字段名、URL、正文或响应头。
- 追加可选 parseFailure 固定分类：data_not_array / data_limit / duplicate_id / pagination_state / pagination_cursor，分别表示本地列表结构不符、单页超限、单页重复 ID、分页状态及游标校验失败；仅明确触发该解析器分支时记录，并要求 service_parse / HTTP 200 / 至少一次服务尝试。其他错误不推断该分类，不增加上游字段名、值或正文。旧诊断缺少分类时原样读取，网页明确“未记录具体校验原因”；此信息不证明原智谱失败的具体原因（2026-11-08，ISSUE-0050）。
- Messages 声明 has_more=true 时必须有合法非空字符串游标；明确 null 同样拒绝，不能当作列表结束。只有 has_more=false 才按无下一页收尾（2026-11-08，ISSUE-0051）。
- 在调用元数据客户端前增加读取尝试计数；只在模型页解析成功后增加 parsedPages。次数不证明请求已送达、供应商收到或计费。HTTP 客户端只把已收到响应的状态及固定错误带出；读取未完成或连接失败时不猜状态。服务列表读取成功后解析失败可确认 HTTP 200，但不是模型目录成功。
- 新失败在原 last_error_json 中追加诊断，不迁移或补写历史记录；缓存读取不联网。保留原成功快照、失效和退避规则，公共目录失败仍只追加固定提示，不自动追加请求或套用旧能力。关闭 / 取消仍不能晚到写入。
- 网页保留错误焦点和失败提示，新增默认折叠的“查看本次获取诊断”。有诊断时显示中文阶段、已确认状态 / 未确认、请求尝试和已解析页数，并解释计数边界；无诊断的历史错误明确“阶段、次数和 HTTP 状态未确认”，不借查看诊断重试或导入。原型同步范围说明。
- 列表结构不符时再追加可选 rootShape（2026-11-09，ISSUE-0029）：root 为 object / array / string / number / boolean / null；根是对象时另有 data 类型（missing / null / object / string / number / boolean）、顶层字段数量（上限 10000）、是否存在 error / code / msg / message 之一。全部是固定枚举、整数或布尔，不含任何字段名、值、正文或响应头；只在 data_not_array 时出现，旧诊断不回填。网页在“查看本次获取诊断”多显示一行“响应根结构”，并说明它不能用来判断供应商错误或认证状态。用途仅限：下一次经用户批准的真实目录核对之后，区分“服务返回了错误对象”“列表包在别的字段里”“根就是数组”这几种情况，再决定是否值得为该服务写专门的解析器；不据此自动换地址、换协议或放宽解析。
- 离线测试覆盖真实回环 HTTP 200 错误结构、分页后失败保留旧快照、HTTP 失败 / 连接未知 / 零请求、诊断字段界限、禁止秘密字段、旧库重开不回填。正式浏览器用无密钥本机夹具验证展开详情，再只读查看真实旧失败；本机夹具不能作为智谱目录自动识别成功证据。收费范围与原失败记录不变，真实目录成功仍未验证。


### 9.32 不依赖服务目录的已有模型能力预览（2026-11-08）

补齐 9.16 / 9.19 的能力识别路径；原真实目录失败仍保留，不用本地资料冒充上游成功。来源核查见 [能力识别调研补记](../research/model-capability-detection.md#2026-11-08-智谱-responses-官方资料核对)。

- protocol 仅给 DiscoverIndependentModelsBody 与 IndependentDiscoverySnapshot 追加可选 source（service / configured）。缺省沿用原 service 行为；configured 从已保存模型取 ID / 名称，不读取密钥、不调用服务、不生成模型消息，pageCount=0，未选公共目录时 requestCount=0。启停、预期配置修订、令牌 / Host / Origin、退避、过期及追加导入规则保持不变，不提供任意证据写入接口。
- 两种来源都可追加已核对的内置官方资料；用户仍须预览、选择并导入后才影响自动能力。官方优先级低于人工 / 接口、高于公共目录，人工 false 与精确上下文值、名称、启停、默认和任务绑定均不被预览或导入替换。configured 不是服务失败后的隐式降级，也不提供完整模型目录、账号可用性或付费实测结论。
- 首批只匹配 Responses、基础地址 https://open.bigmodel.cn/api/v1（允许末尾斜杠）、glm-5.3 / glm-5.3-flash、未设 API 版本 / 套餐、providerId 未设或 zhipuai。转发、其他协议 / 地址 / 模型 / 范围不套用。来源版本 bigmodel-responses-official-2026-11-08-v1，固定核对时间 2026-11-08 20:17（UTC+8）、有效期 7 天，重复点击不更新核对日期；过期按既有能力规则处理，不冒充在线更新。
- 分字段记录输入模态与图片、Flash 文本输出、Responses 最大输出 131072、工具 / 流式、思考支持、原协议 effort 七档和默认 max。low / medium 映射 high、xhigh 映射 max 的官方说明作为预览提示。1M 未给精确上下文整数；关闭思考语义、独立最大输入、流用量、结构化输出和预算范围继续未知，不套用 Chat 的三档或开关语义。声明不等于宿主已实现所有模态。
- 显式选择公共目录仍只发 1 次固定无认证读取，不携带服务 Key。失败只提示并保留本次已有资料，不重试、不用旧目录。网页有“识别范围”标签、按模式说明联网边界、来源范围 / 请求计数及证据核对 / 失效时间；打开对话框仅读缓存，默认不自动识别、联网或导入。原型只演示虚构资料。
- 离线测试覆盖旧请求 / 快照兼容、零网络与零密钥读取、未知模型、精确范围拒绝、固定日期 / 过期、优先级、手工值与默认保留、公共读取的请求和认证隔离、旧模式失败不降级及鉴权。正式浏览器只用新建无密钥服务与已有模型验证，不导入或改变用户真实服务。

这条本地路径只能补充有依据的官方声明；完整自动上下文识别及真实模型目录成功仍未验证，ISSUE-0029 保持 investigating。整体 1.3 的其他真实 / 干净环境与根因项目不因本节关闭。

### 9.33 本机代理 fake-ip 网段的显式开关（2026-11-09，ISSUE-0053）

一次获批的目录读取在连接前被拒：本机代理 fake-ip 模式把 open.bigmodel.cn 解析到 198.18.0.0/15，元数据客户端按设计拒绝保留网段。用户选择“加一个开关”，而不是在代理软件里设直连。

- protocol 新增 `IndependentNetworkSettings { allowFakeIpProxy: boolean }`（strict）；`independent.catalog_changed` 的 scope 只增 `network`。
- Gateway：设置存在 meta `independent.network`，缺失、损坏或带多余字段时一律按关闭处理。`GET / PUT /independent/network` 走统一鉴权，修改发目录变化事件并写审计 `independent.network.updated`。
- 放行规则：只在开关打开、非公共目录、基础地址是域名（不是直接填写的 IP）时，放行解析结果落在 198.18.0.0/15 的地址；混合结果里只要有其他受限地址仍整体拒绝。元数据读取（目录）和模型请求（`postModel`，含计数请求）都按同一设置执行。不读取系统代理设置、不改变“不用代理环境变量”的规则、不增加其他网段。
- 被这个网段拦下且开关关闭时，错误文字为“元数据域名解析到本机代理的 fake-ip 网段（198.18.x），可在设置里允许”，便于用户自己处理。
- 网页设置页新增“网络”一节和开关，默认关闭，说明写明范围、代理能看到访问的供应商、第三方 Agent 不受影响。原型设置弹窗、ui-design 5.10、design v0.4.27 同步。
- 测试：地址规则单元（默认 / 关闭 / 打开 / 公共目录 / 直接 IP / 其他私网与回环）；连接路径（关闭提示、混合拒绝、打开后进入连接阶段）；模型请求同规则；REST 鉴权、校验、持久化、事件与审计、重启保留、损坏按关闭。
- 打开开关只是放行连接，不代表目录或对话能成功；真实结果仍需用户批准一次读取。

### 9.34 protocol 失败的固定细分（2026-11-09，ISSUE-0054）

- protocol 只增 `IndependentProtocolDetail`（shape / error_payload / unknown_item / tool_arguments / reasoning_missing / status_mismatch / event_order / duplicate_result / no_result / invalid_json / transport / message_invalid），`IndependentRequestSettlement.protocolDetail` 可选、只配 protocol 失败，旧记录不回填。
- Gateway 的每处严格校验失败都带分类，driver 结算时写入请求账本；不保存上游正文、字段值或工具参数，不放宽任何校验。
- 网页独立任务“请求记录”显示失败原因与细分；旧记录写“未记录细分”。
- 首次真实使用即定位 ISSUE-0054：智谱 Responses 带工具调用时 reasoning 缺少 encrypted_content。续传方式的调整待用户决定，不在本节范围。

### 9.35 智谱明文思考续传与审批不计时（2026-11-09 / 11-10，ISSUE-0054、0055）

- 续传方式按服务区分：只对官方资料的精确范围（Responses、https://open.bigmodel.cn/api/v1、未设 API 版本 / 套餐、providerId 未设或 zhipuai）接受明文 `reasoning_text`，不请求 `reasoning.encrypted_content`，下一轮按官方思维链输入格式 `{ type: 'reasoning', content: { type: 'reasoning_text', text } }` 回传，只回传文档定义的字段；空或格式不明仍 reasoning_missing。其他服务的严格规则不变。流式 `response.reasoning_text.delta` 显示为思考。
- 独立回合的时限不计等待用户审批的时间：请求审批时暂停计时，审批结束后恢复并重排剩余时间；审批自身 30 分钟超时、停止与取消不变。

### 9.36 第 1.3 步收尾盘点（2026-11-11）

- 9.15 的新验收边界已逐条有证据，ISSUE-0029 关闭（对照见该单时间线）；ISSUE-0023 列出的真实输入项全部有证据，最后的失败模型标记 11-10 真实通过，关闭。
- 1.3 剩下两项不能靠写代码完成：
  1. ISSUE-0004：干净环境首次启动。Windows 沙盒功能已开启但需重启电脑才生效，重启后在沙盒里实测。
  2. ISSUE-0015：原始意外退出的根因。崩溃日志（11-07 起）和 stdio 错误监听（ISSUE-0052）已就位；11-11 核对开发与正式数据目录的 gateway.log，没有任何未捕获异常记录，只有被外部结束（预览工具停止、重启电脑）留下的“上次没有正常退出”。继续观察，再次发生时按日志补根因。
- 这两项完成或按观察结论处理前，1.3 整体仍为部分通过。
- 2026-11-11 补：ISSUE-0004 在 Windows 沙盒实测通过并关闭（无 Node 提示改为指向“Windows 安装程序(.msi)”按钮）。1.3 只剩 ISSUE-0015 的原始根因，属于等再次发生才能取证的观察项。
- 2026-11-11 补：1.3 代码审查（范围 0e1a3b2..80ed883）修复 ISSUE-0056、0057、0058。
  - 9.29 的续传适用性规则扩展：除绑定外，系统提示（含项目规则正文）、工具开关不同，或消息产生于当前人工总结之前，都只移除本次输入的专用资料；modelWire 校验不变。
  - 9.33 / 9.34 补充：结算记录只增可选 `networkDetail`（fake_ip_proxy），只对应 network 失败。
  - 审查留下 ISSUE-0059～0062。其中 ISSUE-0059（内置官方能力资料 2026-11-15 到期）需要用户决定，1.3 收尾前应处理。

### 9.37 过期能力继续可用（2026-11-12，ISSUE-0059，用户决定）

- 取代 9.22 / 9.24 中“能力检查按未过期值”“使用未过期且无冲突的能力值”的规定：运行时（模型驱动、协议编码、上下文预检、任务配置、Agent 列表）统一用 `usableCapability`，来源过期的值照用；只有来源冲突，或配置修订后没有适用证据（值为 null）才算未知。
- 能力解析、来源优先级和证据过期时间不变。内置官方资料仍按固定核对时间标过期，不伪装成刚获取。
- 网页对过期但有值的能力显示“来源已过期，仍在使用，建议重新获取复核”。
- 理由：过期即停用会让正在用的任务在固定日期突然失效（内置智谱资料 2026-11-15），而重新识别得到的仍是同一份资料，用户无法自行恢复。

### 9.38 第 1.3 步结论（2026-11-12）

按 8.1 的完成标准逐条对照（证据都在 step-1.3）：

| 完成标准 | 结果 |
|---|---|
| Claude Code、Codex 带截图对话，选看不了图的模型被拦下并能一键换 | 三家真实识图通过；CodeBuddy 不能看图的模型拦截与推荐通过 |
| CodeBuddy 网页对话、换模型 | 通过（含换模型、自动强度续接） |
| 7.2 里除 ISSUE-0001、0016 外的项都有真实结果 | 都有；ISSUE-0015 的停服提示与恢复通过，原始退出根因无日志 |
| 遮挡 10 分钟后审批卡片仍出现；Gateway 被结束后 3 秒内提示 | 真实 CodeBuddy 十分钟最小化通过（ISSUE-0014）；受控停服 1618ms 出现提示 |
| 60 秒无事件提示、10 分钟自动停止；额度提示读得通 | 假 ACP 实际时钟 60668ms / 600517ms 通过（ISSUE-0022）；ISSUE-0021 已修 |
| 自动测试、类型检查、构建通过 | 789 通过 / 3 跳过（2026-11-12） |
| 9.15 第三方配置与独立 Agent 的新验收边界 | 逐条对照通过，ISSUE-0029 关闭 |

结论：**1.3 通过**。唯一没达到的是“找到 ISSUE-0015 的退出原因”：崩溃日志、生命周期记录和 stdio 错误监听（ISSUE-0052）都已在位，此后没有再出现，用户确认先记录。它转为观察项，不阻塞后续步骤；再次发生时按 gateway.log 补根因。

转入后续步骤的未关问题：

- 1.4：ISSUE-0060（重复开销）、0061（无回应看门狗与长时间无输出的工具）、0062（按回复开头文字判定失败）。
- 1.6：ISSUE-0001（模型能否调用注入的 MCP 工具，随 `aic_history`）。
- 不在本阶段：ISSUE-0003（node:sqlite 实验特性）、0009（全局 codex CLI）、0016（WorkBuddy 精简引擎）、0020（ZCode 桥接）、0030（Pi 候选，正式实现已改为自有循环）。

## 10. 1.4 实现规格（2026-11-12 初稿，同日改为分阶段执行版）

> 范围摘要见 8.2。界面以 ui-design 6.11～6.15、原型 `docs/prototype/workbench.html`（`assets/lite.css`、`assets/nav-rail.js`、`assets/interact.js` 里的“详细”和起始页）为准；数据规则见 design 15.5。
> 本节写给接手开发的 Agent：按 10.4 的阶段顺序做，每个阶段做完、检查通过、提交之后再进下一阶段。

### 10.1 总体约束

1. 第 2 节接口规则照旧：网页只走 `/api/v1`；新类型只在 `packages/protocol` 里加，只增不改（不改已有字段的含义和必填性）。
2. 用量只显示 Agent 或上游真实报告的数。不估算（独立 Agent 的上下文预检除外，且必须标“估算”）、不用 0 冒充“未报告”、没有窗口大小不显示百分比。
3. 不做 1.5、1.6 的事：工作副本、改动面板内容、权限“工作区内自动 / 全自动”、交接、换 Agent。界面上涉及它们的地方写“之后的版本提供”这类说法，不写步号，不预告没实现的行为（例如不写“派发后会建立独立的工作副本”）。
4. 默认 `npm test` 离线、不启动真实 Agent、不花钱、不访问外网（包括不实际连接 198.18.x 这类会被本机代理接走的地址）。
5. 真实调用：
   - “智谱真实补验”服务（工作台独立 Agent，Coding Plan 额度）的测试，用户已长期授权，可以直接做；
   - Claude Code、Codex、CodeBuddy 和其他按量收费的调用，先在验收记录写明条数和预估费用，用户同意后再做；
   - 异常即停，不自动重试，不为了制造失败换模型。
6. 不读取、不复制任何第三方凭据（`~/.claude`、`~/.codex/auth.json`、`~/.codebuddy`、`~/.workbuddy`、`~/.zcode` 等），不改第三方软件的设置和登录。
7. 每个阶段结束都跑 `npm run typecheck`、`npm test`、`npm run build`。改了界面要用 `.claude/launch.json` 的 `app` 配置（端口 17890，数据在 `.aic-data`）在浏览器里实际操作，深浅两套主题都看。
8. 记录按 `.agent/records.md`：
   - 新建 `docs/acceptance/step-1.4.md`（用 `.agent/templates/acceptance.md`），每阶段追加一节；
   - 开发笔记追加到当月的 `docs/devlog/`；
   - 新问题开 `docs/issues/ISSUE-xxxx`，编号接着现有最大号；
   - 设计有变化时同步 design / ui-design 的版本行。
9. 提交按 `.agent/commit-convention.md`，一个阶段至少一个提交，验收只写真实做过的验证。

### 10.2 现状（2026-11-12 只读调研）

| 方面 | 现在有的 | 缺的 |
|---|---|---|
| 上下文 | 适配器把 ACP `usage_update` 转成 `{kind:'usage'}`（adapters/src/acp/updates.ts），Gateway 记成 `session.usage {used,size,cost?}` 事件（gateway/src/tasks.ts 的 onUpdate）；SidePanel 一行“上下文 已用 x%” | 圆环、明细 |
| 每轮用量 | 独立 Agent：每次请求的 usage 进请求账本 `independent_request_attempts.settlement_json`，回合累计输出 token | ACP Agent 没读 `PromptResponse.usage`（`AcpSession.prompt` 只返回 stopReason）；没有 `TurnUsage`、没有 `/tasks/:id/usage` |
| 右侧面板 | `components/SidePanel.tsx`（105 行），标签“计划”“改动”（改动是占位），可拖宽，Ctrl+J 开关，偏好在 `state/prefs.ts`（sideOpen / sideWidth / sideTab） | 六节“详细”、折叠与摘要 |
| 新建任务 | `components/NewTaskDialog.tsx`（183 行），经 `openNewTask(preset)` 打开，入口 8 处：Alt+N 与空状态按钮（App.tsx）、侧栏主按钮 / 项目菜单 / 分组菜单 / 分区 +（Sidebar.tsx）、搜索面板（Palette.tsx）、选择器换 Agent（AgentPicker.tsx） | 起始页 |
| 对话流 | `Chat.tsx` 的 `Stream → groupTurns（state/core.ts）→ Item`，已按“一问一答”分组，user 项 key 为 `u:<messageId>` | DOM 锚点、导航条 |
| 路由 | `state/ui.ts` 的 hash 路由：home / task / agents / settings / feature | 起始页路由 |
| 环境 | `Project {id,name,path,isGit}`；tasks 表有未使用的 branch 列 | 分支读取、常用组合 |
| MCP | Gateway 不注入（mcpServers 为空，只有冒烟测试注入 aic-echo）；Agent 只报告 `caps.mcp {http,sse}` | 没有可读的 MCP 服务列表 |
| 改动文件 | `tool.start / tool.update` 带 kind（edit / create / delete 等）和 target；ACP diff 只转成一行 `tool.output` 文字“修改 path（+a −b）”；独立 Agent 有 `independent_file_receipts` | 结构化的“本会话改了哪些文件” |
| 样式 | `styles/` 下 tokens / app / shell / components / interact 五个 CSS；深色在 `:root`，浅色 `:root[data-theme="light"]`，默认深色 | lite 样式 |
| 数据库 | `gateway/src/db.ts` 的 `MIGRATIONS` 数组按 `PRAGMA user_version` 逐条执行 | 新表 |
| ACP SDK | `@agentclientprotocol/sdk` 2.4.0；每轮 usage 字段只在 `dist/v1/unstable/schema` 里（totalTokens、inputTokens、outputTokens、thoughtTokens、cachedReadTokens、cachedWriteTokens） | 三家是否真的报告未实测 |

### 10.3 默认决定（已定，执行中不必再问）

- 每轮用量以“用户发出的那条消息”为一轮，键是该用户消息的 messageId（`startTurn` 里生成的那个）。
- 独立 Agent 一轮的用量 = 该轮各次“生成”请求 usage 逐项相加；任一次该项为 null，则这一项记 null。计数请求不计入。
- 分支只读 `.git/HEAD`，不启动 git 进程；1.4 的分支只显示、只记录，不切换。
- “连接”节如实写“Agent 未报告 MCP 服务列表”，本步不做 [重新连接]。
- “输出”节本步用工具记录近似，界面注明“来自 Agent 的工具记录，1.5 后改为工作副本的实际改动”。
- 起始页快捷键沿用 Alt+N；权限只开放只读 / 需审批；不放“闲时任务”。
- 遇到上面没覆盖、会改变用户可见行为或数据含义的选择，先在验收记录写清选项，停下来问用户。

### 10.4 阶段总览与顺序

| 阶段 | 内容 | 依赖 | 预计提交 |
|---|---|---|---|
| 0 | 开工准备：基线检查、验收记录骨架 | — | 1 |
| 1 | 用量数据层（协议、适配器、Gateway、接口） | 0 | 1～2 |
| 2 | 轻量化样式 | 0 | 1 |
| 3 | 右侧“详细”六节（含分支、常用环境、改动文件） | 1、2 | 2～3 |
| 4 | 输入框上下文圆环、每轮用量小字 | 1、3 | 1 |
| 5 | 对话导航条 | 2 | 1 |
| 6 | 新建任务起始页 | 2、3（常用环境） | 1～2 |
| 7 | 1.3 审查遗留：ISSUE-0061、0060、0062 | 0 | 1～3 |
| 8 | 调研文档（离线部分可与阶段 1 并行写） | 1 | 1 |
| 9 | 全量验收、真实补验（需同意）、收尾 | 1～8 | 1～2 |

顺序理由：先有数据（1）和样式（2），后面的界面才不会返工；起始页改的入口最多，放在样式和详细面板稳定之后；遗留问题（7）互不依赖，放在界面之后集中处理，也可以在等待用户批准真实补验时做。

### 10.5 阶段 0：开工准备

1. 读 `AGENTS.md`、`.agent/` 全部细则、本节、8.2、ui-design 6.11～6.15、design 15.5；用 `.claude/launch.json` 的 `prototype` 配置（端口 8765）在浏览器打开原型 `workbench.html`，看“详细”、圆环、导航条、起始页的实际样子。
2. `git status` 确认干净；跑三项检查，记下基线（2026-11-12 为 789 通过 / 3 跳过）。
3. 建 `docs/acceptance/step-1.4.md`：基线、范围（引用本节）、待验收清单（10.15 每一条）。
4. 提交：`docs(acceptance): 建第 1.4 步验收记录骨架 + 基线`。

### 10.6 阶段 1：用量数据层

目标：每轮用量从 Agent 一路存进数据库并能通过接口读到；网页暂不显示。

协议（`packages/protocol/src/index.ts`，只增）：
- `TurnUsage`：`inputTokens`、`outputTokens`、`thoughtTokens`、`cacheReadTokens`、`cacheWriteTokens`、`totalTokens`，每项为非负安全整数或 null；另有 `source: 'agent' | 'independent'`。
- 事件 `turn.usage`：`{ messageId, usage: TurnUsage }`，messageId 是本轮用户消息的 id。
- `TaskUsage`：`{ segments: [{ sessionId, agent, model, startedAt, turns, reportedTurns, totals: TurnUsage }], total: TurnUsage, turns, reportedTurns }`。合计只加报告了的值；某项在所有已报告轮次里都是 null 时合计也是 null。
- `GET /tasks/:id/usage` 返回 `TaskUsage`；`Hello.features` 加 `taskUsage: true`。

适配器（`packages/adapters`）：
- `types.ts`：`prompt()` 返回 `{ stopReason, usage? }`，usage 为上面的六个字段。
- `acp/session.ts`：从 `session/prompt` 的响应里取 `usage`，每个字段只接受非负安全整数，其他值记 null；响应没有 usage 时不返回 usage。
- `fake.ts`（演示 Agent）：每轮返回一组固定的合成用量，并发一次 `usage_update`，方便网页开发和测试。

Gateway：
- `db.ts` 的 `MIGRATIONS` 末尾追加：`turn_usage(task_id, session_id, message_id, usage_json, at)`，主键 `(task_id, message_id)`，随任务删除。
- `tasks.ts` 的 `runTurn`：prompt 返回后写一行并发 `turn.usage`；Agent 没给 usage 时也写一行（各项 null），以便界面显示“未报告”。取消、出错的轮次同样写（各项 null），不伪造。
- 独立 Agent（`independent/task-runtime.ts` 的 `prompt`）：回合结束时从请求账本取本回合的生成请求，按 10.3 相加后作为 usage 返回。
- 新路由放 `http/tasks.ts`，鉴权与其他任务路由一致。

测试（默认 `npm test`）：
- protocol：TurnUsage / TaskUsage 合法与非法值（负数、小数、字符串、多余字段）。
- adapters：PromptResponse 有 / 无 / 坏 usage（用 `test/fixtures` 里的假 ACP）。
- gateway：一轮写入一行与事件；多轮、多会话段汇总；null 传播；独立回合多请求相加；旧任务无数据返回 0 轮；无令牌 401、坏 Origin 403。

验收：检查全过；用演示 Agent 在浏览器里发两轮，调用 `GET /tasks/:id/usage` 返回 2 轮且合计正确，结果写进验收记录。

提交：`feat(gateway): 记录每轮 token 用量并提供任务用量汇总接口 + ...`。

### 10.7 阶段 2：轻量化样式

目标：正式网页的观感和原型 `lite.css` 一致，只改样式、不改布局和功能。

1. 逐条对照 ui-design 6.11 和 `lite.css`：
   - 对话区去外框；用户消息右对齐、浅灰圆角胶囊、不显示头像和“你”；
   - Agent 回复直接排正文，徽标 20px；工具组不加外框；
   - 侧栏 [新建任务] 改描边按钮；
   - 输入框圆角 16px、细边框；
   - 顶栏只留任务标题、状态、视图切换和面板按钮（顶栏里的项目、分支等信息在阶段 3 移进“详细 → 环境”；本阶段调整时不能让信息消失）；
   - 大块彩色只留给“需要你处理”（琥珀）和出错（红）。
2. 颜色和尺寸放进 `tokens.css` 的变量，深浅两套都给值。
3. 不引入新依赖，不改组件结构（结构调整留给阶段 3～6）。

验收：深浅主题各看一遍任务页、Agent 页、设置页，与原型对照，差异写进验收记录；检查全过。

提交：`style(web): 按原型改为轻量化样式 + ...`。

### 10.8 阶段 3：右侧“详细”六节

目标：SidePanel 的“计划”标签改为“详细”，一列六节，可折叠，收起时有摘要。

结构：
- 拆出 `components/details/` 下每节一个组件（环境、计划、上下文、会话 token 用量、连接、输出），SidePanel 只负责标签、折叠状态和布局。
- 折叠状态存进 `state/prefs.ts`（按设备），默认只展开“计划”和“上下文”。
- 提供一个“打开详细并滚到某节”的方法，供阶段 4 的圆环调用。

各节（摘要即收起时标题行右侧的一句）：

1. **环境**（摘要：项目名）
   - 运行位置“本机”；项目名、文件夹路径；分支。
   - 分支：Gateway 读 `<项目>/.git/HEAD`（`ref: refs/heads/x` 取 x；分离头显示前 7 位；不是 git、读不到或内容异常就不显示），给 `Project` 加可选 `branch: string | null`。`.git` 是文件时按其中的 `gitdir:` 解析一层，失败就不显示。只读这一两个小文件，限制读取大小。
   - [存为常用]：保存“项目 · 分支”组合。协议加 `SavedEnvironment {id, name, projectId, branch}`，接口 `GET /environments`、`POST /environments`、`DELETE /environments/:id`，存一张新表（迁移追加）。最多 50 个，项目删除时一起删。
2. **计划**（摘要：已完成 / 总数）：沿用现有 PlanList。
3. **上下文**（摘要：N% · Agent · 模型）
   - “已用 N%”和“used / size”，来自最新的 `session.usage`；没有 size 时只显示 used，不显示百分比。
   - 8px 横条：没有分类明细时只有“已用”和“剩余”两段，图例写“分类明细 Agent 未报告”。分类明细的数据结构等阶段 8 调研后再定，本阶段不加协议字段。
   - 独立 Agent：没有 `session.usage` 时用任务状态里最近一次上下文预检（`context_json`）的估算值，明确标“估算”。
4. **会话 token 用量**（摘要：合计 · N 轮）
   - 读 `GET /tasks/:id/usage`，收到 `turn.usage` 事件时刷新。
   - 大字合计，旁边“N 轮 · N 段会话 · 从几点开始”；下面输入（读缓存、写缓存）、输出（思考）。
   - 有未报告的轮次时写“其中 N 轮 Agent 未报告用量，合计不含这些轮”。
   - 费用：`session.usage.cost` 有就显示；独立 Agent 显示请求账本的人工预留并注明“预留，不是实际账单”；其余写“费用未知”。额度一行写“额度未知”（阶段 8 有结论再改）。
5. **连接**（摘要：N 个可用 / 未报告）：工作台注入的 MCP（当前为空，写“工作台没有为本任务注入 MCP 服务”）；Agent 侧写“Agent 未报告 MCP 服务列表”，并列出 `caps.mcp` 支持的传输方式。
6. **输出**（摘要：N 个文件）
   - 适配器：ACP 工具内容里的 diff 除了原有的一行文字，再在 `tool.update` 里加可选结构化字段 `files: [{ path, added, removed, created }]`（协议只增，原文字输出保留）。
   - Gateway：新增 `GET /tasks/:id/files`，按会话汇总：ACP Agent 来自 kind 为 edit / create / delete 的工具及其 files；独立 Agent 来自 `independent_file_receipts`。同一路径合并，最近的在前。
   - 网页：文件名 + 所在目录，行尾 +N −N 或“新建”，默认 5 个，[再显示 N 个]。注明数据来源（见 10.3），点击暂不跳转。

“改动”标签保持占位。原 SidePanel 里“上下文”一节列的项目 / Agent / 模型 / 账号 / 权限 / 工作区，分别移到“环境”和“上下文”节，不丢信息。

测试：分支读取（分支、分离头、非 git、`.git` 是文件、超大或乱码 HEAD）；常用环境增删、上限与鉴权；文件汇总的合并与排序；diff 结构化字段解析；网页折叠默认值与摘要文字（纯函数测试）。

验收：演示 Agent 任务和一个独立 Agent 任务各看一遍六节；折叠后刷新仍保持；深浅主题。

提交：可拆为“分支与常用环境”“详细面板”“改动文件汇总”三个提交。

### 10.9 阶段 4：上下文圆环与每轮用量

1. **圆环**（Composer 工具条最右、发送按钮左边）
   - 18px，数据为最新 `session.usage`；70% 以上琥珀、90% 以上红；没有 size 时灰色空心环。
   - 悬停 / 键盘聚焦显示一行“上下文 76.2k / 200k（38%）”，90% 以上补“Agent 会自动压缩较早的对话”；没有 size 时“上下文 76.2k（窗口大小未报告）”；完全没有数据时“上下文用量未报告”。
   - 点击：打开右侧面板、展开“上下文”节并滚到它。
   - 有 `aria-label`，键盘可达。
2. **每轮用量小字**（Chat 里每轮回复的末尾）
   - 一行“N token · 输入 X · 输出 Y”，悬停显示全部六项；该轮 `turn.usage` 各项都是 null 时写“用量：未报告”；还没收到事件时不显示。
   - 页面刷新后从事件历史恢复（`turn.usage` 是普通事件，随任务事件一起回放）。
3. 数字格式统一一个函数（千位用 k，保留一位小数），放 `lib/`，有单元测试。

验收：演示 Agent 多轮对话，圆环颜色在三个区间各看一次（用演示 Agent 的合成数据控制），点圆环跳到“上下文”；每轮小字与“会话 token 用量”合计一致。

提交：`feat(web): 输入框上下文圆环和每轮用量 + ...`。

### 10.10 阶段 5：对话导航条

1. 参照原型 `assets/nav-rail.js`，在对话区左侧加一列刻度：
   - 用户消息长刻度，Agent 每轮短刻度，有待审批的回复琥珀色；交接刻度留到 1.6。
   - 当前刻度高亮：可视区上方 1/3 处所在的消息，滚到底就是最后一条。
2. 交互：
   - 悬停或聚焦刻度浮出小卡片（谁、时间、开头一句）；点击平滑滚到那条消息并闪一下底色；`prefers-reduced-motion` 时不做动画和闪烁。
   - 键盘：Tab 进入，上下方向键移动，Home / End 到首尾，Enter 跳转。
3. 少于 3 条消息不显示；新消息、流式输出、审批出现或处理后更新。
4. 给每条消息加稳定锚点：`data-key` 用 `groupTurns` 现有的 key。

测试：刻度生成与类型（纯函数）、当前项计算、键盘移动逻辑。

验收：长对话里鼠标与键盘各操作一遍；减少动态效果设置下再看一次。

提交：`feat(web): 对话导航条 + ...`。

### 10.11 阶段 6：新建任务起始页

1. 路由：`state/ui.ts` 加 `{ page: 'new', preset? }`，hash `#/new`（预设用查询参数，字段与 `openNewTask(preset)` 一致：projectId / groupId / agent / model / prompt）。`openNewTask` 改为导航到起始页，8 处入口随之生效；Alt+N 不变（Ctrl+N 会被浏览器拦截，ui-design 快捷键表已注明）。
2. 页面：
   - 占满主区，右侧面板隐藏；左上 [返回]，Esc 返回；返回后原任务页的滚动位置和草稿不丢。
   - 问候语按时间段（早上好 / 中午好 / 下午好 / 晚上好）和“今天让 Agent 做什么？”。
   - 大输入框顶部胶囊：项目 ▾、分支（只显示当前分支，旁注“工作副本在之后的版本提供”）、分组 ▾、常用环境 ▾（阶段 3 的数据）。胶囊再点一次收起，Esc 收起，选中项打勾。
   - 描述框：附件复用 1.3 的 `Attachments` 组件（粘贴、拖入、+）。
   - 底部：+、权限 ▾（只读 / 需审批可选，另两项置灰并写“之后的版本提供”）、Agent · 模型 · 思考强度（复用 `AgentPicker`）、圆形派发按钮（描述为空不可点）、Ctrl+Enter 派发。
   - 选独立 Agent 时显示它的任务配置（复用 `independent-task-config.tsx`）。
3. Agent 推荐（写了描述后出现，可 [采用推荐]，附一句理由）：
   - 带图片附件时，推荐一个已启用、明确能看图的模型；
   - 否则推荐用户上次在这个项目用的 Agent · 模型；没有历史就不显示推荐。
4. 快捷入口：报错修复、周报总结、资产处理、PPT 制作。点了只填模板文字并把光标放在要补充处，不自动派发。
5. 派发：调用现有 `POST /tasks`（带附件时先建任务再上传，沿用 1.3 的做法）；成功后回到原页面，侧栏出现新任务并提示。
6. 删除 `NewTaskDialog.tsx`，把它的测试和逻辑迁到起始页；全仓 grep 确认没有残留引用。

测试：路由解析与预设、问候语时间段、推荐规则、快捷模板光标位置（纯函数）、派发参数组装。

验收：8 个入口逐个点一次都进起始页；带图片和独立 Agent 各派发一次；Esc / 返回不丢原页面状态；深浅主题。

提交：可拆为“起始页”“入口迁移并删除对话框”两个提交。

### 10.12 阶段 7：1.3 审查遗留

按顺序，每个问题单独提交，问题单时间线追加修复提交：

1. **ISSUE-0061（看门狗）**：有工具处于执行中（已开始未结束）时不计入无回应时间，或改按工具自身时限。先用假 ACP 写测试复现“长时间无输出的工具被误停”，再改。三家真实 Agent 在长命令期间是否发事件，放到阶段 9 的真实补验里顺带观察，结论写进问题单。
2. **ISSUE-0060（重复开销）**：
   - 流式片段的绑定核对改为最多每 250 毫秒一次（取消仍逐次检查）；
   - 网页按任务 + 附件 id 缓存图片 Blob（附件内容不可变）；
   - 文件修改把规则读取和原文读取合并为一次受控宿主请求。

   每项都要有测试证明安全检查没有被绕过（例如配置在流中途修订仍能被发现）。
3. **ISSUE-0062（按开头文字判定失败）**：除 Codex 代理完整封套外，开头匹配收紧为完整句式；保留 2026-11-10 真实失败样本的回归用例。

### 10.13 阶段 8：调研文档

写 `docs/research/usage-quota.md`：

1. 三家 Agent 是否报告 `PromptResponse.usage` 和 `usage_update`、各字段是否齐全。离线部分先读各适配器源码和 SDK schema 写出预期；实测结果在阶段 9 补进来。
2. Claude Code 的 `/context` 分类明细能否经 ACP 扩展或 `_meta` 取得。拿不到就写拿不到，界面保持“分类明细 Agent 未报告”；拿得到的话，先写协议设计并问用户再实现。
3. 订阅账号周期额度：Claude、Codex、CodeBuddy 有没有不读凭据文件就能取得的途径；zcode-acp 的智谱配额接口思路能否用于独立 Agent 的智谱服务（只用工作台保存的 Key，经 Gateway 请求，不在网页里直连）。能做且不违反 10.1 的，写出方案，问用户后再实现；不能做的，界面保持“额度未知”。
4. 资料写明来源、日期、固定版本；没核实的标“待验证”。

### 10.14 阶段 9：全量验收、真实补验与收尾

1. 全量检查三项；深浅主题下把 10.15 的每一条在浏览器里过一遍，截图放 `docs/acceptance/assets/`（不含密钥）。
2. 真实补验：
   - 先在 step-1.4 写清条数与费用，等用户同意。预计 Claude Code 3 条、Codex 2 条、CodeBuddy 2 条，都是“请只回复 OK”一类的短消息，在空的临时项目里，按 1.3 的口径每条记 1 元人工预留，共 7 元，实际账单未知。
   - “智谱真实补验”服务的独立 Agent 测试 3 条可直接做（长期授权）。
   - 核对：每家是否报告每轮用量和上下文；会话合计等于每轮之和；圆环数字与 `session.usage` 一致；没报告的显示“未报告”不显示 0。
3. 结果写进 step-1.4 和 `docs/research/usage-quota.md`；不通过的开问题单。
4. 更新 phase-1 第 1 节 1.4 的状态，在本节末尾追加结论小节；design / ui-design 有变化的同步版本行；devlog 记一条。

### 10.15 完成标准

- 8.2 的完成标准全部满足。
- 详细面板六节、折叠与摘要、圆环三档颜色与悬停文字、每轮用量、导航条（悬停预览、点击跳转、键盘操作）、起始页都能在真实 Agent 的任务里使用；深浅两套主题都看过。
- 有用量报告的 Agent 连续 3 轮，“会话 token 用量”合计等于每轮之和；没报告的显示“未报告”。
- ISSUE-0060、0061、0062 关闭或有明确结论；`docs/research/usage-quota.md` 写完；`NewTaskDialog` 已删除且无引用。
- 默认测试、类型检查、构建全部通过；10.6～10.12 列出的测试都在。

### 10.16 1.4 结论（2026-11-13）

第 10.15 节五条完成标准达到，具体逐项证据见 [step-1.4 最终结论](../acceptance/step-1.4.md#阶段-9-最终结论2026-11-13)。最终代码修复提交为 `123f736`，已推送 main；类型检查、默认测试与构建通过，853 通过 / 3 跳过，比基线增加 64 项通过测试。

- 新起始页八入口、带图与独立派发、返回保留、选择器和模板通过；详细六节、折叠摘要、上下文圆环、每轮用量、导航及深浅主题已实际操作。减少动态效果通过浏览器临时模拟验证并还原。
- Claude、Codex、独立 Agent 各连续三轮，用量合计与逐轮求和一致，刷新保留。CodeBuddy 三轮 token 未报告，界面明确显示未报告；上下文无有效窗口不显示比例，费用无单位保持未知。
- ISSUE-0060、0061、0062 已修复；三家 70 秒工具正常结束，无无回应提醒。真实补验获批 9 条 / 9 元人工预留，已用满，无异常重试；实际账单与真实 10 分钟超时边界未验证，后者由离线缩时回归覆盖。
- 用量与额度调研完成；用户决定本步保持额度未知，未实施新额度查询。NewTaskDialog 已删除，应用及包源码无残留引用。
- 补充验收限制：原生文件拖入被电脑工具的跨窗口坐标限制挡住，仍未验证，记 [ISSUE-0070](../issues/ISSUE-0070-native-attachment-drag-verification.md)；文件选择、粘贴、带图派发及重复预览已通过，不把这些结果冒充拖入通过。
- 定时检查最初创建失败，未获得任务 ID；本机自动化配置未发现本项目 1.4 的匹配任务，没有可确认删除的任务。当前进度已落盘，不声明“已删除”或“自动唤醒已验证”。

### 10.17 审查后修复复验（2026-11-14）

ISSUE-0071 为部分用量合计补逐字段覆盖说明，ISSUE-0072 为无回复的失败/取消轮次补用量显示；收尾发现的 ISSUE-0073 通过显式私有缓存路径及消除宿主托管退出等待解决。所有修复均有撤修失败、恢复通过的回归证据，未放宽时限、删断言或增加跳过。

默认三项检查通过：863 通过 / 3 原有跳过。浏览器工具本轮恢复，两个 P2 的深浅主题、键盘聚焦和刷新回放已实际操作并归档截图，见 [step-1.4 追加复验记录](../acceptance/step-1.4.md)。本次没有追加真实收费调用；10.16 中未验证的其他历史边界保持。

## 11. 1.5 实现规格（2026-11-15，分阶段执行版）

> 2026-11-15 用户决定 G1 + N2：git 允许任务 worktree 必要的共享仓库元数据写入；非 git 新任务改为独立文件副本，显式应用结果后才写原目录。以下第 11.3.1 节覆盖本节其余位置残留的非 git 原目录运行、丢弃等于回滚等旧表述，阶段顺序不变。ISSUE-0077 的规格冲突已解决。

> 范围见第 1 节 1.5 行和 8.3；设计依据 design 8（任务与工作区）、9（权限与审批）、11.5（资产与快照）、13（数据模型），界面依据 ui-design 4.2、5.1、5.2、5.7、6.2、6.3，原型 `docs/prototype/workbench.html`（“改动”面板）和 `docs/prototype/kanban.html`。
> 本节写给接手开发的 Agent：按 11.4 的阶段顺序做，每个阶段做完、检查通过、提交之后再进下一阶段。

### 11.1 总体约束

1. 第 2 节接口规则照旧：网页只走 `/api/v1`；新类型只在 `packages/protocol` 里加，只增不改；网页里不拼接本机路径，路径都由 Gateway 给出。
2. **用户的项目目录是最高优先级的保护对象。**
   - 新任务只有用户在界面上明确点 [合并]、[应用结果] 或 [撤销应用 / 回滚] 时，工作台才写原项目文件。git 的必要 worktree 登记、任务 aic/ 分支和共享对象写入是 G1 明确例外；不改主目录当前分支及其他分支、标签、配置、远端。已有 inplace 任务保持旧行为并明确提示。
   - 合并前项目目录有未提交改动时停下提示，不覆盖、不 stash、不 reset。
   - 冲突在工作副本里处理，不在用户目录里留下半合并状态。
   - 不 push、不 fetch、不改远端；不删除、不改写任务分支以外的分支和标签；不改用户的 git 配置。
3. 不做 1.6、1.7 的事：交接、任务账本、`.aic/TASK.md`、换 Agent、局域网。
4. 默认 `npm test` 离线、不花钱、不启动真实 Agent、不访问外网。git 测试只在测试自己创建的临时目录里建仓库，不碰本仓库和用户的任何仓库。
5. 真实调用：
   - “智谱真实补验”服务（工作台独立 Agent，Coding Plan 额度）的测试，用户已长期授权，可以直接做；
   - Claude Code、Codex、CodeBuddy 和其他收费调用，先在验收记录写明条数、内容和预估费用，用户同意后再做；
   - 异常即停，不自动重试，不为了制造失败换模型。
6. 真实补验只用验收专门新建的临时项目（放在 `%TEMP%` 或 `.aic-data` 外的临时目录），**不在用户的真实项目上做合并、回滚**。
7. 不读取、不复制任何第三方凭据（`~/.claude`、`~/.codex/auth.json`、`~/.codebuddy`、`~/.workbuddy`、`~/.zcode` 等），不改第三方软件的设置和登录。
8. 每个阶段结束都跑 `npm run typecheck`、`npm test`、`npm run build`。改了界面要用 `.claude/launch.json` 的 `app` 配置（端口 17890，数据在 `.aic-data`）在浏览器里实际操作，深浅两套主题都看。
9. 记录按 `.agent/records.md`：
   - 新建 `docs/acceptance/step-1.5.md`（用模板），每阶段追加一节，末尾维护“当前进度”；
   - 开发笔记追加到当月 `docs/devlog/`；
   - 新问题开 `docs/issues/`，编号接着现有最大号；
   - 设计有变化时同步 design / ui-design 的版本行。
10. 提交按 `.agent/commit-convention.md`，一个阶段至少一个提交，验收只写真实做过的验证。

### 11.2 现状（2026-11-15 只读调研）

| 方面 | 现在有的 | 缺的 |
|---|---|---|
| 运行目录 | ACP Agent 的 cwd 是 `project.path`（`tasks.ts` ensureRuntime → `session/new`、resume/load、子进程 cwd、审批卡 cwd）；独立 Agent 的文件根和命令 cwd 也是 `project.path`（`task-runtime.ts` open） | 工作副本 |
| 数据库 | `tasks` 表已有 `workspace_kind, workspace_path, branch, base_ref, snapshot_before, snapshot_after` 列（db.ts v1），全仓没有读写；`projects.ignore_globs` 列也未使用 | 实际使用、权限规则表 |
| git | Gateway 从不启动 git；`project-branch.ts` 只读 `.git/HEAD`；`isGit` 在建项目时由 `existsSync(.git)` 写入后不再刷新；本机 git 2.49.0 | git 封装 |
| 进程 | adapters 的 `runCli`（`acp/launch.ts`，带超时、stdin、taskkill 进程树）可复用；`IndependentCommandExecutor` 用隔离 HOME，不适合跑需要用户 git 身份的命令 | — |
| 状态 | `TaskStatus` 已含 `queued、merged、discarded`；按 Agent 的并发上限与先进先出队列已在 `agents/service.ts` | 队列内调序 |
| 权限 | 适配器 `permissionLevels` 只声明 `['readonly','ask']`；`tasks.ts` checkPermission 与独立 Agent 三处拦截；`onPermission` 已写好 workspace / full 自动放行；Claude / CodeBuddy 映射 plan / default / acceptEdits / bypassPermissions，Codex 映射 read-only / workspace-write / agent-full-access | 规则引擎、“总是允许”（ISSUE-0006；适配器 `acp/permissions.ts` 和网页 `Chat.tsx` 都把 allow_always 过滤掉了） |
| 改动面板 | `SidePanel` 的“改动”标签是占位；“详细 → 输出”来自工具记录（`task-files.ts`） | diff 接口和面板 |
| 看板 | 没有视图切换（`shell.css` 只留了样式注释） | 看板 |
| 项目设置 | 没有界面；`PATCH /projects` 只接受 name、defaultAgent | 项目设置页 |
| 数据目录 | `AIC_DATA_DIR` 或 `%APPDATA%\AI_Console`；附件有“启动时清理 + 每小时一次”的定时清理可参照 | `worktrees/`、`shadow/` |

### 11.3 默认决定（已定，执行中不必再问）

1. **工作副本位置**：`<数据目录>/worktrees/<项目ID>/<任务短ID>`（git worktree 或非 git 独立副本）。非 git 影子仓库在 `<数据目录>/shadow/<项目ID>/<任务短ID>`，工作树是任务副本，绝不指向原项目目录。原型里写的 `%LOCALAPPDATA%` 以数据目录为准。
2. **分支名** `aic/<任务短ID>-<英文短名>`，英文短名由任务标题里的 ASCII 字母数字生成，没有就只用短 ID。基准分支默认项目当前分支（起始页显示，本步不提供选择其他分支）。
3. **新任务默认隔离**：git 项目用 worktree，非 git 项目用 copy（独立副本加影子快照）。已有的旧任务记为 `inplace`，继续在项目目录里运行，不迁移；界面照旧提示“直接修改项目文件”。
4. **非 git 项目**：
   - 同一项目的任务串行执行（后来的排队，界面写原因）；
   - 每轮开始前、结束后各打一次快照（不是只在任务首尾），这样回滚能回到“任务开始前”，查看改动按任务累计；
   - 单个文件超过 50 MB 不进影子仓库，任务开始时记录这些文件的大小和修改时间，回滚时列出“无法回滚的大文件”；资产备份（11.5 的 assetblobs）不在本步做。
   - “复制一份并行运行”不在本步做。
5. **git 调用**：Gateway 新增 `git.ts` 封装，启动时解析 `git.exe` 绝对路径，没装 git 时 git 项目的新任务报错并提示安装（非 git 项目也需要 git 来做影子快照，同样提示）。所有 git 调用：参数数组、不经 shell、有超时、`GIT_TERMINAL_PROMPT=0`、继承用户自己的 git 配置（提交身份），stdout / stderr 不进事件和日志原文（只记命令种类和退出码）。
6. **合并**（只对 git 项目）：
   1. 工作副本有未提交改动时，先在工作副本里提交，提交说明默认“任务标题”，合并对话框里可改；
   2. 检查项目目录：有未提交改动或当前分支不是基准分支时停下提示；
   3. 在**工作副本**里把基准分支合并进任务分支，有冲突就停下，列出冲突文件，提供 [让 Agent 解决冲突]（发一条消息给本任务的 Agent）和 [在资源管理器中打开工作副本]；
   4. 无冲突后，在项目目录执行压缩合并（默认）或保留提交记录的合并，这一步不应再有冲突，万一失败立即 `merge --abort` 并报错；
   5. 成功后任务状态改为“已合并”。
7. **丢弃**：二次确认后删除 worktree 和任务分支，状态改为“已丢弃”。非 git 未应用任务只删除副本与影子仓库，绝不写原项目；已应用任务先走独立的撤销应用流程。
8. **回滚**：git 项目在合并后提供 [撤销这次合并]（仅当项目目录在合并后没有新的提交和未提交改动时，用 `git revert` 生成一个撤销提交，不改写历史）；非 git 应用前的 [回滚副本到任务前] 只写副本，应用后的 [撤销这次应用] 按 11.3.1 校验原目录再恢复。回滚前二次确认，显示受影响文件和无法回滚的大文件。
9. **清理**：已合并或已丢弃的工作副本 7 天后自动删除，设置页可改天数；删除任务时立即删除它的工作副本和分支。清理只删工作台自己建的目录和 `aic/` 前缀分支。
10. **带入工作副本的文件**：项目设置里一组通配符（默认空），新建 worktree 时从项目目录复制匹配的未跟踪文件；合计超过 100 MB 时先在界面确认。“准备脚本”不在本步做。
11. **权限规则**：
    - 新表 `permission_rules`（项目级），字段：id、projectId、ord、action（allow / ask / deny）、tool（shell / edit / read / any）、match（命令通配）、path（路径通配，相对工作副本根）、source（manual / always_allow）、createdAt。
    - 全局“始终禁止”清单内置只读，优先级最高：删除工作区外文件、修改系统目录、`git push`、`format`、`rm -rf /` 一类；先写成固定列表，在 design 9.2 记录。
    - 匹配顺序：始终禁止 → 项目规则从上到下 → 权限级别默认行为。
    - [总是允许] 在审批卡上预览将生成的规则（只作用于这一类命令 / 这个目录），确认后写入。只写我们自己的规则，同时不把 allow_always 转发给 Agent（Agent 自己记住的规则不受我们控制）。
    - 独立 Agent 的文件工具和命令工具同样走规则引擎。
12. **开放“工作区内自动 / 全自动”（2026-11-15 用户选择 A）**：本步仅演示 Agent 与工作台独立 Agent 开放，第三方 Agent 继续只读 / 需审批，原生自动模式延期，见 ISSUE-0088。只在任务运行于隔离工作副本（worktree 或 copy）时可选；`inplace` 旧任务仍只有只读 / 需审批。全自动开启时二次确认，琥珀色提示。独立 Agent 的“工作区内自动”只自动放行工作副本内的文件修改，命令仍按规则或审批（命令不是系统沙箱）；“全自动”放行除始终禁止外的全部操作。
13. **在 IDE 中打开**：本步改为 [在资源管理器中打开工作副本]（Gateway 启动 `explorer.exe <路径>`，只接受工作台登记的工作副本路径）。
14. **看板**：按原型 6 列；只有“排队中”可拖动 / `Alt+↑/↓` 调序（只影响等待顺序，不改状态）；“等待审批”卡片可直接 [允许]（走同一个审批接口）；“已完成”列只列近 7 天。
15. 遇到上面没覆盖、会改变用户可见行为、会写用户目录或数据含义的选择，先在验收记录写清选项和建议，停下来问用户。

#### 11.3.1 G1 + N2 的执行细则（2026-11-15 用户决定）

- 用户已选择 G1 + N2 并要求独立推进；这是对原默认方案的明确更新，不再请求同一方案批准。git 元数据例外不允许 push、fetch、远端更新、修改用户配置或非任务分支。
- 非 git 新任务使用 `copy`，旧 `shadow` 含义不改、不迁移。副本只复制普通文件和目录；忽略规则沿用内置大目录和项目 ignoreGlobs。符号链接、目录联接等不跟随，报告无法安全准备工作区，不能借链接写到原目录。数据目录与项目互相包含时拒绝准备，防止递归复制。
- 原项目只读枚举、复制并记录文件内容摘要。复制前后核对源文件，变化即停止准备并保留可读错误，不启动 Agent。忽略项不复制、不应用、不删除。
- 50 MB 仍是影子快照上限，不是文件复制上限；大文件复制到副本，记录大小、mtime 与摘要，diff 标记大文件，快照不收录。副本文件复制总量超过 100 MB 时沿用界面确认门槛，未确认不复制、不启动 Agent；不新增资产备份机制。
- 同一非 git 项目的任务仍串行。每轮在副本上打前后快照，首个快照作为累计 diff 与副本回滚基准。
- 非 git 面板提供 [应用结果…]，复用 `/tasks/:id/merge`，返回明确的 applied 结果；应用后任务终态可复用 merged，展示为“已应用”，禁止继续对话。先列全部改动、提示大文件无法回滚，再由用户确认。原目录与准备时基线存在变化则整体停止，列出变化文件，不覆盖、不部分应用；应用前再次核对。
- 应用按文件事务执行：准备临时文件和本次覆盖文件的短期恢复材料，逐项写入，失败恢复操作前状态；该临时恢复材料仅用于本次操作故障恢复，不是长期资产备份。成功后保留应用清单及内容摘要。撤销应用只在原目录仍匹配应用后的清单时执行；任何后续修改都停止并提示。超过 50 MB 的改动项仍明确列为无法回滚，不伪称完整恢复。
- [还原文件] 和未应用时的回滚始终只写任务副本。非 git 丢弃只清副本。清理沿用 7 天与工作台登记边界，涵盖 copy 和对应影子仓库。
- 阶段 1 增加独立副本准备 / 删除、原目录不变、复制确认阈值和影子仓库绑定副本的临时目录测试；阶段 2 的 cwd、文件根与环境文案改为副本路径，新增协议 kind `copy`；阶段 3 在副本上还原与计算 diff；阶段 4 增加应用结果、原目录漂移拒绝、失败恢复、撤销应用测试。阶段 5～8 沿用原顺序和门槛。
- 阶段 2 起始页非 git 文案：“会在独立副本中修改，确认应用结果后才更新项目文件”；环境显示“独立副本（快照）”。所有“直接修改，每轮快照”的旧提示只适用于旧任务，不用于新任务。

### 11.4 阶段总览与顺序

| 阶段 | 内容 | 依赖 | 预计提交 |
|---|---|---|---|
| 0 | 开工准备：基线、验收骨架 | — | 1 |
| 1 | git 封装与工作区管理（后端核心，不接任务） | 0 | 1～2 |
| 2 | 派发接入：新任务在工作副本里运行；项目设置的最小后端 | 1 | 1～2 |
| 3 | 改动接口与“改动”面板；“详细 → 输出”改为实际改动 | 2 | 2 |
| 4 | 合并、丢弃、回滚、冲突与清理 | 3 | 2 |
| 5 | 权限规则引擎、“总是允许”、项目设置页 | 2 | 2 |
| 6 | 开放“工作区内自动 / 全自动” | 2、5 | 1 |
| 7 | 看板 | 2 | 1～2 |
| 8 | 全量验收、真实补验（需同意）、收尾 | 1～7 | 1～2 |

顺序理由：先有可靠的工作区（1、2），改动面板和合并（3、4）才有对象；规则引擎（5）是开放自动档（6）的前提；看板（7）只依赖任务状态，放在后面不阻塞主线，也可以在等待用户批准真实补验时做。

### 11.5 阶段 0：开工准备

1. 读 `AGENTS.md`、`.agent/` 全部细则、本节、第 1 节、8.3、design 8、9、11.5、13，ui-design 4.2、5.1、5.2、5.7、6.2、6.3；用 `.claude/launch.json` 的 `prototype` 配置（端口 8765）打开原型 `workbench.html`（看“改动”面板）和 `kanban.html`。
2. `git status` 确认干净；跑三项检查，记下基线（2026-11-15 为 866 通过 / 3 跳过）。
3. 建 `docs/acceptance/step-1.5.md`：基线、范围、待验收清单（11.14 每一条）、“当前进度”。
4. 提交：`docs(acceptance): 建第 1.5 步验收记录骨架 + 基线`。

### 11.6 阶段 1：git 封装与工作区管理

目标：后端能可靠地建 / 删工作副本、打快照、算改动，全部有真实临时仓库测试；还不接任务。

1. `packages/gateway/src/git.ts`：
   - 启动时找 `git.exe`（PATH 解析为绝对路径），记版本；找不到时 `available=false`。
   - `run(args, { cwd, gitDir?, workTree?, timeoutMs, signal, maxOutput })`：参数数组、不经 shell、超时、输出上限、可取消；返回 stdout（Buffer）、退出码；错误只带命令种类（如“worktree add”）和退出码，原始 stderr 只在开发模式写日志且先脱敏。
   - 复用 adapters 的 `runCli` 或同等实现（taskkill 进程树）。不要用 `IndependentCommandExecutor`（隔离 HOME 会丢掉用户的 git 身份）。
2. `packages/gateway/src/workspaces.ts`（WorkspaceManager）：
   - `createWorktree(task)`：校验项目是 git 仓库（`rev-parse --is-inside-work-tree`）、取当前分支和 HEAD 提交作为 base_ref、`worktree add -b aic/... <路径> <base>`、复制“带入工作副本的文件”；Git LFS 仓库记录检测结果（`.gitattributes` 含 `filter=lfs`），按需拉取不在本步验证，写进验收记录。
   - `removeWorktree(task)`：`worktree remove --force` + 删除任务分支；只接受工作台登记的路径和 `aic/` 前缀分支。
   - `snapshot(workspace, label)`（非 git copy）：影子仓库 `--git-dir=<shadow> --work-tree=<任务副本>`，首次 `init`；按忽略规则（内置大目录 + 项目设置）和 50 MB 上限 `add -A` 后 `commit --allow-empty`，返回提交 id；大文件清单另存。
   - `diff(task)`：git 项目为“base_ref 到工作副本当前内容”（含未提交改动、新文件）；非 git 为“任务首个快照到最新快照”。返回文件列表（路径、状态 A/M/D/R、增删行数、是否二进制）和单文件 unified diff（有大小上限，超限返回“文件过大”）。
   - 所有路径用 realpath 校验必须在工作副本或项目目录内。
3. 迁移：使用已有的 `workspace_*` 等列，不改含义；新增 `workspace_large_files`（JSON）列或单独小表记录大文件清单（迁移追加）。
4. 测试（默认 `npm test`，测试里用临时目录 `git init` 建仓库，设置测试专用的 user.name / user.email 环境变量，不读用户全局配置也能跑）：
   - worktree 建 / 删、分支命名、带入文件与 100 MB 阈值、路径越界拒绝；
   - 快照首次初始化、忽略目录、50 MB 文件排除并列出、空改动；
   - diff：新增 / 修改 / 删除 / 重命名 / 二进制 / 未提交改动 / 超大文件；
   - git 不存在、超时、取消、输出超限。

验收：检查全过；测试数增加；在验收记录里写清 Git LFS 只做了检测。

提交：`feat(gateway): git 封装与工作区管理 + ...`。

### 11.7 阶段 2：派发接入

目标：新任务在隔离工作副本里运行，界面能看到运行位置。

1. 协议（只增）：`Task` 加可选 `workspace: { kind: 'worktree' | 'copy' | 'shadow' | 'inplace'; path: string | null; branch: string | null; baseRef: string | null; baseBranch: string | null }`。
2. 派发：
   - `TaskService.create`：git 项目建 worktree，非 git 项目建 `copy` 副本；失败时任务进入“失败”并给出可读原因（例如“没有安装 git”“项目目录不是有效的 git 仓库”），不退回到直接在项目目录运行。
   - `ensureRuntime`：ACP Agent 的 cwd、独立 Agent 的文件根和命令 cwd 改为工作副本路径；copy 使用副本目录，只有旧 shadow / inplace 仍是项目目录。
   - 非 git 项目：同一项目同一时间只运行一个任务（在现有 Agent 队列之外加项目级串行），排队时任务显示“等待同项目的任务结束”；每轮开始前、结束后调用 `snapshot`。
3. 项目设置最小后端：`PATCH /projects/:id` 增加可选 `ignoreGlobs`、`carryGlobs`（带入工作副本的文件）；`Project` 返回这两项。界面在阶段 5 做。
4. 网页：“详细 → 环境”显示运行位置（工作副本路径或“独立副本（快照）”）、分支、基于哪个分支；对话页头部显示分支名（ui 5.1）；起始页把“工作副本在之后的版本提供”改为如实说明（git 项目“会在独立的工作副本里修改”，非 git 项目“会在独立副本中修改，确认应用结果后才更新项目文件”）。
5. 去掉界面和提示里已经不成立的“工作副本在之后的版本提供”类文案，全仓 grep 核对。
6. 测试：派发后工作副本存在且 cwd 正确（假 ACP 记录 `session/new` 的 cwd）；独立 Agent 文件工具不能写到工作副本外；非 git 项目串行与快照次数；git 不可用时的失败提示；旧 inplace 任务行为不变。

验收：演示 Agent 和独立 Agent 各在一个临时 git 项目、一个临时非 git 项目里派发一次，核对文件改在了工作副本 / 快照记录了改动；深浅主题看环境节。

提交：`feat(gateway): 新任务在工作副本中运行 + ...`。

### 11.8 阶段 3：改动接口与“改动”面板

1. 接口：
   - `GET /tasks/:id/changes`：文件列表与合计（+N −N），实时计算，带短时缓存，工作副本变化后失效；
   - `GET /tasks/:id/changes/file?path=...`：单文件 unified diff（路径必须在列表里）；
   - 二进制文件只返回“二进制文件”标记和大小变化，前后对比预览（design 11.5）不在本步做。
   - 收到 `tool.end`、回合结束、快照完成时发 `task.changes_updated` 事件（只带任务 ID 和合计），网页据此刷新。
2. “改动”面板（按原型 `workbench.html` 的结构）：
   - 头部“相对 <基准分支> 的全部改动 +N −N”（非 git 写“相对任务开始前”）；
   - 文件列表：状态标记、目录 + 文件名、+/−；点击打开单文件 diff：旧 / 新行号、增删着色（tokens 里已有 diff 颜色）、行内词级高亮可后做；
   - 文件头 [还原文件]（git：从 base 检出该文件到工作副本；非 git：从任务前快照恢复该文件），二次确认；[评论] 不在本步做；
   - 底部合并区留位置给阶段 4。
3. 对话里“修改文件”的工具行加 [在改动面板中查看]，打开面板并定位文件（ui 6.2）。
4. “详细 → 输出”改用 `changes` 的文件列表；说明文字改为“工作副本的实际改动”；`inplace` 旧任务继续用工具记录并注明。
5. 测试：接口的列表、单文件、越界路径、二进制、缓存失效；网页 diff 解析与行号（纯函数）。

验收：在临时项目里让演示 Agent 和独立 Agent 改 3 个文件（新增、修改、删除各一），面板与 `git diff` 结果逐项一致；还原单个文件后列表更新。

提交：可拆为“改动接口”“改动面板与输出节”两个提交。

### 11.9 阶段 4：合并、丢弃、回滚与清理

1. 接口：
   - `POST /tasks/:id/merge`（`{ strategy: 'squash' | 'merge', message }`）；
   - `POST /tasks/:id/discard`；
   - `POST /tasks/:id/rollback`（非 git 回滚到任务前；git 撤销合并）；
   - `POST /tasks/:id/workspace/open`（资源管理器打开）；
   - 都要求任务空闲，并发操作互斥；返回结构化结果：`merged`、`conflict { files }`、`dirty { files }`、`wrong_branch`、`rolled_back { skippedLargeFiles }` 等。
2. 按 11.3 第 6～9 条实现流程；每一步失败都恢复到操作前状态（工作副本里的合并失败要 `merge --abort`）。
3. 合并后可以继续对话吗：不可以。已合并 / 已丢弃的任务输入框禁用并说明，可以 [基于这次结果新建任务]（预填描述，走起始页）。
4. 清理定时器：参照附件清理（启动时一次 + 每小时），删除超过保留天数的已合并 / 已丢弃工作副本；设置页加“工作副本保留天数”（默认 7）。删除任务时同步删除。
5. 网页：
   - “改动”面板底部：[丢弃任务…] [在资源管理器中打开] [合并到 <基准分支>…]；
   - 合并对话框：提交说明（可改）、压缩 / 保留提交记录、将合并的文件数；
   - 冲突提示卡：冲突文件列表、[让 Agent 解决冲突]（发一条固定说明给本任务 Agent，说明在工作副本里解决冲突并提交）、[在资源管理器中打开工作副本]；
   - 回滚对话框：受影响文件、无法回滚的大文件。
6. 测试（真实临时仓库）：干净合并（压缩 / 保留记录）、项目目录有未提交改动、当前分支不对、冲突后让 Agent 解决再合并、撤销合并（以及合并后有新提交时拒绝）、丢弃、非 git 回滚（修改 / 新建 / 删除文件、大文件跳过）、清理只删到期且属于工作台的目录。

验收：临时 git 项目完成一次“改动 → 合并 → 撤销合并”，临时非 git 项目完成一次“改动 → 回滚”，结果用 `git log` / 文件内容核对写进验收记录。

提交：可拆为“合并与丢弃”“回滚与清理”两个提交。

### 11.10 阶段 5：权限规则、“总是允许”与项目设置页

1. 迁移新增 `permission_rules`（字段见 11.3 第 11 条）；协议加 `PermissionRule` 与 `GET / PUT /projects/:id/rules`（整表替换，带 revision 防并发覆盖）。
2. PermissionBroker（Gateway）：
   - 匹配输入：ACP `request_permission` 的工具种类、标题、rawInput 里的命令和路径（已有 `toolTarget` 提取逻辑可复用）；独立 Agent 的文件工具和命令参数。
   - 匹配顺序：始终禁止 → 项目规则 → 权限级别默认；命中 deny 直接拒绝并告诉 Agent 原因；命中 allow 自动放行并在对话里留一行“已按规则自动允许：<规则>”。
   - 路径通配相对工作副本根；工作副本外的路径不能被 allow 规则放行。
3. “总是允许”：
   - 适配器 `acp/permissions.ts` 与网页 `Chat.tsx` 不再隐藏这个按钮，但它不转发 allow_always 给 Agent：点击后先预览规则（例如“允许执行 `npm test*`”“允许修改 `src/**`”），确认后写规则并对本次请求回 allow_once；
   - 关闭 ISSUE-0006。
4. 项目设置页（ui 5.7，新路由 `#/projects/:id/settings`，侧栏项目菜单进入）：基本信息（名称、路径、是否 git，路径只读）、默认 Agent、忽略目录、带入工作副本的文件、权限规则表（可拖动排序、来源标注、删除；始终禁止清单只读置顶）。
5. 测试：规则顺序与命中即停、始终禁止不可覆盖、通配匹配（含 Windows 路径大小写与分隔符）、工作副本外路径、revision 冲突；“总是允许”生成的规则内容。

验收：用演示 Agent 触发一次命令审批，点 [总是允许]，再次触发时自动放行并有记录；在项目设置页删除规则后恢复审批。

提交：可拆为“规则引擎与总是允许”“项目设置页”两个提交。

### 11.11 阶段 6：开放“工作区内自动 / 全自动”

1. 按用户选择 A：演示与独立 Agent 的隔离任务四档可选；第三方 Agent 和 `inplace` 任务两档。Gateway 给出任务级可用档位；协议不改已有字段，`Task` 上加可选 `permissionLevels` 或在 AgentInfo 之外另给任务级可选列表（二选一，写进验收记录）。
2. 去掉 `tasks.ts` checkPermission 和独立 Agent 三处对这两档的拦截（仍拦 `inplace`），提示文案改为说明原因。
3. 独立 Agent 按 11.3 第 12 条实现两档行为，并经规则引擎。
4. 网页：输入框与起始页的权限菜单按任务可用档位显示；全自动二次确认与琥珀提示沿用现有实现；第三方提示“第三方 Agent 本步仅支持只读 / 需审批”，旧任务提示“直接在项目目录运行的旧任务不能使用”。
5. 测试：演示和独立隔离任务四档正确判定；第三方即使声明四档也由 Gateway 拒绝自动档，原生只读 / 需审批映射保持；`inplace` 拒绝自动档；始终禁止与项目 deny 在全自动下仍生效。

验收：演示 Agent 和独立 Agent 在工作区内自动下改文件不弹审批、执行规则外命令仍弹审批；全自动下始终禁止的命令被拒绝。

提交：`feat(gateway): 隔离工作副本中开放自动权限档 + ...`。

### 11.12 阶段 7：看板

1. 主区头部加“对话 / 看板”切换（ui 4.3、5.2），切换不改变侧栏和右侧面板状态；选择按设备记住。
2. 看板按原型 6 列：排队中（显示“第 N 位，等 X 空位”，可拖动和 `Alt+↑/↓` 调序）、运行中（用时 + 当前动作）、等待审批（卡片上 [允许] [查看]）、待验收（+/− 行数）、失败或中断（内嵌错误与恢复按钮）、已完成近 7 天（已合并 / 已丢弃 / 已回滚标签）。顶部筛选项目或分组，右上角各 Agent 并发占用。
3. 调序接口：`POST /agents/:kind/queue/order`（或任务级 `queuePosition`），只影响排队顺序；Gateway 队列支持按指定顺序取下一个。
   - 实现选用 `POST /api/v1/tasks/:id/queue`，正文 `{ position: 正整数 }`。`Task.queue` 区分 Agent 与项目等待队列；跨资源调序和运行任务移动被拒绝。演示按回合占名额，第三方仍按会话占名额。草稿不冒充排队，顶部注明未派发数量；暂停归入失败或中断。详细显示规则见 ui-design 5.2。
4. 点卡片：右侧抽屉“摘要 / 改动”，[打开对话]。
5. 测试：列归类（纯函数）、队列调序后的启动顺序、键盘调序。

验收：同时派发超过并发上限的演示任务，在看板里调序并核对启动顺序；等待审批卡片直接允许；深浅主题。

提交：`feat(web): 看板视图与排队调序 + ...`。

### 11.13 阶段 8：全量验收、真实补验与收尾

1. 全量检查三项；深浅主题下把 11.14 的每一条在浏览器里过一遍，截图放 `docs/acceptance/assets/`（不含密钥）。
2. 真实补验（只在验收新建的临时项目里）：
   - 先在 step-1.5 写清条数、内容与费用，等用户同意。预计 Claude Code 3 条、Codex 3 条、CodeBuddy 2 条短任务（例如“在 notes.txt 末尾加一行 OK”），按每条 1 元人工预留共 8 元，实际账单未知。
   - 2026-11-15 用户已批准 Claude Code 3 条、Codex 3 条，约 6 元人工预留；明确说明 CodeBuddy 无额度，本步不执行其两条，保留未验证（ISSUE-0091）。其余停止条件不变。
   - 同日补充决定覆盖上一条 CodeBuddy 限制：用户允许用已添加的自定义模型，恢复其两条；先核对工作台能够明确选中，不可确认时保留未验证，不回退无额度的自带模型，不修改第三方设置或登录。全批仍为原 8 条、约 8 元人工预留。
   - “智谱真实补验”服务的独立 Agent 测试可以直接做（长期授权）。
   - 核对：每家在 worktree 里改文件、改动面板正确、合并到临时仓库、撤销合并；非 git 临时项目的改动与回滚；演示与独立 Agent 工作区内自动档下改文件不弹审批（第三方自动档按用户决定延期）；Claude / Codex 在 worktree 路径下的会话恢复是否正常（换目录可能影响它们按目录保存的会话，结论写进验收）。
3. 2026-11-15 用户批准 ISSUE-0093 方案 A：第三方显式模型在新建 / 恢复时缺失、设置失败或实际不一致，必须在 prompt 前停止并保留选择；仅 model=null 使用原生默认。思考强度单独失败不冒充模型失败。离线反向与全量通过后，用当前 custom-local:glm-5.3 新建 git / 非 git 两条 CodeBuddy 补验；连同此前异常条，总上限 9 条、约 9 元人工预留，异常即停。
4. 2026-11-15 第九条等待审批超过既定观察上限后停止；用户选择 A：CodeBuddy 非 git 保留未验证，不追加收费，继续智谱与收尾，最终明确列出缺口（ISSUE-0094）。
5. 结果写进 step-1.5；不通过的开问题单。
6. 更新 phase-1 第 1 节 1.5 的状态，本节末尾追加结论小节；design / ui-design 有变化的同步版本行；devlog 记一条。

### 11.14 完成标准

- 第 1 节 1.5 行的完成标准：在 git 项目和非 git 项目各完成一个改代码的任务，并分别合并（非 git 为应用结果）和回滚。
- 新任务默认在隔离工作副本中运行，用户项目文件只在明确合并 / 应用结果 / 回滚时被写入；git 允许 G1 必要仓库元数据例外；项目目录有未提交改动时合并被拦下，非 git 原目录偏离准备基线时应用被拦下。
- “改动”面板文件列表、单文件 diff、还原文件、合并 / 丢弃 / 回滚、冲突处理可用；“详细 → 输出”显示实际改动。
- 权限规则与“总是允许”可用，ISSUE-0006 关闭；“工作区内自动 / 全自动”在演示与独立 Agent 的隔离任务中可用，始终禁止清单生效；第三方本步保持只读 / 需审批（用户选择 A，ISSUE-0088）。
- 看板六列、排队调序、卡片直接允许可用。
- 默认测试、类型检查、构建全部通过；11.6～11.12 列出的测试都在；深浅两套主题都看过。

### 11.15 1.5 收尾结论（2026-11-15）

按用户批准的 G1 + N2、第三方自动档 A 范围，11.14 六项功能标准达到；阶段 0～8 已执行，详细逐条证据、阶段提交与历史失败均见 step-1.5 最终结论。最终默认测试 1067 通过 / 3 跳过，类型检查、构建通过，深浅主题及关键撤修反向验证完成；无新增依赖。

真实补验不冒称全部成功：Claude / Codex 各三条完整闭环通过；CodeBuddy GLM5.3 git 通过，非 git 按用户 A 决定保留未验证（ISSUE-0091 / 0094），第三方共 9 条后不追加收费。独立智谱两条均实际自动写入，文件成果的 git 合并 / 非 git 应用与回滚通过；非 git 最终回复触及既定输出预算，完整成功回合未通过（ISSUE-0095），已停止且未重试。显式模型回退 ISSUE-0093 在 a9a7e39 修复并经反向、全量验证。

第三方自动档仍延期（ISSUE-0088）；LFS 按需拉取、真实断电恢复和实际等满七天不冒充已验证。没有定时任务被创建，因此无待删除任务。后续 1.6、1.7 未开始。

## 12. 1.6 实现规格（2026-11-16，分阶段执行版）

> 范围见第 1 节 1.6 行；设计依据 design 7（会话、上下文与记忆，重点 7.2～7.6、7.9）、13（数据模型），界面依据 ui-design 6.5（换 Agent 发送时才交接）、6.8（交接分隔条），调研见 `docs/research/handoff.md`、`docs/research/context.md`。
> 本节写给接手开发的 Agent：按 12.4 的阶段顺序做，每个阶段做完、检查通过、提交之后再进下一阶段。

### 12.1 总体约束

1. 第 2 节接口规则照旧：网页只走 `/api/v1`；新类型只在 `packages/protocol` 里加，只增不改；网页里不拼接本机路径。
2. 1.5 的工作区边界照旧：用户项目目录只在用户明确合并 / 回滚时写入。本步新增的 `.aic/` 文件只写在任务的工作副本里，**不进入改动列表、任务提交和合并**；直接在项目目录运行的旧任务（inplace）不写 `.aic/`。
3. 交接默认全自动、不弹窗（design 7.5.4 只列四种打扰情况）。不能为了“保险”加确认框。
4. 交接不能凭空编造：确定性内容（用户原话、改动文件、失败命令、计划、被拒审批）直接从事件库和工作区取，不经过模型；叙述内容只有配置了摘要模型才生成，且按 schema 输出，没内容就省略。
5. 不做 1.7 的事（局域网），也不做项目记忆 L2（任务合并后提炼、检索、`.aic/MEMORY.md`）——L2 推迟到后续阶段，本步交接内容里“相关项目记忆”一节省略。
6. 默认 `npm test` 离线、不花钱、不启动真实 Agent、不访问外网；git 测试只在测试自建的临时目录里做。
7. 真实调用：
   - “智谱真实补验”服务（工作台独立 Agent，Coding Plan 额度）的测试，用户已长期授权，可以直接做，也可以作为本步离线开发时的摘要模型真实验证；
   - Claude Code、Codex、CodeBuddy 和其他收费调用，先在验收记录写明条数、内容和预估费用，用户同意后再做；
   - 异常即停，不自动重试，不为了制造失败换模型。
8. 不读取、不复制任何第三方凭据（`~/.claude`、`~/.codex/auth.json`、`~/.codebuddy`、`~/.workbuddy`、`~/.zcode` 等），不改第三方软件的设置和登录。交接内容发给另一家 Agent 前必须脱敏（12.3 第 9 条）。
9. 每个阶段结束都跑 `npm run typecheck`、`npm test`、`npm run build`；改了界面要用 `.claude/launch.json` 的 `app` 配置（端口 17890，数据在 `.aic-data`）在浏览器里实际操作，深浅两套主题都看。
10. 记录按 `.agent/records.md`：新建 `docs/acceptance/step-1.6.md`，每阶段追加一节，末尾维护“当前进度”；开发笔记追加到当月 `docs/devlog/`；新问题开 `docs/issues/`，**开单前先读 `docs/issues/README.md` 当前最大编号**（2026-11-16 为 ISSUE-0103）；设计变化同步 design / ui-design 版本行。
11. 提交按 `.agent/commit-convention.md`，一个阶段至少一个提交，验收只写真实做过的验证。

### 12.2 现状（2026-11-16 只读调研）

| 方面 | 现在有的 | 缺的 |
|---|---|---|
| 换 Agent | 被拦：`tasks.ts` 的 `switch()`（“跨 Agent 交接会在之后的版本提供”）；换模型不能 H0 / H1 时也拦；网页 `AgentPicker` 对换 Agent 弹“需要交接”说明；Composer 的 `Switcher` 已有“等当前步骤完成 / 立即中断”和 `pendingSwitchStore` | 交接本身、“发送时才交接” |
| 换账号 | 第三方旧账号已停用（1.3 / 9.15），只剩本机配置；`switchProfile` 在会话存储不同时提示“需要交接” | 见 12.3 第 12 条 |
| 会话表 | `sessions.parent_session_id`（只写不读）、`handoff_id`（未用）；每次启动插一行并发 `session.started{resumed}` | 交接关系 |
| 记忆 / 交接表 | 无 `task_memory`、`handoffs`、FTS 表；协议预留特性名 `Handoff: 'context.handoff'` | 全部 |
| 事件 | 消息、工具（start / update{files} / output / end）、计划、审批、用量、改动合计等事件齐全；`events.replay` 列未用，`session/load` 回放的更新直接丢弃，不进事件库 | `session.handoff` 等事件 |
| MCP | `SpawnOptions.mcpServers`（stdio，服务名须带 `aic-` 前缀，`session.ts` 会过滤），Gateway 目前不传；ISSUE-0001 实测三家会拉起注入的 `aic-echo`，“模型能否真正调用”未验证；仓库只有手写 stdio 的测试夹具 `adapters/test/fixtures/echo-mcp.mjs`，没有 `@modelcontextprotocol/sdk` | `aic_history` |
| 工作区 | `WorkspaceManager.get / diff`、`runtimePath`；`.aic/` 没有任何代码写入，且目前会出现在改动和合并里 | `.aic/` 排除 |
| 首条消息 | `runTurn` 直接 `conn.prompt({text,attachments})`，没有前置内容；`embeddedContext` 只用于附件 | 交接内容注入 |
| 独立 Agent | 对话存在 `independent_messages`（哈希链）、人工总结 `independent_checkpoints`；换服务 / 模型时已按 9.29 / ISSUE-0056 只移除专用续传资料 | 转写导出 |
| 窗口大小 | `session.usage.size`（Agent 报告）；ACP 适配器的 `ModelInfo.contextWindow` 一律 null；独立 Agent 能力里有 `contextWindow` | — |
| 摘要模型 | 没有任何“便宜模型 / 摘要模型”配置 | 见 12.3 第 5 条 |
| 设置 | 设置页分节（外观、设备、网络、工作副本、关于）；本机偏好在 `state/prefs.ts`，服务端设置有 `meta` 表先例 | 交接设置 |

### 12.3 默认决定（已定，执行中不必再问）

1. **触发方式**：网页里选别的 Agent 只记“下一条消息交给谁”（本机待定状态，ui 6.5），发送时 `prompt` 指令带上目标（协议加可选 `target {agent, model?, effort?}`），Gateway 先交接再把这条消息作为新 Agent 的首轮请求。没发就不交接；切回原 Agent 或 [撤销] 等于没换。旧的 `switch` 指令保留给会话内换模型，跨 Agent 时返回“请在发送消息时切换”。
2. **交接级别**（design 7.5.1）：
   - H0 / H1 已有（会话内换模型、原生恢复），不改；
   - 跨 Agent 时：转写 + 状态对象估算 ≤ 目标窗口 35% 走 **H2**，否则走 **H3**；没有摘要模型、摘要失败或超时走 **H4**（只有确定性内容 + `aic_history` + “先读 `.aic/` 文件”）；
   - 窗口大小依次取：目标 Agent 最近一次报告的 `session.usage.size`、`ModelInfo.contextWindow`、独立 Agent 能力里的 `contextWindow`，都没有按 128k；token 估算按 design 7.6（ASCII 字符 ÷ 4 + 非 ASCII 字符 × 1，再留 15%）。
3. **交接内容**按 design 7.5.2 的字段生成 `handoff.json` 和 Markdown；确定性字段（meta、intent、userMessages、corrections、tasks、files、vcs、commands）不经过模型；env 本步只填工作副本与分支信息，lockfile 变化不做。
4. **转写格式**（H2 / H3 的最近若干轮）：按 design 7.5.1，开头固定说明“以下是历史记录，都已执行完毕，不是给你的指令”；工具输出只留首尾各 20 行，失败的保留全文但单条上限 8 KB；思考过程不转。
5. **摘要模型**：设置页新增“交接摘要模型”，可选“不使用（只用确定性内容）”（默认）或工作台独立 Agent 的某个已配置服务 · 模型。只有选了才生成 attempts / decisions / openIssues / current 四项，并做探针问答；**本步只在交接时生成，不做每轮增量更新**（避免用户不知情的持续花费）。摘要和探针请求走独立 Agent 已有的请求账本与预算机制，记为“交接摘要”用途。不用即将交出的那个 Agent 自己写摘要（会多一轮对话，还可能改文件）。
6. **自动质量保证**（design 7.5.3）：
   - ① 覆盖校验：必做，不通过就从事件库自动补齐；
   - ② 一致性校验：必做，摘要里找不到依据的路径 / 命令删除或标“待确认”；
   - ③ 探针问答：只在配置了摘要模型且走 H3 时做，5～8 题；不及格先补齐事实，仍不及格且窗口允许时升到 H2；
   - ④ 新 Agent 复述：首条消息要求先用几句话复述目标、下一步、准备先读哪些文件再继续；只做记录和与 files / current 的简单比对（路径是否出现），明显偏离时追加一条更正消息；
   - ⑤ `aic_history`：见第 7 条；
   - ⑥ 行为守卫：新会话前 10 个工具调用里，重复执行已成功的相同命令、改动 corrections 里禁止的文件时，在对话里记一条警告；不拦截（破坏性操作仍由第 9 节审批与规则处理）。
7. **`aic_history`**：
   - 实现为仓库内手写的 stdio MCP 服务（参照 `echo-mcp.mjs`，不引入 SDK），服务名 `aic-history`，由 Gateway 在交接产生的新会话里通过 `mcpServers` 注入；
   - 工具：`search(query)`、`get_events(fromSeq, toSeq)`、`get_file_at(checkpoint, path)`、`list_decisions()`；只能读本任务的数据；
   - 它通过 Gateway 的新内部接口读取数据：每个会话一个只读、只限本任务、会话结束即失效的令牌，经环境变量传给 MCP 进程；接口仍校验 Host，不接受浏览器 Origin；
   - 输出同样脱敏，单次结果有大小上限；
   - 调用次数记进交接记录（design 7.5.3 ⑤）。
8. **`.aic/` 文件**：
   - 写在工作副本根目录：`.aic/TASK.md`（任务目标、约束、计划、改动、命令，确定性渲染）、`.aic/handoffs/<序号>.md` 与 `.json`；
   - WorkspaceManager 在改动列表、单文件差异、合并前自动提交（加 `:(exclude).aic`）、非 git 应用 / 回滚和快照里都排除 `.aic/`，并有测试证明 `.aic/` 永远不进入用户项目；
   - 不写用户仓库的 `info/exclude` 或任何 git 配置；
   - inplace 旧任务不写文件，交接内容只内联在首条消息里。
9. **敏感信息**：发给新 Agent 前，对交接内容和转写做脱敏：已知密钥（工作台保存的 Key、会话里登记的 secrets）、常见密钥格式、`.env` / `.env.*` 文件内容。本步自动打码并在分隔条上写“已打码 N 处”，不弹窗；“第一次问你一次”的设置推迟。
10. **检查点**：交接前给工作副本打检查点——git 工作副本提交到工作台自己的引用 `refs/aic/checkpoints/<任务ID>/<序号>`（不建分支、不动任务分支的 HEAD 与暂存区，用私有索引生成树）；非 git 副本用已有影子快照。[切回原 Agent] 时可选择把工作副本恢复到该检查点（二次确认，列出受影响文件）。inplace 旧任务不打检查点、不提供恢复。
11. **切回原 Agent**：原会话不删除；切回时走原生恢复（H1），恢复不了就作为一次新的交接（反方向）。
12. **换账号的交接**：第三方账号切换已在 1.3 停用（只用软件自身配置），本步不恢复；独立 Agent 换服务 / 模型沿用 9.29 与 ISSUE-0056 的“保留可移植历史”做法，不需要交接。把第 1 节 1.6 行里“换账号的交接”改为“已由 9.15 与 9.29 覆盖”，并在验收里说明。
13. **权限**：目标 Agent 不支持当前权限级别（例如第三方只开放只读 / 需审批，而任务是全自动）时不交接，返回可读错误并建议先改权限；独立 Agent 作为目标时沿用其任务配置（没有配置时提示先填独立配置，不自动替用户选服务）。
14. **正在执行时切换**：沿用 Composer 已有的“等当前步骤完成 / 立即中断”，有未处理审批时同样先问（design 7.5.4 第 1 条）。
15. **设置**：“交接前让我确认”（默认关，开启后发送前弹出可编辑的交接内容）和“交接摘要模型”放服务端设置（`meta` 表），因为交接发生在 Gateway；预算比例、35% 门槛先用默认值，不做界面。
16. 遇到上面没覆盖、会改变用户可见行为、会写用户项目目录或改变数据含义的选择，先在验收记录写清选项和建议，停下来问用户。

### 12.4 阶段总览与顺序

| 阶段 | 内容 | 依赖 | 预计提交 |
|---|---|---|---|
| 0 | 开工准备：基线、验收骨架 | — | 1 |
| 1 | 任务账本（确定性）与 `.aic/TASK.md`、`.aic/` 排除 | 0 | 2 |
| 2 | 交接内容构建：转写、状态对象、预算、脱敏、覆盖与一致性校验（纯后端，不发给 Agent） | 1 | 2 |
| 3 | `aic_history` MCP 服务与内部只读接口 | 1 | 1～2 |
| 4 | 交接执行：发送时切换、检查点、新会话注入、复述比对、行为守卫 | 2、3 | 2 |
| 5 | 摘要模型、探针问答与 H3 | 4 | 1～2 |
| 6 | 网页：待切换提示与撤销、交接分隔条、查看交接内容、切回原 Agent、设置 | 4 | 2 |
| 7 | 全量验收、真实补验（需同意）、收尾 | 1～6 | 1～2 |

顺序理由：先有确定性数据（1）和能离线检查的交接内容（2），交接才有可靠素材；`aic_history`（3）独立于发送流程，可以并行；摘要模型（5）是可选增强，放在 H2 / H4 跑通之后；界面（6）在后端流程稳定后做。

### 12.5 阶段 0：开工准备

1. 读 `AGENTS.md`、`.agent/` 全部细则、本节、第 1 节、design 7 与 13、ui-design 6.5 与 6.8、`docs/research/handoff.md`、ISSUE-0001。
2. `git status` 确认干净；跑三项检查，记下基线（2026-11-16 为 1080 通过 / 3 跳过）。
3. 建 `docs/acceptance/step-1.6.md`：基线、范围、待验收清单（12.13 每一条）、“当前进度”。
4. 提交：`docs(acceptance): 建第 1.6 步验收记录骨架 + 基线`。

### 12.6 阶段 1：任务账本与 `.aic/TASK.md`

1. 迁移新增 `task_memory`（design 13：id、task_id、kind、content、source、source_seq、pinned、superseded_by、created_at、updated_at），kind 本步用 goal、constraint、decision、file、command、issue、next、plan。
2. 确定性写入（design 7.3，不调用模型）：
   - 任务创建：goal（任务描述原文）；
   - 改文件的工具结束：file（路径、操作、会话、最近 seq；有 `tool.update.files` 时带增删行数）；
   - 命令类工具结束：command（命令、成功与否、输出首尾各 20 行，脱敏）；
   - 计划更新：plan（只保留最新一版）；
   - 审批被拒：constraint（连同理由）；
   - 网页对话里每条用户消息旁加 [记为约束]（写 constraint，来源 user）。
3. `.aic/TASK.md`：每轮结束、账本变化时在工作副本根目录重写（渲染格式写进 design 7.9），有大小上限；inplace 任务不写。
4. WorkspaceManager 全面排除 `.aic/`（12.3 第 8 条），先写测试再改：改动列表、单文件差异、合并前自动提交、非 git 应用 / 回滚、快照，都看不到 `.aic/`，合并后用户项目里没有 `.aic/`。
5. 接口：`GET /tasks/:id/memory`（只读列表）、`POST /tasks/:id/memory`（只允许 kind=constraint，来源 user）、`DELETE /tasks/:id/memory/:itemId`（只删 user 来源条目）。
6. 测试：每种写入、脱敏、TASK.md 渲染与上限、`.aic/` 排除（git 与非 git 都测）、接口鉴权。

验收：演示 Agent 在临时 git 项目里跑一轮改文件和命令，核对账本条目和 TASK.md；合并后用户项目里没有 `.aic/`。

提交：可拆为“账本与接口”“.aic 文件与排除”两个提交。

### 12.7 阶段 2：交接内容构建（不发送）

1. `packages/gateway/src/handoff/`：
   - `transcript.ts`：从事件库生成转写（忽略 replay 事件；按会话分段；工具输出截断规则见 12.3 第 4 条）；
   - `state.ts`：生成 handoff.json 的确定性字段；vcs 从 WorkspaceManager 取分支、基准、改动文件与增删行数；
   - `budget.ts`：token 估算、窗口取值、H2 / H3 / H4 判定、按 design 7.6 份额截断；
   - `redact.ts`：脱敏（12.3 第 9 条），返回打码次数；
   - `checks.ts`：覆盖校验（工作区每个改动文件、每条失败命令、每条约束 / 纠正、每个未完成计划条目都要出现，缺了自动补）和一致性校验（叙述字段里的路径 / 命令必须能在事件库或工作区找到）；
   - `render.ts`：Markdown（design 7.5.2 开头固定说明 + 7.5.6 的分节）。
2. 协议（只增）：`HandoffDocument`（handoff.json 的 schema）、`HandoffLevel`（H2 / H3 / H4）、`HandoffQuality`（补齐项、校验结果、打码次数、探针得分可选）。
3. 迁移新增 `handoffs`（design 13：id、task_id、from_session_id、to_session_id、level、content_md、document_json、quality_json、edited_by_user、created_at）。
4. 接口：`POST /tasks/:id/handoff/preview`（目标 Agent / 模型 → 返回将发送的内容与级别，不发送，供“交接前让我确认”和测试使用）。
5. 测试（全部离线，用合成事件）：
   - 转写格式与截断、replay 排除、多会话分段；
   - 状态对象各字段、覆盖校验能补回被截掉的改动文件和失败命令；
   - 预算分级的边界（35% 门槛、窗口未知按 128k）；
   - 脱敏：工作台 Key、常见密钥格式、`.env` 内容；
   - 中文、超长消息、空任务。

验收：用一个真实跑过的演示任务调用 preview，人工检查内容合理（写进验收记录，不含密钥）。

### 12.8 阶段 3：`aic_history`

1. `packages/gateway/src/handoff/history-mcp.mjs`（或 TS 编译产物，按仓库现有脚本形式）：手写 stdio JSON-RPC，实现 `initialize`、`tools/list`、`tools/call`；四个工具见 12.3 第 7 条。
2. Gateway 内部接口 `/api/v1/internal/history/*`：只接受会话令牌（不接受设备令牌与浏览器 Origin），只读本任务，令牌在会话结束或任务删除时失效；结果脱敏、有上限。
3. `get_file_at(checkpoint, path)`：只能读该任务检查点里的文件，路径必须在工作副本内。
4. 适配器与 Gateway：交接产生的新会话启动时，在 `mcpServers` 里加 `aic-history`（命令为 `process.execPath` + 脚本绝对路径，环境变量传令牌与端口）。非交接会话不注入。
5. 测试：MCP 协议握手与四个工具（直接起子进程走 stdio）、令牌越权（别的任务、过期、浏览器 Origin）、输出上限、脱敏。

验收：演示 Agent 新会话里列出工具并调用一次（假 ACP 可以模拟调用），记录调用次数。真实模型能否调用留到阶段 7（ISSUE-0001）。

### 12.9 阶段 4：交接执行

1. 协议：`prompt` 指令加可选 `target`；新增事件 `session.handoff`（from / to 会话与 Agent、级别、质量摘要、handoffId）和 `handoff.progress`（生成内容、覆盖校验、一致性校验、探针、发送五步的状态，供分隔条逐项打勾）。
2. `TaskService.prompt` 收到与当前 Agent 不同的 target 时：
   1. 检查 12.3 第 13、14 条（权限兼容、正在执行、未处理审批）；
   2. 打检查点（12.3 第 10 条）；
   3. 生成交接内容（阶段 2），写 `.aic/handoffs/`，存 `handoffs` 表；设置开启“交接前让我确认”时停下，等网页确认（可编辑）后继续；
   4. 结束旧 Agent 进程（会话保留），用目标 Agent 新建会话（cwd 为同一工作副本，注入 `aic-history`），`parent_session_id` 指向旧会话，`handoff_id` 写好；
   5. 首条消息 = 交接内容（目标 Agent 支持 `embeddedContext` 时把 TASK.md 与交接 Markdown 作为嵌入资源，否则内联）+ 用户这条消息原文 + 复述要求；
   6. 更新任务的 agent / model；发 `session.handoff`。
   任一步失败：不改任务的 agent，原会话保持可用，返回可读错误；已生成的交接记录保留供查看。
3. 复述比对与行为守卫（12.3 第 6 条 ④⑥）。
4. 独立 Agent 作为来源：转写来自 `independent_messages`；作为目标：交接内容作为其新会话的首条用户消息（沿用其任务配置与预算）。
5. [切回原 Agent]：`POST /tasks/:id/handoff/:handoffId/return`（可选恢复检查点），走 12.3 第 11 条。
6. 测试（假 ACP 两个不同 kind 的适配器模拟 Claude → Codex）：发送时才交接、未发不交接、新会话 cwd 与 mcpServers、首条消息内容、旧会话保留、失败不改 agent、权限不兼容被拒、正在执行时的两种选择、检查点创建与恢复、切回原 Agent。

验收：演示 Agent 之间、演示 Agent 与独立 Agent 之间各交接一次，核对事件、文件和会话记录。

### 12.10 阶段 5：摘要模型、探针与 H3

1. 设置“交接摘要模型”（12.3 第 5、15 条）与接口。
2. 摘要请求：用独立 Agent 的模型驱动直接发一次结构化请求（不建独立 Agent 任务会话），输入为增量事件转写，输出按 JSON schema 解析出四个叙述字段；失败、超时、解析失败一律降为 H4，不重试。请求记入请求账本（用途“交接摘要”）。
3. 探针问答：从事件库生成 5～8 道答案已知的问题，让摘要模型只看交接内容作答，本地比对打分；不及格补齐事实，仍不及格且窗口允许时升 H2。
4. 测试：用本机假 HTTP 服务模拟摘要模型（成功、坏 JSON、超时、编造路径被一致性校验删掉），探针打分与升级逻辑。

验收：用“智谱真实补验”服务做一次真实摘要与探针（长期授权），记录请求条数、结果与级别。

### 12.11 阶段 6：网页

1. 待切换（ui 6.5）：选择器选别的 Agent 后不再弹“需要交接”，对话末尾显示虚线提示“下一条消息交给 X：发送时才自动交接，不发就不交接 [撤销]”；连续换只保留一行；切回原 Agent 或撤销清除；发送时把 target 带上。
2. 交接分隔条（ui 6.8）：进行中逐项打勾；完成后胶囊“已自动交接：A（模型）→ B（模型）”加级别与校验徽标；展开显示原因、补齐项、打码次数、新 Agent 复述与比对结果；按钮 [查看交接内容]（发给新 Agent 的内容 / handoff.json / 校验记录三个标签）、[切回 A]（可选恢复检查点）、[重新交接…]（本步只提供“强制 H2 重新交接”）。
3. 任务账本：“详细”面板新增“任务账本”节（或并入“上下文”节，二选一写进验收），列出约束、改动、命令、计划；用户消息旁 [记为约束]。
4. 设置页新增“交接”一节：交接前让我确认、交接摘要模型。
5. 去掉界面里“换 Agent 需要交接，会在之后的版本提供”一类已不成立的文案，全仓 grep 核对。
6. 测试：待切换状态机（纯函数）、分隔条渲染数据、设置读写。

验收：深浅主题下完整操作一遍：选别的 Agent → 撤销；再选 → 发送 → 看分隔条进度和展开内容 → 查看交接内容 → 切回原 Agent。

### 12.12 阶段 7：全量验收、真实补验与收尾

1. 全量检查三项；深浅主题下把 12.13 的每一条在浏览器里过一遍，截图放 `docs/acceptance/assets/`（不含密钥）。
2. 真实补验（只在验收新建的临时 git 项目里）：
   - 先在 step-1.6 写清条数、内容与费用，等用户同意。预计：Claude Code 3 条（建立任务、改两个文件），交接到 Codex 后 3 条（复述、继续完成、确认没有重复改动），各家按每条 1 元人工预留，共约 6 元；实际账单未知。
   - 独立 Agent 与摘要模型的测试用“智谱真实补验”服务，可以直接做。
   - 核对：全程不弹窗；新 Agent 能说出目标和下一步；不重复已做的改动（对比交接前后的工作副本与命令记录）；`aic_history` 是否被真实模型调用（ISSUE-0001 的结论写进问题单）；选了别的 Agent 但没发消息时不交接、可以撤销；切回 Claude 能原生恢复。
3. 结果写进 step-1.6；不通过的开问题单。
4. 更新 phase-1 第 1 节 1.6 的状态（含 12.3 第 12 条对“换账号的交接”的说明），本节末尾追加结论小节；design / ui-design 同步版本行；devlog 记一条。

### 12.13 完成标准

- 第 1 节 1.6 行的完成标准：同一任务从 Claude Code 交接到 Codex，全程不弹窗，交接后继续完成且不重复已做的改动；选了别的 Agent 但没发消息时不交接、可以撤销。
- H2 / H4 在没有摘要模型时可用；配置摘要模型后 H3 与探针问答可用；任一步失败时原会话保持可用。
- 交接内容的确定性字段完整，覆盖校验能补齐缺漏；发给新 Agent 的内容已脱敏。
- `aic_history` 只读、只限本任务、会话结束后失效；`.aic/` 永远不进入改动列表和用户项目。
- 交接分隔条、查看交接内容、切回原 Agent（含检查点恢复）、交接设置可用；深浅两套主题都看过。
- 默认测试、类型检查、构建全部通过；12.6～12.11 列出的测试都在。

### 12.14 本轮验收结论（2026-11-18）

阶段 0～6 已推送。H2、H3、H4、任务账本、历史接口、工作区隔离、分隔条与切回见 [1.6 验收记录](../acceptance/step-1.6.md)。接收方禁用工具时，压缩交接仍自动发送已核实的事实，正文和分隔条说明不能回查省略的细节。

用户取消本次 Claude Code 验收。演示来源交给原生 Codex GPT-6 Luna，初轮发起搜索但审批到期。修复后另获批准的两条均通过：第一条成功读取当前任务历史，复述目标、改动和下一步；第二条经单次文件编辑审批，只在工作副本新建 Result.txt。原有两文件哈希和原项目均未变，目标没有执行 shell 命令。真实 Claude Code 交出和原生切回未验证。详情见 [ISSUE-0001](../issues/ISSUE-0001-acp-mcp-injection.md) 和 [阶段 7 验收](../acceptance/step-1.6.md)。

第 12.13 节第 2～6 项通过。两套主题均实测切回与检查点，另验证连续切回。最终离线 1122 通过、3 跳过，类型检查、构建通过。第 1 项的真实客户端范围按上述决定记录。

2026-11-18 追加离线审查：同一 Agent 重新交接失败后继续原生会话、已发送环境附件在后续材料中的脱敏、项目自有说明在副本中删除时的隔离，见 [审查记录](../acceptance/step-1.6.md)。本次未追加真实调用。
审查后默认离线 1128 通过、3 跳过，类型检查与构建通过。两套主题中接收首轮失败后均在原会话完成下一轮，详情见上述审查记录。

用户随后授权 5 元补验 Claude，采用其原生目录的 claude-haiku-5-5。一次真实提示词验证 H2 接收、实际历史搜索和正确复述。第 12.13 节第 1 项中的真实 Claude → Codex 及原生切回仍待验证。见 [Claude 补验记录](../acceptance/step-1.6.md)。

双客户端补验追加：真实 Claude Haiku 写好两个文件，真实 Codex GPT-6 Luna 收到 H2 并正确复述，但未创建 Result.txt。按约停止，未验证原生切回。第 12.13 节第 1 项仍为部分通过。见 [ISSUE-0131](../issues/ISSUE-0131-luna-handoff-result-missing.md) 和[实测记录](../acceptance/step-1.6.md)。

ISSUE-0131 的原生记录已定位到工具名称查找落空，接收提示已修正并经离线验证。本轮真实补验因源端 Claude 停止一次编辑而在交接前结束。修复后的 Luna 续写与原生切回仍待验证，第 1 项维持部分通过。见 [ISSUE-0132](../issues/ISSUE-0132-claude-stopped-tool-before-handoff.md)。

随后从保留的源会话向 Luna 发送了一条接手消息。它正确复述后尝试命令读取，守卫取消，任务归属回到 Claude。本轮未取得真实写入及原生切回证据。见 [ISSUE-0133](../issues/ISSUE-0133-luna-handoff-read-command.md)。

单条真实续验中，Luna 收到明确编辑指令和工具名，正确复述后结束回合，未创建 Result.txt。已停在 H1 前；第 12.13 节第 1 项仍为部分通过。见[验收记录](../acceptance/step-1.6.md)。

最终分轮验收通过：同一临时任务从 Claude Haiku 交给 GPT-6 Luna，复述后在同一原生 Luna 会话新增 Result.txt，随后 H1 恢复原生 Claude 并正确回忆。两个源文件字节不变，临时原项目干净。第 12.13 节六项全部通过；单条消息同时复述和续写的失败继续按 ISSUE-0131 记录。详见 [1.6 验收](../acceptance/step-1.6.md)。

## 13. 1.7 实现规格（2026-11-19，分阶段执行版）

> 范围见第 1 节 1.7 行；设计依据 design 16（本机与局域网直连）、15.3（响应式），界面依据 ui-design 5.8（设备与访问）、8（响应式、键盘、可访问性）。
> 2026-11-19 用户补充要求：网页要支持手机浏览器访问的整体适配，不只是审批路径。见 13.3 第 12 条与阶段 6。
> 本节写给接手开发的 Agent：按 13.4 的阶段顺序做，每个阶段做完、检查通过、提交之后再进下一阶段。

### 13.1 总体约束

1. 第 2 节接口规则照旧：网页只走 `/api/v1`；新类型只在 `packages/protocol` 里加，只增不改；网页里不拼接本机路径。局域网设备上的网页和本机网页是同一份代码，只是 `baseUrl` 同源不同。
2. 安全优先于方便：所有请求照旧校验令牌、Host、Origin，没有“本机免验证”或“局域网免验证”；局域网默认关闭，只在用户在本机页面上明确打开后才监听局域网地址。
3. 默认 `npm test` 离线：不真的监听局域网地址、不改防火墙、不弹 UAC、不调用 `netsh` / PowerShell 网络命令；这些都通过可注入的接口在测试里替换。
4. 改系统设置只有一处：用户在界面上打开局域网时，添加一条 Windows 防火墙入站规则（系统弹 UAC，由用户点确认）；关闭时删除。开发和测试过程中不得自行添加、修改或删除防火墙规则，也不改网络类别、网卡设置；真机验收时由用户在界面上操作，验收结束后关闭局域网、确认规则已删除。
5. 不做：局域网 HTTPS、mDNS 广播（design 16.2 写的 `_aiconsole._tcp` 推迟到手机应用阶段，验收记录说明）、外网中转、手机应用、IPv6 监听。
6. 不读取、不复制任何第三方凭据；不提交 `.aic-data/`、令牌、设备密钥。截图里的私有网段 IP 可以保留，但不能出现令牌和设备密钥。
7. 本步完成标准只需要演示 Agent（免费），不需要付费调用；如果确实要测试真实模型，按用户的长期授权：智谱 Coding Plan 与 CodeBuddy 的 glm-5.3 不限，Claude Code 最便宜的模型、Codex 的 gpt-6 luna 各 5 元，用量记进验收记录；异常即停，不自动重试。
8. 新增依赖必须先问用户（13.3 第 9 条的二维码库就是这种情况），确认仍在维护、锁定精确版本。
9. 每个阶段结束都跑 `npm run typecheck`、`npm test`、`npm run build`；改了界面要用 `.claude/launch.json` 的 `app` 配置（端口 17890，数据在 `.aic-data`）在浏览器里实际操作，深浅两套主题都看，窄屏（375px 宽）也看。
10. 记录按 `.agent/records.md`：新建 `docs/acceptance/step-1.7.md`，每阶段追加一节，末尾维护“当前进度”；开发笔记追加到当月 `docs/devlog/`；新问题开 `docs/issues/`，**开单前先读 `docs/issues/README.md` 当前最大编号**（2026-11-19 为 ISSUE-0146）；设计变化同步 design / ui-design 版本行。
11. 提交按 `.agent/commit-convention.md`，一个阶段至少一个提交，验收只写真实做过的验证。

### 13.2 现状（2026-11-19 只读调研）

| 方面 | 现在有的 | 缺的 |
|---|---|---|
| 监听 | `server.ts` 固定 `HOST='127.0.0.1'`，端口被占用时顺延 | 第二个监听地址、开关、启动时恢复 |
| Host / Origin | `auth.ts` 的 `checkHost` / `checkOrigin` 只认 `127.0.0.1:<端口>`、`localhost:<端口>` 和开发用 Vite 地址；HTTP 中间件与 `ws.ts` 握手都调用 | 动态加入已开启的局域网地址 |
| 配对 | 一次性 6 位码、2 分钟、每码输错 5 次作废、生成间隔翻倍；`POST /pairing/start` 只接受本机请求，码只打印在终端；浏览器用 HttpOnly Cookie + 设备密钥（`X-AIC-Key`），应用用 Bearer；重新配对会吊销旧设备 | 在本机页面显示配对码和二维码、局域网设备的“电脑上允许”、按 IP 限流（design 16.4：每分钟 5 次、连续失败 10 次锁 15 分钟） |
| 设备 | `devices` 表（名称、类型、最后 IP、最后使用、30 天未用失效、吊销）、`audit_log` 表（只写配对、吊销、迁移）；设置页“设备”一节能列出与吊销，文案写“局域网访问在之后的版本提供” | 本机 / 局域网标识、审计日志查看、敏感操作二次确认 |
| 功能开关 | `FeatureKey.Lan`（`access.lan`）在 `/hello` 里为 false | 打开 |
| 网页 | 窄屏（<768px）底部导航和侧栏抽屉已有；`lib/ids.ts` 已避开 `crypto.randomUUID`；`platform/browser.ts` 用系统通知与剪贴板 | 非安全来源下的降级、局域网配对页、设备与访问一节 |
| 二维码 | 无 | 见 13.3 第 9 条 |

### 13.3 默认决定（已定，执行中不必再问）

1. **开关与网卡**：设置页“设备”一节改为“设备与访问”（ui 5.8）。局域网开关默认关；打开时列出私有网段的 IPv4 地址（192.168.x.x、10.x.x.x、172.16–31.x.x，附网卡名；198.18.x、169.254.x 不列），用户选一个，Gateway 在原有 `127.0.0.1` 之外**再**监听这个地址的同一端口。设置存服务端（`meta` 表），包括网卡地址与网卡名。
2. **只在专用网络开启**：用 PowerShell `Get-NetConnectionProfile`（不需要管理员）判断所选网卡的网络类别；“公用”时开关禁用，说明原因并提示到 Windows 设置里改为“专用网络”（工作台不替用户改）；判断失败时不开启并给出可读错误。
3. **防火墙**：打开时提权一次（`Start-Process -Verb RunAs` 运行 `netsh advfirewall firewall add rule`，系统弹 UAC），规则名带实例标识（同机开发数据目录与正式数据目录互不影响），只对专用网络、本地子网来源、TCP、实际端口、`process.execPath` 生效；关闭时同样提权删除。用户在 UAC 里点“否”时开关保持关闭，提示“没有添加防火墙规则，局域网设备连不上”。查询规则用不提权的 `netsh ... show rule`。Node 升级（程序路径变化）或端口顺延导致规则不匹配时，设置页显示“防火墙规则需要更新”并提供 [更新规则]。
4. **启动时恢复**：上次开着、网卡地址仍在、仍是专用网络、规则仍匹配时自动监听；任一条件不满足就只监听本机，在设置页和终端说明原因，不自动提权。
5. **Host / Origin**：只有局域网监听成功后，`<局域网IP>:<端口>` 才加入 Host 与 Origin 白名单；关闭后立即移除，已建立的局域网 WebSocket 全部断开。仍然不开 CORS。
6. **配对（本机显示码、局域网输入、电脑上允许）**：
   - 本机页面（回环地址、已配对的设备）点 [配对新设备] → 新接口返回配对码、过期时间、局域网地址（只接受回环来源的已认证请求；“码只打印在终端”的规则对未认证请求保留）；页面显示 6 位码、倒计时和二维码，二维码内容为 `http://<IP>:<端口>/#pair=<码>`（码在 URL 片段里，不发给服务器、不进日志）。
   - 局域网设备打开地址 → 配对页提示“在电脑上的 AI Console 里点 [配对新设备] 查看配对码”；输入或扫码后提交。
   - 码正确时不立即发令牌：Gateway 生成一条待确认请求（设备名、浏览器类型、IP），通过 WebSocket 推给本机已打开的页面，弹出“有新设备请求连接 [允许] [拒绝]”，本机页面能用系统通知时同时发通知；局域网设备显示“请在电脑上确认”。允许后才发令牌（Cookie + 设备密钥，同现有做法；HTTP 下 Cookie 不加 Secure）；拒绝、2 分钟没确认、或本机没有打开的页面时作废，局域网页面说明原因。终端同时打印“有新设备请求连接，请在本机页面确认”。
   - 本机回环配对流程不变（启动脚本带码直开）。
   - 限流按 design 16.4 补上：同一 IP 每分钟最多 5 次配对请求，连续失败 10 次锁 15 分钟；与现有按码计数并存。
7. **设备**：`devices` 只增字段记录配对来源（本机 / 局域网）；列表显示“本机 / 局域网”、最后 IP、最后使用；吊销立即断开该设备的 WebSocket。关闭局域网不吊销设备，只是连不上；提供 [吊销全部局域网设备]。
8. **远程操作的额外保护（design 16.6）**：局域网设备发起以下操作时，Gateway 先挂起请求，推给本机页面二次确认（2 分钟，超时或没有本机页面即拒绝，返回可读错误“请在电脑上确认”）：
   - 开启全自动 / 工作区内自动权限、修改项目权限规则、删除项目；
   - 吊销设备（局域网开关和配对只允许本机页面操作，局域网设备上只读显示）；
   - **本步补充**：合并 / 应用 / 回滚 / 丢弃（会写用户项目目录或删工作副本），写入 design 16.6。
   - 局域网设备**不能**填写或修改 Key、登录第三方 Agent（明文 HTTP，同一网络可被窃听），界面提示“请在这台电脑上填写”；“在资源管理器中打开”这类在电脑桌面执行的操作在局域网设备上隐藏。
   - 普通审批、发消息、停止、查看都不需要二次确认（完成标准就是在手机上完成一次审批）。
9. **二维码**：需要一个二维码生成库。候选：`uqr`（unjs，无依赖）或 `qrcode-generator`。开发到这一步时先核实维护状态、许可证与体积，写进验收记录，**停下来问用户是否同意新增**；不同意就只显示大号地址和配对码，二维码记为推迟。不要手写二维码编码器。
10. **审计日志**：局域网设备发起的所有写操作（非 GET）、配对请求与结果、吊销、开关局域网、防火墙规则变化、二次确认的结果都写 `audit_log`（只记操作名、对象 ID、设备、IP、结果，不记请求体）；保留 90 天；“设备与访问”页分页查看。
11. **非安全来源的降级（design 16.5）**：局域网 HTTP 页面不是安全上下文。系统通知不可用时改为页面内提示 + 标签页标题闪烁 + 提示音（可在本设备关闭提示音）；剪贴板写入失败时弹出可手动复制的文本框；不依赖 `crypto.subtle`、`randomUUID`、Service Worker。局域网页面的设置里常驻一句“局域网连接没有加密，只在家庭或公司等可信网络使用”。
12. **手机端适配（用户 2026-11-19 补充要求）**：局域网开放后手机是主要访问方式，网页要在手机浏览器上整体可用，不只是审批路径。按 ui-design 8.1 的断点落实到每个已有页面：
    - 目标浏览器：iOS Safari、Android Chrome（及其内核的国产浏览器）；宽度 360～430px 竖屏为主，横屏和 768px 平板也要能用。
    - 覆盖范围：配对页、侧栏抽屉与底部导航、任务列表与搜索、新建任务起始页、对话（消息、思考、工具行、计划、交接分隔条、审批卡片、错误提示）、输入框（Agent · 模型选择器、权限、附件、上下文圆环、发送 / 停止）、右侧“详细”面板（全宽覆盖）、改动面板与单文件差异、合并 / 回滚对话框、看板、Agent 管理页与账号对话框、设置页（含设备与访问）、项目设置、所有对话框与提示。资产、自动化、监控等未开放的页面不做。
    - 通用规则：触控目标 ≥44px，底部导航 48px；不依赖悬停（悬停才出现的按钮在触屏上常显或收进“更多”）；对话框在窄屏全屏或底部弹出；输入框字号 ≥16px（避免 iOS 点输入框时自动放大）；用 `dvh` 与 `env(safe-area-inset-*)` 处理刘海、底部横条和弹出软键盘，软键盘弹出时输入框和发送按钮不被挡住；长路径、代码块、差异、表格只在自身内部横向滚动，页面整体不出现横向滚动条；拖拽操作有按钮替代（看板已有上下移）；文件选择可用手机相册与相机；横竖屏切换后布局正确。
    - 不改变桌面布局；宽屏样式不动，只在断点内调整。
    - 验证用浏览器开发工具的移动设备模拟（375×812、390×844、412×915，加 768×1024），阶段 7 再在真手机上复核。每个页面截一张窄屏图放 `docs/acceptance/assets/`。
    - 无法在本步适配的页面或控件开问题单记录，不能直接跳过。
13. 遇到上面没覆盖、会改变用户可见行为、会改系统设置或改变数据含义的选择，先在验收记录写清选项和建议，停下来问用户。

### 13.4 阶段总览与顺序

| 阶段 | 内容 | 依赖 | 预计提交 |
|---|---|---|---|
| 0 | 开工准备：基线、验收骨架 | — | 1 |
| 1 | 网络探测与防火墙（可注入、纯后端）、局域网设置接口 | 0 | 1～2 |
| 2 | 第二监听地址、Host / Origin 动态白名单、启动恢复、关闭断开 | 1 | 1 |
| 3 | 局域网配对：本机显示配对码、电脑上允许、按 IP 限流、设备来源 | 2 | 1～2 |
| 4 | 远程操作二次确认、局域网禁用项、审计日志 | 3 | 1～2 |
| 5 | 网页：设备与访问、局域网配对页、确认弹窗、非安全来源降级、二维码（需同意） | 3、4 | 2 |
| 6 | 手机端适配：已有页面逐个按断点调整（13.3 第 12 条） | 5 | 2～4 |
| 7 | 全量验收、手机真机验收（用户配合）、收尾 | 1～6 | 1～2 |

顺序理由：先把会动系统的部分（网卡、网络类别、防火墙）做成可替换的接口并离线测透，再开放监听；配对和权限边界在监听之后、界面之前完成，保证界面接上时安全规则已经就位；手机端适配放在新界面完成之后，一次覆盖新旧页面。

### 13.5 阶段 0：开工准备

1. 读 `AGENTS.md`、`.agent/` 全部细则、本节、第 1、2 节、design 16 与 15.3、ui-design 5.8 与 8、`packages/gateway/src/auth.ts`、`http/app.ts`、`http/system.ts`、`ws.ts`、`server.ts`、网页 `PairingPage.tsx`、`SettingsPage.tsx`、`platform/browser.ts`、`api/credentials.ts`。
2. `git status` 确认干净；跑三项检查，记下基线（2026-11-19 为 1150 通过 / 3 跳过）。
3. 建 `docs/acceptance/step-1.7.md`：基线、范围、待验收清单（13.13 每一条）、“当前进度”。
4. 提交：`docs(acceptance): 建第 1.7 步验收记录骨架 + 基线`。

### 13.6 阶段 1：网络探测与防火墙

1. `packages/gateway/src/lan/`：
   - `interfaces.ts`：列私有网段 IPv4（`os.networkInterfaces()`），带网卡名；判断私有网段的纯函数单测边界（172.15、172.32、198.18、169.254 不算）。
   - `network-profile.ts`：查询网卡的网络类别（专用 / 公用 / 域 / 未知），PowerShell 调用放在可注入的执行器后面，超时 10 秒，输出解析单测。
   - `firewall.ts`：规则名生成（带实例标识）、查询（不提权）、添加 / 删除（提权）、匹配判断（端口、程序路径、专用网络）；执行器可注入；UAC 被拒、命令失败、超时都返回可读错误。
   - `settings.ts`：`meta` 表里的局域网设置读写。
2. 协议（只增）：`LanState`（是否开启、所选地址与网卡、实际端口、网络类别、规则状态、不可用原因）、`LanInterface`、`PutLanBody`。
3. 接口：`GET /access/lan`（任何已认证设备可读）、`PUT /access/lan`（只接受回环来源；本阶段只做校验与保存，不真的监听）、`POST /access/lan/firewall`（更新规则，只接受回环来源）。
4. 测试：网段判断、类别解析、规则命令参数（只生成不执行）、公用网络拒绝、UAC 被拒、非回环来源调用修改接口被拒。

### 13.7 阶段 2：监听与边界

1. `server.ts`：保留回环监听；局域网开启时再创建一个监听所选地址、同一端口的服务（同一个 Hono 应用与 WebSocket 处理）；端口顺延后局域网用同一实际端口；监听失败时回滚开关并给出原因。
2. `auth.ts`：`checkHost` / `checkOrigin` 读取当前生效的局域网地址；关闭后立即失效。
3. 关闭局域网：停止局域网监听、断开这个监听上的全部连接与 WebSocket、删除防火墙规则（提权）。
4. 启动恢复（13.3 第 4 条）。
5. `/hello` 的 `access.lan` 改为 true；`Hello` 只增“当前连接是否来自局域网”的字段，供网页隐藏桌面操作。
6. 测试：用可注入的“局域网地址”在测试里监听回环别名（如 `127.0.0.2`；Windows 上不可用时改为只测白名单与路由逻辑，写进验收记录）；Host 为局域网地址但未开启时 403、开启后通过；Origin 同理；WebSocket 握手同理；关闭后已连接的 WebSocket 被断开；任意域名 Host（DNS 重绑定）始终 403。

### 13.8 阶段 3：局域网配对

1. 新接口：`POST /pairing/local-code`（回环来源 + 已认证）返回配对码、过期时间与局域网地址；`POST /pairing/complete` 对非回环来源改为返回“等待电脑确认”的请求 ID；`GET /pairing/requests/:id`（局域网设备等待确认时查询状态）；`POST /pairing/requests/:id/decision`（回环来源 + 已认证，允许 / 拒绝）。令牌只在允许之后通过查询结果一次性下发（Cookie + 设备密钥）。
2. 新事件：`pairing.requested`、`pairing.resolved`，只推给回环来源的连接。
3. 按 IP 限流（13.3 第 6 条），回环与局域网分开计数；锁定期间返回剩余时间。
4. `devices` 只增来源字段（迁移）；吊销时断开 WebSocket。
5. 测试：本机流程不变；局域网码正确但未确认时没有令牌；允许后能用令牌访问，拒绝和超时后不能；本机没有打开的页面时作废；限流与锁定；局域网来源调用 `local-code` 和 `decision` 被拒；同一请求 ID 不能重复领取令牌；Cookie 属性（HttpOnly、SameSite=Strict、无 Secure）。

### 13.9 阶段 4：远程操作保护与审计

1. 在一处统一判断“请求来自局域网设备”；13.3 第 8 条的操作挂起等待本机确认（新事件 `access.confirm_requested`，新接口确认 / 拒绝，只接受回环来源），超时 2 分钟。
2. 局域网禁用项：填写 / 修改 Key、第三方登录、桌面操作，返回可读错误与提示。
3. 审计日志（13.3 第 10 条）：写入、90 天清理、`GET /access/audit`（分页）。
4. 测试：每个敏感操作从局域网来源都要确认、本机来源不需要；确认后只执行一次；拒绝 / 超时不执行；禁用项被拒；审计条目不含请求体与密钥。

### 13.10 阶段 5：网页

1. 设置页“设备与访问”（ui 5.8）：局域网开关、网卡选择、网络类别与不可用原因、防火墙规则状态与 [更新规则]、地址（可复制，失败时手动复制框）与二维码、[配对新设备]（码、倒计时、二维码）、设备列表（本机 / 局域网标识、吊销、吊销全部局域网设备）、审计日志一节。局域网设备上这一节只读，开关和配对按钮不显示。
2. 局域网配对页：提示到电脑上点 [配对新设备]；读取 `#pair=` 自动填码（随后从地址栏清掉片段）；提交后显示“请在电脑上确认”和倒计时；被拒绝、超时、锁定分别说明。
3. 本机页面：新设备请求弹窗（设备名、浏览器类型、IP、[允许] [拒绝]、倒计时）；敏感操作确认弹窗（哪台设备、要做什么、对象）；多个请求排队显示。
4. 非安全来源降级（13.3 第 11 条）与局域网未加密提示。
5. 去掉“局域网访问在之后的版本提供”等已不成立的文案，全仓 grep 核对。
6. 二维码：先按 13.3 第 9 条问用户。
7. 测试：设备与访问各状态渲染、配对页状态机（纯函数）、降级逻辑。

验收：本机深浅主题下操作开关（开发预览里防火墙和网络类别用可注入的假执行器，真防火墙留给阶段 7 由用户操作）、配对弹窗、确认弹窗。本阶段新增的界面也要在 375px 宽下可用。

### 13.11 阶段 6：手机端适配

1. 先盘点：在开发预览里用移动设备模拟（375×812、390×844、412×915、768×1024，深浅主题）逐个打开 13.3 第 12 条列出的页面和对话框，把问题列成清单写进 step-1.7（页面、现象、截图），按“挡住使用 / 难用 / 不好看”分级。
2. 修复顺序：先通用基础（`dvh`、安全区、软键盘、输入框字号、横向溢出、对话框窄屏形态、触控尺寸、悬停替代），再按使用频率逐页修：对话与输入框 → 审批卡片 → 任务列表与新建任务 → 详细面板与改动 / 差异 → 合并回滚对话框 → 看板 → Agent 页 → 设置页。
3. 只在断点内改样式与交互，宽屏截图前后对比不变；不新增依赖。
4. 测试：能用纯函数或组件测试覆盖的（例如窄屏下菜单项常显、对话框形态切换）补测试；其余以浏览器操作和截图为证据。
5. 每批修复提交一次；清单里每一项写明“已修 / 开问题单（编号）”。

验收：四种模拟尺寸、深浅主题下走一遍主路径（配对 → 新建任务 → 发消息 → 审批 → 看改动 → 停止 → 设置），页面无横向滚动条，软键盘弹出时（用模拟器缩小高度近似）输入框可见。

### 13.12 阶段 7：全量验收、手机真机验收与收尾

1. 全量检查三项；深浅主题与 375px 宽下把 13.13 的每一条在浏览器里过一遍，截图放 `docs/acceptance/assets/`（不含令牌和设备密钥）。
2. 手机真机验收需要用户配合，先在 step-1.7 写清步骤，再告诉用户要做什么：
   1. 用户在本机“设备与访问”打开局域网、选网卡，在 UAC 里点“是”；
   2. 手机连同一 WiFi，用浏览器打开显示的地址（或扫码），输入配对码，用户在电脑上点 [允许]；
   3. 用演示 Agent 新建一个需要审批的任务，触发一次审批，在手机上点允许，确认任务继续并完成；
   4. 在手机上尝试一个敏感操作（例如修改权限规则），确认电脑上弹出二次确认；
   5. 吊销手机，确认手机立即失去访问；
   6. 关闭局域网，确认防火墙规则已删除（`netsh ... show rule` 查不到）、只剩本机监听。
   7. 在手机上按阶段 6 的主路径完整走一遍（竖屏和横屏各一次），弹出软键盘时确认输入框可见；有条件时换一部不同系统的手机（iOS / Android）再走一次。
   - 记录手机型号与浏览器、网络类别、规则添加与删除结果、是否出现 Windows 自带的“允许访问网络”弹窗（出现则写明原因与处理）。
3. 结果写进 step-1.7；不通过的开问题单。
4. 更新 phase-1 第 1 节 1.7 的状态，本节末尾追加结论小节；design 16（含 13.3 第 8 条补充的敏感操作、mDNS 推迟）与 ui-design 5.8 同步版本行；devlog 记一条。

### 13.13 完成标准

- 第 1 节 1.7 行的完成标准：在手机浏览器上配对后完成一次审批。
- 局域网默认关闭；只在专用网络、用户确认 UAC 后开启；关闭后防火墙规则删除、局域网地址不再被接受。
- 局域网设备必须“配对码 + 电脑上允许”才能拿到令牌；按 IP 限流与锁定生效；吊销立即生效。
- 13.3 第 8 条的敏感操作从局域网发起时都要电脑上确认；Key 与第三方登录在局域网设备上不可用；审计日志可查。
- 非安全来源下通知、剪贴板有降级。
- 手机端适配：13.3 第 12 条列出的页面在 360～430px 竖屏、横屏和 768px 下可用，无页面级横向滚动，软键盘不挡输入框，触控目标 ≥44px，桌面布局不变；真手机上走通主路径；未适配项都有问题单。
- 默认测试、类型检查、构建全部通过且离线；13.6～13.11 列出的测试都在；深浅两套主题都看过。

### 13.14 本机验收结论（2026-11-19）

- 阶段 0～6 与阶段 7 的本机验证完成。网页在回环替身下配对并完成普通审批，敏感操作仍由电脑确认。已开放页面完成移动端适配，Chrome 的深浅主题、四种规定尺寸、补充竖屏边界和横屏均有验收记录。
- 默认离线测试 1181 通过、3 跳过，类型检查与构建通过。手机真机与实际 Windows UAC、网络和防火墙规则仍待复核，第 13.13 节真机标准保持待验收。[1.7 验收记录](../acceptance/step-1.7.md) · [ISSUE-0149](../issues/ISSUE-0149-lan-phone-acceptance.md)
- 地址和六位码可以配对，扫码暂缓。mDNS 推迟到手机应用阶段。[ISSUE-0147](../issues/ISSUE-0147-lan-pairing-qr.md)
- 2026-11-21 再次审查第 1.7 步。修复运行时网络类别变化、配对领取与吊销、电脑接手待确认请求、手机计时、访问审计范围和吊销后的手机界面。待验收范围继续由 ISSUE-0149 跟踪。[本轮审查与复验](../acceptance/step-1.7.md#2026-11-21-第二次代码审查)
- 2026-11-22 用户选定在点击开启时解释 UAC 不可用的原因，并在本机自行启用 UAC 和重启。工作台在规则写操作前检查权限环境，关闭时先断开手机，残留规则可在恢复权限提示后从网页清理。实际 UAC、规则和手机主路径继续由阶段 7 的真机验收核对。[ISSUE-0179](../issues/ISSUE-0179-lan-uac-preflight.md)

---

## 14. 1.8 实现规格：Antigravity 接入与 ZCode、Codex 更新支持及测试

> 2026-11-26 新增 · 用户要求：本机新增了 Google Antigravity，且 ZCode 与 Codex 均经过多次软件更新，第一阶段需补齐对这三者的支持与完整测试，再进入第二阶段。跟踪单：[ISSUE-0181](../issues/ISSUE-0181-phase1-antigravity-zcode-codex-refresh.md)、[ISSUE-0020](../issues/ISSUE-0020-zcode-acp-bridge.md)、[ISSUE-0009](../issues/ISSUE-0009-codex-global-cli-config.md)。

### 14.1 本机与上游现状核查（2026-11-26 只读核实）

1. **Google Antigravity（新增接入）**：
   - **本机现状**：已安装 Antigravity 桌面版 `2.35.2.0`（`%LOCALAPPDATA%\Programs\antigravity\Antigravity.exe`），但尚未安装独立的官方命令行程序 `agy`（Windows 官方默认路径为 `%LOCALAPPDATA%\agy\bin\agy.exe`）。
   - **官方协议能力**（据 `antigravity.google/docs/cli/acp` 与 `ide/extensions/acp`）：官方 `agy acp` 原生内置 **ACP v1 标准服务端**（走 `stdio` JSON-RPC，自报 `Antigravity ACP Server`），与本机 Antigravity 桌面版共用系统凭据管理器中的统一登录态（无需重复登录，工作台也不需要读任何凭据文件）。原生支持模型选择、思考强度（`Low` / `Medium` / `High` / `Extra` / `Max`）、文件差异、工具执行审批（Allow / Deny）、图片与资源附件、会话加载与恢复（`load` / `resume`）。未登录时返回 `-32000 Authentication required` 并提供登录方式声明。
2. **ZCode（智谱，由“仅检测”升级为可对话 + 适配新版桌面端）**：
   - **本机现状**：本机 ZCode 桌面版已升级至 `3.18.2.10443`；核对其内置引擎 `%LOCALAPPDATA%\Programs\ZCode\resources\glm\zcode.cjs`（`--version` 报告 `0.17.1`），仍只提供自家私有协议 `zcode app-server`，无官方 `--acp` 参数。
   - **上游桥接现状**：此前 [zcode-acp.md](../research/zcode-acp.md) 评估可行的开源桥接包 `zcode-acp-server`（Apache-2.0）已从 `0.82.3` 更新至 `0.94.0`。按既有安全结论，必须锁定精确版本、跳过安装脚本（`--ignore-scripts`）、不启动其远程 hub，并在启动时显式传入 `ZCODE_ACP_MODE` 把它默认的 `yolo`（全自动免审批）强制收紧为“只读 → `plan`、需审批 → `guarded` / `edit`”。
3. **Codex（OpenAI，适配器升级与新版配置兼容回归）**：
   - **本机与仓库差距**：仓库当前仍锁定 11 月 6 日的 `@agentclientprotocol/codex-acp@2.5.0`（内含 `@openai/codex@0.165.0`）与 `@agentclientprotocol/sdk@2.4.0`；本机同时装有新版桌面端（含 `Codex++`）和旧全局 `codex-cli 0.120.0`，而 npm 官方上游已演进至 `@agentclientprotocol/codex-acp@2.12.0`、`@openai/codex@0.172.0`、`@agentclientprotocol/sdk@2.12.0`。
   - **关注点**：桌面端多次更新可能继续往共享的 `~/.codex/config.toml` 写入新配置项（曾引发 ISSUE-0009），需升级适配器与内置引擎精确版本，验证新版配置读取、登录态检测、权限档位映射、模型与思考强度切换及会话交接。

### 14.2 动工前需用户确认项与默认规则

1. **硬边界不变**：
   - 严守本文第 2 节接口规则：客户端只走 `/api/v1` REST + WebSocket，类型只在 `packages/protocol` 定义，网页零本机路径拼接。
   - 认证归属不变：Antigravity、ZCode、Codex 均沿用各自软件在本机保存的登录与配置；**严禁读取** `~/.gemini`、`~/.zcode`、`~/.codex/auth.json`、`~/.claude`、`~/.codebuddy`、`~/.workbuddy` 及 `.aic-data`。
   - 权限边界不变：三个真实 Agent 在工作台里只开放“只读（`readonly`）”和“需审批（`ask`）”两档，默认“需审批”；严禁给 Antigravity 传 `--dangerously-skip-permissions`，严禁让 ZCode 落回默认 `yolo`。
2. **需用户同意的依赖与环境准备（动手改 `package.json` 或装 CLI 前必须先获用户确认）**：
   - **本机安装官方 `agy` CLI**：由用户在终端执行官方安装命令（或明确授权 Agent 执行）将 `agy.exe` 安装至 `%LOCALAPPDATA%\agy\bin\agy.exe`；若暂未安装，工作台 Agent 页必须能清晰检测出“已安装 Antigravity 桌面版，但缺少 `agy` 命令行组件”并在界面给出一步到位的中文说明与 `[重新检测]` 按钮，不能报错崩溃。
   - **升级/新增精确版本 npm 依赖（需用户同意）**：
     - `@agentclientprotocol/codex-acp`：`2.5.0` → 升级锁定最新稳定版（当前 `2.12.0`，Apache-2.0，连同 `overrides` 中的 `@openai/codex` win32 二进制锁定精确版本 `0.172.0`）；评估是否需同步升级 `@agentclientprotocol/sdk`（若升级须确保 Claude Code 与 CodeBuddy 全量测试零退步）。
     - `zcode-acp-server`：新增锁定精确版本（当前 `0.94.0`，Apache-2.0），必须确认 `postinstall` 脚本被安全隔离或仅由 Gateway 直接以 `node dist/index.js` 子进程方式调用且不拉起其远程端口。
   - **真实模型冒烟额度确认**：跑真实连接与交接冒烟前，向用户说明每家预计发送 **≤ 4 条极短验证消息**（对话 1 条、需审批写文件与拒绝各 1 条、跨 Agent 交接 1 条），获准后再发真实请求。

### 14.3 分阶段执行计划（每阶段按单次会话可完成并自验划分）

#### 阶段 1（1.8-A）：Codex 版本升级与更新兼容回归测试
1. **改动**：在用户同意依赖升级后，更新 `packages/adapters/package.json` 与根 `package.json` 的 `overrides`，锁定新版 `@agentclientprotocol/codex-acp` 与 `@openai/codex`；核对 `packages/adapters/src/codex/index.ts` 中 `login status` 输出格式、`modeFor`（`read-only` / `workspace-write`）、`CODEX_CONFIG` 模型注入及 `configOptions` 解析在新版下是否变化；将新验证组合加入 `packages/adapters/src/verified.ts`。
2. **测试**：跑通全部现有离线契约测试，补充新版返回字段兼容单测；在本机真实环境执行 `[测试连接]`、登录状态识别、模型与思考强度切换、一次需审批文件修改（点允许与点拒绝各验证一次）及工作副本 Diff 生成，更新 `ISSUE-0009` 时间线。

#### 阶段 2（1.8-B）：新增 Google Antigravity 官方 ACP 接入与测试
1. **改动**：
   - `packages/protocol`：`AgentKind` 枚举新增 `'antigravity'`（保持向后兼容）。
   - `packages/adapters/src/antigravity/index.ts`：实现 `createAntigravityAdapter`。自动按优先级查找环境变量覆盖、`PATH` 中的 `agy`、`%LOCALAPPDATA%\agy\bin\agy.exe`（同时检测 `%LOCALAPPDATA%\Programs\antigravity\Antigravity.exe` 用于区分“完全未安装”与“仅装了桌面版未装 CLI”两种友好提示文案）；启动参数固定为 `['acp', '--disable-telemetry']`；映射权限档位与 `thought_level` / 模型 `configOptions`；处理 `-32000 Authentication required` 错误并映射为工作台的“请在 Antigravity 或终端完成登录”操作按钮；登记 `verified.ts`。
   - `packages/gateway` 与 `apps/web`：注册 Antigravity 适配器，在 Agent 管理页、新建任务起始页、统一模型选择器、交接分隔条中补齐 Antigravity 的中文名称、标识与状态展示。
2. **测试**：用扩展后的 `fake-acp-agent.mjs` 编写完整离线契约测试（未装 CLI、仅装桌面版提示、未登录 `-32000`、模型与五档思考强度 `Low`～`Max`、流式输出、工具审批允许/拒绝、会话恢复）；本机装好 `agy` 后完成真实连接探测、识图、带审批改动与工作副本合并测试。

#### 阶段 3（1.8-C）：ZCode 协议桥接接入与新版 3.18.2 实测（收尾 ISSUE-0020）
1. **改动**：在用户同意引入 `zcode-acp-server` 精确版本后，改写 `packages/adapters/src/zcode/index.ts`：保留 `findZcode` 查找 `%LOCALAPPDATA%\Programs\ZCode\resources\glm\zcode.cjs`（同时读取桌面版 `ZCode.exe` 或引擎版本用于 `verified.ts` 展示），由 Gateway 使用当前 Node 直接启动 `zcode-acp-server` 的 stdio 入口，传入 `ZCODE_BIN`；**强制按任务权限注入 `ZCODE_ACP_MODE`**（`readonly` → `plan`，`ask` → `guarded`，绝不留空落回默认 `yolo`），并兼容其 `elicitation/create` 或 `session/request_permission` 审批回调；去掉旧的 `unsupported: true` 占位拦截，更新网页 Agent 页卡片状态。
2. **测试**：离线测试覆盖“未安装 ZCode”“桥接启动”“强制非 `yolo` 参数断言”“审批弹出与拒绝生效（拒绝后目标文件确实未改动）”“会话恢复与取消”；在本机新版 ZCode `3.18.2` 上完成真实连接探测、换模型、带审批编辑与拒绝验证，更新 `ISSUE-0020`。

#### 阶段 4（1.8-D）：多 Agent 交叉交接（H2～H4）、全工作台回归与验收记录
1. **联调与补测**：
   - 在 Git 项目与非 Git 普通文件夹项目上，实测 **Antigravity ↔新版 Codex ↔ 新版 ZCode**（及现有 Claude Code / CodeBuddy）之间的中途换 Agent 自动交接（验证 `.aic/TASK.md`、历史账本与已改文件摘要准确传递，接手方不重复劳动、不误删前序成果）。
   - 在浏览器深色/浅色双主题及手机窄屏（375px / 430px）下检查 Agent 管理页（新增 Antigravity 后卡片布局不挤压）、统一模型选择器下拉列表、任务交接条与“详细”面板显示正常。
2. **收尾文档**：新建 `docs/acceptance/step-1.8.md` 记录完整测试矩阵、真实调用条数与截图证据；更新本文第 1 节 `1.8` 状态、`docs/README.md`、`docs/design/design.md` 第 6 节、`docs/design/ui-design.md` 第 5.5 / 6.5 节版本号及 `docs/devlog/` 当月记录。

### 14.4 完成标准

1. **三家全部就绪**：Agent 管理页中 Google Antigravity、新版 ZCode、新版 Codex 均能正确识别安装状态与版本号，`[测试连接]` 全部通过且已登记进 `verified.ts`（版本变更时能按规标黄提示“未验证版本”）。
2. **零命令行完成日常使用**：选模型、调思考强度、发消息、传图片、点允许/拒绝审批、看工作副本改动对比、合并与回滚，三家均在网页界面内顺畅完成。
3. **安全与审批实测有效**：三家在“需审批”档位下改文件或执行命令时**均确实停下弹出审批卡片**；点击“拒绝”后文件确实未被修改、命令确实未执行；无任何绕过审批的默认 `yolo` / `skip-permissions` 行为；全过程未读取任何第三方凭据文件。
4. **跨 Agent 交接闭环**：同一任务在 Antigravity、Codex、ZCode 之间切换续做时，H2～H4 自动交接全程不报错、不丢上下文。
5. **工程门禁全绿**：`npm run typecheck`、`npm test`、`npm run build` 全部离线通过，深浅双主题与窄屏布局均已在浏览器核验，证据写入 `docs/acceptance/step-1.8.md`。

### 14.5 验收结论（2026-11-26）

- 按用户批准完成官方 `agy` CLI `1.5.18` 安装与精确版本依赖升级（`@agentclientprotocol/codex-acp@2.12.0`、`@openai/codex@0.171.0`、`zcode-acp-server@0.94.0`）。第 14.4 节五项完成标准全部达到，详细数据与截图见 [1.8 验收记录](../acceptance/step-1.8.md)。
- 核查 `zcode-acp-server@0.94.0` 确认 `guarded` 具有自动写文件的 `yolo` 语义，故将工作台“需审批（`ask`）”严格映射为 `build`（“只读”映射为 `plan`），实测修改文件稳定弹出审批且拒绝后不写盘；同步修复了 Windows 下子进程退出瞬间占用探测临时目录导致 `POST /agents/:kind/test` 抛 `EPERM` 500 的问题。
- 三家真实 Agent 端到端冒烟（含允许/拒绝双向审批、换模型与思考强度、`session/resume`）全部通过；浏览器深浅双主题及 `375×812` 视口实操完成 `Antigravity → ZCode → Codex` 两次 H2 自动交接、网页审批卡放行、改动对比与合并回 `main`。
- 冻结源码单次全量检查通过：`npm run typecheck` 零错误，默认离线 `npm test` **1,239 通过 / 5 跳过**，`npm run build` 通过。[ISSUE-0181](../issues/ISSUE-0181-phase1-antigravity-zcode-codex-refresh.md)、[ISSUE-0020](../issues/ISSUE-0020-zcode-acp-bridge.md)、[ISSUE-0009](../issues/ISSUE-0009-codex-global-cli-config.md) 已关闭。
