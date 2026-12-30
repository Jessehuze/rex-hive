import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { assertScratchStore, isolateTmux, liveAgentRow, makeFakeClaude, McpClient, scratchDirs } from "./helpers.mjs";

const { hasTmux, cleanup } = isolateTmux("the agent todo-link tests");

const dirs = scratchDirs();
process.env.HIVE_DATA_DIR = dirs.dataDir;
const { db, migrate } = await import("../dist/db.js");
await assertScratchStore();
const { addProject } = await import("../dist/context.js");
const { sessionName } = await import("../dist/tmux.js");
migrate();

let mcp;
const fakeClaude = makeFakeClaude(dirs.tmp);
const linkOf = (id) => db.prepare("SELECT todo_id FROM agents WHERE id = ?").get(id).todo_id;
const agentCount = () => db.prepare("SELECT COUNT(*) AS n FROM agents").get().n;

before(async () => {
  mcp = new McpClient({ cwd: dirs.projectDir, dataDir: dirs.dataDir, env: { HIVE_SPAWN_READY_MS: "1" } });
  await mcp.start();
});

after(async () => {
  await mcp.close();
  cleanup(sessionName());
});

describe("agent_spawn todo_id", { skip: hasTmux ? false : "tmux is not installed" }, () => {
  it("same-project link is stored and read back", async () => {
    const todo = await mcp.call("todo_create", { title: "linked lane" });
    const receipt = await mcp.call("agent_spawn", { name: "link-one", command: fakeClaude(), todo_id: todo.todo_id });
    assert.equal(linkOf(receipt.agent_id), todo.todo_id);
    assert.equal(Object.hasOwn(receipt, "todo_id"), false, "the slim spawn receipt is unchanged");
    const listed = (await mcp.call("agent_list")).agents.find((a) => a.name === "link-one");
    assert.equal(listed.todo_id, todo.todo_id);
    assert.equal((await mcp.call("agent_status", { name: "link-one" })).todo_id, todo.todo_id);
    assert.equal((await mcp.call("todo_get", { todo_id: todo.todo_id })).status, "open", "linking changes no todo status");
    await mcp.call("agent_close", { name: "link-one" });
  });

  it("agent_update links, relinks and reports the previous todo", async () => {
    const first = await mcp.call("todo_create", { title: "first update lane" });
    const second = await mcp.call("todo_create", { title: "second update lane" });
    const worker = await mcp.call("agent_spawn", { name: "update-link", command: fakeClaude(), todo_id: first.todo_id });
    const receipt = await mcp.call("agent_update", { name: "update-link", todo_id: second.todo_id });
    assert.deepEqual(receipt, { agent_id: worker.agent_id, todo_id: second.todo_id, previous_todo_id: first.todo_id });
    assert.equal((await mcp.call("agent_status", { name: "update-link" })).todo_id, second.todo_id);
    assert.equal((await mcp.call("agent_list")).agents.find((agent) => agent.name === "update-link").todo_id, second.todo_id);
    assert.equal((await mcp.call("todo_get", { todo_id: second.todo_id })).status, "open");
    const same = await mcp.call("agent_update", { name: "update-link", todo_id: second.todo_id });
    assert.deepEqual(same, { agent_id: worker.agent_id, todo_id: second.todo_id, previous_todo_id: second.todo_id });
    await mcp.call("agent_close", { name: "update-link" });
  });

  it("agent_update clears the link with null", async () => {
    const todo = await mcp.call("todo_create", { title: "unlink lane" });
    const worker = await mcp.call("agent_spawn", { name: "update-unlink", command: fakeClaude(), todo_id: todo.todo_id });
    const receipt = await mcp.call("agent_update", { agent_id: worker.agent_id, todo_id: null });
    assert.deepEqual(receipt, { agent_id: worker.agent_id, todo_id: null, previous_todo_id: todo.todo_id });
    assert.equal(linkOf(worker.agent_id), null);
    await mcp.call("agent_close", { name: "update-unlink" });
  });

  it("agent_update refuses a call with no todo_id", async () => {
    await assert.rejects(mcp.call("agent_update", { name: "unknown-worker" }), /todo_id|required/i);
  });

  it("agent_update refuses a missing, foreign or archived todo", async () => {
    const local = await mcp.call("todo_create", { title: "guarded link" });
    const foreignProject = addProject(mkdtempSync(join(tmpdir(), "hive-update-foreign-")), "update-foreign");
    const foreignTodo = db.prepare("INSERT INTO todos (project_id, title) VALUES (?, 'foreign')").run(foreignProject.id).lastInsertRowid;
    const archived = await mcp.call("todo_create", { title: "archived link" });
    await mcp.call("todo_archive", { todo_id: archived.todo_id });
    const projectId = db.prepare("SELECT project_id FROM todos WHERE id = ?").get(local.todo_id).project_id;
    const workerId = Number(db.prepare(
      "INSERT INTO agents (project_id, actor_id, name, command, cwd, kind, todo_id) VALUES (?, 'agent:update-plain', 'update-plain', 'claude', ?, 'agent', ?) RETURNING id",
    ).get(projectId, dirs.projectDir, local.todo_id).id);
    const before = linkOf(workerId);
    for (const todoId of [Number(foreignTodo), 999999, archived.todo_id]) {
      await assert.rejects(mcp.call("agent_update", { agent_id: workerId, project_id: projectId, todo_id: todoId }), /not a todo in project|archived/);
      assert.equal(linkOf(workerId), before, "a refused todo leaves the worker link unchanged");
    }
    await assert.rejects(
      mcp.call("agent_update", { name: "update-plain", project_id: projectId, todo_id: Number(foreignTodo) }),
      /not a todo in project/,
    );
    assert.equal(linkOf(workerId), before);
    await mcp.call("agent_update", { agent_id: workerId, todo_id: null });
  });

  it("agent_update refuses a lead", async () => {
    const todo = await mcp.call("todo_create", { title: "lead target" });
    const projectId = db.prepare("SELECT project_id FROM todos WHERE id = ?").get(todo.todo_id).project_id;
    const leadId = Number(db.prepare(
      "INSERT INTO agents (project_id, actor_id, name, command, cwd, kind, todo_id) VALUES (?, 'lead:update', 'lead-update', 'claude', ?, 'lead', ?) RETURNING id",
    ).get(projectId, dirs.projectDir, todo.todo_id).id);
    await assert.rejects(mcp.call("agent_update", { agent_id: leadId, todo_id: null }), /lead session/);
    assert.equal(linkOf(leadId), todo.todo_id);
  });

  it("agent_update refuses a closed or parked worker", async () => {
    const todo = await mcp.call("todo_create", { title: "closed target" });
    const projectId = db.prepare("SELECT project_id FROM todos WHERE id = ?").get(todo.todo_id).project_id;
    const addClosed = (name, parked) => Number(db.prepare(
      "INSERT INTO agents (project_id, actor_id, name, command, cwd, kind, status, parked_at, todo_id) VALUES (?, ?, ?, 'claude', ?, 'agent', 'closed', ?, ?) RETURNING id",
    ).get(projectId, `agent:${name}`, name, dirs.projectDir, parked ? "2026-12-23 00:00:00" : "", todo.todo_id).id);
    for (const [name, parked] of [["update-closed", false], ["update-parked", true]]) {
      const id = addClosed(name, parked);
      await assert.rejects(mcp.call("agent_update", { agent_id: id, todo_id: null }), /closed and cannot be updated/);
      assert.equal(linkOf(id), todo.todo_id);
    }
  });

  it("agent_update leaves todo status alone and needs no pane", async () => {
    const todo = await mcp.call("todo_create", { title: "pane-free lane" });
    const projectId = db.prepare("SELECT project_id FROM todos WHERE id = ?").get(todo.todo_id).project_id;
    const workerId = Number(db.prepare(
      "INSERT INTO agents (project_id, actor_id, name, command, cwd, kind) VALUES (?, 'agent:pane-free', 'pane-free', 'claude', ?, 'agent') RETURNING id",
    ).get(projectId, dirs.projectDir).id);
    const receipt = await mcp.call("agent_update", { agent_id: workerId, todo_id: todo.todo_id });
    assert.deepEqual(receipt, { agent_id: workerId, todo_id: todo.todo_id, previous_todo_id: null });
    assert.equal(linkOf(workerId), todo.todo_id);
    assert.equal((await mcp.call("todo_get", { todo_id: todo.todo_id })).status, "open");
  });

  it("omission and resume preserve nullable link", async () => {
    const plain = await mcp.call("agent_spawn", { name: "link-none", command: fakeClaude() });
    assert.equal(linkOf(plain.agent_id), null);
    const todo = await mcp.call("todo_create", { title: "resume lane" });
    const linked = await mcp.call("agent_spawn", { name: "link-resume", command: fakeClaude(), todo_id: todo.todo_id });
    await liveAgentRow(mcp, "link-resume");
    await mcp.call("agent_park", { name: "link-resume" });
    await mcp.call("agent_resume", { name: "link-resume" });
    assert.equal(linkOf(linked.agent_id), todo.todo_id);
    await mcp.call("agent_close", { name: "link-resume" });
    await mcp.call("agent_close", { name: "link-none" });
  });

  it("foreign missing archived ids refuse before row or pane creation", async () => {
    const other = addProject(mkdtempSync(join(tmpdir(), "hive-link-other-")), "link-other");
    const foreign = db
      .prepare("INSERT INTO todos (project_id, title) VALUES (?, 'foreign')")
      .run(other.id).lastInsertRowid;
    const archived = await mcp.call("todo_create", { title: "gone lane" });
    await mcp.call("todo_archive", { todo_id: archived.todo_id });
    const before = agentCount();
    for (const [todoId, pattern] of [
      [Number(foreign), /not a todo in project/],
      [999999, /not a todo in project/],
      [archived.todo_id, /archived/],
    ]) {
      await assert.rejects(mcp.call("agent_spawn", { name: "link-refused", command: fakeClaude(), todo_id: todoId }), pattern);
    }
    assert.equal(agentCount(), before, "a refused link creates no agents row");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM agents WHERE name = 'link-refused'").get().n, 0);
  });

  it("todo delete nulls link without closing worker", async () => {
    const todo = await mcp.call("todo_create", { title: "doomed lane" });
    const receipt = await mcp.call("agent_spawn", { name: "link-doomed", command: fakeClaude(), todo_id: todo.todo_id });
    db.pragma("foreign_keys = ON");
    db.prepare("DELETE FROM todos WHERE id = ?").run(todo.todo_id);
    assert.equal(linkOf(receipt.agent_id), null);
    assert.equal((await liveAgentRow(mcp, "link-doomed")).alive, true);
    await mcp.call("agent_close", { name: "link-doomed" });
  });

  it("undeclared spawn key remains refused", async () => {
    await assert.rejects(
      mcp.call("agent_spawn", { name: "link-extra", command: fakeClaude(), todo_slug: "x" }),
      /todo_slug|Unrecognized key|unrecognized/i,
    );
  });
});
