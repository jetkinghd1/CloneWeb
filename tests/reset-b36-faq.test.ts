// Build-36 round, Mục B — the buy-box FAQ accordion regression.
// Mechanism proven on production drafts: draft 121 (pre-Reset
// flow) carried 7 ANSWERED pairs; drafts 127/133 (build 36)
// carried ONE question-only stub ("Got Kids on Their Feet
// Too?", a:"") because (1) the deterministic FAQ read only
// scanned h3/h4 "?" headings — the accordion titles are h2
// inside <summary> — and (2) the fill-empty merge treated the
// non-empty stub list as a real extraction and discarded the
// inference pass's answered list.
import { describe, expect, test } from "bun:test";
import {
  buildDeterministicDraft,
  extractFaqPairs,
  mergeInferenceFillEmpty,
} from "../server/src/actions.ts";
import { readFileSync } from "node:fs";

const DETAILS_PAGE = `<html><body><main>
<header><details><summary>Menu</summary><p>Navigation links with plenty of text here.</p></details></header>
<section><form action="/cart/add">
<details class="accordion__details"><summary><span class="material-icon">steps</span><h2 class="h4">Will They Fit My Shoes?</h2></summary>
<div class="accordion__content"><p>Yes, they are made to fit your regular shoe size perfectly, in any closed shoe.</p></div></details>
<details class="accordion__details"><summary><span class="material-icon">schedule</span><h2 class="h4">How Long Do They Last?</h2></summary>
<div class="accordion__content"><p>With proper care you can expect at least twelve months of daily comfort and support.</p></div></details>
<details class="accordion__details"><summary><h2 class="h4">Empty Panel Question?</h2></summary><div class="accordion__content"></div></details>
</form></section></main></body></html>`;

describe("extractFaqPairs — <details> accordion pairs", () => {
  test("extracts answered pairs, skips chrome + empty panels", () => {
    const pairs = extractFaqPairs(DETAILS_PAGE);
    expect(pairs.length).toBe(2);
    expect(pairs[0]!.q).toBe("Will They Fit My Shoes?");
    expect(pairs[0]!.a).toContain("made to fit your regular shoe size");
    expect(pairs[1]!.q).toBe("How Long Do They Last?");
  });

  test("counterfactual: a page without <details> accordions yields no pairs (no invented FAQs)", () => {
    expect(extractFaqPairs("<html><body><h3>Why Us?</h3><p>Because reasons.</p></body></html>")).toEqual([]);
  });

  test("Stepprs fixture: answers live in the sibling panels after </details> (Build 54 B1)", () => {
    const html = readFileSync("tests/fixtures/stepprs-massage.html", "utf8");
    // This theme family renders <details> carrying ONLY the
    // summary; the answer text sits in the element right
    // after </details>. The capture always contained the
    // answers — the extractor just never looked there, and
    // this test once pinned that blindness as "honestly
    // zero". The pairs are real (7, matching the live
    // draft's buy-box disclosures) and none is fabricated:
    // every answer is non-empty source text.
    const pairs = extractFaqPairs(html);
    expect(pairs.length).toBe(7);
    expect(pairs.every((p) => p.a.trim().length >= 15)).toBe(true);
    expect(pairs.map((p) => p.q)).toContain("Will Stepprs Fit my Shoes?");
  });
});

describe("mergeInferenceFillEmpty — answered beats stubs", () => {
  const stubDraft = () =>
    buildDeterministicDraft("", "https://example.com/p", {}).draft;
  test("a question-only stub list is replaced by an answered list", () => {
    const base = stubDraft();
    base.faqs = [{ q: "Got Kids on Their Feet Too?", a: "" }];
    const inferred = stubDraft();
    inferred.faqs = [
      { q: "Will They Fit My Shoes?", a: "Yes, they fit your regular size." },
      { q: "How Long Do They Last?", a: "At least twelve months." },
    ];
    mergeInferenceFillEmpty(base, inferred);
    expect(base.faqs.length).toBe(2);
    expect(base.faqs[0]!.a).toContain("regular size");
  });

  test("an answered deterministic list is NOT replaced by stubs", () => {
    const base = stubDraft();
    base.faqs = [{ q: "Q1?", a: "A real answer." }];
    const inferred = stubDraft();
    inferred.faqs = [{ q: "Q2?", a: "" }];
    mergeInferenceFillEmpty(base, inferred);
    expect(base.faqs).toEqual([{ q: "Q1?", a: "A real answer." }]);
  });
});

describe("extractFaqPairs cluster selection", () => {
  test("a lone buy-box accordion does not shadow the FAQ section's cluster", () => {
    const filler = `<div>${"filler copy ".repeat(6000)}</div>`;
    const faqItem = (q: string) =>
      `<details><summary><h3>${q}</h3></summary><p>This is a sufficiently long answer body for the question.</p></details>`;
    const html = [
      `<details><summary><h3>Order special instructions</h3></summary><p>Notes for the seller at checkout time, thanks.</p></details>`,
      filler,
      `<h2>Frequently Asked Questions</h2>`,
      faqItem("How soon will I notice a difference?"),
      faqItem("How do I clean and care for them?"),
      faqItem("How long do they last?"),
    ].join("\n");
    const pairs = extractFaqPairs(html);
    expect(pairs.map((p) => p.q)).toEqual([
      "How soon will I notice a difference?",
      "How do I clean and care for them?",
      "How long do they last?",
    ]);
  });

  test("a single accordion group is taken whole (buy-box FAQ case)", () => {
    const item = (q: string, a: string) =>
      `<details><summary><h2>${q}</h2></summary><p>${a}</p></details>`;
    const html = [
      item("Discount Different Sizes", "Yes, you can mix sizes in a bundle order."),
      item("Shipping & Delivery", "Orders ship within two business days worldwide."),
    ].join("\n");
    expect(extractFaqPairs(html).length).toBe(2);
  });
});
