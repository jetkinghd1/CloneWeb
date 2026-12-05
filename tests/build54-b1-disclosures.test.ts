import { describe, expect, test } from "bun:test";
import { buyBoxRangeOf, collectDetailsPairs } from "../server/src/actions";

const SIBLING_PANEL_PAGE = `
<div id="shopify-section-template--1__main">
  <form action="/cart/add" method="post"><button>Add</button></form>
  <div class="product__accordion accordion">
    <details class="accordion__details">
      <summary class="accordion__summary"><h2 class="h4">Sizing question here?</h2></summary>
    </details>
    <div class="accordion__content-wrapper">
      <div class="accordion__content rte"><p>Order the smallest size and trim to fit your shoe.</p></div>
    </div>
  </div>
  <div class="product__accordion accordion">
    <details class="accordion__details">
      <summary class="accordion__summary"><h2 class="h4">Classic question here?</h2></summary>
      <div class="rte"><p>The classic in-details answer body, long enough to keep.</p></div>
    </details>
  </div>
</div>`;

describe("Build 54 · B1 — buy-box disclosure extraction", () => {
  test("sibling-panel accordions pair the summary with the following panel's text", () => {
    const pairs = collectDetailsPairs(SIBLING_PANEL_PAGE);
    const sib = pairs.find((p) => p.q.includes("Sizing question"));
    expect(sib).toBeDefined();
    expect(sib!.a).toContain("trim to fit");
    const classic = pairs.find((p) => p.q.includes("Classic question"));
    expect(classic).toBeDefined();
    expect(classic!.a).toContain("classic in-details answer");
  });
  test("counterfactual: an empty details with NO following panel stays dropped", () => {
    const html = `<details><summary><h2>Orphan question here?</h2></summary></details><p>short</p>`;
    const pairs = collectDetailsPairs(html);
    expect(pairs.find((p) => p.q.includes("Orphan"))).toBeUndefined();
  });
  test("buyBoxRangeOf picks the PRINCIPAL (largest) form section over a sticky bar's", () => {
    const bar = `<div id="shopify-section-sticky"><form action="/cart/add"></form></div>`;
    const main = `<div id="shopify-section-template--1__main">${"<p>filler content for the product section</p>".repeat(30)}<form action="/cart/add"></form></div>`;
    const html = bar + main;
    const range = buyBoxRangeOf(html);
    expect(range).not.toBeNull();
    expect(html.slice(range![0], range![1])).toContain("shopify-section-template--1__main");
  });
});
