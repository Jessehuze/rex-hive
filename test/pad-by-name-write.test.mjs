import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { McpClient, isolateTmux, scratchDirs } from "./helpers.mjs";

const { cleanup } = isolateTmux("the pad-by-name write tests");
const dirs = scratchDirs();
let mcp;

before(async () => {
  mcp = new McpClient({ cwd: dirs.projectDir, dataDir: dirs.dataDir });
  await mcp.start();
});

after(async () => {
  await mcp.close();
  cleanup();
});

it("pad_append appends to an active pad by name and returns its id and revision", async () => {
  const created = await mcp.call("pad_write", { name: "append-by-name", content: "first" });
  const receipt = await mcp.call("pad_append", { name: "append-by-name", content: "second", expected_revision: 1 });

  assert.deepEqual(receipt, { pad_id: created.pad_id, revision: 2 });
  const read = await mcp.call("pad_read", { name: "append-by-name" });
  assert.equal(read.content, "first\nsecond");
  assert.equal(read.revision, 2);
});

it("pad_append by name targets the new active pad after an archived name is reused", async () => {
  const archived = await mcp.call("pad_write", { name: "reused-name", content: "old pad" });
  await mcp.call("pad_archive", { pad_id: archived.pad_id });
  const active = await mcp.call("pad_write", { name: "reused-name", content: "new pad" });

  const receipt = await mcp.call("pad_append", { name: "reused-name", content: "added" });
  assert.deepEqual(receipt, { pad_id: active.pad_id, revision: 2 });
  assert.equal((await mcp.call("pad_read", { pad_id: active.pad_id })).content, "new pad\nadded");
  assert.equal((await mcp.call("pad_read", { pad_id: archived.pad_id })).content, "old pad");
});

it("pad_edit replaces one exact occurrence by name and returns its id and revision", async () => {
  const created = await mcp.call("pad_write", { name: "edit-by-name", content: "before target after" });
  const receipt = await mcp.call("pad_edit", { name: "edit-by-name", old_text: "target", new_text: "changed" });

  assert.deepEqual(receipt, { pad_id: created.pad_id, revision: 2 });
  const read = await mcp.call("pad_read", { name: "edit-by-name" });
  assert.equal(read.content, "before changed after");
});

it("pad_append refuses an unknown pad name", async () => {
  await assert.rejects(mcp.call("pad_append", { name: "missing", content: "text" }), /No active pad named "missing"\. Call pad_list\./);
});

it("pad_edit refuses an archived pad name", async () => {
  const { pad_id } = await mcp.call("pad_write", { name: "archived-by-name", content: "target" });
  await mcp.call("pad_archive", { pad_id });

  await assert.rejects(
    mcp.call("pad_edit", { name: "archived-by-name", old_text: "target", new_text: "changed" }),
    /No active pad named "archived-by-name"\. Call pad_list\./,
  );
});

it("pad_append requires either a pad id or name", async () => {
  await assert.rejects(mcp.call("pad_append", { content: "text" }), /Pass pad_id or name\./);
});

it("pad_append enforces expected_revision when addressed by name", async () => {
  await mcp.call("pad_write", { name: "stale-by-name", content: "first" });
  await assert.rejects(
    mcp.call("pad_append", { name: "stale-by-name", content: "second", expected_revision: 2 }),
    /Revision mismatch for pad \d+: expected 2, current 1\./,
  );
});
