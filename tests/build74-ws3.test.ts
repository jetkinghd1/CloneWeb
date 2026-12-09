// Build 74 (WS3) — layoutFrame + mobile formation + in-flow
// sticky (ruling F2/F3): deriveSectionSpans records centre
// ratio + [intro|widget] split + widget span; the shell
// applies the frame to every preserved section; the verifier
// gates per-section rho/mu and per-section intra voids; the
// sticky bar mounts in flow after the footer.
import { describe, expect, test } from "bun:test";
import { chromium } from "playwright";
import {
  deriveSectionSpans,
  type GeometryEntry,
} from "../server/src/actions";
import {
  blankForm,
  type CloneForm,
  type ModuleState,
} from "../client/src/clone-shared";
import {
  buildPreviewHtml,
  sectionShellCss,
} from "../client/src/export";
import { computeVerificationReport } from "../client/src/verification";

const geo = (
  nid: number,
  parentNid: number,
  cls: string,
  rect: [number, number, number, number],
  extra?: Partial<GeometryEntry>,
): GeometryEntry =>
  ({
    nid,
    parentNid,
    tag: "DIV",
    cls,
    sec: "shopify-section-split",
    rect,
    styles: { display: "block", visibility: "visible" },
    ...extra,
  }) as GeometryEntry;

describe("Build 74 WS3 — layoutFrame derivation", () => {
  test("1280px [38|62] split at 1600 capture: span, centre, fr", () => {
    const map: GeometryEntry[] = [
      geo(1, 0, "split-wrap", [160, 0, 1280, 300], {
        styles: {
          display: "grid",
          visibility: "visible",
          gridCols: "486px 794px",
        } as never,
      }),
      geo(2, 1, "intro", [160, 0, 486, 300]),
      geo(3, 1, "widget", [646, 0, 794, 300]),
      geo(4, 0, "leaf-a", [200, 10, 300, 40]),
      geo(5, 0, "leaf-b", [700, 10, 500, 40]),
    ];
    const spans = deriveSectionSpans(map, 1600);
    const s = spans.get("split")!;
    expect(s.spanPx).toBe(1280);
    expect(s.centerRatio).toBe(0.5);
    expect(s.split2Col?.fr[0]).toBeCloseTo(0.38, 1);
    expect(s.split2Col?.fr[1]).toBeCloseTo(0.62, 1);
  });

  test("shell applies span cap to non-prose sections + split fr + stacked height resets", () => {
    const css = sectionShellCss("csp-sec-x", false, {
      spanPx: 1280,
      spanRho: 0.8,
      split2Col: { selector: ".split-wrap", fr: [0.38, 0.62] },
      flattenSelectors: [".split-wrap"],
    });
    expect(css).toContain("max-width:1312px");
    expect(css).toContain("grid-template-columns:0.38fr 0.62fr");
    expect(css).toContain("grid-auto-rows:auto!important");
    expect(css).toContain("height:auto!important;min-height:0!important");
  });
});

describe("Build 74 WS3 — rho/mu + per-section void gates", () => {
  const manifest = {
    videos: [],
    countdown: { present: false, textAt0: "", slotOnly: false },
    gallery: { present: false, dots: 0 },
    accordions: [],
    marqueePresent: false,
    priceSamples: [],
    roleBoxes: [
      {
        key: "s1",
        headingHash: "h",
        viewportWidth: 1600,
        moduleAR: 1,
        paintSpan: {
          boxTop: 0,
          boxBottom: 500,
          leafTop: 20,
          leafBottom: 480,
          leafLeft: 160,
          leafRight: 1440,
        },
      },
    ],
  } as never;
  const telemetry = (spans: unknown) =>
    ({
      images: { total: 0, loaded: 0, broken: 0, pending: 0 },
      videos: [],
      countdown: { present: false },
      gallery: { dots: 0 },
      accordion: { total: 0, collapsed: 0 },
      interactionSweep: { total: 0, dead: 0, untested: 0, failures: [] },
      priceSamples: [],
      roleBoxes: [],
      sectionPaint: [],
      bundleCoherence: null,
      consoleErrors: [],
      failedRequests: [],
      markupLeaks: [],
      rawTokenLeaks: [],
      marqueePresent: false,
      phase2: null,
      mobile: null,
      sectionSpans: spans,
    }) as never;
  const run = (spans: unknown) =>
    computeVerificationReport({
      runId: "r",
      analysisId: 1,
      sourceUrl: "https://example.com/p",
      bridgeOnline: true,
      telemetry: telemetry(spans),
      manifest,
      expected: {
        currency: "USD",
        priceFormat: null,
        hasCountdown: false,
        countdownSlotOnly: false,
        hydrationRequired: false,
      } as never,
    });

  test("faithful frame passes both gates", () => {
    const r = run([{ key: "s1", rho: 0.8, mu: 0.5, voidPx: 40 }]);
    expect(r.checks.find((c) => c.id === "layout_frame_fidelity")?.state).toBe(
      "VERIFIED_PASS",
    );
    expect(
      r.checks.find((c) => c.id === "desktop_dead_space_projection")?.state,
    ).toBe("VERIFIED_PASS");
  });

  test("a shifted, widened, void-heavy clone fails both gates", () => {
    const r = run([{ key: "s1", rho: 0.45, mu: 0.3, voidPx: 300 }]);
    expect(r.checks.find((c) => c.id === "layout_frame_fidelity")?.state).toBe(
      "VERIFIED_FAIL",
    );
    expect(
      r.checks.find((c) => c.id === "desktop_dead_space_projection")?.state,
    ).toBe("VERIFIED_FAIL");
  });
});

describe("Build 74 WS3 — in-flow sticky bar", () => {
  test("bar renders sticky, after the footer, with no body pre-allocation", () => {
    const form = blankForm();
    form.accentHex = "#e8641c";
    form.productName = "Shoe";
    form.productTitle = "Shoe";
    form.price = "29.00";
    form.stickyBar = true;
    form.footerNewsletter = "Join us";
    const modules = [
      { id: "product_details", enabled: true },
      { id: "sticky_bar", enabled: true },
      { id: "footer", enabled: true },
    ] as ModuleState[];
    const html = buildPreviewHtml(form, modules, {});
    expect(html).toContain("position:sticky;bottom:0");
    expect(html).not.toContain("body{padding-bottom");
    expect(html.indexOf("data-sticky-atc")).toBeGreaterThan(
      html.indexOf('data-csp-module="footer"'),
    );
  });

  test("live: bar hidden while the buy box is visible; settles below the footer at max scroll", async () => {
    const form = blankForm();
    form.accentHex = "#e8641c";
    form.productName = "Shoe";
    form.productTitle = "Shoe";
    form.price = "29.00";
    form.stickyBar = true;
    form.footerNewsletter = "Join us";
    form.preservedSections = [
      {
        id: "sec-tall",
        regionId: "r-tall",
        label: "Tall",
        order: 1,
        basis: "test",
        html: `<div style="height:2400px"><p>TALL</p></div>`,
        css: "",
        settings: [],
        blocks: [],
        animations: [],
      },
    ] as CloneForm["preservedSections"];
    const modules = [
      { id: "product_details", enabled: true },
      { id: "generic_block", enabled: true },
      { id: "footer", enabled: true },
      { id: "sticky_bar", enabled: true },
    ] as ModuleState[];
    const html = buildPreviewHtml(form, modules, {});
    const server = Bun.serve({
      port: 0,
      fetch: () =>
        new Response(html, { headers: { "content-type": "text/html" } }),
    });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
      await page.goto(`http://127.0.0.1:${server.port}/`, { waitUntil: "load" });
      await page.waitForTimeout(500);
      const atTop = await page.evaluate(() => {
        const bar = document.querySelector("[data-sticky-atc]")!;
        return getComputedStyle(bar).visibility;
      });
      expect(atTop).toBe("hidden");
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForTimeout(500);
      const atBottom = await page.evaluate(() => {
        const bar = document.querySelector("[data-sticky-atc]")!;
        const footer = document.querySelector('[data-csp-module="footer"]')!;
        const br = bar.getBoundingClientRect();
        const fr = footer.getBoundingClientRect();
        return {
          visibility: getComputedStyle(bar).visibility,
          barTopVsFooterBottom: Math.round(br.top - fr.bottom),
        };
      });
      expect(atBottom.visibility).toBe("visible");
      // In flow after the footer: at max scroll the bar's
      // top is at or below the footer's bottom (no overlap).
      expect(atBottom.barTopVsFooterBottom).toBeGreaterThanOrEqual(-2);
    } finally {
      await browser.close();
      server.stop();
    }
  }, 90000);
});
