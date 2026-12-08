// Build 63 (WS-B + WS-C + WS-D) — callout_badge mediaFit,
// the site_footer Region Coverage Gate, and the stats_band
// visual variant. All three read MEASURED structure only:
// a compact contain-painted image paired with copy, a
// painted footer landmark in the full page HTML, and the
// stats region's own gauge geometry (SVG/canvas gauges,
// square CSS percentage discs, filled bars, or nothing).

import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  deriveMediaFitBelts,
  deriveStatsVariant,
  extractFooter,
  footerLandmarkPresent,
  parseVaultPayload,
  regionCoverageGapsOf,
} from "../server/src/actions";
import { mediaFitBeltCss, statsRingsHtml } from "../client/src/export";
import type { GeometryEntry } from "../client/src/parity-probes";

const entry = (over: Record<string, unknown>): GeometryEntry =>
  ({
    nid: 1,
    parentNid: 0,
    tag: "DIV",
    rect: [0, 0, 100, 100],
    ...over,
  }) as GeometryEntry;

describe("Build 63 WS-B — mediaFit derivation", () => {
  test("a compact contain image paired with copy yields a belt", () => {
    const belts = deriveMediaFitBelts([
      entry({ sec: "s1", tag: "P", text: "Covered by our 90-day guarantee, no questions asked at all." }),
      entry({
        sec: "s1",
        tag: "IMG",
        cls: "badge-seal badge-seal--gold extra",
        src: "https://cdn.example.com/seal.png",
        rect: [0, 0, 120, 120],
        styles: { objectFit: "contain" },
      }),
    ]);
    expect(belts.length).toBe(1);
    expect(belts[0]?.fit).toBe("contain");
    // Class chain capped at the first 3 tokens (capture cap).
    expect(belts[0]?.cls).toBe("badge-seal badge-seal--gold extra");
  });
  test("counterfactual: cover fit, oversized image, and copy-free section yield NO belt", () => {
    const copy = entry({ sec: "s1", tag: "P", text: "Covered by our 90-day guarantee, no questions asked at all." });
    expect(
      deriveMediaFitBelts([
        copy,
        entry({ sec: "s1", tag: "IMG", cls: "seal", src: "https://cdn.example.com/a.png", rect: [0, 0, 120, 120], styles: { objectFit: "cover" } }),
      ]).length,
    ).toBe(0);
    expect(
      deriveMediaFitBelts([
        copy,
        entry({ sec: "s1", tag: "IMG", cls: "seal", src: "https://cdn.example.com/a.png", rect: [0, 0, 900, 300], styles: { objectFit: "contain" } }),
      ]).length,
    ).toBe(0);
    expect(
      deriveMediaFitBelts([
        entry({ sec: "s1", tag: "IMG", cls: "seal", src: "https://cdn.example.com/a.png", rect: [0, 0, 120, 120], styles: { objectFit: "contain" } }),
      ]).length,
    ).toBe(0);
  });
  test("the belt CSS pins contain inside the section scope only", () => {
    const css = mediaFitBeltCss("csp-sec-9", { cls: "badge-seal gold", fit: "contain" });
    expect(css).toContain("#csp-sec-9 img.badge-seal.gold{object-fit:contain!important;}");
    expect(css.startsWith("<style>")).toBe(true);
    expect(mediaFitBeltCss("csp-sec-9", null)).toBe("");
    expect(mediaFitBeltCss("csp-sec-9", { cls: "x", fit: "cover" })).toBe("");
  });
});

describe("Build 63 WS-D — stats variant derivation", () => {
  const pct = (sec: string, rect: [number, number, number, number], over: Record<string, unknown> = {}) =>
    entry({ sec, tag: "DIV", text: "95%", rect, ...over });
  test("square CSS percentage discs measure ring (pinned-store shape)", () => {
    expect(
      deriveStatsVariant([
        pct("stats", [0, 0, 70, 70]),
        pct("stats", [0, 90, 70, 70]),
        pct("stats", [0, 180, 70, 70]),
      ]),
    ).toBe("ring");
  });
  test("an SVG gauge measures ring regardless of cell shape", () => {
    expect(
      deriveStatsVariant([
        pct("stats", [0, 0, 200, 30]),
        pct("stats", [0, 40, 200, 30]),
        entry({ sec: "stats", tag: "SVG", rect: [0, 0, 84, 84] }),
      ]),
    ).toBe("ring");
  });
  test("counterfactual: a wide thin filled track measures bar", () => {
    expect(
      deriveStatsVariant([
        pct("stats", [0, 0, 60, 30]),
        pct("stats", [0, 40, 60, 30]),
        entry({ sec: "stats", tag: "DIV", rect: [0, 20, 240, 10], styles: { backgroundColor: "rgb(246, 110, 43)" } }),
      ]),
    ).toBe("bar");
  });
  test("counterfactual: bare percentage text measures plain; no stats region measures unmeasured", () => {
    expect(
      deriveStatsVariant([
        pct("stats", [0, 0, 60, 30]),
        pct("stats", [0, 40, 60, 30]),
      ]),
    ).toBe("plain");
    expect(deriveStatsVariant([entry({ sec: "hero", tag: "H1", text: "Hello" })])).toBe("");
    expect(deriveStatsVariant([])).toBe("");
  });
  test("pinned Dec-7 captures: Steppillow + Stepprs stats measure ring (CSS discs)", () => {
    const db = new Database("app.db", { readonly: true });
    for (const id of [1, 2]) {
      const row = db
        .query("SELECT payload_json FROM capture_vault WHERE id = ?")
        .get(id) as { payload_json: string } | null;
      expect(row).not.toBeNull();
      const payload = parseVaultPayload(row!.payload_json);
      expect(payload).not.toBeNull();
      expect(
        deriveStatsVariant(
          payload!.elementGeometryMap as unknown as GeometryEntry[],
        ),
      ).toBe("ring");
    }
    db.close();
  });
});

describe("Build 63 WS-D — stats renderer honors the variant", () => {
  const form = (variant: string) =>
    ({
      stats: [
        { value: "95%", label: "Reduced Foot Pain: Arch support helps." },
        { value: "90%", label: "Improved Comfort: Every step." },
      ],
      statsVariant: variant,
      statsCta: "",
    }) as never;
  test("bar renders measured bars and no SVG rings", () => {
    const html = statsRingsHtml(form("bar"), "#f66");
    expect(html).toContain('data-stat-bar style="width:95%');
    expect(html).toContain('data-stat-bar style="width:90%');
    expect(html).not.toContain("data-stat-ring");
  });
  test("plain renders value + label with no gauge at all", () => {
    const html = statsRingsHtml(form("plain"), "#f66");
    expect(html).toContain("data-stat-plain");
    expect(html).not.toContain("data-stat-ring");
    expect(html).not.toContain("data-stat-bar");
  });
  test("ring and unmeasured keep the legacy SVG-ring rendering", () => {
    for (const v of ["ring", ""]) {
      const html = statsRingsHtml(form(v), "#f66");
      expect(html).toContain("data-stat-ring");
      expect(html).not.toContain("data-stat-bar");
    }
  });
});

describe("Build 63 WS-C — site_footer coverage gate", () => {
  const footerHtml = `<main><p>Product</p></main><footer class="footer"><h2>Help</h2><ul><li><a href="/a">Shipping</a></li><li><a href="/b">Returns</a></li></ul></footer>`;
  const bareDraft = (over: Record<string, unknown> = {}) =>
    ({
      footerColumns: [],
      footerNewsletter: "",
      detectedSections: ["gallery"],
      preservedSections: [],
      ...over,
    }) as never;
  test("landmark signatures: <footer>, contentinfo, footer-group section", () => {
    expect(footerLandmarkPresent(footerHtml)).toBe(true);
    expect(footerLandmarkPresent(`<main></main><div role="contentinfo">x</div>`)).toBe(true);
    expect(
      footerLandmarkPresent(`<main></main><section id="shopify-section-footer-group">x</section>`),
    ).toBe(true);
    expect(footerLandmarkPresent(`<main><p>no footer here</p></main>`)).toBe(false);
    expect(footerLandmarkPresent("")).toBe(false);
  });
  test("a painted footer mapping to NO construct is a coverage gap", () => {
    expect(regionCoverageGapsOf(footerHtml, bareDraft())).toEqual(["footer"]);
  });
  test("any footer construct covers the landmark (columns / newsletter / module / preserved)", () => {
    expect(
      regionCoverageGapsOf(footerHtml, bareDraft({ footerColumns: [{ heading: "Help", links: ["Shipping"] }] })),
    ).toEqual([]);
    expect(
      regionCoverageGapsOf(footerHtml, bareDraft({ footerNewsletter: "Join us" })),
    ).toEqual([]);
    expect(
      regionCoverageGapsOf(footerHtml, bareDraft({ detectedSections: ["gallery", "footer"] })),
    ).toEqual([]);
    expect(
      regionCoverageGapsOf(
        footerHtml,
        bareDraft({ preservedSections: [{ sourceSectionId: "footer-group-1", label: "", regionId: "" }] }),
      ),
    ).toEqual([]);
    expect(regionCoverageGapsOf(`<main><p>x</p></main>`, bareDraft())).toEqual([]);
  });
  test("extractFooter reads a footer-group landmark without a literal <footer> element", () => {
    const html = `<main><p>x</p></main><section id="shopify-section-footer-group"><h2>Company</h2><ul><li><a href="/about">About us</a></li><li><a href="/contact">Contact</a></li></ul><h2>Support</h2><ul><li><a href="/faq">FAQ</a></li><li><a href="/ship">Shipping</a></li></ul></section>`;
    const f = extractFooter(html);
    expect(f.columns.length).toBe(2);
    expect(f.columns[0]?.heading).toBe("Company");
    expect(f.columns[0]?.links).toContain("About us");
  });
});
