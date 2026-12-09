// Build 74 (WS4) — sibling-cluster routing, footerCta,
// modeled FBW price normalisation, Mirel witness handoff
// (ruling F7b/c, F8, F10b): the homologous sibling-cluster
// pre-check routes repeater sections before media_story;
// in-page buy triggers become #csp-buy-box anchors; ONE
// shared normalizePricePair governs every price path; the
// conservation footer/countdown witnesses hand off to
// generalised extractors (legal-only footer, labelled
// timer) so the Mirel draft builds with 0 DROPPED.
import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  deriveSiblingClusterRoutes,
  draftFromVaultPayload,
  extractFooter,
  observedCountdownModel,
  parseObservedCountdownReading,
  parseVaultPayload,
} from "../server/src/actions";
import {
  buildConservationManifest,
  evaluateConservationLedger,
} from "../server/src/conservation";
import { normalizePricePair } from "../client/src/price-format";
import { compareAtRenders } from "../client/src/modules/bundle/exporter";
import {
  normalizeItemPricePairs,
  preservedSectionHtml,
  wireCapturedCtas,
} from "../client/src/export";

describe("Build 74 WS4 — shared normalizePricePair", () => {
  test("equal compare-at normalises to null in cents, on every path", () => {
    expect(normalizePricePair("62.00", "62.00").compareAtCents).toBeNull();
    expect(normalizePricePair("62", "62.00").compareAtCents).toBeNull();
    expect(normalizePricePair("34,90", "34.90").compareAtCents).toBeNull();
    expect(normalizePricePair("47.00", "58.00").compareAtCents).toBe(5800);
    expect(compareAtRenders("62.00", "62.00")).toBe(false);
    expect(compareAtRenders("47.00", "58.00")).toBe(true);
  });

  test("a preserved item's equal compare-at element is removed; a real one stays", () => {
    const eq = normalizeItemPricePairs(
      `<div class="card"><span class="price">$62.00</span><s>$62.00</s></div>`,
    );
    expect(eq).not.toContain("<s>");
    const real = normalizeItemPricePairs(
      `<div class="card"><span class="price">$47.00</span><s>$58.00</s></div>`,
    );
    expect(real).toContain("$58.00");
  });
});

describe("Build 74 WS4 — sibling-cluster pre-check", () => {
  const entry = (e: Record<string, unknown>) => e as never;
  test("6 homologous media+heading siblings route to card_rail", () => {
    const map: Record<string, unknown>[] = [
      entry({ nid: 1, sec: "sec-cluster", tag: "DIV", cls: "grid steps", rect: [0, 0, 1200, 300], parentNid: 0 }),
    ];
    let nid = 2;
    for (let i = 0; i < 6; i++) {
      const card = nid++;
      map.push(entry({ nid: card, sec: "sec-cluster", tag: "DIV", cls: "step-card", rect: [i * 200, 0, 180, 260], parentNid: 1 }));
      map.push(entry({ nid: nid++, sec: "sec-cluster", tag: "IMG", cls: "", rect: [i * 200, 0, 180, 120], parentNid: card, hm: true }));
      map.push(entry({ nid: nid++, sec: "sec-cluster", tag: "H3", cls: "", rect: [i * 200, 130, 180, 30], parentNid: card, text: `Step ${i + 1}` }));
      map.push(entry({ nid: nid++, sec: "sec-cluster", tag: "P", cls: "", rect: [i * 200, 170, 180, 60], parentNid: card, text: "Do the thing properly" }));
    }
    const routes = deriveSiblingClusterRoutes(map as never);
    const route = routes.get("sec-cluster");
    expect(route?.kind).toBe("card_rail");
    expect(route?.count).toBe(6);
    expect(route?.cols).toBe(6);
  });

  test("a lone media+text pair does NOT route (media_story keeps it)", () => {
    const map: Record<string, unknown>[] = [
      entry({ nid: 1, sec: "sec-story", tag: "DIV", cls: "story", rect: [0, 0, 1200, 400], parentNid: 0 }),
      entry({ nid: 2, sec: "sec-story", tag: "IMG", cls: "", rect: [0, 0, 500, 400], parentNid: 1, hm: true }),
      entry({ nid: 3, sec: "sec-story", tag: "DIV", cls: "copy", rect: [520, 0, 600, 400], parentNid: 1, text: "A long story copy block with a heading inside it" }),
      entry({ nid: 4, sec: "sec-story", tag: "H2", cls: "", rect: [520, 0, 600, 40], parentNid: 3, text: "Our story" }),
    ];
    expect(deriveSiblingClusterRoutes(map as never).has("sec-story")).toBe(false);
  });
});

describe("Build 74 WS4 — footerCta (universal buy-trigger wiring)", () => {
  test("a trailing button named by its buy attributes converts in any wording", () => {
    const html = `<ol><li>One</li><li>Two</li><li>Three</li><li>Four</li><li>Five</li><li>Six</li></ol><button class="btn add-to-cart-cta" type="button">Start Saving Today</button>`;
    const out = wireCapturedCtas(html);
    expect(out).toContain('<a href="#csp-buy-box"');
    expect(out).toContain("Start Saving Today</a>");
    expect(out).not.toContain("<button");
  });

  test("a bare-# anchor converts; a named in-page anchor keeps its href", () => {
    expect(wireCapturedCtas(`<a href="#">Order Yours</a>`)).toContain(
      'href="#csp-buy-box"',
    );
    expect(wireCapturedCtas(`<a href="#faq">Read the FAQ</a>`)).toContain(
      'href="#faq"',
    );
  });
});

describe("Build 74 WS4 — witness handoff: legal footer + labelled timer", () => {
  const legalFooterHtml = `<html><body><main><p>Product</p></main><div class="bottom-legal"><p>© 2026, Mirel.</p><nav><a href="/policies/privacy-policy">Privacy policy</a><a href="/policies/terms-of-service">Terms of service</a><a href="/policies/refund-policy">Refund policy</a><a href="/pages/contact">Contact information</a></nav></div></body></html>`;

  test("extractFooter reads a legal-only footer (0 columns valid)", () => {
    const f = extractFooter(legalFooterHtml);
    expect(f.columns).toEqual([]);
    expect(f.legalText).toContain("Privacy policy");
    expect(f.legalText).toContain("Terms of service");
    expect(f.legalText).toContain("© 2026");
  });

  test("the conservation witness fires and the legal line carries the draft", () => {
    const units = buildConservationManifest({
      renderedHtml: legalFooterHtml,
      elementGeometryMap: [],
      tickDeltas: [],
    } as never);
    expect(units.some((u) => u.id === "landmark_footer")).toBe(true);
    const entries = evaluateConservationLedger(units, {
      footerColumns: [],
      footerNewsletter: "",
      footerLegalText: "© 2026, Mirel. — Privacy policy · Terms of service",
      detectedSections: [],
      preservedSections: [],
    } as never);
    const footer = entries.find((e) => e.id === "landmark_footer");
    expect(footer?.disposition).toBe("EMITTED");
  });

  test("labelled readings parse in EN and DE; the model rebuilds from total seconds", () => {
    const en = parseObservedCountdownReading(
      "The Offer Ends In: 01 Hrs : 07 Mins : 55 Secs",
    );
    expect(en?.totalSeconds).toBe(4075);
    expect(en?.units.map((u) => u.label)).toEqual(["Hrs", "Mins", "Secs"]);
    const de = parseObservedCountdownReading("01 Std 12 Min 30 Sek");
    expect(de?.totalSeconds).toBe(4350);
    expect(de?.units.map((u) => u.label)).toEqual(["Std", "Min", "Sek"]);
    const model = observedCountdownModel({
      present: true,
      format: "HH:MM:SS",
      textAt0: "The Offer Ends In: 01 Hrs : 07 Mins : 55 Secs",
      textAt1200: "The Offer Ends In: 01 Hrs : 07 Mins : 53 Secs",
    } as never);
    expect(model?.units).toHaveLength(3);
    expect(model?.end_behavior.evergreen_seconds).toBe(4075);
  });
});

describe("Build 74 WS4 — modeled FBW expansion (one h3 per card)", () => {
  test("4 cards render 4 distinct h3; card 3's equal compare-at is stripped", () => {
    const out = preservedSectionHtml({
      id: "fbw1",
      regionId: "r-fbw",
      label: "Frequently Bought With",
      order: 9,
      basis: "tier2",
      html: `<section><h2>Frequently Bought With</h2><div data-csp-blocks="g1"></div></section>`,
      css: "",
      settings: [],
      blocks: [
        {
          id: "g1",
          label: "Cards",
          settings: [
            { id: "item_1", type: "text", label: "Title" },
            { id: "item_2", type: "text", label: "Price" },
            { id: "item_3", type: "text", label: "Compare" },
          ],
          itemHtml: `<div class="card"><h3>[[csp-block:item_1]]</h3><span class="price">[[csp-block:item_2]]</span><s>[[csp-block:item_3]]</s></div>`,
          items: [
            { values: { item_1: "Recovery Slides", item_2: "$62.00", item_3: "$80.00" } },
            { values: { item_1: "Wide Insoles", item_2: "$47.00", item_3: "$58.00" } },
            { values: { item_1: "Arch Supports", item_2: "$62.00", item_3: "$62.00" } },
            { values: { item_1: "Heel Cups", item_2: "$25.00", item_3: "$30.00" } },
          ],
        },
      ],
      animations: [],
    } as never);
    const h3s = [...out.matchAll(/<h3>([^<]+)<\/h3>/g)].map((m) => m[1]);
    expect(h3s).toEqual([
      "Recovery Slides",
      "Wide Insoles",
      "Arch Supports",
      "Heel Cups",
    ]);
    // Card 3's compare-at equals its price -> the <s> for
    // that card is gone; the other three keep theirs.
    expect((out.match(/<s>/g) ?? []).length).toBe(3);
    expect(out).not.toContain("<s>$62.00</s>");
  });
});

describe("Build 74 WS4 — Mirel acceptance (Vault entry 5)", () => {
  test("the Mirel draft builds with 0 DROPPED", () => {
    const db = new Database("app.db", { readonly: true });
    const row = db
      .query("SELECT payload_json, url FROM capture_vault WHERE id=5")
      .get() as { payload_json: string; url: string } | null;
    expect(row).toBeTruthy();
    const payload = parseVaultPayload(row!.payload_json)!;
    const { draft } = draftFromVaultPayload(payload, row!.url);
    const dropped = (draft.conservationLedger ?? []).filter(
      (e) => e.disposition === "DROPPED",
    );
    expect(dropped).toEqual([]);
    expect((draft.footerLegalText ?? "").length).toBeGreaterThan(0);
    expect(draft.countdownRenderTier ?? 0).toBeGreaterThan(0);
  }, 60000);
});
