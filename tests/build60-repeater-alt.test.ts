// Build 60 (B60-3): repeater alt-text binding. FeetyFirst
// eye pass: all 6 testimonial avatar <img> rendered alt
// "Marcus Hill" (the template item's alt) over six
// different faces — alt never bound as a leaf, so the
// template's literal rode every item. Fix: collectBoundLeaves
// binds @alt per item; an item whose OWN alt is empty
// falls back to its OWN heading/name text in the group
// assembly — never a sibling's alt.
import { describe, expect, test } from "bun:test";
import { buildPreservedSection } from "../server/src/preservation";

function card(name: string, alt: string, quote: string): string {
  return (
    `<div class="t-card">` +
    `<img src="https://cdn.example.com/files/${name.replace(/\s+/g, "-").toLowerCase()}.jpg" alt="${alt}">` +
    `<h3>${name}</h3><p>${quote}</p></div>`
  );
}

function build(cards: string[]) {
  return buildPreservedSection({
    sectionId: "sec-testimonials",
    rawHtml: `<div class="t-row">${cards.join("")}</div>`,
    sourceOrigin: "https://example.com",
    cssTexts: [],
  });
}

function altValues(section: ReturnType<typeof build>): (string | undefined)[] {
  const group = section.blocks[0];
  if (!group) throw new Error("no block group formed");
  const altSetting = group.settings.find((s) => s.label.startsWith("Image alt text"));
  if (!altSetting) throw new Error("no alt setting bound");
  return group.items.map((it) => it.values[altSetting.id]);
}

describe("Build 60 B60-3 — repeater alt binds per item", () => {
  test("distinct alts stay distinct per item", () => {
    const section = build([
      card("Alice Meyer", "Alice Meyer", "Quote one, long enough to bind as text."),
      card("Brian Cole", "Brian Cole", "Quote two, long enough to bind as text."),
      card("Carla Diaz", "Carla Diaz", "Quote three, long enough to bind."),
    ]);
    expect(section.blocks.length).toBe(1);
    expect(altValues(section)).toEqual(["Alice Meyer", "Brian Cole", "Carla Diaz"]);
  });

  test("an item with an empty alt falls back to its OWN name — never a sibling's", () => {
    const section = build([
      card("Alice Meyer", "Alice Meyer", "Quote one, long enough to bind as text."),
      card("Brian Cole", "Brian Cole", "Quote two, long enough to bind as text."),
      card("Carla Diaz", "", "Quote three, long enough to bind."),
    ]);
    expect(altValues(section)).toEqual(["Alice Meyer", "Brian Cole", "Carla Diaz"]);
  });

  test("counterfactual: all alts empty — each item falls back to its own name", () => {
    const section = build([
      card("Alice Meyer", "", "Quote one, long enough to bind as text."),
      card("Brian Cole", "", "Quote two, long enough to bind as text."),
      card("Carla Diaz", "", "Quote three, long enough to bind."),
    ]);
    expect(altValues(section)).toEqual(["Alice Meyer", "Brian Cole", "Carla Diaz"]);
  });

  test("counterfactual: the template item is the one with the empty alt", () => {
    // Template = richest item; when the FIRST card lacks an
    // alt but a sibling carries one, the leaf still exists
    // (pushed unconditionally) and item 1 falls back to its
    // own name while the carrier keeps its own alt.
    const section = build([
      card("Alice Meyer", "", "Quote one, long enough to bind as text."),
      card("Brian Cole", "Brian Cole", "Quote two, long enough to bind as text."),
      card("Carla Diaz", "Carla Diaz", "Quote three, long enough to bind."),
    ]);
    const values = altValues(section);
    expect(values[1]).toBe("Brian Cole");
    expect(values[2]).toBe("Carla Diaz");
    expect(values[0]).toBe("Alice Meyer");
  });
});
