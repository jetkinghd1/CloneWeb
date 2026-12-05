import { describe, expect, test } from "bun:test";
import {
  sourceSectionAppSlotEvidence,
  videoFormedSourceFrame,
} from "../client/src/verification";

// Build 55C · R6b (Gemini Option C) — verdict semantics use
// only source-contract evidence: no self-made exemptions.
describe("Build 55C · R6b — sourceSectionAppSlotEvidence", () => {
  const e = (sec: string, tag: string, cls = "") => ({ sec, tag, cls }) as never;

  test("Stepprs related-products: <product-recommendations> mount is evidence", () => {
    const entries = [
      e("shopify-section-template--1__related-products", "SECTION", "shopify-section"),
      e("shopify-section-template--1__related-products", "PRODUCT-RECOMMENDATIONS", "related-products page-width"),
    ];
    expect(sourceSectionAppSlotEvidence(entries as never)).toBe(true);
  });

  test("counterfactual: an ordinary content section carries no app-slot evidence", () => {
    const entries = [
      e("shopify-section-template--1__multicolumn", "SECTION", "shopify-section"),
      e("shopify-section-template--1__multicolumn", "DIV", "multicolumn-card"),
    ];
    expect(sourceSectionAppSlotEvidence(entries as never)).toBe(false);
  });

  test("review-app mount classes count as evidence", () => {
    const entries = [e("s-x", "DIV", "jdgm-widget jdgm-preview-badge")];
    expect(sourceSectionAppSlotEvidence(entries as never)).toBe(true);
  });
});

describe("Build 55C · R6b — videoFormedSourceFrame", () => {
  const e = (tag: string, w: number, h: number) =>
    ({ tag, rect: [0, 0, w, h] as [number, number, number, number] }) as never;

  test("CloudSole stats: square video fills 91% of the 550x519 frame → video-formed", () => {
    // frame: frameW 0.382 of a 1441 section = 550px, AR 1.06 → 519 tall
    expect(
      videoFormedSourceFrame({ frameW: 0.382, frameAR: 1.06 }, 1441, [
        e("DIV", 550, 519),
        e("VIDEO", 510, 510),
      ] as never),
    ).toBe(true);
  });

  test("counterfactual: a small video inside a wide wrapper frame is NOT video-formed", () => {
    // Stepprs UGC shape: frame ~964x304, video 260x150 (13% of frame area)
    expect(
      videoFormedSourceFrame({ frameW: 0.662, frameAR: 3.17 }, 1456, [
        e("DIV", 964, 304),
        e("VIDEO", 260, 150),
      ] as never),
    ).toBe(false);
  });

  test("image-formed frame: no video → false", () => {
    expect(
      videoFormedSourceFrame({ frameW: 0.5, frameAR: 1 }, 1440, [
        e("IMG", 700, 700),
      ] as never),
    ).toBe(false);
  });
});
