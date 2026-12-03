# T3 Code 源码调研：一次修订、一张配表和一条离桌决定

2026-12-01。对照工作台主线 `d880d35`（SQLite v34）及 [Orca 二轮结论](orca.md)。本报告分析上游源码、协议与测试用例，未启动 T3 Code 或连接真实模型。上游测试用于说明作者设定的边界；下文的工作台验收情景均待开发时执行。

## 1. 两个最值得先做的入口

**“只看数值岗位刚才这一轮”**。一个任务已改了 20 个文件，制作人只要求再调一次起跳速度。累计改动适合最后合并，单轮文件摘要能直接回答这次修订碰了哪份表；点击后回到当前差异核对、批注。Orca 的多行意见和已阅状态仍绑定当前文件指纹，历史摘要只读。

**“把这份配表展开给我看”**。带引号和换行的技能说明，在逐行 Diff 里很难与同一行的冷却时间对应。表格按列显示后，制作人能先读懂内容，再看文本差异核对实际改动。首批仅考虑 CSV/TSV 的有界只读预览。单元格语义对比需要稳定行键，另行评估。

上游固定提交为 [`42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35`](https://github.com/pingdotgg/t3code/tree/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35)。已在工作区外核对该提交完整递归树（38,671 项，未截断），文中引用的源码、测试与许可文件逐份按 Git blob 哈希核验。根许可证为 MIT，Copyright (c) 2026 T3 Tools Inc.。本次借鉴交互与状态处理；T3 名称、标识、应用图标及品牌视觉另受品牌政策约束。[许可证](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/LICENSE) · [品牌政策](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/TRADEMARK.md)

## 2. 审阅、工作副本与长会话

| 候选 | 上游机制与固定源码 | 工作台现状与取舍 | 成本、验收 |
|---|---|---|---|
| 最近完成轮 / 累计改动 | 以运行和作用域内检查点解析回合范围，单轮优先取同作用域前一个检查点；无可用起始引用会返回专门错误。网页可选回合查询。[范围查询](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/apps/server/src/checkpointing/CheckpointDiffQuery.ts#L286) · [单轮基准](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/apps/server/src/checkpointing/CheckpointDiffQuery.ts#L381) · [网页入口](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/apps/web/src/components/DiffPanel.tsx#L533) | 现有[改动面板](../../apps/web/src/components/ChangesPanel.tsx)按任务基准展示，[副本比较](../../packages/gateway/src/workspaces.ts)和[回合快照](../../packages/gateway/src/tasks.ts)已有基础。A 在 Gateway 为 worktree 和复制副本明确记录可用的前后版本及所属任务/回合，先给最近完成轮的相对文件名、增删统计。外部编辑也可能进入同一时间段，界面表述为“本轮期间的改动”。 | 中。两轮分别改速度与音量，第二轮摘要仅见音量，累计可见两者。端点缺失显示原因；二进制列为资源变动。旧摘要跳当前文件时重验指纹。完整历史补丁、任选旧回合恢复整份副本仍属第三阶段。 |
| 配表只读预览 | 共用解析器处理 BOM、引号内分隔符、转义、跨行字段，并分别限制行、列和单元格长度。手机表格组件明确提示预览上限。[解析器](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/packages/shared/src/delimitedPreview.ts#L13) · [手机视图](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/apps/mobile/src/features/files/DelimitedFilePreview.tsx#L15) | [工作区契约](../../packages/protocol/src/workspaces.ts)已有文件状态、二进制与超限标志；Orca A 解决文本选区，表格是同一个文件的另一种只读视图。建议 A 完成差异锚核对后接入，从登记副本按任务和相对文件读取，服务端限制读取字节、脱敏，前端只渲染文本。 | 中。中文列名、引号内换行、超宽表都可读；390px 仅表格横滚；表格预览超限时标出截断，补丁仍在原有大小限制内时可转到文本 Diff；文件或补丁整体超限则显示原因。公式、链接均显示为普通文字。 |
| 回收时识别实际占用者 | T3 在移动共享 checkout 的引用前按 Git 顶层查询同一 checkout 的任务，并检查已归档但仍活动的会话；部分查询失败会按空集处理。[checkout 占用检查](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/apps/server/src/git/sharedCheckoutGuard.ts#L41) | 工作台创建 Git 工作树时已要求源目录是仓库根目录，[副本管理](../../packages/gateway/src/workspaces.ts)也核验登记路径和 Git 身份。B 借用“按同一副本核对运行者”，保留 Orca 的脏文件复查；父目录同名、共享对象库或看板栏目都不能单独证明可删。 | 低至中。回收时有运行者、登记失配或占用查询失败均保留并解释；同仓另一份独立工作树仍可打开。 |
| 长会话首屏与回到上次阅读位置 | 近期历史按回合、行数和编码体积限制，并顾及未决项；客户端区分已展示的缓存与同步结果，按线程记住可见行 ID、行内偏移及是否贴底。[服务端分页](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/apps/server/src/orchestration-v2/threadHistoryPaging.ts#L661) · [同步状态](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/apps/web/src/threadSync.ts#L14) · [阅读锚](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/apps/web/src/components/chat/timelineScrollAnchoring.ts#L94) | [WS 补发](../../packages/gateway/src/ws.ts)已有 lastSeq；[网页加载](../../apps/web/src/state/app.ts)冷开任务仍从头按 500 条连续取页，[对话](../../apps/web/src/components/Chat.tsx)据已载事件构建时间线。B 把“恢复现场”落实为优先展示最近回合及未决审批，普通回合尽量完整，单回合超限按段展开，向上按需补历史。 | 中。用长会审和早期未决审批验证首屏读取有界、审批有直达入口、前插历史阅读行不跳。断线时标明待同步，恢复后先核对审批，沿用原 WS。 |

## 3. 定时、简报与预览如何接入 2.7～2.9

| 落点 | T3 Code 实际做法 | AI Console 的增量与验收 |
|---|---|---|
| 2.7 · 定时发生与手动试跑（中） | 分别计算固定时间与间隔的下次运行；调度区分到时执行与错过，测试检查旧的漏跑记录不会覆盖较新的手动执行。命令回执区分已接纳与拒绝。[时间计算](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/apps/server/src/scheduledTasks/Schedule.ts#L13) · [漏跑与试跑测试](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/apps/server/src/scheduledTasks/ScheduledTaskService.schedule.test.ts#L518) · [回执存储](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/apps/server/src/orchestration-v2/CommandReceiptStore.ts#L43) | 沿用 [2.7 的 12 小时补跑策略](../plans/phase-2.md)及[花费阀门](../../packages/gateway/src/monitor.ts)。每次触发有身份，分别记来源、应跑时间、是否受理、最终结果和跳过原因。模拟任务已登记但回包丢失，恢复后指向同一运行；点“试跑成功”后仍能看到此前哪个计划时段确实错过。文件保存防抖由工作台实现。 |
| 2.7 · 白名单动作变更后重新确认（低至中） | 上游对项目布局命令按项目和命令类别保存文本摘要，把读取既有批准和新增批准分开。[动作批准](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/apps/server/src/workspace/LayoutCommandApprovals.ts#L12) | 工作台已有[审批及预览版本核对](../../packages/gateway/src/tasks.ts)。模板只引用工作台实现的动作；绑定项目、动作版本、规范化参数和当前权限，变更后回网页重新确认。验收时先同意“只读检查数值表”，再改目标或动作；旧同意不得执行新动作。 |
| 2.8 · 重复投递与同批合并（中） | 同一 replay key 标记重复；另一 delivery 可在同一 coalesce key 的待处理窗口内合并，关联投递 ID，窗口到期关闭。[去重与合并](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/apps/server/src/scheduledTasks/webhookDedupe.ts#L45) · [集成用例](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/apps/server/src/scheduledTasks/ScheduledTaskService.webhook.test.ts#L41) | Orca D 已要求签名、限流、幂等与静默。区别“同一条重发”和“同一构建先开始、后完成”。前者通过身份校验后查询已有回执，即使随后用尽预算也不增加运行；后者保留来源计数和最终摘要；两个项目的同名构建分别记账。实际投递按本地钩子身份隔离，只存允许的脱敏字段；外部请求不能指定岗位权限、动作、合并范围或下一步。 |
| 2.8 · 一次请示只记一个决定（中，扩展） | ACP 表单映射稳定字段 ID、实际选项值，并按类型校验回传；用户输入控件归一选项。后台线程的读屏播报单独过滤初始加载、当前线程与重复请求。[表单映射](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/packages/provider-acp/src/server/elicitationForm.ts#L227) · [选项处理](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/packages/client-runtime/src/state/pendingUserInput.ts#L61) · [读屏播报](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/apps/web/src/components/backgroundThreadAnnouncement.ts#L81) | [现有岗位请示](../../packages/protocol/src/rooms.ts)是文本，[待办](../../packages/gateway/src/diff-comments.ts)已有定位。先支持一项明确选择或自由文本，纯文本兼容；答案绑定请求和原轮次。双标签同时回答只记一次，过时卡显示已结束；审批、执行、已读各自记录。手机可看问题和已答状态；[新一轮仍在电脑发起](../../packages/gateway/src/http/rooms.ts)。 |
| 2.9 · 元素证据归属与过期（中，后半） | 预览代理的作用域含环境、Provider 会话与线程；断连清理在途请求。桌面拾取校验元素负载，拒绝页面客体自行提供的批注截图。其通用能力还包括 evaluate 和上传。[代理作用域](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/apps/server/src/mcp/PreviewAutomationBroker.ts#L166) · [客体负载校验](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/apps/desktop/src/preview/PickedElementPayload.ts#L58) · [协议](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/packages/contracts/src/previewAutomation.ts#L25) | Orca E 已排元素拾取。复用[出站门禁](../../packages/gateway/src/security/egress.ts)和[来源围栏](../../packages/gateway/src/security/provenance.ts)，Gateway 绑定任务、页面及文档版本。只回有限定位信息和脱敏短摘要，截图若启用由隔离宿主采集并供人预览。两个岗位同时看同一网址也不能串证据；换页、断连、人工接管后，旧选择或迟到回包均失效。 |

## 4. 哪些仅补测试，哪些推迟

- **Provider 状态和交接只补回归。** 上游缓存按 Provider 实例匹配；离线帧回放验证适配器输出进入编排后的状态。工作台已有[默认账号探测、按账号缓存模型目录](../../packages/gateway/src/agents/service.ts)、[交接](../../packages/gateway/src/handoff/execution.ts)和[离线 ACP 夹具](../../packages/adapters/test/helpers.ts)。随相关批次加最小合成帧：换账号后旧模型不复活、换模型失败保留原模型、重复请示不产生第二个决定。安装、登录提示沿用网页入口。[上游缓存](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/apps/server/src/provider/providerStatusCache.ts#L56) · [回放夹具](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/apps/server/src/orchestration-v2/testkit/ProviderReplayFixtures.ts#L119)
- **额度复位只列可选提醒。** 上游能从失败回合及可信复位时间安排恢复。工作台等 C 的账本稳定、适配器确实给出复位时刻，再在 D 显示“可以重试”。无时间则保持原错误；点击后重新核对额度、权限与任务状态。[恢复条件](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/apps/server/src/orchestration-v2/UsageLimitRecoveryWorker.ts#L18) · [工作台错误归一](../../packages/adapters/src/acp/errors.ts)
- **保留既定架构。** T3 的 Labs Workflows 可运行 TypeScript 步骤，并支持定时、Webhook、议题或 PR 触发、人类决定。已核对的触发类型不包含本机文件变动；其运行状态观察也不能当作策划表文件监听的实现依据。工作台继续采用网页模板和可审批的白名单动作；通用脚本执行、任意页面脚本、原生手机应用、云中转和整套事件投影引擎均不引入本批。配对手机继续使用设备身份与 Host/Origin 校验。第三阶段再讨论完整历史 patch、任选旧回合恢复整份副本；沿用既有单文件还原和交接检查点恢复。[Labs 工作流说明](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/docs/user/workflows.md#L7) · [触发类型](https://github.com/pingdotgg/t3code/blob/42f4bcf63fdfede6f4e237ee1ce6ac34100f8a35/apps/server/src/workflows/triggers.ts#L23)

批次、依赖及发布门槛见[第二阶段计划 §9.3](../plans/phase-2.md)。第一批 Orca 与本轮工作台复审已交付的能力见[工作台验收](../acceptance/workbench-review-2026-12-01.md)。

## 5. 本次核查的边界

报告中的 28 个上游文件链接对应 27 份不同文件，均按固定提交的 Git 树复核了文件内容及引用行号。AI Console 定向复跑既有离线用例：Gateway 的事件、重连与批注 17 项，网页的 WS 和批注界面 21 项，适配器契约 8 项，共 46 项通过。它们证明上述复用入口在本次基线上可用。A～E 新增场景仍以计划中的后续验收为准。

## 6. 实施回访（2026-12-01）

审阅 A 已落地。最近完成轮保留文件与统计，累计差异上的意见仍绑定当前补丁。摘要未保存历史内容指纹，浏览旧摘要时仅提供范围切换。配表预览读取受限文件并按普通文字显示。B～E 的里程碑见[第二阶段 §9.3](../plans/phase-2.md)，桌面与配对窄屏证据见[本批验收](../acceptance/review-turn-tables.md)。

### 2026-12-03 工作台 B 实施回访

工作台按设备、项目记住原任务，在同一标签内另存阅读坐标。首次打开从最新回合开始，早期未决审批有直达入口；讨论室也按轮和字节分段。跨项目与重连不会取消审批约束。实现与验证见[第二阶段 §9](../plans/phase-2.md)和[B 批次验收](../acceptance/workbench-b.md)。

### 2026-12-03 工作台 C 实施回访

C 将触发实例和动作回执放在同一份本地账本。回包丢失可用发生编号重新查同一结果；手动试跑按独立编号记账。文件游标与已受理结果一起提交，时段补跑与下次调度同时持久化。见[第 2.7 步验收](../acceptance/step-2.7.md)。
