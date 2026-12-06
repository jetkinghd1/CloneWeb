// Wave 2 (2026-12-01) — Single-Path Ingress for colorGallery.
//
// The dual-path leak: product facts entered through TWO
// normalizations. parseShopifyJson reads the .js shape
// directly (media array intact → both color proofs alive);
// parseShopifyProductJson converted the .json shape and
// DROPPED the media array, so the variant_ids proof died on
// that route — the same page could yield per-color gallery
// sets via one route and an empty gallery via the other.
// The fix: the converter carries media verbatim, and the
// facts → draft mapping lives in ONE helper
// (colorGalleryFromFacts) called by every draft path.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  buildDeterministicDraft,
  colorGalleryFromFacts,
  parseShopifyJson,
  parseShopifyProductJson,
} from "../server/src/actions";

// Build 57 (W1): manifest-scale tests derive over the FULL
// production geometry maps (1600-2400 entries) after a cold
// transpile of the multi-MB actions module. Measured on the
// canonical tree: 7.4s cold vs 0.3s warm for the same test —
// the 5s bun default is a cold-start artifact under parallel
// load, not a hang. These tests get a NAMED timeout; every
// other test keeps the 5s default as the hang detector.
const HEAVY_TEST_TIMEOUT_MS = 30_000;
const heavy = (name: string, fn: () => unknown) =>
  test(name, fn as never, HEAVY_TEST_TIMEOUT_MS);

const feetyJs = readFileSync(
  "tests/fixtures/feetyfirst-cloud-insoles.js.json",
  "utf8",
);
const feetyHtml = readFileSync(
  "tests/fixtures/feetyfirst-cloud-insoles.html",
  "utf8",
);
const stepprsJson = readFileSync("tests/fixtures/stepprs-massage.json", "utf8");
const actionsSrc = readFileSync("server/src/actions.ts", "utf8");

describe("Wave 2 — one ingress for color facts", () => {
  heavy("FeetyFirst production shape: both routes yield the same 3 sets", () => {
    const direct = parseShopifyJson(feetyJs);
    const converted = parseShopifyProductJson(
      JSON.stringify({ product: JSON.parse(feetyJs) }),
    );
    expect(Object.keys(direct!.colorMedia)).toHaveLength(3);
    expect(JSON.stringify(converted!.colorMedia)).toBe(
      JSON.stringify(direct!.colorMedia),
    );
  });

  test("counterfactual: a variant_ids-only product parses identically via both routes", () => {
    // No featured images anywhere — the ONLY color proof is
    // media[].variant_ids. Before the media carry-through,
    // the converter route returned {} for this shape.
    const synth = {
      title: "Synth Insoles",
      vendor: "Synth",
      price: 2900,
      compare_at_price: 5800,
      options: [{ name: "Color", values: ["Red", "Blue"] }],
      variants: [
        { id: 111, option1: "Red", price: 2900 },
        { id: 222, option1: "Blue", price: 2900 },
      ],
      images: [
        "https://cdn.example.com/red.jpg",
        "https://cdn.example.com/blue.jpg",
        "https://cdn.example.com/shared.jpg",
      ],
      media: [
        {
          media_type: "image",
          variant_ids: [111],
          preview_image: { src: "https://cdn.example.com/red.jpg" },
        },
        {
          media_type: "image",
          variant_ids: [222],
          preview_image: { src: "https://cdn.example.com/blue.jpg" },
        },
        {
          media_type: "image",
          variant_ids: [],
          preview_image: { src: "https://cdn.example.com/shared.jpg" },
        },
      ],
      description: "x",
    };
    const direct = parseShopifyJson(JSON.stringify(synth));
    const converted = parseShopifyProductJson(
      JSON.stringify({ product: synth }),
    );
    expect(direct!.colorMedia).toEqual({
      Red: ["https://cdn.example.com/red.jpg"],
      Blue: ["https://cdn.example.com/blue.jpg"],
    });
    expect(converted!.colorMedia).toEqual(direct!.colorMedia);
  });

  heavy("Stepprs colorMedia is byte-identical after the unification", () => {
    const facts = parseShopifyJson(stepprsJson);
    const sha = createHash("sha256")
      .update(JSON.stringify(facts!.colorMedia))
      .digest("hex");
    expect(sha).toBe(
      "2612a02e7f29a64dd7fbcfa61d5f7d897eb3c6b1a97ba37b6c3ef8de2b48fc32",
    );
    expect(Object.keys(facts!.colorMedia)).toHaveLength(6);
  });

  heavy("the deterministic draft still gets FeetyFirst's 3 sets / Stepprs' 6 sets", () => {
    const feety = buildDeterministicDraft(
      feetyHtml,
      "https://feetyfirst.com/products/cloud-insoles",
      { productJsonRaw: feetyJs },
    );
    expect(feety.draft.colorGallery).toHaveLength(3);
    const stepprs = buildDeterministicDraft(
      readFileSync("tests/fixtures/stepprs-massage.html", "utf8"),
      "https://stepprs.com/products/massage",
      { productJsonRaw: stepprsJson },
    );
    expect(stepprs.draft.colorGallery).toHaveLength(6);
  });

  test("one mapping helper — no inline copies remain in actions.ts", () => {
    const occurrences =
      actionsSrc.match(/Object\.entries\(facts\.colorMedia\)/g) ?? [];
    // Exactly one: inside colorGalleryFromFacts itself.
    expect(occurrences).toHaveLength(1);
    expect(actionsSrc).toContain("export function colorGalleryFromFacts");
    expect(colorGalleryFromFacts(parseShopifyJson(feetyJs)!)).toHaveLength(3);
  });
});
