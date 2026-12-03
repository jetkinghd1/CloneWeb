// Migrator-simulation gate (Build 44, Class A root-cause fix):
// the 2026-11-28 schema↔migration gate replays the SQL FILES
// directly, so it proves the files are right — but production
// is provisioned by drizzle's migrator, whose rule (sqlite-core
// dialect, drizzle-orm 0.45) is: snapshot the newest applied
// created_at ONCE, then apply only journal entries whose
// `when` (folderMillis) is GREATER than that snapshot. Build 43
// shipped journal idx 8 (0009_capture_vault_verdict) with
// when=1764813600000 — SMALLER than idx 6/7 (1796263355886/…887)
// because the entry was hand-written with a stale timestamp.
// The migrator therefore skipped 0009 on the Build 43 deploy
// and on every later deploy, silently: capture_vault existed
// in its 0007 shape, client_presence (0008) worked, and every
// vault SELECT naming the verdict columns failed live while
// CI stayed green. This gate runs the REAL migrator
// (drizzle-orm/bun-sqlite) in two phases for EVERY journal
// prefix — phase 1: only the first k entries exist (an older
// build's deploy); phase 2: the full journal (this build's
// deploy) — and requires the final DB to carry every schema
// table/column and one bookkeeping row per journal entry.
// A non-monotonic `when` anywhere makes some entry
// unreachable from some prefix, so this fails where the
// file-replay gate cannot.
import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { drizzle, type BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { getTableColumns, getTableName, isTable } from "drizzle-orm";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as schema from "../server/src/schema";

type JournalEntry = { idx: number; when: number; tag: string };
type Journal = { version: string; dialect: string; entries: JournalEntry[] };

const journal = JSON.parse(
  readFileSync("drizzle/meta/_journal.json", "utf8"),
) as Journal;

/** A migrations folder holding only the first `count` journal
 *  entries — what an older build's deploy would have seen. */
function prefixFolder(count: number): string {
  const dir = mkdtempSync(join(tmpdir(), "csp-mig-sim-"));
  cpSync("drizzle", dir, { recursive: true });
  const j = JSON.parse(readFileSync(join(dir, "meta/_journal.json"), "utf8")) as Journal;
  j.entries = j.entries.slice(0, count);
  writeFileSync(join(dir, "meta/_journal.json"), JSON.stringify(j, null, 2));
  return dir;
}

function shapeOf(db: Database): Map<string, Set<string>> {
  const tables = new Map<string, Set<string>>();
  const rows = db
    .query("SELECT name FROM sqlite_master WHERE type='table'")
    .all() as { name: string }[];
  for (const { name } of rows) {
    const cols = db.query(`PRAGMA table_info(${name})`).all() as {
      name: string;
    }[];
    tables.set(name, new Set(cols.map((c) => c.name)));
  }
  return tables;
}

function missingShape(db: Database): string[] {
  const tables = shapeOf(db);
  const missing: string[] = [];
  for (const value of Object.values(schema)) {
    if (!isTable(value)) continue;
    const tableName = getTableName(value);
    const migrated = tables.get(tableName);
    if (!migrated) {
      missing.push(`table ${tableName}`);
      continue;
    }
    for (const col of Object.values(getTableColumns(value))) {
      if (!migrated.has(col.name)) missing.push(`${tableName}.${col.name}`);
    }
  }
  return missing;
}

describe("migrator simulation — incremental deploys reach the schema", () => {
  test("journal `when` values are strictly increasing (the migrator's reachability rule)", () => {
    for (let i = 1; i < journal.entries.length; i++) {
      const prev = journal.entries[i - 1]!;
      const cur = journal.entries[i]!;
      expect(
        cur.when > prev.when,
        `journal idx ${cur.idx} (${cur.tag}) when=${cur.when} must exceed idx ${prev.idx} (${prev.tag}) when=${prev.when} — the drizzle migrator only applies entries newer than the newest applied created_at, so this entry would be silently skipped in production`,
      ).toBe(true);
    }
  });

  test("for every prefix deploy, a second deploy with the full journal applies ALL entries and yields the full schema shape", () => {
    const total = journal.entries.length;
    for (let k = 0; k < total; k++) {
      const raw = new Database(":memory:");
      const db: BunSQLiteDatabase = drizzle(raw);
      const phase1 = prefixFolder(k);
      const phase2 = prefixFolder(total);
      try {
        // Phase 1: an older build deploys with only the first
        // k migrations in existence.
        migrate(db, { migrationsFolder: phase1 });
        // Phase 2: this build deploys with the full journal —
        // the migrator must pick up every remaining entry.
        migrate(db, { migrationsFolder: phase2 });
      } finally {
        rmSync(phase1, { recursive: true, force: true });
        rmSync(phase2, { recursive: true, force: true });
      }
      const applied = raw
        .query("SELECT COUNT(*) AS n FROM __drizzle_migrations")
        .get() as { n: number };
      expect(
        applied.n,
        `prefix k=${k}: migrator applied ${applied.n}/${total} migrations — an entry was skipped (non-monotonic journal when)`,
      ).toBe(total);
      expect(
        missingShape(raw),
        `prefix k=${k}: production-shaped DB is missing schema shape`,
      ).toEqual([]);
      raw.close();
    }
  }, 60_000);
});
