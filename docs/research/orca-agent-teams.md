# Orca 的 Agent Team 与 AI Console 的下一步

2026-12-07（上海）。AI Console 本地与远端 `main` 均为 `b060207`。Orca 本次读取的 `main` 为 `1d60db1e`，GitHub 当时标记的最新正式版为 `v1.4.294`，标签对应 `da592e06`。下文关于 Orca 的实现依据固定的主线源码；没有安装运行 Orca，也没有把主线行为视为每个已发布客户端的保证。[Orca 主线快照](https://github.com/stablyai/orca/tree/1d60db1e02765d511e84b9579450bbbd239478fd) · [正式版](https://github.com/stablyai/orca/releases/tag/v1.4.294) · [上一轮调研](orca.md)

## 制作人到底在委托什么

假设制作人要求调整闪避手感。数值岗位提出无敌帧候选值，程序岗位可以同时补参数校验，QA 可以先写测试清单。QA 的实测结果只有在它拿到对应版本的配表和程序改动后才有意义。如果数值岗位需要制作人选一个值，这个决定只影响部分工作。如果团队把各自的“完成了”拼成一段总结，却说不出测试针对哪两份产物，制作人仍然在亲自做集成。

多人协作的收益来自缩短相互独立工作的等待，或由另一位岗位独立验证。拆分也增加交接、排队和集成成本。对于同一份表的小改动，一个岗位修改、一个岗位核验就足够。团队运行需要留下四类能核对的事实：一项工作和每次执行的身份、下游依赖的具体交付物、仍在等谁决定、最终针对哪个版本验收。模型负责提出方案，Gateway 负责记录这些事实并执行权限与额度约束。

## Orca 和 AI Console 已经实现了什么

| 问题 | Orca 的源码证据 | AI Console 的现状与启示 |
|---|---|---|
| 谁在一起工作 | Orca 包含两条实现路径。Claude 专用的 Agent Teams 服务管理 leader、队友面板与 tmux 兼容。Orca 自己的编排则用 Run 表达一次目标，用 Task 表达工作，用 Dispatch 标识一次派发。任务可同时记录父项和同一 Run 内的前置依赖。[Claude 团队适配](https://github.com/stablyai/orca/blob/1d60db1e02765d511e84b9579450bbbd239478fd/src/main/runtime/terminal/agent-teams/claude-agent-teams-service.ts) · [任务存储](https://github.com/stablyai/orca/blob/1d60db1e02765d511e84b9579450bbbd239478fd/src/main/runtime/orchestration/db/tasks/task-store.ts) | 已有常驻岗位、跨 Agent 调用、团队模板、独立副本。讨论室中的每条分派目前表达为岗位和要求，另有批次并行开关。父子关系表达谁委派给谁，尚不能在协议中直接表达 QA 等两项版本化结果。[团队模板协议](../../packages/protocol/src/roles.ts) · [讨论协议](../../packages/protocol/src/rooms.ts) |
| 谁有问题，会影响谁 | Orca 的问题在线程里绑定 Run、Dispatch 和提问者，问题和消息在同一事务中登记。决策记录关联任务，可保存选项；当带有请求者时会核验当前派发。任务有未完成的前置依赖时，派发可返回所缺依赖。[问题线程](https://github.com/stablyai/orca/blob/1d60db1e02765d511e84b9579450bbbd239478fd/src/main/runtime/orchestration/db/questions/question-threads.ts) · [决策记录](https://github.com/stablyai/orca/blob/1d60db1e02765d511e84b9579450bbbd239478fd/src/main/runtime/orchestration/db/decision-gates/decision-gate-store.ts) · [依赖判断](https://github.com/stablyai/orca/blob/1d60db1e02765d511e84b9579450bbbd239478fd/src/main/runtime/orchestration/coordinator/dispatch/task-dispatch-refusal.ts) | 子岗位的请示会显示在讨论室并进入待办。当前代码让提问岗位暂停并抛出本轮中断；并行分支出错会停止本轮。讨论室 API 提供开始、停止和历史读取，尚无按问题 ID 答复并续接受影响分支的入口。[调度实现](../../packages/gateway/src/rooms.ts) · [接口](../../packages/gateway/src/http/rooms.ts) |
| 是否真的做完，失败后从哪里接 | Orca 的 worker 报告带任务和派发身份。协调层记录已接受的报告，工作面板可读结果或结束原因。恢复指南区分失败、确认已停止和停止结果未知，重试沿用原任务并引用前一次派发。[报告登记](https://github.com/stablyai/orca/blob/1d60db1e02765d511e84b9579450bbbd239478fd/src/main/runtime/orchestration/db/dispatch-context/worker-report-settlement.ts) · [工作面板结果](https://github.com/stablyai/orca/blob/1d60db1e02765d511e84b9579450bbbd239478fd/src/main/runtime/orchestration/dock/worker-dock-result.ts) · [恢复语义](https://github.com/stablyai/orca/blob/1d60db1e02765d511e84b9579450bbbd239478fd/skill-guides/orchestration/references/recovery-and-cleanup.md) | 现有子副本、事件、交接、按轮审阅和行批注已经能定位改动。讨论室在服务启动时将中断的运行轮标记为暂停；目前这能保住历史。若要续办同一项工作，还需把本轮调度进度、尝试和已消费的交付一起保存。[讨论室](../../packages/gateway/src/rooms.ts) · [修订对照验收](../acceptance/review-ranges.md) |
| 人应该看什么 | Orca 的 Needs You 排序让审批优先；普通状态更新和需要回复的提问有不同唤醒语义。编排评测还检查是否虚报已完成或已停止、是否在原因未变时盲目重试。[注意项排序](https://github.com/stablyai/orca/blob/1d60db1e02765d511e84b9579450bbbd239478fd/src/shared/bots/needs-you-fold.ts) · [消息语义](https://github.com/stablyai/orca/blob/1d60db1e02765d511e84b9579450bbbd239478fd/skill-guides/orchestration.md) · [行为场景](https://github.com/stablyai/orca/blob/1d60db1e02765d511e84b9579450bbbd239478fd/src/cli/bot-orchestration-eval/bot-orchestration-eval-ideal-scenarios.ts) | 已有「等你处理」、岗位看板、手机配对、跳转原任务及恢复未决审批。更值得新增的是“我的一个决定会解开哪几项工作”，以及从这张卡返回所依据的差异和测试结果。[工作台 B 验收](../acceptance/workbench-b.md) · [第一批 Orca 验收](../acceptance/orca-batch-1.md) |

此前的行级意见回传、跨设备区间审阅、工作副本回收、长会话恢复，以及 2.7 的定时与文件触发、白名单动作和运行回执，均已有实施记录。2.7 记录为 1,521 项离线测试通过、5 项真实 Agent 冒烟跳过。实体手机部分操作和实际合盖长睡另有现场补验项。这些数字引用仓库记录，本次执行的是源码对照。[第二阶段进度](../plans/phase-2.md) · [2.7 验收和现场范围](../acceptance/step-2.7.md)

## 建议首先做一条能恢复的团队任务

**第一批做定点请示、原任务续办和最小依赖关系。** 保留今天的轻量讨论室，给确有交付物的协作提供项目内的团队任务。界面先提供负责人、前置工作、交付物、阻塞原因四项。首版用一张清单和“等待数值、程序”两个标签就能讲清依赖，先验证真实工作，再决定是否值得增加图形编辑器。

1. **给一次工作和每次尝试分别编号。** 沿用现有任务 ID 标识工作，持久化派发记录、关联轮次、输入版本和结束原因。人可查看已完成分支、继续原工作或重新派给另一岗位；重新派发前复核该岗位权限、项目预算和副本状态。重启后先展示已确认做到哪里，需再次调用模型或写入时按现有规则处理。
2. **把业务决定做成可答复的记录。** 卡片写清问题、备选项、发起岗位和受到影响的任务。答复绑定问题与版本。电脑和手机同时提交时只接受一个生效决定，已取消任务的迟到回复留作历史。局部业务疑问只阻塞本项及依赖项；根任务取消、统一安全限制和全局预算继续按各自范围生效。制作人选“8 帧”不会自动批准文件写入。
3. **让下游拿到可核对的产物。** 上游报告附任务、副本版本、文件和试验证据。QA 只得到本次授权的交付引用；若必须验证两个岗位的组合改动，在临时集成副本中显式组合两份版本并记录结果。冲突就列出冲突文件，原项目和各岗位副本仍可查看。上游改版后，旧 QA 结果保留并标明对应旧版。可以先实现只读摘录和已有版本引用，再实现需要写工作树的集成验证。
4. **用原有边界约束新的调度。** 现有两层、六次、去重、两次无进展，以及父子权限交集继续适用。续办或重试记录回同一工作链，避免通过开另一轮重置预算。岗位普通状态只更新卡片；定向问题、答复、交付才触发相应人员或岗位的下一步。分支之间传最小必要材料，侧聊内容仍由制作人明确采纳。

第一批离线验收可用“闪避手感”场景。程序继续工作时数值岗位提出 6 帧或 8 帧的选择；重启后问题仍在；两台设备几乎同时回答，只触发一次有效续办；原先已完成的程序改动没有重复执行；QA 看到这次采用的数值、程序版本和对应测试。另测用户取消、旧报告迟到、权限收紧和依赖形成环。比较同一任务在新旧流程中，制作人手动搬运上下文的次数、无关岗位被重启的次数、可回溯到实际产物的验收结论比例。它们都是拟议验收口径。

## 其他值得吸收的能力

| 能力 | 对 AI Console 的具体增量 | 放在何时 |
|---|---|---|
| 带结果的等待与离桌收件箱 | 构建结束或约定时间到达时，打开对应项目、任务和产物。过期、取消、已受理分别留回执。普通进度静默，真正需要决定的事项保留。复用 2.7 的去重与回执、现有配对和待办。[Orca 等待结束的处理](https://github.com/stablyai/orca/blob/1d60db1e02765d511e84b9579450bbbd239478fd/src/main/bots/bot-waits.ts) | 接现有 2.8 本地钩子、简报与离桌策略，和团队依赖共用任务身份。 |
| 岗位可用性与额度等待 | 任务卡区分“等制作人”“等依赖”“订阅额度耗尽”“模型不可用”。上游能按活跃 worker 的真实状态显示最早恢复时间。工作台仅在适配器有可靠证据时展示时间，并区分供应商窗口与制作人设置的预算上限。[Orca 额度状态](https://github.com/stablyai/orca/blob/1d60db1e02765d511e84b9579450bbbd239478fd/src/main/bots/bot-item-usage-limit-wait.ts) · [现有监控](../../packages/gateway/src/monitor.ts) | 可在团队清单后先做只读提示。 |
| 场景级评测 | 把“报告写好了但没有产物”“两个岗位对同一决定给出不同答案”“用户取消后旧回报仍到达”做成可重放场景。用离线 Agent 检查页面、数据库和真实副本是否一致。[Orca 行为评测](https://github.com/stablyai/orca/blob/1d60db1e02765d511e84b9579450bbbd239478fd/src/cli/bot-orchestration-eval/bot-orchestration-eval-ideal-scenarios.ts) | 和第一批一起做，后续每加一种团队动作沿用。 |
| 可视证据回传 | 对游戏工具的 Web 界面，制作人能点出出错控件，预览选区、截图或定位信息，发送给负责岗位。证据绑定页面及任务，换页后原引用提示失效。游戏引擎里的运行画面需另有采集途径。[Orca 元素拾取](https://github.com/stablyai/orca/blob/1d60db1e02765d511e84b9579450bbbd239478fd/src/main/browser/element-grab/grab-picked-element.ts) · [现有 2.9 计划](../plans/phase-2.md) | 接 2.9 的受控浏览，再评估编辑器集成。 |

Claude 原生队友可以作为后续适配器实验。先验证能否识别每个队友、统计真实用量、将人员审批送回正确会话、随根任务取消整组，并让这些动作接受 Gateway 统一约束。首批从 Orca 移植协调语义即可，现有 ACP、REST/WebSocket 与网页入口都能承载。跨机器运行要额外解决断线后一项工作到底是否已启动、谁拥有可写副本、谁有权宣布停止；在本地工作链有明确身份和结果证据后，再按第三阶段评估。[Orca 恢复规则](https://github.com/stablyai/orca/blob/1d60db1e02765d511e84b9579450bbbd239478fd/skill-guides/orchestration/references/recovery-and-cleanup.md) · [本项目范围](../plans/phase-2.md)

## 能力吸收表

2026-12-07 在同一快照复核了三个影响实施顺序的细节。Orca 创建任务时分别校验父任务和各前置任务属于同一 Run，并依据前置状态决定能否就绪。问题记录携带发起者和派发身份。恢复指南要求区分“请求停止”和“已证明停止”。AI Console 可以直接吸收这些判断规则，在现有 SQLite、任务执行器及工作副本上实现。[任务创建](https://github.com/stablyai/orca/blob/1d60db1e02765d511e84b9579450bbbd239478fd/src/main/runtime/orchestration/db/tasks/task-store.ts) · [问题记录](https://github.com/stablyai/orca/blob/1d60db1e02765d511e84b9579450bbbd239478fd/src/main/runtime/orchestration/db/questions/question-threads.ts) · [恢复指南](https://github.com/stablyai/orca/blob/1d60db1e02765d511e84b9579450bbbd239478fd/skill-guides/orchestration/references/recovery-and-cleanup.md)

本地实现还有一处会直接影响体验。当前待办查询只取每间讨论室最新暂停轮的最后一条请示。若只改调度让兄弟分支继续，一位岗位请示后另一位岗位交付，前一位的问题就可能进不了待办。另一个约束是每室只有状态为 running 的轮次受数据库唯一索引保护。新设计需要把可续办轮次也计入占用，并复核任务删除和副本回收。两点均由当前源码推导，2.8a 需用离线夹具实证。[待办聚合](../../packages/gateway/src/diff-comments.ts) · [轮次索引](../../packages/gateway/src/db.ts) · [任务与副本占用](../../packages/gateway/src/tasks.ts)

| 上游能力 | AI Console 的吸收决定 | 检验价值的方法 |
|---|---|---|
| 问题线程、决策、派发身份、停止回执 | **2.8a 优先实施。** 问题有独立身份，答复触发原任务的一次续办，复用原副本及预算。并行分支独立等待。 | 同一问题电脑与手机争答只有一份生效，未受影响的岗位重跑次数为零。 |
| 任务前置关系、派发简报及报告 | **2.8b 实施。** 团队内声明依赖，Gateway 记下实际消费的配表、差异或只读摘录的版本。 | 每份 QA 材料核对结论都能点回输入版本；材料缺失时能查明缺哪份。 |
| Needs You、等待回执、订阅额度状态 | **2.8c 已交付待办和构建回执。** 简报按设备记已读，岗位答复沿用原轮回执，项目预算取本地账本。[实测](../acceptance/step-2.8c.md) | 制作人离桌回来可直接回答原问题。供应商额度复位提醒保留为可选项，需要适配器提供可信时间。 |
| 元素拾取 | **2.9 随 E 批次设计。** 预览包含目标岗位、任务及页面依据；用户确认后发送已脱敏的材料。 | 两个岗位看同一 URL 时仅目标收到，导航使旧选区失效。 |
| 编排行为评测 | **随每批实施。** 以真实 Gateway 和离线 Agent 记录尝试、决策和证据，与页面逐项比对。 | 人为丢回包、延迟旧报告、让岗位自报完成；只有可核实的结果进入当前交付。 |
| 多副本联合验证、原生队友与跨主机 | **分别后置。** 联合验证先做固定输入的本地实验；Claude 原生队友需验证逐人权限、记账和整组取消；跨主机另需可验证的启动、停止和副本归属。 | 能重建一份组合测试的输入与结果后再承诺实测；远端状态未知时能阻止重复写入。 |

首项估值可用同一份“闪避调参”离线任务做前后对照。记录制作人手动转发答案的次数、无关岗位的重复调用数，以及 QA 结论中有两份输入版本的比例。前两项由 2.8a 采集，最后一项在 2.8b 采集。结果以将来的验收记录为准。[第二阶段实施与验收](../plans/phase-2.md#10-团队任务的续办与交付)
