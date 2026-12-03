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
    capturedViewport: { innerWidth: 1440, innerHeight: 900 },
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

describe("Build 43 amendment (Q2) — capturedViewport gate", () => {
  test("a capture narrower than 1024px (or without a viewport) is refused at Sync", async () => {
    const db = provisionedDb();
    const action = Actions.saveVaultCapture;
    const base = {
      url: URL_UNDER_TEST,
      capturedCurrency: "USD",
      companionVersion: "2.0.0",
      renderedHtml: FIXTURE_HTML,
      cssBundle: [],
      shopifyProductJson: FIXTURE_PRODUCT_JSON,
      elementGeometryMap: [],
      tickDeltas: [],
    };
    // Build 46: the refusal is a STRUCTURED return, not a
    // throw (a throw is masked by the platform into "Something
    // went wrong" — the failure this build exists to fix).
    const narrow = (await action.handler(
      fakeCtx(db),
      action.request.parse({
        ...base,
        capturedViewport: { innerWidth: 800, innerHeight: 900 },
      }),
    )) as {
      ok: boolean;
      error: { field: string; limit: number; actual: number; message: string } | null;
    };
    expect(narrow.ok).toBe(false);
    expect(narrow.error?.field).toBe("capturedViewport");
    expect(narrow.error?.actual).toBe(800);
    expect(narrow.error?.message).toContain("VAULT_VIEWPORT_TOO_NARROW");
    const missing = (await action.handler(
      fakeCtx(db),
      action.request.parse({ ...base }),
    )) as { ok: boolean; error: { field: string } | null };
    expect(missing.ok).toBe(false);
    expect(missing.error?.field).toBe("capturedViewport");
  });
});

describe("Build 43 WS3 — presence preflight", () => {
  const now = new Date("2026-12-03T02:00:00.000Z");
  const fresh = {
    updatedAt: new Date(now.getTime() - 5_000),
    companionVersion: "2.0.5",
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
    // Companion 2.0.4 (current floor) + bridge up → the job queues.
    await Actions.reportClientPresence.handler(
      fakeCtx(db),
      Actions.reportClientPresence.request.parse({
        machineLabel: "test-machine",
        appBuildId: "43 · test",
        companionVersion: "2.0.5",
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

describe("Build 43 WS1 — parity derivations from the raw geometry map", () => {
  // A synthetic CAPTURE_SCHEMA_V2 map: one buy-box section
  // (heading, hero image, CTA, a ticking countdown) and one
  // card section (3 same-class cards with distinct texts).
  const map = [
    { nid: 1, parentNid: 0, tag: "SECTION", cls: "", sec: "s-buy", secSelf: true, text: "", rect: [0, 0, 1200, 600], styles: { display: "block" } },
    { nid: 2, parentNid: 1, tag: "H1", cls: "", sec: "s-buy", text: "Widget Pro", rect: [40, 40, 500, 48] },
    { nid: 3, parentNid: 1, tag: "IMG", cls: "", sec: "s-buy", src: "https://cdn.test/files/hero_main.jpg", natural: [1000, 1000], rect: [40, 120, 400, 400], hm: true },
    { nid: 4, parentNid: 1, tag: "BUTTON", cls: "buy", sec: "s-buy", text: "ADD TO CART", rect: [500, 300, 320, 56] },
    { nid: 5, parentNid: 1, tag: "SPAN", cls: "timer", sec: "s-buy", text: "04:59", rect: [500, 200, 120, 24] },
    { nid: 6, parentNid: 0, tag: "SECTION", cls: "", sec: "s-cards", secSelf: true, text: "", rect: [0, 700, 1200, 400], styles: { display: "block" } },
    { nid: 7, parentNid: 6, tag: "H2", cls: "", sec: "s-cards", text: "Loved by walkers", rect: [40, 720, 400, 36] },
    { nid: 11, parentNid: 6, tag: "DIV", cls: "row", sec: "s-cards", text: "", rect: [40, 800, 1120, 200], styles: { display: "flex" } },
    { nid: 8, parentNid: 11, tag: "DIV", cls: "card", sec: "s-cards", text: "alpha review text here", rect: [40, 800, 300, 200], hm: true },
    { nid: 9, parentNid: 11, tag: "DIV", cls: "card", sec: "s-cards", text: "bravo review text here", rect: [440, 800, 300, 200], hm: true },
    { nid: 10, parentNid: 11, tag: "DIV", cls: "card", sec: "s-cards", text: "charlie review text ok", rect: [840, 800, 300, 200], hm: true },
  ] as never;

  test("semantic scan: regions, media stems, card group, buy box", async () => {
    const { deriveSemanticScanFromGeometry } = await import(
      "../client/src/geometry-adapter"
    );
    const scan = deriveSemanticScanFromGeometry(map);
    expect(scan.order).toEqual(["s-buy", "s-cards"]);
    expect(scan.buyBoxKey).toBe("s-buy");
    const buy = scan.regions[0]!;
    expect(buy.heading).toBe("Widget Pro");
    expect(buy.mediaKeys).toEqual(["hero_main"]);
    const cards = scan.regions[1]!;
    expect(cards.cards).toBe(3);
    expect(cards.firstRow).toBe(3);
    // Distinct source texts → distinct fingerprints (the
    // CLONED_REPEATER_CARDS comparison's source side).
    expect(new Set(cards.cardTexts).size).toBe(3);
  });

  test("role boxes: module AR, media frame, heading, CTA roles", async () => {
    const { deriveRoleBoxesFromGeometry } = await import(
      "../client/src/geometry-adapter"
    );
    const boxes = deriveRoleBoxesFromGeometry(map, 1440);
    expect(boxes.length).toBe(2);
    const buy = boxes[0]!;
    expect(buy.moduleId).toBe("s-buy");
    expect(buy.moduleAR).toBeCloseTo(0.5, 5);
    expect(buy.media?.frameAR).toBeCloseTo(1, 5);
    expect(buy.heading?.w).toBeCloseTo(500 / 1200, 3);
    expect(buy.cta?.w).toBeCloseTo(320 / 1200, 3);
    expect(buy.headingHash.length).toBeGreaterThan(0);
    const cardsBox = boxes[1]!;
    expect(cardsBox.items?.count).toBe(3);
    expect(cardsBox.items?.axis).toBe("x");
  });

  test("countdown: a decreasing timer delta reads as a ticking countdown", async () => {
    const { deriveCountdownFromTickDeltas } = await import(
      "../client/src/geometry-adapter"
    );
    const cd = deriveCountdownFromTickDeltas([
      { nid: 5, t0: "04:59", t1: "04:58" },
      { nid: 9, t0: "bravo review text here", t1: "bravo review text here!" },
    ]);
    expect(cd.present).toBe(true);
    expect(cd.format).toBe("MM:SS");
    expect(cd.observedTick).toBe(true);
    expect(cd.via).toBe("text-cluster");
  });
});

describe("Build 43 WS4 — static Gate-3 half (server-side)", () => {
  const baseDraft = {
    preservedSections: [
      {
        id: "s1", regionId: "r-faq", label: "FAQ", order: 2, basis: "", zone: "",
        html: "<section><h2>Questions</h2><p>x</p></section>", css: "",
        settings: [], blocks: [],
      },
      {
        id: "s2", regionId: "r-rev", label: "Reviews", order: 1, basis: "", zone: "",
        html: "<section><h2>Reviews</h2><p>y</p></section>", css: "",
        settings: [], blocks: [],
      },
    ],
    faqs: [
      { q: "A?", a: "one", icon: "" },
      { q: "B?", a: "two", icon: "" },
    ],
  } as never;
  const sourceScan = {
    order: ["buy", "rev", "faq"],
    buyBoxKey: "buy",
    regions: [
      { key: "buy", heading: "Widget Pro", media: 1, mediaKeys: ["hero"], firstMediaKey: "hero", cards: 0, firstRow: 0, cardTexts: [] },
      { key: "rev", heading: "Reviews", media: 0, mediaKeys: [], firstMediaKey: "", cards: 3, firstRow: 3, cardTexts: ["h1", "h2", "h3"] },
      { key: "faq", heading: "Questions", media: 0, mediaKeys: [], firstMediaKey: "", cards: 0, firstRow: 0, cardTexts: [] },
    ],
  } as never;

  test("a clean draft in source order passes all four static assertions", async () => {
    const { staticGate3 } = await import("../server/src/actions");
    const gate = staticGate3(baseDraft, sourceScan);
    expect(gate.blockers).toEqual([]);
    expect(gate.checks.map((c) => c.state)).toEqual([
      "PASS",
      "PASS",
      "PASS",
      "PASS",
    ]);
  });

  test("a raw token leak + out-of-order regions block READY", async () => {
    const { staticGate3 } = await import("../server/src/actions");
    const poisoned = {
      ...(baseDraft as object),
      preservedSections: [
        {
          id: "s1", regionId: "r-faq", label: "FAQ", order: 1, basis: "", zone: "",
          html: "<section><h2>Questions</h2>[[csp-set:abc]]</section>", css: "",
          settings: [], blocks: [],
        },
        {
          id: "s2", regionId: "r-rev", label: "Reviews", order: 2, basis: "", zone: "",
          html: "<section><h2>Reviews</h2></section>", css: "",
          settings: [], blocks: [],
        },
      ],
      faqs: [],
    } as never;
    const gate = staticGate3(poisoned, sourceScan);
    expect(gate.blockers).toContain("RAW_TEMPLATE_LEAK");
    expect(gate.blockers).toContain("section_order_equality");
  });

  test("a cloned repeater against distinct source cards blocks; without a source scan the halves stay UNVERIFIED", async () => {
    const { staticGate3 } = await import("../server/src/actions");
    const dup = {
      ...(baseDraft as object),
      faqs: [
        { q: "Same?", a: "same", icon: "" },
        { q: "Same?", a: "same", icon: "" },
        { q: "Same?", a: "same", icon: "" },
      ],
    } as never;
    expect(staticGate3(dup, sourceScan).blockers).toContain(
      "CLONED_REPEATER_CARDS",
    );
    const noSource = staticGate3(baseDraft, null);
    expect(noSource.blockers).toEqual([]);
    expect(
      noSource.checks.filter((c) => c.state === "UNVERIFIED").length,
    ).toBe(3);
  });
});

describe("Build 43 amendment (Q5) — canonical-5 verdict on the vault", () => {
  const RICH_MAP = [
    { nid: 1, parentNid: 0, tag: "MAIN", cls: "", rect: [0, 0, 1200, 900] },
    { nid: 2, parentNid: 1, tag: "SECTION", cls: "", sec: "buy", secSelf: true, text: "Widget Pro $42.00 ADD TO CART", rect: [0, 0, 1200, 600] },
    { nid: 3, parentNid: 2, tag: "BUTTON", cls: "", sec: "buy", text: "ADD TO CART", rect: [40, 300, 300, 50] },
    { nid: 4, parentNid: 2, tag: "P", cls: "", sec: "buy", text: "Feather light build with real readable product copy for walkers who want comfort every single day at work and at home again", rect: [40, 100, 500, 60] },
  ] as never;

  async function saveWith(db: Db, map: unknown, html = FIXTURE_HTML, productJson = FIXTURE_PRODUCT_JSON) {
    const action = Actions.saveVaultCapture;
    const args = action.request.parse({
      url: URL_UNDER_TEST,
      capturedCurrency: "USD",
      companionVersion: "2.0.0",
      renderedHtml: html,
      cssBundle: [],
      shopifyProductJson: productJson,
      capturedViewport: { innerWidth: 1440, innerHeight: 900 },
      elementGeometryMap: map,
      tickDeltas: [],
    });
    return action.handler(fakeCtx(db), args) as Promise<{
      id: number;
      cloneabilityVerdict: string;
      cloneabilityTriggers: string[];
    }>;
  }

  test("a clean snapshot stores CLONEABLE and the draft inherits it", async () => {
    const db = provisionedDb();
    const saved = await saveWith(db, RICH_MAP);
    expect(saved.cloneabilityVerdict).toBe("CLONEABLE");
    expect(saved.cloneabilityTriggers).toEqual([]);
    const built = (await Actions.buildDraftFromVault.handler(
      fakeCtx(db),
      Actions.buildDraftFromVault.request.parse({ url: URL_UNDER_TEST }),
    )) as { draft: { cloneabilityVerdict: string } };
    expect(built.draft.cloneabilityVerdict).toBe("CLONEABLE");
  });

  test("a cross-origin iframe covering the buy box → SKIP_UNSUPPORTED (cross_origin_iframe_core)", async () => {
    const db = provisionedDb();
    const map = [
      ...(RICH_MAP as unknown as Record<string, unknown>[]),
      { nid: 9, parentNid: 2, tag: "IFRAME", cls: "", sec: "buy", src: "https://widgets.other-vendor.example/embed", rect: [40, 40, 800, 500] },
    ] as never;
    const saved = await saveWith(db, map);
    expect(saved.cloneabilityVerdict).toBe("SKIP_UNSUPPORTED");
    expect(saved.cloneabilityTriggers).toContain("cross_origin_iframe_core");
  });

  test("a re-sync never overwrites a stored current-contract verdict", async () => {
    const db = provisionedDb();
    const first = await saveWith(db, RICH_MAP);
    expect(first.cloneabilityVerdict).toBe("CLONEABLE");
    // Re-save the same URL with an iframe-poisoned map: the
    // payload updates, the verdict does NOT (recompute only
    // on a trigger-contract bump).
    const map = [
      ...(RICH_MAP as unknown as Record<string, unknown>[]),
      { nid: 9, parentNid: 2, tag: "IFRAME", cls: "", sec: "buy", src: "https://widgets.other-vendor.example/embed", rect: [40, 40, 800, 500] },
    ] as never;
    const second = await saveWith(db, map);
    expect(second.cloneabilityVerdict).toBe("CLONEABLE");
    expect(second.cloneabilityTriggers).toEqual([]);
  });

  test("no product JSON and no readable anchors → no_commerce_anchor", async () => {
    const db = provisionedDb();
    // A blog-shaped DOM: a main with prose, no buy section,
    // no ATC, no price — and no product JSON payload.
    const bareMap = [
      { nid: 1, parentNid: 0, tag: "MAIN", cls: "", rect: [0, 0, 1200, 900] },
      { nid: 2, parentNid: 1, tag: "P", cls: "", text: "a long blog post about walking routes and scenic trails in the alps for summer hikers who enjoy quiet mountain paths and lakes", rect: [40, 40, 800, 200] },
    ] as never;
    const saved = await saveWith(db, bareMap, "<html><body><main><p>blog post</p></main></body></html>", "");
    expect(saved.cloneabilityVerdict).toBe("SKIP_UNSUPPORTED");
    expect(saved.cloneabilityTriggers).toContain("no_commerce_anchor");
  });
});

describe("Build 43 amendment (Q4 i) — N4 proof at vault scale", () => {
  test("a multi-megabyte vault payload round-trips byte-intact", async () => {
    const db = provisionedDb();
    // ~2.2MB of rendered HTML — far past the retired 500K
    // manifest cap that caused N4; the vault row must store
    // and return it byte-for-byte.
    const bigHtml =
      FIXTURE_HTML + "<!--" + "x".repeat(2_200_000) + "-->";
    const action = Actions.saveVaultCapture;
    const saved = (await action.handler(
      fakeCtx(db),
      action.request.parse({
        url: URL_UNDER_TEST,
        capturedCurrency: "USD",
        companionVersion: "2.0.0",
        renderedHtml: bigHtml,
        cssBundle: [],
        shopifyProductJson: FIXTURE_PRODUCT_JSON,
        capturedViewport: { innerWidth: 1440, innerHeight: 900 },
        elementGeometryMap: [{ nid: 1, tag: "H1" }],
        tickDeltas: [],
      }),
    )) as { id: number };
    expect(saved.id).toBeGreaterThan(0);
    const got = (await Actions.getVaultCapture.handler(
      fakeCtx(db),
      Actions.getVaultCapture.request.parse({ url: URL_UNDER_TEST }),
    )) as { payloadJson: string | null };
    expect(got.payloadJson).not.toBeNull();
    const payload = JSON.parse(got.payloadJson!) as {
      renderedHtml: string;
    };
    expect(payload.renderedHtml.length).toBe(bigHtml.length);
    expect(payload.renderedHtml).toBe(bigHtml);
  });
});
