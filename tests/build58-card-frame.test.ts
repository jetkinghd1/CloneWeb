import { describe, expect, test } from "bun:test";
import { buildPreservedSection } from "../server/src/preservation";
import { deriveCardFramesBySection } from "../server/src/actions";
import { cardFrameCss, preservedSectionHtml } from "../client/src/export";

// Build 58 · A1 — the card-frame construct (report 185:
// CloudSole's FBW grid rendered 6 empty blocks — the card
// media stack's formation lives in the theme's LINKED
// component stylesheet the clone never loads, and the
// card title's <a> was eaten by text-leaf parameterization,
// so every card lost both its image box and its CTA link).
// Two mechanisms:
//  (1) a text leaf whose content is a sole-child anchor
//      keeps the anchor; the href binds per item as a real
//      url setting (`<id>__href`); an anchor is transplanted
//      into the template when a sibling item carries one
//      the template lacks; the renderer unwraps an anchor
//      whose substituted href is empty.
//  (2) the measured absolute media stack (host / frame /
//      media class chain + px box) is derived from the
//      geometry map and recreated as scoped CSS on both
//      render surfaces.

function cardLi(href: string, title: string, img: string, price: string) {
  return (
    `<li class="grid__item"><div class="card">` +
    `<div class="card__inner"><div class="card__media"><div class="media">` +
    `<img src="${img}" srcset="${img} 100w" width="800" height="800">` +
    `</div></div></div>` +
    `<div class="card__content"><h3 class="card__heading">` +
    `<a class="full-unstyled-link" href="${href}">${title}</a></h3>` +
    `<p class="price-line">${price}</p></div></div></li>`
  );
}

const CARDS_HTML =
  `<section class="shopify-section"><ul class="grid">` +
  cardLi("/products/alpha", "Alpha Insoles", "https://cdn.example.com/alpha.jpg", "Regular price $10.00 USD") +
  cardLi("/products/beta", "Beta Insoles", "https://cdn.example.com/beta.jpg", "Regular price $12.00 USD") +
  cardLi("/products/gamma", "Gamma Insoles", "https://cdn.example.com/gamma.jpg", "Regular price $14.00 USD") +
  `</ul></section>`;

describe("Build 58 · A1 — sole-anchor text leaves", () => {
  const data = buildPreservedSection({
    sectionId: "sec-cards",
    rawHtml: CARDS_HTML,
    sourceOrigin: "https://example.com",
    cssTexts: [".card__heading{font-weight:700}"],
  });
  const group = (data.blocks ?? [])[0]!;

  test("the card group is extracted with the title anchor preserved", () => {
    expect(group).toBeTruthy();
    expect(group.itemHtml).toContain('<a class="full-unstyled-link"');
    expect(group.itemHtml).toContain("__href]]");
  });

  test("each item's href binds to its own product path", () => {
    const hrefId = (group.settings ?? []).find((s) => s.id.endsWith("__href"))?.id;
    expect(hrefId).toBeTruthy();
    expect((group.settings ?? []).find((s) => s.id === hrefId)?.type).toBe("url");
    const values = (group.items ?? []).map((it) => it.values[hrefId!]);
    expect(values).toEqual(["/products/alpha", "/products/beta", "/products/gamma"]);
  });

  test("rendered cards carry their own links and titles", () => {
    const out = preservedSectionHtml({ ...(data as object), id: "sec-cards" } as never);
    expect(out).toContain('href="/products/alpha"');
    expect(out).toContain('href="/products/gamma"');
    expect(out).toContain("Beta Insoles");
  });

  test("transplant: an anchor only a sibling carries enters the template; non-carriers unwrap", () => {
    const mixed =
      `<section class="shopify-section"><ul class="grid">` +
      `<li class="grid__item"><div class="card"><h3>First Card Title</h3><p>Plain body text for card one.</p></div></li>` +
      `<li class="grid__item"><div class="card"><h3>Second Card Title</h3><p><a class="link" href="/pages/shipping-returns">Shipping and Returns</a></p></div></li>` +
      `<li class="grid__item"><div class="card"><h3>Third Card Title</h3><p>Plain body text for card three.</p></div></li>` +
      `</ul></section>`;
    const d2 = buildPreservedSection({
      sectionId: "sec-mixed",
      rawHtml: mixed,
      sourceOrigin: "https://example.com",
      cssTexts: [""],
    });
    const g2 = (d2.blocks ?? [])[0]!;
    const hrefId = (g2.settings ?? []).find((s) => s.id.endsWith("__href"))?.id;
    expect(hrefId).toBeTruthy();
    expect(g2.itemHtml).toContain('<a class="link"');
    expect((g2.items ?? []).map((it) => it.values[hrefId!])).toEqual([
      "",
      "/pages/shipping-returns",
      "",
    ]);
    const out = preservedSectionHtml({ ...(d2 as object), id: "sec-mixed" } as never);
    expect(out).toContain('<a class="link" href="/pages/shipping-returns">Shipping and Returns</a>');
    expect(out).not.toContain('href=""');
    expect(out).toContain("Plain body text for card one.");
  });

  test("counterfactual: a heading with no anchor binds as before (no href setting invented)", () => {
    const plain =
      `<section class="shopify-section"><ul class="grid">` +
      [1, 2, 3]
        .map(
          (i) =>
            `<li class="grid__item"><div class="card"><h3>Plain Title ${i}</h3><p>Some plain body text ${i} here.</p></div></li>`,
        )
        .join("") +
      `</ul></section>`;
    const d3 = buildPreservedSection({
      sectionId: "sec-plain",
      rawHtml: plain,
      sourceOrigin: "https://example.com",
      cssTexts: [""],
    });
    const g3 = (d3.blocks ?? [])[0]!;
    expect((g3.settings ?? []).some((s) => s.id.endsWith("__href"))).toBe(false);
    expect(g3.itemHtml).not.toContain("<a");
  });
});

// A geometry map with `n` Dawn-shaped card stacks at the
// given media box inside section "sec-cards".
function stackMap(n: number, w: number, h: number, opts?: { singleLayer?: boolean; hostStatic?: boolean }) {
  const entries: Record<string, unknown>[] = [
    { nid: 1, parentNid: 0, tag: "MAIN", cls: "", rect: [0, 0, 1440, 3000] },
    { nid: 2, parentNid: 1, tag: "SECTION", cls: "shopify-section", sec: "sec-cards", secSelf: true, rect: [0, 0, 1440, 900] },
  ];
  let nid = 3;
  for (let i = 0; i < n; i++) {
    const x = 100 + i * 380;
    const li = nid++;
    entries.push({ nid: li, parentNid: 2, tag: "LI", cls: "grid__item", sec: "sec-cards", rect: [x, 0, 340, h + 120] });
    const host = nid++;
    entries.push({
      nid: host, parentNid: li, tag: "DIV", cls: "card__inner ratio", sec: "sec-cards",
      rect: [x, 0, w, h], styles: { position: opts?.hostStatic ? "static" : "relative" },
    });
    if (opts?.singleLayer) {
      const media = nid++;
      entries.push({ nid: media, parentNid: host, tag: "DIV", cls: "media", sec: "sec-cards", rect: [x, 0, w, h], styles: { position: "absolute" } });
      entries.push({ nid: nid++, parentNid: media, tag: "IMG", cls: "", sec: "sec-cards", rect: [x, 0, w, h], styles: { position: "absolute", objectFit: "cover" } });
    } else {
      const frame = nid++;
      entries.push({ nid: frame, parentNid: host, tag: "DIV", cls: "card__media", sec: "sec-cards", rect: [x, 0, w, h], styles: { position: "absolute" } });
      const media = nid++;
      entries.push({ nid: media, parentNid: frame, tag: "DIV", cls: "media", sec: "sec-cards", rect: [x, 0, w, h], styles: { position: "absolute" } });
      entries.push({ nid: nid++, parentNid: media, tag: "IMG", cls: "", sec: "sec-cards", rect: [x, 0, w, h], styles: { position: "absolute", objectFit: "cover" } });
    }
  }
  return entries as never;
}

describe("Build 58 · A1 — card-frame derivation + CSS", () => {
  test("the repeating absolute stack derives with its measured chain", () => {
    const frames = deriveCardFramesBySection(stackMap(3, 340, 340));
    expect(frames.get("sec-cards")).toEqual({
      hostCls: "card__inner ratio",
      frameCls: "card__media",
      mediaCls: "media",
      w: 340,
      h: 340,
      objectFit: "cover",
    });
  });

  test("counterfactual: a 300x200 stack derives 300x200 (no sample values)", () => {
    const frames = deriveCardFramesBySection(stackMap(4, 300, 200));
    const cf = frames.get("sec-cards")!;
    expect(cf.w).toBe(300);
    expect(cf.h).toBe(200);
    const css = cardFrameCss("csp-sec-x", { cardFrame: cf } as never, `<div class="card__media"></div>`);
    expect(css).toContain("aspect-ratio:300/200");
    expect(css).toContain("position:absolute;inset:0");
  });

  test("a single-layer media is not this construct (multicolumn circle shape)", () => {
    expect(deriveCardFramesBySection(stackMap(3, 170, 170, { singleLayer: true })).get("sec-cards")).toBeUndefined();
  });

  test("an unpositioned host cannot hold an inset:0 stack", () => {
    expect(deriveCardFramesBySection(stackMap(3, 340, 340, { hostStatic: true })).get("sec-cards")).toBeUndefined();
  });

  test("fewer than 3 stacks do not derive", () => {
    expect(deriveCardFramesBySection(stackMap(2, 340, 340)).get("sec-cards")).toBeUndefined();
  });

  test("no cardFrame in the form → no CSS; frame class absent from html → no CSS", () => {
    expect(cardFrameCss("s", {} as never, `<div class="card__media"></div>`)).toBe("");
    const cf = { hostCls: "card__inner", frameCls: "card__media", mediaCls: "media", w: 340, h: 340, objectFit: "cover" };
    expect(cardFrameCss("s", { cardFrame: cf } as never, `<div class="other"></div>`)).toBe("");
  });
});
