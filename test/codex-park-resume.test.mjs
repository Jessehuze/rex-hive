import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { parse as parseToml } from "smol-toml";
import { assertScratchStore, DIST, isolateTmux, liveAgentRow, McpClient, runNode, scratchDirs, scratchGit, until } from "./helpers.mjs";

const { hasTmux, cleanup } = isolateTmux("the codex park/resume tests");

const dirs = scratchDirs();
process.env.HIVE_DATA_DIR = dirs.dataDir;
const { db } = await import("../dist/db.js");
await assertScratchStore();
const { sessionName } = await import("../dist/tmux.js");

scratchGit(dirs.projectDir, "init", "-q");
scratchGit(dirs.projectDir, "commit", "-q", "--allow-empty", "-m", "root");

writeFileSync(join(dirs.projectDir, "hive.yml"), "agents: [claude, codex]\n");

// Same fake-HOME trick as test/codex-spawn.test.mjs: ensureCodexHome's auth.json lookup goes
// through homedir(), so this is the only way to feed it a fake credential at the process boundary.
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
const HOOK = join(DIST, "hook.js");
// Same binary serves both the initial spawn and every resume - only the argv differs - so each
// call site below clears these two files first and waits for them to reappear.
writeFileSync(
  fakeCodexBin,
  `#!/bin/sh\nresume=0\nfor arg in "$@"; do [ "$arg" = "resume" ] && resume=1; done\nif [ "$resume" = 0 ]; then\n  session_id="fake-$HIVE_AGENT_NAME-session"\n  printf '{"hook_event_name":"UserPromptSubmit","session_id":"%s","transcript_path":"%s/sessions/rollout-%s.jsonl"}\\n' "$session_id" "$CODEX_HOME" "$session_id" | ${JSON.stringify(process.execPath)} ${JSON.stringify(HOOK)} prompt\nfi\nprintf '%s\\n' "$@" > ${JSON.stringify(argvTemp)}\nenv > ${JSON.stringify(envTemp)}\nmv ${JSON.stringify(argvTemp)} ${JSON.stringify(argvFile)}\nmv ${JSON.stringify(envTemp)} ${JSON.stringify(envFile)}\nsleep 30\n`,
);
chmodSync(fakeCodexBin, 0o755);

let mcp;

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

const clearArgvEnv = () => {
  rmSync(argvFile, { force: true });
  rmSync(envFile, { force: true });
};

const spawnCodex = async (name, options = {}) => {
  clearArgvEnv();
  const receipt = await mcp.call("agent_spawn", { name, command: fakeCodexBin, ...options });
  assert.ok(await until(() => existsSync(argvFile) && existsSync(envFile), 5000), "codex snapshots never appeared");
  assert.ok(await until(() => db.prepare("SELECT session_id FROM agents WHERE id = ?").get(receipt.agent_id)?.session_id === `fake-${name}-session`, 5000), "owned prompt hook did not bind its session");
  await liveAgentRow(mcp, name);
  return receipt;
};

async function sendHook(actorId, event, payload) {
  const result = await runNode(HOOK, [event], {
    dataDir: dirs.dataDir,
    env: { HIVE_AGENT_ID: actorId },
    stdin: JSON.stringify(payload),
  });
  assert.equal(result.code, 0, `hook must exit 0 for ${event}`);
}

describe(
  "agent_park / agent_resume for a codex worker (todo 563)",
  { skip: hasTmux ? false : "tmux is not installed" },
  () => {
    it("parks a codex worker and its CODEX_HOME survives, unlike an ordinary agent_close", async () => {
      const receipt = await spawnCodex("codex-park-keep");
      assert.ok(receipt.codex_home, "setup bug: a codex worker must get a real per-worker home");
      assert.ok(existsSync(receipt.codex_home));

      const parkReceipt = await mcp.call("agent_park", { agent_id: receipt.agent_id });
      assert.equal(parkReceipt.parked, true);

      assert.ok(
        existsSync(receipt.codex_home),
        "a parked codex worker's home must survive - only agent_close reaps it (src/scheduler.ts's parked_at = '' exclusion)",
      );
      const row = db.prepare("SELECT codex_home FROM agents WHERE id = ?").get(receipt.agent_id);
      assert.notEqual(row.codex_home, "", "the column must still name the surviving home");
    });

    it("resumes a parked codex worker with `codex resume <id>`, against its ORIGINAL CODEX_HOME, not a fresh one", async () => {
      const receipt = await spawnCodex("codex-resume-shape");
      await mcp.call("agent_park", { agent_id: receipt.agent_id });

      clearArgvEnv();
      const resumeReceipt = await mcp.call("agent_resume", { agent_id: receipt.agent_id });
      assert.equal(resumeReceipt.resumed_session_id, "fake-codex-resume-shape-session");
      assert.ok(await until(() => existsSync(argvFile) && existsSync(envFile), 5000), "codex snapshots never appeared");

      const argv = readFileSync(argvFile, "utf8").split("\n").filter(Boolean);
      assert.ok(argv.includes("resume"), `must use the subcommand form, not a flag: ${argv.join(" ")}`);
      assert.ok(
        argv.includes("fake-codex-resume-shape-session"),
        `must resume the recorded session id: ${argv.join(" ")}`,
      );
      assert.equal(argv.includes("--session-id"), false, "codex takes no --session-id flag (verified live, v0.149.0)");
      assert.equal(argv.includes("--settings"), false, "codex must not get claude's --settings hooks flag");
      assert.ok(argv.includes("--dangerously-bypass-hook-trust"), "must carry the same launch flags as spawn");
      assert.equal(argv.includes("--add-dir"), false);

      const env = readFileSync(envFile, "utf8");
      const match = env.match(/^CODEX_HOME=(.*)$/m);
      assert.ok(match, "CODEX_HOME must be set on resume too");
      assert.equal(match[1], receipt.codex_home, "resume must reuse the ORIGINAL home, not mint a new one");

      await mcp.call("agent_close", { agent_id: receipt.agent_id });
    });

    it("resume preserves an existing effort line with its inline comment byte for byte", async () => {
      const name = "codex-resume-owned-hook";
      const receipt = await spawnCodex(name, { model: "gpt-5-codex", extra_args: ["-c", "model_reasoning_effort=low"] });
      const configPath = join(receipt.codex_home, "config.toml");
      const changedConfig = readFileSync(configPath, "utf8").replace('model_reasoning_effort = "low"', 'model_reasoning_effort = "high" # keep this note');
      writeFileSync(configPath, changedConfig);
      const ownedSession = `fake-${name}-session`;
      const initial = db.prepare("SELECT * FROM agents WHERE id = ?").get(receipt.agent_id);
      assert.equal(initial.session_id, ownedSession);
      assert.equal(initial.transcript_path, join(receipt.codex_home, "sessions", `rollout-${ownedSession}.jsonl`));
      assert.deepEqual(
        db.prepare("SELECT event, state FROM agent_state_log WHERE actor_id = ? ORDER BY id").all(initial.actor_id),
        [{ event: "prompt", state: "working" }],
      );

      await mcp.call("agent_park", { agent_id: receipt.agent_id });
      clearArgvEnv();
      const resumed = await mcp.call("agent_resume", { agent_id: receipt.agent_id });
      assert.equal(resumed.resumed_session_id, ownedSession);
      assert.ok(await until(() => existsSync(argvFile) && existsSync(envFile), 5000), "resume snapshots never appeared");
      const argv = readFileSync(argvFile, "utf8").split("\n").filter(Boolean);
      assert.ok(argv.includes("resume"));
      assert.ok(argv.includes(ownedSession), "agent_resume must consume the hook-bound session id");
      assert.equal(argv[argv.indexOf("--model") + 1], "gpt-5-codex");
      assert.equal(argv.includes("model_reasoning_effort=low"), false);
      assert.equal(readFileSync(configPath, "utf8"), changedConfig);
      const env = readFileSync(envFile, "utf8");
      assert.equal(env.match(/^CODEX_HOME=(.*)$/m)?.[1], receipt.codex_home);
      const paneEnv = Object.fromEntries(env.split("\n").filter((line) => line.startsWith("HIVE_") && !line.endsWith("="))
        .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
      const configEnv = parseToml(readFileSync(join(receipt.codex_home, "config.toml"), "utf8")).mcp_servers.hive.env;
      for (const key of ["HIVE_AGENT_ID", "HIVE_AGENT_NAME", "HIVE_PROJECT_LOCK", "HIVE_PROJECT_PATH", "HIVE_DATA_DIR"]) {
        assert.equal(configEnv[key], paneEnv[key]);
      }

      const afterResume = db.prepare("SELECT agent_state, session_id, transcript_path, resumed_at, state_changed_at, codex_home FROM agents WHERE id = ?")
        .get(receipt.agent_id);
      const lastSeen = db.prepare("SELECT last_seen_at FROM actors WHERE id = ?").get(initial.actor_id);
      const foreignPath = join(dirs.tmp, "foreign-home", "sessions", "rollout-foreign.jsonl");
      mkdirSync(join(dirs.tmp, "foreign-home", "sessions"), { recursive: true });
      writeFileSync(foreignPath, "{}\n");
      await sendHook(initial.actor_id, "prompt", { hook_event_name: "UserPromptSubmit", session_id: "foreign-session", transcript_path: foreignPath });
      await sendHook(initial.actor_id, "stop", { hook_event_name: "Stop", session_id: ownedSession, transcript_path: foreignPath });
      assert.deepEqual(db.prepare("SELECT agent_state, session_id, transcript_path, resumed_at, state_changed_at, codex_home FROM agents WHERE id = ?")
        .get(receipt.agent_id), afterResume);
      assert.deepEqual(db.prepare("SELECT last_seen_at FROM actors WHERE id = ?").get(initial.actor_id), lastSeen);
      assert.deepEqual(
        db.prepare("SELECT event, state FROM agent_state_log WHERE actor_id = ? ORDER BY id").all(initial.actor_id),
        [{ event: "prompt", state: "working" }],
      );

      const ownedPath = join(receipt.codex_home, "sessions", `rollout-${ownedSession}.jsonl`);
      await sendHook(initial.actor_id, "prompt", { hook_event_name: "UserPromptSubmit", session_id: ownedSession, transcript_path: ownedPath });
      assert.equal(db.prepare("SELECT resumed_at FROM agents WHERE id = ?").get(receipt.agent_id).resumed_at, "");
      assert.equal(db.prepare("SELECT agent_state FROM agents WHERE id = ?").get(receipt.agent_id).agent_state, "working");
      await sendHook(initial.actor_id, "stop", { hook_event_name: "Stop", session_id: ownedSession, transcript_path: ownedPath });
      assert.equal(db.prepare("SELECT agent_state FROM agents WHERE id = ?").get(receipt.agent_id).agent_state, "idle");
      assert.deepEqual(
        db.prepare("SELECT event, state FROM agent_state_log WHERE actor_id = ? ORDER BY id").all(initial.actor_id),
        [{ event: "prompt", state: "working" }, { event: "prompt", state: "working" }, { event: "stop", state: "idle" }],
      );
      await mcp.call("agent_close", { agent_id: receipt.agent_id });
    });

    it("resume rewrites a pre-existing home's MCP server env to match the resumed pane's own HIVE_* values (todo 1404)", async () => {
      const receipt = await spawnCodex("codex-resume-env");
      const configPath = join(receipt.codex_home, "config.toml");
      const legacy = readFileSync(configPath, "utf8").replace(/\[mcp_servers\.hive\.env\]\n(?:.*\n)*?\n/, "");
      assert.ok(!legacy.includes("mcp_servers.hive.env"), "fixture must start from a home with no env table");
      writeFileSync(configPath, legacy);
      await mcp.call("agent_park", { agent_id: receipt.agent_id });

      clearArgvEnv();
      await mcp.call("agent_resume", { agent_id: receipt.agent_id });
      assert.ok(await until(() => existsSync(argvFile) && existsSync(envFile), 5000), "codex snapshots never appeared");

      const paneEnv = Object.fromEntries(
        readFileSync(envFile, "utf8").split("\n").filter((l) => l.startsWith("HIVE_") && !l.endsWith("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
      );
      const serverEnv = parseToml(readFileSync(configPath, "utf8")).mcp_servers.hive.env;
      for (const key of ["HIVE_AGENT_ID", "HIVE_AGENT_NAME", "HIVE_PROJECT_LOCK", "HIVE_PROJECT_PATH", "HIVE_DATA_DIR"]) {
        assert.ok(paneEnv[key], `setup bug: the resumed pane must carry ${key}`);
        assert.equal(serverEnv[key], paneEnv[key], `${key} must reach the MCP server exactly as the pane has it`);
      }

      await mcp.call("agent_close", { agent_id: receipt.agent_id });
    });

    it("resume moves a recorded -c effort into the config", async () => {
      clearArgvEnv();
      const receipt = await mcp.call("agent_spawn", {
        name: "codex-resume-model",
        command: fakeCodexBin,
        model: "gpt-5-codex",
        extra_args: ["-c", "model_reasoning_effort=low", "--resume", "stale-session"],
      });
      const configPath = join(receipt.codex_home, "config.toml");
      writeFileSync(configPath, readFileSync(configPath, "utf8").replace(/^model_reasoning_effort = "low"\n/m, ""));
      assert.ok(await until(() => existsSync(argvFile) && existsSync(envFile), 5000), "codex snapshots never appeared");
      assert.ok(await until(() => db.prepare("SELECT session_id FROM agents WHERE id = ?").get(receipt.agent_id)?.session_id === "fake-codex-resume-model-session", 5000), "owned prompt hook did not bind its session");
      await liveAgentRow(mcp, "codex-resume-model");
      await mcp.call("agent_park", { agent_id: receipt.agent_id });

      clearArgvEnv();
      await mcp.call("agent_resume", { agent_id: receipt.agent_id });
      assert.ok(await until(() => existsSync(argvFile) && existsSync(envFile), 5000), "codex snapshots never appeared");

      const argv = readFileSync(argvFile, "utf8").split("\n").filter(Boolean);
      const modelIndex = argv.indexOf("--model");
      const resumeIndex = argv.indexOf("resume");
      assert.notEqual(modelIndex, -1, `dropped the worker's pinned model on resume: ${argv.join(" ")}`);
      assert.equal(argv[modelIndex + 1], "gpt-5-codex");
      assert.ok(
        modelIndex < resumeIndex,
        `--model must sit at the root, before the resume subcommand: ${argv.join(" ")}`,
      );
      assert.equal(argv.includes("model_reasoning_effort=low"), false);
      assert.equal(readFileSync(configPath, "utf8").startsWith('model_reasoning_effort = "low"\n'), true);
      assert.equal(argv.includes("stale-session"), false, "resume must not retain the old session id");
    });

    it("refuses to resume a codex worker whose CODEX_HOME was already reaped by agent_close", async () => {
      const receipt = await spawnCodex("codex-resume-reaped");
      await mcp.call("agent_close", { agent_id: receipt.agent_id });
      assert.ok(!existsSync(receipt.codex_home), "setup bug: agent_close must reap the home");

      await assert.rejects(mcp.call("agent_resume", { agent_id: receipt.agent_id }), /no recorded CODEX_HOME/);
    });

    it("refuses to park a codex worker with no recorded session id, same guard claude already gets", async () => {
      const projectId = (await mcp.call("whoami")).project.id;
      const id = db
        .prepare(
          `INSERT INTO agents (project_id, actor_id, name, tmux_target, command, cwd, status, kind, session_id, codex_home)
           VALUES (?, 'agent:codex-park-legacy', 'codex-park-legacy', '', 'codex', ?, 'running', 'agent', '', '')
           RETURNING id`,
        )
        .get(projectId, dirs.projectDir).id;

      await assert.rejects(mcp.call("agent_park", { agent_id: id }), /no recorded session id/);

      db.prepare("DELETE FROM agents WHERE id = ?").run(id);
    });
  },
);
