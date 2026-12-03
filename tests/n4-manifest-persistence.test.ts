// N4 (Class A pre-verify batch, Build Scope Closure) — the
// Companion manifest pulled during a verification run must
// DURABLY upsert into source_manifests, so a later
// getSourceBehaviorManifest returns the NEW capture.
//
// Root cause (audit 2026-12-02): saveSourceBehaviorManifest's
// request cap (500,000 chars) dated from the 1.13.0 era, when a
// manifest was ~15KB of behavior data. Since Companion 1.14.0 the
// manifest object carries the ingestion payload (renderedHtml up
// to 6M + stylesheets up to 12×600K + productJs up to 2M), so
// every 1.14.0+ save was rejected by the request schema and the
// editor's fire-and-forget .catch(() => {}) swallowed it — the
// table stayed frozen at 1.13.0 while reports ran on the
// in-memory bridge copy.
//
// This test drives the REAL action definitions (request schema +
// handler) against an in-memory DB provisioned by replaying the
// numbered drizzle migrations — the same provisioning the
// platform performs — never the production app.db.
import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { Actions } from "../server/src/actions";
import * as schema from "../server/src/schema";

function provisionedDb() {
  const sqlite = new Database(":memory:");
  const files = readdirSync("drizzle")
    .filter((n) => n.endsWith(".sql"))
    .sort();
  for (const name of files) {
    const sql = readFileSync(`drizzle/${name}`, "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) {
      const s = stmt.trim();
      if (s) sqlite.exec(s);
    }
  }
  return drizzle(sqlite, { schema });
}

const URL_UNDER_TEST = "https://shop.example/products/widget";

function manifestJson(companionVersion: string, payloadChars: number): string {
  const filler = "x".repeat(payloadChars);
  return JSON.stringify({
    url: URL_UNDER_TEST,
    companionVersion,
    probeContractVersion: "2.0",
    schemaVersion: "2.0",
    capturedAt: "2026-12-03T00:00:00.000Z",
    videos: [],
    // The 1.14.0+ ingestion payload fields, sized like a real
    // capture (a mid-size product page + one full stylesheet).
    renderedHtml: filler,
    resolvedStylesheets: [filler],
    sameOriginProductJs: null,
  });
}

async function saveManifest(
  db: ReturnType<typeof provisionedDb>,
  json: string,
): Promise<{ id: number }> {
  const action = Actions.saveSourceBehaviorManifest;
  // The runtime validates the request BEFORE the handler — this
  // parse is where the N4 rejection lived.
  const args = action.request.parse({ url: URL_UNDER_TEST, manifestJson: json });
  const ctx = { db: () => db } as never;
  return action.handler(ctx, args) as Promise<{ id: number }>;
}

async function getManifest(
  db: ReturnType<typeof provisionedDb>,
): Promise<{ companionVersion?: string; renderedHtml?: string } | null> {
  const action = Actions.getSourceBehaviorManifest;
  const ctx = { db: () => db } as never;
  const r = (await action.handler(ctx, { url: URL_UNDER_TEST })) as {
    manifest: { manifestJson: string } | null;
  };
  return r.manifest ? JSON.parse(r.manifest.manifestJson) : null;
}

describe("N4 — pulled Companion manifests persist durably", () => {
  test("a payload-carrying manifest (>500K) saved during a run is returned by get at the NEW version", async () => {
    const db = provisionedDb();
    // The pre-payload era: a small 1.13.0 manifest saves fine.
    const first = await saveManifest(db, manifestJson("1.13.0", 0));
    expect((await getManifest(db))?.companionVersion).toBe("1.13.0");
    // The 1.14.0+ shape: behavior + ingestion payload, well past
    // the old 500,000 cap (~1.3M chars here).
    const big = manifestJson("1.15.0", 700_000);
    expect(big.length).toBeGreaterThan(500_000);
    const second = await saveManifest(db, big);
    // Upsert, not a second row: same id, new contents.
    expect(second.id).toBe(first.id);
    const got = await getManifest(db);
    expect(got?.companionVersion).toBe("1.15.0");
    expect(got?.renderedHtml?.length).toBe(700_000);
  });

  test("counterfactual: the envelope still rejects an absurd payload — structured, at the Build 46 contract bound", async () => {
    // Build 46: the bound moved from a zod max (16M, masked by
    // the platform when it fired) into the handler, at the
    // shared contract's MANIFEST_JSON_MAX_CHARS (40M — the 2.0
    // capture envelope's own sum). A 17M manifest now SAVES
    // (it is a legitimate 2.0 envelope); a >40M one is refused
    // with the field/limit/actual named, and nothing is stored.
    const db = provisionedDb();
    const action = Actions.saveSourceBehaviorManifest;
    const big = manifestJson("2.0.1", 17_000_000);
    expect(big.length).toBeGreaterThan(16_000_000);
    const saved = (await action.handler(
      { db: () => db } as never,
      action.request.parse({ url: URL_UNDER_TEST, manifestJson: big }),
    )) as { ok: boolean; id: number };
    expect(saved.ok).toBe(true);
    expect(saved.id).toBeGreaterThan(0);
    const huge = manifestJson("2.0.1", 41_000_000);
    const refused = (await action.handler(
      { db: () => db } as never,
      action.request.parse({ url: URL_UNDER_TEST, manifestJson: huge }),
    )) as {
      ok: boolean;
      error: { field: string; limit: number; actual: number } | null;
    };
    expect(refused.ok).toBe(false);
    expect(refused.error?.field).toBe("manifestJson");
    expect(refused.error?.limit).toBe(40_000_000);
    expect(refused.error?.actual).toBe(huge.length);
  });

  test("an uncaptured URL still returns null", async () => {
    const db = provisionedDb();
    expect(await getManifest(db)).toBeNull();
  });
});
