# ISSUE-0228 离线交接夹具提前结束等待

| 项目 | 记录 |
|---|---|
| 状态 | fixed |
| 类型 | 验收未通过 |
| 严重程度 | 低 |
| 发现于 | [工作台 B 批次离线验收](../acceptance/workbench-b.md) |
| 开启 | 2026-12-03 |
| 关闭 | 2026-12-03 |

## 现象与复现

冻结源码后运行 Gateway 全量离线测试，交接文件的 16 例中有 7 例失败。单独按原断言复跑 16 例，仍有 3 例失败。原生恢复、环境附件脱敏两例分别在 20.106 秒和 20.053 秒触发整例 20 秒上限。仅附件交接一例则在 WebSocket 收据等待 5 秒时返回「等待帧超时」。断言尚未读到接收方的附件、会话状态或脱敏结果。夹具提前结束使门禁无法判断交接是否交付。

## 根因与处理

- 等待和中断两例用于检查当前回合启动后的权限边界。原程序用 `expect.poll` 默认的一秒观察离线 Agent 是否已经进入回合。现在由真实的 Adapter 回调发出已进入信号，测试收到信号才发起交接，仍分别验证正常结束与取消。见 `packages/gateway/test/handoff-execution.test.ts:143`。
- 三处带明确接收方的 WebSocket 消息原先采用通用测试客户端的五秒等待。网页实际给指定目标的交接 180 秒，普通网页收据默认 15 秒。离线夹具选用 15 秒，并匹配本次请求编号，收到应答即继续。见 `apps/web/src/state/app.ts:498`、`apps/web/src/api/ws.ts:98` 和 `packages/gateway/test/handoff-execution.test.ts:15`。
- 真实 Windows 工作副本快照、工件写入、附件处理、失败恢复和切回在同一用例内依次完成。对涉及多步文件操作的五个用例采用同仓交接预览和摘要测试已有的 60 秒整例预算。当前回合仍需满足原有的权限、会话状态、文档内容及脱敏断言。见 `packages/gateway/test/handoff-preview.test.ts:118`、`packages/gateway/test/handoff-summary.test.ts:144` 和 `packages/gateway/test/handoff-execution.test.ts:13`。

## 时间线

- 2026-12-03 定向复现 3 项夹具超时。原生恢复和环境附件测试报告整例超时，附件交接报告等待帧超时。收尾期的数据库访问另见 [ISSUE-0227](ISSUE-0227-gateway-shutdown-inflight.md)。
- 2026-12-03 调整夹具后，在临时项目用离线 Agent 顺序运行整组 16 例，全部通过，耗时 109.56 秒。此前独立复现失败的原生恢复、仅附件交接、环境附件脱敏三例分别在 10.773、4.576、16.213 秒完成。Gateway 类型检查通过。
