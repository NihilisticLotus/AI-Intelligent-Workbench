// SQLite v32。全文索引是可重建的派生数据，原始事件与修订记录始终保留。
const eventTypes = "'message.user','message.done','tool.end'";
const excerpt = (row: string) => `substr(coalesce(json_extract(${row}.payload,'$.text'),json_extract(${row}.payload,'$.summary'),
  CASE WHEN ${row}.type='message.done' THEN (SELECT group_concat(chunk,'') FROM
    (SELECT json_extract(d.payload,'$.text') AS chunk FROM events d WHERE d.task_id=${row}.task_id AND d.session_id IS ${row}.session_id
    AND d.type='message.delta' AND d.replay=0 AND d.seq<${row}.seq AND json_extract(d.payload,'$.messageId')=json_extract(${row}.payload,'$.messageId')
    ORDER BY d.seq LIMIT 1000)) END,''),1,4000)`;

export const memoryIndexSql = `
  CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(title,content,tokenize='trigram');
  CREATE VIRTUAL TABLE IF NOT EXISTS session_search_fts USING fts5(task_id UNINDEXED, text,tokenize='trigram');
`;
/** FTS 自检只验证内部结构。部分还原后的索引可能自洽，但缺少来源记录。 */
export const memoryIndexCounts = `
  SELECT (SELECT count(*) FROM memory_fts) = (SELECT count(*) FROM memory_entries WHERE archived_at IS NULL)
    AND (SELECT count(*) FROM session_search_fts) = (
      (SELECT count(*) FROM tasks) + (SELECT count(*) FROM handoffs)
      + (SELECT count(*) FROM independent_checkpoints c JOIN sessions s ON s.id=c.session_id)
      + (SELECT count(*) FROM events WHERE replay=0 AND task_id IS NOT NULL AND type IN (${eventTypes}))
    ) AS complete
`;
export const rebuildMemoryIndex = `
  DELETE FROM memory_fts;
  INSERT INTO memory_fts(rowid,title,content) SELECT rowid,title,content FROM memory_entries WHERE archived_at IS NULL;
  DELETE FROM session_search_fts;
  INSERT INTO session_search_fts(rowid,task_id,text) SELECT -3*rowid,id,title||char(10)||substr(prompt,1,4000) FROM tasks;
  INSERT INTO session_search_fts(rowid,task_id,text) SELECT -3*c.rowid-1,s.task_id,substr(c.summary,1,4000)
    FROM independent_checkpoints c JOIN sessions s ON s.id=c.session_id;
  INSERT INTO session_search_fts(rowid,task_id,text) SELECT -3*rowid-2,task_id,substr(content_md,1,4000) FROM handoffs;
  INSERT INTO session_search_fts(rowid,task_id,text)
    SELECT seq,task_id,${excerpt('events')} FROM events WHERE replay=0 AND task_id IS NOT NULL AND type IN (${eventTypes});
`;
export const memoryMigration = `
  CREATE TABLE roles(id TEXT PRIMARY KEY, config TEXT NOT NULL);
  CREATE TABLE role_skills(role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,position INTEGER NOT NULL,PRIMARY KEY(role_id,skill_id));
  CREATE INDEX idx_role_skills_target ON role_skills(skill_id);
  CREATE TABLE role_servers(role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    server_id TEXT NOT NULL REFERENCES mcp_servers(id) ON DELETE CASCADE,position INTEGER NOT NULL,PRIMARY KEY(role_id,server_id));
  CREATE INDEX idx_role_servers_target ON role_servers(server_id);
  ALTER TABLE tasks ADD COLUMN role_id TEXT REFERENCES roles(id) ON DELETE SET NULL;
  ALTER TABLE tasks ADD COLUMN role_config TEXT;
  CREATE INDEX idx_tasks_role ON tasks(role_id);
  ALTER TABLE sessions ADD COLUMN memory_prefix TEXT;
  CREATE TABLE memory_entries(id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    category TEXT NOT NULL CHECK(category IN ('project_rule','producer_pref','pitfall_tool','reusable_playbook')),
    title TEXT NOT NULL, content TEXT NOT NULL, content_hash TEXT NOT NULL, links_json TEXT NOT NULL,
    hit_count INTEGER NOT NULL DEFAULT 0, last_used_at INTEGER, archived_at INTEGER, updated_at INTEGER NOT NULL,
    CHECK((category='producer_pref')=(project_id IS NULL)));
  CREATE INDEX idx_memory_scope ON memory_entries(project_id, archived_at, title);
  CREATE TABLE memory_revisions(id INTEGER PRIMARY KEY AUTOINCREMENT, entry_id TEXT NOT NULL REFERENCES memory_entries(id) ON DELETE CASCADE,
    action TEXT NOT NULL,title TEXT NOT NULL,before_json TEXT,undo_of INTEGER UNIQUE REFERENCES memory_revisions(id),at INTEGER NOT NULL);
  CREATE INDEX idx_revision_entry ON memory_revisions(entry_id,id DESC);
  CREATE TABLE memory_suggestions(id TEXT PRIMARY KEY,task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    draft TEXT NOT NULL,content_hash TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending', UNIQUE(task_id,content_hash));
  CREATE TABLE skill_proposals(id TEXT PRIMARY KEY, task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
    memory_id TEXT REFERENCES memory_entries(id) ON DELETE CASCADE, target_id TEXT, base_hash TEXT,
    name TEXT NOT NULL, before_text TEXT NOT NULL,markdown TEXT NOT NULL, scan_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft', result_id TEXT, result_hash TEXT);
  CREATE INDEX idx_proposals_task ON skill_proposals(task_id,status);
  CREATE INDEX idx_search_delta ON events(task_id,session_id,json_extract(payload,'$.messageId'),seq) WHERE type='message.delta' AND replay=0;
  ${memoryIndexSql}
  ${rebuildMemoryIndex}
  CREATE TRIGGER memory_add AFTER INSERT ON memory_entries WHEN new.archived_at IS NULL BEGIN
    INSERT INTO memory_fts(rowid,title,content) VALUES(new.rowid,new.title,new.content); END;
  CREATE TRIGGER memory_edit AFTER UPDATE OF title,content,archived_at ON memory_entries BEGIN
    DELETE FROM memory_fts WHERE rowid=old.rowid;
    INSERT INTO memory_fts(rowid,title,content) SELECT new.rowid,new.title,new.content WHERE new.archived_at IS NULL; END;
  CREATE TRIGGER memory_remove AFTER DELETE ON memory_entries BEGIN DELETE FROM memory_fts WHERE rowid=old.rowid; END;
  CREATE TRIGGER search_task_add AFTER INSERT ON tasks BEGIN
    INSERT INTO session_search_fts(rowid,task_id,text) VALUES(-3*new.rowid,new.id,new.title||char(10)||substr(new.prompt,1,4000)); END;
  CREATE TRIGGER search_task_edit AFTER UPDATE OF title,prompt ON tasks BEGIN
    UPDATE session_search_fts SET text=new.title||char(10)||substr(new.prompt,1,4000) WHERE rowid=-3*new.rowid; END;
  CREATE TRIGGER search_task_remove AFTER DELETE ON tasks BEGIN DELETE FROM session_search_fts WHERE task_id=old.id; END;
  CREATE TRIGGER search_checkpoint_add AFTER INSERT ON independent_checkpoints BEGIN
    INSERT INTO session_search_fts(rowid,task_id,text) SELECT -3*new.rowid-1,task_id,substr(new.summary,1,4000) FROM sessions WHERE id=new.session_id; END;
  CREATE TRIGGER search_checkpoint_remove AFTER DELETE ON independent_checkpoints BEGIN DELETE FROM session_search_fts WHERE rowid=-3*old.rowid-1; END;
  CREATE TRIGGER search_handoff_add AFTER INSERT ON handoffs BEGIN
    INSERT INTO session_search_fts(rowid,task_id,text) VALUES(-3*new.rowid-2,new.task_id,substr(new.content_md,1,4000)); END;
  CREATE TRIGGER search_handoff_edit AFTER UPDATE OF content_md ON handoffs BEGIN
    UPDATE session_search_fts SET text=substr(new.content_md,1,4000) WHERE rowid=-3*new.rowid-2; END;
  CREATE TRIGGER search_handoff_remove AFTER DELETE ON handoffs BEGIN DELETE FROM session_search_fts WHERE rowid=-3*old.rowid-2; END;
  CREATE TRIGGER search_event_edit AFTER UPDATE OF replay,payload,type,task_id,session_id ON events BEGIN
    DELETE FROM session_search_fts WHERE rowid=old.seq;
    INSERT INTO session_search_fts(rowid,task_id,text) SELECT new.seq,new.task_id,${excerpt('new')}
      WHERE new.replay=0 AND new.task_id IS NOT NULL AND new.type IN (${eventTypes}); END;
  CREATE TRIGGER search_event_add AFTER INSERT ON events WHEN new.replay=0 AND new.task_id IS NOT NULL AND new.type IN (${eventTypes}) BEGIN
    INSERT INTO session_search_fts(rowid,task_id,text) VALUES(new.seq,new.task_id,${excerpt('new')}); END;
  CREATE TRIGGER search_event_remove AFTER DELETE ON events WHEN old.type IN (${eventTypes}) BEGIN
    DELETE FROM session_search_fts WHERE rowid=old.seq; END;
`;
