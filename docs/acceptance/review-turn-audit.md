# 最近完成轮、配表与批注引用独立复审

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

## 设计边界

- **配表**。预览最多显示 100 行、32 列，单元格最多 256 个 Unicode 码点。原始差异可包含预览范围外的数据，因此两侧允许公开的判断覆盖完整单元格及全部行列。超限、解码失败或无法核对来源时，页面给出原因。[配表解析回归](../../packages/gateway/test/workspace-table.test.ts)
- **批注与侧聊**。普通文件和可公开的配表继续使用当前补丁绑定行号与指纹。历史记录若无法匹配当前补丁，仅显示制作人正文、文件位置和过时原因，重新交回时省去原行。此前第一批验收记录了当时的显示行为。[跨接口与旧记录回归](../../packages/gateway/test/workspace-table-review.test.ts)
- **工作副本**。保留原项目的暂存区和对象库隔离。临时比较期间继续改写文件会使当次读取失效，重试可取得新内容。超过快照限额的大资源仍可出现在摘要中。[工作树回归](../../packages/gateway/test/workspace-turn-changes.test.ts)
