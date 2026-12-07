// Build 62 · WS-C (card_rail construct + carousel mobile
// re-formation) and WS-E (baking kill) — Gemini pivot
// ruling 2026-12-07. Oracle locks: real-capture belt
// values, counterfactual mutations on synthetic geometry,
// and value-driven CSS (no sample constants in code).
import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  deriveCardRailBeltsBySection,
  parseVaultPayload,
} from "../server/src/actions";
import {
  cardRailBeltCss,
  carouselMobileReformCss,
  preservedSectionHtml,
} from "../client/src/export";

function cloudsoleMap(): any[] {
  const db = new Database("app.db", { readonly: true });
  const row = db.query(
    "SELECT payload_json FROM capture_vault WHERE url LIKE '%cloudsole%'",
  ).get() as any;
  const payload: any = parseVaultPayload(row.payload_json);
  return payload.elementGeometryMap ?? [];
}

describe("Build 62 WS-C · card_rail derivation (real CloudSole capture)", () => {
  test("FBW product grid derives a 3-col belt with whole class tokens", () => {
    const belts = deriveCardRailBeltsBySection(cloudsoleMap());
    const fbw = [...belts.entries()].find(([k]) =>
      k.includes("featured_collection"),
    );
    expect(fbw).toBeTruthy();
    const belt = fbw![1];
    expect(belt.cols).toBe(3);
    expect(belt.cardW).toBe(340);
    // The geometry map's class strings are length-capped:
    // the belt keeps at most 3 tokens so no truncated tail
    // token can poison the selector.
    expect(belt.trackCls.split(/\s+/).length).toBeLessThanOrEqual(3);
    expect(belt.trackCls).toContain("grid");
  });
});

describe("Build 62 WS-C · card_rail derivation (counterfactual geometry)", () => {
  const entry = (e: any) => e;
  function gridMap(cols: number, rows: number, cardW: number) {
    const map: any[] = [
      entry({ nid: 1, sec: "sec-x", tag: "UL", cls: "grid product-grid", rect: [0, 0, cols * cardW + (cols - 1) * 20, rows * 220], parentNid: 0 }),
    ];
    let nid = 2;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cardNid = nid++;
        map.push(entry({ nid: cardNid, sec: "sec-x", tag: "LI", cls: "grid__item", rect: [c * (cardW + 20), r * 220, cardW, 200], parentNid: 1 }));
        map.push(entry({ nid: nid++, sec: "sec-x", tag: "IMG", cls: "", rect: [c * (cardW + 20), r * 220, cardW, 120], parentNid: cardNid, hm: true }));
        map.push(entry({ nid: nid++, sec: "sec-x", tag: "H3", cls: "", rect: [c * (cardW + 20), r * 220 + 130, cardW, 30], parentNid: cardNid, text: "A product title" }));
      }
    }
    return map;
  }

  test("a 2x2 grid derives cols=2 (the belt follows the mutation)", () => {
    const belts = deriveCardRailBeltsBySection(gridMap(2, 2, 300) as never);
    expect(belts.get("sec-x")?.cols).toBe(2);
    expect(belts.get("sec-x")?.cardW).toBe(300);
  });

  test("an overflowing single row is a slider track — no belt", () => {
    // 6 cards in ONE row, combined width far beyond the
    // parent: a carousel track, owned by the carousel
    // construct, never by card_rail.
    const map = gridMap(6, 1, 300);
    (map[0] as any).rect = [0, 0, 500, 220]; // parent narrower than the row
    const belts = deriveCardRailBeltsBySection(map as never);
    expect(belts.get("sec-x")).toBeUndefined();
  });

  test("prose siblings without media+heading cards derive no belt", () => {
    const map: any[] = [
      { nid: 1, sec: "sec-p", tag: "DIV", cls: "rich-text", rect: [0, 0, 900, 300], parentNid: 0 },
      { nid: 2, sec: "sec-p", tag: "P", cls: "", rect: [0, 0, 280, 200], parentNid: 1, text: "Just a paragraph of prose text here." },
      { nid: 3, sec: "sec-p", tag: "P", cls: "", rect: [300, 0, 280, 200], parentNid: 1, text: "Another paragraph of prose text." },
      { nid: 4, sec: "sec-p", tag: "P", cls: "", rect: [600, 0, 280, 200], parentNid: 1, text: "A third paragraph of prose text." },
    ];
    const belts = deriveCardRailBeltsBySection(map as never);
    expect(belts.get("sec-p")).toBeUndefined();
  });
});

describe("Build 62 WS-C · card_rail mobile law CSS", () => {
  const section = (cols: number) =>
    ({
      id: "s1",
      cardRailBelt: { cols, cardW: 340, gapPx: 40, trackCls: "grid product-grid contains-card" },
    }) as never;

  test("multi-col belt emits the ≤767px single-column law on the measured track", () => {
    const css = cardRailBeltCss("csp-sec-s1", section(3));
    expect(css).toContain("@media (max-width:767px)");
    expect(css).toContain(".grid.product-grid.contains-card");
    expect(css).toContain("grid-template-columns:minmax(0,1fr)!important");
  });

  test("a 1-col belt emits nothing (already lawful)", () => {
    expect(cardRailBeltCss("csp-sec-s1", section(1))).toBe("");
  });
});

describe("Build 62 WS-C · carousel mobile re-formation CSS", () => {
  const cfg = (over: any = {}) =>
    ({
      perViewDesktop: 2,
      perViewMobile: 1,
      perMoveDesktop: 1,
      gapDesktopPx: 40,
      gapMobilePx: 15,
      sidePaddingMobilePx: 24,
      autoplay: false,
      autoplayMs: 5000,
      initialOffsetPx: 0,
      loop: true,
      destroyDesktop: false,
      arrows: true,
      dots: true,
      ...over,
    }) as never;

  test("emits the measured mobile slide width + track side padding", () => {
    const css = carouselMobileReformCss("csp-sec-s1", cfg());
    expect(css).toContain("@media (max-width: 749px)");
    expect(css).toContain("padding-right:24px!important");
    expect(css).toContain("width:calc((100% - 0px) / 1)!important");
    expect(css).toContain("margin-right:15px!important");
  });

  test("counterfactual: perViewMobile 2 / gap 20 changes the calc, no padding when unmeasured", () => {
    const css = carouselMobileReformCss(
      "csp-sec-s1",
      cfg({ perViewMobile: 2, gapMobilePx: 20, sidePaddingMobilePx: 0 }),
    );
    expect(css).toContain("width:calc((100% - 20px) / 2)!important");
    expect(css).toContain("margin-right:20px!important");
    expect(css).not.toContain("splide__track{padding-right");
  });
});

describe("Build 62 WS-E · baking kill", () => {
  test("preservedSectionHtml never emits a legacy draft's bakedCss", () => {
    const p = {
      id: "region-bake",
      moduleId: "generic_block",
      html: `<div><p>Body copy that renders unbaked.</p></div>`,
      css: "",
      settings: [],
      blocks: [],
      bakedCss: "#csp-sec-region-bake{outline:13px solid rgb(255,0,255)}",
    } as never;
    const out = preservedSectionHtml(p);
    expect(out).toContain("Body copy that renders unbaked.");
    expect(out).not.toContain("rgb(255,0,255)");
    expect(out).not.toContain("outline:13px");
  });
});
