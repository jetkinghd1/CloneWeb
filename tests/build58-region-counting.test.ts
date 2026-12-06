// Build 58 (B2): region counting scope — one region
// definition on both sides of region_content_identity +
// card_visual_topology. Pins the four counting mechanisms:
// form controls are never cards; the buy-box media set is
// the at-rest DOM set (no horizontal-window culling);
// region media identity counts content media, not <=64px
// chrome (thumbnail-strip duplicates, payment icons);
// loop clones never count as cards — neither as group
// members nor through the rail sibling extension.
import { describe, expect, test } from "bun:test";
import { paritySemanticScan } from "../client/src/parity-probes";

interface FakeOpts {
  cls?: string;
  attrs?: Record<string, string>;
  text?: string;
  rect?: { left: number; top: number; right: number; bottom: number };
  display?: string;
}

function el(tag: string, opts: FakeOpts = {}, children: any[] = []): any {
  const node: any = {
    tagName: tag.toUpperCase(),
    children,
    parentElement: null,
    className: opts.cls ?? "",
    disabled: false,
    _attrs: opts.attrs ?? {},
    _text: opts.text ?? "",
    _rect: opts.rect ?? { left: 10, top: 10, right: 110, bottom: 50 },
    _cs: { display: opts.display ?? "block", visibility: "visible" },
    getAttribute(name: string) {
      if (name === "class") return this.className || null;
      return this._attrs[name] ?? null;
    },
    getBoundingClientRect() {
      const r = this._rect;
      return { ...r, width: r.right - r.left, height: r.bottom - r.top };
    },
  };
  Object.defineProperty(node, "textContent", {
    get() {
      return (
        this._text +
        this.children.map((c: any) => c.textContent).join(" ")
      );
    },
  });
  for (const c of children) c.parentElement = node;
  return node;
}

const WIN = {
  innerWidth: 1440,
  getComputedStyle: (e: any) =>
    e._cs ?? { display: "block", visibility: "visible" },
};

const BIG = { left: 10, top: 10, right: 661, bottom: 661 }; // 651x651

function buyBoxSection(children: any[]): any {
  return el(
    "div",
    { attrs: { "data-csp-module": "product_details" } },
    [
      el("h1", { text: "Test Product" }),
      el("form", { attrs: { action: "/cart/add" } }, []),
      ...children,
    ],
  );
}

function regionOf(scan: any, headingPart: string): any {
  const r = (scan.regions ?? []).find((x: any) =>
    (x.heading ?? "").includes(headingPart),
  );
  if (!r) throw new Error("region not found: " + headingPart);
  return r;
}

describe("Build 58 B2 — region counting scope", () => {
  test("form controls are never cards: select wrappers lose to the real card group", () => {
    // 6 select wrappers whose text is pure option lists
    // (the Steppillow quantity-break shape) vs 3 real cards.
    const selects = Array.from({ length: 6 }, (_, i) =>
      el("div", { cls: "select select--small" }, [
        el("select", {}, [
          el("option", { text: "Orange Green Grey Black EU43 EU45" }),
        ]),
        el("span", { text: "Pair " + (i + 1) }),
      ]),
    );
    const cards = Array.from({ length: 3 }, (_, i) =>
      el("div", { cls: "card" }, [
        el("img", { attrs: { src: "https://cdn.example/card_" + i + ".jpg" }, rect: BIG }),
        el("p", { text: "A real product card number " + i }),
      ]),
    );
    const scan = paritySemanticScan(
      el("body", {}, [buyBoxSection([...selects, ...cards])]),
      WIN,
      "clone",
    );
    const r = regionOf(scan, "Test Product");
    expect(r.cards).toBe(3);
  });

  test("buy-box media is the at-rest set: off-window track slides count", () => {
    // Slides laid out along a horizontal track — most sit
    // beyond the window's right edge (page coordinates).
    const slides = Array.from({ length: 5 }, (_, i) =>
      el("img", {
        attrs: { src: "https://cdn.example/slide_" + i + ".jpg" },
        rect: { left: 100 + i * 755, top: 10, right: 751 + i * 755, bottom: 661 },
      }),
    );
    const scan = paritySemanticScan(
      el("body", {}, [buyBoxSection(slides)]),
      WIN,
      "clone",
    );
    const r = regionOf(scan, "Test Product");
    expect(r.media).toBe(5);
  });

  test("content floor: <=64px thumbnail duplicates are not region media", () => {
    const slides = Array.from({ length: 3 }, (_, i) =>
      el("img", {
        attrs: { src: "https://cdn.example/main_" + i + ".jpg" },
        rect: BIG,
      }),
    );
    const thumbs = Array.from({ length: 3 }, (_, i) =>
      el("img", {
        attrs: { src: "https://cdn.example/thumb_" + i + ".jpg" },
        rect: { left: 10 + i * 60, top: 900, right: 60 + i * 60, bottom: 950 },
      }),
    );
    const scan = paritySemanticScan(
      el("body", {}, [buyBoxSection([...slides, ...thumbs])]),
      WIN,
      "clone",
    );
    const r = regionOf(scan, "Test Product");
    expect(r.media).toBe(3);
  });

  test("loop clones never count as cards (member filter + rail extension)", () => {
    // One rail: 7 real slides + 3 Splide clones under one
    // track. The clones must not inflate the card count
    // directly nor via the sibling extension.
    const slide = (cls: string, i: number, top: number) =>
      el("li", { cls, rect: { left: 10, top, right: 362, bottom: top + 393 } }, [
        el("img", {
          attrs: { src: "https://cdn.example/rail_" + i + ".jpg" },
          rect: BIG,
        }),
        el("p", { text: "Slide caption text " + i }),
      ]);
    const track = el("ul", { cls: "splide__list" }, [
      ...Array.from({ length: 7 }, (_, i) => slide("splide__slide", i, 10)),
      ...Array.from({ length: 3 }, (_, i) =>
        slide("splide__slide splide__slide--clone", i, 10),
      ),
    ]);
    const section = el(
      "div",
      { attrs: { "data-csp-module": "generic_block" } },
      [el("h2", { text: "Rail Section" }), track],
    );
    const scan = paritySemanticScan(el("body", {}, [section]), WIN, "clone");
    const r = regionOf(scan, "Rail Section");
    expect(r.cards).toBe(7);
    expect(r.cardsDistinct).toBe(7);
  });

  test("rail sibling extension: a class-variant sibling joins the rail count", () => {
    // 8 image slides + 1 video slide, same track, the
    // video slide carrying a variant class — one rail.
    const slide = (cls: string, i: number, mediaTag: string) =>
      el("li", { cls, rect: { left: 10, top: 10, right: 362, bottom: 403 } }, [
        el(mediaTag, {
          attrs: { src: "https://cdn.example/rail2_" + i + ".jpg" },
          rect: BIG,
        }),
        el("p", { text: "Rail item caption " + i }),
      ]);
    const track = el("ul", { cls: "track" }, [
      ...Array.from({ length: 8 }, (_, i) => slide("slide slide--image", i, "img")),
      slide("slide slide--video", 8, "video"),
    ]);
    const section = el(
      "div",
      { attrs: { "data-csp-module": "generic_block" } },
      [el("h2", { text: "Mixed Rail" }), track],
    );
    const scan = paritySemanticScan(el("body", {}, [section]), WIN, "clone");
    const r = regionOf(scan, "Mixed Rail");
    expect(r.cards).toBe(9);
  });
});
