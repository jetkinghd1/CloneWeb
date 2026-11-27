// Wave 0 grounding gate + fixture-leak tests (2026-11-27).
// Spec: clone-studio-pro-component-library-architecture-2026-11-27.md,
// FeetyFirst addendum §C layers 2–3 (Source-Text Grounding Gate,
// Cross-Fixture Leak Denylist). The locked regression: a FeetyFirst
// analysis whose body was filled with Stepprs sample copy — a
// heading literally "The Stepprs Difference" — must hard-fail.

import { describe, expect, test } from "bun:test";
import {
  buildSourceLexicon,
  checkFixtureLeak,
  checkGrounding,
  DEFAULT_FIXTURE_TOKENS,
  UI_CHROME_ALLOWLIST,
} from "../server/src/grounding";

// FeetyFirst-like real inputs: the skeleton server HTML (buy box is
// JS-injected) + the product .js fields, which ARE readable.
const FEETY_HTML = `<html><body><main>
<section><product-info id="ProductInfo-template--1">
<a href="/products/cloud-insoles">View full details</a>
</product-info></section>
<section><h2>Walk on clouds all day long</h2>
<p>Cloud Insoles give soft cushioning and gentle arch support for long days on your feet.</p></section>
</main></body></html>`;

const FEETY_PRODUCT_JSON = JSON.stringify({
  title: "Cloud Insoles",
  vendor: "FeetyFirst",
  description:
    "Soft cushioning and gentle arch support for long days on your feet. Walk on clouds all day long.",
  variants: [{ title: "US 8", price: 499000 }],
  options: [{ name: "Size", values: ["US 8", "US 9"] }],
});

const feetyLexicon = () =>
  buildSourceLexicon({ html: FEETY_HTML, productJsonText: FEETY_PRODUCT_JSON });

describe("buildSourceLexicon", () => {
  test("lexicon is built from HTML + product JSON field text", () => {
    const lex = feetyLexicon();
    expect(lex.tokens.has("cloud")).toBe(true);
    expect(lex.tokens.has("insoles")).toBe(true);
    expect(lex.tokens.has("cushioning")).toBe(true); // from .js description
    expect(lex.tokens.has("feetyfirst")).toBe(true); // from .js vendor
    expect(lex.bigrams.has("cloud insoles")).toBe(true);
    expect(lex.tokens.has("stepprs")).toBe(false);
  });

  test("UI chrome allowlist carries the spec entries", () => {
    for (const phrase of ["add to cart", "buy now", "quantity", "sale", "sold out", "hours", "minutes", "seconds", "days", "estimated"]) {
      expect(UI_CHROME_ALLOWLIST).toContain(phrase);
    }
  });
});

describe("checkGrounding", () => {
  test("flags 'The Stepprs Difference' as fabricated on a FeetyFirst page (heading rule)", () => {
    const violations = checkGrounding(
      [{ text: "The Stepprs Difference", kind: "heading" }],
      feetyLexicon(),
    );
    expect(violations.length).toBe(1);
    expect(violations[0]?.reason).toBe("fabricated_content_detected");
    expect(violations[0]?.text).toBe("The Stepprs Difference");
    expect(violations[0]?.ratio).toBeLessThan(0.8);
  });

  test("passes a genuinely sourced heading", () => {
    const violations = checkGrounding(
      [{ text: "Walk on clouds all day long", kind: "heading" }],
      feetyLexicon(),
    );
    expect(violations).toEqual([]);
  });

  test("passes grounded body copy and flags fabricated body copy (60% rule)", () => {
    const lex = feetyLexicon();
    expect(
      checkGrounding(
        [{ text: "Soft cushioning and gentle arch support for long days on your feet", kind: "body" }],
        lex,
      ),
    ).toEqual([]);
    const bad = checkGrounding(
      [{ text: "Clinically proven orthotic technology trusted by podiatrists nationwide", kind: "body" }],
      lex,
    );
    expect(bad.length).toBe(1);
    expect(bad[0]?.reason).toBe("fabricated_content_detected");
  });

  test("skips stub and user_seeded blocks, and tiny blocks", () => {
    const lex = feetyLexicon();
    const violations = checkGrounding(
      [
        { text: "The Stepprs Difference", kind: "heading", provenance: "user_seeded" },
        { text: "Totally invented placeholder copy here", kind: "body", provenance: "stub" },
        { text: "Sale", kind: "heading" },
      ],
      lex,
    );
    expect(violations).toEqual([]);
  });
});

describe("checkFixtureLeak", () => {
  test("'Stepprs' in output + absent from the page lexicon → leak", () => {
    const leaked = checkFixtureLeak(
      ["The Stepprs Difference", "Walk on clouds all day long"],
      feetyLexicon(),
      DEFAULT_FIXTURE_TOKENS,
    );
    expect(leaked).toEqual(["stepprs"]);
  });

  test("'Stepprs' present in the page's own lexicon → no leak", () => {
    const stepprsLexicon = buildSourceLexicon({
      html: "<html><body><h1>Stepprs Massage Insoles</h1><p>The Stepprs difference is real cushioning.</p></body></html>",
    });
    const leaked = checkFixtureLeak(
      ["The Stepprs Difference"],
      stepprsLexicon,
      DEFAULT_FIXTURE_TOKENS,
    );
    expect(leaked).toEqual([]);
  });
});
