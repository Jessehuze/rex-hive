import { QUEEN_AUDIT_RETENTION, QUEEN_AUDIT_MAX_ROWS, recentQueenAudit } from "./queenAudit.js";
import {
  ACTIVE_TIMER_WHERE,
  DELIVERY_METHOD,
  FIRING_DROPPED_NOTE,
  HELD_REASON_ACTOR_CLOSED,
  HELD_REASON_CONVERSATION,
  HELD_REASON_COPY_MODE,
  HELD_REASON_HANDOFF,
  HELD_REASON_INVALID_CLOCK,
  HELD_REASON_LEAD_BOOT_INPUT_BOX,
  HELD_REASON_LEAD_PANE_DEAD,
  HELD_REASON_LEAD_ROW_CLOSED,
  HELD_REASON_MODAL_CHOICE,
  HELD_REASON_OWNERSHIP_LOST_AFTER_CLAIM,
  HELD_REASON_PANE_CAPTURE_UNKNOWN,
  HELD_REASON_PANE_REISSUED_LEAD,
  HELD_REASON_PANE_REISSUED_WORKER,
  HELD_REASON_PANE_UNKNOWN_LEAD,
  HELD_REASON_PANE_UNKNOWN_WORKER,
  HELD_REASON_UNCLASSIFIABLE_PANE,
  HELD_REASON_UNCLASSIFIABLE_PANE_PREFIX,
  HELD_REASON_UNSUBMITTED_INPUT,
  HELD_REASON_UNSUBMITTED_INPUT_OWNER_UNRESOLVED,
  HELD_REASON_UNSUBMITTED_INPUT_PREFIX,
  HELD_REASON_USAGE_LIMIT,
  LOG_RETENTION,
  activeWakeWhere,
  holdableWakeWhere,
  identityThenDead,
  isRepeatingWake,
  isLeadRowClosedHold,
  isUnclassifiablePaneHold,
  isUnsubmittedInputHold,
  pendingOneShotWhere,
  repeatingFiringPendingWhere,
  repeatingSocketAwaitingWhere,
  repeatingSocketFiringWhere,
  repeatingWakeWhere,
  schedulerCandidateWhere,
  sentWakeAtSql,
  socketAwaitingWhere,
  spentUntypedNotice,
  wasHeldForPaneIdentity,
  wasHeldForPaneReissue,
  watchWatchingWhere,
} from "./wakeSql.js";
export {
  ACTIVE_TIMER_WHERE,
  DELIVERY_METHOD,
  HELD_REASON_ACTOR_CLOSED,
  HELD_REASON_CONVERSATION,
  HELD_REASON_COPY_MODE,
  HELD_REASON_LEAD_PANE_DEAD,
  HELD_REASON_UNCLASSIFIABLE_PANE,
  HELD_REASON_UNCLASSIFIABLE_PANE_PREFIX,
  HELD_REASON_UNSUBMITTED_INPUT,
  HELD_REASON_UNSUBMITTED_INPUT_PREFIX,
  isLeadRowClosedHold,
  isUnclassifiablePaneHold,
  isUnsubmittedInputHold,
  socketAwaitingWhere,
  wasHeldForPaneIdentity,
  wasHeldForPaneReissue,
} from "./wakeSql.js";
import { parseStoreTimestamp } from "./storeClock.js";
import { DELIVERED_BY, runningBuildChange, runningBuildNotice } from "./version.js";
import type { Statement } from "better-sqlite3";
import { existsSync, lstatSync, mkdirSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, sep } from "node:path";
import { dataDir, db, storeReplaced } from "./db.js";
import { sweepDataDirFiles } from "./dataDirSweep.js";
import { reapExpiredCodexRollouts } from "./codexHome.js";
import { decodeKvValue } from "./kvValue.js";
import { continueLimitedCodexWorkers, observeUsageLimit, usageLimitGate } from "./usageLimit.js";
import { maybeBackupHourly } from "./backup.js";
import { renderDashboardForWrite } from "./dashboard.js";
import { InvalidClockRuleError, nextClockDue, validateClockRule } from "./wakeClock.js";
import { snapshotProcesses, workerSubagents } from "./processes.js";
import { loadProjectYml } from "./projectYml.js";
import { getProjectByPath, listProjects, queenHomeDir } from "./context.js";
import { collectPortfolio } from "./portfolio.js";
import { QUEEN_GENERATED_MARKER, readQueenBrief, renderQueenDashboard } from "./queenDashboard.js";
import { COMMAND_KIND, stoppingCloser, stoppingMarkerLive } from "./processes.js";
import {
  closeAgentRow,
  PaneOwnershipLost,
  reapCodexHomeForClosedAgent,
  requireStillOwned,
} from "./spawn.js";
import {
  isLeadActorId, LEAD_ACTOR_PREFIX, LEAD_KIND,
} from "./agentKinds.js";
import { awaitingFirstPrompt, finishedIdle, finishedIdleSql } from "./firstPrompt.js";
import { evaluateLeadWatch, leadSubscription, type LeadIdleSubscription, type PaneReaders } from "./leadWatch.js";
import {
  describeLiveTasks,
  describeOneTask,
  liveBackgroundTasks,
  type LiveBackgroundTask,
  STALL_BOUND_SECONDS,
} from "./backgroundTasks.js";
import { MESSAGE_MAX_ROWS, MESSAGE_RETENTION, MESSAGE_STATUS } from "./leadMessage.js";
import { PANE_LEASE_SETTLE_MS, maintainLeaseWaiters, releasePaneLease, tryAcquirePaneLease } from "./leaseStore.js";
import {
  CROSS_SESSION_CLOSE,
  quietMessagingHooksLaunched,
  postClaudeWake,
  promptMarkerEvidenceSql,
  quietMessagingOn,
  socketGraceDue,
  socketSenderAddress,
  SOCKET_WAKE_FOOTER,
} from "./claudeWake.js";
import { driveLeadHandoff } from "./leadHandoff.js";
import { handoffHoldsWake } from "./leadHandoffState.js";
import { FIRST_MESSAGE_LOG_STATE, humanPromptSql, readLeadTurnState } from "./leadState.js";
import { retryQuietLeadMessages } from "./leadMessageDelivery.js";
import { markWorkerLost, WORKER_RECOVERY_RETENTION_SECONDS } from "./workerRecovery.js";
import { harnessFor, hasTranscriptSignal, paneClassifierFor, screenClassifiable, transcriptDirFor } from "./harnesses.js";
import { transcriptDir, readContextFill, type ContextWorker } from "./transcript.js";
import {
  ageSecondsSince,
  describeLastLogEvent,
  humanizeAge,
  lastLogEvent,
  reportsAgentStateLog,
} from "./stateProvenance.js";
import {
  holdsHumanInput,
  maskChoiceMarker,
  observationFailed,
  paneReissued,
  renderTrailerView,
  sanitizeTail,
  tailCaptureLines,
  sleep,
  type AliveSnapshot,
  type InputBoxSnapshot,
  type InputBoxState, type RowOwnership,
  type RowPaneIdentity,
} from "./tmux.js"; import {
  callerTmuxSocket,
  capturePane,
  foreignSocket,
  liveTargets,
  paneInCopyMode,
  programStatusBlocks,
  rowAlive,
  rowAliveProbe,
  rowLiveProbe,
  rowOwnership,
  sendText, terminalOfRow, reapExitedBlock, reapPendingBlocks,
} from "./terminal.js";
import {
  appendTeardown,
  NOT_ATTRIBUTED,
  sqlNow,
  teardownWindow,
  TEARDOWN_TRIGGER,
  type TeardownMember,
  type TeardownRecord,
} from "./teardown.js";
export interface TimerRow {
  id: number;
  project_id: number;
  owner: string;
  body: string;
  kind: string;
  watch: string;
  deliver_actor: string;
  deliver_pane: string;
  due_at: string | null;
  max_wait_at: string | null;
  repeat_every_ms: number | null;
  clock_at: string | null;
  clock_zone: string | null;
  clock_repeat: string | null;
  created_at: string;
  fired_at: string | null;
  cancelled_at: string | null;
  fire_count: number;
  typed_at: string | null;
  held_at: string | null;
  held_reason: string | null;
  confirmed_at: string | null;
  typed_busy: number | null;

  typed_seen: string | null;

  first_held_at: string | null;

  deliver_socket: string;

  deliver_pane_pid: string;

  deliver_command: string;

  deliver_row_id: number | null;
  deliver_row_status: string | null;
  deliver_row_target: string;
  deliver_messaging_socket: string;
  deliver_messaging_pane_pid: string;

  delivery_method: string | null;
  delivered_by: string | null;
  minted_by: string | null;
  socket_attempt_at: string | null;
  socket_delivery_note: string | null;

  watch_scope: string | null;

  parent_wake_id: number | null;
}

export const WATCH_SCOPE_PROJECT = "project";
const deliveredByForFiring = (timer: Pick<TimerRow, "repeat_every_ms" | "clock_repeat" | "fire_count">): string =>
  isRepeatingWake(timer) ? `${DELIVERED_BY}, firing #${timer.fire_count}` : DELIVERED_BY;

const isStandingWatch = (timer: TimerRow): boolean => timer.watch_scope === WATCH_SCOPE_PROJECT;

export const DELIVER_SOCKET_JOIN = `LEFT JOIN agents ON agents.id = (
  SELECT a.id FROM agents a WHERE a.actor_id = wakes.deliver_actor
   ORDER BY (a.status = 'running') DESC, a.id DESC LIMIT 1
)`;

const DELIVER_ROW_COLUMNS = `COALESCE(agents.tmux_socket, '') AS deliver_socket,
  COALESCE(agents.pane_pid, '') AS deliver_pane_pid,
  COALESCE(agents.command, '') AS deliver_command,
  agents.id AS deliver_row_id, agents.status AS deliver_row_status,
  COALESCE(agents.tmux_target, '') AS deliver_row_target,
  COALESCE(agents.claude_messaging_socket, '') AS deliver_messaging_socket,
  COALESCE(agents.claude_messaging_pane_pid, '') AS deliver_messaging_pane_pid`;

type DeliveryRow = Pick<
  TimerRow,
  | "deliver_actor"
  | "deliver_pane"
  | "deliver_socket"
  | "deliver_pane_pid"
  | "deliver_command"
  | "deliver_row_id"
  | "deliver_row_status"
  | "deliver_row_target"
>;

// "raw" is a wake with no agents row behind its actor (resolveWakeDelivery's TMUX_PANE fallback): pane-addressed.
type DeliveryOwnership = RowOwnership | "closed" | "raw";

// A row's pid certifies only the pane that row records, never a different deliver_pane.
const deliveryIdentity = (row: DeliveryRow): RowPaneIdentity => ({
  tmux_target: row.deliver_pane,
  tmux_socket: row.deliver_socket,
  pane_pid: row.deliver_row_target === row.deliver_pane ? row.deliver_pane_pid : "",
});

function deliveryOwnership(row: DeliveryRow, snapshot: AliveSnapshot | null): DeliveryOwnership {
  if (row.deliver_row_id === null) return "raw";
  if (row.deliver_row_status !== "running") return "closed";
  return rowOwnership(deliveryIdentity(row), snapshot);
}

const SETTLE_WINDOW = "-15 seconds";

interface WatchedState {
  idle: boolean;
  gone: boolean;
  since: string | null;
}

const prepared = new Map<string, Statement>();
function stmt(sql: string): Statement {
  let s = prepared.get(sql);
  if (!s) {
    s = db.prepare(sql);
    prepared.set(sql, s);
  }
  return s;
}

function bestEffortRun(sql: string, ...params: unknown[]): void {
  try {
    stmt(sql).run(...params);
  } catch {

  }
}

let ticking = false;
let schedulerInterval: NodeJS.Timeout | undefined;

export function startScheduler(intervalMs = DEFAULT_SCHEDULER_INTERVAL_MS): void {

  schedulerInterval = setInterval(() => {
    void tick();
  }, intervalMs).unref();
}

const CREW_ROW_COLUMNS =
  "id, project_id, name, actor_id, kind, cwd, tmux_target, tmux_socket, pane_pid, session_id, agent_state, " +
  "state_changed_at, created_at, recovery_state";

interface CrewRowForRecord {
  id: number;
  project_id: number;
  name: string;
  actor_id: string;
  kind: string;
  cwd: string;
  tmux_target: string;
  tmux_socket: string;
  pane_pid: string;
  session_id: string;
  agent_state: string | null;
  state_changed_at: string | null;
  created_at: string;
  recovery_state: "" | "pending" | "excluded";
}

// Set only from a tick that SAW panes, so it separates "hive watched this socket die" from "hive
// arrived after the fact" - the two bounds the record has to tell apart.
let socketLastSeenAlive: string | null = null;
let socketLastSeenAliveMs = 0;

// A socket path outlives the server on it, so a sighting older than a few ticks may belong to a
// DIFFERENT server and cannot bound this one's death. Falling back to "inferred" is always honest.
export const SIGHTING_MAX_AGE_MS = 15_000;

// The override is testing only (a 15s bound cannot expire inside a test) and is read at call time.
// CLAMPED, so it can only ever SHORTEN the bound: an unclamped knob lengthens it, and a lengthened
// bound manufactures an "observed" this process did not earn - the one claim `basis` exists to
// prevent. The clamp makes that true by construction rather than by promise.
export const sightingMaxAgeMs = (): number => {
  const set = process.env.HIVE_TEARDOWN_SIGHTING_MAX_AGE_MS;
  const raw = Number(set);
  return set && Number.isFinite(raw) ? Math.min(raw, SIGHTING_MAX_AGE_MS) : SIGHTING_MAX_AGE_MS;
};

function lastEvidenceOfLife(row: CrewRowForRecord): string {
  const logged = (
    stmt("SELECT MAX(created_at) AS at FROM agent_state_log WHERE actor_id = ?").get(row.actor_id) as {
      at: string | null;
    }
  ).at;
  return [row.created_at, row.state_changed_at, logged].filter((t): t is string => t !== null).sort().at(-1)!;
}

const teardownMember = (row: CrewRowForRecord, swept: boolean): TeardownMember => ({
  agent_id: row.id,
  project_id: row.project_id,
  name: row.name,
  actor_id: row.actor_id,
  kind: row.kind,
  cwd: row.cwd,
  tmux_target: row.tmux_target,
  pane_pid: row.pane_pid,
  session_id: row.session_id,
  agent_state: row.agent_state ?? "",
  last_evidence_at: lastEvidenceOfLife(row),
  swept,
});

// Leads are READ for the roster and never swept: janitor's own query excludes them deliberately, and
// a crew death that took a lead's pane is exactly the casualty the roster would otherwise omit.
function goneLeadRows(snapshot: AliveSnapshot): CrewRowForRecord[] {
  return (
    stmt(
      `SELECT ${CREW_ROW_COLUMNS} FROM agents WHERE status = 'running' AND kind = ? AND tmux_target != ''`,
    ).all(LEAD_KIND) as CrewRowForRecord[]
  ).filter((row) => ["gone", "reissued"].includes(rowOwnership(row, snapshot)));
}

function recordTeardown(snapshot: AliveSnapshot, swept: CrewRowForRecord[]): TeardownRecord | undefined {
  try {
    const crew = [...swept.map((r) => teardownMember(r, true)), ...goneLeadRows(snapshot).map((r) => teardownMember(r, false))];
    const detectedAt = sqlNow();
    const newestEvidence = crew.map((m) => m.last_evidence_at).sort().at(-1)!;
    const sightingIsFresh = socketLastSeenAlive !== null && Date.now() - socketLastSeenAliveMs < sightingMaxAgeMs();
    const observed = sightingIsFresh && socketLastSeenAlive! > newestEvidence;
    const record: TeardownRecord = {
      detected_at: detectedAt,
      socket: callerTmuxSocket(),
      trigger: TEARDOWN_TRIGGER,
      attribution: NOT_ATTRIBUTED,
      window: teardownWindow(
        observed ? socketLastSeenAlive! : newestEvidence,
        detectedAt,
        observed ? "observed" : "inferred",
      ),
      crew,
    };
    appendTeardown(dataDir, record);
    return record;
  } catch {
    // The scheduler must never throw, and a breadcrumb that cannot be written must cost the
    // diagnosis rather than the sweep that produced it.
    return undefined;
  }
}

// The backstop for CODEX_HOME reaping, not the primary path: agent_close already reaps
// synchronously (src/tools/agents.ts). This catches a row that became closed WITHOUT agent_close
// ever running the reap - the dead-pane sweep below closing a crashed worker's row, or a prior
// reap attempt that threw. No settle window needed and none is added: `codex_home` is written into
// the SAME INSERT that creates the row (src/spawn.ts's launchAgent), strictly before
// ensureCodexHome's mkdirSync ever runs, so a row naming a given codex_home always exists before
// that directory does - there is no window where this query's `status = 'closed'` could be racing
// a spawn that has made the directory but not yet written its row. `parked_at = ''` is named
// explicitly, not left to fall out of "closed" incidentally: a PARKED row is `status = 'closed'`
// too (src/spawn.ts's parkAgentRow), and reaping a parked worker's home is the one way this sweep
// could destroy a lane someone expects to resume.
function reapClosedCodexHomes(): number {
  let reaped = 0;
  try {
    const rows = stmt(
      `SELECT id, codex_home FROM agents
        WHERE codex_home != '' AND status = 'closed' AND parked_at = ''
          AND (recovery_state != 'pending' OR closed_at <= datetime('now', ?))`,
    ).all(`-${WORKER_RECOVERY_RETENTION_SECONDS} seconds`) as { id: number; codex_home: string }[];
    for (const row of rows) {
      try {
        if (reapCodexHomeForClosedAgent(row.id, row.codex_home) !== null) reaped += 1;
      } catch {

      }
    }
  } catch {

  }
  return reaped;
}

// A deliberate stop is told apart by its STOPPING MARKER (stopProcess, src/processes.ts), never by
// the order two writes happened in: an interrupted stop is a swept row too. Parentless, like
// ageOutNotice's replacement and for the same reason - nothing can age out a notice about
// something that already happened.
function reportDeadProcess(agent: CrewRowForRecord, snapshot: AliveSnapshot): void {
  try {

    // A deliberate stop writes this marker before it touches the pane, so a stop that was
    // interrupted between the two is not reported as a crash.
    if (stoppingMarkerLive(agent.project_id, agent.id)) return;
    const lead = stmt(
      `SELECT actor_id, tmux_target, tmux_socket, pane_pid, command FROM agents
        WHERE project_id = ? AND kind = ? AND status = 'running' ORDER BY id DESC LIMIT 1`,
    ).get(agent.project_id, LEAD_KIND) as
      | ({ actor_id: string; command: string } & RowPaneIdentity)
      | undefined;

    // Never mint a notice hive could not deliver: with no live lead pane there is nobody this could
    // ever reach, and the row would sit in wakes forever.
    if (!lead?.tmux_target || !screenClassifiable(lead.command) || rowOwnership(lead, snapshot) !== "live") return;
    insertNotice(
      { project_id: agent.project_id, owner: lead.actor_id },
      lead.actor_id,
      lead.tmux_target,
      deadProcessBody(agent.name),
      null,
    );
  } catch {

  }
}

let buildNoticeFiled = false;

export function reportRunningBuildChange(snapshot: AliveSnapshot): void {
  try {
    const change = runningBuildChange();
    const actor = process.env.HIVE_AGENT_ID;
    if (!change || !actor || buildNoticeFiled) return;
    const lead = stmt(
      `SELECT project_id, actor_id, tmux_target, tmux_socket, pane_pid, command FROM agents
       WHERE actor_id = ? AND kind = ? AND status = 'running'`,
    ).get(actor, LEAD_KIND) as
      | { project_id: number; actor_id: string; tmux_target: string; tmux_socket: string; pane_pid: string; command: string }
      | undefined;
    if (!lead?.tmux_target || !screenClassifiable(lead.command) || rowOwnership(lead, snapshot) !== "live") return;
    insertNotice(
      { project_id: lead.project_id, owner: lead.actor_id },
      lead.actor_id, lead.tmux_target, runningBuildNotice(change), null,
    );
    buildNoticeFiled = true;
  } catch {

  }
}

const deadProcessBody = (name: string): string =>
  `[hive] process "${name}" exited on its own; its pane is gone. Restart it with: hive start "${name}"`;

export function janitor(snapshot: AliveSnapshot | null = liveTargets()): {
  closed_agents: number;
  cancelled_timers: number;
  probed: boolean;
  reaped_codex_homes: number;
  teardown?: TeardownRecord;
} {
  const reapedCodexHomes = reapClosedCodexHomes();
  reapExpiredCodexRollouts();
  sweepDataDirFiles();

  if (snapshot === null)
    return { closed_agents: 0, cancelled_timers: 0, probed: false, reaped_codex_homes: reapedCodexHomes };
  if (snapshot.panes.size > 0) {
    socketLastSeenAlive = sqlNow();
    socketLastSeenAliveMs = Date.now();
  }
  let closedAgents = 0;
  let cancelledTimers = 0;
  const swept: CrewRowForRecord[] = [];
  reapPendingBlocks(snapshot);

  const agents = stmt(
    `SELECT ${CREW_ROW_COLUMNS} FROM agents WHERE status = 'running' AND kind != ? AND tmux_target != ''
     AND created_at < datetime('now', ?)`,
  ).all(LEAD_KIND, SETTLE_WINDOW) as CrewRowForRecord[];
  for (const agent of agents) {

    const probe = rowAliveProbe(agent.tmux_socket, agent.tmux_target, snapshot);
    if (probe.live === false || paneReissued(agent.pane_pid, probe)) {

      // The conditional UPDATE is the claim: two instances probing the same dead socket both reach
      // this branch, and only the one that actually closed the row may put it in a record.
      const identity = {
        tmux_target: agent.tmux_target,
        tmux_socket: agent.tmux_socket,
        pane_pid: agent.pane_pid,
      };
      const closed = db.transaction(() => {
        const closed = agent.kind === "agent"
          ? agent.recovery_state === "excluded"
            ? closeAgentRow(agent.id, identity)
            : snapshot?.serverAnswered === true || terminalOfRow(agent) === "rex" // Rex reads dead only on an answer or an expired grace
              ? markWorkerLost(agent.id, identity)
              : closeAgentRow(agent.id, identity)
          : closeAgentRow(agent.id, identity);
        if (closed && agent.kind === "agent") {
          const closer = stoppingCloser(agent);
          if (closer !== undefined) markGoneReported(agent.id, agent.project_id, closer);
        }
        return closed;
      })();
      if (closed) {
        closedAgents += 1;
        swept.push(agent);
        reapExitedBlock(agent, snapshot);
      }
    }
  }
  for (const agent of swept) {
    if (agent.kind === COMMAND_KIND) reportDeadProcess(agent, snapshot);
  }

  // A sweep is not evidence of a death when the thing that would report the death was never
  // reachable: with no tmux binary on PATH, liveTargets() answers with an EMPTY snapshot, and
  // recording that as a teardown manufactures an incident out of an unset PATH.
  const sawARealServer = snapshot.serverAnswered !== false;
  const teardown =
    sawARealServer && snapshot.panes.size === 0 && swept.some((a) => terminalOfRow(a) === "tmux") ? recordTeardown(snapshot, swept.filter((a) => terminalOfRow(a) === "tmux")) : undefined;

  const wakes = stmt(
    `SELECT wakes.id, wakes.due_at, wakes.held_reason, wakes.deliver_pane, wakes.deliver_actor, ${DELIVER_ROW_COLUMNS}
       FROM wakes ${DELIVER_SOCKET_JOIN}
      WHERE ${ACTIVE_TIMER_WHERE} AND wakes.deliver_actor NOT LIKE ?
        AND wakes.created_at < datetime('now', ?)`,
  ).all(`${LEAD_ACTOR_PREFIX}%`, SETTLE_WINDOW) as (DeliveryRow & {
    id: number;
    due_at: string | null;
    held_reason: string | null;
  })[];
  for (const timer of wakes) {
    if (deliveryOwnership(timer, snapshot) === "closed") {
      cancelWithReason(timer.id, HELD_REASON_ACTOR_CLOSED);
      cancelledTimers += 1;
      continue;
    }
    if (rowAlive(timer.deliver_socket, timer.deliver_pane, snapshot) === false) {
      if (wasHeldForPaneIdentity(timer.held_reason)) {
        holdTimer(timer, identityThenDead(timer.held_reason));
      } else {
        cancelTimer(timer.id);
        cancelledTimers += 1;
      }
    }
  }
  return {
    closed_agents: closedAgents,
    cancelled_timers: cancelledTimers,
    probed: true,
    reaped_codex_homes: reapedCodexHomes,
    ...(teardown ? { teardown } : {}),
  };
}

function cancelTimer(timerId: number): void {
  stmt("UPDATE wakes SET cancelled_at = datetime('now') WHERE id = ?").run(timerId);
}

function cancelWithReason(timerId: number, reason: string): void {
  bestEffortRun(
    "UPDATE wakes SET cancelled_at = datetime('now'), held_reason = ? WHERE id = ? AND cancelled_at IS NULL",
    reason,
    timerId,
  );
}

export { LOG_RETENTION } from "./wakeSql.js";
const LOG_MAX_ROWS = 20_000;

function pruneStateLog(): void {
  try {
    const staleAudit = stmt(
      "SELECT 1 AS hit FROM queen_audit WHERE created_at < datetime('now', ?) LIMIT 1",
    ).get(QUEEN_AUDIT_RETENTION);
    if (staleAudit) {
      stmt("DELETE FROM queen_audit WHERE created_at < datetime('now', ?)").run(QUEEN_AUDIT_RETENTION);
    }
    const hi = (stmt("SELECT MAX(id) AS v FROM queen_audit").get() as { v: number | null }).v;
    const lo = (stmt("SELECT MIN(id) AS v FROM queen_audit").get() as { v: number | null }).v;
    if (hi != null && lo != null && hi - lo >= QUEEN_AUDIT_MAX_ROWS) {
      stmt("DELETE FROM queen_audit WHERE id <= ?").run(hi - QUEEN_AUDIT_MAX_ROWS);
    }
  } catch {

  }
  try {
    const stale = stmt(
      "SELECT 1 AS hit FROM agent_state_log WHERE created_at < datetime('now', ?) LIMIT 1",
    ).get(LOG_RETENTION);
    if (stale) {
      stmt("DELETE FROM agent_state_log WHERE created_at < datetime('now', ?)").run(LOG_RETENTION);
    }

    const hi = (stmt("SELECT MAX(id) AS v FROM agent_state_log").get() as { v: number | null }).v;
    const lo = (stmt("SELECT MIN(id) AS v FROM agent_state_log").get() as { v: number | null }).v;
    if (hi != null && lo != null && hi - lo >= LOG_MAX_ROWS) {
      stmt("DELETE FROM agent_state_log WHERE id <= ?").run(hi - LOG_MAX_ROWS);
    }

    const staleNotices = stmt(
      "SELECT 1 AS hit FROM wake_block_notices WHERE notified_at < datetime('now', ?) LIMIT 1",
    ).get(LOG_RETENTION);
    if (staleNotices) {
      stmt("DELETE FROM wake_block_notices WHERE notified_at < datetime('now', ?)").run(LOG_RETENTION);
    }

    const staleMessages = stmt(
      "SELECT 1 AS hit FROM agent_messages WHERE created_at < datetime('now', ?) LIMIT 1",
    ).get(MESSAGE_RETENTION);
    if (staleMessages) {
      stmt("DELETE FROM agent_messages WHERE created_at < datetime('now', ?)").run(MESSAGE_RETENTION);
    }

    const messageHi = (stmt("SELECT MAX(id) AS v FROM agent_messages").get() as { v: number | null }).v;
    const messageLo = (stmt("SELECT MIN(id) AS v FROM agent_messages").get() as { v: number | null }).v;
    if (messageHi != null && messageLo != null && messageHi - messageLo >= MESSAGE_MAX_ROWS) {
      stmt("DELETE FROM agent_messages WHERE id <= ?").run(messageHi - MESSAGE_MAX_ROWS);
    }

    const staleIdleNotices = stmt(
      "SELECT 1 AS hit FROM wake_idle_notices WHERE notified_at < datetime('now', ?) LIMIT 1",
    ).get(LOG_RETENTION);
    if (staleIdleNotices) {
      stmt("DELETE FROM wake_idle_notices WHERE notified_at < datetime('now', ?)").run(LOG_RETENTION);
    }
  } catch {

  }
}

const DASHBOARD_MIN_INTERVAL_SECONDS = 5;

function claimDashboardAttempt(projectId: number): boolean {
  bestEffortRun("INSERT OR IGNORE INTO dashboard_meta (project_id) VALUES (?)", projectId);
  return (
    stmt(
      `UPDATE dashboard_meta SET last_attempt_at = datetime('now')
       WHERE project_id = ? AND (last_attempt_at IS NULL
         OR last_attempt_at <= datetime('now', '-${DASHBOARD_MIN_INTERVAL_SECONDS} seconds'))`,
    ).run(projectId).changes === 1
  );
}

function writeDashboardAtomically(target: string, html: string): void {
  const temp = join(dirname(target), `.dashboard.html.tmp-${process.pid}`);
  try {
    writeFileSync(temp, html);
    renameSync(temp, target);
  } catch (e) {
    try {
      unlinkSync(temp);
    } catch {

    }
    throw e;
  }
}

function realpathContained(existingPath: string, projectPath: string): boolean {
  const resolved = realpathSync(existingPath);
  const resolvedProjectPath = realpathSync(projectPath);
  return resolved === resolvedProjectPath || resolved.startsWith(resolvedProjectPath + sep);
}

export function resolveDashboardFile(projectPath: string): string | null {
  const dashboardFile = join(projectPath, ".hive", "dashboard.html");
  let ancestor = dirname(dashboardFile);
  while (!existsSync(ancestor)) {
    const parent = dirname(ancestor);
    if (parent === ancestor) break;
    ancestor = parent;
  }
  if (!realpathContained(ancestor, projectPath)) return null;
  return dashboardFile;
}

export function dashboardFileContained(dashboardFile: string, projectPath: string): boolean {
  return realpathContained(dashboardFile, projectPath);
}

function maybeGenerateDashboard(project: { id: number; path: string }, snapshot: AliveSnapshot | null | undefined): void {
  try {

    if (!loadProjectYml(project.path).config?.dashboard) return;

    const dashboardFile = resolveDashboardFile(project.path);
    if (dashboardFile === null) return;

    mkdirSync(dirname(dashboardFile), { recursive: true });

    if (!claimDashboardAttempt(project.id)) return;

    const { html, contentHash } = renderDashboardForWrite(project.id, snapshotProcesses(project.id), workerSubagents(project.id, snapshot));
    const known = stmt("SELECT last_mark FROM dashboard_meta WHERE project_id = ?").get(project.id) as {
      last_mark: string | null;
    };

    if (known.last_mark === contentHash && existsSync(dashboardFile)) return;
    writeDashboardAtomically(dashboardFile, html);
    bestEffortRun("UPDATE dashboard_meta SET last_mark = ? WHERE project_id = ?", contentHash, project.id);
  } catch {

  }
}

function queenHome(): { id: number; path: string } | null {
  try {
    const home = queenHomeDir();
    if (lstatSync(home).isSymbolicLink()) return null;
    const project = getProjectByPath(realpathSync(home));
    return project ? { id: project.id, path: home } : null;
  } catch {
    return null;
  }
}

function renderQueenPage(queenId: number): { html: string; hash: string } {
  const report = collectPortfolio();
  const html = renderQueenDashboard(report, readQueenBrief(queenId, report.as_of), undefined, recentQueenAudit(10), queenId);
  const stable = html.replace(new RegExp(`<p class="generated" ${QUEEN_GENERATED_MARKER}>[^<]*</p>`), "");
  return { html, hash: createHash("sha256").update(stable).digest("hex") };
}

const QUEEN_PAGE_CLAIM_KEY = "hive:queen-page-claim";
const QUEEN_PAGE_MARK_KEY = "hive:queen-page-mark";

function claimQueenPageAttempt(queenId: number): boolean {
  bestEffortRun(
    "INSERT OR IGNORE INTO kv (project_id, key, value, updated_at) VALUES (?, ?, ?, '1970-01-01 00:00:00')",
    queenId,
    QUEEN_PAGE_CLAIM_KEY,
    JSON.stringify(""),
  );
  return (
    stmt(
      `UPDATE kv SET updated_at = datetime('now')
       WHERE project_id = ? AND key = ?
         AND updated_at <= datetime('now', '-${DASHBOARD_MIN_INTERVAL_SECONDS} seconds')`,
    ).run(queenId, QUEEN_PAGE_CLAIM_KEY).changes === 1
  );
}

function readQueenPageMark(queenId: number): string | null {
  const row = stmt("SELECT value FROM kv WHERE project_id = ? AND key = ?").get(queenId, QUEEN_PAGE_MARK_KEY) as
    | { value: string }
    | undefined;
  if (!row) return null;
  const value = decodeKvValue(row.value);
  return typeof value === "string" ? value : row.value;
}

function publishQueenPage(queenId: number, target: string, page: { html: string; hash: string }): void {
  writeDashboardAtomically(target, page.html);
  bestEffortRun(
    `INSERT INTO kv (project_id, key, value) VALUES (?, ?, ?)
     ON CONFLICT(project_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
    queenId,
    QUEEN_PAGE_MARK_KEY,
    JSON.stringify(page.hash),
  );
}

export function generateQueenDashboardNow(): string | null {
  try {
    const home = queenHome();
    if (home === null) return null;
    const target = join(home.path, "dashboard.html");
    publishQueenPage(home.id, target, renderQueenPage(home.id));
    return target;
  } catch {
    return null;
  }
}

function maybeGenerateQueenDashboard(queen: { id: number; path: string }): void {
  try {
    if (!claimQueenPageAttempt(queen.id)) return;
    const target = join(queen.path, "dashboard.html");
    const page = renderQueenPage(queen.id);
    if (readQueenPageMark(queen.id) === page.hash && existsSync(target)) return;
    publishQueenPage(queen.id, target, page);
  } catch {

  }
}

function maybeGenerateDashboards(snapshot: AliveSnapshot | null | undefined): void {
  try {
    const queen = queenHome();
    for (const project of listProjects()) {
      if (queen !== null && project.id === queen.id) maybeGenerateQueenDashboard(queen);
      else maybeGenerateDashboard(project, snapshot);
    }
  } catch {

  }
}

export function checkConfirmations(): void {
  const sentAt = sentWakeAtSql("wakes.");
  const confirmationQuery = promptEvidenceSql(sentAt);
  try {
    const pending = stmt(
      `SELECT 1 AS hit FROM wakes
        WHERE ${sentAt} IS NOT NULL AND confirmed_at IS NULL AND ${sentAt} >= datetime('now', ?) LIMIT 1`,
    ).get(LOG_RETENTION);
    if (!pending) return;
    stmt(
      `UPDATE wakes SET confirmed_at = (${repeatingEvidenceSql("MIN(ev.created_at)")})
       WHERE ${REPEATING_SOCKET_FIRING} AND socket_attempt_at IS NOT NULL AND confirmed_at IS NULL
         AND socket_attempt_at >= datetime('now', ?)
         AND EXISTS (${repeatingEvidenceSql("1")})`,
    ).run(LOG_RETENTION);
    stmt(
      `UPDATE wakes SET confirmed_at = (${confirmationQuery})
       WHERE ${sentAt} IS NOT NULL AND confirmed_at IS NULL AND ${sentAt} >= datetime('now', ?)
         AND NOT (${REPEATING_SOCKET_FIRING})
         AND EXISTS (${confirmationQuery.replace("MIN(created_at)", "1")})`,
    ).run(LOG_RETENTION);
  } catch {

  }
}

// Only the lead's own server drives its handoff; every server honours the hold it produces.
function driveOwnLeadHandoff(): void {
  const actor = process.env.HIVE_AGENT_ID;
  if (!actor || !isLeadActorId(actor)) return;
  try {
    driveLeadHandoff(actor, (path) => loadProjectYml(path).config?.lead_turn_budget ?? null);
  } catch {

  }
}

function isolated(label: string, task: () => unknown | Promise<unknown>): void | Promise<void> {
  const report = (err: unknown): void => {
    try {
      console.error(`[scheduler] ${label} failed: ${err instanceof Error ? err.message : String(err)}`);
    } catch {

    }
  };
  try {
    const result = task();
    if (result !== null && typeof result === "object" && "then" in result) {
      return Promise.resolve(result).then(() => {}, report);
    }
  } catch (err) {
    report(err);
  }
}

export async function tick(snapshot?: AliveSnapshot | null): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {

    if (storeReplaced()) {
      clearInterval(schedulerInterval);
      schedulerInterval = undefined;
      return;
    }

    if (snapshot === undefined) snapshot = liveTargets();
    const tickSnapshot = snapshot;
    isolated("janitor", () => janitor(tickSnapshot));
    isolated("lease waiters", maintainLeaseWaiters);
    if (tickSnapshot) isolated("running-build check", () => reportRunningBuildChange(tickSnapshot));
    isolated("lead handoff", driveOwnLeadHandoff);

    isolated("wake confirmations", checkConfirmations);
    isolated("state-log pruning", pruneStateLog);

    isolated("hourly backup", () => maybeBackupHourly(db, dataDir));

    isolated("dashboard generation", () => maybeGenerateDashboards(tickSnapshot));
    const now = (stmt("SELECT datetime('now') AS now").get() as { now: string }).now;

    await isolated("Codex usage-limit continuation", () => continueLimitedCodexWorkers(Date.now()));

    const candidates = stmt(
      `SELECT wakes.*, ${DELIVER_ROW_COLUMNS}
         FROM wakes ${DELIVER_SOCKET_JOIN}
        WHERE ${schedulerCandidateWhere("wakes.")}
        ORDER BY wakes.id`,
    ).all() as TimerRow[];
    const orderedDelays = candidates
      .filter((timer) => timer.kind === "delay")
      .sort((a, b) => (a.due_at ?? "").localeCompare(b.due_at ?? "") || a.id - b.id);
    let delayIndex = 0;

    const choices: ChoiceCache = new Map();
    for (const candidate of candidates) {
      const timer = candidate.kind === "delay" ? orderedDelays[delayIndex++] : candidate;
      await isolated(`timer ${timer.id}`, async () => {
        if (timer.kind === "delay") {
          await fireDelay(timer, tickSnapshot, choices);
          return;
        }
        const leadWatch = leadSubscription(timer.id);
        if (leadWatch !== null) await maybeFireLeadWatch(timer, leadWatch, tickSnapshot, now, choices);
        else await maybeFireIdle(timer, tickSnapshot, now, choices);
      });
    }
    await isolated("unconfirmed socket wake retry", () => retryUnconfirmedSocketWakes(tickSnapshot, choices));
    await isolated("quiet lead message retry", () => retryQuietLeadMessages(tickSnapshot));
  } catch {

  } finally {
    ticking = false;
  }
}

type ChoiceCache = Map<string, { choice?: boolean | null; box?: InputBoxState | null; snapshot?: InputBoxSnapshot | null }>;

function cacheEntry(pane: string, cache: ChoiceCache): {
  choice?: boolean | null;
  box?: InputBoxState | null;
  snapshot?: InputBoxSnapshot | null;
} {
  let entry = cache.get(pane);
  if (!entry) {
    entry = {};
    cache.set(pane, entry);
  }
  return entry;
}

function awaitingChoice(pane: string, command: string, cache: ChoiceCache): boolean | null {
  const entry = cacheEntry(pane, cache);
  if (entry.choice === undefined) {
    entry.choice = paneClassifierFor(command)?.choiceCheck(pane).awaitingChoice ?? null;
  }
  return entry.choice;
}

function inputBoxHoldsWake(pane: string, command: string, cache: ChoiceCache): boolean {
  const entry = cacheEntry(pane, cache);
  if (entry.box === undefined) entry.box = paneClassifierFor(command)?.inputBoxState(pane) ?? null;
  return holdsHumanInput(entry.box);
}

const NO_DIALOG_TTL_MS = 30_000;

const NO_DIALOG_MAX_ENTRIES = 512;

const noDialogUntil = new Map<string, { socket: string; until: number }>();

function recentlyHadNoDialog(socket: string, pane: string): boolean {
  const seen = noDialogUntil.get(pane);
  if (seen === undefined || seen.socket !== socket) return false;
  if (seen.until > Date.now()) return true;
  noDialogUntil.delete(pane);
  return false;
}

function rememberNoDialog(socket: string, pane: string): void {
  const now = Date.now();
  if (noDialogUntil.size >= NO_DIALOG_MAX_ENTRIES) {
    for (const [key, seen] of noDialogUntil) if (seen.until <= now) noDialogUntil.delete(key);

    if (noDialogUntil.size >= NO_DIALOG_MAX_ENTRIES) noDialogUntil.clear();
  }
  noDialogUntil.set(pane, { socket, until: now + NO_DIALOG_TTL_MS });
}

function forgetPaneAnswers(pane: string, choices: ChoiceCache): void {
  choices.delete(pane);
  noDialogUntil.delete(pane);
}

function holdTimer(timer: Pick<TimerRow, "id" | "due_at"> & Partial<Pick<TimerRow, "fire_count">>, reason: string): void {
  const count = timer.fire_count ?? null;
  bestEffortRun(
    `UPDATE wakes SET held_at = datetime('now'), held_reason = ?,
       first_held_at = COALESCE(CASE WHEN held_at IS NULL THEN NULL ELSE first_held_at END, datetime('now'))
     WHERE id = ? AND ${holdableWakeWhere()}`,
    reason,
    timer.id,
    timer.due_at,
    count,
    count,
  );
}

function usageLimitHeld(timer: TimerRow): boolean {
  if (timer.deliver_row_id === null) return false;
  const now = Date.now();
  observeUsageLimit(timer.deliver_row_id, now);
  const gate = usageLimitGate(timer.deliver_row_id, now);
  if (!gate.held) return false;
  holdTimer(timer, `${HELD_REASON_USAGE_LIMIT}${gate.until ?? "the recorded deadline"}`);
  return true;
}

class UsageLimitRace extends Error {
  constructor(readonly until: string) { super(`${HELD_REASON_USAGE_LIMIT}${until}`); }
}

function unclaimUsageLimit(timer: TimerRow, until: string): void {
  try {
    stmt(`UPDATE wakes SET due_at = ?, fired_at = NULL, fire_count = MAX(0, fire_count - 1),
        typed_at = NULL, typed_busy = NULL, typed_seen = NULL, confirmed_at = NULL,
        held_at = datetime('now'), held_reason = ?, first_held_at = COALESCE(first_held_at, datetime('now')),
        socket_attempt_at = NULL, socket_delivery_note = NULL, delivery_method = NULL, delivered_by = NULL
      WHERE id = ? AND fire_count = ? AND typed_at IS NULL AND cancelled_at IS NULL`)
      .run(timer.due_at, `${HELD_REASON_USAGE_LIMIT}${until}`, timer.id, timer.fire_count);
  } catch {}
}

const LEAD_BOOT_BOX_WAIT_MS = 60_000;

function leadBootSessionIsFresh(agentId: number, panePid: string): boolean {
  const row = stmt(
    "SELECT pane_started_at FROM agents WHERE id = ? AND pane_pid = ?",
  ).get(agentId, panePid) as { pane_started_at: string | null } | undefined;
  if (!row?.pane_started_at) return false;
  const timestamp = parseStoreTimestamp(row.pane_started_at);
  return Number.isFinite(timestamp) && Date.now() - timestamp < LEAD_BOOT_BOX_WAIT_MS;
}

function leadInputBoxObservation(
  pane: string,
  command: string,
  cache: ChoiceCache,
): { captured: boolean; box: InputBoxState | null } {
  const entry = cacheEntry(pane, cache);
  if (entry.snapshot === undefined) {
    entry.snapshot = paneClassifierFor(command)?.inputBoxSnapshot?.(pane) ?? null;
  }
  if (entry.snapshot === null) {
    entry.box = null;
    return { captured: false, box: null };
  }
  entry.box = entry.snapshot.box;
  return { captured: true, box: entry.snapshot.box };
}

// A human message keeps a lead-bound wake held for this long after it lands. Measured deferral rates
// for this and CONVERSATION_HOLD_MAX are in hive-internals/references/worker-state.md.
const CONVERSATION_HOLD_TTL_SECONDS = 5 * 60;
const CONVERSATION_HOLD_TTL = `-${CONVERSATION_HOLD_TTL_SECONDS} seconds`;

// Must stay well under NOTICE_MAX_AGE, past which noticeDisposition cancels a held notice rather than
// typing stale news (it says so in a replacement wake; it is not silent). Measured against due_at (idleCeilingStart for an idle wake), not first_held_at: cli.ts's hive-lead
// re-point clears held_at (and so first_held_at) on every ordinary reattach, which would otherwise
// launder this ceiling indefinitely.
const CONVERSATION_HOLD_MAX = "-15 minutes";

function conversationHoldsWake(timer: TimerRow, snapshot: AliveSnapshot | null): boolean {
  const clockStart = timer.due_at ?? idleCeilingStart(timer, snapshot);
  if (clockStart !== null) {
    const withinCeiling = stmt(`SELECT ? >= datetime('now', ?) AS within`).get(
      clockStart,
      CONVERSATION_HOLD_MAX,
    ) as { within: number };
    if (!withinCeiling.within) return false;
  }
  return (
    stmt(
      `SELECT 1 AS hit FROM agent_state_log
        WHERE actor_id = ? AND event = 'prompt' AND state != ? AND ${humanPromptSql("payload")}
          AND created_at >= datetime('now', ?)
        ORDER BY id DESC LIMIT 1`,
    ).get(timer.deliver_actor, FIRST_MESSAGE_LOG_STATE, CONVERSATION_HOLD_TTL) !== undefined
  );
}

function heldTarget(timer: TimerRow): {
  name: string;
  isLead: boolean;
  agentId: number | null;
  blockedSince: string;
} {
  const row = stmt(
    `SELECT id, name, kind, COALESCE(state_changed_at, '') AS blocked_since FROM agents WHERE actor_id = ?
      ORDER BY (status = 'running') DESC, id DESC LIMIT 1`,
  ).get(timer.deliver_actor) as
    | { id: number; name: string; kind: string; blocked_since: string }
    | undefined;
  return {
    name: row?.name ?? timer.deliver_actor,
    isLead: row?.kind === LEAD_KIND,

    agentId: row?.id ?? null,
    blockedSince: row?.blocked_since ?? "",
  };
}

const readPaneCall = (name: string) => `agent_output(name: ${JSON.stringify(name)})`;
const answerDialogCall = (name: string) => `agent_send(name: ${JSON.stringify(name)}, keys: ["1", "Enter"])`;

const howToClearIt = (name: string, isLead: boolean): string =>
  isLead
    ? `That target is a LEAD session, so agent_send's keys path is refused against it from a worker: a human ` +
      `at that terminal, or another lead, has to answer the dialog.`
    : `Read its pane with ${readPaneCall(name)} FIRST, since this notice can arrive after the dialog ` +
      `was already answered, and if it is still up answer it with ${answerDialogCall(name)} or whichever ` +
      `keys that dialog wants - keys is the only supported way to answer one, because ` +
      `agent_send's text path refuses a pane that is on a dialog.`;

function holdNoticeBody(timer: TimerRow, target: { name: string; isLead: boolean }): string {
  return (
    `"${target.name}" has a dialog up in its pane and is waiting for a human to answer it. hive is HOLDING ` +
    `wake #${timer.id} for it rather than typing the wake body into the dialog. That wake is not lost: it ` +
    `stays pending and delivers on its own once the dialog clears. ${howToClearIt(target.name, target.isLead)}`
  );
}

function unsubmittedInputNoticeBody(timer: TimerRow, target: { name: string }): string {
  return (
    `"${target.name}" has unsubmitted text sitting in its own pane's input box - something was typed there and ` +
    `never submitted. hive is HOLDING wake #${timer.id} for it rather than pasting the wake body on top of that ` +
    `text and submitting both together as one message. That wake is not lost: it stays pending and delivers on ` +
    `its own once the box is empty. Clearing it needs a human at "${target.name}"'s own terminal to submit or ` +
    `delete what's there - hive will not type into a pane holding unsubmitted human text, because that is ` +
    `exactly the merge this hold exists to prevent.`
  );
}

function blockNoticeBody(timer: TimerRow, name: string): string {
  return (
    `"${name}" is stopped on a dialog in its pane, waiting for a human to answer it, so it cannot go idle. ` +
    `wake #${timer.id} is waiting for exactly that, so it will not fire until the dialog is answered (or its ` +
    `max wait runs out, if it has one). The wake is not lost and nothing has been typed into the dialog. ` +
    `${howToClearIt(name, false)}`
  );
}

function standingBlockNoticeBody(timer: TimerRow, names: string[], observedAt: string): string {
  const lines = [
    `${names.length} crew member(s) in this project are stopped on a dialog in their pane, waiting for a ` +
      "human to answer it, so they cannot finish:",
  ];
  for (const name of names) {
    lines.push(
      `  ${name}: read its pane with ${readPaneCall(name)}, then answer the dialog with ` +
        `${answerDialogCall(name)} or whichever keys that dialog wants.`,
    );
  }
  lines.push(
    `Read each pane FIRST: this notice can arrive after a dialog was already answered. keys is the only ` +
      "supported way to answer one, because agent_send's text path refuses a pane that is on a dialog.",
  );
  lines.push(
    `Standing watch #${timer.id} is watching this project's crew and reports each finish as it happens, so ` +
      "it will report nothing about the workers above until their dialogs are answered (or a worker goes " +
      `away, which it reports as such). hive last confirmed the dialogs above at ${observedAt} UTC; ` +
      "nothing has been typed into any dialog, and this notice does not say whether the watch itself is " +
      "still running by the time you read it.",
  );
  return lines.join("\n");
}

function ownerPaneIfLive(timer: TimerRow, snapshot: AliveSnapshot | null): string | null {
  const row = stmt(
    `SELECT tmux_target, tmux_socket, pane_pid FROM agents WHERE actor_id = ? AND status = 'running'
      ORDER BY id DESC LIMIT 1`,
  ).get(timer.owner) as RowPaneIdentity | undefined;
  if (!row?.tmux_target || snapshot === null) return null;
  return rowOwnership(row, snapshot) === "live" ? row.tmux_target : null;
}

function blockNoticeTarget(timer: TimerRow, snapshot: AliveSnapshot | null): { actor: string; pane: string } | null {
  const pane = ownerPaneIfLive(timer, snapshot);
  if (pane !== null) return { actor: timer.owner, pane };
  return timer.deliver_pane ? { actor: timer.deliver_actor, pane: timer.deliver_pane } : null;
}

function ownerPaneToTell(timer: TimerRow, snapshot: AliveSnapshot | null): string | null {
  if (timer.owner === timer.deliver_actor) return null;
  const pane = ownerPaneIfLive(timer, snapshot);
  if (pane === null || pane === timer.deliver_pane) return null;
  return pane;
}

// The command recorded for whoever this notice is aimed at, resolved the way DELIVER_SOCKET_JOIN
// resolves it. '' means no row, which is "no fact recorded" and not "unclassifiable".
function commandForActor(actorId: string): string {
  const row = stmt(
    `SELECT command FROM agents WHERE actor_id = ?
      ORDER BY (status = 'running') DESC, id DESC LIMIT 1`,
  ).get(actorId) as { command: string } | undefined;
  return row?.command ?? "";
}

// The first argument is only ever read for these two columns, so a notice with no timer behind it -
// the janitor's dead-process report - routes through here too rather than growing a second INSERT
// that a future column would silently miss.
function insertNotice(
  timer: { project_id: number; owner: string },
  deliverActor: string,
  pane: string,
  body: string,
  parentTimerId: number | null,
): number {
  return (
    stmt(
      `INSERT INTO wakes (project_id, owner, body, kind, deliver_actor, deliver_pane, due_at, parent_wake_id, minted_by)
       VALUES (?, ?, ?, 'delay', ?, ?, datetime('now'), ?, ?)
       RETURNING id`,
    ).get(timer.project_id, timer.owner, body, deliverActor, pane, parentTimerId, DELIVERED_BY) as { id: number }
  ).id;
}

function pendingNoticeFor(parentTimerId: number, conditions: readonly string[]): { id: number } | undefined {
  const placeholders = conditions.map(() => "?").join(", ");
  return stmt(
    `SELECT t.id FROM wakes t
      WHERE t.parent_wake_id = ? AND ${pendingOneShotWhere("t.")}
        AND EXISTS (
          SELECT 1 FROM wake_idle_notices n WHERE n.notice_wake_id = t.id AND n.condition IN (${placeholders})
        )
      ORDER BY t.id DESC LIMIT 1`,
  ).get(parentTimerId, ...conditions) as { id: number } | undefined;
}

function updateNoticeInPlace(noticeId: number, body: string): boolean {
  return (
    stmt(
      `UPDATE wakes SET body = ?, created_at = datetime('now')
        WHERE id = ? AND ${pendingOneShotWhere()}`,
    ).run(body, noticeId).changes === 1
  );
}

function claimBlockNotice(timerId: number, agentId: number, blockedSince: string): boolean {
  return (
    stmt(
      `INSERT OR IGNORE INTO wake_block_notices (wake_id, agent_id, blocked_since)
       VALUES (?, ?, ?)`,
    ).run(timerId, agentId, blockedSince).changes === 1
  );
}

const claimModalHoldWithNotice = db.transaction(
  (timer: TimerRow, pane: string, body: string, target: { agentId: number | null; blockedSince: string }): boolean => {

    const claimed =
      stmt(
        `UPDATE wakes SET held_at = datetime('now'), held_reason = ?,
           first_held_at = COALESCE(CASE WHEN held_at IS NULL THEN NULL ELSE first_held_at END, datetime('now'))
          WHERE id = ? AND (${activeWakeWhere()})
            AND due_at IS ? AND body IS ? AND repeat_every_ms IS ?
            AND clock_at IS ? AND clock_zone IS ? AND clock_repeat IS ?
            AND held_reason IS NOT ?`,
      ).run(
        HELD_REASON_MODAL_CHOICE,
        timer.id,
        timer.due_at,
        timer.body,
        timer.repeat_every_ms,
        timer.clock_at,
        timer.clock_zone,
        timer.clock_repeat,
        HELD_REASON_MODAL_CHOICE,
      ).changes === 1;
    if (!claimed) return false;

    if (
      target.agentId !== null &&
      target.blockedSince !== "" &&
      !claimBlockNotice(timer.id, target.agentId, target.blockedSince)
    ) {
      return false;
    }
    insertNotice(timer, timer.owner, pane, body, timer.id);
    return true;
  },
);

function noteModalHold(timer: TimerRow, snapshot: AliveSnapshot | null): void {

  if (timer.held_reason !== HELD_REASON_MODAL_CHOICE) {
    try {
      const pane = ownerPaneToTell(timer, snapshot);
      if (pane !== null) {
        const target = heldTarget(timer);
        const body = holdNoticeBody(timer, target);
        if (claimModalHoldWithNotice.immediate(timer, pane, body, target)) return;
      }
    } catch {

    }
  }
  holdTimer(timer, HELD_REASON_MODAL_CHOICE);
}

const claimUnsubmittedInputHoldWithNotice = db.transaction(
  (timer: TimerRow, pane: string, body: string): boolean => {

    const claimed =
      stmt(
        `UPDATE wakes SET held_at = datetime('now'), held_reason = ?,
           first_held_at = COALESCE(CASE WHEN held_at IS NULL THEN NULL ELSE first_held_at END, datetime('now'))
          WHERE id = ? AND (${activeWakeWhere()})
            AND due_at IS ? AND body IS ? AND repeat_every_ms IS ?
            AND clock_at IS ? AND clock_zone IS ? AND clock_repeat IS ?
            AND held_reason IS NOT ?`,
      ).run(
        HELD_REASON_UNSUBMITTED_INPUT,
        timer.id,
        timer.due_at,
        timer.body,
        timer.repeat_every_ms,
        timer.clock_at,
        timer.clock_zone,
        timer.clock_repeat,
        HELD_REASON_UNSUBMITTED_INPUT,
      ).changes === 1;
    if (!claimed) return false;

    // Deliberate widening beyond todo 314's two call sites (todo 322): a notice about a cancelled
    // wake has nothing left to say, and with noticeDisposition's finish-shaped exemption above this
    // link is pure cascade - it can never be aged out for sitting undelivered.
    insertNotice(timer, timer.owner, pane, body, timer.id);
    return true;
  },
);

function noteUnsubmittedInputHold(timer: TimerRow, snapshot: AliveSnapshot | null): void {

  if (timer.held_reason === HELD_REASON_UNSUBMITTED_INPUT) {
    holdTimer(timer, HELD_REASON_UNSUBMITTED_INPUT);
    return;
  }

  if (timer.owner === timer.deliver_actor) {

    holdTimer(timer, HELD_REASON_UNSUBMITTED_INPUT);
    return;
  }

  try {
    const pane = ownerPaneToTell(timer, snapshot);
    if (pane !== null) {
      const target = heldTarget(timer);
      const body = unsubmittedInputNoticeBody(timer, target);
      if (claimUnsubmittedInputHoldWithNotice.immediate(timer, pane, body)) return;

      holdTimer(timer, HELD_REASON_UNSUBMITTED_INPUT);
      return;
    }
  } catch {

  }
  holdTimer(timer, HELD_REASON_UNSUBMITTED_INPUT_OWNER_UNRESOLVED);
}

const BLOCKED_EPISODE = `COALESCE(a.state_changed_at, '') AS episode`;

const oneShotBlockedRows = (timer: TimerRow): CrewRow[] => {
  const ids = JSON.parse(timer.watch) as number[];
  if (ids.length === 0) return [];
  return stmt(
    `SELECT ${CREW_COLUMNS}, ${BLOCKED_EPISODE}
       FROM agents a
      WHERE a.id IN (${ids.map(() => "?").join(",")})
        AND a.status = 'running' AND a.agent_state = 'waiting'`,
  ).all(...ids) as CrewRow[];
};

const standingBlockedRows = (timer: TimerRow, tellActor: string): CrewRow[] =>
  stmt(
    `SELECT ${CREW_COLUMNS}, ${BLOCKED_EPISODE}
       FROM agents a
      WHERE a.project_id = ? AND a.kind = 'agent' AND a.status = 'running' AND a.actor_id != ?
        AND a.agent_state = 'waiting'
      ORDER BY a.id`,
  ).all(timer.project_id, tellActor) as CrewRow[];

function blockedWatchedAgents(
  timer: TimerRow,
  snapshot: AliveSnapshot,
  tellActor: string,
): { id: number; name: string; pane: string; socket: string; command: string; blockedSince: string }[] {
  const rows = isStandingWatch(timer) ? standingBlockedRows(timer, tellActor) : oneShotBlockedRows(timer);
  return rows

    .filter((r) => rowOwnership(r, snapshot) === "live")
    .map((r) => ({
      id: r.id,
      name: r.name,
      pane: r.tmux_target,
      socket: r.tmux_socket,
      command: r.command,
      blockedSince: r.episode,
    }));
}

const stillPending = (timerId: number): boolean =>
  stmt(
    `SELECT 1 AS hit FROM wakes WHERE id = ? AND ${pendingOneShotWhere()}`,
  ).get(timerId) !== undefined;

const claimBlockNoticeWithNotice = db.transaction(
  (
    timer: TimerRow,
    agentId: number,
    blockedSince: string,
    tell: { actor: string; pane: string },
    body: string,
  ): boolean => {
    if (!stillPending(timer.id)) return false;
    if (!claimBlockNotice(timer.id, agentId, blockedSince)) return false;
    insertNotice(timer, tell.actor, tell.pane, body, timer.id);
    return true;
  },
);

const claimBlockBatch = db.transaction(
  (
    timer: TimerRow,
    tell: { actor: string; pane: string },
    blocked: { id: number; name: string; blockedSince: string }[],
    observedAt: string,
  ): boolean => {
    if (!stillPending(timer.id)) return false;

    const won = blocked.filter((a) => claimBlockNotice(timer.id, a.id, a.blockedSince));
    if (won.length === 0) return false;
    insertNotice(
      timer,
      tell.actor,
      tell.pane,
      standingBlockNoticeBody(
        timer,
        won.map((a) => a.name),
        observedAt,
      ),
      null,
    );
    return true;
  },
);

function noteBlockedWatched(timer: TimerRow, snapshot: AliveSnapshot, choices: ChoiceCache): void {
  try {
    const tell = blockNoticeTarget(timer, snapshot);
    if (tell === null) return;
    const tellPane = tell.pane;
    const batched: { id: number; name: string; blockedSince: string }[] = [];
    for (const agent of blockedWatchedAgents(timer, snapshot, tell.actor)) {

      if (agent.pane === tellPane) continue;
      if (alreadyToldAbout(timer.id, agent.id, agent.blockedSince)) continue;

      if (recentlyHadNoDialog(agent.socket, agent.pane)) continue;
      const choice = awaitingChoice(agent.pane, agent.command, choices);
      if (choice !== true) {

        if (choice === false) rememberNoDialog(agent.socket, agent.pane);
        continue;
      }

      if (isStandingWatch(timer)) {
        batched.push(agent);
        continue;
      }
      claimBlockNoticeWithNotice.immediate(
        timer,
        agent.id,
        agent.blockedSince,
        tell,
        blockNoticeBody(timer, agent.name),
      );
    }
    if (batched.length > 0) claimBlockBatch.immediate(timer, tell, batched, storeNow());
  } catch {

  }
}

function alreadyToldAbout(timerId: number, agentId: number, blockedSince: string): boolean {
  return (
    stmt(
      `SELECT 1 AS hit FROM wake_block_notices
        WHERE wake_id = ? AND agent_id = ? AND blocked_since = ?`,
    ).get(timerId, agentId, blockedSince) !== undefined
  );
}

const CONDITION_IDLE = "idle";
const CONDITION_GONE = "gone";

const NOTICE_MAX_AGE = "-1 hours";
const PANE_CAPTURE_UNKNOWN_MAX_AGE = "-1 hours";

const ROSTER_STILL_GOING = 8;

const FINISHED_SHOWN_CAP = ROSTER_STILL_GOING;

const STANDING_EXPIRED_NOTE =
  "this standing watch has expired and nothing is watching now; set a new one if the crew is still working";

const unreported = (condition: string, episode: string): string => `NOT EXISTS (
    SELECT 1 FROM wake_idle_notices n LEFT JOIN wakes nt ON nt.id = n.notice_wake_id
     WHERE n.wake_id = ? AND n.agent_id = a.id AND n.condition = '${condition}' AND n.episode = ${episode}
       AND NOT (${spentUntypedNotice("nt")}))`;

const CREW_COLUMNS =
  `a.id, a.name, a.actor_id, a.tmux_target, a.tmux_socket, a.pane_pid, a.agent_state,
   a.state_changed_at, a.status, a.command, a.kind, a.resumed_at, a.closed_at,
   a.cwd, a.session_id, a.transcript_path`;

interface CrewRow extends ContextWorker {
  id: number;
  name: string;
  actor_id: string;
  tmux_target: string;
  tmux_socket: string;
  pane_pid: string;
  agent_state: string;
  state_changed_at: string | null;
  status: string;
  command: string;
  kind: string;
  resumed_at: string;
  closed_at: string | null;
  episode: string;
}

interface StandingCandidate {
  condition: string;
  row: CrewRow;
}

// Scopes a standing watch to the OWNER's own crew (bound to owner, not deliver_actor - a watch can
// deliver elsewhere). Keeps a NULL parent_actor_id in rather than filtering it. Does not apply to
// stallCandidateRows below - see .claude/skills/hive-internals/references/worker-state.md.
export const OWNED_BY_WATCH = "AND (a.parent_actor_id = ? OR a.parent_actor_id IS NULL)";

function standingIdleRows(timer: TimerRow): CrewRow[] {
  return (
    stmt(
      `SELECT ${CREW_COLUMNS}, a.state_changed_at AS episode
         FROM agents a
        WHERE a.project_id = ? AND a.kind = 'agent' AND a.status = 'running' AND a.actor_id != ?
          AND a.agent_state = 'idle' AND a.state_changed_at IS NOT NULL
          ${OWNED_BY_WATCH}
          AND ${unreported(CONDITION_IDLE, "a.state_changed_at")}
        ORDER BY a.id`,
    ).all(timer.project_id, timer.deliver_actor, timer.owner, timer.id) as CrewRow[]
  ).filter(finishedIdle);
}

function standingGoneRows(timer: TimerRow): CrewRow[] {
  return stmt(
    `SELECT ${CREW_COLUMNS}, a.closed_at AS episode
       FROM agents a
      WHERE a.project_id = ? AND a.kind = 'agent' AND a.status = 'closed' AND a.actor_id != ?
        AND NOT (${finishedIdleSql("a")})
        AND a.parked_at = ''
        AND a.closed_at IS NOT NULL
        ${OWNED_BY_WATCH}
        AND ${unreported(CONDITION_GONE, "a.closed_at")}
      ORDER BY a.id`,
  ).all(timer.project_id, timer.deliver_actor, timer.owner, timer.id) as CrewRow[];
}

const CONDITION_CLOSED_BY_DELIVER_ACTOR = "closed_by_deliver_actor";

export function markGoneReported(agentId: number, projectId: number, deliverActor?: string): void {
  stmt(
    `INSERT OR IGNORE INTO wake_idle_notices (wake_id, agent_id, condition, episode)
       SELECT t.id, a.id, '${CONDITION_GONE}', a.closed_at
         FROM wakes t
         JOIN agents a ON a.id = ?
        WHERE t.project_id = ? AND t.kind = 'idle_any' AND t.watch_scope IS NOT NULL
          AND ${pendingOneShotWhere("t.")}
          AND a.project_id = t.project_id
          AND (? IS NULL OR t.deliver_actor = ?)
          AND a.closed_at IS NOT NULL`,
  ).run(agentId, projectId, deliverActor ?? null, deliverActor ?? null);
  if (deliverActor !== undefined) {
    stmt(
      `INSERT OR IGNORE INTO wake_idle_notices (wake_id, agent_id, condition, episode)
         SELECT t.id, a.id, '${CONDITION_CLOSED_BY_DELIVER_ACTOR}', a.closed_at
           FROM wakes t JOIN agents a ON a.id = ? AND a.project_id = t.project_id
          WHERE t.project_id = ? AND t.kind = 'idle_any' AND t.watch_scope IS NOT NULL
            AND t.cancelled_at IS NULL AND t.deliver_actor = ? AND a.closed_at IS NOT NULL
            AND (${pendingOneShotWhere("t.")} OR EXISTS (
              SELECT 1 FROM wakes child JOIN wake_idle_notices n ON n.notice_wake_id = child.id
               WHERE child.parent_wake_id = t.id AND n.agent_id = a.id
                 AND ${pendingOneShotWhere("child.")}))`,
    ).run(agentId, projectId, deliverActor);
  }
}

export function seedGoneCursor(timerId: number, projectId: number): void {
  stmt(
    `INSERT OR IGNORE INTO wake_idle_notices (wake_id, agent_id, condition, episode)
       SELECT ?, a.id, '${CONDITION_GONE}', a.closed_at
         FROM agents a
        WHERE a.project_id = ? AND a.kind = 'agent' AND a.status = 'closed'
          AND a.closed_at IS NOT NULL`,
  ).run(timerId, projectId);
}

function idleIsAFreshTransition(timerId: number, row: CrewRow): boolean {
  const previous = (
    stmt(
      `SELECT MAX(episode) AS episode FROM wake_idle_notices
        WHERE wake_id = ? AND agent_id = ? AND condition = '${CONDITION_IDLE}'`,
    ).get(timerId, row.id) as { episode: string | null }
  ).episode;
  if (previous === null) return true;

  const log = stmt(
    "SELECT MIN(created_at) AS oldest, datetime(?, '+1 seconds') AS bound FROM agent_state_log",
  ).get(previous) as { oldest: string | null; bound: string };
  if (log.oldest === null || log.oldest >= log.bound) return true;
  return (
    stmt(
      `SELECT 1 AS hit FROM agent_state_log
        WHERE actor_id = ? AND state IN ('working', 'waiting')
          AND created_at > ? AND created_at < datetime(?, '+1 seconds') LIMIT 1`,
    ).get(row.actor_id, previous, row.episode) !== undefined
  );
}

// A GONE report whose underlying row has moved since it was claimed as GONE is a warning about a
// wrong fact already sitting in this same notice, not mere detail - it must stay visible even in the
// short lead-facing render below, or a lead reading only the one-line summary would trust a stale
// obituary with nothing telling it not to.
const isStaleGoneReport = (c: StandingCandidate): boolean =>
  c.condition === CONDITION_GONE && (c.row.status !== "closed" || c.row.closed_at !== c.row.episode);

interface StillGoingRow {
  name: string;
  actor_id: string;
  agent_state: string;
  state_changed_at: string | null;
  status: string;
  command: string;
  kind: string;
  resumed_at: string;
}

// Shared by the crew render and the full render's own roster, so both agree on who a standing watch
// will ever report - OWNED_BY_WATCH excludes a grandchild the same way the finish rosters above do,
// or "N still going" promises an update the watch will never deliver.
function stillGoingRows(timer: TimerRow): StillGoingRow[] | null {
  try {
    return stmt(
      `SELECT a.name, a.actor_id, a.agent_state, a.state_changed_at, a.status, a.command, a.kind, a.resumed_at
         FROM agents a
        WHERE a.project_id = ? AND a.kind = 'agent' AND a.status = 'running'
          AND NOT (${finishedIdleSql("a")}) AND a.actor_id != ?
          ${OWNED_BY_WATCH}
        ORDER BY a.id`,
    ).all(timer.project_id, timer.deliver_actor, timer.owner) as StillGoingRow[];
  } catch {
    return null;
  }
}

// The Stop payload that latched THIS episode idle, and only that one: `stateFor("stop")` is the sole
// branch that can write idle, so the event filter names the writer rather than assuming it, and the
// floor AND ceiling together tie the row to the episode the notice is reporting (the notify branch's
// `unchanged` rows are what fooled issue #38). The ceiling is not symmetry for its own sake: this
// renders at DELIVERY time, so a held notice outlives the episode it claimed, and the newest stop row
// is then a different episode's - naming ITS tasks, or blanking the clause on a finish that really did
// leave a shell running. The 2s slack either side is clock granularity, the state write being seconds
// and the log write milliseconds later, and bounds nothing.
function liveTasksAtIdle(actorId: string, episode: string | null): LiveBackgroundTask[] {
  if (episode === null) return [];
  try {
    const row = stmt(
      `SELECT payload FROM agent_state_log
        WHERE actor_id = ? AND event = 'stop'
          AND created_at >= datetime(?, '-2 seconds') AND created_at <= datetime(?, '+2 seconds')
        ORDER BY id DESC LIMIT 1`,
    ).get(actorId, episode, episode) as { payload: string } | undefined;
    if (row === undefined) return [];
    return liveBackgroundTasks((JSON.parse(row.payload) as { background_tasks?: unknown }).background_tasks);
  } catch {
    return [];
  }
}

// A worker that backgrounded a shell and ended its turn IS idle - the latch is right - and it is also
// not finished. A GONE row gets no clause: its pane is gone, so what it was waiting on is not
// actionable. Both renders carry the fact: the crew render puts it on that worker's own line, the
// full one adds each task's own description.
function liveTasksForFinish(c: StandingCandidate): LiveBackgroundTask[] {
  return c.condition === CONDITION_IDLE ? liveTasksAtIdle(c.row.actor_id, c.row.episode) : [];
}

// One entry per WORKER, in the state hive reads at DELIVERY time, however many turns that worker
// finished while the notice was held. The claim rows stay per-episode - they are what stops a finish
// being re-reported - and only this render collapses them, keeping the LAST claim per worker because
// that is the episode whose background tasks and whose state are still current.
function crewFromClaims(finished: StandingCandidate[]): StandingCandidate[] {
  const byAgent = new Map<number, StandingCandidate>();
  for (const c of finished) byAgent.set(c.row.id, c);
  return [...byAgent.values()];
}

// Every clause here is a fact about NOW, never about the episode that was claimed, so that a worker
// which took new work while the notice sat held reads as working rather than as a second crew member.
// The two states that are NOT forward progress get said in words rather than by their enum name: this
// render is the only text a lead reads, so `waiting` reading as work resumed would contradict, in the
// pane, the warning the full render prints - and a resumed worker has no state yet at all.
function crewStateClause(c: StandingCandidate): string {
  if (isStaleGoneReport(c)) {
    return "STALE - its GONE report has moved since; verify with agent_output before trusting it";
  }
  if (c.row.status !== "running") return "gone";
  if (awaitingFirstPrompt(c.row)) return "resumed, awaiting its first assignment";
  if (c.row.agent_state === "waiting") return "waiting - may be stopped on a dialog; read its pane";
  if (c.row.agent_state === "unknown") return "state unknown - read its pane";
  if (c.row.agent_state !== "idle") return `${c.row.agent_state} again since it reported in`;
  const live = liveTasksForFinish(c);
  return live.length === 0 ? "idle" : `idle, ${describeLiveTasks(live)} running - may not be done`;
}

function contextClause(row: ContextWorker & { command: string; kind: string }): string {
  const kind = harnessFor(row.command).contextRecord;
  if (row.kind !== "agent" || kind == null) return "";
  const fill = readContextFill(kind, row);
  return fill === null ? ", context unavailable" : `, context ${fill.used_percent}%`;
}

// Rendered at DELIVERY time only, from the notice row's own wake_idle_notices claim rows - never at
// write time. The stored body (below) always carries the full text, so wake_get(noticeId) returns
// real detail. A stale-GONE diagnostic (isStaleGoneReport) stays inline: it corrects a fact THIS SAME
// line asserts, not detail deferrable to a lookup.
// The still-going tally counts only workers this render has NOT already described, and says "other"
// so the exclusion is on the page rather than inferred: a worker named above and also counted here
// read as a crew of two. It subtracts `shown`, never the whole crew: a worker past the cap was
// claimed but never described, so subtracting it can print "Nothing else is running" while it works.
function standingNoticeBodyShort(timer: TimerRow, finished: StandingCandidate[], noticeId: number): string {
  const crew = crewFromClaims(finished);
  const shown = crew.slice(0, FINISHED_SHOWN_CAP);
  const lines = shown.map((c) => `${c.row.name}: ${crewStateClause(c)}${contextClause(c.row)}.`);

  const reported = new Set(shown.map((c) => c.row.actor_id));
  const rows = stillGoingRows(timer);
  const others = rows === null ? null : rows.filter((r) => !reported.has(r.actor_id)).length;

  const tail: string[] = [];
  const omitted = crew.length - shown.length;
  if (omitted > 0) tail.push(`And ${omitted} more not shown.`);
  if (others !== null) {
    tail.push(others === 0 ? "Nothing else is running." : `${others} other${others === 1 ? "" : "s"} still going.`);
  }
  tail.push(`wake_get(${noticeId}) for detail.`);
  return [...lines, tail.join(" ")].join("\n");
}

function backgroundTaskSentence(c: StandingCandidate): string {
  const live = liveTasksForFinish(c);
  if (live.length === 0) return "";
  return (
    `. It went idle with ${describeLiveTasks(live)} still running ` +
    `(${live.map(describeOneTask).join("; ")}), so it may be WAITING on that rather than finished - ` +
    "read its pane before you act on this line."
  );
}

function standingNoticeBody(
  timer: TimerRow,
  finished: StandingCandidate[],
  totalFinished: number,
  carriedTotal: number,
  span: { lo: string; hi: string } | null,
): string {
  const lines = [
    `${totalFinished} worker(s) in this project have finished or gone away since standing watch ` +
      `#${timer.id} last spoke:`,
  ];
  for (const c of finished) {
    lines.push(
      c.condition === CONDITION_GONE
        ?

          isStaleGoneReport(c)
            ? `  ${c.row.name}: was reported GONE earlier in this hold, but its row's state has moved since - ` +
              `it may have been resumed, or closed again at a different time. Read its CURRENT state with ` +
              `agent_output(name: "${c.row.name}") rather than trusting this line; do not treat it as gone ` +
              "based on this notice alone."
            :

              reportsAgentStateLog(c.row) && c.row.state_changed_at === null
              ? `  ${c.row.name}: GONE - hive last read it as ${c.row.agent_state}, and its row was closed at ` +
                `${c.row.episode}. It was never given an assignment, so nothing was in flight.`
              : `  ${c.row.name}: GONE - hive last read it as ${c.row.agent_state}, and its row was closed at ` +
                `${c.row.episode}, so there is no terminal left to read. Check its branch, its todo and any ` +
                "pad it was writing for what landed before it stopped."
        : `  ${c.row.name}: ${stateNowClause(c.row)}${backgroundTaskSentence(c)}`,
    );
  }

  if (totalFinished > finished.length) {
    lines.push(`...and ${totalFinished - finished.length} more finish(es) not shown above.`);
  }

  if (carriedTotal > 0 && span !== null) {
    lines.push(
      `This notice was updated in place rather than queued behind the one before it: ${carriedTotal} of the ` +
        `${totalFinished} above were already known before this update. Every finish this notice covers spans ` +
        `${span.lo} to ${span.hi}.`,
    );
  }
  const rows = stillGoingRows(timer);
  let shown: string[] = [];
  let more = 0;
  const asked = rows !== null;
  if (rows !== null) {
    more = Math.max(0, rows.length - ROSTER_STILL_GOING);

    shown = rows
      .slice(0, ROSTER_STILL_GOING)
      .map((r) =>
        r.agent_state === "idle" && !finishedIdle(r)
          ? `${r.name} (awaiting first assignment)`
          : `${r.name} (${stateNowClause(r)})`,
      );
  }
  if (shown.length > 0) {
    lines.push(`Still going: ${shown.join("; ")}${more > 0 ? `, and ${more} more` : ""}.`);
  } else if (asked) {
    lines.push("Nothing else in this project is running right now.");
  }
  lines.push(
    'Read each finished worker with agent_output(name: "<name>") before acting on it. hive fires this on ' +
      "each worker's own hook state, so a terminal still showing work means that worker is NOT finished. A " +
      "worker reading `waiting` may be stopped on a dialog nobody has answered; read its pane.",
  );

  lines.push(`--- what you asked to be told when this happened ---\n${timer.body}`);
  lines.push(
    `Wake #${timer.id} is STILL WATCHING this project and speaks again on the next finish - you do not have ` +
      `to re-arm it. It expires at ${timer.max_wait_at ?? "an unrecorded time"}; stop it with ` +
      `wake_cancel(wake_id: ${timer.id}).`,
  );
  return lines.join("\n");
}

function rearmSpentEpisode(timerId: number, agentId: number, condition: string, episode: string): boolean {
  return stmt(
    `DELETE FROM wake_idle_notices
      WHERE wake_id = ? AND agent_id = ? AND condition = ? AND episode = ?
        AND notice_wake_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM wakes t WHERE t.id = wake_idle_notices.notice_wake_id
                      AND ${spentUntypedNotice("t")})`,
  ).run(timerId, agentId, condition, episode).changes > 0;
}

function claimEpisode(timerId: number, agentId: number, condition: string, episode: string): boolean {
  return (
    stmt(
      `INSERT OR IGNORE INTO wake_idle_notices (wake_id, agent_id, condition, episode)
       VALUES (?, ?, ?, ?)`,
    ).run(timerId, agentId, condition, episode).changes === 1
  );
}

function stampEpisodeNotice(
  noticeId: number,
  timerId: number,
  agentId: number,
  condition: string,
  episode: string,
): void {
  stmt(
    `UPDATE wake_idle_notices SET notice_wake_id = ?
      WHERE wake_id = ? AND agent_id = ? AND condition = ? AND episode = ?`,
  ).run(noticeId, timerId, agentId, condition, episode);
}

function storedMessageCoversIdle(timer: TimerRow, candidate: StandingCandidate): boolean {
  if (
    candidate.condition !== CONDITION_IDLE ||
    timer.owner !== timer.deliver_actor ||
    awaitingFirstPrompt(candidate.row) ||
    liveTasksForFinish(candidate).length > 0
  ) return false;

  const current = stmt(
    `SELECT a.id FROM agents a
      WHERE a.id = ? AND a.project_id = ? AND a.actor_id = ? AND a.kind = 'agent'
        AND a.status = 'running' AND a.agent_state = 'idle' AND a.state_changed_at = ?
        AND (a.parent_actor_id = ? OR a.parent_actor_id IS NULL)`,
  ).get(candidate.row.id, timer.project_id, candidate.row.actor_id, candidate.row.episode, timer.owner);
  if (current === undefined) return false;

  const stops = stmt(
    `SELECT id, created_at, payload FROM agent_state_log
      WHERE actor_id = ? AND event = 'stop' AND state = 'idle'
        AND created_at >= datetime(?, '-2 seconds') AND created_at <= datetime(?, '+2 seconds')
      ORDER BY id`,
  ).all(candidate.row.actor_id, candidate.row.episode, candidate.row.episode) as
    { id: number; created_at: string; payload: string }[];
  if (stops.length !== 1) return false;
  const stop = stops[0];
  let backgroundTasks: unknown;
  try {
    backgroundTasks = (JSON.parse(stop.payload) as { background_tasks?: unknown }).background_tasks;
  } catch {
    return false;
  }
  if (!Array.isArray(backgroundTasks)) {
    if (harnessFor(candidate.row.command).name !== "codex") return false;
    backgroundTasks = [];
  }
  if (liveBackgroundTasks(backgroundTasks).length > 0) {
    return false;
  }

  const prompt = stmt(
    `SELECT id, created_at FROM agent_state_log
      WHERE actor_id = ? AND event = 'prompt' AND id < ?
      ORDER BY id DESC LIMIT 1`,
  ).get(candidate.row.actor_id, stop.id) as { id: number; created_at: string } | undefined;
  if (prompt === undefined) return false;

  const stopMs = Date.parse(stop.created_at);
  if (!Number.isFinite(stopMs)) return false;
  const messages = stmt(
    `SELECT m.created_at FROM agent_messages m
      JOIN agents recipient ON recipient.id = m.to_agent_id
      WHERE m.project_id = ? AND m.from_actor = ? AND recipient.project_id = m.project_id
        AND recipient.actor_id = ? AND recipient.kind = 'lead'
        AND m.delivery_status = ? AND (m.confirmed_at IS NOT NULL OR m.typed_at IS NOT NULL)
        AND m.created_at > ? AND m.created_at < ?
      ORDER BY m.id DESC`,
  ).all(
    timer.project_id,
    candidate.row.actor_id,
    timer.owner,
    MESSAGE_STATUS.complete,
    prompt.created_at,
    stop.created_at,
  ) as { created_at: string }[];
  return messages.some(({ created_at }) => {
    const messageMs = Date.parse(created_at);
    return Number.isFinite(messageMs) && stopMs > messageMs && stopMs - messageMs <= 30_000;
  });
}

function crewRowForRender(agentId: number, episode: string): CrewRow | null {
  const row = stmt(`SELECT ${CREW_COLUMNS} FROM agents a WHERE a.id = ?`).get(agentId) as
    | Omit<CrewRow, "episode">
    | undefined;
  return row === undefined ? null : { ...row, episode };
}

const claimStandingBatch = db.transaction(
  (timer: TimerRow, candidates: StandingCandidate[]): boolean => {
    if (!stillPending(timer.id)) return false;
    const won: StandingCandidate[] = [];
    for (const c of candidates) {
      rearmSpentEpisode(timer.id, c.row.id, c.condition, c.row.episode);
      if (!claimEpisode(timer.id, c.row.id, c.condition, c.row.episode)) continue;
      if (storedMessageCoversIdle(timer, c)) continue;
      won.push(c);
    }
    if (won.length === 0) return false;

    const pending = pendingNoticeFor(timer.id, [CONDITION_IDLE, CONDITION_GONE]);
    if (pending !== undefined) {

      const priorStats = stmt(
        `SELECT COUNT(*) AS n, MIN(episode) AS lo, MAX(episode) AS hi
           FROM wake_idle_notices WHERE notice_wake_id = ?`,
      ).get(pending.id) as { n: number; lo: string | null; hi: string | null };
      const priorCap = Math.max(0, FINISHED_SHOWN_CAP - won.length);
      const prior = stmt(
        `SELECT agent_id, condition, episode FROM wake_idle_notices WHERE notice_wake_id = ?
           ORDER BY episode DESC LIMIT ?`,
      ).all(pending.id, priorCap) as { agent_id: number; condition: string; episode: string }[];
      const carried: StandingCandidate[] = [];
      for (const p of prior) {
        const row = crewRowForRender(p.agent_id, p.episode);

        if (row !== null) carried.push({ condition: p.condition, row });
      }
      const finished = [...carried, ...won];
      const totalFinished = priorStats.n + won.length;

      const spanValues = [priorStats.lo, priorStats.hi, ...won.map((c) => c.row.episode)].filter(
        (v): v is string => v !== null,
      );
      const span =
        spanValues.length > 0
          ? {
              lo: spanValues.reduce((a, b) => (a < b ? a : b)),
              hi: spanValues.reduce((a, b) => (a > b ? a : b)),
            }
          : null;
      if (
        updateNoticeInPlace(pending.id, standingNoticeBody(timer, finished, totalFinished, priorStats.n, span))
      ) {
        for (const c of won) stampEpisodeNotice(pending.id, timer.id, c.row.id, c.condition, c.row.episode);
        return true;
      }

    }
    const noticeId = insertNotice(
      timer,
      timer.deliver_actor,
      timer.deliver_pane,
      standingNoticeBody(timer, won.slice(0, FINISHED_SHOWN_CAP), won.length, 0, null),
      timer.id,
    );
    for (const c of won) {
      stampEpisodeNotice(noticeId, timer.id, c.row.id, c.condition, c.row.episode);
    }
    return true;
  },
);

function noteStandingTransitions(timer: TimerRow, snapshot: AliveSnapshot | null): void {
  try {
    const pane = timer.deliver_pane;
    const candidates: StandingCandidate[] = [];
    for (const row of standingGoneRows(timer)) {
      candidates.push({ condition: CONDITION_GONE, row });
    }

    if (snapshot !== null) {
      for (const row of standingIdleRows(timer)) {
        if (row.tmux_target === pane) continue;
        if (rowOwnership(row, snapshot) !== "live") continue;
        if (!idleIsAFreshTransition(timer.id, row)) continue;
        candidates.push({ condition: CONDITION_IDLE, row });
      }
    }
    if (candidates.length === 0) return;
    claimStandingBatch.immediate(timer, candidates);
  } catch {

  }
}

const CONDITION_STALL = "stall";

const STALL_BOUND_SQL = `-${STALL_BOUND_SECONDS} seconds`;

interface StallRow extends CrewRow {
  cwd: string;
  session_id: string;
  transcript_path: string;
}

function stallCandidateRows(timer: TimerRow, tellActor: string): StallRow[] {
  return stmt(
    `SELECT ${CREW_COLUMNS}, a.cwd, a.session_id, a.transcript_path, a.state_changed_at AS episode
       FROM agents a
      WHERE a.project_id = ? AND a.kind = 'agent' AND a.status = 'running' AND a.actor_id != ?
        AND a.agent_state IN ('working', 'waiting')
        AND a.state_changed_at IS NOT NULL
        AND a.state_changed_at < datetime('now', ?)
        AND ${unreported(CONDITION_STALL, "a.state_changed_at")}
      ORDER BY a.id`,
  ).all(timer.project_id, tellActor, STALL_BOUND_SQL, timer.id) as StallRow[];
}

export type TranscriptStaleness = { seconds: number } | "never";

export function transcriptStaleness(
  row: { command: string; cwd: string; session_id: string; transcript_path: string },
  now: number = Date.now(),
): TranscriptStaleness {
  // Claude's transcript is a directory resolved from cwd; codex hands hive the exact file
  // through its own hook payload instead, stored on the row rather than resolved (todo 591) -
  // transcriptDirFor decides which source this row's harness actually has.
  const path = transcriptDirFor(row.command)
    ? join(transcriptDir(row.cwd), `${row.session_id}.jsonl`)
    : row.transcript_path;
  if (!path) return "never";
  try {
    return { seconds: Math.max(0, Math.round((now - statSync(path).mtimeMs) / 1000)) };
  } catch {
    return "never";
  }
}

export function describeStall(agentState: string, latchedSeconds: number, stale: TranscriptStaleness): string {
  const latched = `has claimed \`${agentState}\` for ${humanizeAge(latchedSeconds)}`;
  if (stale === "never") return `${latched} and has never written a transcript at all.`;
  const quiet = `its transcript has not been written for ${humanizeAge(stale.seconds)}`;
  return agentState === "waiting"
    ? `${latched}, its pane shows no dialog, and ${quiet}.`
    : `${latched} and ${quiet}.`;
}

interface StallCandidate {
  row: StallRow;
  stale: TranscriptStaleness;
}

function stallNoticeBody(timer: TimerRow, stalled: StallCandidate[], observedAt: string): string {
  const lines = [
    `${stalled.length} worker(s) in this project have stopped writing to their transcript while still ` +
      `claiming to be mid-turn. Observed at ${observedAt} (store time):`,
  ];
  for (const c of stalled) {
    lines.push(
      `  ${c.row.name}: ${describeStall(c.row.agent_state, ageSecondsSince(c.row.episode), c.stale)} ` +
        `Read it with ${readPaneCall(c.row.name)}.`,
    );
  }
  lines.push(
    "hive is reporting what it OBSERVED and is NOT saying these workers are dead: a worker inside one very " +
      "long tool call looks identical from here. Read each pane before acting. If a turn really did die, send " +
      "that worker a message AND TELL IT WHAT STATE YOU FOUND - after an API error it does not reliably " +
      "remember what it was doing (.claude/rules/worker-state.md).",
  );
  lines.push(
    `Standing watch #${timer.id} is UNAFFECTED by this notice: nothing was fired, held, cancelled or typed ` +
      "into any of the panes above, and no finish has been suppressed.",
  );
  return lines.join("\n");
}

const claimStallBatch = db.transaction(
  (
    timer: TimerRow,
    tell: { actor: string; pane: string },
    candidates: StallCandidate[],
    observedAt: string,
  ): boolean => {
    if (!stillPending(timer.id)) return false;
    const won: StallCandidate[] = [];
    for (const c of candidates) {
      const rearmed = rearmSpentEpisode(timer.id, c.row.id, CONDITION_STALL, c.row.episode);
      if (!claimEpisode(timer.id, c.row.id, CONDITION_STALL, c.row.episode)) continue;
      if (c.row.agent_state === "waiting" && !rearmed && !claimBlockNotice(timer.id, c.row.id, c.row.episode)) {
        stmt(
          `DELETE FROM wake_idle_notices
            WHERE wake_id = ? AND agent_id = ? AND condition = ? AND episode = ? AND notice_wake_id IS NULL`,
        ).run(timer.id, c.row.id, CONDITION_STALL, c.row.episode);
        continue;
      }
      won.push(c);
    }

    if (won.length === 0) return false;
    const noticeId = insertNotice(timer, tell.actor, tell.pane, stallNoticeBody(timer, won, observedAt), timer.id);
    for (const c of won) {
      stampEpisodeNotice(noticeId, timer.id, c.row.id, CONDITION_STALL, c.row.episode);
    }
    return true;
  },
);

const storeNow = (): string => (stmt("SELECT datetime('now') AS now").get() as { now: string }).now;

function noteStalledCrew(timer: TimerRow, snapshot: AliveSnapshot | null, choices: ChoiceCache): void {
  try {

    const tell = blockNoticeTarget(timer, snapshot);
    if (tell === null) return;
    const now = Date.now();
    const candidates: StallCandidate[] = [];
    for (const row of stallCandidateRows(timer, tell.actor)) {

      if (row.tmux_target === tell.pane) continue;
      if (!reportsAgentStateLog(row)) continue;
      if (row.session_id === "") continue;
      // Same reason as reportStalledWorkers (src/cli.ts): this report corroborates a latch against
      // transcript mtime, and a harness with no transcript signal at all would have nothing to read.
      if (!hasTranscriptSignal(row)) continue;

      const stale = transcriptStaleness(row, now);
      // A stored-path harness (codex) with no readable file has nothing to report from - a missing
      // file is never treated as a stall for it, unlike claude's directory-resolved "never wrote"
      // (todo 591). LOAD-BEARING, do not remove: this SELECT's status='running' snapshot and the
      // statSync above can straddle a concurrent agent_close/agent_park in another process reaping
      // CODEX_HOME mid-tick, and an external deletion of the rollout file is not guarded against at
      // all - either way the file can be gone under a row this tick still sees as running.
      if (stale === "never" && !transcriptDirFor(row.command)) continue;
      if (stale !== "never" && stale.seconds < STALL_BOUND_SECONDS) continue;
      if (row.agent_state === "waiting") {

        if (snapshot === null) continue;
        if (rowOwnership(row, snapshot) !== "live") continue;
        if (awaitingChoice(row.tmux_target, row.command, choices) !== false) continue;
      }
      candidates.push({ row, stale });
    }

    if (candidates.length === 0) return;
    claimStallBatch.immediate(timer, tell, candidates, storeNow());
  } catch {

  }
}

// Two facts, kept apart because they earn opposite endings: a notice whose watch was cancelled is
// one the lead asked for no more of, and a notice too old to type is a finish about to be destroyed
// with nothing said (todo 465).
type NoticeDisposition = "deliver" | "aged" | "orphaned";

function noticeDisposition(timer: TimerRow): NoticeDisposition {
  if (timer.parent_wake_id === null) return "deliver";
  try {
    const check = stmt(
      `SELECT (p.cancelled_at IS NULL) AS live,
              (p.fired_at IS NOT NULL AND NOT ${repeatingWakeWhere("p.")}) AS parent_finished,
              (? >= datetime('now', ?)) AS fresh,
              EXISTS (SELECT 1 FROM wake_idle_notices n WHERE n.notice_wake_id = ?) AS finish_shaped
         FROM wakes p WHERE p.id = ?`,
    ).get(timer.created_at, NOTICE_MAX_AGE, timer.id, timer.parent_wake_id) as
      | { live: number; parent_finished: number; fresh: number; finish_shaped: number }
      | undefined;
    if (check === undefined || check.live !== 1) return "orphaned";
    if (check.finish_shaped !== 1) {
      // A notice ABOUT a wake (modal-hold, unsubmitted input, a one-shot block) dies with that wake
      // in EVERY terminal state, not only cancellation: a one-shot parent that FIRED has nothing left
      // for the notice to report on either. A REPEATING parent's fired_at is not terminal - it only
      // means "fired at least once" - so only cancellation (above) ends one of those. Otherwise the
      // notice never ages on its own, however long the wake genuinely stays pending (todo 322).
      return check.parent_finished === 1 ? "orphaned" : "deliver";
    }
    // Finish-shaped (holds a wake_idle_notices claim): unchanged from before todo 322's fix round. A
    // standing watch that expired via max_wait_at is FIRED, not cancelled, and its finish notice must
    // still age out here with the correct wording, not be silently orphaned.
    const finishes = noticeFinishes(timer);
    if (finishes.suppressed) {
      if (finishes.candidates.length === 0) return "orphaned";
      const parent = stmt("SELECT * FROM wakes WHERE id = ?").get(timer.parent_wake_id) as TimerRow;
      timer.body = standingNoticeBody(parent, finishes.candidates.slice(0, FINISHED_SHOWN_CAP), finishes.candidates.length, 0, null);
      stmt("UPDATE wakes SET body = ? WHERE id = ? AND created_at IS ?").run(timer.body, timer.id, timer.created_at);
    }
    return check.fresh === 1 ? "deliver" : "aged";
  } catch {
    return "deliver";
  }
}

const AGED_OUT_CONDITION: Readonly<Record<string, string>> = {
  [CONDITION_IDLE]: "finished",
  [CONDITION_GONE]: "gone",
  [CONDITION_STALL]: "stalled",
};

function agedOutBody(timer: TimerRow): string {
  const rows = stmt(
    `SELECT a.name, n.condition FROM wake_idle_notices n JOIN agents a ON a.id = n.agent_id
      WHERE n.notice_wake_id = ? ORDER BY n.episode`,
  ).all(timer.id) as { name: string; condition: string }[];
  const finishes = noticeFinishes(timer);
  const visibleRows = finishes.suppressed
    ? finishes.candidates.map((c) => ({ name: c.row.name, condition: c.condition }))
    : rows;
  const shown = visibleRows
    .slice(0, FINISHED_SHOWN_CAP)
    .map((r) => `${r.name} (${AGED_OUT_CONDITION[r.condition] ?? r.condition})`);
  const omitted = visibleRows.length - shown.length;
  const who =
    shown.length > 0
      ? `${visibleRows.length} report(s) about your crew: ${shown.join(", ")}${omitted > 0 ? `, and ${omitted} more` : ""}`
      : "a report about your crew";
  return (
    `hive could not deliver ${who}. The notice sat over an hour waiting for this pane, which is past ` +
    "the age where hive will type one as news, so it was cancelled - and this line exists so that a " +
    "finish is never destroyed silently. Read each one with agent_output(name: \"<name>\") for its " +
    `CURRENT state rather than trusting the ages above; wake_get(wake_id: ${timer.id}) still holds the ` +
    `full text hive was going to type. ${watchStillWatchingClause(timer)}`
  );
}

// A watch that hit max_wait_at is FIRED, not cancelled, so it reaches here reading perfectly healthy.
// Telling a lead it need not re-arm, in hive's own generated prose, when it must, is how a lane ends
// up sitting finished and unnoticed - which this project has paid for twice.
export function watchStillWatchingClause(timer: TimerRow): string {
  const parent = stmt(
    `SELECT (${watchWatchingWhere()}) AS watching,
            (watch_scope IS NOT NULL) AS standing
       FROM wakes WHERE id = ?`,
  ).get(timer.parent_wake_id) as { watching: number; standing: number } | undefined;
  // The parent is not always a standing watch: a modal-hold or one-shot block notice's parent is
  // the ORDINARY wake it is about (todo 322), which has no crew to re-arm a watch for.
  const label =
    parent?.standing === 1 ? `Standing watch #${timer.parent_wake_id}` : `Wake #${timer.parent_wake_id}`;
  return parent !== undefined && parent.watching === 1
    ? `${label} is unaffected and still active.`
    : `${label} is no longer active; set a new one if you still need it.`;
}

// Cancel and replacement are one transaction: if the replacement cannot be written the cancel rolls
// back and the notice is retried, rather than the finish going missing after all. The replacement
// carries NO parent, which is the branch above that exempts it - so the thing that reports an
// age-out cannot itself age out, and nothing re-queues, so nothing loops.
const ageOutNotice = db.transaction((timer: TimerRow): void => {
  const cancelled =
    stmt("UPDATE wakes SET cancelled_at = datetime('now') WHERE id = ? AND created_at IS ? AND cancelled_at IS NULL")
      .run(timer.id, timer.created_at).changes === 1;
  if (!cancelled) return;
  // Parentless, so noticeDisposition can never age it out, and deliverable() holds it forever when
  // the target is unclassifiable: one immortal row per age-out, an hour apart, unbounded.
  if (!screenClassifiable(commandForActor(timer.deliver_actor))) return;
  insertNotice(timer, timer.deliver_actor, timer.deliver_pane, agedOutBody(timer), null);
});

interface DeliveryOwner {
  rowId: number;
  identity: RowPaneIdentity;
}

type DeliverableResult =
  | { ok: true; typedSeen: string; firstHeldAt: string | null; owner: DeliveryOwner | null }
  | { ok: false };

function freshDeliveryRow(timerId: number): DeliveryRow | undefined {
  return stmt(
    `SELECT wakes.deliver_actor, wakes.deliver_pane, ${DELIVER_ROW_COLUMNS}
       FROM wakes ${DELIVER_SOCKET_JOIN} WHERE wakes.id = ? AND wakes.cancelled_at IS NULL`,
  ).get(timerId) as DeliveryRow | undefined;
}

// Applies the hold, cancel or wait for a row-bound wake whose row does not own deliver_pane.
function refuseUnowned(timer: TimerRow, ownership: Exclude<DeliveryOwnership, "live" | "raw">, snapshot: AliveSnapshot | null): void {
  const lead = isLeadActorId(timer.deliver_actor);
  switch (ownership) {
    case "closed":
      if (lead) holdTimer(timer, HELD_REASON_LEAD_ROW_CLOSED);
      else cancelWithReason(timer.id, HELD_REASON_ACTOR_CLOSED);
      return;
    case "unknown":
      // A failed observation re-evaluates next tick; it is never read as gone.
      if (!foreignSocket(timer.deliver_socket) && observationFailed(snapshot)) return;
      holdTimer(timer, lead ? HELD_REASON_PANE_UNKNOWN_LEAD : HELD_REASON_PANE_UNKNOWN_WORKER);
      return;
    case "reissued":
      holdTimer(timer, lead ? HELD_REASON_PANE_REISSUED_LEAD : HELD_REASON_PANE_REISSUED_WORKER);
      return;
    case "gone":
      if (lead) holdTimer(timer, HELD_REASON_LEAD_PANE_DEAD);
      else if (wasHeldForPaneIdentity(timer.held_reason)) holdTimer(timer, identityThenDead(timer.held_reason));
      else cancelTimer(timer.id);
      return;
  }
}

function deliverable(timer: TimerRow, snapshot: AliveSnapshot | null, choices: ChoiceCache): DeliverableResult {
  const row = freshDeliveryRow(timer.id);
  if (!row || row.deliver_pane !== timer.deliver_pane) return { ok: false };
  let owner: DeliveryOwner | null = null;
  const ownership = deliveryOwnership(row, snapshot);
  if (ownership === "raw") {
    const probe = snapshot
      ? rowAliveProbe(row.deliver_socket, row.deliver_pane, snapshot)
      : rowLiveProbe(row.deliver_socket, row.deliver_pane);
    if (probe.live === null) return { ok: false };
    if (!probe.live) {
      refuseUnowned(timer, "gone", snapshot);
      return { ok: false };
    }
  } else if (ownership !== "live") {
    refuseUnowned(timer, ownership, snapshot);
    return { ok: false };
  } else {
    owner = { rowId: row.deliver_row_id!, identity: deliveryIdentity(row) };
  }

  if (handoffHoldsWake(timer.id, row.deliver_row_id)) {
    holdTimer(timer, HELD_REASON_HANDOFF);
    return { ok: false };
  }

  // Above both pane reads: this population must not be captured at all, and the verdicts would be
  // wrong in opposite directions if they were.
  if (!screenClassifiable(timer.deliver_command)) {
    holdTimer(timer, HELD_REASON_UNCLASSIFIABLE_PANE);
    return { ok: false };
  }

  const releasedAfterCaptureHold = timer.held_reason === paneCaptureReleaseReason(timer.fire_count + 1);
  const dialog = awaitingChoice(timer.deliver_pane, timer.deliver_command, choices);
  if (dialog === null && !releasedAfterCaptureHold && paneCaptureUnknownHoldApplies(timer)) {
    holdTimer(timer, HELD_REASON_PANE_CAPTURE_UNKNOWN);
    return { ok: false };
  }
  if (dialog === true || programStatusBlocks(timer.deliver_pane, snapshot)) {

    noteModalHold(timer, snapshot);
    return { ok: false };
  }

  const claudeLeadSnapshot =
    isLeadActorId(timer.deliver_actor) && paneClassifierFor(timer.deliver_command)?.inputBoxSnapshot !== undefined;
  if (claudeLeadSnapshot) {
    const bootWindow = row.deliver_row_id !== null && leadBootSessionIsFresh(row.deliver_row_id, row.deliver_pane_pid);
    const observation = leadInputBoxObservation(timer.deliver_pane, timer.deliver_command, choices);
    if (!observation.captured) {
      if (bootWindow) return { ok: false };
    } else {
      if (holdsHumanInput(observation.box)) {
        noteUnsubmittedInputHold(timer, snapshot);
        return { ok: false };
      }
      if (observation.box === null && bootWindow) {
        holdTimer(timer, HELD_REASON_LEAD_BOOT_INPUT_BOX);
        return { ok: false };
      }
    }
  } else if (inputBoxHoldsWake(timer.deliver_pane, timer.deliver_command, choices)) {
    noteUnsubmittedInputHold(timer, snapshot);
    return { ok: false };
  }

  // Same family as the two above: a fact about whether delivery is POSSIBLE. A
  // copy-mode pane accepts both tmux calls and reports success while stripping
  // the paste markers and eating the Enter.
  if (paneInCopyMode(timer.deliver_pane) === true) {
    holdTimer(timer, HELD_REASON_COPY_MODE);
    return { ok: false };
  }

  // The three checks above are facts about whether delivery is POSSIBLE (a dead pane, a reissued
  // pane, unsubmitted text sitting where the paste would land). This one is a fact about whether
  // delivery is WELCOME, which only makes sense to ask once delivery is otherwise clear to proceed -
  // so it sits after them. No notice-claim of its own: the human being held for is the human at the
  // keyboard, and the statusline is what tells them (see the two dead-ends on notice-claim latching
  // and on splitting a hold reason in two).
  if (isLeadActorId(timer.deliver_actor) && conversationHoldsWake(timer, snapshot)) {
    holdTimer(timer, HELD_REASON_CONVERSATION);
    return { ok: false };
  }

  const pid = owner === null ? "no-fact" : "ok";

  const dialogSeen = dialog === false ? "no" : "unknown";

  const boxState = cacheEntry(timer.deliver_pane, choices).box;

  const box = boxState === undefined ? "unknown" : boxState === null ? "absent" : boxState.state;
  return {
    ok: true,
    typedSeen: `live=yes pid=${pid} dialog=${dialogSeen} box=${box}${releasedAfterCaptureHold ? "; released after unreadable-capture hold" : ""}`,

    firstHeldAt: timer.held_at != null ? timer.first_held_at : null,
    owner,
  };
}

const PANE_CLAIM_OWNER = "hive:scheduler";

// Serializes check-then-type per pane ACROSS scheduler instances: the per-wake claim is atomic but two
// instances claiming different wakes for one pane would otherwise both paste before either submits.
// A loser skips this tick and its wake stays unclaimed.
async function withPaneClaim(timer: TimerRow, fn: () => Promise<boolean>): Promise<void> {
  const held = timer.deliver_pane
    ? tryAcquirePaneLease(timer.project_id, timer.deliver_socket, timer.deliver_pane, {
        id: PANE_CLAIM_OWNER,
        name: "hive scheduler",
        kind: "scheduler",
      })
    : null;
  if (held === null) return;
  try {
    // Settle: a slow TUI still showing the pasted text would make the next instance hold instead of type.
    if (await fn()) await sleep(PANE_LEASE_SETTLE_MS);
  } finally {
    // Match this acquire's expires_at: after a TTL takeover the owner is shared, so owner alone would delete the taker's row.
    releasePaneLease(timer.project_id, timer.deliver_socket, timer.deliver_pane, held);
  }
}

async function fireDelay(
  timer: TimerRow,
  snapshot: AliveSnapshot | null,
  choices: ChoiceCache,
): Promise<void> {
  if (handoffHoldsWake(timer.id, timer.deliver_row_id)) {
    holdTimer(timer, HELD_REASON_HANDOFF);
    return;
  }
  if (usageLimitHeld(timer)) return;
  const disposition = noticeDisposition(timer);
  if (disposition === "aged") {
    try {
      ageOutNotice.immediate(timer);
    } catch {

    }
    return;
  }
  if (disposition === "orphaned") {
    bestEffortRun(
      "UPDATE wakes SET cancelled_at = datetime('now') WHERE id = ? AND created_at IS ?",
      timer.id,
      timer.created_at,
    );
    return;
  }
  if (isRepeatingWake(timer) && repeatingFiringPending(timer.id)) return;
  const releaseReason = releaseExpiredPaneCaptureHold(timer);
  const deliveryTimer = releaseReason === null ? timer : { ...timer, held_reason: releaseReason };
  await withPaneClaim(deliveryTimer, () => fireDelayClaimed(deliveryTimer, snapshot, choices));
}

function holdInvalidClock(timer: TimerRow): void {
  bestEffortRun(
    `UPDATE wakes SET held_at = datetime('now'), held_reason = ?,
       first_held_at = COALESCE(first_held_at, datetime('now'))
     WHERE id = ? AND due_at IS ? AND body IS ? AND repeat_every_ms IS ?
       AND clock_at IS ? AND clock_zone IS ? AND clock_repeat IS ? AND fire_count = ? AND cancelled_at IS NULL`,
    HELD_REASON_INVALID_CLOCK,
    timer.id,
    timer.due_at,
    timer.body,
    timer.repeat_every_ms,
    timer.clock_at,
    timer.clock_zone,
    timer.clock_repeat,
    timer.fire_count,
  );
}

function clockRuleValid(timer: TimerRow): boolean {
  if (timer.clock_at === null && timer.clock_zone === null && timer.clock_repeat === null) return true;
  try {
    if (timer.clock_at === null || timer.clock_zone === null) throw new InvalidClockRuleError("invalid clock schedule");
    if (timer.clock_repeat !== null && timer.clock_repeat !== "daily") {
      throw new InvalidClockRuleError("invalid clock schedule");
    }
    validateClockRule(timer.clock_at, timer.clock_zone);
    return true;
  } catch {
    holdInvalidClock(timer);
    return false;
  }
}

function paneCaptureReleaseReason(firing: number): string {
  return `released after unreadable-capture hold at the one-hour cap for firing #${firing}`;
}

function paneCaptureUnknownHoldApplies(timer: TimerRow): boolean {
  if (timer.deliver_row_id === null) return false;
  return stmt(`SELECT 1 AS hit FROM agent_usage_limits
    WHERE agent_id = ? AND (
      (released_at IS NULL AND expires_at >= datetime('now', '-1 hour'))
      OR released_at >= datetime('now', '-1 hour')
    )`).get(timer.deliver_row_id) !== undefined;
}

function releaseExpiredPaneCaptureHold(timer: TimerRow): string | null {
  if (timer.held_reason !== HELD_REASON_PANE_CAPTURE_UNKNOWN || timer.first_held_at === null) return null;
  try {
    const age = stmt("SELECT ? <= datetime('now', ?) AS expired").get(
      timer.first_held_at,
      PANE_CAPTURE_UNKNOWN_MAX_AGE,
    ) as { expired: number };
    if (age.expired !== 1) return null;
    const reason = paneCaptureReleaseReason(timer.fire_count + 1);
    const released = stmt(
      `UPDATE wakes SET held_reason = ?
       WHERE id = ? AND held_reason = ? AND first_held_at IS ? AND ${holdableWakeWhere()}`,
    ).run(
      reason,
      timer.id,
      HELD_REASON_PANE_CAPTURE_UNKNOWN,
      timer.first_held_at,
      timer.due_at,
      timer.fire_count,
      timer.fire_count,
    );
    return released.changes === 1 ? reason : null;
  } catch {
    return null;
  }
}

async function fireDelayClaimed(
  timer: TimerRow,
  snapshot: AliveSnapshot | null,
  choices: ChoiceCache,
): Promise<boolean> {
  const decision = deliverable(timer, snapshot, choices);
  if (!decision.ok) return false;
  if (!clockRuleValid(timer)) return false;
  let firing = timer;
  if (isRepeatingWake(timer)) {
    let nextDue: string | null = null;
    if (timer.clock_repeat === "daily") {
      try {
        nextDue = nextClockDue(timer.clock_at ?? "", timer.clock_zone ?? "", Date.now());
      } catch {
        holdInvalidClock(timer);
        return false;
      }
    }
    const seconds = timer.repeat_every_ms == null ? null : Math.max(1, Math.round(timer.repeat_every_ms / 1000));
    const dueUpdate = nextDue === null
      ? "due_at = datetime('now', printf('+%d seconds', ?))"
      : "due_at = ?";
    const claimed = stmt(
      `UPDATE wakes SET ${dueUpdate},
         fired_at = datetime('now'), fire_count = fire_count + 1,
         typed_at = NULL, confirmed_at = NULL, held_at = NULL, held_reason = NULL, typed_busy = NULL,
         typed_seen = NULL, first_held_at = NULL,
         socket_attempt_at = NULL, socket_delivery_note = NULL, delivery_method = NULL, delivered_by = NULL
       WHERE id = ? AND due_at IS ? AND body IS ? AND repeat_every_ms IS ?
         AND clock_at IS ? AND clock_zone IS ? AND clock_repeat IS ? AND cancelled_at IS NULL
         AND fire_count = ? AND NOT COALESCE((${REPEATING_FIRING_PENDING}), 0)
         AND NOT EXISTS (SELECT 1 FROM agent_usage_limits u WHERE u.agent_id =
           (SELECT a.id FROM agents a WHERE a.actor_id = wakes.deliver_actor
             ORDER BY (a.status = 'running') DESC, a.id DESC LIMIT 1)
           AND u.released_at IS NULL AND u.expires_at > datetime('now'))
       RETURNING fire_count, fired_at`,
    ).get(
      nextDue ?? seconds,
      timer.id,
      timer.due_at,
      timer.body,
      timer.repeat_every_ms,
      timer.clock_at,
      timer.clock_zone,
      timer.clock_repeat,
      timer.fire_count,
    ) as
      | { fire_count: number; fired_at: string }
      | undefined;
    if (claimed === undefined) return false;
    firing = { ...timer, fire_count: claimed.fire_count, fired_at: claimed.fired_at, socket_attempt_at: null, socket_delivery_note: null, delivery_method: null };
  } else {
    const claimed = claimOneShot(timer);
    if (!claimed) return false;
    firing = { ...timer, ...claimed };
  }
  await deliver(firing, "", choices, decision.typedSeen, decision.firstHeldAt, decision.owner);
  return true;
}

function claimOneShot(timer: TimerRow): { fire_count: number; fired_at: string } | null {
  const claimed = stmt(
    `UPDATE wakes SET fired_at = datetime('now'), fire_count = fire_count + 1
       WHERE id = ? AND due_at IS ? AND body IS ? AND repeat_every_ms IS ?
         AND clock_at IS ? AND clock_zone IS ? AND clock_repeat IS ?
         AND ${pendingOneShotWhere()}
         AND NOT EXISTS (SELECT 1 FROM agent_usage_limits u WHERE u.agent_id =
           (SELECT a.id FROM agents a WHERE a.actor_id = wakes.deliver_actor
             ORDER BY (a.status = 'running') DESC, a.id DESC LIMIT 1)
           AND u.released_at IS NULL AND u.expires_at > datetime('now'))
       RETURNING fire_count, fired_at`,
  ).get(
    timer.id,
    timer.due_at,
    timer.body,
    timer.repeat_every_ms,
    timer.clock_at,
    timer.clock_zone,
    timer.clock_repeat,
  ) as { fire_count: number; fired_at: string } | undefined;
  return claimed ?? null;
}

const GONE: WatchedState = { idle: true, gone: true, since: null };

const UNKNOWN: WatchedState = { idle: false, gone: false, since: null };

function watchedStates(timer: TimerRow, snapshot: AliveSnapshot): WatchedState[] {
  const ids = JSON.parse(timer.watch) as number[];
  return ids.map((id) => {
    const agent = stmt(
      `SELECT *, created_at < datetime('now', ?) AS settled FROM agents WHERE id = ?`,
    ).get(SETTLE_WINDOW, id) as
      | (RowPaneIdentity & {
          status: string;
          agent_state: string;
          state_changed_at: string | null;
          resumed_at: string;
          settled: number;
        })
      | undefined;
    if (!agent || agent.status !== "running") return GONE;
    const ownership = rowOwnership(agent, snapshot);

    if (ownership === "unknown") return UNKNOWN;
    if (ownership !== "live") {

      if (!agent.settled) return UNKNOWN;
      return GONE;
    }

    return {
      idle: finishedIdle(agent),
      gone: false,
      since: agent.state_changed_at,
    };
  });
}

function idleConditionMet(timer: TimerRow, snapshot: AliveSnapshot): boolean {
  const states = watchedStates(timer, snapshot);
  return timer.kind === "idle_any"
    ? states.some((s) => s.gone || (s.idle && s.since != null && s.since >= timer.created_at))
    : states.length > 0 && states.every((s) => s.idle);
}

// An idle wake has no due_at, so its ceiling clock is the moment its condition was met (the watched
// worker's state_changed_at, latest for idle_all, earliest qualifying for idle_any), or max_wait_at
// once it has timed out unmet. A met condition with no such moment (a gone worker) falls back to
// first_held_at.
function idleCeilingStart(timer: TimerRow, snapshot: AliveSnapshot | null): string | null {
  if (timer.kind !== "idle_any" && timer.kind !== "idle_all") return null;
  if (snapshot === null || !idleConditionMet(timer, snapshot)) {
    if (timer.max_wait_at === null) return null;
    const timedOut = stmt(`SELECT ? <= datetime('now') AS out`).get(timer.max_wait_at) as { out: number };
    return timedOut.out ? timer.max_wait_at : null;
  }
  const states = watchedStates(timer, snapshot);
  const sinces = states
    .filter((s) => (timer.kind === "idle_any" ? s.idle && !s.gone && s.since != null && s.since >= timer.created_at : true))
    .map((s) => s.since);
  const met = sinces.length > 0 && sinces.every((v) => v != null) ? (sinces as string[]) : null;
  if (met !== null) return timer.kind === "idle_any" ? met.reduce((a, b) => (a < b ? a : b)) : met.reduce((a, b) => (a > b ? a : b));
  return timer.held_at != null ? timer.first_held_at : null;
}

async function maybeFireIdle(
  timer: TimerRow,
  snapshot: AliveSnapshot | null,
  now: string,
  choices: ChoiceCache,
): Promise<void> {
  if (usageLimitHeld(timer)) return;
  const timedOut = timer.max_wait_at != null && timer.max_wait_at <= now;

  if (isStandingWatch(timer)) {
    noteStandingTransitions(timer, snapshot);

    noteStalledCrew(timer, snapshot, choices);

    if (snapshot !== null && !timedOut) noteBlockedWatched(timer, snapshot, choices);
    if (timedOut) {
      await withPaneClaim(timer, async () => {
        const decision = deliverable(timer, snapshot, choices);
        if (!decision.ok) return false;
        const claimed = claimOneShot(timer);
        if (!claimed) return false;
        await deliver({ ...timer, ...claimed }, STANDING_EXPIRED_NOTE, choices, decision.typedSeen, decision.firstHeldAt, decision.owner);
        return true;
      });
    }
    return;
  }
  let ready = false;
  let idleMet = false;
  if (timedOut) {
    ready = true;
    if (snapshot !== null) idleMet = idleConditionMet(timer, snapshot);
  } else {

    if (snapshot === null) return;
    idleMet = idleConditionMet(timer, snapshot);
    ready = idleMet;

    if (!ready) noteBlockedWatched(timer, snapshot, choices);
  }
  if (ready) {
    await withPaneClaim(timer, async () => {
      const decision = deliverable(timer, snapshot, choices);
      if (!decision.ok) return false;
      const claimed = claimOneShot(timer);
      if (!claimed) return false;
      await deliver({ ...timer, ...claimed }, timedOut && !idleMet ? "max wait reached" : "", choices, decision.typedSeen, decision.firstHeldAt, decision.owner);
      return true;
    });
  }
}

// A lead watch never enters the worker helpers below: it reads its own subscription row and the
// watched lead's own turn record, and ends with a named reason rather than ever reading as idle.
async function maybeFireLeadWatch(
  timer: TimerRow,
  sub: LeadIdleSubscription,
  snapshot: AliveSnapshot | null,
  now: string,
  choices: ChoiceCache,
): Promise<void> {
  if (usageLimitHeld(timer)) return;
  const timedOut = timer.max_wait_at != null && timer.max_wait_at <= now;
  const readers: PaneReaders = {
    awaitingChoice: (pane, command) => awaitingChoice(pane, command, choices),
    holdsInput: (pane, command) => inputBoxHoldsWake(pane, command, choices),
  };
  const result = evaluateLeadWatch(sub, timer.kind === "idle_all" ? "all" : "any", snapshot, readers);
  const note =
    result.kind === "idle"
      ? "watched lead's turn ended (not necessarily finished; read it before acting)"
      : result.kind === "invalid"
        ? `lead watch ended: ${result.reason}`
        : timedOut
          ? "max wait reached"
          : null;
  if (note === null) return;
  await withPaneClaim(timer, async () => {
    const decision = deliverable(timer, snapshot, choices);
    if (!decision.ok) return false;
    const claimed = claimOneShot(timer);
    if (!claimed) return false;
    if (result.kind === "invalid") {
      bestEffortRun("UPDATE lead_idle_subscriptions SET terminal_reason = ? WHERE wake_id = ?", result.reason, timer.id);
    }
    await deliver({ ...timer, ...claimed }, note, choices, decision.typedSeen, decision.firstHeldAt, decision.owner);
    return true;
  });
}

const TAIL_AGENTS = 3;

function stateNowClause(agent: {
  agent_state: string;
  state_changed_at: string | null;
  status: string;
  actor_id: string;
  command: string;
  kind: string;
}): string {
  if (!reportsAgentStateLog(agent)) return agent.agent_state;

  let latchAge = "";
  try {
    if (agent.status === "running") {
      if (agent.state_changed_at) {
        const seconds = ageSecondsSince(agent.state_changed_at);

        latchAge = Number.isFinite(seconds) ? ` for ${humanizeAge(seconds)}` : " (latch age: unavailable)";
      } else {
        latchAge = " (latch age: no record)";
      }
    }
  } catch {
    latchAge = " (latch age: unavailable)";
  }

  let lastEvent = "";
  try {
    lastEvent = `, last log event: ${describeLastLogEvent(lastLogEvent(agent.actor_id))}`;
  } catch {

  }
  return `${agent.agent_state}${latchAge}${lastEvent}`;
}

function watchedTail(timer: TimerRow): string {
  try {
    const ids = JSON.parse(timer.watch) as number[];
    if (ids.length === 0) return "";
    const shown: string[] = [];
    for (const id of ids.slice(0, TAIL_AGENTS)) {
      const agent = stmt(
        "SELECT name, tmux_target, tmux_socket, pane_pid, agent_state, state_changed_at, status, actor_id, command, kind, cwd, session_id, transcript_path FROM agents WHERE id = ?",
      ).get(id) as
        | {
            name: string;
            tmux_target: string;
            tmux_socket: string;
            pane_pid: string;
            agent_state: string;
            state_changed_at: string | null;
            status: string;
            actor_id: string;
            command: string;
            kind: string;
            cwd: string;
            session_id: string;
            transcript_path: string;
          }
        | undefined;
      if (!agent) continue;
      const context = contextClause(agent);

      if (agent.status !== "running") {
        shown.push(`${agent.name} (hive state now: ${stateNowClause(agent)}${context}): closed, so there is no terminal left to read.`);
        continue;
      }

      if (foreignSocket(agent.tmux_socket)) {
        shown.push(
          `${agent.name} (hive state now: ${stateNowClause(agent)}${context}): its terminal lives on a different tmux ` +
            "socket than this process, so it cannot honestly be read from here.",
        );
        continue;
      }
      const ownership = rowOwnership(agent);
      if (ownership !== "live") {
        shown.push(
          `${agent.name} (hive state now: ${stateNowClause(agent)}${context}): its pane ownership reads ${ownership}, ` +
            "so its terminal was not read.",
        );
        continue;
      }
      let tail = "";
      try {

        const view = paneClassifierFor(agent.command)?.trailerView(agent.tmux_target) ?? null;
        tail = maskChoiceMarker(
          view !== null ? renderTrailerView(view) : sanitizeTail(capturePane(agent.tmux_target, tailCaptureLines())),
        );
      } catch {

      }
      const stateNow = stateNowClause(agent) + context;
      shown.push(
        tail
          ? `${agent.name} (hive state now: ${stateNow}), last lines of its terminal:\n${tail}`
          : `${agent.name} (hive state now: ${stateNow}): its terminal could not be read.`,
      );
    }
    if (shown.length === 0) return "";
    const lines = ["--- what hive sees on the watched agents as this wake is delivered ---", ...shown];
    if (ids.length > TAIL_AGENTS) {
      lines.push(`(${ids.length - TAIL_AGENTS} more watched agent(s) not shown)`);
    }
    lines.push(
      "hive fires this on each worker's own hook state. If a terminal above shows work still running, that worker is not finished: read agent_output before acting on it.",
    );

    return `\n\n${lines.join("\n")}`;
  } catch {
    return "";
  }
}

function firstEpisodeFiledAt(noticeId: number): string | null {
  return (
    stmt("SELECT MIN(notified_at) AS t FROM wake_idle_notices WHERE notice_wake_id = ?").get(noticeId) as {
      t: string | null;
    }
  ).t;
}

// One bound, used twice, and it is the conversation hold's own TTL because that hold is what produces
// these delays: below it a notice cannot have gone stale, so the note is silent; and a content refresh
// less than that after the hold began is not a fact a reader can act on separately, so the two clauses
// collapse to one. At a one-second hold the pair printed the same timestamp and the same age twice.
export function noticeStalenessNote(timer: TimerRow): string {
  if (timer.parent_wake_id === null) return "";
  try {
    const heldSince = firstEpisodeFiledAt(timer.id) ?? timer.created_at;
    const heldSeconds = ageSecondsSince(heldSince);
    if (heldSeconds < CONVERSATION_HOLD_TTL_SECONDS) return "";
    const contentSeconds = ageSecondsSince(timer.created_at);
    if (heldSeconds - contentSeconds < CONVERSATION_HOLD_TTL_SECONDS) {
      return `\nHeld ${humanizeAge(heldSeconds)}: this reflects what hive knew at ${heldSince} UTC.`;
    }
    return (
      `\nHeld since ${heldSince} UTC (${humanizeAge(heldSeconds)} ago). Its content reflects what ` +
      `hive knew as of ${timer.created_at} UTC, ${humanizeAge(contentSeconds)} before this ` +
      "reached you."
    );
  } catch {
    return "";
  }
}

// A lead-bound notice types short; wake_get(noticeId) then returns the FULL body this function never
// touches. Reconstructed from the notice row's own wake_idle_notices claim rows (agent_id, condition,
// episode) rather than parsed back out of stored text. Returns null for anything that is not a
// standing-watch finish notice (a self-addressed wake, a block notice, the expiry notice) - deliver()
// falls back to the full body for those, unchanged.
function noticeFinishes(timer: TimerRow): { candidates: StandingCandidate[]; suppressed: boolean } {
  const rows = stmt(
    `SELECT n.agent_id, n.condition, n.episode,
            EXISTS (SELECT 1 FROM wake_idle_notices c JOIN agents a ON a.id = c.agent_id
                     WHERE c.wake_id = n.wake_id AND c.agent_id = n.agent_id
                       AND c.condition = '${CONDITION_CLOSED_BY_DELIVER_ACTOR}'
                       AND a.status = 'closed' AND a.parked_at = '' AND a.closed_at = c.episode) AS suppressed
       FROM wake_idle_notices n
      WHERE n.notice_wake_id = ? AND n.condition IN ('${CONDITION_IDLE}', '${CONDITION_GONE}')
      ORDER BY n.notified_at, n.agent_id, n.episode`,
  ).all(timer.id) as { agent_id: number; condition: string; episode: string; suppressed: number }[];
  const candidates: StandingCandidate[] = [];
  for (const r of rows) {
    if (r.suppressed) continue;
    const row = crewRowForRender(r.agent_id, r.episode);
    if (row !== null) candidates.push({ condition: r.condition, row });
  }
  return { candidates, suppressed: rows.some((r) => r.suppressed === 1) };
}

export function shortRenderForLeadDelivery(timer: TimerRow): string | null {
  const { candidates, suppressed } = noticeFinishes(timer);
  if (candidates.length === 0) return suppressed ? "" : null;
  return standingNoticeBodyShort(timer, candidates, timer.id);
}

// The claim already happened, so this records why and never re-arms or replays the wake.
function recordLostAfterClaim(timer: TimerRow, pasted: boolean, why: string, firing: number | null = null): void {
  bestEffortRun(
    `UPDATE wakes SET held_reason = ?,
       typed_at = CASE WHEN ? = 1 THEN strftime('%Y-%m-%d %H:%M:%f', 'now') ELSE typed_at END,
       cancelled_at = CASE WHEN NOT ${repeatingWakeWhere()} THEN datetime('now') ELSE cancelled_at END
     WHERE id = ? AND (? IS NULL OR fire_count = ?)`,
    HELD_REASON_OWNERSHIP_LOST_AFTER_CLAIM + why + (pasted ? " The body was pasted; no Enter was sent." : ""),
    pasted ? 1 : 0,
    timer.id,
    firing,
    firing,
  );
}

const REPEATING_FIRING_PENDING = repeatingFiringPendingWhere();
const REPEATING_SOCKET_FIRING = repeatingSocketFiringWhere();

function repeatingFiringPending(id: number): boolean {
  try {
    return stmt(`SELECT 1 AS hit FROM wakes WHERE id = ? AND (${REPEATING_FIRING_PENDING})`).get(id) !== undefined;
  } catch {
    return true;
  }
}

const firingMarker = (timer: Pick<TimerRow, "id" | "fire_count">): string => `[hive wake #${timer.id} firing #${timer.fire_count}`;
const withReDelivered = (note: string | null): string => (note ? `${note}, re-delivered` : "re-delivered");

const promptEvidenceSql = (lowerBound: string): string => `
       SELECT MIN(created_at) FROM agent_state_log
        WHERE actor_id = wakes.deliver_actor AND event = 'prompt' AND created_at >= ${lowerBound}
          AND (payload LIKE '%[hive wake #' || wakes.id || ']%'
               OR payload LIKE '%[hive wake #' || wakes.id || ',%')`;

const EV_MARKER = "('[hive wake #' || wakes.id || ' firing #' || wakes.fire_count)";
const markerAt = (promptSql: string, startSql: string): string =>
  `substr(${promptSql}, ${startSql}, length(${EV_MARKER}) + 1) IN (${EV_MARKER} || ']', ${EV_MARKER} || ',')`;

// The current firing's exact marker, at prompt offset 0 (typed) or opening hive's envelope body (socket).
const repeatingEvidenceSql = (select: string): string => `
       SELECT ${select} FROM agent_state_log ev
        WHERE ev.actor_id = wakes.deliver_actor AND ev.event = 'prompt' AND ev.created_at >= wakes.socket_attempt_at
          AND ${promptMarkerEvidenceSql(markerAt)}`;

// Only a wake to a live, row-owned Claude lead whose socket was registered by this pane epoch.
function socketRoute(timer: TimerRow, owner: DeliveryOwner | null): boolean {
  return (
    owner !== null &&
    isLeadActorId(timer.deliver_actor) &&
    harnessFor(timer.deliver_command).name === "claude" &&
    timer.deliver_messaging_socket !== "" &&
    timer.deliver_messaging_pane_pid !== "" &&
    timer.deliver_messaging_pane_pid === timer.deliver_pane_pid &&
    timer.deliver_row_target === timer.deliver_pane &&
    quietMessagingOn(timer.project_id) &&
    quietMessagingHooksLaunched(timer.project_id, timer.deliver_command)
  );
}

function socketStillRegistered(timer: TimerRow, owner: DeliveryOwner): boolean {
  requireStillOwned(owner.rowId, owner.identity, `wake #${timer.id} socket delivery`);
  const row = stmt(
    `SELECT claude_messaging_socket AS socket, claude_messaging_pane_pid AS pid, pane_pid FROM agents
      WHERE id = ? AND status = 'running' AND kind = 'lead'`,
  ).get(owner.rowId) as { socket: string; pid: string; pane_pid: string } | undefined;
  const wake =
    !isRepeatingWake(timer)
      ? stmt("SELECT 1 AS live FROM wakes WHERE id = ? AND cancelled_at IS NULL").get(timer.id)
      : stmt("SELECT 1 AS live FROM wakes WHERE id = ? AND cancelled_at IS NULL AND fire_count = ?").get(timer.id, timer.fire_count);
  return (
    wake !== undefined &&
    row !== undefined &&
    row.socket === timer.deliver_messaging_socket &&
    row.pid === timer.deliver_messaging_pane_pid &&
    row.pid === row.pane_pid
  );
}

// A failed stamp means the firing was cancelled or superseded, so nothing is posted.
function stampRepeatingAttempt(timer: TimerRow, note: string, typedSeen: string, firstHeldAt: string | null): boolean {
  try {
    return (
      stmt(
        `UPDATE wakes SET socket_attempt_at = strftime('%Y-%m-%d %H:%M:%f', 'now'), socket_delivery_note = ?,
           delivery_method = ?, delivered_by = ?, first_held_at = ?, typed_seen = ?, held_at = NULL, held_reason = NULL, confirmed_at = NULL
         WHERE id = ? AND fire_count = ? AND cancelled_at IS NULL AND typed_at IS NULL AND socket_attempt_at IS NULL`,
      ).run(note, DELIVERY_METHOD.socketRepeating, deliveredByForFiring(timer), firstHeldAt, typedSeen, timer.id, timer.fire_count).changes === 1
    );
  } catch {
    return false;
  }
}

// At most one fallback per (id, firing): the method leaves socket-repeating here and never returns to it.
function claimRepeatingFallback(timer: TimerRow): boolean {
  try {
    return (
      stmt(
        `UPDATE wakes SET delivery_method = ?, delivered_by = ?
          WHERE id = ? AND fire_count = ? AND ${repeatingSocketAwaitingWhere()}
            AND NOT EXISTS (${repeatingEvidenceSql("1")})`,
      ).run(DELIVERY_METHOD.ptyAfterSocketTimeout, deliveredByForFiring(timer), timer.id, timer.fire_count).changes === 1
    );
  } catch {
    return false;
  }
}

class FiringSuperseded extends Error {}

// Nothing reached the pane, so this firing is settled as dropped: the next one delivers, nothing replays it.
// The marker lives in socket_delivery_note because hive lead's re-point clears held_reason.
function dropRepeatingFiring(timer: TimerRow, firing: number, err: unknown): void {
  const why = err instanceof Error ? err.message : String(err);
  bestEffortRun(
    `UPDATE wakes SET socket_delivery_note = ?, held_reason = ?
      WHERE id = ? AND fire_count = ? AND delivery_method = ? AND typed_at IS NULL`,
    FIRING_DROPPED_NOTE,
    `${HELD_REASON_OWNERSHIP_LOST_AFTER_CLAIM}${why} Firing #${firing} was not delivered; the next firing goes out on schedule.`,
    timer.id,
    firing,
    DELIVERY_METHOD.ptyAfterSocketTimeout,
  );
}

function requireCurrentFiring(id: number, firing: number): void {
  const row = stmt("SELECT 1 AS hit FROM wakes WHERE id = ? AND fire_count = ? AND cancelled_at IS NULL").get(id, firing);
  if (row === undefined) throw new FiringSuperseded(`wake #${id} firing #${firing} was superseded`);
}

async function deliver(
  timer: TimerRow,
  note: string,
  choices: ChoiceCache,
  typedSeen: string,

  firstHeldAt: string | null,
  owner: DeliveryOwner | null,
  fallback = false,
): Promise<void> {
  const rendered = shortRenderForLeadDelivery(timer);
  if (rendered === "") {
    bestEffortRun("UPDATE wakes SET cancelled_at = datetime('now') WHERE id = ? AND typed_at IS NULL", timer.id);
    forgetPaneAnswers(timer.deliver_pane, choices);
    return;
  }
  const tail = watchedTail(timer);
  const body = (isLeadActorId(timer.deliver_actor) ? rendered : null) ?? timer.body;
  const staleness = noticeStalenessNote(timer);

  // A repeating wake that took the socket keeps its firing number in every marker and every write.
  let firing = fallback && timer.delivery_method === DELIVERY_METHOD.socketRepeating ? timer.fire_count : null;

  if (!fallback && socketRoute(timer, owner)) {
    const repeating = isRepeatingWake(timer);
    const head = repeating ? firingMarker(timer) : `[hive wake #${timer.id}`;
    const text = `${head}${note ? `, ${note}` : ""}] ${body + staleness + tail}\n\n${SOCKET_WAKE_FOOTER}`;
    if (!text.includes(CROSS_SESSION_CLOSE)) {
      if (repeating) {
        if (!stampRepeatingAttempt(timer, note, typedSeen, firstHeldAt)) return;
        firing = timer.fire_count;
      } else {
        bestEffortRun(
          `UPDATE wakes SET socket_attempt_at = strftime('%Y-%m-%d %H:%M:%f', 'now'), socket_delivery_note = ?,
             delivery_method = ?, delivered_by = ?, first_held_at = ?, typed_seen = ?, held_at = NULL, held_reason = NULL, confirmed_at = NULL
           WHERE id = ?`,
          note,
          DELIVERY_METHOD.socket,
          deliveredByForFiring(timer),
          firstHeldAt,
          typedSeen,
          timer.id,
        );
      }
      const posted = await postClaudeWake({
        socketPath: timer.deliver_messaging_socket,
        senderAddress: socketSenderAddress(dataDir),
        text,
      beforeWrite: () => !usageLimitHeld(timer) && socketStillRegistered(timer, owner!),
      });
      if (posted) {
        forgetPaneAnswers(timer.deliver_pane, choices);
        return;
      }
    if (usageLimitHeld(timer)) {
      const until = timer.deliver_row_id === null ? null : usageLimitGate(timer.deliver_row_id, Date.now()).until;
      if (until) unclaimUsageLimit(timer, until);
      return;
    }
      if (firing !== null && !claimRepeatingFallback(timer)) return;
      note = withReDelivered(note);
      fallback = true;
    }
  }

  const named = firing === null ? `wake #${timer.id}` : `wake #${timer.id} firing #${firing}`;
  const prefix =
    `[hive ${named}${note ? `, ${note}` : ""}] ` + (fallback ? `If you already handled ${named}, ignore this.\n` : "");
  const method = fallback ? DELIVERY_METHOD.ptyAfterSocketTimeout : DELIVERY_METHOD.pty;

  let typedBusy: number | null;
  try {
    const lastEvent = lastLogEvent(timer.deliver_actor);
    typedBusy = lastEvent == null ? null : lastEvent.state === "working" || lastEvent.state === "waiting" ? 1 : 0;
  } catch {
    typedBusy = null;
  }

  const recordTyped = () =>
    bestEffortRun(
      `UPDATE wakes SET typed_at = strftime('%Y-%m-%d %H:%M:%f', 'now'), typed_busy = ?,
         typed_seen = ?, first_held_at = ?, held_at = NULL, held_reason = NULL, delivery_method = ?, delivered_by = ?,
         confirmed_at = CASE WHEN socket_attempt_at IS NULL THEN NULL ELSE confirmed_at END
       WHERE id = ? AND (? IS NULL OR fire_count = ?)`,
      typedBusy,
      typedSeen,
      firstHeldAt,
      method,
      deliveredByForFiring(timer),
      timer.id,
      firing,
      firing,
    );

  const box = cacheEntry(timer.deliver_pane, choices).box;
  const strandedTextWouldHold = box !== undefined && box !== null && box.state !== "unknown";
  let pasted = false;
  try {
    await sendText(
      timer.deliver_pane,
      prefix + body + staleness + tail,
      true,
      () => {
        pasted = true;
        if (strandedTextWouldHold) recordTyped();
      },
      undefined,
      owner || firing !== null
        ? () => {
            if (owner) requireStillOwned(owner.rowId, owner.identity, `wake #${timer.id} delivery`);
            if (firing !== null) requireCurrentFiring(timer.id, firing);
            if (timer.deliver_row_id !== null) {
              observeUsageLimit(timer.deliver_row_id, Date.now());
              const gate = usageLimitGate(timer.deliver_row_id, Date.now());
              if (gate.held && gate.until) throw new UsageLimitRace(gate.until);
            }
          }
        : undefined,
    );
  } catch (err) {
    if (err instanceof UsageLimitRace) {
      if (!pasted) unclaimUsageLimit(timer, err.until);
      else recordLostAfterClaim(timer, true, `${err.message} The body was pasted, and no Enter was sent.`, firing);
      forgetPaneAnswers(timer.deliver_pane, choices);
      return;
    }
    if (fallback && !pasted && firing === null) {
      bestEffortRun("UPDATE wakes SET delivery_method = ?, delivered_by = ? WHERE id = ? AND typed_at IS NULL", DELIVERY_METHOD.socket, deliveredByForFiring(timer), timer.id);
    }
    if (err instanceof FiringSuperseded) return;
    if (firing !== null && !pasted) dropRepeatingFiring(timer, firing, err);
    if (err instanceof PaneOwnershipLost) {
      if (firing === null || pasted) {
        recordLostAfterClaim(timer, pasted, err instanceof Error ? err.message : String(err), firing);
      }
      return;
    }
    if (pasted) {
      const repairableNotice = stmt(
        `SELECT 1 FROM wake_idle_notices n JOIN wakes w ON w.id = n.notice_wake_id
          WHERE n.notice_wake_id = ? AND w.fired_at IS NOT NULL
            AND COALESCE(w.typed_at, w.socket_attempt_at) IS NULL AND w.cancelled_at IS NULL
          LIMIT 1`,
      ).get(timer.id);
      if (pasted && repairableNotice === undefined) {
        recordLostAfterClaim(timer, pasted, err instanceof Error ? err.message : String(err), firing);
      }
    }
    return;
  } finally {

    forgetPaneAnswers(timer.deliver_pane, choices);
  }

  if (!strandedTextWouldHold) recordTyped();
}

// Measured from the lead's first turn end after the post, because a busy lead reads the post only then.
function socketFallbackDue(timer: TimerRow): boolean {
  return socketGraceDue(timer.deliver_actor, timer.socket_attempt_at, timer.deliver_pane_pid, () =>
    timer.deliver_row_id === null ? null : readLeadTurnState(timer.deliver_row_id),
  );
}

async function fallbackClaimed(timer: TimerRow, snapshot: AliveSnapshot | null, choices: ChoiceCache): Promise<boolean> {
  const decision = deliverable(timer, snapshot, choices);
  if (!decision.ok) return false;
  const claimed =
    timer.delivery_method === DELIVERY_METHOD.socketRepeating
      ? claimRepeatingFallback(timer)
      : stmt(
          `UPDATE wakes SET delivery_method = ?, delivered_by = ?
            WHERE id = ? AND ${socketAwaitingWhere()}
              AND NOT EXISTS (${promptEvidenceSql("wakes.socket_attempt_at").replace("MIN(created_at)", "1")})`,
        ).run(DELIVERY_METHOD.ptyAfterSocketTimeout, deliveredByForFiring(timer), timer.id).changes === 1;
  if (!claimed) return false;
  await deliver(timer, withReDelivered(timer.socket_delivery_note), choices, decision.typedSeen, decision.firstHeldAt, decision.owner, true);
  return true;
}

async function retryUnconfirmedSocketWakes(snapshot: AliveSnapshot | null, choices: ChoiceCache): Promise<void> {
  const awaiting = stmt(
    `SELECT wakes.*, ${DELIVER_ROW_COLUMNS}
       FROM wakes ${DELIVER_SOCKET_JOIN}
      WHERE ((${socketAwaitingWhere("wakes.")}) OR (${repeatingSocketAwaitingWhere("wakes.")}))
        AND wakes.socket_attempt_at >= datetime('now', ?)`,
  ).all(LOG_RETENTION) as TimerRow[];
  for (const timer of awaiting) {
    if (usageLimitHeld(timer)) continue;
    if (!socketFallbackDue(timer)) continue;
    await withPaneClaim(timer, () => fallbackClaimed(timer, snapshot, choices));
  }
}

export const DEFAULT_SCHEDULER_INTERVAL_MS = 3000;
const MIN_SCHEDULER_INTERVAL_MS = 100;
// Node clamps a setInterval delay above this to 1ms.
const MAX_SCHEDULER_INTERVAL_MS = 2_147_483_647;

export function schedulerIntervalMs(raw = process.env.HIVE_SCHEDULER_INTERVAL_MS): number {
  const parsed = Number(raw);
  return raw && Number.isInteger(parsed) && parsed >= MIN_SCHEDULER_INTERVAL_MS && parsed <= MAX_SCHEDULER_INTERVAL_MS
    ? parsed
    : DEFAULT_SCHEDULER_INTERVAL_MS;
}
