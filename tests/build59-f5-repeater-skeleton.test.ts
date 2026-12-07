// Build 59 (F5): CloudSole report 190 — 4 images with src=""
// in the clone. Root cause: findBlockGroup keyed repeater
// candidates on tag + FIRST class token only, so the
// comparison table's 5 sibling grids (1 header grid + 4 row
// grids sharing the base class, split by their header/rows
// modifier) formed ONE repeater with the header as template;
// the 4 row clones received the header's img leaf as "" and
// rendered hollow header copies. Fix (final form): a
// candidate item joins the repeater when its shallow
// structural skeleton (tag + first class token, depth 3,
// inline formatting elements transparent) EMBEDS into the
// template's skeleton as an ordered subsequence — the
// richest item is the template. A different KIND sharing
// the base class (header vs row grids) embeds into nothing
// and stays static while its own kind groups; a poorer
// VARIANT of one kind (an optional badge absent, a trailing
// line missing) embeds and groups — the CS-1/CS-2 invariant
// the reset-4a ratchet pins (an earlier strict-partition
// form split those variants and broke it). The depth/inline rules matter: a
// 3-card multicolumn whose cards differ only inside their
// rich-text paragraphs (a <strong> in one card) must still
// group (an earlier deep-skeleton draft split it, the cards
// fell back to section settings, and the B49-8 provenance
// claim then flipped the section into a phantom intro that
// swallowed it — measured on the CloudSole capture).
import { describe, expect, test } from "bun:test";
import { buildPreservedSection } from "../server/src/preservation";

const headerGrid =
  `<div class="cmp-grid cmp-grid--header">` +
  `<div class="cmp-item"></div>` +
  `<div class="cmp-item active"><img src="https://cdn.example.com/files/brand_logo.png" width="100" height="29" alt=""></div>` +
  `<div class="cmp-item"><h3>Others</h3></div></div>`;
const rowGrid = (name: string) =>
  `<div class="cmp-grid cmp-grid--rows">` +
  `<div class="cmp-item"><h3>${name}</h3></div>` +
  `<div class="cmp-item active"><div class="cmp-ic"><svg viewBox="0 0 37 27"><path d="M34 2L12 24L2 14"/></svg></div></div>` +
  `<div class="cmp-item"><div class="cmp-ic"><svg viewBox="0 0 37 27"><path d="M4 4L33 23M33 4L4 23"/></svg></div></div></div>`;

describe("Build 59 F5 — repeater skeleton partition", () => {
  const section = buildPreservedSection({
    sectionId: "sec-cmp",
    rawHtml:
      `<div class="cmp-table">` +
      headerGrid +
      rowGrid("Shock-absorbing") +
      rowGrid("Odor-free") +
      rowGrid("Patented Tech") +
      rowGrid("Heals as you wear") +
      `</div>`,
    sourceOrigin: "https://example.com",
    cssTexts: [],
  });

  test("the header grid is NOT cloned: it stays in the section, its image bound as a setting", () => {
    const headerCount = (section.html.match(/cmp-grid--header/g) ?? []).length;
    expect(headerCount).toBe(1);
    expect(section.html).not.toContain('src=""');
    const logoSetting = (section.settings ?? []).find(
      (s) => s.type === "image_picker" && String(s.value).includes("brand_logo.png"),
    );
    expect(logoSetting).toBeTruthy();
  });

  test("the 4 homogeneous row grids form the block group", () => {
    expect(section.blocks.length).toBe(1);
    expect(section.blocks[0]!.items.length).toBe(4);
  });

  test("counterfactual: a card rail differing only in rich-text formatting still groups whole", () => {
    const card = (quote: string) =>
      `<li class="mc-item"><div class="mc-card">` +
      `<div class="mc-media"><img src="https://cdn.example.com/files/p.jpg" width="100" height="100" alt=""></div>` +
      `<div class="mc-info"><h3>Title</h3><div class="rte">${quote}</div></div>` +
      `</div></li>`;
    const rail = buildPreservedSection({
      sectionId: "sec-mc",
      rawHtml:
        `<ul class="mc-list">` +
        card(`<p>Plain words here.</p><p><strong>Bold tail.</strong></p>`) +
        card(`<p><strong>Bold start.</strong></p><p><strong>Bold tail.</strong></p>`) +
        card(`<p>Plain words here.</p><p><strong>Bold tail.</strong></p>`) +
        `</ul>`,
      sourceOrigin: "https://example.com",
      cssTexts: [],
    });
    expect(rail.blocks.length).toBe(1);
    expect(rail.blocks[0]!.items.length).toBe(3);
  });

  test("counterfactual: poorer variants of one card kind still group (optional element, missing line)", () => {
    // The CS-1/CS-2 shape (reset-4a ratchet): card 2 carries
    // an extra badge, card 3 lacks the author line. Both are
    // poorer variants of the richest card — their skeletons
    // embed into its — so all three form ONE repeater and
    // every item carries every template key ("" when absent).
    const varied = buildPreservedSection({
      sectionId: "sec-cards",
      rawHtml:
        `<section class="cards">` +
        `<div class="card"><h3>Alpha</h3><p class="auth">Written by Ann Lee</p></div>` +
        `<div class="card"><span class="badge">SALE ENDS SOON</span><h3>Beta</h3><p class="auth">Written by Bob Ray</p></div>` +
        `<div class="card"><h3>Gamma</h3></div>` +
        `</section>`,
      sourceOrigin: "https://example.com",
      cssTexts: [".card h3 { font-size: 20px; }"],
    });
    expect(varied.blocks.length).toBe(1);
    const group = varied.blocks[0]!;
    expect(group.items.length).toBe(3);
    const keys = Object.keys(group.items[0]!.values).sort();
    for (const item of group.items) {
      expect(Object.keys(item.values).sort()).toEqual(keys);
    }
  });
});
