// Build 46 — vault payload contract: one bound set, named
// violations, per-URL sync outcomes.
//
// Production evidence (Build 45's first Sync, 2026-12-03):
// Steppillow saved; Stepprs died inside saveVaultCapture
// with the platform's masked "Something went wrong";
// CloudSole + FeetyFirst got a GUESSED reason text. The
// chain had three independent defects: (1) the bridge's
// /manifest route capped bodies at the 1.x-era 5MB while a
// CAPTURE_SCHEMA_V2 manifest legitimately weighs more, so
// fresh manifests were 413'd before the app ever saw them;
// (2) a STALE manifest already sitting in the bridge store
// short-circuited the fresh-capture path and fed an
// out-of-contract payload (1.x sheet sizes / an error
// manifest's empty HTML) into the action's zod schema,
// whose rejection the platform masks; (3) the capture caps
// and the action caps were hand-matched literal pairs, and
// the geometry walk silently truncated at 4,000 entries.
import { describe, expect, test } from "bun:test";
import { Actions } from "../server/src/actions";
import {
  MANIFEST_JSON_MAX_CHARS,
  MANIFEST_POST_MAX_BYTES,
  VAULT_CAPS,
  vaultArgsFromManifest,
  vaultPayloadViolation,
} from "../client/src/vault-contract";
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { readdirSync, readFileSync } from "node:fs";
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

const URL_UNDER_TEST = "https://stepprs.com/products/massage";

describe("Build 46 — the bounds live in ONE contract", () => {
  test("capture.js literals equal the contract constants", async () => {
    const cap = await Bun.file("tools/chrome-companion/capture.js").text();
    expect(cap).toContain(`html.length > ${VAULT_CAPS.htmlMaxChars}`);
    expect(cap).toContain(`out.length >= ${VAULT_CAPS.geometryMaxEntries}`);
    expect(cap).toContain(`deltas.length < ${VAULT_CAPS.tickDeltasMax}`);
    expect(cap).toContain(`sheets.length < ${VAULT_CAPS.cssSheetsMax}`);
    expect(cap).toContain(`text.slice(0, ${VAULT_CAPS.cssSheetMaxChars})`);
    expect(cap).toContain(
      `text.length > ${VAULT_CAPS.productJsonMaxChars}`,
    );
    // Oversize/truncation are EXPLICIT payload markers.
    expect(cap).toContain("htmlOversize");
    expect(cap).toContain("geometryTruncated");
  });

  test("bridge.ps1 /manifest bound equals MANIFEST_POST_MAX_BYTES", async () => {
    const ps1 = await Bun.file(
      "tools/local-preview-bridge/bridge.ps1",
    ).text();
    const at = ps1.indexOf("'/manifest'");
    expect(at).toBeGreaterThan(-1);
    const route = ps1.slice(at, at + 900);
    expect(route).toContain(`-gt ${MANIFEST_POST_MAX_BYTES}`);
    expect(MANIFEST_POST_MAX_BYTES).toBe(67_108_864);
    expect(MANIFEST_JSON_MAX_CHARS).toBe(40_000_000);
  });

  test("the SW reports per-URL outcomes and never posts an error manifest (source pins)", async () => {
    const sw = await Bun.file("tools/chrome-companion/sw.js").text();
    expect(sw).toContain("outcomes: outcomes");
    expect(sw).toContain('"capture_error: "');
    expect(sw).toContain('"manifest_post_failed: "');
    expect(sw).toContain('"capture_no_response"');
    expect(sw).toContain("manifest.captureError || !manifest.rawV2");
  });
});

describe("Build 46 — saveVaultCapture at Stepprs scale", () => {
  const fakeCtx = (db: ReturnType<typeof provisionedDb>) =>
    ({
      db: () => db,
      blobs: {
        put: async () => {},
        getUrl: async (k: string) => `https://blobs.invalid/${k}`,
      },
    }) as never;

  const base = {
    url: URL_UNDER_TEST,
    capturedCurrency: "USD",
    companionVersion: "2.0.3",
    capturedAtIso: "2026-12-03T04:00:00.000Z",
    cssBundle: [] as string[],
    shopifyProductJson: "{}",
    capturedViewport: { innerWidth: 1440, innerHeight: 900 },
    elementGeometryMap: [] as Record<string, unknown>[],
    tickDeltas: [] as Record<string, unknown>[],
  };

  test("the production case: 6.5M-char HTML (over the OLD 6M cap) now SAVES", async () => {
    const db = provisionedDb();
    const action = Actions.saveVaultCapture;
    const saved = (await action.handler(
      fakeCtx(db),
      action.request.parse({
        ...base,
        renderedHtml: "<html>" + "x".repeat(6_500_000) + "</html>",
        elementGeometryMap: Array.from({ length: 30_000 }, (_, i) => ({
          nid: i + 1,
        })),
        tickDeltas: Array.from({ length: 2_000 }, (_, i) => ({ nid: i + 1 })),
      }),
    )) as { ok: boolean; id: number };
    expect(saved.ok).toBe(true);
    expect(saved.id).toBeGreaterThan(0);
  });

  test("every over-cap field is refused BY NAME with limit + actual, never a masked throw", async () => {
    const db = provisionedDb();
    const action = Actions.saveVaultCapture;
    const cases: {
      mutate: (o: Record<string, unknown>) => void;
      field: string;
      limit: number;
      actual: number;
    }[] = [
      {
        mutate: (o) => {
          o.renderedHtml = "";
        },
        field: "renderedHtml",
        limit: 1,
        actual: 0,
      },
      {
        mutate: (o) => {
          o.renderedHtml = "x".repeat(VAULT_CAPS.htmlMaxChars + 1);
        },
        field: "renderedHtml",
        limit: VAULT_CAPS.htmlMaxChars,
        actual: VAULT_CAPS.htmlMaxChars + 1,
      },
      {
        mutate: (o) => {
          o.cssBundle = ["y".repeat(VAULT_CAPS.cssSheetMaxChars + 1)];
        },
        field: "cssBundle.0",
        limit: VAULT_CAPS.cssSheetMaxChars,
        actual: VAULT_CAPS.cssSheetMaxChars + 1,
      },
      {
        mutate: (o) => {
          o.cssBundle = Array.from(
            { length: VAULT_CAPS.cssSheetsMax + 1 },
            () => "y",
          );
        },
        field: "cssBundle",
        limit: VAULT_CAPS.cssSheetsMax,
        actual: VAULT_CAPS.cssSheetsMax + 1,
      },
      {
        mutate: (o) => {
          o.elementGeometryMap = Array.from(
            { length: VAULT_CAPS.geometryMaxEntries + 1 },
            (_, i) => ({ nid: i }),
          );
        },
        field: "elementGeometryMap",
        limit: VAULT_CAPS.geometryMaxEntries,
        actual: VAULT_CAPS.geometryMaxEntries + 1,
      },
      {
        mutate: (o) => {
          o.tickDeltas = Array.from(
            { length: VAULT_CAPS.tickDeltasMax + 1 },
            (_, i) => ({ nid: i }),
          );
        },
        field: "tickDeltas",
        limit: VAULT_CAPS.tickDeltasMax,
        actual: VAULT_CAPS.tickDeltasMax + 1,
      },
    ];
    for (const c of cases) {
      const args: Record<string, unknown> = {
        ...base,
        renderedHtml: "<html>ok</html>",
      };
      c.mutate(args);
      const r = (await action.handler(
        fakeCtx(db),
        action.request.parse(args),
      )) as {
        ok: boolean;
        error: { field: string; limit: number; actual: number } | null;
      };
      expect(r.ok).toBe(false);
      expect(r.error?.field).toBe(c.field);
      expect(r.error?.limit).toBe(c.limit);
      expect(r.error?.actual).toBe(c.actual);
    }
  });
});

describe("Build 46 — vaultArgsFromManifest: stale manifests become fresh-capture work, with the reason kept", () => {
  test("an error manifest yields a capture_error violation", () => {
    const r = vaultArgsFromManifest(
      { captureError: "boom on page", rawV2: null },
      URL_UNDER_TEST,
    );
    expect("violation" in r && r.violation.reason).toContain(
      "capture_error: boom on page",
    );
  });

  test("htmlOversize yields a named renderedHtml violation", () => {
    const r = vaultArgsFromManifest(
      { rawV2: { htmlOversize: true, renderedHtml: null } },
      URL_UNDER_TEST,
    );
    expect("violation" in r && r.violation.field).toBe("renderedHtml");
  });

  test("a legacy manifest with a 700K sheet (the Stepprs stale-manifest shape) violates cssBundle.0", () => {
    const r = vaultArgsFromManifest(
      {
        renderedHtml: "<html>ok</html>",
        resolvedStylesheets: ["y".repeat(700_000)],
        sameOriginProductJs: "{}",
      },
      URL_UNDER_TEST,
    );
    expect("violation" in r && r.violation.field).toBe("cssBundle.0");
  });

  test("a valid 2.0 manifest converts and passes the shared validator", () => {
    const r = vaultArgsFromManifest(
      {
        companionVersion: "2.0.3",
        capturedAt: "2026-12-03T04:00:00.000Z",
        rawV2: {
          capturedCurrency: "USD",
          renderedHtml: "<html>ok</html>",
          cssBundle: ["a{}"],
          shopifyProductJson: "{}",
          viewport: { w: 1440, h: 900 },
          elementGeometryMap: [{ nid: 1 }],
          tickDeltas: [],
        },
      },
      URL_UNDER_TEST,
    );
    expect("args" in r).toBe(true);
    if ("args" in r) {
      expect(r.args.capturedViewport).toEqual({
        innerWidth: 1440,
        innerHeight: 900,
      });
      expect(vaultPayloadViolation(r.args)).toBeNull();
    }
  });
});
