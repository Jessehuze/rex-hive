import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { resolve, sep } from "node:path";
import { parse } from "yaml";
import { harnessNames } from "./harnesses.js";
import { isValidProfileName } from "./profiles.js";
import { errorMessage } from "./errors.js";
import { isWindowLayout, WINDOW_LAYOUTS, type WindowLayout } from "./tmux.js";
import {
  globalConfigPath,
  isEmptyYamlDocument,
  isTerminal,
  readGlobalConfig,
  resolveAttachSetting,
  type AttachMode,
  type AutoAttach,
  type ConfigSource,
  type Terminal,
} from "./globalConfig.js";

export { type ConfigSource } from "./globalConfig.js";

export interface YmlProcess {
  command: string;
  dir: string | null;
  auto_start: boolean;
  visible: boolean;
  env: Record<string, string>;
  wait_for_port?: number | true | null;
}

export interface ProjectYml {
  lead: string | null;
  placement: "split" | "window" | null;
  layout: WindowLayout | null;
  terminal: Terminal | null;
  workers: "shown" | "hidden" | null;
  retile: boolean | null;

  profile: string | null;

  agents: string[] | null;

  lead_branches: string[] | null;

  first_message: string | null;

  context_checkpoint_percent: number | null;
  lead_turn_budget: LeadTurnBudget | null;
  dashboard: boolean;
  lead_sidebar: boolean;
  quiet_messaging: boolean;
  vars: Record<string, string>;
  processes: Record<string, YmlProcess>;
  completion_gate: string[] | null;
}

export interface LeadTurnBudget {
  warn: number;
  stop: number;
  auto_handoff?: boolean;
}

export const BUILT_IN_PROJECT_YML: Readonly<ProjectYml> = Object.freeze({
  lead: null,
  placement: null,
  layout: null,
  terminal: null,
  workers: null,
  retile: null,
  profile: null,
  agents: null,
  lead_branches: null,
  first_message: null,
  context_checkpoint_percent: null,
  lead_turn_budget: null,
  dashboard: false,
  lead_sidebar: true,
  quiet_messaging: true,
  vars: Object.freeze({}),
  processes: Object.freeze({}),
  completion_gate: null,
});

export const PROJECT_YML_KEYS = Object.freeze(Object.keys(BUILT_IN_PROJECT_YML) as (keyof ProjectYml)[]);

export function createBuiltInProjectYml(): ProjectYml {
  return structuredClone(BUILT_IN_PROJECT_YML) as ProjectYml;
}

export const DEFAULT_LEAD_BRANCHES = ["main", "master"];
export const NO_PROFILE = "none";

export function activeProfile(config: ProjectYml | null): string | null {
  const name = config?.profile;
  return name == null || name === NO_PROFILE ? null : name;
}

export function quietMessagingEnabled(config: ProjectYml | null): boolean {
  return config?.quiet_messaging ?? BUILT_IN_PROJECT_YML.quiet_messaging;
}

export function leadSidebarEnabled(config: ProjectYml | null): boolean {
  return config?.lead_sidebar ?? BUILT_IN_PROJECT_YML.lead_sidebar;
}

// First entry is the default; absent or empty means claude only (todo 526).
export function allowedAgents(config: ProjectYml | null): string[] {
  const list = config?.agents;
  return list && list.length > 0 ? list : ["claude"];
}

function agentVarKey(harness: string): string {
  return `agents_${harness}`;
}

// One var per allowed harness, "1" - distinct from brief.ts's per-spawn harness_claude/harness_codex.
export function agentVars(config: ProjectYml | null): Record<string, string> {
  return Object.fromEntries(allowedAgents(config).map((name) => [agentVarKey(name), "1"]));
}

// Every known harness's key, not just currently-allowed ones - a strip for a disallowed harness
// is correct, not missing, so doctor's scan must exclude the whole family.
export function agentVarKeys(): string[] {
  return harnessNames().map(agentVarKey);
}

// Mirrors mergedBriefVars (src/brief.ts): strip any project-defined agents_* var first so a lying
// one can never silently win, then spread the derived vars on top.
export function mergedProjectVars(config: ProjectYml | null): Record<string, string> {
  const safe = { ...(config?.vars ?? {}) };
  for (const key of agentVarKeys()) delete safe[key];
  return { ...safe, ...agentVars(config) };
}

export type FirstMessageSource = "project" | "global" | "unset" | "empty";

export interface ResolvedFirstMessage {
  message: string;
  source: FirstMessageSource;
}

// Absent sends nothing; "" (or whitespace only) also sends nothing, and a project one beats a global message.
export function resolveFirstMessage(
  config: ProjectYml | null,
  sources: Record<string, ConfigSource> = {},
): ResolvedFirstMessage {
  const value = config?.first_message;
  if (value == null) return { message: "", source: "unset" };
  if (value.trim() === "") return { message: "", source: "empty" };
  return { message: value, source: sources.first_message === "global" ? "global" : "project" };
}

export interface ResolvedHiveConfig {
  config: ProjectYml | null;
  completionGateError?: string;
  warnings: string[];
  sources: Record<string, ConfigSource>;
  attach: { mode: AttachMode; source: ConfigSource };
  autoAttach: { value: AutoAttach; source: ConfigSource };
}

type NullableField = "lead" | "placement" | "layout" | "terminal" | "workers" | "retile" | "profile" | "context_checkpoint_percent";

function isMapping(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function parseFile(path: string, warnings: string[]): Record<string, unknown> | null {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      warnings.push(`${path}: could not read hive.yml: ${errorMessage(error)}`);
    }
    return null;
  }
  try {
    const raw: unknown = parse(text);
    if (raw == null && isEmptyYamlDocument(text)) return null;
    if (!isMapping(raw)) {
      warnings.push(`${path}: hive.yml must be a YAML mapping.`);
      return null;
    }
    return raw;
  } catch (error) {
    warnings.push(`${path}: hive.yml is not valid YAML: ${errorMessage(error)}`);
    return null;
  }
}

function parseProcesses(value: unknown, path: string, warnings: string[]): Record<string, YmlProcess> | null {
  if (!isMapping(value)) {
    warnings.push(`${path}: hive.yml \`processes\` must be a mapping of name to command.`);
    return null;
  }
  const processes: Record<string, YmlProcess> = {};
  for (const [name, item] of Object.entries(value)) {
    if (typeof item === "string" && item.trim() !== "") {
      processes[name] = { command: item.trim(), dir: null, auto_start: true, visible: true, env: {} };
      continue;
    }
    if (!isMapping(item)) {
      warnings.push(`${path}: Process "${name}" needs a command string; skipped.`);
      continue;
    }
    if (typeof item.command !== "string" || item.command.trim() === "") {
      warnings.push(`${path}: Process "${name}" has no command; skipped.`);
      continue;
    }
    const dirValue = item.dir ?? item.working_dir;
    let visible = true;
    if (item.visible != null) {
      if (typeof item.visible === "boolean") visible = item.visible;
      else warnings.push(`${path}: Process "${name}": visible must be true or false; ignoring "${String(item.visible)}".`);
    }
    let waitForPort: number | true | null = null;
    if (item.wait_for_port != null) {
      const port = item.wait_for_port;
      if (port === true || (typeof port === "number" && Number.isInteger(port) && port >= 1 && port <= 65535)) waitForPort = port;
      else warnings.push(`${path}: Process "${name}": wait_for_port must be a port from 1 through 65535, or true; ignoring "${String(port)}".`);
    }
    const env: Record<string, string> = {};
    if (isMapping(item.env)) {
      for (const [key, envValue] of Object.entries(item.env)) env[key] = String(envValue);
    }
    processes[name] = {
      command: item.command.trim(),
      dir: typeof dirValue === "string" && dirValue.trim() !== "" ? dirValue.trim() : null,
      auto_start: item.auto_start !== false,
      visible,
      env,
      ...(waitForPort === null ? {} : { wait_for_port: waitForPort }),
    };
  }
  return processes;
}

function applyLayer(
  root: Record<string, unknown>,
  path: string,
  source: "global" | "project",
  config: ProjectYml,
  sources: Record<string, ConfigSource>,
  warnings: string[],
  completionGateError?: { value: string | undefined },
): void {
  const has = (key: string) => Object.hasOwn(root, key);
  const warn = (message: string) => warnings.push(`${path}: ${message}`);
  const assignNullable = (key: NullableField, valid: (value: unknown) => unknown, message: (value: unknown) => string) => {
    if (!has(key)) return;
    const value = root[key];
    if (value == null) {
      (config as unknown as Record<string, unknown>)[key] = null;
      sources[key] = source;
    } else {
      const normalized = valid(value);
      if (normalized === undefined) warn(message(value));
      else {
        (config as unknown as Record<string, unknown>)[key] = normalized;
        sources[key] = source;
      }
    }
  };

  assignNullable("lead", (value) => typeof value === "string" && value.trim() ? value.trim() : undefined,
    (value) => `lead must be a non-empty command string; ignoring "${String(value)}".`);
  assignNullable("placement", (value) => value === "split" || value === "window" ? value : undefined,
    (value) => `placement must be "split" or "window"; ignoring "${String(value)}".`);
  assignNullable("layout", (value) => isWindowLayout(value) ? value : undefined,
    (value) => `layout must be one of ${WINDOW_LAYOUTS.join(", ")}; ignoring "${String(value)}".`);
  applyTerminalKey(source, has("terminal"), root.terminal, assignNullable, warn);
  assignNullable("workers", (value) => value === "shown" || value === "hidden" ? value : undefined, (value) => `workers must be "shown" or "hidden"; ignoring "${String(value)}".`);
  assignNullable("retile", (value) => typeof value === "boolean" ? value : undefined, (value) => `retile must be true or false; ignoring "${String(value)}".`);
  assignNullable("profile", (value) => {
    const name = String(value).trim();
    return name !== "" && (name === NO_PROFILE || isValidProfileName(name)) ? name : undefined;
  }, (value) => typeof value === "string" && value.trim() === ""
    ? "profile is empty; ignoring it."
    : `profile "${String(value).trim()}" is not a valid profile name (letters, digits, dot, dash, underscore); ignoring it.`);
  assignNullable("context_checkpoint_percent", (value) =>
    typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 100 ? value : undefined,
  () => "context_checkpoint_percent must be an integer from 1 through 100; ignoring it.");

  if (has("lead_turn_budget")) {
    const value = root.lead_turn_budget;
    if (value == null) {
      config.lead_turn_budget = null;
      sources.lead_turn_budget = source;
    } else if (isMapping(value) && typeof value.warn === "number" && Number.isInteger(value.warn) && value.warn > 0 &&
      typeof value.stop === "number" && Number.isInteger(value.stop) && value.stop > value.warn) {
      const budget: LeadTurnBudget = { warn: value.warn, stop: value.stop };
      if (value.auto_handoff !== undefined) {
        if (typeof value.auto_handoff === "boolean") budget.auto_handoff = value.auto_handoff;
        else {
          budget.auto_handoff = false;
          warn(`lead_turn_budget.auto_handoff must be true or false; ignoring "${String(value.auto_handoff)}", so automatic handoff stays off.`);
        }
      }
      config.lead_turn_budget = budget;
      sources.lead_turn_budget = source;
    } else {
      warn("lead_turn_budget must contain positive integer warn and stop values, with stop greater than warn; ignoring it.");
    }
  }

  if (has("dashboard")) {
    const value = root.dashboard;
    if (value == null) {
      config.dashboard = false;
      sources.dashboard = source;
    } else if (typeof value === "boolean") {
      config.dashboard = value;
      sources.dashboard = source;
    } else warn(`dashboard must be true or false; ignoring "${String(value)}".`);
  }

  if (has("lead_sidebar")) {
    const value = root.lead_sidebar;
    if (value == null) {
      config.lead_sidebar = BUILT_IN_PROJECT_YML.lead_sidebar;
      sources.lead_sidebar = source;
    } else if (typeof value === "boolean") {
      config.lead_sidebar = value;
      sources.lead_sidebar = source;
    } else warn(`lead_sidebar must be true or false; ignoring "${String(value)}".`);
  }

  if (has("quiet_messaging")) {
    const value = root.quiet_messaging;
    if (value == null) {
      config.quiet_messaging = BUILT_IN_PROJECT_YML.quiet_messaging;
      sources.quiet_messaging = source;
    } else if (typeof value === "boolean") {
      config.quiet_messaging = value;
      sources.quiet_messaging = source;
    } else warn(`quiet_messaging must be true or false; ignoring "${String(value)}".`);
  }

  if (has("agents")) {
    const value = root.agents;
    if (value == null) {
      config.agents = null;
      sources.agents = source;
    } else if (Array.isArray(value)) {
      const known = harnessNames();
      const valid: string[] = [];
      for (const entry of value) {
        const name = typeof entry === "string" ? entry.trim() : "";
        if (!name) warn("agents entry must be a non-empty harness name; skipped.");
        else if (!known.includes(name)) warn(`agents: "${name}" is not a known harness (${known.join(", ")}); ignoring it.`);
        else valid.push(name);
      }
      config.agents = valid.length ? valid : null;
      sources.agents = source;
    } else warn("agents must be a list of harness names; ignoring it.");
  }

  if (has("lead_branches")) {
    const value = root.lead_branches;
    if (value == null) {
      config.lead_branches = null;
      sources.lead_branches = source;
    } else if (Array.isArray(value) && value.every((item) => typeof item === "string" && item.trim() !== "")) {
      config.lead_branches = value.map((item) => (item as string).trim());
      sources.lead_branches = source;
    } else warn("lead_branches must be a list of branch names; ignoring it.");
  }

  if (has("first_message")) {
    const value = root.first_message;
    if (value == null || typeof value === "string") {
      config.first_message = value ?? "";
      sources.first_message = source;
    } else warn("first_message must be a string; ignoring it.");
  }

  if (has("vars")) {
    const value = root.vars;
    if (value == null) {
      for (const key of Object.keys(config.vars)) sources[`vars.${key}`] = source;
      config.vars = {};
      sources.vars = source;
    } else if (isMapping(value)) {
      for (const [key, item] of Object.entries(value)) {
        if (item == null) {
          delete config.vars[key];
          sources[`vars.${key}`] = source;
          sources.vars = source;
        } else if (typeof item === "object") {
          warn(`var "${key}" must be a scalar; skipped.`);
        } else {
          config.vars[key] = String(item);
          sources[`vars.${key}`] = source;
          sources.vars = source;
        }
      }
    } else warn("vars must be a mapping of name to value; ignoring it.");
  }

  if (has("processes")) {
    if (source === "global") warn("global hive.yml cannot define `processes`; only project commands can be trusted.");
    else if (root.processes != null) {
      const processes = parseProcesses(root.processes, path, warnings);
      if (processes != null) {
        config.processes = processes;
        sources.processes = source;
      }
    }
  }

  if (has("completion_gate")) {
    if (source === "global") {
      warn("global hive.yml cannot define `completion_gate`; only project commands can be trusted.");
    } else {
      const value = root.completion_gate;
      if (value == null) {
        config.completion_gate = null;
        sources.completion_gate = source;
      } else if (
        Array.isArray(value) &&
        value.length > 0 &&
        value.every((part) => typeof part === "string" && !part.includes("\0")) &&
        (value[0] as string).trim() !== ""
      ) {
        config.completion_gate = value as string[];
        sources.completion_gate = source;
      } else {
        const message = "completion_gate must be a non-empty list of strings without NUL, with a non-empty executable.";
        warn(`${message} Refusing todo completion.`);
        if (completionGateError) completionGateError.value = message;
      }
    }
  }

  for (const key of ["attach", "autoAttach"] as const) {
    if (source === "project" && has(key)) warn(`${key} is global-only; ignoring it in project hive.yml.`);
  }
  if (source === "project" && has("codex_rollout_keep_days")) {
    warn("codex_rollout_keep_days is global-only; ignoring it in project hive.yml.");
  }
  if (has("review_tags")) warn("review_tags is no longer used by hive; remove it from hive.yml.");
}

export function resolveHiveConfig(projectPath?: string): ResolvedHiveConfig {
  const global = readGlobalConfig();
  const warnings = [...global.warnings];
  const config = createBuiltInProjectYml();
  const sources: Record<string, ConfigSource> = Object.fromEntries(
    PROJECT_YML_KEYS.map((key) => [key, "built-in"] as const),
  );

  if (global.root) applyLayer(global.root, globalConfigPath(), "global", config, sources, warnings);

  let projectValid = false;
  const completionGateError: { value: string | undefined } = { value: undefined };
  if (projectPath != null) {
    const file = resolve(projectPath, "hive.yml");
    const project = parseFile(file, warnings);
    if (project) {
      projectValid = true;
      applyLayer(project, file, "project", config, sources, warnings, completionGateError);
    }
  }

  const attachResult = resolveAttachSetting("attach", global.root, global.legacy, warnings) as {
    mode: AttachMode; source: ConfigSource;
  };
  const autoAttachResult = resolveAttachSetting("autoAttach", global.root, global.legacy, warnings) as {
    value: AutoAttach; source: ConfigSource;
  };

  return {
    config: global.root || projectValid ? config : null,
    ...(completionGateError.value ? { completionGateError: completionGateError.value } : {}),
    warnings,
    sources,
    attach: attachResult,
    autoAttach: autoAttachResult,
  };
}

export function loadProjectYml(projectPath: string): ResolvedHiveConfig {
  return resolveHiveConfig(projectPath);
}

export function configHash(name: string, command: string, dir: string | null, env: Record<string, string>): string {
  return createHash("sha256")
    .update(JSON.stringify([name, command, dir, env]))
    .digest("hex");
}

export function resolveCommandDir(projectPath: string, dir: string | null): string {
  if (dir == null) return projectPath;
  const resolved = realpathSync(resolve(projectPath, dir));
  if (resolved !== projectPath && !resolved.startsWith(projectPath + sep)) {
    throw new Error(`dir "${dir}" escapes the project root`);
  }
  return resolved;
}

type AssignNullable = (key: NullableField, valid: (value: unknown) => unknown, message: (value: unknown) => string) => void;

function applyTerminalKey(source: "global" | "project", present: boolean, value: unknown, assign: AssignNullable, warn: (message: string) => void): void {
  const message = (bad: unknown) => `terminal must be "tmux" or "rex"; ignoring "${String(bad)}".`;
  if (source === "project") assign("terminal", (v) => (isTerminal(v) ? v : undefined), message);
  else if (present && value != null && !isTerminal(value)) warn(message(value));
}
