// 数据库薄封装：只依赖 node:sqlite（Node 内置，无需编译原生模块）。
// 以后如需换成 better-sqlite3，只改这个文件。
import { deliveryKey, deliveryLabel } from './webhook-identifiers';
import { memoryIndexCounts, memoryIndexSql, memoryMigration, rebuildMemoryIndex } from './memory-schema';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type SqlValue = SQLInputValue;
export type Row = Record<string, unknown>;

export interface Db {
  readonly inTransaction: boolean;
  run(sql: string, ...params: SqlValue[]): { changes: number; lastInsertRowid: number };
  get<T = Row>(sql: string, ...params: SqlValue[]): T | undefined;
  all<T = Row>(sql: string, ...params: SqlValue[]): T[];
  exec(sql: string): void;
  /** 同步事务：fn 抛错时回滚 */
  tx<T>(fn: () => T): T;
  /** 只在最外层事务提交后通知；回滚时丢弃，不允许通知异常改变已提交结果。 */
  afterCommit(fn: () => void): void;
  /** 撤销当前事务或保存点内已执行的文件变更，按登记的逆序执行。 */
  afterRollback(fn: () => void): void;
  close(): void;
}

/** 迁移：按数组下标 +1 作为版本号，只追加，不修改已发布的迁移 */
const MIGRATIONS: string[] = [
  // v1：1.1 骨架
  `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE projects (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE,
    is_git INTEGER NOT NULL DEFAULT 0, default_agent TEXT, default_profile TEXT, default_model TEXT,
    ignore_globs TEXT, created_at INTEGER NOT NULL
  );
  CREATE TABLE task_groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, ord INTEGER NOT NULL, created_at INTEGER NOT NULL);
  CREATE TABLE tasks (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, group_id TEXT, title TEXT NOT NULL, prompt TEXT NOT NULL,
    status TEXT NOT NULL, permission_level TEXT NOT NULL,
    agent TEXT NOT NULL, model TEXT, effort TEXT,
    auto_allow_low_risk INTEGER NOT NULL DEFAULT 0, auto_merge_on_pass INTEGER NOT NULL DEFAULT 0,
    workspace_kind TEXT, workspace_path TEXT, branch TEXT, base_ref TEXT, snapshot_before TEXT, snapshot_after TEXT,
    source TEXT NOT NULL DEFAULT 'manual', automation_id TEXT,
    last_activity_at INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, finished_at INTEGER
  );
  CREATE INDEX idx_tasks_activity ON tasks(last_activity_at DESC, id DESC);
  CREATE INDEX idx_tasks_project ON tasks(project_id);
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY, task_id TEXT NOT NULL, agent_id TEXT NOT NULL, profile_id TEXT, model TEXT,
    agent_session_id TEXT, parent_session_id TEXT, handoff_id TEXT, caps_json TEXT,
    status TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER
  );
  CREATE TABLE events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id TEXT, session_id TEXT, type TEXT NOT NULL, payload TEXT NOT NULL, ts INTEGER NOT NULL,
    replay INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX idx_events_task ON events(task_id, seq);
  CREATE TABLE approvals (
    id TEXT PRIMARY KEY, task_id TEXT NOT NULL, session_id TEXT NOT NULL, request_json TEXT NOT NULL,
    status TEXT NOT NULL, decided_by TEXT, decided_at INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_approvals_status ON approvals(status);
  CREATE TABLE devices (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE, last_ip TEXT, last_seen INTEGER, paired_at INTEGER NOT NULL,
    revoked INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, device_id TEXT, action TEXT NOT NULL, detail TEXT, ts INTEGER NOT NULL);
  `,
  // v2：浏览器凭据改为“Cookie + 设备密钥”。v1 时浏览器只靠 Cookie，那些令牌的哈希也能被当成 Bearer 使用，
  // 一律作废，浏览器下次打开时重新配对即可
  `
  UPDATE devices SET revoked = 1 WHERE kind = 'browser' AND revoked = 0;
  INSERT INTO audit_log (device_id, action, detail, ts) VALUES (NULL, 'migration.v2', '作废只靠 Cookie 的浏览器设备', CAST(strftime('%s','now') AS INTEGER) * 1000);
  `,
  // v3：1.2 接入真实 Agent（phase-1.md 6.4.1、6.2.4）：账号、加密的密钥、Agent 进程登记、能力缓存
  `
  CREATE TABLE agent_profiles (
    id TEXT PRIMARY KEY, agent TEXT NOT NULL, name TEXT NOT NULL,
    kind TEXT NOT NULL,
    config_dir TEXT NOT NULL,
    base_url TEXT,
    auth_header TEXT,
    models_json TEXT,
    secret_id TEXT,
    is_default INTEGER NOT NULL DEFAULT 0,
    last_test_at INTEGER, last_test_ok INTEGER,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX idx_profiles_default ON agent_profiles(agent) WHERE is_default = 1;
  CREATE TABLE secrets (
    id TEXT PRIMARY KEY, scheme TEXT NOT NULL,
    blob TEXT NOT NULL,
    hint TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE agent_processes (pid INTEGER NOT NULL, created_at TEXT NOT NULL, agent TEXT NOT NULL, session_id TEXT);
  CREATE TABLE agent_caps (
    agent TEXT NOT NULL, profile_id TEXT NOT NULL, adapter_version TEXT, engine_version TEXT,
    caps_json TEXT, catalog_json TEXT, commands_json TEXT, probed_at INTEGER NOT NULL,
    PRIMARY KEY (agent, profile_id)
  );
  ALTER TABLE tasks ADD COLUMN profile_id TEXT;
  `,
  // v4（2026-11-07）：任务草稿（输入框里没发出去的文字和注释），按任务保存，换设备也在
  `
  CREATE TABLE task_drafts (
    task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
    text TEXT NOT NULL, annotations_json TEXT NOT NULL, updated_at INTEGER NOT NULL
  );
  `,
  // v5：附件与账号下的模型失败记录，旧迁移保持不变。
  `
  CREATE TABLE attachments (
    id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, kind TEXT NOT NULL,
    width INTEGER, height INTEGER, sha256 TEXT NOT NULL, created_at INTEGER NOT NULL, used_at INTEGER
  );
  CREATE INDEX idx_attachments_task ON attachments(task_id);
  CREATE TABLE model_failures (
    agent TEXT NOT NULL, profile_id TEXT NOT NULL, model TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL,
    PRIMARY KEY (agent, profile_id, model)
  );
  ALTER TABLE task_drafts ADD COLUMN attachments_json TEXT;
  `,
  // v6：独立工具的持久意图，不保存参数、密钥或输出正文。
  `
  CREATE TABLE independent_tool_calls (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    turn_id TEXT NOT NULL, call_id TEXT NOT NULL, tool_name TEXT NOT NULL, input_hash TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('pending','approved','rejected','running','succeeded','failed','cancelled','interrupted')),
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    pid INTEGER, process_started_at INTEGER, outcome_json TEXT,
    UNIQUE(session_id, turn_id, call_id)
  );
  CREATE INDEX idx_independent_tools_state ON independent_tool_calls(state, session_id);
  `,
  // v7：工作台自有服务、模型和任务绑定，与第三方 profiles 分离。
  `
  CREATE TABLE independent_services (
    id TEXT PRIMARY KEY, config_json TEXT NOT NULL,
    revision INTEGER NOT NULL, config_revision INTEGER NOT NULL,
    secret_id TEXT REFERENCES secrets(id), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE independent_models (
    id TEXT PRIMARY KEY, service_id TEXT NOT NULL REFERENCES independent_services(id) ON DELETE CASCADE,
    remote_model_id TEXT NOT NULL, name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
    revision INTEGER NOT NULL, evidence_json TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE(service_id, remote_model_id)
  );
  CREATE TABLE independent_task_models (
    task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
    service_id TEXT NOT NULL REFERENCES independent_services(id),
    model_id TEXT NOT NULL REFERENCES independent_models(id),
    config_revision INTEGER NOT NULL, model_revision INTEGER NOT NULL, created_at INTEGER NOT NULL
  );
  `,
  // v8：发现预览与固定错误摘要；不保存上游原文或认证信息。
  `
  CREATE TABLE independent_discoveries (
    service_id TEXT PRIMARY KEY REFERENCES independent_services(id) ON DELETE CASCADE,
    snapshot_json TEXT, last_error_json TEXT, attempted_at INTEGER NOT NULL
  );
  `,
  // v9：完整独立会话与回合控制；原始消息不复用事件表，附件仅为身份引用。
  `
  CREATE TABLE independent_turns (
    id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    binding_json TEXT NOT NULL, limits_json TEXT NOT NULL, system_prompt TEXT NOT NULL,
    status TEXT NOT NULL, phase TEXT NOT NULL, revision INTEGER NOT NULL,
    model_calls INTEGER NOT NULL DEFAULT 0, tool_calls INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER, stop TEXT, owner TEXT, active_call_id TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX idx_independent_active_turn ON independent_turns(session_id) WHERE status='running';
  CREATE TABLE independent_messages (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL, turn_id TEXT NOT NULL REFERENCES independent_turns(id) ON DELETE CASCADE,
    message_json TEXT NOT NULL, previous_hash TEXT NOT NULL, hash TEXT NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY(session_id,seq)
  );
  CREATE INDEX idx_independent_messages_turn ON independent_messages(turn_id,seq);
  CREATE TABLE independent_checkpoints (
    id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    through_seq INTEGER NOT NULL, source_hash TEXT NOT NULL, summary TEXT NOT NULL, created_at INTEGER NOT NULL,
    UNIQUE(session_id,through_seq)
  );
  `,
  // v10：文件修改原文备份与无正文结果；原文只在专用私有表，不进入工具意图或事件。
  `
  ALTER TABLE independent_tool_calls ADD COLUMN file_outcome_json TEXT;
  CREATE TABLE independent_file_receipts (
    id TEXT PRIMARY KEY, tool_id TEXT NOT NULL UNIQUE REFERENCES independent_tool_calls(id) ON DELETE CASCADE,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    path TEXT NOT NULL, workspace_hash TEXT NOT NULL, before_hash TEXT, after_hash TEXT NOT NULL,
    original BLOB, state TEXT NOT NULL CHECK(state IN ('prepared','written','unknown')),
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    CHECK(original IS NULL OR length(original)<=524288)
  );
  `,
  // v11：任务级请求上限与逐 POST 预留；不保存正文、Key 或供应商账单猜测。
  `
  CREATE TABLE independent_request_budgets (
    task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
    binding_json TEXT NOT NULL, policy_json TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE TABLE independent_request_attempts (
    id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES independent_request_budgets(task_id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL, attempt_json TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('reserved','succeeded','failed','interrupted')),
    settlement_json TEXT, reserved_micros INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE(task_id,ordinal)
  );
  `,
  // v12：正式任务配置、恢复确认与逐请求的历史绑定 / 币种快照。
  `
  ALTER TABLE independent_request_budgets ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE independent_request_attempts ADD COLUMN binding_json TEXT;
  ALTER TABLE independent_request_attempts ADD COLUMN currency TEXT;
  UPDATE independent_request_attempts SET
    binding_json=(SELECT binding_json FROM independent_request_budgets WHERE task_id=independent_request_attempts.task_id),
    currency=(SELECT json_extract(policy_json,'$.money.currency') FROM independent_request_budgets WHERE task_id=independent_request_attempts.task_id);
  CREATE TABLE independent_task_settings (
    task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL, options_json TEXT NOT NULL, recovery_required INTEGER NOT NULL DEFAULT 0,
    context_json TEXT, updated_at INTEGER NOT NULL
  );
  `,
  // v13：每条用户消息对应唯一一条用量；会话启动失败时 session_id 为空。
  `
  CREATE TABLE turn_usage (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    message_id TEXT NOT NULL, usage_json TEXT NOT NULL, at INTEGER NOT NULL,
    PRIMARY KEY (task_id, message_id)
  );
  CREATE INDEX idx_turn_usage_session ON turn_usage(task_id,session_id,at);
  `,
  // v14：设备间共享的常用项目与分支记录，不切换磁盘分支。
  `
  CREATE TABLE saved_environments (
    id TEXT PRIMARY KEY, name TEXT NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    branch TEXT, created_at INTEGER NOT NULL
  );
  `,
  // v15：工作区登记独立于任务生命周期，准备失败也能安全清理；旧任务列不改含义。
  `
  ALTER TABLE tasks ADD COLUMN workspace_large_files TEXT;
  CREATE TABLE workspace_records (
    task_id TEXT PRIMARY KEY, record_json TEXT NOT NULL, updated_at INTEGER NOT NULL
  );
  `,
  // v16：项目复制规则与可恢复的复制确认；旧任务保持原目录语义。
  `
  ALTER TABLE projects ADD COLUMN carry_globs TEXT;
  CREATE TABLE workspace_preparations (task_id TEXT PRIMARY KEY, state TEXT NOT NULL, bytes INTEGER, error TEXT, defer_prompt INTEGER NOT NULL DEFAULT 0);
  `,
  // v17：完成与回滚凭据独立保留，清理副本后仍能展示历史结果。
  `CREATE TABLE workspace_operations (task_id TEXT PRIMARY KEY, record_json TEXT NOT NULL);`,
  // v18：项目权限规则及空规则集的修订号，整表替换须核对修订。
  `CREATE TABLE permission_rule_sets (project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, revision INTEGER NOT NULL);
   CREATE TABLE permission_rules (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     ord INTEGER NOT NULL, action TEXT NOT NULL, tool TEXT NOT NULL, match TEXT, path TEXT, source TEXT NOT NULL, created_at INTEGER NOT NULL);
   CREATE INDEX idx_permission_rules_project ON permission_rules(project_id,ord);`,
  // v19：只有升级时已经应用的凭据能够撤销旧清单里的项目 .aic 文件。
  `ALTER TABLE workspace_operations ADD COLUMN legacy_applied INTEGER NOT NULL DEFAULT 0;
   UPDATE workspace_operations SET legacy_applied=1 WHERE json_extract(record_json,'$.state')='applied';`,
  // v20：任务级确定性账本及其事件游标，可从旧任务的历史补齐。
  `CREATE TABLE task_memory (
     id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
     session_id TEXT, kind TEXT NOT NULL, content TEXT NOT NULL, source TEXT NOT NULL,
     source_seq INTEGER, pinned INTEGER NOT NULL DEFAULT 0, superseded_by TEXT,
     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, item_key TEXT NOT NULL,
     UNIQUE(task_id,item_key));
   CREATE TABLE workspace_artifacts (task_id TEXT NOT NULL REFERENCES workspace_records(task_id) ON DELETE CASCADE, path TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY(task_id,path));
   CREATE TABLE task_memory_cursors (task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE, seq INTEGER NOT NULL);`,
  // v21：保存交接时实际发送的材料和校验记录，预览不创建交接记录。
  `CREATE TABLE handoffs (id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
     from_session_id TEXT, to_session_id TEXT, level TEXT NOT NULL, content_md TEXT NOT NULL,
     document_json TEXT NOT NULL, quality_json TEXT NOT NULL, edited_by_user INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL);
   CREATE INDEX idx_handoffs_task ON handoffs(task_id,created_at);`,
  // v22：路径代号只登记任务内序号和摘要，不复制环境配置或原始路径。
  `CREATE TABLE handoff_path_aliases (
     task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, digest TEXT NOT NULL, ordinal INTEGER NOT NULL,
     PRIMARY KEY(task_id,digest), UNIQUE(task_id,ordinal));`,
  // v23：检查点只登记本任务引用与文件摘要；交接草稿保留实际发送版本。
  `CREATE TABLE handoff_checkpoints (
     task_id TEXT NOT NULL REFERENCES workspace_records(task_id) ON DELETE CASCADE, ref TEXT PRIMARY KEY,
     oid TEXT NOT NULL, manifest_json TEXT NOT NULL);
   ALTER TABLE handoffs ADD COLUMN state TEXT NOT NULL DEFAULT 'sent';
   ALTER TABLE handoffs ADD COLUMN ordinal INTEGER;
   ALTER TABLE handoffs ADD COLUMN request_json TEXT;
   CREATE UNIQUE INDEX idx_handoffs_ordinal ON handoffs(task_id,ordinal);`,
  // v24：摘要额度跨任务累计，保留每笔请求所属任务，删除任务不会退回已花额度。
  `CREATE TABLE handoff_summary_requests (
    id TEXT PRIMARY KEY, task_id TEXT NOT NULL, ordinal INTEGER NOT NULL UNIQUE,
    attempt_json TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('reserved','succeeded','failed','interrupted')),
    settlement_json TEXT, reserved_micros INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    binding_json TEXT NOT NULL, currency TEXT);
   CREATE INDEX idx_summary_requests_task ON handoff_summary_requests(task_id,ordinal);`,
  // 交接后的行为守卫与复述核对按会话读取事件（1.6 代码审查）
  `CREATE INDEX IF NOT EXISTS idx_events_session ON events(session_id, seq);`,
  // v26：原有配对全部来自本机，局域网配对单独标记。
  `ALTER TABLE devices ADD COLUMN pairing_source TEXT NOT NULL DEFAULT 'local' CHECK (pairing_source IN ('local', 'lan'));`,
  `CREATE INDEX IF NOT EXISTS idx_audit_log_ts ON audit_log(ts);`,
  // v28（2.2 步）：监控花费/Token 上限规则表与用量/事件时间索引。
  `CREATE TABLE IF NOT EXISTS usage_cap_rules (
     id TEXT PRIMARY KEY,
     scope TEXT NOT NULL CHECK(scope IN ('global','agent')),
     agent TEXT,
     period TEXT NOT NULL CHECK(period IN ('daily','monthly')),
     max_tokens INTEGER,
     max_cost_micros INTEGER,
     currency TEXT NOT NULL DEFAULT 'USD',
     enforcement TEXT NOT NULL DEFAULT 'block_unattended' CHECK(enforcement IN ('block_unattended','block_all')),
     enabled INTEGER NOT NULL DEFAULT 1,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE INDEX IF NOT EXISTS idx_turn_usage_at ON turn_usage(at);
   CREATE INDEX IF NOT EXISTS idx_events_type_ts ON events(type, ts);`,
  // v29（2.3 步）：能力中心 MCP 服务表与按任务临时停用覆盖表（密钥明文绝不落表，只存 secrets 引用 ID）。
  `CREATE TABLE IF NOT EXISTS mcp_servers (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL UNIQUE,
     description TEXT NOT NULL DEFAULT '',
     transport TEXT NOT NULL CHECK(transport IN ('stdio','http')),
     command TEXT,
     args_json TEXT NOT NULL DEFAULT '[]',
     url TEXT,
     env_refs_json TEXT NOT NULL DEFAULT '{}',
     header_refs_json TEXT NOT NULL DEFAULT '{}',
     concurrency TEXT NOT NULL DEFAULT 'shared' CHECK(concurrency IN ('shared','exclusive')),
     agents_json TEXT NOT NULL DEFAULT '[]',
     enabled INTEGER NOT NULL DEFAULT 1,
     status TEXT NOT NULL DEFAULT 'idle' CHECK(status IN ('idle','starting','ready','error','disabled')),
     last_error TEXT,
     last_checked_at INTEGER,
     last_called_at INTEGER,
     last_called_tool TEXT,
     tools_json TEXT NOT NULL DEFAULT '[]',
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE TABLE IF NOT EXISTS task_mcp_overrides (
     task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
     server_id TEXT NOT NULL REFERENCES mcp_servers(id) ON DELETE CASCADE,
     disabled INTEGER NOT NULL DEFAULT 1,
     PRIMARY KEY (task_id, server_id)
   );`,
  // v30（2.4 步）：能力中心技能库表与按任务临时停用覆盖表（受控副本存于 <dataDir>/skills/<id>/，不改第三方目录）。
  `CREATE TABLE IF NOT EXISTS skills (
     id TEXT PRIMARY KEY,
     slug TEXT NOT NULL UNIQUE,
     name TEXT NOT NULL,
     description TEXT NOT NULL DEFAULT '',
     version TEXT NOT NULL DEFAULT '',
     content_hash TEXT NOT NULL,
     source_kind TEXT NOT NULL DEFAULT 'manual',
     source_label TEXT NOT NULL DEFAULT '手动新建',
     agents_json TEXT NOT NULL DEFAULT '[]',
     enabled INTEGER NOT NULL DEFAULT 1,
     has_scripts INTEGER NOT NULL DEFAULT 0,
     script_files_json TEXT NOT NULL DEFAULT '[]',
     risks_approved INTEGER NOT NULL DEFAULT 1,
     scan_json TEXT NOT NULL,
     files_json TEXT NOT NULL DEFAULT '[]',
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE TABLE IF NOT EXISTS task_skill_overrides (
     task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
     skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
     disabled INTEGER NOT NULL DEFAULT 1,
     PRIMARY KEY (task_id, skill_id)
   );`,
  // v31：清除旧版可能含上游回显的 MCP 诊断与带凭据服务的工具快照。
  `UPDATE mcp_servers SET last_error = NULL, status = CASE WHEN enabled = 1 THEN 'idle' ELSE 'disabled' END
     WHERE last_error IS NOT NULL OR status = 'starting';
   UPDATE mcp_servers SET tools_json = '[]', last_checked_at = NULL,
     status = CASE WHEN enabled = 1 THEN 'idle' ELSE 'disabled' END
     WHERE env_refs_json <> '{}' OR header_refs_json <> '{}';
   CREATE INDEX IF NOT EXISTS idx_task_mcp_overrides_server ON task_mcp_overrides(server_id);
   CREATE INDEX IF NOT EXISTS idx_task_skill_overrides_skill ON task_skill_overrides(skill_id);
   CREATE INDEX IF NOT EXISTS idx_independent_attempts_created ON independent_request_attempts(created_at);
   CREATE INDEX IF NOT EXISTS idx_summary_requests_created ON handoff_summary_requests(created_at);`,
  memoryMigration,
  // v33：讨论轮次、委派关系与独立于主任务事件库的侧聊记录。
  `CREATE TABLE rooms(task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE, lead_id TEXT NOT NULL, members TEXT NOT NULL);
   CREATE TABLE room_rounds(id TEXT PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms(task_id) ON DELETE CASCADE,
     text TEXT NOT NULL, mode TEXT NOT NULL, state TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', posts TEXT NOT NULL DEFAULT '[]');
   CREATE INDEX room_round_history ON room_rounds(room_id);
   CREATE UNIQUE INDEX room_active ON room_rounds(room_id) WHERE state='running';
   CREATE TABLE task_links(task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
     round_id TEXT NOT NULL REFERENCES room_rounds(id) ON DELETE CASCADE, parent_id TEXT NOT NULL REFERENCES tasks(id), role_id TEXT NOT NULL);
   CREATE INDEX room_children ON task_links(round_id);
   CREATE TABLE side_threads(id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, entry TEXT NOT NULL);
   CREATE INDEX side_history ON side_threads(task_id);`,
  // v34：工作副本 Diff 行级评审意见（锚定文件、行号与补丁指纹，支持交回原岗位修订及文件再变更过时识别）。
  `CREATE TABLE diff_comments (
     id TEXT PRIMARY KEY,
     task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
     file_path TEXT NOT NULL,
     side TEXT NOT NULL CHECK(side IN ('new','old')),
     old_line INTEGER,
     new_line INTEGER,
     line_kind TEXT NOT NULL CHECK(line_kind IN ('add','remove','context')),
     line_text TEXT NOT NULL,
     patch_hash TEXT NOT NULL,
     body TEXT NOT NULL,
     status TEXT NOT NULL CHECK(status IN ('draft','sent','resolved')) DEFAULT 'draft',
     sent_at INTEGER,
     sent_message_id TEXT,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE INDEX idx_diff_comments_task ON diff_comments(task_id, file_path, created_at);`,
  // v35：每个任务只保留最近正常完成轮的只读摘要。
  `CREATE TABLE workspace_latest_turn (
     task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
     summary_json TEXT NOT NULL
   );`,
  // v36：旧批注沿用单行。每任务的文件已阅账本只保存相对路径指纹和可公开补丁指纹。
  `ALTER TABLE diff_comments ADD COLUMN end_line INTEGER CHECK(end_line IS NULL OR
       (typeof(end_line) = 'integer' AND COALESCE((CASE side WHEN 'old' THEN old_line ELSE new_line END) BETWEEN 1 AND end_line - 1, 0)));
   ALTER TABLE diff_comments ADD COLUMN excerpt_verified INTEGER NOT NULL DEFAULT 0 CHECK(excerpt_verified IN (0,1));
   CREATE TABLE workspace_file_reviews (
     task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
     path_hash TEXT NOT NULL,
     patch_hash TEXT NOT NULL,
     PRIMARY KEY(task_id,path_hash)
   ) WITHOUT ROWID;`,
  // v37：规则的版本、触发游标与受理回执随动作一起提交；拒绝与过期记录同样保留。
  `CREATE TABLE automation_rules(
     id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     input TEXT NOT NULL, revision INTEGER NOT NULL, enabled INTEGER NOT NULL DEFAULT 0,
     previewed INTEGER NOT NULL DEFAULT 0, archived_at INTEGER, next_at INTEGER, file_cursor TEXT,
     reminder_key TEXT, reminder_minutes INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
     UNIQUE(project_id,reminder_key)
   );
   CREATE INDEX idx_automation_active ON automation_rules(enabled,next_at);
   CREATE INDEX idx_automation_project ON automation_rules(project_id,archived_at,created_at);
   CREATE TABLE automation_runs(
     id TEXT PRIMARY KEY, rule_id TEXT NOT NULL REFERENCES automation_rules(id) ON DELETE CASCADE,
     project_id TEXT NOT NULL, revision INTEGER NOT NULL, occurrence_key TEXT NOT NULL, signature TEXT NOT NULL,
     source TEXT NOT NULL, status TEXT NOT NULL, message TEXT NOT NULL, at INTEGER NOT NULL, finished_at INTEGER,
     task_id TEXT, proposal TEXT, decided_by TEXT, UNIQUE(rule_id,occurrence_key)
   );
   CREATE INDEX idx_automation_history ON automation_runs(rule_id);
   CREATE INDEX idx_automation_clock_dispatch ON automation_runs(at DESC) WHERE source IN ('schedule','catchup') AND occurrence_key GLOB 'schedule:*';
   CREATE UNIQUE INDEX idx_automation_one_pending ON automation_runs(rule_id) WHERE status='pending';
   CREATE INDEX idx_automation_pending ON automation_runs(status,at);`,
  // v38：业务请示、执行尝试和原轮续办。旧轮次保持可读。
  `CREATE TABLE team_rounds(round_id TEXT PRIMARY KEY REFERENCES room_rounds(id) ON DELETE CASCADE,
     room_id TEXT NOT NULL REFERENCES rooms(task_id) ON DELETE CASCADE, open INTEGER NOT NULL DEFAULT 1,
     stopping INTEGER NOT NULL DEFAULT 0, stalled INTEGER NOT NULL DEFAULT 0);
   CREATE UNIQUE INDEX team_open ON team_rounds(room_id) WHERE open=1;
   ALTER TABLE task_links ADD COLUMN request_key TEXT;
   CREATE UNIQUE INDEX team_request ON task_links(round_id,request_key) WHERE request_key IS NOT NULL;
   CREATE TABLE room_attempts(id TEXT PRIMARY KEY,round_id TEXT NOT NULL REFERENCES team_rounds(round_id) ON DELETE CASCADE,
     task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,role_id TEXT NOT NULL,stage TEXT NOT NULL,
     previous_id TEXT REFERENCES room_attempts(id),state TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,
     reply TEXT,reason TEXT NOT NULL DEFAULT '',input_hash TEXT,settled INTEGER NOT NULL DEFAULT 0);
   CREATE UNIQUE INDEX team_stage ON room_attempts(task_id,round_id,stage) WHERE previous_id IS NULL;
   CREATE UNIQUE INDEX team_next ON room_attempts(previous_id) WHERE previous_id IS NOT NULL;
   CREATE INDEX team_attempt_round ON room_attempts(round_id);
   CREATE TABLE room_questions(id TEXT PRIMARY KEY,attempt_id TEXT NOT NULL UNIQUE REFERENCES room_attempts(id) ON DELETE CASCADE,
     text TEXT NOT NULL,options TEXT NOT NULL,state TEXT NOT NULL,answer TEXT,revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL);
   CREATE TABLE room_work_receipts(round_id TEXT NOT NULL REFERENCES team_rounds(round_id) ON DELETE CASCADE,
     device_id TEXT NOT NULL,request_id TEXT NOT NULL,signature TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(round_id,device_id,request_id));
   CREATE TABLE room_progress(round_id TEXT NOT NULL REFERENCES team_rounds(round_id) ON DELETE CASCADE,
     key TEXT NOT NULL,result TEXT,PRIMARY KEY(round_id,key));`,
  // v39：工作标识局限于本轮；实收版本与真正派发的尝试同时提交。
  `CREATE TABLE room_jobs(round_id TEXT NOT NULL REFERENCES team_rounds(round_id) ON DELETE CASCADE,
     work_key TEXT NOT NULL,role_id TEXT NOT NULL,title TEXT NOT NULL,needs TEXT NOT NULL,file TEXT,
     task_id TEXT UNIQUE REFERENCES tasks(id) ON DELETE SET NULL,attempt_id TEXT REFERENCES room_attempts(id) ON DELETE SET NULL,
     version TEXT,PRIMARY KEY(round_id,work_key));
   CREATE TABLE room_inputs(attempt_id TEXT PRIMARY KEY REFERENCES room_attempts(id) ON DELETE CASCADE,inputs TEXT NOT NULL,evidence TEXT NOT NULL);`,
  // v40：每个钩子独立凭据、唯一投递回执与按配对设备记录的阅读位置。
  `CREATE TABLE webhooks(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     role_id TEXT REFERENCES roles(id) ON DELETE SET NULL, name TEXT NOT NULL, merge_builds INTEGER NOT NULL, retired INTEGER NOT NULL DEFAULT 0,
     enabled INTEGER NOT NULL DEFAULT 1, revision INTEGER NOT NULL DEFAULT 1, secret_id TEXT NOT NULL REFERENCES secrets(id));
   CREATE INDEX webhook_project ON webhooks(project_id);
   CREATE TRIGGER webhook_role_retired BEFORE DELETE ON roles BEGIN UPDATE webhooks SET retired=1,enabled=0,revision=revision+1 WHERE role_id=OLD.id; END;
   CREATE TRIGGER webhook_secret_cleanup AFTER DELETE ON webhooks BEGIN DELETE FROM secrets WHERE id=OLD.secret_id; END;
   CREATE TABLE webhook_deliveries(id TEXT PRIMARY KEY,hook_id TEXT NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
     delivery_id TEXT NOT NULL, fingerprint TEXT NOT NULL, at INTEGER NOT NULL, status TEXT NOT NULL,
     build_hash TEXT, group_id TEXT NOT NULL, result TEXT NOT NULL, reference TEXT NOT NULL, UNIQUE(hook_id,delivery_id));
   CREATE INDEX webhook_build ON webhook_deliveries(hook_id,build_hash,at);
   CREATE INDEX webhook_group ON webhook_deliveries(group_id);
   CREATE TABLE brief_reads(device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
     project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, item_key TEXT NOT NULL, version TEXT NOT NULL,
     PRIMARY KEY(device_id,item_key,version)) WITHOUT ROWID;`,
  // v41：钩子最近一分钟的已认证请求在重启后继续计数；投递 ID 单独保存展示值。
  `CREATE TABLE webhook_requests(hook_id TEXT NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE, at INTEGER NOT NULL);
   CREATE INDEX webhook_request_window ON webhook_requests(hook_id,at);
   ALTER TABLE webhook_deliveries ADD COLUMN display_id TEXT NOT NULL DEFAULT '';
   ALTER TABLE webhook_deliveries ADD COLUMN is_terminal INTEGER NOT NULL DEFAULT 0;
   UPDATE webhook_deliveries SET is_terminal=1 WHERE result IN ('构建成功','构建失败','已取消');`,
];

export const SCHEMA_VERSION = MIGRATIONS.length;

export function openDb(file: string): Db {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const raw = new DatabaseSync(file);
  try { raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;'); }
  catch (error) { raw.close(); throw error; }

  // 语句缓存：同一条 SQL 只 prepare 一次
  const cache = new Map<string, ReturnType<DatabaseSync['prepare']>>();
  const stmt = (sql: string) => {
    let s = cache.get(sql);
    if (!s) { s = raw.prepare(sql); cache.set(sql, s); }
    return s;
  };
  let depth = 0;
  let notifications: (() => void)[] = [];
  const rollbackActions: (() => void)[] = [];
  function undoSideEffects(mark: number) {
    const failures: unknown[] = [];
    for (const undo of rollbackActions.splice(mark).reverse()) {
      try { undo(); } catch (error) { failures.push(error); }
    }
    if (failures.length) throw new AggregateError(failures, '事务回滚时无法恢复全部技能文件');
  }
  let publishing: (() => void)[] | null = null;
  function publish(batch: (() => void)[]) {
    if (publishing) { for (const fn of batch) publishing.push(fn); return; }
    publishing = batch;
    try {
      // 派生事件接在已提交批次之后，否则实时客户端可能按较大的 seq 跳过前面的事件。
      for (const notify of batch) { try { notify(); } catch { console.error('[db] 提交后的通知失败'); } }
    } finally { publishing = null; }
  }

  const db: Db = {
    get inTransaction() { return depth > 0; },
    run(sql, ...params) {
      const r = stmt(sql).run(...params);
      return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
    },
    get<T>(sql: string, ...params: SqlValue[]) { return stmt(sql).get(...params) as T | undefined; },
    all<T>(sql: string, ...params: SqlValue[]) { return stmt(sql).all(...params) as T[]; },
    exec(sql) { raw.exec(sql); },
    afterCommit(fn) { if (depth > 0) notifications.push(fn); else publish([fn]); },
    afterRollback(fn) {
      if (!depth) throw new Error('回滚操作必须登记在事务中');
      rollbackActions.push(fn);
    },
    tx(fn) {
      // 内层失败只回滚自己的修改与通知，调用方即使捕获错误也不会提交半次操作。
      if (depth > 0) {
        const savepoint = `aic_tx_${depth}`; const mark = notifications.length;
        const rollbackMark = rollbackActions.length;
        raw.exec(`SAVEPOINT ${savepoint}`); depth++;
        try { const result = fn(); raw.exec(`RELEASE SAVEPOINT ${savepoint}`); return result; }
        catch (e) { raw.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`); raw.exec(`RELEASE SAVEPOINT ${savepoint}`); notifications.length = mark; undoSideEffects(rollbackMark); throw e; }
        finally { depth--; }
      }
      raw.exec('BEGIN IMMEDIATE');
      depth = 1;
      let result: ReturnType<typeof fn>;
      try { result = fn(); raw.exec('COMMIT'); }
      catch (e) { raw.exec('ROLLBACK'); notifications = []; undoSideEffects(0); throw e; }
      finally { depth = 0; }
      rollbackActions.length = 0;
      const committed = notifications; notifications = [];
      publish(committed);
      return result;
    },
    close() { cache.clear(); raw.close(); },
  };
  try {
    migrate(db);
    try {
      for (const table of ['memory_fts','session_search_fts']) db.exec(`INSERT INTO ${table}(${table}) VALUES('integrity-check')`);
      if (!db.get<{complete:number}>(memoryIndexCounts)?.complete) throw new Error('全文索引条数与来源记录不一致');
    } catch {
      db.tx(() => {
        db.exec('DROP TABLE IF EXISTS memory_fts; DROP TABLE IF EXISTS session_search_fts;');
        db.exec(memoryIndexSql);
        db.exec(rebuildMemoryIndex);
      });
    }
  }
  catch (error) { db.close(); throw error; }
  return db;
}

function migrate(db: Db) {
  const cur = Number(db.get<{ user_version: number }>('PRAGMA user_version')?.user_version ?? 0);
  if (cur > MIGRATIONS.length) {
    throw new Error(`数据库版本 ${cur} 比当前程序支持的 ${MIGRATIONS.length} 新，请升级 AI Console`);
  }
  for (let v = cur; v < MIGRATIONS.length; v++) {
    db.tx(() => {
      db.exec(MIGRATIONS[v]!);
      if (v + 1 === 41) {
        // 分页迁移旧回执；带冒号的内部摘要与任何合法外部 ID 都不冲突。
        let cursor=0;
        for (;;) {
          const rows=db.all<{position:number;externalId:string}>('SELECT rowid AS position,delivery_id AS externalId FROM webhook_deliveries WHERE rowid>? ORDER BY rowid LIMIT 256',cursor);
          if (!rows.length) break;
          for (const row of rows) db.run('UPDATE webhook_deliveries SET delivery_id=?,display_id=? WHERE rowid=?',
            deliveryKey(row.externalId),deliveryLabel(db,row.externalId),row.position);
          cursor=rows[rows.length-1]!.position;
        }
      }
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
}
