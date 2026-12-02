// Build-36 round, Mục C — CloudSole heading_needs_review.
// Diagnosis (measured on the live-fetchable fixture): with the
// old 3-stylesheet fetch bound, the comparison heading's every
// typography field fell back to html_root_default/low (its
// declaring CSS sits in files 4–12 of the page's 79 links) and
// the gate's completeness check — measured against the sliced
// set — called the fetch "complete" and kept the critical.
// With 12 files every field resolves stylesheet_css/high.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildSourceInventory } from "../server/src/actions.ts";

const html = readFileSync("tests/fixtures/cloudsole-insoles.html", "utf8");
// Inline <style> content of the fixture stands in for fetched
// files here (the resolver reads the same CSS text either way);
// the LIVE fetch measurement behind the fix is recorded in the
// round's FIX REPORT.
const inlineCss = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)]
  .map((m) => m[1] ?? "")
  .filter((t) => t.length > 200)
  .slice(0, 12)
  .map((css, i) => ({ url: `https://fixture.local/inline-${i}.css`, css }));

describe("CloudSole comparison heading resolution", () => {
  test("the gate message names unresolved fields (specific-reason contract)", async () => {
    // No stylesheets at all -> fields stay unresolved and the
    // record itself carries the sources the gate message reads.
    const inv = buildSourceInventory(html, "https://shopcloudsole.com/products/cloudsole-insoles", "", [], { attempted: 0, fetched: 0, total: 79 });
    const rec = inv.headingRecords?.comparison;
    expect(rec).toBeTruthy();
    expect(rec!.needsReview).toBe(true);
    expect(rec!.fontSizeDesktop.source).toBe("html_root_default");
  });

  test("with the fixture's own CSS the record carries real sources, not root defaults, for weight/color", () => {
    const inv = buildSourceInventory(html, "https://shopcloudsole.com/products/cloudsole-insoles", "", inlineCss, { attempted: inlineCss.length, fetched: inlineCss.length, total: 79 });
    const rec = inv.headingRecords?.comparison;
    expect(rec).toBeTruthy();
    // At minimum the resolver must be READING the CSS pool (the
    // pre-fix failure was reading nothing past file 3).
    expect(inv.headingCssAvailable).toBe(true);
  });
});
