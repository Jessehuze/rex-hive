import Database from "better-sqlite3";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { guardAbi } from "./abi.js";
import { guardStoreDir } from "./dataDir.js";
import { maybeBackupBeforeMigrations } from "./backup.js";
import { errorMessage } from "./errors.js";

export const dataDir = guardStoreDir();
mkdirSync(dataDir, { recursive: true });

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

guardAbi();
const storePath = join(dataDir, "hive.db");
export const db = new Database(storePath);

const openedInode = statSync(storePath).ino;
let storeReplacedLatch = false;

export function storeReplaced(): boolean {
  if (storeReplacedLatch) return true;
  let current: number;
  try {
    current = statSync(storePath).ino;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTDIR") return false;
    storeReplacedLatch = true;
    return true;
  }
  if (current !== openedInode) storeReplacedLatch = true;
  return storeReplacedLatch;
}

db.pragma("busy_timeout = 5000");

for (let attempt = 0; ; attempt++) {
  try {
    db.pragma("journal_mode = WAL");
    break;
  } catch (e) {
    if (attempt >= 40 || !(e instanceof Error) || !/database is locked/.test(e.message)) throw e;
    sleepSync(25);
  }
}
db.pragma("foreign_keys = ON");

export const MIGRATIONS: string[] = [
  `
CREATE TABLE projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  path TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE actors (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'human',
  last_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE scratchpads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 1,
  tags TEXT NOT NULL DEFAULT '[]',
  archived INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_scratchpads_project ON scratchpads(project_id, archived, name);
CREATE UNIQUE INDEX idx_scratchpads_active_name
  ON scratchpads(project_id, name) WHERE archived = 0;

CREATE TABLE todos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('high', 'medium', 'low')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'backlog', 'completed')),
  locked_by TEXT REFERENCES actors(id) ON DELETE SET NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_todos_project ON todos(project_id, status, updated_at DESC);

CREATE TABLE todo_blockers (
  todo_id INTEGER NOT NULL REFERENCES todos(id) ON DELETE CASCADE,
  blocker_id INTEGER NOT NULL REFERENCES todos(id) ON DELETE CASCADE,
  PRIMARY KEY (todo_id, blocker_id),
  CHECK (todo_id != blocker_id)
);
CREATE INDEX idx_todo_blockers_blocker ON todo_blockers(blocker_id);

CREATE TABLE todo_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  todo_id INTEGER NOT NULL REFERENCES todos(id) ON DELETE CASCADE,
  author TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_todo_comments_todo ON todo_comments(todo_id, created_at);

CREATE TABLE kv (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT,
  PRIMARY KEY (project_id, key)
);

CREATE TABLE locks (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  lock_key TEXT NOT NULL,
  owner TEXT NOT NULL REFERENCES actors(id),
  acquired_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  PRIMARY KEY (project_id, lock_key)
);
`,
  `
CREATE TABLE agents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  tmux_target TEXT NOT NULL DEFAULT '',
  command TEXT NOT NULL,
  cwd TEXT NOT NULL,
  parent_actor_id TEXT,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'closed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT
);
CREATE INDEX idx_agents_project ON agents(project_id, status);
`,

  `
ALTER TABLE agents ADD COLUMN agent_state TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE agents ADD COLUMN state_changed_at TEXT;
ALTER TABLE actors ADD COLUMN tmux_pane TEXT;

CREATE TABLE timers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  owner TEXT NOT NULL,
  body TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'delay' CHECK (kind IN ('delay', 'idle_any', 'idle_all')),
  watch TEXT NOT NULL DEFAULT '[]',
  deliver_actor TEXT NOT NULL,
  deliver_pane TEXT NOT NULL,
  due_at TEXT,
  max_wait_at TEXT,
  repeat_every_ms INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  fired_at TEXT,
  cancelled_at TEXT,
  fire_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_timers_active ON timers(project_id, kind)
  WHERE cancelled_at IS NULL;
`,
  `
ALTER TABLE agents ADD COLUMN kind TEXT NOT NULL DEFAULT 'agent';

CREATE TABLE command_trust (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  config_hash TEXT NOT NULL,
  trusted_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (project_id, name, config_hash)
);
`,

  `
UPDATE agents
   SET name = name || '-' || id
 WHERE status = 'running'
   AND EXISTS (
     SELECT 1 FROM agents AS other
      WHERE other.project_id = agents.project_id
        AND other.status = 'running'
        AND other.name = agents.name COLLATE NOCASE
        AND other.id < agents.id
   );

CREATE UNIQUE INDEX idx_agents_running_name
  ON agents(project_id, name COLLATE NOCASE) WHERE status = 'running';
`,

  `
CREATE TABLE agent_state_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id TEXT NOT NULL,
  event TEXT NOT NULL,
  state TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now'))
);
-- (actor_id, id) is for the human forensic query, which is this table's whole
-- purpose: "show me every state this worker was recorded in, in order, with the
-- event and payload that decided it". Nothing in src/ reads it, deliberately.
-- Named here so it does not read as an index nobody uses.
CREATE INDEX idx_agent_state_log_actor ON agent_state_log(actor_id, id);
CREATE INDEX idx_agent_state_log_created ON agent_state_log(created_at);
`,

  `
ALTER TABLE timers ADD COLUMN typed_at TEXT;
ALTER TABLE timers ADD COLUMN held_at TEXT;
ALTER TABLE timers ADD COLUMN held_reason TEXT;
ALTER TABLE timers ADD COLUMN confirmed_at TEXT;
`,

  `
ALTER TABLE timers ADD COLUMN typed_busy INTEGER;
`,

  `
ALTER TABLE agents ADD COLUMN tmux_socket TEXT NOT NULL DEFAULT '';
`,

  `
CREATE INDEX idx_agents_actor_id ON agents(actor_id);
`,

  `
ALTER TABLE todos ADD COLUMN archived_at TEXT;
`,

  `
CREATE TABLE dashboard_meta (
  project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  last_attempt_at TEXT,
  last_mark TEXT
);
`,

  `
CREATE TABLE wake_block_notices (
  timer_id INTEGER NOT NULL REFERENCES timers(id) ON DELETE CASCADE,
  agent_id INTEGER NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  blocked_since TEXT NOT NULL,
  notified_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (timer_id, agent_id, blocked_since)
);
`,

  `
ALTER TABLE timers ADD COLUMN watch_scope TEXT;
ALTER TABLE timers ADD COLUMN parent_timer_id INTEGER REFERENCES timers(id) ON DELETE CASCADE;
CREATE INDEX idx_timers_parent ON timers(parent_timer_id) WHERE parent_timer_id IS NOT NULL;

CREATE TABLE wake_idle_notices (
  timer_id INTEGER NOT NULL REFERENCES timers(id) ON DELETE CASCADE,
  agent_id INTEGER NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  condition TEXT NOT NULL,
  episode TEXT NOT NULL,
  notice_timer_id INTEGER,
  notified_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (timer_id, agent_id, condition, episode)
);
`,

  `
CREATE INDEX idx_wake_idle_notices_notified ON wake_idle_notices(notified_at);
`,

  `
CREATE TRIGGER guard_scratchpads_content_update
BEFORE UPDATE ON scratchpads
FOR EACH ROW
WHEN NEW.content IS NOT OLD.content AND NEW.updated_at IS NOT datetime('now')
BEGIN
  SELECT RAISE(ABORT, 'Refused: this UPDATE changes scratchpads.content but leaves updated_at unchanged, which every hive pad tool (pad_write, pad_edit, pad_append) stamps in the same statement. To overwrite a large pad, use hive pad <name> --save <file>, which does this correctly. If you must run SQL directly, address the row BY PRIMARY KEY (id), never by name: pad names are unique per project, not globally, so a name-only WHERE clause matches every project''s pad with that name and silently overwrites the wrong project''s data.');
END;

CREATE TRIGGER guard_todos_content_update
BEFORE UPDATE ON todos
FOR EACH ROW
WHEN (NEW.title IS NOT OLD.title OR NEW.body IS NOT OLD.body) AND NEW.updated_at IS NOT datetime('now')
BEGIN
  SELECT RAISE(ABORT, 'Refused: this UPDATE changes todos.title or todos.body but leaves updated_at unchanged, which todo_update stamps in the same statement. Use todo_update, or if you must run SQL directly, address the row BY PRIMARY KEY (id) and stamp updated_at yourself.');
END;

CREATE TRIGGER guard_kv_content_update
BEFORE UPDATE ON kv
FOR EACH ROW
WHEN NEW.value IS NOT OLD.value AND NEW.updated_at IS NOT datetime('now')
BEGIN
  SELECT RAISE(ABORT, 'Refused: this UPDATE changes kv.value but leaves updated_at unchanged, which kv_set stamps in the same statement. kv''s primary key is (project_id, key), not key alone: a key-only WHERE clause matches every project''s row with that key. Use kv_set, or if you must run SQL directly, filter on project_id too and stamp updated_at yourself.');
END;
`,

  `
ALTER TABLE agents ADD COLUMN pane_pid TEXT NOT NULL DEFAULT '';
`,

  `
ALTER TABLE agents ADD COLUMN session_id TEXT NOT NULL DEFAULT '';
`,

  `
ALTER TABLE agents ADD COLUMN parked_at TEXT NOT NULL DEFAULT '';
ALTER TABLE agents ADD COLUMN parked_branch TEXT NOT NULL DEFAULT '';
`,

  `
ALTER TABLE agents ADD COLUMN resumed_at TEXT NOT NULL DEFAULT '';
`,

  `
ALTER TABLE todos ADD COLUMN slug TEXT NOT NULL DEFAULT '';
`,

  `
ALTER TABLE timers ADD COLUMN typed_seen TEXT;
`,

  `
ALTER TABLE timers ADD COLUMN first_held_at TEXT;
`,

  `
CREATE TABLE agent_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL,
  from_actor TEXT NOT NULL,
  from_name TEXT NOT NULL,
  to_agent_id INTEGER NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now'))
);
-- AUTOINCREMENT is load-bearing, not decoration: sqlite_sequence keeps the highest id ever
-- issued even after the janitor deletes every row, and that is the only thing that lets
-- agent_message_get tell a PRUNED id from one that never existed (src/leadMessage.ts).
CREATE INDEX idx_agent_messages_project ON agent_messages(project_id, id);
`,

  `
ALTER TABLE agents ADD COLUMN codex_home TEXT NOT NULL DEFAULT '';
`,

  `
ALTER TABLE agents ADD COLUMN exit_tail TEXT NOT NULL DEFAULT '';
`,

  `
ALTER TABLE agents ADD COLUMN transcript_path TEXT NOT NULL DEFAULT '';
`,

  `
ALTER TABLE scratchpads RENAME TO pads;

DROP INDEX idx_scratchpads_project;
DROP INDEX idx_scratchpads_active_name;
CREATE INDEX idx_pads_project ON pads(project_id, archived, name);
CREATE UNIQUE INDEX idx_pads_active_name
  ON pads(project_id, name) WHERE archived = 0;

DROP TRIGGER guard_scratchpads_content_update;
CREATE TRIGGER guard_pads_content_update
BEFORE UPDATE ON pads
FOR EACH ROW
WHEN NEW.content IS NOT OLD.content AND NEW.updated_at IS NOT datetime('now')
BEGIN
  SELECT RAISE(ABORT, 'Refused: this UPDATE changes pads.content but leaves updated_at unchanged, which every hive pad tool (pad_write, pad_edit, pad_append) stamps in the same statement. To overwrite a large pad, use hive pad <name> --save <file>, which does this correctly. If you must run SQL directly, address the row BY PRIMARY KEY (id), never by name: pad names are unique per project, not globally, so a name-only WHERE clause matches every project''s pad with that name and silently overwrites the wrong project''s data.');
END;
`,

  `
ALTER TABLE locks RENAME TO leases;
`,

  `
DROP INDEX idx_timers_active;
DROP INDEX idx_timers_parent;

ALTER TABLE timers RENAME TO wakes;
ALTER TABLE wakes RENAME COLUMN parent_timer_id TO parent_wake_id;
ALTER TABLE wake_idle_notices RENAME COLUMN timer_id TO wake_id;
ALTER TABLE wake_idle_notices RENAME COLUMN notice_timer_id TO notice_wake_id;
ALTER TABLE wake_block_notices RENAME COLUMN timer_id TO wake_id;

CREATE INDEX idx_wakes_active ON wakes(project_id, kind)
  WHERE cancelled_at IS NULL;
CREATE INDEX idx_wakes_parent ON wakes(parent_wake_id) WHERE parent_wake_id IS NOT NULL;
`,

  `
ALTER TABLE agents ADD COLUMN model TEXT;
ALTER TABLE agents ADD COLUMN extra_args TEXT;
`,

  `
CREATE TABLE lead_turn_state (
  agent_id INTEGER PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE,
  pane_pid TEXT NOT NULL DEFAULT '',
  session_id TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'unknown' CHECK (state IN ('unknown', 'working', 'idle')),
  idle_seq INTEGER NOT NULL DEFAULT 0,
  last_event TEXT NOT NULL DEFAULT '',
  changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now'))
);

CREATE TABLE lead_idle_subscriptions (
  wake_id INTEGER PRIMARY KEY REFERENCES wakes(id) ON DELETE CASCADE,
  target_project_id INTEGER NOT NULL,
  agent_id INTEGER NOT NULL,
  pane_pid TEXT NOT NULL,
  session_id TEXT NOT NULL DEFAULT '',
  baseline_idle_seq INTEGER NOT NULL DEFAULT 0,
  terminal_reason TEXT
);
`,

  `
CREATE TABLE queen_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id TEXT NOT NULL,
  home_project_id INTEGER NOT NULL,
  target_project_id INTEGER NOT NULL,
  operation TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id INTEGER NOT NULL CHECK(resource_id > 0),
  summary TEXT NOT NULL CHECK(length(summary) <= 160),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f','now')),
  CHECK(home_project_id != target_project_id)
);
CREATE INDEX idx_queen_audit_target ON queen_audit(target_project_id, id);
`,

  `
ALTER TABLE agents ADD COLUMN claude_messaging_socket TEXT NOT NULL DEFAULT '';
ALTER TABLE agents ADD COLUMN claude_messaging_pane_pid TEXT NOT NULL DEFAULT '';
ALTER TABLE wakes ADD COLUMN delivery_method TEXT;
ALTER TABLE wakes ADD COLUMN socket_attempt_at TEXT;
ALTER TABLE wakes ADD COLUMN socket_delivery_note TEXT;
`,
  `ALTER TABLE wakes ADD COLUMN delivered_by TEXT;`,

  `
ALTER TABLE agent_messages ADD COLUMN delivery_status TEXT;
ALTER TABLE agent_messages ADD COLUMN delivery_method TEXT;
ALTER TABLE agent_messages ADD COLUMN socket_attempt_at TEXT;
ALTER TABLE agent_messages ADD COLUMN confirmed_at TEXT;
ALTER TABLE agent_messages ADD COLUMN fallback_claimed_at TEXT;
ALTER TABLE agent_messages ADD COLUMN typed_at TEXT;
ALTER TABLE agent_messages ADD COLUMN delivery_note TEXT;
ALTER TABLE agent_messages ADD COLUMN target_identity TEXT;
ALTER TABLE agent_messages ADD COLUMN sender_tag TEXT;
CREATE INDEX idx_agent_messages_delivery ON agent_messages(delivery_status, id) WHERE delivery_status IS NOT NULL;
`,

  `ALTER TABLE agents ADD COLUMN todo_id INTEGER REFERENCES todos(id) ON DELETE SET NULL;`,

  `
ALTER TABLE lead_turn_state ADD COLUMN snapshot_pane_pid TEXT NOT NULL DEFAULT '';
ALTER TABLE lead_turn_state ADD COLUMN snapshot_session_id TEXT NOT NULL DEFAULT '';
ALTER TABLE lead_turn_state ADD COLUMN prompt_seq INTEGER NOT NULL DEFAULT 0;
ALTER TABLE lead_turn_state ADD COLUMN human_prompt_seq INTEGER NOT NULL DEFAULT 0;
ALTER TABLE lead_turn_state ADD COLUMN human_prompt_at TEXT;
ALTER TABLE lead_turn_state ADD COLUMN transcript_path TEXT NOT NULL DEFAULT '';
ALTER TABLE lead_turn_state ADD COLUMN stop_prompt_seq INTEGER;
ALTER TABLE lead_turn_state ADD COLUMN stop_background TEXT;
ALTER TABLE lead_turn_state ADD COLUMN stop_at TEXT;

CREATE TABLE lead_handoffs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  lead_agent_id INTEGER NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  pane_target TEXT NOT NULL,
  tmux_socket TEXT NOT NULL DEFAULT '',
  predecessor_pane_pid TEXT NOT NULL,
  predecessor_session_id TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('warn', 'stop')),
  state TEXT NOT NULL CHECK (state IN ('pending', 'wind_down', 'requested', 'grace', 'postponed',
    'respawning', 'started', 'completed', 'failed', 'ambiguous')),
  pass INTEGER NOT NULL DEFAULT 1,
  request_reason TEXT CHECK (request_reason IN ('warn', 'stop')),
  pass_started_at TEXT,
  request_wake_id INTEGER,
  attempt INTEGER NOT NULL DEFAULT 0,
  owner_token TEXT,
  owner_pid INTEGER,
  grace_seconds INTEGER,
  grace_started_at TEXT,
  human_prompt_baseline INTEGER,
  pad_id INTEGER,
  pad_revision INTEGER,
  pad_length INTEGER,
  pad_sha256 TEXT,
  respawn_claimed_at TEXT,
  predecessor_turns INTEGER,
  hold_since TEXT,
  hold_released_at TEXT,
  blocked_reason TEXT,
  successor_pane_pid TEXT,
  successor_session_id TEXT,
  delivered_pad_id INTEGER,
  delivered_pad_revision INTEGER,
  started_at TEXT,
  completed_at TEXT,
  failure TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now'))
);
CREATE UNIQUE INDEX idx_lead_handoffs_epoch
  ON lead_handoffs(project_id, lead_agent_id, predecessor_pane_pid, predecessor_session_id);
CREATE UNIQUE INDEX idx_lead_handoffs_active
  ON lead_handoffs(lead_agent_id) WHERE state NOT IN ('completed', 'failed');
`,

  `
CREATE TRIGGER fence_handoff_held_claim
BEFORE UPDATE OF fire_count, delivery_method ON wakes
FOR EACH ROW
WHEN (NEW.fire_count > OLD.fire_count
      OR (NEW.delivery_method IS 'pty-after-socket-timeout'
          AND OLD.delivery_method IS NOT 'pty-after-socket-timeout'
          AND NEW.typed_at IS NULL))
  AND EXISTS (
    SELECT 1 FROM lead_handoffs h
     WHERE h.lead_agent_id = (SELECT a.id FROM agents a
                               WHERE a.actor_id = NEW.deliver_actor
                               ORDER BY (a.status = 'running') DESC,
                                        a.id DESC
                               LIMIT 1)
       AND h.state NOT IN ('completed', 'failed')
       AND h.request_wake_id IS NOT NEW.id
       AND (h.state = 'grace'
            OR (h.hold_released_at IS NULL AND (
                  h.state IN ('respawning', 'ambiguous', 'wind_down')
                  OR (h.state = 'requested'
                      AND (h.reason = 'stop' OR h.pass >= 2))
                  OR (h.state = 'postponed' AND h.reason = 'stop'))))
       AND (julianday('now') - julianday(h.updated_at)) * 86400 < 3600)
BEGIN
  SELECT RAISE(IGNORE);
END;
`,

  `DROP TRIGGER fence_handoff_held_claim;`,

  `
CREATE TRIGGER fence_handoff_held_claim
BEFORE UPDATE OF fire_count, delivery_method ON wakes
FOR EACH ROW
WHEN (NEW.fire_count > OLD.fire_count
      OR (NEW.delivery_method IS 'pty-after-socket-timeout'
          AND OLD.delivery_method IS NOT 'pty-after-socket-timeout'
          AND NEW.typed_at IS NULL))
  AND EXISTS (
    SELECT 1 FROM lead_handoffs h
     WHERE h.lead_agent_id = (SELECT a.id FROM agents a
                               WHERE a.actor_id = NEW.deliver_actor
                               ORDER BY (a.status = 'running') DESC,
                                        a.id DESC
                               LIMIT 1)
       AND h.state NOT IN ('completed', 'failed')
       AND h.request_wake_id IS NOT NEW.id
       AND (h.state IN ('grace', 'started')
            OR (h.hold_released_at IS NULL AND (
                  h.state IN ('respawning', 'ambiguous', 'wind_down')
                  OR (h.state = 'requested'
                      AND (h.reason = 'stop' OR h.pass >= 2))
                  OR (h.state = 'postponed' AND h.reason = 'stop'))))
       AND (julianday('now') - julianday(h.updated_at)) * 86400 < 3600)
BEGIN
  SELECT RAISE(IGNORE);
END;
`,
  `
CREATE TABLE questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  asker TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('choice', 'free_text')),
  question TEXT NOT NULL CHECK (trim(question) != ''),
  header TEXT NOT NULL CHECK (trim(header) != ''),
  options TEXT,
  default_answer TEXT NOT NULL CHECK (trim(default_answer) != ''),
  ref_kind TEXT CHECK (ref_kind IN ('todo', 'pr')),
  ref_number INTEGER CHECK (ref_number > 0),
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'answered', 'defaulted', 'withdrawn')),
  answer TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT NOT NULL,
  answered_by TEXT,
  CHECK ((ref_kind IS NULL) = (ref_number IS NULL)),
  CHECK ((kind = 'choice') = (options IS NOT NULL))
);
CREATE UNIQUE INDEX idx_questions_pending_ref ON questions(project_id, ref_kind, ref_number)
  WHERE state = 'pending' AND ref_kind IS NOT NULL;
CREATE INDEX idx_questions_project_state ON questions(project_id, state, id);
`,

  `
ALTER TABLE queen_audit ADD COLUMN outcome TEXT NOT NULL DEFAULT 'confirmed'
  CHECK (outcome IN ('confirmed', 'refused'));
ALTER TABLE queen_audit ADD COLUMN problem TEXT NOT NULL DEFAULT '';
`,
  `
ALTER TABLE agents ADD COLUMN pane_started_at TEXT;
`,
  `
DROP TRIGGER fence_handoff_held_claim;
CREATE TRIGGER fence_handoff_held_claim
BEFORE UPDATE OF fire_count, delivery_method ON wakes
FOR EACH ROW
WHEN (NEW.fire_count > OLD.fire_count
      OR (NEW.delivery_method IS 'pty-after-socket-timeout'
          AND OLD.delivery_method IS NOT 'pty-after-socket-timeout'
          AND NEW.typed_at IS NULL))
  AND EXISTS (
    SELECT 1 FROM lead_handoffs h
     WHERE h.lead_agent_id = (SELECT a.id FROM agents a
                               WHERE a.actor_id = NEW.deliver_actor
                               ORDER BY (a.status = 'running') DESC,
                                        a.id DESC
                               LIMIT 1)
       AND h.state NOT IN ('completed', 'failed')
       AND h.request_wake_id IS NOT NEW.id
       AND (
            (h.state = 'grace'
             AND h.hold_released_at IS NULL
             AND h.grace_started_at IS NOT NULL
             AND (julianday('now') - julianday(h.grace_started_at)) * 86400 < 900)
            OR ((h.state IN ('grace', 'started')
                 OR (h.hold_released_at IS NULL AND (
                       h.state IN ('respawning', 'ambiguous', 'wind_down')
                       OR (h.state = 'requested'
                           AND (h.reason = 'stop' OR h.pass >= 2))
                       OR (h.state = 'postponed' AND h.reason = 'stop'))))
                AND h.state <> 'grace'
                AND (julianday('now') - julianday(h.updated_at)) * 86400 < 3600)
       ))
BEGIN
  SELECT RAISE(IGNORE);
END;
`,
  `
ALTER TABLE agents ADD COLUMN recovery_state TEXT NOT NULL DEFAULT ''
  CHECK (recovery_state IN ('', 'pending', 'excluded'));
`,
  `
CREATE TABLE agent_usage_limits (
  agent_id INTEGER PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  harness TEXT NOT NULL CHECK (harness IN ('claude', 'codex')),
  pane_pid TEXT NOT NULL,
  session_id TEXT NOT NULL,
  signal_key TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  reset_at TEXT,
  expires_at TEXT NOT NULL,
  released_at TEXT,
  continue_claimed_at TEXT
);
CREATE INDEX idx_agent_usage_limits_gate ON agent_usage_limits(project_id, harness, expires_at)
  WHERE released_at IS NULL;
`,
  `
ALTER TABLE agents ADD COLUMN forked_from_agent_id INTEGER REFERENCES agents(id);
ALTER TABLE agents ADD COLUMN forked_from_session_id TEXT NOT NULL DEFAULT '';
`,
  `
DROP TRIGGER fence_handoff_held_claim;
CREATE TABLE lead_handoffs_manual (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  lead_agent_id INTEGER NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  pane_target TEXT NOT NULL,
  tmux_socket TEXT NOT NULL DEFAULT '',
  predecessor_pane_pid TEXT NOT NULL,
  predecessor_session_id TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('warn', 'stop', 'manual')),
  state TEXT NOT NULL CHECK (state IN ('pending', 'wind_down', 'requested', 'grace', 'postponed',
    'respawning', 'started', 'completed', 'failed', 'ambiguous')),
  pass INTEGER NOT NULL DEFAULT 1,
  request_reason TEXT CHECK (request_reason IN ('warn', 'stop', 'manual')),
  pass_started_at TEXT,
  request_wake_id INTEGER,
  attempt INTEGER NOT NULL DEFAULT 0,
  owner_token TEXT,
  owner_pid INTEGER,
  grace_seconds INTEGER,
  grace_started_at TEXT,
  human_prompt_baseline INTEGER,
  pad_id INTEGER,
  pad_revision INTEGER,
  pad_length INTEGER,
  pad_sha256 TEXT,
  respawn_claimed_at TEXT,
  predecessor_turns INTEGER,
  hold_since TEXT,
  hold_released_at TEXT,
  blocked_reason TEXT,
  successor_pane_pid TEXT,
  successor_session_id TEXT,
  delivered_pad_id INTEGER,
  delivered_pad_revision INTEGER,
  started_at TEXT,
  completed_at TEXT,
  failure TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now'))
);
INSERT INTO lead_handoffs_manual (
  id, project_id, lead_agent_id, pane_target, tmux_socket, predecessor_pane_pid,
  predecessor_session_id, reason, state, pass, request_reason, pass_started_at, request_wake_id,
  attempt, owner_token, owner_pid, grace_seconds, grace_started_at, human_prompt_baseline, pad_id,
  pad_revision, pad_length, pad_sha256, respawn_claimed_at, predecessor_turns, hold_since,
  hold_released_at, blocked_reason, successor_pane_pid, successor_session_id, delivered_pad_id,
  delivered_pad_revision, started_at, completed_at, failure, created_at, updated_at)
SELECT
  id, project_id, lead_agent_id, pane_target, tmux_socket, predecessor_pane_pid,
  predecessor_session_id, reason, state, pass, request_reason, pass_started_at, request_wake_id,
  attempt, owner_token, owner_pid, grace_seconds, grace_started_at, human_prompt_baseline, pad_id,
  pad_revision, pad_length, pad_sha256, respawn_claimed_at, predecessor_turns, hold_since,
  hold_released_at, blocked_reason, successor_pane_pid, successor_session_id, delivered_pad_id,
  delivered_pad_revision, started_at, completed_at, failure, created_at, updated_at
FROM lead_handoffs;
UPDATE sqlite_sequence
   SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'lead_handoffs'), 0))
 WHERE name = 'lead_handoffs_manual';
DROP TABLE lead_handoffs;
ALTER TABLE lead_handoffs_manual RENAME TO lead_handoffs;
CREATE UNIQUE INDEX idx_lead_handoffs_epoch
  ON lead_handoffs(project_id, lead_agent_id, predecessor_pane_pid, predecessor_session_id);
CREATE UNIQUE INDEX idx_lead_handoffs_active
  ON lead_handoffs(lead_agent_id) WHERE state NOT IN ('completed', 'failed');
CREATE TRIGGER fence_handoff_held_claim
BEFORE UPDATE OF fire_count, delivery_method ON wakes
FOR EACH ROW
WHEN (NEW.fire_count > OLD.fire_count
      OR (NEW.delivery_method IS 'pty-after-socket-timeout'
          AND OLD.delivery_method IS NOT 'pty-after-socket-timeout'
          AND NEW.typed_at IS NULL))
  AND EXISTS (
    SELECT 1 FROM lead_handoffs h
     WHERE h.lead_agent_id = (SELECT a.id FROM agents a
                               WHERE a.actor_id = NEW.deliver_actor
                               ORDER BY (a.status = 'running') DESC,
                                        a.id DESC
                               LIMIT 1)
       AND h.state NOT IN ('completed', 'failed')
       AND h.request_wake_id IS NOT NEW.id
       AND (
            (h.state = 'grace'
             AND h.hold_released_at IS NULL
             AND h.grace_started_at IS NOT NULL
             AND (julianday('now') - julianday(h.grace_started_at)) * 86400 < 900)
            OR ((h.state IN ('grace', 'started')
                 OR (h.hold_released_at IS NULL AND (
                       h.state IN ('respawning', 'ambiguous', 'wind_down')
                       OR (h.state = 'requested'
                           AND (h.reason = 'stop' OR h.pass >= 2))
                       OR (h.state = 'postponed' AND h.reason = 'stop'))))
                AND h.state <> 'grace'
                AND (julianday('now') - julianday(h.updated_at)) * 86400 < 3600)
       ))
BEGIN
  SELECT RAISE(IGNORE);
END;
`,
  `
ALTER TABLE wakes ADD COLUMN clock_at TEXT;
ALTER TABLE wakes ADD COLUMN clock_zone TEXT;
ALTER TABLE wakes ADD COLUMN clock_repeat TEXT;
`,
  `
CREATE TABLE lease_waiters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  lock_key TEXT NOT NULL,
  actor_id TEXT NOT NULL REFERENCES actors(id),
  agent_id INTEGER NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  ttl_seconds INTEGER NOT NULL CHECK(ttl_seconds > 0),
  queued_at TEXT NOT NULL DEFAULT (datetime('now')),
  max_wait_at TEXT NOT NULL,
  UNIQUE(project_id, lock_key, actor_id)
);
CREATE INDEX idx_lease_waiters_key ON lease_waiters(project_id, lock_key, id);
CREATE INDEX idx_lease_waiters_deadline ON lease_waiters(max_wait_at);
CREATE INDEX idx_lease_waiters_agent ON lease_waiters(agent_id);
`,
  `ALTER TABLE wakes ADD COLUMN minted_by TEXT;`,
];

export function storeSchemaAhead(database: Database.Database): { store: number; build: number } | null {
  try {
    const { version } = database.prepare("SELECT MAX(version) AS version FROM migrations").get() as {
      version: number | null;
    };
    if (version == null || !Number.isFinite(version) || version <= MIGRATIONS.length) return null;
    return { store: version, build: MIGRATIONS.length };
  } catch {
    return null;
  }
}

function readAppliedVersions(): Set<number> {
  return new Set(
    (db.prepare("SELECT version FROM migrations").all() as { version: number }[]).map(
      (r) => r.version,
    ),
  );
}

const MIGRATE_LOCK_MAX_ATTEMPTS = 24;
function retryOnBusy<T>(fn: () => T, label: string, pending?: string): T {
  for (let attempt = 1; ; attempt++) {
    try {
      return fn();
    } catch (e) {
      const busy =
        e instanceof Error && ((e as NodeJS.ErrnoException).code === "SQLITE_BUSY" || /database is locked/.test(e.message));
      if (busy && attempt < MIGRATE_LOCK_MAX_ATTEMPTS) continue;
      if (busy) {
        console.error(
          `hive: ${label} did not complete after ${attempt} attempt(s): the store's write lock never freed ` +
            "up. Another hive process is likely still applying a migration (or is stuck); check for a " +
            `wedged hive process and try again. Underlying error: ${errorMessage(e)}`,
        );
      } else {
        console.error(`hive: ${label} failed: ${errorMessage(e)}${pending ? ` (${pending})` : ""}`);
      }
      process.exit(1);
    }
  }
}

function bookkeepingMissing(): boolean {
  const names = (
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('migrations', 'backup_meta')").all() as {
      name: string;
    }[]
  ).length;
  return names < 2 || db.prepare("SELECT 1 FROM backup_meta WHERE id = 1").get() === undefined;
}

export function migrate(): void {
  if (bookkeepingMissing()) {
    retryOnBusy(
      () => {
        db.exec(`CREATE TABLE IF NOT EXISTS migrations (
          version INTEGER PRIMARY KEY,
          applied_at TEXT NOT NULL DEFAULT (datetime('now'))
        )`);

        db.exec(`CREATE TABLE IF NOT EXISTS backup_meta (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          last_attempt_at TEXT,
          last_success_at TEXT,
          last_error TEXT,
          last_error_at TEXT
        )`);
        db.prepare("INSERT OR IGNORE INTO backup_meta (id) VALUES (1)").run();
      },
      "preparing the store's bookkeeping tables",
      "bookkeeping missing",
    );
  }

  const before = readAppliedVersions();
  const pendingCount = MIGRATIONS.length - before.size;

  maybeBackupBeforeMigrations(db, dataDir, pendingCount);

  const applyPending = db.transaction(() => {
    const applied = readAppliedVersions();
    MIGRATIONS.forEach((sql, i) => {
      const version = i + 1;
      if (applied.has(version)) return;
      try {
        db.exec(sql);
      } catch (e) {
        const wrapped = new Error(`migration ${version}: ${errorMessage(e)}`);
        if (e instanceof Error) (wrapped as NodeJS.ErrnoException).code = (e as NodeJS.ErrnoException).code;
        throw wrapped;
      }
      db.prepare("INSERT INTO migrations (version) VALUES (?)").run(version);
    });
  });

  retryOnBusy(
    () => applyPending.immediate(),
    "applying pending migrations",
    pendingCount > 0 ? `${pendingCount} migration${pendingCount === 1 ? "" : "s"} pending` : undefined,
  );
}
