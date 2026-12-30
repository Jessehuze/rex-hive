import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { clearHiveEnv, isolateTmux, leadRow, McpClient, runCli, scratchDirs } from "./helpers.mjs";
import { isolateRex } from "./rex-helpers.mjs";

const { cleanup: cleanupTmux } = isolateTmux("rex fork tests");
const dirs = scratchDirs();
clearHiveEnv();
const fake = isolateRex(dirs.tmp);
process.env.HIVE_DATA_DIR = dirs.dataDir;

const { db, migrate } = await import("../dist/db.js");
migrate();
await import("../dist/rexInUse.js");
const terminal = await import("../dist/terminal.js");

const READY_MS = 20_000;
const bin = join(dirs.tmp, "bin");
mkdirSync(bin, { recursive: true });
const script = (name, body) => {
  writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
  chmodSync(join(bin, name), 0o755);
};
script("claude", "exec sleep 600");
script("codex", 'case " $* " in *" fork "*) echo REX_CODEX_FORK_EXIT; sleep 1.5; exit 3;; esac\nexec sleep 600');
mkdirSync(join(dirs.tmp, ".codex"), { recursive: true });
writeFileSync(join(dirs.tmp, ".codex", "auth.json"), "{}\n");
writeFileSync(join(dirs.projectDir, "hive.yml"), "agents:\n  - claude\n  - codex\n");
const env = { ...fake.childEnv, HOME: dirs.tmp, PATH: `${bin}:${fake.childEnv.PATH}` };

let mcp = null;
after(async () => {
  await mcp?.close();
  fake.cleanup();
  cleanupTmux();
});

describe("agent_fork on Rex", () => {
  it("a Codex fork that exits while waiting reports its screen promptly, leaves no block and keeps the source", async () => {
    const lead = await runCli(["lead", dirs.projectDir, "--detach"], {
      cwd: dirs.projectDir, dataDir: dirs.dataDir, tmp: dirs.tmp, env: { ...env, HIVE_TERMINAL: "rex" },
    });
    assert.equal(lead.code, 0, lead.stdout + lead.stderr);
    const project = db.prepare("SELECT id, name FROM projects WHERE path = ?").get(dirs.projectDir);
    const client = (readyMs) => new McpClient({
      cwd: dirs.projectDir, dataDir: dirs.dataDir,
      env: { ...env, HIVE_AGENT_ID: leadRow(db, project.id).actor_id, HIVE_SPAWN_READY_MS: String(readyMs) },
    });
    mcp = client(300);
    await mcp.start();
    const spawned = await mcp.call("agent_spawn", { name: "source", command: "codex" });
    await mcp.close();
    const source = db.prepare("SELECT * FROM agents WHERE id = ?").get(spawned.agent_id);
    assert.ok(terminal.isRexTarget(source.tmux_target), source.tmux_target);
    const sessionId = randomUUID();
    const sessions = join(dirs.dataDir, "codex-homes", source.codex_home, "sessions", "2026", "12", "01");
    mkdirSync(sessions, { recursive: true });
    const transcript = join(sessions, `rollout-${sessionId}.jsonl`);
    writeFileSync(transcript, `${JSON.stringify({ type: "session_meta", payload: { id: sessionId } })}\n`);
    db.prepare("UPDATE agents SET session_id = ?, transcript_path = ? WHERE id = ?").run(sessionId, transcript, source.id);

    mcp = client(READY_MS);
    await mcp.start();
    const startedAt = Date.now();
    await assert.rejects(
      mcp.call("agent_fork", { agent_id: source.id, name: "child" }),
      (error) => /exited before it was ready/.test(error.message) && /REX_CODEX_FORK_EXIT/.test(error.message),
    );
    assert.ok(Date.now() - startedAt < READY_MS / 2, "a dead fork must not wait for the readiness deadline");
    const child = db.prepare("SELECT * FROM agents WHERE name = 'child'").get();
    assert.equal(child.status, "closed");
    assert.match(child.exit_tail, /REX_CODEX_FORK_EXIT/);
    assert.ok(!Object.values(fake.state().blocks).some((b) => b.label === `${project.name}/child`));
    assert.ok(existsSync(transcript));
    assert.equal(terminal.rowLive(source.tmux_socket, source.tmux_target), true);
  });

  it("a Rex block's server state says dead only for a block that is gone or exited", () => {
    const source = db.prepare("SELECT tmux_target FROM agents WHERE name = 'source'").get();
    const child = db.prepare("SELECT tmux_target FROM agents WHERE name = 'child'").get();
    assert.equal(terminal.paneServerState(source.tmux_target)?.dead, false);
    assert.equal(terminal.paneServerState(child.tmux_target)?.dead, true);
  });
});
