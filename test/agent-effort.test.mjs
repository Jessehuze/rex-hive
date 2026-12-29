import assert from "node:assert/strict";
import { describe, it } from "node:test";

const { codexReasoningEffortOverride, splitCodexEffortArgs } = await import("../dist/harnesses.js");

describe("splitCodexEffortArgs", () => {
  it("every spelling of the effort override is converted", () => {
    const result = splitCodexEffortArgs([
      "--profile",
      "worker",
      "-c",
      "model_reasoning_effort=low",
      "-cmodel_reasoning_effort=medium",
      "--config",
      "model_reasoning_effort=high",
      "--config=model_reasoning_effort=xhigh",
    ]);

    assert.deepEqual(result, {
      effort: "xhigh",
      args: ["--profile", "worker"],
    });
  });

  it("other -c overrides pass through in order", () => {
    const args = ["-c", 'approval_policy="never"', "-cmode=fast", "--color", "always"];
    assert.deepEqual(splitCodexEffortArgs(args), { effort: undefined, args });
  });

  it("leaves an unknown Codex effort override unchanged", () => {
    const args = ["-c", "model_reasoning_effort=max", "--sandbox", "read-only"];
    assert.deepEqual(splitCodexEffortArgs(args), { effort: undefined, args });
  });

  it("finds an unconverted effort override in every Codex config spelling", () => {
    const override = "model_reasoning_effort=max";
    for (const args of [
      ["-c", override],
      [`-c${override}`],
      ["--config", override],
      [`--config=${override}`],
    ]) {
      assert.equal(codexReasoningEffortOverride(args), override);
    }
  });
});
