// Bench round (2026-12-01, build 29 benchmarks 107/108/109) —
// three production-path defects, one shared root: a fix that
// landed on ONE path never reached the other.
//
// Lỗi 1: the inference overlay resolved the split BEFORE the
// section-image assignment gave draft.ebookImage its measured
// source URL, and shopifySectionIdForImage matched the raw
// filename with indexOf — blind to mirrored blob tokens.
// Draft 109 (Stepprs, analyzeUrl): evidence unknown despite a
// valid Companion probe for the very section.
// Lỗi 2: the overlay's intro media assignment was gated on
// the inference pass's module list, which missed "intro"
// while its heading was measured on the page (draft 108,
// CloudSole) — the assignment never ran.
// Lỗi 3: an inference-claimed trust_marquee with zero measured
// strips survived as an empty module (draft 108); benefits on
// CloudSole are an HONEST limit, pinned as such below.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  buildDeterministicDraft,
  extractImageWithTextSplit,
  extractMarqueeStrips,
  extractSectionMedia,
  isRatingDistributionLine,
  resolveSplitMedia,
  shopifySectionIdForImage,
  type LayoutProbeShape,
} from "../server/src/actions";

const stepprsHtml = readFileSync("tests/fixtures/stepprs-massage.html", "utf8");
const cloudsoleHtml = readFileSync("tests/fixtures/cloudsole-insoles.html", "utf8");
const feetyHtml = readFileSync("tests/fixtures/feetyfirst-cloud-insoles.html", "utf8");
const actionsSrc = readFileSync("server/src/actions.ts", "utf8");

// Draft 109's ACTUAL mirrored ebook field + the ACTUAL
// production probes from its saved source manifest.
const DRAFT109_BLOB =
  "./blobs/YW5hbHlzaXMtbWVkaWEvdjdqcGF3L1N0ZXBwcnNfZUJvb2tfLV9Gb290X0hlYWx0aF9NYXN0ZXJ5X1lvdXIud2VicA";
const DRAFT109_SOURCE_URL =
  "https://stepprs.com/cdn/shop/files/Stepprs_eBook_-_Foot_Health_Mastery_Your_Guide_to_Happy_Feet.jpg?v=1715114962&width=1500";
const PROD_PROBES: LayoutProbeShape[] = [
  {
    shopifySectionId: "template--30510271594829__image_with_text_YU4UMf",
    viewportWidth: 1662,
    rowWidthPx: 1100,
    mediaSide: "right",
    mediaWidthPct: 50,
    mediaAspectRatio: 1,
    isSideBySide: true,
  },
  {
    shopifySectionId: "template--30510271594829__image_with_text_G84qNx",
    viewportWidth: 1662,
    rowWidthPx: 1100,
    mediaSide: "left",
    mediaWidthPct: 35,
    mediaAspectRatio: 1,
    isSideBySide: true,
  },
];
const EBOOK_SECTION = "template--30510271594829__image_with_text_G84qNx";

describe("Lỗi 1 — split anchor survives the mirror (draft 109 shape)", () => {
  test("the mirrored blob token anchors to the ebook's own section", () => {
    expect(shopifySectionIdForImage(stepprsHtml, DRAFT109_BLOB)).toBe(
      EBOOK_SECTION,
    );
    // …and the source URL anchors to the same section.
    expect(shopifySectionIdForImage(stepprsHtml, DRAFT109_SOURCE_URL)).toBe(
      EBOOK_SECTION,
    );
  });

  test("blob token + production probes → observed 35/left", () => {
    const res = resolveSplitMedia({
      probes: PROD_PROBES,
      sectionId: shopifySectionIdForImage(stepprsHtml, DRAFT109_BLOB),
      headingText: "Foot Health Mastery: Your Guide to Happy Feet",
      inferredPct: extractImageWithTextSplit(stepprsHtml, DRAFT109_BLOB),
      inferredSide: "left",
    });
    expect(res).toMatchObject({
      pct: 35,
      side: "left",
      provenance: "observed",
      source: "companion-geometry",
    });
  });

  test("the overlay resolves the split AFTER the section-image assignments", () => {
    const assignIdx = actionsSrc.indexOf('assignSectionImage(\n          "intro"');
    const resolveIdx = actionsSrc.indexOf("const splitResInf = resolveSplitMedia(");
    expect(assignIdx).toBeGreaterThan(0);
    expect(resolveIdx).toBeGreaterThan(assignIdx);
  });
});

describe("Lỗi 2 — a measured intro heading activates the media binding (draft 108 shape)", () => {
  test("the shared binding finds CloudSole's intro image from its measured heading", () => {
    const media = extractSectionMedia(
      cloudsoleHtml,
      "https://shopcloudsole.com/products/cloudsole-insoles",
      /JUST\s+ADD\s+CLOUDSOLE/i,
    );
    expect(media.headingFound).toBe(true);
    expect(media.image).toContain("CloudStep_15.png");
  });

  test("the overlay activates the assignment on a measured heading, not only on the module list", () => {
    expect(actionsSrc).toContain("const introMeasured = draft.introHeading");
    expect(actionsSrc).toContain(
      'draft.detectedSections.includes("intro") || introMeasured',
    );
  });

  test("the deterministic path (which detects intro) binds the same image", () => {
    const r = buildDeterministicDraft(
      cloudsoleHtml,
      "https://shopcloudsole.com/products/cloudsole-insoles",
      {},
    );
    expect(r.draft.introImage).toContain("CloudStep_15.png");
  });
});

describe("Lỗi 3 — unmeasured marquee claims are reconciled; benefits stay honest", () => {
  test("CloudSole's structural scan truly finds no strip; FeetyFirst's finds its strip", () => {
    expect(extractMarqueeStrips(cloudsoleHtml)).toHaveLength(0);
    expect(extractMarqueeStrips(feetyHtml).length).toBeGreaterThan(0);
    // The reconciliation exists in the overlay: a claimed
    // trust_marquee with no strips and no items is removed.
    expect(actionsSrc).toContain(
      "draft.marqueeStrips.length === 0 &&",
    );
  });

  test("CloudSole benefits: the only list-shaped candidates are the rating histogram — [] is the honest result", () => {
    const histogram = [
      "5 stars: 3598 (84%)",
      "4 stars: 643 (15%)",
      "3 stars: 14 (0%)",
      "2 stars: 7 (0%)",
      "1 star: 2 (0%)",
    ];
    for (const line of histogram) {
      expect(isRatingDistributionLine(line)).toBe(true);
    }
    const r = buildDeterministicDraft(
      cloudsoleHtml,
      "https://shopcloudsole.com/products/cloudsole-insoles",
      {},
    );
    expect(r.draft.benefits).toEqual([]);
  });
});
