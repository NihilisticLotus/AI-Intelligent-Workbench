# AI Intelligent Workbench（AI Console）

在一个本机工作台里统一使用 Claude Code、Codex、CodeBuddy 等 AI 编码 Agent：派发任务、并行工作、审批操作、随时切换 Agent 和模型而不丢上下文。所有操作都在网页界面上完成，不需要命令行。

> 已交付至第二阶段第 2.7 步。电脑网页可设置定时巡检和配表变更规则，已配对的手机可查看运行记录。见[阶段计划](docs/plans/phase-2.md)与[自动化实操](docs/acceptance/step-2.7.md)。

第三方 Agent 沿用各软件自己的 API、登录和模型设置。AI Console 独立 Agent 单独管理工作台自有的多个 API 服务和模型；能力信息保留来源、未知和人工修订，不按模型名称猜测。当前独立任务只开放“只读”和“需审批”。

## 能做什么

- 统一入口：所有 Agent 的对话、任务、审批放在同一个界面里
- 并行任务：每个任务一个独立的工作副本，完成后合并或丢弃
- 无感切换：同一个 Agent 内换模型不丢上下文；换 Agent 时自动交接
- 权限与审批：分级权限，危险操作需要确认，低风险操作可以自动放行
- 工作台提供监控与调用统计、MCP 与技能管理、讨论室与侧聊。定时和文件规则可在网页试跑、启停、审批并查看结果。
- 后续阶段规划包括本地 Webhook、简报与受控网页浏览。

## 使用

需要 Windows 和 Node.js 24 或以上。双击仓库根目录的 `启动 AI Console.bat`：首次运行会自动安装依赖，然后打开浏览器（第 1.1 步完成后可用）。

要设置第一条巡检，在电脑网页选择「自动化 → 新建规则」，选项目、触发方式和动作。保存后先点「试跑」，读过运行记录再点「启用」。如需回查某个任务，在其对话页点「稍后回查」。

界面原型可以直接双击 [docs/prototype/index.html](docs/prototype/index.html) 查看。

## 文档

| 内容 | 位置 |
|---|---|
| 文档总目录 | [docs/README.md](docs/README.md) |
| 1.5 任务与工作区（按批准范围完成，含补验缺口） | [验收与当前进度](docs/acceptance/step-1.5.md) |
| 1.6 上下文与交接（六项完成标准通过） | [验收与审查记录](docs/acceptance/step-1.6.md) |
| 问题总表 | [docs/issues/README.md](docs/issues/README.md) |
| 架构设计 | [docs/design/design.md](docs/design/design.md) |
| 界面设计 | [docs/design/ui-design.md](docs/design/ui-design.md) |
| 协作规则（人和 AI Agent 都要遵守） | [AGENTS.md](AGENTS.md) |
