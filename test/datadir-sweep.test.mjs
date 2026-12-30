import assert from "node:assert/strict";
import fs from "node:fs";
import { existsSync, mkdirSync, renameSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename, join } from "node:path";
import { describe, it } from "node:test";
import { assertScratchStore, clearHiveEnv, isolateTmux, scratchDirs } from "./helpers.mjs";

isolateTmux("data-dir janitor sweep");
clearHiveEnv();
const dirs = scratchDirs();
process.env.HIVE_DATA_DIR = dirs.dataDir;
await assertScratchStore();

const { db, migrate } = await import("../dist/db.js");
await migrate();
const { janitor } = await import("../dist/scheduler.js");
const { sweepDataDirFiles } = await import("../dist/dataDirSweep.js");
db.prepare("INSERT INTO projects (name, path) VALUES (?, ?)").run("sweep", dirs.projectDir);
const projectId = db.prepare("SELECT id FROM projects WHERE name = 'sweep'").get().id;

let sweepAt = Date.now();

function agent(status, kind = "agent") {
  return db.prepare(`INSERT INTO agents (project_id, name, command, cwd, status, kind)
    VALUES (?, ?, 'claude', ?, ?, ?) RETURNING id`).get(projectId, `worker-${Math.random()}`, dirs.projectDir, status, kind).id;
}

function handoff(state) {
  const leadId = agent("running", "lead");
  return db.prepare(`INSERT INTO lead_handoffs
    (project_id, lead_agent_id, pane_target, predecessor_pane_pid, predecessor_session_id, reason, state)
    VALUES (?, ?, '', 'pid', 'session', 'stop', ?) RETURNING id`).get(projectId, leadId, state).id;
}

function file(name, mtime) {
  const path = join(dirs.dataDir, name);
  writeFileSync(path, "log");
  utimesSync(path, mtime / 1000, mtime / 1000);
  return path;
}

function nextSweep() {
  sweepAt += 11 * 60 * 1000;
  return sweepAt;
}

function seedSentinels() {
  const names = ["lead-1-hooks.json", "hooks.json", "update-check.json", "hive.yml", "restart-lead.log", "briefs", "context-windows"];
  for (const name of names) {
    const path = join(dirs.dataDir, name);
    if (name === "briefs" || name === "context-windows") mkdirSync(path, { recursive: true });
    else writeFileSync(path, "keep");
  }
  return names;
}

describe("janitor data-dir sweep", () => {
  it("janitor hooks sweep survives a failed unlink and a null snapshot", () => {
    const failedId = handoff("completed");
    const failedPath = file(`lead-handoff-${failedId}.log`, Date.now());
    const statId = agent("closed");
    const statPath = file(`worker-${statId}-hooks.json`, Date.now() - 20 * 60 * 1000);
    const workerId = agent("closed");
    const workerPath = file(`worker-${workerId}-hooks.json`, Date.now() - 20 * 60 * 1000);
    const originalReadDir = fs.readdirSync;
    const originalLstat = fs.lstatSync;
    const originalUnlink = fs.unlinkSync;
    fs.readdirSync = (path, ...args) => path === dirs.dataDir
      ? [basename(failedPath), basename(statPath), basename(workerPath)]
      : originalReadDir(path, ...args);
    fs.lstatSync = (path, ...args) => {
      if (path === statPath) throw new Error("injected stat failure");
      return originalLstat(path, ...args);
    };
    fs.unlinkSync = (path, ...args) => {
      if (path === failedPath) throw new Error("injected unlink failure");
      return originalUnlink(path, ...args);
    };
    syncBuiltinESMExports();
    try {
      assert.doesNotThrow(() => janitor(null));
    } finally {
      fs.readdirSync = originalReadDir;
      fs.lstatSync = originalLstat;
      fs.unlinkSync = originalUnlink;
      syncBuiltinESMExports();
    }
    assert.equal(existsSync(failedPath), true);
    assert.equal(existsSync(statPath), true);
    assert.equal(existsSync(workerPath), false, "a later candidate is still removed after unlink fails");

    const backup = `${dirs.dataDir}-moved`;
    renameSync(dirs.dataDir, backup);
    try {
      assert.doesNotThrow(() => sweepDataDirFiles(Date.now() + 11 * 60 * 1000));
    } finally {
      renameSync(backup, dirs.dataDir);
    }
    assert.equal(existsSync(failedPath), true, "failed candidates remain for a later sweep");
    const retryAt = Date.now() + 22 * 60 * 1000;
    assert.doesNotThrow(() => sweepDataDirFiles(retryAt));
    assert.equal(existsSync(failedPath), false, "a later sweep retries the failed unlink");
    sweepAt = retryAt;
  });

  it("janitor sweep removes a closed worker's hooks file older than ten minutes", () => {
    const now = nextSweep();
    const id = agent("closed");
    const path = file(`worker-${id}-hooks.json`, now - 20 * 60 * 1000);
    sweepDataDirFiles(now);
    assert.equal(existsSync(path), false);
  });

  it("janitor sweep keeps hooks files for running, absent, non-agent rows and fresh files", () => {
    const now = nextSweep();
    const freshId = agent("closed");
    const runningId = agent("running");
    const commandId = agent("closed", "command");
    const fresh = file(`worker-${freshId}-hooks.json`, now - 1000);
    const running = file(`worker-${runningId}-hooks.json`, now - 20 * 60 * 1000);
    const nonAgent = file(`worker-${commandId}-hooks.json`, now - 20 * 60 * 1000);
    const absent = file("worker-99999999-hooks.json", now - 20 * 60 * 1000);
    const sentinels = seedSentinels();
    sweepDataDirFiles(now);
    for (const path of [fresh, running, nonAgent, absent, ...sentinels.map((name) => join(dirs.dataDir, name))]) {
      assert.equal(existsSync(path), true, path);
    }
  });

  it("janitor sweep removes completed handoffs' logs", () => {
    const now = nextSweep();
    const emptyId = handoff("completed");
    const nonemptyId = handoff("completed");
    const empty = file(`lead-handoff-${emptyId}.log`, Date.now());
    writeFileSync(empty, "");
    const nonempty = file(`lead-handoff-${nonemptyId}.log`, Date.now());
    sweepDataDirFiles(now);
    assert.equal(existsSync(empty), false);
    assert.equal(existsSync(nonempty), false);
  });

  it("janitor sweep keeps failed, active and unrecorded handoff logs", () => {
    const now = nextSweep();
    const failedId = handoff("failed");
    const activeId = handoff("started");
    const failed = file(`lead-handoff-${failedId}.log`, Date.now());
    const active = file(`lead-handoff-${activeId}.log`, Date.now());
    const absent = file("lead-handoff-99999999.log", Date.now());
    const sentinels = seedSentinels();
    sweepDataDirFiles(now);
    for (const path of [failed, active, absent, ...sentinels.map((name) => join(dirs.dataDir, name))]) {
      assert.equal(existsSync(path), true, path);
    }
  });

  it("janitor hooks sweep runs at most once per ten minutes", () => {
    const now = nextSweep();
    sweepDataDirFiles(now);
    const id = agent("closed");
    const path = file(`worker-${id}-hooks.json`, now - 20 * 60 * 1000);
    sweepDataDirFiles(now + 9 * 60 * 1000);
    assert.equal(existsSync(path), true);
    sweepDataDirFiles(now + 10 * 60 * 1000);
    assert.equal(existsSync(path), false);
  });

  it("janitor hooks sweep counts a failed directory read toward the ten-minute throttle", () => {
    const now = nextSweep() + 11 * 60 * 1000;
    const originalReadDir = fs.readdirSync;
    let reads = 0;
    fs.readdirSync = (path, ...args) => {
      if (path === dirs.dataDir) {
        reads += 1;
        throw new Error("injected readdir failure");
      }
      return originalReadDir(path, ...args);
    };
    syncBuiltinESMExports();
    try {
      assert.doesNotThrow(() => sweepDataDirFiles(now));
      assert.doesNotThrow(() => sweepDataDirFiles(now + 1000));
    } finally {
      fs.readdirSync = originalReadDir;
      syncBuiltinESMExports();
    }
    assert.equal(reads, 1);
  });
});
