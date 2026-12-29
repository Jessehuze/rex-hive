import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { parse as parseToml } from "smol-toml";
import { startMcpClient } from "./mcp-client.mjs";
import { fakeFailingTmux, isolateTmux, liveAgentRow, McpClient, scratchDirs, scratchGit, until } from "./helpers.mjs";

const { hasTmux, cleanup } = isolateTmux("the codex spawn integration tests");

const dirs = scratchDirs();
process.env.HIVE_DATA_DIR = dirs.dataDir;
const { db } = await import("../dist/db.js");
const { sessionName } = await import("../dist/tmux.js");

scratchGit(dirs.projectDir, "init", "-q");
scratchGit(dirs.projectDir, "commit", "-q", "--allow-empty", "-m", "root");

// Absent means claude only (todo 526's gate), and this file's whole point is spawning codex.
writeFileSync(join(dirs.projectDir, "hive.yml"), "agents: [claude, codex]\n");

// A fake HOME so the spawned hive process's own homedir()-based auth.json lookup resolves to a
// fake credential rather than the real ~/.codex - the same reason ensureCodexHome takes an
// authSource override for its own unit tests, applied here at the process boundary instead, since
// the real agent_spawn call site never threads that override through.
const fakeHome = join(dirs.tmp, "fake-home");
mkdirSync(join(fakeHome, ".codex"), { recursive: true });
writeFileSync(join(fakeHome, ".codex", "auth.json"), JSON.stringify({ tokens: "not real" }));

const codexBinDir = join(dirs.tmp, "codex-bin");
mkdirSync(codexBinDir, { recursive: true });
const fakeCodexBin = join(codexBinDir, "codex");
const argvFile = join(dirs.tmp, "codex-argv.txt");
const argvTemp = join(dirs.tmp, "codex-argv.tmp");
const envFile = join(dirs.tmp, "codex-env.txt");
const envTemp = join(dirs.tmp, "codex-env.tmp");
writeFileSync(
  fakeCodexBin,
  `#!/bin/sh\nprintf '%s\\n' "$@" > ${JSON.stringify(argvTemp)}\nenv > ${JSON.stringify(envTemp)}\nmv ${JSON.stringify(argvTemp)} ${JSON.stringify(argvFile)}\nmv ${JSON.stringify(envTemp)} ${JSON.stringify(envFile)}\nsleep 30\n`,
);
chmodSync(fakeCodexBin, 0o755);

let mcp;
let initialEnv;

before(async () => {
  mcp = new McpClient({
    cwd: dirs.projectDir,
    dataDir: dirs.dataDir,
    env: { HIVE_SPAWN_READY_MS: "1", HOME: fakeHome },
  });
  await mcp.start();
});

after(async () => {
  await mcp.close();
  cleanup(sessionName());
});

describe("agent_spawn: codex worker gets a real per-worker CODEX_HOME", () => {
  let agentId;
  let target;

  before(async () => {
    if (!hasTmux) return;
    const receipt = await mcp.call("agent_spawn", { name: "codex-worker-1", command: fakeCodexBin, effort: "high" });
    agentId = receipt.agent_id;
    target = receipt.tmux_target;
    assert.ok(receipt.codex_home, "the receipt must name where the brief and MCP config landed");
    assert.ok(await until(() => existsSync(argvFile) && existsSync(envFile), 5000), "codex snapshots never appeared");
    initialEnv = readFileSync(envFile, "utf8");
  });

  it("sets CODEX_HOME in the pane's real environment, pointing at the generated files", { skip: hasTmux ? false : "tmux is not installed" }, () => {
    const env = initialEnv;
    const match = env.match(/^CODEX_HOME=(.*)$/m);
    assert.ok(match, "CODEX_HOME must be set in the spawned process's environment");
    assert.ok(existsSync(join(match[1], "config.toml")), "the env's CODEX_HOME must be the real generated home");
    assert.ok(existsSync(join(match[1], "hooks.json")));
    assert.ok(existsSync(join(match[1], "auth.json")));
  });

  it("passes both bypass flags on the actual command line, not just in the generator's own return value", { skip: hasTmux ? false : "tmux is not installed" }, () => {
    const argv = readFileSync(argvFile, "utf8").split("\n");
    assert.ok(argv.includes("--dangerously-bypass-hook-trust"));
    assert.ok(argv.includes("--dangerously-bypass-approvals-and-sandbox"));
  });

  it("omits --add-dir and trusts this repo root in the generated config", { skip: hasTmux ? false : "tmux is not installed" }, () => {
    const argv = readFileSync(argvFile, "utf8").split("\n");
    const home = readFileSync(envFile, "utf8").match(/^CODEX_HOME=(.*)$/m)[1];
    assert.equal(argv.includes("--add-dir"), false);
    const config = parseToml(readFileSync(join(home, "config.toml"), "utf8"));
    assert.equal(config.projects[dirs.projectDir].trust_level, "trusted");
  });

  it("a codex worker's effort is written to its config, not passed as -c", { skip: hasTmux ? false : "tmux is not installed" }, () => {
    const argv = readFileSync(argvFile, "utf8").split("\n").filter(Boolean);
    const home = readFileSync(envFile, "utf8").match(/^CODEX_HOME=(.*)$/m)[1];
    const config = parseToml(readFileSync(join(home, "config.toml"), "utf8"));
    const row = db.prepare("SELECT extra_args FROM agents WHERE id = ?").get(agentId);
    assert.equal(config.model_reasoning_effort, "high");
    assert.deepEqual(JSON.parse(row.extra_args), ["-c", "model_reasoning_effort=high"]);
    assert.equal(argv.includes("model_reasoning_effort=high"), false);
  });

  it("converts a legacy effort override while preserving unrelated config arguments", { skip: hasTmux ? false : "tmux is not installed" }, async () => {
    const extraArgs = ["--config", "model_reasoning_effort=medium", "-c", 'approval_policy="never"'];
    rmSync(argvFile, { force: true });
    const receipt = await mcp.call("agent_spawn", { name: "codex-worker-effort-extra", command: fakeCodexBin, extra_args: extraArgs });
    assert.ok(await until(() => existsSync(argvFile), 5000), "codex snapshots never appeared");
    const argv = readFileSync(argvFile, "utf8").split("\n").filter(Boolean);
    const row = db.prepare("SELECT extra_args FROM agents WHERE id = ?").get(receipt.agent_id);
    const config = parseToml(readFileSync(join(receipt.codex_home, "config.toml"), "utf8"));
    assert.equal(config.model_reasoning_effort, "medium");
    assert.ok(argv.includes('approval_policy="never"'));
    assert.equal(argv.some((arg) => arg.includes("model_reasoning_effort")), false);
    assert.deepEqual(JSON.parse(row.extra_args), extraArgs);
  });

  it("conflicting efforts are refused", { skip: hasTmux ? false : "tmux is not installed" }, async () => {
    const before = db.prepare("SELECT COUNT(*) AS n FROM agents WHERE project_id = (SELECT id FROM projects WHERE path = ?)").get(dirs.projectDir).n;
    await assert.rejects(
      mcp.call("agent_spawn", {
        name: "codex-worker-effort-conflict",
        command: fakeCodexBin,
        effort: "high",
        extra_args: ["--config=model_reasoning_effort=medium"],
      }),
      /effort "high" conflicts with extra_args effort "medium"/,
    );
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM agents WHERE project_id = (SELECT id FROM projects WHERE path = ?)").get(dirs.projectDir).n, before);
  });

  it("refuses an effort with an unconverted model_reasoning_effort override before creating a row or home", { skip: hasTmux ? false : "tmux is not installed" }, async () => {
    const before = db.prepare("SELECT COUNT(*) AS n FROM agents WHERE project_id = (SELECT id FROM projects WHERE path = ?)").get(dirs.projectDir).n;
    const homesPath = join(dirs.dataDir, "codex-homes");
    const beforeHomes = existsSync(homesPath) ? readdirSync(homesPath).sort() : [];
    await assert.rejects(
      mcp.call("agent_spawn", {
        name: "codex-worker-effort-hidden-conflict",
        command: fakeCodexBin,
        effort: "high",
        extra_args: ["--config=model_reasoning_effort=max"],
      }),
      /model_reasoning_effort=max/,
    );
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM agents WHERE project_id = (SELECT id FROM projects WHERE path = ?)").get(dirs.projectDir).n, before);
    assert.deepEqual(existsSync(homesPath) ? readdirSync(homesPath).sort() : [], beforeHomes);
  });

  it("an effort Codex does not take is refused", { skip: hasTmux ? false : "tmux is not installed" }, async () => {
    const before = db.prepare("SELECT COUNT(*) AS n FROM agents WHERE project_id = (SELECT id FROM projects WHERE path = ?)").get(dirs.projectDir).n;
    await assert.rejects(
      mcp.call("agent_spawn", { name: "codex-worker-effort-max", command: fakeCodexBin, effort: "max" }),
      /effort "max" is not supported by codex/,
    );
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM agents WHERE project_id = (SELECT id FROM projects WHERE path = ?)").get(dirs.projectDir).n, before);
  });

  it("an unknown effort override passes through", { skip: hasTmux ? false : "tmux is not installed" }, async () => {
    rmSync(argvFile, { force: true });
    const receipt = await mcp.call("agent_spawn", {
      name: "codex-worker-effort-unknown",
      command: fakeCodexBin,
      extra_args: ["-c", "model_reasoning_effort=max"],
    });
    assert.ok(await until(() => existsSync(argvFile), 5000), "codex snapshots never appeared");
    const argv = readFileSync(argvFile, "utf8").split("\n").filter(Boolean);
    assert.deepEqual(argv.slice(argv.indexOf("-c"), argv.indexOf("-c") + 2), ["-c", "model_reasoning_effort=max"]);
    assert.equal(parseToml(readFileSync(join(receipt.codex_home, "config.toml"), "utf8")).model_reasoning_effort, undefined);
  });

  it("bakes this exact worker's own actor_id into config.toml's HIVE_AGENT_ID, not a placeholder", { skip: hasTmux ? false : "tmux is not installed" }, () => {
    const env = initialEnv;
    const home = env.match(/^CODEX_HOME=(.*)$/m)[1];
    const config = parseToml(readFileSync(join(home, "config.toml"), "utf8"));
    const row = db.prepare("SELECT actor_id FROM agents WHERE id = ?").get(agentId);
    assert.equal(config.mcp_servers.hive.env.HIVE_AGENT_ID, row.actor_id);
  });

  it("writes every identity variable the pane carries into the MCP server env, equal to the pane's own value (todo 1404)", { skip: hasTmux ? false : "tmux is not installed" }, () => {
    const env = readFileSync(envFile, "utf8");
    const paneEnv = Object.fromEntries(
      env.split("\n").filter((l) => l.startsWith("HIVE_") && !l.endsWith("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
    );
    const home = env.match(/^CODEX_HOME=(.*)$/m)[1];
    const serverEnv = parseToml(readFileSync(join(home, "config.toml"), "utf8")).mcp_servers.hive.env;
    for (const key of ["HIVE_AGENT_ID", "HIVE_AGENT_NAME", "HIVE_PROJECT_LOCK", "HIVE_PROJECT_PATH", "HIVE_DATA_DIR"]) {
      assert.ok(paneEnv[key], `setup bug: the spawned pane must carry ${key}`);
      assert.equal(serverEnv[key], paneEnv[key], `${key} must reach the MCP server exactly as the pane has it`);
    }
  });

  it("reads back as attributed to this worker, matching liveAgentRow's alive check", { skip: hasTmux ? false : "tmux is not installed" }, async () => {
    const row = await liveAgentRow(mcp, "codex-worker-1");
    assert.equal(row.agent_id, agentId);
    assert.equal(row.tmux_target, target);
  });
});

// Launches the MCP server the way codex documents doing it for a stdio server: the command and args
// from config.toml, an environment of only codex's small default set plus the config's own env
// table. The pane's environment is deliberately NOT passed, which is the property under test.
const asCodexLaunchesIt = (configPath, cwd) => {
  const { command, args, env } = parseToml(readFileSync(configPath, "utf8")).mcp_servers.hive;
  const client = startMcpClient(command, args, {
    cwd,
    env: { PATH: process.env.PATH, HOME: fakeHome, ...env },
    clientInfo: { name: "codex", version: "0" },
  });
  return {
    async whoami() {
      await client.start();
      return client.call("whoami");
    },
    close: () => client.close(),
  };
};

describe("agent_spawn: a codex worker's own MCP server resolves the spawning project and store (todo 1404)", () => {
  it("scopes a worker whose cwd is outside any project to the spawning project and store, without registering the cwd or opening the default store", { skip: hasTmux ? false : "tmux is not installed" }, async () => {
    const outside = join(dirs.tmp, "outside-any-project");
    mkdirSync(outside, { recursive: true });
    scratchGit(outside, "init", "-q");
    scratchGit(outside, "commit", "-q", "--allow-empty", "-m", "root");
    const projectId = (await mcp.call("whoami")).project.id;

    const receipt = await mcp.call("agent_spawn", { name: "codex-outside-cwd", command: fakeCodexBin, cwd: outside, project_id: projectId });
    const server = asCodexLaunchesIt(join(receipt.codex_home, "config.toml"), outside);
    try {
      const who = await server.whoami();
      assert.equal(who.project.id, projectId);
      assert.equal(who.project.path, dirs.projectDir);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM projects WHERE path = ?").get(outside).n, 0);
      assert.equal(existsSync(join(fakeHome, ".hive")), false, "the server must open HIVE_DATA_DIR's store, not <HOME>/.hive");
    } finally {
      server.close();
      await mcp.call("agent_close", { name: "codex-outside-cwd" });
    }
  });
});

describe("agent_spawn: a failed codex launch does not orphan its CODEX_HOME", () => {
  it("removes the per-worker home when pane creation fails, not just the agents row", { skip: hasTmux ? false : "tmux is not installed" }, async () => {
    // buildCommand (and the ensureCodexHome call inside it) runs before launchAgent's own
    // pane-creation step, so failing deterministically at that step - a fake tmux that fails
    // `new-session` specifically, not a timing race against a real one - reproduces the exact
    // ordering the orphan bug needs: CODEX_HOME already written to disk, then the launch fails.
    const failDirs = scratchDirs();
    scratchGit(failDirs.projectDir, "init", "-q");
    scratchGit(failDirs.projectDir, "commit", "-q", "--allow-empty", "-m", "root");
    // Otherwise the gate refuses this before CODEX_HOME is ever written, and the "no orphan"
    // assertion below would pass for the wrong reason - it needs the real tmux failure to fire.
    writeFileSync(join(failDirs.projectDir, "hive.yml"), "agents: [claude, codex]\n");
    const fakeTmuxDir = fakeFailingTmux({ failOn: "new-session" });

    const failMcp = new McpClient({
      cwd: failDirs.projectDir,
      dataDir: failDirs.dataDir,
      env: { HIVE_SPAWN_READY_MS: "1", HOME: fakeHome, PATH: `${fakeTmuxDir}:${process.env.PATH}` },
    });
    await failMcp.start();
    try {
      await assert.rejects(failMcp.call("agent_spawn", { name: "codex-doomed", command: "codex" }));

      const codexHomes = join(failDirs.dataDir, "codex-homes");
      const leftover = existsSync(codexHomes) ? readdirSync(codexHomes) : [];
      assert.deepEqual(leftover, [], `expected no orphaned CODEX_HOME, found: ${leftover.join(", ")}`);
    } finally {
      await failMcp.close();
      rmSync(fakeTmuxDir, { recursive: true, force: true });
    }
  });
});

describe("agent_spawn: the receipt names which instruction layers (todo 787) were found", () => {
  it("carries codex_instructions and symlinks/appends both layers when global AGENTS.md and a primary-root CLAUDE.local.md exist", { skip: hasTmux ? false : "tmux is not installed" }, async () => {
    const globalAgents = join(fakeHome, ".codex", "AGENTS.md");
    writeFileSync(globalAgents, "GLOBAL SENTINEL");
    const localOverride = join(dirs.projectDir, "CLAUDE.local.md");
    writeFileSync(localOverride, "LOCAL SENTINEL");
    try {
      const receipt = await mcp.call("agent_spawn", { name: "codex-worker-layers", command: fakeCodexBin });
      assert.equal(receipt.codex_instructions, "instructions: global, local");

      const home = receipt.codex_home;
      assert.ok(await until(() => existsSync(join(home, "config.toml")), 5000), "codex config never appeared");
      assert.equal(readFileSync(join(home, "AGENTS.md"), "utf8"), "GLOBAL SENTINEL");
      const config = parseToml(readFileSync(join(home, "config.toml"), "utf8"));
      assert.match(config.developer_instructions, /LOCAL SENTINEL/);
    } finally {
      rmSync(globalAgents, { force: true });
      rmSync(localOverride, { force: true });
    }
  });

  it("declares codex_instructions in agent_spawn's own outputSchema, not just in the runtime receipt", async () => {
    const listed = await mcp.request("tools/list", {});
    const spawnTool = listed.result.tools.find((t) => t.name === "agent_spawn");
    assert.ok(spawnTool.outputSchema, "agent_spawn must declare an outputSchema at all");
    assert.ok(
      "codex_instructions" in spawnTool.outputSchema.properties,
      `codex_instructions is a real receipt field but missing from outputSchema.properties: ${Object.keys(spawnTool.outputSchema.properties)}`,
    );
  });
});

describe("launchAgent: the agents row is queryable before a function commandString ever runs", () => {
  // codexHome reaping (agent_close, the janitor backstop) trusts that a codex-homes/<key>
  // directory never exists without an agents row naming it first, because that ordering is what
  // rules out a sweep racing a spawn that made the directory but has not yet written its row
  // (todo 532's design checkpoint). ensureCodexHome's mkdirSync runs inside buildCommand, which is
  // exactly launchAgent's `commandString` callback - so this pins the general invariant that
  // callback depends on, not codex specifically. If a future edit ever moves the INSERT below the
  // commandString call, this goes red.
  it(
    "a raw SELECT for the row succeeds from inside the commandString callback itself",
    { skip: hasTmux ? false : "tmux is not installed" },
    async () => {
      const { launchAgent, closeAgentRow } = await import("../dist/spawn.js");
      const { addProject } = await import("../dist/context.js");
      const projectDir = join(dirs.tmp, "row-before-home-proj");
      mkdirSync(projectDir, { recursive: true });
      const project = addProject(projectDir, "row-before-home-proj");

      let rowExistedWhenCallbackRan;
      let agentId;
      try {
        ({ agentId } = launchAgent({
          projectId: project.id,
          projectName: project.name,
          projectPath: project.path,
          name: "row-before-home-check",
          kind: "agent",
          commandString: ({ agentId: id }) => {
            rowExistedWhenCallbackRan = db.prepare("SELECT 1 FROM agents WHERE id = ?").get(id) !== undefined;
            return "sleep 30";
          },
          cwd: project.path,
          env: {},
          placement: "window",
          parentActor: "test:row-before-home",
        }));
        assert.equal(
          rowExistedWhenCallbackRan,
          true,
          "the agents row must exist before commandString's callback runs, or a codex-home directory " +
            "that callback creates could exist with no row yet naming it - exactly the race the janitor's " +
            "reap sweep depends on not being possible",
        );
      } finally {
        if (agentId != null) closeAgentRow(agentId);
        cleanup(sessionName());
      }
    },
  );
});
