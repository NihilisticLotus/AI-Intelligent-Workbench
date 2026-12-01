# 全工作台第一性原理复审与验收

| 项 | 记录 |
|---|---|
| 日期、环境 | 2026-12-01，Windows；真实无头 Microsoft Edge；演示 Agent、离线服务夹具、临时 Git 项目及副本 |
| 起点 | 已核对远端主线 `48af28a`，含独立复审 `e91cfd9`。Orca 二轮规划提交 `1286d87` |
| 验收人 / 结论 | Codex / 离线全量门禁及两套 Edge 验收通过 |

## 完成标准

- [x] 对照两次固定 Orca 版本，分开记录上游增量、现有实现、候选功能和各批验收条件。见[调研](../research/orca.md)与[第二阶段 §9](../plans/phase-2.md)。
- [x] 从挂载路由、协议和权限到实物工作副本、审批、消息、网页通知做交叉验证；每项确认的缺陷独立编号。
- [x] 在真实 Edge 走通子任务评审、请示、侧聊、待办重试和配对端讨论室。
- [x] 冻结源码全仓门禁通过。结果见下表。

## 审查范围与交叉证据

| 工作流 | 代码边界与实际核查 |
|---|---|
| 连接与权限 | `http/app.ts:68` 起依次检查 Host、Origin 和身份。新增 auth 路由测试遍历挂载表的 163 个方法/路径，检查无效 Host 或 Origin 返回 403、普通业务无身份返回 401。配对启动/完成/状态查询有独立校验；本机会话的历史、MCP 桥接使用专用令牌。WS 在 `ws.ts:68` 独立检查握手与身份。配对区分监听地址及设备来源，敏感动作需电脑确认；本机专属的岗位、讨论室管理、团队导入、技能导入、MCP 配置由服务端限制。 |
| 岗位、Agent、工具与额度 | `roles.ts::roleBindings`、讨论室下发与 `tasks.ts::prompt/runTurn` 连到 ACP 权限归一、审批和工作副本。空闲子任务的批注发送沿用自己的 taskId；运行中的讨论室不能借发送切换岗位。rooms 集成用例覆盖祖先停用工具后的交集、子岗位写入审批、孙岗位取消；diff-comments 集成用例实际收到子任务审批。另用两层离线委派创建空闲孙岗位，在它自己的副本留意见；祖先只读上限生效，登记符合协议的用量并启用全部拦截后，交回返回 429，草稿保留，未写用户消息。额度按触发源判断：“全部拦截”覆盖手动回传，“仅无人值守”仍允许制作人手动点名。 |
| 文件、密钥与资料来源 | 副本路径先过 `workspaceRelative`，再从该任务的 Git 变更表选文件。文本补丁有体积限制；二进制不提供文本锚。复核了路径穿越拒绝、原项目与副本分离、MCP/技能导入边界及 ACP 子进程环境隔离。新建与旧数据读取均对批注原行脱敏，文件摘录和制作人指令分开标明来源。用内存凭据库的合成样本另外实测新建响应、入库、旧行读取、交回的用户消息四处均已打码。 |
| 存储、队列与交接 | `db.ts::migrate` 逐版事务迁移到 v34，嵌套事务用保存点，事件在提交后广播。events 测试检查递增 seq、派生事件顺序、分页、重开及 lastSeq 补发。结合任务队列、交接与任务重启测试核对占位、取消、重启后待批作废及交接恢复。回执故障用临时 SQLite 触发器实际制造。另模拟比较树读取失败，即使勾选发送旧意见，服务端也终止发送；恢复后能重读原草稿。 |
| 讨论、侧聊、故障清理 | `rooms.ts` 检查轮次、祖先链、并行去重与停止；`side-chat.ts` 使用独立历史、草稿与辅助额度。检查 `acp/connection.ts`、`processes.ts`、`mcp/pool.ts` 的进程树清理与池关闭，独立命令宿主的 Windows Job Object、WS 解绑和断线重订阅。离线套件覆盖这些生命周期；本轮未进行长时间压力测试。 |
| 网页与依赖 | 对照任务/看板、会审、侧聊、审批卡、岗位/记忆/技能、能力中心、监控和设置的请求边界、草稿和权限提示。看板与右侧改动面板按任务重新挂载。核对四个工作区的运行时包导入与依赖声明；新的接口字段归入 `packages/protocol`，数据库仍为 v34。新增 Edge 操作集中在下文列出的界面。 |

## 缺陷、复现位置与验证

行号指向基线 `48af28a`；问题单给出触发条件、用户影响、处理方式和专门验证。高 3 项，中 3 项，低 2 项。

| 级别 / 问题 | 基线位置 | 实际问题与修复证据 |
|---|---|---|
| 高 · [ISSUE-0194](../issues/ISSUE-0194-diff-source-authority.md) | `gateway/src/diff-comments.ts:106` | 引用代码混入制作人指令；基线缺来源围栏，修复后验证资料围栏、正文和摘录脱敏。 |
| 高 · [ISSUE-0195](../issues/ISSUE-0195-attention-private-fields.md) | `gateway/src/diff-comments.ts:338`、`web/src/state/app.ts:113` | 待办可带出标题里的敏感内容，系统通知使用原始事件。基线返回合成凭据；修复后聚合脱敏，通知仅投递仍待处理项。 |
| 高 · [ISSUE-0196](../issues/ISSUE-0196-diff-delivery-transaction.md) | `gateway/src/diff-comments.ts:289` | 先启动再记回执，两个页面可动同一旧版本。基线回执失败后仍留用户消息；修复后冲突、故障均无多余消息与执行。 |
| 中 · [ISSUE-0197](../issues/ISSUE-0197-diff-anchor-refresh.md) | `gateway/src/diff-comments.ts:215` | 原行内容被替换，仍可按旧行号保存。基线 201；修复后 409，Edge 保留输入，可重选后保存；另验长行、改名、清空及终态。 |
| 中 · [ISSUE-0198](../issues/ISSUE-0198-attention-round-consistency.md) | `gateway/src/rooms.ts:133`、`web/src/components/Sidebar.tsx:45` | 轮次状态与通知不同步，结束或读失败仍可能显示旧待办。验证提交后再通知、结束后移除，以及 Edge 单击重试恢复。 |
| 中 · [ISSUE-0199](../issues/ISSUE-0199-paired-room-controls.md) | `web/src/components/room-view.tsx:72` | 配对端规则控件可改却无法发起讨论。按与服务端一致的设备限制禁用，390px 配对会话实测。 |
| 低 · [ISSUE-0200](../issues/ISSUE-0200-review-and-chat-bounded-reads.md) | `gateway/src/diff-comments.ts:161`、`gateway/src/side-chat.ts:29` | 重建比较树，侧聊全读再截取六条。回归断言一次批量读取、续问 SQL 限量，完整侧聊历史仍可查看。 |
| 低 · [ISSUE-0201](../issues/ISSUE-0201-phase-two-document-baseline.md) | `docs/plans/phase-2.md:22`、`docs/acceptance/README.md:12` | 基线、索引和历史测试说明与实际交付脱节。按下表核对。 |

表中 `gateway/`、`web/` 分别位于 `packages/`、`apps/`。原始红灯取自改生产代码前的测试：原有 2 项通过，新增 6 项失败；涵盖旧锚 201、版本字段 400、回执失败后遗留消息、读取后改稿仍能送出、缺少来源围栏及待办泄露样本。相同 8 项修复后全部通过。扩展边界后的鉴权、讨论室、批注三文件合计 50/50 通过。其余新增断言和 Edge 情景为修复后验证。

单独用临时数据库保留 5,000 条已完成轮次，加一条当前岗位请示。预热后 30 次服务函数调用都仅返回 1 项，本机中位数 0.037 毫秒、最大 0.153 毫秒；不含 HTTP 和渲染。SQLite 计划显示审批查 `idx_approvals_status`，最新轮次查覆盖索引 `room_round_history`。

## 冻结源码门禁

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | 四个工作区通过，退出 0 |
| `npm test` | 退出 0。适配器 121 通过 / 5 个真实冒烟跳过；Gateway 965、协议 81、网页 218 项通过。合计 1,385 通过 / 5 跳过 / 0 失败 |
| `npm run build` | 通过，471 个模块；Vite 报告主包 1,020.81 kB、gzip 307.51 kB，有 500 kB 分块体积提示 |
| `node node_modules/tsx/dist/cli.mjs scripts/dev/verify-orca.mts` | 退出 0，ORCA_BROWSER_OK，子任务修订经过 2 次离线审批 |
| `node node_modules/tsx/dist/cli.mjs scripts/dev/verify-room.mts` | 退出 0，本次讨论室事件 104 条 |

## Edge 实操与截图

1. 在讨论室点名数值岗位，从子任务进度进入改动，输入意见；在临时 Git 副本中改写同一行。保存显示冲突，草稿保留。点击重新读取并选中当前行后意见保存成功。[原行冲突](assets/workbench-review-20261201/review-anchor-conflict.png) · [保存后的批注](assets/workbench-review-20261201/diff-comment-inline.png)
2. 点击交回数值岗位，夹具处理两次审批，网页显示已交回。再改文件并刷新，网页给出旧意见确认入口。实际显式强制发送由 Gateway 集成测试验证。看板显示岗位与子任务标记。[过时提示](assets/workbench-review-20261201/diff-comment-outdated.png) · [看板岗位](assets/workbench-review-20261201/board-roles.png)
3. 阻断本地聚合请求，确认侧栏显示“待办未同步 · 重试”；恢复请求后从网页重试，红点为 1，点击后定位到对应请示。390×844 深色页面宽度断言通过。[窄屏现场](assets/workbench-review-20261201/mobile-390-dark.png)
4. Edge 通过第二回环监听，输入配对码；测试电脑经本机 API 同意后，浏览器使用独立配对身份打开讨论室。发言规则禁用，旁边说明“请在电脑上设置”，无横向溢出或未捕获脚本异常。[配对端讨论室](assets/workbench-review-20261201/paired-lan-room.png)
5. 独立讨论室脚本验证三种发言模式、停止后再发起、请示与侧聊待答重开、采纳到草稿及发送中保护；在 360、430 像素的浅/深色组合检查讨论室与侧聊宽度。截图见[侧聊等待](assets/workbench-review-20261201/review-side-pending.png)及[360 像素侧聊](assets/workbench-review-20261201/mobile-360-light.png)。

## 文档口径核对

| 核对处 | 采用的口径 |
|---|---|
| [设计](../design/design.md)、[界面](../design/ui-design.md) | 说明补丁指纹、草稿版本、原子回执、资料围栏、脱敏待办与配对端操作。 |
| [调研](../research/orca.md)、[计划](../plans/phase-2.md) | 记录两次基线；A/B 属后续审阅与回收，C/D/E 分别对齐 2.7/2.8/2.9；更新当前技术栈、前置和额度处理。 |
| [第一批验收](orca-batch-1.md)、[验收索引](README.md)、[文档总表](../README.md) | 历史记录追加补记；区分 patchHash 与数据库列名、混合草稿和全旧草稿、网页确认入口与接口强制发送、单项直达与多项弹窗。 |

## 验证边界

本轮局域网使用独立浏览器身份、回环监听和模拟网卡/防火墙，未动实际系统防火墙，也未重做物理手机验收；历史真机记录见[第 1.7 步](step-1.7.md)。付费模型、真实凭据、生产数据目录、多人跨互联网、大规模吞吐和长期资源占用均未作为本轮测试环境。旧客户端可以省略新增的版本字段；网页始终发送版本，所有调用在发送事务内都会复查已选草稿。

## 提交范围

`48af28a..325b756`。规划为 `1286d87`，修复、测试和截图为 [`325b756`](https://github.com/NihilisticLotus/AI-Intelligent-Workbench/commit/325b756e7255b354660aa57390f4c9bbd1700117)。
