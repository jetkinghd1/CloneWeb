// Reset 2B item 7 — Steppillow use-case image binding.
//
// Diagnosis (bản 124, production): 7 use-case slides, score 0 from
// 7 × usecase_image_missing — while conservation PASSED (the
// media was in the mirror). Missing-in-JSON at the BINDING layer:
// extractUseCaseSlides pairs label + image inside each slide
// element, but the draft kept only the labels and the render/gate
// re-guessed the image by matching label words against file
// names. Steppillow's slide files carry no label words (UUID /
// anh_1 names), so every guess scored 0. Fix: the draft carries
// useCaseImages (the paired source URLs, index-aligned), the
// binding resolves the pair by media key FIRST, and the filename
// matcher remains as the fallback for drafts without pairing.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  buildDeterministicDraft,
  draftUseCaseImageKeys,
  draftUseCasesMissingImages,
} from "../server/src/actions";

// A Steppillow-shaped carousel: real slide construct, file names
// with NO label words in them.
const UUID_PAGE = `<!doctype html><html><head><title>Stepillow Insoles</title></head><body><main>
<h1>Stepillow Insoles</h1><p class="price">$29.00</p>
<div class="rail">
  <div class="usecase-slide"><img src="https://cdn.example.com/files/6_e88d6fbb-f01a-4fe3-b57d-4c1b7b0e7743.webp"><span class="caption">Adventure</span></div>
  <div class="usecase-slide"><img src="https://cdn.example.com/files/anh_1.webp"><span class="caption">Lifestyle</span></div>
  <div class="usecase-slide"><img src="https://cdn.example.com/files/30.webp"><span class="caption">Athlete</span></div>
</div>
</main></body></html>`;

describe("Reset 2B item 7: paired use-case binding", () => {
  test("slides with word-less file names bind through the pairing (Steppillow shape)", () => {
    const { draft } = buildDeterministicDraft(
      UUID_PAGE,
      "https://stepillow.example/products/insoles",
      {},
    );
    expect(draft.useCases).toEqual(["Adventure", "Lifestyle", "Athlete"]);
    expect((draft.useCaseImages ?? []).length).toBe(3);
    expect(draft.useCaseImages[0]).toContain("6_e88d6fbb");
    // Every slide resolves — the gate sees no missing images and
    // the mirror treats all three as frame media.
    expect(draftUseCasesMissingImages(draft)).toEqual([]);
    expect(draftUseCaseImageKeys(draft).size).toBe(3);
  });

  test("counterfactual: without pairing, the filename matcher alone still binds label-word files", () => {
    const { draft } = buildDeterministicDraft(
      UUID_PAGE.replaceAll("6_e88d6fbb-f01a-4fe3-b57d-4c1b7b0e7743", "Adventure_Hiking"),
      "https://stepillow.example/products/insoles",
      {},
    );
    const unpaired = { ...draft, useCaseImages: [] };
    // Adventure binds by name; the other two stay missing — the
    // matcher is a fallback, not the mechanism.
    expect(draftUseCasesMissingImages(unpaired)).toEqual([
      "Lifestyle",
      "Athlete",
    ]);
  });

  test("Stepprs fixture: all 7 slides bound, none missing (regression pin)", () => {
    const html = readFileSync("tests/fixtures/stepprs-massage.html", "utf8");
    const { draft } = buildDeterministicDraft(
      html,
      "https://stepprs.com/products/massage",
      {},
    );
    expect(draft.useCases.length).toBe(7);
    expect((draft.useCaseImages ?? []).length).toBe(7);
    expect(draftUseCasesMissingImages(draft)).toEqual([]);
  });
});
