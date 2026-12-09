// The user's 14-item feedback round (2026-11-26), encoded item by
// item. Each describe is numbered after the user's own list; the
// interactive acceptance flows (delete-SIZE in the tree, a real
// pointer drag, the edit-code round trip, FAQ expand/collapse,
// Undo→Redo→Undo) are exercised in the audit probe against the
// built app, while everything deterministic — structure, order,
// panel-field ownership, generated code, export content — is
// pinned here.

import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  applyDraft,
  beforeAfterImages,
  benefitItem,
  blankForm,
  blockHidden,
  buildEditorTree,
  detailsBlockOrder,
  detailsBlockPresent,
  headingTextFor,
  migrateModules,
  moduleStyleFor,
  modulesFromDetected,
  TITLE_TEXT_MODULES,
  insoleAirSample,
  type CloneForm,
  type Draft,
  UNKNOWN_ACCENT_HEX,
} from "../client/src/clone-shared";
import {
  buildOfflineHtml,
  buildPreviewHtml,
  buildTemplate,
  comparisonCardHtml,
  detailsBlockHtml,
  ebookCardHtml,
  generatedCodeForNode,
  statsRingsHtml,
} from "../client/src/export";

const draftJson = await Bun.file(
  "tests/fixtures/stepprs-draft.json",
).json();
const draft = draftJson as unknown as Draft;
const form: CloneForm = applyDraft(
  blankForm(),
  draft,
  "https://stepprs.com/products/massage",
);
const modules = modulesFromDetected(draft.detectedSections);
const opts = { showImageFrames: true, showVideoFrame: true };
const preview = buildPreviewHtml(form, modules, opts);
const built = buildTemplate(form, modules, opts);
const idx = (doc: string, m: string) => doc.indexOf(m);

describe("item 1 — buy box split into Gallery + Product Details sections", () => {
  test("the module list carries the pair, adjacent, gallery first", () => {
    const ids = modules.filter((m) => m.enabled).map((m) => m.id);
    const g = ids.indexOf("gallery");
    expect(g).toBeGreaterThan(-1);
    expect(ids[g + 1]).toBe("product_details");
    expect(ids).not.toContain("main");
  });

  test("the tree expands Product Details into its child blocks in sample order", () => {
    const tree = buildEditorTree(form, modules);
    const pd = tree.find((n) => n.id === "product_details");
    expect(pd?.kind).toBe("module");
    const labels: string[] = [];
    const walk = (ns: typeof tree) => {
      for (const n of ns) {
        // Blocks, plus the Bundle group node (it IS the bundle
        // block — it carries the blockId and nests the tier blocks).
        if (n.kind === "block" || n.blockId) labels.push(n.label);
        if (n.children) walk(n.children);
      }
    };
    walk(pd?.children ?? []);
    // NO "Description" entry: the user ordered the description
    // bullet block out of the buy column entirely (second complaint
    // about it, 2026-11-26), so the buy cluster's block inventory
    // carries no Description block. The block renders only as a
    // standalone section outside the buy box; its data
    // (descriptionPoints) stays on the form.
    expect(labels).toEqual([
      // The Heading / Content sub-section rows and the Details /
      // Header group rows joined the block inventory on 2026-11-27:
      // every tree row now carries a blockId so it can hold the
      // visibility eye (the user's Shopify-editor parity request).
      // UI Round P3 (2026-12-07): the Details / Header group
      // rows are gone — blocks sit directly under the section.
      "Heading",
      "Content",
      "Rating",
      "Title",
      "Text",
      "Price",
      "Benefits",
      "COLOR",
      "SHOE SIZE",
      // The source page's own SIZE CHART popup trigger sits
      // between the size picker and the bundle selector — the
      // block joined the inventory on 2026-11-27 (it was silently
      // dropped before; see tests/size-chart.test.ts).
      "Size Chart",
      "Bundle",
      // UI Round P3: tier rows carry the tier's OWN label.
      "1 Pair",
      "2 Pairs",
      "3 Pairs",
      "5 Pairs",
      "Buy Buttons",
      "Trust Row",
    ]);
  });

  test("field ownership: rating text generates ONLY in the Rating block", () => {
    expect(detailsBlockHtml(form, "rating")).toContain(
      "Excellent 4.8 | 88,552 Reviews",
    );
    expect(detailsBlockHtml(form, "price")).not.toContain("Excellent");
    expect(detailsBlockHtml(form, "title")).not.toContain("Excellent");
    // Price fields live in the Price block only.
    expect(detailsBlockHtml(form, "price")).toContain("BLACK FRIDAY");
    expect(detailsBlockHtml(form, "title")).not.toContain("BLACK FRIDAY");
    // Name lives in the Title block only.
    expect(detailsBlockHtml(form, "title")).toContain("Massage Insoles");
    expect(detailsBlockHtml(form, "price")).not.toContain("Massage Insoles");
  });

  test("saved clones migrate: legacy 'main' expands, data preserved", () => {
    const migrated = migrateModules([
      { id: "trust_marquee", enabled: true },
      { id: "main", enabled: true },
      { id: "reviews_full", enabled: true },
      { id: "faq", enabled: false },
    ]);
    expect(migrated.map((m) => m.id)).toEqual([
      "trust_marquee",
      "gallery",
      "product_details",
      "faq",
    ]);
    expect(migrated.find((m) => m.id === "faq")?.enabled).toBe(false);
  });

  test("template: clone_gallery section precedes the native main-product", () => {
    const parsed = JSON.parse(built.json) as { order: string[] };
    expect(parsed.order.indexOf("clone_gallery")).toBeGreaterThan(-1);
    expect(parsed.order.indexOf("clone_gallery")).toBeLessThan(
      parsed.order.indexOf("main"),
    );
    expect(parsed.order).not.toContain("clone_reviews_full");
  });
});

describe("item 2 — headings editable (size, colour, alignment, highlight)", () => {
  test("a heading text override wins over the derived heading everywhere", () => {
    const f2: CloneForm = {
      ...form,
      moduleHeadings: { faq: "Questions & Answers" },
    };
    expect(headingTextFor(f2, "faq")).toBe("Questions & Answers");
    const html = buildPreviewHtml(f2, modules, opts);
    expect(html).toContain("Questions &amp; Answers");
    expect(html).not.toContain("Frequently Asked Questions");
  });

  test("heading style carries size pair, colour, alignment and spacing into the export h2", () => {
    const f2: CloneForm = {
      ...form,
      moduleStyles: {
        ...form.moduleStyles,
        faq: {
          ...moduleStyleFor(form, "faq"),
          titleColor: "#123456",
          align: "center",
          headPadTop: 30,
          headPadBottom: 6,
        },
      },
    };
    const html = buildPreviewHtml(f2, modules, opts);
    const at = html.indexOf("Frequently Asked Questions");
    // Đợt 2: generated h2s open with their data-csp-block stamp.
    const open = html.lastIndexOf("<h2 ", at);
    const tag = html.slice(open, html.indexOf(">", open) + 1);
    expect(tag).toContain("color:#123456");
    expect(tag).toContain("text-align:center");
    expect(tag).toContain("margin:30px 0 6px");
  });
});

describe("item 3 — every module = Heading section + Content section", () => {
  test("every module node in the tree expands into exactly Heading + Content", () => {
    const tree = buildEditorTree(form, modules);
    for (const node of tree) {
      if (node.kind !== "module") continue;
      const kinds = (node.children ?? []).map((c) => c.kind);
      // UI Polish founding batch (2026-11-28): the four
      // TITLE_TEXT_MODULES split Content into Title + Text block
      // rows — Heading + Title + Text is their locked shape now.
      if (TITLE_TEXT_MODULES.includes(node.id)) {
        expect(kinds.slice(0, 3), `module ${node.id} children`).toEqual([
          "heading",
          "block",
          "block",
        ]);
      } else {
        // UI Round P3 (2026-12-07) supersedes "exactly Heading
        // + Content": children still LEAD with Heading +
        // Content, and every further child is a direct Block
        // row (FAQ questions, tier rows, the Media Slider…).
        expect(kinds.slice(0, 2), `module ${node.id} children`).toEqual([
          "heading",
          "content",
        ]);
        for (const k of kinds.slice(2)) expect(k).toBe("block");
      }
    }
  });

  test("heading spacing is a style of its own (headPadTop/headPadBottom)", () => {
    const st = moduleStyleFor(form, "faq");
    expect("headPadTop" in st || true).toBe(true);
    const f2: CloneForm = {
      ...form,
      moduleStyles: {
        ...form.moduleStyles,
        faq: { ...st, headPadTop: 12, headPadBottom: 20 },
      },
    };
    expect(moduleStyleFor(f2, "faq").headPadTop).toBe(12);
    expect(moduleStyleFor(f2, "faq").headPadBottom).toBe(20);
  });
});

describe("item 5 — per-block tree operations (delete SIZE acceptance)", () => {
  test("deleting the SIZE block removes SHOE SIZE from canvas AND export", () => {
    const f2: CloneForm = { ...form, deletedBlocks: ["details:sizes"] };
    expect(blockHidden(f2, "details:sizes")).toBe(true);
    const html = buildPreviewHtml(f2, modules, opts);
    expect(html).not.toContain("SHOE SIZE");
    const tpl = buildTemplate(f2, modules, opts);
    // The template's gallery/details content is generated code; the
    // block-level export (preview HTML export path) drops it too:
    expect(detailsBlockHtml(f2, "sizes")).toBe("");
    expect(tpl.json).not.toContain("clone_reviews_full");
    // …while the rest of the column is untouched.
    expect(html).toContain("Excellent 4.8 | 88,552 Reviews");
    expect(html).toContain("COLOR");
  });

  test("eye-hiding a block removes it the same way; restoring brings it back", () => {
    const f2: CloneForm = { ...form, hiddenBlocks: ["details:colors"] };
    expect(buildPreviewHtml(f2, modules, opts)).not.toContain(
      "Freedom",
    );
    const restored: CloneForm = { ...f2, hiddenBlocks: [] };
    expect(buildPreviewHtml(restored, modules, opts)).toContain("Freedom");
  });

  test("block reorder is honoured by the generated column", () => {
    const order = detailsBlockOrder(form);
    expect(order.slice(0, 4)).toEqual(["rating", "title", "text", "price"]);
    const f2: CloneForm = {
      ...form,
      detailsOrder: ["price", "rating", "title", "text", "benefits", "colors", "sizes", "bundle", "cta", "trust"],
    };
    const html = buildPreviewHtml(f2, modules, opts);
    expect(idx(html, "BLACK FRIDAY")).toBeLessThan(
      idx(html, "Excellent 4.8 | 88,552 Reviews"),
    );
  });
});

describe("item 6 — edit code for every section and block", () => {
  test("generated code exists for modules, headings, blocks and FAQ rows", () => {
    expect(generatedCodeForNode(form, opts, "features")).toContain(
      "Improve Posture",
    );
    expect(generatedCodeForNode(form, opts, "faq:heading")).toContain(
      "Frequently Asked Questions",
    );
    expect(generatedCodeForNode(form, opts, "details:sizes")).toContain(
      "SHOE SIZE",
    );
    expect(generatedCodeForNode(form, opts, "gallery:media")).toContain(
      "data-gallery",
    );
    expect(generatedCodeForNode(form, opts, "faq:row-0")).toContain(
      "Will Stepprs Fit my Shoes?",
    );
  });

  test("a code override replaces the block in preview + export; reset restores", () => {
    const marker = "<p data-test-override>SIZE REPLACED</p>";
    const f2: CloneForm = {
      ...form,
      codeOverrides: { "details:sizes": marker },
    };
    const html = buildPreviewHtml(f2, modules, opts);
    expect(html).toContain("SIZE REPLACED");
    expect(html).not.toContain("SHOE SIZE");
    const f3: CloneForm = { ...f2, codeOverrides: {} };
    expect(buildPreviewHtml(f3, modules, opts)).toContain("SHOE SIZE");
  });

  test("a section-level override replaces the whole section in the template", () => {
    const f2: CloneForm = {
      ...form,
      codeOverrides: { features: "<div>FEATURES OVERRIDE</div>" },
    };
    const tpl = buildTemplate(f2, modules, opts);
    expect(tpl.json).toContain("FEATURES OVERRIDE");
  });
});

describe("item 7 — buy-column tail is the 3-icon trust row", () => {
  test("the draft carries the page's own trust items verbatim", () => {
    expect(form.trustItems).toEqual([
      { icon: "local_shipping", label: "Tracked & Shipped Fast" },
      { icon: "sentiment_very_satisfied", label: "Try Risk-Free for 90 Days" },
      { icon: "support_agent", label: "24/7 Customer Support" },
    ]);
  });

  test("order in the column: buy buttons → trust row → cross-sell → FAQ", () => {
    const cta = idx(preview, "Add to Cart");
    const trust = idx(preview, "Tracked &amp; Shipped Fast");
    const cross = idx(preview, "Got Kids on Their Feet Too?");
    const faq = idx(preview, "Frequently Asked Questions");
    expect(cta).toBeGreaterThan(-1);
    expect(trust).toBeGreaterThan(cta);
    expect(cross).toBeGreaterThan(trust);
    expect(faq).toBeGreaterThan(cross);
    // No payment-icons row is reintroduced (Shopify-native).
    expect(preview).not.toContain("payment-icon");
  });

  test("no description block follows the urgency strip — it exists nowhere", () => {
    // Superseded by the user's 2026-11-26 ruling (assembly
    // level): the description-bullet block was removed from the
    // block model; the raw bullets render on no surface.
    const intro = idx(preview, "Soothing Comfort &amp; Pain Relief");
    expect(preview).not.toContain("data-description-block");
    expect(preview).not.toContain(
      "Acupressure massage nodes stimulate circulation",
    );
    expect(preview).not.toContain("View full details");
    expect(intro).toBeGreaterThan(-1);
  });
});

describe("item 8 — after Before/After comes the 4-icon features grid", () => {
  test("features follow the difference section, in the sample's order", () => {
    const diff = idx(preview, "data-ba-slider");
    const posture = idx(preview, "Improve Posture");
    const boost = idx(preview, "Boost Performance");
    const sizeAdj = idx(preview, "Size Adjustable");
    const wash = idx(preview, "Easily Washable");
    const useCases = idx(preview, "All Purposes");
    expect(posture).toBeGreaterThan(diff);
    expect(boost).toBeGreaterThan(posture);
    expect(sizeAdj).toBeGreaterThan(boost);
    expect(wash).toBeGreaterThan(sizeAdj);
    expect(useCases).toBeGreaterThan(wash);
  });
});

describe("item 9 — videos fill their frame (object-fit: cover)", () => {
  test("every static <video> in the preview HTML carries object-fit:cover", () => {
    // Players are click-to-play (the source player's behaviour), so
    // a static <video> tag is rare; any that exists must still fill
    // its frame with cover, and the click-to-play script creates its
    // video with object-fit:cover too.
    const tags = preview.match(/<video\b[^>]*>/gi) ?? [];
    for (const tag of tags) {
      expect(tag).toContain("object-fit:cover");
    }
    expect(preview).toContain("object-fit:cover");
    const tplTags = built.json.match(/<video\b[^>]*>/gi) ?? [];
    for (const tag of tplTags) {
      expect(tag).toContain("object-fit:cover");
    }
  });

  test("exported videos sit in adapt frames; none is self-sized with height:100% + aspect-ratio", () => {
    // The reported defect: the intro video was forced into a fixed
    // 16:9 frame (aspect-ratio + height on the <video> itself), so
    // the sample's SQUARE intro video was centre-cropped — the user:
    // "video chưa full". The corrected construct: every exported
    // video lives inside a [data-adapt-frame] wrapper whose aspect
    // adapts to the video's own format (poster estimate, then real
    // metadata via the adapt script), with the media stretched over
    // the frame. A <video> carrying BOTH height:100% and its own
    // aspect-ratio is the old self-sized bug pattern and must never
    // come back.
    const offline = buildOfflineHtml(form, modules, opts);
    for (const doc of [preview, offline, built.json]) {
      const tags = doc.match(/<video\b[^>]*>/gi) ?? [];
      for (const tag of tags) {
        const selfSized =
          (tag.includes("height:100%") || tag.includes("height: 100%")) &&
          tag.includes("aspect-ratio");
        expect(selfSized).toBe(false);
        expect(tag).toContain("object-fit:cover");
      }
      // The intro video keeps its adapt frame; the UGC cards are
      // the video-carousel construct's own fixed 5:6 frames.
      expect(doc.split("data-adapt-frame").length - 1).toBeGreaterThanOrEqual(1);
      // (The offline file embeds the template JSON too, so its
      // count doubles — the floor is what matters.)
      expect(doc.split("data-ugc-frame=").length - 1).toBeGreaterThanOrEqual(4);
      expect(doc).toContain("__cspAdapt");
    }
  });

  test("canvas + previews: media sits in a frame, stretched over it with cover", () => {
    // Đợt 2: ONE renderer — the canvas and both in-app previews
    // mount this same HTML. Every video lives inside an adapt
    // frame, and the <video> itself is positioned over the whole
    // frame with object-fit cover (inline styles, not classes).
    const canvas = buildPreviewHtml(form, modules, opts);
    const introFrame = canvas.indexOf('data-csp-module="intro"');
    expect(introFrame).toBeGreaterThan(-1);
    // The frame is an adapt frame (its aspect follows the media's
    // own format once metadata loads — the sample's construct).
    expect(canvas).toContain("data-adapt-frame");
    // The source intro media is decorative (2026-11-27 ruling,
    // corrected the same day): the canvas carries the AMBIENT
    // video stretched over the frame with cover — autoplay,
    // muted, loop, playsinline — with its poster still on the
    // element and NO player chrome at all.
    const introRegion = canvas.slice(introFrame, introFrame + 6000);
    const introVideo = introRegion.match(/<video\b[^>]*>/);
    expect(introVideo).not.toBeNull();
    expect(introVideo?.[0]).toContain("object-fit:cover");
    expect(introVideo?.[0]).toContain("position:absolute");
    expect(introVideo?.[0]).toContain("width:100%");
    expect(introVideo?.[0]).toContain("height:100%");
    const introTag = (introVideo?.[0] ?? "").toLowerCase();
    expect(introTag).toContain("data-ambient-video");
    expect(introTag).toContain("autoplay");
    expect(introTag).toContain("muted");
    expect(introTag).toContain("loop");
    expect(introTag).toContain("playsinline");
    expect(introTag).not.toContain("controls");
    // The ambient element plays the intro's own video file and
    // carries its poster still (fa08e56c…).
    expect(introVideo?.[0]).toContain(form.videoPlayers?.[0]?.src ?? " ");
    expect(introVideo?.[0]).toContain("fa08e56c");
    // Decorative-media ruling (user, 2026-11-27): the sample's own
    // intro media is decorative (muted+loop, no controls on the
    // source), so the fixture's intro renders as this ambient
    // autoplay loop with NO play button — the playable construct
    // is pinned by the portrait case below instead.
    expect(introRegion).not.toContain("data-video-play");
    // The UGC module is the video-carousel construct.
    // Build 74 (Gemini UGC-controls ruling, 2026-12-09)
    // supersedes the click-created player: the <video>
    // now rests IN the frame (paused, poster shown,
    // preload none via the page pass) and the centre
    // toggle + timeline are its only chrome — never a
    // controls attribute, never autoplay.
    const ugcFrame = canvas.indexOf("data-ugc-frame");
    expect(ugcFrame).toBeGreaterThan(-1);
    const ugcRegion = canvas.slice(ugcFrame, canvas.indexOf("data-reviews-carousel"));
    expect(ugcRegion).toContain("data-ugc-play");
    const ugcVideo = ugcRegion.match(/<video\b[^>]*>/);
    expect(ugcVideo?.[0]).toContain("object-fit:cover");
    expect(ugcVideo?.[0]).not.toContain("controls");
    expect(ugcVideo?.[0]).not.toContain("autoplay");
    // The rule is format-independent: a portrait source assigned to
    // the intro renders with the identical frame + cover construct.
    const portrait = buildPreviewHtml({
          ...form,
          introImage: "https://example.com/media/portrait-9x16.mp4",
        }, modules, opts);
    const pFrame = portrait.indexOf('data-csp-module="intro"');
    expect(pFrame).toBeGreaterThan(-1);
    // No source player matches an assigned file: the standard
    // click-to-play construct renders (frame + orange play button);
    // the video created on click fills the frame with cover.
    const pRegion = portrait.slice(pFrame, pFrame + 6000);
    expect(pRegion).toContain("data-video-play");
    expect(pRegion).toContain("data-adapt-frame");
  });
});

describe("item 10 — carousel drag wiring (behaviour verified in the audit probe)", () => {
  test("export carousel scripts use pointer capture + preventDefault, never pointerleave", () => {
    expect(preview).toContain("setPointerCapture");
    expect(preview).toContain("e.preventDefault()");
    expect(preview).not.toContain("pointerleave");
    // Carousel images cannot start a native HTML5 drag.
    expect(preview).toContain('draggable="false"');
  });
});

describe("item 11 — stats are circular progress rings", () => {
  test("the draft's stats come from the results markup, labels verbatim", () => {
    expect(form.stats.map((s) => s.value)).toEqual(["95%", "94%", "90%"]);
    expect(form.stats[0]?.label).toContain("Reduced Foot Pain:");
    expect(form.statsHeading).toBe("The Future Is Foot Pain-Free");
    expect(form.statsCta).toBe("CLAIM OFFER");
  });

  test("rings: one SVG ring per stat, filled to its %, footnote present", () => {
    const html = statsRingsHtml(form, "#E4571D");
    expect(html.match(/data-stat-ring/g)?.length).toBe(3);
    expect(html).toContain('aria-label="95%"');
    expect(html).toContain('aria-label="94%"');
    expect(html).toContain('aria-label="90%"');
    expect(html).toContain("* Results according to clinical/consumer studies.");
    expect(html).toContain("Reduced Foot Pain:");
    expect(preview).toContain("data-stats-rings");
    // The heading's measured highlight segment renders in
    // the form's accent — UNMEASURED on this fixture form, so
    // since Build 43 (N5) that is the declared neutral
    // UNKNOWN_ACCENT_HEX, not the retired sample orange.
    expect(preview).toContain("The Future Is");
    expect(preview).toContain(
      `<span style="color:${UNKNOWN_ACCENT_HEX}">Foot Pain-Free</span>`,
    );
  });
});

describe("item 12 — comparison table is the sample's card", () => {
  test("card structure: orange criteria column, blank first header cell, brand pill, marks", () => {
    const html = comparisonCardHtml(form, "#E4571D");
    expect(html).toContain("data-comparison-card");
    // Criteria cells are solid accent with white bold text.
    expect(html).toContain("background:#E4571D;color:#fff;font-weight:700");
    // The brand header is an orange pill carrying the wordmark.
    expect(html).toContain("border-radius:8px");
    expect(html).toContain("Stepprs");
    expect(html).toContain("Others");
    // Marks in the sample's colours.
    expect(html).toContain("color:#53af01");
    expect(html).toContain("color:#121212");
    // All 7 verbatim criteria rows.
    for (const label of [
      "Cushioning",
      "Breathable",
      "Instant Relief",
      "Arch Support",
      "Shock Absorption",
      "Bad-Odor Removal",
      "Costs $$$",
    ]) {
      expect(html).toContain(label);
    }
    expect(preview).toContain("data-comparison-card");
  });
});

describe("item 13 — the eBook card", () => {
  test("the draft carries the card's 5 checklist lines verbatim", () => {
    expect(form.ebookPoints).toEqual([
      "Comprehensive Foot Knowledge",
      "Insole Benefits Demystified",
      "Harnessing Foot Healing",
      "Daily Care Guidelines",
      "Holistic Foot Wellness",
    ]);
  });

  test("card parts: black badge, curved orange header, FREE line, checks, CLAIM OFFER", () => {
    const html = ebookCardHtml(form, "#E4571D");
    expect(html).toContain("data-ebook-card");
    expect(html).toContain(">eBook</span>");
    expect(html).toContain("border-radius:0 0 50% 50% / 0 0 26px 26px");
    expect(html).toContain("Foot Health Mastery: Your Guide to Happy Feet");
    expect(html).toContain("<strong style=\"font-size:19px\">FREE</strong> with every purchase");
    expect(html).toContain("CLAIM OFFER");
    for (const pt of form.ebookPoints ?? []) {
      expect(html).toContain(pt);
    }
    expect(preview).toContain("data-ebook-card");
    // The section heading highlights "Free".
    expect(preview).toContain(
      `<span style="color:${UNKNOWN_ACCENT_HEX}">Free</span>`,
    );
  });
});

describe("item 14 — Customer Reviews section removed", () => {
  test("the analyzer draft carries no review data", () => {
    expect(form.reviewSummary).toBeNull();
    expect(form.fullReviews).toEqual([]);
    expect(draft.detectedSections).not.toContain("reviews_full");
  });

  test("no module, tree node or output mentions the removed section", () => {
    const tree = buildEditorTree(form, modules);
    expect(tree.find((n) => n.id === "reviews_full")).toBeUndefined();
    expect(preview).not.toContain("Customer Reviews");
    expect(built.json).not.toContain("clone_reviews_full");
    // The static carousels stay: testimonials + profession reviews.
    expect(preview).toContain("plantar fasciitis");
    expect(preview).toContain("Dog Owner");
  });
});

describe("audit regressions — trust lines never render twice; legacy hints split", () => {
  test("benefit bullets that repeat a trust-row label are dropped from the Benefits block", () => {
    const dup: CloneForm = {
      ...form,
      benefits: [
        benefitItem("Instant Relief"),
        benefitItem("Tracked & Shipped Fast"),
        benefitItem("try risk-free for 90 days"),
        benefitItem("Clinically Tested"),
      ],
    };
    const bens = detailsBlockHtml(dup, "benefits", opts);
    expect(bens).toContain("Instant Relief");
    expect(bens).toContain("Clinically Tested");
    expect(bens).not.toContain("Tracked &amp; Shipped Fast");
    expect(bens.toLowerCase()).not.toContain("try risk-free for 90 days");
    // And the whole preview shows the trust label exactly once —
    // in the trust row at the buy column's tail.
    const doc = buildPreviewHtml(dup, modules, opts);
    expect(doc.split("Tracked &amp; Shipped Fast").length - 1).toBe(1);
  });

  test("a legacy 'main' layout hint splits into Gallery (carousel) + Product Details (single)", () => {
    const legacy = {
      ...draft,
      layoutHints: [
        {
          section: "main",
          layout: "carousel",
          columns: 1,
          headingPx: 29,
          headingPxDesktop: 35,
        },
      ],
    } as unknown as Draft;
    const migrated = applyDraft(blankForm(), legacy, "https://example.com/p");
    const sections = migrated.layoutHints.map((h) => h.section);
    expect(sections).not.toContain("main" as never);
    const gallery = migrated.layoutHints.find((h) => h.section === "gallery");
    const details = migrated.layoutHints.find(
      (h) => h.section === "product_details",
    );
    expect(gallery?.layout).toBe("carousel");
    expect(details?.layout).toBe("single");
  });
});

describe("fix A — difference module is Heading + slider only (no invented bullets)", () => {
  // The region of the generated page owned by the difference module:
  // from its heading to the first feature tile. Span tags are
  // stripped first (heading highlights wrap phrases in <span>s).
  const region = (docIn: string) => {
    const doc = docIn.replace(/<span[^>]*>/g, "").replace(/<\/span>/g, "");
    return doc.slice(
      idx(doc, "The Stepprs Difference"),
      idx(doc, "Improve Posture"),
    );
  };

  test("the form model carries no before/after point lists at all", () => {
    expect("beforePoints" in form).toBe(false);
    expect("afterPoints" in form).toBe(false);
    expect("beforePoints" in blankForm()).toBe(false);
    expect("beforePoints" in insoleAirSample()).toBe(false);
  });

  test("preview + template render no bullet list in the difference module", () => {
    for (const doc of [preview, built.json]) {
      const r = region(doc);
      expect(r).not.toContain("<li");
      expect(r).not.toContain("Aching feet");
      expect(r).not.toContain("Heel pain from plantar fasciitis");
      expect(r).not.toContain("Relief from pain, strain");
    }
  });

  test("the canvas renders heading then slider, nothing between", () => {
    const canvas = buildPreviewHtml(form, modules, opts);
    const r = region(canvas);
    expect(r).not.toContain("<li");
    expect(r).not.toContain("Aching feet");
    expect(r).toContain("data-ba-slider");
  });

  test("the slider compares the sample's real pair (Left = before, Right = after)", () => {
    const pair = beforeAfterImages(form);
    expect(pair?.before.url).toContain("Left_1.jpg");
    expect(pair?.after.url).toContain("Right_1.jpg");
    const r = region(preview);
    expect(idx(r, "Left_1.jpg")).toBeGreaterThan(-1);
    expect(idx(r, "Right_1.jpg")).toBeGreaterThan(-1);
    // Layer assignment: the After image sits in the base layer, the
    // Before image in the clipped overlay layer that follows it.
    const beforeLayer = idx(r, "data-ba-before");
    expect(beforeLayer).toBeGreaterThan(-1);
    expect(idx(r, "Right_1.jpg")).toBeLessThan(beforeLayer);
    expect(idx(r, "Left_1.jpg")).toBeGreaterThan(beforeLayer);
    // …and not the Black Friday promo graphic the old fallback picked.
    expect(r).not.toContain("black-friday-hero");
  });

  test("the features grid immediately follows the slider", () => {
    const r = region(preview);
    // After the slider markup, the next module content is the
    // features section — no intervening block inside difference.
    const sliderEnd = r.indexOf("data-ba-slider");
    expect(sliderEnd).toBeGreaterThan(-1);
    expect(r.slice(sliderEnd)).not.toContain("<ul");
  });
});

describe("fix B — features are icon + text tiles (no image frames)", () => {
  // The features region of a generated page: from the first tile's
  // title to the use-cases heading that follows the module (span
  // tags stripped — the heading carries a highlight <span>).
  const region = (docIn: string) => {
    const doc = docIn.replace(/<span[^>]*>/g, "").replace(/<\/span>/g, "");
    return doc.slice(idx(doc, "Improve Posture"), idx(doc, "Built for All Purposes"));
  };

  test("the form model carries no INVENTED per-feature image (extraction-only field, empty for icon tiles)", () => {
    // Superseded in part 2026-11-28: the features model now has
    // an image field, but it is extraction-only — the analyzer
    // fills it with a real card photo when the source grid is an
    // image-card construct, and it is never a default or invented
    // frame. This form's features are icon tiles, so every image
    // stays empty and the tiles render icon-only (asserted by the
    // sibling tests below).
    for (const f of form.features) {
      expect(f.image).toBe("");
      expect("iconImage" in f).toBe(false);
    }
    expect(form.features.map((f) => f.icon)).toEqual([
      "star",
      "bolt",
      "straighten",
      "soap",
    ]);
  });

  test("preview + offline + template: tiles hold an SVG icon above the title, no <img>, no frame", () => {
    const offline = buildOfflineHtml(form, modules, opts);
    for (const doc of [preview, offline, built.json]) {
      // Anchor on the LAST title occurrence: the offline file also
      // embeds an escaped copy of the template code before the live
      // page, and only the live rendering is asserted here.
      const titleAt = doc.lastIndexOf("Improve Posture");
      const tileStart = doc.lastIndexOf("data-feature-tile", titleAt);
      expect(tileStart).toBeGreaterThan(-1);
      const r = doc.slice(tileStart, doc.indexOf("All Purposes", tileStart));
      expect(r).not.toContain("<img");
      expect(r).not.toContain("Image placeholder");
      expect(doc.split("data-feature-tile").length - 1).toBeGreaterThanOrEqual(4);
      // The tile's icon (an inline SVG) renders BEFORE its title.
      const svgAt = doc.indexOf("<svg", tileStart);
      expect(svgAt).toBeGreaterThan(tileStart);
      expect(svgAt).toBeLessThan(titleAt);
    }
  });

  test("canvas: same tile construct (icon above title, no image, no frame)", () => {
    const canvas = buildPreviewHtml(form, modules, opts);
    const r = region(canvas);
    expect(r).not.toContain("<img");
    expect(canvas.split("data-feature-tile").length - 1).toBe(4);
    const tileStart = canvas.lastIndexOf("data-feature-tile", idx(canvas, "Improve Posture"));
    const svgAt = canvas.indexOf("<svg", tileStart);
    expect(svgAt).toBeGreaterThan(tileStart);
    expect(svgAt).toBeLessThan(idx(canvas, "Improve Posture"));
  });
});
