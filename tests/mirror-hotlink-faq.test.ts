// Regression tests for the 2026-11-26 "more errors than last time"
// report. The user's two saved Stepprs analyses (ids 37/38) proved
// four defects the 96/100 gate could not see:
//  1. Per-frame media fields (Before/After pair, expert photo,
//     eBook cover, upsell image, 3 of 5 review avatars) still held
//     the SOURCE store's CDN URLs while the same files sat mirrored
//     in app storage under different URL forms (width=832 vs
//     width=1000/1420, stepprs.com/cdn/shop/files vs
//     cdn.shopify.com/s/files/1/<id>/files). Root causes: the
//     mirror plan keyed/capped by full URL with the frame fields
//     LAST (the 40-file cap cut the plan before the expert photo
//     and eBook cover were ever downloaded), and applyMediaMirror
//     rewrote by exact URL string only.
//  2. The gate judged the pre-mirror draft, so leftover hotlinks
//     were invisible to it: score stayed 96 with 0 criticals.
//  3. FAQ order changed between the two runs over the identical
//     page (the first accordion item rotated to the end) — order
//     came from the inference pass, not the source document.
//  4. The button-colour token read #dd1d1d: every --color-button
//     declaration in the page belongs to per-section scheme
//     overrides of OTHER sections (image-with-text, pricing
//     table, rich text, newsletter); the buy box has none.

import { describe, expect, test } from "bun:test";
import {
  applyMediaMirror,
  extractDesignTokens,
  findHotlinkedMedia,
  formDraftSchema,
  mediaFileKey,
  mergeHotlinkGateItems,
  orderFaqsBySourcePosition,
  planMediaMirror,
  scopedButtonColors,
  type AnalysisDiff,
  type FormDraft,
} from "../server/src/actions";

const URL = "https://stepprs.com/products/massage";
const html = await Bun.file("tests/fixtures/stepprs-massage.html").text();
const draftJson = (await Bun.file(
  "tests/fixtures/stepprs-draft.json",
).json()) as Record<string, unknown>;
const cloneDraft = (): FormDraft =>
  formDraftSchema.parse(JSON.parse(JSON.stringify(draftJson)));

describe("media file identity", () => {
  test("host form and width variants of one file share one key", () => {
    const a = mediaFileKey(
      "https://stepprs.com/cdn/shop/files/Left_1.jpg?v=1750955295&width=1000",
    );
    const b = mediaFileKey(
      "https://stepprs.com/cdn/shop/files/Left_1.jpg?v=1750955295&width=832",
    );
    const c = mediaFileKey(
      "https://cdn.shopify.com/s/files/1/0804/7935/5213/files/Left_1.jpg?width=800",
    );
    expect(a).toBe("files/left_1.jpg");
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(
      mediaFileKey("https://stepprs.com/cdn/shop/files/Right_1.jpg?width=832"),
    ).not.toBe(a);
    expect(mediaFileKey("")).toBe("");
    expect(mediaFileKey("./blobs/analysis-media/x/Left_1.jpg")).toBe(
      "x/left_1.jpg",
    );
  });
});

describe("mirror plan — frame fields first, one download per file", () => {
  test("the fixture draft's plan covers expert + eBook and dedupes variants", () => {
    const draft = cloneDraft();
    const targets = planMediaMirror(draft);
    // Budget raised 40 → 80 (2026-11-28, Việc A — analyses 78–81).
    expect(targets.length).toBeLessThanOrEqual(80);
    const keys = targets.map((t) => mediaFileKey(t.url));
    // No file is downloaded twice under two URL forms.
    expect(new Set(keys).size).toBe(targets.length);
    // The two files the old plan never reached are in the plan.
    expect(keys).toContain("files/stepprs_doctor.webp");
    expect(
      keys.some((k) => k.includes("stepprs_ebook")),
    ).toBe(true);
    // The Before file is planned once, at its widest variant
    // (the field's width=1000 beats the image list's width=832).
    const left = targets.filter(
      (t) => mediaFileKey(t.url) === "files/left_1.jpg",
    );
    expect(left.length).toBe(1);
    expect(left[0]?.url).toContain("width=1000");
    // Per-frame fields lead the plan: the first target is one of
    // the single-frame fields, not a bulk gallery image.
    const firstKey = keys[0] ?? "";
    expect(
      [
        "files/1500x300-black-friday-v1-revision.webp",
        "files/stepprs_doctor.webp",
      ].some((k) => firstKey === k) ||
        firstKey.includes("stepprs_ebook"),
    ).toBe(true);
  });
});

describe("mirror apply — re-attach by file, not by URL string", () => {
  test("a field whose width variant was never downloaded takes the mirrored copy", () => {
    const draft = cloneDraft();
    draft.expertImage =
      "https://stepprs.com/cdn/shop/files/Stepprs_Doctor.webp?v=1771608843&width=1420";
    const stored = "./blobs/analysis-media/abc/Stepprs_Doctor.webp";
    // Only the width=832 form of the same file was downloaded.
    const results = new Map<string, string | null>([
      [
        "https://stepprs.com/cdn/shop/files/Stepprs_Doctor.webp?v=1771608843&width=832",
        stored,
      ],
    ]);
    applyMediaMirror(draft, results);
    expect(draft.expertImage).toBe(stored);
  });

  test("full simulated mirror of the fixture draft leaves zero hotlinks", () => {
    const draft = cloneDraft();
    const targets = planMediaMirror(draft);
    const results = new Map<string, string | null>(
      targets.map((t) => [
        t.url,
        `./blobs/analysis-media/sim/${mediaFileKey(t.url).replace(/\//g, "_")}`,
      ]),
    );
    applyMediaMirror(draft, results);
    // The exact fields that stayed hotlinked in analyses 37/38:
    for (const f of [
      draft.beforeImage,
      draft.afterImage,
      draft.expertImage,
      draft.ebookImage,
      draft.upsellImage,
      draft.promoImage,
    ]) {
      expect(f.startsWith("./blobs/")).toBe(true);
    }
    for (const r of draft.reviews) {
      if (r.avatar) expect(r.avatar.startsWith("./blobs/")).toBe(true);
    }
    expect(findHotlinkedMedia(draft)).toEqual([]);
  });

  test("a file whose download failed stays external and is reported", () => {
    const draft = cloneDraft();
    const targets = planMediaMirror(draft);
    const results = new Map<string, string | null>(
      targets.map((t) => [t.url, `./blobs/analysis-media/sim/x`]),
    );
    // Fail exactly the expert photo's planned download.
    const expertTarget = targets.find(
      (t) => mediaFileKey(t.url) === "files/stepprs_doctor.webp",
    );
    expect(expertTarget).toBeDefined();
    results.set(expertTarget!.url, null);
    applyMediaMirror(draft, results);
    expect(draft.expertImage.startsWith("https://")).toBe(true);
    const hot = findHotlinkedMedia(draft);
    expect(hot.map((h) => h.field)).toContain("expertImage");
  });
});

describe("hotlink gate verdict", () => {
  test("the unmirrored fixture draft reports every frame field", () => {
    const draft = cloneDraft();
    const hot = findHotlinkedMedia(draft);
    const fields = hot.map((h) => h.field);
    for (const f of [
      "beforeImage",
      "afterImage",
      "expertImage",
      "ebookImage",
      "upsellImage",
      "promoImage",
    ]) {
      expect(fields).toContain(f);
    }
    expect(hot.some((h) => h.field.startsWith("reviews["))).toBe(true);
    expect(hot.some((h) => h.field.startsWith("images["))).toBe(true);
  });

  test("hotlinks fold into the gate as criticals and drop the score", () => {
    // The saved verdict shape of analyses 37/38: 96, one warning.
    const gate: AnalysisDiff = {
      rounds: 1,
      score: 96,
      items: [
        {
          level: "warning",
          code: "order_diff",
          module: "",
          message: "Thứ tự module trên bản clone lệch nhẹ so với trang nguồn.",
        },
      ],
    };
    const merged = mergeHotlinkGateItems(gate, [
      { field: "expertImage", module: "expert", url: "https://x/doctor.webp" },
      { field: "ebookImage", module: "ebook", url: "https://x/ebook.jpg" },
      { field: "beforeImage", module: "difference", url: "https://x/l.jpg" },
      { field: "afterImage", module: "difference", url: "https://x/r.jpg" },
    ]);
    const crits = merged.items.filter(
      (i) => i.level === "critical" && i.code === "media_not_mirrored",
    );
    // One critical per affected module (difference counts once).
    expect(crits.length).toBe(3);
    // 100 − 15×3 criticals − 4×1 warning = 51: never 96 again.
    expect(merged.score).toBe(51);
    expect(mergeHotlinkGateItems(gate, [])).toBe(gate);
  });
});

describe("FAQ order follows the source document", () => {
  // Analysis 38's rotated order (defect) → the source accordion
  // order. "Smaller? In-Between Sizes?" is the FIRST accordion
  // item in the source markup (offset-verified in the fixture).
  const rotated = [
    "Will Stepprs Fit my Shoes?",
    "Help my Foot Condition?",
    "How Long do Stepprs Last?",
    "Discount Different Sizes",
    "Shipping & Delivery",
    "Return & Refund Policy",
    "Smaller? In-Between Sizes?",
  ];
  const sourceOrder = [
    "Smaller? In-Between Sizes?",
    "Will Stepprs Fit my Shoes?",
    "Help my Foot Condition?",
    "How Long do Stepprs Last?",
    "Discount Different Sizes",
    "Shipping & Delivery",
    "Return & Refund Policy",
  ];

  test("a rotated FAQ list is restored to source order, deterministically", () => {
    const faqs = rotated.map((q) => ({ q, a: "x" }));
    const once = orderFaqsBySourcePosition(faqs, html).map((f) => f.q);
    expect(once).toEqual(sourceOrder);
    const twice = orderFaqsBySourcePosition(
      once.map((q) => ({ q, a: "x" })),
      html,
    ).map((f) => f.q);
    expect(twice).toEqual(sourceOrder);
  });

  test("questions the page does not contain keep their place at the end", () => {
    const faqs = [
      { q: "Return & Refund Policy", a: "" },
      { q: "A Question The Page Never Asks", a: "" },
      { q: "Will Stepprs Fit my Shoes?", a: "" },
    ];
    expect(orderFaqsBySourcePosition(faqs, html).map((f) => f.q)).toEqual([
      "Will Stepprs Fit my Shoes?",
      "Return & Refund Policy",
      "A Question The Page Never Asks",
    ]);
  });
});

describe("button colour token — scoped to the buy button", () => {
  test("the fixture yields no button colour: only other sections declare one", () => {
    // Basis (offset-verified in the fixture): all 9 --color-button
    // declarations sit inside .color-scheme-<template>__<section>
    // .color-custom overrides for image-with-text / pricing-table
    // / rich-text / newsletter / footer sections; the main product
    // section declares none and there is no :root declaration, so
    // the honest token is "unknown" — the old global vote reported
    // those sections' #dd1d1d as the buy button's colour.
    expect(scopedButtonColors(html)).toEqual([]);
    const tokens = extractDesignTokens(html);
    expect(tokens.buttonColor).toBe("");
    // The page's real accent is unaffected.
    expect(tokens.accentColor.toLowerCase()).toBe("#ff5b00");
  });

  test("global and main-scoped declarations still count", () => {
    const root = `<style>:root{--color-button: 255, 91, 0;}</style>`;
    expect(scopedButtonColors(root)).toEqual(["#ff5b00"]);
    const main = `<style>.color-scheme-template--1__main.color-custom{--color-button: 10, 20, 30;}</style>`;
    expect(scopedButtonColors(main)).toEqual(["#0a141e"]);
    const other = `<style>.color-scheme-template--1__rich_text_X.color-custom{--color-button: 221, 29, 29;}</style>`;
    expect(scopedButtonColors(other)).toEqual([]);
  });
});
