// Build 43 — WS2 (Cloud Capture Vault) + WS3 (Presence
// Preflight) proofs.
//
// (i) A draft builds from a vault fixture with ZERO HTTP
// requests to the store: the fixture URL lives on an
// unroutable .invalid host, the payload carries no remote
// media (so even the capture-time mirror has nothing to
// fetch), and the draft's content can only have come from the
// stored payload — the deterministic builder never fetches.
// (ii) The preflight refuses with the EXACT reason: each
// blocker state maps to its named reason, and
// queueVerificationJob throws PREFLIGHT_NOT_READY: <reason>
// instead of queueing work that would silently expire.
//
// All actions are driven through their REAL definitions
// (request schema + handler) against an in-memory DB
// provisioned by replaying the numbered drizzle migrations —
// never the production app.db.
import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { readdirSync, readFileSync } from "node:fs";
import {
  Actions,
  evaluatePreflight,
  VAULT_TTL_MS,
} from "../server/src/actions";
import * as schema from "../server/src/schema";
import {
  blankForm,
  UNKNOWN_ACCENT_HEX,
  type CloneForm,
} from "../client/src/clone-shared";
import { buildPreviewHtml } from "../client/src/export";
import { checkoutCtaLiquid } from "../client/src/shopify-export";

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

type Db = ReturnType<typeof provisionedDb>;

function fakeCtx(db: Db) {
  return {
    db: () => db,
    blobs: {
      put: async () => {},
      getUrl: async (k: string) => `https://blobs.invalid/${k}`,
    },
    invalidateQueries: () => {},
  } as never;
}

const URL_UNDER_TEST = "https://store.invalid/products/widget-pro";

const FIXTURE_HTML = `<!doctype html><html><head><title>Widget Pro — Store</title></head>
<body><main>
<h1>Widget Pro</h1>
<p class="price">$42.00</p>
<section><h2>Key Features</h2><p>Feather light build.</p></section>
</main></body></html>`;

const FIXTURE_PRODUCT_JSON = JSON.stringify({
  id: 987,
  title: "Widget Pro",
  vendor: "VaultBrand",
  handle: "widget-pro",
  price: 4200,
  compare_at_price: 8400,
  variants: [{ id: 1, title: "Default", price: 4200, compare_at_price: 8400 }],
  images: [],
  options: [],
});

async function saveFixture(db: Db, capturedAtIso?: string) {
  const action = Actions.saveVaultCapture;
  const args = action.request.parse({
    url: URL_UNDER_TEST,
    capturedCurrency: "USD",
    companionVersion: "2.0.0",
    capturedAtIso,
    renderedHtml: FIXTURE_HTML,
    cssBundle: ["h1{font-size:32px}"],
    shopifyProductJson: FIXTURE_PRODUCT_JSON,
    elementGeometryMap: [{ nid: 1, tag: "H1" }],
    tickDeltas: [],
  });
  return action.handler(fakeCtx(db), args) as Promise<{
    id: number;
    expiresAt: string;
    mirrored: number;
    mirrorFailed: number;
  }>;
}

describe("Build 43 WS2 — Cloud Capture Vault", () => {
  test("(i) a draft builds from the vault fixture with zero store HTTP", async () => {
    const db = provisionedDb();
    const saved = await saveFixture(db);
    expect(saved.id).toBeGreaterThan(0);
    // No remote media in the fixture → the capture-time mirror
    // had nothing to fetch and nothing failed.
    expect(saved.mirrored).toBe(0);
    expect(saved.mirrorFailed).toBe(0);
    const built = (await Actions.buildDraftFromVault.handler(
      fakeCtx(db),
      Actions.buildDraftFromVault.request.parse({ url: URL_UNDER_TEST }),
    )) as { id: number; pageTitle: string; draft: Record<string, unknown> };
    expect(built.id).toBeGreaterThan(0);
    // Content provenance: only the stored payload can explain
    // these values (the store host does not resolve at all).
    expect(built.draft.productName).toBe("Widget Pro");
    expect(built.draft.brand).toBe("VaultBrand");
    expect(built.draft.price).toBe("42");
    // Provenance stamp: the draft names its vault capture.
    expect(built.draft.vaultCaptureId).toBe(saved.id);
    expect(typeof built.draft.vaultCapturedAt).toBe("string");
    expect((built.draft.vaultCapturedAt as string).length).toBeGreaterThan(0);
  });

  test("an expired vault entry refuses the build and hides its payload", async () => {
    const db = provisionedDb();
    const old = new Date(Date.now() - VAULT_TTL_MS - 60_000).toISOString();
    await saveFixture(db, old);
    const got = (await Actions.getVaultCapture.handler(
      fakeCtx(db),
      Actions.getVaultCapture.request.parse({ url: URL_UNDER_TEST }),
    )) as { entry: { expired: boolean } | null; payloadJson: string | null };
    expect(got.entry?.expired).toBe(true);
    expect(got.payloadJson).toBeNull();
    await expect(
      Actions.buildDraftFromVault.handler(
        fakeCtx(db),
        Actions.buildDraftFromVault.request.parse({ url: URL_UNDER_TEST }),
      ),
    ).rejects.toThrow("VAULT_EXPIRED");
  });

  test("a missing vault entry names VAULT_MISSING", async () => {
    const db = provisionedDb();
    await expect(
      Actions.buildDraftFromVault.handler(
        fakeCtx(db),
        Actions.buildDraftFromVault.request.parse({ url: URL_UNDER_TEST }),
      ),
    ).rejects.toThrow("VAULT_MISSING");
  });
});

describe("Build 43 WS3 — presence preflight", () => {
  const now = new Date("2026-12-03T02:00:00.000Z");
  const fresh = {
    updatedAt: new Date(now.getTime() - 5_000),
    companionVersion: "2.0.0",
    bridgeReachable: 1,
  };

  test("(ii) every blocker state maps to its exact reason", () => {
    expect(evaluatePreflight(null, now)).toEqual({
      ready: false,
      reason: "no_presence",
    });
    expect(
      evaluatePreflight(
        { ...fresh, updatedAt: new Date(now.getTime() - 31_000) },
        now,
      ),
    ).toEqual({ ready: false, reason: "presence_stale" });
    expect(
      evaluatePreflight({ ...fresh, companionVersion: "1.15.0" }, now),
    ).toEqual({ ready: false, reason: "companion_outdated" });
    expect(
      evaluatePreflight({ ...fresh, bridgeReachable: 0 }, now),
    ).toEqual({ ready: false, reason: "bridge_unreachable" });
    expect(evaluatePreflight(fresh, now)).toEqual({ ready: true, reason: "" });
  });

  test("(ii) queueVerificationJob refuses with PREFLIGHT_NOT_READY + the exact reason", async () => {
    const db = provisionedDb();
    const inserted = await db
      .insert(schema.analyses)
      .values({
        url: URL_UNDER_TEST,
        pageTitle: "Widget Pro",
        source: "html",
        formJson: "{}",
      })
      .returning({ id: schema.analyses.id });
    const analysisId = inserted[0]!.id;
    // No presence at all → no_presence.
    await expect(
      Actions.queueVerificationJob.handler(
        fakeCtx(db),
        Actions.queueVerificationJob.request.parse({ analysisId }),
      ),
    ).rejects.toThrow("PREFLIGHT_NOT_READY: no_presence");
    // A fresh heartbeat from an old Companion → companion_outdated.
    await Actions.reportClientPresence.handler(
      fakeCtx(db),
      Actions.reportClientPresence.request.parse({
        machineLabel: "test-machine",
        appBuildId: "43 · test",
        companionVersion: "1.15.0",
        bridgeReachable: true,
        bridgeBuildId: "2.3",
      }),
    );
    await expect(
      Actions.queueVerificationJob.handler(
        fakeCtx(db),
        Actions.queueVerificationJob.request.parse({ analysisId }),
      ),
    ).rejects.toThrow("PREFLIGHT_NOT_READY: companion_outdated");
    // Companion 2.0.0 + bridge up → the job queues.
    await Actions.reportClientPresence.handler(
      fakeCtx(db),
      Actions.reportClientPresence.request.parse({
        machineLabel: "test-machine",
        appBuildId: "43 · test",
        companionVersion: "2.0.0",
        bridgeReachable: true,
        bridgeBuildId: "2.3",
      }),
    );
    const queued = (await Actions.queueVerificationJob.handler(
      fakeCtx(db),
      Actions.queueVerificationJob.request.parse({ analysisId }),
    )) as { job: { state: string } };
    expect(queued.job.state).toBe("queued");
    // The readiness action agrees and reports the server build.
    const readiness = (await Actions.getPresenceReadiness.handler(
      fakeCtx(db),
      {},
    )) as { ready: boolean; reason: string; serverBuildId: string };
    expect(readiness.ready).toBe(true);
    expect(readiness.reason).toBe("");
    expect(readiness.serverBuildId.length).toBeGreaterThan(0);
  });
});

describe("Build 43 WS5 — N5 accent sentinel", () => {
  const opts = { showImageFrames: true, showVideoFrame: true };
  const sections = [{ id: "ugc", enabled: true }] as never;
  const ugc = [
    {
      url: "https://x.test/poster.jpg",
      alt: "",
      video: "https://x.test/v.mp4",
    },
  ];

  test("(iii) an UNMEASURED accent cannot leak #E4571D into render/export", () => {
    // Truly unmeasured: no accent on the form at all. The UGC
    // play button is the surface that historically hardcoded
    // its colour — it must paint the declared neutral now.
    const unmeasured: CloneForm = {
      ...blankForm(),
      accentHex: "",
      ugcImages: ugc,
    };
    const html = buildPreviewHtml(unmeasured, sections, opts);
    expect(html.toLowerCase()).not.toContain("#e4571d");
    expect(html).toContain(UNKNOWN_ACCENT_HEX);
    const cta = checkoutCtaLiquid(unmeasured);
    expect(cta.toLowerCase()).not.toContain("#e4571d");
    expect(cta).toContain(UNKNOWN_ACCENT_HEX);
    // And the blank form's own default IS the declared neutral.
    expect(blankForm().accentHex).toBe(UNKNOWN_ACCENT_HEX);
  });

  test("(iii) counterfactual: a MEASURED accent still renders verbatim", () => {
    const measured: CloneForm = {
      ...blankForm(),
      accentHex: "#123abc",
      ugcImages: ugc,
    };
    const html = buildPreviewHtml(measured, sections, opts);
    expect(html).toContain("#123ABC");
    expect(checkoutCtaLiquid(measured)).toContain("#123ABC");
  });
});
