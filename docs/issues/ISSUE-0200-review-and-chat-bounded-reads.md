# ISSUE-0200：多文件评审和长侧聊重复读取历史

| 项 | 值 |
|---|---|
| 状态 | fixed |
| 类型 | bug |
| 严重程度 | 低 |
| 发现于 | [工作台复审](../acceptance/workbench-review-2026-12-01.md)，基线 `48af28a` |
| 开启 / 关闭 | 2026-12-01 |

## 现象与影响

每文件重建比较树、重复解析补丁，侧聊组装最近六条前读取了全部历史；长任务放大等待与内存开销。

## 复现步骤

在多个文件上保留多条意见后刷新，在含较长历史的侧聊继续追问。

## 根因

基线位置为 packages/gateway/src/diff-comments.ts:161；packages/gateway/src/workspaces.ts:635；packages/gateway/src/side-chat.ts:29。此处违背“工作量随本次需要的资料增长”原则。

## 处理方式

一次评审共享比较树，按去重后的路径计算指纹；侧聊续问使用按行倒序 LIMIT 6 后恢复时间顺序，显式历史读取保留完整。

## 验证

diff-comments.test.ts:298 检查一次比较树和同前缀长行；rooms.test.ts:271 检查实际 SQL 的有界读取。未采集用户项目吞吐基准。

## 时间线

- 2026-12-01 在全仓审查中登记，使用离线夹具与源码核对触发条件，并完成修正。
- 2026-12-01 修复并关闭，提交 [`325b756`](https://github.com/NihilisticLotus/AI-Intelligent-Workbench/commit/325b756e7255b354660aa57390f4c9bbd1700117)。
