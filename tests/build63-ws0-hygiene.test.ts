// Build 63 (WS-0) — Stage-0 Pre-Extraction DOM Hygiene.
// Hidden DOM (a11y helpers, sr-only text, closed cart
// drawers) must be stripped BEFORE any construct extracts:
// Mirel shipped Shopify's variant-picker a11y announcements
// as buy-box sales bullets and a cart drawer's SUBTOTAL +
// 1-minute timer as the page countdown because raw hidden
// DOM reached the extractors unsanitized.

import { describe, expect, test } from "bun:test";
import { filterStage0Geometry, hygienicHtml } from "../server/src/hygiene";
import {
  buildPreservedSection,
  parseHtml,
  pruneStage0Hygiene,
  visibleTextOf,
} from "../server/src/preservation";
import type { GeometryEntry } from "../client/src/parity-probes";

const MIREL_STYLE_HTML = `<section>
  <ul class="benefits">
    <li>Clinically proven pulse tech</li>
    <li><span class="visually-hidden">Choosing a selection results in a full page refresh.</span>Free shipping</li>
    <li><span class="sr-only">Opens in a new window.</span>30-night trial</li>
  </ul>
  <div id="a11y-announcer" aria-live="polite">Added to cart</div>
  <p hidden>Secret promo text</p>
  <span style="clip: rect(0, 0, 0, 0); position: absolute;">Screen reader only</span>
</section>
<cart-drawer id="CartDrawer"><span>SUBTOTAL</span><span data-countdown="60">01:00</span></cart-drawer>`;

describe("Build 63 WS-0 — hygienicHtml", () => {
  test("a11y announcements never survive as content", () => {
    const out = hygienicHtml(MIREL_STYLE_HTML);
    expect(out).not.toContain("full page refresh");
    expect(out).not.toContain("Opens in a new window");
    expect(out).not.toContain("Screen reader only");
    expect(out).not.toContain("Secret promo text");
    expect(out).not.toContain("Added to cart");
  });

  test("cart drawer (SUBTOTAL + its timer) is stripped whole", () => {
    const out = hygienicHtml(MIREL_STYLE_HTML);
    expect(out).not.toContain("SUBTOTAL");
    expect(out).not.toContain("CartDrawer");
  });

  test("real visible content is untouched", () => {
    const out = hygienicHtml(MIREL_STYLE_HTML);
    expect(out).toContain("Clinically proven pulse tech");
    expect(out).toContain("Free shipping");
    expect(out).toContain("30-night trial");
  });

  test("idempotent: a second pass changes nothing further", () => {
    const once = hygienicHtml(MIREL_STYLE_HTML);
    expect(hygienicHtml(once)).toBe(once);
  });

  test("clean HTML passes through byte-identical (no reserialization)", () => {
    const clean = `<div class="x"><p>Hello <b>world</b></p></div>`;
    expect(hygienicHtml(clean)).toBe(clean);
  });
});

describe("Build 63 WS-0 — geometry filter", () => {
  const entry = (
    nid: number,
    parentNid: number,
    over: Partial<GeometryEntry> = {},
  ): GeometryEntry => ({
    nid,
    parentNid,
    tag: "DIV",
    rect: [0, 0, 100, 40],
    ...over,
  });

  test("tiny + sr-only + visibility-hidden nodes drop with descendants", () => {
    const map = [
      entry(1, 0, { rect: [0, 0, 500, 200] }),
      entry(2, 1, { cls: "visually-hidden", rect: [0, 0, 1, 1] }),
      entry(3, 2, { rect: [0, 0, 80, 20], text: "a11y text" }),
      entry(4, 1, { styles: { visibility: "hidden" } }),
      entry(5, 1, { rect: [10, 10, 300, 100], text: "real card" }),
      entry(6, 1, { tag: "cart-drawer" }),
      entry(7, 6, { rect: [0, 0, 200, 30], text: "SUBTOTAL" }),
    ];
    const out = filterStage0Geometry(map);
    expect(out.map((e) => e.nid)).toEqual([1, 5]);
  });

  test("a clean map is returned unchanged (same reference)", () => {
    const map = [entry(1, 0), entry(2, 1, { text: "ok" })];
    expect(filterStage0Geometry(map)).toBe(map);
  });

  test("rect-less entries (partial payload shapes) are tolerated, never size-hidden", () => {
    // Regression: the Build 43 vault fixture + the Build 48
    // v1 payload carry geometry entries without rect — the
    // filter threw on e.rect[2] and draftFromVaultPayload
    // died with it.
    const map = [
      entry(1, 0, { rect: undefined as unknown as [number, number, number, number] }),
      entry(2, 1, { text: "kept" }),
      entry(3, 1, { cls: "sr-only", rect: [0, 0, 10, 10] }),
    ];
    const out = filterStage0Geometry(map);
    expect(out.map((e) => e.nid)).toEqual([1, 2]);
  });
});

describe("Build 63 WS-0 — preserved-section prune", () => {
  test("buildPreservedSection output carries no a11y leak text", () => {
    const sec = buildPreservedSection({
      sectionId: "hygiene-test",
      rawHtml: `<div class="shopify-section"><ul>
        <li>Real benefit one</li>
        <li><span class="visually-hidden">Choosing a selection results in a full page refresh.</span>Real benefit two</li>
      </ul></div>`,
      sourceOrigin: "https://example.com",
      cssTexts: [],
    });
    const text = visibleTextOf(sec.html);
    expect(text).not.toContain("full page refresh");
    // Text leaves are parameterized into settings; the leak
    // must be absent there too, real benefits present.
    const settingText = sec.settings.map((s) => s.value).join(" ");
    expect(settingText).not.toContain("full page refresh");
    expect(settingText).toContain("Real benefit");
  });

  test("pruneStage0Hygiene counts removed subtrees", () => {
    const root = parseHtml(MIREL_STYLE_HTML);
    const removed = pruneStage0Hygiene(root);
    // visually-hidden span, sr-only span, a11y div, hidden p,
    // clip-rect span, cart-drawer = 6 subtree roots.
    expect(removed).toBe(6);
  });
});
