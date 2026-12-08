/** 逐层还原旧库，保留旧任务、委派与自动化账本。 */
export const restoreV40 = 'DROP TABLE webhook_requests; ALTER TABLE webhook_deliveries DROP COLUMN display_id; ALTER TABLE webhook_deliveries DROP COLUMN is_terminal; PRAGMA user_version=40;';
export const restoreV39 = restoreV40 + 'DROP TRIGGER webhook_role_retired; DROP TABLE brief_reads; DROP TABLE webhook_deliveries; DROP TABLE webhooks; PRAGMA user_version=39;';
export const restoreV38 = restoreV39 + 'DROP TABLE room_inputs; DROP TABLE room_jobs; PRAGMA user_version=38;';
export const restoreV37 = restoreV38 + `DROP TABLE room_progress; DROP TABLE room_work_receipts; DROP TABLE room_questions;
  DROP TABLE room_attempts; DROP TABLE team_rounds; DROP INDEX team_request; ALTER TABLE task_links DROP COLUMN request_key; PRAGMA user_version=37;`;
export const restoreV36 = restoreV37 + 'DROP TABLE automation_runs; DROP TABLE automation_rules; PRAGMA user_version=36;';

/** 创建旧版本迁移样本时，移除后续结构，保留真实 v31 任务和事件。 */
export const restoreV31 = restoreV36 + `
  DROP TABLE workspace_file_reviews; DROP TABLE workspace_latest_turn; DROP TABLE diff_comments; DROP TABLE side_threads; DROP TABLE task_links; DROP TABLE room_rounds; DROP TABLE rooms;
  DROP INDEX idx_search_delta; DROP TRIGGER search_checkpoint_add; DROP TRIGGER search_checkpoint_remove;
  DROP TRIGGER search_handoff_add; DROP TRIGGER search_handoff_remove; DROP TRIGGER search_handoff_edit; DROP TRIGGER search_event_edit;
  DROP TRIGGER memory_add; DROP TRIGGER memory_edit; DROP TRIGGER memory_remove;
  DROP TRIGGER search_task_add; DROP TRIGGER search_task_edit; DROP TRIGGER search_task_remove;
  DROP TRIGGER search_event_add; DROP TRIGGER search_event_remove;
  DROP TABLE memory_fts; DROP TABLE session_search_fts;
  DROP TABLE memory_revisions; DROP TABLE memory_suggestions; DROP TABLE skill_proposals; DROP TABLE memory_entries;
  DROP INDEX idx_tasks_role; ALTER TABLE tasks DROP COLUMN role_id; ALTER TABLE tasks DROP COLUMN role_config;
  ALTER TABLE sessions DROP COLUMN memory_prefix; DROP TABLE role_servers; DROP TABLE role_skills; DROP TABLE roles; PRAGMA user_version=31;
`;
