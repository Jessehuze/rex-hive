import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { after, before, it } from "node:test";
import { parse as parseToml } from "smol-toml";
import { isolateTmux, liveAgentRow, McpClient, scratchDirs, scratchGit, until } from "./helpers.mjs";

const { hasTmux, cleanup } = isolateTmux("read-only worker launch tests");
const dirs = scratchDirs();
const repoRoot = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
process.env.HIVE_DATA_DIR = dirs.dataDir;
const { db } = await import("../dist/db.js");
const { sessionName, tmux } = await import("../dist/tmux.js");
const { codexLaunchArgs } = await import("../dist/codexHome.js");
const { codexHomeDir } = await import("../dist/codexHome.js");
const { ensureWorkerHooksFile, readOnlyDenyWrite, readOnlyTmpDir } = await import("../dist/hooks.js");
scratchGit(dirs.projectDir, "init", "-q");
scratchGit(dirs.projectDir, "commit", "-q", "--allow-empty", "-m", "root");
writeFileSync(join(dirs.projectDir, "hive.yml"), "agents: [claude, codex]\n");
const fakeHome = join(dirs.tmp, "home");
mkdirSync(join(fakeHome, ".codex"), { recursive: true });
writeFileSync(join(fakeHome, ".codex/auth.json"), "{}");
const bin = join(dirs.tmp, "bin");
mkdirSync(bin);
const argvFile = join(dirs.tmp, "argv");
const argvTemp = join(dirs.tmp, "argv.tmp");
for (const harness of ["claude", "codex"]) {
  const path = join(bin, harness);
  writeFileSync(path, `#!/bin/sh\nprintf '%s\\n' "$@" > ${JSON.stringify(argvTemp)}\nmv ${JSON.stringify(argvTemp)} ${JSON.stringify(argvFile)}\nsleep 60\n`);
  chmodSync(path, 0o755);
}
let mcp;
before(async () => {
  mcp = new McpClient({ cwd: dirs.projectDir, dataDir: dirs.dataDir, env: { HOME: fakeHome, HIVE_SPAWN_READY_MS: "1" } });
  await mcp.start();
});
after(async () => {
  await mcp.close();
  cleanup(sessionName());
});
const gate = { skip: hasTmux ? false : "tmux is not installed" };
const argv = async () => {
  assert.ok(await until(() => existsSync(argvFile), 5000), "argv snapshot never appeared");
  return readFileSync(argvFile, "utf8").trim().split("\n");
};

const callerClient = async (receipt) => {
  const client = new McpClient({
    cwd: dirs.projectDir,
    dataDir: dirs.dataDir,
    env: {
      HOME: fakeHome,
      HIVE_AGENT_ID: receipt.actor_id,
      HIVE_AGENT_NAME: receipt.name,
      HIVE_PROJECT_LOCK: "1",
      HIVE_PROJECT_PATH: realpathSync(dirs.projectDir),
      HIVE_SPAWN_READY_MS: "1",
    },
  });
  await client.start();
  return client;
};

it("agent_spawn, agent_fork and agent_resume refuse a read-only caller before creating anything", gate, async () => {
  const source = await mcp.call("agent_spawn", {
    name: "read-only-caller",
    command: join(bin, "claude"),
    read_only: true,
  });
  const caller = await callerClient(source);
  try {
    const before = db.prepare("SELECT count(*) AS count, max(id) AS max_id FROM agents").get();
    const panesBefore = tmux("list-panes", "-s", "-t", `=${sessionName()}`, "-F", "#{pane_id}").trim();
    const outcomes = [];
    for (const [verb, args] of [
      ["agent_spawn", { name: "blocked-spawn", command: join(bin, "claude") }],
      ["agent_fork", { agent_id: 999999, name: "blocked-fork" }],
      ["agent_resume", { agent_id: 999999 }],
    ]) {
      try {
        await caller.call(verb, args);
        outcomes.push(`${verb} unexpectedly succeeded`);
      } catch (error) {
        if (!new RegExp(`${verb} refused: a read-only worker cannot start or revive agents\\. Ask your lead\\.`).test(error.message)) {
          outcomes.push(`${verb} returned the wrong error: ${error.message}`);
        }
      }
    }
    const after = db.prepare("SELECT count(*) AS count, max(id) AS max_id FROM agents").get();
    const panesAfter = tmux("list-panes", "-s", "-t", `=${sessionName()}`, "-F", "#{pane_id}").trim();
    assert.deepEqual({ outcomes, after, panesAfter }, { outcomes: [], after: before, panesAfter: panesBefore });
  } finally {
    await caller.close();
  }
});

it("an ordinary worker caller can still spawn", gate, async () => {
  const source = await mcp.call("agent_spawn", {
    name: "ordinary-caller",
    command: join(bin, "claude"),
  });
  const caller = await callerClient(source);
  try {
    const child = await caller.call("agent_spawn", {
      name: "ordinary-child",
      command: join(bin, "claude"),
    });
    assert.equal(child.name, "ordinary-child");
    assert.equal(child.read_only, undefined);
    assert.ok(db.prepare("SELECT 1 FROM agents WHERE id = ? AND parent_actor_id = ?").get(child.agent_id, source.actor_id));
  } finally {
    await caller.close();
  }
});

for (const harness of ["claude", "codex"]) {
  it(harness === "codex"
    ? "a read-only codex worker uses the approval flag"
    : "Claude read-only restrictions survive park/resume and status reports the stored mode", gate, async () => {
    rmSync(argvFile, { force: true });
    const receipt = await mcp.call("agent_spawn", { name: `sealed-${harness}`, command: join(bin, harness), read_only: true });
    assert.equal(receipt.read_only, true);
    let args = await argv();
    await liveAgentRow(mcp, `sealed-${harness}`);
    assert.equal((await mcp.call("agent_status", { agent_id: receipt.agent_id })).read_only, true);
    if (harness === "claude") {
      const output = join(dirs.tmp, "claude-writable-output");
      mkdirSync(output, { recursive: true });
      db.prepare("UPDATE agents SET extra_args = ? WHERE id = ?")
        .run(JSON.stringify({ args: [], read_only: true, writable_paths: [realpathSync(output)] }), receipt.agent_id);
      chmodSync(readOnlyTmpDir(receipt.agent_id), 0o755);
      ensureWorkerHooksFile(receipt.agent_id, { includePostToolUse: false, readOnly: true, writablePaths: [realpathSync(output)] });
    }
    const initialConfigBytes = harness === "codex" ? readFileSync(join(receipt.codex_home, "config.toml"), "utf8") : null;
    if (harness === "codex") {
      assert.deepEqual(args, ["--dangerously-bypass-hook-trust", "--sandbox", "read-only", "--ask-for-approval", "never"]);
      const withoutBrief = initialConfigBytes.replace(/^developer_instructions = """\n[\s\S]*?"""/, 'developer_instructions = """<brief>"""');
      const expectedConfig = [
        'developer_instructions = """<brief>"""',
        'project_doc_fallback_filenames = ["CLAUDE.md"]',
        "",
        `[projects.${JSON.stringify(realpathSync(dirs.projectDir))}]`,
        'trust_level = "trusted"',
        "",
        "[mcp_servers.hive]",
        'default_tools_approval_mode = "approve"',
        `command = ${JSON.stringify(process.execPath)}`,
        `args = [${JSON.stringify(join(repoRoot, "dist", "index.js"))}]`,
        "",
        "[mcp_servers.hive.env]",
        `HIVE_AGENT_ID = ${JSON.stringify(`agent:${receipt.agent_id}`)}`,
        `HIVE_AGENT_NAME = ${JSON.stringify(`sealed-${harness}`)}`,
        'HIVE_PROJECT_LOCK = "1"',
        `HIVE_PROJECT_PATH = ${JSON.stringify(realpathSync(dirs.projectDir))}`,
        `HIVE_DATA_DIR = ${JSON.stringify(realpathSync(dirs.dataDir))}`,
        "",
        "[tui]",
        'status_line = ["context-used"]',
        "",
      ].join("\n");
      assert.equal(withoutBrief, expectedConfig);
    }
    const check = () => {
      if (harness === "codex") {
        assert.equal(args[args.indexOf("--sandbox") + 1], "read-only");
        assert.equal(args.includes("--dangerously-bypass-approvals-and-sandbox"), false);
        assert.equal(args.includes("--add-dir"), false);
        assert.equal(args[args.indexOf("--ask-for-approval") + 1], "never");
        assert.equal(args.includes('approval_policy="never"'), false);
        assert.equal(parseToml(readFileSync(join(receipt.codex_home, "config.toml"), "utf8")).mcp_servers.hive.default_tools_approval_mode, "approve");
      } else {
        const settings = JSON.parse(readFileSync(args[args.indexOf("--settings") + 1], "utf8"));
        assert.deepEqual(settings.permissions.deny, ["SendMessage", "ListAgents", "Edit", "Write", "NotebookEdit"]);
        assert.deepEqual(settings.sandbox, {
          enabled: true,
          failIfUnavailable: true,
          autoAllowBashIfSandboxed: true,
          allowUnsandboxedCommands: false,
          filesystem: {
            denyWrite: [`/${realpathSync(dirs.projectDir)}`, `/${realpathSync(join(dirs.projectDir, ".git"))}`],
            allowWrite: [`/${realpathSync(join(dirs.tmp, "claude-writable-output"))}`],
          },
        });
        assert.equal(settings.env.CLAUDE_CODE_TMPDIR, readOnlyTmpDir(receipt.agent_id));
        const storeHash = createHash("sha256").update(realpathSync(dirs.dataDir)).digest("hex").slice(0, 8);
        assert.equal(settings.env.CLAUDE_CODE_TMPDIR, `/tmp/hive-${process.getuid()}/${storeHash}-w${receipt.agent_id}`);
        assert.equal(settings.env.CLAUDE_CODE_TMPDIR.startsWith(homedir()), false);
        assert.equal(statSync(settings.env.CLAUDE_CODE_TMPDIR).mode & 0o777, 0o700);
        assert.deepEqual(settings.sandbox.filesystem.allowWrite, [`/${realpathSync(join(dirs.tmp, "claude-writable-output"))}`]);
      }
    };
    check();
    if (harness === "codex") db.prepare("UPDATE agents SET session_id = ? WHERE id = ?").run("sealed-session", receipt.agent_id);
    await mcp.call("agent_park", { agent_id: receipt.agent_id });
    if (harness === "claude") rmSync(readOnlyTmpDir(receipt.agent_id), { recursive: true, force: true });
    rmSync(argvFile, { force: true });
    await mcp.call("agent_resume", { agent_id: receipt.agent_id });
    args = await argv();
    check();
    if (harness === "codex") assert.equal(readFileSync(join(receipt.codex_home, "config.toml"), "utf8"), initialConfigBytes);
    assert.equal((await mcp.call("agent_status", { agent_id: receipt.agent_id })).read_only, true);
    await mcp.call("agent_close", { agent_id: receipt.agent_id });
    if (harness === "claude") assert.equal(existsSync(readOnlyTmpDir(receipt.agent_id)), false);
  });

  it(`${harness} read-only planning seat accepts effort arguments and preserves them on resume`, gate, async () => {
    rmSync(argvFile, { force: true });
    const effortArgs = harness === "codex" ? ["-c", "model_reasoning_effort=medium"] : ["--effort", "medium"];
    const receipt = await mcp.call("agent_spawn", { name: `planner-${harness}`, command: join(bin, harness), model: harness === "codex" ? "gpt-6-sol" : "sonnet", effort: "medium", read_only: true, extra_args: effortArgs });
    let args = await argv();
    const check = () => {
      if (harness === "codex") {
        assert.equal(args[args.indexOf("--sandbox") + 1], "read-only");
        assert.equal(args[args.indexOf("--ask-for-approval") + 1], "never");
        assert.equal(args.includes('approval_policy="never"'), false);
        assert.equal(args.includes("model_reasoning_effort=medium"), false);
        assert.equal(parseToml(readFileSync(join(receipt.codex_home, "config.toml"), "utf8")).model_reasoning_effort, "medium");
        assert.equal(args.includes("--dangerously-bypass-approvals-and-sandbox"), false);
        assert.equal(args.includes("--add-dir"), false);
      } else {
        const valueIndex = args.indexOf(effortArgs[1]);
        assert.ok(valueIndex > 0);
        assert.equal(args[valueIndex - 1], effortArgs[0]);
        const settings = JSON.parse(readFileSync(args[args.indexOf("--settings") + 1], "utf8"));
        assert.deepEqual(settings.sandbox.filesystem.allowWrite, undefined);
        assert.deepEqual(settings.sandbox.filesystem.denyWrite, [
          `/${realpathSync(dirs.projectDir)}`,
          `/${realpathSync(join(dirs.projectDir, ".git"))}`,
        ]);
        assert.equal(settings.env.CLAUDE_CODE_TMPDIR, readOnlyTmpDir(receipt.agent_id));
        assert.equal(settings.sandbox.allowUnsandboxedCommands, false);
      }
    };
    check();
    await liveAgentRow(mcp, `planner-${harness}`);
    if (harness === "codex") db.prepare("UPDATE agents SET session_id = ? WHERE id = ?").run("planner-session", receipt.agent_id);
    await mcp.call("agent_park", { agent_id: receipt.agent_id });
    rmSync(argvFile, { force: true });
    await mcp.call("agent_resume", { agent_id: receipt.agent_id });
    args = await argv();
    check();
    assert.equal((await mcp.call("agent_status", { agent_id: receipt.agent_id })).read_only, true);
    await mcp.call("agent_close", { agent_id: receipt.agent_id });
    if (harness === "claude") assert.equal(existsSync(readOnlyTmpDir(receipt.agent_id)), false);
  });

  it(`${harness} ordinary spawn keeps the existing argv and config permissions`, gate, async () => {
    rmSync(argvFile, { force: true });
    const receipt = await mcp.call("agent_spawn", { name: `ordinary-${harness}`, command: join(bin, harness), model: "test-model", extra_args: ["--example"] });
    const args = await argv();
    const row = db.prepare("SELECT * FROM agents WHERE id = ?").get(receipt.agent_id);
    assert.equal(row.extra_args, '["--example"]');
    assert.equal((await mcp.call("agent_status", { agent_id: receipt.agent_id })).read_only, false);
    if (harness === "codex") {
      assert.deepEqual(args, ["--model", "test-model", "--dangerously-bypass-hook-trust", "--dangerously-bypass-approvals-and-sandbox", "--example"]);
      assert.equal(parseToml(readFileSync(join(receipt.codex_home, "config.toml"), "utf8")).mcp_servers.hive.default_tools_approval_mode, "approve");
    } else {
      assert.deepEqual(args, ["--model", "test-model", "--name", "ordinary-claude", "--settings", join(dirs.dataDir, `worker-${receipt.agent_id}-hooks.json`), "--append-system-prompt-file", join(dirs.dataDir, "briefs", `agent-${receipt.agent_id}.md`), "--session-id", row.session_id, "--example"]);
      const settings = JSON.parse(readFileSync(args[args.indexOf("--settings") + 1], "utf8"));
      assert.equal(settings.sandbox, undefined);
      assert.equal(settings.env, undefined);
      assert.deepEqual(settings.permissions.deny, ["SendMessage", "ListAgents"]);
      assert.equal(existsSync(readOnlyTmpDir(receipt.agent_id)), false);
    }
    await mcp.call("agent_close", { agent_id: receipt.agent_id });
  });
}

it("agent_spawn refuses overlapping writable paths before creating rows, briefs, or Codex homes", gate, async () => {
  const beforeRows = db.prepare("SELECT COUNT(*) AS n FROM agents").get().n;
  const homeRoot = join(dirs.dataDir, "codex-homes");
  const beforeHomes = existsSync(homeRoot) ? readdirSync(homeRoot).sort() : [];
  const nextId = db.prepare("SELECT COALESCE(MAX(id), 0) + 1 AS id FROM agents").get().id;

  await assert.rejects(
    mcp.call("agent_spawn", {
      name: "codex-overlap-refusal",
      command: join(bin, "codex"),
      read_only: true,
      writable_paths: [dirs.projectDir],
    }),
    /overlaps a read-only boundary/,
  );

  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM agents").get().n, beforeRows);
  assert.equal(existsSync(join(dirs.dataDir, "briefs", `agent-${nextId}.md`)), false);
  assert.deepEqual(existsSync(homeRoot) ? readdirSync(homeRoot).sort() : [], beforeHomes);

  const output = join(dirs.tmp, "writable-without-read-only");
  mkdirSync(output, { recursive: true });
  await assert.rejects(
    mcp.call("agent_spawn", { name: "codex-writable-without-read-only", command: join(bin, "codex"), writable_paths: [output] }),
    /requires read_only: true/,
  );
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM agents").get().n, beforeRows);
  assert.deepEqual(existsSync(homeRoot) ? readdirSync(homeRoot).sort() : [], beforeHomes);
});

it("agent_spawn writes allowWrite into the claude settings it launches with", gate, async () => {
  rmSync(argvFile, { force: true });
  const output = join(dirs.tmp, "claude-spawn-output");
  mkdirSync(output, { recursive: true });

  const receipt = await mcp.call("agent_spawn", {
    name: "writable-claude",
    command: join(bin, "claude"),
    read_only: true,
    writable_paths: [output],
  });
  const args = await argv();

  const settings = JSON.parse(readFileSync(args[args.indexOf("--settings") + 1], "utf8"));
  assert.deepEqual(settings.sandbox.filesystem.allowWrite, [`/${realpathSync(output)}`]);
  await mcp.call("agent_close", { agent_id: receipt.agent_id });
});

it("Codex agent_spawn stores and resumes the canonical writable permission profile", gate, async () => {
  rmSync(argvFile, { force: true });
  const output = join(dirs.tmp, "codex-writable-output");
  mkdirSync(output, { recursive: true });
  const canonical = realpathSync(output);
  const receipt = await mcp.call("agent_spawn", {
    name: "codex-writable-output",
    command: join(bin, "codex"),
    read_only: true,
    writable_paths: [output, canonical],
  });
  assert.deepEqual(receipt.writable_paths, [canonical]);
  assert.deepEqual((await mcp.call("agent_status", { agent_id: receipt.agent_id })).writable_paths, [canonical]);
  const listed = await mcp.call("agent_list");
  assert.deepEqual(listed.agents.find((agent) => agent.agent_id === receipt.agent_id).writable_paths, [canonical]);
  let args = await argv();
  assert.deepEqual(args, ["--dangerously-bypass-hook-trust", "--ask-for-approval", "never"]);
  assert.equal(args.includes("--sandbox"), false);
  assert.equal(args.includes("--add-dir"), false);
  let configBytes = readFileSync(join(codexHomeDir(db.prepare("SELECT codex_home FROM agents WHERE id = ?").get(receipt.agent_id).codex_home), "config.toml"), "utf8");
  let config = parseToml(configBytes);
  assert.equal(config.default_permissions, "hive-read-only");
  assert.deepEqual({ ...config.permissions["hive-read-only"].filesystem }, { ":root": "read", [canonical]: "write" });

  db.prepare("UPDATE agents SET session_id = ? WHERE id = ?").run("codex-writable-session", receipt.agent_id);
  await mcp.call("agent_park", { agent_id: receipt.agent_id });
  const configPath = join(codexHomeDir(db.prepare("SELECT codex_home FROM agents WHERE id = ?").get(receipt.agent_id).codex_home), "config.toml");
  writeFileSync(configPath, configBytes.replace('default_permissions = "hive-read-only"', 'default_permissions = "untrusted"'));
  rmSync(argvFile, { force: true });
  await assert.rejects(mcp.call("agent_resume", { agent_id: receipt.agent_id }), /permission profile does not match/);
  assert.equal(db.prepare("SELECT status FROM agents WHERE id = ?").get(receipt.agent_id).status, "closed");
  assert.equal(existsSync(argvFile), false);
  writeFileSync(configPath, configBytes);
  await mcp.call("agent_resume", { agent_id: receipt.agent_id });
  args = await argv();
  assert.ok(args.includes("resume"));
  assert.equal(args.includes("--sandbox"), false);
  assert.equal(args.includes("--add-dir"), false);
  assert.equal(args[args.indexOf("--ask-for-approval") + 1], "never");
  assert.equal(args.includes('approval_policy="never"'), false);
  assert.equal(readFileSync(configPath, "utf8"), configBytes);
  assert.deepEqual((await mcp.call("agent_status", { agent_id: receipt.agent_id })).writable_paths, [canonical]);
  await mcp.call("agent_close", { agent_id: receipt.agent_id });
});

it("Claude hook files add only canonical allowWrite roots when explicitly configured", () => {
  const output = join(dirs.tmp, "claude-hook-output");
  mkdirSync(output, { recursive: true });
  const id = db.prepare("INSERT INTO agents (project_id, actor_id, name, command, cwd, kind, status) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id")
    .get((db.prepare("SELECT id FROM projects WHERE path = ?").get(dirs.projectDir)).id, "fixture:hooks", "hook-bytes", "claude", dirs.projectDir, "agent", "closed").id;
  const baselinePath = ensureWorkerHooksFile(id, { includePostToolUse: false, readOnly: true });
  const baselineBytes = readFileSync(baselinePath, "utf8");
  assert.equal(JSON.parse(baselineBytes).sandbox.filesystem.allowWrite, undefined);
  ensureWorkerHooksFile(id, { includePostToolUse: false, readOnly: true, writablePaths: [realpathSync(output)] });
  const configuredBytes = readFileSync(baselinePath, "utf8");
  assert.notEqual(configuredBytes, baselineBytes);
  assert.deepEqual(JSON.parse(configuredBytes).sandbox.filesystem.allowWrite, [`/${realpathSync(output)}`]);
  assert.deepEqual(JSON.parse(configuredBytes).permissions.deny, ["SendMessage", "ListAgents", "Edit", "Write", "NotebookEdit"]);
  rmSync(readOnlyTmpDir(id), { recursive: true, force: true });
});

it("read-only still refuses any other override", gate, async () => {
  for (const input of [
    { command: "/bin/sh" },
    { command: "claude --dangerously-skip-permissions" },
    { command: join(bin, "codex"), extra_args: ["--sandbox", "danger-full-access"] },
    { command: join(bin, "codex"), extra_args: ["-c", "sandbox_mode=\"danger-full-access\""] },
    { command: join(bin, "codex"), extra_args: ["-c", "approval_policy=\"never\""] },
    { command: join(bin, "codex"), extra_args: ["--dangerously-bypass-approvals-and-sandbox"] },
    { command: join(bin, "codex"), extra_args: ["-c", "model_reasoning_effort=medium", "--dangerously-bypass-approvals-and-sandbox"] },
    { command: join(bin, "codex"), extra_args: ["-c", "model_reasoning_effort=max"] },
    { command: join(bin, "codex"), extra_args: ["--config", "model_reasoning_effort=medium"] },
    { command: join(bin, "claude"), extra_args: ["--dangerously-skip-permissions"] },
    { command: join(bin, "claude"), extra_args: ["--effort"] },
    { command: join(bin, "claude"), extra_args: ["--effort", "medium", "--settings", "override.json"] },
  ]) {
    await assert.rejects(mcp.call("agent_spawn", { ...input, read_only: true }), /read_only requires/);
  }
  await assert.rejects(mcp.call("agent_spawn", { command: join(bin, "claude"), read_only: true, read_ony: true }), /read_ony/);
});

it("codex's default launch argv remains byte-identical when readOnly is false", () => {
  assert.deepEqual(codexLaunchArgs(dirs.projectDir), codexLaunchArgs(dirs.projectDir, false));
});

it("Codex launch arguments omit --add-dir in every permission mode", () => {
  const args = codexLaunchArgs(dirs.projectDir, true);
  assert.deepEqual(args, ["--dangerously-bypass-hook-trust", "--sandbox", "read-only", "--ask-for-approval", "never"]);
  assert.equal(codexLaunchArgs(dirs.projectDir).includes("--add-dir"), false);
  assert.equal(codexLaunchArgs(dirs.projectDir, true, [dirs.tmp]).includes("--add-dir"), false);
});

it("a read-only worker outside git denies only its real cwd", () => {
  assert.deepEqual(readOnlyDenyWrite(dirs.tmp), [`/${realpathSync(dirs.tmp)}`]);
});

it("read-only temp paths differ between stores for the same agent id", () => {
  const secondStore = join(dirs.tmp, "second-store");
  mkdirSync(secondStore);
  assert.notEqual(readOnlyTmpDir(42, dirs.dataDir), readOnlyTmpDir(42, secondStore));
});

it("agent_close removes a parked read-only Claude worker's private temp directory", gate, async () => {
  rmSync(argvFile, { force: true });
  const receipt = await mcp.call("agent_spawn", { name: "parked-sealed-claude", command: join(bin, "claude"), read_only: true });
  const args = await argv();
  await liveAgentRow(mcp, "parked-sealed-claude");
  const settings = JSON.parse(readFileSync(args[args.indexOf("--settings") + 1], "utf8"));
  const privateTmpDir = settings.env.CLAUDE_CODE_TMPDIR;
  assert.equal(existsSync(privateTmpDir), true);
  await mcp.call("agent_park", { agent_id: receipt.agent_id });
  assert.equal(existsSync(privateTmpDir), true);
  try {
    assert.equal((await mcp.call("agent_close", { agent_id: receipt.agent_id })).closed, true);
    assert.equal(existsSync(privateTmpDir), false);
  } finally {
    rmSync(privateTmpDir, { recursive: true, force: true });
  }
});

it("Claude resume refuses a missing stored writable path before recreating hooks or private temp", gate, async () => {
  rmSync(argvFile, { force: true });
  const output = join(dirs.tmp, "resume-missing-writable-output");
  mkdirSync(output, { recursive: true });
  const receipt = await mcp.call("agent_spawn", { name: "resume-missing-output", command: join(bin, "claude"), read_only: true });
  await argv();
  const row = db.prepare("SELECT * FROM agents WHERE id = ?").get(receipt.agent_id);
  db.prepare("UPDATE agents SET extra_args = ? WHERE id = ?")
    .run(JSON.stringify({ args: [], read_only: true, writable_paths: [realpathSync(output)] }), receipt.agent_id);
  await mcp.call("agent_park", { agent_id: receipt.agent_id });
  const hooksPath = join(dirs.dataDir, `worker-${receipt.agent_id}-hooks.json`);
  const hooksBytes = readFileSync(hooksPath, "utf8");
  rmSync(readOnlyTmpDir(receipt.agent_id), { recursive: true, force: true });
  rmSync(output, { recursive: true, force: true });
  rmSync(argvFile, { force: true });

  await assert.rejects(mcp.call("agent_resume", { agent_id: receipt.agent_id }), /not an existing directory/);
  assert.equal(db.prepare("SELECT status FROM agents WHERE id = ?").get(receipt.agent_id).status, "closed");
  assert.equal(existsSync(readOnlyTmpDir(receipt.agent_id)), false);
  assert.equal(readFileSync(hooksPath, "utf8"), hooksBytes);
  assert.equal(existsSync(argvFile), false);
  assert.equal(row.name, "resume-missing-output");
});

it("agent_spawn maps Claude's dedicated max effort input to --effort and stores its legacy form", gate, async () => {
  rmSync(argvFile, { force: true });
  const receipt = await mcp.call("agent_spawn", { name: "claude-effort-max", command: join(bin, "claude"), effort: "max" });
  const args = await argv();
  const effortIndex = args.indexOf("--effort");
  assert.notEqual(effortIndex, -1);
  assert.equal(args[effortIndex + 1], "max");
  assert.deepEqual(JSON.parse(db.prepare("SELECT extra_args FROM agents WHERE id = ?").get(receipt.agent_id).extra_args), ["--effort", "max"]);
});
