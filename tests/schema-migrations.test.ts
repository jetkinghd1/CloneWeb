// Schema ↔ migration gate (2026-11-28): production tables are
// provisioned ONLY by the numbered SQL files in drizzle/ +
// drizzle/meta/_journal.json — the platform's migrator replays
// them in journal order (the app DB carries __drizzle_migrations
// bookkeeping). Build 6 shipped two new drizzle tables
// (verification_jobs, app_pairing) with NO migration file, so
// every action touching them failed on the live DB while the
// sandbox suite stayed green (no test touched a real DB).
// This gate makes that class unshippable: it replays ALL
// migrations into an in-memory SQLite database and diffs the
// result — table names AND column names — against the drizzle
// schema the actions actually query, and it checks the journal
// and the SQL files name exactly the same migration set.
import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { getTableColumns, getTableName, isTable } from "drizzle-orm";
import * as schema from "../server/src/schema";

async function migrationFiles(): Promise<{ tag: string; sql: string }[]> {
  const { readdir } = await import("node:fs/promises");
  const names = (await readdir("drizzle"))
    .filter((n) => n.endsWith(".sql"))
    .sort();
  const out: { tag: string; sql: string }[] = [];
  for (const name of names) {
    out.push({
      tag: name.replace(/\.sql$/, ""),
      sql: await Bun.file(`drizzle/${name}`).text(),
    });
  }
  return out;
}

describe("schema ↔ migration gate", () => {
  test("journal and SQL files name exactly the same migrations, in order", async () => {
    const journal = JSON.parse(
      await Bun.file("drizzle/meta/_journal.json").text(),
    ) as { entries: { idx: number; tag: string }[] };
    const files = await migrationFiles();
    expect(journal.entries.map((e) => e.tag)).toEqual(
      files.map((f) => f.tag),
    );
    expect(journal.entries.map((e) => e.idx)).toEqual(
      files.map((_, i) => i),
    );
  });

  test("replaying all migrations yields every schema table with every schema column", async () => {
    const files = await migrationFiles();
    const db = new Database(":memory:");
    for (const f of files) {
      for (const stmt of f.sql.split("--> statement-breakpoint")) {
        const s = stmt.trim();
        if (s) db.exec(s);
      }
    }
    const tables = new Map<string, Set<string>>();
    const tableRows = db
      .query("SELECT name FROM sqlite_master WHERE type='table'")
      .all() as { name: string }[];
    for (const { name } of tableRows) {
      const cols = db.query(`PRAGMA table_info(${name})`).all() as {
        name: string;
      }[];
      tables.set(name, new Set(cols.map((c) => c.name)));
    }
    let checked = 0;
    for (const value of Object.values(schema)) {
      if (!isTable(value)) continue;
      const tableName = getTableName(value);
      const migrated = tables.get(tableName);
      expect(
        migrated,
        `schema table "${tableName}" has no migration — production will not have it`,
      ).toBeDefined();
      const expectedCols = Object.values(getTableColumns(value)).map(
        (c) => c.name,
      );
      for (const col of expectedCols) {
        expect(
          migrated!.has(col),
          `schema column "${tableName}.${col}" missing from the migrated table`,
        ).toBe(true);
      }
      checked += 1;
    }
    expect(checked).toBeGreaterThanOrEqual(7);
    db.close();
  });
});
