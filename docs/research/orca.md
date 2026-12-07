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

## 4. 二轮源码复核（2026-12-01）

对照 AI Console `48af28a`。源码取到仓库外临时目录，以 [0a79abaa5c568e41db84ef3fccd750d87573f8de](https://github.com/stablyai/orca/tree/0a79abaa5c568e41db84ef3fccd750d87573f8de) 固定内容与文件树交叉核对。根 LICENSE 为 MIT，Copyright (c) 2026 Lovecast Inc.。以下路径相对此提交，只借鉴机制。

### 相对第一轮的增量

GitHub 比较结果为 ahead 190、behind 0。以下是影响本产品选择的增量。[完整 190 笔提交](https://github.com/stablyai/orca/compare/95a979a34d0d65be4a8237f9f090f337cf2bf886...0a79abaa5c568e41db84ef3fccd750d87573f8de)

| 上游增量 | 对工作台的启示 |
|---|---|
| `cb402edd` 只注销目标 worktree；`5f7bf65b`、`17e37f45` 收紧 Windows 进程树回收 | 回收前复查对象身份及在用状态 |
| `13828743` 从 journal 恢复关闭的聊天；`bf94aa53` 补历史时保留阅读位置；`0e2a30ce` 减少 journal 读写 | 恢复视图、游标与恢复执行分别验收 |
| `aa629d00` 夜间整理限制并发并错峰；`61ba9bee` 校验后续唤醒条件；`8e2fc876` 标记停滞 worker | 2.7 账本应解释漏跑与停滞 |
| `31152069` 手机重连续订；`6bc009d1` 待决定浮层定位；`a58ac8d4` 在线撤回 MCP 授权 | 按设备、待办 ID、任务实际授权核对恢复 |
| `b130676b` 改动列表与树切换；`64564879` 从 diff 打开已改的 HTML/Markdown | 生成网页的预览须等 2.9 隔离能力 |

### 候选机制与决策

后续批次共用设备令牌、Host/Origin 和 `/api/v1`。网页只给项目/任务 ID 与相对文件名。管理动作沿用本机限制，远程危险操作沿用电脑确认。所有自动触发均受队列、岗位上限、工具/技能交集、花费阀门及审批约束。

| Orca 源码与机制 | 现有入口、制作人收益 | 约束、成本与落点 |
|---|---|---|
| `src/renderer/src/components/diff-comments/diff-comment-line-range.ts` 将正反选规范成区间，`diff-comment-range-drag.ts` 跟踪拖动 | `ChangesPanel.tsx` 与协议只有单行锚；一次评完整段平衡公式 | 同侧同片段，限制长度；手机点起止行；旧记录按单行读取。中，强烈建议 A |
| `src/main/github/client/update/pr-file-viewed.ts` 写 PR 文件已阅，校验请求预算 | `ChangesPanel` 只记批注状态；隔日可看哪些文件尚欠审阅 | 本地按任务、相对路径与 patch 指纹记已阅；复改重开，已阅与同意合并独立。低，强烈建议 A |
| `src/shared/file-review/diff-comment-mutation.ts` 核对送达快照，`diff-comments-format.ts` 整理引文 | `diff-comments.ts` 已有原行/消息 ID，缺整版历史。可对照修订是否回应意见 | A 先比较旧引文与当前锚，显式复制脱敏意见；全量历史 patch 须定容量和保留期。低至中 / 高，后者第三阶段 |
| `src/renderer/src/components/editor/diff/monaco-view/diff-editor-hide-unchanged-options.ts` 配置折叠，`src/renderer/src/components/editor/combined-diff/scroll-viewport/use-combined-diff-virtualizer.ts` 按视口绘制 | `workspaces.ts::patchFor` 限制二进制/大文件，网页统一表按行渲染；制作人可快速定位长配表 | A 限制首屏行数，逐段展开；双栏共用行锚，窄屏单栏。中，强烈建议 A |
| `src/main/git/source-control/mutations/git-conflict-operation.ts` 分辨合并、变基与中止，`src/renderer/src/components/editor/conflict-review/EditorConflictReviewSurface.tsx` 呈现冲突 | `workspace-actions.tsx` 有合并/回滚。可指出哪个资源需处理 | B 优先只读引导与保留副本；三方逐块写入需两端 revision、确认及恢复。中 / 高，写入第三阶段 |
| `src/main/ipc/workspace-cleanup/workspace-cleanup-git-evidence.ts` 采集脏文件证据，`src/main/workspaces/cleanup/workspace-cleanup-removal-step.ts` 删除前重判；`src/cli/workspaces/worktree-ps-fleet.ts` 汇合状态 | `board-view.tsx` 六列及 `http/tasks.ts` 单任务操作已在；可批量找出已交付副本释放空间 | 只选已结束且登记的副本；新增改动、活动任务、待批或证据缺失均保留。逐项复核/记结果，手机沿用确认。中，强烈建议 B |
| `src/renderer/src/components/automations/authoring/automation-templates.ts` 提供预设，`src/main/automations/automation-due-runs.ts` 逐条隔离异常，`automation-trigger-runs.ts` 调度单次发生 | `roles.ts`、团队模板、`monitor.ts` 和队列已有；策划表巡检可一键试跑 | 模板引用岗位和有类型的动作 ID，文件默认限定项目目录并防抖；补跑用持久账本。中，并入 2.7 |
| `src/renderer/src/attention/agent-attention-policy.ts` 分开准入、未读写入及送达；`src/main/notifications/desktop-away-state.ts` 判断离桌，`announced-notification-registry.ts` 去重 | `state/app.ts`、`platform/browser.ts`、`/attention` 可定位现场。减少查看中重复响铃 | 用网页焦点与目标卡可见性判断；已读按设备，已处理由 Gateway 决定。静默时段与短时合并属工作台设计，未决一直保留。中，并入 2.8 |
| `src/main/automations/automation-event-prompt.ts` 标记事件来源，触发器分配运行 | 2.7 将提供运行账本；`security/provenance.ts` 与 attention 可复用；早上可从简报回现场 | 专用本地钩子绑定预设；签名、限流、去重；外部 JSON 只作资料，不选权限。中，并入 2.8 |
| `src/main/browser/element-grab/grab-picked-element.ts` 记录选中元素；`src/renderer/src/components/browser-pane/annotate/bind-guest-annotation-document.ts` 跟踪导航并解绑 | 已有 `security/egress.ts`，尚无隔离浏览器；制作人可点出有问题的控件 | 隔离配置；换页失效；只取短摘要/定位信息，排除输入值，人工预览后以 external_data 回传。登录/付款接管。中高，并入 2.9 后半 |
| `src/main/workspace-hooks/setup-runner-script-text.ts` 生成平台脚本 | `permission-rules.ts` 已有结构化审批；制作人需要可解释的操作 | 明确不采纳裸终端、导入项目后自动跑脚本。2.7 命名动作固定实现、参数与项目范围，写入经审批 |
| `src/renderer/src/components/worktree-jump/WorktreeJumpPalette.tsx` 重开时废弃上次查找 | `Sidebar.tsx` 按项目，看板可过滤；能找回另一项目的待办 | B 先做最近任务和项目快速定位；手机用选择器，保存任务草稿。低；常驻多项目页签第三阶段 |
| `src/main/native-chat/agent-session-journal/journal-domain-history-page.ts` 分页，长 Diff 视口复用见上 | `events.ts` 先入库后通知，`ws.ts` 按 lastSeq 补发，`tasks.ts` 启动恢复。长会审恢复阅读位置 | A/B 度量首屏行数、分页与焦点；重启只恢复现场，收费/写入回合不自动重发。中；跨主机恢复、原生 App 与外部 PR/Linear 留第三阶段 |

分批验收见[计划 §9](../plans/phase-2.md)。历史结果见[第一批验收](../acceptance/orca-batch-1.md)。

### 二轮取证补记

已在仓库外以 Git fetch 取得固定提交。其完整 Git 文件清单共 38,105 项；将本次阅读的 28 个源码文件与 LICENSE 逐一核对 blob 哈希，按这 29 个路径稀疏检出，HEAD 与固定 SHA 一致，外部工作树干净。第一轮表格中的“缺口”描述的是 `e91cfd9`，第一批交付状态以 `48af28a` 及[历史验收补记](../acceptance/orca-batch-1.md)为准。

### 与 T3 Code 的交叉验证（2026-12-01）

Orca 的多行审阅、脏副本复查、离桌策略与元素拾取保留原排期。另一套实现提供了可独立核查的补充：按回合界定审阅对象，给 CSV/TSV 增加只读表格视图，让重复投递和同一构建的新进度各有记录，并把拾取证据绑定具体任务和页面。见 [T3 Code 调研](t3code.md)与[计划 §9.3](../plans/phase-2.md)。

### 2026-12-02 审阅增强 A 落地复核

对照 Orca 的区间锚点、已阅标记与折叠差异，AI Console 将版本校验放在 Gateway。桌面和已配对手机共享任务级已阅标记。复改后可在同一位置核对审阅时和当前的游戏数值。新摘录须在创建与读取时均满足公开条件。意见摘要仅取制作人勾选的内容。对应 §9.2 A 的交付与后续 B、C 的依赖见[第二阶段计划](../plans/phase-2.md)，操作证据见[本批验收](../acceptance/review-ranges.md)。

### 2026-12-03 工作台 B 实施回访

工作树到期与网页回收现在共用交付凭据和占用核验。制作人可以在项目清单多选预览，在电脑上一次确认整批。Gateway 逐个核验并给出结果。已配对手机发起的回收须由电脑核准。若预览后出现文件变化，该项保留，同批其余副本各自出具结果。实现与验证见[第二阶段 §9](../plans/phase-2.md)和[B 批次验收](../acceptance/workbench-b.md)。

### 2026-12-03 工作台 C 实施回访

网页模板供制作人选择固定动作，试跑先展示影响。实际写入需重新核对项目、规则版本与此次动作的参数，配对手机可查看回执。归档保留完整账本。文件监听以项目内相对目录为范围，连续保存合并。见[第 2.7 步验收](../acceptance/step-2.7.md)。

### 2026-12-07 团队运行机制的吸收去向

同一讨论室内，一位岗位请示时其他人能否继续工作，取决于 Gateway 能否识别具体问题、执行尝试和下游依赖。本轮以 Orca `1d60db1e` 对照 AI Console `b060207`，把团队续办排在本地钩子与简报之前。已交付的 A～C 批次沿用上面的验收记录。新一轮的证据、采纳理由以及受控浏览和原生队友的去向见[团队调研与能力吸收表](orca-agent-teams.md#能力吸收表)，分批交付条件见[第二阶段 §10](../plans/phase-2.md#10-团队任务的续办与交付)。
