#!/usr/bin/env node

import "./rexResumeArgv.js";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { checkAbi, describeAbi, describeInterpreter, nodeRangeForNodeApi, requiredNodeApi } from "./abi.js";
import { versionInfo } from "./version.js";
import { claudeConfigDir } from "./claudeDir.js";
import {
  ATTACH_MODES,
  AUTO_ATTACH_MODES,
  attachMode,
  AttachMode,
  AutoAttach,
  isAttachMode,
  isAutoAttach,
  isTerminal,
  migrateLegacyConfig,
  resolvedAutoAttach,
  setAttachMode,
  setAutoAttach,
  setTerminal,
  type Terminal,
  TERMINALS,
} from "./config.js";
import {
  cliPath,
  dispatcherDir,
  dispatcherPath,
  dispatcherScript,
  durabilityLines,
  firstHiveOnPath,
  homebrewUpgradeReplacement,
  linkedWorktreePin,
  pathAdvice,
  repinCommand,
  readDispatcher,
  sameInterpreter,
  stableInterpreter,
} from "./dispatcher.js";
import {
  codexConfigPath,
  codexHiveRegistrations,
  codexRegistrationProblem,
  codexRegistrationUpgradeLines,
  hiveRegistrations,
  registrationOffer,
  registrationProblem,
  registrationUpgradeLines,
  type McpRegistration,
} from "./mcpConfig.js";
import { DEFAULT_DATA_DIR, storeDir } from "./dataDir.js";
import { dataDir, db, migrate, storeSchemaAhead } from "./db.js";
import { cacheIsStale, queryUpdate, readCachedUpdate, refreshUpdate, shouldAutoRefresh, updateLine } from "./updateCheck.js";
import { checkoutUpgradeSteps, detectInstallShape, globalUpgradeSteps, type UpgradeStep } from "./upgrade.js";
import { isLowHeadroom, orphanLoginShellDetails, ptyHeadroom } from "./ptys.js";
import { staleHiveServers } from "./staleServers.js";
import {
  addProject,
  agentProjectPin,
  assertQueenCrossProjectWrite,
  captureQueenWriteIdentity,
  currentActor,
  effectiveProjectId,
  findProjectForCwd,
  findProjectForDir,
  getProjectByPath,
  gitPrimaryRoot,
  getProject,
  listProjects,
  QUEEN_PROFILE,
  queenHomeDir,
  registeredAncestor,
  takeRegistrationNotice,
  type Project,
} from "./context.js";
import { commitQueenStateWrite, confirmQueenWrite, listQueenAudit } from "./queenAudit.js";
import { formatRowCounts, projectRowCounts, removeProject } from "./projectRemove.js";
import { ensureHooksFile, ensureLeadHooksFile } from "./hooks.js";
import { errorMessage, registrationNoticeText, withTrailingNewline } from "./result.js";
import {
  dashboardFileContained,
  describeStall,
  janitor,
  resolveDashboardFile,
  generateQueenDashboardNow,
  transcriptStaleness,
} from "./scheduler.js";
import {
  ACTIVE_TIMER_WHERE,
  HELD_REASON_UNCLASSIFIABLE_PANE_PREFIX,
  HELD_REASON_UNSUBMITTED_INPUT_PREFIX,
  heldWakeWhere,
  socketAwaitingWhere,
} from "./wakeSql.js";
import { readTurnCount } from "./turnCount.js";
import { leadSessionEnded } from "./leadState.js";
import { heldReasonLabel } from "./heldLabel.js";
import { collectPortfolio, leadText, type PortfolioProject } from "./portfolio.js";
import { STALL_BOUND_SECONDS } from "./backgroundTasks.js";
import {
  probeSessionInterpreter,
  reexecTarget,
  type ReexecTarget,
  sessionStartVerdict,
} from "./sessionProbe.js";
import {
  backupHealth,
  backupNow,
  backupsDir,
  formatBytes,
  listSnapshots,
  previewRestore,
  restoreSnapshot,
  totalSizeBytes,
} from "./backup.js";
import {
  describeTeardownWindow,
  readTeardowns,
  teardownLogPath,
  type TeardownMember,
  type TeardownRecord,
} from "./teardown.js";
import {
  asNameClash,
  buildEnvFlags,
  closeAgentRow,
  isReservedAgentName,
  launchAgent,
  LEAD_KIND,
  LEAD_NAME,
  mintLeadActorId,
  relayoutAfterPaneLeft,
  rexLeadFor,
  upsertActor,
  withWindowClaim,
} from "./spawn.js";
import {
  type AliveSnapshot,
  controlModeFor,
  DEFAULT_LAYOUT,
  describePaneChoice,
  isViewSessionName,
  observationFailed,
  type OwnedWindow,
  ORPHAN_MIN_AGE_MS,
  type OrphanScratchServers,
  orphansWorthWarningAbout,
  type ProjectWindows,
  PROCESSES_LAYOUT,
  processesPaneTitle,
  processesWindowName,
  RAW_ATTACH_TMUX_CONFIG,
  renderAttachCommand,
  type RowOwnership,
  type RowPaneIdentity,
  SESSION_PREFIX,
  sessionName,
  shellQuote,
  shownPaneTitle,
  TMUX_DOC,
  TMUX_NOT_INSTALLED_MESSAGE,
  tmuxNotInstalled, tmuxSaysNothingThere,
  tmuxTimeoutOverride,
} from "./tmux.js"; import {
  adoptableWindow, applyLayout,
  appendGlobalHook, attachInteractive,
  breakPane, callerSocket, callerTmuxSocket, callerTmuxTmpDir,
  claimInitialWindow, configureHiveWindow,
  createBareWindow, createWindow,
  ensureSession, findProjectWindow,
  foreignSocket, globalHooks,
  insideTerminal, joinPane,
  killPane, listOwnedWindows,
  listPaneIds, listSessionNames,
  listWindowOwnership, liveTargets,
  makeProcessesWindow, observeRowOwnership,
  orphanScratchServers, paneIsAloneInWindow,
  panePidForRecord, paneVisibility,
  paneWindow, projectWindows,
  renameWindow, replaceGlobalHooks,
  resolveAttachTarget,
  resolveInTmuxTarget,
  rowLive,
  resolveTerminal, rexActive,
  rowOwnership, terminalOfRow, isRexTarget, rexServerOf, rowSubagents,
  serverEnvironment,
  sessionClients,
  setPaneTitle,
  showOption,
  splitPane,
  swapPane,
  terminalVersion,
  untrustedTmuxServer,
  waitForPaneEstablished,
  windowLayout,
} from "./terminal.js";
import { commandArgv, envFromFlags, rexClose, rexCannotTell, rexCreatePane, rexFocus, rexHideBlock, rexLayoutProject, rexPeekBlock, rexProjectLead, rexRefuseLead, rexRefuseQuickExit, rexShowBlock, rexShownAs, rexVisibility } from "./terminal/rex.js"; import { rexDoctorSection } from "./rexDoctor.js"; import { rexRetilePending, rexRetileVisibility } from "./rexRetile.js";
import { collectCrew, crewStoreProblem } from "./crew.js";
import { resumeWorker, validateResumeWorker } from "./agentResume.js";
import { markWorkerLost } from "./workerRecovery.js";
import { rexCallerBlock } from "./rexCli.js";
import { REX_RESUME_PID_ENV, REX_RESUME_RULE_NAME, REX_RESUME_VERB, rexResumeLine, rexResumeTrustRule } from "./rexResume.js";
import { installRexResumeRule, REX_RULE_INSTALL, REX_RULE_UNINSTALL, RexRuleRefusal, resumeRuleState, uninstallRexResumeRule } from "./rexResumeRule.js";
import type { AgentRow } from "./agentRecords.js";
import { describeProcess, formatLocal, processCounts, subagentsLabel } from "./dashboard.js";
import {
  awaitStartedPorts,
  runningCommandRow,
  runningCommandRows,
  snapshotProcesses,
  stopAllProcesses,
  stopLine,
  stopProcess,
  renderStart,
  type StartResult,
  STOP_REASONS,
  WAIT_FOR_PORT_ON_TMUX,
} from "./processes.js";
import {
  activeProfile,
  agentVarKeys,
  BUILT_IN_PROJECT_YML,
  configHash,
  leadSidebarEnabled,
  loadProjectYml,
  mergedProjectVars,
  NO_PROFILE,
  PROJECT_YML_KEYS,
  quietMessagingEnabled,
  type ResolvedHiveConfig,
  type ProjectYml,
  resolveCommandDir,
  resolveFirstMessage,
  type YmlProcess,
} from "./projectYml.js";
import { appendClaudeLeadArgs, crewPluginDir, isTrusted, leadIdentityEnv, renderLeadPosture } from "./leadLaunch.js";
import { completionGateTrust } from "./todoCompletionGate.js";
import { handoffStatusSegment } from "./leadHandoff.js";
import { cmdLeadHandoff, runHandoffGrace, runHandoffStart } from "./leadHandoffCli.js";
import { harnessFor, hasTranscriptSignal, paneClassifierFor, transcriptDirFor } from "./harnesses.js";
import { codexHomeDir, codexInstructionsPhrase, ensureCodexHome, reapCodexHome } from "./codexHome.js";
import { resolveCodexRolloutRetention } from "./globalConfig.js";
import { FIRST_MESSAGE_SHA_ENV, firstMessageDigest } from "./firstMessage.js";
import {
  ageSecondsSince,
  deriveProvenance,
  describeForHuman,
  describeLastLogEvent,
  humanizeAge,
  lastLogEvent,
  lastPermissionMode,
  reportsAgentStateLog,
  type ProvenanceRow,
} from "./stateProvenance.js";
import { awaitingFirstPromptSql } from "./firstPrompt.js";
import {
  checkoutRoot,
  createProfile,
  forkProfile,
  PROFILE_FILES,
  ProfileError,
  profileExists,
  profileFileNames,
  profileNames,
  profileStatus,
  readProfileFile,
  referencedPads,
  referencedPaths,
  renderProfileFile,
  resolveProfileFile,
  REWRITE_THRESHOLD,
  templateVars,
  userProfilesDir,
  type ProfileFile,
  type ProfileFileStatus,
} from "./profiles.js";
import {
  addTodoComment,
  getTodoDetail,
  listTodoSummaries,
  type TodoDetail,
} from "./todos.js";
import { ACTIVE_TODO_SQL, OPEN_BLOCKERS_SQL, TODO_STATUSES } from "./todoScope.js";
import {
  createPad,
  getActivePadByName,
  listActivePads,
  overwritePadContent,
} from "./pads.js";
import { answerQuestion, listQuestions } from "./questions.js";

function usage(): never { const rex = rexActive();
  console.log(`hive — run a crew of Claude Code and Codex workers from one lead session

Usage:
  hive --version              version, short sha, and dirty marker for this build
  hive [path]                open the project's session with a lead window
  hive lead [path] [--no-dashboard] [--detach]
                             same; lead is the default command. --no-dashboard
                             skips this run's dashboard auto-open -
                             scripts/restart-lead.sh passes it; a human rarely
                             needs it. --detach starts or adopts the lead and
                             prints its pane and attach command without attaching
  hive queen [--no-dashboard]
                             start, or reattach to, the lead that reads across
                             every registered project; its home is
                             <data dir>/queen, created on first run
  hive init [path] [--profile <name>|--no-profile]
                             set the project up: hive.yml, profile, starter pads
  hive attach [path]         attach without adding windows
  hive start <process> [path] start one hive.yml process by name
  hive stop <process> [path]  stop one running process; --all stops every one
  hive show <process> [path]  move a running process's pane beside the lead
  hive hide <process> [path]  move it back into the <project>/processes window
${rex ? `  hive show|hide <worker> [path] | --all [path]
                             Rex only: hide floats a worker minimized in the
                             lead's tab; show moves it back; --all covers every
                             running worker and no process
` : ""}  hive peek <worker> [path]  Rex only: restore a hidden worker over the lead and
                             focus it; hive hide minimizes it again
  hive layout               gather this project's live workers and restore its configured layout
  hive crew-restore [--dry-run] [--json]
                             resume this project's workers marked for crash recovery
  hive status                overview of agents, todos, and wake-ups everywhere
  hive crew --json           this project's workers, todos and wakes as one JSON
                             snapshot; read-only, writes nothing
  hive portfolio [--json]    one row per registered project: lane, lead, workers,
                             todos, needs-human count, wakes; read-only
  hive queen-audit           queen writes and refused calls, newest first; 30-day history
    [--project-id <id>]      filter the target project (queen only across projects)
    [--limit <n>] [--json]   default 20, maximum 100; JSON prints one object
  hive next [--print]        attach to the lead of the project that needs you most
                             (waiting on you, then stuck), starting a dead or
                             missing lead first; --print only names the choice
  hive upgrade [--check]    upgrade a global npm install; preview with --check
  hive upgrade --run        run the printed pull/install/build/setup checkout recipe
  hive setup [--dir <dir>]   write a \`hive\` that runs the interpreter this build
                             was compiled for; re-run after every update
  hive setup --attach <mode> auto|raw|control: whether tmux attaches carry -CC
${rex ? `  hive setup --terminal <t>  tmux|rex: the terminal a new lead starts in;
                             HIVE_TERMINAL and a project's hive.yml win over it
  hive setup --rex-resume    print the Rex init.lua trust rule that lets Rex
                             resume hive leads and workers after a restart;
                             --install writes it into init.lua between marker
                             lines and reloads Rex, --uninstall removes it
` : ""}  hive doctor [--strict] [--verbose]
                             check the environment and clean up stale state;
                             --strict also exits non-zero on warnings that mean
                             this install is wrong (dispatcher, registration, ABI);
                             --verbose adds per-worker pane detail (last log
                             event, permission mode, pane tail), collapsed to
                             one line by default
  hive pads                  list the current project's pads
  hive pad <name>            print a pad's content
  hive pad <name> --edit | --export  export, opening an editor only with --edit
  hive pad <name> --save [--revision <n>]  write back with a revision guard
  hive todos [--all] [--status <s>] [--tag <t>]
                             list this project's todos; open work by default
  hive todo <id>             print one todo in full, comments included
  hive todo <id> comment --file <path>
                             add a comment from a file; use - for stdin
  hive questions [--json]   list pending and defaulted questions
  hive answer <id> <answer> [--notes <text>]
                             record an answer to a pending question
                             use -- before an answer that starts with a dash
  hive backups               list automatic store snapshots
  hive restore <name> [--yes] [--force]  overwrite the live store from a snapshot
  hive project rm <id|path> [--yes]
                             remove another project and everything it owns,
                             after a snapshot; never the one you are in
  hive project mv <new-path> [--project-id <id>] [--dry-run | --apply]
                             move this project's checkout and repoint hive,
                             Claude and Codex records; previews unless --apply
  hive runbook               this project's standing process, vars resolved
  hive posture               the posture text this project's lead starts with
  hive kickoff [--explain]   SessionStart hook output; silent unless this is a lead checkout
  hive profile [list|path|fork|create|read]  standing instructions shared across projects
  hive statusline            one-line store summary; silent outside hive projects
  hive lead-handoff          a lead confirms its persisted handoff pad (run from a handoff request)

hive lead reads hive.yml from the project root when present; hive init
writes this starter file (uncomment what you need):

${hiveYmlTemplate(rex).trimEnd().replace(/^/gm, "  ")}

Repo-defined commands run only after a one-time interactive approval; any
change to a command re-requires it. By default (attach mode auto), lead/attach
use iTerm's control mode: the lead, workers, and commands all appear as native
windows and panes. hive setup --attach raw switches to a plain tmux attach;
raw mode works without tmux config; one global notification setting is recommended
for Claude Code panes hive did not create (see docs/tmux.md).`);
  process.exit(1);
}

function resolveProjectAndNotify(id: number, onNotice?: (text: string) => void): Project {
  const project = getProject(id)!;
  const notice = takeRegistrationNotice();

  if (notice) {
    const text = registrationNoticeText(notice);
    if (onNotice) onNotice(text);
    else console.error(text);
  }
  return project;
}

function resolveProject(path?: string, onNotice?: (text: string) => void): Project {
  if (!path) return resolveProjectAndNotify(effectiveProjectId(), onNotice);
  process.chdir(path);
  const pinned = agentProjectPin();
  if (pinned == null) return resolveProjectAndNotify(effectiveProjectId(), onNotice);
  const target = findProjectForCwd();
  if (target != null && target.id === pinned) return target;
  const pinnedProject = getProject(pinned)!;
  throw new Error(
    `This session is locked to project ${pinned} ("${pinnedProject.name}") but "${path}" resolves to ${
      target ? `project ${target.id} ("${target.name}")` : "no registered project"
    }. An explicit path argument cannot escape HIVE_PROJECT_LOCK=1. Unset HIVE_AGENT_ID and HIVE_PROJECT_LOCK in this pane, or open a new one, to act on a different project.`,
  );
}

function resolveProjectForWrite(verb: string, path?: string, onNotice?: (text: string) => void): Project {
  assertQueenCrossProjectWrite(verb, findProjectForDir(path ?? process.cwd())?.id ?? null, {});
  return resolveProject(path, onNotice);
}

function resolveProjectForRead(verb: string, path?: string): Project {
  if (path) {
    process.chdir(path);
    const pinned = agentProjectPin();
    if (pinned != null) {
      const target = findProjectForCwd();
      if (target == null || target.id !== pinned) {
        throw new Error(
          `This session is locked to project ${pinned} ("${getProject(pinned)!.name}") but "${path}" resolves to ${
            target ? `project ${target.id} ("${target.name}")` : "no registered project"
          }. An explicit path argument cannot escape HIVE_PROJECT_LOCK=1. Unset HIVE_AGENT_ID and HIVE_PROJECT_LOCK in this pane, or open a new one, to act on a different project.`,
        );
      }
    }
  }
  const project = pinnedOrCwdProject();
  if (project) return project;
  console.error(
    `hive ${verb}: this directory is not a registered hive project. cd to a registered checkout, or run \`hive init\` here to register it.`,
  );
  process.exit(1);
}

function pinnedOrCwdProject(): Project | null {
  const pinned = agentProjectPin();
  if (pinned != null) return getProject(pinned) ?? null;
  return findProjectForCwd();
}

async function confirmYesNo(question: string): Promise<boolean | null> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return null;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(question);
  rl.close();
  return /^y(es)?$/i.test(answer.trim());
}

async function ensureTrusted(
  projectId: number,
  name: string,
  command: string,
  dir: string | null,
  env: Record<string, string>,
): Promise<boolean> {
  if (isTrusted(projectId, name, command, dir, env)) return true;
  const hash = configHash(name, command, dir, env);
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.log(`! "${name}" is not trusted yet; run hive interactively to review it.`);
    return false;
  }
  console.log(`\nhive.yml defines "${name}":`);
  console.log(`  command: ${command}`);
  if (dir) console.log(`  dir: ${dir}`);
  if (Object.keys(env).length > 0) console.log(`  env: ${JSON.stringify(env)}`);
  if (!(await confirmYesNo("Trust and run this command from now on? [y/N] "))) {
    console.log(`Skipped "${name}".`);
    return false;
  }
  db.prepare(
    "INSERT OR IGNORE INTO command_trust (project_id, name, config_hash) VALUES (?, ?, ?)",
  ).run(projectId, name, hash);
  return true;
}

function startYmlCommand(
  project: Project,
  name: string,
  proc: YmlProcess,
  config: ProjectYml,
  trusted: boolean,
): StartResult {

  if (!trusted) return { status: "refused", reason: "untrusted" } as const;

  if (isReservedAgentName(name)) {
    return {
      status: "refused",
      reason: "reserved-name",
      message: `skipped: "lead" is reserved for this project's lead session and cannot be used as a process name`,
    } as const;
  }
  const existing = db
    .prepare("SELECT id, tmux_target, tmux_socket FROM agents WHERE project_id = ? AND name = ? AND status = 'running'")
    .get(project.id, name) as { id: number; tmux_target: string; tmux_socket: string } | undefined;
  if (existing) {

    const live = rowLive(existing.tmux_socket, existing.tmux_target);
    if (live) {
      const windows = isRexTarget(existing.tmux_target) ? null : projectWindows(sessionName(), project.id);
      const where = isRexTarget(existing.tmux_target) ? rexVisibility(existing.tmux_target, null) : windows === null ? null : paneVisibility(existing.tmux_target, windows);
      return { status: "already-running", location: where === "shown" || where === "hidden" ? where : null } as const;
    }

    if (live === null) {
      return {
        status: "refused",
        reason: "unknown-liveness",
        message: "skipped: tmux could not be probed, so hive cannot tell whether it is already running",
      } as const;
    }
    closeAgentRow(existing.id);
  }
  let dir: string;
  try {
    dir = resolveCommandDir(project.path, proc.dir);
  } catch (e) {
    return { status: "refused", reason: "escaped-dir", message: `skipped: ${errorMessage(e)}` } as const;
  }
  const placement: "split" | "window" | "processes" = proc.visible
    ? (config.placement ?? (process.env.HIVE_SPAWN_PLACEMENT === "window" ? "window" : "split"))
    : "processes";
  try {
    const { target, landedInProjectId, inProcessesWindow } = launchAgent({
      projectId: project.id,
      projectName: project.name,
      projectPath: project.path,
      name,
      kind: "command",
      commandString: proc.command,
      cwd: dir,
      env: proc.env,
      placement,
      layout: config.layout ?? DEFAULT_LAYOUT,
      parentActor: currentActor(),
    });
    if (proc.visible) {

      // Its own window never set a pane title, so a status line rendering #T showed the hostname.
      if (!isRexTarget(target)) setPaneTitle(target, shownPaneTitle(project.name, name));
      if (landedInProjectId != null) {
        const landedName = getProject(landedInProjectId)?.name ?? `project ${landedInProjectId}`;
        return { status: "started", message: `started, landed in project "${landedName}"'s window` } as const;
      }
      return { status: "started", message: "started" } as const;
    }
    return {
      status: "started",
      message: inProcessesWindow
        ? "started (hidden)"
        : "started in its own window: it opened this project's tmux session, and a session's first window " +
            `cannot be a tile. Move it with: hive hide "${name}"`,
    } as const;
  } catch (e) {
    return { status: "failed", message: errorMessage(e) } as const;
  }
}

function attach(session: string, project: Project, window?: string): void {
  if (insideTerminal()) {

    const argv = resolveInTmuxTarget(session, window ?? findProjectWindow(session, project.id));
    if (argv) attachInteractive(argv);
    return;
  }
  const controlMode = controlModeFor(process.env.TERM_PROGRAM === "iTerm.app");

  const argv = resolveAttachTarget(session, project.id, controlMode, window);
  if (!process.stdout.isTTY) {
    console.log(`Session ${session} is ready for project "${project.name}" (${project.path}).`);
    console.log(`Attach from a terminal with: tmux ${renderAttachCommand(argv)}`);
    return;
  }
  const status = attachInteractive(argv);
  process.exit(status);
}

function asLeadNameReuseClash(e: unknown, projectId: number, leadRowId: number): unknown {
  const err = e as { code?: string; message?: string };
  const message = err.message ?? "";
  if (err.code !== "SQLITE_CONSTRAINT_UNIQUE" || !(message.includes("agents.name") || message.includes("idx_agents_running_name"))) {
    return e;
  }

  const holder = db
    .prepare(
      "SELECT id, kind, actor_id FROM agents WHERE project_id = ? AND name = ? COLLATE NOCASE AND status = 'running' AND id != ?",
    )
    .get(projectId, LEAD_NAME, leadRowId) as { id: number; kind: string; actor_id: string } | undefined;
  if (!holder) {
    return new Error(
      'Cannot reclaim the name "lead": another running row already holds it, but a second look could not find ' +
        "which one. Re-run `hive lead`.",
    );
  }
  return new Error(
    `Cannot reclaim the name "lead": a running ${holder.kind} (actor ${holder.actor_id}, agents.id ${holder.id}) ` +
      `already holds it. Rename or close that ${holder.kind} first, then re-run \`hive lead\`.`,
  );
}

function ensureLeadRow(
  project: Project,
  command: string,
): {
  agentId: number;
  actorId: string;
  previousTarget: string;
  previousSocket: string;
  previousPanePid: string;
  previousCommand: string;
  previousCodexHome: string;
  casExpected: string;
  casSocket: string;
  casPid: string;
} {

  const existing = db
    .prepare(
      "SELECT id, actor_id, tmux_target, tmux_socket, pane_pid, command, codex_home FROM agents WHERE project_id = ? AND kind = ? AND status = 'running' ORDER BY id",
    )
    .get(project.id, LEAD_KIND) as
    | {
        id: number;
        actor_id: string;
        tmux_target: string;
        tmux_socket: string;
        pane_pid: string;
        command: string;
        codex_home: string;
      }
    | undefined;

  if (existing) {
    const actorId = existing.actor_id || mintLeadActorId(existing.id);

    try {
      db.transaction(() => {
        db.prepare("UPDATE agents SET actor_id = ?, name = ? WHERE id = ?").run(
          actorId,
          LEAD_NAME,
          existing.id,
        );
        upsertActor(actorId, LEAD_NAME, LEAD_KIND);
      })();
    } catch (e) {
      throw asLeadNameReuseClash(e, project.id, existing.id);
    }

    return {
      agentId: existing.id,
      actorId,
      previousTarget: existing.tmux_target,
      previousSocket: existing.tmux_socket,
      previousPanePid: existing.pane_pid,
      previousCommand: existing.command,
      previousCodexHome: existing.codex_home,
      casExpected: existing.tmux_target,
      casSocket: existing.tmux_socket,
      casPid: existing.pane_pid,
    };
  }

  const priorClosed = db
    .prepare(
      "SELECT actor_id, tmux_target, tmux_socket, pane_pid, command, codex_home FROM agents WHERE project_id = ? AND kind = ? AND status = 'closed' AND actor_id != '' ORDER BY id DESC LIMIT 1",
    )
    .get(project.id, LEAD_KIND) as
    | {
        actor_id: string;
        tmux_target: string;
        tmux_socket: string;
        pane_pid: string;
        command: string;
        codex_home: string;
      }
    | undefined;

  const insertedSocket = callerSocket();
  let result;
  try {
    result = db.transaction(() => {

      const info = db
        .prepare(
          "INSERT INTO agents (project_id, name, command, cwd, kind, parent_actor_id, tmux_target, tmux_socket, pane_pid) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          project.id,
          LEAD_NAME,
          command,
          project.path,
          LEAD_KIND,
          currentActor(),
          "",
          insertedSocket,
          "",
        );
      const agentId = Number(info.lastInsertRowid);
      const actorId = priorClosed?.actor_id ?? mintLeadActorId(agentId);
      db.prepare("UPDATE agents SET actor_id = ? WHERE id = ?").run(actorId, agentId);
      upsertActor(actorId, LEAD_NAME, LEAD_KIND);
      return { agentId, actorId };
    })();
  } catch (e) {

    throw asNameClash(e, LEAD_NAME);
  }

  return {
    agentId: result.agentId,
    actorId: result.actorId,
    previousTarget: priorClosed?.tmux_target ?? "",
    previousSocket: priorClosed?.tmux_socket ?? "",
    previousPanePid: priorClosed?.pane_pid ?? "",
    previousCommand: priorClosed?.command ?? "",
    previousCodexHome: priorClosed?.codex_home ?? "",
    casExpected: "",
    casSocket: insertedSocket,
    casPid: "",
  };
}

function reportMigrationResult(result: ReturnType<typeof migrateLegacyConfig>): void {
  if (result.notice) console.error(result.notice);
  for (const warning of result.warnings) console.error(`! ${warning}`);
}

let terminalWarningsShown = false;

function resolveTerminalAndWarn(config: { terminal: Terminal | null } | null): ReturnType<typeof resolveTerminal> {
  const warnings: string[] = [];
  const resolved = resolveTerminal(config, warnings);
  if (!terminalWarningsShown) for (const w of warnings) console.error(`! ${w}`);
  if (warnings.length > 0) terminalWarningsShown = true;
  return resolved;
}

function leadTerminal(previous: RowPaneIdentity, config: { terminal: Terminal | null } | null): Terminal {
  if (previous.tmux_target && rowOwnership(previous) === "live") return terminalOfRow(previous);
  return resolveTerminalAndWarn(config).terminal;
}

function rexLeadPane(project: Project, previous: RowPaneIdentity, envFlags: string[], launchCommand: string, codexHomeKey?: string, agentId?: number) {
  if (terminalOfRow(previous) === "rex" && rowOwnership(previous) === "live") {
    return { leadPane: previous.tmux_target, leadWindow: "", createdPane: false, leadSocket: previous.tmux_socket, leadPid: "" };
  }
  try {
    rexRefuseLead(); const placed = withWindowClaim(() => rexCreatePane({
      projectId: project.id, projectName: project.name, label: `${project.name}/lead`, cwd: project.path,
      env: envFromFlags(envFlags), argv: commandArgv(launchCommand), placement: "lead", retainOnExit: false, agentId,
    }));
    rexRefuseQuickExit(placed.target, rexServerOf(placed.socket));
    return { leadPane: placed.target, leadWindow: placed.window, createdPane: true, leadSocket: placed.socket, leadPid: placed.pid };
  } catch (e) {
    if (codexHomeKey) reapCodexHome(codexHomeKey);
    throw e;
  }
}

function unregisteredLeadRoot(path?: string): string | null {
  try {
    if (process.env.HIVE_PROJECT_LOCK === "1" && process.env.HIVE_AGENT_ID) return null;
    const dir = realpathSync(path ?? process.cwd());
    if (findProjectForDir(dir)) return null;
    return gitPrimaryRoot(dir) ?? dir;
  } catch {
    return null;
  }
}

async function cmdLead(argv: string[]): Promise<void> {
  const parsed = parseArgs(argv, { flags: ["--no-dashboard", "--detach"] });
  rejectUnknownFlags("lead", parsed, "--no-dashboard and --detach");
  const noDashboard = parsed.flags.has("--no-dashboard");
  const detach = parsed.flags.has("--detach");
  const path = parsed.positional[0];

  const previewRoot = unregisteredLeadRoot(path);
  if (previewRoot !== null) resolveTerminalAndWarn(loadProjectYml(previewRoot).config);
  let registrationNotice: string | null = null;
  try {
    const project = resolveProjectForWrite("hive lead", path, (text) => {
      registrationNotice = text;
    });
    const auditIdentity = captureQueenWriteIdentity(project.id);
    // Only rows running before this invocation began are leftovers, trust prompts included; a later `hive start` is not.
    const leftoverIds = new Set(runningCommandRows(project.id).map((row) => row.id));
    const { config, warnings, sources } = loadProjectYml(project.path);
    if (previewRoot !== project.path) resolveTerminalAndWarn(config);
    if (detach && (!process.stdin.isTTY || !process.stdout.isTTY)) {
      let untrusted: string | undefined;
      if (config?.lead && !isTrusted(project.id, "lead", config.lead, null, {})) untrusted = "lead";
      if (!untrusted && config) {
        untrusted = Object.entries(config.processes).find(
          ([name, proc]) =>
            proc.auto_start !== false && !isTrusted(project.id, name, proc.command, proc.dir, proc.env),
        )?.[0];
      }
      if (!untrusted && config?.completion_gate) {
        const gateTrust = completionGateTrust(config.completion_gate);
        if (!isTrusted(project.id, gateTrust.name, gateTrust.command, gateTrust.dir, gateTrust.env)) {
          untrusted = "completion gate";
        }
      }
      if (untrusted) {
        console.error(`hive lead: "${untrusted}" is not trusted; run hive lead <path> interactively once`);
        process.exitCode = 1;
        return;
      }
    }
    reportMigrationResult(migrateLegacyConfig());
    for (const w of warnings) console.log(`! ${w}`);
    const session = sessionName();
    const hooksPath = ensureLeadHooksFile(project.id, quietMessagingEnabled(config));
    let leadCommand = "claude";
    if (!config) {
      console.log(
        "No hive.yml here; starting a plain claude lead. Add a hive.yml to define project commands and a custom lead (run hive --help for the format).",
      );
    } else if (config.lead) {
      if (await ensureTrusted(project.id, "lead", config.lead, null, {})) {
        leadCommand = config.lead;
      } else {
        console.log("Using the default claude lead instead.");
      }
    }
    if (config?.completion_gate) {
      const gateTrust = completionGateTrust(config.completion_gate);
      await ensureTrusted(project.id, gateTrust.name, gateTrust.command, gateTrust.dir, gateTrust.env);
    }

    const leadHarness = harnessFor(leadCommand);
    let firstMessage = resolveFirstMessage(config, sources).message;
    if (firstMessage !== "" && !(await (await import("./kickoff.js")).kickoffGate(project.path)).ok) firstMessage = "";
    let promptSuffix = "";

    // Posture is rendered once, then delivered through whichever channel this harness has: a
    // claude lead gets it as --append-system-prompt-file below; a codex lead gets the identical
    // text as config.toml's developer_instructions, built after ensureLeadRow (it needs leadActorId).
    const { profile, rendered: renderedPosture, source: postureSource } = renderLeadPosture(config);
    if (profile && renderedPosture === null) {
      console.log(`! profile "${profile}" has no posture.md on this machine; starting without it.`);
    }

    if (leadHarness.needsHome) {
      // Wired below, once leadActorId is known - a codex lead's hooks/posture/triage all live in
      // its generated CODEX_HOME rather than as CLI flags on leadCommand (todo 575: briefDelivery
      // is CLI-flag shaped and codex has no such flags; its route is the home workers already use).
    } else if (!leadHarness.briefDelivery) {
      console.log("! lead command is not claude; skipping hooks.");
      if (renderedPosture !== null) {
        console.log(`! lead command is not claude; skipping profile "${profile}" posture.`);
      }
    } else {
      ({ command: leadCommand, promptSuffix } = appendClaudeLeadArgs({
        command: leadCommand,
        harness: leadHarness,
        projectId: project.id,
        projectName: project.name,
        hooksPath,
        sidebarPluginDir: leadSidebarEnabled(config) && leadHarness.name === "claude" ? crewPluginDir() : null,
        posture: renderedPosture,
        firstMessage,
      }));
      if (renderedPosture !== null) {
        console.log(`- profile: ${profile} (${postureSource} posture; see it with: hive posture)`);
      }
    }

    const windowName = project.name;
    const {
      agentId: leadAgentId,
      actorId: leadActorId,
      previousTarget,
      previousSocket,
      previousPanePid,
      previousCommand,
      previousCodexHome,
      casExpected,
      casSocket,
      casPid,
    } = ensureLeadRow(project, leadCommand);
    const previousIdentity = { tmux_target: previousTarget, tmux_socket: previousSocket, pane_pid: previousPanePid };

    // A fresh CODEX_HOME is built on every invocation, same as claude's hooks/posture files above -
    // cheap (a few KB; the codex-side plugins/cache bootstrap only materializes once a process
    // actually starts under it) and correct regardless of whether this invocation ends up creating
    // a pane or adopting one. Which home ends up orphaned - this one, or the previous invocation's -
    // is decided after createdPane is known, below.
    const leadEnv = leadIdentityEnv(leadActorId);
    let newCodexHomeKey: string | undefined;
    if (leadHarness.needsHome) {
      newCodexHomeKey = randomUUID();
      // Mirrors the worker path's own failure handling (src/tools/agents.ts:625-631): a home half
      // written (auth.json symlinked, then a missing interpreter or missing claude-plugin/ throws)
      // must not survive the throw, because nothing records newCodexHomeKey anywhere until the CAS
      // UPDATE below succeeds - an unrecorded key is unreapable by every other path in this file.
      let homeArgs: string[];
      let hooksWired: string[];
      let instructionLayers: string[];
      try {
        const home = ensureCodexHome({
          key: newCodexHomeKey,
          actorId: leadActorId,
          serverEnv: leadEnv,
          cwd: project.path,
          brief: renderedPosture ?? "",
          lead: true,
        });
        homeArgs = home.extraArgs;
        hooksWired = home.hooksWired;
        instructionLayers = home.instructionLayers;
      } catch (e) {
        reapCodexHome(newCodexHomeKey);
        throw e;
      }
      leadCommand += ` ${homeArgs.map(shellQuote).join(" ")}`;
      if (leadHarness.initialPromptArgs && firstMessage !== "") {
        promptSuffix = ` ${leadHarness.initialPromptArgs(firstMessage).map(shellQuote).join(" ")}`;
      }
      if (renderedPosture !== null) {
        console.log(`- profile: ${profile} (${postureSource} posture; see it with: hive posture)`);
      }
      const instructionsPhrase = codexInstructionsPhrase(instructionLayers);
      console.log(
        `- codex home: ${codexHomeDir(newCodexHomeKey)} (${hooksWired.join("/")} hooks wired)` +
          (instructionsPhrase ? ` (${instructionsPhrase})` : ""),
      );
    }

    const envFlags = buildEnvFlags({
      ...leadEnv,
      [FIRST_MESSAGE_SHA_ENV]: promptSuffix !== "" ? firstMessageDigest(firstMessage) : "",
      ...(newCodexHomeKey ? { CODEX_HOME: codexHomeDir(newCodexHomeKey) } : {}),
    });

    const launchCommand = leadCommand + promptSuffix;
    const terminal = leadTerminal(previousIdentity, config);
    const { leadPane, leadWindow, createdPane, leadSocket, leadPid } = terminal === "rex" ? rexLeadPane(project, previousIdentity, envFlags, launchCommand, newCodexHomeKey, leadAgentId) : { leadSocket: callerTmuxSocket(), leadPid: "", ...withWindowClaim(() => {
      let leadPane: string;
      let leadWindow: string;
      let createdPane: boolean;
      const started = ensureSession(session, project.path, { envFlags, command: launchCommand });
      if (started.created) {
        const claimed = claimInitialWindow(started, windowName, project.id);
        leadPane = claimed.pane;
        leadWindow = claimed.window;
        createdPane = true;
      } else {

        const foundWindow = findProjectWindow(session, project.id);

        // Only a pane the row provably owns is adopted; unknown or reissued gets a fresh pane, never the stranger's pid.
        const adopted =
          rowOwnership(previousIdentity) === "live" ? adoptableWindow(session, project.id, previousTarget) : null;
        if (adopted) {

          leadPane = previousTarget;
          leadWindow = adopted;
          createdPane = false;
        } else if (!foundWindow) {

          const fresh = createWindow(session, windowName, project.path, envFlags, launchCommand, project.id, detach);
          leadPane = fresh.pane;
          leadWindow = fresh.window;
          createdPane = true;
        } else {

          const firstPane = listPaneIds(foundWindow).split("\n")[0];
          leadPane = splitPane({ argv: [
            "split-window",
            "-b",
            ...(detach ? ["-d"] : []),
            "-P",
            "-F",
            "#{pane_id}",
            "-t",
            firstPane || foundWindow,
            "-c",
            project.path,
            ...envFlags,
            launchCommand,
          ] }).target;
          relayoutAfterPaneLeft(foundWindow);
          leadWindow = foundWindow;
          createdPane = true;
        }
      }
      return { leadPane, leadWindow, createdPane };
    }) };

    // The row may only claim a command hive just launched into a pane it made. On an adopt the
    // occupant is unknown, so the previous row's command stands (todo 507).
    const recordedCommand = createdPane ? leadCommand : previousCommand || leadCommand;
    if (!createdPane && previousCommand && previousCommand !== leadCommand) {
      console.log(
        `! adopted the existing lead pane, which is still running: ${previousCommand}\n` +
          `  the configured lead command is now: ${leadCommand}\n` +
          "  hive did not start that pane and cannot change what it runs, so the new command takes " +
          "effect only once the pane is restarted (close it, or agent_close the lead, then hive lead).",
      );
    }

    // Whichever home this invocation did NOT end up running the pane under is now orphaned: a
    // fresh pane runs under newCodexHomeKey and leaves the previous invocation's home behind; an
    // adopted pane keeps running under previousCodexHome and leaves the one just built unused. This
    // also reaps a stale codex home left over from a lead config that has since switched away from
    // codex, since createdPane's branch does not require leadHarness.needsHome to fire.
    const recordedCodexHome = createdPane ? (newCodexHomeKey ?? "") : previousCodexHome;

    const abandonClaim = () => {
      if (createdPane) {
        try {
          if (isRexTarget(leadPane)) rexClose(leadPane, rexServerOf(leadSocket));
          else waitForPaneEstablished(leadPane);
          if (!isRexTarget(leadPane)) killPane(leadPane);
        } catch {

        }
      }
      if (newCodexHomeKey) reapCodexHome(newCodexHomeKey);
    };
    if (!createdPane && rowOwnership(previousIdentity) !== "live") {
      abandonClaim();
      throw new Error(
        "The lead pane this `hive lead` was about to adopt no longer reads as the lead's own (its pane pid changed " +
          "or could not be verified), so nothing was recorded. Re-run `hive lead`; it will start a fresh pane.",
      );
    }
    const recordedPanePid = createdPane ? leadPid || panePidForRecord(leadPane) : previousPanePid;
    if (recordedPanePid === "") {
      abandonClaim();
      if (isRexTarget(leadPane)) {
        throw new Error(
          `Rex did not report a process id for the new lead block ${leadPane}, so it was closed rather than recorded: ` +
            "a lead row with no pid can never be verified as owning its block. Re-run `hive lead`.",
        );
      }
      throw new Error(
        `tmux did not report a process id for the new lead pane ${leadPane} (asked twice), so it was discarded ` +
          "rather than recorded: a lead row with no pane pid can never be verified as owning its pane. Re-run `hive lead`.",
      );
    }
    let wonRace: boolean;
    try {
      wonRace = db.transaction(() => {

        const updated = db
          .prepare(
            "UPDATE agents SET tmux_target = ?, tmux_socket = ?, pane_pid = ?, command = ?, codex_home = ?, " +
              "pane_started_at = CASE WHEN ? = 1 THEN strftime('%Y-%m-%d %H:%M:%f', 'now') ELSE pane_started_at END " +
              "WHERE id = ? AND tmux_target = ? AND tmux_socket = ? AND pane_pid = ? AND status = 'running'",
          )
          .run(
            leadPane,
            leadSocket,
            recordedPanePid,
            recordedCommand,
            recordedCodexHome,
            createdPane ? 1 : 0,
            leadAgentId,
            casExpected,
            casSocket,
            casPid,
          ).changes;
        if (updated === 0) return false;
        db.prepare(
          `UPDATE wakes SET deliver_pane = ?, held_at = NULL, held_reason = NULL
           WHERE ((${ACTIVE_TIMER_WHERE}) OR (${socketAwaitingWhere()})) AND deliver_actor = ?
             AND (? = 1 OR held_reason IS NULL OR held_reason NOT LIKE ?)`,
        ).run(leadPane, leadActorId, createdPane ? 1 : 0, `${HELD_REASON_UNCLASSIFIABLE_PANE_PREFIX}%`);
        confirmQueenWrite("hive lead", project.id, { detach }, {
          agent_id: leadAgentId,
          disposition: createdPane ? "started" : "adopted",
        }, auditIdentity);
        return true;
      })();
    } catch (e) {
      abandonClaim();
      throw e;
    }
    if (!wonRace) {
      abandonClaim();
      throw new Error(
        "Another `hive lead` won the race to record a live pane for this project's lead session (both saw the " +
          "same dead pane and both tried to replace it, or this row was closed by another process mid-restart). " +
          "Re-run `hive lead`; it will attach to the pane that invocation recorded.",
      );
    }

    if (createdPane && previousCodexHome && previousCodexHome !== recordedCodexHome) {
      reapCodexHome(previousCodexHome);
    }
    if (!createdPane && newCodexHomeKey && newCodexHomeKey !== previousCodexHome) {
      reapCodexHome(newCodexHomeKey);
    }

    if (createdPane) {
      if (terminal === "tmux") armLeadPaneExitedHook();
      clearLeftoverProcesses(project, config, leftoverIds);
    } else if (terminal === "tmux" && !leadPaneExitedHookArmed()) {
      console.log(
        `! this tmux server carries no ${LEAD_PANE_EXITED_HOOK} backstop and hive arms one only on a pane it created, ` +
          "so this project's processes will outlive a crash here. Clear them with: hive stop --all",
      );
    }

    if (config) {
      for (const [name, proc] of Object.entries(config.processes)) {
        if (!proc.auto_start) {
          console.log(`- ${name}: defined, auto_start off (start with: hive start "${name}")`);
          continue;
        }
        const trusted = await ensureTrusted(project.id, name, proc.command, proc.dir, proc.env);
        const result = startYmlCommand(project, name, proc, config, trusted);
        if (trusted) console.log(`- ${name}: ${renderStart(result)}`);
      }
    }

    if (registrationNotice) {
      console.error(registrationNotice);
      registrationNotice = null;
    }

    if (detach) {
      console.log(`LEAD_PANE=${leadPane}`);
      console.log(`ATTACH_COMMAND=hive attach ${shellQuote(project.path)}`);
      return;
    }
    if (!noDashboard) maybeOpenDashboard(project, !!config?.dashboard);
    if (terminal === "rex") {
      console.log(`- lead: Rex block ${leadPane} in tab "${project.name}"`);
      return focusRexLead(leadPane, leadSocket);
    }
    attach(session, project, leadWindow);
  } catch (e) {

    if (registrationNotice) console.error(registrationNotice);
    throw e;
  }
}

function publishQueenYml(home: string): void {
  const yml = join(home, "hive.yml");
  const staged = join(home, `.hive.yml.${process.pid}.${randomUUID()}`);
  writeFileSync(staged, `profile: ${QUEEN_PROFILE}\n`, { flag: "wx" });
  try {
    linkSync(staged, yml);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  } finally {
    unlinkSync(staged);
  }
  if (lstatSync(yml).isSymbolicLink()) {
    throw new Error(`hive queen: ${yml} is a symlink. The queen's config must be a real file; remove the link and run hive queen again.`);
  }
  const { config } = loadProjectYml(home);
  if (activeProfile(config) !== QUEEN_PROFILE) {
    throw new Error(
      `hive queen: ${yml} already exists and does not select "profile: ${QUEEN_PROFILE}". hive will not ` +
        "overwrite it. Add that line yourself, or move the file away and run hive queen again.",
    );
  }
}

async function cmdQueen(argv: string[]): Promise<void> {
  const parsed = parseArgs(argv, { flags: ["--no-dashboard"] });
  rejectUnknownFlags("queen", parsed, "--no-dashboard");
  if (parsed.positional.length > 0) {
    console.error(`hive queen: takes no path. The queen lives in the data dir (${queenHomeDir()}).`);
    process.exit(1);
  }
  if (process.env.HIVE_PROJECT_LOCK === "1" || agentProjectPin() != null) {
    throw new Error(
      "hive queen: this session is locked to its own project (HIVE_PROJECT_LOCK=1), so it cannot create or " +
        "start the queen. Run hive queen from your own terminal.",
    );
  }
  const home = queenHomeDir();
  let existing: ReturnType<typeof lstatSync> | null = null;
  try {
    existing = lstatSync(home);
  } catch {
    existing = null;
  }
  if (existing?.isSymbolicLink() || (existing && !existing.isDirectory())) {
    throw new Error(
      `hive queen: ${home} exists and is not a plain directory. The queen's home must be a real directory ` +
        "inside the data dir; move it away and run hive queen again.",
    );
  }
  const existingYml = join(home, "hive.yml");
  const ymlIsFile = existing?.isDirectory() === true && (() => {
    try {
      return lstatSync(existingYml).isFile();
    } catch {
      return false;
    }
  })();
  resolveTerminalAndWarn(ymlIsFile ? loadProjectYml(home).config : null);
  mkdirSync(home, { recursive: true });
  publishQueenYml(home);
  const queen = addProject(home, "queen");
  generateQueenDashboardNow();
  if (!parsed.flags.has("--no-dashboard")) maybeOpenQueenDashboard(queen);
  await cmdLead([home, ...parsed.flags]);
}

const hiveYmlTemplate = (rex: boolean): string => `# hive project config. Read by \`hive lead\` from the project root.
# Commands defined here run only after a one-time interactive approval,
# and re-require it whenever they change.

# placement: split              # placement for workers and visible processes: split (panes) or
                                # window (tabs)

# layout: main-vertical         # pane arrangement for placement: split.
                                # tiled (default) | main-vertical | main-horizontal
                                # | even-horizontal | even-vertical.
                                # main-* gives the lead half the window.

# lead: claude --model opus     # custom command for the lead window (default: claude)

# terminal: tmux                # tmux (default) | rex, read when a lead starts; HIVE_TERMINAL wins
# workers: shown                # shown (default) | hidden: how new workers start
# retile: true                  # Rex only: true (default) re-tiles the lead's tab on split changes

# agents: [claude, codex]       # crew harness pool; the first entry is the default

# lead_branches: [main, master] # branches where a session gets hive's kickoff
# first_message: "..."         # a lead's first turn; absent or "" sends none

# context_checkpoint_percent: null # unset means off; integer 1-100 to enable
# completion_gate: null       # optional project todo check; null keeps it disabled

# lead_turn_budget: {warn: 300, stop: 600} # optional thresholds; auto_handoff defaults on

# dashboard: true               # write .hive/dashboard.html (default: false)

# lead_sidebar: false           # disable the crew pane in a claude lead; restart the lead

# quiet_messaging: false       # use typed wakes and worker messages instead of one row; restart the lead

# vars:                         # substituted into the profile runbook
#   repo: owner/name            # {{repo}}
#   ticket_prefix: DEVX         # sections needing it drop when it is unset
#   install: npm install
#   start_command: /jira-start
#   check: npm run lint && npx tsc --noEmit   # what a worker runs before
                                              # reporting done; gates only,
                                              # no suite (suite_command is that)
#   check: ./vendor/bin/pint --test && ./vendor/bin/phpstan   # a PHP stack's
#   test_command: npm test -- test/foo.test.mjs   # scoped check for one change
#   suite_command: npm test     # full suite; one run at a time, lead's slot
#   verify_command: npm run build && node dist/cli.js --version   # exercises the real outcome
#   review_command: /review     # a fresh-context reviewer, if your harness has one
#   worker_model: sonnet        # the cheaper tier workers spawn on
#   ci: weekly                  # absent: CI runs on push/PR. weekly: CI runs
                                # on schedule + dispatch only, and the local
                                # full suite gates the merge

# processes:
#   npm:dev: npm run dev        # shorthand; auto-starts with the session
#   typecheck:                  # expanded form
#     command: npx tsc --watch --preserveWatchOutput
#     dir: ./packages/api       # relative to the project root
#     auto_start: false         # start manually with: hive start typecheck
${rex ? `#     wait_for_port: 3000       # hive start waits for this port; true waits for any
` : ""}#     visible: false            # tile it in one <project>/processes window instead of
#                               # following placement: above; hive show/hide move it (default true)
#     env:
#       NODE_ENV: development
`;

const RUNBOOK_TEMPLATE = `RUNBOOK — standing instructions for this project's lead session.

This pad is the durable operating manual. Read it whenever the human opens
the day ("good morning", "let's triage") or asks you to orchestrate work.
Live state belongs in the "board" pad and the todos, not here.

FIRST RUN (delete this section once done)
This runbook is a starter template. Before dispatching any real work,
interview the human and rewrite every section to fit this project. Ask:
- How does work arrive? Tickets, ad-hoc requests, PR reviews, planning?
- What are the branch, commit, and PR rules? What may the lead itself do?
- Where do worktrees live, and what does a fresh one need (installs, env)?
- How do workers verify their work before a lane is called done?
- What must never happen without explicit human approval?
Rewrite the sections below from the answers, keep the whole pad short
(every read costs tokens), then delete this section.

THE ONE RULE
<the invariant that always holds, e.g. "every commit goes through a PR;
the lead stays on main and never commits">

LANES
<the kinds of work and how each one runs, e.g.
- ticket (commits): worktree + ticket branch, one worker, PR at the end
- ad-hoc task (commits): worktree + slug branch, commit, PR
- review (no commits): worker drafts the review, the human posts it
- planning: interview first, plan to a pad, seed todos with blockers>

WORKTREES
<where they live, what setup a fresh one needs, when to remove them>

MORNING TRIAGE
1. Read the "board" pad, then todo_list(status="open") for the queue.
2. <project checks: PR queue, ticket tracker, CI state>
3. Update the board, agree the day's lanes with the human, then dispatch
   per help(topic="workflow").

BOARD DISCIPLINE
The "board" pad is the live picture of the work. Update it the moment
tasks change: a todo is created, re-scoped, blocked, or completed; a
worker starts or finishes a lane; something lands in "waiting on human".
A stale board is worse than no board. Keep it small: active work-streams
and their worktree, todo, and worker ids. At day end, pad_archive the old
board and write a fresh "board" carrying forward only what is still live.
History stays readable with pad_list(include_archived=true).

STANDING RULES
- Do not poll workers. With more than one running, set
  wake_when_idle(scope="project") once and go quiet: it reports each worker
  as it finishes and keeps watching. The agents=[...] form is a one-shot and
  stops watching the rest after the first finish.
- Read real diffs and agent_output before calling a lane done.
- Record decisions in pads or todo comments; sessions die, the store lives.
- Anything outward-facing (pushes, published PRs, posted reviews) waits
  for explicit human approval.
`;

const BOARD_TEMPLATE = `BOARD — live state for this project. Keep it small and current.

Update this pad whenever tasks change: todos created, re-scoped, blocked,
or completed; lanes started or finished. At day end, archive it and write
a fresh "board" carrying forward only what is still live.

TODAY
<the day's agreed lanes, one line each: worker, worktree, todo ids, status>

WAITING ON HUMAN
<approvals, answers, or reviews the crew is blocked on>

NEXT UP
<dispatchable todos worth starting when a lane frees>
`;

const pluginLinkPath = () => join(claudeConfigDir(), "skills", "hive");

const displayLinkPath = () => {
  const path = pluginLinkPath();
  const fromHome = join(homedir(), ".claude", "skills", "hive");
  return path === fromHome ? "~/.claude/skills/hive" : path;
};

function pluginInstallState(): { state: "missing" | "linked" | "elsewhere"; target?: string } {
  let target: string;
  try {
    target = realpathSync(pluginLinkPath());
  } catch {
    return { state: "missing" };
  }
  let expected: string;
  try {
    expected = realpathSync(join(checkoutRoot, "claude-plugin"));
  } catch {
    return { state: "elsewhere", target };
  }

  return target === expected ? { state: "linked" } : { state: "elsewhere", target };
}

const PROFILE_BLURBS: Record<string, string> = {
  orchestration: "a lead that plans and delegates to workers in tmux",
  simple: "one session doing the work itself; hive is shared memory",
  [NO_PROFILE]: "project-only; hive seeds a runbook pad you fill in",
};

async function askForProfile(): Promise<string | null> {

  const options = [...profileNames(), NO_PROFILE];
  console.log(`\nA profile is a set of standing instructions shared across projects.
It gives the lead its posture and this project a runbook you can edit.`);
  options.forEach((name, i) => console.log(`  ${i + 1}) ${name.padEnd(15)} ${PROFILE_BLURBS[name] ?? ""}`));

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(`Profile for this project? [1-${options.length}, default 1] `)).trim();
  rl.close();
  if (answer === "") return options[0] ?? null;
  const index = Number(answer);
  if (Number.isInteger(index) && index >= 1 && index <= options.length) return options[index - 1];
  if (options.includes(answer)) return answer;
  console.log(`Not one of the options; leaving the profile unset. Re-run hive init to pick one.`);
  return null;
}

function writeProfileKey(ymlPath: string, profile: string): void {
  const existing = readFileSync(ymlPath, "utf8");
  const block = `\n# Standing instructions for this project (hive profile list).\nprofile: ${profile}\n`;
  writeFileSync(ymlPath, existing.endsWith("\n") ? existing + block : `${existing}\n${block}`);
}

async function cmdInit(argv: string[]): Promise<void> {
  const parsed = parseArgs(argv, { flags: ["--no-profile"], valued: ["--profile"] });
  rejectUnknownFlags("init", parsed, "--profile <name> and --no-profile");
  requireFlagValues("init", parsed);

  const noProfile = parsed.flags.has("--no-profile");
  const profileFlag = noProfile || parsed.values.has("--profile");
  const path = parsed.positional[0];
  let chosen: string | null = noProfile ? NO_PROFILE : null;
  if (parsed.values.has("--profile")) {
    const value = parsed.values.get("--profile");
    if (!value || value.startsWith("--")) {
      console.log("Usage: hive init [path] [--profile <name> | --no-profile]");
      process.exit(1);
    }
    if (value !== NO_PROFILE && !profileExists(value)) {
      console.log(`No profile named "${value}". Available: ${profileNames().join(", ")}, none`);
      process.exit(1);
    }
    chosen = value;
  }

  let project: Project;
  let registration: string | null = null;
  let target: string | null = null;
  let newlyRegistered = false;
  if (agentProjectPin() != null) {
    project = resolveProject(path);
  } else {
    try {
      target = realpathSync(path ?? process.cwd());
    } catch {
      throw new Error(`Path does not exist: ${path}`);
    }
    process.chdir(target);
    registration = gitPrimaryRoot(target) ?? target;
    let homePath: string;
    try {
      homePath = realpathSync(homedir());
    } catch {
      homePath = homedir();
    }
    if (registration === homePath || registration === "/") {
      console.log(
        `hive init: ${registration} is a home directory, not a project; every directory under it would resolve to it. Run hive init inside the project.`,
      );
      process.exit(1);
    }
    const existing = getProjectByPath(registration);
    assertQueenCrossProjectWrite("hive init", existing?.id ?? null, {});
    project = existing ?? addProject(registration);
    newlyRegistered = existing == null;
  }
  console.log(
    newlyRegistered
      ? `Project: ${project.name} (${project.path}) - registered`
      : `Project: ${project.name} (${project.path})`,
  );
  if (registration != null && target !== registration) {
    console.log(`  (the checkout root for ${target})`);
  }
  if (newlyRegistered) {
    const ancestor = registeredAncestor(registration!);
    if (ancestor != null) {
      console.log(
        `  note: "${ancestor.name}" (${ancestor.path}) is registered above this directory; hive resolves the deepest registration, so sessions here belong to ${project.name}.`,
      );
    }
  }
  if (path == null && newlyRegistered) console.error(registrationNoticeText(project));

  const ymlPath = join(project.path, "hive.yml");
  const ymlExists = existsSync(ymlPath);
  const loaded = loadProjectYml(project.path);
  const projectProfileSet = ymlExists && loaded.sources.profile === "project";
  const already = projectProfileSet ? loaded.config?.profile ?? null : null;
  let inheritedProfile = false;

  if (already != null) {
    if (chosen != null && chosen !== already) {
      console.log(`- hive.yml: already set to "profile: ${already}"; edit it by hand to change it`);
    }
    chosen = already;
  } else if (projectProfileSet && !profileFlag) {
    chosen = null;
  } else if (!projectProfileSet && !profileFlag && loaded.config?.profile != null) {
    chosen = loaded.config.profile;
    inheritedProfile = loaded.sources.profile === "global";
  } else if (chosen == null && process.stdin.isTTY && process.stdout.isTTY) {
    chosen = await askForProfile();
  }

  if (!ymlExists) {
    writeFileSync(ymlPath, hiveYmlTemplate(rexActive()) + (chosen && !inheritedProfile ? `\nprofile: ${chosen}\n` : ""));
    console.log(`- hive.yml: created${chosen ? ` with profile: ${chosen}` : ""}`);
  } else if (already == null && chosen != null && !inheritedProfile) {
    writeProfileKey(ymlPath, chosen);
    console.log(`- hive.yml: added profile: ${chosen}`);
  } else {
    console.log(`- hive.yml: already exists${already ? ` (profile: ${already})` : ""}, left untouched`);
  }

  const usingProfile = chosen != null && chosen !== NO_PROFILE;
  if (usingProfile) {
    console.log(`- runbook: from profile "${chosen}" (read it with: hive runbook)`);
  } else {
    const padId = createPad(project.id, "runbook", RUNBOOK_TEMPLATE, []);
    console.log(
      padId == null
        ? "- runbook pad: already exists, left untouched"
        : `- runbook pad: seeded starter template (pad ${padId})`,
    );
  }

  const boardId = createPad(project.id, "board", BOARD_TEMPLATE, []);
  console.log(
    boardId == null
      ? "- board pad: already exists, left untouched"
      : `- board pad: seeded starter template (pad ${boardId})`,
  );

  console.log("- .hive/: hive writes generated output here (the dashboard); ignore it in .gitignore or your global excludes.");
  console.log("  hive.yml is meant to be committed.");
  const gitignorePath = join(project.path, ".gitignore");
  if (process.stdin.isTTY && process.stdout.isTTY && existsSync(gitignorePath)) {
    const gitignore = readFileSync(gitignorePath, "utf8");
    const hasHiveIgnore = gitignore.split(/\r?\n/).some((line) => [".hive/", ".hive", "/.hive/", "/.hive"].includes(line));
    if (!hasHiveIgnore) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      const answer = (await rl.question("Append `.hive/` to .gitignore? [y/N] ")).trim().toLowerCase();
      rl.close();
      if (answer === "y") {
        writeFileSync(gitignorePath, `${gitignore}${gitignore.endsWith("\n") ? "" : "\n"}.hive/\n`);
        console.log("- .gitignore: added .hive/");
      } else {
        console.log("- .gitignore: left untouched");
      }
    }
  }

  if (chosen == null) {
    console.log(`\nNo profile set (nothing was asked, since this is not an interactive terminal).
Pick one later with: hive init --profile <name>   (hive profile list shows them)
or decide against it with: hive init --no-profile`);
  }

  if (usingProfile) {
    const plugin = pluginInstallState();
    if (plugin.state === "linked") {
      console.log(`\nSession-start kickoff: already installed for this machine, nothing to do.
Check what a session here would get with: hive kickoff --explain`);
    } else if (plugin.state === "elsewhere") {
      console.log(`\n! ${displayLinkPath()} resolves to ${plugin.target}, not this checkout.
Sessions here run THAT hive's kickoff. Repoint it if this checkout is the one you use:
  rm ${displayLinkPath()} && ln -s ${join(checkoutRoot, "claude-plugin")} ${displayLinkPath()}`);
    } else {
      console.log(`\nOptional, once per machine (not per project): let a session in this project
start with hive's live state already loaded.
  ln -s ${join(checkoutRoot, "claude-plugin")} ${displayLinkPath()}`);
    }
    console.log(`\nNext: run \`hive\` here. The lead starts with the "${chosen}" posture in its
system prompt; \`hive runbook\` is the process it follows. Fork the runbook to
make it yours: hive profile fork ${chosen} runbook.md`);
  } else {
    console.log(`\nNext: run \`hive\` here and tell the lead "good morning, let's triage".
The runbook's first-run section has the lead interview you and tailor
itself to this project before any real work runs.`);
  }
}

const NO_RUNBOOK_PAD_MESSAGE = `is on "profile: none" but has no runbook pad. Create one with: hive init`;

function cmdRunbook(path?: string): void {
  const project = resolveProjectForRead("runbook", path);
  const { config, warnings } = loadProjectYml(project.path);
  for (const w of warnings) console.log(`! ${w}`);
  const profile = activeProfile(config);

  if (!profile) {
    const pad = getActivePadByName(project.id, "runbook");
    if (pad) {
      process.stdout.write(withTrailingNewline(pad.content));
      return;
    }
    console.log(
      config?.profile === NO_PROFILE
        ? `This project ${NO_RUNBOOK_PAD_MESSAGE}`
        : `This project has no profile. Add "profile: <name>" to hive.yml (hive profile list) or run hive init.`,
    );
    process.exit(1);
  }

  const vars = mergedProjectVars(config);
  const rendered = renderProfileFile(profile, "runbook.md", vars);
  if (rendered == null) {
    console.log(`Profile "${profile}" has no runbook.md on this machine. Profiles hive can see: ${profileNames().join(", ") || "none"}`);
    process.exit(1);
  }
  process.stdout.write(withTrailingNewline(rendered));
}

function cmdPosture(path?: string): void {
  const project = resolveProjectForRead("posture", path);
  const { config, warnings } = loadProjectYml(project.path);
  for (const w of warnings) console.log(`! ${w}`);
  const profile = activeProfile(config);
  if (!profile) {
    console.log(
      `This project has no profile, so its lead starts with no posture. Add "profile: <name>" to hive.yml (hive profile list) or run hive init.`,
    );
    process.exit(1);
  }
  const vars = mergedProjectVars(config);
  const rendered = renderProfileFile(profile, "posture.md", vars);
  if (rendered == null) {
    console.log(`Profile "${profile}" has no posture.md on this machine, so the lead starts without one.`);
    process.exit(1);
  }
  process.stdout.write(withTrailingNewline(rendered));
}

function profileUsage(): never {
  console.log(`Usage:
  hive profile list                            profiles hive can see, and where each file comes from
  hive profile path <name> [file]              where a profile's files resolve to
  hive profile fork <name> [file]              copy hive's default into ${userProfilesDir()} to edit
  hive profile create <name> [--from <other>]  start a new profile
  hive profile read <file> [--profile <name>]  resolve, render vars, print any .md a profile has;
                                                defaults to this project's profile and vars

Files in a profile: ${PROFILE_FILES.join(", ")}, plus anything else a fork carries (see hive profile list)`);
  process.exit(1);
}

function asProfileFile(value: string | undefined): ProfileFile | undefined {
  if (value == null) return undefined;
  if (!(PROFILE_FILES as readonly string[]).includes(value)) {
    console.log(`Unknown profile file "${value}". Files are: ${PROFILE_FILES.join(", ")}`);
    process.exit(1);
  }
  return value as ProfileFile;
}

function profileDriftText(f: ProfileFileStatus): { rewrite: boolean; text: string } | null {
  if (!f.upstreamMoved) return null;
  const pct = f.divergence != null ? Math.round(f.divergence * 100) : null;
  if (f.divergence != null && f.divergence >= REWRITE_THRESHOLD) {
    return { rewrite: true, text: `${f.file} is a ${pct}% rewrite of hive's default, not an edited copy of it` };
  }
  return {
    rewrite: false,
    text: `hive's default ${f.file} changed since you forked it${pct != null ? ` (${pct}% diverged)` : ""}`,
  };
}

const PROFILE_SIZE_WARNING_BYTES = 25600;

function profileRenderedBytes(name: string, file: string, vars: Record<string, string>): number | null {
  const rendered = renderProfileFile(name, file, vars);
  return rendered == null ? null : Buffer.byteLength(withTrailingNewline(rendered), "utf8");
}

function profileSizeAdvisory(name: string, file: string): string {
  return (
    `${name}/${file}: rendered size exceeds ${PROFILE_SIZE_WARNING_BYTES} bytes. A harness may persist tool output ` +
    "over about 30KB and show only a short preview. Split into smaller profile files read with hive profile read, " +
    "or redirect hive profile read to a file and read by section."
  );
}

function cmdProfile(argv: string[]): void {
  const [sub, ...rest] = argv;
  if (sub?.startsWith("-")) rejectUnknownFlags("profile", parseArgs(argv, {}), "none");

  try {
    switch (sub) {
      case undefined:
      case "list": {
        const parsed = parseArgs(rest, {});
        rejectUnknownFlags("profile list", parsed, "none");
        const names = profileNames();
        if (names.length === 0) {
          console.log("No profiles found. hive ships orchestration and simple; check your install.");
          return;
        }

        const here = findProjectForCwd();
        const hereConfig = here ? loadProjectYml(here.path).config : null;
        const current = here ? activeProfile(hereConfig) : null;
        const listVars = mergedProjectVars(hereConfig);
        const statuses = names.map((profile) => profileStatus(profile));
        const fileWidth = Math.max(11, ...statuses.flatMap((s) => s.files.map((f) => f.file.length)));
        for (const [i, profile] of names.entries()) {
          const status = statuses[i];
          console.log(`${profile === current ? "*" : " "} ${profile}`);
          for (const f of status.files) {
            const drift = profileDriftText(f);
            const bytes = profileRenderedBytes(profile, f.file, listVars);
            const size = bytes == null ? "[rendered size unavailable]" : `[${bytes} rendered bytes]`;
            console.log(`    ${f.file.padEnd(fileWidth)} ${f.source.padEnd(7)} ${f.path}${drift ? `   (${drift.text})` : ""} ${size}`);
            if (bytes != null && bytes > PROFILE_SIZE_WARNING_BYTES) console.log(`      ${profileSizeAdvisory(profile, f.file)}`);
          }
        }
        if (current) console.log(`\n* is this project's profile.`);
        return;
      }
      case "path": {
        const parsed = parseArgs(rest, {});
        rejectUnknownFlags("profile path", parsed, "none");
        const name = parsed.positional[0];
        if (!name) profileUsage();
        if (!profileExists(name)) {
          console.log(`No profile named "${name}". List them with: hive profile list`);
          process.exit(1);
        }
        const only = asProfileFile(parsed.positional[1]);
        for (const file of only ? [only] : PROFILE_FILES) {
          const resolved = resolveProfileFile(name, file);
          if (resolved) console.log(resolved.path);
        }
        return;
      }
      case "fork": {
        const parsed = parseArgs(rest, {});
        rejectUnknownFlags("profile fork", parsed, "none");
        const name = parsed.positional[0];
        if (!name) profileUsage();
        const { copied, skipped } = forkProfile(name, asProfileFile(parsed.positional[1]));
        for (const file of copied) console.log(`forked ${file} -> ${join(userProfilesDir(), name, file)}`);
        for (const file of skipped) console.log(`kept your ${file} (already forked)`);
        if (copied.length === 0 && skipped.length === 0) console.log(`Profile "${name}" ships no files to fork.`);
        return;
      }
      case "create": {
        const parsed = parseArgs(rest, { valued: ["--from"] });
        rejectUnknownFlags("profile create", parsed, "--from <other>");
        requireFlagValues("profile create", parsed);
        const name = parsed.positional[0];
        if (!name) profileUsage();
        const from = parsed.values.get("--from");
        const dir = createProfile(name, from);
        console.log(`Created ${dir}`);
        console.log(`Use it with "profile: ${name}" in a project's hive.yml.`);
        return;
      }
      case "read": {
        const parsed = parseArgs(rest, { valued: ["--profile"] });
        rejectUnknownFlags("profile read", parsed, "--profile <name>");
        requireFlagValues("profile read", parsed);
        const override = parsed.values.get("--profile");
        const file = parsed.positional[0];
        if (!file) profileUsage();

        let profileName: string;
        let vars: Record<string, string>;
        if (override != null) {
          profileName = override;
          const here = findProjectForCwd();
          vars = mergedProjectVars(here ? loadProjectYml(here.path).config : null);
        } else {
          const project = resolveProjectForRead("profile read");
          const { config, warnings } = loadProjectYml(project.path);
          for (const w of warnings) console.log(`! ${w}`);
          const active = activeProfile(config);
          if (!active) {
            console.log(`This project has no profile. Add "profile: <name>" to hive.yml (hive profile list) or run hive init.`);
            process.exit(1);
          }
          profileName = active;
          vars = mergedProjectVars(config);
        }

        const rendered = renderProfileFile(profileName, file, vars);
        if (rendered == null) {
          const present = profileFileNames(profileName);
          console.log(
            `No readable "${file}" for profile "${profileName}". Files present: ${present.length > 0 ? present.join(", ") : "none"}`,
          );
          process.exit(1);
        }
        process.stdout.write(withTrailingNewline(rendered));
        return;
      }
      default:
        profileUsage();
    }
  } catch (e) {
    if (e instanceof ProfileError) {
      console.log(errorMessage(e));
      process.exit(1);
    }
    throw e;
  }
}


const DASHBOARD_OPENED_KV_KEY = "hive:dashboard_opened";

const DASHBOARD_OPENED_TTL_SECONDS = 8 * 60 * 60;

function maybeOpenDashboard(project: Project, dashboardEnabled: boolean): void {
  if (process.platform !== "darwin") return;
  if (!dashboardEnabled) return;

  const dashboardFile = resolveDashboardFile(project.path);
  if (dashboardFile === null) return;

  if (!existsSync(dashboardFile)) return;

  if (!dashboardFileContained(dashboardFile, project.path)) return;

  openDashboardOnce(project, dashboardFile);
}

function maybeOpenQueenDashboard(project: Project): void {
  if (process.platform !== "darwin") return;
  const dashboardFile = join(project.path, "dashboard.html");
  try {
    if (!existsSync(dashboardFile) || !dashboardFileContained(dashboardFile, project.path)) return;
  } catch {
    return;
  }
  openDashboardOnce(project, dashboardFile);
}

function openDashboardOnce(project: Project, dashboardFile: string): void {
  const actor = currentActor();
  const claim = db
    .prepare(
      `INSERT INTO kv (project_id, key, value, updated_by, expires_at)
       VALUES (?, ?, ?, ?, datetime('now', printf('+%d seconds', ?)))
       ON CONFLICT(project_id, key) DO UPDATE SET
         value = excluded.value, updated_by = excluded.updated_by,
         updated_at = datetime('now'), expires_at = excluded.expires_at
       WHERE kv.expires_at IS NOT NULL AND kv.expires_at < datetime('now')`,
    )
    .run(project.id, DASHBOARD_OPENED_KV_KEY, JSON.stringify(true), actor, DASHBOARD_OPENED_TTL_SECONDS);
  if (claim.changes === 0) return;

  try {

    execFileSync("open", [pathToFileURL(dashboardFile).href], { stdio: "ignore", timeout: 10000 });
  } catch {

    db.prepare("DELETE FROM kv WHERE project_id = ? AND key = ?").run(project.id, DASHBOARD_OPENED_KV_KEY);
  }
}

function focusRexLead(target: string, socket: string): void {
  let focus: ReturnType<typeof rexFocus>;
  try {
    focus = rexFocus(target, rexServerOf(socket));
  } catch (e) {
    console.error(`hive: could not focus the lead's Rex block ${target}: ${errorMessage(e)}`);
    process.exitCode = 1;
    return;
  }
  if (!focus.focused) {
    console.error(`hive: the lead's Rex block ${target} is not in a tab, so it could not be focused (${focus.hint}).`);
    process.exitCode = 1;
  } else if (focus.selected) {
    console.log(`- focused the lead: ${focus.hint}`);
  } else {
    console.log(`- focused the lead, but no Rex app switched to it (Remote Control is off, or no app answered). Open: ${focus.hint}`);
  }
}

function liveTmuxLead(projectId: number): boolean {
  const row = db
    .prepare(
      `SELECT tmux_target, tmux_socket, pane_pid FROM agents
        WHERE project_id = ? AND kind = 'lead' AND status = 'running' AND tmux_target NOT LIKE 'block:%' ORDER BY id DESC LIMIT 1`,
    )
    .get(projectId) as RowPaneIdentity | undefined;
  return !!row && rowOwnership(row) === "live";
}

function cmdAttach(argv: string[]): void {
  const parsed = parseArgs(argv, {});
  rejectUnknownFlags("attach", parsed, "none");
  const path = parsed.positional[0];
  const project = resolveProjectForWrite("hive attach", path);
  const { config } = loadProjectYml(project.path);
  maybeOpenDashboard(project, !!config?.dashboard);
  const rexLead = rexProjectLead(project.id);
  const rexOwnership = rexLead ? observeRowOwnership(rexLead) : null;
  if (rexLead && rexOwnership === "live") return focusRexLead(rexLead.tmux_target, rexLead.tmux_socket);
  if (resolveTerminal(config).terminal === "rex" && !liveTmuxLead(project.id)) {
    console.error(
      rexOwnership === "probe-failed"
        ? `hive attach: Rex could not be probed, so hive cannot tell whether project "${project.name}"'s Rex lead is running. Nothing was focused.`
        : `hive attach: project "${project.name}" has no running Rex lead to focus. Start one with: hive lead ${shellQuote(project.path)}`,
    );
    process.exit(1);
  }
  const session = sessionName();

  const window = withWindowClaim(() => {
    const started = ensureSession(session, project.path, { bare: true });
    if (started.created) {
      configureHiveWindow(started.window, true, project.id);
      renameWindow(started.window, project.name);
      return started.window;
    }
    const found = findProjectWindow(session, project.id);
    if (found) return found;

    const created = createBareWindow([
      "new-window", "-P", "-F", "#{session_name}:#{window_id}",
      "-t", `=${session}`, "-n", project.name, "-c", project.path,
    ]);
    configureHiveWindow(created, true, project.id);
    return created;
  });
  attach(session, project, window);
}

async function cmdStart(argv: string[]): Promise<void> {
  const parsed = parseArgs(argv, {});
  rejectUnknownFlags("start", parsed, "none");

  const name = parsed.positional[0];
  const path = parsed.positional[1];
  if (!name) {
    console.log("Usage: hive start <process> [path]");
    process.exit(1);
  }
  const project = resolveProjectForWrite("hive start", path);
  const { config, warnings } = loadProjectYml(project.path);
  for (const w of warnings) console.log(`! ${w}`);
  const proc = config?.processes[name];
  if (!proc) {
    console.log(processNotDefined(config, name));
    process.exit(1);
  }
  const trusted = await ensureTrusted(project.id, name, proc.command, proc.dir, proc.env);
  const result = startYmlCommand(project, name, proc, config, trusted);
  let ports = "";
  if (result.status === "started" && proc.wait_for_port != null) {
    const row = runningCommandRow(project.id, name);
    if (row && isRexTarget(row.tmux_target)) ports = awaitStartedPorts(row, proc.wait_for_port);
    else if (row) console.log(`${name}: ${WAIT_FOR_PORT_ON_TMUX}`);
  }
  if (trusted) console.log(`${name}: ${renderStart(result)}${ports}`);
  if (!trusted || result.status === "failed" || result.status === "refused") process.exitCode = 1;
}

function processNotDefined(config: ProjectYml | null, name: string): string {
  const known = Object.keys(config?.processes ?? {});
  return known.length > 0
    ? `No process "${name}" in hive.yml. Defined: ${known.join(", ")}`
    : "This project has no hive.yml processes.";
}

const CANNOT_TELL_WHERE = (name: string) =>
  `${name}: tmux could not be probed, so hive cannot tell where its pane is`;

type VisibilityVerb = "show" | "hide" | "peek";
type BlockRow = { name: string; tmux_target: string; tmux_socket: string; pane_pid: string };
type VisibilityHit = { project: Project; name: string; config: ProjectYml | null; target: string; worker: boolean };

const WORKERS_NEED_REX = "hiding workers needs terminal: rex";

function runningWorkerRows(projectId: number, name?: string): BlockRow[] {
  return db
    .prepare(
      `SELECT name, tmux_target, tmux_socket, pane_pid FROM agents WHERE project_id = ? AND kind = 'agent' AND status = 'running'${name === undefined ? "" : " AND name = ?"} ORDER BY id`,
    )
    .all(...(name === undefined ? [projectId] : [projectId, name])) as BlockRow[];
}

function liveRowTarget(row: BlockRow, name: string, notRunning: string, cannotTell: string): string | null {
  const ownership = observeRowOwnership(row);
  if (ownership === "probe-failed") {
    console.log(cannotTell);
    return null;
  }
  if (ownership === "unknown") {
    console.log(`${name}: its pane ownership is unknown (no pane pid recorded, or another tmux socket), so hive will not move that pane`);
    return null;
  }

  // A pane id alone is not an identity: tmux restarts them at %0 on a fresh server, so a stale
  // running row names whoever holds that id now.
  if (ownership !== "live") {
    console.log(notRunning);
    return null;
  }
  return row.tmux_target;
}

function liveWorkerTarget(row: BlockRow): string | null {
  if (!isRexTarget(row.tmux_target)) {
    console.log(`${row.name}: ${WORKERS_NEED_REX}`);
    process.exitCode = 1;
    return null;
  }
  return liveRowTarget(row, row.name, `${row.name}: not running`, rexCannotTell(row.name));
}

function visibilityProject(parsed: ParsedArgs, verb: VisibilityVerb, pathAt: number): { project: Project; config: ProjectYml | null } {
  const project = resolveProjectForWrite(`hive ${verb}`, parsed.positional[pathAt]);
  const { config, warnings } = loadProjectYml(project.path);
  for (const w of warnings) console.log(`! ${w}`);
  return { project, config };
}

function resolveVisibilityTarget(parsed: ParsedArgs, verb: VisibilityVerb): VisibilityHit | null {
  const name = parsed.positional[0];
  if (!name) {
    console.log(verb === "peek" ? "Usage: hive peek <worker> [path]" : rexActive() ? `Usage: hive ${verb} <process|worker> [path] | hive ${verb} --all [path]` : `Usage: hive ${verb} <process> [path]`);
    process.exit(1);
  }
  const { project, config } = visibilityProject(parsed, verb, 1);
  const isProcess = verb !== "peek" && !!config?.processes[name];
  const worker = runningWorkerRows(project.id, name)[0];
  if (isProcess && worker) {
    console.log(`ambiguous: ${name} is both a process and a worker`);
    process.exit(1);
  }
  if (worker) {
    const target = liveWorkerTarget(worker);
    return target ? { project, name, config, target, worker: true } : null;
  }
  if (!isProcess) {
    console.log(verb === "peek" ? `No running worker "${name}" in this project.` : processNotDefined(config, name));
    process.exit(1);
  }
  const row = db
    .prepare(
      "SELECT name, tmux_target, tmux_socket, pane_pid FROM agents WHERE project_id = ? AND name = ? AND kind = 'command' AND status = 'running'",
    )
    .get(project.id, name) as BlockRow | undefined;
  const notRunning = `${name}: not running (start with: hive start "${name}")`;
  if (!row) {
    console.log(notRunning);
    return null;
  }
  const target = liveRowTarget(row, name, notRunning, CANNOT_TELL_WHERE(name));
  return target ? { project, name, config, target, worker: false } : null;
}

const configuredPlacement = (config: ProjectYml | null): "split" | "window" =>
  config?.placement ?? (process.env.HIVE_SPAWN_PLACEMENT === "window" ? "window" : "split");

function showWorker(hit: VisibilityHit, retileNow = true): string {
  const placement = rexShownAs(hit.project.id, hit.target) ?? configuredPlacement(hit.config);
  return rexRetileVisibility(hit.project.id, withWindowClaim(() => rexShowBlock(hit.project.id, hit.name, hit.target, placement, `${hit.project.name}/${hit.name}`)), retileNow);
}

const hideWorker = (hit: VisibilityHit, retileNow = true): string => rexRetileVisibility(hit.project.id, withWindowClaim(() => rexHideBlock(hit.project.id, hit.name, hit.target, true)), retileNow);

function visibilityCommand(argv: string[], verb: "show" | "hide"): VisibilityHit | null {
  const parsed = parseArgs(argv, { flags: ["--all"] });
  rejectUnknownFlags(verb, parsed, "--all");
  if (!parsed.flags.has("--all")) return resolveVisibilityTarget(parsed, verb);
  const { project, config } = visibilityProject(parsed, verb, 0);
  const rows = runningWorkerRows(project.id);
  if (rows.length === 0) console.log("No workers are running.");
  for (const row of rows) {
    const target = liveWorkerTarget(row);
    if (!target) continue;
    const hit = { project, name: row.name, config, target, worker: true };
    try {
      console.log(verb === "show" ? showWorker(hit, false) : hideWorker(hit, false));
    } catch (e) {
      console.log(`${row.name}: ${errorMessage(e)}`);
      process.exitCode = 1;
    }
  }
  rexRetilePending(); return null;
}

function cmdPeek(argv: string[]): void {
  const parsed = parseArgs(argv, {});
  rejectUnknownFlags("peek", parsed, "none");
  const hit = resolveVisibilityTarget(parsed, "peek");
  if (hit) console.log(rexPeekBlock(hit.project.id, hit.name, hit.target));
}

function cmdRexResume(argv: string[]): void {
  try {
    fstatSync(3);
    if (!/^[1-9]\d*$/.test(argv[0] ?? "")) throw new Error(`${argv[0] ?? "(none)"} is not an agent id`);
    writeSync(3, `${rexResumeLine(Number(argv[0]), process.env[REX_RESUME_PID_ENV], rexCallerBlock() ?? undefined)}\n`);
    process.exit(0);
  } catch (e) {
    const message = errorMessage(e);
    console.error(message.startsWith("hive: not resuming") ? message : `hive: not resuming agent ${argv[0]}: ${message}`);
    process.exit(1);
  }
}

function printRexResumeRule(): void {
  console.log(`Install this rule with one command: ${REX_RULE_INSTALL}`);
  console.log("It lets Rex resume hive leads and workers after a restart with their hive identity. hive edits");
  console.log("Rex's init.lua only when you run that command: it writes the rule between marker lines, checks the");
  console.log("file with rex config check, then runs rex config reload. Or add it yourself, then run rex config reload:\n");
  console.log(rexResumeTrustRule());
  console.log(`\nTo remove it: ${REX_RULE_UNINSTALL}, or delete those lines, or add rex.set("resume.trust.${REX_RESUME_RULE_NAME}", false), then rex config reload.`);
  console.log("Without it, a restored hive block comes back as a shell: hive closes a worker's row so crew-restore");
  console.log("can bring it back, and a lead reads reissued until hive lead restarts it.");
}

function cmdRexResumeRule(install: boolean, uninstall: boolean): void {
  if (!install && !uninstall) return printRexResumeRule();
  try {
    for (const line of install ? installRexResumeRule() : uninstallRexResumeRule()) console.log(line);
  } catch (e) {
    if (e instanceof RexRuleRefusal) for (const line of e.printed) console.log(line);
    console.error(`hive setup --rex-resume: ${errorMessage(e)}`);
    process.exit(1);
  }
}

function reportStaleRexResumeRule(): void {
  if (!rexActive()) return;
  const rule = resumeRuleState();
  if (rule.state === "stale") console.log(`\n! Rex's hive resume rule is stale (${rule.detail}); update it with: ${REX_RULE_INSTALL}`);
}

const LEAD_PANE_EXITED_HOOK = "pane-exited";
const LEAD_PANE_EXITED_VERB = "lead-pane-exited";
const LEAD_HANDOFF_GRACE_VERB = "lead-handoff-grace";
const LEAD_HANDOFF_START_VERB = "lead-handoff-start";

// tmux runs a hook with the SERVER's environment and no login shell, so a bare `hive` resolves to
// nothing (the iTerm rule in .claude/rules/tmux-and-panes.md) and HIVE_DATA_DIR is not there at all
// - without it the backstop would open the DEFAULT store and find no project. Absolute interpreter,
// absolute script, and this lead's own store, all resolved at arm time.
function leadPaneExitedHookCommand(): string {
  const argv = [stableInterpreter(), cliPath(), LEAD_PANE_EXITED_VERB];

  // The identity vars are cleared, not carried: this runs on behalf of nobody, and a tmux server
  // started from inside a worker's pane hands them to every run-shell it ever runs, where a stale
  // HIVE_AGENT_ID is a hard refusal before the verb is reached at all. The same clearing
  // scripts/restart-lead.sh does around its own `hive lead`, plus the two project vars.
  const clear = ["HIVE_AGENT_ID", "HIVE_AGENT_NAME", "HIVE_LEAD", FIRST_MESSAGE_SHA_ENV, "HIVE_PROJECT_LOCK", "HIVE_PROJECT_PATH"]
    .flatMap((name) => ["-u", name]);

  // Redirected because tmux prints a run-shell's output into the pane it fires from, which is a
  // human's own window: a backstop that failed to start must not type into it.
  const command = `env ${clear.join(" ")} HIVE_DATA_DIR=${shellQuote(dataDir)} ${argv
    .map(shellQuote)
    .join(" ")} "#{hook_pane}" >/dev/null 2>&1`;
  return `run-shell ${shellQuote(command)}`;
}

// tmux re-quotes an option value on read-back, so the string hive armed is never the string it gets
// back and an equality test can only ever be false. Both halves of this predicate survive requoting.
const ourHookEntry = (entry: string): boolean =>
  entry.includes(LEAD_PANE_EXITED_VERB) && entry.includes(dataDir);

// A worktree torn down leaves its own entry behind forever, and nothing else would ever remove it.
// An entry whose script path cannot be extracted is KEPT: a path with a space in it does not match,
// and dropping an entry hive cannot read is worse than leaving a dead one.
function hookScriptGone(entry: string): boolean {
  const script = entry.match(/([^\s'"]+cli\.js)\s/);
  return script !== null && !existsSync(script[1]);
}

// Under the store's own write lock: two `hive lead` runs on one store would otherwise both read the
// list, both append, and leave a duplicate that fires an extra node process on every pane exit.
function armLeadPaneExitedHook(): void {
  withWindowClaim(() => {
    const entries = globalHooks(LEAD_PANE_EXITED_HOOK);
    const dead = entries.filter((e) => ourHookEntry(e) && hookScriptGone(e));
    const armed = entries.some((e) => ourHookEntry(e) && !hookScriptGone(e));
    if (armed && dead.length === 0) return;
    const kept = entries.filter((e) => !dead.includes(e));
    if (armed) replaceGlobalHooks(LEAD_PANE_EXITED_HOOK, kept);
    else if (dead.length === 0) appendGlobalHook(LEAD_PANE_EXITED_HOOK, leadPaneExitedHookCommand());
    else replaceGlobalHooks(LEAD_PANE_EXITED_HOOK, [...kept, leadPaneExitedHookCommand()]);
  });
}

const leadPaneExitedHookArmed = (): boolean =>
  globalHooks(LEAD_PANE_EXITED_HOOK).some((e) => ourHookEntry(e) && !hookScriptGone(e));

// Runs from tmux with nobody reading it, so it prints nothing and never throws. Every pane exit in
// the session reaches this - workers, processes, a human's own shell - and the only thing that makes
// one of them act is the store saying that pane is a project's running lead. That lookup is also
// what identifies the project, so the hook itself carries no project and one hook serves them all.
function cmdLeadPaneExited(argv: string[]): void {
  try {
    const parsed = parseArgs(argv, {});
    rejectUnknownFlags("lead-pane-exited", parsed, "none");
    const pane = parsed.positional[0];
    if (!pane) return;
    // Pane id alone, with no socket compare: a global hook only ever runs on the server it was
    // armed on, so a pane id reaching here cannot be another server's.
    const lead = db
      .prepare("SELECT project_id FROM agents WHERE kind = ? AND status = 'running' AND tmux_target = ?")
      .get(LEAD_KIND, pane) as { project_id: number } | undefined;
    if (!lead) return;
    stopAllProcesses(lead.project_id, STOP_REASONS.leadPaneExited);
  } catch {

  }
}

// Only a lead that CREATED its pane clears leftovers. An adopted live lead is the same lead those
// processes belong to, and stopping them there would take down a running crew's dev server.
function clearLeftoverProcesses(project: Project, config: ProjectYml | null, leftoverIds: Set<number>): void {
  for (const row of runningCommandRows(project.id)) {
    if (!leftoverIds.has(row.id)) continue;
    const stopped = stopProcess(row, STOP_REASONS.previousLead);

    // Nothing was running under it, so the auto-start line that follows is the whole story.
    if (stopped.leg === "already-gone") continue;
    const why =
      stopped.leg === "unreachable"
        ? ""
        : `; ${STOP_REASONS.previousLead}${config?.processes[row.name] ? "" : ", and it is no longer defined in hive.yml"}`;
    console.log(`- ${stopLine(stopped)}${why}`);
  }
}

// Row first, hive.yml second, unlike show and hide: a process whose definition has since been
// deleted from hive.yml is exactly the leftover a human most needs to stop.
function cmdStop(argv: string[]): void {
  const parsed = parseArgs(argv, { flags: ["--all"] });
  rejectUnknownFlags("stop", parsed, "--all");

  if (parsed.flags.has("--all")) {
    const project = resolveProjectForWrite("hive stop", parsed.positional[0]);
    const stopped = stopAllProcesses(project.id, STOP_REASONS.byHand);
    console.log(stopped.length === 0 ? "No processes are running." : stopped.map(stopLine).join("\n"));
    return;
  }

  const name = parsed.positional[0];
  if (!name) {
    console.log("Usage: hive stop <process> [path] | hive stop --all [path]");
    process.exit(1);
  }
  const project = resolveProjectForWrite("hive stop", parsed.positional[1]);
  const row = runningCommandRow(project.id, name);
  if (!row) {
    const { config, warnings } = loadProjectYml(project.path);
    for (const w of warnings) console.log(`! ${w}`);
    if (!config?.processes[name]) {
      console.log(processNotDefined(config, name));
      process.exit(1);
    }
    console.log(`${name}: not running (start with: hive start "${name}")`);
    return;
  }
  console.log(stopLine(stopProcess(row, STOP_REASONS.byHand)));
}

function cmdShow(argv: string[]): void {
  const found = visibilityCommand(argv, "show");
  if (!found) return;
  if (found.worker) return console.log(showWorker(found));
  const { project, name, target } = found;
  const config = found.config!;
  if (isRexTarget(target)) return console.log(rexRetileVisibility(project.id, withWindowClaim(() => rexShowBlock(project.id, name, target, config.placement ?? "split", `${project.name}/${name}`))));
  const session = sessionName();

  // Read the window inside the claim, never before it: tmux destroys a window when its last pane
  // leaves, so an id resolved outside the lock names a window a concurrent show or hide may have
  // already taken down, and join-pane then fails with tmux's own "can't find window".
  console.log(
    withWindowClaim((): string => {
      const windows = projectWindows(session, project.id);
      if (windows === null) return CANNOT_TELL_WHERE(name);
      if (!windows.project) return `${name}: this project has no window to show it beside yet; run hive first`;
      if (paneVisibility(target, windows) === "shown") return `${name}: already shown`;

      joinPane(target, windows.project, true);
      applyLayout(windows.project, windowLayout(windows.project) ?? config.layout ?? DEFAULT_LAYOUT);
      setPaneTitle(target, shownPaneTitle(project.name, name));
      return `${name}: shown`;
    }),
  );
}

function cmdHide(argv: string[]): void {
  const found = visibilityCommand(argv, "hide");
  if (!found) return;
  if (found.worker) return console.log(hideWorker(found));
  const { project, name, target } = found;
  if (isRexTarget(target)) return console.log(rexRetileVisibility(project.id, withWindowClaim(() => rexHideBlock(project.id, name, target))));
  const session = sessionName();

  // One claim over the whole decision: the group window comes and goes with its last pane, so both
  // the read that finds it and the read that finds it missing have to hold the lock the creating
  // branch takes, or two callers still each create one and a join still races a destroy.
  console.log(
    withWindowClaim((): string => {
      const windows = projectWindows(session, project.id);
      if (windows === null) return CANNOT_TELL_WHERE(name);
      const where = paneVisibility(target, windows);
      if (where === "hidden") return `${name}: already hidden`;

      if (windows.processes) {
        joinPane(target, windows.processes);
        applyLayout(windows.processes, PROCESSES_LAYOUT);
      } else if (where === "shown" && paneIsAloneInWindow(target) !== false) {

        // break-pane on a lone pane renames its window in place and returns that same window, so
        // this would stamp @hive-processes-of onto the window already carrying @hive-project-id.
        return (
          `${name}: it is the only pane in this project's window, so there is nothing to hide it behind; ` +
          "start the lead (hive) first, then hide it"
        );
      } else {
        const created = breakPane(
          target,
          processesWindowName(project.name),
        );
        makeProcessesWindow(created, project.id);
      }
      setPaneTitle(target, processesPaneTitle(project.name, name));
      return `${name}: hidden`;
    }),
  );
}

function cmdLayout(argv: string[]): void {
  const parsed = parseArgs(argv, {});
  rejectUnknownFlags("layout", parsed, "none");
  if (parsed.positional.length > 0) {
    console.error("Usage: hive layout");
    process.exit(1);
  }

  const project = resolveProjectForRead("layout");
  const { config } = loadProjectYml(project.path);
  if (config?.placement === "window") {
    console.log("placement is window in hive.yml; nothing to gather");
    return;
  }
  const layout = config?.layout ?? DEFAULT_LAYOUT;
  const session = sessionName();
  if (rexProjectLead(project.id)) {
    const rex = withWindowClaim(() => rexLayoutProject(project.id, layout));
    console.log(rex.lines.join("\n"));
    process.exitCode = rex.exitCode;
    return;
  }

  const result = withWindowClaim((): { lines: string[]; exitCode: number } => {
    const snapshot = liveTargets();
    if (observationFailed(snapshot)) {
      return { lines: ["tmux could not be probed; nothing was changed"], exitCode: 1 };
    }

    const windows = projectWindows(session, project.id);
    if (windows === null) {
      return { lines: ["tmux could not be probed; nothing was changed"], exitCode: 1 };
    }
    if (!windows.project) {
      return { lines: ["this project has no window yet; run hive first"], exitCode: 1 };
    }

    const lead = db
      .prepare("SELECT tmux_target, tmux_socket, pane_pid FROM agents WHERE project_id = ? AND kind = ? AND status = 'running' ORDER BY id LIMIT 1")
      .get(project.id, LEAD_KIND) as RowPaneIdentity | undefined;
    if (!lead || rowOwnership(lead, snapshot) !== "live") {
      return { lines: ["the lead pane could not be verified; nothing was changed"], exitCode: 1 };
    }
    const leadWindow = paneWindow(lead.tmux_target);
    if (!leadWindow || leadWindow.split(":")[1] !== windows.project.split(":")[1]) {
      return {
        lines: [`the lead pane is not in this project's window (${leadWindow ?? "unknown"} vs ${windows.project}); nothing was changed`],
        exitCode: 1,
      };
    }

    const ownedWindows = listOwnedWindows(session);
    const workers = db
      .prepare(
        "SELECT id, name, tmux_target, tmux_socket, pane_pid FROM agents WHERE project_id = ? AND kind = 'agent' AND status = 'running' ORDER BY id",
      )
      .all(project.id) as (RowPaneIdentity & { id: number; name: string })[];
    const moved: { name: string; pane: string }[] = [];
    const sourceWindows = new Set<string>();

    for (const worker of workers) {
      if (rowOwnership(worker, snapshot) !== "live") continue;
      const source = paneWindow(worker.tmux_target);
      if (!source || source.split(":")[1] === windows.project.split(":")[1]) continue;
      const sourceId = source.split(":")[1];
      const stamped = ownedWindows.find((window) => window.window.split(":")[1] === sourceId);
      if (
        stamped &&
        ((stamped.projectId !== "" && Number(stamped.projectId) !== project.id) ||
          (stamped.processesOf !== "" && Number(stamped.processesOf) !== project.id))
      ) {
        continue;
      }

      joinPane(worker.tmux_target, windows.project);
      sourceWindows.add(source);
      moved.push({ name: worker.name, pane: worker.tmux_target });
    }

    const leadPanes = listPaneIds(windows.project).split("\n").filter(Boolean);
    if (leadPanes[0] !== lead.tmux_target) {
      swapPane(lead.tmux_target, leadPanes[0]);
    }
    applyLayout(windows.project, layout);
    const layoutApplied = windowLayout(windows.project) === layout;

    const projectRunningRows = db
      .prepare("SELECT tmux_target, tmux_socket, pane_pid FROM agents WHERE project_id = ? AND status = 'running' AND tmux_target != ''")
      .all(project.id) as RowPaneIdentity[];
    const projectRunningTargets = new Set(
      projectRunningRows.filter((row) => rowOwnership(row, snapshot) === "live").map((row) => row.tmux_target),
    );
    const leftWindows: string[] = [];
    for (const source of sourceWindows) {
      let remaining: string[];
      try {
        remaining = listPaneIds(source).split("\n").filter(Boolean);
      } catch (error) {
        if (tmuxSaysNothingThere(error)) continue;
        throw error;
      }
      if (remaining.some((pane) => !projectRunningTargets.has(pane))) leftWindows.push(source);
    }

    const lines = moved.map(({ name, pane }) => `moved ${name} pane ${pane} into ${windows.project}`);
    if (leftWindows.length > 0) lines.push(`left windows with panes remaining: ${leftWindows.join(", ")}`);
    if (moved.length === 0) lines.push("nothing to move");
    if (!layoutApplied) {
      lines.push(`layout ${layout} could not be applied; ${moved.length > 0 ? "panes were moved" : "no panes were moved"}`);
      return { lines, exitCode: 1 };
    }
    lines.push(`moved ${moved.length} pane${moved.length === 1 ? "" : "s"} into ${windows.project}; layout ${layout}`);
    return { lines, exitCode: 0 };
  });

  console.log(result.lines.join("\n"));
  process.exitCode = result.exitCode;
}

const LEAD_OWNERSHIP_LABEL: Record<RowOwnership, string> = {
  live: "running",
  gone: "no live pane",
  reissued: "no live pane",
  unknown: "pane identity unknown",
};

function leadStatusLabel(row: { id: number; pane_pid: string }, ownership: RowOwnership): string {
  const ended = leadSessionEnded(row, ownership);
  return ended ? `dormant (session ended ${formatLocal(ended.ended_at)})` : LEAD_OWNERSHIP_LABEL[ownership];
}

function cmdStatus(): void {
  janitor();
  let anyOutput = false;
  let snapshot: AliveSnapshot | null | undefined;
  const statusSnapshot = (): AliveSnapshot | null => (snapshot === undefined ? (snapshot = liveTargets()) : snapshot);

  let windows: OwnedWindow[] | null | undefined;
  let windowsError: unknown;
  const ownedWindows = (): OwnedWindow[] | null => {
    if (windows === undefined) {
      try {
        windows = listOwnedWindows(sessionName());
      } catch (e) {
        windows = null;
        windowsError = e;
      }
    }
    return windows;
  };
  for (const project of listProjects()) {
    const agents = db
      .prepare("SELECT * FROM agents WHERE project_id = ? AND status = 'running' ORDER BY kind DESC, id")
      .all(project.id) as (ProvenanceRow & {
      id: number;
      kind: string;
      name: string;
      tmux_target: string;
      tmux_socket: string;
      pane_pid: string;
      cwd: string;
    })[];
    const todos = (
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM todos t WHERE t.project_id = ? AND ${ACTIVE_TODO_SQL}`,
        )
        .get(project.id) as { n: number }
    ).n;
    const { wakes, heldWakes } = db
      .prepare(
        `SELECT COUNT(*) AS wakes, COUNT(held_at) AS heldWakes FROM wakes WHERE project_id = ? AND ${ACTIVE_TIMER_WHERE}`,
      )
      .get(project.id) as { wakes: number; heldWakes: number };
    const parked = db
      .prepare(
        "SELECT id, name, parked_at, parked_branch, cwd FROM agents " +
          "WHERE project_id = ? AND status = 'closed' AND parked_at != '' ORDER BY parked_at, id",
      )
      .all(project.id) as { id: number; name: string; parked_at: string; parked_branch: string; cwd: string }[];
    if (agents.length === 0 && todos === 0 && wakes === 0 && parked.length === 0) continue;
    anyOutput = true;

    let windowLabel: string;
    const fetched = ownedWindows();
    if (fetched) {
      windowLabel = fetched.find((w) => Number(w.projectId) === project.id)?.window ?? "none yet";
    } else {
      windowLabel = tmuxSaysNothingThere(windowsError) ? "none yet" : "unknown (tmux unreachable)";
    }
    console.log(`\n${project.name}  (${project.path})  window: ${windowLabel}`);
    const procs = agents.some((a) => a.kind === "command") ? snapshotProcesses(project.id) : [];
    const whereIs = new Map(procs.filter((p) => p.running).map((p) => [p.name, describeProcess(p)]));
    for (const a of agents) {

      const state =
        a.kind === "agent"
          ? describeForHuman(deriveProvenance(a, null))
          : a.kind === LEAD_KIND
            ? leadStatusLabel(a, rowOwnership(a, statusSnapshot()))
            : (whereIs.get(a.name) ?? "running");

      const label = a.kind === "command" ? "cmd  " : a.kind === LEAD_KIND ? "lead " : "agent";
      console.log(`  ${label}  ${a.name.padEnd(20)} ${state}`);
      const subagents = a.kind === "command" || !isRexTarget(a.tmux_target) ? null : subagentsLabel(rowSubagents(a, statusSnapshot()));
      if (subagents) console.log(`         ${subagents}`);
      if (reportsAgentStateLog(a)) {
        console.log(`         last log event: ${describeLastLogEvent(lastLogEvent(a.actor_id))}`);
      }
    }
    if (agents.length === 0) console.log("  no running agents or commands");
    for (const p of parked) {

      console.log(`  parked  ${p.name.padEnd(20)} ${p.parked_at}  branch ${p.parked_branch || "(unrecorded)"}`);
      console.log(`         ${p.cwd}`);
      console.log(`         resume: agent_resume(agent_id: ${p.id})`);
    }
    console.log(
      `  open todos: ${todos}   pending wake-ups: ${wakes}${heldWakes > 0 ? ` (${heldWakes} held)` : ""}`,
    );
  }
  if (!anyOutput) console.log("Nothing running and no open work in any project.");
}
const report = (level: string, label: string, lines: string[]) => {
  console.log(`  ${level}  ${label}: ${lines[0]}`);
  for (const line of lines.slice(1)) console.log(`        ${line}`);
};
const info = (label: string, ...lines: string[]) => report("info", label, lines);
let warnings = 0;
let gatingWarnings = 0;
const warn = (label: string, ...lines: string[]) => {
  warnings += 1;
  report("warn", label, lines);
};

const gatingWarn = (label: string, ...lines: string[]) => {
  gatingWarnings += 1;
  warn(label, ...lines);
};

let doctorVerbose = false;

type VerboseOnlyCheck = "worker live state";

const verboseInfo = (_check: VerboseOnlyCheck, label: string, ...lines: string[]) => {
  if (doctorVerbose) report("info", label, lines);
};
function cmdUpgrade(argv: string[]): void {
  const parsed = parseArgs(argv, { flags: ["--check", "--run"] });
  rejectUnknownFlags("upgrade", parsed, "--check, --run");
  if (parsed.positional.length || (parsed.flags.has("--check") && parsed.flags.has("--run"))) {
    console.error("hive upgrade: use --check or --run, without positional arguments.");
    process.exitCode = 1;
    return;
  }
  const shape = detectInstallShape();
  if (shape.kind === "unknown") {
    console.error(`Cannot upgrade this install: ${shape.reason}`);
    console.error(`CLI: ${shape.cli}\nPackage root: ${shape.packageRoot}\n.git: ${shape.gitState}\nnpm root -g: ${shape.npmRoot ?? "unavailable"}`);
    console.error("Put the npm for this package's global root first on PATH, or use a git checkout.");
    process.exitCode = 1;
    return;
  }
  if (shape.kind === "global" && parsed.flags.has("--run")) {
    console.error("hive upgrade: --run is only for checkouts; global installs upgrade by default.");
    process.exitCode = 1;
    return;
  }
  const steps = shape.kind === "checkout" ? checkoutUpgradeSteps(shape.packageRoot) : globalUpgradeSteps(shape);
  const render = (step: UpgradeStep): string => [step.command, ...step.args]
    .map((arg) => /^[a-zA-Z0-9_@./=-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", "'\\''")}'`).join(" ");
  const restart = "Restart every Claude Code or Codex session that has hive loaded; existing sessions keep running old in-memory code.";
  if (shape.kind === "global") {
    const update = queryUpdate();
    console.log(updateLine(update));
    if (update.status === "unknown") {
      console.error("not upgrading: could not read the latest version");
      process.exitCode = 1;
      return;
    }
    if (update.status === "current") return;
  }
  if (parsed.flags.has("--check") || (shape.kind === "checkout" && !parsed.flags.has("--run"))) {
    console.log(shape.kind === "checkout" ? `Checkout: ${shape.packageRoot}\nRun in that directory, or use hive upgrade --run:` : "Would run:");
    for (const step of steps) console.log(`  ${render(step)}`);
    console.log(restart);
    return;
  }
  for (const [index, step] of steps.entries()) {
    console.log(`\n${step.label}: ${render(step)}`);
    const result = spawnSync(step.command, step.args, { cwd: step.cwd, stdio: "inherit" });
    if (result.status === 0 && !result.error && !result.signal) continue;
    console.error(`${step.label} failed: ${result.error?.message ?? (result.signal ? `signal ${result.signal}` : `exit ${result.status}`)}`);
    if (shape.kind === "global") {
      console.error(index === 0
        ? "npm may have left the global package partially changed. Retry the install, then repair setup:"
        : "The package is new, but the dispatcher was not confirmed re-pinned. Repair setup:");
      for (const remaining of steps.slice(index)) console.error(`  ${render(remaining)}`);
      console.error("  hive doctor --strict");
    } else {
      console.error(`Stopped at ${render(step)}. Remaining recipe not run:`);
      for (const remaining of steps.slice(index + 1)) console.error(`  ${render(remaining)}`);
    }
    console.error(`After repair: ${restart}`);
    process.exitCode = 1;
    return;
  }
  console.log(`\nUpgrade complete. ${restart}`);
}

function cmdSetup(argv: string[]): void {
  const parsed = parseArgs(argv, { flags: ["--force", "--rex-resume", "--install", "--uninstall"], valued: ["--dir", "--attach", "--auto-attach", "--terminal"] });
  rejectUnknownFlags("setup", parsed, rexActive() ? "--dir, --attach, --auto-attach, --force. Also --terminal tmux|rex and --rex-resume [--install|--uninstall]" : "--dir, --attach, --auto-attach, --force");
  requireFlagValues("setup", parsed);
  const install = parsed.flags.has("--install");
  const uninstall = parsed.flags.has("--uninstall");
  if ((install || uninstall) && (!parsed.flags.has("--rex-resume") || (install && uninstall))) {
    console.error(`hive setup: ${install && uninstall ? "use --install or --uninstall, not both" : `${install ? "--install" : "--uninstall"} goes with --rex-resume`}.`);
    process.exit(1);
  }
  if (parsed.flags.has("--rex-resume")) return cmdRexResumeRule(install, uninstall);

  const dir = parsed.values.has("--dir") ? resolve(parsed.values.get("--dir") ?? "") : dispatcherDir();
  const file = join(dir, "hive");
  const node = stableInterpreter();
  const cli = cliPath();

  const attachValue = parsed.values.get("--attach");
  let attachArg: AttachMode | undefined;
  if (parsed.values.has("--attach")) {
    if (!isAttachMode(attachValue)) {
      console.log(`--attach must be one of: ${ATTACH_MODES.join(", ")} (got ${attachValue ?? "nothing"})`);
      process.exit(1);
    }
    attachArg = attachValue;
  }

  const autoAttachValue = parsed.values.get("--auto-attach");
  let autoAttachArg: AutoAttach | undefined;
  if (parsed.values.has("--auto-attach")) {
    if (!isAutoAttach(autoAttachValue)) {
      console.log(
        `--auto-attach must be one of: ${AUTO_ATTACH_MODES.join(", ")} (got ${autoAttachValue ?? "nothing"})`,
      );
      process.exit(1);
    }
    autoAttachArg = autoAttachValue;
  }

  const terminalValue = parsed.values.get("--terminal");
  let terminalArg: Terminal | undefined;
  if (parsed.values.has("--terminal")) {
    if (!isTerminal(terminalValue)) {
      console.log(`--terminal must be one of: ${TERMINALS.join(", ")} (got ${terminalValue ?? "nothing"})`);
      process.exit(1);
    }
    terminalArg = terminalValue;
  }

  const existing = readDispatcher(file);
  if (existing && !existing.mine && !parsed.flags.has("--force")) {

    console.log(`${file} exists and was not written by hive setup; refusing to overwrite it.`);
    console.log("Move it aside, pick another directory with --dir, or overwrite it with --force.");
    process.exit(1);
  }

  const worktreePin = linkedWorktreePin(cli);
  if (worktreePin.linked && !parsed.flags.has("--force")) {
    const repairCli = worktreePin.durableRoot
      ? join(worktreePin.durableRoot, "dist", "cli.js")
      : "<durable checkout>/dist/cli.js";
    console.log(`${cli} is inside a linked git worktree; refusing to pin \`hive\` to it without --force.`);
    console.log("Worktrees in this repo are disposable, so a pin into one becomes a broken shim - failing");
    console.log("with MODULE_NOT_FOUND - the moment it is torn down, and the ordinary repair (`hive setup`");
    console.log("run through that same shim) just re-pins the same worktree instead of fixing it.");
    console.log(`Repair from the durable checkout instead: "${stableInterpreter()}" "${repairCli}" setup`);
    console.log("Or pin this worktree anyway: hive setup --force");
    process.exit(1);
  }

  reportMigrationResult(migrateLegacyConfig());

  mkdirSync(dir, { recursive: true });
  writeFileSync(file, dispatcherScript(node, cli));
  chmodSync(file, 0o755);

  const rewritten = existing?.mine && (existing.node !== node || existing.cli !== cli);
  console.log(`${existing?.mine ? (rewritten ? "Re-pinned" : "Refreshed") : "Wrote"} ${file}`);
  if (rewritten) console.log(`  was          ${existing.node ?? "an unrecognized exec line"} ${existing.cli ?? ""}`.trimEnd());
  console.log(`  interpreter  ${node}`);
  console.log(`               ${process.version}, NODE_MODULE_VERSION ${process.versions.modules}`);
  console.log(`  runs         ${cli}`);

  const need = requiredNodeApi();
  const range = need === null ? null : nodeRangeForNodeApi(need);
  console.log("\n`hive` now runs under that interpreter from any directory, whatever `node` a");
  console.log("version manager resolves there. better-sqlite3's addon needs a Node providing");
  console.log(
    range
      ? `Node-API ${need} (${range}); below that it does not fail, it dies inside dlopen.`
      : `Node-API ${need ?? "the level its binding.gyp names"}; below that it does not fail, it dies inside dlopen.`,
  );

  if (attachArg) setAttachMode(attachArg);
  if (autoAttachArg) setAutoAttach(autoAttachArg);
  if (terminalArg) setTerminal(terminalArg);
  console.log(`\nattach mode  ${attachMode()}`);
  console.log(`auto-attach  ${resolvedAutoAttach().value}`);
  const terminal = resolveTerminalAndWarn(null);
  if (terminal.source !== "default" || rexActive()) console.log(`terminal     ${terminal.terminal} (source: ${terminal.source})`);
  if (attachArg === "raw") {
    console.log("\nRecommended ~/.tmux.conf setting for raw attach mode:");
    for (const line of RAW_ATTACH_TMUX_CONFIG) console.log(`  ${line}`);
    console.log(`\nWhy these, and what else helps: ${TMUX_DOC}`);
  }

  console.log("");
  for (const line of durabilityLines(node)) console.log(line);

  console.log("\nFor future updates, run hive upgrade. It re-pins after installing;");
  console.log("checkouts print the recipe and run it only with --run.");
  console.log(`\nPATH: ${pathAdvice(dir, file).join("\n")}`);
  reportSetupRegistrations(node);
  reportStaleRexResumeRule();
}

function reportSetupRegistrations(pinned: string): void {
  const found = hiveRegistrations(findProjectForCwd()?.path ?? null);
  const problems = found
    .map((r) => ({ r, lines: registrationProblem(r, pinned) }))
    .filter((p): p is { r: McpRegistration; lines: string[] } => p.lines !== null);
  if (problems.length > 0) {
    console.log("\n! hive setup pins the `hive` command, not the MCP server. Claude Code starts");
    console.log("  hive's server from its own registration, and this one disagrees:");
    for (const { r, lines } of problems) {
      console.log(`  mcp registration (${r.scope} scope): ${lines[0]}`);
      for (const line of lines.slice(1)) console.log(`  ${line}`);
    }
  }

  for (const r of codexHiveRegistrations()) {
    const lines = codexRegistrationProblem(r, pinned);
    if (!lines) continue;
    console.log(`\n  mcp registration (codex): ${lines[0]}`);
    for (const line of lines.slice(1)) console.log(`  ${line}`);
  }

  for (const r of found) {
    const lines = registrationUpgradeLines(r);
    if (!lines) continue;
    console.log(`\n! mcp registration (${r.scope} scope): ${lines[0]}`);
    for (const line of lines.slice(1)) console.log(`  ${line}`);
  }
  for (const r of codexHiveRegistrations()) {
    const lines = codexRegistrationUpgradeLines(r);
    if (!lines) continue;
    console.log(`\n! mcp registration (codex): ${lines[0]}`);
    for (const line of lines.slice(1)) console.log(`  ${line}`);
  }

  const offer = registrationOffer(pinned, found);
  if (offer) {
    console.log("");
    for (const line of offer) console.log(`  ${line}`);
  }
}

function reportDispatcher(): void {
  const onPath = firstHiveOnPath();

  const winner = onPath ? readDispatcher(onPath) : null;
  const dispatcher = winner?.mine ? winner : readDispatcher(dispatcherPath());
  if (!dispatcher?.mine) {
    info(
      "dispatcher",
      `none at ${dispatcherPath()}; \`hive setup\` writes one pinned to this build`,
      ...(onPath ? [`\`hive\` on PATH is ${onPath}`] : []),
    );
    return;
  }
  info("dispatcher", `${dispatcher.file} -> ${dispatcher.node ?? "an exec line hive cannot parse"}`);
  if (!dispatcher.node || !dispatcher.cli) {
    gatingWarn(
      "dispatcher",
      "written by another version of hive; use this re-pin command to refresh it:",
      `  ${repinCommand(stableInterpreter(), cliPath())}`,
    );
  } else if (!existsSync(dispatcher.node)) {

    const need = requiredNodeApi();
    const range = (need === null ? null : nodeRangeForNodeApi(need)) ?? "that Node-API level";
    gatingWarn(
      "dispatcher",
      `the interpreter it pins is gone: ${dispatcher.node}`,
      "The shim probes `node` on PATH, then common Homebrew and system paths for a Node that",
      "loads the addon. It uses the first match; if none works, `hive` prints a repair and",
      "exits 127. The SessionStart hook does not use that shim fallback, so a project whose",
      "own `node` cannot load the addon still prints the addon banner instead.",
      "Re-pin by naming a Node that loads the addon (setup pins whatever Node runs it, and",
      "the `hive` on PATH is this dispatcher):",
      `  <a Node matching ${range}> "${cliPath()}" setup`,
    );
  } else if (!existsSync(dispatcher.cli)) {
    gatingWarn(
      "dispatcher",
      `the checkout it pins is gone: ${dispatcher.cli}`,
      "That checkout was removed - typically a torn-down git worktree - so `hive` now fails with",
      "MODULE_NOT_FOUND instead of running, and the shim cannot repair itself: `hive setup` run",
      "through it just tries to re-read the same missing file.",
      `Re-pin from a durable checkout that still exists: "${dispatcher.node}" <durable checkout>/dist/cli.js setup`,
    );
  } else if (linkedWorktreePin(dispatcher.cli).linked) {
    const worktreePin = linkedWorktreePin(dispatcher.cli);
    const repairCli = worktreePin.durableRoot
      ? join(worktreePin.durableRoot, "dist", "cli.js")
      : "<durable checkout>/dist/cli.js";
    gatingWarn(
      "dispatcher",
      `pinned to a linked git worktree, which this repo tears down: ${dispatcher.cli}`,
      "A worktree teardown leaves `hive` failing with MODULE_NOT_FOUND, and running `hive setup`",
      "to repair it just re-pins the same worktree, since that shim is what runs the command.",
      `Re-pin from the durable checkout instead: "${dispatcher.node}" "${repairCli}" setup`,
    );
  } else if (!sameInterpreter(dispatcher.node, stableInterpreter()) || dispatcher.cli !== cliPath()) {
    gatingWarn(
      "dispatcher",
      "pinned to a different build than this CLI is running.",
      `this run: ${stableInterpreter()} ${cliPath()}`,
      `Re-pin after a rebuild: ${repinCommand(stableInterpreter(), cliPath())}`,
    );
  }
  if (onPath !== dispatcher.file) gatingWarn("dispatcher", ...pathAdvice(dispatcherDir(), dispatcher.file));
  const replacement = homebrewUpgradeReplacement(dispatcher.node ?? "");
  if (replacement) {
    warn(
      "dispatcher",
      `pins a versioned Homebrew Cellar path that the next Node upgrade removes: ${dispatcher.node}`,
      `Repair with: ${repinCommand(replacement, cliPath())}`,
    );
  }
}

function reportSessionInterpreters(): void {

  const locked = process.env.HIVE_PROJECT_LOCK === "1";
  const here = locked ? findProjectForCwd() : null;
  const registered = locked ? (here ? [here] : []) : listProjects();
  const projects = registered.filter((p) => existsSync(join(p.path, "hive.yml")));
  if (projects.length === 0) return;
  info(
    "session interpreters",
    "one `node` resolved per project directory, with this process's own environment.",
    "That is how a version manager resolves the bare `node` the SessionStart hook runs under;",
    "a session started from a different environment can resolve a different interpreter.",
    ...(locked ? ["this project only: HIVE_PROJECT_LOCK is set for this session."] : []),
  );

  let resolved: ReexecTarget | undefined;
  const target = () => (resolved ??= reexecTarget());
  for (const project of projects) {
    const verdict = sessionStartVerdict(probeSessionInterpreter(project.path), target);

    const emit = verdict.level === "warn" ? warn : info;
    emit(`project ${project.name} (${project.path})`, ...verdict.lines);
  }
}

function reportProjectScope(here: Project | null): void {
  const locked = process.env.HIVE_PROJECT_LOCK === "1";
  let homePath: string;
  try {
    homePath = realpathSync(homedir());
  } catch {
    homePath = homedir();
  }
  const projects = listProjects().sort((a, b) => a.path.localeCompare(b.path));
  for (const project of projects) {
    if (locked && project.id !== here?.id) continue;
    if (project.path === homePath || project.path === "/") {
      warn(
        "project scope",
        `"${project.name}" (${project.path}) is a home directory; every unregistered directory under it resolves to this project. The project_prune tool with this project's id (from an unlocked session in another project) removes it once it holds nothing.`,
      );
    }
  }
  for (const parent of projects) {
    for (const child of projects) {
      if (locked && parent.id !== here?.id && child.id !== here?.id) continue;
      if (parent.path === child.path || !child.path.startsWith(parent.path + sep)) continue;
      warn(
        "project scope",
        `"${parent.name}" (${parent.path}) is registered above "${child.name}" (${child.path}); sessions in ${parent.path} outside ${child.path} resolve to "${parent.name}"`,
      );
    }
  }
}

function reportMcpRegistrations(project: Project | null): void {
  const registrations = hiveRegistrations(project?.path ?? null);
  if (registrations.length === 0) {
    info(
      "mcp registration",
      "none found for hive (checked ~/.claude.json and .mcp.json)",

      ...(registrationOffer(stableInterpreter(), registrations) ?? []),
    );
  } else {
    for (const r of registrations) {
      const where = `mcp registration (${r.scope} scope)`;
      info(where, [r.command, ...r.args].join(" "));
      const problem = registrationProblem(r, stableInterpreter());
      if (problem) gatingWarn(where, ...problem);
      const upgradeLines = registrationUpgradeLines(r);
      if (upgradeLines) warn(where, ...upgradeLines);
    }
  }

  const codexRegistrations = codexHiveRegistrations();
  if (codexRegistrations.length === 0) {
    info(
      "mcp registration (codex)",
      `none found for hive under codex (checked ${codexConfigPath()})`,
    );
    return;
  }
  for (const r of codexRegistrations) {
    info("mcp registration (codex)", [r.command, ...r.args].join(" "));
    const problem = codexRegistrationProblem(r, stableInterpreter());
    if (problem) gatingWarn("mcp registration (codex)", ...problem);
    const upgradeLines = codexRegistrationUpgradeLines(r);
    if (upgradeLines) warn("mcp registration (codex)", ...upgradeLines);
  }
}

const PTY_OVERRIDE_VARS = ["HIVE_PTY_HEADROOM_JSON", "HIVE_PTY_PS_ROWS_JSON", "HIVE_ORPHAN_SCRATCH_JSON"];

function ptyOverrideNote(): string {
  const active = PTY_OVERRIDE_VARS.filter((v) => process.env[v]);
  return active.length === 0 ? "" : ` (${active.join(", ")} override${active.length > 1 ? "s" : ""}; testing only)`;
}

function reportPtyHeadroom(orphans: OrphanScratchServers | null): void {
  const headroom = ptyHeadroom();
  if (!headroom) {

    return;
  }
  const free = headroom.max - headroom.allocated;
  const overrideNote = ptyOverrideNote();

  if (!isLowHeadroom(headroom)) {
    info("ptys", `${headroom.allocated} of ${headroom.max} in use (${free} free)${overrideNote}`);
    return;
  }

  const shells = orphanLoginShellDetails();
  const shellsLine =
    shells === null
      ? "orphaned login shell count unavailable (ps did not respond)"
      : `${shells.length} orphaned login shell(s) holding a pty (ppid 1, reparented to launchd)` +
        (shells.length === 0 ? "" : `, oldest ${(Math.max(...shells.map((s) => s.ageMs)) / 3_600_000).toFixed(1)}h`);
  const scratchHeld = orphans ? orphans.live + orphans.wedged : 0;
  const livePanes = (db.prepare("SELECT COUNT(*) AS n FROM agents WHERE status = 'running'").get() as { n: number })
    .n;

  warn(
    "ptys",
    `${headroom.allocated} of ${headroom.max} in use (${free} free), below the safety margin${overrideNote}`,
    shellsLine,
    `${scratchHeld} orphaned scratch tmux server(s) still holding a socket (detail in the scratch tmux servers check)`,
    `${livePanes} pane(s) recorded 'running' in hive's own store (leads and workers, this machine)`,
    ...(existsSync(join(dirname(cliPath()), "..", "scripts", "sweep-scratch.mjs"))
      ? [
          "reap the orphaned shells and scratch servers with `node scripts/sweep-scratch.mjs` (dry run by default, " +
            "`--kill` to act)",
        ]
      : []),
  );
}

function reportOrphanTmuxServers(orphans: OrphanScratchServers | null): void {
  if (!orphans) return;
  const truncated = orphans.probed < orphans.aged ? `, ${orphans.aged - orphans.probed} not probed (time budget)` : "";
  const found = orphans.live + orphans.wedged;
  const hours = orphans.oldestMs === null ? null : (orphans.oldestMs / 3_600_000).toFixed(1);

  const detail = [
    `${found} orphaned server(s) on scratch sockets (${orphans.live} answering, ${orphans.wedged} not answering` +
      `${hours === null ? "" : `, oldest ${hours}h`}), out of ${orphans.candidates} scratch socket(s)${truncated}`,
    `not touched here - doctor reports: ${orphans.sockets.slice(0, 5).join(", ")}` +
      (orphans.sockets.length > 5 ? `, and ${orphans.sockets.length - 5} more` : ""),
    "reap one that ANSWERS by socket: resolve the live socket with `tmux display-message -p '#{socket_path}'`, " +
      "then `tmux -S <path> kill-server` on the others. Never by pid - a pid-to-socket mapping has been observed " +
      "ambiguous on a real row.",
    "a server that does NOT answer is the wedged case, and kill-server blocks against it, leaving another " +
      "spinning client behind per attempt. Resolve the live PID as well (`tmux display-message -p '#{pid}'`), " +
      "exclude both it and the live socket, re-check each candidate with lsof, and verify the live session after " +
      "every step.",
  ];
  if (found === 0) {

    info(
      "scratch tmux servers",
      `none older than ${Math.round(ORPHAN_MIN_AGE_MS / 60000)}m (${orphans.candidates} scratch socket(s) present, ` +
        `${orphans.aged} old enough to probe${truncated})`,
    );
    return;
  }

  (orphansWorthWarningAbout(orphans) ? warn : info)("scratch tmux servers", ...detail);
}

interface CodexHomesSummary {
  count: number;
  totalSizeBytes: number;
  pendingReap: number;
  unaccounted: number;
  thisProjectInUse: number;
  otherProjectsInUse: number;
}

// Walks with lstat, never stat: a home directory holds an auth.json SYMLINK to the user's own real
// ~/.codex/auth.json, and this report must never read through it - the link's own (tiny) size is
// what counts against the home, not the real credential file's.
function codexHomeSizeBytes(path: string): number {
  let total = 0;
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const full = join(path, entry.name);
    total += entry.isDirectory() && !entry.isSymbolicLink() ? codexHomeSizeBytes(full) : lstatSync(full).size;
  }
  return total;
}

function summarizeCodexHomes(projectId: number | null): CodexHomesSummary | null {
  const homesDir = join(dataDir, "codex-homes");
  if (!existsSync(homesDir)) return null;
  const keys = readdirSync(homesDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);

  const rows = db
    .prepare("SELECT codex_home, project_id, status, parked_at FROM agents WHERE codex_home != ''")
    .all() as { codex_home: string; project_id: number; status: string; parked_at: string }[];
  const byKey = new Map(rows.map((r) => [r.codex_home, r]));

  let totalSizeBytes = 0;
  let pendingReap = 0;
  let unaccounted = 0;
  let thisProjectInUse = 0;
  let otherProjectsInUse = 0;
  for (const key of keys) {
    try {
      totalSizeBytes += codexHomeSizeBytes(join(homesDir, key));
    } catch {

    }
    const row = byKey.get(key);
    if (!row) {
      unaccounted += 1;
    } else if (row.status === "closed" && !row.parked_at) {
      pendingReap += 1;
    } else if (row.project_id === projectId) {
      thisProjectInUse += 1;
    } else {
      otherProjectsInUse += 1;
    }
  }
  return { count: keys.length, totalSizeBytes, pendingReap, unaccounted, thisProjectInUse, otherProjectsInUse };
}

// Project-scoped reader of a machine-scoped artifact, same convention as the teardown report
// (.claude/rules/store-and-datadir.md): codex-homes/ is one directory shared by every project on
// this store, so an in-use home belonging to another project is a bare count, never a name or path.
function reportCodexHomes(projectId: number | null): void {
  const summary = summarizeCodexHomes(projectId);
  if (!summary || summary.count === 0) {
    info("codex homes", "none on disk");
    return;
  }
  const mb = (summary.totalSizeBytes / 1_000_000).toFixed(1);
  const detail = [
    `${summary.count} per-worker home(s) on disk, ${mb} MB total`,
    `${summary.thisProjectInUse} in use by this project's running or parked worker(s)` +
      (summary.otherProjectsInUse > 0 ? `, ${summary.otherProjectsInUse} in use by other project(s)` : ""),
  ];
  if (summary.pendingReap > 0) {
    detail.push(
      `${summary.pendingReap} closed and not yet reaped - the scheduler janitor sweeps these on its next tick; ` +
        "staying nonzero across repeated doctor runs means no hive process is ticking",
    );
  }
  if (summary.unaccounted > 0) {
    detail.push(
      `${summary.unaccounted} on disk with no matching agents row at all - not touched here, worth a manual ` +
        `look (\`ls ${join(dataDir, "codex-homes")}\`)`,
    );
  }
  (summary.pendingReap > 0 || summary.unaccounted > 0 ? warn : info)("codex homes", ...detail);
}

const UNBRIEFED_WORKER_BOUND_SECONDS = 30 * 60;

function reportUnbriefedWorkers(projectId: number): void {
  const waiting = (
    db
      .prepare(
        `SELECT name, command, kind, resumed_at, tmux_socket FROM agents WHERE project_id = ? AND status = 'running'
           AND kind = 'agent' AND ${awaitingFirstPromptSql("agents")} ORDER BY id`,
      )
      .all(projectId) as { name: string; command: string; kind: string; resumed_at: string; tmux_socket: string }[]
  )

    .filter((row) => reportsAgentStateLog(row))

    .filter((row) => !foreignSocket(row.tmux_socket));
  const overdue = waiting
    .map((row) => ({ name: row.name, seconds: ageSecondsSince(row.resumed_at) }))
    .filter((row) => row.seconds >= UNBRIEFED_WORKER_BOUND_SECONDS);
  if (overdue.length === 0) {
    info(
      "first assignment",
      `${waiting.length} worker(s) awaiting one, none for more than ` +
        `${Math.round(UNBRIEFED_WORKER_BOUND_SECONDS / 60)}m`,
    );
    return;
  }
  for (const row of overdue) {

    warn(
      `worker ${row.name}`,
      `has had its first-prompt latch set for ${humanizeAge(row.seconds)} - hive has suppressed every finish it ` +
        "reported for that whole time, so a lead waiting on this worker will wait forever.",
      "the latch is agents.resumed_at, cleared by the worker's first prompt (src/hook.ts). It is still set, " +
        "which means either this worker was resumed and nobody has re-briefed it yet, or its next assignment " +
        "landed in a pane that was still replaying its restore turn and fired no UserPromptSubmit - in which " +
        "case the worker may be working normally and only its FINISHES are lost - or its hooks never wired up " +
        "at all (.claude/rules/worker-state.md).",
      "either way the fix is the same: send it something while its pane is idle - any real prompt clears the " +
        "latch and its finishes start being reported again. `hive status` shows whether the pane is busy.",
    );
  }
}

function describeProbed(workers: number, leads: number): string {
  if (workers > 0 && leads > 0) return "workers plus the lead's own pane";
  if (leads > 0) return "the lead's own pane only - no worker pane was probeable";
  if (workers > 0) return "workers only - no lead pane was probeable";
  return "nothing was probeable";
}

// Quiet by default and self-clearing without a threshold: a record is reported only while nobody
// has started a replacement crew in THIS project since it, and only while it still names a worker
// that is still closed. Both are exact facts about the store, so this can never become furniture.
//
// Reports EVERY still-current record, not just the newest: the janitor's 15-second settle window
// means one death can be detected across two ticks, and a crew silently absent from the report is
// the session ids this artifact exists to carry never reaching the human.
function currentTeardowns(projectId: number): TeardownRecord[] {
  const movedOn = (record: TeardownRecord): boolean =>
    (
      db
        .prepare(
          // agents.created_at is second-precision and detected_at is millisecond, so this compares
          // against the truncated second, and it excludes the record's own crew.
          `SELECT COUNT(*) AS n FROM agents WHERE project_id = ? AND created_at >= ?` +
            ` AND id NOT IN (${record.crew.map(() => "?").join(",") || "-1"})`,
        )
        .get(projectId, record.detected_at.slice(0, 19), ...record.crew.map((m) => m.agent_id)) as { n: number }
    ).n > 0;

  const current: TeardownRecord[] = [];
  for (const record of readTeardowns(dataDir).reverse()) {
    if (movedOn(record)) break;
    current.push(record);
  }
  return current.reverse();
}

// Identity is the actor_id, not the row id. teardowns.jsonl is not in a backup snapshot and a
// restore does not touch it, so the store can roll back under a record that outlived it and a later
// spawn can take an id this record already names. Naming a live worker as a casualty is the
// wrong-owner failure this whole artifact is built to avoid.
const stillClosedNow = (m: TeardownMember): boolean => {
  const row = db.prepare("SELECT status, actor_id FROM agents WHERE id = ?").get(m.agent_id) as
    | { status: string; actor_id: string }
    | undefined;
  return row?.status === "closed" && row.actor_id === m.actor_id;
};

// The cross-project reach IS the incident - every recorded death took a second project's lead - so
// other projects' casualties are reported as a BARE COUNT. The fact that the death was machine-wide
// survives; no name, cwd, id or resume command for a row this project does not own crosses over.
function reportOneTeardown(record: TeardownRecord, projectId: number): void {
  const mine = record.crew.filter((m) => m.project_id === projectId);
  const theirs = record.crew.length - mine.length;
  const stillClosed = mine.filter((m) => m.swept && stillClosedNow(m));
  if (stillClosed.length === 0) return;

  const resumable = stillClosed.filter((m) => m.session_id !== "");
  warn(
    "crew teardown",
    `${mine.length} of this project's pane(s) went with the tmux server at ${record.socket}; ` +
      `${record.attribution}.`,
    `hive detected it at ${record.detected_at}. The teardown happened ${describeTeardownWindow(record.window)}.`,
    ...(theirs > 0
      ? [
          `${theirs} further pane(s) on that socket died with it, belonging to other projects or to no ` +
            "project hive can name. They are counted and not listed: the death crossing projects is the " +
            "fact worth having, and this project may not read another's state.",
        ]
      : []),
    "hive records who WAS there, never who killed it. To attribute it, dump EVERY tool call in that " +
      `window from these working directories - the gaps matter as much as the hits: ${[
        ...new Set(mine.map((m) => m.cwd)),
      ].join(", ")}`,
    resumable.length > 0
      ? `still closed and resumable: ${resumable
          .map((m) => `${m.name} (agent_resume(agent_id: ${m.agent_id}))`)
          .join(", ")}. The recorded session id does not expire; its transcript and its cwd can.`
      : `still closed: ${stillClosed.map((m) => m.name).join(", ")}. None recorded a session id, so none can be resumed.`,
    `full record: ${teardownLogPath(dataDir)}`,
  );
}

// This is the one reporter in doctor that reads a file a human is invited to open, so it is wrapped:
// a throw here is not inside a check() and would abort every remaining check, and doctor is what
// people run once things are already broken.
function reportCrewTeardown(projectId: number): void {
  try {
    for (const record of currentTeardowns(projectId)) reportOneTeardown(record, projectId);
  } catch (e) {
    warn(
      "crew teardown",
      `a teardown record could not be read: ${errorMessage(e)}`,
      `hive is saying so rather than staying quiet, because this file is the only trace of a dead crew: ${teardownLogPath(dataDir)}`,
    );
  }
}

function reportStalledWorkers(projectId: number): void {
  const latched = (
    db
      .prepare(
        `SELECT name, command, kind, cwd, session_id, transcript_path, agent_state, state_changed_at, tmux_target, tmux_socket, pane_pid
           FROM agents
          WHERE project_id = ? AND status = 'running' AND kind = 'agent'
            AND agent_state IN ('working', 'waiting') AND state_changed_at IS NOT NULL
          ORDER BY id`,
      )
      .all(projectId) as {
      name: string;
      command: string;
      kind: string;
      cwd: string;
      session_id: string;
      transcript_path: string;
      agent_state: string;
      state_changed_at: string;
      tmux_target: string;
      tmux_socket: string;
      pane_pid: string;
    }[]
  )

    // A transcript signal, not just reportsAgentStateLog: this whole report corroborates a latch
    // against transcript mtime (worker-state.md - "the sampler is the worker's transcript mtime,
    // never this latch"), and a harness with no transcript to check would have nothing to read.
    .filter((row) => reportsAgentStateLog(row) && hasTranscriptSignal(row) && row.session_id !== "");
  const stalled: { name: string; sentence: string }[] = [];
  let snapshot: AliveSnapshot | null | undefined;
  for (const row of latched) {

    const latchedFor = ageSecondsSince(row.state_changed_at);
    if (latchedFor < STALL_BOUND_SECONDS) continue;
    const stale = transcriptStaleness(row);
    // A stored-path harness (codex) with no readable file has nothing to report from - a missing
    // file is never treated as a stall for it, unlike claude's directory-resolved "never wrote"
    // (todo 591). LOAD-BEARING, do not remove: this SELECT's status='running' snapshot and the
    // statSync above can straddle a concurrent agent_close/agent_park in another process reaping
    // CODEX_HOME mid-tick, and an external deletion of the rollout file is not guarded against at
    // all - either way the file can be gone under a row this run still sees as running.
    if (stale === "never" && !transcriptDirFor(row.command)) continue;
    if (stale !== "never" && stale.seconds < STALL_BOUND_SECONDS) continue;

    if (row.agent_state === "waiting") {
      if (snapshot === undefined) snapshot = liveTargets();
      if (rowOwnership(row, snapshot) !== "live") continue;
      const choiceCheck = paneClassifierFor(row.command)?.choiceCheck;
      if (!choiceCheck || choiceCheck(row.tmux_target).awaitingChoice !== false) continue;
    }
    stalled.push({ name: row.name, sentence: describeStall(row.agent_state, latchedFor, stale) });
  }
  if (stalled.length === 0) {
    info(
      "stalled workers",
      `${latched.length} worker(s) latched working/waiting, none stalled past ` +
        `${Math.round(STALL_BOUND_SECONDS / 60)}m`,
    );
    return;
  }
  for (const row of stalled) {
    warn(
      `worker ${row.name}`,
      row.sentence,
      "hive is reporting what it OBSERVED, not that this worker is dead: one very long tool call looks " +
        "identical from here. Read its pane before acting.",
      "if the turn really did die, send it a message AND TELL IT WHAT STATE YOU FOUND - after an API error a " +
        "worker does not reliably remember what it was doing (.claude/rules/worker-state.md).",
    );
  }
}

function reportEffectiveConfig(loaded: ResolvedHiveConfig): void {
  const config = loaded.config ?? BUILT_IN_PROJECT_YML;
  for (const key of PROJECT_YML_KEYS) {
    if (key === "terminal") {
      const terminalWarnings: string[] = [];
      const resolved = resolveTerminal(config, terminalWarnings);
      for (const w of terminalWarnings) warn("config terminal", w);
      if (resolved.source !== "default" || rexActive()) info("config terminal", `${JSON.stringify(resolved.terminal)} (source: ${resolved.source})`);
      continue;
    } else if ((key === "workers" || key === "retile") && config[key] === null && !rexActive()) continue;
    info(`config ${key}`, `${JSON.stringify(config[key])} (source: ${loaded.sources[key] ?? "built-in"})`);
  }
  const varKeys = new Set(Object.keys(config.vars));
  for (const key of Object.keys(loaded.sources)) {
    if (key.startsWith("vars.")) varKeys.add(key.slice("vars.".length));
  }
  for (const key of [...varKeys].sort()) {
    const value = Object.hasOwn(config.vars, key) ? config.vars[key] : null;
    info(`config vars.${key}`, `${JSON.stringify(value)} (source: ${loaded.sources[`vars.${key}`] ?? "built-in"})`);
  }
  const { mode: attachMode, source: attachSource } = loaded.attach;
  info(
    "attach mode",
    attachSource === "env"
      ? `${attachMode} (HIVE_ATTACH_MODE override; testing only, does not reach auto-attach; source: env)`
      : attachSource === "global"
        ? `${attachMode} (set with \`hive setup --attach\`; source: global)`
      : `${attachMode} (default; set with \`hive setup --attach\`; source: built-in)`,
  );
  const { value: autoAttach, source: autoAttachSource } = loaded.autoAttach;
  info(
    "auto-attach",
    autoAttachSource === "env"
      ? `${autoAttach} (HIVE_AUTO_ATTACH override; testing only; source: env)`
      : autoAttachSource === "global"
        ? `${autoAttach} (set with \`hive setup --auto-attach\`; source: global)`
        : `${autoAttach} (default; set with \`hive setup --auto-attach\`; source: built-in)`,
  );
  const retention = resolveCodexRolloutRetention();
  const retentionPeriod = retention.days === null
    ? "disabled, nothing is being deleted"
    : retention.days === 0
      ? "archives are kept forever"
      : `${retention.days} days`;
  info("Codex rollout retention", `${retentionPeriod} (source: ${retention.source})`);
  for (const warning of retention.warnings) warn("Codex rollout retention", warning);
}

function cmdDoctor(argv: string[]): void {
  const parsed = parseArgs(argv, { flags: ["--strict", "--verbose"] });
  const unexpected = argv.find((arg) => arg !== "--strict" && arg !== "--verbose");
  if (unexpected !== undefined) parsed.unknown = [unexpected];
  rejectUnknownFlags("doctor", parsed, "--strict and --verbose");
  const strict = parsed.flags.has("--strict");
  doctorVerbose = parsed.flags.has("--verbose");
  reportMigrationResult(migrateLegacyConfig());
  let failures = 0;

  const fail = (label: string, ...lines: string[]) => {
    failures += 1;
    report("FAIL", label, lines);
  };
  const check = (label: string, fn: () => string) => {
    try {
      console.log(`  ok    ${label}: ${fn()}`);
    } catch (e) {
      fail(label, errorMessage(e));
    }
  };
  console.log("hive doctor\n");
  check("version", () => {
    const { line, drift } = versionInfo();
    return drift ? [line, drift].join("\n        ") : line;
  });
  let cachedUpdate = readCachedUpdate();
  if (cacheIsStale(cachedUpdate) && shouldAutoRefresh()) cachedUpdate = refreshUpdate();
  if (cachedUpdate?.status === "newer" && cachedUpdate.checkedAt) {
    const hours = Math.max(0, Math.floor((Date.now() - Date.parse(cachedUpdate.checkedAt)) / (60 * 60 * 1000)));
    warn("update", `${updateLine(cachedUpdate)} (checked ${hours}h ago)`);
  }
  check("node", () => describeInterpreter());

  check("better-sqlite3", () => {
    const status = checkAbi();
    if (!status.ok) throw new Error(describeAbi(status));
    return [describeAbi(status), status.addon].join("\n        ");
  });

  const tmuxChecks = rexDoctorSection({ check, warn, info }); if (tmuxChecks) check("tmux", () => {
    let version: string;
    try {
      version = terminalVersion();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") throw new Error(TMUX_NOT_INSTALLED_MESSAGE);
      throw e;
    }

    const override = tmuxTimeoutOverride();
    return override === null ? version : `${version} (HIVE_TMUX_TIMEOUT_MS=${override}ms override; testing only)`;
  });
  if (tmuxChecks) try {
    const serverEnv = serverEnvironment("NO_COLOR");
    if (serverEnv.startsWith("NO_COLOR=")) {
      warn(
        "tmux NO_COLOR",
        "Claude Code drops the dim styling on placeholders and suggestions, so hive reads them as typed input; agent_send refuses and wakes hold.",
        "clear it with `tmux set-environment -g -u NO_COLOR`, then restart affected workers",
      );
    }
  } catch (e) {
    if (!tmuxNotInstalled(e) && tmuxSaysNothingThere(e) && process.env.NO_COLOR !== undefined) {
      warn(
        "tmux NO_COLOR",
        "NO_COLOR is set in this shell; a tmux server started here would pass it to every worker, causing Claude Code placeholders and suggestions to read as typed input; agent_send refuses and wakes hold.",
        "unset NO_COLOR before starting tmux, or clear it with `tmux set-environment -g -u NO_COLOR` on a running server, then restart affected workers",
      );
    }
  }
  const orphans = tmuxChecks ? orphanScratchServers() : null;
  reportPtyHeadroom(orphans);
  if (tmuxChecks) reportOrphanTmuxServers(orphans);
  check("claude", () => {
    try {
      return execFileSync("which", ["claude"], { encoding: "utf8" }).trim();
    } catch (e) {
      if ((e as { status?: number }).status === 1) {
        throw new Error(
          "Claude Code is not installed or not on PATH. Install it from https://claude.com/claude-code, then run hive doctor again.",
        );
      }
      throw e;
    }
  });
  check("database", () => {
    const n = (db.prepare("SELECT COUNT(*) AS n FROM migrations").get() as { n: number }).n;
    const ahead = storeSchemaAhead(db);
    if (ahead) {
      warn(
        "database",
        `store schema v${ahead.store} is ahead of this build (v${ahead.build}): a newer hive has migrated your shared store. Upgrade this install before relying on it.`,
      );
    }
    return `${dataDir} (schema v${n})`;
  });
  check("stale hive servers", () => {
    const { applied_at: appliedAt } = db.prepare("SELECT MAX(applied_at) AS applied_at FROM migrations").get() as {
      applied_at: string | null;
    };
    const result = staleHiveServers(appliedAt, dataDir);
    if ("skipped" in result) {
      info("stale hive servers", `check skipped: ${result.skipped}`);
      return "check skipped";
    }
    for (const server of result.servers) {
      warn(
        "stale hive server",
        `pid ${server.pid} started ${server.startedAt} (parent pid ${server.ppid}: ${server.parentCommand ?? "unknown"})`,
        `command: ${server.command}`,
        "restart that session to load the current build",
      );
    }
    return `${result.servers.length} stale server${result.servers.length === 1 ? "" : "s"}`;
  });
  check("hooks file", () => ensureHooksFile());

  const here = findProjectForCwd();
  reportDispatcher();
  reportMcpRegistrations(here);
  reportProjectScope(here);
  reportSessionInterpreters();
  reportCodexHomes(here?.id ?? null);

  const loaded = loadProjectYml(here?.path ?? process.cwd());

  for (const w of loaded.warnings) {
    const qualified = /^([^:]+): ([\s\S]*)$/.exec(w);
    if (qualified) warn(qualified[1]!, qualified[2]!);
    else warn("hive.yml", w);
  }
  const config = loaded.config;
  reportEffectiveConfig(loaded);
  const profile = activeProfile(config);
  if (here && existsSync(join(here.path, ".claude", "dashboard", "index.html"))) {
    info(
      "dashboard",
      "an older hive wrote .claude/dashboard/index.html; hive now writes .hive/dashboard.html. Delete the old file and directory.",
    );
  }

  const reportProfile = (name: string, cfg: ReturnType<typeof loadProjectYml>["config"]) => {
    if (!profileExists(name)) {
      fail("profile", `"${name}" is named in hive.yml but is not on this machine. List what you have with: hive profile list`);
      return;
    }
    const resolved = profileStatus(name).files;
    const readable = (file: string) => readProfileFile(name, file) != null;
    if (!resolved.some((f) => readable(f.file))) {
      fail("profile", `"${name}" has a directory but none of its files (${PROFILE_FILES.join(", ")}) resolve to readable content, here or in hive's shipped defaults.`);
      return;
    }
    const hasRunbookPad = here != null && getActivePadByName(here.id, "runbook") != null;
    if (!readable("runbook.md") && !hasRunbookPad) {
      fail("profile", `"${name}" has no readable runbook.md, here or in hive's shipped defaults, so a lead using it starts with no standing process.`);
    }
    const usable = resolved.filter((f) => readable(f.file));
    info("profile", `${name} (${usable.map((f) => `${f.file}: ${f.source}`).join(", ")})`);
    for (const f of resolved) {

      const drift = profileDriftText(f);
      if (drift) (drift.rewrite ? info : warn)("profile", drift.text);
    }

    const agentKeys = agentVarKeys();
    const referenced = [...new Set(
      // worker.md's vars are per-spawn identity (agent_name, actor_id, ...), never hive.yml vars.
      // agents_* vars are derived from hive.yml agents:, never missing or unused by definition (todo 597).
      profileFileNames(name)
        .filter((file) => file !== "worker.md")
        .flatMap((file) => {
          const text = readProfileFile(name, file);
          return text ? templateVars(text) : [];
        }),
    )].filter((v) => !agentKeys.includes(v)).sort();
    // worker.md can still reference a hive.yml var (e.g. {{check}}) even though it stays out of
    // `referenced` above; count that for the unused direction only, never for missing.
    const workerReferenced = templateVars(readProfileFile(name, "worker.md") ?? "").filter(
      (v) => !agentKeys.includes(v),
    );
    const configuredKeys = Object.keys(cfg?.vars ?? {});
    const defined = configuredKeys.filter((v) => !agentKeys.includes(v));
    const missing = referenced.filter((v) => !defined.includes(v));
    const unused = defined.filter((v) => !referenced.includes(v) && !workerReferenced.includes(v));
    if (referenced.length > 0) {
      info("profile vars", `profile files reference ${referenced.join(", ")}`);
      if (missing.length > 0) info("profile vars", `not set here (sections drop): ${missing.join(", ")}`);
      if (unused.length > 0) info("profile vars", `defined but unreferenced: ${unused.join(", ")}`);
    }

    // A hive.yml vars: entry sharing a name with a derived agents_* var never wins (mergedProjectVars
    // strips it); warn rather than let it silently lie about which harnesses this project allows.
    const collisions = configuredKeys.filter((v) => agentKeys.includes(v));
    if (collisions.length > 0) {
      warn("profile vars", `hive.yml vars ${collisions.join(", ")} are derived from agents: and are ignored.`);
    }

    const vars = mergedProjectVars(cfg);
    for (const f of resolved) {
      const bytes = profileRenderedBytes(name, f.file, vars);
      info("profile size", bytes == null ? `${name}/${f.file}: rendered size unavailable` : `${name}/${f.file}: ${bytes} rendered bytes`);
      if (bytes != null && bytes > PROFILE_SIZE_WARNING_BYTES) info("profile size warning", profileSizeAdvisory(name, f.file));
    }
    const renderedText = profileFileNames(name)
      .map((file) => renderProfileFile(name, file, vars))
      .filter((t): t is string => t != null)
      .join("\n");
    const pads = referencedPads(renderedText);
    const paths = referencedPaths(renderedText);

    const missingPads = here ? pads.filter((p) => getActivePadByName(here.id, p) == null) : [];

    const projectRoot = here?.path ?? process.cwd();
    const missingPaths = paths.filter((p) => {
      const clean = p.endsWith("/") ? p.slice(0, -1) : p;
      const segments = clean.split("/");
      const last = segments[segments.length - 1];
      const target = last.includes("*") ? segments.slice(0, -1).join("/") : clean;
      return target !== "" && !existsSync(join(projectRoot, target));
    });

    if (missingPads.length > 0) info("profile references", `pad(s) referenced but not here: ${missingPads.join(", ")}`);
    if (missingPaths.length > 0) info("profile references", `path(s) referenced but not here: ${missingPaths.join(", ")}`);

    const checkCommand = cfg?.vars?.check;
    if (checkCommand != null && checkCommand.trim() !== "") {
      info("check", checkCommand);
    } else {
      info("check", "not set in hive.yml; workers are not told what to run before reporting (vars: check: <command>)");
    }
  };

  if (profile) {
    reportProfile(profile, config);
  } else if (here && config?.profile === NO_PROFILE && !getActivePadByName(here.id, "runbook")) {

    fail("profile", `this project ${NO_RUNBOOK_PAD_MESSAGE}`);
  }

  check("stale state", () => {
    const r = janitor();

    if (!r.probed) {

      if (untrustedTmuxServer()) {
        throw new Error(
          `TMUX_TMPDIR points at a private tmux server (${callerTmuxTmpDir()}) while hive is ` +
            `using its default store at ${DEFAULT_DATA_DIR}. Nothing was swept, deliberately: the ` +
            "agents in that store live on the shared tmux server, so this one would report every " +
            "single one of them as dead. Unset TMUX_TMPDIR, or set HIVE_DATA_DIR to a scratch store " +
            "to go with the private server.",
        );
      }
      throw new Error("tmux did not answer, so nothing was swept. Re-run when tmux responds.");
    }
    return `${r.closed_agents} dead agents closed, ${r.cancelled_timers} undeliverable wake-ups cancelled`;
  });

  if (here) {

    const lead = db
      .prepare(
        "SELECT id, tmux_target, tmux_socket, pane_pid FROM agents WHERE project_id = ? AND kind = ? AND status = 'running' ORDER BY id",
      )
      .get(here.id, LEAD_KIND) as ({ id: number } & RowPaneIdentity) | undefined;
    if (lead) {
      const snapshot = liveTargets();
      const ownership = rowOwnership(lead, snapshot);
      const unobserved = !foreignSocket(lead.tmux_socket) && observationFailed(snapshot);
      if (ownership === "gone" || ownership === "reissued") {

        warn(
          "lead",
          (ownership === "reissued"
            ? "the lead's row is running but its pane id now belongs to a different process. "
            : "the lead's row is running but its pane is not live. ") +
            "The janitor leaves lead rows alone on " +
            "purpose, so nothing will fix this by itself. Run `hive lead` to record a fresh pane and reuse " +
            "this identity, or ask a claude session connected to this project's hive MCP server to call " +
            (ownership === "reissued"
              ? `agent_close({agent_id: ${lead.id}, row_only: true}) on it (plain agent_close refuses a pane id ` +
                "that still exists)"
              : "the agent_close tool on it") +
            " to retire the row for good - required before `hive restore`, which " +
            "otherwise refuses while any lead row reads running, and end that session too, since it also " +
            "holds this store open.",
        );
      } else if (ownership === "unknown" && unobserved) {
        warn("lead", "the lead's pane liveness could not be probed (tmux did not answer).");
      } else if (ownership === "unknown") {
        warn(
          "lead",
          `pane identity unknown: the lead's row (agents.id ${lead.id}) cannot be verified as owning pane ` +
            `${lead.tmux_target || "(none)"}, because it is on another tmux socket or no pane pid was recorded ` +
            "for it. Its screen was not read. If this lead is gone, a human or peer lead (never a worker) can " +
            `retire the row with the MCP tool agent_close({agent_id: ${lead.id}, row_only: true}).`,
        );
      }
    }

    const stuck = db
      .prepare(
        "SELECT name, kind, tmux_socket FROM agents WHERE project_id = ? AND status = 'running' AND kind != ?",
      )
      .all(here.id, LEAD_KIND) as { name: string; kind: string; tmux_socket: string }[];
    for (const row of stuck) {
      if (!foreignSocket(row.tmux_socket)) continue;
      warn(
        `${row.kind} ${row.name}`,
        `recorded on tmux socket ${row.tmux_socket}, but this process would use ` +
          `${callerTmuxSocket()}. The janitor cannot judge this row ` +
          "from here, so it stays 'running' - and its name stays taken - until it is probed from wherever " +
          "that socket actually lives.",
      );
    }

    reportUnbriefedWorkers(here.id);

    reportStalledWorkers(here.id);

    reportCrewTeardown(here.id);
  }

  if (here) {
    const workers = db
      .prepare(
        "SELECT name, actor_id, command, kind, tmux_target, tmux_socket, pane_pid FROM agents WHERE project_id = ? AND status = 'running' AND kind = 'agent' ORDER BY id",
      )
      .all(here.id) as ({
      name: string;
      actor_id: string;
      command: string;
      kind: string;
    } & RowPaneIdentity)[];
    const paneSnapshot = workers.length > 0 ? liveTargets() : null;

    let inputBoxClean = 0;
    let inputBoxDrifted = 0;
    let inputBoxUnclassified = 0;

    let leadsProbed = 0;
    let workersProbed = 0;

    const leadRows = db
      .prepare(
        "SELECT name, command, tmux_target, tmux_socket, pane_pid FROM agents WHERE project_id = ? AND kind = ? AND status = 'running' ORDER BY id",
      )
      .all(here.id, LEAD_KIND) as ({ name: string; command: string } & RowPaneIdentity)[];
    const leadSnapshot = leadRows.length > 0 ? (paneSnapshot ?? liveTargets()) : null;
    for (const leadBox of leadRows) {
      const leadHarness = harnessFor(leadBox.command);
      if (!leadHarness.classifiesPaneScreen || rowOwnership(leadBox, leadSnapshot) !== "live") continue;
      leadsProbed += 1;
      const box = leadHarness.paneClassifier!.inputBoxState(leadBox.tmux_target);
      if (box === null) {
        inputBoxUnclassified += 1;
      } else if (box.state === "unknown") {
        inputBoxDrifted += 1;
        warn(
          `lead ${leadBox.name}`,
          "input box classifies 'unknown': an input box is on screen (its own borders were found) but its " +
            "prompt row could not be found inside it. This is the pane a human types into, so the guard that " +
            "protects unsubmitted text is the one at risk (.claude/rules/tmux-and-panes.md, the 'unknown " +
            "exemption' section).",
        );
      } else {
        inputBoxClean += 1;
      }
    }
    let workersReported = 0;
    let dialogCount = 0;

    for (const w of workers) {
      if (reportsAgentStateLog(w)) {
        workersReported += 1;

        // Dispatched through w's OWN harness, never the claude-only import - reading a codex pane
        // with claude's dialog regexes fails silently in either direction (.claude/rules/tmux-and-panes.md).
        const ownership = rowOwnership(w, paneSnapshot);
        const foreign = foreignSocket(w.tmux_socket);
        const unowned = ownership !== "live";
        const workerChoiceCheck = paneClassifierFor(w.command)?.choiceCheck;
        const { awaitingChoice, tail } =
          unowned || !workerChoiceCheck ? { awaitingChoice: null, tail: "" } : workerChoiceCheck(w.tmux_target);
        if (awaitingChoice === true) dialogCount += 1;

        verboseInfo(
          "worker live state",
          `worker ${w.name}`,
          `last log event: ${describeLastLogEvent(lastLogEvent(w.actor_id))}`,
          `permission mode: ${lastPermissionMode(w.actor_id) ?? "unknown (no record)"}`,
          foreign
            ? `pane: recorded on a different tmux socket (${w.tmux_socket}); this process cannot read it`
            : unowned
              ? `pane: not read - pane ownership ${ownership}`
              : `pane: ${describePaneChoice(awaitingChoice)}`,
          ...(foreign
            ? ["tail: (not read - foreign socket)"]
            : unowned
              ? [`tail: (not read - pane ownership ${ownership})`]
              : awaitingChoice === null
              ? ["tail: (pane could not be read)"]
              : tail === ""
                ? ["tail: (pane rendered nothing)"]
                : ["tail:", ...tail.split("\n").map((line) => `| ${line}`)]),
        );
      }

      // Gated on classifiesPaneScreen, not reportsAgentStateLog: this drift check only needs the pane,
      // and a codex worker's pane has been readable since todo 524, independent of whether its
      // agent_state_log is trusted (stateSource, earned by todo 525). Dispatched through the worker's
      // own harness, never the claude-only import above, or a codex worker's screen gets read with
      // claude's regexes (see hive-internals).
      const harness = harnessFor(w.command);
      if (!harness.classifiesPaneScreen || rowOwnership(w, paneSnapshot) !== "live") continue;

      workersProbed += 1;
      const box = harness.paneClassifier!.inputBoxState(w.tmux_target);

      if (box === null) {
        inputBoxUnclassified += 1;
      } else if (box.state === "unknown") {
        inputBoxDrifted += 1;
        warn(
          `worker ${w.name}`,
          "input box classifies 'unknown': an input box is on screen (its own borders were found) but its prompt " +
            "row could not be found inside it (.claude/rules/tmux-and-panes.md, the 'unknown exemption' section).",
        );
      } else {
        inputBoxClean += 1;
      }
    }

    info(
      "worker detail",
      `${workersReported} worker(s)${dialogCount > 0 ? `, ${dialogCount} awaiting a dialog` : ""}; ` +
        "--verbose for last log event, permission mode and pane tail per worker, or `hive status` for live state",
    );

    const inputBoxChecked = inputBoxClean + inputBoxDrifted + inputBoxUnclassified;

    if (inputBoxChecked > 0) {
      info(
        "input box classifier",
        `${inputBoxChecked} running box(es) probed (${describeProbed(workersProbed, leadsProbed)}): ` +
          `${inputBoxClean} classified cleanly, ` +
          `${inputBoxDrifted} classified 'unknown', ${inputBoxUnclassified} not classified (no box currently on ` +
          "screen to classify - a dialog, mid-turn, or an unreadable pane)",
      );

      if (inputBoxDrifted > 0) {
        warn(
          "input box classifier",
          inputBoxDrifted === inputBoxChecked
            ? "every probed input box in this project classified 'unknown' - the chrome-change signature, not " +
                "pane-specific noise. The wake hold, agent_send's text refusal and agent_rename's refusal have " +
                `likely reverted to pre-guard behaviour on every pane probed here (${inputBoxChecked}) ` +
                "(.claude/rules/tmux-and-panes.md, the 'unknown exemption' section)."
            : `${inputBoxDrifted} of ${inputBoxChecked} probed input boxes in this project classified 'unknown' - ` +
                "some but not all, so this reads as pane-specific rather than project-wide drift; the guards " +
                "above still work on the other worker(s)' panes.",
        );
      }
    }
  }

  const hiveSessions = (): { sessions: string[]; answered: boolean } => {
    try {
      return {
        sessions: listSessionNames()
          .trim()
          .split("\n")
          .filter((s) => s.startsWith(SESSION_PREFIX)),
        answered: true,
      };
    } catch (e) {

      return { sessions: [], answered: tmuxSaysNothingThere(e) };
    }
  };
  const { sessions: allSessions, answered: tmuxAnswered } = tmuxChecks ? hiveSessions() : { sessions: [], answered: true };
  if (tmuxChecks && !tmuxAnswered) {

    warn(
      "tmux server",
      `tmux did not answer: the call either hit its bound against a server hive itself talks to, or ` +
        "failed in a way that is not an answer about the world at all. Either way the session, window-stamp " +
        "and view-session lines below say unknown rather than none.",
      "the orphaned-scratch-server report above deliberately EXCLUDES this live socket, so it cannot see this " +
        "one either. Resolve it by hand: `tmux display-message -p '#{socket_path}'`, then `tmux -S <path> " +
        "list-sessions` to confirm it is unreachable.",
    );
  }
  if (tmuxChecks) check("sessions", () => {
    if (!tmuxAnswered) return "unknown - tmux did not answer";
    const base = allSessions.filter((s) => !isViewSessionName(s));
    return base.length > 0 ? base.join(", ") : "none running";
  });

  if (tmuxChecks) check("window stamps", () => {
    const session = sessionName();

    if (!tmuxAnswered) return "unknown - tmux did not answer";

    if (!allSessions.includes(session)) return "no session";
    const byProject = new Map<string, string[]>();
    for (const { window, projectId } of listOwnedWindows(session)) {
      if (projectId === "") continue;
      byProject.set(projectId, [...(byProject.get(projectId) ?? []), window]);
    }
    const duplicates = [...byProject.entries()].filter(([, windows]) => windows.length > 1);
    if (duplicates.length > 0) {
      throw new Error(
        duplicates
          .map(
            ([owner, windows]) =>
              `project ${owner} is stamped on ${windows.length} windows (${windows.join(", ")}). ` +
              "Only the lowest-indexed one is ever found, so this project's lead and its workers can end up " +
              "in different tabs. Move the panes into one window (tmux join-pane -t <window>) and " +
              `unstamp the other (tmux set-window-option -t <window> -u @hive-project-id).`,
          )
          .join("\n        "),
      );
    }
    const stamped = [...byProject.keys()].length;
    return stamped > 0 ? `${stamped} project window(s), no duplicates` : "no project windows";
  });

  for (const name of allSessions.filter(isViewSessionName)) {
    let hasClient: boolean;
    try {
      hasClient = sessionClients(name).trim() !== "";
    } catch {

      continue;
    }
    if (hasClient) continue;

    warn(
      "view session",
      `${name} has no attached client, so it did not clean itself up (destroy-unattached should remove a view ` +
        "the instant its client detaches). Not touched here - a view session owns no panes, so removing it can " +
        `never lose a worker's output, but doctor's own posture stops at reporting. Remove it by hand: ` +
        `tmux kill-session -t '=${name}'`,
    );
  }
  check("backups", () => {
    const health = backupHealth(db, dataDir);
    if (!health.ok) throw new Error(health.message);
    return health.message;
  });
  {
    const { mode } = loaded.attach;
    if (tmuxChecks && mode === "raw") {
      try {
        const owned = listWindowOwnership()
          .trim()
          .split("\n")
          .map((row) => row.split("\t"))

          .filter(([target, marker]) => {
            const [sess] = target.split(":");
            return target.startsWith(SESSION_PREFIX) && marker === "1" && !isViewSessionName(sess);
          });
        for (const [target] of owned) {
          const pane = listPaneIds(target).trim().split("\n")[0];
          const option = (scope: "-p" | "-w", optionName: string): string =>
            showOption(scope, scope === "-p" ? pane : target, optionName).trim();
          info(
            `tmux window ${target}`,
            `allow-passthrough ${option("-p", "allow-passthrough")}; ` +
              `pane-border-status ${option("-w", "pane-border-status")}; ` +
              `pane-border-format ${JSON.stringify(option("-w", "pane-border-format"))}; ` +
              `monitor-bell ${option("-w", "monitor-bell")}`,
          );
        }
      } catch {}
    }
  }

  if (here) {
    const procs = snapshotProcesses(here.id);
    if (procs.length > 0) {
      const { running, hidden, unlocated, notStarted } = processCounts(procs);
      const located = unlocated > 0 ? `${hidden} hidden, ${unlocated} hive cannot locate` : `${hidden} hidden`;
      info("processes", `${running} running (${located}), ${notStarted} defined not running`);
    }
  }

  const problems = failures + (strict ? gatingWarnings : 0);
  const tail = strict
    ? `${warnings} warning(s), ${gatingWarnings} promoted by --strict.`
    : `${warnings} warning(s).`;
  console.log(
    failures === 0 && warnings === 0 ? "\nAll good." : `\n${problems} problem(s) found, ${tail}`,
  );
  process.exit(problems === 0 ? 0 : 1);
}

function cmdStatusline(): void {
  let project: Project | null;
  try {
    project = pinnedOrCwdProject();
  } catch {

    return;
  }
  if (!project) return;
  const count = (sql: string) => (db.prepare(sql).get(project.id) as { n: number }).n;
  const agents = count(
    "SELECT COUNT(*) AS n FROM agents WHERE project_id = ? AND status = 'running' AND kind = 'agent'",
  );
  const commands = count(
    "SELECT COUNT(*) AS n FROM agents WHERE project_id = ? AND status = 'running' AND kind = 'command'",
  );

  const todos = count(
    `SELECT COUNT(*) AS n FROM todos t WHERE t.project_id = ? AND ${ACTIVE_TODO_SQL}`,
  );
  const ready = count(
    `SELECT COUNT(*) AS n FROM todos t
     WHERE t.project_id = ? AND ${ACTIVE_TODO_SQL}
       AND NOT EXISTS (${OPEN_BLOCKERS_SQL})`,
  );
  const pads = count("SELECT COUNT(*) AS n FROM pads WHERE project_id = ? AND archived = 0");
  const wakes = count(`SELECT COUNT(*) AS n FROM wakes WHERE project_id = ? AND ${ACTIVE_TIMER_WHERE}`);
  const schemaAhead = storeSchemaAhead(db);

  // One statement, not two: the count and the chosen row must come from the same read, or a wake that
  // delivers/re-arms between two separate queries leaves the second with no row to read.
  const held = db
    .prepare(
      `WITH chosen AS (
         SELECT held_reason, first_held_at FROM wakes
          WHERE project_id = ? AND ${ACTIVE_TIMER_WHERE} AND ${heldWakeWhere()}
          ORDER BY (held_reason LIKE ?) DESC, (held_reason LIKE ?) ASC,
                   first_held_at IS NULL ASC, first_held_at ASC
          LIMIT 1
       )
       SELECT
         (SELECT COUNT(*) FROM wakes WHERE project_id = ? AND ${ACTIVE_TIMER_WHERE} AND ${heldWakeWhere()}) AS n,
         (SELECT held_reason FROM chosen) AS held_reason,
         (SELECT first_held_at FROM chosen) AS first_held_at`,
    )
    .get(
      project.id,
      `${HELD_REASON_UNSUBMITTED_INPUT_PREFIX}%`,
      `${HELD_REASON_UNCLASSIFIABLE_PANE_PREFIX}%`,
      project.id,
    ) as {
    n: number;
    held_reason: string | null;
    first_held_at: string | null;
  };

  if (agents + commands + todos + pads + wakes === 0 && !schemaAhead) return;

  const s = (n: number) => (n === 1 ? "" : "s");
  const parts = [
    `${agents} agent${s(agents)}`,
    `${todos} todo${s(todos)}${todos > 0 ? ` (${ready} ready)` : ""}`,
    `${pads} pad${s(pads)}`,
  ];
  if (commands > 0) parts.push(`${commands} cmd${s(commands)}`);
  if (wakes > 0) parts.push(`${wakes} wake${s(wakes)}`);
  if (held.n > 0) {
    const age = held.first_held_at ? humanizeAge(ageSecondsSince(held.first_held_at)) : "?";
    parts.push(`${held.n} held (${age}, ${heldReasonLabel(held.held_reason)})`);
  }
  if (schemaAhead) parts.push("store ahead (update hive)");
  let turns: number | null = null;
  let budget: { warn: number; stop: number } | null = null;
  let handoff: string | null = null;
  try {
    const actorId = process.env.HIVE_AGENT_ID;
    if (actorId) {
      const lead = db.prepare(
        "SELECT id AS lead FROM agents WHERE project_id = ? AND actor_id = ? AND kind = 'lead' AND status = 'running'",
      ).get(project.id, actorId) as { lead: number } | undefined;
      if (lead) {
        handoff = handoffStatusSegment(lead.lead);
        let inputPath = "";
        if (!process.stdin.isTTY) {
          try {
            const raw = readFileSync(0, "utf8").trim();
            const input = raw ? JSON.parse(raw) as { transcript_path?: unknown } : null;
            inputPath = typeof input?.transcript_path === "string" ? input.transcript_path : "";
          } catch {}
        }
        turns = readTurnCount(inputPath);
        budget = loadProjectYml(project.path).config?.lead_turn_budget ?? null;
      }
    }
  } catch {}
  if (turns !== null) {
    const color = budget === null ? "" : turns >= budget.stop ? "\x1b[31m" : turns >= budget.warn ? "\x1b[33m" : "";
    parts.push(`${color}turns ${turns}${color ? "\x1b[0m" : ""}`);
  }
  if (handoff !== null) parts.push(handoff);
  console.log(`\x1b[33m⬡\x1b[0m \x1b[2mhive:\x1b[0m ${parts.join(" \x1b[2m·\x1b[0m ")}`);
}

function padSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "pad";
}

const padExportPrefix = (projectId: number, name: string) =>
  `hive-pad-${projectId}-${padSlug(name)}.r`;

function findPadExports(projectId: number, name: string): string[] {
  const prefix = padExportPrefix(projectId, name);
  return readdirSync(tmpdir())
    .filter((f) => f.startsWith(prefix) && f.endsWith(".md"))
    .map((f) => join(tmpdir(), f));
}

function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function nextCandidates(): PortfolioProject[] {
  const queenRoot = canonicalPath(join(storeDir(), "queen"));
  const byCount = (a: number, b: number) => b - a;
  const waitsOnYou = (p: PortfolioProject) => p.needs_human + p.questions_pending;
  return collectPortfolio()
    .projects.filter(
      (p) =>
        (p.lane === "waiting_on_you" || p.lane === "stuck" || (p.lane === "moving" && waitsOnYou(p) > 0)) &&
        canonicalPath(p.root) !== queenRoot,
    )
    .sort((a, b) => {
      const tier = (p: PortfolioProject) => (p.lane === "waiting_on_you" ? 0 : waitsOnYou(p) > 0 ? 1 : 2);
      if (tier(a) !== tier(b)) return tier(a) - tier(b);
      if (a.lane === "waiting_on_you") {
        return (
          byCount(waitsOnYou(a), waitsOnYou(b)) ||
          a.last_activity_at.localeCompare(b.last_activity_at) ||
          a.id - b.id
        );
      }
      return (
        byCount(waitsOnYou(a), waitsOnYou(b)) ||
        byCount(a.todos.blocked_in_progress, b.todos.blocked_in_progress) ||
        byCount(a.wakes.overdue, b.wakes.overdue) ||
        byCount(a.workers.needs_input, b.workers.needs_input) ||
        a.last_activity_at.localeCompare(b.last_activity_at) ||
        a.id - b.id
      );
    });
}

function collectProjectById(id: number): PortfolioProject | undefined {
  return collectPortfolio().projects.find((p) => p.id === id);
}

async function cmdNext(argv: string[]): Promise<void> {
  const parsed = parseArgs(argv, { flags: ["--print"] });
  if (parsed.positional.length > 0) parsed.unknown.push(parsed.positional[0]);
  rejectUnknownFlags("next", parsed, "--print");
  if (process.env.HIVE_PROJECT_LOCK === "1") {
    console.error(
      "hive next: this session is locked to one project (HIVE_PROJECT_LOCK=1) and cannot jump to another. Run it from a pane outside a worker session.",
    );
    process.exit(1);
  }
  const chosen = nextCandidates()[0];
  if (!chosen) {
    console.log("No project needs you: none is waiting, stuck, or holding a needs-human item.");
    return;
  }
  console.log(
    JSON.stringify({
      project_id: chosen.id,
      name: chosen.name,
      root: chosen.root,
      lane: chosen.lane,
      reasons: chosen.reasons,
      lead_state: chosen.lead.state,
    }),
  );
  if (parsed.flags.has("--print")) return;
  assertQueenCrossProjectWrite("hive next", chosen.id, {});

  if (!chosen.root_exists) {
    console.error(`hive next: project ${chosen.id} ("${chosen.name}") root is missing: ${chosen.root}. Remove the stale project with the project_prune tool, or restore the directory.`);
    process.exit(1);
  }
  let state = collectProjectById(chosen.id)?.lead.state ?? "none";
  if (state === "unknown") {
    console.error(
      `hive next: cannot tell whether the lead for project ${chosen.id} ("${chosen.name}") is alive (tmux did not answer for its socket). Starting nothing.`,
    );
    process.exit(1);
  }
  await cmdLead([chosen.root, "--detach"]);
  state = collectProjectById(chosen.id)?.lead.state ?? "none";
  if (state !== "alive" || (process.exitCode !== undefined && process.exitCode !== 0)) {
    console.error(`hive next: the lead for project ${chosen.id} ("${chosen.name}") did not start cleanly (${state}). Not attaching.`);
    process.exit(1);
  }
  cmdAttach([chosen.root]);
}

function cmdQueenAudit(argv: string[]): void {
  const parsed = parseArgs(argv, { flags: ["--json"], valued: ["--project-id", "--limit"] });
  if (parsed.positional.length > 0) parsed.unknown.push(parsed.positional[0]);
  rejectUnknownFlags("queen-audit", parsed, "--project-id <id>, --limit <n>, --json");
  requireFlagValues("queen-audit", parsed);
  let report: ReturnType<typeof listQueenAudit>;
  try {
    const project = pinnedOrCwdProject();
    if (!project) throw new Error("hive queen-audit: the cwd is not a registered project. Run this command from a registered project.");
    report = listQueenAudit({
      project_id: parsed.values.has("--project-id") ? Number(parsed.values.get("--project-id")) : undefined,
      limit: parsed.values.has("--limit") ? Number(parsed.values.get("--limit")) : undefined,
    }, project.id);
  } catch (e) {
    console.error(errorMessage(e));
    process.exitCode = 1;
    return;
  }
  if (parsed.flags.has("--json")) {
    console.log(JSON.stringify(report));
    return;
  }
  if (report.entries.length === 0) {
    console.log("No queen audit entries recorded.");
    return;
  }
  for (const entry of report.entries) {
    console.log(`${entry.created_at} UTC  ${entry.actor_id} -> target #${entry.target_project_id}\n` +
      `  ${entry.operation}  ${entry.resource_type} #${entry.resource_id}\n  ${entry.summary}`);
  }
}

function cmdCrew(argv: string[]): void {
  const parsed = parseArgs(argv, { flags: ["--json"] });
  if (parsed.positional.length > 0) parsed.unknown.push(parsed.positional[0]);
  rejectUnknownFlags("crew", parsed, "--json");
  if (!parsed.flags.has("--json")) {
    console.error("hive crew: usage: hive crew --json. It prints one JSON snapshot of this project's workers, todos and wakes.");
    process.exit(1);
  }
  const problem = crewStoreProblem();
  if (problem) {
    console.error(`hive crew: ${problem}. Run any other hive command once (for example hive status) to migrate it, then retry.`);
    process.exit(1);
  }
  let project: Project | null;
  try {
    project = pinnedOrCwdProject();
  } catch (e) {
    console.error(`hive crew: ${errorMessage(e)}`);
    process.exit(1);
  }
  if (!project) {
    console.error("hive crew: this directory is not a registered hive project. cd to a registered checkout, or run `hive init` here to register it.");
    process.exit(1);
  }
  console.log(JSON.stringify(collectCrew(project, new Date())));
}

async function cmdCrewRestore(argv: string[]): Promise<void> {
  const parsed = parseArgs(argv, { flags: ["--dry-run", "--json"] });
  if (parsed.positional.length > 0) parsed.unknown.push(parsed.positional[0]);
  rejectUnknownFlags("crew-restore", parsed, "--dry-run and --json");
  const dryRun = parsed.flags.has("--dry-run");
  let project: Project | null;
  try {
    project = pinnedOrCwdProject();
  } catch (e) {
    console.error(`hive crew-restore: ${errorMessage(e)}`);
    process.exitCode = 1;
    return;
  }
  if (!project) {
    console.error("hive crew-restore: this directory is not a registered hive project.");
    process.exitCode = 1;
    return;
  }

  const snapshot = liveTargets();
  const workers = db
    .prepare("SELECT * FROM agents WHERE project_id = ? AND kind = 'agent' ORDER BY id")
    .all(project.id) as AgentRow[];
  const candidates = workers.filter((worker) => {
    if (worker.parked_at) return false;
    if (worker.status === "closed") return worker.recovery_state === "pending";
    return worker.status === "running";
  });
  const notConsidered = workers.length - candidates.length;
  const rows: {
    agent_id: number;
    name: string;
    outcome: "restored" | "would_restore" | "skipped" | "failed";
    reason?: string;
    tmux_target?: string;
  }[] = [];

  for (const initial of candidates) {
    let candidate = initial;
    if (candidate.status === "running") {
      if (!candidate.tmux_target) {
        rows.push({ agent_id: candidate.id, name: candidate.name, outcome: "skipped", reason: "resume is already in flight or was interrupted before pane publication; inspect manually" });
        continue;
      }
      const ownership = rowOwnership(candidate, snapshot);
      if (ownership === "live") {
        rows.push({ agent_id: candidate.id, name: candidate.name, outcome: "skipped", reason: "the recorded pane is still live" });
        continue;
      }
      if (ownership === "unknown") {
        rows.push({ agent_id: candidate.id, name: candidate.name, outcome: "skipped", reason: snapshot === null ? "tmux ownership could not be checked" : "pane ownership is unknown" });
        continue;
      }
      if (ownership !== "gone" && ownership !== "reissued") {
        rows.push({ agent_id: candidate.id, name: candidate.name, outcome: "skipped", reason: "the row changed while it was inspected" });
        continue;
      }
      if (!dryRun) {
        const expected = {
          tmux_target: candidate.tmux_target,
          tmux_socket: candidate.tmux_socket,
          pane_pid: candidate.pane_pid,
        };
        if (!markWorkerLost(candidate.id, expected)) {
          const latest = db.prepare("SELECT * FROM agents WHERE id = ? AND project_id = ?").get(candidate.id, project.id) as AgentRow | undefined;
          if (!latest || latest.status !== "closed" || latest.recovery_state !== "pending") {
            rows.push({ agent_id: initial.id, name: initial.name, outcome: "skipped", reason: "the row changed before crash recovery could be claimed" });
            continue;
          }
          candidate = latest;
        } else {
          const latest = db.prepare("SELECT * FROM agents WHERE id = ? AND project_id = ?").get(candidate.id, project.id) as AgentRow | undefined;
          if (!latest) {
            rows.push({ agent_id: initial.id, name: initial.name, outcome: "skipped", reason: "the row was removed during crash recovery" });
            continue;
          }
          candidate = latest;
        }
      } else {
        candidate = { ...candidate, status: "closed", recovery_state: "pending" };
      }
    }

    if (candidate.parked_at) {
      rows.push({ agent_id: candidate.id, name: candidate.name, outcome: "skipped", reason: "parked workers are not crash recoveries" });
      continue;
    }
    if (candidate.status !== "closed" || candidate.recovery_state !== "pending") {
      rows.push({ agent_id: candidate.id, name: candidate.name, outcome: "skipped", reason: "row is not marked for crash recovery" });
      continue;
    }

    const validation = validateResumeWorker(project, candidate, {
      parentActor: candidate.parent_actor_id,
      recoveryOnly: true,
    });
    candidate = validation.agent;
    if (validation.stateProblem) {
      rows.push({ agent_id: candidate.id, name: candidate.name, outcome: "skipped", reason: "the row changed before recovery validation" });
      continue;
    }
    if (validation.blocker) {
      rows.push({ agent_id: candidate.id, name: candidate.name, outcome: dryRun ? "skipped" : "failed", reason: validation.blocker });
      continue;
    }
    if (dryRun) {
      rows.push({ agent_id: candidate.id, name: candidate.name, outcome: "would_restore" });
      continue;
    }

    try {
      const receipt = await resumeWorker(project.id, candidate.id, {
        parentActor: candidate.parent_actor_id!,
        recoveryOnly: true,
      });
      rows.push({ agent_id: receipt.agent_id, name: receipt.name, outcome: "restored", tmux_target: receipt.tmux_target });
    } catch (e) {
      const latest = db.prepare("SELECT status, recovery_state FROM agents WHERE id = ? AND project_id = ?").get(candidate.id, project.id) as { status: string; recovery_state: string } | undefined;
      if (latest?.status !== "closed" || latest.recovery_state !== "pending") {
        rows.push({ agent_id: candidate.id, name: candidate.name, outcome: "skipped", reason: "the row changed before the guarded recovery claim" });
      } else {
        rows.push({ agent_id: candidate.id, name: candidate.name, outcome: "failed", reason: errorMessage(e) });
      }
    }
  }

  if (parsed.flags.has("--json")) {
    console.log(JSON.stringify({ project_id: project.id, dry_run: dryRun, rows, not_considered: notConsidered }));
  } else {
    const counts = { restored: 0, would_restore: 0, skipped: 0, failed: 0 };
    for (const row of rows) {
      counts[row.outcome]++;
      const target = row.tmux_target ? ` ${row.tmux_target}` : "";
      const reason = row.reason ? `: ${row.reason}` : "";
      console.log(`${row.outcome.padEnd(13)} agent ${row.agent_id} ${row.name}${target}${reason}`);
    }
    console.log(`crew-restore: ${counts.restored} restored, ${counts.would_restore} would restore, ${counts.skipped} skipped, ${counts.failed} failed, ${notConsidered} not considered`);
  }
  if (rows.some((row) => row.outcome === "failed")) process.exitCode = 1;
}

function cmdPortfolio(argv: string[]): void {
  const parsed = parseArgs(argv, { flags: ["--json"] });
  if (parsed.positional.length > 0) parsed.unknown.push(parsed.positional[0]);
  rejectUnknownFlags("portfolio", parsed, "--json");
  const report = collectPortfolio();
  if (parsed.flags.has("--json")) {
    console.log(JSON.stringify(report));
    return;
  }
  if (report.projects.length === 0) {
    console.log("No registered projects.");
    return;
  }
  for (const p of report.projects) {
    const w = p.workers;
    const t = p.todos;
    console.log(
      `${p.lane.padEnd(14)} ${p.name} (#${p.id})${p.root_exists ? "" : "  [root missing]"}\n` +
        `  why: ${p.reasons.join(", ")}\n` +
        `  lead ${leadText(p)}; workers ${w.working} working, ${w.idle} idle, ${w.needs_input} needs input, ` +
        `${w.other} other, ${w.unreachable} unreachable, ${w.unconfirmed} unconfirmed\n` +
        `  todos ${t.open} open, ${t.in_progress} in progress, ${t.blocked} blocked, ${t.high} high; ` +
        `needs human ${p.needs_human}; questions ${p.questions_pending} pending; wakes ${p.wakes.pending} pending, ${p.wakes.overdue} overdue\n` +
        `  last activity ${p.last_activity_at} UTC`,
    );
  }
  const l = report.totals.lanes;
  console.log(
    `\n${report.totals.projects} project(s): ${l.waiting_on_you} waiting on you, ${l.stuck} stuck, ${l.moving} moving, ${l.quiet} quiet`,
  );
}

async function cmdProject(argv: string[]): Promise<void> {
  const parsed = parseArgs(argv, { flags: ["--yes", "-y"] });
  rejectUnknownFlags("project", parsed, "--yes/-y");
  const [verb, ref] = parsed.positional;
  if (verb !== "rm" || !ref || parsed.positional.length > 2) {
    console.log("Usage: hive project rm <id|path> [--yes]");
    process.exit(1);
  }
  if (process.env.HIVE_PROJECT_LOCK === "1" || agentProjectPin() != null) {
    console.log("hive project rm: this session is locked to one project (HIVE_PROJECT_LOCK=1) and cannot remove projects.");
    process.exit(1);
  }

  let target: Project | undefined;
  if (/^\d+$/.test(ref)) target = getProject(Number(ref));
  else target = getProjectByPath(ref) ?? getProjectByPath(canonicalPath(ref));
  if (!target) {
    console.log(`hive project rm: "${ref}" is not a registered project id or exact registered path. List them with the project_list tool.`);
    process.exit(1);
  }
  if (findProjectForCwd()?.id === target.id) {
    console.log(`hive project rm: project ${target.id} ("${target.name}") is the one this directory belongs to and is never removed from itself. Run it from another project.`);
    process.exit(1);
  }
  assertQueenCrossProjectWrite("hive project rm", target.id, {});

  const counts = projectRowCounts(target.id);
  console.log(`Project ${target.id}: "${target.name}" (${target.path})`);
  console.log(Object.keys(counts).length > 0 ? `It owns ${formatRowCounts(counts)}.` : "It owns no rows.");
  console.log("A snapshot of the store is taken first. Restore it with: hive restore <name>");

  if (!parsed.flags.has("--yes") && !parsed.flags.has("-y")) {
    const confirmed = await confirmYesNo("Remove this project and everything it owns? [y/N] ");
    if (confirmed === null) {
      console.log("Not removed: run hive interactively to confirm, or pass --yes.");
      process.exit(1);
    }
    if (!confirmed) {
      console.log("Not removed.");
      process.exit(1);
    }
  }

  const removed = removeProject(target.id, {
    snapshot: true,
    onRemoved: (r) =>
      confirmQueenWrite("hive project rm", r.deleted.id, {}, { project_id: r.deleted.id, name: r.deleted.name, counts: r.counts }),
  });
  console.log(`Removed project ${removed.deleted.id} ("${removed.deleted.name}").`);
  if (Object.keys(removed.counts).length > 0) console.log(`Deleted ${formatRowCounts(removed.counts)}.`);
  console.log(`Snapshot: ${removed.snapshot}`);
  console.log("Its actors and any files it left on disk are untouched; actor_prune removes inert actors.");
}

function cmdBackups(): void {
  const snapshots = listSnapshots(dataDir);
  if (snapshots.length === 0) {
    console.log(`No backups yet in ${backupsDir(dataDir)}.`);
    console.log("They are taken automatically before migrations and hourly while any hive session is open.");
    return;
  }
  for (const s of snapshots) {
    console.log(
      `${s.name}  ${s.reason.padEnd(9)} ${formatBytes(s.sizeBytes).padStart(7)}  ${s.createdAt.toISOString()}`,
    );
  }
  console.log(`\n${snapshots.length} backup(s), ${formatBytes(totalSizeBytes(snapshots))} total, in ${backupsDir(dataDir)}`);
  console.log(`Restore one with: hive restore <name>`);
}

function activeHiveUsage(): string[] {
  const reasons: string[] = [];
  const runningNonLeads = (
    db.prepare("SELECT COUNT(*) AS c FROM agents WHERE status = 'running' AND kind != ?").get(LEAD_KIND) as {
      c: number;
    }
  ).c;
  if (runningNonLeads > 0) reasons.push(`${runningNonLeads} agent(s)/command(s) recorded as running`);

  const leadRows = (
    db.prepare("SELECT COUNT(*) AS c FROM agents WHERE status = 'running' AND kind = ?").get(LEAD_KIND) as {
      c: number;
    }
  ).c;
  if (leadRows > 0) {

    reasons.push(
      `${leadRows} lead session(s) recorded as running - run \`hive doctor\` to check whether each is ` +
        "actually live; a confirmed-dead one can be retired by asking a claude session connected to this " +
        "project's hive MCP server to call the agent_close tool on it, which lets a later restore proceed " +
        "without --force. End that session before restoring either way, since it holds this store open too.",
    );
  }

  try {

    const sessions = listSessionNames()
      .trim()
      .split("\n")

      .filter((s) => s.startsWith(SESSION_PREFIX) && !isViewSessionName(s));
    if (sessions.length > 0) reasons.push(`tmux session(s) still running: ${sessions.join(", ")}`);
  } catch (e) {

    if (!tmuxSaysNothingThere(e)) {
      reasons.push(
        "tmux did not answer, so whether hive sessions are still running is UNKNOWN - the server may be " +
          `wedged, or the probe failed for another reason: ${errorMessage(e)}. A restore ` +
          "overwrites this store, so an unanswered probe blocks rather than passes. Confirm by hand with " +
          "`tmux display-message -p '#{socket_path}'` and `tmux -S <path> list-sessions`; reap a wedged " +
          "server before restoring, or pass --force if you are certain nothing is using this store.",
      );
    }

  }
  return reasons;
}

async function cmdRestore(argv: string[]): Promise<void> {
  const parsed = parseArgs(argv, { flags: ["--yes", "-y", "--force"] });
  rejectUnknownFlags("restore", parsed, "--yes/-y and --force");

  const yes = parsed.flags.has("--yes") || parsed.flags.has("-y");
  const force = parsed.flags.has("--force");
  const name = parsed.positional[0];
  if (!name) {
    console.log("Usage: hive restore <name> [--yes] [--force]");
    console.log("List available snapshots with: hive backups");
    process.exit(1);
  }

  let preview;
  try {
    preview = previewRestore(dataDir, name);
  } catch (e) {
    console.log(errorMessage(e));
    process.exit(1);
  }

  const activity = activeHiveUsage();
  if (activity.length > 0 && !force) {
    console.log("Refusing to restore: this store looks like it is still in use.");
    for (const reason of activity) console.log(`  ${reason}`);
    console.log(
      "Close those sessions first, or pass --force: a server on this version will refuse every " +
        "hive tool once it notices (up to one tick of writes lost first); an older server has no " +
        "such guard and will keep writing to a file that no longer exists until it exits, losing " +
        "that work silently.",
    );
    process.exit(1);
  }

  console.log("This will overwrite:");
  console.log(
    `  ${preview.currentDbPath}` +
      (preview.currentDbExists ? ` (${formatBytes(preview.currentDbSizeBytes)})` : " (does not exist yet)"),
  );
  if (preview.hasProfiles) console.log(`  ${join(dataDir, "profiles")}`);
  console.log(
    `with the snapshot "${preview.snapshot.name}" (${formatBytes(preview.snapshot.sizeBytes)}, ` +
      `${preview.snapshot.reason}, taken ${preview.snapshot.createdAt.toISOString()}).`,
  );
  console.log("\nRestart every other hive session using this store once this completes.");

  if (!yes) {
    const confirmed = await confirmYesNo("Overwrite the live store with this snapshot? [y/N] ");
    if (confirmed === null) {
      console.log("Not restored: run hive interactively to confirm, or pass --yes.");
      return;
    }
    if (!confirmed) {
      console.log("Not restored.");
      return;
    }
  }

  const preRestoreBackup = backupNow(db, dataDir, "manual", new Set([preview.snapshot.name]));
  if (preRestoreBackup.ok) {
    console.log(`Snapshotted the current store first: ${preRestoreBackup.path}`);
  } else {
    console.log(`Warning: could not snapshot the current store before restoring: ${preRestoreBackup.error}`);
  }

  db.close();
  const { restoredProfiles } = restoreSnapshot(dataDir, name);
  console.log(`Restored hive.db from "${name}"${restoredProfiles ? " (and profiles/)" : ""}.`);
}

function flagValue(argv: string[], flag: string): string | undefined {
  const i = argv.indexOf(flag);
  return i !== -1 ? argv[i + 1] : undefined;
}

interface ParsedArgs {
  positional: string[];
  flags: Set<string>;
  values: Map<string, string | undefined>;
  unknown: string[];
  missingValue: { flag: string; got: string }[];
}

function parseArgs(argv: string[], spec: { flags?: string[]; valued?: string[] }): ParsedArgs {
  const knownFlags = new Set(spec.flags ?? []);
  const knownValued = new Set(spec.valued ?? []);
  const flags = new Set<string>();
  const values = new Map<string, string | undefined>();
  const positional: string[] = [];
  const unknown: string[] = [];
  const missingValue: { flag: string; got: string }[] = [];
  const consumedAsValue = new Set<number>();
  let endOfFlags = false;

  for (let i = 0; i < argv.length; i++) {
    if (consumedAsValue.has(i)) continue;
    const a = argv[i];
    if (endOfFlags) {
      positional.push(a);
    } else if (a === "--") {
      endOfFlags = true;
    } else if (knownValued.has(a)) {
      const next = argv[i + 1];
      const nextIsFlagOrSeparator = next === "--" || knownFlags.has(next as string) || knownValued.has(next as string);
      if (nextIsFlagOrSeparator) {
        if (!values.has(a)) missingValue.push({ flag: a, got: next as string });
      } else {
        if (!values.has(a)) values.set(a, next);
        consumedAsValue.add(i + 1);
      }
    } else if (knownFlags.has(a)) {
      flags.add(a);
    } else if (a.startsWith("-")) {
      unknown.push(a);
    } else {
      positional.push(a);
    }
  }

  return { positional, flags, values, unknown, missingValue };
}

function rejectUnknownFlags(command: string, parsed: ParsedArgs, flagsText: string): void {
  if (parsed.unknown.length === 0) return;
  console.error(`hive ${command}: unknown argument "${parsed.unknown[0]}". Flags are ${flagsText}.`);
  process.exit(1);
}

function requireFlagValues(command: string, parsed: ParsedArgs): void {
  if (parsed.missingValue.length === 0) return;
  const { flag, got } = parsed.missingValue[0];
  console.error(`hive ${command}: ${flag} requires a value (got ${got})`);
  process.exit(1);
}

function cmdTodos(argv: string[]): void {
  const parsed = parseArgs(argv, { flags: ["--all"], valued: ["--status", "--tag"] });
  for (const flag of ["--status", "--tag"] as const) {
    const index = argv.indexOf(flag);
    const value = index === -1 ? undefined : argv[index + 1];
    if (index === -1 || (value !== undefined && !value.startsWith("--"))) continue;
    if (flag === "--status") {
      console.log(`Usage: hive todos --status <s>  where <s> is one of: ${TODO_STATUSES.join(", ")}`);
    } else {
      console.log("Usage: hive todos --tag <t>");
    }
    process.exit(1);
  }
  rejectUnknownFlags("todos", parsed, "--all, --status <status>, --tag <tag>");
  requireFlagValues("todos", parsed);
  const project = resolveProjectForRead("todos");

  const all = parsed.flags.has("--all");
  const status = parsed.values.get("--status");

  if (parsed.values.has("--status") && status === undefined) {
    console.log(`Usage: hive todos --status <s>  where <s> is one of: ${TODO_STATUSES.join(", ")}`);
    process.exit(1);
  }
  if (status !== undefined && !(TODO_STATUSES as readonly string[]).includes(status)) {
    console.log(`Unknown status "${status}". Valid: ${TODO_STATUSES.join(", ")}`);
    process.exit(1);
  }
  const tag = parsed.values.get("--tag");

  if (parsed.values.has("--tag") && tag === undefined) {
    console.log("Usage: hive todos --tag <t>");
    process.exit(1);
  }

  const statuses = all ? undefined : status ? [status] : ["open", "in_progress"];

  const { todos, total_count } = listTodoSummaries(project.id, {
    statuses,
    tags: tag ? [tag] : undefined,
  });
  if (todos.length === 0) {

    const statusDesc = all ? "" : status ? `${status} ` : "open ";
    const tagDesc = tag ? ` with tag "${tag}"` : "";
    const hint = all ? "" : " Try --all.";
    console.log(`No ${statusDesc}todos in project "${project.name}"${tagDesc}.${hint}`);
    return;
  }

  const slugById = new Map(
    (
      db
        .prepare(
          `SELECT id, slug FROM todos WHERE project_id = ? AND id IN (${todos.map(() => "?").join(",")})`,
        )
        .all(project.id, ...todos.map((t) => t.todo_id)) as { id: number; slug: string }[]
    ).map((r) => [r.id, r.slug]),
  );

  const width = Math.max(...todos.map((t) => String(t.todo_id).length));
  for (const t of todos) {

    const blocked = t.is_blocked ? "blocked" : "";
    const slug = slugById.get(t.todo_id);
    console.log(
      `#${String(t.todo_id).padEnd(width)}  ${t.status.padEnd(11)} ${blocked.padEnd(8)} ${slug ? `[${slug}] ` : ""}${t.title}`,
    );
  }

  if (total_count > todos.length) {
    console.log(`\n...and ${total_count - todos.length} more not shown. Narrow with --status or --tag.`);
  }
}

function cmdTodo(argv: string[]): void {
  if (argv[1] === "comment") {
    cmdTodoComment(argv);
    return;
  }
  const parsed = parseArgs(argv, {});
  rejectUnknownFlags("todo", parsed, "none");
  const project = resolveProjectForRead("todo");

  const id = Number(parsed.positional[0]);
  if (!Number.isInteger(id)) {
    console.log("Usage: hive todo <id>  (run inside the project)");
    process.exit(1);
  }
  let d: TodoDetail;
  try {
    d = getTodoDetail(project.id, id, true);
  } catch {
    console.log(`No todo with id ${id} in project "${project.name}". List them with: hive todos --all`);
    process.exit(1);
  }

  const rawSlug = (
    db.prepare("SELECT slug FROM todos WHERE id = ?").get(d.todo_id) as { slug: string } | undefined
  )?.slug;
  console.log(`#${d.todo_id} ${rawSlug ? `[${rawSlug}] ` : ""}${d.title}`);
  console.log(
    `status ${d.status}   priority ${d.priority}${d.is_blocked ? "   blocked" : ""}${d.archived ? "   archived" : ""}`,
  );
  if (d.tags.length > 0) console.log(`tags ${d.tags.join(", ")}`);
  if (d.body) console.log(`\n${d.body}`);

  if (d.blockers.length > 0) {
    console.log(`\nblocked by:`);
    for (const b of d.blockers) console.log(`  #${b.id} [${b.status}] ${b.title}`);
  }
  if (d.blocking.length > 0) {
    console.log(`\nblocks:`);
    for (const b of d.blocking) console.log(`  #${b.id} [${b.status}] ${b.title}`);
  }

  const comments = d.comments ?? [];
  if (comments.length > 0) {
    console.log(`\ncomments:`);
    for (const c of comments) {
      console.log(`\n[${c.author} @ ${c.created_at}]`);
      console.log(c.body);
    }
  }
}

function cmdTodoComment(argv: string[]): void {
  const parsed = parseArgs(argv.slice(2), { valued: ["--file"] });
  rejectUnknownFlags("todo", parsed, "--file <path>");
  requireFlagValues("todo", parsed);
  const id = Number(argv[0]);
  const file = parsed.values.get("--file");
  if (!Number.isInteger(id) || parsed.positional.length > 0 || file === undefined) {
    console.error("Usage: hive todo <id> comment --file <path>");
    process.exit(1);
  }

  let project: Project;
  try {
    assertQueenCrossProjectWrite("todo_comment", findProjectForDir(process.cwd())?.id ?? null, {});
    project = resolveProjectForRead("todo comment");
    getTodoDetail(project.id, id, false);
  } catch (e) {
    console.error(errorMessage(e));
    process.exit(1);
  }

  let body: string;
  if (file === "-") {
    body = readFileSync(0, "utf8");
  } else {
    try {
      if (!statSync(file).isFile()) throw new Error(`Comment source is not a regular file: ${file}`);
      body = readFileSync(file, "utf8");
    } catch (e) {
      console.error(`Cannot read comment file "${file}": ${errorMessage(e)}`);
      process.exit(1);
    }
  }
  if (body.length === 0) {
    console.error("Comment file is empty; refusing to add an empty comment.");
    process.exit(1);
  }

  try {
    const result = commitQueenStateWrite("todo_comment", project.id, { todo_id: id, body }, () => ({
      project_id: project.id,
      todo_id: id,
      comment_id: addTodoComment(project.id, id, body),
    }));
    console.log(`Added comment ${result.comment_id} to todo ${id}.`);
  } catch (e) {
    console.error(errorMessage(e));
    process.exit(1);
  }
}

function cmdQuestions(argv: string[]): void {
  const parsed = parseArgs(argv, { flags: ["--json"] });
  if (parsed.positional.length > 0) parsed.unknown.push(parsed.positional[0]);
  rejectUnknownFlags("questions", parsed, "--json");
  const project = resolveProjectForRead("questions");
  const questions = listQuestions(project.id);
  if (parsed.flags.has("--json")) {
    console.log(JSON.stringify({ questions }));
    return;
  }
  if (questions.length === 0) {
    console.log("No pending or defaulted questions.");
    return;
  }
  for (const q of questions) {
    console.log(`#${q.id} [${q.state}] ${q.header}`);
    console.log(`Question: ${q.question}`);
    console.log(`Default: ${q.default_answer}`);
    if (q.options) {
      console.log("Options:");
      for (const option of q.options) {
        console.log(`  ${option.label}${option.recommended ? " (Recommended)" : ""}: ${option.description}`);
      }
    }
  }
}

function cmdAnswer(argv: string[]): void {
  const endOfFlags = argv.indexOf("--");
  const optionArgs = endOfFlags === -1 ? argv : argv.slice(0, endOfFlags);
  if (optionArgs.filter((arg) => arg === "--notes").length > 1) {
    console.error("hive answer: --notes may be passed only once.");
    process.exit(1);
  }
  const parsed = parseArgs(argv, { valued: ["--notes"] });
  rejectUnknownFlags("answer", parsed, "--notes <text>");
  requireFlagValues("answer", parsed);
  if (parsed.values.has("--notes") && parsed.values.get("--notes") === undefined) {
    console.error("hive answer: --notes requires a value.");
    process.exit(1);
  }
  if (parsed.positional.length !== 2) {
    console.error("hive answer: usage: hive answer <positive id> <one answer argument> [--notes <text>]");
    process.exit(1);
  }
  const [rawId, answer] = parsed.positional;
  if (!/^\d+$/.test(rawId) || !Number.isSafeInteger(Number(rawId)) || Number(rawId) <= 0) {
    console.error(`hive answer: question id must be a positive safe integer, got ${JSON.stringify(rawId)}.`);
    process.exit(1);
  }
  const project = resolveProjectForRead("answer");
  const id = Number(rawId);
  const receipt = answerQuestion(project.id, currentActor(), id, answer, parsed.values.get("--notes"));
  console.log(`Question #${receipt.question_id} answered.`);
  if (receipt.wake_id === null) {
    console.log(`No wake queued: ${receipt.wake_skipped ?? "the asking session could not be reached"}.`);
  } else if (receipt.wake_rerouted_to) {
    console.log(`Wake #${receipt.wake_id} queued for ${receipt.wake_rerouted_to}; the asker is not running.`);
  } else {
    console.log(`Wake #${receipt.wake_id} queued for the asking session.`);
  }
}

function cmdPads(): void {
  const project = resolveProjectForRead("pads");
  const pads = listActivePads(project.id);
  if (pads.length === 0) {
    console.log(`No pads in project "${project.name}".`);
    return;
  }
  const width = Math.max(...pads.map((p) => p.name.length));
  for (const p of pads) {
    console.log(
      `${p.name.padEnd(width)}  rev ${String(p.revision).padStart(3)}  ${String(p.content_length).padStart(6)} chars  ${p.updated_by ?? "?"} @ ${p.updated_at}`,
    );
  }
}

function cmdPad(argv: string[]): void {
  const parsed = parseArgs(argv, { flags: ["--edit", "--export", "--save"], valued: ["--revision"] });
  rejectUnknownFlags("pad", parsed, "--edit, --export, --save and --revision <n>");
  requireFlagValues("pad", parsed);

  const modes = ["--edit", "--export", "--save"].filter((flag) => parsed.flags.has(flag));
  if (modes.length > 1) {
    console.log("Choose only one of --edit, --export or --save.");
    process.exit(1);
  }
  const revisionArg = parsed.values.get("--revision");
  let requestedRevision: number | undefined;
  if (revisionArg !== undefined) {
    if (!/^\d+$/.test(revisionArg) || !Number.isSafeInteger(Number(revisionArg)) || Number(revisionArg) < 1) {
      console.log("--revision must be a positive integer.");
      process.exit(1);
    }
    requestedRevision = Number(revisionArg);
  }
  if (requestedRevision !== undefined && !parsed.flags.has("--save")) {
    console.log("--revision can only be used with --save.");
    process.exit(1);
  }

  const name = parsed.positional[0];
  if (!name) {
    console.log("Usage: hive pad <name> [--edit | --save [file]]  (run inside the project)");
    process.exit(1);
  }
  const project = parsed.flags.has("--save") ? resolveProjectForWrite("hive pad --save") : resolveProjectForRead("pad");
  const pad = getActivePadByName(project.id, name);
  if (!pad) {
    console.log(`No pad named "${name}" in project "${project.name}". List them with: hive pads`);
    process.exit(1);
  }

  const writeExport = (): string => {
    const existing = findPadExports(project.id, name);
    if (existing.length > 0) {
      console.log(`An unsaved export already exists:\n  ${existing.join("\n  ")}`);
      console.log(`Save it with: hive pad "${name}" --save   (or delete the file to discard)`);
      process.exit(1);
    }
    const file = join(tmpdir(), `${padExportPrefix(project.id, name)}${pad.revision}.md`);
    try {
      writeFileSync(file, pad.content, { flag: "wx", mode: 0o600 });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") {
        console.log(`A file already exists at ${file}; refusing to overwrite it. Save or delete it first.`);
        process.exit(1);
      }
      throw e;
    }
    return file;
  };
  const isOwnExport = (file: string): boolean => {
    const filename = basename(file);
    const prefix = padExportPrefix(project.id, name);
    return dirname(resolve(file)) === resolve(tmpdir()) && filename.startsWith(prefix) && /^\d+\.md$/.test(filename.slice(prefix.length));
  };

  if (parsed.flags.has("--edit") || parsed.flags.has("--export")) {
    const file = writeExport();
    console.log(file);
    if (parsed.flags.has("--edit")) {
      const editor = process.env.HIVE_EDITOR || "open";
      const [cmd, ...cmdArgs] = editor.split(/\s+/);
      spawn(cmd, [...cmdArgs, file], { detached: true, stdio: "ignore" }).unref();
      console.log(`Opened "${name}" (rev ${pad.revision}) with ${cmd}. After saving your edits, write back with:`);
      console.log(`  hive pad "${name}" --save`);
    }
    return;
  }

  if (parsed.flags.has("--save")) {
    let file = parsed.positional[1];
    if (!file) {
      const matches = findPadExports(project.id, name);
      if (matches.length === 0) {
        console.log(`No exported file for "${name}" in ${tmpdir()}. Export one with: hive pad "${name}" --export`);
        process.exit(1);
      }
      if (matches.length > 1) {
        console.log(`Multiple exports found; pass one explicitly:\n  ${matches.join("\n  ")}`);
        process.exit(1);
      }
      file = matches[0];
    }
    const content = readFileSync(file, "utf8");
    const marker = /\.r(\d+)\.md$/.exec(file);
    const expected = requestedRevision ?? (marker ? Number(marker[1]) : undefined);
    if (expected === undefined) {
      console.log(`This file has no revision marker. Current revision is ${pad.revision}; save with: hive pad "${name}" --save ${shellQuote(file)} --revision ${pad.revision}`);
      process.exit(1);
    }
    if (expected !== pad.revision) {
      console.log(`Revision mismatch: expected ${expected}, current revision is ${pad.revision}.`);
      console.log(`Your edits are untouched in ${file}.`);
      console.log(`Someone changed the pad since the export. Compare with: hive pad "${name}"`);
      console.log(`Then merge into the file and save with: hive pad "${name}" --save ${shellQuote(file)} --revision ${pad.revision}`);
      process.exit(1);
    }
    if (content === pad.content) {
      if (isOwnExport(file)) {
        unlinkSync(file);
        console.log(`No changes; "${name}" left at rev ${pad.revision}. Removed ${file}.`);
      } else {
        console.log(`No changes; "${name}" left at rev ${pad.revision} (kept ${file}).`);
      }
      return;
    }
    try {
      const newRevision = overwritePadContent(project.id, pad.id, content, expected);
      if (isOwnExport(file)) {
        unlinkSync(file);
        console.log(`Saved "${name}": rev ${expected} -> ${newRevision}. Removed ${file}.`);
      } else {
        console.log(`Saved "${name}": rev ${expected} -> ${newRevision} (kept ${file}).`);
      }
    } catch (e) {
      console.log(errorMessage(e));
      console.log(`Your edits are untouched in ${file}.`);
      console.log(`Someone changed the pad since the export. Compare with: hive pad "${name}"`);
      const currentRevision = getActivePadByName(project.id, name)?.revision ?? pad.revision;
      console.log(`Then merge into the file and save with: hive pad "${name}" --save ${shellQuote(file)} --revision ${currentRevision}`);
      process.exit(1);
    }
    return;
  }

  process.stdout.write(withTrailingNewline(pad.content));
}

process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EPIPE" || error.code === "ENOTCONN") process.exit(0);
  throw error;
});

const args = process.argv.slice(2);
let command = args[0] ?? "lead";
let rest = args.slice(1);
if (command === "--help" || command === "-h" || command === "help") usage();
if (command === "--version" || command === "-v") {
  const parsed = parseArgs(rest, { flags: ["--check"] });
  rejectUnknownFlags("version", parsed, "--check");
  const { line, drift } = versionInfo();
  console.log(line);
  if (drift) console.log(`! ${drift}`);
  if (rest.includes("--check")) {
    if (process.env.HIVE_NO_UPDATE_CHECK === "1") console.log("update check disabled (HIVE_NO_UPDATE_CHECK)");
    else console.log(updateLine(refreshUpdate()));
  } else {
    const cached = readCachedUpdate();
    if (cached?.status === "newer" && !cacheIsStale(cached)) console.log(`! ${updateLine(cached)}`);
  }
  process.exit(0);
}
const COMMANDS = [
  "lead", "queen", "queen-audit", "init", "attach", "start", "stop", "show", "hide", "peek", "layout", "status", "portfolio", "crew", "crew-restore", "next", "setup", "upgrade", "doctor",
  LEAD_PANE_EXITED_VERB,
  LEAD_HANDOFF_GRACE_VERB,
  LEAD_HANDOFF_START_VERB,
  "lead-handoff",
  REX_RESUME_VERB,
  "pads", "pad", "todos", "todo", "questions", "answer", "backups", "restore", "project", "runbook", "posture", "profile", "kickoff", "statusline",
];
if (!COMMANDS.includes(command)) {

  if (command.startsWith("--")) {
    rest = args;
    command = "lead";
  } else if (existsSync(command)) {
    rest = [command, ...rest];
    command = "lead";
  } else {
    usage();
  }
}
if (command !== "upgrade" && command !== "crew" && command !== REX_RESUME_VERB) migrate();

try {
  switch (command) {
    case "lead":
      await cmdLead(rest);
      break;
    case "queen":
      await cmdQueen(rest);
      break;
    case "init":
      await cmdInit(rest);
      break;
    case "attach":
      cmdAttach(rest);
      break;
    case "start":
      await cmdStart(rest);
      break;
    case "stop":
      cmdStop(rest);
      break;
    case LEAD_PANE_EXITED_VERB:
      cmdLeadPaneExited(rest);
      break;
    case REX_RESUME_VERB:
      cmdRexResume(rest);
      break;
    case "lead-handoff":
      process.exitCode = await cmdLeadHandoff(rest);
      break;
    case LEAD_HANDOFF_GRACE_VERB:
      process.exitCode = await runHandoffGrace(rest);
      break;
    case LEAD_HANDOFF_START_VERB:
      process.exitCode = await runHandoffStart(rest);
      break;
    case "show":
      cmdShow(rest);
      break;
    case "hide":
      cmdHide(rest);
      break;
    case "peek":
      cmdPeek(rest);
      break;
    case "layout":
      cmdLayout(rest);
      break;
    case "status":
      rejectUnknownFlags("status", parseArgs(rest, {}), "none");
      cmdStatus();
      break;
    case "portfolio":
      cmdPortfolio(rest);
      break;
    case "crew":
      cmdCrew(rest);
      break;
    case "crew-restore":
      await cmdCrewRestore(rest);
      break;
    case "queen-audit":
      cmdQueenAudit(rest);
      break;
    case "next":
      await cmdNext(rest);
      break;
    case "setup":
      cmdSetup(rest);
      break;
    case "upgrade":
      cmdUpgrade(rest);
      break;
    case "doctor":
      cmdDoctor(rest);
      break;
    case "pads":
      rejectUnknownFlags("pads", parseArgs(rest, {}), "none");
      cmdPads();
      break;
    case "pad":
      cmdPad(rest);
      break;
    case "todos":
      cmdTodos(rest);
      break;
    case "todo":
      cmdTodo(rest);
      break;
    case "questions":
      cmdQuestions(rest);
      break;
    case "answer":
      cmdAnswer(rest);
      break;
    case "backups":
      rejectUnknownFlags("backups", parseArgs(rest, {}), "none");
      cmdBackups();
      break;
    case "restore":
      await cmdRestore(rest);
      break;
    case "project":
      await (rest[0] === "mv" ? import("./projectMove.js").then((move) => move.cmdProjectMove(rest.slice(1))) : cmdProject(rest));
      break;
    case "runbook": {
      const parsed = parseArgs(rest, {});
      rejectUnknownFlags("runbook", parsed, "none");
      cmdRunbook(parsed.positional[0]);
      break;
    }
    case "posture": {
      const parsed = parseArgs(rest, {});
      rejectUnknownFlags("posture", parsed, "none");
      cmdPosture(parsed.positional[0]);
      break;
    }
    case "profile":
      cmdProfile(rest);
      break;
    case "kickoff": {
      const parsed = parseArgs(rest, { flags: ["--explain", "--codex"] });
      rejectUnknownFlags("kickoff", parsed, "--explain, --codex");
      await (await import("./kickoff.js")).runKickoff(rest);
      break;
    }
    case "statusline":
      rejectUnknownFlags("statusline", parseArgs(rest, {}), "none");
      cmdStatusline();
      break;
    default:
      console.log(`hive: no handler registered for command "${command}"`);
      process.exit(1);
  }
} catch (e) {
  console.log(errorMessage(e));
  process.exit(1);
}
import "./rexInUse.js";
