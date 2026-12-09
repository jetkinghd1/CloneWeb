// Build 65 (WS3) — formation width (Gemini ruling Q5):
// per-section W_span/rho IR, desktop max-width from the
// measured span (760px cap removed for measured sections),
// mobile recursive flattening, comparison label column,
// sticky pre-allocation, Y-projection dead-space helpers.
// Counterfactual: paired sections at rho .36 (540px) and
// rho .86 (1290px) must land at their own spans — neither
// a universal cap nor a universal full width.

import { describe, expect, test } from "bun:test";
import { chromium } from "playwright";
import {
  STICKY_CLEARANCE_STYLE,
  preservedSectionHtml,
  sectionShellCss,
} from "../client/src/export";
import { deriveSectionSpans } from "../server/src/actions";
import { sourceMaxInterSectionGap } from "../client/src/verification";
import type { GeometryEntry } from "../client/src/parity-probes";
import type { PreservedSectionForm } from "../client/src/clone-shared";

const LONG_PROSE = Array.from(
  { length: 24 },
  (_, i) =>
    `Sentence ${i} about long hours on your feet and the relief a good insole brings to tired arches.`,
).join(" ");

function entry(
  partial: Partial<GeometryEntry> & { rect: [number, number, number, number] },
): GeometryEntry {
  return {
    nid: partial.nid ?? 1,
    parentNid: partial.parentNid ?? 0,
    tag: partial.tag ?? "DIV",
    cls: partial.cls ?? "",
    sec: partial.sec ?? "sec-a",
    rect: partial.rect,
    styles: partial.styles ?? {},
    text: partial.text ?? "",
  } as GeometryEntry;
}

describe("Build 65 WS3 — deriveSectionSpans", () => {
  const map: GeometryEntry[] = [
    entry({ nid: 1, sec: "sec-a", rect: [100, 0, 200, 50] }),
    entry({ nid: 2, sec: "sec-a", rect: [440, 0, 200, 50] }),
    entry({ nid: 3, sec: "sec-b", rect: [100, 0, 600, 50] }),
    entry({ nid: 4, sec: "sec-b", rect: [790, 0, 600, 50] }),
    // sec-a grid container: 2 cols, tall children -> flatten.
    entry({
      nid: 10,
      sec: "sec-a",
      cls: "cols wrap",
      rect: [100, 100, 540, 220],
      styles: { display: "grid", gridCols: "repeat(2, 1fr)" },
    }),
    entry({ nid: 11, sec: "sec-a", parentNid: 10, rect: [100, 100, 260, 200] }),
    entry({ nid: 12, sec: "sec-a", parentNid: 10, rect: [380, 100, 260, 200] }),
    // sec-b icon row: flex row, children <= 48px -> exempt.
    entry({
      nid: 20,
      sec: "sec-b",
      cls: "icons",
      rect: [100, 100, 600, 40],
      styles: { display: "flex", flexDirection: "row" },
    }),
    entry({ nid: 21, sec: "sec-b", parentNid: 20, rect: [100, 100, 180, 40] }),
    entry({ nid: 22, sec: "sec-b", parentNid: 20, rect: [300, 100, 180, 40] }),
    entry({ nid: 23, sec: "sec-b", parentNid: 20, rect: [500, 100, 180, 40] }),
  ];
  const spans = deriveSectionSpans(map, 1500);

  test("span + rho measured per section", () => {
    expect(spans.get("sec-a")?.spanPx).toBe(540);
    expect(spans.get("sec-a")?.rho).toBe(0.36);
    expect(spans.get("sec-b")?.spanPx).toBe(1290);
    expect(spans.get("sec-b")?.rho).toBe(0.86);
  });

  test("grid container flattens; the icon row is exempt", () => {
    expect(spans.get("sec-a")?.flattenSelectors).toContain(".cols.wrap");
    expect(spans.get("sec-b")?.flattenSelectors).toEqual([]);
  });
});

describe("Build 65 WS3 — shell formation", () => {
  test("desktop prose width derives from the measured span", () => {
    const a = sectionShellCss("csp-sec-a", true, { spanPx: 540, spanRho: 0.36 });
    expect(a).toContain("max-width:572px");
    const b = sectionShellCss("csp-sec-b", true, { spanPx: 1290, spanRho: 0.86 });
    expect(b).toContain("max-width:1322px");
    const full = sectionShellCss("csp-sec-c", true, { spanPx: 1455, spanRho: 0.97 });
    expect(full).toContain("max-width:none");
  });

  test("flatten + table rules are emitted", () => {
    const css = sectionShellCss("csp-sec-a", false, {
      flattenSelectors: [".cols.wrap"],
      hasTable: true,
    });
    expect(css).toContain("grid-template-columns:1fr!important");
    expect(css).toContain("td:first-child");
    expect(css).toContain("min-width:140px");
    // EXIT-round lock: flattened children take width:100%
    // as BORDER-BOX — content-box made a padded child
    // (FeetyFirst multicolumn __info: 350 content + 50
    // padding = 400) overflow the 380px viewport and the
    // mobile-fidelity gate caught it (2 FAILING -> ALL PASS).
    expect(css).toContain("box-sizing:border-box!important");
  });

  test("sticky clearance pre-allocates 88px", () => {
    // Superseded by Build 74 (WS3, ruling F3): the bar is
    // in-flow now — no fixed pre-allocation remains.
    expect(STICKY_CLEARANCE_STYLE).toContain("--csp-sticky-bar-h:0px");
    expect(STICKY_CLEARANCE_STYLE).not.toContain("padding-bottom");
  });

  test("source gap helper reads paint spans", () => {
    const gap = sourceMaxInterSectionGap({
      roleBoxes: [
        { key: "a", sourceSectionId: "a", paintSpan: { leafTop: 0, leafBottom: 400 } },
        { key: "b", sourceSectionId: "b", paintSpan: { leafTop: 700, leafBottom: 900 } },
      ],
    } as never);
    expect(gap).toBe(300);
  });
});

describe("Build 65 WS3 — live formation counterfactual", () => {
  test("paired spans land at their own widths; mobile flattens; table label >= 140", async () => {
    const prose = (id: string, spanPx: number, spanRho: number) =>
      preservedSectionHtml({
        id,
        regionId: id,
        label: id,
        order: 0,
        basis: "preservation",
        html: `<div class="rich"><p>${LONG_PROSE}</p></div>`,
        css: "",
        settings: [],
        blocks: [],
        animations: [],
        spanPx,
        spanRho,
      } as PreservedSectionForm);
    const flat = preservedSectionHtml({
      id: "sec-flat",
      regionId: "sec-flat",
      label: "flat",
      order: 1,
      basis: "preservation",
      html:
        `<div class="cols"><div class="col"><p>${LONG_PROSE}</p></div>` +
        `<div class="col"><p>${LONG_PROSE}</p></div></div>` +
        `<table><tr><td>Arch support rating</td><td>Yes</td><td>No</td><td>No</td></tr></table>`,
      css: ".cols{display:grid;grid-template-columns:1fr 1fr;gap:16px}",
      settings: [],
      blocks: [],
      animations: [],
      mobileFlatten: [".cols"],
    } as PreservedSectionForm);
    const page =
      `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0}</style></head><body>` +
      prose("sec-narrow", 540, 0.36) +
      prose("sec-wide", 1290, 0.86) +
      flat +
      `</body></html>`;
    const server = Bun.serve({
      port: 0,
      fetch: () =>
        new Response(page, { headers: { "content-type": "text/html" } }),
    });
    const browser = await chromium.launch();
    try {
      const ctx = await browser.newContext({ viewport: { width: 1500, height: 900 } });
      const pg = await ctx.newPage();
      await pg.goto(`http://127.0.0.1:${server.port}/`, {
        waitUntil: "load",
        timeout: 20000,
      });
      const widths = await pg.evaluate(() => {
        const w = (id: string) => {
          const el = document.querySelector(
            `#csp-sec-${id}>div:first-of-type`,
          ) as HTMLElement | null;
          return el ? Math.round(el.getBoundingClientRect().width) : -1;
        };
        return { narrow: w("sec-narrow"), wide: w("sec-wide") };
      });
      expect(Math.abs(widths.narrow - 572)).toBeLessThanOrEqual(24);
      expect(Math.abs(widths.wide - 1322)).toBeLessThanOrEqual(24);
      await pg.setViewportSize({ width: 380, height: 768 });
      await pg.waitForTimeout(250);
      const mobile = await pg.evaluate(() => {
        const cols = Array.from(
          document.querySelectorAll("#csp-sec-sec-flat .col"),
        ) as HTMLElement[];
        const first = cols[0]!.getBoundingClientRect();
        const second = cols[1]!.getBoundingClientRect();
        const p = document.querySelector(
          "#csp-sec-sec-flat .col p",
        ) as HTMLElement;
        const td = document.querySelector(
          "#csp-sec-sec-flat table td:first-child",
        ) as HTMLElement;
        return {
          stacked: second.top >= first.bottom - 2,
          pWidth: Math.round(p.getBoundingClientRect().width),
          tdWidth: Math.round(td.getBoundingClientRect().width),
        };
      });
      expect(mobile.stacked).toBe(true);
      expect(mobile.pWidth).toBeGreaterThanOrEqual(332);
      expect(mobile.tdWidth).toBeGreaterThanOrEqual(140);
    } finally {
      await browser.close();
      server.stop(true);
    }
  }, 60000);
});
