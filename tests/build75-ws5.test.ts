// Build 75 · WS5 — hygiene bundle (Gemini ruling,
// Cluster J.5): constant ATC label, footer legal
// dedupe, per-item FAQ ids, overlay paint exemption.
// (The layoutFrame / mobile-flatten mechanisms are
// Build 74 WS3's, re-measured on stamp 75 now that
// WS1's pairing lands; their verdicts are acceptance
// evidence, not new code here.)
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { extractFooter } from "../server/src/actions";
import { pageLabels, blankForm } from "../client/src/clone-shared";
import { preservedSectionHtml } from "../client/src/export";

describe("Build 75 WS5 — ATC label is a constant", () => {
  test("a price suffix from the source button is stripped", () => {
    const form = blankForm();
    form.addToCartText = "ADD TO CART — $39.95";
    expect(pageLabels(form).addToCart).toBe("ADD TO CART");
    form.addToCartText = "Add to Cart - $29.00 USD";
    expect(pageLabels(form).addToCart).toBe("Add to Cart");
    form.addToCartText = "ADD TO CART";
    expect(pageLabels(form).addToCart).toBe("ADD TO CART");
  });
});

describe("Build 75 WS5 — footer legal line dedupes", () => {
  test("the © capture stops at the legal row; labels dedupe case-insensitively", () => {
    const html = `<footer><div>
      <p>© 2026, FeetyFirst <a href="/policies/privacy-policy">Privacy policy</a>
      <a href="/policies/refund-policy">Refund policy</a>
      <a href="/policies/terms-of-service">Terms of service</a>
      <a href="/policies/shipping-policy">Shipping policy</a> Powered by Shopify</p>
      <ul><li><a href="/policies/privacy-policy">Privacy Policy</a></li>
      <li><a href="/policies/refund-policy">Refund Policy</a></li></ul>
    </div></footer>`;
    const f = extractFooter(html);
    const occurrences = (f.legalText.match(/privacy/gi) ?? []).length;
    expect(occurrences).toBe(1);
    expect(f.legalText).toContain("© 2026, FeetyFirst");
    expect(f.legalText).not.toContain("Powered by");
  });
});

describe("Build 75 WS5 — FAQ repeater ids are per-item", () => {
  test("item 2's answer labels from item 2's summary", () => {
    const p = {
      id: "sec-faq",
      regionId: "r1",
      label: "FAQ",
      order: 0,
      basis: "",
      sourceSectionId: "template--1__collapsible",
      html: `<div data-csp-blocks="g1"></div>`,
      css: "",
      settings: [],
      blocks: [
        {
          id: "g1",
          label: "Row",
          settings: [],
          itemHtml:
            `<div class="accordion"><h3><button id="Summary-rowA" aria-controls="Details-rowA">[[csp-block:item_1]]</button></h3>` +
            `<div id="Details-rowA" aria-labelledby="Summary-rowA">[[csp-block:item_2]]</div></div>`,
          items: [
            { values: { item_1: "Question one?", item_2: "Answer one." } },
            { values: { item_1: "Question two?", item_2: "Answer two." } },
          ],
        },
      ],
    } as never;
    const out = preservedSectionHtml(p);
    expect(out).toContain('id="Summary-rowA"');
    expect(out).toContain('id="Summary-rowA-2"');
    expect(out).toContain('aria-labelledby="Summary-rowA-2"');
    expect(out).toContain('id="Details-rowA-2"');
    expect(out).toContain('aria-controls="Details-rowA-2"');
    const q1 = out.indexOf("Question one?");
    const q2 = out.indexOf("Question two?");
    expect(q1).toBeGreaterThanOrEqual(0);
    expect(q2).toBeGreaterThan(q1);
  });
});

describe("Build 75 WS5 — overlay paint exemption (probe)", () => {
  test("the probe's paint step skips overlay roots", () => {
    const src = readFileSync("client/src/verification-probe.ts", "utf8");
    expect(src).toContain("data-csp-overlay='true']");
  });
});
