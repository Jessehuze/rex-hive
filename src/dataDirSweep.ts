import { readdirSync, lstatSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { dataDir, db } from "./db.js";

const SWEEP_INTERVAL_MS = 10 * 60 * 1000;
const HOOKS_MIN_AGE_MS = 10 * 60 * 1000;
let lastSweepAt: number | null = null;

export function sweepDataDirFiles(nowMs = Date.now()): void {
  if (lastSweepAt !== null && nowMs - lastSweepAt < SWEEP_INTERVAL_MS) return;
  lastSweepAt = nowMs;

  let names: string[];
  try {
    names = readdirSync(dataDir);
  } catch {
    return;
  }

  for (const name of names) {
    const hooks = /^worker-(\d+)-hooks\.json$/.exec(name);
    const handoff = /^lead-handoff-(\d+)\.log$/.exec(name);
    if (!hooks && !handoff) continue;

    const id = Number((hooks ?? handoff)![1]);
    if (!Number.isSafeInteger(id)) continue;
    const path = join(dataDir, name);

    try {
      const info = lstatSync(path);
      if (!info.isFile() || info.isSymbolicLink()) continue;
      if (hooks && nowMs - info.mtimeMs < HOOKS_MIN_AGE_MS) continue;

      const eligible = hooks
        ? db.prepare("SELECT 1 AS hit FROM agents WHERE id = ? AND kind = 'agent' AND status = 'closed'").get(id)
        : db.prepare("SELECT 1 AS hit FROM lead_handoffs WHERE id = ? AND state = 'completed'").get(id);
      if (!eligible) continue;

      unlinkSync(path);
    } catch {
      // A failed candidate must not prevent the rest of the directory sweep.
    }
  }
}
