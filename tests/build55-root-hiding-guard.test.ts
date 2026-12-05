import { describe, expect, test } from "bun:test";
import { stripRootSelfDeclarations } from "../server/src/preservation";

// Build 55 (B55-PAINT) — a media-stripped anti-print rule
// (body{visibility:hidden!important;display:none
// !important}) must never reach a section wrapper through
// the root-self base-rule path, while legitimate root
// declarations survive.

describe("Build 55 · root-self declaration guard", () => {
  test("the anti-print body rule is stripped to nothing", () => {
    expect(
      stripRootSelfDeclarations(
        "visibility: hidden !important;display: none !important;",
      ),
    ).toBe("");
  });

  test("legitimate root declarations survive (box model, margin)", () => {
    const out = stripRootSelfDeclarations(
      "box-sizing: border-box; margin: 0px; display: block;",
    );
    expect(out).toContain("box-sizing: border-box");
    expect(out).toContain("margin: 0px");
    expect(out).toContain("display: block");
  });

  test("counterfactual: a non-root body is untouched by this guard's contract", () => {
    // The guard runs ONLY on rootSelf bodies (html/body/
    // :root selector lists). Class-scoped hiding (e.g. an
    // app widget's .jdgm-hidden) is a different code path
    // and keeps its declarations — pinned here by the
    // function's input contract: it is never called with
    // class bodies in preservation.ts (base.rootSelf gate).
    const out = stripRootSelfDeclarations("color: red; visibility: visible;");
    expect(out).toContain("color: red");
    expect(out).toContain("visibility: visible");
  });
});
