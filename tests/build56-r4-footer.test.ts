import { describe, expect, test } from "bun:test";
import { extractFooter, deriveFooterNewsPads } from "../server/src/actions";
import { blankForm } from "../client/src/clone-shared";
import { sectionHtml } from "../client/src/export";

// Build 56 · R4(restored) — the footer archetype follows the source's
// section inventory: a footer-group newsletter section is
// its own box; a combined footer stays one box.
describe("Build 56 · R4(restored) — extractFooter split + subheading", () => {
  test("newsletter section before <footer>: split + subheading captured", () => {
    const html = `<div id="shopify-section-news"><h2>Subscribe to our emails</h2><div class="rte"><p>Join our email list for exclusive offers and updates.</p></div><form></form></div><footer><h2>Products</h2><ul><li><a>Insoles</a></li><li><a>Bundles</a></li></ul></footer>`;
    const out = extractFooter(html);
    expect(out.newsletter).toBe("Subscribe to our emails");
    expect(out.newsletterSub).toContain("Join our email list");
    expect(out.splitSections).toBe(true);
    expect(out.columns.map((c) => c.heading)).toEqual(["Products"]);
  });

  test("counterfactual: newsletter INSIDE <footer> (Dawn-style): no split", () => {
    const html = `<footer><h2>Subscribe to our emails</h2><form></form><h2>Products</h2><ul><li><a>Insoles</a></li><li><a>Bundles</a></li></ul></footer>`;
    const out = extractFooter(html);
    expect(out.splitSections).toBe(false);
  });

  test("deriveFooterNewsPads reads the section's content offsets", () => {
    const entry = (sec: string, secSelf: boolean, rect: [number, number, number, number], text = "") =>
      ({ nid: Math.random(), parentNid: 0, tag: "DIV", sec, secSelf, rect, text }) as never;
    const map = [
      entry("s-news", true, [0, 1000, 1600, 247]),
      entry("s-news", false, [90, 1040, 1400, 39], "Subscribe to our emails"),
      entry("s-news", false, [650, 1162, 360, 47], "Email"),
    ];
    expect(deriveFooterNewsPads(map as never, "Subscribe to our emails")).toEqual({ top: 40, bottom: 38 });
    expect(deriveFooterNewsPads(map as never, "Not present")).toBeNull();
  });
});

describe("Build 56 · R4(restored) — footer rendering", () => {
  const base = () => {
    const form = blankForm();
    form.footerNewsletter = "Subscribe to our emails";
    form.footerNewsletterSub = "Join our email list for exclusive offers.";
    form.footerColumns = [
      { heading: "Products", links: ["Insoles", "Bundles"] },
      { heading: "Help & Info", links: ["FAQ", "Contact Us"] },
    ];
    return form;
  };

  test("split form: TWO module boxes, subheading in the first, h2 column headings", () => {
    const form = base();
    form.footerSplitSections = true;
    form.footerNewsPads = { top: 40, bottom: 52 };
    const html = sectionHtml("footer", form as never, {} as never) ?? "";
    expect((html.match(/data-csp-module="footer"/g) ?? []).length).toBe(2);
    expect(html).toContain("Join our email list");
    expect(html).toContain("--sec-pt:40px");
    expect(html).toContain("<h2 style=\"font-size:16px");
  });

  test("combined form (no split evidence): ONE box, legacy shape", () => {
    const form = base();
    const html = sectionHtml("footer", form as never, {} as never) ?? "";
    expect((html.match(/data-csp-module="footer"/g) ?? []).length).toBe(1);
    expect(html).toContain("Join our email list");
  });
});
