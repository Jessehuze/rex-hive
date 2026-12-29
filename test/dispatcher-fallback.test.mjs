import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";
import { after, describe, it } from "node:test";
import { assertScratchStore, isolateTmux, scratchDirs } from "./helpers.mjs";

const { cleanup: cleanupTmux } = isolateTmux("dispatcher fallback tests");
const dirs = scratchDirs();
process.env.HIVE_DATA_DIR = dirs.dataDir;
await assertScratchStore();
const REPO = new URL("..", import.meta.url).pathname;

const tmp = mkdtempSync(join(tmpdir(), "hive-dispatcher-fallback-"));
after(() => {
  cleanupTmux();
  rmSync(tmp, { recursive: true, force: true });
});
const work = join(tmp, "work dir's name");
mkdirSync(work, { recursive: true });
const { dispatcherScript, dispatcherScriptForCandidates, readDispatcher } = await import("../dist/dispatcher.js");

function quote(value) {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

function writeExecutable(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  chmodSync(path, 0o755);
  return path;
}

function fixture({ pinned = join(tmp, "gone node"), cli = join(work, "cli.js"), candidates = [] } = {}) {
  const probe = join(dirname(cli), "abiProbe.js");
  mkdirSync(dirname(cli), { recursive: true });
  writeFileSync(probe, `process.stdout.write(JSON.stringify({ ok: process.env.HIVE_PROBE_OK === "yes" }) + "\\n");\n`);
  writeFileSync(cli, `process.stdout.write(JSON.stringify({ args: process.argv.slice(2), pid: process.pid }) + "\\n"); process.exitCode = Number(process.env.CLI_EXIT || 0);\n`);
  const shim = join(tmp, `hive-${Math.random().toString(16).slice(2)}`);
  writeExecutable(shim, dispatcherScriptForCandidates(pinned, cli, candidates));
  return { shim, pinned, cli, probe };
}

function run(shim, args = [], env = {}, shell = "/bin/sh") {
  return spawnSync(shell, [shim, ...args], {
    cwd: work,
    encoding: "utf8",
    env: { HOME: tmp, PATH: "/no-node", CLI_EXIT: "7", HIVE_PROBE_OK: "yes", ...env },
  });
}

function nodeWrapper(path, probeOk, actual = process.execPath) {
  return writeExecutable(
    path,
    `#!/bin/sh\nif [ "$1" = ${quote(join(work, "abiProbe.js"))} ]; then printf '%s\\n' '{"ok":${probeOk}}'; exit 0; fi\nexec ${quote(actual)} "$@"\n`,
  );
}

describe("the hive shim's interpreter fallback", () => {
  it("a working pin execs directly and prints nothing", () => {
    const cli = join(work, "direct-cli.js");
    writeFileSync(cli, `process.stdout.write(JSON.stringify({ args: process.argv.slice(2), pid: process.pid }) + "\\n"); process.exitCode = 7;\n`);
    const shim = join(tmp, "direct-hive");
    writeExecutable(shim, dispatcherScript(process.execPath, cli));
    const result = run(shim, ["argument with spaces", "quote'argument"]);
    const value = JSON.parse(result.stdout);

    assert.equal(result.status, 7);
    assert.equal(value.pid, result.pid, "the shell must exec the pinned Node directly");
    assert.deepEqual(value.args, ["argument with spaces", "quote'argument"]);
    assert.equal(result.stderr, "");

    const generated = dispatcherScript(process.execPath, cli);
    assert.ok(generated.indexOf("/opt/homebrew/bin/node") < generated.indexOf("/usr/local/bin/node"), generated);
    assert.ok(generated.indexOf("/usr/local/bin/node") < generated.indexOf("/usr/bin/node"), generated);
  });

  it("a candidate that cannot load the addon is skipped", () => {
    const bad = nodeWrapper(join(tmp, "bad candidate", "node"), false);
    const goodPath = join(tmp, "good candidate's node");
    nodeWrapper(goodPath, true);
    const { shim, pinned } = fixture({ candidates: [bad, goodPath] });
    const result = run(shim, ["argument with spaces", "quote'argument"]);
    const value = JSON.parse(result.stdout);

    assert.equal(result.status, 7);
    assert.equal(value.pid, result.pid, "fallback must exec the selected Node in place");
    assert.deepEqual(value.args, ["argument with spaces", "quote'argument"]);
    assert.equal(result.stderr.trim().split("\n").length, 1, result.stderr);
    assert.match(result.stderr, /pinned Node .* is unavailable/);
    assert.ok(result.stderr.includes(pinned), result.stderr);
    assert.ok(result.stderr.includes(quote(goodPath)), result.stderr);
    assert.ok(result.stderr.includes(`${quote(goodPath)} ${quote(join(work, "cli.js"))} setup`), result.stderr);
  });

  it("a shim whose node is gone runs under the first node that loads the addon", () => {
    const goodPath = nodeWrapper(join(tmp, "first loadable node"), true);
    const { shim } = fixture({ candidates: [goodPath] });
    const result = run(shim);
    assert.equal(result.status, 7);
    assert.ok(result.stderr.includes(quote(goodPath)), result.stderr);
    assert.equal(JSON.parse(result.stdout).pid, result.pid);
  });

  it("arguments with spaces and the exit status survive the fallback", () => {
    const goodPath = nodeWrapper(join(tmp, "fallback args node"), true);
    const { shim } = fixture({ candidates: [goodPath] });
    const args = ["argument with spaces", "quote'argument"];
    const result = run(shim, args, { CLI_EXIT: "23" });
    assert.equal(result.status, 23);
    assert.deepEqual(JSON.parse(result.stdout).args, args);
  });

  it("tries PATH's node before the fixed fallback paths", () => {
    const fromPath = nodeWrapper(join(tmp, "path with space", "node"), true);
    const fixed = nodeWrapper(join(tmp, "fixed node"), true);
    const { shim } = fixture({ candidates: [fixed] });
    const result = run(shim, [], { PATH: dirname(fromPath) });
    assert.equal(result.status, 7);
    assert.ok(result.stderr.includes(fromPath), result.stderr);
    assert.ok(!result.stderr.includes(fixed), result.stderr);
  });

  it("skips a directory named node on PATH and continues to the next candidate", () => {
    const nodeDir = join(tmp, "node directory", "node");
    mkdirSync(nodeDir, { recursive: true });
    const good = nodeWrapper(join(tmp, "after directory node"), true);
    const { shim } = fixture({ candidates: [good] });
    const result = run(shim, [], { PATH: dirname(nodeDir) });
    assert.equal(result.status, 7);
    assert.ok(result.stderr.includes(quote(good)), result.stderr);
  });

  it("no usable node prints the repair and exits 127", () => {
    const { shim, cli } = fixture();
    const result = run(shim, [], { PATH: "" });
    assert.equal(result.status, 127);
    assert.match(result.stderr, /no Node could load the addon/);
    assert.ok(result.stderr.includes(`${quote("<Node that can load the addon>")} ${quote(cli)} setup`), result.stderr);
  });

  it("a global install that went with its node prints the reinstall and re-pin", () => {
    const globalCli = join(tmp, "global/node_modules/@cmgmyr/hive/dist/cli.js");
    const probe = join(dirname(globalCli), "abiProbe.js");
    mkdirSync(dirname(globalCli), { recursive: true });
    writeFileSync(probe, `process.stdout.write('{"ok":true}\\n');\n`);
    const good = nodeWrapper(join(tmp, "available node"), true);
    const shim = join(tmp, "missing-global-hive");
    writeExecutable(shim, dispatcherScriptForCandidates(join(tmp, "gone node"), globalCli, [good]));
    const result = run(shim);

    assert.equal(result.status, 127);
    assert.match(result.stderr, /pinned hive cli is gone/);
    assert.match(result.stderr, /npm install -g @cmgmyr\/hive@latest/);
    assert.match(result.stderr, /"\$\(command -v node\)" "\$\(npm root -g\)\/\@cmgmyr\/hive\/dist\/cli\.js" setup/);
    assert.doesNotMatch(result.stderr, /using .* available node/);
  });

  it("a checkout that is gone is named", () => {
    const checkoutCli = join(tmp, "removed-checkout", "dist", "cli.js");
    const probe = join(dirname(checkoutCli), "abiProbe.js");
    mkdirSync(dirname(checkoutCli), { recursive: true });
    writeFileSync(probe, `process.stdout.write('{"ok":true}\\n');\n`);
    const good = nodeWrapper(join(tmp, "checkout candidate"), true);
    const shim = join(tmp, "missing-checkout-hive");
    writeExecutable(shim, dispatcherScriptForCandidates(join(tmp, "gone node"), checkoutCli, [good]));
    const result = run(shim);
    assert.equal(result.status, 127);
    assert.ok(result.stderr.includes(checkoutCli), result.stderr);
    assert.match(result.stderr, /Rebuild there with npm run build/);
    assert.match(result.stderr, /run setup from a checkout that exists/);
  });

  it("uses the real abiProbe.js before recovering hive under another Node", () => {
    const realCli = join(REPO, "dist", "cli.js");
    const shim = join(tmp, "real-addon-hive");
    writeExecutable(shim, dispatcherScriptForCandidates(join(tmp, "gone real node"), realCli, []));
    const result = spawnSync("/bin/sh", [shim, "status"], {
      cwd: work,
      encoding: "utf8",
      env: {
        HOME: dirs.tmp,
        PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
        HIVE_DATA_DIR: dirs.dataDir,
        HIVE_BIN_DIR: join(dirs.tmp, "bin"),
        HIVE_AUTO_ATTACH: "0",
        TMUX_TMPDIR: process.env.TMUX_TMPDIR,
      },
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /Nothing running|agent|todo/);
    assert.match(result.stderr, /using .*; re-pin with/);
  });

  it("the reader parses both shim generations", () => {
    const pin = join(tmp, "pinned node");
    const cli = join(work, "compat-cli.js");
    const shim = join(tmp, "compat-hive");
    writeExecutable(shim, dispatcherScript(pin, cli));
    const parsed = readDispatcher(shim);
    assert.deepEqual({ node: parsed.node, cli: parsed.cli }, { node: pin, cli });
    assert.equal((readFileSync(shim, "utf8").match(/^exec '(.*)' '(.*)' "\$@"$/gm) ?? []).length, 1);

    const oldShim = join(tmp, "old-generation-hive");
    writeExecutable(oldShim, `#!/bin/sh\n# hive dispatcher\nexec '${pin}' '${cli}' "$@"\n`);
    const oldParsed = readDispatcher(oldShim);
    assert.deepEqual({ node: oldParsed.node, cli: oldParsed.cli }, { node: pin, cli });
  });

  it("runs the fallback under dash when dash is installed", { skip: !existsSync("/bin/dash") }, () => {
    const good = nodeWrapper(join(tmp, "dash node"), true);
    const { shim } = fixture({ candidates: [good] });
    const result = run(shim, ["dash argument"], {}, "/bin/dash");
    assert.equal(result.status, 7);
    assert.deepEqual(JSON.parse(result.stdout).args, ["dash argument"]);
  });
});
