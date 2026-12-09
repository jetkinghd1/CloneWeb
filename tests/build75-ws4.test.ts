// Build 75 · WS4 — provenance pools by section +
// product data, marquee blind-probe verdict, section
// order lock, FBW money pairs (Gemini ruling, Cluster
// J.1/J.3/J.4). Counterfactuals:
//  1. the buy-box pool unions the product data bound to
//     the section (title + description) — a headline
//     that lives only in the product data traces;
//     currency-bearing captions are price-family
//     (skipped by provenance, owned by price parity);
//     a planted foreign claim still FAILs;
//  2. a ticker section in the captured DOM with zero
//     recorded strips sets marqueeDomEvidence (the
//     verdict then reports UNVERIFIED_SOURCE_PROBE);
//  3. a money-pair value with compare-at == price
//     collapses to the price; a real discount survives;
//  4. the CloudSole draft's buy box renders at its
//     domIndex (before the preserved flow sections),
//     not mid-page.
import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  deriveManifestFields,
  evaluateContentProvenance,
} from "../client/src/verification";
import { normalizeMoneyPairValue } from "../client/src/export";
import {
  applyDraft,
  blankForm,
  modulesFromDetected,
} from "../client/src/clone-shared";
import { buildLocalPreviewFiles } from "../client/src/shopify-export";

describe("Build 75 WS4 — provenance pools", () => {
  test("product data unions into the buy-box host pool", () => {
    const html =
      `<div id="shopify-section-template--1__main"><form action="/cart/add">` +
      `<p>Short buy box copy here.</p></form></div>` +
      `<div id="shopify-section-template--1__rich"><p>Other section text.</p></div>`;
    const manifest = {
      rawV2: {
        renderedHtml: html,
        shopifyProductJson: JSON.stringify({
          title: "Cloud Walker Insoles",
          description:
            "Every Step Shouldn't Hurt. You wake up and feel it immediately.",
        }),
      },
    } as never;
    const derived = deriveManifestFields(manifest) as {
      sectionTextPools?: Record<string, string>;
    } | null;
    const pool = derived?.sectionTextPools?.["template--1__main"] ?? "";
    expect(pool).toContain("every step shouldn t hurt");
    expect(pool).toContain("cloud walker insoles");
  });

  test("currency captions skip; foreign claims fail", () => {
    const pools = {
      "template--1__main":
        "cloud walker insoles walk pain free all day long with real support",
    };
    const out = evaluateContentProvenance(
      [
        {
          id: "template--1__main",
          texts: [
            "Save $23 + FREE eBook",
            "Walk pain free all day long with real support",
            "Unseen Competitor Claim XYZ guaranteed forever",
          ],
        },
      ],
      pools,
    );
    expect(out.failed.map((f) => f.text)).toEqual([
      "Unseen Competitor Claim XYZ guaranteed forever",
    ]);
  });
});

describe("Build 75 WS4 — marquee blind probe", () => {
  test("ticker DOM with zero strips sets marqueeDomEvidence", () => {
    const manifest = {
      rawV2: {
        renderedHtml:
          `<div id="shopify-section-template--1__horizontal_ticker_x"><div class="horizontal-ticker">Sale</div></div>`,
      },
      marqueeStrips: [],
    } as never;
    const derived = deriveManifestFields(manifest) as {
      marqueeDomEvidence?: boolean;
    } | null;
    expect(derived?.marqueeDomEvidence).toBe(true);
  });
});

describe("Build 75 WS4 — FBW money pairs", () => {
  test("compare-at == price collapses; a real discount survives", () => {
    expect(normalizeMoneyPairValue("$62.00 AUD\n\n\n\n\n$62.00 AUD")).toBe(
      "$62.00 AUD",
    );
    expect(normalizeMoneyPairValue("$58.00 AUD $47.00 AUD")).toBe(
      "$58.00 AUD $47.00 AUD",
    );
    expect(normalizeMoneyPairValue("Recovery Slides")).toBe(
      "Recovery Slides",
    );
    expect(normalizeMoneyPairValue("$47.00 AUD")).toBe("$47.00 AUD");
  });
});

describe("Build 75 WS4 — CloudSole order lock", () => {
  test("the buy box renders before the preserved flow sections", async () => {
    const db = new Database("app.db", { readonly: true });
    const row = db
      .query("SELECT form_json, url FROM analyses WHERE id = 249")
      .get() as { form_json: string; url: string } | null;
    if (!row) return;
    const draft = JSON.parse(row.form_json);
    for (const p of draft.preservedSections ?? []) {
      if (p.id === "sec-announcement-bar" && !p.sourceSectionId) {
        p.sourceSectionId = "sections--h__header";
      }
    }
    const form = applyDraft(blankForm(), draft, row.url);
    const modules = modulesFromDetected(draft.detectedSections);
    const fetcher = (async () => {
      throw new Error("offline");
    }) as never;
    const built = (await buildLocalPreviewFiles(
      form,
      modules,
      { showImageFrames: true, showVideoFrame: true },
      { sourceUrl: row.url },
      fetcher,
    )) as { files: { path: string; data: Uint8Array }[] };
    const html = new TextDecoder().decode(
      built.files.find((f) => f.path === "index.html")!.data,
    );
    const mainAt = html.indexOf("__main");
    const fbwAt = html.indexOf("featured_collection");
    expect(mainAt).toBeGreaterThan(0);
    expect(fbwAt).toBeGreaterThan(mainAt);
  }, 120000);
});
