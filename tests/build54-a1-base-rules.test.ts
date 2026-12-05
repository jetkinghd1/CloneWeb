import { describe, expect, test } from "bun:test";
import {
  scopeBaseSelectorList,
  stripRootSelfDeclarations,
  distillSectionCss,
} from "../server/src/preservation";
import { parseHtml } from "../server/src/preservation";

describe("Build 54 · A1 — base-rule scoped emission", () => {
  test("universal + pseudo members map to wrapper and descendants", () => {
    const out = scopeBaseSelectorList("*, ::before, ::after", "#csp-sec-x");
    expect(out?.rootSelf).toBe(false);
    expect(out?.scoped).toBe(
      "#csp-sec-x, #csp-sec-x *, #csp-sec-x::before, #csp-sec-x *::before, #csp-sec-x::after, #csp-sec-x *::after",
    );
  });
  test("root-self members map to the wrapper alone and flag rootSelf", () => {
    const out = scopeBaseSelectorList("html", "#csp-sec-x");
    expect(out?.scoped).toBe("#csp-sec-x");
    expect(out?.rootSelf).toBe(true);
  });
  test("non-base lists are rejected (oracle: no class/id/ancestor fingerprints)", () => {
    expect(scopeBaseSelectorList(".grid", "#csp-sec-x")).toBeNull();
    expect(scopeBaseSelectorList("body .foo", "#csp-sec-x")).toBeNull();
    expect(scopeBaseSelectorList("*, .foo", "#csp-sec-x")).toBeNull();
    expect(scopeBaseSelectorList("#shopify-section-abc", "#csp-sec-x")).toBeNull();
    expect(scopeBaseSelectorList("div", "#csp-sec-x")).toBeNull();
  });
  test("root-self bodies lose custom properties and root font-size only", () => {
    const body = stripRootSelfDeclarations(
      "--font-body-scale: 1; box-sizing: border-box; font-size: 62.5%; line-height: 1.5",
    );
    expect(body).toContain("box-sizing: border-box");
    expect(body).toContain("line-height: 1.5");
    expect(body).not.toContain("--font-body-scale");
    expect(body).not.toContain("font-size");
  });
  test("counterfactual: the box-model pair distills scoped; a different root value flows through verbatim", () => {
    const html = `<div class="row"><div class="col">x</div></div>`;
    const root = parseHtml(html);
    const css = [
      "html { box-sizing: border-box; }",
      "*, ::before, ::after { box-sizing: inherit; }",
      ".row { display: flex; } .col { width: 50%; }",
    ].join("\n");
    const out = distillSectionCss([css], root, "sec-t");
    expect(out.css).toContain("#csp-sec-sec-t { box-sizing: border-box");
    expect(out.css).toContain(
      "#csp-sec-sec-t, #csp-sec-sec-t *, #csp-sec-sec-t::before, #csp-sec-sec-t *::before, #csp-sec-sec-t::after, #csp-sec-sec-t *::after { box-sizing: inherit; }",
    );
    // Counterfactual values: a content-box theme stays content-box.
    const root2 = parseHtml(html);
    const out2 = distillSectionCss(
      ["html { box-sizing: content-box; } *, ::before, ::after { box-sizing: inherit; }"],
      root2,
      "sec-t",
    );
    expect(out2.css).toContain("box-sizing: content-box");
  });
});
