import { lstatSync, realpathSync } from "node:fs";
import { userInfo } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { storeDir } from "./dataDir.js";
import { db } from "./db.js";
import { LEAD_KIND } from "./agentKinds.js";
import { callerPane, rowOwnership } from "./terminal.js";
import { recordQueenRefusal, type QueenWriteIdentity } from "./queenAuditStore.js";
import { gitOut } from "./git.js";

export interface Project {
  id: number;
  name: string;
  path: string;
  created_at: string;
}

let selectedId: number | null = null;
let cachedActorId: string | null = null;
let lastTouchMs = 0;
let pendingRegistrationNotice: Project | null = null;

export function takeRegistrationNotice(): Project | null {
  const notice = pendingRegistrationNotice;
  pendingRegistrationNotice = null;
  return notice;
}

export const TOUCH_INTERVAL_MS = 30_000;

export function currentActor(): string {
  if (cachedActorId) {
    if (Date.now() - lastTouchMs > TOUCH_INTERVAL_MS) {
      db.prepare("UPDATE actors SET last_seen_at = datetime('now') WHERE id = ?").run(cachedActorId);
      lastTouchMs = Date.now();
    }
    return cachedActorId;
  }
  const envId = process.env.HIVE_AGENT_ID;
  const id = envId ?? `${HUMAN_ACTOR_PREFIX}${userInfo().username}`;
  const name = process.env.HIVE_AGENT_NAME ?? id;
  const kind = envId ? "agent" : "human";
  db.prepare(
    `INSERT INTO actors (id, name, kind, tmux_pane) VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       last_seen_at = datetime('now'),
       tmux_pane = COALESCE(excluded.tmux_pane, actors.tmux_pane)`,
  ).run(id, name, kind, callerPane() || null);
  cachedActorId = id;
  lastTouchMs = Date.now();
  return id;
}

export function listProjects(): Project[] {
  return db.prepare("SELECT * FROM projects ORDER BY id").all() as Project[];
}

export function getProject(id: number): Project | undefined {
  return db.prepare("SELECT * FROM projects WHERE id = ?").get(id) as Project | undefined;
}

export function getProjectByPath(path: string): Project | undefined {
  return db.prepare("SELECT * FROM projects WHERE path = ?").get(path) as Project | undefined;
}

export function addProject(path?: string, name?: string): Project {
  let resolved: string;
  try {
    resolved = realpathSync(path ?? process.cwd());
  } catch {
    throw new Error(`Path does not exist: ${path}`);
  }
  const existing = db.prepare("SELECT * FROM projects WHERE path = ?").get(resolved) as Project | undefined;
  if (existing) return existing;
  db.prepare("INSERT INTO projects (name, path) VALUES (?, ?) ON CONFLICT(path) DO NOTHING").run(
    name ?? basename(resolved),
    resolved,
  );
  return db.prepare("SELECT * FROM projects WHERE path = ?").get(resolved) as Project;
}

function assertAccessible(id: number): Project {
  const project = getProject(id);
  if (!project) throw new Error(`Unknown project_id ${id}. Call project_list to see options.`);
  if (projectLock && id !== resolveHomeProject()) {
    throw new Error(
      `This session is locked to project ${resolveHomeProject()} (HIVE_PROJECT_LOCK=1). Cross-project access is disabled.`,
    );
  }
  return project;
}

export function selectProjectById(id: number): Project {
  const project = assertAccessible(id);
  selectedId = id;
  return project;
}

function isSameOrUnder(path: string, root: string): boolean {
  return path === root || path.startsWith(root + sep);
}

function bestPrefixMatch(projects: Project[], dir: string): Project | null {
  let best: Project | null = null;
  for (const p of projects) {
    if (isSameOrUnder(dir, p.path)) {
      if (!best || p.path.length > best.path.length) best = p;
    }
  }
  return best;
}

export function registeredAncestor(dir: string): Project | null {
  const projects = listProjects().filter((project) => project.path !== dir);
  return bestPrefixMatch(projects, dir);
}

export function gitPrimaryRoot(dir: string): string | null {
  const commonDir = gitOut(dir, ["rev-parse", "--git-common-dir"]);
  if (commonDir === null) return null;
  const resolvedCommonDir = resolve(dir, commonDir);

  if (basename(resolvedCommonDir) !== ".git") return null;
  try {
    return realpathSync(dirname(resolvedCommonDir));
  } catch {
    return null;
  }
}

function gitDirs(dir: string): { gitDir: string; commonDir: string } | null {
  const result = gitOut(dir, ["rev-parse", "--git-dir", "--git-common-dir"]);
  if (result === null) return null;
  const out = result.split("\n");
  if (out.length !== 2) return null;
  try {
    return {
      gitDir: realpathSync(resolve(dir, out[0])),
      commonDir: realpathSync(resolve(dir, out[1])),
    };
  } catch {
    return null;
  }
}

export function isLinkedWorktree(dir: string): boolean {
  return linkedWorktreePrimaryRoot(dir) !== null;
}

export function linkedWorktreePrimaryRoot(dir: string): string | null {
  const dirs = gitDirs(dir);
  if (dirs === null || dirs.gitDir === dirs.commonDir) return null;
  return dirname(dirs.commonDir);
}

function hasStricterMatch(projects: Project[], directPath: string): boolean {
  return projects.some((p) => p.path !== directPath && isSameOrUnder(p.path, directPath));
}

function detectFromDir(dir: string): Project | null {

  const projects = listProjects();
  const direct = bestPrefixMatch(projects, dir);

  if (direct && !hasStricterMatch(projects, direct.path)) {
    return direct;
  }
  const root = gitPrimaryRoot(dir);
  const git = root ? bestPrefixMatch(projects, root) : null;
  if (git && (!direct || isSameOrUnder(git.path, direct.path))) {
    return git;
  }
  return direct;
}

function detectFromCwd(): Project | null {
  return findProjectForDir(process.cwd());
}

export function findProjectForDir(dir: string): Project | null {
  let resolved: string;
  try {
    resolved = realpathSync(dir);
  } catch {
    return null;
  }
  return detectFromDir(resolved);
}

export function findProjectForCwd(): Project | null {
  return findProjectForDir(process.cwd());
}

const projectLock = process.env.HIVE_PROJECT_LOCK === "1";

let pinFailure: Error | null = null;

function projectPathGuard(id: number): number {
  const expected = process.env.HIVE_PROJECT_PATH?.trim();
  if (!expected) return id;

  const project = getProject(id)!;
  let resolvedExpected: string;
  try {
    resolvedExpected = realpathSync(expected);
  } catch {
    resolvedExpected = expected;
  }
  if (resolvedExpected !== project.path) {
    pinFailure = new Error(
      `This worker's project pin (agents row -> project ${id} at "${project.path}") disagrees with its spawn path HIVE_PROJECT_PATH="${expected}". The store may have been swapped underneath a live worker - restart it.`,
    );
    throw pinFailure;
  }
  return id;
}

export function agentProjectPin(): number | null {
  if (pinFailure) throw pinFailure;

  const actorId = process.env.HIVE_AGENT_ID;
  if (!actorId || process.env.HIVE_PROJECT_LOCK !== "1") return null;

  const row = db
    .prepare(
      "SELECT project_id, status FROM agents WHERE actor_id = ? ORDER BY (status = 'running') DESC, id DESC LIMIT 1",
    )
    .get(actorId) as { project_id: number; status: string } | undefined;
  if (!row) {

    pinFailure = new Error(
      `HIVE_AGENT_ID=${actorId} names no agents row. This worker's store does not know it - most likely a rebuilt store. Restarting in this pane will not help: HIVE_AGENT_ID and HIVE_PROJECT_LOCK are set in the pane's own environment and survive a restart. Run "unset HIVE_AGENT_ID HIVE_PROJECT_LOCK HIVE_PROJECT_PATH" first, or open a new pane.`,
    );
    throw pinFailure;
  }
  if (row.status === "closed") {

    const expectedPath = process.env.HIVE_PROJECT_PATH?.trim();
    if (!expectedPath) return null;
    const byCwd = findProjectForCwd();
    if (byCwd) return byCwd.id;
    const byPath = findProjectForDir(expectedPath);
    if (byPath) return byPath.id;
    pinFailure = new Error(
      `HIVE_AGENT_ID=${actorId}'s agents row is closed. Its cwd resolves to no project, and its spawn path HIVE_PROJECT_PATH="${expectedPath}" no longer resolves to one either. Unset HIVE_AGENT_ID HIVE_PROJECT_LOCK HIVE_PROJECT_PATH in this pane, or start a new one.`,
    );
    throw pinFailure;
  }
  return projectPathGuard(row.project_id);
}

function resolveHomeProject(): number {
  if (selectedId != null) return selectedId;
  const pinned = agentProjectPin();
  if (pinned != null) {
    selectedId = pinned;
    return selectedId;
  }
  const detected = detectFromCwd();
  if (detected != null) {
    selectedId = detected.id;
    return selectedId;
  }

  const created = addProject(gitPrimaryRoot(process.cwd()) ?? process.cwd());
  selectedId = created.id;
  pendingRegistrationNotice = created;
  return selectedId;
}

export function effectiveProjectId(override?: number): number {
  if (override != null) {
    assertAccessible(override);
    return override;
  }
  return resolveHomeProject();
}

export function resolveProject(override?: number): Project {
  return getProject(effectiveProjectId(override))!;
}

export function trySelectedProject(): Project | null {
  try {
    return getProject(effectiveProjectId()) ?? null;
  } catch {
    return null;
  }
}

export const QUEEN_PROFILE = "queen";

export function queenHomeDir(): string {
  return join(storeDir(), "queen");
}

function queenHomeProject(): Project | null {
  const home = queenHomeDir();
  try {
    if (lstatSync(home).isSymbolicLink()) return null;
    return getProjectByPath(realpathSync(home)) ?? null;
  } catch {
    return null;
  }
}

function queenProjectId(): number | null {
  if (projectLock) return null;
  const actorId = process.env.HIVE_AGENT_ID;
  if (!actorId) return null;
  const home = queenHomeProject();
  if (!home) return null;
  const row = db
    .prepare("SELECT 1 FROM agents WHERE actor_id = ? AND project_id = ? AND kind = ? AND status = 'running'")
    .get(actorId, home.id, LEAD_KIND);
  return row ? home.id : null;
}

export function isQueenLead(): boolean {
  return queenProjectId() !== null;
}

export type { QueenWriteIdentity } from "./queenAuditStore.js";

export function captureQueenWriteIdentity(targetProjectId: number): QueenWriteIdentity | null {
  const home = queenProjectId();
  if (home === null || home === targetProjectId) return null;
  return { actor_id: process.env.HIVE_AGENT_ID!, home_project_id: home };
}

interface QueenLeadTarget {
  id: number;
  project_id: number;
  name: string;
  kind: string;
  status: string;
  tmux_target: string;
  tmux_socket: string;
  pane_pid: string;
}

export function resolveQueenLeadTarget<T extends QueenLeadTarget>(
  operation: string,
  targetProjectId: number,
  ref: unknown,
  resolve: () => T,
): T {
  if (!captureQueenWriteIdentity(targetProjectId)) return resolve();

  let agent: T;
  try {
    agent = resolve();
  } catch (e) {
    throw queenRefusal(
      operation,
      targetProjectId,
      `recipient ${JSON.stringify(ref)} could not be resolved: ${e instanceof Error ? e.message : String(e)}`,
    );
  }

  const ownership = rowOwnership(agent);
  const problem =
    agent.project_id !== targetProjectId
      ? `Agent ${agent.id} ("${agent.name}") belongs to project ${agent.project_id}, not project ${targetProjectId}`
      : agent.kind !== LEAD_KIND
        ? `Agent ${agent.id} ("${agent.name}") is kind "${agent.kind}", not a lead`
        : agent.status !== "running"
          ? `Agent ${agent.id} ("${agent.name}") is ${agent.status}, not running`
          : ownership !== "live"
            ? `Agent ${agent.id} ("${agent.name}") does not own a live pane (ownership: ${ownership})`
            : null;
  if (problem) throw queenRefusal(operation, targetProjectId, problem);
  return agent;
}

// Every MCP tool and every target-bearing CLI verb must appear here; an unlisted one refuses for the
// queen everywhere, and test/queen-scope.test.mjs fails on any registered tool missing from it.
type QueenReach = "read" | "home" | "select" | "global" | "todo" | "lead_wake" | "owned_lead_wake" | "lead_text" | "spin_up" | "prune";

export const QUEEN_REACH: Readonly<Record<string, QueenReach>> = {
  whoami: "read",
  help: "read",
  project_list: "read",
  pad_list: "read",
  pad_read: "read",
  todo_list: "read",
  todo_get: "read",
  kv_get: "read",
  kv_list: "read",
  wake_get: "read",
  wake_list: "read",
  agent_list: "read",
  agent_status: "read",
  agent_output: "read",
  agent_message_get: "read",
  queen_audit_list: "read",
  todo_create: "todo",
  todo_comment: "todo",
  wake_set: "lead_wake",
  wake_when_idle: "lead_wake",
  wake_update: "owned_lead_wake",
  wake_cancel: "owned_lead_wake",
  agent_send: "lead_text",
  pad_write: "home",
  pad_append: "home",
  pad_edit: "home",
  pad_archive: "home",
  pad_delete: "home",
  todo_update: "home",
  todo_archive: "home",
  todo_complete: "home",
  todo_block: "home",
  todo_unblock: "home",
  kv_set: "home",
  kv_delete: "home",
  question_ask: "home",
  question_get: "home",
  question_list: "home",
  question_update: "home",
  question_answer: "home",
  lease_acquire: "home",
  lease_release: "home",
  agent_spawn: "home",
  agent_resume: "home",
  agent_fork: "home",
  agent_park: "home",
  agent_rename: "home",
  agent_update: "home",
  agent_close: "home",
  project_select: "select",
  project_add: "global",
  project_prune: "prune",
  actor_prune: "global",
  "hive lead": "spin_up",
  "hive queen-audit": "read",
  "hive project rm": "prune",
  "hive init": "home",
  "hive attach": "home",
  "hive next": "home",
  "hive start": "home",
  "hive stop": "home",
  "hive show": "home",
  "hive hide": "home",
  "hive pad --save": "home",
};

export const QUEEN_REFUSAL = "QUEEN_CROSS_PROJECT_WRITE_REFUSED";

function runningLead(projectId: number): { id: number; actor_id: string; name: string } | undefined {
  return db
    .prepare(
      "SELECT id, actor_id, name FROM agents WHERE project_id = ? AND kind = ? AND status = 'running' ORDER BY id LIMIT 1",
    )
    .get(projectId, LEAD_KIND) as { id: number; actor_id: string; name: string } | undefined;
}

function namesLead(ref: unknown, lead: { id: number; name: string }): boolean {
  return typeof ref === "number" ? ref === lead.id : ref === lead.name;
}

function foreignWriteProblem(
  reach: Exclude<QueenReach, "read" | "global">,
  targetProjectId: number,
  args: Record<string, unknown>,
): string | null {
  switch (reach) {
    case "spin_up":
    case "todo":
    case "prune":
      return null;
    case "lead_wake": {
      if (args.scope !== undefined) return "a standing watch in another project belongs to its lead";
      const lead = runningLead(targetProjectId);
      if (!lead) return "that project has no running lead to address";
      if (args.deliver_to == null) {
        return `deliver_to must name that project's running lead ("${lead.name}" or agent id ${lead.id})`;
      }
      return null;
    }
    case "owned_lead_wake": {
      const lead = runningLead(targetProjectId);
      if (!lead) return "that project has no running lead, so no wake of yours there is still addressed to one";
      const wake = db
        .prepare("SELECT owner, deliver_actor FROM wakes WHERE id = ? AND project_id = ?")
        .get(args.wake_id, targetProjectId) as { owner: string; deliver_actor: string } | undefined;
      if (!wake || wake.owner !== process.env.HIVE_AGENT_ID || wake.deliver_actor !== lead.actor_id) {
        return "only a wake you set there, addressed to that project's current running lead, can be changed";
      }
      return null;
    }
    case "lead_text": {
      if (args.keys !== undefined) return "keys can interrupt a lead mid-turn; send text instead";
      const lead = runningLead(targetProjectId);
      if (!lead) return "that project has no running lead to address";
      if (args.agent_id == null && args.name == null) {
        return `the recipient must name that project's running lead ("${lead.name}" or agent id ${lead.id})`;
      }
      return null;
    }
    case "home":
      return "that belongs to the project's own lead";
    case "select":
      return "a selection would redirect every later call that omits project_id; pass project_id on each call instead";
  }
}

// targetProjectId null means the operation has no single project (a store-wide sweep, an unregistered path).
export function assertQueenCrossProjectWrite(
  operation: string,
  targetProjectId: number | null,
  args: Record<string, unknown>,
): void {
  const home = queenProjectId();
  if (home === null) return;
  const reach = QUEEN_REACH[operation];
  if (reach === "read") return;
  const problem =
    reach === undefined
      ? "hive has not classified this operation for the queen, so it refuses by default"
      : reach === "global"
        ? "it changes the whole store, not one project"
        : targetProjectId === home
          ? null
          : targetProjectId === null
            ? "it names no registered project"
            : foreignWriteProblem(reach, targetProjectId, args);
  if (problem) throw queenRefusal(operation, targetProjectId, problem);
}

export function assertQueenToolCall(tool: string, args: Record<string, unknown>): void {
  if (!isQueenLead()) return;
  const reach = QUEEN_REACH[tool];
  if (reach === "read") return;
  const override = typeof args.project_id === "number" ? args.project_id : undefined;
  const target = reach === undefined || reach === "global" ? null : effectiveProjectId(override);
  assertQueenCrossProjectWrite(tool, target, args);
}

function queenRefusal(operation: string, targetProjectId: number | null, problem: string): Error {
  const target = targetProjectId === null ? null : getProject(targetProjectId);
  const where = target ? `in project ${target.id} ("${target.name}")` : "outside the queen's own project";
  const refusal = new Error(
    `${QUEEN_REFUSAL}: the queen cannot run ${operation} ${where}: ${problem}. Into another project the ` +
      "queen may only todo_create, todo_comment, send text or wakes to its running lead, start its lead " +
      "with `hive lead <path>`, and run project_prune or `hive project rm` on it. Everything else there is its lead's to do.",
  );
  if (targetProjectId !== null) {
    const identity = captureQueenWriteIdentity(targetProjectId);
    if (identity) {
      try {
        recordQueenRefusal(operation, targetProjectId, problem, identity);
      } catch {
        // A refusal must survive an unavailable audit write.
      }
    }
  }
  return refusal;
}

export const HUMAN_ACTOR_PREFIX = "user:";

export function refuseReadOnlyAgentCaller(verb: "agent_spawn" | "agent_fork" | "agent_resume"): void {
  const actorId = process.env.HIVE_AGENT_ID;
  if (!actorId) return;
  const row = db
    .prepare("SELECT extra_args FROM agents WHERE actor_id = ? ORDER BY (status = 'running') DESC, id DESC LIMIT 1")
    .get(actorId) as { extra_args: string | null } | undefined;
  if (!row?.extra_args) return;

  let options: unknown;
  try {
    options = JSON.parse(row.extra_args);
  } catch {
    return;
  }
  if (options == null || typeof options !== "object" || (options as { read_only?: unknown }).read_only !== true) return;
  throw new Error(`${verb} refused: a read-only worker cannot start or revive agents. Ask your lead.`);
}
