// Build 77 (hotfix, Gemini ruling 2026-12-10) — the
// post-capture flow: a pasted unknown page (Voralu) died at
// buildDraftFromVault with "1 captured unit(s) DROPPED:
// capability_marquee" behind a generic failure, and the
// wizard never opened.
//
// WS-1 — Two-Stage Emission-or-Unresolved for capability
// units: sufficiency is judged on the RAW manifest witness;
// sufficient + un-emitted = the assembler synthesizes the
// standard construct (or DROPPED keeps its teeth);
// insufficient = UNRESOLVED + a structured reason, never a
// crash and never a fabricated construct.
//
// WS-2 — the analyze flow is a phase machine
// (CAPTURING → BUILDING_DRAFT → READY_FOR_WIZARD |
// FAILED_WITH_REASON): CAPTURE_REQUIRED is a precondition,
// never a red error while a capture is active; a failed
// phase surfaces a recovery card with the specific reason.

import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import {
  parseVaultPayload,
  draftFromVaultPayload,
  extractMarqueeStrips,
  type VaultPayload,
} from "../server/src/actions";
import {
  buildConservationManifest,
  evaluateConservationLedger,
  evaluateCapabilitySufficiency,
  marqueeWitnessItems,
} from "../server/src/conservation";
import {
  isCaptureRequiredMessage,
  parseCaptureFailure,
  pollForRecoveredAnalysis,
} from "../client/src/clone-shared";

const db = new Database("app.db", { readonly: true });
const voraluRow = db
  .query(
    "SELECT payload_json FROM capture_vault WHERE url LIKE '%voralu%' ORDER BY captured_at DESC LIMIT 1",
  )
  .get() as { payload_json: string } | null;
const voraluPayload = voraluRow
  ? parseVaultPayload(voraluRow.payload_json)
  : null;

const PRODUCT_JSON = JSON.stringify({
  id: 987,
  title: "Widget Pro",
  vendor: "TestBrand",
  handle: "widget-pro",
  price: 4200,
  compare_at_price: 8400,
  variants: [{ id: 1, title: "Default", price: 4200, compare_at_price: 8400 }],
  images: [],
  options: [],
});

function syntheticPayload(patch: Partial<VaultPayload>): VaultPayload {
  return {
    schema: "1",
    url: "https://unknown-store.example/products/widget-pro",
    capturedCurrency: "USD",
    companionVersion: "2.2.0",
    renderedHtml: `<!doctype html><html><head><title>Widget Pro</title></head><body>
      <header><p>TestBrand</p></header>
      <main><h1>Widget Pro</h1><p class="price">$42.00</p>
      <form action="/cart/add" method="post"><button type="submit">Add to cart</button></form>
      <section><h2>Key Features</h2><p>Feather light build.</p></section></main>
      <footer><p>© 2026 TestBrand — Privacy policy · Terms of service</p></footer>
      </body></html>`,
    cssBundle: [],
    shopifyProductJson: PRODUCT_JSON,
    elementGeometryMap: [],
    tickDeltas: [],
    marqueeStrips: [],
    countdown: null,
    capturedViewport: { innerWidth: 1440, innerHeight: 900 },
    ...patch,
  } as VaultPayload;
}

describe("Build 77 WS-1 — extractor capability pass", () => {
  test("Voralu oracle: the scrolling-text tickers extract as strips", () => {
    expect(voraluPayload).not.toBeNull();
    const strips = extractMarqueeStrips(voraluPayload!.renderedHtml);
    const items = strips.flatMap((s) => s.items);
    expect(strips.length).toBeGreaterThanOrEqual(1);
    expect(items.length).toBeGreaterThanOrEqual(3);
    expect(items).toContain("+1,600 happy parents");
    expect(items).toContain("40% OFF");
  });

  test("animated-track channel: a CSS-keyframe loop track extracts under ANY class naming", () => {
    const html = `<!doctype html><html><head><style>
      @keyframes zz-move { 0% { transform: translateX(0%); } 100% { transform: translateX(-100%); } }
      .zz-track { display: flex; animation: zz-move 30s infinite linear; }
      </style></head><body><main>
      <div class="zz-wrap"><div class="zz-track">
        <div class="zz-cell"><p>Free shipping today</p></div>
        <div class="zz-cell"><p>30-day returns</p></div>
        <div class="zz-cell"><p>2-year warranty</p></div>
        <div class="zz-cell"><p>Free shipping today</p></div>
        <div class="zz-cell"><p>30-day returns</p></div>
        <div class="zz-cell"><p>2-year warranty</p></div>
      </div></div></main></body></html>`;
    const strips = extractMarqueeStrips(html);
    expect(strips.length).toBe(1);
    expect(strips[0]!.items).toEqual([
      "Free shipping today",
      "30-day returns",
      "2-year warranty",
    ]);
  });

  test("mutation: the same track WITHOUT the animation contract extracts nothing", () => {
    const html = `<!doctype html><html><head><style>
      .zz-track { display: flex; }
      </style></head><body><main>
      <div class="zz-wrap"><div class="zz-track">
        <div class="zz-cell"><p>Free shipping today</p></div>
        <div class="zz-cell"><p>30-day returns</p></div>
        <div class="zz-cell"><p>2-year warranty</p></div>
      </div></div></main></body></html>`;
    expect(extractMarqueeStrips(html)).toEqual([]);
  });
});

describe("Build 77 WS-1 — Voralu oracle (the real capture builds)", () => {
  test("builddraftfromvault succeeds; marquee + countdown EMITTED", () => {
    expect(voraluPayload).not.toBeNull();
    const { draft }: any = draftFromVaultPayload(
      voraluPayload!,
      "https://www.voralu.store/products/posture",
    );
    expect((draft.marqueeItems ?? []).length).toBeGreaterThanOrEqual(2);
    const ledger = new Map(
      (draft.conservationLedger ?? []).map((e: any) => [e.id, e]),
    );
    expect(ledger.get("capability_marquee")?.disposition).toBe("EMITTED");
    expect(ledger.get("capability_countdown")?.disposition).toBe("EMITTED");
    expect(
      (draft.conservationLedger ?? []).some(
        (e: any) => e.disposition === "DROPPED",
      ),
    ).toBe(false);
  }, 60000);
});

describe("Build 77 WS-1 — synthesis counterfactual (custom wrapper, extraction blind)", () => {
  const geo = [
    { nid: 1, parentNid: 0, tag: "BODY", cls: "", rect: [0, 0, 1440, 3000], text: "" },
    { nid: 10, parentNid: 1, tag: "DIV", cls: "zz-wrap", rect: [0, 200, 1440, 48], text: "Free shipping today 30-day returns 2-year warranty Free shipping today 30-day returns 2-year warranty" },
    { nid: 11, parentNid: 10, tag: "DIV", cls: "zz-cell", rect: [0, 200, 300, 48], text: "Free shipping today" },
    { nid: 12, parentNid: 10, tag: "DIV", cls: "zz-cell", rect: [300, 200, 300, 48], text: "30-day returns" },
    { nid: 13, parentNid: 10, tag: "DIV", cls: "zz-cell", rect: [600, 200, 300, 48], text: "2-year warranty" },
    { nid: 14, parentNid: 10, tag: "DIV", cls: "zz-cell", rect: [900, 200, 300, 48], text: "Free shipping today" },
    { nid: 15, parentNid: 10, tag: "DIV", cls: "zz-cell", rect: [1200, 200, 300, 48], text: "30-day returns" },
    { nid: 16, parentNid: 10, tag: "DIV", cls: "zz-cell", rect: [1500, 200, 300, 48], text: "2-year warranty" },
  ];
  const payload = syntheticPayload({ elementGeometryMap: geo });

  test("the manifest witnesses the marquee from the geometry track", () => {
    const units = buildConservationManifest(payload);
    const m = units.find((u) => u.id === "capability_marquee");
    expect(m).toBeTruthy();
    expect(m!.sources).toContain("geometry_track");
    const w = marqueeWitnessItems(payload);
    expect(w.items).toEqual([
      "Free shipping today",
      "30-day returns",
      "2-year warranty",
    ]);
    expect(w.grounded).toBe(true);
  });

  test("the assembler synthesizes the standard marquee construct from the witness", () => {
    const { draft }: any = draftFromVaultPayload(payload, payload.url);
    expect(draft.marqueeItems).toEqual([
      "Free shipping today",
      "30-day returns",
      "2-year warranty",
    ]);
    expect(draft.detectedSections).toContain("trust_marquee");
    const entry = (draft.conservationLedger ?? []).find(
      (e: any) => e.id === "capability_marquee",
    );
    expect(entry?.disposition).toBe("EMITTED");
  }, 60000);
});

describe("Build 77 WS-1 — unresolved counterfactual (thin witness, no crash, no fabrication)", () => {
  const payload = syntheticPayload({
    tickDeltas: [{ nid: 5, t0: "33 SEG", t1: "32 SEG" }],
    elementGeometryMap: [
      { nid: 5, parentNid: 1, tag: "DIV", cls: "count", rect: [752, 41, 32, 37], text: "33 SEG" },
    ],
  });

  test("sufficiency judges the timer leaf INSUFFICIENT_ITEMS", () => {
    const s = evaluateCapabilitySufficiency(payload, "capability_marquee");
    expect(s.sufficient).toBe(false);
    expect(s.reason).toBe("INSUFFICIENT_ITEMS");
  });

  test("the build succeeds with UNRESOLVED recorded — and no marquee is fabricated", () => {
    const { draft }: any = draftFromVaultPayload(payload, payload.url);
    const entry = (draft.conservationLedger ?? []).find(
      (e: any) => e.id === "capability_marquee",
    );
    expect(entry?.disposition).toBe("UNRESOLVED");
    expect(entry?.reason).toBe("INSUFFICIENT_ITEMS");
    expect(draft.marqueeItems ?? []).toEqual([]);
    expect(draft.detectedSections).not.toContain("trust_marquee");
  }, 60000);
});

describe("Build 77 WS-1 — the gate keeps its teeth", () => {
  const marqueeUnit = {
    id: "capability_marquee",
    kind: "capability" as const,
    label: "Marquee / rotating strip",
    evidence: "witness",
    sources: ["companion_manifest"],
  };
  const emptyDraft: any = {
    detectedSections: [],
    trustItems: [],
    marqueeItems: [],
    preservedSections: [],
  };

  test("sufficient witness + un-emitted draft = DROPPED (hard fail preserved)", () => {
    const payload = syntheticPayload({
      marqueeStrips: ["Free shipping today • 30-day returns"],
    });
    const entries = evaluateConservationLedger(
      [marqueeUnit],
      emptyDraft,
      payload,
    );
    expect(entries[0]!.disposition).toBe("DROPPED");
  });

  test("insufficient witness + un-emitted draft = UNRESOLVED with the reason", () => {
    const payload = syntheticPayload({
      tickDeltas: [{ nid: 5, t0: "33 SEG", t1: "32 SEG" }],
    });
    const entries = evaluateConservationLedger(
      [marqueeUnit],
      emptyDraft,
      payload,
    );
    expect(entries[0]!.disposition).toBe("UNRESOLVED");
    expect(entries[0]!.reason).toBe("INSUFFICIENT_ITEMS");
  });

  test("no payload (legacy stored-draft evaluation) keeps DROPPED semantics", () => {
    const entries = evaluateConservationLedger([marqueeUnit], emptyDraft);
    expect(entries[0]!.disposition).toBe("DROPPED");
  });

  test("countdown: no renderable timing anywhere = UNRESOLVED MISSING_MEDIA_OR_TIMING; a real reading keeps DROPPED", () => {
    const cdUnit = {
      id: "capability_countdown",
      kind: "capability" as const,
      label: "Countdown timer",
      evidence: "witness",
      sources: ["tick_delta", "html_timer_text"],
    };
    const thin = syntheticPayload({ countdown: null, renderedHtml: "<html><body><main><h1>x</h1></main></body></html>" });
    const e1 = evaluateConservationLedger([cdUnit], emptyDraft, thin);
    expect(e1[0]!.disposition).toBe("UNRESOLVED");
    expect(e1[0]!.reason).toBe("MISSING_MEDIA_OR_TIMING");
    const rich = syntheticPayload({
      countdown: {
        present: true,
        textAt0: "9 HRS : 18 MIN : 33 SEG",
        textAt1200: "9 HRS : 18 MIN : 32 SEG",
        format: "HH:MM",
        via: "text-cluster",
        observedTick: true,
      },
    });
    const e2 = evaluateConservationLedger([cdUnit], emptyDraft, rich);
    expect(e2[0]!.disposition).toBe("DROPPED");
  });
});

describe("Build 77 WS-2 — phase machine honesty", () => {
  test("isCaptureRequiredMessage recognizes only the sentinel", () => {
    expect(isCaptureRequiredMessage("CAPTURE_REQUIRED:12: Trang này...")).toBe(true);
    expect(isCaptureRequiredMessage("1 captured unit(s) DROPPED")).toBe(false);
    expect(isCaptureRequiredMessage("")).toBe(false);
  });

  test("recovery poll: a CAPTURE_REQUIRED 'failed' record never surfaces as a failure", async () => {
    let tick = 0;
    const res = await pollForRecoveredAnalysis({
      url: "https://unknown-store.example/products/widget-pro",
      baseline: { maxId: 0, startedAt: Date.now() },
      list: async () => {
        tick += 1;
        return tick >= 3
          ? [{ id: 42, url: "https://unknown-store.example/products/widget-pro", createdAt: new Date().toISOString() } as any]
          : [];
      },
      job: async () => ({
        status: "failed",
        stage: "init",
        errorMessage: "CAPTURE_REQUIRED:7: Trang này chưa có bản chụp trong Vault",
        analysisId: null,
      }),
      sleep: async () => {},
      maxPolls: 6,
    });
    expect(res.jobFailed).toBeNull();
    expect(res.found?.id).toBe(42);
  });

  test("recovery poll: a REAL failure still surfaces with its stage", async () => {
    const res = await pollForRecoveredAnalysis({
      url: "https://unknown-store.example/products/widget-pro",
      baseline: { maxId: 0, startedAt: Date.now() },
      list: async () => [],
      job: async () => ({
        status: "failed",
        stage: "mirror",
        errorMessage: "mirror blew up",
        analysisId: null,
      }),
      sleep: async () => {},
      maxPolls: 3,
    });
    expect(res.jobFailed?.stage).toBe("mirror");
  });

  test("parseCaptureFailure: a build drop names the stage, code and units", () => {
    const f = parseCaptureFailure(
      "build_failed: 1 captured unit(s) DROPPED from the draft: capability_marquee",
    );
    expect(f.stage).toBe("building_draft");
    expect(f.code).toBe("CONSERVATION_DROPPED");
    expect(f.unitIds).toEqual(["capability_marquee"]);
    expect(f.message).toContain("capability_marquee");
  });

  test("parseCaptureFailure: capture-side and expiry reasons stay specific", () => {
    expect(parseCaptureFailure("capture_failed").stage).toBe("capturing");
    expect(parseCaptureFailure("companion_absent").code).toBe("NEEDS_COMPANION");
    expect(parseCaptureFailure("", "expired").stage).toBe("capturing");
  });

  test("production wiring: analyzeUrl records the sentinel as capturing, never failed", () => {
    const src = readFileSync("server/src/actions.ts", "utf8");
    const at = src.indexOf("if (isCaptureRequiredError(e))");
    expect(at).toBeGreaterThan(-1);
    const window = src.slice(at, at + 700);
    expect(window).toContain('stage: "capturing"');
    expect(window).toContain('status: "running"');
  });

  test("production wiring: the recovery card offers Retry Build / Inspect / another URL", () => {
    const src = readFileSync("client/src/App.tsx", "utf8");
    expect(src).toContain("captureFailure");
    expect(src).toContain("Thử dựng lại");
    expect(src).toContain("Xem bản chụp");
    expect(src).toContain("Dán link khác");
    const serverSrc = readFileSync("server/src/actions.ts", "utf8");
    expect(serverSrc).toContain("vaultCaptureId");
  });
});
