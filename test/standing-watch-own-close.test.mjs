import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";
import { assertScratchStore, isolateTmux, McpClient, scratchDirs, until } from "./helpers.mjs";

const { hasTmux, cleanup } = isolateTmux("standing watch own-close tests");
const dirs = scratchDirs();
process.env.HIVE_DATA_DIR = dirs.dataDir;
const { db } = await import("../dist/db.js");
await assertScratchStore();
const { tick } = await import("../dist/scheduler.js");
const { liveTargets, targetLive } = await import("../dist/tmux.js");
const needsTmux = { skip: hasTmux ? false : "tmux is not installed" };
let sequence = 0;

async function ordinaryClose(heldIdle, { peer = false, partial = false, rowOnly = false, expire = false, park = false, closeAtClaim = false, janitorWins = false, diesAlone = false, killFails = false } = {}) {
  const seq = ++sequence;
  const owner = `lead:${990100 + seq}`;
  const session = `hive-own-close-${process.pid}-${seq}`;
  const captureFile = join(dirs.tmp, `capture-${seq}.txt`);
  execFileSync("tmux", ["new-session", "-d", "-s", session, "bash", "-c", `cat > ${captureFile}`]);
  const leadPane = execFileSync("tmux", ["list-panes", "-t", `=${session}`, "-F", "#{pane_id}"], { encoding: "utf8" }).trim();
  const workerPane = execFileSync("tmux", ["split-window", "-d", "-t", leadPane, "-P", "-F", "#{pane_id}", "sleep 600"], { encoding: "utf8" }).trim();
  const clientEnv = { HIVE_AGENT_ID: owner, TMUX_PANE: leadPane, HIVE_SCHEDULER_INTERVAL_MS: "2147483647" };
  const janitorEvidence = join(dirs.tmp, `janitor-${seq}.json`);
  if (janitorWins || killFails) {
    const bin = join(dirs.tmp, `bin-${seq}`);
    mkdirSync(bin);
    const realTmux = execFileSync("which", ["tmux"], { encoding: "utf8" }).trim();
    const schedulerUrl = new URL("../dist/scheduler.js", import.meta.url).href;
    const script = `const { janitor } = await import(${JSON.stringify(schedulerUrl)}); console.log(JSON.stringify(janitor()));`;
    writeFileSync(join(bin, "tmux"), `#!/usr/bin/env node
const { execFileSync } = require("node:child_process");
const { writeFileSync } = require("node:fs");
const args = process.argv.slice(2);
if (${killFails} && args.includes("kill-pane")) process.exit(1);
const output = execFileSync(${JSON.stringify(realTmux)}, args);
if (args.includes("kill-pane")) {
  const env = { ...process.env, PATH: ${JSON.stringify(process.env.PATH)} };
  const result = execFileSync(${JSON.stringify(process.execPath)}, ["--input-type=module", "-e", ${JSON.stringify(script)}], { env });
  writeFileSync(${JSON.stringify(janitorEvidence)}, result);
}
process.stdout.write(output);
`, { mode: 0o755 });
    clientEnv.PATH = `${bin}:${process.env.PATH}`;
  }
  const client = new McpClient({ cwd: dirs.projectDir, dataDir: dirs.dataDir, env: clientEnv });
  let watchId;
  let peerClient;
  const fixtureAgentIds = [];
  let restoreClaim = () => {};
  let closeInterleaved = false;
  try {
    await client.start();
    const project = (await client.call("whoami", {})).project.id;
    const snapshot = liveTargets();
    db.prepare(`INSERT INTO agents (project_id, actor_id, name, kind, tmux_target, pane_pid, command, cwd, status)
      VALUES (?, ?, ?, 'lead', ?, ?, 'claude', ?, 'running')`).run(project, owner, `owner-${seq}`, leadPane, snapshot.pids.get(leadPane), dirs.projectDir);
    db.prepare(`INSERT INTO agent_state_log (actor_id, event, state, payload)
      VALUES (?, 'prompt', 'working', ?)`).run(owner, JSON.stringify({ prompt: "Please check the worker's result" }));
    watchId = (await client.call("wake_when_idle", { scope: "project", body: "crew update" })).wake_id;
    const worker = db.prepare(`INSERT INTO agents (project_id, actor_id, name, kind, tmux_target, pane_pid, command, cwd,
      status, agent_state, state_changed_at, created_at, parent_actor_id)
      VALUES (?, ?, ?, 'agent', ?, ?, 'claude', ?, 'running', 'working', datetime('now', '-30 seconds'),
      datetime('now', '-300 seconds'), ?) RETURNING id`).get(project, `agent:own-close-${seq}`, `own-close-${seq}`, workerPane, snapshot.pids.get(workerPane), dirs.projectDir, owner).id;
    fixtureAgentIds.push(worker);
    assert.equal(targetLive(workerPane), true);
    let notice;
    if (partial) {
      const otherPane = execFileSync("tmux", ["split-window", "-d", "-t", leadPane, "-P", "-F", "#{pane_id}", "sleep 600"], { encoding: "utf8" }).trim();
      const survivor = db.prepare(`INSERT INTO agents (project_id, actor_id, name, kind, tmux_target, pane_pid, command, cwd,
        status, agent_state, state_changed_at, parent_actor_id)
        VALUES (?, ?, ?, 'agent', ?, ?, 'claude', ?, 'running', 'idle', datetime('now'), ?) RETURNING id`)
        .get(project, `agent:survivor-${seq}`, `survivor-${seq}`, otherPane, liveTargets().pids.get(otherPane), dirs.projectDir, owner).id;
      fixtureAgentIds.push(survivor);
    }
    if (heldIdle) {
      db.prepare("UPDATE agents SET agent_state = 'idle', state_changed_at = datetime('now') WHERE id = ?").run(worker);
      await tick(liveTargets());
      await tick(liveTargets());
      notice = db.prepare("SELECT * FROM wakes WHERE parent_wake_id = ?").get(watchId);
      assert.ok(notice, "the idle finish must create a notice before the close");
      assert.equal(notice.fired_at, null);
      assert.match(notice.held_reason ?? "", /talked to this lead/);
    }
    if (expire) db.prepare("UPDATE wakes SET fired_at = datetime('now') WHERE id = ?").run(watchId);
    if (peer) {
      peerClient = new McpClient({ cwd: dirs.projectDir, dataDir: dirs.dataDir, env: { HIVE_AGENT_ID: `agent:peer-${seq}`, PATH: clientEnv.PATH ?? process.env.PATH, HIVE_SCHEDULER_INTERVAL_MS: "2147483647" } });
      await peerClient.start();
    }
    if (park) {
      db.prepare("UPDATE agents SET session_id = 'test-session' WHERE id = ?").run(worker);
      await client.call("agent_park", { agent_id: worker });
      await tick(liveTargets());
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM wakes WHERE parent_wake_id = ?").get(watchId).n, 0);
    }
    if (rowOnly) execFileSync("tmux", ["kill-pane", "-t", workerPane]);
    if (closeAtClaim) {
      const prepare = db.prepare.bind(db);
      const helperUrl = new URL("./helpers.mjs", import.meta.url).href;
      const closeScript = `
        const { McpClient } = await import(${JSON.stringify(helperUrl)});
        const client = new McpClient({ cwd: process.argv[1], dataDir: process.argv[2],
          env: { HIVE_AGENT_ID: process.argv[3], TMUX_PANE: process.argv[4], HIVE_SCHEDULER_INTERVAL_MS: "2147483647" } });
        try {
          await client.start();
          const receipt = await client.call("agent_close", { agent_id: Number(process.argv[5]) });
          if (!receipt.closed) throw new Error("the interleaved close did not succeed");
        } finally {
          await client.close();
        }
      `;
      db.prepare = (sql) => {
        const statement = prepare(sql);
        if (sql.startsWith("UPDATE wakes SET fired_at = datetime('now'), fire_count")) {
          const get = statement.get;
          statement.get = (...args) => {
            if (!closeInterleaved && args[0] === notice.id) {
              closeInterleaved = true;
              execFileSync(process.execPath, ["--input-type=module", "-e", closeScript,
                dirs.projectDir, dirs.dataDir, owner, leadPane, String(worker)]);
              assert.equal(targetLive(workerPane), false);
            }
            return get.apply(statement, args);
          };
          restoreClaim = () => {
            statement.get = get;
            db.prepare = prepare;
          };
        }
        return statement;
      };
    } else if (killFails) {
      await assert.rejects(client.call("agent_close", { agent_id: worker }));
      assert.equal(targetLive(workerPane), true);
      assert.equal(db.prepare("SELECT status FROM agents WHERE id = ?").get(worker).status, "running");
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM kv WHERE project_id = ? AND key = ?").get(project, `stopping:${worker}`).n, 0);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM wake_idle_notices WHERE wake_id = ? AND agent_id = ?").get(watchId, worker).n, 0);
      execFileSync("tmux", ["kill-pane", "-t", workerPane]);
      const { janitor } = await import("../dist/scheduler.js");
      assert.equal(janitor(liveTargets()).closed_agents, 1);
    } else if (diesAlone) {
      execFileSync("tmux", ["kill-pane", "-t", workerPane]);
      const { janitor } = await import("../dist/scheduler.js");
      assert.equal(janitor(liveTargets()).closed_agents, 1);
    } else {
      const receipt = await (peerClient ?? client).call("agent_close", { agent_id: worker, ...(rowOnly ? { row_only: true } : {}) });
      assert.equal(receipt.closed, true);
      if (janitorWins) {
        assert.match(receipt.note, /Already closed by someone else/);
        assert.equal(JSON.parse(readFileSync(janitorEvidence, "utf8")).closed_agents, 1);
      }
      assert.equal(targetLive(workerPane), false, "ordinary close must kill its live worker pane");
      assert.equal(db.prepare("SELECT status FROM agents WHERE id = ?").get(worker).status, "closed");
    }
    if (notice) db.prepare("UPDATE wakes SET due_at = datetime('now', '-16 minutes') WHERE id = ?").run(notice.id);
    await tick(liveTargets());
    await tick(liveTargets());
    if (closeAtClaim) assert.equal(closeInterleaved, true, "the owner must close between disposition and claim");
    if (partial || (peer && heldIdle)) await until(() => existsSync(captureFile) && readFileSync(captureFile, "utf8").includes(partial ? "survivor-" : "own-close-"), 3000);
    return {
      notices: db.prepare("SELECT * FROM wakes WHERE parent_wake_id = ?").all(watchId),
      text: existsSync(captureFile) ? readFileSync(captureFile, "utf8") : "",
    };
  } finally {
    restoreClaim();
    if (watchId) await client.call("wake_cancel", { wake_id: watchId });
    if (peerClient) await peerClient.close();
    await client.close();
    cleanup(session);
    for (const id of fixtureAgentIds) db.prepare("UPDATE agents SET status = 'closed' WHERE id = ? AND status = 'running'").run(id);
  }
}

it("suppresses a held finish emptied by the owner's normal close between disposition and claim, without typing its stored body", needsTmux, async () => {
  const result = await ordinaryClose(true, { closeAtClaim: true });
  assert.equal(result.notices.length, 1);
  assert.equal(result.notices[0].typed_at, null);
  assert.equal(result.notices[0].socket_attempt_at, null);
  assert.ok(result.notices[0].cancelled_at);
  assert.doesNotMatch(result.text, /own-close-/);
});

it("does not create a gone notice when the watching lead normally closes its own live working worker", needsTmux, async () => {
  const result = await ordinaryClose(false);
  assert.equal(result.notices.length, 0);
});

it("cancels the sole held idle notice when the watching lead normally closes its own live idle worker before delivery", needsTmux, async () => {
  const result = await ordinaryClose(true);
  assert.equal(result.notices.length, 1);
  assert.equal(result.notices[0].fired_at, null);
  assert.ok(result.notices[0].cancelled_at);
  assert.doesNotMatch(result.text, /own-close-/);
});

it("still reports a live worker normally closed by a different agent actor", needsTmux, async () => {
  const result = await ordinaryClose(false, { peer: true });
  assert.equal(result.notices.length, 1);
  assert.match(result.notices[0].body, /own-close-\d+: GONE/);
});

it("drops only the owner's closed worker from a held notice and delivers the surviving idle worker", needsTmux, async () => {
  const result = await ordinaryClose(true, { partial: true });
  assert.equal(result.notices.length, 1);
  assert.ok(result.notices[0].fired_at);
  assert.match(result.text, /survivor-\d+: idle/);
  assert.doesNotMatch(result.text, /own-close-/);
  assert.doesNotMatch(result.notices[0].body, /own-close-/);
});

it("skips the owner's row-only close after its worker pane is gone", needsTmux, async () => {
  const result = await ordinaryClose(false, { rowOnly: true });
  assert.equal(result.notices.length, 0);
});

it("still delivers a held idle notice when a different agent actor closes the worker", needsTmux, async () => {
  const result = await ordinaryClose(true, { peer: true });
  assert.ok(result.notices[0].fired_at);
  assert.match(result.text, /own-close-\d+: gone/);
});

it("cancels the owner's held finish even after the standing watch expires", needsTmux, async () => {
  const result = await ordinaryClose(true, { expire: true });
  assert.equal(result.notices[0].fired_at, null);
  assert.ok(result.notices[0].cancelled_at);
});

it("keeps a normally parked worker quiet before and after the owner releases its park", needsTmux, async () => {
  const result = await ordinaryClose(false, { park: true });
  assert.equal(result.notices.length, 0);
});

it("suppresses the owner's gone notice when a separate janitor closes its working worker after the real kill", needsTmux, async () => {
  const result = await ordinaryClose(false, { janitorWins: true });
  assert.equal(result.notices.length, 0);
});

it("reports gone when the working worker dies with no owner close in flight", needsTmux, async () => {
  const result = await ordinaryClose(false, { diesAlone: true });
  assert.equal(result.notices.length, 1);
  assert.match(result.notices[0].body, /own-close-\d+: GONE/);
});

it("still reports a peer actor's close when the janitor wins after its kill", needsTmux, async () => {
  const result = await ordinaryClose(false, { peer: true, janitorWins: true });
  assert.equal(result.notices.length, 1);
  assert.match(result.notices[0].body, /own-close-\d+: GONE/);
});

it("leaves no suppression after a failed kill and reports the worker's later death", needsTmux, async () => {
  const result = await ordinaryClose(false, { killFails: true });
  assert.equal(result.notices.length, 1);
  assert.match(result.notices[0].body, /own-close-\d+: GONE/);
});
