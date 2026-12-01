/**
 * Comprehensive repair round 2026-12-01 — regression tests for
 * the CloudSole (G5) and FeetyFirst (G6) general constructs:
 *  G5a countdown: a self-labelled timer bar carrying promo copy
 *      is a countdown (stat-counter disqualifier exemption +
 *      "Ends:" urgency + header-group placement).
 *  G5b intro: media bound from an adjacent media-only section.
 *  G6a mirror: animated GIFs are motion media (20MB cap).
 *  G6c colorGallery: tail-featured per-color images (one per
 *      color at the gallery's end) form valid color sets.
 *  G6c/G6b render: the bundle fragment carries the swatch-sync
 *      listener; a buy_box-placed countdown nests in the column.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { detectCountdown } from "../client/src/modules/countdown/detect";
import { bundleStandaloneHtml } from "../client/src/modules/bundle/exporter";
import { DEFAULT_BUNDLE_TYPOGRAPHY } from "../client/src/modules/bundle/schema";
import {
  applyDraft,
  blankForm,
  modulesFromDetected,
  type Draft,
} from "../client/src/clone-shared";
import { buildPreviewHtml } from "../client/src/export";
import {
  extractSectionMedia,
  mirrorMaxBytes,
  parseShopifyJson,
} from "../server/src/actions";

const cloudsole = readFileSync("tests/fixtures/cloudsole-insoles.html", "utf8");
const feetyJson = readFileSync("tests/fixtures/feetyfirst-cloud-insoles.js.json", "utf8");

describe("G5a — CloudSole countdown is detected", () => {
  const model = detectCountdown(cloudsole, {});
  test("Tier 1 model with real confidence", () => {
    expect(model).not.toBeNull();
    expect(model!.diagnostics.confidence).toBeGreaterThanOrEqual(70);
  });
  test("units + heading + placement measured from the page", () => {
    expect((model!.units ?? []).map((u) => u.unit)).toEqual([
      "days",
      "hours",
      "minutes",
      "seconds",
    ]);
    expect(model!.heading_text).toContain("Cyber Monday");
    expect(model!.placement).toBe("announcement_bar");
  });
});

describe("G5b — intro media from the adjacent media-only section", () => {
  test("CloudSole's Custom-Image binds to the rich-text heading", () => {
    const m = extractSectionMedia(
      cloudsole,
      "https://shopcloudsole.com/products/cloudsole-insoles",
      /JUST ADD CLOUDSOLE/i,
    );
    expect(m.headingFound).toBe(true);
    expect(m.image).toContain("CloudStep_15.png");
  });
});

describe("G6a — GIF is motion media for the mirror cap", () => {
  test("caps by file nature, not plan kind alone", () => {
    expect(mirrorMaxBytes("image", "https://x/cdn/files/anim.gif")).toBe(20_000_000);
    expect(mirrorMaxBytes("image", "https://x/cdn/files/photo.jpg")).toBe(8_000_000);
    expect(mirrorMaxBytes("video", "https://x/cdn/files/clip.mp4")).toBe(20_000_000);
    expect(mirrorMaxBytes("image", "https://x/no-ext", "image/gif")).toBe(20_000_000);
  });
});

describe("G6c — tail-featured color galleries form sets", () => {
  test("FeetyFirst: 3 colors, one dedicated image each", () => {
    const facts = parseShopifyJson(feetyJson);
    expect(facts).not.toBeNull();
    const sets = facts!.colorMedia;
    expect(Object.keys(sets).sort()).toEqual(["Black", "Grey", "Orange"]);
    expect(sets["Black"]?.[0]).toContain("black-cloud-insoles");
    expect(sets["Orange"]?.[0]).toContain("orange-cloud-insoles");
  });
});

describe("G6b — countdown nests only on a MEASURED buy_box placement", () => {
  const draftJson = JSON.parse(
    readFileSync("tests/fixtures/stepprs-draft.json", "utf8"),
  ) as Draft & { sourceUrl?: string };
  const baseForm = applyDraft(
    blankForm(),
    draftJson,
    draftJson.sourceUrl ?? "https://stepprs.com/products/massage",
  );
  const modules = modulesFromDetected(draftJson.detectedSections);
  const opts = { showImageFrames: true, showVideoFrame: true };
  const URGENCY = "NOT SOLD ON AMAZON/EBAY";
  const FAQ = "Frequently Asked Questions";

  test("legacy form (tier 0, default placement): timer keeps detected order, after the buy column", () => {
    const html = buildPreviewHtml(baseForm, modules, opts);
    expect(html).not.toContain('data-csp-unit="countdown"');
    expect(html.indexOf(URGENCY)).toBeGreaterThan(html.indexOf(FAQ));
  });

  test("measured model (tier >= 1) + buy_box: timer nests in the buy column, before the FAQ", () => {
    const form = {
      ...baseForm,
      countdownRenderTier: 1,
      countdownPlacement: "buy_box",
    } as typeof baseForm;
    const html = buildPreviewHtml(form, modules, opts);
    const unit = html.indexOf('data-csp-unit="countdown"');
    expect(unit).toBeGreaterThan(-1);
    expect(html.indexOf(URGENCY)).toBeLessThan(html.indexOf(FAQ));
    // Exactly one urgency strip: nested, not duplicated standalone.
    expect(html.split(URGENCY).length - 1).toBe(1);
  });
});

describe("G6c — bundle fragment syncs tier variant lines with the swatch", () => {
  test("fragment carries the color-change listener", () => {
    const html = bundleStandaloneHtml({
      header: "",
      tiers: [
        {
          title: "Starter", subtitle: "", discountBadge: "", highlightBadge: "",
          price: "52.60", compareAtPrice: "", unitSuffix: "", giftBar: "",
          nestedVariants: ["#1 — Color: Orange · Size: XS"],
          selected: true, inferredPrice: false, priceConfirmed: true,
        },
      ],
      typography: DEFAULT_BUNDLE_TYPOGRAPHY,
      preset: "",
      tokens: {
        accent: "#ff5b00", selectedBg: "", badgeBg: "#1c1c1e", badgeColor: "#fff",
        badgeStyle: "inline", radiusPx: 12, priceLayout: "stacked",
        badgePlacement: "top_right_float", tokenSource: "",
      },
      layout: "stack",
      renderTier: 1,
      fallbackHtml: "",
      currency: "USD",
    } as never);
    expect(html).toContain("csp:color-change");
    expect(html).toContain("csp-bundle-variants");
  });
});
