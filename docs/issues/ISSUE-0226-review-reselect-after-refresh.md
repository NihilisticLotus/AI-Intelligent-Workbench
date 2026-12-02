# ISSUE-0226 差异变化后旧行批注仍能重复提交

| 项目 | 记录 |
|---|---|
| 状态 | fixed |
| 类型 | bug |
| 严重程度 | 中 |
| 发现于 | [工作台 B 批次离线复审](../acceptance/workbench-b.md) |
| 开启及关闭 | 2026-12-03 |

## 复现与用户影响

制作人在讨论室子任务的新文件第 2 行写好意见。另一位编辑者把该行从 `jumpSpeed = 12` 改成 `jumpSpeed = 13`。制作人第一次保存时，Gateway 返回 409，要求刷新并重新选行。网页读到新版后已经提示「原差异已变化」，但原来的保存按钮仍可点击，在输入框按 Enter 也会提交旧坐标。Gateway 再次拒绝，制作人无法据此判断是否已经选中新行。

## 根因与修复

- 渲染时通过文件、差异摘要及行号判断原批注能否定位。保存函数及按钮原先只检查正文和提交状态。现在两种提交途径共用行位置校验，Gateway 返回版本冲突也会立即使该草稿的旧坐标失效。草稿正文保留，重新点选新版改动行即可继续。见 `apps/web/src/components/ChangesPanel.tsx:184`、`apps/web/src/components/ChangesPanel.tsx:205` 和 `apps/web/src/components/ChangesPanel.tsx:355`。
- 手动刷新会同时请求文件差异与改动清单。清单更新可再次触发同一文件的差异读取，旧实现每次先清空差异，屏幕上刚出现的「＋」可能在鼠标按下和抬起之间被移除。同一文件保留当前节点，返回的新版本按摘要更新；读取失败时清空差异并显示错误。见 `apps/web/src/components/ChangesPanel.tsx:105`。

## 验证与时间线

- 2026-12-03 在修改产品代码前，离线 Edge 读取新版内容、显示过期提示后，断言「已失效行不能保存旧意见」失败，实际按钮仍可用。
- 回归通过真实鼠标操作选中显示 `jumpSpeed = 13` 的行，检查该行高亮、编辑器位于该行下方及原草稿仍在。对失效草稿按 Enter，再选新行保存，网络断言要求创建请求依次收到 409 和 201。完整脚本通过，离线审批计数为 2。见 `scripts/dev/verify-orca.mts:201`、[过期提示与保留的草稿](../acceptance/assets/workbench-b/review-anchor-conflict.png)和[本批验收记录](../acceptance/workbench-b.md)。
- 2026-12-03 修复与回归已提交于 `75eea5e`。
