import assert from "node:assert/strict";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export async function withHomebrewNode(run) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hive-homebrew-node-")));
  const cellar = join(root, "Cellar", "node", "26.15.1", "bin", "node");
  const stable = join(root, "bin", "node");
  mkdirSync(dirname(cellar), { recursive: true });
  mkdirSync(dirname(stable), { recursive: true });
  copyFileSync(process.execPath, cellar);
  chmodSync(cellar, 0o755);
  const sourceLib = join(dirname(dirname(realpathSync(process.execPath))), "lib");
  if (existsSync(sourceLib)) symlinkSync(sourceLib, join(dirname(dirname(cellar)), "lib"), "dir");
  symlinkSync(cellar, stable);
  const descriptor = Object.getOwnPropertyDescriptor(process, "execPath");
  try {
    Object.defineProperty(process, "execPath", { ...descriptor, value: cellar });
    assert.notEqual(stable, process.execPath);
    return await run({ root, cellar, stable });
  } finally {
    Object.defineProperty(process, "execPath", descriptor);
    rmSync(root, { recursive: true, force: true });
  }
}
