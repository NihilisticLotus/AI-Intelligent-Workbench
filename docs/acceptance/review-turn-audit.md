# 最近完成轮、配表与多设备批注独立复审

| 项目 | 记录 |
|---|---|
| 日期与基线 | 2026-12-02，`af7ba96`（已交付审阅 A） |
| 范围 | 复核[审阅 A](review-turn-tables.md)以及共享单文件补丁的行批注、侧聊与历史引用。之前的全工作台审查见[12 月 1 日记录](workbench-review-2026-12-01.md)。 |
| 环境 | Windows、Edge 158.0.4370.45、离线演示 Agent、临时 Git 项目与独立浏览器配置。窄屏使用真实设备配对协议、第二回环监听与 390×844 视口。 |

## 缺陷与回归

下表行号分别指审查基线及本轮修复。Gateway 文件在 `packages/gateway/src/`，网页组件在 `apps/web/src/components/`。

| 问题 | 级别 | 基线位置 | 修复位置 | 修复前 | 修复后 |
|---|---|---|---|---|---|
| [0204](../issues/ISSUE-0204-table-diff-publication.md) | 高 | `workspaces.ts:742、diff-comments.ts:169` | `workspaces.ts:804、diff-comments.ts:77` | 去掉敏感列仍能读到原补丁；历史意见保留样例摘录与受保护原名。 | 新增、删除、改列、改扩展名按两侧核对；历史摘录隐藏，普通表仍可批注；默认拒绝旧意见，明确确认后交回制作人正文。 |
| [0205](../issues/ISSUE-0205-table-sensitive-headers.md) | 高 | `workspace-table.ts:33、65` | `workspace-table.ts:37、75` | 表头先被打码或遇到前置空行时，后续凭据列出现样例原值。 | 按原始首个非空记录辨认表头；不可对齐的跨字段打码停止预览。 |
| [0206](../issues/ISSUE-0206-table-path-and-division.md) | 中 | `workspace-table.ts:10、67` | `workspace-table.ts:10` | 中文标点、赋值和换行后的本机路径未遮盖，普通除法误遮。 | 合成路径被隐藏，URL、相对资源名和除法保留。 |
| [0207](../issues/ISSUE-0207-table-rename-and-secret-rotation.md) | 高 | `workspaces.ts:699、709` | `workspaces.ts:733` | 读取期间凭据轮换或改名前名字含受保护值时仍返回 200。 | 重新核对会话及改名前后的名称，两种情况均拒绝并返回 403。 |
| [0208](../issues/ISSUE-0208-worktree-preserved-mtime.md) | 中 | `workspaces.ts:93` | `workspaces.ts:105` | 原位覆盖同大小、同修改时间的 51 MiB 资源后，该轮显示 0 个文件。 | 最近轮列出 1 个修改文件，累计版本也更新。 |
| [0209](../issues/ISSUE-0209-worktree-directory-replacement.md) | 高 | `workspaces.ts:382、752` | `workspaces.ts:93、843` | 文件替换成目录时摘要不可用。清单修复后再单独测补丁，两个方向都夹带子文件内容。 | 双向替换逐项列出；方括号路径和跨层改名的四项补丁测试均通过。 |
| [0210](../issues/ISSUE-0210-large-resource-rename-accounting.md) | 中 | `workspaces.ts:555` | `workspaces.ts:550` | 51 MiB 资产缩小并遇相同内容时只报 1 个文件、删除 0 行。 | 核实 2 个文件、删除 1 行；反向扩容时另一个普通改名仍被识别。 |
| [0211](../issues/ISSUE-0211-refresh-diff-comments.md) | 中 | `ChangesPanel.tsx:103` | `ChangesPanel.tsx:103` | 另一设备改批注但文件未变，点刷新仍是旧正文。 | 同一 Git 版本下点刷新，原页显示第二台设备保存的正文。 |
| [0212](../issues/ISSUE-0212-concurrent-comment-editor.md) | 中 | `ChangesPanel.tsx:186` | `ChangesPanel.tsx:289、313` | 编辑冲突后重试仍被拒；他页删掉批注后，本页输入从界面消失。 | 保留本页草稿，可核对修改后显式保存。他页删除批注时，可重新选行并另存一条新意见，原批注保持已删除。 |
| [0213](../issues/ISSUE-0213-disappeared-file-selection.md) | 中 | `ChangesPanel.tsx:68` | `ChangesPanel.tsx:349` | 手选文件消失后自动选中另一文件，并显示其还原按钮。 | 提示重选并收起详情。配对窄屏可从清单继续操作。 |

## 设计边界

- **配表**。预览最多显示 100 行、32 列，单元格最多 256 个 Unicode 码点。原始差异可包含预览范围外的数据，因此两侧允许公开的判断覆盖完整单元格及全部行列。超限、解码失败或无法核对来源时，页面给出原因。[配表解析回归](../../packages/gateway/test/workspace-table.test.ts)
- **批注与侧聊**。普通文件和可公开的配表继续使用当前补丁绑定行号与指纹。历史记录若无法匹配当前补丁，仅显示制作人正文、文件位置和过时原因，重新交回时省去原行。此前第一批验收记录了当时的显示行为。[跨接口与旧记录回归](../../packages/gateway/test/workspace-table-review.test.ts)
- **工作副本**。保留原项目的暂存区和对象库隔离。临时比较期间继续改写文件会使当次读取失效，重试可取得新内容。超过快照限额的大资源仍可出现在摘要中。[工作树回归](../../packages/gateway/test/workspace-turn-changes.test.ts)
- **操作对象**。手选文件消失后收起详情和还原入口。多设备编辑仍由 Gateway 比较保存版本，页面保留本地稿并让制作人核对已保存的正文。浏览器验收通过第二个配对身份从 API 写入并在原窗口操作。[实操脚本](../../scripts/dev/verify-orca.mts)

## Edge 实际操作

1. 在讨论室打开数值子任务的累计改动。普通音效表可看到音量与公式，切回文本后可逐行批注。打开带合成凭据列的发行表，则文本差异显示原因，表格仍显示关卡名与遮盖后的列值。[受保护配表](assets/review-turn-audit/protected-table-diff.png)
2. 以第二个已配对身份改写批注，保持 Git 版本相同。在原浏览器点击“刷新”，核实卡片中的最新正文。[刷新结果](assets/review-turn-audit/refreshed-comment.png)
3. 在原页编辑，再由第二台设备抢先保存。原页第一次保存收到版本冲突；重新读取后同时显示两份正文，点击“按当前版本保存”，通过接口核对最终值。[编辑冲突](assets/review-turn-audit/comment-edit-conflict.png)
4. 编辑期间由另一个设备删除这条意见。原页刷新后保留改稿；点选另一行时接口中尚无新记录。点“保存意见”后只收到一个新 ID，行号为 2，原 ID 仍不存在。[删除时保留改稿](assets/review-turn-audit/comment-edit-deleted.png)
5. 以 390×844 的独立配对身份选中宽表，确认仅表内横滚。撤销临时工作树中的该文件后，点击“刷新”看见重选提示，页面上没有其他文件的还原入口，也没有整体横向溢出。[配对窄屏](assets/review-turn-audit/removed-selection-lan.png)

最终构建的 `verify-orca.mts` 退出 0，原岗位修订通过两次演示审批，浏览器未捕获异常为 0。`verify-room.mts` 退出 0，本次记录 105 个讨论室事件。五张截图均取自同一轮 Orca 脚本的临时输出，已逐份核对复制后的 SHA-256。配对使用第二回环监听模拟局域网，本轮未使用物理手机。

## 冻结源码门禁与提交范围

| 命令 | 最终结果 |
|---|---|
| `npm run typecheck` | 退出 0，适配器、Gateway、协议、网页共 4 个工作区通过。 |
| `npm test` | 退出 0。适配器 121 通过、5 跳过，Gateway 995 通过，协议 81 通过，网页 224 通过。共 1,421 通过、5 跳过、0 失败，135 份测试文件通过。显式关闭真实 Agent 冒烟，Gateway 用时 1,027.17 秒。 |
| `npm run build` | 退出 0。472 个模块，主包 1,028.07 kB，gzip 309.25 kB。Vite 仍提示主包超过 500 kB。 |
| `node node_modules/tsx/dist/cli.mjs scripts/dev/verify-orca.mts` | 退出 0。完成桌面与配对窄屏审阅、受保护配表、意见冲突和删除后恢复，保留原有看板、待办及审批回归。 |
| `node node_modules/tsx/dist/cli.mjs scripts/dev/verify-room.mts` | 退出 0。讨论室与侧聊操作成功，本次生成 105 个讨论室事件。 |

补测删除冲突后重新冻结源码，以上采用重新启动的完整测试与生产构建。改动前后的触发条件、原则和证据分别记入 ISSUE-0204 至 ISSUE-0213。当前这十项均已修复，未使用真实付费模型、真实凭据或正式数据目录。

实现范围为 `af7ba96..5963033`。Gateway 与协议、配表和工作树离线回归在 `ac04526`；网页、双设备回归与五张截图在 `5963033`。

## 2026-12-02 区间审阅 A 补记

本记录中的列表和回传保护继续适用。后续 v36 新增专用修订对照。制作人主动点开后，普通文本须通过创建时与读取时的资格检查才可显示历史摘录；v35 的历史记录保留原约束。[后续验收](review-ranges.md)
