// Build 65 (WS2) — content provenance + binding (Gemini
// ruling Q3): subtree-paired FAQ extraction, the
// parity_content_provenance gate with its three sabotage
// mutations, compare-at suppression, footer dead links as
// spans, per-question aria labelling, and the empty-field
// zero-nodes law for the stats band.

import { describe, expect, test } from "bun:test";
import { blankForm } from "../client/src/clone-shared";
import { sectionHtml } from "../client/src/export";
import { compareAtRenders } from "../client/src/modules/bundle/exporter";
import { evaluateContentProvenance } from "../client/src/verification";
import {
  collectDetailsPairs,
  compareAtOrEmpty,
} from "../server/src/actions";

describe("Build 65 WS2 — FAQ subtree pairing (extraction)", () => {
  const html = `<section>
    <details><summary><h3>How long does shipping take?</h3></summary><p>Orders arrive within five to seven business days worldwide.</p></details>
    <details><summary><h3>Can I return them?</h3></summary><p>Yes, returns are free within sixty days of delivery.</p></details>
    <details><summary><h3>Do they fit wide feet?</h3></summary><p>The wide model adds four millimetres across the forefoot.</p></details>
    <details><summary><h3>Are they machine washable?</h3></summary><p>Wash cold on a gentle cycle and air dry flat overnight.</p></details>
  </section>`;

  test("each answer stays inside its own question's subtree", () => {
    const pairs = collectDetailsPairs(html);
    expect(pairs).toHaveLength(4);
    expect(pairs[0]!.q).toContain("shipping");
    expect(pairs[0]!.a).toContain("five to seven business days");
    expect(pairs[1]!.a).toContain("sixty days");
    expect(pairs[2]!.a).toContain("four millimetres");
    expect(pairs[3]!.a).toContain("gentle cycle");
  });
});

describe("Build 65 WS2 — parity_content_provenance counterfactual", () => {
  const faqPool =
    "how long does shipping take orders arrive within five to seven business days worldwide " +
    "can i return them yes returns are free within sixty days of delivery " +
    "do they fit wide feet the wide model adds four millimetres across the forefoot " +
    "are they machine washable wash cold on a gentle cycle and air dry flat overnight";
  const pools: Record<string, string> = {
    "faq-sec": faqPool,
    "fbw-sec":
      "frequently bought together recovery slides wide insoles add to cart",
  };
  const sourceFaq = [
    { q: "How long does shipping take?", a: "Orders arrive within five to seven business days worldwide." },
    { q: "Can I return them?", a: "Yes, returns are free within sixty days of delivery." },
    { q: "Do they fit wide feet?", a: "The wide model adds four millimetres across the forefoot." },
    { q: "Are they machine washable?", a: "Wash cold on a gentle cycle and air dry flat overnight." },
  ];
  const healthySections = [
    {
      id: "faq-sec",
      texts: [
        "How long does shipping take?",
        "Orders arrive within five to seven business days worldwide.",
        "Can I return them?",
        "Yes, returns are free within sixty days of delivery.",
      ],
    },
    { id: "fbw-sec", texts: ["Recovery Slides", "Wide Insoles"] },
  ];

  test("healthy clone traces clean", () => {
    const r = evaluateContentProvenance(healthySections, pools, {
      clone: sourceFaq,
      source: sourceFaq,
    });
    expect(r.failed).toEqual([]);
    expect(r.checked).toBeGreaterThan(0);
  });

  test("sabotage 1 — answers shifted +1 FAIL", () => {
    const shifted = sourceFaq.map((p, i) => ({
      q: p.q,
      a: sourceFaq[(i + 1) % sourceFaq.length]!.a,
    }));
    const r = evaluateContentProvenance(healthySections, pools, {
      clone: shifted,
      source: sourceFaq,
    });
    expect(r.failed.length).toBeGreaterThan(0);
  });

  test("sabotage 2 — card 0 title copied to card 1 FAIL (multiplicity)", () => {
    const dup = [
      healthySections[0]!,
      { id: "fbw-sec", texts: ["Recovery Slides", "Recovery Slides"] },
    ];
    const r = evaluateContentProvenance(dup, pools, {
      clone: sourceFaq,
      source: sourceFaq,
    });
    expect(r.failed.length).toBeGreaterThan(0);
    expect(r.failed[0]!.section).toBe("fbw-sec");
  });

  test("sabotage 3 — injected placeholder sentence FAIL", () => {
    const injected = [
      {
        id: "faq-sec",
        texts: [
          ...healthySections[0]!.texts,
          "Talk about results of your customers and how your product improved their life.",
        ],
      },
      healthySections[1]!,
    ];
    const r = evaluateContentProvenance(injected, pools, {
      clone: sourceFaq,
      source: sourceFaq,
    });
    expect(r.failed.length).toBeGreaterThan(0);
  });
});

describe("Build 65 WS2 — compare-at suppression", () => {
  test("renders only when numerically greater", () => {
    expect(compareAtRenders("62.00", "62.00")).toBe(false);
    expect(compareAtRenders("62", "62.00")).toBe(false);
    expect(compareAtRenders("47.00", "58.00")).toBe(true);
    expect(compareAtRenders("47.00", "")).toBe(false);
    expect(compareAtRenders("47.00", "30.00")).toBe(false);
  });
  test("IR-level suppression", () => {
    expect(compareAtOrEmpty("47", "47")).toBe("");
    expect(compareAtOrEmpty("47", "58")).toBe("58");
    expect(compareAtOrEmpty("47", "")).toBe("");
  });
});

describe("Build 65 WS2 — footer + FAQ aria + empty-field law", () => {
  test("footer links render as spans, never dead anchors", () => {
    const form = blankForm();
    form.footerColumns = [
      { heading: "Help", links: ["Track My Order", "Shipping"] },
    ];
    const html = sectionHtml("footer", form, {}) ?? "";
    expect(html).toContain("Track My Order");
    expect(html).not.toContain('href="#"');
    expect(html).toContain("<span");
  });

  test("FAQ answers are labelled by their own question", () => {
    const form = blankForm();
    form.faqs = [
      { q: "First question here?", a: "First answer body.", icon: "", iconImage: "", iconWidth: 20 },
      { q: "Second question here?", a: "Second answer body.", icon: "", iconImage: "", iconWidth: 20 },
    ];
    const html = sectionHtml("faq", form, {}) ?? "";
    expect(html).toContain('id="csp-faq-q-0"');
    expect(html).toContain('aria-labelledby="csp-faq-q-0"');
    expect(html).toContain('id="csp-faq-q-1"');
    expect(html).toContain('aria-labelledby="csp-faq-q-1"');
  });

  test("stats band with an empty heading emits no heading node", () => {
    const form = blankForm();
    form.stats = [{ value: "92%", label: "feel relief" }];
    form.statsHeading = "";
    const html = sectionHtml("stats", form, {}) ?? "";
    expect(html).toContain("92%");
    expect(html).not.toContain("<h2");
  });
});
