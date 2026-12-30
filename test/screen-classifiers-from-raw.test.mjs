import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { REPO, isolateTmux } from "./helpers.mjs";

const { cleanup } = isolateTmux("the raw screen classifier tests");
const { inputBoxSnapshotFromRaw, codexInputBoxStateFromRaw } = await import("../dist/tmux.js");
const FIXTURES = join(REPO, "test", "fixtures", "panes");

describe("screen classifiers accept captured text", () => {
  it("matches inputBoxState for the ready Claude fixture", () => {
    const raw = readFileSync(join(FIXTURES, "ready-idle.txt"), "utf8");

    assert.deepEqual(inputBoxSnapshotFromRaw(raw).box, { state: "empty", text: "" });
  });

  it("matches codexInputBoxState for the pending Codex fixture", () => {
    const raw = readFileSync(join(FIXTURES, "codex-idle-pending-e.txt"), "utf8");

    assert.deepEqual(codexInputBoxStateFromRaw(raw), {
      state: "pending",
      text: "check the current git status",
    });
  });
});

after(() => cleanup());
