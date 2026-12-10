// Build 76 · WS-D — footer legal dedupe at the layer
// that actually failed. Build 75 deduped the EXTRACTED
// footerLegalText, but the stamp-75 pages still printed
// two legal lines: the footer RENDERER always emitted a
// generated "© brand" line AND the extracted legal line
// (which carries its own ©). The renderer now emits the
// extracted line alone when one exists, and the
// generated line only as the no-legal-text fallback.
// Assertion is on RENDERED OUTPUT: exactly one © line
// in the footer section, on real drafts and on
// counterfactual forms.
import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  draftFromVaultPayload,
  parseVaultPayload,
} from "../server/src/actions";
import { sectionHtml } from "../client/src/export";
import { applyDraft, blankForm } from "../client/src/clone-shared";

const OPTS = { showImageFrames: false, showVideoFrame: false } as never;

const copyrightCount = (html: string) => (html.match(/©/g) ?? []).length;

describe("Build 76 · WS-D — one legal line per footer (rendered)", () => {
  test("extracted legal line renders ALONE (no generated brand line)", () => {
    const form = blankForm();
    form.brand = "FeetyFirst";
    form.footerLegalText =
      "© 2026, FeetyFirst — Privacy policy · Refund policy · Terms of service";
    const html = sectionHtml("footer", form, OPTS) ?? "";
    expect(html).toContain("© 2026, FeetyFirst");
    expect(copyrightCount(html)).toBe(1);
  });

  test("counterfactual: no extracted legal text → generated line, still exactly one", () => {
    const form = blankForm();
    form.brand = "FeetyFirst";
    form.footerLegalText = "";
    form.footerColumns = [
      { heading: "Help", links: ["Contact us", "Shipping"] },
    ] as never;
    const html = sectionHtml("footer", form, OPTS) ?? "";
    expect(html).toContain("© FeetyFirst");
    expect(copyrightCount(html)).toBe(1);
  });

  for (const [like, url] of [
    ["%feetyfirst%", "https://feetyfirst.com/products/cloud-insoles"],
    ["%steppillow%", "https://steppillow.com/products/steppillow-insoles"],
  ] as const) {
    test(`real draft ${like} → footer renders exactly one © line`, () => {
      const db = new Database("app.db", { readonly: true });
      const row = db
        .query(
          "SELECT payload_json FROM capture_vault WHERE url LIKE ? ORDER BY captured_at DESC LIMIT 1",
        )
        .get(like) as any;
      const payload: any = parseVaultPayload(row.payload_json);
      const { draft }: any = draftFromVaultPayload(payload, url);
      const form = applyDraft(blankForm(), draft, url);
      const html = sectionHtml("footer", form, OPTS) ?? "";
      expect(html.length).toBeGreaterThan(0);
      expect(copyrightCount(html)).toBe(1);
      expect(html).toContain("© 2026,");
    }, 60_000); // real-draft build: explicit timeout (Build 80 EXIT hygiene)
  }
});
