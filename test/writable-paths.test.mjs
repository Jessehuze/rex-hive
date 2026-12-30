import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, it } from "node:test";
import { assertScratchStore, isolateTmux, scratchDirs, scratchGit } from "./helpers.mjs";

const { cleanup, hasTmux } = isolateTmux("writable paths validation tests");
const dirs = scratchDirs();
process.env.HIVE_DATA_DIR = dirs.dataDir;
const { normalizeWritablePaths, writablePathsSchema } = await import("../dist/writablePaths.js");
const { launchAgent, storedLaunchOptions } = await import("../dist/spawn.js");
const { db, migrate } = await import("../dist/db.js");
const { sessionName, tmux } = await import("../dist/tmux.js");
const { agentBriefPath, writeAgentBrief } = await import("../dist/brief.js");
const { ensureWorkerHooksFile, readOnlyTmpDir } = await import("../dist/hooks.js");
await assertScratchStore();
migrate();
const projectId = Number(db.prepare("INSERT INTO projects (name, path) VALUES (?, ?) RETURNING id").get("writable-paths-test", dirs.projectDir).id);

after(() => cleanup(sessionName()));

it("writable paths resolve symlinks and dot segments before deduplicating canonical directories", () => {
  const output = join(dirs.tmp, "output");
  const alias = join(dirs.tmp, "alias");
  mkdirSync(output);
  symlinkSync(output, alias);

  assert.deepEqual(normalizeWritablePaths(dirs.projectDir, true, [alias, `${output}/../output`]), [realpathSync(output)]);
  assert.deepEqual(writablePathsSchema.parse([output]), [output]);
  assert.equal(writablePathsSchema.safeParse([]).success, false);
});

it('writable_paths refuse a double quote or backslash in the canonical path', () => {
  const messages = [];
  for (const character of ['"', "\\"]) {
    const output = join(dirs.tmp, `sandbox${character}path`);
    mkdirSync(output);
    try {
      normalizeWritablePaths(dirs.projectDir, true, [output]);
      messages.push(null);
    } catch (error) {
      messages.push(error.message);
    }
  }
  assert.deepEqual(messages, ['writable_paths entry contains a character the sandbox profile cannot hold (\"): ' + join(dirs.tmp, 'sandbox"path'), 'writable_paths entry contains a character the sandbox profile cannot hold (\\): ' + join(dirs.tmp, 'sandbox\\path')]);
});

it("writable paths reject invalid types, modes, roots, missing directories, files and symmetric boundary overlap", () => {
  const cwd = realpathSync(dirs.projectDir);
  const file = join(dirs.tmp, "file");
  writeFileSync(file, "file");

  assert.throws(() => normalizeWritablePaths(cwd, false, [dirs.tmp]), /read_only/);
  assert.throws(() => normalizeWritablePaths(cwd, true, []), /nonempty/);
  assert.throws(() => normalizeWritablePaths(cwd, true, ["relative"]), /absolute/);
  assert.throws(() => normalizeWritablePaths(cwd, true, [join(dirs.tmp, "missing")]), /existing directory/);
  assert.throws(() => normalizeWritablePaths(cwd, true, [file]), /existing directory/);
  assert.throws(() => normalizeWritablePaths(cwd, true, ["/"]), /filesystem root/);
  assert.throws(() => normalizeWritablePaths(cwd, true, [cwd]), /overlaps/);
  assert.throws(() => normalizeWritablePaths(cwd, true, [dirname(cwd)]), /overlaps/);

  const prefixSibling = `${cwd}-output`;
  mkdirSync(prefixSibling);
  assert.deepEqual(normalizeWritablePaths(cwd, true, [prefixSibling]), [realpathSync(prefixSibling)]);
});

it("case-insensitive writable aliases of the cwd are refused", (t) => {
  const parent = join(dirs.tmp, "CaseProbeParent");
  const cwd = join(parent, "WorkingCopy");
  const output = join(cwd, "Output");
  mkdirSync(output, { recursive: true });
  const caseAlias = [...output].map((char) => char === char.toLowerCase() ? char.toUpperCase() : char.toLowerCase()).join("");
  try {
    realpathSync.native(caseAlias);
  } catch (error) {
    if (error?.code === "ENOENT") {
      t.skip("the test directory is on a case-sensitive filesystem");
      return;
    }
    throw error;
  }
  assert.throws(() => normalizeWritablePaths(cwd, true, [caseAlias]), /overlaps/);
});

it("writable paths reject a linked worktree's shared Git directory and its ancestors", () => {
  const root = mkdtempSync(join(tmpdir(), "hive-writable-paths-git-"));
  try {
    const repository = join(root, "repository");
    const worktree = join(root, "worktree");
    mkdirSync(repository);
    scratchGit(repository, "init", "-q");
    scratchGit(repository, "-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-q", "-m", "root");
    execFileSync("git", ["-C", repository, "worktree", "add", "--detach", "-q", worktree, "HEAD"]);
    const commonDir = realpathSync(join(repository, ".git"));

    assert.throws(() => normalizeWritablePaths(worktree, true, [commonDir]), /overlaps/);
    assert.throws(() => normalizeWritablePaths(worktree, true, [repository]), /overlaps/);
    assert.throws(() => normalizeWritablePaths(worktree, true, [root]), /overlaps/);
    const outside = join(root, "output");
    mkdirSync(outside);
    assert.deepEqual(normalizeWritablePaths(worktree, true, [outside]), [realpathSync(outside)]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("omitted writable paths keep legacy launch option JSON and malformed stored paths fail closed", () => {
  assert.deepEqual(storedLaunchOptions(null), { args: [], readOnly: false });
  assert.deepEqual(storedLaunchOptions('["--effort","medium"]'), { args: ["--effort", "medium"], readOnly: false });
  assert.deepEqual(storedLaunchOptions('{"args":["--effort","medium"],"read_only":true}'), {
    args: ["--effort", "medium"],
    readOnly: true,
  });
  assert.deepEqual(storedLaunchOptions('{"args":[],"read_only":true,"writable_paths":["/tmp/out"]}'), {
    args: [],
    readOnly: true,
    writablePaths: ["/tmp/out"],
  });
  for (const value of [
    '{"args":[],"read_only":true,"writable_paths":[]}',
    '{"args":[],"read_only":true,"writable_paths":[1]}',
  ]) {
    assert.throws(() => storedLaunchOptions(value), /Invalid stored worker launch options/);
  }
});

it("invalid writable LaunchSpecs stop before rows, briefs, temp dirs or panes", { skip: hasTmux ? false : "tmux is not installed" }, () => {
  const cwd = realpathSync(dirs.projectDir);
  const nextId = Number(db.prepare("SELECT COALESCE(MAX(id), 0) + 1 AS id FROM agents").get().id);
  const brief = agentBriefPath(nextId);
  const privateTmp = readOnlyTmpDir(nextId);
  const hooks = join(dirs.dataDir, `worker-${nextId}-hooks.json`);
  let callbackAgentId;
  try {
    assert.throws(() => launchAgent({
      projectId,
      projectName: "writable-paths-test",
      projectPath: dirs.projectDir,
      name: "invalid-writable-paths",
      kind: "agent",
      commandString: ({ agentId }) => {
        callbackAgentId = agentId;
        writeAgentBrief(agentId, "assignment");
        ensureWorkerHooksFile(agentId, { includePostToolUse: false, readOnly: true });
        throw new Error("launch preparation ran before path validation");
      },
      cwd,
      env: {},
      placement: "window",
      parentActor: "lead:1",
      readOnly: true,
      writablePaths: [cwd],
    }), /overlaps/);
  } finally {
    rmSync(brief, { force: true });
    rmSync(hooks, { force: true });
    rmSync(privateTmp, { recursive: true, force: true });
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM agents WHERE name = ?").get("invalid-writable-paths").n, 0);
  assert.equal(callbackAgentId, undefined);
  assert.equal(existsSync(brief), false);
  assert.equal(existsSync(privateTmp), false);
  assert.equal(existsSync(hooks), false);
  assert.throws(() => tmux("has-session", "-t", `=${sessionName()}`));
});

it("read-only launches without writable paths store the exact legacy JSON bytes", () => {
  const extraArgs = ["--effort", "medium"];
  let stored;
  assert.throws(() => launchAgent({
    projectId,
    projectName: "writable-paths-test",
    projectPath: dirs.projectDir,
    name: "omitted-writable-paths",
    kind: "agent",
    commandString: ({ agentId }) => {
      stored = db.prepare("SELECT extra_args FROM agents WHERE id = ?").get(agentId).extra_args;
      throw new Error("stop after reading inserted launch options");
    },
    cwd: dirs.projectDir,
    env: {},
    placement: "window",
    parentActor: "lead:1",
    extraArgs,
    readOnly: true,
  }), /stop after reading inserted launch options/);
  assert.equal(stored, JSON.stringify({ args: extraArgs, read_only: true }));
});
