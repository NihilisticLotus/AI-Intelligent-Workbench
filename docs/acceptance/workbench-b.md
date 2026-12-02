# 工作台 B 验收 · 副本回收、跨项目返回与长会话恢复

| 项目 | 记录 |
|---|---|
| 日期 | 2026-12-03 |
| 基线 | `749e6ee` |
| 实现提交 | `2680f57` 副本与跨项目返回，`58ab546` 关服与交接，`75eea5e` 长会话恢复与本批验收。 |
| 结论 | 三项功能通过离线回归与四套真实 Edge 验收。实体手机补验单独跟踪于 [ISSUE-0222](../issues/ISSUE-0222-workbench-b-physical-phone.md)。 |
| 环境 | Windows、Microsoft Edge 158.0.4370.45、Node 24.14.0、Git 2.49.0.windows.1；一次性 Git 项目、复制副本、Gateway 数据和浏览器身份；演示岗位、内存凭据保管库 |
| 计划 | [第二阶段 §9.2、§9.3](../plans/phase-2.md) |

## 制作人的操作

| 场景 | 页面操作与验收条件 |
|---|---|
| 返回原任务 | 在「任务列表 → 切换项目」选择另一个项目，先看到将打开的任务名。切回原项目后打开原任务、保留其草稿。同一设备的项目索引仅保存任务 ID；任务消失时回退到同项目最近任务，空项目可新建。 |
| 安全回收 | 从「查看工作副本」选择多份已交付副本，先读预览，再确认。预览后在一项副本新增笔记，执行时该项被保留，同批干净项正常回收。实际检查原项目、脏副本、另一份在用副本及回执。已回收任务的对话仍可读取。 |
| 配对设备 | 配对窄屏设备可查看预览。发起回收后等待电脑上的逐项审批。拒绝后能看到具体结果，副本仍在；允许后收到回执。 |
| 合并冲突 | 点冲突文件名，焦点进入该文件的副本差异。文件仍有双方各自的内容，进入查看时不修改原项目。 |
| 长任务 | 打开有 480 条样例消息及早期待批的任务，首屏能读最新消息，较早未决审批可直接定位。向前翻页保留当前行，返回或刷新后可继续阅读。 |
| 长讨论 | 默认打开最近几轮，按需阅读早期讨论和长轮。长轮更新时需核对所读版本；刷新期间的主动翻页按制作人的操作完成。 |

## 复审与回归

| 程度 | 问题与证据 | 验证 |
|---|---|---|
| 高 | [ISSUE-0219](../issues/ISSUE-0219-workspace-retention-data.md)。基线 `packages/gateway/src/workspaces.ts:1388` 到期直接移除副本。 | 在临时 `749e6ee` 加入同一回归，已交付工作树内写入忽略文件后模拟第八天，断言 `removed=[]` 失败。修复后通过，正文「还没有交付」和未回收登记均保留。 |
| 高 | [ISSUE-0224](../issues/ISSUE-0224-workspace-registered-project.md)。副本或其子目录被作为另一个项目登记，但该项目尚无任务。 | 用真实 HTTP 登记第二个项目，修复前预览误给回收凭据，修复后显示占用且不签发凭据，自动回收也保留该项目。 |
| 中 | [ISSUE-0220](../issues/ISSUE-0220-history-cold-open.md)。基线 `apps/web/src/state/app.ts:354` 首先从零追历史。 | 在同一任务对照两种接口，旧首批 500 条看不到末轮；新首屏直接展示最近完整回合。按固定水位往返遍历无重复，跨任务读取受限，中文与表情的长记录按字节分段可还原。 |
| 中 | [ISSUE-0221](../issues/ISSUE-0221-room-history-consistency.md)。正在发言时继续按旧偏移展开、轮询与慢速手动翻页竞争。 | 分段版本绑定及轮询并发回归见问题单。 |
| 中 | [ISSUE-0223](../issues/ISSUE-0223-history-action-context.md)。从旧行重开任务时重试可能拿到旧指令。 | 最新上下文与正在读的事件分别取数。定向回归断言当前任务说明。单轮超出首屏时，点击重试通过消息头定位原指令，再按序号分段取回。 |
| 中 | [ISSUE-0225](../issues/ISSUE-0225-workspace-artifact-reclaim-race.md)。工作台写好任务说明文件、尚未登记新摘要时打开回收预览，未改动的副本会被误报。 | 在同一份临时 Git 副本上控制两个操作的执行顺序，修复前实得「有 1 项改动」；交付凭据的另一用例在移走临时工件后仍实得不可用。两例修后均通过。预览等待工件写入与登记完成，Git 交付原始字节凭据只采集提交树。 |
| 中 | [ISSUE-0226](../issues/ISSUE-0226-review-reselect-after-refresh.md)。重新读取差异后，页面已提示旧批注行过期时，提交仍可能发出旧锚点。 | 旧版在 Edge 中没有禁用已失效的保存入口，新增断言失败。修复后，第一次未知变化由 Gateway 返回 409。草稿保留，失效期间按 Enter 不发请求，点新版第 2 行后成功保存，HTTP 状态序列为 409、201。见[过期行反馈](assets/workbench-b/review-anchor-conflict.png)。 |
| 中 | [ISSUE-0227](../issues/ISSUE-0227-gateway-shutdown-inflight.md)。关服务时，交接预检或已收到回执的回合还要访问 SQLite。 | 旧实现实得「关闭数据库 → 交接前置读取」。修复后 3 个定向用例通过。普通断开后任务继续；正常退出排空在途操作；超出强制期限时先结束进程树，宿主继续运行时保留数据库与实例锁到收尾完成。 |
| 低，验收夹具 | [ISSUE-0228](../issues/ISSUE-0228-handoff-fixture-waits.md)。原夹具用固定的 1 秒等启动、5 秒等交接收据，部分多阶段会话共用 20 秒。 | 全仓首轮暴露 7 项等待失败，独立诊断仍有 3 项超时。改为等待真实运行事件；指定的交接收据在 15 秒内等同一编号，多阶段用例按 60 秒整例预算保留原断言。修复后 16/16，通过权限、附件与打码检查。 |
| 中 | [ISSUE-0229](../issues/ISSUE-0229-edge-workbench-settle.md)。拒绝回收后刷新项目清单，旧副本可能短暂可选，点击预览得不到结果。 | 在真实 Edge 中暂停新清单响应。旧组件重新挂载了 4 个旧复选框，新实现连续两次均为 0；刷新期间无法预览，清单到达后正常。两次实操都验证确认请求恰好一次遭拒、一次获准。见[手机等待清单](assets/workbench-b/reclaim-list-loading.png)。 |

实现位置可从[副本与项目占用核验](../../packages/gateway/src/workspaces.ts#L1406)、[回收预览锁](../../packages/gateway/src/workspaces.ts#L1529)、[中断恢复](../../packages/gateway/src/workspaces.ts#L1594)、[跨项目书签](../../apps/web/src/lib/project-return.ts#L15)、[历史分页](../../packages/gateway/src/task-history.ts#L27)、[长轮版本校验](../../packages/gateway/src/room-history.ts#L73)、[重试原指令](../../apps/web/src/state/app.ts#L470)与[批注保存资格](../../apps/web/src/components/ChangesPanel.tsx#L183)核对。

## 保护范围

工作树须有可核验的交付提交、原始文件字节凭据及登记，复制副本须有影子快照和交付清单。逐项短期预览属于发起设备。Gateway 比对忽略文件、未跟踪文件、已跟踪改动、暂存内容及实际占用。核验预算为 20,000 项、512 MiB，超过预算、链接和缺少凭据的旧副本会被保留。回收后原项目与任务记录保留，以这份副本撤销交付的入口结束。回收中断后仅清理已核验的空目录，新出现的内容仍得到保护。Windows 文件或目录带 NTFS 备用数据流时会阻止删除。手动丢弃未交付任务沿用原来的单独确认流程。

## Edge 操作证据

两份 Edge 设备会话分别使用电脑和局域网配对入口。桌面在「声音制作」留下草稿，切回「关卡制作」打开原任务，再返回时草稿仍在。已合并副本预览后新增笔记，该副本被保留，同批干净副本被回收。制作人可重开已回收任务阅读交付记录。手机分别走了一次电脑拒绝和重新发起后允许。截图见[项目切换](assets/workbench-b/switch-project.png)、[回收预览](assets/workbench-b/preview-desktop.png)、[逐项回执](assets/workbench-b/reclaim-results.png)、[手机拒绝反馈](assets/workbench-b/reclaim-phone.png)和[冲突文件定位](assets/workbench-b/conflict-file.png)。

长任务专项写入 360 条消息，首屏展示最新 96 条。向前翻页、切任务再返回及刷新后，原阅读行的相对偏移保持在 12.6875 CSS 像素。20 轮会审首屏 8 轮，手动加载延迟 4.8 秒后仍展开为 16 轮。岗位发言修订时，旧分段返回 409，重新展开可见新内容。断线期间的演示审批在 Gateway 到期，重连核对后显示已过期。另一任务跨过 130 条过程事件，点击当前错误的重试后，Gateway 中原指令共出现两次。截图见[早期待批](assets/workbench-b/early-approval.png)、[恢复原行](assets/workbench-b/history-b-reading.png)和[窄屏长会审](assets/workbench-b/history-b-room-mobile.png)。

## 离线门禁与浏览器

| 命令 | 冻结后实测 |
|---|---|
| `npm run typecheck` | adapters、Gateway、protocol、Web 四个工作区通过。 |
| `npm test` | 1,475 项通过，0 项失败。适配器 121、Gateway 1,037、协议 82、网页 235。5 项需启用真实 Agent 的冒烟用例按离线约束跳过。Gateway 用时 1,316.66 秒。 |
| `npm run build` | TypeScript 与 Vite 生产构建通过。Vite 提示主 JS 包超过 500 kB，产物 1,064.22 kB，gzip 320.54 kB。 |
| `node node_modules/tsx/dist/cli.mjs scripts/dev/verify-workbench-b.mts` | `WORKBENCH_B_OK`。综合场景 480 条历史记录，检查磁盘与网页回执。 |
| `node node_modules/tsx/dist/cli.mjs scripts/dev/verify-history-b.mts` | `HISTORY_B_OK`。360 条、20 轮、前翻后的原阅读行、审批过期和长回合重试均实测。 |
| `node node_modules/tsx/dist/cli.mjs scripts/dev/verify-room.mts` | 通过。106 个讨论室事件，实操岗位发言、会审、侧聊草稿与手机窄屏。 |
| `node node_modules/tsx/dist/cli.mjs scripts/dev/verify-orca.mts` | `ORCA_BROWSER_OK`。2 次离线审批，旧行批注拦截、重选、保存和配对端审阅均通过。 |

提交检查清理了浏览器测试辅助文件末尾的一个空行。核对该文件的 TypeScript 编译输出一致后，复跑使用它的两套 B 专项 Edge 脚本，均通过。工作区测试与生产构建的输入保持相同。

单独导出仅含副本回收和项目切换的提交内容，在仓库外离线安装锁定依赖。该版本独立通过四工作区类型检查、生产构建与项目书签的两项回归。

## 真机补验

实体手机的触摸滚动、锁屏挂起、真实 Wi-Fi 下的审批更新与恢复待现场确认。使用同一局域网的手机和电脑，网页步骤见 [ISSUE-0222](../issues/ISSUE-0222-workbench-b-physical-phone.md)。此前 1.7 的手机配对和 Windows 防火墙验收仍可在[原记录](step-1.7.md)追溯。
