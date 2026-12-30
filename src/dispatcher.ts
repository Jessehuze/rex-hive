import { existsSync, realpathSync, statSync } from "node:fs";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DISPATCHER_MARKER = "# hive dispatcher";

export const dispatcherDir = (): string =>
  process.env.HIVE_BIN_DIR || join(homedir(), ".local", "bin");
export const dispatcherPath = (): string => join(dispatcherDir(), "hive");
export const cliPath = (): string => fileURLToPath(new URL("./cli.js", import.meta.url));

export function stableInterpreter(execPath: string = process.execPath): string {
  const match = /^(.*)\/Cellar\/([^/]+)\/[^/]+\/bin\/node$/.exec(execPath);
  if (!match) return execPath;

  let runningFile: string;
  try {
    runningFile = realpathSync(execPath);
  } catch {
    return execPath;
  }

  const prefix = match[1];
  const formula = match[2];
  for (const candidate of [join(prefix, "bin", "node"), join(prefix, "opt", formula, "bin", "node")]) {
    try {
      if (realpathSync(candidate) === runningFile) return candidate;
    } catch {
      // An absent Homebrew link is not a reason to replace the working interpreter path.
    }
  }
  return execPath;
}

export function sameInterpreter(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return a === b;
  }
}

export function homebrewUpgradeReplacement(node: string): string | null {
  if (!/\/Cellar\/[^/]+\/[^/]+\/bin\/node$/.test(node)) return null;
  const replacement = stableInterpreter(node);
  return replacement === node ? null : replacement;
}

function isStableHomebrewNode(node: string): boolean {
  const cellarNode = /\/Cellar\/[^/]+\/[^/]+\/bin\/node$/;
  if (cellarNode.test(node)) return false;
  try {
    return cellarNode.test(realpathSync(node));
  } catch {
    return false;
  }
}

function shQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

export function repinCommand(node: string, cli: string): string {
  return `${shQuote(node)} ${shQuote(cli)} setup`;
}

export function dispatcherScript(node: string, cli: string): string {
  return dispatcherScriptForCandidates(node, cli, [
    "/opt/homebrew/bin/node",
    "/usr/local/bin/node",
    "/usr/bin/node",
  ]);
}

export function dispatcherScriptForCandidates(node: string, cli: string, candidates: string[]): string {
  const probe = join(dirname(cli), "abiProbe.js");
  return [
    "#!/bin/sh",
    DISPATCHER_MARKER,
    "# Written by `hive setup`. It runs hive under one fixed interpreter, so a",
    "# version manager resolving `node` per directory cannot land hive on a Node",
    "# better-sqlite3's addon refuses to load under.",
    `# Regenerate after every update: ${repinCommand(node, cli)}`,
    `if [ ! -x ${shQuote(node)} ] || [ -d ${shQuote(node)} ] || [ ! -f ${shQuote(cli)} ]; then`,
    `  if [ ! -f ${shQuote(cli)} ]; then`,
    `    case ${shQuote(cli)} in`,
    "      */node_modules/@cmgmyr/hive/*)",
    `        printf 'hive: pinned hive cli is gone: %s. Repair with: npm install -g @cmgmyr/hive@latest; "$(command -v node)" "$(npm root -g)/@cmgmyr/hive/dist/cli.js" setup\\n' ${shQuote(cli)} >&2`,
    "        ;;",
    "      *)",
    `        printf 'hive: pinned hive cli is gone: %s. Rebuild there with npm run build, or run setup from a checkout that exists: "<Node>" "<durable checkout>/dist/cli.js" setup\\n' ${shQuote(cli)} >&2`,
    "        ;;",
    "    esac",
    "    exit 127",
    "  fi",
    `  probe=${shQuote(probe)}`,
    "  working_node=",
    "  try_node() {",
    "    candidate=$1",
    "    [ -n \"$candidate\" ] && [ -x \"$candidate\" ] && [ ! -d \"$candidate\" ] || return 1",
    "    probe_result=$(\"$candidate\" \"$probe\" 2>/dev/null) || return 1",
    "    case \"$probe_result\" in",
    "      *'\"ok\":true'*) working_node=$candidate; return 0 ;;",
    "      *) return 1 ;;",
    "    esac",
    "  }",
    "  candidate=$(command -v node 2>/dev/null || true)",
    "  if ! try_node \"$candidate\"; then",
    `    for candidate in ${candidates.map(shQuote).join(" ") || "''"}; do`,
    "      if try_node \"$candidate\"; then break; fi",
    "    done",
    "  fi",
    "  shell_quote() {",
    "    printf \"'\"",
    "    printf '%s' \"$1\" | /usr/bin/sed \"s/'/'\\\\\\\\''/g\"",
    "    printf \"'\"",
    "  }",
    "  if [ -z \"$working_node\" ]; then",
    `    repair_node=$(shell_quote '<Node that can load the addon>')`,
    `    repair_cli=$(shell_quote ${shQuote(cli)})`,
    `    printf 'hive: pinned Node %s is unavailable; no Node could load the addon. Repair with: %s %s setup\\n' ${shQuote(node)} "$repair_node" "$repair_cli" >&2`,
    "    exit 127",
    "  fi",
    `  printf 'hive: pinned Node %s is unavailable; using %s; re-pin with %s %s setup\\n' ${shQuote(node)} "$working_node" "$(shell_quote \"$working_node\")" "$(shell_quote ${shQuote(cli)})" >&2`,
    `  exec "$working_node" ${shQuote(cli)} "$@"`,
    "fi",
    `exec ${shQuote(node)} ${shQuote(cli)} "$@"`,
    "",
  ].join("\n");
}

export type Dispatcher = { file: string; mine: boolean; node: string | null; cli: string | null };

export function readDispatcher(file: string): Dispatcher | null {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return null;
  }
  if (!text.includes(DISPATCHER_MARKER)) return { file, mine: false, node: null, cli: null };
  const exec = /^exec '(.*)' '(.*)' "\$@"$/m.exec(text);
  const unquote = (s: string) => s.replace(/'\\''/g, "'");
  return exec
    ? { file, mine: true, node: unquote(exec[1]), cli: unquote(exec[2]) }
    : { file, mine: true, node: null, cli: null };
}

export function hiveCommand(): string[] {
  const file = dispatcherPath();
  return readDispatcher(file)?.cli === cliPath() ? [file] : [stableInterpreter(), cliPath()];
}

const WORKTREE_PATH_FRAGMENTS = ["/.agents/worktrees/", "/.claude/worktrees/"] as const;

export type WorktreePin = {
  linked: boolean;
  via: "git-file" | "path-fragment" | null;
  durableRoot: string | null;
};

function nearestGitEntry(startDir: string): { path: string; isFile: boolean } | null {
  let dir = startDir;
  for (;;) {
    const gitPath = join(dir, ".git");
    try {
      return { path: gitPath, isFile: statSync(gitPath).isFile() };
    } catch {

    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function gitdirTarget(gitFilePath: string): string | null {
  let text: string;
  try {
    text = readFileSync(gitFilePath, "utf8");
  } catch {
    return null;
  }
  const m = /^gitdir:\s*(.+?)\s*$/m.exec(text);
  return m ? m[1] : null;
}

function worktreeRoot(gitFilePath: string, target: string): string | null {
  const resolved = resolve(dirname(gitFilePath), target);
  if (basename(dirname(resolved)) !== "worktrees" || basename(dirname(dirname(resolved))) !== ".git") return null;
  return dirname(dirname(dirname(resolved)));
}

export function linkedWorktreePin(cli: string): WorktreePin {
  if (existsSync(cli)) {
    const entry = nearestGitEntry(dirname(cli));
    if (entry?.isFile) {
      const target = gitdirTarget(entry.path);
      const root = target ? worktreeRoot(entry.path, target) : null;
      if (root) return { linked: true, via: "git-file", durableRoot: root };
    }
    return { linked: false, via: null, durableRoot: null };
  }
  const fragment = WORKTREE_PATH_FRAGMENTS.some((f) => cli.includes(f));
  return fragment
    ? { linked: true, via: "path-fragment", durableRoot: null }
    : { linked: false, via: null, durableRoot: null };
}

export function firstHiveOnPath(): string | null {
  for (const dir of (process.env.PATH ?? "").split(":")) {
    if (!dir) continue;
    const candidate = join(dir, "hive");
    try {
      if (statSync(candidate).mode & 0o111) return candidate;
    } catch {

    }
  }
  return null;
}

const VERSION_MANAGER_DIRS = [
  ["/.asdf/", "asdf"],
  ["/.nvm/", "nvm"],
  ["/.volta/", "volta"],
  ["/.fnm/", "fnm"],
  ["/fnm_multishells/", "fnm"],
  ["/mise/installs/", "mise"],
  ["/Herd/config/nvm/", "Herd"],
  ["/n/versions/", "n"],
] as const;

export function versionManagerOwning(nodePath: string): string | null {
  return VERSION_MANAGER_DIRS.find(([fragment]) => nodePath.includes(fragment))?.[1] ?? null;
}

export function durabilityLines(node: string): string[] {
  if (isStableHomebrewNode(node)) {
    return [
      "This Node uses Homebrew's stable link, which follows Node upgrades:",
      `  ${node}`,
    ];
  }
  const homebrewReplacement = homebrewUpgradeReplacement(node);
  if (homebrewReplacement) {
    return [
      `! This Node is a versioned Homebrew Cellar path. The next Node upgrade removes it: ${node}`,
      `  Repair with: ${repinCommand(homebrewReplacement, cliPath())}`,
    ];
  }

  const manager = versionManagerOwning(node);
  if (manager) {
    return [
      `! This Node lives inside ${manager}'s install directory. The pin is stable until`,
      `  that version is removed: uninstalling it through ${manager} later breaks the`,
      "  dispatcher with a confusing exec error. A Homebrew or system Node cannot be",
      "  removed that way.",

      "  To pin a different one, run setup WITH it - setup pins whatever Node",
      "  runs it, so naming it is the whole instruction:",

      `    /opt/homebrew/bin/node "${cliPath()}" setup`,
    ];
  }

  return [
    "This Node is not in any install directory hive recognizes as a version",
    "manager's, so it is probably yours to keep. Check before relying on that.",
  ];
}

export function pathAdvice(dir: string, file: string): string[] {
  const first = firstHiveOnPath();
  if (first === file) return [`${dir} comes first on PATH, so \`hive\` runs the pinned interpreter.`];
  if (!(process.env.PATH ?? "").split(":").includes(dir)) {
    return [
      `${dir} is not on PATH. Add it AHEAD of your version manager's shims,`,
      "which usually prepend themselves:",
      `  export PATH="${dir}:$PATH"`,
    ];
  }
  return [
    `${first} comes first on PATH, so that one wins instead (npm link writes one).`,
    `  Put ${dir} ahead of it: export PATH="${dir}:$PATH"`,
  ];
}
