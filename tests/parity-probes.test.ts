// Handoff 3A (2026-12-02): the shared parity probes.
// One counting/picking semantics on both sides (app probes +
// Companion ES5 mirror), pinned three ways:
// - behavioral fixtures on a minimal fake DOM for the four
//   divergence classes that produced fake parity failures
//   (gallery dedupe inside the buy-box root; accordions split
//   by region — FAQ vs buy-box disclosure; the offscreen
//   negative-x heading; the primary conversion CTA pick);
// - the timer text functions against the real Stepprs
//   announcement-bar string shape;
// - the freshness gate + parity verdicts (capture_suspect,
//   matched absence, bundle total) through the pure report
//   computation.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  CURRENT_COMPANION_VERSION,
  PROBE_CONTRACT_VERSION,
  extractTimerClusters,
  parityProbeScan,
  pickPrimaryConversionCta,
  pickSectionHeading,
  timerTickBetween,
} from "../client/src/parity-probes";
import {
  computeVerificationReport,
  evaluateVersionLocks,
  type CloneProbeTelemetry,
  type SourceBehaviorManifest,
  type VerificationExpectation,
} from "../client/src/verification";
import type { PriceFormat } from "../client/src/price-format";

// ---------------------------------------------------------------------
// Minimal fake DOM — just the surface the probes walk.
// ---------------------------------------------------------------------

interface FakeOpts {
  cls?: string;
  attrs?: Record<string, string>;
  text?: string;
  rect?: { left: number; top: number; right: number; bottom: number };
  display?: string;
}

function el(tag: string, opts: FakeOpts = {}, children: any[] = []): any {
  const node: any = {
    tagName: tag.toUpperCase(),
    children,
    parentElement: null,
    className: opts.cls ?? "",
    disabled: false,
    _attrs: opts.attrs ?? {},
    _text: opts.text ?? "",
    _rect: opts.rect ?? { left: 10, top: 10, right: 110, bottom: 50 },
    _cs: { display: opts.display ?? "block", visibility: "visible" },
    getAttribute(name: string) {
      return this._attrs[name] ?? null;
    },
    getBoundingClientRect() {
      const r = this._rect;
      return { ...r, width: r.right - r.left, height: r.bottom - r.top };
    },
  };
  Object.defineProperty(node, "textContent", {
    get() {
      return (
        this._text +
        this.children.map((c: any) => c.textContent).join(" ")
      );
    },
  });
  for (const c of children) c.parentElement = node;
  return node;
}

const WIN = {
  innerWidth: 1440,
  getComputedStyle: (e: any) => e._cs ?? { display: "block", visibility: "visible" },
};

function shopifySection(id: string, children: any[]): any {
  return el("div", { attrs: { id: `shopify-section-${id}` } }, children);
}

describe("parity probes — gallery counting (buy-box scope + dedupe)", () => {
  test("loop duplicates and repeated URLs count once; count stays inside the buy box", () => {
    const slide = (src: string, dup = false) =>
      el("div", { cls: dup ? "splide__slide swiper-slide-duplicate" : "splide__slide" }, [
        el("img", { attrs: { src } }),
      ]);
    const buyBox = shopifySection("main", [
      el("div", { cls: "gallery" }, [
        slide("https://cdn.example.com/a.jpg"),
        slide("https://cdn.example.com/b.jpg"),
        slide("https://cdn.example.com/a.jpg", true),
        slide("https://cdn.example.com/c.jpg"),
      ]),
      el("form", { attrs: { action: "/cart/add" } }, [
        el("button", { attrs: { type: "submit", name: "add" }, text: "Add to cart" }),
      ]),
    ]);
    // A second carousel OUTSIDE the buy box must not leak in.
    const otherRail = shopifySection("rail", [slide("https://cdn.example.com/z.jpg")]);
    const root = el("div", {}, [buyBox, otherRail]);
    const scan = parityProbeScan(root, WIN, "source");
    expect(scan.buyBoxFound).toBe(true);
    expect(scan.gallery).toEqual({ count: 3, via: "slides" });
  });

  test("pagination dots win over slide counting when present", () => {
    const buyBox = shopifySection("main", [
      el("div", { cls: "gallery" }, [
        el("div", { cls: "splide__slide" }, [el("img", { attrs: { src: "https://x/a.jpg" } })]),
        el("ul", { cls: "splide__pagination" }, [
          el("li", {}, [el("button", { cls: "splide__pagination__page" })]),
          el("li", {}, [el("button", { cls: "splide__pagination__page" })]),
          el("li", {}, [el("button", { cls: "splide__pagination__page" })]),
          el("li", {}, [el("button", { cls: "splide__pagination__page" })]),
        ]),
      ]),
      el("form", { attrs: { action: "/cart/add" } }, [
        el("button", { attrs: { type: "submit" }, text: "Add to cart" }),
      ]),
    ]);
    const scan = parityProbeScan(el("div", {}, [buyBox]), WIN, "source");
    expect(scan.gallery).toEqual({ count: 4, via: "dots" });
  });

  test("B50-B7: dots inside a hidden ancestor set (no layout boxes) are not counted", () => {
    // The clone gallery renders a desktop AND a mobile
    // pagination set; at desktop width the mobile set's dots
    // sit under display:none ancestors — their own computed
    // display is fine but they paint nothing (FeetyFirst:
    // probe counted 16, the eye counted 8).
    const dot = (painted: boolean) => {
      const b = el("button", { attrs: { "data-gallery-dot": "" } });
      b.getClientRects = () => (painted ? [{ width: 10 }] : []);
      return b;
    };
    const buyBox = shopifySection("main", [
      el("div", { cls: "gallery" }, [
        el("div", { cls: "pagination" }, [dot(true), dot(true), dot(true), dot(true)]),
        el("div", { cls: "pagination" }, [dot(false), dot(false), dot(false), dot(false)]),
      ]),
      el("form", { attrs: { action: "/cart/add" } }, [
        el("button", { attrs: { type: "submit" }, text: "Add to cart" }),
      ]),
    ]);
    const scan = parityProbeScan(el("div", {}, [buyBox]), WIN, "clone");
    expect(scan.gallery).toEqual({ count: 4, via: "dots" });
  });
});

describe("parity probes — accordions by region", () => {
  test("buy-box disclosures and the FAQ section are separate regions with separate kinds", () => {
    const details = (q: string) =>
      el("details", {}, [el("summary", { text: q })]);
    const buyBox = shopifySection("template--1__main", [
      el("h1", { text: "Massage Insoles" }),
      details("Order special instructions"),
      details("Find Your Fit"),
    ]);
    const faq = shopifySection("template--1__faq", [
      el("h2", { text: "Frequently Asked Questions" }),
      details("How soon will I notice a difference?"),
      details("How do I clean them?"),
      details("How long do they last?"),
    ]);
    const scan = parityProbeScan(el("div", {}, [buyBox, faq]), WIN, "source");
    expect(scan.accordions.total).toBe(5);
    const byRegion = Object.fromEntries(
      scan.accordions.regions.map((r) => [r.region, r]),
    );
    expect(byRegion["template--1__main"]).toEqual({
      region: "template--1__main",
      kind: "disclosure",
      count: 2,
    });
    expect(byRegion["template--1__faq"]).toEqual({
      region: "template--1__faq",
      kind: "faq",
      count: 3,
      headingFaq: true,
    });
  });
});

describe("parity probes — heading pick", () => {
  test("an offscreen carousel heading (negative x) is skipped for the on-screen one", () => {
    const off = el("h2", {
      text: "Slide heading",
      rect: { left: -900, top: 10, right: -100, bottom: 50 },
    });
    const on = el("h2", { text: "Real heading" });
    const sec = el("section", {}, [off, on]);
    expect(pickSectionHeading(sec, WIN)).toBe(on);
  });

  test("an aria-hidden heading is skipped", () => {
    const hidden = el("h2", { text: "Hidden", attrs: { "aria-hidden": "true" } });
    const on = el("h3", { text: "Visible" });
    const sec = el("section", {}, [hidden, on]);
    expect(pickSectionHeading(sec, WIN)).toBe(on);
  });
});

describe("parity probes — primary conversion CTA pick", () => {
  function buyBox(withForm: boolean): any {
    const submit = el("button", {
      attrs: { type: "submit", name: "add" },
      text: "Add to cart — $29.00",
    });
    return el("section", {}, [
      el("button", { text: "SIZE CHART" }),
      el("button", { attrs: { "data-color-option": "Orange" }, text: "Orange" }),
      el("button", { attrs: { "aria-label": "Decrease quantity" }, text: "−" }),
      el("div", { cls: "shopify-payment-button" }, [el("button", { text: "Buy it now" })]),
      withForm
        ? el("form", { attrs: { action: "/cart/add" } }, [submit])
        : submit,
    ]);
  }

  test("the /cart/add form submit wins over size chart, swatches, steppers and express rails", () => {
    const box = buyBox(true);
    const pick = pickPrimaryConversionCta(box, WIN);
    expect(pick?.getAttribute("name")).toBe("add");
  });

  test("without a form, the [name=add] control still wins", () => {
    const box = buyBox(false);
    const pick = pickPrimaryConversionCta(box, WIN);
    expect(pick?.getAttribute("name")).toBe("add");
  });
});

describe("parity probes — timer text (announcement-bar shape)", () => {
  const bar = "BLACK FRIDAY SALE ENDS IN 18 Hrs : 36 Min : 07 Sec — free shipping";
  test("the unit-word cluster is extracted with total seconds", () => {
    const clusters = extractTimerClusters(bar);
    expect(clusters.length).toBe(1);
    expect(clusters[0]!.seconds).toBe(18 * 3600 + 36 * 60 + 7);
    expect(clusters[0]!.format).toBe("HH:MM:SS");
  });

  test("a decreased second sample proves the tick; an equal one does not", () => {
    const later = "BLACK FRIDAY SALE ENDS IN 18 Hrs : 36 Min : 05 Sec — free shipping";
    expect(timerTickBetween(bar, later)).toBe(true);
    expect(timerTickBetween(bar, bar)).toBe(false);
  });

  test("colon forms still parse (MM:SS and HH:MM:SS, no double count)", () => {
    expect(extractTimerClusters("ends in 14:52 today")[0]!.seconds).toBe(14 * 60 + 52);
    const hms = extractTimerClusters("02:14:52");
    expect(hms.length).toBe(1);
    expect(hms[0]!.seconds).toBe(2 * 3600 + 14 * 60 + 52);
  });
});

// ---------------------------------------------------------------------
// Freshness gate + parity verdicts through the report computation.
// ---------------------------------------------------------------------

const USD_FMT: PriceFormat = {
  symbol: "$",
  position: "prefix",
  thousandsSep: ",",
  decimalSep: ".",
  decimals: 2,
  symbolSpace: false,
};

function manifest(
  overrides: Partial<SourceBehaviorManifest> = {},
): SourceBehaviorManifest {
  return {
    url: "https://example.com/products/x",
    capturedAt: new Date().toISOString(),
    source: "chrome-companion",
    schemaVersion: "2.0",
    companionVersion: "2.2.0", // current capture (was 1.15.0 in 4B; Build 43 Frozen Companion 2.0 raises the floor; 2.0.1 in Build 44/45; 2.0.2 in Build 46; 2.0.7 in Build 52; 2.1.0 in Build 56; 2.1.1 in Build 60; 2.2.0 in Build 61)
    probeContractVersion: PROBE_CONTRACT_VERSION,
    videos: [],
    countdown: { present: true, textAt0: "14:59", textAt1200: "14:58", format: "MM:SS" },
    gallery: { present: true, slideCount: 12, clickChangesMedia: true, countVia: "dots" },
    accordions: { itemCount: 5, initiallyOpenCount: 0 },
    priceSamples: ["$29.00"],
    currencySymbol: "$",
    priceFormat: USD_FMT,
    marqueePresent: false,
    roleBoxes: [
      {
        key: "s1",
        headingHash: "abcd1234",
        viewportWidth: 1440,
        moduleAR: 0.5,
        media: { fillH: 1, fillW: 1, frameAR: 1.5, contentAR: 1.5, naturalAR: 1.5, yOff: 0, frameX: 0, frameW: 1 },
      },
    ],
    ...overrides,
  };
}

function telemetry(
  overrides: Partial<CloneProbeTelemetry> = {},
): CloneProbeTelemetry {
  return {
    url: "http://127.0.0.1:4173/verify/?run=x",
    capturedAt: new Date().toISOString(),
    images: { total: 4, broken: [] },
    videos: [],
    countdown: {
      present: true,
      slotOnly: false,
      textAt0: "14:52",
      textAt1200: "14:51",
      ticking: true,
    },
    gallery: {
      present: true,
      slideCount: 12,
      countVia: "dots",
      activeBefore: 0,
      activeAfter: 1,
      mediaBefore: "a.jpg",
      mediaAfter: "b.jpg",
      clickChangesMedia: true,
    },
    accordion: {
      present: true,
      itemCount: 5,
      openBefore: false,
      openAfter: true,
      clickChangesState: true,
    },
    consoleErrors: [],
    failedRequests: [],
    priceSamples: ["$29.00"],
    marqueePresent: false,
    roleBoxes: [
      {
        key: "s1",
        headingHash: "abcd1234",
        viewportWidth: 1440,
        moduleAR: 0.5,
        media: { fillH: 1, fillW: 1, frameAR: 1.5, contentAR: 1.5, naturalAR: 1.5, yOff: 0, frameX: 0, frameW: 1 },
      },
    ],
    ...overrides,
  };
}

const EXPECTED: VerificationExpectation = {
  currency: "USD",
  priceFormat: USD_FMT,
  hasCountdown: true,
  countdownSlotOnly: false,
  hydrationRequired: false,
};

function compute(
  overrides: Partial<Parameters<typeof computeVerificationReport>[0]> = {},
) {
  return computeVerificationReport({
    runId: "verify-3a",
    analysisId: 7,
    sourceUrl: "https://example.com/products/x",
    bridgeOnline: true,
    telemetry: telemetry(),
    manifest: manifest(),
    expected: EXPECTED,
    ...overrides,
  });
}

describe("freshness gate — Build 48 (Q2): stale = schema <2.0 or missing P0 ingestion field only", () => {
  test("counterfactual: an old Companion version no longer blocks (zero invalidation)", () => {
    for (const v of ["1.11.0", "1.10.0", "2.0.2"]) {
      expect(
        evaluateVersionLocks({ manifest: manifest({ companionVersion: v }) }),
      ).toBeNull();
    }
  });

  test("counterfactual: a manifest without capturedAt no longer blocks", () => {
    const m = manifest();
    delete (m as { capturedAt?: string }).capturedAt;
    expect(evaluateVersionLocks({ manifest: m })).toBeNull();
  });

  test("a 2.0 capture missing a P0 ingestion field blocks as BLOCKED_STALE_MANIFEST, naming the field", () => {
    const m = manifest({
      rawV2: {
        schema: "2.0",
        elementGeometryMap: [],
        tickDeltas: [],
        // viewport missing → capturedViewport is a P0 gap
      } as never,
    });
    const b = evaluateVersionLocks({ manifest: m });
    expect(b?.state).toBe("BLOCKED_STALE_MANIFEST");
    expect(b?.detail).toContain("capturedViewport");
  });

  test("a current capture passes the lock and stamps the report header info", () => {
    expect(evaluateVersionLocks({ manifest: manifest() })).toBeNull();
    const r = compute({ appBuildId: "37 · abc1234" });
    expect(r.captureInfo?.companionVersion).toBe(CURRENT_COMPANION_VERSION);
    expect(r.captureInfo?.probeContractVersion).toBe(PROBE_CONTRACT_VERSION);
    expect(r.captureInfo?.buildId).toBe("37 · abc1234");
  });
});

describe("parity verdicts — Handoff 3A rules", () => {
  test("countdown: static-inferred vs Companion-absent → UNVERIFIED capture_suspect (not FAIL)", () => {
    const r = compute({
      manifest: manifest({
        countdown: { present: false, textAt0: null, textAt1200: null, format: null },
      }),
      expected: { ...EXPECTED, countdownStaticProvenance: "inferred" },
    });
    const cd = r.parityChecks.find((c) => c.id === "parity_countdown")!;
    expect(cd.state).toBe("UNVERIFIED");
    expect(cd.reason).toBe("capture_suspect");
  });

  test("countdown: both layers absent + clone renders none → clone check PASSes on matched absence", () => {
    const r = compute({
      manifest: manifest({
        countdown: { present: false, textAt0: null, textAt1200: null, format: null },
      }),
      telemetry: telemetry({
        countdown: {
          present: false,
          slotOnly: false,
          textAt0: null,
          textAt1200: null,
          ticking: false,
        },
      }),
      expected: {
        ...EXPECTED,
        hasCountdown: false,
        countdownStaticProvenance: "observed_absent",
      },
    });
    const cd = r.checks.find((c) => c.id === "countdown")!;
    expect(cd.state).toBe("VERIFIED_PASS");
    expect(cd.evidence).toContain("vắng khớp");
  });

  test("countdown: marker capture (tick unobserved) judges presence + format only", () => {
    const r = compute({
      manifest: manifest({
        countdown: {
          present: true,
          textAt0: "18 Hrs : 36 Min : 07 Sec",
          textAt1200: "18 Hrs : 36 Min : 07 Sec",
          format: "HH:MM:SS",
          via: "marker",
          observedTick: false,
        },
      }),
      telemetry: telemetry({
        countdown: {
          present: true,
          slotOnly: false,
          textAt0: "02:14:52",
          textAt1200: "02:14:51",
          ticking: true,
        },
      }),
    });
    const cd = r.parityChecks.find((c) => c.id === "parity_countdown")!;
    expect(cd.state).toBe("VERIFIED_PASS");
  });

  test("bundle total: matching tier price PASSes; a wrong total FAILs explicitly", () => {
    const good = compute({
      telemetry: telemetry({
        bundleTotal: {
          present: true,
          visible: true,
          text: "Total: $29.00",
          totalPrice: "$29.00",
          tierPrice: "$29.00",
          matchesTier: true,
        },
      }),
      expected: { ...EXPECTED, bundleShowTotal: true },
    });
    expect(
      good.parityChecks.find((c) => c.id === "parity_bundle_total")?.state,
    ).toBe("VERIFIED_PASS");
    const bad = compute({
      telemetry: telemetry({
        bundleTotal: {
          present: true,
          visible: true,
          text: "Total: $58.00",
          totalPrice: "$58.00",
          tierPrice: "$29.00",
          matchesTier: false,
        },
      }),
      expected: { ...EXPECTED, bundleShowTotal: true },
    });
    expect(
      bad.parityChecks.find((c) => c.id === "parity_bundle_total")?.state,
    ).toBe("VERIFIED_FAIL");
  });

  test("accordions by region: FAQ totals compare directly (PASS and FAIL)", () => {
    const regions = [{ region: "faq-sec", kind: "faq", count: 7 }];
    const pass = compute({
      manifest: manifest({
        accordions: { itemCount: 7, initiallyOpenCount: 0, regions },
      }),
      telemetry: telemetry({
        accordion: {
          present: true,
          itemCount: 7,
          openBefore: false,
          openAfter: true,
          clickChangesState: true,
          regions: [{ region: "faq", kind: "faq", count: 7 }],
        },
      }),
    });
    expect(
      pass.parityChecks.find((c) => c.id === "parity_accordion")?.state,
    ).toBe("VERIFIED_PASS");
    const fail = compute({
      manifest: manifest({
        accordions: { itemCount: 7, initiallyOpenCount: 0, regions },
      }),
      telemetry: telemetry({
        accordion: {
          present: true,
          itemCount: 6,
          openBefore: false,
          openAfter: true,
          clickChangesState: true,
          regions: [{ region: "faq", kind: "faq", count: 6 }],
        },
      }),
    });
    expect(
      fail.parityChecks.find((c) => c.id === "parity_accordion")?.state,
    ).toBe("VERIFIED_FAIL");
  });
});

describe("single implementation — the contract after Frozen Companion 2.0 (Build 43)", () => {
  // SUPERSEDES "mirror equivalence": the ES5 mirrors inside
  // capture.js are deleted by design — there is now ONE
  // implementation of the parity semantics (this TS module),
  // fed by the Companion's raw geometry map. What remains to
  // pin across the boundary is the shared stamp: the probe
  // contract version + the sensor payload's presence.
  const captureSrc = readFileSync(
    "tools/chrome-companion/capture.js",
    "utf8",
  );
  const roleboxSrc = readFileSync("client/src/rolebox.ts", "utf8");

  test("PROBE_CONTRACT_VERSION is identical in the TS module and the Companion stamp", () => {
    expect(captureSrc).toContain(
      `var PROBE_CONTRACT_VERSION = "${PROBE_CONTRACT_VERSION}"`,
    );
    expect(CURRENT_COMPANION_VERSION).toBe("2.2.0");
  });

  test("rolebox.ts keeps the shared pick markers; capture.js carries NO mirror implementations", () => {
    expect(roleboxSrc).toContain('indexOf("/cart/add") >= 0');
    expect(roleboxSrc).toContain("swiper-slide-duplicate");
    expect(captureSrc).not.toContain("function timerDecreasedPair(text0, text1)");
    expect(captureSrc).not.toContain("function captureParityScan()");
    expect(captureSrc).not.toContain("videosScoped: scan ? scan.videos : null");
  });

  test("the sensor stamps geometry AFTER the settle sleep (late-injected media included)", () => {
    expect(captureSrc).toContain("function captureGeometry()");
    expect(captureSrc.indexOf("return sleep(1200)")).toBeGreaterThan(0);
    expect(
      captureSrc.indexOf("captureGeometry().then"),
    ).toBeGreaterThan(captureSrc.indexOf("return sleep(1200)"));
  });
});

describe("parity probes — Handoff 3B scan semantics (Việc 4a/4c)", () => {
  test("slide-named CONTAINERS do not overshoot: only leaf-most slides count", () => {
    // Dawn shape: ul.product__media-list.slider__slider wraps
    // li.slider__slide items — the old counter deduped the
    // container tree into garbage counts (69 on the fixture).
    const item = (src: string) =>
      el("li", { cls: "product__media-item slider__slide" }, [
        el("img", { attrs: { src } }),
      ]);
    const buyBox = shopifySection("main", [
      el("ul", { cls: "product__media-list slider__slider" }, [
        item("https://cdn.example.com/1.jpg"),
        item("https://cdn.example.com/2.jpg"),
        item("https://cdn.example.com/3.jpg"),
      ]),
      el("form", { attrs: { action: "/cart/add" } }, [
        el("button", { attrs: { type: "submit" }, text: "Add to cart" }),
      ]),
    ]);
    const scan = parityProbeScan(el("div", {}, [buyBox]), WIN, "source");
    expect(scan.gallery).toEqual({ count: 3, via: "slides" });
  });

  test("the media-richest form-bearing section wins the buy-box root", () => {
    const smallFormSection = shopifySection("related", [
      el("img", { attrs: { src: "https://cdn.example.com/r1.jpg" } }),
      el("form", { attrs: { action: "/cart/add" } }, [
        el("button", { attrs: { type: "submit" }, text: "Add" }),
      ]),
    ]);
    const realBuyBox = shopifySection("main", [
      el("img", { attrs: { src: "https://cdn.example.com/m1.jpg" } }),
      el("img", { attrs: { src: "https://cdn.example.com/m2.jpg" } }),
      el("img", { attrs: { src: "https://cdn.example.com/m3.jpg" } }),
      el("img", { attrs: { src: "https://cdn.example.com/m4.jpg" } }),
      el("form", { attrs: { action: "/cart/add" } }, [
        el("button", { attrs: { type: "submit" }, text: "Add to cart" }),
      ]),
    ]);
    const scan = parityProbeScan(
      el("div", {}, [smallFormSection, realBuyBox]),
      WIN,
      "source",
    );
    expect(scan.buyBoxFound).toBe(true);
    // The root is the main section: its 4 distinct media are
    // counted (media-column fallback — no slide classes here).
    expect(scan.gallery.count).toBe(4);
    expect(scan.gallery.via).toBe("media");
  });

  test("no form and no CTA anywhere → no buy-box root (honest absence)", () => {
    const plain = shopifySection("main", [
      el("img", { attrs: { src: "https://cdn.example.com/a.jpg" } }),
    ]);
    const scan = parityProbeScan(el("div", {}, [plain]), WIN, "source");
    expect(scan.buyBoxFound).toBe(false);
    expect(scan.gallery).toEqual({ count: 0, via: "none" });
  });

  test("header/footer disclosures are theme chrome — out of scope on both sides", () => {
    const details = (q: string) =>
      el("details", {}, [el("summary", { text: q })]);
    const header = shopifySection("sections--1__header", [
      el("header", {}, [details("Menu"), details("Search")]),
    ]);
    const footer = shopifySection("sections--1__footer", [
      el("footer", {}, [details("Links"), details("Legal")]),
    ]);
    const main = shopifySection("template--1__main", [
      el("h2", { text: "Frequently Asked Questions" }),
      details("Does it work?"),
      details("How do I clean them?"),
    ]);
    const scan = parityProbeScan(
      el("div", {}, [header, main, footer]),
      WIN,
      "source",
    );
    // Report 131's shape: source 11 = FAQ 7 + header 2 +
    // footer 2; the chrome 4 must not inflate the total.
    expect(scan.accordions.total).toBe(2);
    expect(scan.accordions.regions).toEqual([
      { region: "template--1__main", kind: "faq", count: 2, headingFaq: true },
    ]);
  });

  test("a region can carry BOTH kinds: buy-box questions vs disclosures split per item", () => {
    const details = (q: string) =>
      el("details", {}, [el("summary", { text: q })]);
    const buyBox = shopifySection("template--1__main", [
      el("h1", { text: "Massage Insoles" }),
      details("Discount Different Sizes"),
      details("Shipping & Delivery"),
      details("What if they don't fit?"),
    ]);
    const scan = parityProbeScan(el("div", {}, [buyBox]), WIN, "source");
    expect(scan.accordions.total).toBe(3);
    expect(scan.accordions.regions).toEqual([
      { region: "template--1__main", kind: "disclosure", count: 2 },
      { region: "template--1__main", kind: "faq", count: 1 },
    ]);
  });

  test("videos in theme chrome are out of scope; body videos count", () => {
    const video = (src: string) => el("video", { attrs: { src } });
    const header = el("header", {}, [video("https://cdn.example.com/h.mp4")]);
    const main = shopifySection("template--1__main", [
      video("https://cdn.example.com/a.mp4"),
      video("https://cdn.example.com/b.mp4"),
    ]);
    const scan = parityProbeScan(el("div", {}, [header, main]), WIN, "source");
    expect(scan.videos.total).toBe(2);
  });

  test("gallery verdict: legacy-fallback source absence is UNVERIFIED capture_suspect, never a FAIL", () => {
    const report = compute({
      manifest: manifest({
        gallery: {
          present: false,
          slideCount: 1,
          clickChangesMedia: false,
          countVia: "legacy",
        },
      }),
    });
    const g = report.parityChecks.find((c) => c.id === "parity_gallery");
    expect(g?.state).toBe("UNVERIFIED");
    expect(g?.reason).toBe("capture_suspect");
  });

  test("gallery verdict counterfactual: a SCOPED source absence still FAILs against a clone gallery", () => {
    const report = compute({
      manifest: manifest({
        gallery: {
          present: false,
          slideCount: 1,
          clickChangesMedia: false,
          countVia: "slides",
        },
      }),
    });
    const g = report.parityChecks.find((c) => c.id === "parity_gallery");
    expect(g?.state).toBe("VERIFIED_FAIL");
  });
});
