// Marquee strips — renderer side (Archetype wave 1, 2026-11-30):
// when the form carries per-strip data, every anchored repeat
// renders its OWN items at its own anchor instead of sharing the
// module's content set (the v1 behaviour that painted the sale
// phrases onto all five Stepprs strips). Older forms without
// marqueeStrips keep the legacy shared-items splice.

import { describe, expect, test } from "bun:test";
import {
  blankForm,
  modulesFromDetected,
  type CloneForm,
} from "../client/src/clone-shared";
import { buildPreviewHtml, marqueeRepeats } from "../client/src/export";

const SALE = ["🔥 SAVE UP TO 75%", "🎁 FREE E-BOOK"];
const BLACK = ["🌍 Tracked & Shipped Fast", "🛡️ 90-Day Money Back Guarantee"];
const ORANGE = ["🧡 Arch support & massage points", "🧡 Removes bad odor"];

function formWithStrips(): CloneForm {
  const form = blankForm();
  form.tagline = "Soothing Comfort";
  form.introHeading = "Walk Pain-Free";
  // Keep blankForm's faq entry shape (icon slot fields included) —
  // the FAQ renderer reads them.
  form.faqs = form.faqs.map((f, i) =>
    i === 0 ? { ...f, q: "Does it work?", a: "Yes." } : f,
  );
  form.marqueeItems = [...SALE];
  form.marqueeStrips = [
    { items: [...SALE] },
    { items: [...BLACK], after: "intro" },
    { items: [...ORANGE], before: "faq" },
  ];
  return form;
}

describe("marquee repeats carry their own items", () => {
  test("per-strip repeats render their own phrases, not the module's", () => {
    const repeats = marqueeRepeats(formWithStrips());
    expect(repeats.length).toBe(2);
    expect(repeats[0]!.after).toBe("intro");
    expect(repeats[0]!.html).toContain("90-Day Money Back Guarantee");
    expect(repeats[0]!.html).not.toContain("SAVE UP TO 75%");
    expect(repeats[1]!.before).toBe("faq");
    expect(repeats[1]!.html).toContain("Removes bad odor");
    expect(repeats[1]!.html).not.toContain("SAVE UP TO 75%");
  });

  test("legacy form (no strips) keeps the shared-items splice", () => {
    const form = blankForm();
    form.marqueeItems = [...SALE];
    form.marqueeAfter = ["intro"];
    const repeats = marqueeRepeats(form);
    expect(repeats.length).toBe(1);
    expect(repeats[0]!.after).toBe("intro");
    expect(repeats[0]!.html).toContain("SAVE UP TO 75%");
  });

  test("the built page places each strip at its anchor with its own items", () => {
    const form = formWithStrips();
    const modules = modulesFromDetected(["trust_marquee", "intro", "faq"]);
    const page = buildPreviewHtml(form, modules, {
      showImageFrames: true,
      showVideoFrame: true,
    });
    const saleAt = page.indexOf("SAVE UP TO 75%");
    const introAt = page.indexOf("Walk Pain-Free");
    const blackAt = page.indexOf("90-Day Money Back Guarantee");
    const faqAt = page.indexOf("Does it work?");
    const orangeAt = page.indexOf("Removes bad odor");
    expect(saleAt).toBeGreaterThanOrEqual(0);
    expect(introAt).toBeGreaterThan(saleAt);
    expect(blackAt).toBeGreaterThan(introAt);
    expect(faqAt).toBeGreaterThan(blackAt);
    expect(orangeAt).toBeGreaterThan(blackAt);
    expect(orangeAt).toBeLessThan(faqAt);
    // 3 strips total on the page (module + 2 repeats).
    expect(page.split("data-marquee-strip").length - 1).toBe(3);
  });
});
