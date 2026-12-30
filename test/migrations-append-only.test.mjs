import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";

import { scratchDirs } from "./helpers.mjs";

const dirs = scratchDirs();
process.env.HIVE_DATA_DIR = dirs.dataDir;
const { db, MIGRATIONS } = await import("../dist/db.js");

if (!db.name.startsWith(dirs.dataDir)) throw new Error(`refusing: opened ${db.name}`);

const SHIPPED = [
  "058eaea448eddef2",
  "7ed0b31d338ea8c2",
  "c35667c2b6abe307",
  "d7f4cb37a8ccb60f",
  "4a05c3293b29174d",
  "3521fa90564350ed",
  "ebb872594bc1f403",
  "b1f121172b1d1339",
  "2846964360921060",
  "440b4a9f8176237e",
  "4e6c394b30f36fc8",
  "8b6cf7f340529b40",
  "1df238b984548edc",
  "0284c3d4d0606818",
  "50e5be93a3d2d3c1",
  "6b9cf9d6c8505ab2",
  "49abc04fba4bd1b6",
  "b18c8c60eb7474bb",
  "5b96b49adb3fd0b5",
  "39e3959be296ad71",
  "59dbf515aadccca6",
  "ee66e0fd9a707569",
  "5e816341d8d1d0c7",
  "3b030bc90113fcf2",
  "028363e574d3fe0f",
  "519a4e0b8b74c43f",
  "ea699bd7e918fa09",
  "3f322d6af6c0147d",
  "75d757454f283cd5",
  "4021b40fbf022799",
  "12aeab09e1f36797",
  "7b578d260ab037fb",
  "5bd03014166fe805",
  "d8f7d70c9b3beb73",
  "5d9bb5bca05bf311",
  "776dcb6fc0ab3ac8",
  "d1f076c392332f37",
  "08a409ddadb42342",
  "6b4142dc65f6de9d",
  "1d383258c7f20f71",
  "0daab25e0fc7e2c8",
  "1acfb6d8ef98561b",
  "c33d4dab459587c3",
  "eb59a7d3f4851eb5",
  "fd2b3b6dc1ca73d8",
  "e3fb399f68b0b787",
  "48f7023ba8512413",
  "f1b1eb472f87051c",
  "62f1b61a89654979",
  "55ecf1e9425d5971",
  "9014d3cc2ecd6441",
  "b4283d4134b39ea2"
];

const hash = (sql) => createHash("sha256").update(sql).digest("hex").slice(0, 16);

describe("MIGRATIONS is append-only", () => {
  it("keeps every shipped entry byte-identical at the version a store recorded it under", () => {
    const drifted = SHIPPED.flatMap((pinned, i) => {
      const actual = MIGRATIONS[i] === undefined ? "missing" : hash(MIGRATIONS[i]);
      return actual === pinned ? [] : [`v${i + 1}: pinned ${pinned}, now ${actual}`];
    });
    assert.deepEqual(
      drifted,
      [],
      "a shipped migration moved or changed. Stores record migrations by index, so a store that already " +
        "applied that version never re-runs it, and one that did not runs whatever now sits there. Put the " +
        "entry back and add your change as a NEW entry at the end. Never edit a hash in SHIPPED.",
    );
  });

  it("pins a hash for every entry, so a new migration lands here as one appended line", () => {
    assert.equal(
      MIGRATIONS.length,
      SHIPPED.length,
      `append to SHIPPED, in order: ${MIGRATIONS.slice(SHIPPED.length).map((s) => JSON.stringify(hash(s))).join(", ")}`,
    );
  });

  it("migration 35 adds only the nullable delivered_by column to wakes", () => {
    assert.equal(MIGRATIONS[34], "ALTER TABLE wakes ADD COLUMN delivered_by TEXT;");
  });

  it("migration 45 recreates the handoff fence with the grace-start ceiling", () => {
    const migration = MIGRATIONS[44];
    assert.match(migration, /^\s*DROP TRIGGER fence_handoff_held_claim;/);
    assert.match(migration, /CREATE TRIGGER fence_handoff_held_claim/);
    assert.match(migration, /h\.grace_started_at IS NOT NULL/);
    assert.match(migration, /julianday\('now'\) - julianday\(h\.grace_started_at\).*< 900/s);
  });

  it("migration 46 adds the worker recovery marker", () => {
    assert.match(MIGRATIONS[45], /ALTER TABLE agents ADD COLUMN recovery_state/);
    assert.match(MIGRATIONS[45], /DEFAULT ''/);
    assert.match(MIGRATIONS[45], /'pending', 'excluded'/);
  });

  it("migration 47 adds the per-agent usage-limit table", () => {
    assert.match(MIGRATIONS[46], /CREATE TABLE agent_usage_limits/);
    assert.match(MIGRATIONS[46], /continue_claimed_at TEXT/);
  });

  it("migration 48 appends only fork lineage columns", () => {
    const migration = MIGRATIONS[47];
    assert.match(migration, /ALTER TABLE agents ADD COLUMN forked_from_agent_id INTEGER REFERENCES agents\(id\);/);
    assert.match(migration, /ALTER TABLE agents ADD COLUMN forked_from_session_id TEXT NOT NULL DEFAULT '';/);
    assert.equal((migration.match(/ALTER TABLE/g) ?? []).length, 2);
  });

  it("migration 52 adds the nullable minting build stamp to wakes", () => {
    assert.equal(MIGRATIONS[51], "ALTER TABLE wakes ADD COLUMN minted_by TEXT;");
  });
});
