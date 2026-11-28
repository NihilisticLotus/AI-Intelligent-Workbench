# ISSUE-0189：远程敏感操作被电脑拒绝或超时后手机端主文案误导且缺少当前视口提示

| 项 | 值 |
|---|---|
| 状态 | fixed |
| 类型 | bug |
| 严重程度 | 中 |
| 发现于 | 2026-11-27 手机真机验收（[ISSUE-0149](ISSUE-0149-lan-phone-acceptance.md)） |
| 开启 | 2026-11-29 |
| 关闭 | 2026-11-29 |

## 现象

在 Redmi K50 至尊版（Android 15 / Chrome）真机验收第 4 步时，手机在“项目设置 → 权限规则”点击“保存规则”，电脑正常弹出“确认远程操作”并由用户点击“拒绝”。随后手机端未在当前底部操作区弹出醒目提醒，划到页面最顶部也仅在淡色框内显示“请在电脑上确认”，没有显示“电脑上已拒绝这项操作”。

## 根因

1. `packages/gateway/src/lan/confirmation.ts` 的 `rejected()` 固定将 `message` 设为 `'请在电脑上确认'`，把真正的结果（`'电脑上已拒绝这项操作'` / `'两分钟内没有收到电脑确认'`）放进 `hint`；
2. `apps/web/src/pages/project-settings-page.tsx`（及 `ChangesPanel.tsx`、`workspace-actions.tsx`）捕获错误后仅取 `asApiError(e).message`，丢弃了 `hint`，且 `ProjectSettingsPage` 只把错误渲染在整页最顶部，未在“保存规则”操作区附近显示红色 `ErrorNotice`，也未触发顶部错误 `toast`。

## 修复

1. `packages/gateway/src/lan/confirmation.ts`：根据 `denied` / `expired` / `unavailable` 直接将 `message` 设为明确结果（`'电脑上已拒绝这项操作'` / `'两分钟内没有收到电脑确认'` / `'请在电脑上打开已连接的工作台后再试'`），并附可操作的 `hint`。
2. `apps/web/src/components/ui.tsx`：新增 `formatApiError(e)` 拼接 `message` 与 `hint`。
3. `apps/web/src/pages/project-settings-page.tsx`：使用 `<ErrorNotice />` 渲染红色错误框，在权限规则底部操作区上方就近展示保存错误并调用 `toastError(err)` 弹出顶部红色浮窗。
4. `apps/web/src/components/ChangesPanel.tsx` 与 `workspace-actions.tsx`：还原文件与工作区操作失败时同步保留 `formatApiError` 并弹出 `toastError`。

## 验证

- 更新 `packages/gateway/test/lan-access.test.ts` 并新增 `apps/web/src/lan-phone-fixes.test.tsx`。
- 全仓门禁通过：`npm run typecheck`（4/4）、`npm test`（1,307 通过 / 5 跳过 / 0 失败）、`npm run build` 通过。
- 隔离预览实例（端口 17899）以双标签真实 HTTP 409 冲突在 `390×844` 手机窄屏深浅双主题验证：无需上划即可在“保存规则”上方看到红色错误框，并在视口顶部看到红色浮窗，页面零横向溢出。

## 时间线

- 2026-11-27 手机真机验收第 4 步现场复现。
- 2026-11-29 完成前后端修复、回归单测与 `390×844` 双主题浏览器复核并关闭。
