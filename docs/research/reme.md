# AgentScope ReMe 深度调研与 AI Console 记忆演进规划

> 调研日期：2026-11-29 · 调研方式：纯案头只读调研（查阅 GitHub 仓库 `agentscope-ai/ReMe`、官方文档、AgentScope 生态实践及 ReMe 论文《Remember Me, Refine Me》公开资料；未安装 Python/向量库依赖、未运行对方程序、未触碰本机任何凭据目录）
> 对照基线：AI Console `main` 分支提交 `dfdddce`（2026-11-29，第一阶段 1.1～1.8 与手机真机验收已全闭环，第二阶段 2.1～2.4 及独立复审通过，SQLite v31，全仓 1,317 项离线测试通过），架构设计 [design.md](../design/design.md) v0.4.74，界面设计 [ui-design.md](../design/ui-design.md) v0.3.55，前序调研 [hermes-agent.md](hermes-agent.md)，第二阶段计划 [phase-2.md](../plans/phase-2.md)

---

## 执行摘要

1. **`agentscope-ai/ReMe` 是什么**：阿里通义实验室 AgentScope 生态开源的本地优先 Agent 记忆管理工具包与动态程序记忆框架（**"Remember Me, Refine Me"**），采用 **Apache-2.0 许可证**，核心为 Python 实现，主张 **「Memory as File, File as Memory（记忆即文件）」**。
2. **与 Hermes Agent 的精准互补**：
   - 前序调研的 [Hermes Agent](hermes-agent.md) 强在「**会话内省钱提速**」——有界双层记忆（项目事实 + 用户偏好）+ 会话冻结快照保住 LLM Prompt Prefix Caching + FTS5 跨会话检索；
   - **ReMe** 强在「**跨月长期保鲜、网状联想与踩坑进化**」——① `[[双向链接]]` 1 跳知识图谱联想；② 多维经验提炼（不只总结成功套路，更强调提炼**失败踩坑原因**与**工具使用坑点**）；③ **压缩/交接前记忆抢救（Pre-Compaction Memory Flush）**；④ **效用打分与定期整理瘦身（Utility Scoring & Pruning）**；⑤ 定时夜间整理（`auto_dream`）与每日日志（`daily/`）。
3. **为什么不引入 Python 运行时或强制向量库，而是原生吸收精华**：
   - ReMe 本身为 Python 生态，完整混合检索依赖外部 Embedding API 或本地向量模型，会破坏 AI Console 的零命令行 Windows 单机定位并带来额外费用或运维成本；
   - 对于单机游戏制作人的数百～数千条中文项目设定与记忆笔记，**Node 24 内置 SQLite FTS5（BM25）+ `[[双链]]` 1 跳邻域扩展** 可在 **零新增依赖、\$0 成本** 下达到极高召回精度；
   - 同时因为 ReMe 原生暴露标准 MCP 接口（`/mcp`），进阶用户若本机自建了 Python 版 ReMe，可直接通过 AI Console 第 2.3-R 步的 Streamable HTTP MCP 入口**零代码直连**。
4. **已拍板的规划合入方案（2026-11-29 用户确认）**：
   - 保持零新增 npm 依赖与 2.1/2.4 安全红线，将 ReMe 的 **5 项高价值机制** 原生合入 [phase-2.md](../plans/phase-2.md) 的 **第 2.5 步**（`[[双链]]` 1 跳联想 + 可读 Markdown 镜像、四分类记忆含踩坑与工具备忘、压缩/交接前记忆抢救、效用追踪与一键瘦身）与 **第 2.7 步**（内置可选「每日复盘与记忆整理」定时模板，汇总至 2.8 晨间简报一键批复）。

---

## 1. 术语与来源说明

| 术语 | 一句话大白话解释 |
|---|---|
| **Memory as File（记忆即文件）** | 长期记忆不锁死在看不懂的黑盒数据库里，而是能随时导出、查看、备份成普通可读 Markdown 文档，索引随时可重建。 |
| **`[[双链]]` 1 跳联想** | 记忆条目里写 `[[战斗伤害公式]]` 就能互相串联；搜索其中一个词条时，系统自动把直接关联的姐妹设定一并带出来。 |
| **Pre-Compaction Flush（压缩前记忆抢救）** | 长对话快撑爆窗口触发压缩（或跨 Agent 交接）前，先把还没入库的关键决定和踩坑记录抢救下来，避免一压缩就失忆。 |
| **效用打分与瘦身（Utility Pruning）** | 统计每条记忆到底被用过几次，长期用不到、过时或重复的条目定期提示你一键归档或合并，避免记忆越攒越脏。 |
| **工具踩坑备忘（Tool Memory）** | 专门记下“哪个插件/脚本怎么调会报错、必须先做什么前提”，让所有 Agent 下次直接避开老坑。 |

- 事实来源标记：**「官方仓库与文档」**（`github.com/agentscope-ai/ReMe`、`agentscope.io`）、**「学术论文」**（*Remember Me, Refine Me* 动态程序记忆论文）、**「社区与生态实践」**（CoPaw/QwenPaw 落地中的 pre-compaction flush 覆盖教训等公开议题）、**「本仓源码」**（`D:\Project\AI_Console` 提交 `dfdddce`）。

---

## 2. ReMe 核心架构与机制拆解

按「官方仓库与文档」与「学术论文」核实，ReMe 的架构分为 4 块：

1. **四层文件型工作区（File-Native Workspace）**：
   - `session/`：原始会话日志（`.jsonl`）；
   - `resource/`：外部原始资料（PDF、文稿、图片按日期归档）；
   - `daily/`：按天整理的轻量工作记忆与当日摘要；
   - `digest/`：提炼后的高价值长期知识，细分为 `personal/`（个人偏好）、`procedure/`（可执行流程/程序记忆）与 `wiki/`（互联知识词条）；
   - `metadata/`：全量可重建的 BM25 索引、向量索引与 `[[wikilink]]` 关系图。
2. **精准混合检索与图谱扩展**：
   - 对外（含 MCP `/mcp` 端点）提供 `search`、`read`、`traverse`、`auto_memory` 四个核心工具；
   - 召回管线结合 **BM25 关键词检索 + 可选向量 Embedding（RRF 融合）+ 有界 `[[wikilink]]` 邻域扩展**，精准返回行级片段而不撑爆上下文。
3. **动态程序记忆全生命周期（Remember → Refine）**：
   - **多维经验蒸馏（Multi-Faceted Distillation）**：从历史轨迹同时提取三类知识——**成功模式（Success Patterns）**、**失败触发器反思（Failure Triggers）** 与 **成败对比洞察（Comparative Insights）**；
   - **场景自适应复用（Context-Adaptive Reuse）**：按当前任务场景检索与重排相关历史经验；
   - **效用驱动优化（Utility-Based Refinement & Pruning）**：持续追踪各条记忆复用后的实际效用，晋升高频有效条目、淘汰/压缩低效或矛盾条目。
4. **压缩前记忆抢救与主动后台整理（ReMeLight / ReMe5）**：
   - **Pre-Compaction Memory Flush**：上下文压缩触发前跑一轮提取，把即将被折叠的关键信息持久化；生态实践特别强调必须采用**先读后追加/合并（read-then-append）**，严禁盲目覆盖原有文件导致历史笔记丢失；
   - **Proactive Runtime（`auto_dream`）**：支持基于事件或时区 Cron 的后台定期整理与跨日归档。

---

## 3. 与 AI Console 现状及 Hermes 融合规划的对照取舍

| ReMe 能力 | 与 AI Console（含 Hermes 2.5 规划）的关系 | 取舍与融入位置 |
|---|---|---|
| **`[[双链]]` 1 跳联想 + Markdown 可读镜像** | 填补 2.5 SQLite FTS5 缺乏词条关联的空白，极度适合游戏世界观/数值公式网状设定 | **吸收 → 第 2.5 步**（主库 SQLite 保事务与一键撤销 + Markdown 镜像导出 + FTS5 命中后 1 跳双链扩展） |
| **多维经验提炼（失败踩坑 + 工具备忘）** | 补强 2.5 原本偏重“规则与成功流程”的提炼，直接对接 2.3 MCP 工具调用排障 | **吸收 → 第 2.5 步**（记忆四分类：项目铁律 / 制作人偏好 / 踩坑与工具备忘 / 可复用套路） |
| **压缩/交接前记忆抢救（Pre-Compaction Flush）** | 直接衔接 1.4/1.6 已有的 `checkpoint` 压缩与跨 Agent 交接（H2–H4） | **吸收 → 第 2.5 步**（只追加/提建议卡，绝不盲目覆盖） |
| **效用追踪与一键瘦身（Utility Pruning）** | 解决 2.5 有界记忆（2,200 / 1,400 字）接近容量上限后的清理痛点 | **吸收 → 第 2.5 步**（记录引用次数与最近命中，>80% 时提示一键瘦身合并/归档） |
| **每日复盘与后台定期整理（`daily/` + `auto_dream`）** | 与 2.7 定时自动化 + 便宜模型快速判断 + 2.8 晨间简报天然吻合 | **吸收 → 第 2.7 步**（内置默认关闭的「每日复盘与记忆整理」定时模板，结论进 2.8 简报人工批复） |
| **外部 MCP `/mcp` 服务接入** | AI Console 2.3-R 已具备完整 Streamable HTTP MCP 客户端 | **零代码天然兼容**，进阶用户可自行挂载外部 ReMe MCP |
| **强制向量 Embedding / 外部向量库** | 引入 Python/GPU 运维或云端 Embedding 费用 | **暂不引入**（保留检索接口扩展位，留第三阶段可选） |
| **无人值守静默自动覆写长期记忆** | 违背 2.1/2.4 防提示词注入与人工可控红线 | **明确改造**：所有记忆写入必过脱敏 + 2.4 静态安全扫描 + 追加式变更记录（一键撤销） |

---

## 4. 安全与工程红线核对

1. **严防“静默覆写丢数据”与“记忆投毒后门”**：
   - 吸取 ReMe/CoPaw 社区实践中的真实教训：压缩前抢救与定时整理**严禁整份覆盖**，只允许结构化追加或生成待批复变更建议；
   - 每条写入均经过 2.1 密钥脱敏 + 2.4 `scanSkillPackage` 同源静态安全扫描，拒绝隐藏 Unicode 控制符、伪造 `[AIC-SOURCE]` 封条及凭据诱导片段，并在 `memory_revisions` 留存完整修订链支持**一键撤销**。
2. **零新增依赖、零本机路径泄露**：
   - 全程复用 Node 24 内置 `node:sqlite` FTS5；`aic_memory__search` 与双链联想结果一律经 8,000 字限流与 2.1 `external_data` 防注入信封包装，不向模型或浏览器暴露任何本机绝对路径。

---

## 5. 用户已拍板的规划合入决定（2026-11-29）

- **用户决定（选项 1）**：先将上述 5 项 ReMe 优化正式落盘至本调研报告与 [docs/plans/phase-2.md](../plans/phase-2.md)（融合进第 2.5 步、第 2.7 步及第 8 节蓝图），本次暂不动业务代码，待确认开工后再按合并后的完整 2.5 规格实施。
