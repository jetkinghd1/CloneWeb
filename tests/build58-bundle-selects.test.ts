import { describe, expect, test } from "bun:test";
import { extractBundleWidget } from "../client/src/modules/bundle/scraper";
import { bundleStandaloneHtml } from "../client/src/modules/bundle/exporter";
import { bundleDataFromForm } from "../client/src/modules/bundle/schema";

// Build 58 · A2 — bundle tier composition (report 184:
// Steppillow 8ba92a95 primaryCta displaced because the
// clone's bundle block measured 513px against the source
// widget's 369px — the extractor flattened the source's
// per-pair <select> pickers into one flat chip list, and
// the renderer wrapped 10 chips into 2 rows inside every
// tier card). The construct now keeps the SELECT GROUPS
// (distinct option lists, encounter order) and recreates
// the source's compact select rows; tiers whose source
// pickers are chips keep the chip rendering.

function tierLabel(qty: number, title: string, selects: string, checked: boolean) {
  return (
    `<input type="radio" id="qb-${qty}" data-input="qb-${qty}"${checked ? " checked" : ""}>` +
    `<label class="quantity-break" for="qb-${qty}" data-quantity="${qty}">` +
    `<span class="quantity-break__label-text">${title}</span>` +
    `<span class="quantity-break__benefit">You save ${qty * 10}%</span>` +
    `<span class="quantity-break__caption">You save $${qty * 10} + Free shipping</span>` +
    `<span class="quantity-break__price">$${qty * 10}</span>` +
    `<span class="quantity-break__compare-price">$${qty * 20}</span>` +
    selects +
    `</label>`
  );
}

const COLOR_SELECT =
  `<select class="quantity-break__variant-select"><option>Orange</option><option>Green</option><option selected>Grey</option></select>`;
const SIZE_SELECT =
  `<select class="quantity-break__variant-select"><option>EU43-44</option><option>EU45-46</option></select>`;

const WIDGET_HTML =
  `<quantity-breaks class="quantity-breaks">` +
  `<h3 class="quantity-breaks__title">OFFER ENDS SOON</h3>` +
  // Tier 1 (qty 1): no nested selects on the source (the
  // main variant picker serves a single pair).
  tierLabel(1, "1 Pair", "", true) +
  // Tier 2 (qty 2): the same two selects repeated per pair.
  tierLabel(2, "2 Pairs", COLOR_SELECT + SIZE_SELECT + COLOR_SELECT + SIZE_SELECT, false) +
  // Tier 3 (qty 3): one pair of selects in the static DOM.
  tierLabel(3, "3 Pairs", COLOR_SELECT + SIZE_SELECT, false) +
  `</quantity-breaks>`;

describe("Build 58 · A2 — select groups survive extraction", () => {
  const data = extractBundleWidget(WIDGET_HTML)!;
  test("the widget is read", () => {
    expect(data).toBeTruthy();
    expect(data.tiers.length).toBe(3);
  });
  test("repeated per-pair selects dedupe to the distinct groups, selected honored", () => {
    const t2 = data.tiers[1]!;
    expect(t2.nestedVariantGroups).toEqual([
      { options: ["Orange", "Green", "Grey"], selected: "Grey" },
      { options: ["EU43-44", "EU45-46"], selected: "EU43-44" },
    ]);
    // The flat list is untouched (script + editor compat).
    expect(t2.nestedVariants).toContain("Orange");
    expect(t2.nestedVariants).toContain("EU45-46");
  });
  test("a tier without selects carries no groups", () => {
    expect(data.tiers[0]!.nestedVariantGroups).toBeUndefined();
  });
});

describe("Build 58 · A2 — the renderer recreates select rows", () => {
  const data = extractBundleWidget(WIDGET_HTML)!;
  const html = bundleStandaloneHtml(data);
  test("select tiers render real <select> elements with the chosen options", () => {
    expect(html).toContain('<select class="csp-bundle-select"');
    expect(html).toContain("<option selected>Grey</option>");
    expect(html).toContain("<option>EU45-46</option>");
  });
  test("a select tier is a div, not a button (interactive content cannot nest in a button)", () => {
    expect(html).toContain('<div role="button" tabindex="0" class="csp-bundle-tier"');
    expect(html).toContain('<button type="button" class="csp-bundle-tier');
  });
  test("counterfactual: a tier whose nested list is chips-only renders chips, no selects", () => {
    const chipData = {
      ...data,
      tiers: data.tiers.map((t) => ({ ...t, nestedVariantGroups: undefined })),
    };
    const chipHtml = bundleStandaloneHtml(chipData as never);
    expect(chipHtml).not.toContain("<select");
    expect(chipHtml).toContain("csp-bundle-variants");
    expect(chipHtml).toContain("<span>Orange</span>");
  });
  test("form round-trip keeps the groups (bundleDataFromForm)", () => {
    const form = {
      bundleTiers: data.tiers.map((t) => ({
        qty: String(t.qty),
        label: t.title,
        discountPct: String(t.discountPct),
        subtitle: t.subtitle,
        price: t.price,
        compareAtPrice: t.compareAtPrice,
        nestedVariants: t.nestedVariants,
        nestedVariantGroups: t.nestedVariantGroups,
        selected: t.selected,
      })),
      price: "",
      compareAtPrice: "",
    } as never;
    const back = bundleDataFromForm(form);
    expect(back.tiers[1]!.nestedVariantGroups).toEqual([
      { options: ["Orange", "Green", "Grey"], selected: "Grey" },
      { options: ["EU43-44", "EU45-46"], selected: "EU43-44" },
    ]);
    expect(back.tiers[0]!.nestedVariantGroups ?? []).toEqual([]);
  });
});
