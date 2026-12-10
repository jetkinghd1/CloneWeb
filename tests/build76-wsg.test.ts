// Build 76 · WS-G — CloudSole raw-Vault divergence.
// The conservation manifest reads raw markup (an
// "announcement" anywhere counts a landmark unit), but
// the coverage inventory only registered the <header>
// ELEMENT and <main> children — a Dawn announcement_bar
// section standing in the header GROUP (sibling of the
// header element) was invisible to it, so the vault
// path's draft carried nothing for the unit and
// buildDraftFromVault hard-failed DROPPED while the app
// path (which segments the group) conserved it.
// Fix: announcement-named shopify-sections in the
// pre-main zone register as header regions; the bar
// then preserves through the existing routes, and a
// post-stamp dedupe keeps ONE preserved carrier per
// source section (region pass + WS3-V4 bar pass).
import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  draftFromVaultPayload,
  parseVaultPayload,
} from "../server/src/actions";
import { inventoryRegions } from "../server/src/coverage";

describe("Build 76 · WS-G — announcement inventory alignment", () => {
  test("announcement section in the header group registers as a header region", () => {
    const html = `<html><body>
      <div class="shopify-section-group-header-group">
        <div id="shopify-section-sections--1__header" class="shopify-section"><header class="header">Shop</header></div>
        <div id="shopify-section-sections--1__announcement_bar_X1" class="shopify-section announcement-bar-section"><div class="announcement-bar"><p class="announcement-bar__message"><span>30-Day Money Back Guarantee</span></p></div></div>
      </div>
      <main id="MainContent"><section><h1>Product</h1></section></main>
    </body></html>`;
    const inv = inventoryRegions(html, "https://example.com/products/x");
    const bar = inv.regions.find((r) => /announcement/.test(r.selector));
    expect(bar).toBeDefined();
    expect(bar!.placement).toBe("header");
  });

  test("counterfactual: a non-announcement group section does not register as header", () => {
    const html = `<html><body>
      <div class="shopify-section-group-header-group">
        <div id="shopify-section-sections--1__header" class="shopify-section"><header class="header">Shop</header></div>
        <div id="shopify-section-sections--1__rich_text_X1" class="shopify-section"><p>Some standalone group copy here</p></div>
      </div>
      <main id="MainContent"><section><h1>Product</h1></section></main>
    </body></html>`;
    const inv = inventoryRegions(html, "https://example.com/products/x");
    const extra = inv.regions.filter(
      (r) => r.placement === "header" && /rich_text/.test(r.selector),
    );
    expect(extra.length).toBe(0);
  });

  test("real CloudSole capture: vault draft builds, no DROPPED, one announcement carrier", () => {
    const db = new Database("app.db", { readonly: true });
    const row = db
      .query(
        "SELECT payload_json FROM capture_vault WHERE url LIKE '%cloudsole%' ORDER BY captured_at DESC LIMIT 1",
      )
      .get() as any;
    const payload: any = parseVaultPayload(row.payload_json);
    const { draft }: any = draftFromVaultPayload(
      payload,
      "https://shopcloudsole.com/products/cloudsole-insoles",
    );
    const dropped = (draft.conservationLedger ?? []).filter(
      (e: any) => e.disposition === "DROPPED",
    );
    expect(dropped).toEqual([]);
    const carriers = (draft.preservedSections ?? []).filter((s: any) =>
      /announcement_bar/.test(s.sourceSectionId ?? ""),
    );
    expect(carriers.length).toBe(1);
    expect(carriers[0].zone).toBe("announcement_bar");
    const texts = (carriers[0].settings ?? []).map((s: any) =>
      String(s.value ?? ""),
    );
    expect(texts.join(" ")).toContain("30-Day Money Back Guarantee");
  }, 30000);
});
