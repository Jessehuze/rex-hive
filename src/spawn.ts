import { existsSync } from "node:fs";
import { codexHomeDir, preservedRolloutPath, reapCodexHome } from "./codexHome.js";
import { getProject } from "./context.js";
import { LEAD_ACTOR_PREFIX, LEAD_KIND, LEAD_NAME, isLeadActorId, isReservedAgentName, mintLeadActorId } from "./agentKinds.js";
import { gitOut } from "./git.js";
import { dataDir, db } from "./db.js";
import { cancelWorkerLeaseWaits, releaseWorkerLeases } from "./leaseStore.js";
import { loadProjectYml } from "./projectYml.js";
import { WORKER_RECOVERY_RETENTION_SECONDS } from "./workerRecovery.js";
import { removeReadOnlyTmpDir } from "./hooks.js";
import { normalizeWritablePaths } from "./writablePaths.js";
import {
  DEFAULT_LAYOUT,
  isPaneTarget,
  PROCESSES_LAYOUT,
  processesPaneTitle,
  processesWindowName,
  retainOnExitArgs,
  sessionName,
  paneEnvPath,
  windowTitle,
  type AliveSnapshot,
  type RowOwnership, type WindowLayout,
  type RowPaneIdentity,
} from "./tmux.js"; import {
  applyLayout, callerTmuxSocket, isRexSocket, isRexTarget, rexServerOf, terminalOfRow,
  claimInitialWindow, createWindow,
  ensureSession, crossServerRefusal,
  findProcessesWindow, findProjectWindow,
  killPane,
  killWindow,
  paneWindow, paneWindowStamps,
  renameWindow,
  setPaneTitle,
  makeProcessesWindow,
  splitPane,
  untrustedTmuxServer,
  windowLayout,
  windowOwner,
  paneProcessExited,
  rowLive,
  setRemainOnExit,
  waitForPaneEstablished,
  rowOwnership,
} from "./terminal.js";
import { commandArgv, envFromFlags, rexClose, rexCreatePane, rexForgetShownAs, rexRefuseQuickExit, rexRememberShownAs, rexRelabel } from "./terminal/rex.js"; import { rexCloseRetiled, rexRetileAfterPlace } from "./rexRetile.js";

export function withWindowClaim<T>(claim: () => T): T {
  if (db.inTransaction) {
    throw new Error(
      "withWindowClaim was called from inside an already-open transaction. better-sqlite3 nests a " +
        "transaction inside another one as a no-op SAVEPOINT rather than throwing, so this call would " +
        "take no writer slot of its own and the machine-wide window-claim exclusion would silently " +
        "disappear - no error, no failing test, just the read-then-create race back. Move the outer " +
        "transaction so it does not wrap this call, or move the work it does inside this claim instead: " +
        "withWindowClaim must be the outermost transaction on its call stack.",
    );
  }
  return db.transaction(claim).immediate();
}

export function storedLaunchOptions(value: string | null): { args: string[]; readOnly: boolean; writablePaths?: string[] } {
  if (value == null) return { args: [], readOnly: false };
  const stored = JSON.parse(value);
  if (Array.isArray(stored)) return { args: stored, readOnly: false };
  if (stored?.read_only === true && Array.isArray(stored.args)) {
    if (Object.hasOwn(stored, "writable_paths") &&
      (!Array.isArray(stored.writable_paths) || stored.writable_paths.length === 0 || stored.writable_paths.some((path: unknown) => typeof path !== "string"))) {
      throw new Error("Invalid stored worker launch options");
    }
    return {
      args: stored.args,
      readOnly: true,
      ...(Object.hasOwn(stored, "writable_paths") ? { writablePaths: stored.writable_paths } : {}),
    };
  }
  throw new Error("Invalid stored worker launch options");
}

export interface LaunchSpec {
  projectId: number;
  projectName: string;
  projectPath: string;
  name: string;
  kind: "agent" | "command";

  commandString: string | ((ids: { agentId: number; actorId: string }) => string);
  cwd: string;
  env: Record<string, string>;

  // "processes" is reachable only from a hive.yml `visible: false` command (startYmlCommand);
  // agent_spawn's own enum stays "split" | "window", so no worker or lead can be placed this way.
  placement: "split" | "window" | "processes";

  layout?: WindowLayout;
  parentActor: string;

  sessionId?: string;

  model?: string;
  extraArgs?: string[];
  readOnly?: boolean;
  writablePaths?: string[];

  todoId?: number;

  forkedFromAgentId?: number;
  forkedFromSessionId?: string;

  // The codexHome.ts key, if this worker needs a per-worker CODEX_HOME (harness.needsHome). Written
  // into the SAME INSERT that creates the row, before ensureCodexHome's mkdirSync ever runs - see
  // reapCodexHomeForClosedAgent below for why that ordering is load-bearing for reaping.
  codexHome?: string;

  // Chained atomically into the pane's own creation call (never a follow-up), so a command that
  // exits during the caller's own readiness wait leaves its final screen readable instead of being
  // torn down with the rest of the window. The caller owns turning it back off (or capturing and
  // killing) once that wait resolves; see agents.ts's agent_spawn handler.
  retainOnExit?: boolean;
}

export function splitTargetWindow(session: string, projectId: number, parentActor: string): string | null {

  const parent = db
    .prepare("SELECT tmux_target, tmux_socket FROM agents WHERE actor_id = ? AND status = 'running' ORDER BY id DESC LIMIT 1")
    .get(parentActor) as { tmux_target: string; tmux_socket: string } | undefined;
  if (parent && rowLive(parent.tmux_socket, parent.tmux_target) === true) {
    const window = paneWindow(parent.tmux_target);

    if (window) return `${session}:${window.split(":")[1]}`;
  }
  return findProjectWindow(session, projectId) ?? null;
}

export function buildEnvFlags(env: Record<string, string>): string[] {
  return Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
}

export function agentIdentityEnv(actorId: string, name: string, projectPath: string): Record<string, string> {
  return {
    HIVE_AGENT_ID: actorId,
    HIVE_AGENT_NAME: name,
    HIVE_PROJECT_LOCK: "1",
    HIVE_PROJECT_PATH: projectPath,
    HIVE_DATA_DIR: dataDir,

    HIVE_LEAD: "",
  };
}

function recordPane(agentId: number, target: string, socket: string, pid: string): boolean {
  return (
    db
      .prepare(
        "UPDATE agents SET tmux_target = ?, tmux_socket = ?, pane_pid = ? WHERE id = ? AND status = 'running'",
      )
      .run(target, socket, pid, agentId).changes > 0
  );
}

// The creation pid proves the pane existed, not that its process still runs. A retained pane is
// left to the caller's readiness wait, which reports the exit with its tail.
function refuseIfExitedImmediately(target: string, retained: boolean, socket?: string): void {
  if (isRexTarget(target)) return retained ? undefined : rexRefuseQuickExit(target, rexServerFrom(socket));
  if (retained || paneProcessExited(target) !== true) return;
  discardOrphanedPane(target);
  throw new Error(
    `The command exited immediately, so its pane ${target} was discarded rather than recorded as running. ` +
      "Check the command and its arguments, then retry.",
  );
}

export function createdPidOrDiscard(target: string, pid: string, socket?: string): string {
  if (/^\d+$/.test(pid)) return pid;
  discardOrphanedPane(target, socket);
  if (isRexTarget(target)) {
    throw new Error(
      `Rex did not report a process id for the new block ${target} when it created it, so it was closed rather ` +
        "than recorded: a row with no pid can never be verified as owning its block. Retry.",
    );
  }
  throw new Error(
    `tmux did not report a process id for the new pane ${target} when it created it, so it was discarded rather ` +
      "than recorded: a row with no pane pid can never be verified as owning its pane. Retry.",
  );
}

// Two callers, one meaning: whatever is left in the window re-tiles to the layout it was arranged
// with. agent_close kills a worker's pane through this; stopProcess (src/processes.ts) is the only
// thing that kills a command's, and its graceful leg loses the pane without a kill at all - which is
// why the re-tile is reachable on its own.
export function relayoutAfterPaneLeft(window: string | null): void {
  if (!window) return;
  const ownerId = windowOwner(window);
  const ownerProject = ownerId != null ? getProject(ownerId) : undefined;
  applyLayout(
    window,
    windowLayout(window) ?? (ownerProject ? loadProjectYml(ownerProject.path).config?.layout : undefined) ?? DEFAULT_LAYOUT,
  );
}

export function killAgentPane(target: string): void {
  const pane = isPaneTarget(target);
  if (isRexTarget(target)) return rexCloseRetiled(target, () => killAgentPaneWithoutRelayout(target));
  const window = pane ? paneWindow(target) : null;
  killAgentPaneWithoutRelayout(target);
  relayoutAfterPaneLeft(window);
}

export function killAgentPaneWithoutRelayout(target: string): void {
  if (isPaneTarget(target)) killPane(target); else killWindow(target);
}

const rexServerFrom = (socket?: string): string | undefined => (socket && isRexSocket(socket) ? rexServerOf(socket) : undefined);

export function discardOrphanedPane(target: string, socket?: string): void {
  if (isRexTarget(target) && rexServerFrom(socket)) {
    try {
      rexClose(target, rexServerFrom(socket));
    } catch {}
    return;
  }
  try {
    waitForPaneEstablished(target);
    killPane(target);
  } catch {

  }
}

const paneRacedRetirement = (agentId: number) =>
  new Error(
    `Agent ${agentId}'s row was retired (closed or parked) while its pane was being created, so the pane was ` +
      "discarded rather than recorded against a row that is no longer running. Nothing is left running for it. " +
      "Re-read the row with agent_status and resume or spawn again if that was not what you intended.",
  );

export function asNameClash(e: unknown, name: string): unknown {
  const err = e as { code?: string; message?: string };
  const message = err.message ?? "";
  if (
    err.code === "SQLITE_CONSTRAINT_UNIQUE" &&
    (message.includes("agents.name") || message.includes("idx_agents_running_name"))
  ) {

    if (name === LEAD_NAME) {
      return new Error(
        "Another `hive lead` won the race to start this project's lead session. Re-run `hive lead`; " +
          "it will find and reuse the row that invocation just created.",
      );
    }
    return new Error(`A running agent named "${name}" already exists. Pick another name.`);
  }
  return e;
}

export { LEAD_ACTOR_PREFIX, LEAD_KIND, LEAD_NAME, isLeadActorId, isReservedAgentName, mintLeadActorId } from "./agentKinds.js";

export const isRunningLeadActor = (actorId: string): boolean =>
  !!db.prepare("SELECT 1 FROM agents WHERE actor_id = ? AND kind = ? AND status = 'running'").get(actorId, LEAD_KIND);

export function upsertActor(actorId: string, name: string, kind: string): void {
  db.prepare(
    `INSERT INTO actors (id, name, kind) VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, last_seen_at = datetime('now')`,
  ).run(actorId, name, kind);
}

export function rexLeadFor(projectId: number, parentActor: string): { tmux_target: string; tmux_socket: string } | null {
  const row = (db
    .prepare("SELECT tmux_target, tmux_socket FROM agents WHERE actor_id = ? AND status = 'running' ORDER BY id DESC LIMIT 1")
    .get(parentActor) ??
    db
      .prepare("SELECT tmux_target, tmux_socket FROM agents WHERE project_id = ? AND kind = ? AND status = 'running' ORDER BY id DESC LIMIT 1")
      .get(projectId, LEAD_KIND)) as { tmux_target: string; tmux_socket: string } | undefined;
  return row && terminalOfRow(row) === "rex" ? row : null;
}

type PlacedPane = {
  target: string; pid: string; landedInProjectId: number | null; layoutApplied: boolean; inProcessesWindow: boolean; socket?: string;
  hidden?: HiddenOutcome;
};

export type HiddenOutcome = "rex" | "tmux" | null;

const workersHidden = (projectPath: string): boolean => loadProjectYml(projectPath).config?.workers === "hidden";

function placeRexPane(
  spec: Pick<LaunchSpec, "projectId" | "projectName" | "name" | "cwd" | "placement" | "layout" | "retainOnExit"> & { hidden?: boolean; agentId?: number },
  lead: { tmux_target: string },
  envFlags: string[],
  commandString: string,
): PlacedPane {
  const hidden = spec.placement === "processes" || spec.hidden === true;
  const placed = withWindowClaim(() => rexCreatePane({
    projectId: spec.projectId,
    projectName: spec.projectName,
    label: `${spec.projectName}/${spec.name}`,
    cwd: spec.cwd,
    env: envFromFlags(envFlags),
    argv: commandArgv(commandString),
    placement: hidden ? "hidden" : spec.placement as "split" | "window",
    beside: lead.tmux_target,
    retainOnExit: spec.retainOnExit ?? false, agentId: spec.agentId,
  }));
  if (hidden && spec.placement !== "processes") rexRememberShownAs(spec.projectId, placed.target, spec.placement as "split" | "window");
  return {
    target: placed.target, pid: placed.pid, socket: placed.socket, landedInProjectId: null, layoutApplied: rexRetileAfterPlace({ ...spec, hidden }, placed.target),
    inProcessesWindow: spec.placement === "processes", hidden: spec.hidden === true ? "rex" : null,
  };
}

function placeAgentPane(
  session: string,
  spec: Pick<
    LaunchSpec,
    | "projectId"
    | "projectName"
    | "projectPath"
    | "name"
    | "cwd"
    | "placement"
    | "layout"
    | "parentActor"
    | "retainOnExit"
  > & { hidden?: boolean; agentId?: number },
  envFlags: string[],
  commandString: string,
  title: string,
  onRetainArmed: (window: string) => void = () => {},
): PlacedPane {
  const rexLead = rexLeadFor(spec.projectId, spec.parentActor);
  if (rexLead) return placeRexPane(spec, rexLead, envFlags, commandString);
  let landedInProjectId: number | null = null;
  let layoutApplied = false;
  let inProcessesWindow = false;
  let pid = "";
  const target = withWindowClaim((): string => {

    const windowName = spec.placement === "split" ? spec.projectName : title;
    const windowOwnerId = spec.placement === "split" ? spec.projectId : null;
    const started = ensureSession(session, spec.cwd, { envFlags, command: commandString });
    if (started.created) {

      // Deliberate for placement "processes" too: this pane IS the new session's initial window, so it
      // takes that window rather than a tile. The caller reports it; `hive hide` moves it in later.
      pid = started.pid;
      return claimInitialWindow(started, windowName, windowOwnerId).pane;
    }
    const splitInto = (window: string, layout: WindowLayout): string => {
      const { target: pane, pid: created } = splitPane({ clientPath: paneEnvPath(), argv: [
        "split-window", "-d", "-P", "-F", "#{pane_id}\t#{pane_pid}",
        "-t", window, "-c", spec.cwd, ...envFlags, commandString,
        ...(spec.retainOnExit ? retainOnExitArgs(window) : []),
      ] });
      pid = created;
      if (spec.retainOnExit) onRetainArmed(window);
      applyLayout(window, layout);
      layoutApplied = true;
      return pane;
    };
    if (spec.placement === "processes") {
      let pane: string;
      const existing = findProcessesWindow(session, spec.projectId);
      if (existing) {
        pane = splitInto(existing, PROCESSES_LAYOUT);
      } else {
        const made = createWindow(
          session, processesWindowName(spec.projectName), spec.cwd, envFlags, commandString, null, true,
          spec.retainOnExit ?? false,
        );
        pid = made.pid;
        if (spec.retainOnExit) onRetainArmed(made.window);
        makeProcessesWindow(made.window, spec.projectId);
        pane = made.pane;
      }
      setPaneTitle(pane, processesPaneTitle(spec.projectName, spec.name));
      inProcessesWindow = true;
      return pane;
    }
    if (spec.placement === "split") {
      const found = splitTargetWindow(session, spec.projectId, spec.parentActor);
      if (found) {
        const pane = splitInto(found, spec.layout ?? DEFAULT_LAYOUT);
        const owner = windowOwner(found);
        if (owner !== null && owner !== spec.projectId) landedInProjectId = owner;
        return pane;
      }
    }
    const made = createWindow(
      session, windowName, spec.cwd, envFlags, commandString, windowOwnerId, true,
      spec.retainOnExit ?? false,
    );
    pid = made.pid;
    if (spec.retainOnExit) onRetainArmed(made.window);
    return made.pane;
  });
  return { target, pid, landedInProjectId, layoutApplied, inProcessesWindow, hidden: spec.hidden === true ? "tmux" : null };
}

export function launchAgent(spec: LaunchSpec): {
  agentId: number;
  actorId: string;
  target: string;
  landedInProjectId: number | null;
  layoutApplied: boolean;
  inProcessesWindow: boolean;
  retainedWindow: string | null;
  hidden: HiddenOutcome;
} {

  if (untrustedTmuxServer()) throw crossServerRefusal("spawn");

  const writablePaths = normalizeWritablePaths(spec.cwd, spec.readOnly ?? false, spec.writablePaths);

  const socket = callerTmuxSocket();
  let info;
  try {
    info = db
      .prepare(

        "INSERT INTO agents (project_id, name, command, cwd, kind, parent_actor_id, tmux_socket, session_id, codex_home, model, extra_args, todo_id, forked_from_agent_id, forked_from_session_id, resumed_at) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? IS NOT NULL THEN datetime('now') ELSE '' END)",
      )
      .run(
        spec.projectId,
        spec.name,

        typeof spec.commandString === "string" ? spec.commandString : "",
        spec.cwd,
        spec.kind,
        spec.parentActor,
        socket,
        spec.sessionId ?? "",
        spec.codexHome ?? "",
        spec.model ?? null,
        spec.readOnly
          ? JSON.stringify({ args: spec.extraArgs ?? [], read_only: true, ...(writablePaths ? { writable_paths: writablePaths } : {}) })
          : spec.extraArgs ? JSON.stringify(spec.extraArgs) : null,
        spec.todoId ?? null,
        spec.forkedFromAgentId ?? null,
        spec.forkedFromSessionId ?? "",
        spec.forkedFromAgentId ?? null,
      );
  } catch (e) {

    throw asNameClash(e, spec.name);
  }
  const agentId = Number(info.lastInsertRowid);
  const actorId = `${spec.kind}:${agentId}`;

  let paneUp = false;
  let retainedWindow: string | null = null;
  try {
    const commandString =
      typeof spec.commandString === "string" ? spec.commandString : spec.commandString({ agentId, actorId });
    db.prepare("UPDATE agents SET actor_id = ?, command = ? WHERE id = ?").run(actorId, commandString, agentId);
    upsertActor(actorId, spec.name, spec.kind);

    const session = sessionName();

    const env =
      spec.kind === "agent"
        ? { ...spec.env, ...agentIdentityEnv(actorId, spec.name, spec.projectPath) }
        : spec.env;
    const envFlags = buildEnvFlags(env);

    const title = windowTitle(spec.projectName, spec.name);

    const launch = { ...spec, hidden: spec.kind === "agent" && workersHidden(spec.projectPath), agentId: spec.kind === "agent" ? agentId : undefined };
    const placed = placeAgentPane(session, launch, envFlags, commandString, title, (window) => {
      retainedWindow = window;
    });
    const { target, landedInProjectId, layoutApplied, inProcessesWindow } = placed;
    const pid = createdPidOrDiscard(target, placed.pid, placed.socket);
    refuseIfExitedImmediately(target, spec.retainOnExit ?? false, placed.socket);
    paneUp = true;

    if (!recordPane(agentId, target, placed.socket ?? socket, pid)) {
      discardOrphanedPane(target, placed.socket);
      throw paneRacedRetirement(agentId);
    }
    return { agentId, actorId, target, landedInProjectId, layoutApplied, inProcessesWindow, retainedWindow, hidden: placed.hidden ?? null };
  } catch (e) {
    if (retainedWindow) setRemainOnExit(retainedWindow, false);
    if (paneUp) throw e;
    db.prepare("DELETE FROM agents WHERE id = ?").run(agentId);
    throw e;
  }
}

export interface ResumeSpec {
  agentId: number;
  actorId: string;
  name: string;
  projectId: number;
  projectName: string;
  projectPath: string;
  cwd: string;

  commandString: string;
  placement: "split" | "window";
  layout?: WindowLayout;
  parentActor: string;
  recoveryOnly?: boolean;

  // Merged under agentIdentityEnv the same way launchAgent merges spec.env (:245-248) - claude's
  // resume never needed this, so it defaulted to none; a codex resume needs CODEX_HOME pointed at
  // the worker's surviving per-worker home (todo 563).
  env?: Record<string, string>;
}

export const RESUME_FLIP_COLUMNS = [
  "status",
  "closed_at",
  "tmux_target",
  "pane_pid",
  "agent_state",
  "state_changed_at",
  "parked_at",
  "parked_branch",
  "resumed_at",
  "recovery_state",
  "tmux_socket",
  "command",
];

export function resumeFlipSql(recoveryOnly = false): string {

  return (
    "UPDATE agents SET status = 'running', closed_at = NULL, tmux_target = '', pane_pid = '', " +
    `agent_state = 'unknown', state_changed_at = NULL, ${PARK_STAMP_CLEARED}, recovery_state = '', ` +
    "resumed_at = datetime('now'), tmux_socket = ?, command = ? " +
    `WHERE id = ? AND status = 'closed'${recoveryOnly ? " AND recovery_state = 'pending'" : ""}`
  );
}

function restoreFlippedRow(agentId: number, before: Record<string, string | null>): void {
  const assignments = RESUME_FLIP_COLUMNS.map((column) =>
    column === "recovery_state"
      ? "recovery_state = CASE WHEN recovery_state = 'excluded' THEN 'excluded' ELSE ? END"
      : `${column} = ?`,
  ).join(", ");
  db.prepare(
    `UPDATE agents SET ${assignments} ` +
      "WHERE id = ? AND status = 'running' AND tmux_target = ''",
  ).run(...RESUME_FLIP_COLUMNS.map((c) => before[c] ?? null), agentId);
}

export function resumeAgent(
  spec: ResumeSpec,
): { target: string; landedInProjectId: number | null } {

  if (untrustedTmuxServer()) throw crossServerRefusal("resume");
  const socket = callerTmuxSocket();

  let flip: { before: Record<string, string | null> | undefined; changes: number };

  const captureBeforeFlip = db.prepare(`SELECT ${RESUME_FLIP_COLUMNS.join(", ")} FROM agents WHERE id = ?`);
  const flipStatement = db.prepare(resumeFlipSql(spec.recoveryOnly));
  try {

    flip = db
      .transaction(() => ({
        before: captureBeforeFlip.get(spec.agentId) as Record<string, string | null> | undefined,
        changes: flipStatement.run(socket, spec.commandString, spec.agentId).changes,
      }))
      .immediate();
  } catch (e) {
    const err = e as { code?: string; message?: string };
    const message = err.message ?? "";
    if (
      err.code === "SQLITE_CONSTRAINT_UNIQUE" &&
      (message.includes("agents.name") || message.includes("idx_agents_running_name"))
    ) {
      throw new Error(
        `Cannot resume agent ${spec.agentId}: a running agent already has the name "${spec.name}". Rename or ` +
          "close that one first, or resume a different agent_id.",
      );
    }
    throw e;
  }
  if (flip.changes === 0) {
    throw new Error(`Agent ${spec.agentId} is not closed - another caller may have resumed it first.`);
  }
  let paneUp = false;
  try {

    upsertActor(spec.actorId, spec.name, "agent");

    const envFlags = buildEnvFlags({
      ...spec.env,
      ...agentIdentityEnv(spec.actorId, spec.name, spec.projectPath),
    });
    const session = sessionName();
    const title = windowTitle(spec.projectName, spec.name);
    const placed = placeAgentPane(session, { ...spec, hidden: workersHidden(spec.projectPath) }, envFlags, spec.commandString, title);
    const { target, landedInProjectId } = placed;
    const pid = createdPidOrDiscard(target, placed.pid, placed.socket);
    refuseIfExitedImmediately(target, false, placed.socket);
    paneUp = true;

    if (!recordPane(spec.agentId, target, placed.socket ?? socket, pid)) {
      discardOrphanedPane(target, placed.socket);
      throw paneRacedRetirement(spec.agentId);
    }
    return { target, landedInProjectId };
  } catch (e) {

    if (!paneUp) {
      if (flip.before) restoreFlippedRow(spec.agentId, flip.before);
      else closeAgentRow(spec.agentId);
    }
    throw e;
  }
}

function ownsItsWindow(target: string, expectedTitle: string): boolean {
  try {
    const [name, projectStamp, owned] = paneWindowStamps(
      target,
    )
      .split("\n")[0]
      .split("\t");

    return name === expectedTitle && (projectStamp ?? "") === "" && owned === "1";
  } catch {
    return false;
  }
}

export function renameAgent(
  agent: { id: number; actor_id: string; name: string; tmux_target: string },
  newName: string,

  projectName: string | null,
): void {
  try {
    db.transaction(() => {
      db.prepare("UPDATE agents SET name = ? WHERE id = ?").run(newName, agent.id);
      db.prepare("UPDATE actors SET name = ? WHERE id = ?").run(newName, agent.actor_id);
    })();
  } catch (e) {

    throw asNameClash(e, newName);
  }

  if (projectName !== null && isRexTarget(agent.tmux_target)) rexRelabel(agent.tmux_target, `${projectName}/${newName}`); else if (projectName !== null && ownsItsWindow(agent.tmux_target, windowTitle(projectName, agent.name))) {
    try {
      renameWindow(agent.tmux_target, windowTitle(projectName, newName));
    } catch {

    }
  }
}

export function branchAt(cwd: string): string {
  const branch = gitOut(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch === null) return "";
  if (branch !== "HEAD") return branch;
  return gitOut(cwd, ["rev-parse", "--short", "HEAD"]) ?? "";
}

export function parkAgentRow(agentId: number, expected: RowPaneIdentity, branch: string): string | undefined {
  return parkAgentRowWithLeases(agentId, expected, branch).parked_at;
}

export function parkAgentRowWithLeases(
  agentId: number,
  expected: RowPaneIdentity,
  branch: string,
): { parked_at?: string; released_leases: string[] } {
  return db.transaction(() => {
    const row = db
      .prepare(
        "UPDATE agents SET status = 'closed', closed_at = datetime('now'), parked_at = datetime('now'), " +
          "parked_branch = ?, recovery_state = 'excluded' WHERE id = ? AND status = 'running' AND tmux_target = ? " +
          "AND tmux_socket = ? AND pane_pid = ? RETURNING parked_at",
      )
      .get(branch, agentId, expected.tmux_target, expected.tmux_socket, expected.pane_pid) as
      | { parked_at: string }
      | undefined;
    if (!row) return { released_leases: [] };
    forgetShownAs(agentId);
    return { parked_at: row.parked_at, released_leases: releaseWorkerLeases(agentId) };
  })();
}

export const paneIdentity = (row: RowPaneIdentity): RowPaneIdentity => ({
  tmux_target: row.tmux_target,
  tmux_socket: row.tmux_socket,
  pane_pid: row.pane_pid,
});

// "changed" means the row is no longer running or no longer carries the identity the caller read.
export function currentOwnership(
  agentId: number,
  expected: RowPaneIdentity,
  snapshot?: AliveSnapshot | null,
): RowOwnership | "changed" {
  const row = db
    .prepare("SELECT status, tmux_target, tmux_socket, pane_pid FROM agents WHERE id = ?")
    .get(agentId) as (RowPaneIdentity & { status: string }) | undefined;
  if (
    !row ||
    row.status !== "running" ||
    row.tmux_target !== expected.tmux_target ||
    row.tmux_socket !== expected.tmux_socket ||
    row.pane_pid !== expected.pane_pid
  ) {
    return "changed";
  }
  return rowOwnership(row, snapshot);
}

export class PaneOwnershipLost extends Error {
  constructor(
    readonly agentId: number,
    readonly ownership: RowOwnership | "changed",
    action: string,
  ) {
    super(
      `[pane-ownership-lost] ${action} stopped before touching agent ${agentId}'s pane: ` +
        (ownership === "changed"
          ? "its row was closed or recorded a different pane since this call read it."
          : `its pane ownership now reads ${ownership}, so the pane may belong to another process.`),
    );
  }
}

export function requireStillOwned(agentId: number, expected: RowPaneIdentity, action: string): void {
  const ownership = currentOwnership(agentId, expected);
  if (ownership !== "live") throw new PaneOwnershipLost(agentId, ownership, action);
}

export const PARK_STAMP_CLEARED = "parked_at = '', parked_branch = ''";

export function releaseParkRow(agentId: number): boolean {
  return (
    db
      .prepare(`UPDATE agents SET ${PARK_STAMP_CLEARED} WHERE id = ? AND status = 'closed' AND parked_at != ''`)
      .run(agentId).changes > 0
  );
}

// The selection can go stale while agent_resume claims the row, so revalidate and reap
// under one SQLite writer claim before deleting the home.
export function reapCodexHomeForClosedAgent(agentId: number, codexHome: string): boolean | null {
  return db.transaction(() => {
    const row = db
      .prepare(
        `SELECT transcript_path FROM agents
         WHERE id = ? AND codex_home = ? AND status = 'closed' AND parked_at = ''
           AND (recovery_state != 'pending' OR closed_at <= datetime('now', ?))`,
      )
      .get(agentId, codexHome, `-${WORKER_RECOVERY_RETENTION_SECONDS} seconds`) as { transcript_path: string } | undefined;
    if (!row) return null;

    removeReadOnlyTmpDirForAgent(agentId);

    const oldTranscriptPath = row.transcript_path ?? "";
    const dest = oldTranscriptPath ? preservedRolloutPath(codexHome, oldTranscriptPath) : undefined;
    const homeExisted = existsSync(codexHomeDir(codexHome));

    reapCodexHome(codexHome);

    if (dest && existsSync(dest)) {
      db.prepare("UPDATE agents SET transcript_path = ? WHERE id = ? AND transcript_path = ?").run(
        dest,
        agentId,
        oldTranscriptPath,
      );
    }
    db.prepare("UPDATE agents SET codex_home = '' WHERE id = ? AND codex_home = ?").run(agentId, codexHome);
    return homeExisted;
  }).immediate();
}

function forgetShownAs(agentId: number): void {
  const row = db.prepare("SELECT project_id, tmux_target FROM agents WHERE id = ?").get(agentId) as { project_id: number; tmux_target: string } | undefined;
  if (row && isRexTarget(row.tmux_target)) rexForgetShownAs(row.project_id, row.tmux_target);
}

export function closeAgentRow(agentId: number, expected?: RowPaneIdentity): boolean {
  return closeAgentRowWithLeases(agentId, expected).closed;
}

export function closeAgentRowWithLeases(
  agentId: number,
  expected?: RowPaneIdentity,
  options: { releaseLeases?: boolean } = {},
): { closed: boolean; released_leases: string[] } {
  return db.transaction(() => {
    const info =
      expected === undefined
        ? db
            .prepare(
              "UPDATE agents SET status = 'closed', closed_at = datetime('now') WHERE id = ? AND status = 'running'",
            )
            .run(agentId)
        : db
            .prepare(
              "UPDATE agents SET status = 'closed', closed_at = datetime('now') WHERE id = ? AND status = 'running' " +
                "AND tmux_target = ? AND tmux_socket = ? AND pane_pid = ?",
            )
            .run(agentId, expected.tmux_target, expected.tmux_socket, expected.pane_pid);
    if (info.changes === 0) return { closed: false, released_leases: [] };
    forgetShownAs(agentId);
    removeReadOnlyTmpDirForAgent(agentId);
    if (options.releaseLeases === false) cancelWorkerLeaseWaits(agentId);
    return {
      closed: true,
      released_leases: options.releaseLeases === false ? [] : releaseWorkerLeases(agentId),
    };
  })();
}

export function removeReadOnlyTmpDirForAgent(agentId: number): void {
  const row = db.prepare("SELECT kind, extra_args FROM agents WHERE id = ?").get(agentId) as
    | { kind: string; extra_args: string | null }
    | undefined;
  if (row?.kind !== "agent" || !storedLaunchOptions(row.extra_args).readOnly) return;
  const error = removeReadOnlyTmpDir(agentId);
  if (error) process.stderr.write(`hive: could not remove read-only worker ${agentId} private temp dir: ${error}\n`);
}
