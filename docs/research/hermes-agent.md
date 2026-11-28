# NousResearch Hermes Agent 深度调研与 AI Console 集成规划

> 调研日期：2026-11-29 · 调研方式：纯案头只读调研（查阅 GitHub 仓库 `NousResearch/hermes-agent` 官方说明、文档与社区实测报告；未安装 Python/`uv` 依赖、未下载运行对方程序、未触碰本机任何凭据目录）
> 对照基线：AI Console `main` 分支提交 `a60a55e`（2026-11-27，第一阶段 1.1～1.8 与第二阶段 2.1～2.4 已完成，全仓 1,304 项离线测试通过），架构设计 [design.md](../design/design.md) v0.4.72，界面设计 [ui-design.md](../design/ui-design.md) v0.3.53，第二阶段计划 [phase-2.md](../plans/phase-2.md)

---

## 执行摘要

1. **`hermes-agent` 是什么**：Nous Research 开源的「持续成长型」常驻 AI Agent 框架（**"The agent that grows with you"**），采用宽松的 **MIT 许可证**，核心约 88% 为 Python（由 `uv` 管理），主要面向 Linux / macOS / WSL2 与终端/聊天机器人常驻部署。
2. **最值得 AI Console 吸收的 3 项核心机制**：
   - **有界双层记忆 + 会话冻结快照（Frozen Snapshot）**：把长期记忆严格区分为“项目/环境事实（`MEMORY.md`，约 2,200 字）”与“用户偏好档案（`USER.md`，约 1,375 字）”，并在会话启动时一次性冻结注入系统提示词，对话中途绝不改动前缀以保住 LLM Prompt Prefix Caching（省费用、降延迟）；
   - **跨会话 SQLite FTS5 全历史回查（`session_search`）**：不靠臃肿向量库，用本地 SQLite FTS5 + 摘要按需检索几周/几月前的所有历史对话与决策，补齐有界记忆装不下的长尾信息；
   - **任务复盘驱动的技能自进化闭环（`skill_manage`）**：复杂任务完成后自动把有效流程沉淀或修订为标准 `SKILL.md`（同为 `agentskills.io` 标准），与我们刚在 2.4 落地的技能库天然契合——但在 AI Console 中必须改造为**「受控建议卡 + 强制过 2.4 静态安全扫描 + 差异对比 + 制作人一键采纳」**，绝不允许 AI 暗中自改技能或规则。
3. **为什么不直接用 Hermes 替代底座，也不把 Python/WSL2 设为必装依赖**：
   - AI Console 面向不使用命令行的 Windows 游戏制作人；Hermes 在 Windows 下主推 WSL2，存在 `/mnt/c` 跨文件系统慢、宿主机浏览器难直连、WSLg 中文输入法异常及额外运维门槛；
   - AI Console 在 **Git Worktree / 影子快照隔离工作副本（Diff/单文件回滚/合并）**、**跨 Agent 无感交接（H0–H4）**、**DPAPI 加密**、**2.1 防注入围栏与出站门禁**、**2.2 诚实账本与上限阀门**、**2.3-R 常驻 MCP 进程池与溢出分页回查** 及 **2.4 全包静态安全扫描** 上已更成熟、更安全。
4. **已拍板的集成路线（双轨规划，2026-11-29 用户确认）**：
   - **轨道 A（核心主线，立即融入第 2.5～2.6 步）**：用 AI Console 原生 TypeScript + Node 24 内置 `node:sqlite`（零新增依赖）原生实现「有界双层记忆 + 冻结快照 + 跨会话 FTS5 回查 + 双触发受控技能自进化建议」，并与常驻岗位、团队模板和多岗位模型路由融为一体；
   - **轨道 B（独立可选扩展，按需开启）**：利用 Hermes 官方提供的标准 **`hermes acp`**（stdio ACP 入口），后续可像第 1.8 步接入 Antigravity/ZCode 一样，在 `packages/adapters` 提供默认关闭的可选 `hermes` 适配器，电脑装了 Hermes 就能零侵入一键启用。

---

## 1. 术语与来源说明

| 术语 | 一句话大白话解释 |
|---|---|
| **有界记忆（Bounded Memory）** | 给长期记忆设严格字数上限（如 2,200 字），逼着 AI 只保留真正重要的铁律和偏好，避免越攒越乱拖垮上下文。 |
| **冻结快照（Frozen Session Snapshot）** | 会话开始时把记忆一次性放进固定提示词开头，整段对话中途不再改它，从而持续命中模型厂商的提示词前缀缓存（既省钱又更快）。 |
| **Prompt Prefix Caching（前缀缓存）** | 主流大模型 API 对“开头完全相同的提示词前缀”提供大幅降价与加速；只要中途改了开头几个字，缓存就会失效重算。 |
| **FTS5（SQLite 全文检索）** | SQLite 内置的本地全文搜索引擎，无需装任何外部数据库或向量服务，就能毫秒级搜索全部历史对话与决策。 |
| **技能自进化（Skill Self-Evolution）** | 复杂任务结束后，把踩过的坑和有效套路整理成新的 `SKILL.md` 或修订旧技能，让工作台越用越顺手。 |

- 本文事实来源标记：**「官方仓库与文档」**（`github.com/NousResearch/hermes-agent`、`nousresearch.com` 官方文档）、**「安全与社区实测」**（第三方对 Hermes 记忆/技能安全及 Windows/WSL2 边界的公开分析）、**「本仓源码」**（`D:\Project\AI_Console` 提交 `a60a55e`）。

---

## 2. Hermes Agent 能力全景拆解

按「官方仓库与文档」核查，`NousResearch/hermes-agent` 的核心子系统如下：

1. **统一核心循环（`AIAgent` / `run_agent.py`）**：CLI、TUI、ACP 服务（`hermes acp`）、OpenAI 兼容 HTTP 接口（`hermes gateway`，`/v1/chat/completions`）与多聊天平台网关共用同一内核；支持工具并行执行与长对话上下文压缩。
2. **三层持久化记忆体系**：
   - `MEMORY.md`（上限约 2,200 字符 / ~800 token）：保存环境事实、项目惯例、工具坑点；
   - `USER.md`（上限约 1,375 字符 / ~500 token）：保存用户偏好、沟通习惯、个人约束；
   - 冻结快照注入：会话启动时读取一次并固定在系统提示词中，对话中途写入磁盘但**不改当前会话前缀**以保住 Prefix Cache；
   - `session_search`：在本地 SQLite（`state.db`）上基于 FTS5 + LLM 摘要检索跨会话历史记录；
   - 可选外部集成 **Honcho**（Plastic Labs 云端辩证用户建模服务）。
3. **自进化技能系统（`skill_manage`）**：
   - 采用 `agentskills.io` 开放标准（`SKILL.md` 文件夹 + 渐进式披露）；
   - 复杂任务完成后触发复盘，可自主创建、修补或删改 `SKILL.md`；
   - 写入前做基于正则/模式的安全体检，但「安全与社区实测」明确指出其仅属“卫生检查（hygiene check）”，高安全场景仍需人工审批与版本回滚（`hermes curator rollback`）。
4. **85+ 内置工具集、MCP 与 ACP**：
   - 内置终端、文件、搜索、Chromium 浏览器（`browser_exec` / `browser_cdp`）、图像/视频生成、语音 TTS（默认免费 Edge TTS + ElevenLabs / OpenAI / MiniMax / Gemini / 本地 Piper 等）与 STT；
   - 支持作为 MCP 客户端接入外部 MCP 服务（含子进程环境变量隔离）；
   - **原生提供 `hermes acp`**：对外以标准 ACP stdio 协议暴露精简编辑器工具集，可被 Zed / VS Code / JetBrains 或任意 ACP 宿主调用。
5. **多平台消息网关、Cron 与子 Agent 委派**：
   - 单常驻网关桥接 Telegram、Discord、Slack、WhatsApp、Signal、Matrix、Email、Teams 等；
   - 内置自然语言 Cron 定时调度与结果回推；
   - 动态派生并发子 Agent（Subagents），支持按子任务路由不同模型与限制。
6. **执行沙箱与 MLOps 轨迹导出**：
   - 支持 Local、Docker、SSH、Modal、Daytona、Vercel Sandbox 后端；
   - 支持批量导出 ShareGPT 格式轨迹用于 SFT/RL 微调训练。

---

## 3. 与 AI Console 现状对照及取舍矩阵

| 维度 | Hermes Agent 特点 | AI Console 现状（`a60a55e`） | 集成取舍结论 |
|---|---|---|---|
| **工程安全与工作副本** | 偏单目录/容器或 SSH 执行，无图形化 Git Worktree Diff/单文件还原/一键合并 | **已完整实现**（1.5 隔离工作副本、Diff 预览、单文件还原、一键合并/回滚） | **坚守 AI Console 架构**，不替换为 Hermes |
| **有界记忆 + 冻结快照** | `MEMORY.md` + `USER.md` 严控字数，会话内冻结保 Prefix Cache | 2.5 原规划仅含单一 L2 项目记忆，未细分制作人偏好与冻结快照 | **核心吸收 → 融入 2.5 步** |
| **跨会话 FTS5 回查** | `session_search` 跨任务全文检索历史对话与决策 | 仅有单任务交接 `aic-history`，缺跨任务全局回查 | **核心吸收 → 融入 2.5 步**（复用 Node 24 SQLite FTS5，零新依赖） |
| **技能自进化闭环** | 任务后自主写改 `SKILL.md`，但存在间接提示词注入/静默改写风险 | 2.4 已建成统一技能库 + 全包静态扫描 + 风险拦截门禁 | **安全改造吸收 → 融入 2.5 步**：改为双触发「受控技能提炼建议卡」，强制过 2.4 扫描 + Diff + 制作人点选采纳 |
| **多岗位委派与模型路由** | 动态 Subagents 支持按子任务路由不同模型与预算 | 2.6 已规划主理人拆活、讨论室、防死循环熔断与不越权 | **对齐增强 → 融入 2.6 步**，补齐子任务独立模型路由 |
| **ACP 接入** | 官方支持 `hermes acp` | 已有统一 ACP 适配器框架（Claude/Codex/CodeBuddy/Antigravity/ZCode） | **列为独立可选轨道 B**：不强绑 Python/WSL2，有需求时再新增默认关闭的 `hermes` 适配器 |
| **语音朗读（TTS）** | 默认免费 Edge TTS + 多云端/本地引擎 | 2.9 规划浏览器免费离线朗读 + 可选云端 TTS | **轻量借鉴 → 2.9 步**评估将免费 Edge TTS 列为可选高自然度档位 |
| **国际聊天软件网关（Telegram/WhatsApp 等）** | 核心卖点之一 | 国内单机制作人优先网页 + 手机局域网浏览器 | **暂不引入**（留第三阶段按需评估飞书/企微官方自建机器人） |
| **Honcho 云端画像 / Modal 等云沙箱 / RL 轨迹导出** | 依赖外部云服务或偏向模型微调 MLOps | 违背本地优先红线或非制作人核心场景 | **明确不引入** |

---

## 4. 风险与安全红线核对

1. **Windows / WSL2 摩擦风险**（「安全与社区实测」）：
   - Hermes 虽有 Windows 原生支持，但在完整工具生态与网关场景下仍以 WSL2 为主；WSL2 访问 Windows 工程盘（`/mnt/c`）I/O 性能下降明显，且难以直接操控 Windows 宿主机 Chrome/Edge 或本机 Blender/Houdini/Unity，WSLg 还存在中文输入法兼容问题。
   - **应对**：轨道 A 全部用 AI Console 原生 TypeScript + Node 24 落地，零 Python/WSL2 强制依赖；轨道 B 的 `hermes acp` 适配器默认关闭，仅面向已自装 Hermes 的进阶用户。
2. **记忆投毒与技能暗改风险（Persistent Memory Backdoors）**：
   - 允许 Agent 在无人复核下直接改写 `MEMORY.md` / `USER.md` / `SKILL.md`，一旦遭遇外部网页或 MCP 间接提示词注入，就会在长期记忆或技能里埋下持久化后门。
   - **应对**：
     - 记忆自动写入一律经脱敏 + 2.4 同源静态扫描校验 + 追加式变更日志，界面随时**一键撤销**；
     - 技能自进化严格走**「只提建议卡，绝不静默落盘」**，必须过 2.4 全包静态安全扫描并展示新旧 Diff，经制作人点击「采纳」才入库；
     - 所有跨会话检索返回内容一律包裹 2.1 `external_data` 防注入信封，零本机路径泄露。

---

## 5. 用户已拍板的集成决定（2026-11-29）

1. **集成路径（用户决定）**：采用**双轨方案，先执行轨道 A**——把 Hermes 的「有界双层记忆（项目记忆 + 制作人偏好）+ 会话冻结快照 + 跨会话 SQLite FTS5 检索 + 受控技能自进化建议」原生融进第 2.5 步，第 2.6 步同步吸收子岗位独立模型路由；轨道 B（`hermes acp` 可选适配器）列为独立可选扩展，视本机是否安装 Hermes 再决定实施时机。
2. **技能自进化触发方式（用户决定）**：采用**双触发 + 人工拍板**——既在对话底部提供手动「提炼为技能」按钮，也在复杂任务（如工具调用 ≥ 5 轮或耗时较长）收尾时展示温和的「发现可复用流程，是否整理成技能？」提示条；**只有制作人点击后才生成技能草稿并过 2.4 安全扫描**，零自动静默扣费、零未经确认的自动落盘。
