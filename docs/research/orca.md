# Orca（stablyai/orca）源码调研与 AI Console 移植评估

> 2026-12-01 · 调研对象：`https://github.com/stablyai/orca` · 固定提交：`95a979a34d0d65be4a8237f9f090f337cf2bf886`（2026-11-30 07:48:43 -0800） · 许可证：MIT（Copyright (c) 2026 Lovecast Inc.） · 对照基线：AI Console `e91cfd9`（SQLite v33，第 2.6 步及独立复审完成）

---

## 1. 项目定位与许可证核查

- **项目简介**：Orca 是面向多编码 Agent 并行协作的桌面 IDE（Electron + React + Monaco + 移动端 App），核心卖点包括并行 Git Worktree、Diff 行级评审批注回传 Agent（Review AI Output）、Bot 编排与「Needs you」聚合待办、多终端/远程主机与移动伴侣提醒。
- **许可证核查**：仓库根目录 `LICENSE` 为标准 **MIT License**（`Copyright (c) 2026 Lovecast Inc.`），允许在保留版权与许可声明前提下自由借鉴、改编与商用。本次合入采用**按 AI Console 原生架构独立重写**（Node 24 `node:sqlite` + Hono + Zod + React，不引入 Electron、Monaco、Zustand 或任何新 npm 依赖），仅在设计模式上借鉴其 Diff 行级批注模型、确定性回传格式、变更指纹过期提示及「审批优先」注意力聚合，并在本文档与模块注释中记录上游固定 SHA 与参考路径。

---

## 2. 三个优先制作人工作流的源码对照矩阵

### 2.1 工作流 A：从讨论室打开子任务 Diff → 行级批注 → 交回原岗位修订 → 查看修订结果

| 维度 | 内容 |
|---|---|
| **Orca 源码位置** | `src/shared/file-review/diff-comment-types.ts`（`DiffComment` 数据模型：`id`/`filePath`/`startLine`/`lineNumber`/`body`/`sentAt`/`diffIdentity`/`side`）、`src/shared/file-review/diff-comment-schema.ts`（Zod 校验与送达快照）、`src/shared/file-review/diff-comments-format.ts`（`formatDiffComment` / `formatDiffComments` 确定性转义回传格式）、`src/shared/file-review/diff-comment-mutation.ts`（并发安全合并）、`src/renderer/src/components/diff-comments/{DiffCommentCard.tsx,DiffCommentDraftCard.tsx,useDiffCommentDecorator.tsx}` |
| **AI Console 对应入口** | `apps/web/src/components/room-view.tsx`（讨论室子任务进度）、`apps/web/src/components/ChangesPanel.tsx`（改动文件与单文件 Unified Diff 视图）、`apps/web/src/lib/workspace-diff.ts`（`parseWorkspaceDiff`）、`packages/gateway/src/workspaces.ts`（`diff` / `fileDiff`）、`packages/gateway/src/tasks.ts`（空闲子任务接受修订 `prompt`） |
| **已有能力（证据）** | 1. 讨论室子任务各占独立 Git Worktree / Copy 副本，在 `room-view.tsx:62` 可点开子任务；<br>2. `ChangesPanel.tsx:44-57` 已展示全部改动文件列表、逐行原/新行号 Diff、单文件还原及合并/应用/回滚；<br>3. `tasks.ts:1360`（`e91cfd9` 加固后）禁止讨论室主任务绕过调度，但允许空闲子任务直接接收制作人的后续修订指令，同时保持原岗位人设、模型、权限上限与工作副本隔离。 |
| **实际缺口** | 1. 讨论室子任务进度缺少「查看改动」直达入口（无法一步打开该子任务的改动 Diff）；<br>2. `ChangesPanel` 差异表完全只读，不支持在改动行上新增/编辑/删除持久化批注；<br>3. 缺少基于当前文件 `patch` 指纹的**旧行意见失效检测（outdated）**——文件修订或还原后旧行号会偏移，若无醒目提示容易误发过时反馈；<br>4. 缺少把多条行级意见结构化打包、一键「交回原岗位修订」并追踪已发送/已解决状态的完整闭环。 |
| **移植成本与结论** | **中等偏低、用户价值最高 → 第一批直接合入**。新增 SQLite v34 `diff_comments` 表 + `packages/protocol/src/diff-comments.ts` + `/api/v1/tasks/:id/diff-comments`（含 `send`）+ `ChangesPanel` 行内批注与失效告警 + 讨论室直达「查看改动」。 |
| **验收方法** | Gateway 集成测试验证增删改、路径防穿越、文件再改动后 `outdated` 自动识别、结构化回传精准投递到原子任务且保留只读/需审批边界与并发冲突 `409`；浏览器端从讨论室点「查看改动」→ 行上写意见 → 交回原岗位修订 → 验证文件变化后旧意见标出「文件已变更，原行位置可能已偏移」。 |

### 2.2 工作流 B：多工作树并行总览（看清各自改动、谁在等审批、哪份可验收并直达任务）

| 维度 | 内容 |
|---|---|
| **Orca 源码位置** | `src/cli/workspaces/worktree-ps-fleet.ts`（多工作树状态总览）、`src/renderer/src/components/sidebar/workspace-card/`（工作树卡片状态、分支、变更数与待处理标记）、`src/renderer/src/components/bots/BotNeedsYouSection.tsx`（集中列出待批示项） |
| **AI Console 对应入口** | `apps/web/src/components/board-view.tsx`（六列任务看板：排队中 / 运行中 / 等待审批 / 待验收 / 失败或中断 / 已完成近 7 天）、`apps/web/src/lib/board.ts`、`apps/web/src/components/work-view-switch.tsx` |
| **已有能力（证据）** | `board-view.tsx:64-128` **已经具备完整的六列并行看板**：可按项目/分组筛选，顶栏显示各 Agent 并发占用，待审批列可直接点「允许」或「查看」，待验收列实时显示 `+N −M · K 个文件`，点选卡片可在右侧 `BoardDetails` 直接切换「摘要 / 改动」并点「打开对话」进入任务。 |
| **实际缺口** | 1. 看板卡片与右侧摘要未显示任务的**常驻岗位名称**与**所属讨论室标签**，多个岗位在独立工作树并行时不易一眼分辨谁负责哪张卡；<br>2. 卡片上未直观展示「待发修改意见数」且缺少直达改动面板的快捷按钮。 |
| **移植成本与结论** | **极低 → 第一批一并合入**。在 `BoardView` / `BoardDetails` 补齐岗位标签、讨论室徽标与直达「查看改动」按钮（复用 `openChanges` / `boardTab='diff'`）。 |
| **验收方法** | 前端单测 + 浏览器实测在看板视图同时看到并行岗位子任务的岗位名、改动行数、审批入口，并能一键打开改动抽屉或切回对话。 |

### 2.3 工作流 C：离开电脑后的「待你决定」提醒与现有设备配对内回到正确现场

| 维度 | 内容 |
|---|---|
| **Orca 源码位置** | `src/renderer/src/attention/agent-attention-contract.ts` & `agent-attention-policy.ts`（注意力准入、是否正在查看、未读标记与送达分离）、`src/main/notifications/desktop-away-state.ts` & `desktop-notification.ts`（离开检测与系统通知）、`src/renderer/src/components/bots/BotNeedsYouSection.tsx`（审批优先的「Needs you」聚合并点击直达现场） |
| **AI Console 对应入口** | `apps/web/src/platform/browser.ts:78-93`（`platform.notify`：安全上下文走浏览器系统通知，局域网 HTTP 降级为闪烁标题 + 提示音 + 页内提示）、`apps/web/src/state/app.ts:88-113`（WS 事件触发通知）、`apps/web/src/components/Sidebar.tsx:60-65, 89-94`（「等你处理」徽标）、`apps/web/src/App.tsx:102-109`（`Ctrl+Shift+A`） |
| **已有能力（证据）** | 已完成 1.7 手机真机配对验收（`docs/acceptance/step-1.7.md`），局域网手机浏览器可通过设备令牌实时接收 WS 事件并审批；`approval.requested`、`pairing.requested`、`access.confirm_requested` 已触发 `platform.notify`。 |
| **实际缺口** | 1. **缺少讨论室请示（`question`）的统一待决定感知**：当讨论室某岗位提出请示暂停等待制作人拍板时，侧栏「等你处理」不会计数，离开电脑也不会收到通知；<br>2. **通知点击回现场不完整**：`app.ts:110` 仅调用 `navigate({ page: 'task', taskId })`，若用户之前停在「看板」视图不会自动切回「对话」视图，也未调用 `requestFocusApproval(a.id)` 定位到具体审批卡片，且通知正文缺少岗位名/任务名；<br>3. **缺少「待你决定」汇总视图**：点击侧栏「等你处理」只能盲跳第一项审批，离开回来无法按审批优先浏览全部待决定岗位（审批 + 讨论室请示）再挑一项精准回现场。 |
| **移植成本与结论** | **低 → 第一批直接合入**。新增只读接口 `GET /api/v1/attention`（聚合全部待审批 + 待拍板讨论室请示，附岗位名、任务标题、问题摘要，严禁泄露路径/密钥），并在讨论室请示时通过既有 `session.notice` 实时推 WS 事件触发离开提醒；前端升级侧栏「等你处理」为**审批优先的「待你决定」聚合弹窗**，点击通知或任意条目自动切回 `chat` 视图并直达审批卡或讨论室现场，电脑与已配对局域网手机端一致可用。 |
| **验收方法** | Gateway 测试验证 `GET /api/v1/attention` 正确聚合待审批与讨论室请示且不泄路径；前端单测 + 浏览器实测讨论室子岗位请示与待审批同时出现时，「等你处理」徽标与弹窗清晰列出岗位名与原因，点击精准切回目标现场。 |

---

## 3. 暂不纳入第一批的 Orca 能力及后续批次安排

| 候选能力 | Orca 参考位置 | 不纳入本批原因 | 后续排期与前置依赖 |
|---|---|---|---|
| **网页元素拾取（Design Mode）** | `src/renderer/src/components/browser-pane/annotate/*` | 强依赖隔离浏览器面板（AI Console 第 2.9 步尚未实施），当前无内嵌浏览器视图 | 纳入 **第 2.9 步之后（或 2.9 扩展）**，前置：2.9 受控网页浏览助手完成 |
| **Bot 定时巡检与外部触发器** | `src/main/automations/*`、`src/main/bots/*` | AI Console 已规划在 **第 2.7 步（定时日历 + 文件触发）** 与 **第 2.8 步（受限本地 Webhook）** | 按既定计划顺序在 **2.7 / 2.8** 推进，前置：2.5、2.6 完成（已就绪） |
| **GitHub PR / Linear 同步与评审回流** | `src/main/github/*`、`src/cli/linear/*` | 依赖外部账号/OAuth 或 CLI 鉴权，超出本机单人制作人优先工作流 | 留待 **第三阶段或独立 MCP 插件**，可通过 2.3-R MCP 按需接入 |
| **多主机 SSH / 云端 VM 与独立手机原生 App 推送** | `src/main/notifications/desktop-away-state.ts`、`mobile/` | `phase-2.md` §1.3 明确将原生手机 App、外网加密中转与远程容器划归第三阶段 | 留待 **第三阶段**，前置：当前局域网配对与审批体系已稳定 |
