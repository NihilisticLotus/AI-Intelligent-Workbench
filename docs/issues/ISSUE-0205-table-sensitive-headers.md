# ISSUE-0205 配表的空白首行或表头打码会使凭据列失去保护

| 项目 | 记录 |
|---|---|
| 状态 / 类型 | fixed / bug |
| 严重程度 | 高 |
| 开启 / 关闭 | 2026-12-02 |
| 发现于 | 基线 `af7ba96`，[工作台复审验收](../acceptance/review-turn-audit.md) |

## 现象与影响

制作人在网页或已配对手机上查看配表时，凭据列有机会显示完整单元格。即使单元格的值尚未登记在保管库，Gateway 也应按表头保护整列。

## 复现步骤

1. 用内存保管库和合成数据生成含 `password` 列的 CSV，让合成会话标记与表头的一部分相同。读取预览，同时检查列名和下一行。
2. 用首行留空的 TSV 检查 `client_secret`、`OPENAI_API_KEY`、`accessToken` 和正常游戏字段 `TokenCost`。单独检查已知凭据包含分隔符时的结果。

## 根因和修复

基线 `packages/gateway/src/workspace-table.ts:33` 用打码文本替换了原文，第 65 行只在物理首行识别表头，第 9 行还遗漏了一些常见凭据字段。修复后按首个非空行的原字段识别列，再使用对应的打码字段输出。原文和打码文本的引号、分隔符或换行结构不一致时返回不可预览。当前实现见 `packages/gateway/src/workspace-table.ts:52`、第 75、81、106 行。[解析实现](../../packages/gateway/src/workspace-table.ts)

## 验证与时间线

- 2026-12-02 复审时，基线把列名显示成 `***word`，下一行仍显示合成值。前置空行的三个凭据字段也显示了原值。
- 2026-12-02 修复后，两个新增用例均通过。三个凭据字段均显示 `***`，`TokenCost` 保留数值，原有跨列分隔符回归继续通过。测试位于 `packages/gateway/test/workspace-table.test.ts:34`、第 42、50 行。[离线回归](../../packages/gateway/test/workspace-table.test.ts)
- 2026-12-02 修复提交为 `ac04526`，对应验证见[独立复审验收](../acceptance/review-turn-audit.md)。
