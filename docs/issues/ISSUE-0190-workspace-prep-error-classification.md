# ISSUE-0190：非 Git 项目准备工作副本遇文件系统错误时报错过于笼统且无诊断日志

| 项 | 值 |
|---|---|
| 状态 | fixed |
| 类型 | bug |
| 严重程度 | 中 |
| 发现于 | 2026-11-27 手机真机验收（[ISSUE-0149](ISSUE-0149-lan-phone-acceptance.md)） |
| 开启 | 2026-11-29 |
| 关闭 | 2026-11-29 |

## 现象

手机真机验收时，在非 Git 项目 `AIC测试` 派发演示 Agent 任务失败，网页仅显示“工作副本准备失败，请检查项目文件夹和磁盘空间。”（实测 C/D 盘剩余空间均超过 460 GB），且 Gateway 日志中未记录底层文件系统错误码，难以定位是文件占用、路径过长、无权限还是网盘占位文件。

## 根因

`packages/gateway/src/tasks.ts` 的 `prepareNewWorkspace()` 仅区分 `WorkspaceError`、`GitError`、`AppError`，其余 Node 文件系统异常（`EBUSY`、`EPERM`、`EACCES`、`ENAMETOOLONG`、`ENOSPC`、`ENOENT`）全部落入同一句默认兜底提示，且未输出脱敏错误码日志。

## 修复

在 `packages/gateway/src/tasks.ts` 新增纯函数 `describeWorkspacePrepError()`，在不泄露本机路径的前提下按系统错误码分类输出明确的中文排查提示（文件被占用/无权限、路径过长、磁盘空间不足、文件不可用或网盘占位文件），同时记录不含路径的 `[workspace] 准备任务 <id> 副本失败（<code>）` 日志。

## 验证

- 新增 `packages/gateway/test/lan-phone-fixes.test.ts` 覆盖全部错误码映射与不泄露路径断言。
- 全仓 `npm run typecheck`、`npm test`（1,307 通过 / 5 跳过 / 0 失败）、`npm run build` 全部通过。

## 时间线

- 2026-11-27 手机真机验收第 3 步现场暴露。
- 2026-11-29 完成细分提示、脱敏日志与单测验证并关闭。
