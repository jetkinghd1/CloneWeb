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
import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  buildDeterministicDraft,
  buildSourceInventory,
  compareDraftWithSource,
  extractImageWithTextSplit,
  extractMarqueeStrips,
  extractSectionMedia,
  isRatingDistributionLine,
  resolveSplitMedia,
  shopifySectionIdForImage,
  type LayoutProbeShape,
} from "../server/src/actions";
import {
  applyDraft,
  blankForm,
  modulesFromDetected,
  type CloneForm,
} from "../client/src/clone-shared";
import { buildSingleFilePreviewHtml } from "../client/src/shopify-export";
import { detectBundle } from "../client/src/modules/bundle/detect";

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
  test("the shared binding reads the section's OWN media from its measured heading (R5 contract, Build 56)", () => {
    // Superseded in Build 56 (R5, restored from the 55C
    // inventory; case b55c-r5-section-media): the G5b adjacent
    // adoption is removed — CloudSole's rich-text section owns
    // NO media; the preceding Custom-Image section's photo is
    // that section's own media and renders as its own section.
    const media = extractSectionMedia(
      cloudsoleHtml,
      "https://shopcloudsole.com/products/cloudsole-insoles",
      /JUST\s+ADD\s+CLOUDSOLE/i,
    );
    expect(media.headingFound).toBe(true);
    expect(media.image).toBe("");
  });

  test("the overlay activates the assignment on a measured heading, not only on the module list", () => {
    expect(actionsSrc).toContain("const introMeasured = draft.introHeading");
    expect(actionsSrc).toContain(
      'draft.detectedSections.includes("intro") || introMeasured',
    );
  });

  test("the deterministic path binds only the section's own media (R5 contract, Build 56)", () => {
    const r = buildDeterministicDraft(
      cloudsoleHtml,
      "https://shopcloudsole.com/products/cloudsole-insoles",
      {},
    );
    expect(r.draft.introImage).not.toContain("CloudStep_15.png");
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
});

describe("Mục 4 — every executable script in the standalone export parses (report 120)", () => {
  test("the swatch fragment's CustomEvent closes its options object", async () => {
    // The production console error was "Unexpected token ')'"
    // from the color-swatch behaviour fragment: its
    // CustomEvent options object was missing a closing brace
    // (one literal } eaten next to a template interpolation).
    // Build the REAL standalone for the locked Stepprs draft
    // and syntax-check every executable script it carries.
    const fixtureDraft = JSON.parse(
      readFileSync("tests/fixtures/stepprs-draft.json", "utf8"),
    );
    const resolveBlobBytes = (token: string): Uint8Array | null => {
      let key: string;
      try {
        key = Buffer.from(token, "base64url").toString("utf8");
      } catch {
        return null;
      }
      const idx = new Database(join("blobs", "index.sqlite"), {
        readonly: true,
      });
      const row = idx
        .query("select object_id from blobs where key = ?")
        .get(key) as { object_id: string } | null;
      idx.close();
      if (!row?.object_id) return null;
      const file = join(
        "blobs",
        "objects",
        row.object_id.slice(0, 2),
        row.object_id,
      );
      return existsSync(file) ? new Uint8Array(readFileSync(file)) : null;
    };
    const fetcher = async (u: string): Promise<Uint8Array> => {
      const stored = /^\.?\/?blobs\/(\S+)$/.exec(u);
      if (stored?.[1]) {
        const bytes = resolveBlobBytes(stored[1]);
        if (bytes) return bytes;
        throw new Error("stored blob missing");
      }
      const res = await fetch(u);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    };
    const form: CloneForm = applyDraft(
      blankForm(),
      fixtureDraft,
      "https://stepprs.com/products/massage",
    );
    // The locked fixture predates colorGallery; the swatch
    // behaviour fragment only renders with ≥2 proved color
    // sets (production draft 103's shape). Give the form two
    // sets from its OWN gallery images — editor state, the
    // same thing a user assigning sets in the form produces.
    if ((form.colorGallery ?? []).length < 2) {
      const imgs = (form.images ?? []).map((i) => i.url).filter(Boolean);
      if (imgs.length >= 2) {
        form.colorGallery = [
          { color: "Orange", images: [imgs[0]!] },
          { color: "Black", images: [imgs[1]!] },
        ];
      }
    }
    const built = await buildSingleFilePreviewHtml(
      form,
      modulesFromDetected(fixtureDraft.detectedSections),
      { showImageFrames: true, showVideoFrame: true },
      { sourceUrl: "https://stepprs.com/products/massage" },
      fetcher,
    );
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const bodies: string[] = [];
    for (const m of built.html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)) {
      const attrs = m[1] ?? "";
      if (/type="(?!text\/javascript|module)[^"]+"/.test(attrs)) continue;
      const body = m[2] ?? "";
      if (body.trim()) bodies.push(body);
    }
    expect(bodies.length).toBeGreaterThan(5);
    for (const body of bodies) {
      expect(() => new Function(body)).not.toThrow();
    }
    // The swatch emitter specifically: balanced CustomEvent.
    const swatch = bodies.find(
      (b) => b.includes("csp:color-change") && b.includes("data-color-option"),
    );
    expect(swatch).toBeDefined();
    expect(swatch).toContain("detail:{name:");
    expect(swatch).toContain("}})");
  }, 90_000);
});

describe("Mục 5 — heading classification follows stylesheet-fetch completeness (draft 108)", () => {
  const url = "https://shopcloudsole.com/products/cloudsole-insoles";
  const { draft } = buildDeterministicDraft(cloudsoleHtml, url, {});

  test("inventory records completeness from the fetch counts", () => {
    expect(
      buildSourceInventory(cloudsoleHtml, url, "", [], {
        attempted: 3,
        fetched: 1,
      }).headingCssComplete,
    ).toBe(false);
    expect(
      buildSourceInventory(cloudsoleHtml, url, "", [], {
        attempted: 3,
        fetched: 3,
      }).headingCssComplete,
    ).toBe(true);
    expect(
      buildSourceInventory(cloudsoleHtml, url, "", []).headingCssComplete,
    ).toBeUndefined();
  });

  test("incomplete fetch → warning heading_css_unreadable for the comparison heading, never the blind critical", () => {
    const inv = buildSourceInventory(cloudsoleHtml, url, "", [], {
      attempted: 3,
      fetched: 1,
    });
    const gate = compareDraftWithSource(draft, inv);
    const headingItems = gate.items.filter((i) =>
      i.code.startsWith("heading_"),
    );
    expect(
      headingItems.some(
        (i) => i.code === "heading_css_unreadable" && i.level === "warning",
      ),
    ).toBe(true);
    expect(
      headingItems.some((i) => i.code === "heading_needs_review"),
    ).toBe(false);
  });

  test("complete fetch → the critical classification stays (no gate loosening)", () => {
    const inv = buildSourceInventory(cloudsoleHtml, url, "", [], {
      attempted: 3,
      fetched: 3,
    });
    const gate = compareDraftWithSource(draft, inv);
    expect(
      gate.items.some(
        (i) => i.code === "heading_needs_review" && i.level === "critical",
      ),
    ).toBe(true);
  });
});

describe("Mục 6 — FeetyFirst: bundle accent measured from the widget's own token block; countdown reason names its cause", () => {
  test("bundle accent resolves to the widget's selected/radio colour, not the neutral fallback", () => {
    const b = detectBundle({
      html: feetyHtml,
      sourceUrl: "https://feetyfirst.com/products/cloud-insoles",
      stylesheets: [],
    });
    expect(b.tokens.accent.toLowerCase()).toBe("#20414f");
    expect(b.diagnostics.tokenSource).toBe("inline_css");
  });

  test("the countdown gate message names the token cause when the end is measured", () => {
    const inv = buildSourceInventory(
      feetyHtml,
      "https://feetyfirst.com/products/cloud-insoles",
      "",
      [],
    );
    const { draft } = buildDeterministicDraft(
      feetyHtml,
      "https://feetyfirst.com/products/cloud-insoles",
      {
        productJsonRaw: readFileSync(
          "tests/fixtures/feetyfirst-cloud-insoles.js.json",
          "utf8",
        ),
      },
    );
    const gate = compareDraftWithSource(draft, inv);
    const cd = gate.items.find((i) => i.code === "countdown_uncertain");
    if (draft.countdownGateStatus === "flag_uncertain" && cd) {
      // Whichever component is uncertain, the message must
      // name it — never the old blanket end-time blame when
      // the end was measured at high confidence.
      if (draft.countdownEndConfidence === "high") {
        expect(cd.message).not.toContain(
          "thời điểm kết thúc còn chưa chắc chắn",
        );
      }
      expect(cd.message.length).toBeGreaterThan(40);
    }
  });

  // Build 47 (M6) CORRECTION: this test originally asserted
  // benefits === [] on the premise that the fixture's only
  // list-shaped candidates were the rating histogram. The
  // owner's eye pass over the live page (2026-12-02) found
  // the real 5-bullet buy-box list, and the fixture does
  // contain it — the extractor missed it twice over (the
  // page-wide glyph scan harvested the histogram first; the
  // plain-list path rejected the list over the hyphenated
  // "Shock-absorbing"). The histogram lines must STILL
  // never surface (the rating-distribution assertions below
  // stand); the honest result is now the real bullets.
  test("CloudSole benefits: the real 5-bullet list wins; the rating histogram never surfaces", () => {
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
    expect(r.draft.benefits).toEqual([
      "Instant Relief",
      "All-day Comfort",
      "Shock-absorbing",
      "Podiatrist Recommended",
      "Clinically Tested",
    ]);
  });
});
