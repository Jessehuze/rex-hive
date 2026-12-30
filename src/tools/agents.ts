import { existsSync, rmSync, statSync, realpathSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { db } from "../db.js"; import { rexRetileClosed, rexRetileProbe } from "../rexRetile.js";
import { CLOSED_ROW_ORDER, findAgent, getAgentRow, liveSuccessorHint, notOwnedError, observeOwnership, probeFailed, PROBE_FAILED_NOTE, REISSUED_PANE_NOTE, summaryLiveness, UNVERIFIED_OWNERSHIP_NOTE, type AgentRow } from "../agentRecords.js";
export { CLOSED_ROW_ORDER, findAgent, getAgentRow, notOwnedError, observeOwnership, probeFailed, PROBE_FAILED_NOTE, REISSUED_PANE_NOTE, summaryLiveness, UNVERIFIED_OWNERSHIP_NOTE, type AgentRow } from "../agentRecords.js";

import { confirmQueenWrite } from "../queenAudit.js";
import { captureQueenWriteIdentity, refuseReadOnlyAgentCaller, resolveQueenLeadTarget } from "../context.js";
import {
  agentBriefPath,
  mergedBriefVars,
  readAgentBrief,
  workerBrief,
  workerCommandString,
  writeAgentBrief,
} from "../brief.js";
import { codexHomeDir, codexInstructionsPhrase, codexLaunchArgs, ensureCodexHome, ensureCodexHooksFile, findCodexFork, readCodexForkSeed, refreshCodexMcpEnv, seedCodexFork } from "../codexHome.js";
import { currentActor, findProjectForDir, getProject, linkedWorktreePrimaryRoot, resolveProject } from "../context.js";
import {
  commandHead,
  harnessFor,
  harnessNames, readOnlyExtraArgsAllowed,
  splitCodexEffortArgs,
  codexReasoningEffortOverride,
  paneClassifierFor, type PaneClassifier,
  resolvedCommandPrefix,
  screenClassifiable,
} from "../harnesses.js";
import { ensureWorkerHooksFile } from "../hooks.js";
import { normalizeWritablePaths, validateStoredWritablePaths, writablePathsSchema } from "../writablePaths.js";
import { activeProfile, allowedAgents, loadProjectYml, type ProjectYml } from "../projectYml.js";
import {
  classifyMiss,
  DELIVERY_FIELDS,
  LEAD_MESSAGE_THRESHOLD,
  leadPointerMarker,
  missMessage,
  readLeadMessage,
  renderLeadPointer, senderTag, storedWorkerContextSuffix,
  shortenedSendFailureClause,
  shortenedSendNote,
  storeLeadMessage,
} from "../leadMessage.js";
import { sendQuietLeadMessage, sendUsageHeldMessage } from "../leadMessageDelivery.js";
import { observeUsageLimit, usageLimitGate } from "../usageLimit.js";
import { run } from "../result.js";
import { markGoneReported } from "../scheduler.js";
import {
  agentIdentityEnv,
  branchAt,
  closeAgentRow,
  closeAgentRowWithLeases,
  currentOwnership,
  discardOrphanedPane,
  isReservedAgentName,
  isRunningLeadActor,
  killAgentPane,
  killAgentPaneWithoutRelayout,
  launchAgent,
  LEAD_KIND,
  PaneOwnershipLost,
  paneIdentity,
  parkAgentRowWithLeases,
  reapCodexHomeForClosedAgent,
  requireStillOwned,
  removeReadOnlyTmpDirForAgent,
  releaseParkRow,
  relayoutAfterPaneLeft,
  renameAgent,
  rexLeadFor,
  storedLaunchOptions,
} from "../spawn.js";
import { clearStoppingMarker, markWorkerStopping, COMMAND_KIND, runningCommandRow, stopLine, stopProcess, STOP_REASONS } from "../processes.js";
import { markWorkerRetirementIntent } from "../workerRecovery.js";
import { workerPaneEnvironment, refuseLimitedHarness, resumeWorker } from "../agentResume.js";
import { readContextTokens, readContextFill, resolveTranscriptDir, type ContextFill } from "../transcript.js";
import { leadSessionEnded } from "../leadState.js";
import {
  DEFAULT_LAYOUT,
  describePaneChoice,
  findUnsafeControlChar,
  holdsHumanInput,
  observationFailed,
  ownershipLiveness,
  sessionName,
  sleep,
  TEXT_ALLOWED_CONTROL_CHARS,
  TmuxTimeoutError,
  WINDOW_LAYOUTS,
  type AliveSnapshot,
  type InputBoxSnapshot,
  type InputBoxState, type Liveness,
  type RowOwnership,
} from "../tmux.js"; import {
  capturePane,
  captureFinalScreen,
  cancelCopyMode,
  ensureAttached, isRexTarget,
  paneWindow,
  sendKeys,
  liveTargets,
  observeRowOwnership,
  paneCurrentCommand,
  paneInCopyMode, paneServerState, windowServerPid,
  pollPaneReadiness, programStatusBlocks, rowSubagents,
  rowLive,
  rowOwnership, rowSnapshot, sendText,
  setRemainOnExit,
} from "../terminal.js";
import { agentIdParam, agentNameParam, idParam, projectIdParam } from "./params.js";
import {
  deriveProvenance,
  lastLogEvent,
  lastPermissionMode,
  reportsAgentStateLog,
  type LastLogEvent,
} from "../stateProvenance.js";

const unknownOwnershipNote = (snapshot: AliveSnapshot | null): string =>
  observationFailed(snapshot) ? PROBE_FAILED_NOTE : UNVERIFIED_OWNERSHIP_NOTE;

class UsageLimitActive extends Error {}

export type LostCasReport = { outcome: "retired"; parked: boolean } | { outcome: "revived" };

export function classifyLostCas(row: Pick<AgentRow, "status" | "parked_at">): LostCasReport {
  return row.status !== "running" ? { outcome: "retired", parked: !!row.parked_at } : { outcome: "revived" };
}

function revivedError(agent: { id: number; name: string }, live: boolean, cause: string, remedy: string): Error {
  return new Error(
    `Agent ${agent.id} ("${agent.name}") is running again: its row changed since this call probed it, most ` +
      `likely ${cause}` +
      (live ? " after this call's kill-pane took the old one down" : "") +
      `. ${remedy}`,
  );
}

function findClosedAgent(projectId: number, ref: { agent_id?: number; name?: string }): AgentRow {
  if (ref.agent_id != null) {
    const row = getAgentRow(projectId, ref.agent_id, "Call agent_list(include_closed: true).");
    if (row.status !== "closed") {
      throw new Error(`Agent ${row.id} ("${row.name}") is not closed (status: ${row.status}).`);
    }
    return row;
  }
  if (ref.name) {
    const needle = ref.name.toLowerCase();
    const match = (
      db
        .prepare(`SELECT * FROM agents WHERE project_id = ? AND status = 'closed' ORDER BY ${CLOSED_ROW_ORDER}`)
        .all(projectId) as AgentRow[]
    ).find((r) => r.name.toLowerCase() === needle);
    if (!match) {
      throw new Error(`No closed agent matching "${ref.name}" in project ${projectId}. Call agent_list(include_closed: true).`);
    }
    return match;
  }
  throw new Error("Pass agent_id or name.");
}

function laneTodoIds(projectId: number, actorId: string): number[] {
  return (
    db
      .prepare(
        `SELECT DISTINCT c.todo_id AS id FROM todo_comments c
           JOIN todos t ON t.id = c.todo_id
          WHERE c.author = ? AND t.project_id = ? AND t.archived_at IS NULL
          ORDER BY c.todo_id`,
      )
      .all(actorId, projectId) as { id: number }[]
  ).map((r) => r.id);
}

function validateAgentTodoLink(projectId: number, projectName: string, todoId: number): void {
  const linked = db
    .prepare("SELECT archived_at FROM todos WHERE id = ? AND project_id = ?")
    .get(todoId, projectId) as { archived_at: string | null } | undefined;
  if (!linked) throw new Error(`todo_id ${todoId} is not a todo in project "${projectName}" (id ${projectId}).`);
  if (linked.archived_at != null) throw new Error(`todo_id ${todoId} is archived; unarchive it or link another todo.`);
}

function parkedBoardLine(fields: {
  parkedAt: string;
  name: string;
  agentId: number;
  branch: string;
  cwd: string;
  todoIds: number[];
}): string {
  const day = fields.parkedAt.slice(0, 10);
  const todos = fields.todoIds.length > 0 ? `  todos ${fields.todoIds.join(", ")}` : "";
  return (
    `PARKED ${day}  ${fields.name}  agent_id ${fields.agentId}${todos}\n` +
    `  branch ${fields.branch || "(unrecorded)"}  cwd ${fields.cwd}\n` +
    `  resume: agent_resume(agent_id: ${fields.agentId})`
  );
}

function buildParkReceipt(
  project: { id: number },
  agent: { id: number; name: string; actor_id: string; cwd: string; session_id: string },
  parkedAt: string,
  branch: string,
  note?: string,
  releasedLeases: string[] = [],
) {
  const todoIds = laneTodoIds(project.id, agent.actor_id);
  return {
    agent_id: agent.id,
    name: agent.name,
    parked: true,
    parked_at: parkedAt,
    parked_branch: branch,
    cwd: agent.cwd,
    session_id: agent.session_id,
    todo_ids: todoIds,
    board_line: parkedBoardLine({ parkedAt, name: agent.name, agentId: agent.id, branch, cwd: agent.cwd, todoIds }),
    ...(releasedLeases.length > 0 ? { released_leases: releasedLeases } : {}),
    ...(note ? { note } : {}),
  };
}

function closeWithWatchCursors(agent: AgentRow, releaseLeases = true) {
  return db.transaction(() => {
    const closed = closeAgentRowWithLeases(agent.id, paneIdentity(agent), { releaseLeases });
    if (closed.closed && agent.kind === "agent") {
      markGoneReported(agent.id, agent.project_id, currentActor());
    }
    return closed;
  })();
}

function closeRowOnly(agent: AgentRow, confirmSelf: boolean) {
  const receipt = { row_only: true, agent_id: agent.id, name: agent.name, closed: true };
  if (currentActor().startsWith("agent:")) {
    throw new Error(
      `Agent ${agent.id} ("${agent.name}"): row_only retirement is reserved for a human at a terminal or a peer ` +
        "lead; a worker may not retire rows this way. Nothing was changed.",
    );
  }
  if (agent.actor_id === currentActor() && !confirmSelf) {
    throw new Error(
      "This would close your own session. Pass confirm_self=true only if the user explicitly asked you to close yourself.",
    );
  }
  if (agent.status !== "running") {
    if (agent.kind === "agent" && agent.recovery_state === "pending") {
      if (!markWorkerRetirementIntent(agent.id, paneIdentity(agent))) {
        throw new Error(`Agent ${agent.id} changed before its recovery was abandoned. Nothing was changed.`);
      }
      let releasedHome: boolean | null = null;
      if (agent.codex_home) {
        try {
          releasedHome = reapCodexHomeForClosedAgent(agent.id, agent.codex_home);
        } catch {

        }
      }
      return {
        ...receipt,
        ...(agent.parked_at ? { parked: true } : {}),
        note: pendingRecoveryAbandonmentNote(agent.id, agent.codex_home, releasedHome),
      };
    }
    return {
      ...receipt,
      ...(agent.parked_at ? { parked: true } : {}),
      note: "Already closed; row_only changed nothing and left any park in place.",
    };
  }
  const ownership = observeOwnership(agent);
  if (ownership === "live") {
    throw new Error(
      `Agent ${agent.id} ("${agent.name}") owns a live pane (its recorded pane pid matches), so row_only refuses: ` +
        "retiring the row would orphan a running process with nothing left to stop it by. " +
        (agent.kind === LEAD_KIND
          ? "Restart or end the lead from its own terminal."
          : "Use agent_close without row_only to stop it."),
    );
  }
  if (agent.kind === "agent" && !markWorkerRetirementIntent(agent.id, paneIdentity(agent))) {
    throw new Error(`Agent ${agent.id} changed before row-only retirement. Nothing was changed.`);
  }
  const closed = closeWithWatchCursors(agent, false);
  if (!closed.closed) {
    const after = getAgentRow(agent.project_id, agent.id, "Call agent_list(include_closed: true).");
    if (after.status !== "running") {
      return {
        ...receipt,
        ...(after.parked_at ? { parked: true } : {}),
        note: "Already closed by someone else before this call's row-only retirement landed. Nothing else was changed.",
      };
    }
    throw new Error(
      `Agent ${agent.id} ("${agent.name}")'s pane identity changed since this call read it, most likely a fresh ` +
        "pane recorded on it. Nothing was closed. Re-read it with agent_status and decide again.",
    );
  }
  return {
    ...receipt,
    ...(closed.released_leases.length > 0 ? { released_leases: closed.released_leases } : {}),
    note:
      `Row retired with no kill, stop or typing; its pane ownership read ${ownership}.` +
      (ownership === "unknown" ? " Anything still running in that pane was left alone." : ""),
  };
}

function pendingRecoveryAbandonmentNote(agentId: number, codexHome: string, releasedHome: boolean | null): string {
  const row = db.prepare("SELECT status, recovery_state FROM agents WHERE id = ?").get(agentId) as
    | { status: string; recovery_state: string }
    | undefined;
  if (row?.status === "running") return "A concurrent resume now owns the row; no Codex home was released.";

  const stateNote = row?.recovery_state === "excluded"
    ? "The recovery marker changed to excluded"
    : "The recovery marker could not be changed to excluded";
  const homeNote = !codexHome
    ? "no Codex home was associated with this row and none was released"
    : releasedHome === true
      ? "the Codex home directory existed and was released"
      : releasedHome === false
        ? "no Codex home directory existed to release"
        : "the Codex home was not released because the row changed";
  return `${stateNote}; ${homeNote}.`;
}

// Rechecked just before a kill. "changed" skips the kill and lets the row CAS report the race.
function stillOwnsPane(agent: AgentRow, action: string): boolean {
  const now = currentOwnership(agent.id, paneIdentity(agent));
  if (now === "unknown") throw new PaneOwnershipLost(agent.id, now, action);
  return now === "live";
}

function requireLive(agent: AgentRow): void {
  if (agent.status !== "running") {
    throw new Error(`Agent ${agent.id} ("${agent.name}") is closed.${liveSuccessorHint(agent.project_id, agent)}`);
  }
  const ownership = observeOwnership(agent);
  if (ownership !== "live") throw notOwnedError(agent, ownership);
}

function runningAgentNamed(
  projectId: number,
  name: string,
  exceptAgentId?: number,
): { id: number; name: string } | undefined {
  const needle = name.toLowerCase();
  return (
    db
      .prepare("SELECT id, name FROM agents WHERE project_id = ? AND status = 'running' ORDER BY id")
      .all(projectId) as { id: number; name: string }[]
  ).find((r) => r.id !== exceptAgentId && r.name.toLowerCase() === needle);
}

function requireNameFree(projectId: number, name: string, exceptAgentId?: number): void {
  const needle = name.toLowerCase();

  if (isReservedAgentName(needle)) {
    throw new Error(`"${name}" is reserved for this project's lead session and cannot be used as a worker name.`);
  }
  const taken = runningAgentNamed(projectId, name, exceptAgentId);
  if (taken) {
    throw new Error(`A running agent named "${taken.name}" already exists. Pick another name.`);
  }
}

function commandTokens(command: string): string[] {
  const tokens: string[] = [];
  let token = "";
  let quote: "'" | '"' | null = null;
  let escaped = false;
  for (const char of command) {
    if (escaped) {
      token += char;
      escaped = false;
    } else if (char === "\\" && quote !== "'") {
      escaped = true;
    } else if (quote) {
      if (char === quote) quote = null;
      else token += char;
    } else if (char === "'" || char === '"') {
      quote = char;
    } else if (/\s/.test(char)) {
      if (token) {
        tokens.push(token);
        token = "";
      }
    } else {
      token += char;
    }
  }
  if (escaped) token += "\\";
  if (token) tokens.push(token);
  return tokens;
}

function extractCommandFlag(command: string, flag: string): string | undefined {
  const tokens = commandTokens(command);
  const i = tokens.indexOf(flag);
  if (i === -1 || i + 1 >= tokens.length) return undefined;
  return tokens[i + 1];
}

function stripSessionArgs(args: string[]): string[] {
  const stripped: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--resume" || arg === "--session-id" || arg === "-r") {
      i++;
    } else if (arg === "--last" || arg === "--fork-session" || arg.startsWith("--resume=") || arg.startsWith("--session-id=")) {
      continue;
    } else {
      stripped.push(arg);
    }
  }
  return stripped;
}

function effortForAgent(agent: AgentRow, harness: string): string | undefined {
  const args = storedLaunchOptions(agent.extra_args).args;
  if (harness === "claude") {
    for (let i = args.length - 1; i >= 0; i--) {
      if (args[i].startsWith("--effort=")) return args[i].slice("--effort=".length);
      if (args[i] === "--effort" && i + 1 < args.length) return args[i + 1];
    }
    return undefined;
  }
  return splitCodexEffortArgs(args).effort;
}

function effortArgs(harness: string, effort: string | undefined): string[] {
  if (!effort) return [];
  const allowed = harness === "claude" ? ["low", "medium", "high", "xhigh", "max"] : ["low", "medium", "high", "xhigh"];
  if (!allowed.includes(effort)) throw new Error(`effort "${effort}" is not supported by ${harness}.`);
  return harness === "claude" ? ["--effort", effort] : ["-c", `model_reasoning_effort=${effort}`];
}

async function waitForCodexFork(
  childKey: string,
  sourceSessionId: string,
  deadline: number,
  target: string,
  serverPid: string | null,
): Promise<{ sessionId: string; transcriptPath: string } | { exitTail: string } | { reissued: true } | null> {
  const exited = () => {
    const pane = paneServerState(target);
    if (!pane || !serverPid) return null;
    if (pane.serverPid !== serverPid) return { reissued: true } as const;
    return pane.dead ? { exitTail: captureFinalScreen(target, 30) } : null;
  };
  while (Date.now() < deadline) {
    const stopped = exited();
    if (stopped) return stopped;
    const found = findCodexFork(childKey, sourceSessionId);
    if (found) return found;
    await sleep(Math.min(250, Math.max(1, deadline - Date.now())));
  }
  const stopped = exited();
  if (stopped) return stopped;
  return findCodexFork(childKey, sourceSessionId);
}

function retireForkChild(projectId: number, childId: number): void {
  const child = getAgentRow(projectId, childId, "Check agent_list(include_closed: true).");
  if (child.status !== "running") return;
  const ownership = observeOwnership(child);
  if (ownership === "unknown") {
    throw new Error(`Fork child agent_id ${child.id} is retained because its pane ownership is unknown.`);
  }
  const live = ownership === "live" && stillOwnsPane(child, "agent_fork cleanup");
  if (live) killAgentPane(child.tmux_target);
  if (!closeAgentRow(child.id, paneIdentity(child))) {
    const after = getAgentRow(projectId, child.id, "Check agent_list(include_closed: true).");
    if (after.status !== "closed") {
      throw new Error(`Fork child agent_id ${child.id} changed during cleanup and is retained for recovery.`);
    }
  }
  if (child.codex_home) {
    const closed = getAgentRow(projectId, child.id, "Check agent_list(include_closed: true).");
    if (closed.codex_home) reapCodexHomeForClosedAgent(child.id, closed.codex_home);
  }
}

function requestsExistingSession(extraArgs: string[] | undefined): boolean {
  return (extraArgs ?? []).some(
    (arg) =>
      arg === "--resume" ||
      arg.startsWith("--resume=") ||
      arg === "--fork-session" ||
      (arg.startsWith("-r") && !arg.startsWith("--")),
  );
}

function normalizeAgentName(raw: string, field: "name" | "new_name"): string {
  const name = raw.trim();
  if (!name) throw new Error(`${field} cannot be empty.`);
  const bad = findUnsafeControlChar(name, new Set());
  if (bad) {
    throw new Error(
      `${field} cannot contain ${bad.label} at offset ${bad.index}: it is typed into the worker's terminal, ` +
        "where a raw control byte reaches tmux as a keystroke instead of as text. No control characters are " +
        "allowed in a name, including tabs and newlines.",
    );
  }
  return name;
}

function nextWorkerName(projectId: number): string {
  const count = (
    db.prepare("SELECT COUNT(*) AS n FROM agents WHERE project_id = ?").get(projectId) as { n: number }
  ).n;
  return `worker-${count + 1}`;
}

const PANE_READY_MS = Number(process.env.HIVE_SPAWN_READY_MS ?? 45_000);

export const HIDDEN_WORKERS_NEED_REX =
  "This project's hive.yml sets workers: hidden, which needs terminal: rex; under tmux it is ignored, so this worker started shown.";
const hiddenWorkersWarned = new Set<number>();

function capturePaneQuietly(target: string): string {
  try {
    return capturePane(target, 15);
  } catch {
    return "";
  }
}

function inputBoxField(
  command: string,
  target: string,
): { input_box: Omit<InputBoxState, "text"> & { text?: string } } | Record<string, never> {
  const box = paneClassifierFor(command)?.inputBoxState(target) ?? null;
  if (!box) return {};
  if (box.state === "ghost") {
    const { state } = box;
    return { input_box: { state } };
  }
  return { input_box: box };
}

export function claudeOnlyFields(
  row: AgentRow,
): { transcript_dir: string | null; session_id: string | null } | Record<string, never> {
  return harnessFor(row.command).transcriptDir
    ? { transcript_dir: resolveTranscriptDir(row.cwd), session_id: row.session_id || null }
    : {};
}

function lastLogEventField(row: AgentRow): { last_log_event: LastLogEvent | null } | Record<string, never> {
  return reportsAgentStateLog(row) ? { last_log_event: lastLogEvent(row.actor_id) } : {};
}

function permissionModeField(row: AgentRow): { permission_mode: string | null } | Record<string, never> {
  return reportsAgentStateLog(row) ? { permission_mode: lastPermissionMode(row.actor_id) } : {};
}

export function contextFillField(row: AgentRow): { context_fill: ContextFill | null } | Record<string, never> {
  const kind = harnessFor(row.command).contextRecord;
  return row.kind === "agent" && kind != null ? { context_fill: readContextFill(kind, row) } : {};
}

export function contextTokensField(row: AgentRow, fill: ContextFill | null = null): { context_tokens: number | null } | Record<string, never> {
  return harnessFor(row.command).contextTokens ? { context_tokens: fill?.used_tokens ?? readContextTokens(row.cwd, row.session_id, row.transcript_path) } : {};
}

function paneField(row: AgentRow, alive: Liveness): { pane: string } | Record<string, never> {
  if (!reportsAgentStateLog(row) || alive !== true) return {};
  const awaitingChoice = paneClassifierFor(row.command)?.choiceCheck(row.tmux_target).awaitingChoice ?? null;
  return { pane: describePaneChoice(awaitingChoice) };
}

function agentSummary(row: AgentRow, snapshot?: AliveSnapshot | null) {
  const { alive, dormant } = row.kind === LEAD_KIND ? leadSummaryLiveness(row, snapshot) : { alive: summaryLiveness(row, snapshot), dormant: null };
  const launchOptions = storedLaunchOptions(row.extra_args);

  const { state, ...provenance } = deriveProvenance(row, alive);
  return {
    agent_id: row.id,
    kind: row.kind,
    name: row.name,
    actor_id: row.actor_id,
    status: alive === false && row.status === "running" ? "exited" : row.status,
    alive,
    agent_state: state,
    state_changed_at: row.state_changed_at,
    provenance,

    ...lastLogEventField(row),
    ...permissionModeField(row),
    read_only: launchOptions.readOnly,
    ...(launchOptions.writablePaths ? { writable_paths: launchOptions.writablePaths } : {}),
    ...contextFillField(row),

    ...(row.parked_at ? { parked_at: row.parked_at, parked_branch: row.parked_branch || null } : {}),
    tmux_target: row.tmux_target,
    command: row.command,
    cwd: row.cwd,
    parent_actor_id: row.parent_actor_id,
    todo_id: row.todo_id,
    ...(row.forked_from_agent_id != null
      ? { forked_from_agent_id: row.forked_from_agent_id, forked_from_session_id: row.forked_from_session_id }
      : {}),
    created_at: row.created_at,
    ...(dormant ? { dormant_since: dormant.ended_at } : {}),
  };
}
export function worktreeInstallNotice(cwd: string, projectPath: string, config: ProjectYml | null): string | undefined {
  const install = config?.vars?.install?.trim();
  if (!install) return undefined;
  const primaryRoot = linkedWorktreePrimaryRoot(cwd);
  if (primaryRoot === null || primaryRoot !== projectPath) return undefined;
  return install;
}

export function registerAgents(server: McpServer): void {
  server.registerTool(
    "agent_spawn",
    {
      description:
        "Spawn a worker agent (default: claude, or the project's hive.yml agents: default). A claude worker is briefed automatically: the full brief is appended to its system prompt, so send it its assignment directly. A command or harness that resolves to a known harness (claude, codex) not listed in the project's hive.yml agents: is refused; absent agents: means claude only. A command hive cannot classify the screen of (claude and codex both do; a harness with no entry does not) can be spawned but NOT typed into: the receipt carries brief_path and says so, and agent_send's text path and wakes both refuse that pane. A same-project worker or lead on that harness's active usage limit makes this spawn retryable until its reset or bounded deadline; hive does not queue spawns. Set read_only: true to block local file writes and mutating shell while keeping Hive MCP available; agent_resume preserves this mode and agent_status reports it. Add writable_paths to allow Bash output in named absolute directories; paths must already exist and stay outside the worker's cwd and Git common directory. Claude file tools remain denied. The worker is locked to this project. Humans can watch with: tmux attach -t hive-main.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        name: z
          .string()
          .optional()
          .describe("Display name; defaults to worker-N. This is how you address the worker later."),
        model: z.string().optional().describe("Passed as --model to the agent command."),
        effort: z.enum(["low", "medium", "high", "xhigh", "max"]).optional().describe("Reasoning effort override. Codex accepts low, medium, high and xhigh; Claude also accepts max."),
        command: z
          .string()
          .optional()
          .describe(
            "Raw agent command to run. Overrides harness when both are given. Defaults to the project's hive.yml agents: default, or claude. Refused if it resolves to a known harness the project's agents: list does not allow.",
          ),
        harness: z
          .string()
          .optional()
          .describe(
            "Spawn a known harness by name (e.g. \"codex\") instead of a raw command. Ignored when command is also given. Must be in the project's hive.yml agents: list (default: claude only).",
          ),
        extra_args: z.array(z.string()).optional().describe("Extra CLI arguments."),
        read_only: z.boolean().optional().describe("Prevent local file writes and mutating shell commands while allowing Hive MCP tools. Only bare claude/codex executables. Extra args allow codex -c model_reasoning_effort=low|medium|high|xhigh, or claude --effort low|medium|high|xhigh|max; all other arguments are refused."),
        writable_paths: writablePathsSchema.describe("Optional existing absolute directories where a read-only worker may write with Bash. Requires read_only: true and must not overlap its cwd or Git common directory."),
        todo_id: idParam
          .optional()
          .describe("The todo this worker is on, recorded as a link (a non-archived todo in the same project). Changes no todo status."),
        cwd: z
          .string()
          .optional()
          .describe("Working directory, e.g. a git worktree path. Defaults to the project root."),
        placement: z
          .enum(["split", "window"])
          .optional()
          .describe(
            "Omit this to use the project's hive.yml placement, else HIVE_SPAWN_PLACEMENT, else split. split: the worker appears as a pane in the lead's window, auto-tiled, so the whole crew shares one screen. window: its own tmux window (an iTerm tab under control mode). agent_output reads scrollback, so a crowded window does not limit what a lead can read. If workers end up in other windows, run hive layout to gather them.",
          ),
        layout: z
          .enum(WINDOW_LAYOUTS)
          .optional()
          .describe(
            "How to arrange the lead's window when placement is split. main-vertical gives the lead the left half with workers stacked on the right; tiled (default) splits evenly. Projects can set a default in hive.yml.",
          ),
        project_id: projectIdParam,
      },
      outputSchema: {
        agent_id: idParam,
        actor_id: z.string(),
        name: z.string(),
        tmux_target: z.string(),
        layout: z.enum(WINDOW_LAYOUTS).optional(),
        landed_in_project: z.string().optional(),
        config_warnings: z.array(z.string()).optional(),
        worktree_install: z.string().optional(),
        brief_path: z.string().optional(),
        codex_home: z.string().optional(),
        read_only: z.boolean().optional(),
        writable_paths: z.array(z.string()).optional(),
        codex_instructions: z.string().optional(),
        ready: z.boolean().optional(),
        exited: z.boolean().optional(),
        note: z.string().optional(),
        tail: z.string().optional(),
        instructions: z.string().optional(),
      },
    },
    (args) =>
      run(async () => { refuseReadOnlyAgentCaller("agent_spawn");
        const project = resolveProject(args.project_id);
        const parent = currentActor();

        let cwd = project.path;
        if (args.cwd) {
          cwd = realpathSync(args.cwd);
          if (!statSync(cwd).isDirectory()) throw new Error(`cwd is not a directory: ${args.cwd}`);

          const cwdProject = findProjectForDir(cwd);
          if (cwdProject && cwdProject.id !== project.id) {

            const remedy = process.env.HIVE_PROJECT_LOCK === "1"
              ? `This session is locked to project ${project.id} (HIVE_PROJECT_LOCK=1) and cannot spawn outside it.`
              : `Pass project_id: ${cwdProject.id} to spawn into the cwd's project deliberately.`;
            throw new Error(
              `cwd ${cwd} belongs to project "${cwdProject.name}" (id ${cwdProject.id}), but this spawn resolved to project "${project.name}" (id ${project.id}). ${remedy}`,
            );
          }
        }

        if (args.todo_id !== undefined) {
          validateAgentTodoLink(project.id, project.name, args.todo_id);
        }
        const omittedTodoWarning = args.todo_id === undefined && db
          .prepare("SELECT 1 FROM todos WHERE project_id = ? AND status = 'in_progress' AND archived_at IS NULL LIMIT 1")
          .get(project.id)
          ? "todo_id was omitted while this project has an in-progress todo; the crew view may infer a link from this worker's comments or pad updates."
          : undefined;

        const name = args.name != null
          ? normalizeAgentName(args.name, "name")
          : nextWorkerName(project.id);
        requireNameFree(project.id, name);

        const { config: projectConfig, warnings: configWarnings } = loadProjectYml(project.path);

        let baseCommand: string;
        if (args.command) {
          baseCommand = args.command;
        } else if (args.harness) {
          if (!harnessNames().includes(args.harness)) {
            throw new Error(`Unknown harness "${args.harness}". Known harnesses: ${harnessNames().join(", ")}.`);
          }
          baseCommand = args.harness;
        } else {
          baseCommand = allowedAgents(projectConfig)[0];
        }

        // Gates only a command hive actually recognizes as one of its own harnesses (matched by
        // basename, todo 521's known blind spot: a command whose basename merely LOOKS like "claude"
        // or "codex" is gated exactly as strongly as it is classified elsewhere, no more). A command
        // hive cannot classify at all (harnessFor -> "unknown", not in harnessNames()) was never part
        // of the crew-harness pool this key governs and stays ungated, same as before this lane.
        const harness = harnessFor(baseCommand);
        const allowed = allowedAgents(projectConfig);
        if (harnessNames().includes(harness.name) && !allowed.includes(harness.name)) {
          throw new Error(
            `[agent_spawn:harness-not-allowed] "${harness.name}" is not in this project's hive.yml ` +
              `agents: list (${allowed.join(", ")}). Add it to agents: to allow spawning it.`,
          );
        }
        if (harnessNames().includes(harness.name)) refuseLimitedHarness(project.id, harness.name);
        if (args.read_only && (
          !["claude", "codex"].includes(harness.name) ||
          !/^[A-Za-z0-9_./-]+$/.test(baseCommand) ||
          !readOnlyExtraArgsAllowed(harness.name, args.extra_args)
        )) {
          throw new Error("read_only requires a bare claude or codex executable and no extra_args; launch overrides can bypass its restrictions.");
        }
        if (args.effort && !["claude", "codex"].includes(harness.name)) {
          throw new Error(`effort is not supported by ${harness.name}.`);
        }
        const extraArgs = args.extra_args ?? [];
        const extraEffort = effortForAgent({ extra_args: JSON.stringify(extraArgs) } as AgentRow, harness.name);
        if (args.effort && extraEffort && args.effort !== extraEffort) {
          throw new Error(`effort "${args.effort}" conflicts with extra_args effort "${extraEffort}".`);
        }
        if (args.effort && harness.name === "codex") {
          const remainingOverride = codexReasoningEffortOverride(splitCodexEffortArgs(extraArgs).args);
          if (remainingOverride) {
            throw new Error(`effort "${args.effort}" conflicts with unconverted extra_args override "${remainingOverride}".`);
          }
        }
        const effort = args.effort ?? extraEffort;
        const persistedExtraArgs = [...extraArgs];
        if (args.effort && !extraEffort) persistedExtraArgs.push(...effortArgs(harness.name, args.effort));
        else if (args.effort) effortArgs(harness.name, args.effort);
        const launchExtraArgs = harness.name === "codex" ? splitCodexEffortArgs(persistedExtraArgs).args : persistedExtraArgs;
        const writablePaths = normalizeWritablePaths(cwd, args.read_only ?? false, args.writable_paths);
        const mintsSession = harness.mintsSessionId;

        const sessionId = mintsSession && !requestsExistingSession(args.extra_args) ? randomUUID() : "";

        const worktreeInstall = worktreeInstallNotice(cwd, project.path, projectConfig);
        const briefFor = (actorId: string) => ({
          name,
          actorId,
          projectName: project.name,
          projectPath: project.path,
          cwd,
          profile: activeProfile(projectConfig),
          vars: mergedBriefVars(projectConfig?.vars, harness.name),
          rex: rexLeadFor(project.id, parent) !== null,
        });
        // Minted before the agent row exists (unlike agentId/actorId), so CODEX_HOME's own path can
        // go straight into launchAgent's static env below rather than needing agentId to name it.
        const codexHomeKey = harness.needsHome ? randomUUID() : undefined;
        // Set inside buildCommand (below), which ensureCodexHome runs in - captured here so the
        // receipt built after launchAgent returns can still name which layers were found.
        let codexInstructionLayers: string[] = [];
        const buildCommand = ({ agentId, actorId }: { agentId: number; actorId: string }) => {
          const brief = harness.briefDelivery || codexHomeKey ? workerBrief(briefFor(actorId)) : undefined;
          const briefPath = harness.briefDelivery ? writeAgentBrief(agentId, brief!) : undefined;
          let homeArgs: string[] = [];
          if (codexHomeKey) {
            const home = ensureCodexHome({ key: codexHomeKey, actorId, serverEnv: agentIdentityEnv(actorId, name, project.path), cwd, brief: brief!, reasoningEffort: effort, readOnly: args.read_only, writablePaths, includePostToolUse: projectConfig?.context_checkpoint_percent != null });
            homeArgs = home.extraArgs;
            codexInstructionLayers = home.instructionLayers;
          }
          return workerCommandString({
            command: baseCommand,
            displayName: name,
            model: args.model,

            extraArgs: [
              ...homeArgs,
              ...(mintsSession
                ? [...(sessionId ? ["--session-id", sessionId] : []), ...launchExtraArgs]
                : launchExtraArgs),
            ],
            settingsPath: harness.briefDelivery ? ensureWorkerHooksFile(agentId, { readOnly: args.read_only, writablePaths, includePostToolUse: projectConfig?.context_checkpoint_percent != null }) : undefined,
            briefPath,
          });
        };
        const configuredPlacement =
          projectConfig?.placement ?? (process.env.HIVE_SPAWN_PLACEMENT === "window" ? "window" : "split");
        const placement = args.placement ?? configuredPlacement;
        const placementNote = args.placement === "window" && configuredPlacement === "split"
          ? 'This worker got its own window because per-call placement "window" overrides this project\'s split config; run `hive layout` to gather it.'
          : undefined;
        const layout = args.layout ?? projectConfig?.layout ?? DEFAULT_LAYOUT;

        let spawned;
        try {
          spawned = launchAgent({
            projectId: project.id,
            projectName: project.name,
            projectPath: project.path,
            name,
            kind: "agent",
            commandString: buildCommand,
            cwd,
            env: workerPaneEnvironment(projectConfig, harness, codexHomeKey ? codexHomeDir(codexHomeKey) : null),
            placement,
            layout,
            parentActor: parent,
            sessionId,
            codexHome: codexHomeKey,
            model: args.model,
            extraArgs: persistedExtraArgs,
            readOnly: args.read_only,
            writablePaths,
            todoId: args.todo_id,
            retainOnExit: harness.classifiesPaneScreen,
          });
        } catch (e) {
          // buildCommand already wrote CODEX_HOME to disk (auth.json symlink included) before
          // launchAgent's own failure paths run; a codex worker that never got a pane must not
          // leave that home orphaned. Narrow on purpose - the wider "nothing ever reaps
          // codex-homes/briefs/postures" question is a separate, filed concern, not this fix.
          if (codexHomeKey) rmSync(codexHomeDir(codexHomeKey), { recursive: true, force: true });
          throw e;
        }
        const { agentId, actorId, target, landedInProjectId, layoutApplied, retainedWindow } = spawned;

        let ready = false;
        let dialogTail: string | undefined;
        let exited = false;
        let exitTail: string | undefined;
        try {
          if (!isRexTarget(target)) ensureAttached(sessionName());
          if (harness.classifiesPaneScreen) {
            const classifier = harness.paneClassifier!;
            try {
              const outcome = await pollPaneReadiness(target, PANE_READY_MS, classifier.hasInputBox);
              if (outcome === "gone") {
                // remain-on-exit held the pane so its final screen is still readable; capture it,
                // persist it onto the row (the pane below is about to be killed), then release it.
                // Never run choiceCheck against a retained-but-dead pane: it is frozen content, not
                // a live dialog, and choiceCheck's own capture is tuned to read a live screen.
                exited = true;
                exitTail = captureFinalScreen(target, 30);
                if (exitTail || !isRexTarget(target)) db.prepare("UPDATE agents SET exit_tail = ? WHERE id = ?").run(exitTail, agentId);
                discardOrphanedPane(target);
              } else {
                const { awaitingChoice, tail } = classifier.choiceCheck(target);
                if (awaitingChoice === true) {
                  dialogTail = tail;
                } else if (outcome === "ready") {
                  ready = true;
                }
              }
            } catch {

              ready = false;
            }
          }
        } finally {
          // Unconditional: every early return, throw, or timeout between arming remain-on-exit
          // and here must still clear it, or the shared window (the default split placement's)
          // is left silently retaining every later exit in it, not just this one.
          if (retainedWindow) setRemainOnExit(retainedWindow, false);
        }

        const codexInstructions = codexHomeKey ? codexInstructionsPhrase(codexInstructionLayers) : undefined;

        const receipt: Record<string, unknown> = {
          agent_id: agentId,
          ...(args.read_only ? { read_only: true } : {}),
          ...(writablePaths ? { writable_paths: writablePaths } : {}),
          actor_id: actorId,
          name,
          tmux_target: target,
          ...(layoutApplied ? { layout } : {}),

          ...(landedInProjectId != null
            ? { landed_in_project: getProject(landedInProjectId)?.name ?? `project ${landedInProjectId}` }
            : {}),

          ...(configWarnings.length > 0 ? { config_warnings: configWarnings } : {}),

          ...(worktreeInstall ? { worktree_install: worktreeInstall } : {}),
          ...(harness.briefDelivery || codexHomeKey
            ? {
                ...(harness.briefDelivery ? { brief_path: agentBriefPath(agentId) } : {}),
                ...(codexHomeKey ? { codex_home: codexHomeDir(codexHomeKey) } : {}),
                ...(codexInstructions ? { codex_instructions: codexInstructions } : {}),

                ready,
                ...(ready
                  ? {}
                  : dialogTail !== undefined
                    ? {
                        note: "The pane is waiting on a choice (e.g. a folder-trust or permission prompt). Clear it with agent_send keys, then send the worker its assignment.",
                        tail: dialogTail,
                      }
                    : exited
                      ? {
                          exited: true,
                          note: "The pane's process exited before it became ready. Its final screen (likely the reason) is in tail.",
                          tail: exitTail,
                        }
                      : {
                          note: "The pane never became ready. The brief is loaded regardless; check agent_output before sending the worker its assignment - typing into it now risks losing the text silently.",
                        }),
              }
              : {
                  brief_path: writeAgentBrief(agentId, workerBrief(briefFor(actorId))),
                  note:
                    `This worker runs ${JSON.stringify(commandHead(baseCommand))}, which hive cannot brief and ` +
                    "cannot type into: the guards that make typing safe read claude's chrome, so agent_send's " +
                    "text path refuses this pane. There are no instructions to prepend, because there is no " +
                    "supported way to send them. The brief is written to brief_path - open that pane " +
                    "(tmux attach) and paste it in yourself, or drive the worker with agent_send(keys: [...]). " +
                    "Wakes aimed at this worker are refused for the same reason.",
                }),
        };
        if (omittedTodoWarning) {
          const existingNote = typeof receipt.note === "string" ? receipt.note : "";
          receipt.note = existingNote ? `${existingNote} ${omittedTodoWarning}` : omittedTodoWarning;
        }
        const hiddenNote = spawned.hidden === "tmux" && !hiddenWorkersWarned.has(project.id) ? HIDDEN_WORKERS_NEED_REX : undefined;
        for (const extra of [spawned.hidden === "rex" ? undefined : placementNote, hiddenNote]) {
          if (!extra) continue;
          const existingNote = typeof receipt.note === "string" ? receipt.note : "";
          receipt.note = existingNote ? `${existingNote} ${extra}` : extra;
        }
        if (hiddenNote) hiddenWorkersWarned.add(project.id);
        return receipt;
      }),
  );

  server.registerTool(
    "agent_fork",
    {
      description:
        "Fork a same-project Claude Code or Codex worker into a new worker with a new identity and pane. The child starts from a copy of the source conversation, gets a fresh brief, and does not inherit the source todo. Claude Code process-scoped permission grants are not copied and may need approval again.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        agent_id: idParam.describe("Numeric id of the same-project worker to fork."),
        name: z.string().describe("Required name for the new child worker."),
        cwd: z.string().optional().describe("Child working directory; defaults to the source worker's directory."),
        model: z.string().min(1).optional().describe("Model override; defaults to the source worker's model."),
        effort: z.enum(["low", "medium", "high", "xhigh", "max"]).optional().describe("Reasoning effort override; defaults to the source worker's effort."),
        read_only: z.boolean().optional().describe("Read-only mode override; defaults to the source worker's mode."),
        todo_id: idParam.optional().describe("Explicit todo for this new child; absent means no todo link."),
        placement: z.enum(["split", "window"]).optional(),
        layout: z.enum(WINDOW_LAYOUTS).optional(),
        project_id: projectIdParam,
      },
      outputSchema: {
        agent_id: idParam,
        actor_id: z.string(),
        name: z.string(),
        tmux_target: z.string(),
        forked_from_agent_id: idParam,
        forked_from_session_id: z.string(),
        session_id: z.string(),
        ready: z.boolean(),
        permission_note: z.string(),
        note: z.string().optional(),
        tail: z.string().optional(),
      },
    },
    (args) =>
      run(async () => { refuseReadOnlyAgentCaller("agent_fork");
        const callerProject = resolveProject();
        const project = args.project_id === undefined ? callerProject : resolveProject(args.project_id);
        if (project.id !== callerProject.id) throw new Error("agent_fork is same-project only; source and child must belong to this session's project.");
        const source = getAgentRow(project.id, args.agent_id, "Call agent_list(include_closed: true). agent_fork is same-project only.");
        if (source.kind !== "agent") throw new Error("agent_fork only accepts a worker, not a lead or command row.");
        if (source.status !== "running" && source.status !== "closed") {
          throw new Error(`Agent ${source.id} cannot be forked from status ${source.status}.`);
        }
        const harness = harnessFor(source.command);
        refuseLimitedHarness(project.id, harness.name, "agent_fork");
        if (!["claude", "codex"].includes(harness.name)) {
          throw new Error(`Agent ${source.id} uses unsupported fork harness "${harness.name}".`);
        }
        if (harness.name === "codex" && source.status === "closed" && !source.parked_at) {
          throw new Error(`Closed Codex agent ${source.id} is not parked; its fork home may have been reaped.`);
        }
        if (harness.name === "codex" && !source.codex_home) {
          throw new Error(`Codex agent ${source.id} has no recorded CODEX_HOME; it cannot be forked.`);
        }
        if (!source.session_id) throw new Error(`Agent ${source.id} has no recorded session id and cannot be forked.`);
        if (!source.cwd || !existsSync(source.cwd) || !statSync(source.cwd).isDirectory()) {
          throw new Error(`Agent ${source.id} has no readable working directory and cannot be forked.`);
        }
        if (!source.transcript_path || !existsSync(source.transcript_path) || !statSync(source.transcript_path).isFile()) {
          throw new Error(`Agent ${source.id} has no readable transcript and cannot be forked.`);
        }
        const codexSeed = harness.name === "codex" ? readCodexForkSeed(source) : undefined;

        const name = normalizeAgentName(args.name, "name");
        requireNameFree(project.id, name);
        let cwd = source.cwd;
        if (args.cwd !== undefined) {
          cwd = realpathSync(args.cwd);
          if (!statSync(cwd).isDirectory()) throw new Error(`cwd is not a directory: ${args.cwd}`);
          const cwdProject = findProjectForDir(cwd);
          if (cwdProject && cwdProject.id !== project.id) {
            throw new Error(`cwd ${cwd} belongs to project "${cwdProject.name}" (id ${cwdProject.id}), not source project "${project.name}" (id ${project.id}).`);
          }
        }
        if (harness.name === "codex" && realpathSync(cwd) !== realpathSync(source.cwd)) {
          throw new Error(
            "Codex workers cannot be forked into a different directory because Codex cannot verify saved permissions there. " +
              "Fork in the source directory, or spawn a new Codex worker in the target directory with a handoff pad.",
          );
        }
        if (args.todo_id !== undefined) {
          validateAgentTodoLink(project.id, project.name, args.todo_id);
        }

        const model = args.model ?? source.model ?? extractCommandFlag(source.command, "--model");
        const launchOptions = storedLaunchOptions(source.extra_args);
        const readOnly = args.read_only ?? launchOptions.readOnly;
        const writablePaths = readOnly
          ? validateStoredWritablePaths(cwd, launchOptions.writablePaths)
          : undefined;
        const effort = args.effort ?? effortForAgent(source, harness.name);
        const forkEffort = effortArgs(harness.name, effort);
        const projectConfig = loadProjectYml(project.path).config;
        const placement = args.placement ?? projectConfig?.placement ?? (process.env.HIVE_SPAWN_PLACEMENT === "window" ? "window" : "split");
        const layout = args.layout ?? projectConfig?.layout ?? DEFAULT_LAYOUT;
        const childSessionId = harness.name === "claude" ? randomUUID() : "";
        const codexHomeKey = harness.name === "codex" ? randomUUID() : undefined;
        const deadline = Date.now() + PANE_READY_MS;
        let instructionLayers: string[] = [];
        const buildCommand = ({ agentId, actorId }: { agentId: number; actorId: string }) => {
          const brief = workerBrief({
            name,
            actorId,
            projectName: project.name,
            projectPath: project.path,
            cwd,
            profile: activeProfile(projectConfig),
            vars: mergedBriefVars(projectConfig?.vars, harness.name),
          });
          if (harness.name === "codex" && codexHomeKey) {
            const home = ensureCodexHome({
              key: codexHomeKey,
              actorId,
              serverEnv: agentIdentityEnv(actorId, name, project.path),
              cwd,
              brief,
              reasoningEffort: effort,
              readOnly,
              writablePaths,
              includePostToolUse: projectConfig?.context_checkpoint_percent != null,
            });
            instructionLayers = home.instructionLayers;
            ensureCodexHooksFile(codexHomeKey, { includePostToolUse: projectConfig?.context_checkpoint_percent != null });
            seedCodexFork(source, codexHomeKey, codexSeed!);
            if (findCodexFork(codexHomeKey, source.session_id)) {
              throw new Error("Fresh Codex fork home already contains a child rollout before launch.");
            }
            return workerCommandString({
              command: resolvedCommandPrefix(source.command) || "codex",
              model,
              displayName: name,
              extraArgs: [...home.extraArgs, "-C", cwd, ...(harness.name === "codex" ? [] : forkEffort), "fork", source.session_id],
            });
          }

          const briefPath = writeAgentBrief(agentId, brief);
          const settingsPath = ensureWorkerHooksFile(agentId, { readOnly, writablePaths, includePostToolUse: projectConfig?.context_checkpoint_percent != null });
          return workerCommandString({
            command: resolvedCommandPrefix(source.command) || "claude",
            model,
            displayName: name,
            settingsPath,
            briefPath,
            extraArgs: [...forkEffort, "--session-id", childSessionId, "--resume", source.session_id, "--fork-session"],
          });
        };

        let spawned;
        let forkServerPid: string | null = null;
        try {
          spawned = launchAgent({
            projectId: project.id,
            projectName: project.name,
            projectPath: project.path,
            name,
            kind: "agent",
            commandString: buildCommand,
            cwd,
            env: workerPaneEnvironment(projectConfig, harness, codexHomeKey ? codexHomeDir(codexHomeKey) : null),
            placement,
            layout,
            parentActor: currentActor(),
            sessionId: childSessionId,
            codexHome: codexHomeKey,
            model,
            extraArgs: forkEffort,
            readOnly,
            writablePaths,
            todoId: args.todo_id,
            forkedFromAgentId: source.id,
            forkedFromSessionId: source.session_id,
            retainOnExit: true,
          });
          forkServerPid = paneServerState(spawned.target)?.serverPid ?? null;
        } catch (error) {
          if (codexHomeKey) rmSync(codexHomeDir(codexHomeKey), { recursive: true, force: true });
          throw error;
        }

        try {
          const classifier = paneClassifierFor(source.command)!;
          const readiness = await pollPaneReadiness(spawned.target, Math.max(0, deadline - Date.now()), classifier.hasInputBox);
          if (harness.name === "codex") {
            let found: Awaited<ReturnType<typeof waitForCodexFork>>;
            try {
              found = await waitForCodexFork(codexHomeKey!, source.session_id, deadline, spawned.target, forkServerPid);
            } catch (error) {
              try {
                retireForkChild(project.id, spawned.agentId);
              } catch (cleanupError) {
                throw new Error(`Codex fork discovery failed (${String(error)}); child agent_id ${spawned.agentId} needs recovery (${String(cleanupError)}).`);
              }
              throw error;
            }
            if (found && "reissued" in found) {
              const child = getAgentRow(project.id, spawned.agentId, "Call agent_list(include_closed: true).");
              closeAgentRow(child.id, paneIdentity(child));
              throw new Error(`Codex fork child agent_id ${spawned.agentId} pane ownership reissued: tmux server changed. No pane output was captured and no pane was removed.`);
            }
            if (found && "exitTail" in found) {
              if (found.exitTail || !isRexTarget(spawned.target)) db.prepare("UPDATE agents SET exit_tail = ? WHERE id = ?").run(found.exitTail, spawned.agentId);
              discardOrphanedPane(spawned.target);
              retireForkChild(project.id, spawned.agentId);
              throw new Error(`Codex fork child agent_id ${spawned.agentId} exited before it was ready. Pane output:\n${found.exitTail}`);
            }
            if (!found) {
              try {
                retireForkChild(project.id, spawned.agentId);
              } catch (cleanupError) {
                throw new Error(`Codex fork session was not identified within ${PANE_READY_MS}ms; child agent_id ${spawned.agentId} needs recovery (${String(cleanupError)}).`);
              }
              throw new Error(`Codex fork session was not identified within ${PANE_READY_MS}ms; child agent_id ${spawned.agentId} was retired.`);
            }
            const child = getAgentRow(project.id, spawned.agentId, "Call agent_list(include_closed: true).");
            if (!stillOwnsPane(child, "agent_fork session discovery")) {
              retireForkChild(project.id, spawned.agentId);
              throw new Error(`Codex fork child agent_id ${spawned.agentId} no longer owns its pane.`);
            }
            const bound = db.prepare(
              "UPDATE agents SET session_id = ?, transcript_path = ? WHERE id = ? AND status = 'running' AND tmux_target = ? AND tmux_socket = ? AND pane_pid = ? AND session_id = '' AND forked_from_session_id = ?",
            ).run(found.sessionId, found.transcriptPath, child.id, child.tmux_target, child.tmux_socket, child.pane_pid, source.session_id);
            if (bound.changes !== 1) {
              retireForkChild(project.id, spawned.agentId);
              throw new Error(`Codex fork identity could not be bound to child agent_id ${spawned.agentId}; the child was retired.`);
            }
            const choice = readiness === "ready" ? classifier.choiceCheck(spawned.target) : { awaitingChoice: null, tail: "" };
            return {
              agent_id: spawned.agentId,
              actor_id: spawned.actorId,
              name,
              tmux_target: spawned.target,
              forked_from_agent_id: source.id,
              forked_from_session_id: source.session_id,
              session_id: found.sessionId,
              ready: readiness === "ready" && choice.awaitingChoice !== true,
              permission_note: "Claude Code process-scoped permission grants are not copied to a fork; approve them again in the child if prompted.",
              ...(readiness !== "ready" || choice.awaitingChoice === true ? {
                note: readiness === "timeout" ? "The child session was found, but its pane did not reach a classifiable input box before the readiness deadline." : "The child session was found, but the pane is waiting on a choice. Clear it before sending an assignment.",
                tail: choice.tail || capturePaneQuietly(spawned.target),
              } : {}),
            };
          }

          let tail: string | undefined;
          let exited = false;
          let dialog = false;
          if (readiness === "gone") {
            exited = true;
            tail = captureFinalScreen(spawned.target, 30);
            if (tail || !isRexTarget(spawned.target)) db.prepare("UPDATE agents SET exit_tail = ? WHERE id = ?").run(tail, spawned.agentId);
            discardOrphanedPane(spawned.target);
          } else if (readiness === "ready") {
            const choice = classifier.choiceCheck(spawned.target);
            dialog = choice.awaitingChoice === true;
            if (dialog) tail = choice.tail;
          } else {
            tail = capturePaneQuietly(spawned.target);
          }
          return {
            agent_id: spawned.agentId,
            actor_id: spawned.actorId,
            name,
            tmux_target: spawned.target,
            forked_from_agent_id: source.id,
            forked_from_session_id: source.session_id,
            session_id: childSessionId,
            ready: readiness === "ready" && !dialog,
            permission_note: "Claude Code process-scoped permission grants are not copied to a fork; approve them again in the child if prompted.",
            ...(exited ? { note: "The forked session was created, but its pane exited before becoming ready.", tail } : dialog ? { note: "The forked session is waiting on a choice. Clear it before sending an assignment.", tail } : readiness === "timeout" ? { note: "The forked session was created, but its pane did not reach a classifiable input box before the readiness deadline.", tail } : {}),
          };
        } finally {
          if (spawned.retainedWindow && forkServerPid) {
            let currentServerPid: string | null = null;
            try {
              currentServerPid = windowServerPid(spawned.retainedWindow);
            } catch {}
            if (currentServerPid === forkServerPid) setRemainOnExit(spawned.retainedWindow, false);
          }
        }
      }),
  );

  server.registerTool(
    "agent_resume",
    {
      description:
        "Resume a CLOSED claude or codex worker from its recorded session id (claude --resume / codex resume): a fresh pane, the same actor_id, and the worker's full prior context. A same-project worker or lead on that harness's active usage limit makes this resume retryable until its reset or bounded deadline; hive does not queue resumes. Addressed by name or agent_id among closed agents (agent_list(include_closed: true)). Send it its next instruction with agent_send once resumed - this tool does not.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        name: agentNameParam,
        agent_id: agentIdParam,
        project_id: projectIdParam,
      },
      outputSchema: {
        agent_id: idParam,
        actor_id: z.string(),
        name: z.string(),
        tmux_target: z.string(),
        resumed_session_id: z.string(),
        was_parked_at: z.string().optional(),
        branch_drift: z
          .object({ parked_branch: z.string(), branch_now: z.string() })
          .optional(),
        landed_in_project: z.string().optional(),
      },
    },
    (args) =>
      run(async () => { refuseReadOnlyAgentCaller("agent_resume");
        const project = resolveProject(args.project_id);
        const agent = findClosedAgent(project.id, args);
        const receipt = await resumeWorker(project.id, agent.id, { parentActor: currentActor() });
        if (!isRexTarget(receipt.tmux_target)) ensureAttached(sessionName());
        return receipt;
      }),
  );

  server.registerTool(
    "agent_park",
    {
      description:
        "Park a claude or codex worker for the night: kill its pane, mark the row PARKED rather than plain closed, release any leases the worker holds, record the branch, and hand back a board line plus the one call that brings it back. Use this instead of agent_close when the lane is paused, not finished - `closed` alone cannot tell a next-morning lead which is which. Resume it with agent_resume.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        name: agentNameParam,
        agent_id: agentIdParam,
        confirm_self: z.boolean().optional(),
        project_id: projectIdParam,
      },
      outputSchema: {
        agent_id: idParam,
        name: z.string(),
        parked: z.boolean(),
        parked_at: z.string(),
        parked_branch: z.string(),
        cwd: z.string(),
        session_id: z.string(),
        todo_ids: z.array(idParam),
        board_line: z.string(),
        released_leases: z.array(z.string()).optional(),
        note: z.string().optional(),
      },
    },
    (args) =>
      run(() => {
        const project = resolveProject(args.project_id);
        const agent = findAgent(project.id, args);
        if (agent.kind === COMMAND_KIND) {
          throw new Error(
            `Agent ${agent.id} ("${agent.name}") is a hive.yml process, not a worker session, so there is no ` +
              "conversation to resume and parking it would promise one. Stop it with agent_close, or " +
              `hive stop "${agent.name}".`,
          );
        }

        if (agent.kind === LEAD_KIND) {
          throw new Error(
            `Agent ${agent.id} ("${agent.name}") is this project's lead session, which is not a lane to pause. ` +
              "Leads restart with `hive lead`, which recovers the same row and actor id.",
          );
        }

        const parkHarness = harnessFor(agent.command);
        if (!parkHarness.supportsResume) {
          throw new Error(
            `Agent ${agent.id} ("${agent.name}")'s harness ("${parkHarness.name}", command: "${agent.command}") ` +
              "does not support resume, so it has no session to resume and nothing to park. Close it with agent_close.",
          );
        }
        if (!agent.session_id) {
          throw new Error(
            `Agent ${agent.id} ("${agent.name}") has no recorded session id, so parking it would promise a resume ` +
              "that cannot happen. It may predate this feature, or have closed before its first hook event fired. " +
              "Close it with agent_close and spawn a fresh worker tomorrow.",
          );
        }

        if (!existsSync(agent.cwd)) {
          throw new Error(
            `Agent ${agent.id} ("${agent.name}")'s working directory is already gone: ${agent.cwd}. Parking it ` +
              "would record a lane that cannot be resumed, and its branch can no longer be read. Recreate that " +
              "path first if you want this lane back tomorrow, or close it with agent_close.",
          );
        }
        const ownership = observeOwnership(agent);
        if (ownership === "unknown") throw notOwnedError(agent, ownership);
        let live = ownership === "live";
        if (agent.actor_id === currentActor() && args.confirm_self !== true) {
          throw new Error(
            "This would park your own session. Pass confirm_self=true only if the user explicitly asked you to park yourself.",
          );
        }

        const branch = branchAt(agent.cwd);
        if (live) live = stillOwnsPane(agent, "agent_park");
        if (agent.kind === "agent" && !markWorkerRetirementIntent(agent.id, paneIdentity(agent))) {
          throw new Error(`Agent ${agent.id} changed before its park intent was recorded. Nothing was changed.`);
        }
        const window = live ? paneWindow(agent.tmux_target) : null; const rexRetile = live ? rexRetileProbe(agent.tmux_target) : null;
        if (db.inTransaction) {
          throw new Error("agent_park must hold the outermost transaction; a nested SAVEPOINT loses write-lock exclusion.");
        }
        const parked = db.transaction(() => {
          if (live) live = stillOwnsPane(agent, "agent_park");
          if (live) killAgentPaneWithoutRelayout(agent.tmux_target);
          return parkAgentRowWithLeases(agent.id, paneIdentity(agent), branch);
        }).immediate();
        if (live) relayoutAfterPaneLeft(window); rexRetileClosed(rexRetile);
        const parkedAt = parked.parked_at;
        if (parkedAt === undefined) {

          const after = getAgentRow(project.id, agent.id, "Call agent_list(include_closed: true).");
          const report = classifyLostCas(after);
          if (report.outcome === "retired") {
            if (report.parked) {

              return buildParkReceipt(
                project,
                agent,
                after.parked_at,
                after.parked_branch,
                `Already parked by a concurrent agent_park before this call's own write landed` +
                  (live ? " (this call's kill-pane already took the pane down)." : "."),
              );
            }

            throw new Error(
              `Agent ${agent.id} ("${agent.name}") was closed by someone else, not parked, before this call's ` +
                `own write landed` +
                (live ? " - this call's kill-pane already took the pane down" : "") +
                ". It is closed, but has no recorded branch through this call, so resuming it may not work the " +
                "way this park was meant to. Check how it was actually closed with agent_list(include_closed: true).",
            );
          }
          throw revivedError(
            agent,
            live,
            "a concurrent agent_resume reviving it",
            "Nothing was parked. Re-read it with agent_status and try again.",
          );
        }

        return buildParkReceipt(
          project,
          agent,
          parkedAt,
          branch,
          live
            ? undefined
            : `Parked with no kill: its pane ownership read ${ownership === "live" ? "changed" : ownership}, so its own process was already gone and ` +
                "that pane was left alone.",
          parked.released_leases,
        );
      }),
  );

  server.registerTool(
    "agent_rename",
    {
      description:
        "Change a worker's display name. Its actor_id (agent:N) does not change, so every pad write, todo comment and lease it has already made stays attributable. A live claude worker is also told to retitle its own session, which shows up in its pane; that arrives as a user turn, so rename between assignments rather than mid-task. Refuses a lead target outright.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        name: agentNameParam,
        agent_id: agentIdParam,
        new_name: z
          .string()
          .describe("The new display name. No other running worker may have it, case aside."),
        project_id: projectIdParam,
      },
      outputSchema: {
        agent_id: idParam,
        actor_id: z.string(),
        name: z.string(),
        previous_name: z.string(),
        retitled: z.boolean(),
        note: z.string().optional(),
        tail: z.string().optional(),
      },
    },
    (args) =>
      run(async () => {
        const project = resolveProject(args.project_id);
        const agent = findAgent(project.id, args);

        if (agent.kind === LEAD_KIND) {
          throw new Error(
            `Agent ${agent.id} ("${agent.name}") is this project's lead session. Its name is the handle ` +
              "every wake, pad and todo addresses it by; agent_rename refuses a lead target.",
          );
        }

        if (agent.status !== "running") {
          throw new Error(`Agent ${agent.id} ("${agent.name}") is closed and cannot be renamed.`);
        }
        const newName = normalizeAgentName(args.new_name, "new_name");
        requireNameFree(project.id, newName, agent.id);

        const ownership = observeOwnership(agent);
        if (ownership === "unknown") throw notOwnedError(agent, ownership);
        const live = ownership === "live";
        const identity = paneIdentity(agent);
        const renameHarness = harnessFor(agent.command);
        if (live && renameHarness.supportsRename) {
          observeUsageLimit(agent.id, Date.now());
          const limit = usageLimitGate(agent.id, Date.now());
          if (limit.held) {
            throw new Error(`agent_rename is retryable after the target usage limit at ${limit.until}; the row and pane were not renamed.`);
          }
        }

        renameAgent(agent, newName, live ? project.name : null);

        let retitled = false;
        let heldNote: string | undefined;
        let heldTail: string | undefined;
        if (live && renameHarness.supportsRename) {
          const classifier = renameHarness.paneClassifier!;
          const { awaitingChoice, tail } = classifier.choiceCheck(agent.tmux_target);

          const box = awaitingChoice === false ? classifier.inputBoxState(agent.tmux_target) : null;
          const inCopyMode = paneInCopyMode(agent.tmux_target);
          if (awaitingChoice === true) {
            heldNote =
              "Not retitled: the pane is waiting on a choice, so typing /rename would answer it instead of setting the title. Clear the prompt first (agent_send with keys), then retry.";
            heldTail = tail;
          } else if (awaitingChoice === null) {
            // A read that did not answer is a THIRD outcome, never "no dialog". /rename is a paste
            // followed by Enter, so this path types blind exactly as agent_send's did.
            heldNote =
              "Not retitled: the pane could not be read, so hive cannot tell whether a dialog is on screen, and " +
              "typing /rename into one answers it instead of setting the title. The row IS renamed - it is " +
              `"${newName}" now - and only the pane's own title was left alone. This is usually a tmux call that ` +
              "timed out rather than anything about the target; check it with agent_output, then call " +
              `agent_rename(name: "${newName}", new_name: "${newName}") to retitle the pane.`;
            heldTail = tail;
          } else if (holdsHumanInput(box)) {

            heldNote =
              `Not retitled: the pane's input box holds unsubmitted text, so /rename would be pasted onto the end of it and submitted as prose rather than run as a command. The row IS renamed - it is "${newName}" now - and only the pane's own title was left alone. Clear the line with agent_send(keys: ["C-a", "C-k"]) once you can attribute the text, then call agent_rename(name: "${newName}", new_name: "${newName}") to retitle the pane.`;
            heldTail = tail;
          } else if (inCopyMode === true) {
            heldNote =
              `Not retitled: the pane is in tmux copy mode, so /rename would not reach its prompt. The row IS renamed - it is "${newName}" now - and only the pane's own title was left alone. Leave copy mode (press q or Escape there), then call agent_rename(name: "${newName}", new_name: "${newName}") to retitle the pane.`;
            heldTail = tail;
          } else {

            let pasted = false;
            try {
              await sendText(
                agent.tmux_target,
                `/rename ${newName}`,
                true,
                () => {
                  pasted = true;
                },
                undefined,
                () => requireStillOwned(agent.id, identity, "agent_rename"),
              );
              retitled = true;
            } catch (err) {
              if (err instanceof PaneOwnershipLost) {
                heldNote =
                  `Not retitled: ${err.message} The row IS renamed - it is "${newName}" now.` +
                  (pasted
                    ? ` "/rename ${newName}" was pasted before the check failed and was left unsubmitted; no Enter was sent. Do not send keys to that pane until you know whose it is.`
                    : "");
              } else if (pasted) {
                heldNote =
                  `Not retitled: the rename command reached the pane but the Enter that submits it failed, so "/rename ${newName}" is sitting on screen unsubmitted. The row IS renamed - it is "${newName}" now - only the pane's own title was left alone. Do not resend /rename: agent_send(name: ${JSON.stringify(newName)}, keys: ["Enter"]) finishes this exact delivery, or agent_send(name: ${JSON.stringify(newName)}, keys: ["C-a", "C-k"]) clears it.`;
                try {
                  heldTail = capturePane(agent.tmux_target, 15);
                } catch {

                }
              }

            }
          }
        }

        if (!live) {
          heldNote = `Not retitled: its pane ownership read ${ownership}, so no pane was read or typed into. The row IS renamed - it is "${newName}" now.`;
        }

        return {
          agent_id: agent.id,
          actor_id: agent.actor_id,
          name: newName,
          previous_name: agent.name,
          retitled,
          ...(heldNote ? { note: heldNote, tail: heldTail } : {}),
        };
      }),
  );

  server.registerTool(
    "agent_update",
    {
      description:
        "Set or clear a running worker's todo link without changing any todo status or typing into its pane. Pass a non-archived todo in this project to link or relink, or null to unlink.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        name: agentNameParam,
        agent_id: agentIdParam,
        todo_id: idParam.nullable().describe("The same-project, non-archived todo to link, or null to clear the link."),
        project_id: projectIdParam,
      },
      outputSchema: {
        agent_id: idParam,
        todo_id: idParam.nullable(),
        previous_todo_id: idParam.nullable(),
      },
    },
    (args) =>
      run(async () => {
        const project = resolveProject(args.project_id);
        const agent = findAgent(project.id, args);
        if (agent.kind === LEAD_KIND) {
          throw new Error(`Agent ${agent.id} ("${agent.name}") is this project's lead session; agent_update only accepts a worker.`);
        }
        if (agent.status !== "running") {
          throw new Error(`Agent ${agent.id} ("${agent.name}") is closed and cannot be updated.`);
        }
        if (args.todo_id !== null) validateAgentTodoLink(project.id, project.name, args.todo_id);
        const changed = db
          .prepare("UPDATE agents SET todo_id = ? WHERE id = ? AND status = 'running' RETURNING todo_id")
          .get(args.todo_id, agent.id) as { todo_id: number | null } | undefined;
        if (!changed) throw new Error(`Agent ${agent.id} ("${agent.name}") is closed and cannot be updated.`);
        return { agent_id: agent.id, todo_id: changed.todo_id, previous_todo_id: agent.todo_id };
      }),
  );

  server.registerTool(
    "agent_list",
    {
      description:
        "List this project's agents with live status. Without include_closed, this is every running agent, in full. With include_closed, it is every agent (running and closed/parked), newest first, bounded by limit (default 20, max 100); when the receipt carries next_before_id, page through the rest by passing it back as before_id.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        include_closed: z.boolean().optional(),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe(
            "Max rows to return when include_closed is true, newest first. Default 20, max 100. Ignored otherwise.",
          ),
        before_id: z
          .number()
          .int()
          .positive()
          .optional()
          .describe(
            "Page cursor for include_closed: only rows with id below this value. Pass the previous receipt's next_before_id to get the next page.",
          ),
        project_id: projectIdParam,
      },
    },
    (args) =>
      run(() => {
        const project = resolveProject(args.project_id);
        const snapshot = liveTargets();

        let rows: AgentRow[];
        let total: number;
        let nextBeforeId: number | undefined;

        if (args.include_closed) {
          const limit = Math.min(args.limit ?? 20, 100);
          total = (
            db.prepare("SELECT COUNT(*) AS n FROM agents WHERE project_id = ?").get(project.id) as { n: number }
          ).n;
          let sql = "SELECT * FROM agents WHERE project_id = ?";
          const params: unknown[] = [project.id];
          if (args.before_id != null) {
            sql += " AND id < ?";
            params.push(args.before_id);
          }
          sql += " ORDER BY id DESC LIMIT ?";
          params.push(limit + 1);
          const page = db.prepare(sql).all(...params) as AgentRow[];
          const truncated = page.length > limit;
          rows = truncated ? page.slice(0, limit) : page;
          if (truncated) nextBeforeId = rows[rows.length - 1].id;
        } else {
          rows = db
            .prepare("SELECT * FROM agents WHERE project_id = ? AND status = 'running' ORDER BY id")
            .all(project.id) as AgentRow[];
          total = rows.length;
        }

        return {
          project_id: project.id,
          project_name: project.name,

          ...(snapshot === null
            ? {
                note: `${PROBE_FAILED_NOTE} These rows are what the store holds; do not conclude a worker died.`,
              }
            : {}),

          total,
          returned: rows.length,
          ...(nextBeforeId !== undefined ? { next_before_id: nextBeforeId } : {}),

          agents: rows.map((r) => {
            const summary = agentSummary(r, snapshot);
            return {
              ...summary,
              subagents: rowSubagents(r, snapshot),
              ...(summary.alive !== true ? claudeOnlyFields(r) : {}),

              ...paneField(r, summary.alive),
            };
          }),
        };
      }),
  );

  server.registerTool(
    "agent_status",
    {
      description:
        "Detailed status for one agent, addressed by name (or agent_id), including a short tail of its terminal. include_brief=true returns the exact brief this worker was given; hive keeps that copy because an appended system prompt appears in no transcript.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        name: agentNameParam,
        agent_id: agentIdParam,
        include_brief: z
          .boolean()
          .optional()
          .describe("Return the full injected brief, not just its path. Defaults to false."),
        project_id: projectIdParam,
      },
    },
    (args) =>
      run(() => {
        const project = resolveProject(args.project_id);
        const agent = findAgent(project.id, args);
        const snapshot = agent.status === "running" ? liveTargets() : null;
        const summary = agentSummary(agent, snapshot);
        const briefPath = agentBriefPath(agent.id);
        return {
          ...summary,
          subagents: rowSubagents(agent, snapshot),

          ...(summary.alive === null ? { note: unknownOwnershipNote(snapshot) } : {}),
          closed_at: agent.closed_at,
          current_command: summary.alive ? paneCurrentCommand(agent.tmux_target) : null,

          brief_path: existsSync(briefPath) ? briefPath : null,
          ...(args.include_brief ? { brief: readAgentBrief(agent.id) } : {}),
          tail: summary.alive ? capturePane(agent.tmux_target, 15) : "",
          ...(summary.alive ? inputBoxField(agent.command, agent.tmux_target) : {}),
          ...(agent.exit_tail ? { exit_tail: agent.exit_tail } : {}),

          ...claudeOnlyFields(agent),
          ...contextTokensField(agent, "context_fill" in summary ? summary.context_fill : null),
        };
      }),
  );

  server.registerTool(
    "agent_send",
    {
      description:
        "Type into an agent's terminal, addressed by name (or agent_id). text of any shape is prefixed with the sender tag, delivered as one bracketed paste and submitted with Enter unless submit=false. A submitted text send to a target on its current usage limit is stored and held in its message row until release; its receipt says pending, so do not resend it. keys and submit=false remain manual recovery paths. ONE EXCEPTION: text over 300 characters sent to a LEAD by anyone who is not that lead is stored and delivered as a one-line pointer instead, because a lead's pane is a human's own window; the receipt says so and names agent_message_get for the full text. Worker-bound text is never shortened at any length. With quiet_messaging on, a worker's submitted text to a Claude lead is stored with a message id and posted over the lead's messaging socket instead of typed (the same pointer when over 300 characters): the receipt says pending until the lead's prompt confirms it, hive types it into the pane once if no confirmation comes, and the socket post skips the pane checks below; do not resend a pending send. Alternatively pass keys (tmux key names like Escape, C-c, Enter). wait_ms (250-10000) returns the terminal tail after sending. A claude worker is already briefed by agent_spawn. A worker whose screen hive cannot classify is REFUSED on the text path entirely (its brief is at the spawn receipt's brief_path); keys still reaches it. A pane in tmux copy mode is REFUSED too, and retriably: tmux clears its bracketed-paste flag there, so the paste would lose its markers and the Enter would be eaten - leave copy mode (or agent_send(keys: [\"-X\", \"cancel\"]) to cancel it deliberately) and send again.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        name: agentNameParam,
        agent_id: agentIdParam,
        text: z.string().optional(),
        keys: z.array(z.string()).optional().describe("tmux key names, e.g. [\"Escape\"] or [\"C-c\"]."),
        submit: z.boolean().optional().describe("Append Enter after text. Defaults to true."),

        wait_ms: z.number().int().min(250).max(10000).optional(),
        project_id: projectIdParam,
      },
    },
    (args) =>
      run(async () => {
        const project = resolveProject(args.project_id);
        const agent = resolveQueenLeadTarget("agent_send", project.id, args.agent_id ?? args.name, () =>
          findAgent(project.id, args),
        );
        requireLive(agent);
        const target = agent.tmux_target;
        const identity = paneIdentity(agent);
        const auditIdentity = captureQueenWriteIdentity(project.id);
        let outgoing = args.text ?? ""; const tag = senderTag(project.id, currentActor());
        let shortened: { message_id: number; note: string; marker: string } | null = null;
        let boxBefore: InputBoxBefore | null = null;
        const withShortened = <T extends Record<string, unknown> & { note?: string }>(receipt: T) =>
          shortened === null
            ? receipt
            : {
                ...receipt,
                shortened: true,
                message_id: shortened.message_id,
                note: receipt.note == null ? shortened.note : `${receipt.note} ${shortened.note}`,
              };

        if (args.keys && args.keys.length > 0 && args.text != null) {
          throw new Error("Pass text or keys, not both.");
        } else if (args.keys && args.keys.length > 0) {
          if (agent.kind === LEAD_KIND && !isRunningLeadActor(currentActor())) {
            throw new Error(
              `Agent ${agent.id} ("${agent.name}") is this project's lead session, the one actor with no ` +
                "supervisor above it. agent_send refuses to send raw keys to a lead from a non-lead caller " +
                "(text still works); unstick or restart it from its own terminal instead.",
            );
          }
          if (args.keys.length === 2 && args.keys[0] === "-X" && args.keys[1] === "cancel") {
            cancelCopyMode(target);
          } else {
            sendKeys(target, args.keys);
          }
        } else if (args.text != null) {

          const badChar = findUnsafeControlChar(args.text, TEXT_ALLOWED_CONTROL_CHARS);
          if (badChar) {
            throw new Error(
              `text cannot contain ${badChar.label} at offset ${badChar.index}: it is typed literally into ` +
                "the pane, and a raw control byte reaches tmux as a keystroke instead of as text, silently " +
                "turning a text call into a keys call. Tab and newline are the only control characters " +
                'allowed. To send an actual keystroke on purpose, use keys instead (e.g. keys: ["C-c"]).',
            );
          }
          const messageOptions = {
            projectId: project.id,
            fromActor: currentActor(),
            target: agent,
            text: args.text,
            submit: args.submit !== false,
          };
          const quiet = await sendUsageHeldMessage(messageOptions) ?? await sendQuietLeadMessage(messageOptions);
          if (quiet !== null) {
            if (quiet.sent) {
              confirmQueenWrite("agent_send", project.id, args, { sent: true, agent_id: agent.id }, auditIdentity);
            }
            if (args.wait_ms == null) return quiet;
            await sleep(args.wait_ms);
            try {
              requireStillOwned(agent.id, identity, "agent_send");
              return { ...quiet, tail: capturePane(target, 15) };
            } catch {
              return {
                ...quiet,
                tail_note: "The terminal tail could not be read after the wait (the pane may have died or changed owner).",
              };
            }
          }
          if (!screenClassifiable(agent.command)) {
            return {
              agent_id: agent.id,
              name: agent.name,
              sent: false,
              note:
                `Text was NOT sent: this pane runs ${JSON.stringify(commandHead(agent.command))}, and hive can ` +
                "only classify a claude screen. Both guards that make typing safe read that chrome, so on this " +
                "pane neither can answer: a dialog would not be seen (the Enter after the paste would answer " +
                "it), and unsubmitted text in the box would not be seen (the paste would land on the end of it " +
                "and Enter would submit both - on a shell, execute both). A predicate that cannot answer is not " +
                "a predicate that answered \"safe\". " +
                'Drive this pane deliberately instead: agent_send(name: ' +
                `${JSON.stringify(agent.name)}, keys: [...]) is unguarded for exactly this reason, and reaches ` +
                "an arbitrary TUI a text turn cannot. Read it first with agent_output.",
              tail: capturePaneQuietly(agent.tmux_target),
            };
          }

          if (paneInCopyMode(target) === true) {
            return {
              agent_id: agent.id,
              name: agent.name,
              sent: false,
              note:
                "The pane is in tmux copy mode, so text was NOT sent: tmux clears a pane's bracketed-paste " +
                "flag there, so the paste would arrive with no markers - anything past one 1022-byte write " +
                "loses its head - and the Enter after it is eaten by the mode rather than submitting. Both " +
                "failures are silent: tmux reports success for each call. Someone is reading or scrolling " +
                "this pane. Leave copy mode (press q or Escape there, or " +
                `agent_send(name: ${JSON.stringify(agent.name)}, keys: ["-X", "cancel"]) to cancel it ` +
                "deliberately), then retry - this refusal is retriable and nothing was lost.",
              tail: capturePaneQuietly(agent.tmux_target),
            };
          }

          const sendClassifier = harnessFor(agent.command).paneClassifier!;
          const submitting = args.submit !== false;
          const { awaitingChoice, tail } = sendClassifier.choiceCheck(target);
          const statusBlocks = programStatusBlocks(target, rowSnapshot(agent));
          // Unreadable refuses only when an Enter follows: with submit=false there is no keypress
          // for a dialog to eat, the same reasoning that exempts submit=false from the box check.
          if (awaitingChoice === true || statusBlocks || (submitting && awaitingChoice === null)) {
            return {
              agent_id: agent.id,
              name: agent.name,
              sent: false,
              note:
                awaitingChoice === true || statusBlocks
                  ? "The pane is waiting on a choice (e.g. a permission or trust prompt), so text was NOT sent: typing here would answer the prompt instead of reaching the worker. Use keys to answer or dismiss it deliberately (e.g. [\"Escape\"], or the option's number plus Enter), then retry."
                  : "The pane could not be read, so text was NOT sent: hive cannot tell whether a dialog is on " +
                    "screen, and typing into one answers it instead of reaching the worker. This is usually a " +
                    "tmux call that timed out (the server may be wedged or heavily loaded) rather than anything " +
                    "about the target. Retry; if it persists, check the pane with agent_output and run hive doctor.",
              tail,
            };
          }

          if (submitting) {
            const snapshot = readInputBox(sendClassifier, target);
            const box = snapshot?.box ?? null;
            boxBefore = inputBoxBefore(snapshot);
            if (holdsHumanInput(box)) {
              return {
                agent_id: agent.id,
                name: agent.name,
                sent: false,

                note:
                  "The pane's input box holds unsubmitted text, so text was NOT sent: it would be pasted onto the end of that text and Enter would submit both as one message. Someone is mid-sentence at this terminal, or an earlier agent_send used submit=false and has not been submitted yet. " +
                  (agent.kind === LEAD_KIND && !isRunningLeadActor(currentActor())
                    ? "That target is a LEAD session, so agent_send's keys path is refused against it from a non-lead caller: you cannot clear or submit that line yourself. A human at that terminal, or another lead, has to. Leave it and try again later."
                    : "Read the pane with agent_output first. If the text is your own composition, submit it with agent_send(keys: [\"Enter\"]). If it is a human's, leave it alone, or clear the line with agent_send(keys: [\"C-a\", \"C-k\"]) once you can attribute it, then retry."),
                tail,
                input_box: box,
              };
            }
          }

          const newlyHeld = await sendUsageHeldMessage({
            projectId: project.id,
            fromActor: currentActor(),
            target: agent,
            text: args.text,
            submit: submitting,
          });
          if (newlyHeld !== null) return newlyHeld;

          if (
            agent.kind === LEAD_KIND &&
            !isRunningLeadActor(currentActor()) &&
            args.text.length > LEAD_MESSAGE_THRESHOLD
          ) {
            // Stored BEFORE the paste, deliberately: storing after a successful paste lets a pointer
            // reach the pane naming a row that does not exist yet, which is worse than the orphan row a
            // failed paste leaves behind.
            const { id } = storeLeadMessage(project.id, currentActor(), agent.id, args.text);
            const pointer = `${renderLeadPointer(id, args.text, tag)}${submitting ? storedWorkerContextSuffix(id) : ""}`;
            shortened = {
              message_id: id,
              note: shortenedSendNote(id, pointer.length),
              marker: tag + leadPointerMarker(id, args.text),
            };
            outgoing = pointer;
          }

          if (shortened === null) outgoing = tag + args.text;

          let pasted = false;
          let buffered = false;
          try {
            await sendText(
              target,
              outgoing,
              submitting,
              () => {
                pasted = true;
              },
              () => {
                buffered = true;
              },
              () => {
                requireStillOwned(agent.id, identity, "agent_send");
                if (submitting) {
                  observeUsageLimit(agent.id, Date.now());
                  const gate = usageLimitGate(agent.id, Date.now());
                  if (gate.held) throw new UsageLimitActive(`the target harness is stopped by a usage limit until ${gate.until}`);
                }
              },
            );
          } catch (err) {
            if (err instanceof UsageLimitActive && !pasted) {
              const held = await sendUsageHeldMessage({
                projectId: project.id,
                fromActor: currentActor(),
                target: agent,
                text: args.text,
                submit: submitting,
              });
              if (held !== null) return held;
            }
            if (err instanceof UsageLimitActive && pasted) {
              throw new Error(
                `[agent_send:usage-limit-after-paste] ${err.message}. The text was pasted but no Enter was sent; ` +
                  "read the pane before deciding whether to submit or clear it.",
                { cause: err },
              );
            }
            const shortenedClause =
              shortened === null ? "" : shortenedSendFailureClause(shortened.marker, shortened.message_id);
            if (err instanceof PaneOwnershipLost) {
              if (!pasted) throw err;
              throw new Error(
                `[agent_send:paste-landed-enter-withheld] agent_send pasted into ${agent.name}'s pane, then withheld the Enter: ${err.message} The text is on that screen unsubmitted. Do NOT resend it and do NOT press Enter there: the pane may no longer be this worker's. Read it with agent_status first.${shortenedClause}`,
                { cause: err },
              );
            }
            if (!pasted) {

              if (buffered && err instanceof TmuxTimeoutError) {
                throw new Error(
                  `[agent_send:paste-timeout-ambiguous] agent_send's paste call to ${agent.name}'s pane timed out. A timed-out tmux call does not prove nothing happened - the server can finish a command after the client gives up waiting on it - so the text MAY already be on that screen, unsubmitted. Do not resend blindly: read the pane first with agent_output(name: ${JSON.stringify(agent.name)}), and only send again if the text genuinely is not there.${shortenedClause}`,
                  { cause: err },
                );
              }
              throw err;
            }

            const canFinishItself = !(agent.kind === LEAD_KIND && !isRunningLeadActor(currentActor()));
            throw new Error(
              `[agent_send:paste-landed-enter-failed] agent_send's Enter failed after the paste to ${agent.name}'s pane already succeeded: that text was on the target's screen, unsubmitted, the moment the paste returned - it was pasted, not lost, though a concurrent send could have changed the screen since. Do NOT resend it: retrying pastes a second copy onto the end of the first, and the Enter that follows submits both as one message (on a non-claude pane, that merged line EXECUTES). ` +
                (canFinishItself
                  ? `Finish this exact delivery instead: agent_send(name: ${JSON.stringify(agent.name)}, keys: ["Enter"]).`
                  : `That target is a LEAD session, so agent_send's keys path is refused against it from a non-lead caller: you cannot finish this yourself. A human at that terminal, or another lead, has to press Enter there. Leave it and try again later.${shortened === null ? "" : " Pressing Enter there is the INTENDED finish, not a stray paste: that stranded line is hive's own pointer, and submitting it is exactly what this send was supposed to do."}`) +
                shortenedClause,
              { cause: err },
            );
          }
          confirmQueenWrite("agent_send", project.id, args, { sent: true, agent_id: agent.id }, auditIdentity);
        } else {
          throw new Error("Pass text or keys.");
        }

        if (args.wait_ms != null) {
          await sleep(args.wait_ms);

          let tailField: { tail: string } | { note: string };
          try {
            requireStillOwned(agent.id, identity, "agent_send");
            tailField = { tail: capturePane(target, 15) };
          } catch {
            tailField = {
              note: "Sent, but the terminal tail could not be read afterward (the pane may have died during the wait). Check agent_status or agent_output to confirm the worker is still there.",
            };
          }
          return withShortened({
            agent_id: agent.id,
            name: agent.name,
            sent: true,
            ...tailField,

            ...inputBoxField(agent.command, target),
            ...(boxBefore === null ? {} : { input_box_before: boxBefore }),
          });
        }

        return withShortened({ agent_id: agent.id, name: agent.name, sent: true });
      }),
  );

  server.registerTool(
    "agent_message_get",
    {
      description:
        "Read one agent-to-lead message in full, by the id in a \"[hive:worker NAME] [message #N ...]\" pointer line. hive stores a message here when it shortens one (text over 300 characters sent to a lead by someone who is not that lead) and, with quiet_messaging on, for every submitted worker send to a Claude lead, whose result then also carries its delivery state (delivery_status, delivery_method, socket_attempt_at, confirmed_at, fallback_claimed_at, typed_at, delivery_note and the accepted target). Every other send is typed with its sender tag and stores nothing, so there is no id to read. Messages are pruned after 7 days, and a lookup for a pruned id says so rather than reporting it missing.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        message_id: idParam,
        project_id: projectIdParam,
      },
    },
    (args) =>
      run(() => {
        const project = resolveProject(args.project_id);
        const row = readLeadMessage(project.id, args.message_id);
        if (row === undefined) {
          throw new Error(missMessage(args.message_id, classifyMiss(args.message_id)));
        }
        return {
          message_id: row.id,
          from: row.from_name,
          from_actor: row.from_actor,
          to_agent_id: row.to_agent_id,
          chars: row.text.length,
          created_at: row.created_at,
          text: row.text,
          ...(row.delivery_status === null
            ? {}
            : Object.fromEntries(DELIVERY_FIELDS.map((field) => [field, row[field]]))),
        };
      }),
  );

  server.registerTool(
    "agent_output",
    {
      description:
        "Read the rendered terminal of an agent (default 50 lines, max 200), addressed by name or agent_id. Read REAL output before declaring a worker done.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        name: agentNameParam,
        agent_id: agentIdParam,

        lines: z.number().int().min(1).max(200).optional(),
        project_id: projectIdParam,
      },
    },
    (args) =>
      run(() => {
        const project = resolveProject(args.project_id);
        const agent = findAgent(project.id, args);
        const lines = Math.min(args.lines ?? 50, 200);
        const snapshot = agent.status === "running" ? liveTargets() : null;
        const alive = summaryLiveness(agent, snapshot);
        return {
          agent_id: agent.id,
          name: agent.name,
          alive,
          output: alive ? capturePane(agent.tmux_target, lines) : "",
          ...(alive ? inputBoxField(agent.command, agent.tmux_target) : {}),
          ...(alive === true
            ? {}
            : {
                note:
                  alive === null
                    ? unknownOwnershipNote(snapshot)
                    : "No live tmux window this row owns; output is not retained after exit.",
              }),
          ...(alive !== true && agent.exit_tail ? { exit_tail: agent.exit_tail } : {}),
        };
      }),
  );

  server.registerTool(
    "agent_close",
    {
      description:
        "Kill an agent's tmux window and mark it closed, addressed by name (or agent_id). A process-stopping close releases the worker's leases; row_only=true leaves its leases in place because it does not stop the pane. Capture handoffs (todo comments, pads) BEFORE closing; terminal output is not retained. Closing yourself requires confirm_self=true. Refuses a lead target whose pane is live; retires one whose pane is confirmed dead. A worker may never close a lead, live or dead. row_only=true retires a stale row with no kill, stop or typing: for a human or peer lead only, and refused for any row that provably owns a live pane or when tmux could not be probed.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        name: agentNameParam,
        agent_id: agentIdParam,
        confirm_self: z.boolean().optional(),
        row_only: z
          .boolean()
          .optional()
          .describe(
            "Mark the row closed with no kill, stop or typing, for a row whose pane is gone, reissued or unverifiable. Human or peer lead only. Defaults to false.",
          ),
        project_id: projectIdParam,
      },
      outputSchema: {
        agent_id: idParam,
        name: z.string(),
        closed: z.boolean(),
        row_only: z.boolean().optional(),
        park_released: z.boolean().optional(),
        parked: z.boolean().optional(),
        released_leases: z.array(z.string()).optional(),
        note: z.string().optional(),
      },
    },
    (args) =>
      run(() => {
        const project = resolveProject(args.project_id);
        const agent = findAgent(project.id, args);

        if (args.row_only === true) return closeRowOnly(agent, args.confirm_self === true);

        if (agent.kind === LEAD_KIND && currentActor().startsWith("agent:")) {
          throw new Error(
            `Agent ${agent.id} ("${agent.name}") is this project's lead session. Retiring a lead - live, ` +
              "confirmed dead, or unprobed - is reserved for a human at a terminal or a peer lead; a " +
              "worker this project spawned may not close it.",
          );
        }

        if (agent.status === "closed" && agent.parked_at) {

          const released = db.transaction(() => {
            if (!releaseParkRow(agent.id)) return false;
            markGoneReported(agent.id, project.id);
            return true;
          })();
          if (!released) {
            throw new Error(
              `Agent ${agent.id} ("${agent.name}")'s row changed since this call probed it - most likely a ` +
                "concurrent agent_resume. Nothing was released and nothing was closed. Re-read it with " +
                "agent_status and try again.",
            );
          }

          removeReadOnlyTmpDirForAgent(agent.id);

          // Best-effort: a failed reap must not fail the close it rides on. The janitor's own
          // backstop sweep retries it (codex_home stays set until reapCodexHome actually succeeds).
          if (agent.codex_home) {
            try {
              reapCodexHomeForClosedAgent(agent.id, agent.codex_home);
            } catch {

            }
          }

          return { agent_id: agent.id, name: agent.name, closed: true, park_released: true };
        }

        if (agent.status === "closed" && agent.kind === "agent" && agent.recovery_state === "pending") {
          if (!markWorkerRetirementIntent(agent.id, paneIdentity(agent))) {
            throw new Error(`Agent ${agent.id} changed before its recovery was abandoned. Nothing was changed.`);
          }
          removeReadOnlyTmpDirForAgent(agent.id);
          let releasedHome: boolean | null = null;
          if (agent.codex_home) {
            try {
              releasedHome = reapCodexHomeForClosedAgent(agent.id, agent.codex_home);
            } catch {

            }
          }
          return {
            agent_id: agent.id,
            name: agent.name,
            closed: true,
            note: pendingRecoveryAbandonmentNote(agent.id, agent.codex_home, releasedHome),
          };
        }

        const ownership: RowOwnership = agent.status === "running" ? observeOwnership(agent) : "gone";
        if (ownership === "unknown") {
          throw new Error(
            `Agent ${agent.id} ("${agent.name}"): pane ownership reads unknown, so agent_close neither stops nor ` +
              "retires it. " +
              UNVERIFIED_OWNERSHIP_NOTE,
          );
        }
        let live = ownership === "live";

        if (agent.kind === LEAD_KIND && live) {
          throw new Error(
            `Agent ${agent.id} ("${agent.name}") is this project's lead session, the one actor with no ` +
              "supervisor above it, and its pane is still live. agent_close refuses to end a running " +
              "lead's session; restart it from its own terminal instead.",
          );
        }
        if (agent.actor_id === currentActor() && args.confirm_self !== true) {
          throw new Error(
            "This would close your own session. Pass confirm_self=true only if the user explicitly asked you to close yourself.",
          );
        }
        // A hive.yml process gets the graceful leg and the stopping marker, exactly as `hive stop`
        // does: kill-pane alone is SIGHUP, and a kill without the marker can be reported as a crash.
        const commandRow = agent.kind === COMMAND_KIND ? runningCommandRow(project.id, agent.name) : undefined;
        if (commandRow && live) {
          const stopped = stopProcess(commandRow, STOP_REASONS.byHand);
          const after = getAgentRow(project.id, agent.id, "Call agent_list(include_closed: true).");
          return {
            agent_id: agent.id,
            name: agent.name,
            closed: after.status !== "running",
            stop_leg: stopped.leg,
            note: stopLine(stopped),
          };
        }
        if (live) live = stillOwnsPane(agent, "agent_close");
        if (agent.kind === "agent" && !markWorkerRetirementIntent(agent.id, paneIdentity(agent))) {
          throw new Error(`Agent ${agent.id} changed before its close intent was recorded. Nothing was changed.`);
        }
        const closed = (() => {
          if (live && agent.kind === "agent") markWorkerStopping(agent, currentActor());
          try {
            if (live) killAgentPane(agent.tmux_target);
            return closeWithWatchCursors(agent);
          } finally {
            if (live && agent.kind === "agent") clearStoppingMarker(agent.project_id, agent.id);
          }
        })();
        if (!closed.closed) {

          const after = getAgentRow(project.id, agent.id, "Call agent_list(include_closed: true).");
          const report = classifyLostCas(after);
          if (report.outcome === "retired") {

            const probedTmux = agent.status === "running";
            return {
              agent_id: agent.id,
              name: agent.name,
              closed: true,
              ...(report.parked ? { parked: true } : {}),
              note: report.parked
                ? `Already retired as a park by a concurrent agent_park before this call's own close landed` +
                  (live ? " (this call's kill-pane already took the pane down)." : ".")
                : live
                  ? "Already closed by someone else before this call's own close landed - most likely the " +
                    "janitor (or a peer closer), reaping the pane this call's own kill left dead. End state is " +
                    "the same as a successful close."
                  : probedTmux
                    ? "Already closed by someone else before this call's own close landed. This call's own " +
                      "probe already found the pane dead, so nothing was left running either way. End state is " +
                      "the same as a successful close."
                    : "Already closed by someone else before this call ever probed it, so this call never " +
                      "checked the pane - it may still be running. Re-read it with agent_status if that matters.",
            };
          }
          throw revivedError(
            agent,
            live,
            "a concurrent `hive lead` restart or agent_resume recording a fresh pane on it",
            "Nothing further was closed. Re-read it with agent_status and decide what you want.",
          );
        }
        // Best-effort, same as the park-release branch above: a failed reap must not fail the close,
        // and the janitor's backstop sweep retries it.
        if (agent.codex_home) {
          try {
            reapCodexHomeForClosedAgent(agent.id, agent.codex_home);
          } catch {

          }
        }

        return {
          agent_id: agent.id,
          name: agent.name,
          closed: true,
          ...(closed.released_leases.length > 0 ? { released_leases: closed.released_leases } : {}),
          ...(agent.status === "running" && !live
            ? {
                note: `Closed with no kill: its pane ownership read ${ownership === "live" ? "changed" : ownership}, so that pane was left alone.`,
              }
            : {}),
        };
      }),
  );
}

type InputBoxBefore = {
  state: InputBoxState["state"] | "not_found" | "unreadable";
  text?: string;
  rows?: string[];
  prompt_sgr?: string;
};

function inputBoxBefore(snapshot: InputBoxSnapshot | null): InputBoxBefore {
  if (snapshot === null) return { state: "unreadable" };
  const { box, rows, promptSgr } = snapshot;
  const sgr = promptSgr ? { prompt_sgr: promptSgr } : {};
  const withRows = rows === undefined ? {} : { rows };
  if (box === null) return { state: "not_found", ...withRows, ...sgr };
  if (box.state === "ghost") return { state: "ghost", ...sgr };
  return { state: box.state, text: box.text, ...withRows, ...sgr };
}

function readInputBox(classifier: PaneClassifier, target: string): InputBoxSnapshot | null {
  if (classifier.inputBoxSnapshot) return classifier.inputBoxSnapshot(target);
  const box = classifier.inputBoxState(target);
  return box === null ? null : { box };
}

function leadSummaryLiveness(row: AgentRow, snapshot?: AliveSnapshot | null): { alive: Liveness; dormant: { ended_at: string } | null } {
  const ownership = row.status === "running" ? rowOwnership(row, snapshot) : null;
  const alive = ownership === null ? false : ownershipLiveness(ownership);
  return { alive, dormant: ownership === null ? null : leadSessionEnded(row, ownership) };
}
