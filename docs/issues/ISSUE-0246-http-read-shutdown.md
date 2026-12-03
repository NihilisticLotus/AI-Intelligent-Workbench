# ISSUE-0246 工作台退出时，已受理的文件已阅查询可能读取已关闭的数据库

| 项目 | 记录 |
|---|---|
| 状态 | fixed |
| 类型 | bug |
| 严重程度 | 中 |
| 发现于 | [第 2.7 步验收中的 B 批次 Edge 回归](../acceptance/step-2.7.md) |
| 开启 | 2026-12-03 |
| 关闭 | 2026-12-03 |

## 现象

B 批次 Edge 操作已通过。退出临时工作台时，尚未结束的文件已阅查询在 `packages/gateway/src/workspaces.ts:873` 读到已关闭的 SQLite，出现 `database is not open`。

## 复现步骤

1. 在临时 Gateway 建立已配对设备和离线演示任务，向该任务发送实际的 `GET /api/v1/tasks/:id/changes/reviews`。
2. 让请求进入 `listFileReviews`，暂缓已阅清单的读取。发起带强制截止时间的关闭，让宿主在截止后继续存活。
3. 放行同一个请求，比较实际读库与释放存储的顺序。验证使用真实 SQLite，未替换查询结果。

## 影响

制作人退出时已受理的页面只读请求可能失去结果。服务端会在操作日志中记录内部异常。此处发现的是读取失败，没有观察到已阅内容被改写。

## 根因

[ISSUE-0239](ISSUE-0239-automation-http-shutdown.md) 给自动化试跑、规则、文件夹和回查路由登记了在途请求。文件已阅属于既有任务 REST 路由，`packages/gateway/src/http/tasks.ts:91` 调用 `packages/gateway/src/tasks.ts:357` 时没有进入该登记范围。关机流程因此可能先释放存储。

## 处理方式

所有已进入处理层的 `/api/v1/*` REST 请求共用在途登记。超过关闭期限时，宿主可按原时限返回，而存储等待已受理的请求收尾后再释放。见 `packages/gateway/src/http/app.ts:118`、`packages/gateway/src/server.ts:419` 和 `packages/gateway/src/server.ts:448`。

## 验证

在仓库外的临时副本只还原原四类路由的登记范围，运行相同的 `packages/gateway/test/automation-shutdown.test.ts:40` 回归。修复前顺序为「关库、读取已阅」，实际 SQLite 查询报错，堆栈命中 `workspaces.ts:873`。修复后顺序为「读取已阅、关库」，真实查询返回空清单 `{items:[]}`。同文件的自动化试跑退出和 B 批次文件已阅退出两项回归均通过。

## 时间线

- 2026-12-03 从 Edge 收尾时的实际异常建立确定性回归，核实登记范围影响，扩展至整个 REST 处理层后复测通过。
- 2026-12-03 本批修复提交为 `b9d6969`。
