// Build 76 · WS-A (PIVOT) — carousel/slider + media
// frame at the shared primitive. Counterfactuals:
//  1. deriveSectionSpans never flattens a rail (a flex
//     row whose kids overflow its box, a library rail
//     class, a Dawn slider list) nor a layered
//     formation (positioned kids) — while a fitting
//     column row still flattens (mutation: same row
//     without the overflow/rail/layer traits flattens).
//  2. The Dawn slider formation belt follows the
//     section's own classes (slider--tablet -> 989px,
//     grid--peek -> slide width minus the peek).
//  3. Slick dot labels re-derive from the real slide
//     count ("N of 2" x5 -> "N of 5").
//  4. The precalc carousel construct guarantees the
//     list's flex formation itself.
//  5. Non-vacuity: slides in the mobile DOM + zero
//     measured rails FAILs containment; with a measured
//     rail it passes.
//  6. Real drafts: the Stepprs splide sections carry
//     no `.splide__list` flatten selector, and the
//     Mirel banner section does not double-form its
//     ratio (no belt --ratio-percent style).
import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { deriveSectionSpans, draftFromVaultPayload, parseVaultPayload } from "../server/src/actions";
import { buildMobileChecks, type CloneProbeTelemetry } from "../client/src/verification";
import { sliderFormationCss, fixSlickDotLabels, preservedSectionHtml } from "../client/src/export";
import { applyDraft, blankForm } from "../client/src/clone-shared";

const entry = (nid: number, parentNid: number, cls: string, rect: number[], extra: Record<string, unknown> = {}) => ({
  nid, parentNid, tag: "DIV", cls, sec: "sec-x", rect,
  styles: { display: "flex", flexDirection: "row", visibility: "visible" },
  ...extra,
});

describe("Build 76 · WS-A — rails and layers are never flattened", () => {
  const spansFor = (kids: ReturnType<typeof entry>[], containerCls = "row") => {
    const map = [
      entry(1, 0, "wrap", [0, 0, 1000, 400]),
      { nid: 2, parentNid: 1, tag: "DIV", cls: containerCls, sec: "sec-x", rect: [0, 0, 1000, 200], styles: { display: "flex", flexDirection: "row", visibility: "visible" } },
      ...kids,
    ];
    return deriveSectionSpans(map as never, 1000).get("sec-x");
  };
  test("an overflowing flex row (a rail) does not flatten", () => {
    const kids = [0, 1, 2, 3].map((i) => entry(10 + i, 2, "card", [i * 300, 0, 280, 200]));
    expect(spansFor(kids)?.flattenSelectors).toEqual([]);
  });
  test("mutation: the same row, fitting its box, DOES flatten", () => {
    const kids = [0, 1].map((i) => entry(10 + i, 2, "card", [i * 300, 0, 280, 200]));
    expect(spansFor(kids)?.flattenSelectors).toContain(".row");
  });
  test("a layered formation (absolute kid) does not flatten", () => {
    const kids = [
      entry(10, 2, "media", [0, 0, 480, 200], { styles: { position: "absolute", visibility: "visible" } }),
      entry(11, 2, "content", [500, 0, 480, 200]),
    ];
    expect(spansFor(kids)?.flattenSelectors).toEqual([]);
  });
  test("a Dawn slider list does not flatten even when it fits", () => {
    const kids = [0, 1].map((i) => entry(10 + i, 2, "slider__slide", [i * 300, 0, 280, 200]));
    expect(spansFor(kids, "multicolumn-list slider")?.flattenSelectors).toEqual([]);
  });
});

describe("Build 76 · WS-A — slider formation + slick labels", () => {
  test("slider--tablet + grid--peek forms a 989px rail with the peek width", () => {
    const css = sliderFormationCss("s1", `<ul class="slider slider--tablet grid--peek"><li class="slider__slide">x</li></ul>`);
    expect(css).toContain("max-width: 989px");
    expect(css).toContain("calc(100% - 3rem)");
  });
  test("no slider markup -> no belt", () => {
    expect(sliderFormationCss("s1", `<div class="row">x</div>`)).toBe("");
  });
  test("slick dot labels follow the real slide count", () => {
    const slides = Array.from({ length: 5 }, (_, i) => `<div class="video-container slick-slide">v${i}</div>`).join("");
    const dots = Array.from({ length: 5 }, (_, i) => `<button id="slick-slide-control0${i}" aria-label="${i + 1} of 2">${i + 1}</button>`).join("");
    const out = fixSlickDotLabels(slides + dots);
    expect(out).toContain('aria-label="5 of 5"');
    expect(out).not.toContain("of 2\"");
  });
});

describe("Build 76 · WS-A — non-vacuity guard", () => {
  const telemetry = (mobile: Record<string, unknown>) =>
    ({
      url: "https://example.com/p", capturedAt: "2026-12-10T00:00:00Z",
      phase2: "done", phase2Status: "COMPLETED",
      images: [], videos: [], countdown: { present: false }, gallery: { slides: 0 },
      accordions: [], consoleErrors: [], failedRequests: [], priceSamples: [],
      mobile: {
        viewport: { w: 380, h: 768 }, videosInDom: 0, videosPainted: 0, phase1Videos: 0,
        bands: [], gaps: [], proseMinWidth: null,
        nav: { buttons: 0, hasPaintedSvg: false, nextDisabledAtStart: null }, footer: null,
        ...mobile,
      },
    }) as unknown as CloneProbeTelemetry;
  const manifest = { videos: [], videoModes: [], videoChromeKinds: [] } as never;
  test("slides in DOM + zero rails -> containment FAILs", () => {
    const checks = buildMobileChecks(telemetry({ slidesInDom: 7, rails: [] }), manifest);
    const c = checks.find((x) => x.id === "mobile_active_card_containment");
    expect(c?.state).toBe("VERIFIED_FAIL");
  });
  test("slides in DOM + a contained rail -> PASSes", () => {
    const checks = buildMobileChecks(
      telemetry({ slidesInDom: 7, rails: [{ id: "r1", activeLeft: 16, activeRight: 300, textOverflow: false }] }),
      manifest,
    );
    const c = checks.find((x) => x.id === "mobile_active_card_containment");
    expect(c?.state).toBe("VERIFIED_PASS");
  });
});

const db = new Database("app.db", { readonly: true });
function vaultPayload(like: string): never {
  const row = db.query("SELECT payload_json FROM capture_vault WHERE url LIKE ? ORDER BY captured_at DESC LIMIT 1").get(like) as { payload_json: string } | null;
  if (!row) throw new Error(`no vault capture for ${like}`);
  return parseVaultPayload(row.payload_json) as never;
}

describe("Build 76 · WS-A — real drafts", () => {
  test("Stepprs: no splide section carries a .splide__list flatten selector", () => {
    const { draft } = draftFromVaultPayload(vaultPayload("%stepprs%"), "https://stepprs.com/products/massage") as { draft: never };
    const form = applyDraft(blankForm(), draft, "https://stepprs.com/products/massage") as {
      preservedSections: { id: string; mobileFlatten?: string[] | null; html: string }[];
    };
    const splide = form.preservedSections.filter((s) => /splide/.test(s.html));
    expect(splide.length).toBeGreaterThan(0);
    for (const s of splide) expect(s.mobileFlatten ?? []).not.toContain(".splide__list");
  }, 60000);
  test("Mirel: the banner section's ratio is not double-formed by the belt", () => {
    const { draft } = draftFromVaultPayload(vaultPayload("%mirelsleep%"), "https://mirelsleep.store/products/mirel") as { draft: never };
    const form = applyDraft(blankForm(), draft, "https://mirelsleep.store/products/mirel") as {
      preservedSections: Parameters<typeof preservedSectionHtml>[0][];
    };
    const banner = form.preservedSections.find((s) => (s.sourceSectionId ?? "").includes("image_banner"));
    expect(banner).toBeTruthy();
    const html = preservedSectionHtml(banner!, {} as never, 0);
    expect(html).not.toContain("--ratio-percent");
  }, 60000);
});
