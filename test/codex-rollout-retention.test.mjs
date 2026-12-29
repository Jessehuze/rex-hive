import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  existsSync,
  lstatSync,
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { parse as parseToml } from "smol-toml";
import { assertScratchStore, isolateTmux, McpClient } from "./helpers.mjs";

const { cleanup } = isolateTmux("the codex rollout retention tests");
const scratch = mkdtempSync(join(tmpdir(), "hive-codex-rollout-retention-"));
const projectRoot = realpathSync(scratch);
process.env.HIVE_DATA_DIR = join(scratch, "data");
const authSource = join(scratch, "auth.json");
writeFileSync(authSource, "{}\n");
const originalKeepDays = process.env.HIVE_CODEX_ROLLOUT_KEEP_DAYS;
delete process.env.HIVE_CODEX_ROLLOUT_KEEP_DAYS;
await assertScratchStore();
after(() => {
  if (originalKeepDays === undefined) delete process.env.HIVE_CODEX_ROLLOUT_KEEP_DAYS;
  else process.env.HIVE_CODEX_ROLLOUT_KEEP_DAYS = originalKeepDays;
  rmSync(scratch, { recursive: true, force: true });
  cleanup();
});

const { db, migrate } = await import("../dist/db.js");
const { janitor } = await import("../dist/scheduler.js");
const { codexHomeDir, codexRolloutsDir, codexRolloutKeepDays, ensureCodexHome, reapExpiredCodexRollouts } = await import(
  "../dist/codexHome.js"
);
const { resolveCodexRolloutRetention } = await import("../dist/globalConfig.js");
migrate();

const projectId = db.prepare("INSERT INTO projects (name, path) VALUES (?, ?) RETURNING id")
  .get("codex-rollout-retention", projectRoot).id;
const SWEEP_MS = Math.floor(Date.now() / 1000) * 1000 + 2 * 86400 * 1000;
let nextSweepMs = SWEEP_MS;
const nextSweep = () => (nextSweepMs += 60 * 60 * 1000 + 1);
let nextKey = 0;

function seedKey(label) {
  return `${label}-${nextKey++}`;
}

function seedAgent(
  key,
  { status = "running", parkedAt = "", recoveryState = "", codexHome = key, command = "codex", kind = "agent" } = {},
) {
  return db.prepare(
    `INSERT INTO agents (project_id, actor_id, name, command, cwd, kind, status, codex_home, parked_at, recovery_state)
     VALUES (?, ?, ?, ?, '/tmp', ?, ?, ?, ?, ?)`
  ).run(projectId, `actor:${key}`, key, command, kind, status, codexHome, parkedAt, recoveryState).lastInsertRowid;
}

function makeTree(key, { rootMtime = SWEEP_MS - 31 * 86400 * 1000, fileMtime = rootMtime } = {}) {
  const root = codexRolloutsDir(key);
  const child = join(root, "2026", "12", "rollout.jsonl");
  mkdirSync(join(root, "2026", "12"), { recursive: true });
  writeFileSync(child, "{}\n");
  setMtime(root, rootMtime);
  setMtime(join(root, "2026"), rootMtime);
  setMtime(join(root, "2026", "12"), rootMtime);
  setMtime(child, fileMtime);
  return { root, child };
}

function setMtime(path, timeMs) {
  utimesSync(path, timeMs / 1000, timeMs / 1000);
}

describe("codex rollout retention", () => {
  it("one janitor tick reaps the expected data-dir files and rollout while keeping sentinels", () => {
    const now = Date.now();
    const closedId = seedAgent(seedKey("closed-worker"), { status: "closed", codexHome: "", command: "claude" });
    const runningId = seedAgent(seedKey("running-worker"), { codexHome: "", command: "claude" });
    const closedHooks = join(process.env.HIVE_DATA_DIR, `worker-${closedId}-hooks.json`);
    const runningHooks = join(process.env.HIVE_DATA_DIR, `worker-${runningId}-hooks.json`);
    writeFileSync(closedHooks, "closed hooks");
    writeFileSync(runningHooks, "running hooks");
    setMtime(closedHooks, now - 20 * 60 * 1000);
    setMtime(runningHooks, now - 20 * 60 * 1000);

    const completedLead = seedAgent(seedKey("completed-lead"), { command: "claude", kind: "lead", codexHome: "" });
    const failedLead = seedAgent(seedKey("failed-lead"), { command: "claude", kind: "lead", codexHome: "" });
    const handoff = (leadId, state) => db.prepare(
      `INSERT INTO lead_handoffs (project_id, lead_agent_id, pane_target, predecessor_pane_pid,
         predecessor_session_id, reason, state)
       VALUES (?, ?, '', 'pid', 'session', 'stop', ?) RETURNING id`
    ).get(projectId, leadId, state).id;
    const completedLog = join(process.env.HIVE_DATA_DIR, `lead-handoff-${handoff(completedLead, "completed")}.log`);
    const failedLog = join(process.env.HIVE_DATA_DIR, `lead-handoff-${handoff(failedLead, "failed")}.log`);
    writeFileSync(completedLog, "completed");
    writeFileSync(failedLog, "failed");

    const protectedKey = seedKey("protected-lead-home");
    mkdirSync(codexHomeDir(protectedKey), { recursive: true });
    const protectedArchive = makeTree(protectedKey, { rootMtime: now - 31 * 86400 * 1000 });
    const recent = makeTree(seedKey("29-day"), {
      rootMtime: now - 29 * 86400 * 1000,
      fileMtime: now - 29 * 86400 * 1000,
    });
    const expired = makeTree(seedKey("31-day"), {
      rootMtime: now - 31 * 86400 * 1000,
      fileMtime: now - 31 * 86400 * 1000,
    });

    const sentinels = [
      join(process.env.HIVE_DATA_DIR, `lead-${projectId}-hooks.json`),
      join(process.env.HIVE_DATA_DIR, "context-windows", "actor.json"),
      join(process.env.HIVE_DATA_DIR, "context-checkpoints", "actor.fired"),
      join(process.env.HIVE_DATA_DIR, "briefs", "agent-1.md"),
    ];
    for (const path of sentinels) {
      mkdirSync(join(path, ".."), { recursive: true });
      writeFileSync(path, "keep");
    }

    assert.doesNotThrow(() => janitor(null));

    assert.equal(existsSync(closedHooks), false);
    assert.equal(existsSync(runningHooks), true);
    assert.equal(existsSync(completedLog), false);
    assert.equal(existsSync(failedLog), true);
    assert.equal(existsSync(protectedArchive.root), true);
    assert.equal(existsSync(recent.root), true);
    assert.equal(existsSync(expired.root), false);
    for (const path of sentinels) assert.equal(existsSync(path), true);
  });

  it("rollout retention removes 31 day archives and keeps 29 day archives and the exact boundary", () => {
    const expired = makeTree(seedKey("expired"));
    const nestedRecent = makeTree(seedKey("nested-recent"), { fileMtime: SWEEP_MS - 29 * 86400 * 1000 });
    const rootRecent = makeTree(seedKey("root-recent"), {
      rootMtime: SWEEP_MS - 29 * 86400 * 1000,
      fileMtime: SWEEP_MS - 31 * 86400 * 1000,
    });
    const boundary = makeTree(seedKey("boundary"), { fileMtime: SWEEP_MS - 30 * 86400 * 1000 });

    reapExpiredCodexRollouts(SWEEP_MS);

    assert.equal(existsSync(expired.root), false);
    assert.equal(existsSync(nestedRecent.root), true);
    assert.equal(existsSync(rootRecent.root), true);
    assert.equal(existsSync(boundary.root), true);
  });

  it("rollout retention protects homes workers leads partial moves and symlinks", () => {
    const worker = seedKey("worker");
    const parked = seedKey("parked");
    const recovery = seedKey("recovery");
    const partial = seedKey("partial");
    const lead = seedKey("lead");
    const linked = seedKey("root-link");
    const descendant = seedKey("descendant-link");
    seedAgent(worker);
    seedAgent(parked, { status: "closed", parkedAt: "2026-12-01 00:00:00" });
    seedAgent(recovery, { status: "closed", recoveryState: "pending" });
    mkdirSync(codexHomeDir(partial), { recursive: true });
    mkdirSync(codexHomeDir(lead), { recursive: true });
    const trees = [worker, parked, recovery, partial, lead, descendant].map((key) => makeTree(key));
    const target = join(scratch, "outside.jsonl");
    writeFileSync(target, "outside\n");
    symlinkSync(target, join(codexRolloutsDir(descendant), "link"));
    const linkedTarget = join(scratch, "outside-tree");
    mkdirSync(linkedTarget);
    writeFileSync(join(linkedTarget, "rollout.jsonl"), "outside tree\n");
    symlinkSync(linkedTarget, codexRolloutsDir(linked));

    reapExpiredCodexRollouts(nextSweep());

    for (const tree of trees) assert.equal(existsSync(tree.root), true);
    assert.equal(lstatSync(codexRolloutsDir(linked)).isSymbolicLink(), true);
    assert.equal(existsSync(target), true);
    assert.equal(existsSync(linkedTarget), true);
  });

  it("keeps the rollout root itself when it is a symlink", () => {
    const root = join(process.env.HIVE_DATA_DIR, "codex-rollouts");
    const backup = join(scratch, "codex-rollouts-original");
    const target = join(scratch, "rollouts-root-target");
    mkdirSync(target);
    const sentinel = join(target, "sentinel");
    writeFileSync(sentinel, "keep");
    renameSync(root, backup);
    symlinkSync(target, root);
    try {
      reapExpiredCodexRollouts(nextSweep());
      assert.equal(existsSync(sentinel), true);
    } finally {
      unlinkSync(root);
      renameSync(backup, root);
    }
  });

  it("expired closed rollout keeps its path and existing status and resume behavior", async () => {
    const formerLead = makeTree(seedKey("former-lead"));
    const key = seedKey("closed-transcript");
    const archive = makeTree(key);
    const agentId = db.prepare(
      `INSERT INTO agents (project_id, actor_id, name, command, cwd, kind, status, codex_home, session_id, transcript_path)
       VALUES (?, ?, 'closed codex', 'codex', ?, 'agent', 'closed', '', 'session', ?) RETURNING id`
    ).get(projectId, `actor:${key}`, projectRoot, archive.child).id;

    reapExpiredCodexRollouts(nextSweep());

    assert.equal(existsSync(formerLead.root), false);
    assert.equal(existsSync(archive.root), false);
    assert.equal(db.prepare("SELECT transcript_path FROM agents WHERE id = ?").get(agentId).transcript_path, archive.child);
    const { readContextFill } = await import("../dist/transcript.js");
    const row = db.prepare("SELECT * FROM agents WHERE id = ?").get(agentId);
    assert.equal(readContextFill("codex", row), null);
    const mcp = new McpClient({ cwd: projectRoot, dataDir: process.env.HIVE_DATA_DIR });
    await mcp.start();
    try {
      assert.equal((await mcp.call("agent_status", { agent_id: agentId })).context_fill, null);
      await assert.rejects(mcp.call("agent_resume", { agent_id: agentId }), /Its Codex home was released after close/);
    } finally {
      await mcp.close();
    }
    const { validateResumeWorker } = await import("../dist/agentResume.js");
    const project = db.prepare("SELECT * FROM projects WHERE id = ?").get(projectId);
    assert.match(validateResumeWorker(project, row, {}).blocker, /Its Codex home was released after close/);
  });

  it("rollout sweep tolerates missing entries and isolates an unreadable candidate", async () => {
    const old = Date.now() - 31 * 86400 * 1000;
    const unreadable = makeTree(seedKey("unreadable"), { rootMtime: old, fileMtime: old });
    const eligible = makeTree(seedKey("eligible-after-unreadable"), { rootMtime: old, fileMtime: old });
    chmodSync(unreadable.root, 0);
    try {
      const url = JSON.stringify(new URL("../dist/codexHome.js", import.meta.url).href);
      const dbUrl = JSON.stringify(new URL("../dist/db.js", import.meta.url).href);
      const rootPath = JSON.stringify(join(process.env.HIVE_DATA_DIR, "codex-rollouts"));
      const goPath = JSON.stringify(join(process.env.HIVE_DATA_DIR, "sweep-go"));
      const script = `
        import fs from "node:fs";
        import { syncBuiltinESMExports } from "node:module";
        const readdir = fs.readdirSync;
        fs.readdirSync = (path, ...args) => {
          const entries = readdir(path, ...args);
          if (path === ${rootPath}) {
            process.stdout.write("listed\\n");
            const wait = new Int32Array(new SharedArrayBuffer(4));
            while (!fs.existsSync(${goPath})) Atomics.wait(wait, 0, 0, 5);
          }
          return entries;
        };
        syncBuiltinESMExports();
        const { reapExpiredCodexRollouts } = await import(${url});
        const { db } = await import(${dbUrl});
        process.stdin.once("data", () => {
          try {
            reapExpiredCodexRollouts();
            db.close();
          } catch (error) {
            console.error(error);
            process.exitCode = 1;
          }
        });
      `;
      const workers = Array.from({ length: 2 }, () => {
        const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
          cwd: new URL("..", import.meta.url),
          env: process.env,
          stdio: ["pipe", "pipe", "pipe"],
        });
        let output = "";
        let errors = "";
        const listed = new Promise((resolve, reject) => {
          child.stdout.on("data", (chunk) => {
            output += chunk.toString();
            if (output.includes("listed\n")) resolve();
          });
          child.stderr.on("data", (chunk) => { errors += chunk.toString(); });
          child.on("error", reject);
          child.on("exit", (code) => {
            if (code !== 0 || !output.includes("listed\n")) reject(new Error(`sweeper exited ${code} before listing its archive: ${errors}`));
          });
        });
        const exited = new Promise((resolve, reject) => {
          child.on("error", reject);
          child.on("exit", (code) => code === 0 ? resolve() : reject(new Error(`sweeper exited ${code}: ${errors}`)));
        });
        return { child, listed, exited };
      });
      for (const worker of workers) worker.child.stdin.end("go");
      await Promise.all(workers.map((worker) => worker.listed));
      writeFileSync(join(process.env.HIVE_DATA_DIR, "sweep-go"), "go");
      await Promise.all(workers.map((worker) => worker.exited));
    } finally {
      chmodSync(unreadable.root, 0o700);
    }
    assert.equal(existsSync(unreadable.root), true);
    assert.equal(existsSync(eligible.root), false);
  });

  it("rollout keep days defaults to 30 and reads strict overrides at call time", () => {
    const original = process.env.HIVE_CODEX_ROLLOUT_KEEP_DAYS;
    try {
      for (const value of [undefined, "-1", "1.5", " 1", "1 ", "bad", "9007199254740992"]) {
        if (value === undefined) delete process.env.HIVE_CODEX_ROLLOUT_KEEP_DAYS;
        else process.env.HIVE_CODEX_ROLLOUT_KEEP_DAYS = value;
        assert.equal(codexRolloutKeepDays(), 30, `invalid value ${String(value)} must use 30`);
      }
      process.env.HIVE_CODEX_ROLLOUT_KEEP_DAYS = "0";
      assert.equal(codexRolloutKeepDays(), 0);
      process.env.HIVE_CODEX_ROLLOUT_KEEP_DAYS = "7";
      assert.equal(codexRolloutKeepDays(), 7);
      const forever = makeTree(seedKey("forever"));
      process.env.HIVE_CODEX_ROLLOUT_KEEP_DAYS = "0";
      reapExpiredCodexRollouts(nextSweep());
      assert.equal(existsSync(forever.root), true);
      process.env.HIVE_CODEX_ROLLOUT_KEEP_DAYS = "1";
      reapExpiredCodexRollouts(nextSweep());
      assert.equal(existsSync(forever.root), false);
    } finally {
      if (original === undefined) delete process.env.HIVE_CODEX_ROLLOUT_KEEP_DAYS;
      else process.env.HIVE_CODEX_ROLLOUT_KEEP_DAYS = original;
    }
  });

  it("the global key wins over the variable", () => {
    const config = join(process.env.HIVE_DATA_DIR, "hive.yml");
    const original = process.env.HIVE_CODEX_ROLLOUT_KEEP_DAYS;
    try {
      process.env.HIVE_CODEX_ROLLOUT_KEEP_DAYS = "3";
      writeFileSync(config, "codex_rollout_keep_days: 90\n");
      assert.equal(codexRolloutKeepDays(), 90);
      writeFileSync(config, "codex_rollout_keep_days: 0\n");
      assert.equal(codexRolloutKeepDays(), 0);
      writeFileSync(config, "codex_rollout_keep_days: null\n");
      assert.equal(codexRolloutKeepDays(), 3);
      assert.deepEqual(resolveCodexRolloutRetention(), {
        days: 3,
        source: "env",
        warnings: [
          `${config}: Codex workers' servers do not see HIVE_CODEX_ROLLOUT_KEEP_DAYS; set codex_rollout_keep_days here.`,
        ],
      });

      for (const value of ["-1", "1.5", "90 days", "[90]", "9007199254740992"]) {
        writeFileSync(config, `codex_rollout_keep_days: ${value}\n`);
        assert.equal(codexRolloutKeepDays(), 0, `invalid key ${value} must disable deletion`);
        assert.match(resolveCodexRolloutRetention().warnings[0] ?? "", /nothing is deleted until it is fixed/i);
      }
      writeFileSync(config, "codex_rollout_keep_days: [\n");
      assert.equal(codexRolloutKeepDays(), 0, "invalid YAML must disable deletion");
      assert.match(resolveCodexRolloutRetention().warnings[0] ?? "", /nothing is deleted until/i);
      writeFileSync(config, "codex_rollout_keep_days: 90\n");
      unlinkSync(config);
      assert.equal(codexRolloutKeepDays(), 3);
    } finally {
      if (original === undefined) delete process.env.HIVE_CODEX_ROLLOUT_KEEP_DAYS;
      else process.env.HIVE_CODEX_ROLLOUT_KEEP_DAYS = original;
    }
  });

  it("a zero key keeps every archive", () => {
    const config = join(process.env.HIVE_DATA_DIR, "hive.yml");
    const archive = makeTree(seedKey("global-zero"), {
      rootMtime: SWEEP_MS - 45 * 86400 * 1000,
      fileMtime: SWEEP_MS - 45 * 86400 * 1000,
    });
    writeFileSync(config, "codex_rollout_keep_days: 0\n");
    reapExpiredCodexRollouts(nextSweep());
    assert.equal(existsSync(archive.root), true);
  });

  it("a null key falls back to the variable", () => {
    const config = join(process.env.HIVE_DATA_DIR, "hive.yml");
    const original = process.env.HIVE_CODEX_ROLLOUT_KEEP_DAYS;
    try {
      writeFileSync(config, "codex_rollout_keep_days: null\n");
      process.env.HIVE_CODEX_ROLLOUT_KEEP_DAYS = "3";
      assert.equal(codexRolloutKeepDays(), 3);
    } finally {
      if (original === undefined) delete process.env.HIVE_CODEX_ROLLOUT_KEEP_DAYS;
      else process.env.HIVE_CODEX_ROLLOUT_KEEP_DAYS = original;
    }
  });

  it("an invalid key deletes nothing", () => {
    const config = join(process.env.HIVE_DATA_DIR, "hive.yml");
    const archive = makeTree(seedKey("invalid-config"), {
      rootMtime: SWEEP_MS - 45 * 86400 * 1000,
      fileMtime: SWEEP_MS - 45 * 86400 * 1000,
    });
    for (const value of ["-1", "1.5", '"90 days"', "[90]"]) {
      writeFileSync(config, `codex_rollout_keep_days: ${value}\n`);
      assert.doesNotThrow(() => reapExpiredCodexRollouts(nextSweep()));
      assert.equal(existsSync(archive.root), true, `invalid key ${value} must not delete the archive`);
    }
  });

  it("an unreadable config deletes nothing", () => {
    const config = join(process.env.HIVE_DATA_DIR, "hive.yml");
    const archive = makeTree(seedKey("unreadable-config"), {
      rootMtime: SWEEP_MS - 45 * 86400 * 1000,
      fileMtime: SWEEP_MS - 45 * 86400 * 1000,
    });
    writeFileSync(config, "codex_rollout_keep_days: 90\n");
    const backup = join(scratch, "hive-yml-backup");
    renameSync(config, backup);
    mkdirSync(config);
    try {
      assert.doesNotThrow(() => reapExpiredCodexRollouts(nextSweep()));
      assert.equal(existsSync(archive.root), true);
    } finally {
      rmSync(config, { recursive: true, force: true });
      renameSync(backup, config);
    }
  });

  it("a sweep reads the key again each time", () => {
    const config = join(process.env.HIVE_DATA_DIR, "hive.yml");
    const archive = makeTree(seedKey("live-global-key"), {
      rootMtime: SWEEP_MS - 45 * 86400 * 1000,
      fileMtime: SWEEP_MS - 45 * 86400 * 1000,
    });
    writeFileSync(config, "codex_rollout_keep_days: 90\n");
    reapExpiredCodexRollouts(nextSweep());
    assert.equal(existsSync(archive.root), true);
    writeFileSync(config, "codex_rollout_keep_days: 30\n");
    reapExpiredCodexRollouts(nextSweep());
    assert.equal(existsSync(archive.root), false);
  });

  it("a codex worker's server honours the key", async () => {
    const runServer = async (key, keepDays) => {
      const dataDir = join(scratch, `server-${key}`);
      mkdirSync(dataDir, { recursive: true });
      writeFileSync(join(dataDir, "hive.yml"), keepDays === undefined ? "dashboard: false\n" : `codex_rollout_keep_days: ${keepDays}\n`);
      const makeArchive = (archiveKey, ageDays) => {
        const archive = join(dataDir, "codex-rollouts", archiveKey, "2026", "12", "rollout.jsonl");
        mkdirSync(join(archive, ".."), { recursive: true });
        writeFileSync(archive, "{}\n");
        const old = Date.now() - ageDays * 86400 * 1000;
        setMtime(archive, old);
        setMtime(join(archive, ".."), old);
        setMtime(join(archive, "../.."), old);
        setMtime(join(archive, "../../.."), old);
        return join(dataDir, "codex-rollouts", archiveKey);
      };
      const archive45day = makeArchive(`${key}-45-day`, 45);
      const archive120day = makeArchive(`${key}-120-day`, 120);
      const homeKey = `generated-${key}`;
      ensureCodexHome({
        key: homeKey,
        actorId: `actor:${key}`,
        serverEnv: { HIVE_DATA_DIR: dataDir, HIVE_AUTO_ATTACH: "0", HIVE_SCHEDULER_INTERVAL_MS: "20" },
        cwd: projectRoot,
        brief: "generated config retention test",
        authSource,
        realConfigSource: join(scratch, "absent-config.toml"),
      });
      const generated = parseToml(readFileSync(join(codexHomeDir(homeKey), "config.toml"), "utf8"));
      assert.equal(Object.hasOwn(generated.mcp_servers.hive.env, "HIVE_CODEX_ROLLOUT_KEEP_DAYS"), false);
      const mcp = new McpClient({ cwd: projectRoot, dataDir, env: generated.mcp_servers.hive.env });
      await mcp.start();
      try {
        const deadline = Date.now() + 4000;
        while (Date.now() < deadline && existsSync(archive120day)) {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      } finally {
        await mcp.close();
      }
      assert.equal(existsSync(archive120day), false, "the server must sweep the 120-day sentinel");
      assert.equal(existsSync(archive45day), keepDays !== undefined, `global key ${keepDays} must control a 45-day archive`);
    };
    await runServer("global-90", 90);
    await runServer("built-in", undefined);
  });

  it("rollout retention runs at most once per hour", () => {
    const hourly = makeTree(seedKey("hourly"));
    reapExpiredCodexRollouts(nextSweep());
    assert.equal(existsSync(hourly.root), false);

    const throttled = makeTree(seedKey("throttled"));
    reapExpiredCodexRollouts(nextSweepMs + 60 * 60 * 1000 - 1);
    assert.equal(existsSync(throttled.root), true);
    reapExpiredCodexRollouts(nextSweepMs + 60 * 60 * 1000);
    assert.equal(existsSync(throttled.root), false);
  });
});
