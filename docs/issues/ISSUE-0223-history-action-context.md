# ISSUE-0223 恢复旧阅读位置时重试操作误取旧轮上下文

| 项目 | 记录 |
|---|---|
| 状态 | fixed |
| 类型 | bug |
| 严重程度 | 中 |
| 发现于 | [工作台 B 自审](../acceptance/workbench-b.md) |
| 开启及关闭 | 2026-12-03 |

## 复现与影响

先后发出两轮不同的任务说明，让早期轮出现错误。刷新回到早期阅读位置，此时制作人应当能阅读旧错误。若输入区重试也用这一页推导最近命令，可能把旧任务说明再次送给岗位，把旧轮的错误当作当前故障。

## 根因与处理

首次实现复用了当前阅读页作为操作上下文。现在恢复旧行时同时读取有限的最新一页，以 `latestStart` 区分当前操作可用的事件。任务页、看板与重试按钮取当前上下文。对于单轮超过首屏预算、最近一条用户发言不在缓存的情况，点击重试后通过 `GET /api/v1/tasks/:id/history/latest-user` 只定位本任务最后一条用户消息，再用分段接口按序号还原正文。重复点击共用请求。历史错误的序号须匹配当前阻断错误才能提供重试。旧页仍可阅读。实现位于 `apps/web/src/state/app.ts` 的 `loadHistory` 与 `apps/web/src/components/TaskView.tsx` 的 `currentLog`。

## 验证与时间线

- 2026-12-03 `packages/gateway/test/task-history.test.ts` 在用户指令后写入超过 96 条事件。定位接口加入前返回 404，加入后返回正确的消息头，可还原原指令且不能读取另一任务。实现位于 `packages/gateway/src/task-history.ts:15`。
- 2026-12-03 `apps/web/src/api/pagination.test.ts` 的「从旧行恢复时执行操作只看最新页」分别构造旧轮和当前任务说明，断言恢复定位时重试取到「当前操作」。见[本批验收](../acceptance/workbench-b.md)。
- 2026-12-03 修复与回归已提交于 `75eea5e`。
