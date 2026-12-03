# ISSUE-0247 Windows 上验收脚本退出后临时 Edge 仍在运行

| 项目 | 记录 |
|---|---|
| 状态 | fixed |
| 类型 | 验收夹具 |
| 严重程度 | 中 |
| 发现于 | [第 2.7 步 C 批次复审](../acceptance/step-2.7.md) |
| 开启 | 2026-12-03 |
| 关闭 | 2026-12-03 |

## 现象

在 Windows 离线验收中，脚本已经返回，仍能找到使用本次专用配置目录的无头 Edge。连续执行自动化、工作台 B、长会话、讨论室及 Orca 五套浏览器验收后，残留实例会占用内存及进程资源，干扰后续门禁与同机工作。

## 复现步骤

1. 在系统临时目录新建独立的浏览器配置，用五套验收共用的参数启动无头 Edge，等该配置写入调试端口。
2. 只对 Node 启动时持有的子进程调用 `kill()`，让 Node 完成退出。
3. 在外部进程中，按该配置完整的 `--user-data-dir` 参数核对仍在运行的同名浏览器进程。

## 根因

Windows Edge 可由启动器转交给实际浏览器。启动器的退出码已经是 0，此时再次调用 `kill()` 无法结束实际实例。B 批基线 `73e8fd3` 的 `scripts/dev/verify-workbench-b.mts:175`、`scripts/dev/verify-history-b.mts:135` 及 `scripts/dev/verify-orca.mts:560` 均直接终止启动器。讨论室脚本虽在成功路径向标签连接发送关闭命令，发生异常仍只对启动器收尾。C 批自动化脚本初稿也沿用了该处理。

## 处理方式

五套脚本在 `finally` 中共用浏览器关闭流程。根据本次临时配置的端口与随机浏览器标识，向对应浏览器级 WebSocket 发送 `Browser.close`。Windows 等待进程自行退出；兜底操作仅作用于位于系统临时目录、名称与完整配置参数均匹配的进程，并在终止前再次核对进程创建时间。Gateway 关闭由独立的 `finally` 保证。见[浏览器级关闭](../../scripts/dev/edge-test-exit.mts#L56)和[Windows 进程核验](../../scripts/dev/edge-test-exit.ps1#L37)。

## 验证

- 修前复现时，启动器退出码为 0。旧收尾返回后，专用配置仍有 15 个 Edge 进程；稍后复核仍有 8 个。完成修前对照后已关闭该复现配置，外部计数为 0。
- 修后执行 `node node_modules/tsx/dist/cli.mjs scripts/dev/verify-edge-exit.mts`。每种情形使用单独临时配置，子脚本先断言确实存在对应进程。正常结束和故意触发断言失败后，父脚本等子脚本退出再分别独立查询，实测余数均为 0。重复执行结果一致。见[退出后核验](../../scripts/dev/verify-edge-exit.mts#L27)。五套业务实操结果由[整批验收](../acceptance/step-2.7.md)记录。

## 时间线

- 2026-12-03 完成旧启动器对照、五套脚本的收尾修复和两种退出路径的 Windows 实测。
