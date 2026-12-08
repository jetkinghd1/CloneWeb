// Build 64 (WS2) — extraction recovery, measured on the
// pinned captures + counterfactual fixtures (Oracle rule).
//
// (a) Dialog: a buy-box dialog trigger whose body lives at
//     page level (the Steppillow Sizing chart shape) is a
//     conservation unit, dispositions EMITTED via the
//     modeled size-chart construct, and the exported
//     trigger's script is scoped to its own wrapper — the
//     stamp-69 package carried TWO size-chart renders and
//     the document-global script wired only the first pair,
//     leaving the second button dead (report 211 P0).
//     The media-gallery lightbox is NOT this unit.
// (b) Referenced-modal injection: a section slice carrying
//     the trigger gains the page-level body, converted to
//     a native <dialog> wired to the trigger.
// (c) Money format: the contract is anchored on the
//     buy-box price text cross-checked against the known
//     product value — widget strings elsewhere on the page
//     cannot outvote the buy box.

import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  draftFromVaultPayload,
  extractPriceFormat,
  injectReferencedModals,
  parseVaultPayload,
} from "../server/src/actions";
import { buildConservationManifest } from "../server/src/conservation";
import { buildPreservedSection } from "../server/src/preservation";
import {
  applyDraft,
  blankForm,
  modulesFromDetected,
} from "../client/src/clone-shared";
import { buildPreviewHtml } from "../client/src/export";

function pinnedPayload(id: number) {
  const db = new Database("app.db", { readonly: true });
  const row = db
    .query("SELECT payload_json FROM capture_vault WHERE id = ?")
    .get(id) as { payload_json: string } | null;
  db.close();
  if (!row) throw new Error(`pinned capture ${id} missing`);
  return parseVaultPayload(row.payload_json)!;
}

describe("Build 64 WS2 — dialog conservation", () => {
  test("Steppillow: dialog unit present and EMITTED in the built draft", () => {
    const payload = pinnedPayload(1);
    const units = buildConservationManifest(payload);
    expect(units.map((u) => u.id)).toContain("capability_dialog_trigger");
    const { draft } = draftFromVaultPayload(
      payload,
      "https://steppillow.com/products/steppillow-insoles",
    );
    const entry = (draft.conservationLedger ?? []).find(
      (e) => e.id === "capability_dialog_trigger",
    );
    expect(entry?.disposition).toBe("EMITTED");
  }, 30000);

  test("CloudSole: the media-gallery lightbox is NOT a dialog unit", () => {
    const units = buildConservationManifest(pinnedPayload(3));
    expect(units.map((u) => u.id)).not.toContain(
      "capability_dialog_trigger",
    );
  });

  test("counterfactual: a lone media-modal pair yields no unit; a content pair in the buy box does", () => {
    // Main's formalization: the trigger must sit INSIDE the
    // buy-box root (the shopify-section holding the product
    // form); bodies resolve page-wide.
    const buyBox = (inner: string, extra = "") =>
      `<div id="shopify-section-main" class="shopify-section"><section>` +
      `<form action="/cart/add" class="product-form">${inner}</form>` +
      `</section></div>${extra}`;
    const mediaOnly = {
      renderedHtml: buyBox(
        `<modal-opener data-modal="#Pm"><button data-media-id="1" aria-haspopup="dialog">zoom</button></modal-opener>`,
        `<product-modal id="Pm" class="product-media-modal media-modal"><div role="dialog">slides</div></product-modal>`,
      ),
      elementGeometryMap: [],
      tickDeltas: [],
    } as never;
    expect(
      buildConservationManifest(mediaOnly).map((u) => u.id),
    ).not.toContain("capability_dialog_trigger");
    const content = {
      renderedHtml: buyBox(
        `<modal-opener data-modal="#Guide"><button aria-haspopup="dialog">Guide</button></modal-opener>`,
        `<modal-dialog id="Guide"><div role="dialog">body</div></modal-dialog>`,
      ),
      elementGeometryMap: [],
      tickDeltas: [],
    } as never;
    expect(buildConservationManifest(content).map((u) => u.id)).toContain(
      "capability_dialog_trigger",
    );
    // The same content pair OUTSIDE the buy box is not a unit.
    const outside = {
      renderedHtml:
        `<main><modal-opener data-modal="#Guide"><button aria-haspopup="dialog">Guide</button></modal-opener>` +
        `<modal-dialog id="Guide"><div role="dialog">body</div></modal-dialog></main>`,
      elementGeometryMap: [],
      tickDeltas: [],
    } as never;
    expect(
      buildConservationManifest(outside).map((u) => u.id),
    ).not.toContain("capability_dialog_trigger");
  });

  test("counterfactual: a bare aria-haspopup with an unrelated dialog body is not a unit", () => {
    const bare = {
      renderedHtml:
        `<div id="shopify-section-main" class="shopify-section"><form action="/cart/add" class="product-form">` +
        `<button aria-haspopup="dialog">Add to cart</button></form></div>` +
        `<div id="CartDrawer" role="dialog">cart</div>`,
      elementGeometryMap: [],
      tickDeltas: [],
    } as never;
    expect(
      buildConservationManifest(bare).map((u) => u.id),
    ).not.toContain("capability_dialog_trigger");
  });
});

describe("Build 64 WS2 — referenced-modal injection + wiring", () => {
  const page =
    `<section><modal-opener data-modal="#GuideModal"><button aria-haspopup="dialog">Size guide</button></modal-opener><p>buy box</p></section>` +
    `<div class="elsewhere"><modal-dialog id="GuideModal"><div role="dialog"><h3>Guide</h3><button class="modal-close">x</button><table><tr><td>US 9</td></tr></table></div></modal-dialog></div>`;
  const slice = `<modal-opener data-modal="#GuideModal"><button aria-haspopup="dialog">Size guide</button></modal-opener><p>buy box</p>`;

  test("the page-level body is injected into the trigger's slice", () => {
    const out = injectReferencedModals(slice, page);
    expect(out).toContain('id="GuideModal"');
    expect(out).toContain("US 9");
    // No reference -> no change; body already inside -> no duplicate.
    expect(injectReferencedModals("<p>x</p>", page)).toBe("<p>x</p>");
    expect(injectReferencedModals(page, page).match(/GuideModal/g)).toHaveLength(2);
  });

  test("the preserved section wires the body as a native dialog", () => {
    const data = buildPreservedSection({
      sectionId: "sec-test-modal",
      rawHtml: injectReferencedModals(slice, page),
      sourceOrigin: "https://example.com",
      cssTexts: [],
    });
    expect(data.html).toContain('data-csp-modal-open="GuideModal"');
    expect(data.html).toContain("<dialog");
    expect(data.html).toContain('data-csp-modal="GuideModal"');
    expect(data.html).toContain('data-csp-modal-close="GuideModal"');
  });
});

describe("Build 64 WS2 — size-chart script scoping (the dead second button)", () => {
  test("the Steppillow preview's size-chart script binds its own wrapper", () => {
    const payload = pinnedPayload(1);
    const { draft } = draftFromVaultPayload(
      payload,
      "https://steppillow.com/products/steppillow-insoles",
    );
    const form = applyDraft(
      blankForm(),
      draft as never,
      "https://steppillow.com/products/steppillow-insoles",
    );
    const html = buildPreviewHtml(
      form,
      modulesFromDetected(draft.detectedSections ?? []),
    );
    expect(html).toContain("data-size-chart-open");
    expect(html).toContain("document.currentScript.parentElement");
    expect(html).not.toContain(
      "document.querySelector('[data-size-chart-modal]')",
    );
  }, 30000);
});

describe("Build 64 WS2 — money format anchored on the buy box", () => {
  test("buy-box bare dollars beat repeated widget strings with cents", () => {
    const html =
      `<form action="/cart/add" class="product-form"><div class="price">$45</div></form>` +
      `<div class="upsell">$45.00</div><div class="upsell">$45.00</div><div class="upsell">$45.00</div>`;
    const fmt = extractPriceFormat(html, "45", "58");
    expect(fmt?.decimals).toBe(0);
  });

  test("counterfactual: the same page with buy-box cents keeps cents", () => {
    const html =
      `<form action="/cart/add" class="product-form"><div class="price">$45.00</div></form>` +
      `<div class="upsell">$45</div><div class="upsell">$45</div>`;
    const fmt = extractPriceFormat(html, "45", "58");
    expect(fmt?.decimals).toBe(2);
  });

  test("CloudSole's real buy box anchors at 2 decimals ($47.00)", () => {
    const payload = pinnedPayload(3);
    const fmt = extractPriceFormat(payload.renderedHtml ?? "", "47", "58");
    expect(fmt?.decimals).toBe(2);
    expect(fmt?.symbol).toBe("$");
  });
});
