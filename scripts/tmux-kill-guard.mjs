#!/usr/bin/env node

import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

function splitSegments(command) {
  return command.split(/[;&|\n]+/);
}

function stripShellComment(command) {
  let quote = null;
  let escaped = false;
  for (let i = 0; i < command.length; i += 1) {
    const char = command[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\" && quote !== "'") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      quote = char;
    } else if (char === "#" && (i === 0 || /\s/.test(command[i - 1]))) {
      return command.slice(0, i);
    }
  }
  return command;
}

const TMUX_INVOCATION_RE = /(\S*\/)?\btmux\b/;
const KILL_SERVER_RE = /\bkill-server\b/;
const KILL_ALL_OTHERS_RE = /\bkill-(session|window|pane)\b[^\n]*?(^|\s)-[a-zA-Z]*a/;

const EXPLICIT_S_RE = /(^|[\s'"`])-S/;
const PKILL_KILLALL_RE = /(?<![\w-])(pkill|killall5?)(?![\w-])/;
const PGREP_RE = /(?<![\w-])pgrep(?![\w-])/;
const PIPED_PS_RE = /(?<![\w-])ps(?![\w-])[^\n]*\|/;
const KILL_RE = /(?<![\w-])kill(?![\w-])/;
const KILL_ARGS_RE = /(?:^|[\s(`'"/])kill\s+(.*)$/;

function killPidArgs(segment) {
  const match = KILL_ARGS_RE.exec(segment);
  if (!match) return [];
  const tokens = match[1]
    .split(/\s+/)
    .filter((token) => token !== "" && !/^\d*[<>]/.test(token))
    .map((token) => token.replace(/^["'`(]+|["'`)]+$/g, ""));
  let i = 0;
  if (tokens[0] === "-s" || tokens[0] === "-n") i = 2;
  else if (tokens[0] === "--") i = 1;
  else if (tokens[0]?.startsWith("-")) i = 1;
  if (tokens[i] === "--") i += 1;
  return tokens.slice(i);
}

export function classify(command) {
  if (typeof command !== "string" || command.length === 0) {
    return { deny: false };
  }

  if (PKILL_KILLALL_RE.test(command)) {
    return { deny: true, kind: "pattern-kill", reason: "pkill/killall selects processes by pattern" };
  }
  if (KILL_RE.test(command)) {
    if (PGREP_RE.test(command)) {
      return { deny: true, kind: "pattern-kill", reason: "a kill fed by pgrep selects processes by pattern" };
    }
    if (PIPED_PS_RE.test(command)) {
      return { deny: true, kind: "pattern-kill", reason: "a kill fed by ps selects processes by pattern" };
    }
  }

  for (const segment of splitSegments(command)) {
    const pids = killPidArgs(segment);
    if (pids.includes("-1")) {
      return { deny: true, kind: "pattern-kill", reason: "kill to pid -1 signals every process you own" };
    }
    if (pids.includes("0") || pids.includes("-0")) {
      return { deny: true, kind: "pattern-kill", reason: "kill to pid 0 signals every process in your process group" };
    }

    const tmuxMatch = TMUX_INVOCATION_RE.exec(segment);
    if (!tmuxMatch) continue;

    const invocation = segment.slice(tmuxMatch.index);
    if (KILL_ALL_OTHERS_RE.test(invocation)) {
      return {
        deny: true,
        kind: "tmux-all",
        reason: "tmux kill-session/kill-window/kill-pane -a kills every other one on the server",
      };
    }
    if (KILL_SERVER_RE.test(invocation) && !EXPLICIT_S_RE.test(stripShellComment(invocation))) {
      return {
        deny: true,
        kind: "tmux",
        reason: "tmux kill-server without an explicit -S can fall back to the shared socket",
      };
    }
  }

  return { deny: false };
}

const SAFE_FORM = 'tmux -S "$TMUX_TMPDIR/tmux-$(id -u)/default" kill-server';

const PROSE_ESCAPE =
  "Writing ABOUT this guard (a commit message, a PR title or body) can trip it too --\n" +
  "it reads the whole Bash command string with no way to tell prose from a real\n" +
  "invocation, and is not meant to try. Put the text on disk instead:\n" +
  "  git commit -F <file>\n" +
  "  gh pr create --body-file <path>\n";

function patternKillMessage(reason) {
  return (
    `❌ BLOCKED: ${reason}.\n` +
    "A pattern kill signals every process of yours whose argv contains the text, which\n" +
    "is usually more than you meant. On macOS the pattern tool stops reading options at\n" +
    "the first pattern, so an option typed after it (-P 1) becomes another pattern and\n" +
    'matches everything with a "1" in its argv, hive leads and servers included. kill\n' +
    "to pid -1 signals everything you own.\n" +
    "Kill a process you started by the pid you recorded when you started it:\n" +
    "  your-command & pid=$!\n" +
    '  kill "$pid"\n' +
    PROSE_ESCAPE
  );
}

function denialMessage(result) {
  if (result.kind === "pattern-kill") return patternKillMessage(result.reason);
  if (result.kind === "tmux-all") {
    return (
      `❌ BLOCKED: ${result.reason}.\n` +
      "-a keeps only the target and kills the rest, which on the shared tmux server\n" +
      "means every hive lead and worker pane. Kill the one you mean by name or id:\n" +
      "  tmux kill-session -t <name>\n" +
      "  tmux kill-pane -t <pane-id>\n" +
      PROSE_ESCAPE
    );
  }
  return (
    `❌ BLOCKED: ${result.reason}.\n` +
    "TMUX_TMPDIR names a directory tmux must be able to reach, not a pinned server; " +
    "an unreachable one (removed, or never created) falls back to /tmp, the machine's " +
    "shared socket, and a bare kill-server there takes down every hive lead and worker " +
    "on it.\n" +
    "TMUX_TMPDIR will not save you even if the directory exists: you are inside a tmux\n" +
    "pane, and $TMUX overrides TMUX_TMPDIR outright, so the command still reaches the\n" +
    "shared server. Only -S overrides $TMUX.\n" +
    "Use the safe form instead, which has nothing to fall back to:\n" +
    `  ${SAFE_FORM}\n` +
    PROSE_ESCAPE
  );
}

function main() {
  let input;
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    process.exit(0);
  }
  const command = input?.tool_input?.command ?? "";

  const result = classify(command);
  if (result.deny) {
    process.stderr.write(denialMessage(result));
    process.exit(2);
  }
  process.exit(0);
}

function isDirectInvocation() {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  try {
    return realpathSync(argv1) === fileURLToPath(import.meta.url);
  } catch {
    // realpathSync throws on a path that does not resolve (e.g. argv1 stringified from
    // undefined under `node -e`); a throw here is a module-load crash the hook contract
    // cannot see as a denial, so treat "can't tell" the same as "not the entry point".
    return false;
  }
}

if (isDirectInvocation()) {
  main();
}
