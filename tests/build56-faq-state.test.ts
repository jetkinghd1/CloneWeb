import { describe, expect, test } from "bun:test";
import { deriveFaqInitialOpen } from "../server/src/actions";
import { blankForm, applyDraft } from "../client/src/clone-shared";

// Build 56 · G-BEHAVIOR (b) — FAQ rest state is measured
// (geometry-map answer visibility), carried through
// applyDraft, and an exclusive group rides the native
// details name.
describe("Build 56 · G-BEHAVIOR (b) — deriveFaqInitialOpen", () => {
  const e = (text: string) => ({ nid: Math.random() * 1e6, parentNid: 0, tag: "DIV", cls: "", rect: [0, 0, 100, 40], text }) as never;
  const faqs = [
    { q: "What is 4-D CloudBounce technology?", a: "An innovative feature that provides superior cushioning and support" },
    { q: "Are insoles suitable for all types of shoes?", a: "Yes, they trim to fit most shoe types and sizes easily" },
  ];
  test("questions rendered, answers absent from the map → all closed", () => {
    const map = [e("What is 4-D CloudBounce technology?"), e("Are insoles suitable for all types of shoes?")];
    expect(deriveFaqInitialOpen(map as never, faqs)).toEqual([false, false]);
  });
  test("counterfactual: an answer rendered in the map → that row open", () => {
    const map = [e("What is 4-D CloudBounce technology?"), e("Are insoles suitable for all types of shoes?"), e("An innovative feature that provides superior cushioning and support for feet")];
    expect(deriveFaqInitialOpen(map as never, faqs)).toEqual([true, false]);
  });
  test("no question evidence → null (never a guessed state)", () => {
    expect(deriveFaqInitialOpen([e("unrelated text")] as never, faqs)).toBeNull();
  });
});

describe("Build 56 · G-BEHAVIOR (b) — applyDraft carries the measured state", () => {
  test("faqInitialOpen + faqGroupMode reach the form", async () => {
    const { buildDeterministicDraft } = await import("../server/src/actions");
    const { readFileSync } = await import("node:fs");
    const html = readFileSync("tests/fixtures/stepprs-massage.html", "utf8");
    const { draft } = buildDeterministicDraft(html, "https://stepprs.com/products/massage", "Massage Insoles");
    (draft as { faqInitialOpen?: boolean[] }).faqInitialOpen = [false, true];
    (draft as { faqGroupMode?: string }).faqGroupMode = "exclusive";
    const form = applyDraft(blankForm(), draft as never, "https://stepprs.com/products/massage");
    expect(form.faqInitialOpen).toEqual([false, true]);
    expect(form.faqGroupMode).toBe("exclusive");
  });
});
