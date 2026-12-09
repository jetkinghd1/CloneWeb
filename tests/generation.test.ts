// Generation fidelity tests: the draft the analyzer produces for
// the Stepprs snapshot (tests/fixtures/stepprs-draft.json, built by
// tests/build-fixture.ts from the real extractors + the verified
// inference-side values) is loaded into the form exactly like the
// app does, and the three generated outputs (preview HTML, Shopify
// template JSON, offline HTML) are asserted against the fidelity
// contract: section order = page order, page output in the page's
// own language only, the video autoplay contract, the gallery dots
// contract, the swatch contract, FAQ inside the buy column.

import { describe, expect, test } from "bun:test";
import {
  applyDraft,
  blankForm,
  moduleStyleFor,
  modulesFromDetected,
  type Draft,
} from "../client/src/clone-shared";
import {
  buildOfflineHtml,
  buildPreviewHtml,
  buildTemplate,
} from "../client/src/export";

const draftJson = await Bun.file(
  "tests/fixtures/stepprs-draft.json",
).json();
const draft = draftJson as unknown as Draft;
const form = applyDraft(blankForm(), draft, draftJson.sourceUrl ?? "https://stepprs.com/products/massage");
const modules = modulesFromDetected(draft.detectedSections);
const opts = { showImageFrames: true, showVideoFrame: true };
const preview = buildPreviewHtml(form, modules, opts);
const built = buildTemplate(form, modules, opts);
const offline = buildOfflineHtml(form, modules, opts);

const idx = (hay: string, needle: string) => hay.indexOf(needle);

describe("form loaded from the draft", () => {
  test("verbatim buy-box facts", () => {
    expect(form.productName).toBe("Massage Insoles");
    expect(form.price).toBe("22");
    expect(form.compareAtPrice).toBe("44");
    expect(form.ratingText).toBe("Excellent 4.8 | 88,552 Reviews");
    expect(form.priceBadge).toBe("BLACK FRIDAY");
  });

  test("6 swatches: 3 plain colours + 3 image colourways", () => {
    expect(form.colors.map((c) => c.name)).toEqual([
      "Orange",
      "Black",
      "Grey",
      "Freedom",
      "Spooky",
      "Santa",
    ]);
    expect(form.colors.map((c) => c.swatch)).toEqual([
      "color",
      "color",
      "color",
      "image",
      "image",
      "image",
    ]);
    expect(form.colors[0]?.hex).toBe("#F97316");
  });

  test("11 sizes, 6 FAQ questions, stats values", () => {
    expect(form.sizes.length).toBe(11);
    expect(form.faqs.map((f) => f.q)).toEqual([
      "Will Stepprs Fit my Shoes?",
      "Help my Foot Condition?",
      "How Long do Stepprs Last?",
      "Discount Different Sizes",
      "Shipping & Delivery",
      "Return & Refund Policy",
    ]);
    expect(form.stats.map((s) => s.value)).toEqual(["95%", "94%", "90%"]);
  });

  test("bundle tiers: 4 rows, per-pair prices derive to the page's own", () => {
    expect(form.bundleTiers.length).toBe(4);
    const perPair = form.bundleTiers.map((t) => {
      const base = Number(form.compareAtPrice);
      return (base * (1 - Number(t.discountPct) / 100)).toFixed(2);
    });
    expect(perPair).toEqual(["22.00", "17.60", "13.20", "11.00"]);
  });
});

describe("preview HTML — section order equals the page order", () => {
  const markers: [string, string][] = [
    ["marquee", "SAVE UP TO 75%"],
    ["promo banner", "1500x300-black-friday"],
    ["rating line", "Excellent 4.8 | 88,552 Reviews"],
    ["trust row (buy-column tail)", "Tracked &amp; Shipped Fast"],
    ["cross-sell", "Got Kids on Their Feet Too?"],
    ["FAQ (inside buy column)", "Frequently Asked Questions"],
    ["testimonials (inside buy column)", "plantar fasciitis"],
    ["urgency strip", "NOT SOLD ON AMAZON/EBAY"],
    ["intro", "Walk Pain-Free"],
    ["difference", "The Stepprs Difference"],
    ["features", "Improve Posture"],
    ["use cases", "Built for All Purposes"],
    ["UGC", "Look At How Others Are Loving Their Stepprs"],
    ["reviews by profession", "Dog Owner"],
    ["stats heading", "The Future Is Foot Pain-Free"],
    ["stats", "95%"],
    ["comparison", "What Makes Stepprs So Special?"],
    ["expert", "See Why Experts Recommend Us"],
    ["eBook", "eBook Offer"],
    ["eBook card", "with every purchase"],
    ["final CTA", "Help Your Feet Today!"],
    ["newsletter", "Subscribe to our emails"],
    ["footer column", "90-Day Guarantee &amp; Refunds"],
  ];
  test("every marker present, in order", () => {
    // Heading highlights wrap a phrase in a <span>; strip span tags
    // so the verbatim heading text is searchable (order preserved).
    const doc = preview.replace(/<span[^>]*>/g, "").replace(/<\/span>/g, "");
    let prev = -1;
    for (const [name, marker] of markers) {
      const at = idx(doc, marker);
      expect(at, `marker missing: ${name} (${marker})`).toBeGreaterThan(-1);
      expect(at, `marker out of order: ${name}`).toBeGreaterThan(prev);
      prev = at;
    }
  });

  test("header (brand) sits under the marquee, above the promo banner", () => {
    const marquee = idx(preview, "SAVE UP TO 75%");
    // The header strip's own markup (the brand also appears in the
    // document <title>, so anchor on the header row's style).
    const header = idx(
      preview,
      "border-bottom:1px solid #e6eaee;padding:10px 16px",
    );
    const promo = idx(preview, "1500x300-black-friday");
    expect(header).toBeGreaterThan(marquee);
    expect(header).toBeLessThan(promo);
  });

  test("FAQ appears exactly once — nested in the buy box, not a section", () => {
    expect(preview.split("Frequently Asked Questions").length - 1).toBe(1);
    // …and it precedes the countdown strip that follows the buy box.
    expect(idx(preview, "Frequently Asked Questions")).toBeLessThan(
      idx(preview, "NOT SOLD ON AMAZON/EBAY"),
    );
    // Nested means INSIDE the buy-box part: the buy-column tail
    // (trust row → cross-sell card → FAQ → testimonials) precedes
    // the sticky-bar part the module loop emits after the buy box —
    // standalone sections would land after it, in module order.
    // The description-bullet block exists NOWHERE (user ruling
    // 2026-11-26, assembly level): no marker, and none of the raw
    // bullets' text renders anywhere on the page.
    const faqAt = idx(preview, "Frequently Asked Questions");
    const trustAt = idx(preview, "Tracked &amp; Shipped Fast");
    const crossSellAt = idx(preview, "Got Kids on Their Feet Too?");
    const quoteAt = idx(preview, "plantar fasciitis");
    const stickyAt = idx(preview, "data-sticky-bar");
    expect(trustAt).toBeGreaterThan(-1);
    expect(trustAt).toBeLessThan(crossSellAt);
    expect(crossSellAt).toBeLessThan(faqAt);
    expect(quoteAt).toBeGreaterThan(faqAt);
    expect(quoteAt).toBeLessThan(stickyAt);
    expect(preview).not.toContain("data-description-block");
    expect(preview).not.toContain("Acupressure massage nodes");
    // The "View full details" expander is gone from the clone.
    expect(preview).not.toContain("View full details");
  });
});

describe("page-language purity", () => {
  // Vietnamese diacritics must never leak into the rendered PAGE
  // (tool UI language ≠ page language). The offline package's own
  // instruction text is a tool document and is exempt by design.
  const VI = /[àáâãèéêìíòóôõùúăđĩũơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;
  test("preview HTML has zero Vietnamese diacritics", () => {
    expect(VI.test(preview)).toBe(false);
  });
  test("template JSON has zero Vietnamese diacritics", () => {
    expect(VI.test(built.json)).toBe(false);
  });
});

describe("video contract — Step 2 sanitize: URL + poster only, app-default players", () => {
  // Pipeline spec Step 2 (~/workspace/phantichtrang/AGENTS.md)
  // SUPERSEDES the earlier "reproduce the source player's flags"
  // contract: the draft keeps ONLY each video's URL + poster —
  // autoplay, muted, loop, controls and every other source
  // attribute are stripped at extraction — and every player uses
  // the app's default configuration: poster + orange play button
  // at rest, playback with the native control bar starts on
  // click. No player <video> may autoplay or carry controls
  // before the viewer asks for it — the one exception is the
  // decorative intro's ambient construct below, which is not a
  // player at all.
  //
  // Decorative-media ruling (user, 2026-11-27, corrected the same
  // day): the SAMPLE's own intro media is decorative (muted+loop,
  // no controls on the source), so the fixture draft's intro is
  // assigned the POSTER STILL — and renders as the AMBIENT video
  // behind that poster: autoplay + muted + loop + playsinline
  // with NO player chrome (no play button, no controls, no
  // click-to-play wiring). An earlier same-day ruling rendered it
  // as a static still; the user corrected it — the video must run
  // by itself. The click-to-play contract below is therefore
  // pinned on a form whose intro IS a playable video file (the
  // same file, assigned as the intro media) — the construct every
  // genuinely-playable intro gets.
  const playableForm = {
    ...form,
    introImage: form.videoPlayers?.[0]?.src ?? "",
  };
  const playablePreview = buildPreviewHtml(playableForm, modules, opts);
  const playableBuilt = buildTemplate(playableForm, modules, opts);
  const playableOffline = buildOfflineHtml(playableForm, modules, opts);
  const videoTags = (doc: string) => doc.match(/<video\b[^>]*>/gi) ?? [];
  for (const [name, doc] of [
    ["preview HTML", preview],
    ["template JSON", built.json],
    ["offline HTML", offline],
  ] as const) {
    test(`${name}: no <video> shows controls unprompted; only the ambient intro autoplays`, () => {
      for (const tag of videoTags(doc)) {
        expect(tag.toLowerCase()).not.toContain("controls");
        // Autoplay is reserved for the decorative intro's ambient
        // construct (data-ambient-video) — nothing else may start
        // on its own.
        if (!tag.includes("data-ambient-video")) {
          expect(tag.toLowerCase()).not.toContain("autoplay");
        }
      }
    });
  }
  for (const [name, doc] of [
    ["preview HTML", playablePreview],
    ["template JSON", playableBuilt.json],
    ["offline HTML", playableOffline],
  ] as const) {
    test(`${name} (playable intro): click-to-play wiring creates a controlled video`, () => {
      expect(doc).toContain("data-video-play");
      expect(doc).toContain("__cspVideoPlay");
      expect(doc).toContain("v.controls=true");
    });
  }
  test("the intro player carries ONLY its source poster (Step 2: loop/muted flags are stripped)", () => {
    expect(playablePreview).toContain("data-click-video=");
    expect(playablePreview).not.toContain("data-video-loop");
    expect(playablePreview).not.toContain("data-video-muted");
    expect(playablePreview).toContain("preview_images/fa08e56c368a4a1f834c8ddb89314112");
  });
  test("the sample's decorative intro renders as an ambient autoplay video — no player chrome anywhere", () => {
    // The fixture draft's introImage IS the source poster (the
    // analyzer's decorative-media classification); every surface
    // renders the video file behind that poster as a silent
    // autoplay loop and wires NO click-to-play for it.
    for (const doc of [preview, built.json, offline]) {
      expect(doc).not.toContain("data-click-video=");
      expect(doc).toContain("preview_images/fa08e56c368a4a1f834c8ddb89314112");
      const ambient = videoTags(doc).filter((t) =>
        t.includes("data-ambient-video"),
      );
      expect(ambient.length).toBe(1);
      const tag = (ambient[0] ?? "").toLowerCase();
      expect(tag).toContain("autoplay");
      expect(tag).toContain("muted");
      expect(tag).toContain("loop");
      expect(tag).toContain("playsinline");
      expect(tag).not.toContain("controls");
      // The ambient element plays the intro's own video file and
      // carries its poster still.
      expect(ambient[0]).toContain(form.videoPlayers?.[0]?.src ?? " ");
      expect(ambient[0]).toContain(
        "preview_images/fa08e56c368a4a1f834c8ddb89314112",
      );
    }
  });
  test("UGC cards keep poster + play button and their own play script", () => {
    expect(preview).toContain("data-ugc-play=");
    expect(preview).toContain("preview_images/");
  });
});

describe("gallery contract — schema-driven Media Slider (2026-11-27 global cleanup supersedes the dots-only override)", () => {
  test("dots are round, absolutely positioned inside the frame", () => {
    expect(preview).toContain(".cspg-dots{position:absolute");
    expect(preview).toMatch(/\.cspg-dot\{[^}]*border-radius:50%/);
  });
  test("12 dots for the 12 gallery images at the dots default, NO nav arrows; the Icons setting renders real nav buttons", () => {
    // Đợt 2: the document carries both pagination chromes
    // (desktop + mobile; CSS shows one per container width) —
    // 12 dots per chrome, 24 in the markup.
    expect(preview.match(/data-gallery-dot=/g)?.length).toBe(24);
    // Clone default (2026-11-28): icons_style resolves to "none"
    // from GALLERY_CLONE_DEFAULTS — the user's standing gallery
    // standard, and Stepprs' own main-gallery arrows are hidden
    // at every breakpoint (desktop-hidden + mobile-hidden in the
    // source markup). No hardcoded override: the schema's Icons
    // setting still drives rendering — a stored value brings the
    // prev/next buttons back, carrying its style.
    expect(preview).not.toContain('class="cspg-nav prev"');
    expect(preview).toContain('data-icon-style="none"');
    const withArrows = buildPreviewHtml(
      { ...form, schemaValues: { ...form.schemaValues, gallery: { icons_style: "arrow" } } },
      modules,
      opts,
    );
    expect(withArrows).toContain('class="cspg-nav prev"');
    expect(withArrows).toContain('data-icon-style="arrow"');
  });
});

describe("swatch contract — 3 hex discs + 3 image discs", () => {
  const spanFor = (name: string) => {
    const m = preview.match(
      new RegExp(`<span title="${name}"[\\s\\S]*?</span>`),
    );
    return m?.[0] ?? "";
  };
  test("plain colours are solid hex spans without an image", () => {
    for (const name of ["Orange", "Black", "Grey"]) {
      const span = spanFor(name);
      expect(span, `swatch span missing: ${name}`).not.toBe("");
      expect(span).not.toContain("<img");
    }
    expect(spanFor("Orange")).toContain("background:#F97316");
  });
  test("pattern colourways carry their own photo inside the circle", () => {
    for (const name of ["Freedom", "Spooky", "Santa"]) {
      const span = spanFor(name);
      expect(span, `swatch span missing: ${name}`).not.toBe("");
      expect(span).toContain("<img");
      expect(span).toContain("border-radius:50%");
    }
    expect(spanFor("Santa")).toContain("christmas");
  });
});

describe("buy-box benefits — only the page's own short lines", () => {
  const LONG_BULLET = "Acupressure massage nodes stimulate circulation";
  test("the form keeps the 3 short benefits, description bullets split out", () => {
    expect(form.benefits.map((b) => b.text)).toEqual([
      "Instant Relief",
      "Clinically Tested",
      "Podiatrist Recommended",
    ]);
    expect(form.descriptionPoints?.length).toBe(5);
    expect(form.descriptionPoints?.[0]).toContain(LONG_BULLET);
  });

  test("preview: no long bullet between the price and COLOR", () => {
    const price = idx(preview, "$22");
    const color = idx(preview, "COLOR");
    const between = preview.slice(price, color);
    expect(between).toContain("Instant Relief");
    expect(between).not.toContain(LONG_BULLET);
  });

  test("preview: the bullets render NOWHERE — the block no longer exists", () => {
    // User ruling 2026-11-26 (assembly level): the raw bullets
    // stay in the form's data (asserted above) but no surface
    // renders them as a block — no marker, no bullet text.
    expect(preview).not.toContain("data-description-block");
    expect(preview).not.toContain(LONG_BULLET);
    expect(preview).not.toContain("View full details");
  });

  test("comparison heading is the page's own, features carries none", () => {
    expect(form.comparisonTitle).toBe("What Makes Stepprs So Special?");
    expect(preview).not.toContain("What Makes Massage Insoles So Special?");
  });
});

describe("buy-box extras", () => {
  test("payment-icons row ABSENT everywhere, sticky bar present", () => {
    // Payment icons are Shopify-native (the theme renders them
    // from the shop's enabled payment providers) — per the user's
    // instruction the clone must NOT model or render the row. This
    // assertion replaces the old "row present" pin.
    expect(form.paymentIcons).toBe(false);
    for (const doc of [preview, built.json, offline]) {
      expect(doc).not.toContain("data-payment-icons");
    }
    expect(preview).toContain("data-sticky-bar");
  });
  test("countdown slot is marked as an app block, urgency text verbatim", () => {
    expect(preview).toContain("data-countdown-slot");
    expect(preview).toContain("NOT SOLD ON AMAZON/EBAY");
  });
});

describe("comparison + removed Customer Reviews in the output", () => {
  test("all 7 criteria + Others header", () => {
    for (const label of [
      "Cushioning",
      "Breathable",
      "Instant Relief",
      "Arch Support",
      "Shock Absorption",
      "Bad-Odor Removal",
      "Costs $$$",
    ]) {
      expect(preview).toContain(label);
    }
    expect(preview).toContain("Others");
  });
  test("Customer Reviews section is gone from every output", () => {
    // A Shopify review app owns that section now: no summary, no
    // review cards, no section markup — in the preview HTML, the
    // template JSON and the offline package alike. (The rating
    // line in the buy box and the testimonial / profession
    // carousels are page content and stay.)
    for (const doc of [preview, built.json, offline]) {
      expect(doc).not.toContain("Customer Reviews");
      expect(doc).not.toContain("Based on 88552 reviews");
      expect(doc).not.toContain("data-review-summary");
      expect(doc).not.toContain("Mike Kowalski");
    }
    const parsed = JSON.parse(built.json) as { order: string[] };
    expect(parsed.order).not.toContain("clone_reviews_full");
    expect(form.reviewSummary).toBeNull();
    expect(form.fullReviews).toEqual([]);
  });
});

describe("template JSON", () => {
  test("parses, and its section order follows the module order", () => {
    const parsed = JSON.parse(built.json) as { order: string[] };
    const order = parsed.order;
    const at = (id: string) => order.indexOf(id);
    const chain = [
      "clone_trust_marquee",
      "clone_header",
      "clone_promo_banner",
      "clone_gallery",
      "main",
      "clone_sticky_bar",
      "clone_upsell",
      "clone_faq",
      "clone_testimonials",
      "clone_countdown",
      "clone_intro",
      "clone_difference",
      "clone_features",
      "clone_use_cases",
      "clone_ugc",
      "clone_reviews",
      "clone_stats",
      "clone_comparison",
      "clone_expert",
      "clone_ebook",
      "clone_guarantee",
      "clone_cta",
      "clone_footer",
    ];
    for (const id of chain) {
      expect(at(id), `section missing from template order: ${id}`).toBeGreaterThan(-1);
    }
    for (let i = 1; i < chain.length; i++) {
      expect(
        at(chain[i] ?? ""),
        `template order wrong at ${chain[i]}`,
      ).toBeGreaterThan(at(chain[i - 1] ?? ""));
    }
  });

  test("gallery + sticky bar sections are present", () => {
    expect(built.json).toContain("clone_gallery");
    expect(built.json).toContain("data-sticky-bar");
  });

  test("no sale-banner section: the sample has no such section", () => {
    // The page never announces a standalone bundle section with a
    // heading — the analyzer must not emit one for it.
    const parsed = JSON.parse(built.json) as { order: string[] };
    expect(parsed.order).not.toContain("clone_sale_banner");
  });

  test("bundle app slot still renders when the module is enabled", () => {
    // The BUNDLE APP SLOT capability is kept for pages that DO have
    // a standalone bundle section; it just isn't detected on this
    // page. Build a template with the module switched on to prove
    // the slot survives.
    const withSlot = buildTemplate(
      form,
      modules.map((m) =>
        m.id === "sale_banner" ? { ...m, enabled: true } : m,
      ),
      opts,
    );
    expect(withSlot.json).toContain("BUNDLE APP SLOT");
    expect(withSlot.json).toContain("data-bundle-app-slot");
  });
});

describe("offline HTML", () => {
  test("carries the rendered page + the template JSON", () => {
    expect(offline).toContain("1500x300-black-friday");
    expect(offline).toContain("clone_trust_marquee");
    expect(offline).toContain("NOT SOLD ON AMAZON/EBAY");
  });
});

// ---------------------------------------------------------------------------
// Fidelity checklist — the user's per-item corrections, encoded as
// permanent assertions so every test-loop run re-verifies them.
// Items whose essence is visual (heading wrapping, drag feel) are
// pinned here by their strongest deterministic proxy (the style
// values in the generated markup / the style model) and are ALSO on
// the audit probe's visual checklist for each build.
// ---------------------------------------------------------------------------

describe("fidelity: full module order (rail = canvas = export)", () => {
  test("the module list order equals the sample's top-to-bottom order", () => {
    // One array drives the editor rail, the canvas and the export:
    // the enabled subsequence of the module list must be exactly
    // the detected page order, end to end (not spot checks).
    expect(modules.filter((m) => m.enabled).map((m) => m.id)).toEqual([
      "trust_marquee",
      "promo_banner",
      "gallery",
      "product_details",
      "sticky_bar",
      "upsell",
      "faq",
      "testimonials",
      "countdown",
      "intro",
      "difference",
      "features",
      "use_cases",
      "ugc",
      "reviews",
      "stats",
      "comparison",
      "expert",
      "ebook",
      "guarantee",
      "cta",
      "footer",
    ]);
  });
});

describe("fidelity: section headings match the measured sample spec", () => {
  // Measured on the sample (Dawn, --font-heading-scale 1.0): every
  // section heading is h0 = 42.5px desktop / 32.5px mobile, weight
  // 700, line-height 1.3, near-black, left-aligned except where the
  // sample centres (final CTA). The clone's style model carries
  // 42/32 (rounded) + 700 + 1.3; the generated h2 markup must too.
  const h2StyleFor = (docIn: string, text: string): string => {
    // Highlight phrases are wrapped in <span>s inside the heading;
    // strip span tags so the verbatim heading text is searchable.
    const doc = docIn.replace(/<span[^>]*>/g, "").replace(/<\/span>/g, "");
    let at = doc.indexOf(`>${text}<`);
    if (at < 0) at = doc.indexOf(text);
    if (at < 0) return "";
    // Đợt 2: generated h2s open with their data-csp-block stamp.
    const open = doc.lastIndexOf("<h2 ", at);
    if (open < 0) return "";
    return doc.slice(open, doc.indexOf(">", open) + 1);
  };
  const H0_HEADINGS: [string, string][] = [
    ["difference", "The Stepprs Difference"],
    ["use_cases", "Built for All Purposes"],
    ["ugc", "Look At How Others Are Loving Their Stepprs"],
    ["comparison", "What Makes Stepprs So Special?"],
    ["expert", "See Why Experts Recommend Us"],
    ["ebook", "eBook Offer"],
    ["cta", "Help Your Feet Today!"],
  ];
  for (const [section, text] of H0_HEADINGS) {
    test(`${section}: model carries 42/32px, weight 700, line-height 1.3`, () => {
      const st = moduleStyleFor(form, section);
      expect(st.titlePxDesktop).toBe(42);
      expect(st.titlePxMobile).toBe(32);
      expect(st.titleWeight).toBe(700);
      expect(st.titleLineHeight).toBe(1.3);
    });
    test(`${section}: generated h2 carries the measured values`, () => {
      const style = h2StyleFor(preview, text);
      expect(style, `h2 missing for: ${text}`).not.toBe("");
      expect(style).toContain("font-size:42px");
      expect(style).toContain("font-weight:700");
      expect(style).toContain("line-height:1.3");
    });
  }
  test("alignment: left for section headings, centred only where the sample centres", () => {
    for (const id of ["difference", "use_cases", "ugc", "comparison", "expert", "ebook"]) {
      expect(moduleStyleFor(form, id).align, `${id} align`).toBe("left");
    }
    expect(moduleStyleFor(form, "cta").align).toBe("center");
    expect(moduleStyleFor(form, "testimonials").align).toBe("center");
  });
  test("no Customer Reviews heading anywhere (section removed)", () => {
    expect(h2StyleFor(preview, "Customer Reviews")).toBe("");
    expect(preview).not.toContain("Customer Reviews");
  });
});

describe("fidelity: UGC is a video carousel (poster cards, click-to-play)", () => {
  // The sample's measured construct: one large portrait card,
  // neighbours peeking, dark round edge arrows, dots directly
  // under the card, NO autoplay — each card is a poster with an
  // orange play button; the <video> is created only on click.
  const ugcAt = idx(preview, "data-ugc-slider");
  const reviewsAt = idx(preview, "data-reviews-carousel");
  const ugcRegion = preview.slice(ugcAt, reviewsAt);
  test("poster cards carry the resting videos and play buttons (Contract B rest state)", () => {
    expect(ugcAt).toBeGreaterThan(-1);
    // Attribute assignments only (the section's script also names
    // the attributes in selectors, without "=").
    expect(ugcRegion.match(/data-ugc-frame=/g)?.length).toBe(4);
    expect(ugcRegion.match(/data-ugc-play=/g)?.length).toBe(4);
    // Build 74 (Gemini UGC-controls ruling): the video
    // URL rides the resting <video src> itself — the
    // frame no longer carries data-video for a
    // click-created element.
    expect(ugcRegion.match(/<video[^>]*src="https:[^"]*\/videos\//g)?.length).toBe(4);
    expect(ugcRegion).toContain(
      "https://stepprs.com/cdn/shop/files/preview_images/",
    );
    // Nothing plays until clicked: the static markup
    // (before the section's script) rests paused — the
    // <video> is present with its poster, no autoplay,
    // and no native controls attribute (custom chrome).
    const markup = ugcRegion.split("<script")[0] ?? "";
    expect(markup).toContain("<video");
    expect(markup).not.toContain("autoplay");
    expect(markup).not.toContain(" controls");
    // Portrait ≈5:6 frames, per the latest direct measurement of
    // the source card (435×520px at ~514px; supersedes an earlier
    // ~2:3 estimate taken at ~411px).
    expect(preview).toContain("aspect-ratio:5/6");
  });
  test("edge arrows + dots under the card are part of the construct", () => {
    expect(ugcRegion).toContain("data-ugc-prev");
    expect(ugcRegion).toContain("data-ugc-next");
    expect(ugcRegion.match(/data-ugc-dot=/g)?.length).toBe(4);
  });
  test("template + offline outputs carry the same video carousel", () => {
    for (const doc of [built.json, offline]) {
      expect(doc).toContain("data-ugc-slider");
      expect(doc.match(/data-ugc-play=/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
      // The template JSON escapes quotes (\"), so the pattern
      // tolerates an optional backslash before the quote.
      // Build 74: the video URL rides the resting
      // <video src> (no more frame data-video).
      expect(doc.match(/<video[^>]*src=\\?"https:[^\\"]*\/videos\//g)?.length ?? 0).toBeGreaterThanOrEqual(4);
    }
  });
});

describe("fidelity: carousel arrows only where the sample has them", () => {
  test("use-case carousel: zero arrow markup, drag + dots wired", () => {
    for (const doc of [preview, built.json, offline]) {
      expect(doc).not.toContain("cspuc-arrow");
      expect(doc).not.toContain("data-uc-prev");
      expect(doc).not.toContain("data-uc-next");
      expect(doc).not.toContain("Previous case");
      expect(doc).not.toContain("Next case");
      expect(doc).toContain("data-uc-dot");
    }
    // Drag is wired in the generated script (pointerdown on the
    // carousel viewport), the same pattern as the gallery's.
    expect(preview).toMatch(/cspuc[\s\S]{0,4000}pointerdown/);
  });
  test("testimonial slider: no arrows; UGC + reviews carousels have theirs", () => {
    for (const doc of [preview, built.json, offline]) {
      expect(doc).not.toContain("data-tm-prev");
      expect(doc).not.toContain("data-tm-next");
      // The UGC video carousel's dark edge arrows (measured on the
      // source) and the reviews carousel's own arrows both exist.
      expect(doc).toContain("data-ugc-prev");
      expect(doc).toContain("data-ugc-next");
      expect(doc).toContain("data-reviews-prev");
      expect(doc).toContain("data-reviews-next");
    }
    // …and the UGC arrows live inside the UGC module, before the
    // reviews carousel that follows it.
    expect(idx(preview, "data-ugc-prev")).toBeGreaterThan(
      idx(preview, "data-ugc-slider"),
    );
    expect(idx(preview, "data-ugc-prev")).toBeLessThan(
      idx(preview, "data-reviews-carousel"),
    );
  });
});

describe("fidelity: profession-reviews carousel directly under UGC", () => {
  test("adjacency: reviews carousel is the next module after UGC, no heading between", () => {
    const ugcAt = idx(preview, "data-ugc-slider");
    const reviewsAt = idx(preview, "data-reviews-carousel");
    expect(ugcAt).toBeGreaterThan(-1);
    expect(reviewsAt).toBeGreaterThan(ugcAt);
    // Nothing headed may sit between the two modules.
    expect(preview.slice(ugcAt, reviewsAt)).not.toContain("<h2");
    // The stats section follows the reviews carousel.
    expect(idx(preview, "95%")).toBeGreaterThan(reviewsAt);
  });
  test("the mangled duplicate UGC heading is gone from every output", () => {
    for (const doc of [preview, built.json, offline]) {
      expect(doc).not.toContain("Look At How Others Are Loving Theirs<");
      expect(doc).not.toContain("Loving Theirs</h2>");
    }
  });
  test("card structure: photo, orange quote badge, stars, bold role, text, name", () => {
    const reviewsAt = idx(preview, "data-reviews-carousel");
    const region = preview.slice(reviewsAt, idx(preview, "95%"));
    expect(region.match(/data-review-card/g)?.length).toBe(5);
    expect(region.match(/data-quote-badge/g)?.length).toBe(5);
    expect(region).toContain("★★★★★");
    // Bold role + reviewer name, verbatim text (Shanice, Dog Owner).
    expect(region).toContain(">Dog Owner<");
    expect(region).toContain(">Shanice<");
    expect(region).toContain(
      "They've made a huge difference in my daily dog walks",
    );
    expect(region).toContain("cdn/shop/files/SALES_PAGE");
  });
  test("form data: the sample's 5 reviewers in order, all with photos", () => {
    expect(form.reviews.map((r) => [r.name, r.role])).toEqual([
      ["Gino", "Construction Worker"],
      ["Lynda", "Hospital Nurse"],
      ["Erik", "Hospitality Worker"],
      ["Ned", "Active Runner"],
      ["Shanice", "Dog Owner"],
    ]);
    for (const r of form.reviews) {
      expect(r.avatar).toContain("cdn/shop/files");
      expect(r.stars).toBe(5);
    }
  });
});
