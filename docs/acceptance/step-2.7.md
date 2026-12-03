# 第 2.7 步验收 · 定时、文件触发与白名单动作

| 项目 | 记录 |
|---|---|
| 日期 | 2026-12-03 |
| 提交范围 | `73e8fd3..b9d6969`。调度与账本 `32b67c5`，离线审批夹具 `06f4166`，Edge 退出回归 `e8ce714`，网页操作与批次验收 `b9d6969`。 |
| 环境 | Windows、Node 24、内置 SQLite、临时项目、内存凭据保管库与离线演示岗位 |

## 调度与账本

- 规则支持单次、固定间隔、每天、工作日、每周和每月，按所选时区或时间锚点预览。月末、闰年、夏令时跳过和回拨均有专项用例。
- 休眠后筛选过去 12 小时内最近一次应跑时刻，其余合并记一次跳过。多规则隔 15 秒补跑，重新打开工作台仍沿用已调度时刻。手动、文件与定时各取其发生编号。
- 项目相对目录内的普通文件按元数据跟踪，连续保存合并一次；开启前记录基线。文件游标和触发结果同时提交。无法继续观察时，暂停该规则并在记录中解释原因。
- 固定只读动作核对项目与任务的进展；生成复盘建议须由电脑逐次批准，目标、绑定版本、当日数据范围和权限均在 Gateway 核对。两小时内未处理的审批失效。遇到全局额度上限按已有后台与手动策略记账。

单独导出调度与账本提交，在仓库外离线安装锁定依赖，四工作区类型检查和生产构建通过，四个专项文件共 30 项测试通过。

## 网页操作与实测

| 操作 | 验收观察 |
|---|---|
| 安排巡检 | 在「自动化」选择项目，新建「固定间隔」规则，在窗内预览接下来的三个时间。以 1 分钟间隔先试跑、启用、手动运行，再等真实系统时间到点，账本分别出现试跑、手动和定时三笔。暂停后停止调度。[设置预览](assets/step-2.7/schedule-form.png) · [定时账本](assets/step-2.7/schedule-ledger.png) |
| 监听配表 | 用网页目录选择器选中「策划配表」，试跑后启用；100 毫秒间隔连续 3 次保存同一张 CSV，实际只受理 1 笔文件触发，显示变化数量和巡检结果。[文件变动回执](assets/step-2.7/file-receipt.png) |
| 处理写动作 | 新建「每日复盘与记忆整理」，试跑时建议数为 0。正式运行先由电脑拒绝，再次运行时批准。即使又产生 101 笔试跑，仍可从侧栏「等你处理」直接到达那笔审批。批准后检查数据库，待审建议恰为 1，正式记忆仍为 0。[待审动作](assets/step-2.7/pending-action.png) · [决定回执](assets/step-2.7/approval-receipt.png) |
| 审阅复盘 | 账本里的「打开任务」进入当天实际关联的讨论室，展开建议能看到正文及「追加到项目记忆」「忽略建议」两个入口。本次从网页忽略建议。[讨论室中的复盘内容](assets/step-2.7/room-proposal.png) |
| 稍后回查 | 在任务内安排 30 分钟后的只读回查，网页出现倒计时。点击取消后读取规则，启用的回查为 0。固定回查模板仅能取消或归档。[任务回查](assets/step-2.7/task-reminder.png) |
| 配对端 | 使用独立 Edge 配置访问测试局域网地址，以电脑核准完成配对。390px 能选规则、看回执，写入控件不出现；320px 下底栏各个入口可见且触控宽度至少 44px。[项目概览](assets/step-2.7/paired-overview.png) · [手机账本](assets/step-2.7/paired-ledger.png) |
| 归档与项目移除 | 归档框打开后从另一操作修改规则，原确认禁用。重新核对才能归档，旧账本仍可查。移除另一个零任务临时项目时先展示范围；预览后新增一笔回执，旧确认收到 409，两笔记录都保留。重新预览后返回 200，磁盘上的样例文件保留。[影响范围](assets/step-2.7/removal-scope.png) |

运行账本按规则分页。实时通知只含规则与运行标识，展示决定前重新向 Gateway 核对记录。暂停、归档和修改都会使之前的待批写动作失效。手机可阅读每一笔记录；规则管理、指定文件夹、试跑、手动运行与批准写动作均在电脑网页完成。

## 自行复审

| 程度 | 触发条件、用户影响与证明 |
|---|---|
| 高 | 移除零任务项目可能无提示地删除运行账本。旧版未提供预览仍返回 200，修复后拒绝旧范围并保留数据，电脑端可核对新的记录数后重新确认。[ISSUE-0241](../issues/ISSUE-0241-project-removal-ledger.md) |
| 中 | 文件结果已入账、随后丢失回执时规则会被误停；跨重启的两个补跑会挤在一起。已核对持续监控、同一结果唯一及第 14,999 / 15,000 毫秒的边界。[ISSUE-0230](../issues/ISSUE-0230-file-trigger-lost-receipt.md) · [ISSUE-0231](../issues/ISSUE-0231-catchup-stagger-restart.md) |
| 中 | 已结束回查占满名额；重复摘要曾被误报为新建议；旧待批窗口长于两小时。相同数据库样本在修复前分别给出错误结果，修复后可继续建规则、区分既有建议并使过期审批失效。[ISSUE-0232](../issues/ISSUE-0232-automation-reminder-capacity.md) · [ISSUE-0233](../issues/ISSUE-0233-automation-digest-duplicate-receipt.md) · [ISSUE-0234](../issues/ISSUE-0234-automation-approval-expiry.md) |
| 中 | 另一页改版后归档框可能提交新版本；较早的待办移出账本首屏后无法定位。已验证确认绑定原版本，待办按项目、规则与唯一运行编号直达。[ISSUE-0235](../issues/ISSUE-0235-automation-archive-version.md) · [ISSUE-0237](../issues/ISSUE-0237-automation-older-pending-receipt.md) |
| 中 | 一次性回查可被改写成写动作；网页文件试跑可能在关库后才写入回执。现在模板固定为只读，关服会排空在途网页请求与后台扫描。[ISSUE-0238](../issues/ISSUE-0238-automation-readonly-reminder.md) · [ISSUE-0239](../issues/ISSUE-0239-automation-http-shutdown.md) |
| 中 | 关联讨论室的复盘在任务页上缺少处理入口；跨午夜补跑可能选中次日的任务。已分别核对讨论室实操、原定时区自然日、夏令时与跳过日期。[ISSUE-0240](../issues/ISSUE-0240-automation-room-memory-review.md) · [ISSUE-0242](../issues/ISSUE-0242-automation-digest-catchup-day.md) |
| 中 | Edge 完成 B 批次页面操作后退出，尚在读取的文件已阅请求可能访问已关闭的 SQLite。用真实 GET 延迟磁盘读取，修复前先关库再读取；修复后先返回已阅结果，再关库。[ISSUE-0246](../issues/ISSUE-0246-http-read-shutdown.md) |
| 中 | Windows 已结束启动器时，旧脚本仍遗留 15 个测试浏览器进程，稍后复查仍有 8 个。五套脚本改为关闭各自的临时配置。正常结束与故意触发断言失败后，独立父进程核对两次残留均为 0。[ISSUE-0247](../issues/ISSUE-0247-edge-acceptance-process-leak.md) |
| 低 | 额度与局域网停止夹具过早判定失败。两者改为等待真实回合送达及对应任务的暂停事件，保留原有产品时限与拒绝断言。见 [ISSUE-0245](../issues/ISSUE-0245-offline-approval-fixture-timing.md)。 |
| 低 | 320px 底栏由 336px 收回屏内。v31 / v35 旧测试样本移除 v37 表后可重新验证真实迁移，另由基线代码创建 v36 临时库验证保留原任务与草稿。[ISSUE-0236](../issues/ISSUE-0236-automation-phone-navigation-width.md) · [ISSUE-0243](../issues/ISSUE-0243-automation-schema-fixtures.md) |

## 离线回归与 Edge

| 门禁 | 实测 |
|---|---|
| `npm run typecheck` | 适配器、Gateway、协议、网页四个工作区通过。 |
| `npm test` | 152 个测试文件、1,521 项离线测试通过。适配器 121、Gateway 1,074、协议 82、网页 244。另有 1 个文件中的 5 项真实 Agent 冒烟按离线约束跳过。 |
| `npm run build` | 生产构建通过。主 JS 1,095.18 kB，gzip 330.03 kB，Vite 给出超过 500 kB 的体积提醒。 |
| `scripts/dev/verify-automations.mts` | `AUTOMATIONS_C_OK`，真实定时、文件去抖、双层审批、任务回查、归档、项目移除与配对端均通过。 |
| `verify-workbench-b.mts`、`verify-history-b.mts`、`verify-room.mts`、`verify-orca.mts` | 四套既有 Edge 验收通过。B 包含 480 条历史记录；长会话用 360 条消息、20 轮会审核对分段；讨论室实测 106 个事件；Orca 实测 2 次演示审批。 |

冻结源码后还运行了 `scripts/dev/verify-edge-exit.mts`。它在子脚本退出后独立核对本次临时配置的 Windows 进程数，正常路径和断言失败路径均为 0。五套业务验收退出后，又按各自的临时配置核对 Windows 进程，五套均为 0。所有脚本输出均未再出现关库后的 REST 异常。

Edge 158.0.4370.45、Node 24.14.0 和 Git 2.49.0.windows.1。所有浏览器脚本通过 `node node_modules/tsx/dist/cli.mjs` 运行，使用一次性项目、独立浏览器配置、内存凭据和演示岗位。运行期间未读取真实模型凭据、使用付费额度或操作工作台实际数据目录。

## 现场补验

- C 通过可控时钟、SQLite 重启与真实 Windows 电源接口完成自动验证。实际电脑合盖长睡、插电与所在设备的电源计划仍待现场观察。[ISSUE-0244](../issues/ISSUE-0244-automation-hardware-resume.md)
- B 批次的手机跨项目返回、锁屏重连、实际 Wi-Fi 双端回收继续保留原状态。[B 批次三项真机补验](../issues/ISSUE-0222-workbench-b-physical-phone.md)
