import type { ContextRecordKind } from "./transcript.js";
import {
  type InputBoxSnapshot,
  type InputBoxState,
  type TrailerView,
} from "./tmux.js"; import {
  codexPaneHasInputBox, paneHasInputBox,
  claudeTrailerView,
  codexInputBoxState, codexTrailerView,
  codexPaneChoiceCheck,
  inputBoxSnapshot, inputBoxState,
  paneChoiceCheck,
} from "./terminal.js";

export interface WorkerArgsInput {
  displayName?: string;
  namedByCaller: boolean;
}

export interface BriefDeliveryCapability {
  settingsArgs(path: string): string[];
  systemPromptArgs(path: string): string[];
}

export interface PaneChoiceCheck {
  awaitingChoice: boolean | null;
  tail: string;
}

// Resolved once at the call site, never threaded as a command string into tmux.ts's primitives.
export interface PaneClassifier {
  choiceCheck(target: string): PaneChoiceCheck;
  inputBoxState(target: string): InputBoxState | null; inputBoxSnapshot?(target: string): InputBoxSnapshot | null;
  hasInputBox(target: string): boolean | null;
  trailerView(target: string): TrailerView | null;
}

export interface HarnessCapabilities {
  readonly name: string;

  matches(command: string): boolean;

  argsFor(input: WorkerArgsInput): string[];

  readonly briefDelivery: BriefDeliveryCapability | null;

  readonly stateSource: boolean;

  readonly transcriptDir: boolean;
  readonly contextTokens: boolean;
  readonly contextRecord: ContextRecordKind | null;

  // Whether hive pre-mints the id and passes it at spawn. INDEPENDENT of supportsResume: codex
  // resumes but mints its own, so the two must stay separate fields.
  readonly mintsSessionId: boolean;

  readonly supportsResume: boolean;
  readonly supportsRename: boolean;

  readonly classifiesPaneScreen: boolean;
  readonly paneClassifier: PaneClassifier | null;

  // Whether agent_spawn must call ensureCodexHome before launch. A flag, not a name check, like
  // every other branch here.
  readonly needsHome: boolean;

  // Env every pane of this harness gets at spawn, fork, and resume; claude keeps an inherited editor connection off.
  readonly workerPaneEnv: Readonly<Record<string, string>>;

  // The CLI's own [PROMPT] positional, auto-submitted as the first user turn. null for claude on
  // purpose: its SessionStart hook already synthesizes one, so this would fire a second time.
  readonly initialPromptArgs: ((message: string) => string[]) | null;

  // SessionEnd `reason` values this harness sends for a session that is over for good, read by
  // src/hook.ts's stopProcessesForEndedLead. An allowlist, not a denylist: an unobserved value
  // stops nothing rather than guessing (test/fixtures/hook-payloads/README.md).
  readonly terminalSessionEndReasons: readonly string[];
}

export function commandHead(command: string): string {
  return command.trim().split(/\s+/)[0] ?? "";
}

export function splitCodexEffortArgs(args: string[]): { effort: string | undefined; args: string[] } {
  let effort: string | undefined;
  const kept: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    let value: string | undefined;
    let consumed = 1;
    if (arg === "-c" || arg === "--config") {
      value = args[i + 1];
      if (value !== undefined) consumed = 2;
    } else if (arg.startsWith("--config=")) {
      value = arg.slice("--config=".length);
    } else if (arg.startsWith("-c") && arg.length > 2) {
      value = arg.slice(2);
    }

    const match = value?.match(/^model_reasoning_effort=(?:"([^"]*)"|'([^']*)'|([^\s]+))$/);
    if (match) {
      const candidate = match[1] ?? match[2] ?? match[3];
      effort = ["low", "medium", "high", "xhigh"].includes(candidate) ? candidate : undefined;
      if (effort) {
        i += consumed - 1;
        continue;
      }
    }

    for (let j = 0; j < consumed; j++) {
      if (args[i + j] !== undefined) kept.push(args[i + j]);
    }
    i += consumed - 1;
  }
  return { effort, args: kept };
}

export function codexReasoningEffortOverride(args: string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    let value: string | undefined;
    if (arg === "-c" || arg === "--config") {
      value = args[i + 1];
      i++;
    } else if (arg.startsWith("--config=")) {
      value = arg.slice("--config=".length);
    } else if (arg.startsWith("-c") && arg.length > 2) {
      value = arg.slice(2);
    }
    const match = value?.match(/^\s*(model_reasoning_effort\s*=\s*.+?)\s*$/);
    if (match) return match[1];
  }
  return undefined;
}

export function carriesNameFlag(tokens: string[]): boolean {
  return tokens.some(
    (arg) => arg === "--name" || arg.startsWith("--name=") || (arg.startsWith("-n") && !arg.startsWith("--")),
  );
}

// Stripped before comparing basenames - never a wrapper's own flags. Negative controls live in
// test/harness-wrapper-matching.test.mjs.
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const KNOWN_WRAPPERS = new Set(["env", "nice", "arch", "time"]);

function basenameOf(token: string): string {
  return token.split("/").pop() ?? "";
}

function resolvedCommand(command: string): { prefix: string; basename: string } {
  const tokens = command.trim().split(/\s+/).filter(Boolean);
  let i = 0;
  while (i < tokens.length) {
    if (ENV_ASSIGNMENT.test(tokens[i])) {
      i++;
      continue;
    }
    if (KNOWN_WRAPPERS.has(basenameOf(tokens[i])) && i + 1 < tokens.length) {
      i++;
      continue;
    }
    break;
  }
  return { prefix: tokens.slice(0, i + 1).join(" "), basename: basenameOf(tokens[i] ?? "") };
}

function resolvedCommandBasename(command: string): string {
  return resolvedCommand(command).basename;
}

// For a caller rebuilding an invocation over a recorded command that may carry stale flags
// (agent_resume). Reuses matches()'s own walk rather than a second parser.
export function resolvedCommandPrefix(command: string): string {
  return resolvedCommand(command).prefix;
}

const claudeHarness: HarnessCapabilities = {
  name: "claude",

  matches: (command) => resolvedCommandBasename(command) === "claude",

  argsFor: ({ displayName, namedByCaller }) =>
    displayName && !namedByCaller ? ["--name", displayName] : [],

  briefDelivery: {
    settingsArgs: (path) => ["--settings", path],
    systemPromptArgs: (path) => ["--append-system-prompt-file", path],
  },

  stateSource: true,

  transcriptDir: true,
  contextTokens: true,
  contextRecord: "claude",

  mintsSessionId: true,
  supportsResume: true,
  supportsRename: true,

  classifiesPaneScreen: true,
  paneClassifier: { choiceCheck: paneChoiceCheck, inputBoxState, inputBoxSnapshot, hasInputBox: paneHasInputBox, trailerView: claudeTrailerView },

  needsHome: false,

  workerPaneEnv: { CLAUDE_CODE_AUTO_CONNECT_IDE: "false" },

  // "--" so a message that starts with a dash is never read as a flag.
  initialPromptArgs: (message) => ["--", message],

  // clear, other, and an unobserved value all stop nothing (todo 765; test/fixtures/hook-payloads/
  // README.md). Only these two are what Claude Code documents as the session being over for good.
  terminalSessionEndReasons: ["prompt_input_exit", "logout"],
};

export const codexHarness: HarnessCapabilities = {
  name: "codex",

  matches: (command) => resolvedCommandBasename(command) === "codex",

  argsFor: () => [],

  briefDelivery: null,

  stateSource: true,

  transcriptDir: false,
  contextTokens: false,
  contextRecord: "codex",

  // `codex resume <SESSION_ID>` is a positional; no --session-id flag exists, so codex mints its
  // own. This pair disagreeing is why they are two fields.
  mintsSessionId: false,
  supportsResume: true,
  supportsRename: false,

  classifiesPaneScreen: true,
  paneClassifier: {
    choiceCheck: codexPaneChoiceCheck,
    inputBoxState: codexInputBoxState,
    hasInputBox: codexPaneHasInputBox,
    trailerView: codexTrailerView,
  },

  needsHome: true,

  workerPaneEnv: {},

  // Auto-submits with no Enter; verified live on v0.149.0.
  initialPromptArgs: (message) => ["--", message],

  // Measured live on 0.151.0 (todo 782 S1): both `/quit` and Ctrl-C twice fire SessionEnd with
  // reason "other" - never claude's `prompt_input_exit` or `logout`. Codex's vocabulary is
  // disjoint from claude's, not a superset of it, so it gets its own set rather than joining
  // claude's.
  terminalSessionEndReasons: ["other"],
};

const unknownHarness: HarnessCapabilities = {
  name: "unknown",

  matches: () => false,

  argsFor: () => [],

  briefDelivery: null,

  stateSource: false,

  transcriptDir: false,
  contextTokens: false,
  contextRecord: null,

  mintsSessionId: false,
  supportsResume: false,
  supportsRename: false,

  classifiesPaneScreen: false,
  paneClassifier: null,

  needsHome: false,

  workerPaneEnv: {},

  initialPromptArgs: null,

  // An unrecognized command's vocabulary is unknown, so it stops nothing rather than guessing.
  terminalSessionEndReasons: [],
};

const HARNESSES: HarnessCapabilities[] = [claudeHarness, codexHarness];

export function harnessFor(command: string): HarnessCapabilities {
  return HARNESSES.find((harness) => harness.matches(command)) ?? unknownHarness;
}

// The one source of known harness names; hive.yml's `agents:` and agent_spawn both validate here.
export function harnessNames(): string[] {
  return HARNESSES.map((harness) => harness.name);
}

export function registerHarness(harness: HarnessCapabilities): void {
  if (HARNESSES.some((h) => h.name === harness.name)) {
    throw new Error(`a harness named "${harness.name}" is already registered`);
  }
  if ((harness.paneClassifier != null) !== harness.classifiesPaneScreen) {
    throw new Error(
      `harness "${harness.name}" sets classifiesPaneScreen to ${harness.classifiesPaneScreen} but ` +
        `paneClassifier is ${harness.paneClassifier == null ? "missing" : "set"}. Every call site that reads ` +
        "classifiesPaneScreen assumes paneClassifier is present whenever it is true, and never consulted " +
        "when it is false; the two must agree.",
    );
  }
  if (harness.supportsRename && !harness.classifiesPaneScreen) {
    throw new Error(
      `harness "${harness.name}" sets supportsRename without classifiesPaneScreen. agent_rename PASTES ` +
        "AND SUBMITS /rename into a live pane, and the guards that decide whether that is safe (a dialog " +
        "on screen, unsubmitted human text in the box) can only read a screen this table says hive can " +
        "classify. Set classifiesPaneScreen, or leave supportsRename off.",
    );
  }
  // Defends a JS caller (a test stub, or a future third-party registration with no TypeScript
  // check behind it) that omits this field: src/hook.ts calls .includes() on it unconditionally,
  // and undefined.includes would throw, silently swallowed by the try/catch around that call -
  // the exact silent-no-op failure mode this whole capability exists to prevent, just for the
  // registering harness instead of a shipped one.
  HARNESSES.push({ ...harness, terminalSessionEndReasons: harness.terminalSessionEndReasons ?? [] });
}

export function unregisterHarness(name: string): void {
  const index = HARNESSES.findIndex((harness) => harness.name === name);
  if (index !== -1) HARNESSES.splice(index, 1);
}

export function isClaudeCommand(command: string): boolean {
  return harnessFor(command).name === "claude";
}

// An empty command is "no fact recorded", never "unclassifiable" - reading it the other way stops
// every wake a plain session ever set for itself.
export function screenClassifiable(command: string): boolean {
  if (command.trim() === "") return true;
  return harnessFor(command).classifiesPaneScreen;
}

// Defaults to claude's, not null: otherwise screenClassifiable's "true" above becomes a lie the
// first time anything reads the pane it was supposed to gate.
export function paneClassifierFor(command: string): PaneClassifier | null {
  if (command.trim() === "") return claudeHarness.paneClassifier;
  return harnessFor(command).paneClassifier;
}

export function transcriptDirFor(command: string): boolean {
  return harnessFor(command).transcriptDir;
}

// ANY transcript to corroborate a stall against: a resolvable directory, or a path the harness
// reported through its own hook payload. One predicate so both call sites admit the same rows.
export function hasTranscriptSignal(row: { command: string; transcript_path: string }): boolean {
  return transcriptDirFor(row.command) || row.transcript_path !== "";
}

export function readOnlyExtraArgsAllowed(harness: string, args: string[] = []): boolean {
  const allowlist: Record<string, { flag: string; value: RegExp }> = {
    codex: { flag: "-c", value: /^model_reasoning_effort=(low|medium|high|xhigh)$/ },
    claude: { flag: "--effort", value: /^(low|medium|high|xhigh|max)$/ },
  };
  const allowed = allowlist[harness];
  return allowed != null && args.length % 2 === 0 && args.every((arg, index) =>
    index % 2 === 0 ? arg === allowed.flag : allowed.value.test(arg),
  );
}
