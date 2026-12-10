// Build 76 · WS-C — Mirel structural completeness.
//  1. A terminal-legal footer (legal line + links, zero
//     columns, no newsletter) detects the footer module:
//     the assembly gate counts legalText, not only
//     newsletter/columns (real Mirel draft).
//  2. Marquee parity: Mirel's ONE ticker derives one
//     strip, and the source count of 2 at stamp 75 was a
//     Companion sample-shape defect — the countdown bar
//     sampled whole (style text included) as a second
//     "strip". Manifest samples get shape validation
//     (sanitizeMarqueeStripSamples); repeated strips
//     with identical items stay modelled per position
//     (an EXIT correction: an item-set dedupe in the
//     extractor collapsed legitimate repeats and was
//     reverted).
//  3. An inline <svg> is a paintable carrier: an
//     SVG-only wave divider is NOT a carrier-less app
//     shell (counterfactual: a truly empty mount still
//     is). Real Mirel draft: zero app-slot sections.
//  4. The verify-time gallery re-derivation restamps
//     `present` with the count: Mirel's stored record
//     (present=false, countVia "none") against its real
//     geometry map (8 scoped slides) derives present.
//  5. FAQ pairing asserts ANSWER BODIES: counts match
//     but a clone pair with an empty answer FAILs, an
//     empty clone pair list FAILs, a real answer PASSes.
import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  draftFromVaultPayload,
  extractMarqueeStrips,
  parseVaultPayload,
} from "../server/src/actions";
import { buildPreservedSection } from "../server/src/preservation";
import {
  computeVerificationReport,
  deriveManifestFields,
  sanitizeMarqueeStripSamples,
} from "../client/src/verification";
import type { PriceFormat } from "../client/src/price-format";

const USD_FMT: PriceFormat = {
  symbol: "$",
  position: "prefix",
  thousandsSep: ",",
  decimalSep: ".",
  decimals: 2,
  symbolSpace: false,
};

function mirelDraft() {
  const db = new Database("app.db", { readonly: true });
  const row = db
    .query(
      "SELECT payload_json FROM capture_vault WHERE url LIKE '%mirelsleep%' ORDER BY captured_at DESC LIMIT 1",
    )
    .get() as any;
  const payload: any = parseVaultPayload(row.payload_json);
  const { draft }: any = draftFromVaultPayload(
    payload,
    "https://mirelsleep.store/products/mirel",
  );
  return { payload, draft };
}

describe("Build 76 · WS-C — Mirel structural (real draft)", () => {
  test("legal-only footer detects the footer module", () => {
    const { draft } = mirelDraft();
    expect((draft.footerLegalText ?? "").length).toBeGreaterThan(10);
    expect(draft.detectedSections).toContain("footer");
  }, 60_000); // real-draft build: explicit timeout (Build 80 EXIT hygiene)

  test("marquee derives ONE strip for Mirel's single ticker", () => {
    const { draft } = mirelDraft();
    expect((draft.marqueeStrips ?? []).length).toBe(1);
    expect(draft.marqueeStrips[0].items.length).toBeGreaterThanOrEqual(2);
  });

  test("no preserved section is an app slot (dividers keep their SVG)", () => {
    const { draft } = mirelDraft();
    const slots = (draft.preservedSections ?? []).filter(
      (s: any) => s.appWidget,
    );
    expect(slots.length).toBe(0);
    const dividers = (draft.preservedSections ?? []).filter((s: any) =>
      /section_divider/.test(s.sourceSectionId ?? ""),
    );
    expect(dividers.length).toBe(7);
  });

  test("stored gallery record re-derives present from the real geometry map", () => {
    const { payload } = mirelDraft();
    const manifest: any = {
      url: "https://mirelsleep.store/products/mirel",
      capturedAt: new Date().toISOString(),
      source: "chrome-companion",
      gallery: {
        present: false,
        slideCount: 0,
        clickChangesMedia: false,
        countVia: "none",
      },
      rawV2: { elementGeometryMap: payload.elementGeometryMap },
    };
    const out: any = deriveManifestFields(manifest);
    expect(out.gallery.countVia).toBe("geometry-scope");
    expect(out.gallery.slideCount).toBe(8);
    expect(out.gallery.present).toBe(true);
  });
});

describe("Build 76 · WS-C — marquee samples: shape validation, repeats stay", () => {
  const item = (t: string) =>
    `<span class="horizontal-ticker__item">${t}</span>`;
  const filler = `<div>${"x".repeat(5000)}</div>`;
  const strip = (a: string, b: string, c: string) =>
    `<div class="horizontal-ticker">${item(a)}${item(b)}${item(c)}</div>`;

  test("repeated strips with identical items stay modelled per position", () => {
    const html =
      strip("Free shipping today only", "Up to 70% OFF launch sale", "+1000 quieter bedrooms") +
      filler +
      strip("Free shipping today only", "Up to 70% OFF launch sale", "+1000 quieter bedrooms");
    expect(extractMarqueeStrips(html).length).toBe(2);
  });

  test("the bogus Mirel sample (countdown + CSS debris) is dropped, the real strip kept", () => {
    const bogus =
      "The Offer Ends In: 01Hrs : 07Mins : 49Secs .mirel-timer{display:flex;align-items:center;justify-content:center;gap:8px;background:#c0d3e4;color:#1a1a1a;font-fam";
    const real =
      "Free shipping today only • Up to 70% OFF launch sale • +1000 quieter bedrooms";
    expect(sanitizeMarqueeStripSamples([bogus, real])).toEqual([real]);
  });

  test("counterfactual: distinct real strips and colon copy survive sanitizing", () => {
    const a = "Free shipping today only • Up to 70% OFF launch sale";
    const b = "Note: handmade in small batches • 30-night trial included";
    expect(sanitizeMarqueeStripSamples([a, b])).toEqual([a, b]);
  });

  test("real Mirel manifest: deriveManifestFields leaves exactly the one real strip", () => {
    const db = new Database("app.db", { readonly: true });
    const row = db
      .query(
        "SELECT manifest_json FROM source_manifests WHERE url LIKE '%mirelsleep%'",
      )
      .get() as any;
    const manifest: any = JSON.parse(row.manifest_json);
    expect((manifest.marqueeStrips ?? []).length).toBe(2);
    const out: any = deriveManifestFields(manifest);
    expect((out.marqueeStrips ?? []).length).toBe(1);
    expect(out.marqueeStrips[0]).toContain("Free shipping today only");
  });
});

describe("Build 76 · WS-C — SVG is a paintable carrier", () => {
  test("SVG-only wave divider is not an app shell", () => {
    const out = buildPreservedSection({
      sectionId: "sec-divider",
      rawHtml: `<div class="section-divider" style="background:#ffffff"><svg viewBox="0 24 150 28" preserveAspectRatio="none"><path d="M-160 44c30 0 58-18 88-18s58 18 88 18 58-18 88-18 58 18 88 18v44h-352z"></path></svg></div>`,
      sourceOrigin: "https://example.com",
      cssTexts: [],
    });
    expect(out.appWidget).toBeUndefined();
  });

  test("counterfactual: a truly empty mount is still an app shell", () => {
    const out = buildPreservedSection({
      sectionId: "sec-mount",
      rawHtml: `<div class="app-mount">&nbsp;</div>`,
      sourceOrigin: "https://example.com",
      cssTexts: [],
    });
    expect(out.appWidget).toBe("App widget");
  });
});

describe("Build 76 · WS-C — FAQ pairing asserts answer bodies", () => {
  const Q = "What's in the box?";
  const A = "The box contains the device, a charging cable and a quick start guide.";
  const manifest: any = {
    url: "https://example.com/products/x",
    capturedAt: new Date().toISOString(),
    source: "chrome-companion",
    faqPairs: [{ q: Q, a: A }],
    videos: [],
    countdown: { present: false, textAt0: null, textAt1200: null, format: null },
    gallery: { present: false, slideCount: 0, clickChangesMedia: false },
    accordions: {
      itemCount: 1,
      initiallyOpenCount: 0,
      regions: [{ kind: "faq", count: 1 }],
    },
    priceSamples: [],
    currencySymbol: "$",
    priceFormat: USD_FMT,
    marqueePresent: false,
  };
  const telemetry = (faqPairs: any[]): any => ({
    url: "http://127.0.0.1:4173/verify/?run=x",
    capturedAt: new Date().toISOString(),
    faqPairs,
    images: { total: 0, broken: [] },
    videos: [],
    countdown: {
      present: false,
      slotOnly: false,
      textAt0: null,
      textAt1200: null,
      ticking: false,
    },
    gallery: {
      present: false,
      slideCount: 0,
      activeBefore: 0,
      activeAfter: 0,
      mediaBefore: "",
      mediaAfter: "",
      clickChangesMedia: false,
    },
    accordion: {
      present: true,
      itemCount: 1,
      openBefore: false,
      openAfter: true,
      clickChangesState: true,
      regions: [{ kind: "faq", count: 1 }],
    },
    consoleErrors: [],
    failedRequests: [],
    priceSamples: [],
    marqueePresent: false,
  });
  const expected: any = {
    currency: "USD",
    priceFormat: USD_FMT,
    hasCountdown: false,
    countdownSlotOnly: false,
    hydrationRequired: false,
    bundleShowTotal: false,
    restState: {
      initialTierIndex: null,
      initialVariantId: null,
      initialOptionIndices: [],
      initialGallerySlideIndex: null,
      initialCarouselSlideIndex: null,
    },
  };
  const accordionCheck = (faqPairs: any[]) =>
    computeVerificationReport({
      runId: "wsc-test",
      analysisId: 1,
      sourceUrl: "https://example.com/products/x",
      bridgeOnline: true,
      telemetry: telemetry(faqPairs),
      manifest,
      expected,
    } as never).parityChecks.find((c: any) => c.id === "parity_accordion");

  test("counts match but the clone answer body is empty → FAIL", () => {
    const c = accordionCheck([{ q: Q, a: "" }]);
    expect(c?.state).toBe("VERIFIED_FAIL");
  });

  test("clone pair list empty against a sourced FAQ → FAIL", () => {
    const c = accordionCheck([]);
    expect(c?.state).toBe("VERIFIED_FAIL");
  });

  test("clone answer body present → PASS", () => {
    const c = accordionCheck([{ q: Q, a: A }]);
    expect(c?.state).toBe("VERIFIED_PASS");
  });
});
