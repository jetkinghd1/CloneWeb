import { describe, expect, test } from "bun:test";
import { extractSectionMedia } from "../server/src/actions";

// Build 56 · R5(restored) — a section's media is its own: the media-only
// neighbour is a separate section and is never adopted into a
// text-only section's binding.
describe("Build 56 · R5(restored) — extractSectionMedia binds only own-section media", () => {
  const page = (inner: string) =>
    `<div id="shopify-section-a"><section>${inner}</section></div>`;

  test("media-only section before a text-only heading section: NO adoption", () => {
    const html =
      page(`<img src="https://cdn.example.com/hero.png">`) +
      page(`<h2>JUST ADD X</h2><p>Some body copy here.</p>`);
    const out = extractSectionMedia(html, "https://shop.example.com/p", /JUST ADD X/i);
    expect(out.headingFound).toBe(true);
    expect(out.image).toBe("");
    expect(out.hasMedia).toBe(false);
  });

  test("counterfactual: the heading section's OWN image still binds", () => {
    const html =
      page(`<img src="https://cdn.example.com/other.png">`) +
      page(`<h2>MEET THE MAKER</h2><img src="https://cdn.example.com/maker.jpg"><p>Copy.</p>`);
    const out = extractSectionMedia(html, "https://shop.example.com/p", /MEET THE MAKER/i);
    expect(out.image).toContain("maker.jpg");
  });
});
