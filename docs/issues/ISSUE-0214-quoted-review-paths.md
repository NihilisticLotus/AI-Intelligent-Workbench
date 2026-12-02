# ISSUE-0214 配表与意见摘要会显示引号内的本机路径

| 项目 | 记录 |
|---|---|
| 状态 / 类型 | fixed / bug |
| 严重程度 | 中 |
| 开启 / 关闭 | 2026-12-02 |
| 发现于 | `8ec2122` 后的审阅增强开发，见[文件审阅验收](../acceptance/review-ranges.md) |

## 现象与影响

制作人在配表说明或行级意见中用反引号、中文引号包住本机绝对路径时，配对设备可从配表预览读到路径，复制意见摘要时也会把目录名和文件名一起带出。违反网页与导出内容隔离宿主路径的约定。

## 复现步骤

1. 在临时项目的配表中写入 ``核对 `/样例/声音 样本.wav` 的音量。``，另起一行写入 `核对 “/样例/关卡，初版.asset” 的范围。`。
2. 读取配表预览。在离线演示任务中添加同样的行级意见，勾选后预览摘要。两处都能读到本应遮盖的路径。

## 根因与修复

基线 `packages/gateway/src/workspace-table.ts:10` 判断 POSIX 绝对路径开头时，只识别有限的前导符号，遇到反引号和中文引号就错过第一个斜杠。`packages/gateway/src/review-summary.ts:26` 复用这条规则导出意见正文。

共享规则现识别包围路径的引号并跳到成对的闭引号，完整遮盖文件名中的空格和中文标点。引号以后的意见保留，网址、相对资源名和除法继续按原文显示。配表文本发布检查也使用同一规则，预览范围外包含这类路径时会收起原始文本差异。[路径遮盖](../../packages/gateway/src/workspace-table.ts) · [摘要生成](../../packages/gateway/src/review-summary.ts)

## 验证与时间线

- 2026-12-02 独立复核时，新增配表预览和摘要接口回归在修改前均失败，两处响应都保留了合成绝对路径。
- 2026-12-02 修复后，Gateway 两个测试文件的 17 个用例全部通过，Gateway 类型检查通过。配表回归位于 `packages/gateway/test/workspace-table.test.ts:50` 与第 89 行，摘要回归位于 `packages/gateway/test/review-summary.test.ts:77`。[配表回归](../../packages/gateway/test/workspace-table.test.ts) · [摘要回归](../../packages/gateway/test/review-summary.test.ts)
- 2026-12-02 修复与回归提交为 `54c4bfe`。完整门禁及截图见[本批验收](../acceptance/review-ranges.md)。
