# 文档总目录

存放规则见 [.agent/records.md](../.agent/records.md)。新增文档时同时更新这里。

## 设计

| 文档 | 说明 |
|---|---|
| [design/design.md](design/design.md) | 架构设计 v0.4.87。§26.7 是团队任务、请示、尝试与版本化交付的实施设计。现有架构覆盖副本与审阅、岗位权限、记忆、能力中心、自动化、监控与设备安全。 |
| [design/ui-design.md](design/ui-design.md) | 界面设计 v0.3.68。§5.15 补充团队请示、双端答复和交付清单的操作设计。其余章节涵盖任务、配表审阅、项目切换、岗位、自动化、能力中心及监控。 |
| [prototype/index.html](prototype/index.html) | 可点击原型（双击打开）：工作台、看板、Agent、资产、生成、自动化、监控、能力 |

## 调研

| 文档 | 日期 | 说明 |
|---|---|---|
| [research/usage-quota.md](research/usage-quota.md) | 2026-11-13 | 1.4 用量与额度调研：固定版本、官方来源、三家及独立 Agent 三轮真实结果；用户决定本步保持额度未知 |
| [research/context.md](research/context.md) | 2026-11-05 | 切换模型不丢上下文：记忆方案、同类产品、ACP 能力 |
| [research/handoff.md](research/handoff.md) | 2026-11-06 | 各家工作台的会话交接做法，自动交接方案 |
| [research/media-gen.md](research/media-gen.md) | 2026-11-06 | 图片 / 视频 / 音频生成选型，28 条关键断言已独立核查 |
| [research/independent-agent.md](research/independent-agent.md) | 2026-11-08 | 独立 Agent 调研总论：多 API / 多模型、能力识别、执行器底线与验证门槛 |
| [research/cc-switch-model-metadata.md](research/cc-switch-model-metadata.md) | 2026-11-08 | CCSwitch 固定源码：模型列表、预设与 models.dev 补全的真实边界 |
| [research/model-capability-detection.md](research/model-capability-detection.md) | 2026-11-08 | 各协议模型元数据、上下文语义、图片与思考参数、来源及未知状态 |
| [research/independent-agent-engines.md](research/independent-agent-engines.md) | 2026-11-08 | Pi、Cline、OpenCode、Goose 的能力矩阵、认证风险与离线选型门槛 |
| [research/deepseek-harness.md](research/deepseek-harness.md) | 2026-11-08 | DeepSeek Harness 固定源码：服务与循环、工具 schema、失败尝试、上下文与能力声明；对照现有宿主及后续采用门槛 |
| [research/openmausbot-openmanus.md](research/openmausbot-openmanus.md) | 2026-11-26 | OpenMausBot 与 OpenManus 固定版本只读调研：9 维能力与安全核查、对照矩阵、取舍、Apache-2.0 借用边界及网络安全前置条件 |
| [research/hermes-agent.md](research/hermes-agent.md) | 2026-11-29 | NousResearch/hermes-agent 只读调研与双轨集成规划：有界双层记忆与冻结快照、跨会话 SQLite FTS5 回查、双触发受控技能自进化闭环及可选 `hermes acp` 适配器边界 |
| [research/reme.md](research/reme.md) | 2026-11-29 | AgentScope ReMe（Remember Me, Refine Me）只读调研与融合规划：`[[双链]]` 1 跳联想与可读镜像、四分类记忆（含踩坑与工具备忘）、压缩/交接前记忆抢救、效用瘦身及 2.7 每日复盘模板 |
| [research/orca.md](research/orca.md) | 2026-12-01 | stablyai/orca（固定提交 `95a979a34d0d65be4a8237f9f090f337cf2bf886`，MIT）第一批与二轮（`0a79abaa`）源码对照、增量和排期：Diff 行级评审回传、多工作树看板增强、「待你决定」提醒聚合及后续批次排期 |
| [research/orca-agent-teams.md](research/orca-agent-teams.md) | 2026-12-07 | Orca 团队编排与 Claude 原生队友的源码对照。含能力吸收表、当前调度与待办缺口、2.8 至 2.9 的采用顺序和验收依据。 |
| [research/t3code.md](research/t3code.md) | 2026-12-01 | T3 Code 与 Orca 对照：按轮审阅、CSV/TSV 配表、长会话恢复、触发回执、构建简报和预览证据归属；对应第二阶段 §9.3 |

## 计划

| 文档 | 说明 |
|---|---|
| [plans/phase-1.md](plans/phase-1.md) | 第一阶段：本机浏览器版，8 步（1.1～1.8 含 1.7 手机真机验收已全部完成收口）；第 2 节是接口规则 |
| [plans/phase-2.md](plans/phase-2.md) | 2.1～2.8 已交付。§8 为岗位与记忆蓝图，§9 记录 Orca、T3 Code 已吸收能力及后续排期，§10 记录岗位答复、依赖交付、本地钩子和离桌简报的验收。 |

## 过程记录

| 目录 | 说明 |
|---|---|
| [acceptance/](acceptance/) | 每一步的验收记录 |
| [acceptance/review-turn-audit.md](acceptance/review-turn-audit.md) | 最近轮、配表差异与多设备批注独立复审，含问题单和 Edge 证据 |
| [acceptance/review-ranges.md](acceptance/review-ranges.md) | 区间批注、版本已阅、修订对照与摘要导出的双端验收 |
| [acceptance/review-turn-tables.md](acceptance/review-turn-tables.md) | 最近完成轮、累计改动和配表只读预览的桌面及配对窄屏验收 |
| [acceptance/workbench-review-2026-12-01.md](acceptance/workbench-review-2026-12-01.md) | 全工作台复审、问题单、冻结源码门禁与配对窄屏 Edge 证据 |
| [acceptance/step-2.8a.md](acceptance/step-2.8a.md) | 岗位请示、原任务续办、争答及中断恢复的离线与 Edge 验收 |
| [acceptance/step-2.8c.md](acceptance/step-2.8c.md) | 本地 Webhook、签名重投、投递历史与两设备离桌简报。 |
| [acceptance/step-2.8b.md](acceptance/step-2.8b.md) | 岗位前置、版本选择及旧结论验收。[独立复审](acceptance/step-2.8b.md#独立复审)覆盖同岗多文件、多级来源和重连。 |
| [acceptance/step-2.7.md](acceptance/step-2.7.md) | 日历、文件触发、白名单审批和任务回查的离线与 Edge 验收 |
| [acceptance/workbench-b.md](acceptance/workbench-b.md) | 工作副本预览、执行复核、跨项目原任务、长会话与待办恢复；离线与配对 Edge 验收 |
| [acceptance/step-2.6.md](acceptance/step-2.6.md) | 三种发言规则、权限继承、父任务取消、侧聊隔离及独立复审的离线浏览器证据 |
| [acceptance/orca-batch-1.md](acceptance/orca-batch-1.md) | Orca 第一批合入验收：讨论室直达子任务 Diff 行级意见回传、文件再变更过时告警、并行看板岗位标识与「待你决定」聚合 |
| [acceptance/step-2.5.md](acceptance/step-2.5.md) | 常驻岗位、四分类记忆、技能提案和团队模板的离线门禁、浏览器验收及独立复审 |
| [acceptance/step-2.4.md](acceptance/step-2.4.md) | 2026-11-27 第二阶段第 2.4 步通过：能力中心（下）技能库（Skills）、全包静态安全扫描、凭据路径防火墙本机只读导入、三层渐进式披露与深浅/390×844 浏览器实操验收，1,304 / 5 |
| [acceptance/step-2.3.md](acceptance/step-2.3.md) | 2026-11-27 第二阶段第 2.3 / 2.3-R 步通过：能力中心（上）MCP 工具管家、常驻 Stdio 进程池、全局渐进式搜索、头尾截断与溢出分页回查、Streamable HTTP 与右侧连接面板实操验收，1,295 / 5 |
| [acceptance/step-2.2.md](acceptance/step-2.2.md) | 2026-11-27 第二阶段第 2.2 步通过：监控告警、调用账本（诚实口径不伪造 `$0`）与 Token/费用双口径上限阀门、`MonitorPage` 开放及深浅双主题/阈值联动/390×844/双标签局域网实操验收，1,280 / 5 |
| [acceptance/step-2.1.md](acceptance/step-2.1.md) | 2026-11-27 第二阶段第 2.1 步通过：网络安全加固基线与防注入围栏、自检接口与设置页「安全防护状态」、局域网前端只读锁对齐及双主题/390×844/回环局域网实操验收，1,270 / 5 |
| [acceptance/workbench-review-2026-11-26.md](acceptance/workbench-review-2026-11-26.md) | 2026-11-26 全项目代码审查与修复验收：关闭 ISSUE-0180、0182～0188，新增 17 项回归单测，全仓 1,256 / 5，深浅双主题与 390×844 浏览器复核 |
| [acceptance/step-1.8.md](acceptance/step-1.8.md) | 2026-11-26 第 1.8 步通过：Antigravity 官方 `agy acp` 接入、ZCode 受控桥接（`build` 模式）、Codex 2.12.0 升级，三家真实冒烟与三端自动交接合并验收，1,239 / 5 |
| [全工作台代码审查](acceptance/workbench-review-2026-11-21.md) | 2026-11-21 全工作台审查范围、问题与回归验证 |
| [acceptance/step-1.7.md](acceptance/step-1.7.md) | 局域网浏览器和手机端适配的分阶段验收、证据与当前进度 |
| [acceptance/step-1.6.md](acceptance/step-1.6.md) | 上下文与交接的分阶段验收、第 12.13 节逐项结论及失败后续聊的双主题复核 |
| [acceptance/step-1.5.md](acceptance/step-1.5.md) | 1.5 按批准范围收尾；1067 / 3、逐条完成标准、真实补验缺口与当前进度 |
| [acceptance/step-1.4.md](acceptance/step-1.4.md) | 2026-11-13 第 10.15 节五项通过；853 通过 / 3 跳过，真实三轮与双主题证据、反向回归、当前进度；原生拖入未验证见 ISSUE-0070 |
| [acceptance/step-1.3.md](acceptance/step-1.3.md) | 2026-11-12 已判定通过；完整历史、真实补验和遗留问题见末尾结论，1.4 接手的 ISSUE-0060～0062 已修复 |
| [devlog/](devlog/) | 开发笔记，每月一个文件，只追加 |
| [issues/](issues/README.md) | 问题收纳：总表 + 每个问题一个文件 |
| [ISSUE-0147](issues/ISSUE-0147-lan-pairing-qr.md) | 局域网扫码暂缓，保留地址与配对码流程 |
| [ISSUE-0148](issues/ISSUE-0148-lan-port-test-exclusion.md) | Windows 回环顺延测试的相邻端口夹具 |
| [ISSUE-0149](issues/ISSUE-0149-lan-phone-acceptance.md) · [ISSUE-0179](issues/ISSUE-0179-lan-uac-preflight.md) | 手机真机验收（2026-11-29 已通过关闭）与 Windows UAC 现场条件 |
| [ISSUE-0192](issues/ISSUE-0192-room-review-and-side-chat.md) | 会审提前中止、汇总缺失、停止确认时序及侧聊重开 |
| [ISSUE-0193](issues/ISSUE-0193-room-parallel-and-sidechat-isolation.md) | 并行拆单去重超限抢杀、请示丢结论、讨论室串稿与侧聊切任务失态 |
| [ISSUE-0191](issues/ISSUE-0191-role-memory-and-team-review.md) | 岗位并发派发、记忆恢复、技能文件回滚与团队导入复审 |
| [ISSUE-0189](issues/ISSUE-0189-lan-rejection-mobile-notice.md) · [ISSUE-0190](issues/ISSUE-0190-workspace-prep-error-classification.md) | 手机真机验收现场发现的远程拒绝主文案/就近红框提示与工作副本报错分类修复（已关闭） |
| [ISSUE-0180](issues/ISSUE-0180-hello-worktree-feature-flag.md) | `/api/v1/hello` 的 `Worktrees`/`RealAgents`/`FsBrowse` 功能开关动态对齐（已于 2026-11-26 审查修复关闭） |
| [ISSUE-0181](issues/ISSUE-0181-phase1-antigravity-zcode-codex-refresh.md) | 第一阶段 1.8：Google Antigravity 接入与新版 ZCode、Codex 适配测试（已完成关闭） |
| [ISSUE-0182～0188](issues/README.md) | 2026-11-26 全项目代码审查修复项（ACP 权限归一、ZCode 配置隔离、权限规则守卫、局域网接口边界、工作区恢复、环境脱敏与网页安全/交接体验，已全部关闭） |

### 2026-11-14 用量审查修复

- [ISSUE-0071：部分用量覆盖提示](issues/ISSUE-0071-partial-usage-coverage.md)
- [ISSUE-0072：无回复轮次用量](issues/ISSUE-0072-missing-reply-usage.md)
- 修复验证与浏览器限制追加在 [step-1.4](acceptance/step-1.4.md)，不覆盖历史验收。
- [ISSUE-0073：收尾文件宿主复验](issues/ISSUE-0073-file-host-validation-timeout.md)

### 2026-11-15 任务看板

- [ISSUE-0090：看板拖动手柄验收](issues/ISSUE-0090-board-pointer-drag.md)
- [ISSUE-0091：CodeBuddy 真实补验额度限制](issues/ISSUE-0091-codebuddy-workspace-real-quota.md)
- [ISSUE-0092：独立任务看板失败原因](issues/ISSUE-0092-board-independent-failure.md)
- [1.5 验收与当前进度](acceptance/step-1.5.md)

- [ISSUE-0093：显式模型自动回退](issues/ISSUE-0093-explicit-model-fallback.md)

### 2026-11-18 交接实现审查

- [原会话恢复](issues/ISSUE-0126-handoff-failed-session-selection.md)
- [历史环境附件脱敏](issues/ISSUE-0127-handoff-environment-attachment-history.md)
- [工作副本保留项目自有说明的删除状态](issues/ISSUE-0128-workspace-deleted-owned-artifact.md)
- [无回应计时用例的起点](issues/ISSUE-0129-idle-watchdog-test-start.md)
- [真实交接验收的流式回复](issues/ISSUE-0130-handoff-acceptance-streamed-reply.md)
- [真实交接后缺少成果文件](issues/ISSUE-0131-luna-handoff-result-missing.md)
- [工具记录归并不完整影响转写脱敏与已读清单](issues/ISSUE-0134-handoff-tool-records.md)
- [仅发送附件换 Agent 时接收方误收切回等待指令](issues/ISSUE-0135-handoff-attachment-only.md)
- [ACP 首轮请求把历史资料放在本轮用户指令之后](issues/ISSUE-0136-acp-handoff-resource-order.md)
- [切回原 Agent 或强制重新交接丢失模型选择或思考强度](issues/ISSUE-0137-handoff-return-model-effort.md)

### 2026-11-21 局域网浏览器代码复核

- [第 1.7 步验收记录](acceptance/step-1.7.md)
- [访问审计清理误删其他模块的历史记录](issues/ISSUE-0154-lan-audit-retention.md)
- [设备吊销和一次性配对领取的状态不一致](issues/ISSUE-0155-lan-pairing-revocation.md)
- [电脑新标签页漏掉已有的待确认请求](issues/ISSUE-0156-lan-pending-confirmation-sync.md)
- [手机时钟偏差造成配对倒计时和重试时间错误](issues/ISSUE-0157-lan-pairing-relative-time.md)
- [网卡转为公用网络后第二监听仍在运行](issues/ISSUE-0158-lan-running-profile-change.md)
- [本机配对请求和失败结果缺少访问审计](issues/ISSUE-0159-lan-local-pairing-audit.md)
- [设备吊销后旧弹窗遮住手机配对页](issues/ISSUE-0160-revoked-device-overlays.md)
- [正常顺延多个端口时局域网用例误报](issues/ISSUE-0161-lan-port-fallback-assertion.md)

### 2026-12-01 工作台复审问题单

- [ISSUE-0194 改动原行混入制作人指令并保留敏感摘录](issues/ISSUE-0194-diff-source-authority.md)
- [ISSUE-0195 待办摘要和离桌提醒可能展示本机路径及凭据](issues/ISSUE-0195-attention-private-fields.md)
- [ISSUE-0196 多页修订可能覆盖意见且发送回执与消息分离](issues/ISSUE-0196-diff-delivery-transaction.md)
- [ISSUE-0197 同一行换内容后旧页面仍能落下批注](issues/ISSUE-0197-diff-anchor-refresh.md)
- [ISSUE-0198 岗位请示与徽标可能提前送达或停留在旧状态](issues/ISSUE-0198-attention-round-consistency.md)
- [ISSUE-0199 配对手机显示可更改的讨论规则](issues/ISSUE-0199-paired-room-controls.md)
- [ISSUE-0200 多文件评审和长侧聊重复读取历史](issues/ISSUE-0200-review-and-chat-bounded-reads.md)
- [ISSUE-0201 计划基线和历史验收索引混淆已交付与预研](issues/ISSUE-0201-phase-two-document-baseline.md)

### 2026-12-02 区间审阅问题单

- [ISSUE-0214 配表和意见中的引号路径](issues/ISSUE-0214-quoted-review-paths.md)
- [ISSUE-0215 导出期间登记新凭据](issues/ISSUE-0215-review-summary-secret-change.md)
- [ISSUE-0216 窄屏审阅按钮位移](issues/ISSUE-0216-review-mode-layout-shift.md)
- [ISSUE-0217 修订对照的旧摘录资格](issues/ISSUE-0217-review-quote-eligibility.md)
- [ISSUE-0218 Edge 多标签验收等待](issues/ISSUE-0218-edge-review-background-tab.md)

### 2026-12-03 工作台 B 问题单

- [ISSUE-0219 到期清理可能移除交付后又被修改的副本](issues/ISSUE-0219-workspace-retention-data.md)
- [ISSUE-0220 长任务重开时从最早记录开始追赶](issues/ISSUE-0220-history-cold-open.md)
- [ISSUE-0221 会审发言更新与轮询可能打断手动翻阅](issues/ISSUE-0221-room-history-consistency.md)
- [ISSUE-0222 B 批次实体手机操作与后台恢复待补验](issues/ISSUE-0222-workbench-b-physical-phone.md)
- [ISSUE-0223 旧轮阅读与当前重试](issues/ISSUE-0223-history-action-context.md)
- [ISSUE-0224 回收检查无任务的已登记项目](issues/ISSUE-0224-workspace-registered-project.md)
- [ISSUE-0225 回收预览与工件收据的并发核对](issues/ISSUE-0225-workspace-artifact-reclaim-race.md)
- [ISSUE-0226 刷新差异后重新选中批注行](issues/ISSUE-0226-review-reselect-after-refresh.md)
- [ISSUE-0227 关闭工作台时排空交接中的请求](issues/ISSUE-0227-gateway-shutdown-inflight.md)
- [ISSUE-0228 交接验收按实际开始与收据等待](issues/ISSUE-0228-handoff-fixture-waits.md)
- [ISSUE-0229 刷新副本清单与项目弹框就绪](issues/ISSUE-0229-edge-workbench-settle.md)

### 2026-12-03 定时与文件自动化问题单

- [ISSUE-0230 文件变化已入账后丢失回执会误停规则](issues/ISSUE-0230-file-trigger-lost-receipt.md)
- [ISSUE-0231 重启调度器会缩短两条休眠补跑之间的间隔](issues/ISSUE-0231-catchup-stagger-restart.md)
- [ISSUE-0232 已结束的任务回查占满新规则名额](issues/ISSUE-0232-automation-reminder-capacity.md)
- [ISSUE-0233 已处理的同一摘要仍被回执报告为待审](issues/ISSUE-0233-automation-digest-duplicate-receipt.md)
- [ISSUE-0234 自动化写入审批超过两小时仍可处理](issues/ISSUE-0234-automation-approval-expiry.md)
- [ISSUE-0235 归档确认可能作用于另一标签刚修改的规则版本](issues/ISSUE-0235-automation-archive-version.md)
- [ISSUE-0236 增加自动化入口后底部导航超出 320 像素屏宽](issues/ISSUE-0236-automation-phone-navigation-width.md)
- [ISSUE-0237 旧待审批运行移出账本首页后无法从通知定位](issues/ISSUE-0237-automation-older-pending-receipt.md)
- [ISSUE-0238 任务内的一次性只读回查可被改造成写动作](issues/ISSUE-0238-automation-readonly-reminder.md)
- [ISSUE-0239 关闭工作台时网页文件试跑仍可能向已关的数据库写回执](issues/ISSUE-0239-automation-http-shutdown.md)
- [ISSUE-0240 每日复盘的建议落入讨论室后无法在该任务审阅](issues/ISSUE-0240-automation-room-memory-review.md)
- [ISSUE-0241 移除零任务项目会一并清空未预览的自动化账本](issues/ISSUE-0241-project-removal-ledger.md)
- [ISSUE-0242 跨午夜补跑的每日复盘选中了次日任务](issues/ISSUE-0242-automation-digest-catchup-day.md)
- [ISSUE-0243 历史迁移样本保留了新建的自动化表](issues/ISSUE-0243-automation-schema-fixtures.md)
- [ISSUE-0244 实际 Windows 电源策略下的长期休眠补验](issues/ISSUE-0244-automation-hardware-resume.md)
- [ISSUE-0245 额度与手机停止夹具以短轮询误判任务状态](issues/ISSUE-0245-offline-approval-fixture-timing.md)
- [ISSUE-0246 退出时等待文件已阅查询](issues/ISSUE-0246-http-read-shutdown.md)
- [ISSUE-0247 验收脚本退出后释放临时 Edge](issues/ISSUE-0247-edge-acceptance-process-leak.md)

### 2026-12-07 岗位请示与原任务续办问题单

- [ISSUE-0248 排队与收尾凭据](issues/ISSUE-0248-room-attempt-settlement.md)
- [ISSUE-0249 排队岗位改权会关闭兄弟岗位的请示](issues/ISSUE-0249-room-queued-sibling.md)
- [ISSUE-0250 已收尾的续办会因读取材料失败而重新使用旧尝试](issues/ISSUE-0250-room-settled-retry.md)
- [ISSUE-0251 重启恢复首条拆单时遗漏后台额度](issues/ISSUE-0251-room-restored-budget.md)
- [ISSUE-0252 删除已交付岗位会阻断其他岗位续办](issues/ISSUE-0252-room-deleted-sibling.md)
- [ISSUE-0253 共享答复可能包含只在子任务出现的私有值](issues/ISSUE-0253-room-answer-redaction.md)
- [ISSUE-0254 回包丢失后读取旧回执依赖历史材料](issues/ISSUE-0254-room-lost-answer-receipt.md)
- [ISSUE-0255 选版与续办提交顺序](issues/ISSUE-0255-room-version-selection-in-flight.md)
- [ISSUE-0256 依据更新后保留原结论](issues/ISSUE-0256-room-review-original-conclusion.md)
- [ISSUE-0257 回收来源副本后的历史结论](issues/ISSUE-0257-room-recycled-evidence.md)
- [ISSUE-0258 同岗同文案的不同交付被整批拒绝](issues/ISSUE-0258-room-named-job-identity.md)
- [ISSUE-0259 实收摘录与适配器收到的文本不一致](issues/ISSUE-0259-room-received-text.md)
- [ISSUE-0260 多级结论的预览和派发遗漏间接来源](issues/ISSUE-0260-room-transitive-sources.md)
- [ISSUE-0261 重连复核完成前重新显示了旧材料](issues/ISSUE-0261-room-delivery-reconnect.md)
- [ISSUE-0262 普通代码的除法和说明文字被误判为不可交付](issues/ISSUE-0262-room-diff-evidence.md)
- [ISSUE-0263 等待选版的 QA 在任务列表显示失败](issues/ISSUE-0263-room-blocked-task-status.md)
- [ISSUE-0266 验签失败占用钩子次数，重启清空限流窗口](issues/ISSUE-0266-webhook-authenticated-window.md)
- [ISSUE-0267 旧回执与越限拒收依赖无关凭据解密](issues/ISSUE-0267-webhook-replay-budget-redaction.md)
- [ISSUE-0268 投递历史可能把凭据作为外部 ID 显示](issues/ISSUE-0268-webhook-display-id.md)
- [ISSUE-0269 乱序构建进度覆盖终态](issues/ISSUE-0269-webhook-late-build-progress.md)
- [ISSUE-0270 过期的阅读请求被报告为成功](issues/ISSUE-0270-brief-version-read.md)
- [ISSUE-0271 已打开的设备无法识别另一设备新增的项目](issues/ISSUE-0271-brief-project-name.md)
