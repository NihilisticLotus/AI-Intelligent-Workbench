# ISSUE-0193 并行拆单去重超限抢杀、请示丢结论、讨论室串稿与侧聊切任务失态

| 项目 | 记录 |
|---|---|
| 类型 | 功能与数据一致性 |
| 状态 | fixed |
| 开启日期 | 2026-11-30 |
| 关闭日期 | 2026-11-30 |
| 发现版本 | `8b8b25c` |

## 现象与复现

1. **并行拆单含重复项或超过六次上限时抢先中止首个合法子任务**（`packages/gateway/src/rooms.ts:144-147, 172-177`）：
   - 主理人返回 `parallel: true` 且含 3 条重复请求或 7 条并行拆单时，`.map()` 同步遍历到重复项或第 7 项立即抛错并触发 `this.stop('paused', ...)`，把尚未完成创建/发言的首个（或前 6 个）合法子任务一起中止，最终产出 0 条子任务与 0 条发言，与串行模式语义不一致。
2. **子岗位同时返回 `summary` 与 `question` 时丢弃分析正文**（`packages/gateway/src/rooms.ts:123`）：
   - 按系统提示同时填写分析结论 `summary` 与请示 `question` 时，`reply.question ?? reply.summary ?? ''` 直接丢弃 `summary`，制作人看不到该岗位已完成的分析依据。
3. **讨论室切换串稿与目标岗位串室**（`apps/web/src/components/TaskView.tsx:73`、`room-view.tsx:72`、`Composer.tsx:90-91`）：
   - `<RoomView>` 与其内部 `<Composer>` 未绑定 `key={task.id}`，在两个讨论室之间切换时，`Composer` 的 `saveDraft` effect 在 `draftReady` 尚未重置的同一提交周期把前一个讨论室的未发草稿覆盖写入后一个讨论室；同时残留前一个讨论室的 `target`（点名成员 ID）导致报错。
4. **侧聊回答期间切换任务或后台报错丢失状态**（`apps/web/src/components/side-chat.tsx:10-47`、`Composer.tsx:98-107`）：
   - 侧聊的在途状态与草稿仅存在组件局部 `useState` 中，回答期间切换到其他任务再切回会丢失「正在回答…」状态并触发 `409`；抽屉收起期间请求失败会卸载抽屉并静默吞掉报错与原问题；主任务交接发送中（`handoffSending`）未拦截采纳，且采纳后仅走 800ms 防抖保存未立即落盘。
5. **讨论室主任务空闲时允许绕过讨论室直接走 `prompt`，以及 `clipBytes` / `material()` 极端预算边界**（`packages/gateway/src/tasks.ts:1360`、`handoff/budget.ts:24`、`rooms.ts:189`）：
   - 讨论室根任务空闲时可被直接调用 `prompt` 写入讨论室不可见的游离消息；`clipBytes` 对小于截断标记长度的预算会超出上限，`material()` 缺少 `budget > 0` 终止保护。

## 根因与修复

- `packages/gateway/src/rooms.ts`：`dispatch` 在并行模式先按与串行一致的规则对批次去重并截齐至剩余 6 次额度，待本批合法子任务并行完成后再按序结算重复无进展与六次上限暂停；`speak` 同时保留 `summary` 与 `question`；`material` 增加 `budget > 0` 与保底截断保护。
- `packages/gateway/src/handoff/budget.ts`：`clipBytes` 对 `maxBytes <= 0` 或小于截断标记字节数的输入安全按 UTF-8 字符边界切片，确保不超预算。
- `packages/gateway/src/tasks.ts`：非 `roomTurn` 禁止直接对讨论室根任务（`rooms.task_id`）调用 `prompt`；仍保留讨论室空闲时对子任务发送后续修订指令的能力。
- `apps/web/src/components/TaskView.tsx`、`room-view.tsx`、`Composer.tsx`：为 `<RoomView>` 和 `<Composer>` 补齐 `key`，`saveDraft` effect 增加 `ready.current` 防线；`aic-adopt-side` 增加 `handoffSending` 拦截并在采纳后立即 `flushNow(task.id)` 落盘。
- `apps/web/src/components/side-chat.tsx`：将按 `taskId` 隔离的在途状态、草稿与报错提升到模块级 `createStore`，切换任务不串态、切回可续等并自动刷新、后台报错不丢失。

## 验证与时间线

- 2026-11-30 在 `8b8b25c` 原码上运行新增的 `packages/gateway/test/rooms-review-regression.test.ts`（6 项），5 项失败（并行去重 0 子任务、并行 7 项 0 子任务、丢 summary、根任务绕过 prompt、`clipBytes` 超预算），1 项（并发为 1 排队+执行取消）通过。
- 2026-11-30 修复后同一份 6 项回归测试 + 原有 18 项 `rooms.test.ts`（共 24 项）与新增 `apps/web/src/room-sidechat-review.test.tsx` 全部通过。
