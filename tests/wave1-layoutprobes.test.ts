// Wave 1 (2026-12-01) — Companion layoutProbes + split
// resolution precedence: observed (geometry on the real page)
// > inferred (static CSS declarations) > unknown (neutral
// fallback). The static-CSS direction failed twice in
// production (bản 103/104: declarations read from a fetched
// variant the page never painted → silent 50); geometry from
// the user's own Chrome is now the top tier, and the fallback
// is exercised through an Oracle sentinel (73.7) so a hidden
// measurement can never fake it.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  buildDeterministicDraft,
  headingHashOf,
  resolveSplitMedia,
  shopifySectionIdForImage,
  type LayoutProbeShape,
} from "../server/src/actions";
import { parseEvidence, blankForm } from "../client/src/clone-shared";
import { sectionHtml } from "../client/src/export";
import type { CloneForm } from "../client/src/clone-shared";

const stepprs = readFileSync("tests/fixtures/stepprs-massage.html", "utf8");
const stepprsJson = readFileSync("tests/fixtures/stepprs-massage.json", "utf8");
const captureSrc = readFileSync("tools/chrome-companion/capture.js", "utf8");

const EBOOK_SECTION = "template--30510271594829__image_with_text_G84qNx";
const probe = (over: Partial<LayoutProbeShape>): LayoutProbeShape => ({
  shopifySectionId: EBOOK_SECTION,
  viewportWidth: 1440,
  rowWidthPx: 1200,
  mediaSide: "left",
  mediaWidthPct: 35,
  mediaAspectRatio: 1,
  isSideBySide: true,
  ...over,
});

describe("Role-Box frame mode — resolveSplitMedia classification (2026-12-01)", () => {
  const rb = (media: Record<string, number>) => [
    {
      key: EBOOK_SECTION,
      sectionId: EBOOK_SECTION,
      headingHash: "",
      viewportWidth: 1440,
      moduleAR: 0.54,
      media: { fillH: 1, fillW: 1, frameAR: 1, contentAR: 1, naturalAR: 1, yOff: 0, ...media },
    },
  ];
  test("adapt source (fill 1, no crop) → frameMode adapt stamped on the resolution", () => {
    const r = resolveSplitMedia({ probes: [probe({})], roleBoxes: rb({}), sectionId: EBOOK_SECTION });
    expect(r.frameMode).toBe("adapt");
    expect(r.frameAspect).toBe(1);
  });
  test("stretch source (frame taller than content) → frameMode stretch", () => {
    const r = resolveSplitMedia({
      probes: [probe({})],
      roleBoxes: rb({ fillH: 0.65, frameAR: 0.65 }),
      sectionId: EBOOK_SECTION,
    });
    expect(r.frameMode).toBe("stretch");
    expect(r.frameAspect).toBe(0.65);
  });
  test("fixed source (content cropped to the frame ratio) → frameMode fixed", () => {
    const r = resolveSplitMedia({
      probes: [probe({})],
      roleBoxes: rb({ frameAR: 1.5, contentAR: 1.5, naturalAR: 1 }),
      sectionId: EBOOK_SECTION,
    });
    expect(r.frameMode).toBe("fixed");
    expect(r.frameAspect).toBe(1.5);
  });
  test("no role boxes → no frame mode (unmeasured, renderer defaults to adapt)", () => {
    const r = resolveSplitMedia({ probes: [probe({})], sectionId: EBOOK_SECTION });
    expect(r.frameMode).toBeUndefined();
  });
});

describe("Wave 1 — resolveSplitMedia precedence", () => {
  test("observed beats a conflicting inferred value", () => {
    const r = resolveSplitMedia({
      probes: [probe({ mediaWidthPct: 62.5, mediaSide: "right", mediaAspectRatio: 1.333 })],
      sectionId: EBOOK_SECTION,
      inferredPct: 35,
      inferredSide: "left",
    });
    expect(r).toMatchObject({
      pct: 62.5,
      side: "right",
      provenance: "observed",
      source: "companion-geometry",
      aspect: 1.333,
    });
  });

  test("a narrow / stacked probe is rejected → inferred wins", () => {
    for (const bad of [
      probe({ viewportWidth: 800 }),
      probe({ isSideBySide: false }),
      probe({ rowWidthPx: 700 }),
    ]) {
      const r = resolveSplitMedia({
        probes: [bad],
        sectionId: EBOOK_SECTION,
        inferredPct: 35,
        inferredSide: "left",
      });
      expect(r).toMatchObject({ pct: 35, provenance: "inferred" });
    }
  });

  test("both absent → the fallback flows as UNKNOWN (sentinel 73.7)", () => {
    const r = resolveSplitMedia({
      probes: [],
      sectionId: EBOOK_SECTION,
      inferredPct: null,
      fallbackPct: 73.7,
    });
    expect(r).toMatchObject({ pct: 73.7, provenance: "unknown" });
  });

  test("heading-hash anchoring matches the Companion's hash contract", () => {
    const r = resolveSplitMedia({
      probes: [
        {
          headingHash: headingHashOf("Foot Health Mastery"),
          viewportWidth: 1440,
          rowWidthPx: 1200,
          mediaSide: "left",
          mediaWidthPct: 42.5,
          isSideBySide: true,
        },
      ],
      sectionId: null,
      headingText: "Foot Health Mastery",
      inferredPct: 35,
    });
    expect(r).toMatchObject({ pct: 42.5, provenance: "observed" });
  });

  test("one decimal is kept — no snap buckets", () => {
    const r = resolveSplitMedia({
      probes: [probe({ mediaWidthPct: 37.25 })],
      sectionId: EBOOK_SECTION,
      inferredPct: null,
    });
    expect(r.pct).toBe(37.3); // round1(37.25) — not 35, not 50
  });
});

describe("Wave 1 — end-to-end on the Stepprs fixture", () => {
  test("section anchor resolves to the ebook's own shopify-section", () => {
    const draft = buildDeterministicDraft(stepprs, "https://stepprs.com/products/massage", {
      productJsonRaw: stepprsJson,
    }).draft;
    expect(shopifySectionIdForImage(stepprs, draft.ebookImage)).toBe(
      EBOOK_SECTION,
    );
  });

  test("manifest 420/780 @1440 → 35.0 observed, applied to the draft", () => {
    const r = buildDeterministicDraft(stepprs, "https://stepprs.com/products/massage", {
      productJsonRaw: stepprsJson,
      layoutProbes: [probe({ mediaWidthPct: 35.0 })],
    });
    expect(r.draft.ebookMediaPct).toBe(35);
    const ev = parseEvidence(r.draft as unknown as CloneForm);
    expect(ev?.splitMedia).toMatchObject({
      pct: 35,
      provenance: "observed",
      source: "companion-geometry",
    });
  });

  test("no manifest + stripped CSS → sentinel 73.7 stays UNKNOWN and out of the draft", () => {
    const stripped = stepprs.replace(
      /<style data-shopify>[\s\S]*?<\/style>/g,
      "",
    );
    const r = buildDeterministicDraft(stripped, "https://stepprs.com/products/massage", {
      productJsonRaw: stepprsJson,
      splitFallbackPct: 73.7,
    });
    const ev = parseEvidence(r.draft as unknown as CloneForm);
    expect(ev?.splitMedia).toMatchObject({
      pct: 73.7,
      provenance: "unknown",
    });
    // The sentinel must NOT leak into the rendered IR: the
    // draft carries no split value, so the renderer applies
    // its own neutral default.
    expect(r.draft.ebookMediaPct ?? 50).toBe(50);
  });
});

describe("Wave 1 — renderer honours the resolved IR at any value", () => {
  test("mutation {62.5, right}: flex-basis and direction follow within ±0.02", () => {
    const form = blankForm();
    form.ebookTitle = "Guide";
    form.ebookText = "A free guide.";
    form.ebookImage = "https://cdn.example.com/book.jpg";
    form.ebookMediaPct = 62.5;
    form.ebookMediaSide = "right";
    const html = sectionHtml("ebook", form, {}) ?? "";
    const m = /flex:0 0 ([\d.]+)%/.exec(html);
    expect(m).not.toBeNull();
    expect(Math.abs(parseFloat(m![1]!) - 62.5)).toBeLessThanOrEqual(0.02);
    expect(html).toContain("flex-direction:row-reverse");
    // The cover paints at its natural aspect (height:auto, no
    // aspect-ratio crop) — the frame follows the image, whose
    // measured ratio travels in the resolution (aspect 1.333
    // asserted in the precedence test above).
    expect(html).toContain("height:auto");
    expect(html).not.toContain("aspect-ratio");
  });

  test("measured aspect ratio-locks the cover frame (draft 110 void-frame defect)", () => {
    // Draft 110 Stage 3 (2026-12-01): the square cover
    // (385×385) sat in a media column stretched to the text
    // column's 595px — the frame must derive its height from
    // the MEASURED aspect (evidence envelope), never from
    // the row. Aspect 1 = the Stepprs measurement.
    const form = blankForm();
    form.ebookTitle = "Guide";
    form.ebookImage = "https://cdn.example.com/book.jpg";
    form.evidenceJson = JSON.stringify({
      splitMedia: { pct: 35, side: "left", provenance: "observed", source: "companion-geometry", aspect: 1 },
    });
    const html = sectionHtml("ebook", form, {}) ?? "";
    expect(html).toContain("aspect-ratio:1;object-fit:cover;");
    // The media column can never be stretched by the row.
    expect(html).toContain("align-self:flex-start");
  });

  test("counterfactual: a measured 4:5 aspect renders aspect-ratio:0.8", () => {
    const form = blankForm();
    form.ebookTitle = "Guide";
    form.ebookImage = "https://cdn.example.com/book.jpg";
    form.evidenceJson = JSON.stringify({
      splitMedia: { pct: 35, side: "left", provenance: "observed", source: "companion-geometry", aspect: 0.8 },
    });
    const html = sectionHtml("ebook", form, {}) ?? "";
    expect(html).toContain("aspect-ratio:0.8;object-fit:cover;");
  });

  test("frameMode fixed: the cover crops to the FRAME's measured ratio, not the content's", () => {
    const form = blankForm();
    form.ebookTitle = "Guide";
    form.ebookImage = "https://cdn.example.com/book.jpg";
    form.evidenceJson = JSON.stringify({
      splitMedia: { pct: 35, side: "left", provenance: "observed", source: "companion-geometry", aspect: 1, frameMode: "fixed", frameAspect: 1.5 },
    });
    const html = sectionHtml("ebook", form, {}) ?? "";
    expect(html).toContain("aspect-ratio:1.5;object-fit:cover;");
    expect(html).not.toContain("aspect-ratio:1;object-fit:cover;");
  });

  test("frameMode stretch: the frame takes the row height and the content covers it", () => {
    const form = blankForm();
    form.ebookTitle = "Guide";
    form.ebookImage = "https://cdn.example.com/book.jpg";
    form.evidenceJson = JSON.stringify({
      splitMedia: { pct: 35, side: "left", provenance: "observed", source: "companion-geometry", aspect: 1, frameMode: "stretch", frameAspect: 0.65 },
    });
    const html = sectionHtml("ebook", form, {}) ?? "";
    expect(html).toContain("width:100%;height:100%;object-fit:cover;");
    expect(html).toContain("align-self:stretch");
    expect(html).not.toContain("aspect-ratio:");
  });
});

describe("Wave 1 — Companion capture contract", () => {
  test("capture.js records layoutProbes with offset geometry only", () => {
    expect(captureSrc).toContain("layoutProbes");
    expect(captureSrc).toContain("captureLayoutProbes");
    expect(captureSrc).toContain("document.fonts");
    expect(captureSrc).toContain("requestAnimationFrame");
    const probeFn = captureSrc.slice(
      captureSrc.indexOf("function measureLayoutProbes"),
      captureSrc.indexOf("function captureLayoutProbes"),
    );
    expect(probeFn).toContain("offsetWidth");
    expect(probeFn).not.toContain("getBoundingClientRect");
    // The user's window is never resized.
    expect(captureSrc).not.toContain("resizeTo");
    expect(captureSrc).not.toContain("window.resize");
  });
});
