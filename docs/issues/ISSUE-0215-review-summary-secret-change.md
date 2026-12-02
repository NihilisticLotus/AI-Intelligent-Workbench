# ISSUE-0215 摘要生成期间新增的凭据可能随意见一起复制

| 项目 | 记录 |
|---|---|
| 状态与类型 | fixed / bug |
| 严重程度 | 高 |
| 开启及关闭 | 2026-12-02 |
| 发现于 | §9.2 A 合入前复审，基线 `8ec2122`。见[本批验收](../acceptance/review-ranges.md)。 |

## 现象与影响

意见正文中有一段普通文字。生成摘要期间，另一页面恰好将同一段文字保存为凭据。旧实现按请求开始时读到的列表打码，仍可能将刚受保护的文字包含在可复制结果中。这违反了导出前按当前凭据脱敏的约定。

## 取证、修复与验证

用内存保管库和临时项目，在意见摘要的异步读取完成后、生成应答前保存一条合成凭据。修复前回归期望 409，实得 200。Gateway 现将审阅共用的凭据身份检查放在 [SecretService.forStableRedaction](../../packages/gateway/src/secrets.ts) 中；[摘要预览](../../packages/gateway/src/review-summary.ts)发现名单变化即要求刷新。刷新后可以取得已打码的意见。测试通过正常 REST 入口验证冲突和重试，详见[回归测试](../../packages/gateway/test/review-summary.test.ts)。代码位置为 `packages/gateway/src/review-summary.ts:20` 与 `packages/gateway/src/secrets.ts:140`，定向用例位于 `packages/gateway/test/review-summary.test.ts:87`。

## 时间线

- 2026-12-02 开启并修复。摘要测试文件 4 项通过，凭据均为隔离夹具生成。
- 2026-12-02 修复与回归提交为 `54c4bfe`。完整门禁及截图见[本批验收](../acceptance/review-ranges.md)。
