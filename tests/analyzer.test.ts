// Analyzer fidelity tests: the deterministic extraction layer run
// against a saved snapshot of the live page
// (tests/fixtures/stepprs-massage.html + .json, fetched 2026-11-25
// from https://stepprs.com/products/massage). These pin the parts of
// the clone contract that must NEVER drift: section inventory,
// verbatim labels, gallery/page media separation, swatches, sizes,
// bundle facts, the 7-row comparison table, the review summary.
// Inference-filled copy (benefits, FAQ answers, stat labels…) is not
// asserted here — it is pinned via the draft fixture in
// generation.test.ts instead.

import { describe, expect, test } from "bun:test";
import {
  assembleDetectedSections,
  draftUseCaseImageKeys,
  draftUseCasesMissingImages,
  extractBeforeAfterPair,
  extractComparisonTable,
  extractEbookPoints,
  extractFooter,
  extractHsaNote,
  dominantHeadingPair,
  extractHeadingScales,
  extractMarqueeItems,
  extractMarqueeStrips,
  extractSourceConstructs,
  extractMediaFromHtml,
  extractProfessionReviews,
  extractPromoBanner,
  extractSectionMedia,
  extractStats,
  extractStatsMeta,
  extractStickyBar,
  extractTrustItems,
  extractUgc,
  extractUpsell,
  extractBuyBoxBenefits,
  extractDescriptionPoints,
  extractUrgency,
  hasStandaloneSaleBanner,
  mergeDetMedia,
  normalizeDetectedSections,
  parseShopifyJson,
  parseShopifyProductJson,
  splitDescriptionBenefits,
  testimonialsSitInMainTail,
} from "../server/src/actions";

const URL = "https://stepprs.com/products/massage";
const html = await Bun.file("tests/fixtures/stepprs-massage.html").text();
const shopifyRaw = await Bun.file(
  "tests/fixtures/stepprs-massage.json",
).text();
const facts = parseShopifyJson(shopifyRaw);

describe("Shopify product facts", () => {
  test("title, vendor, prices in major units", () => {
    expect(facts).not.toBeNull();
    expect(facts?.title).toBe("Massage Insoles");
    expect(facts?.vendor).toBe("Stepprs");
    expect(facts?.priceMajor).toBe("22");
    expect(facts?.compareMajor).toBe("44");
  });

  test("buy-box labels verbatim from the product JSON option names", () => {
    expect(facts?.colorOptionName).toBe("COLOR");
    expect(facts?.sizeOptionName).toBe("SHOE SIZE");
  });

  test("6 colours in page order, 11 sizes", () => {
    expect(facts?.colorValues).toEqual([
      "Orange",
      "Black",
      "Grey",
      "Freedom",
      "Spooky",
      "Santa",
    ]);
    expect(facts?.sizeValues.length).toBe(11);
    expect(facts?.sizeValues[0]).toContain("M 5 / W 6");
  });

  test("12 gallery images in the product JSON", () => {
    expect(facts?.imageUrls.length).toBe(12);
  });
});

describe("media separation (gallery vs page)", () => {
  const merged = mergeDetMedia(facts, extractMediaFromHtml(html, URL));

  test("12 gallery images, in the product JSON's own order", () => {
    const gallery = merged.filter((im) => im.origin === "gallery");
    expect(gallery.length).toBe(12);
    const fileOf = (u: string) =>
      (u.split("?")[0] ?? u).split("/").pop()?.toLowerCase();
    expect(gallery.map((im) => fileOf(im.url))).toEqual(
      (facts?.imageUrls ?? []).map((u) => fileOf(u)),
    );
  });

  test("page graphics are separated, never in the gallery", () => {
    const page = merged.filter((im) => im.origin === "page");
    expect(page.length).toBeGreaterThanOrEqual(8);
    expect(merged.length).toBeLessThanOrEqual(30);
  });

  test("5 videos, all direct files", () => {
    const media = extractMediaFromHtml(html, URL);
    expect(media.videos.length).toBe(5);
    expect(media.videos.every((v) => v.kind === "file")).toBe(true);
  });
});

describe("comparison table", () => {
  const cmp = extractComparisonTable(html);

  test("7 rows, rival column is 'Others'", () => {
    expect(cmp).not.toBeNull();
    expect(cmp?.rows.length).toBe(7);
    expect(cmp?.rival).toBe("Others");
  });

  test("criteria verbatim, Costs $$$ inverted", () => {
    expect(cmp?.rows.map((r) => r.label)).toEqual([
      "Cushioning",
      "Breathable",
      "Instant Relief",
      "Arch Support",
      "Shock Absorption",
      "Bad-Odor Removal",
      "Costs $$$",
    ]);
    for (const r of cmp?.rows.slice(0, 6) ?? []) {
      expect(r.ours).toBe(true);
      expect(r.theirs).toBe(false);
    }
    const costs = cmp?.rows[6];
    expect(costs?.ours).toBe(false);
    expect(costs?.theirs).toBe(true);
  });
});

describe("page regions beyond the original 15 modules", () => {
  test("announcement marquee: the page's 5 messages verbatim", () => {
    expect(extractMarqueeItems(html)).toEqual([
      "🔥 SAVE UP TO 75%",
      "💸 EARLY BLACK FRIDAY SALE",
      "💥 OUR BIGGEST SALE EVER",
      "⌛ OFFER ENDS SOON",
      "🎁 FREE E-BOOK",
    ]);
  });

  // Archetype wave 1 (2026-11-30): the v1 extractor saw only the
  // first strip; the page carries FIVE ticker strips and each has
  // its own phrases — the black guarantee strip and the orange
  // benefit strip were invisible to v1 (mid-page, past <main>).
  test("marquee strips v2: every strip on the page, each with its own items", () => {
    const strips = extractMarqueeStrips(html);
    expect(strips.length).toBe(5);
    expect(strips[0]!.items).toEqual([
      "🔥 SAVE UP TO 75%",
      "💸 EARLY BLACK FRIDAY SALE",
      "💥 OUR BIGGEST SALE EVER",
      "⌛ OFFER ENDS SOON",
      "🎁 FREE E-BOOK",
    ]);
    expect(strips[1]!.items).toEqual([
      "🌍 Tracked & Shipped Fast",
      "😊 1,000,000+ Happy Customers",
      "🛡️ 90-Day Money Back Guarantee",
    ]);
    expect(strips[2]!.items).toEqual([
      "🧡 Relief from pain, strain & discomfort",
      "🧡 Arch support & massage points",
      "🧡 Temperature regulation & ventilation",
      "🧡 Boost in self-confidence",
      "🧡 Removes bad odor",
    ]);
    expect(strips[3]!.items).toEqual([
      "🔥 SAVE UP TO 75%",
      "💸 EARLY BLACK FRIDAY SALE",
      "⌛ OFFER ENDS SOON",
      "💥 OUR BIGGEST SALE EVER",
      "🎁 FREE E-BOOK",
    ]);
    expect(strips[4]!.items).toEqual(strips[3]!.items);
    for (let i = 1; i < strips.length; i++) {
      expect(strips[i]!.offset).toBeGreaterThan(strips[i - 1]!.offset);
    }
  });

  test("marquee strips v2: a single static announcement line is not a strip", () => {
    const doc = `<div class="announcement-bar"><p class="announcement-bar__message">Free shipping today</p></div>`;
    expect(extractMarqueeStrips(doc)).toEqual([]);
  });

  // Source-construct evidence (Archetype wave 1): the analysis
  // records the source's own declared construct for the disputed
  // modules, so fidelity questions settle from stored data. On
  // this page the eBook media is a Dawn image-with-text --adapt
  // frame (natural aspect — NOT the clone's old 5:8 crop frame)
  // and the before/after pair rides a comparison-slider
  // overlay/underlay construct.
  test("source constructs: fetch facts + declared evidence for ebook/BA/marquee", () => {
    const ev = extractSourceConstructs(html, {
      ebookImage:
        "https://stepprs.com/cdn/shop/files/Stepprs_eBook_-_Foot_Health_Mastery_Your_Guide_to_Happy_Feet.jpg",
      beforeImage: "https://stepprs.com/cdn/shop/files/Left_1.jpg",
      afterImage: "https://stepprs.com/cdn/shop/files/Right_1.jpg",
    });
    expect(ev.htmlLength).toBe(html.length);
    expect(ev.tickerItemHits).toBe(196);
    const ebook = ev.constructs.find((c) => c.kind === "ebook_cover");
    expect(ebook?.parentTag).toContain("image-with-text__media--adapt");
    const ba = ev.constructs.filter((c) => c.kind === "before_after");
    expect(ba.length).toBe(2);
    expect(ba[0]?.parentTag).toContain("comparison-slider__overlay");
    expect(ba[1]?.parentTag).toContain("comparison-slider__underlay");
    const strips = ev.constructs.filter((c) => c.kind === "marquee_strip");
    expect(strips.map((s) => s.items)).toEqual([5, 3, 5, 5, 5]);
  });

  // Declared split: the ebook section's own <style data-shopify>
  // block keys its media/text widths by section id — the evidence
  // records them, so the proportion dispute settles from stored
  // data (this is the declaration that corrected the clone's
  // 40%-of-955 construct to 35%/65% of page-width).
  test("source constructs: ebook records the section's declared media/text widths", () => {
    const ev = extractSourceConstructs(html, {
      ebookImage:
        "https://stepprs.com/cdn/shop/files/Stepprs_eBook_-_Foot_Health_Mastery_Your_Guide_to_Happy_Feet.jpg",
    });
    const ebook = ev.constructs.find((c) => c.kind === "ebook_cover");
    expect(ebook?.css).toContain("media-item-width:35%");
    expect(ebook?.css).toContain("text-item-width:65%");
  });

  // Mirrored drafts (the production shape): the draft's media
  // fields are "./blobs/<base64url(key)>" tokens whose key keeps
  // the source filename TRUNCATED + re-extensioned (.webp). The
  // locator must still find the source <img> — on draft 97 every
  // production analysis silently lost its ebook_cover construct
  // because the exact stored filename never appears in the page.
  test("source constructs: mirrored blob-token ebook image still locates the <img>", () => {
    const key = "analysis-media/v7jpaw/Stepprs_eBook_-_Foot_Health_Mastery_Your.webp";
    const token = `./blobs/${Buffer.from(key, "utf8").toString("base64url")}`;
    const ev = extractSourceConstructs(html, { ebookImage: token });
    const ebook = ev.constructs.find((c) => c.kind === "ebook_cover");
    expect(ebook?.parentTag).toContain("image-with-text__media--adapt");
    expect(ebook?.css).toContain("media-item-width:35%");
  });

  // Background-image constructs: when a theme paints the cover as
  // a CSS background (no <img> for the file anywhere), the evidence
  // records the background construct with its URL + declared size —
  // the img-vs-background question settles from the stored data.
  test("source constructs: background-image cover is recorded when no <img> exists", () => {
    const doc = `<section class="ebook"><div class="cover" style="background-image: url('https://cdn.example.com/files/cover-bg.jpg'); background-size: cover; aspect-ratio: 5/8"></div><h2>Free eBook</h2></section>`;
    const ev = extractSourceConstructs(doc, {
      ebookImage: "https://shop.example.com/cdn/shop/files/cover-bg.jpg",
    });
    const bg = ev.constructs.find((c) => c.kind === "ebook_cover" && c.backgroundImage);
    expect(bg?.backgroundImage).toBe("https://cdn.example.com/files/cover-bg.jpg");
    expect(bg?.css).toContain("background-size:cover");
    // And no img construct is fabricated for a file with no <img>.
    expect(
      ev.constructs.some((c) => c.kind === "ebook_cover" && !c.backgroundImage),
    ).toBe(false);
  });

  test("promo banner: the giveaway creative above the buy box", () => {
    const promo = extractPromoBanner(html, URL);
    expect(promo).not.toBeNull();
    expect(promo?.url).toContain("1500x300-black-friday");
  });

  test("cross-sell card inside the buy box", () => {
    const up = extractUpsell(html, URL);
    expect(up?.title).toBe("Got Kids on Their Feet Too?");
    expect(up?.text).toContain("Mix adult and kids pairs");
    expect(up?.cta).toBe("Shop Kids →");
    expect(up?.image).toContain("Stepprs-Kids");
  });

  test("urgency strip + countdown app block + sticky bar", () => {
    const urg = extractUrgency(html);
    expect(urg.text).toBe("NOT SOLD ON AMAZON/EBAY");
    expect(urg.hasCountdown).toBe(true);
    expect(extractStickyBar(html)).toBe(true);
    // Payment icons are Shopify-native (the theme renders them from
    // the shop's enabled providers): per the user's instruction the
    // analyzer deliberately does NOT extract them — there is no
    // extractor anymore, and the generation tests assert the row's
    // ABSENCE from every output.
    // The current page carries no HSA/FSA note (the spec's earlier
    // measurement no longer matches the live HTML — recorded as
    // drift in DATA-PLAN.md).
    expect(extractHsaNote(html)).toBe("");
  });

  test("UGC gallery: heading verbatim + the section's own media faces", () => {
    const ugc = extractUgc(html, URL);
    expect(ugc?.heading).toBe(
      "Look At How Others Are Loving Their Stepprs",
    );
    expect((ugc?.images.length ?? 0)).toBeGreaterThanOrEqual(4);
  });

  test("UGC items are VIDEOS: every slide carries its source video file", () => {
    // The sample's UGC section is a video slider — the extractor
    // must keep the video file itself (the poster alone would make
    // the clone render <img> substitutes, which the user rejected).
    const ugc = extractUgc(html, URL);
    expect(ugc).not.toBeNull();
    for (const im of ugc?.images ?? []) {
      expect(im.video, "UGC slide without a video file").toBeTruthy();
      expect(im.video).toContain("/videos/");
      // A direct mp4, not the HLS playlist: Shopify lists the
      // .m3u8 source first, but a plain <video> can't play it
      // outside Safari.
      expect(im.video).toContain(".mp4");
      expect(im.url).toContain("preview_images");
    }
  });

  test("buy-column trust row: the page's 3 icon-with-text items verbatim", () => {
    expect(extractTrustItems(html)).toEqual([
      { icon: "local_shipping", label: "Tracked & Shipped Fast" },
      { icon: "sentiment_very_satisfied", label: "Try Risk-Free for 90 Days" },
      { icon: "support_agent", label: "24/7 Customer Support" },
    ]);
  });

  test("eBook card checklist: the pricing plan's 5 benefit lines verbatim", () => {
    expect(extractEbookPoints(html)).toEqual([
      "Comprehensive Foot Knowledge",
      "Insole Benefits Demystified",
      "Harnessing Foot Healing",
      "Daily Care Guidelines",
      "Holistic Foot Wellness",
    ]);
  });

  test("stats rows: percentages + verbatim labels from the results markup", () => {
    const stats = extractStats(html);
    expect(stats.map((s) => s.value)).toEqual(["95%", "94%", "90%"]);
    expect(stats[0]?.label).toContain("Reduced Foot Pain:");
    expect(stats[1]?.label).toContain("Improved Comfort:");
    expect(stats[2]?.label).toContain("Reduce Injury Risk:");
  });

  test("stats section meta: heading + closing button verbatim", () => {
    const meta = extractStatsMeta(html);
    expect(meta.heading).toBe("The Future Is Foot Pain-Free");
    expect(meta.cta).toBe("CLAIM OFFER");
  });

  test("footer: newsletter heading + link columns verbatim", () => {
    const footer = extractFooter(html);
    expect(footer.newsletter).toBe("Subscribe to our emails");
    expect(footer.columns[0]).toEqual({
      heading: "Products",
      links: ["Insoles", "Kids Insoles", "Bundles", "Gift Cards"],
    });
    expect(footer.columns[1]?.heading).toBe("Help & Info");
    expect(footer.columns[1]?.links).toEqual([
      "FAQ",
      "Track Order",
      "Shipping Policy",
      "90-Day Guarantee & Refunds",
      "Contact Us",
    ]);
  });

  test("section order assembly splices regions at their page positions", () => {
    const found = new Set([
      "promo_banner",
      "upsell",
      "countdown",
      "sticky_bar",
      "ugc",
      "footer",
    ]);
    const order = assembleDetectedSections(
      [
        "main",
        "faq",
        "intro",
        "difference",
        "features",
        "use_cases",
        "reviews",
        "stats",
        "sale_banner",
        "comparison",
        "expert",
        "ebook",
        "guarantee",
        "cta",
        "trust_marquee",
      ],
      found,
    );
    // The legacy "main" anchor expands into the Gallery + Product
    // Details pair, and the removed Customer Reviews module never
    // appears (a Shopify review app owns that section now).
    expect(order).toEqual([
      "promo_banner",
      "gallery",
      "product_details",
      "sticky_bar",
      "upsell",
      "faq",
      "countdown",
      "intro",
      "difference",
      "features",
      "use_cases",
      "ugc",
      "reviews",
      "stats",
      "sale_banner",
      "comparison",
      "expert",
      "ebook",
      "guarantee",
      "cta",
      "trust_marquee",
      "footer",
    ]);
    expect(order).not.toContain("reviews_full");
    expect(order).not.toContain("main");
  });

  test("normalizeDetectedSections migrates legacy module ids", () => {
    expect(
      normalizeDetectedSections(["trust_marquee", "main", "reviews_full", "faq"]),
    ).toEqual(["trust_marquee", "gallery", "product_details", "faq"]);
    // The pair is forced adjacent, gallery first, wherever they sat
    // (other sections keep their relative order).
    expect(
      normalizeDetectedSections(["product_details", "faq", "gallery"]),
    ).toEqual(["faq", "gallery", "product_details"]);
  });
});

describe("before/after pair (the comparison slider's own media)", () => {
  test("the pair is the sample's Left/Right files, before = Left", () => {
    const pair = extractBeforeAfterPair(html, URL);
    expect(pair).not.toBeNull();
    expect(pair?.before).toContain("Left_1.jpg");
    expect(pair?.after).toContain("Right_1.jpg");
  });

  test("no comparison markup → no pair (never a guessed promo)", () => {
    expect(extractBeforeAfterPair("<html><body><p>x</p></body></html>", URL)).toBeNull();
    expect(extractBeforeAfterPair("", URL)).toBeNull();
  });
});

describe("module order corrections (CHECK 4)", () => {
  test("comparison table carries the page's own section heading", () => {
    const cmp = extractComparisonTable(html);
    expect(cmp?.title).toBe("What Makes Stepprs So Special?");
  });

  test("no standalone sale banner on this page", () => {
    // The buy box's bundle selector is a block of the main section;
    // no heading anywhere announces a standalone bundle section.
    expect(hasStandaloneSaleBanner(html)).toBe(false);
  });

  test("the extracted quotes sit in the main section's tail", () => {
    const james =
      "I've struggled with plantar fasciitis for years, but Stepprs have been a game-changer.";
    expect(
      testimonialsSitInMainTail(html, james, "Will Stepprs Fit my Shoes?"),
    ).toBe(true);
  });

  test("tail placement: testimonials between FAQ and countdown", () => {
    const order = assembleDetectedSections(
      ["main", "faq", "intro", "comparison"],
      new Set(["testimonials", "countdown", "sticky_bar", "upsell"]),
      { testimonialsTail: true },
    );
    expect(order.indexOf("testimonials")).toBeGreaterThan(
      order.indexOf("faq"),
    );
    expect(order.indexOf("testimonials")).toBeLessThan(
      order.indexOf("countdown"),
    );
    expect(order.indexOf("testimonials")).toBeLessThan(
      order.indexOf("intro"),
    );
  });

  test("buy-box checkmark lines read straight from the markup", () => {
    expect(extractBuyBoxBenefits(html)).toEqual([
      "Instant Relief",
      "Clinically Tested",
      "Podiatrist Recommended",
    ]);
  });

  test("description bullet block read from the description text", () => {
    const points = extractDescriptionPoints(facts?.descriptionText ?? "");
    expect(points.length).toBe(5);
    expect(points[0]).toContain("Acupressure massage nodes");
    expect(points[4]).toContain("Trim-to-fit design");
  });

  test("description bullets split out of the buy-box benefits", () => {
    const merged = [
      "Instant Relief",
      "Clinically Tested",
      "Podiatrist Recommended",
      "Acupressure massage nodes stimulate circulation with every step, reducing fatigue and tension naturally",
      "Deep arch support redistributes pressure evenly, relieving strain on heels and the ball of your foot",
      "Shock-absorbing base cushions impact on hard floors, pavement, and long shifts",
      "Breathable, moisture-wicking top layer keeps feet cool and odour-free all day",
      "Trim-to-fit design works in trainers, work boots, dress shoes, and everything in between",
    ];
    const split = splitDescriptionBenefits(merged, facts?.descriptionText);
    expect(split.benefits).toEqual([
      "Instant Relief",
      "Clinically Tested",
      "Podiatrist Recommended",
    ]);
    expect(split.descriptionPoints.length).toBe(5);
    expect(split.descriptionPoints[0]).toContain("Acupressure massage nodes");
  });
});

describe("profession-reviews carousel (under UGC)", () => {
  test("5 verbatim cards in the sample's order, with photos", () => {
    const revs = extractProfessionReviews(html, URL);
    expect(revs.map((r) => [r.name, r.role])).toEqual([
      ["Gino", "Construction Worker"],
      ["Lynda", "Hospital Nurse"],
      ["Erik", "Hospitality Worker"],
      ["Ned", "Active Runner"],
      ["Shanice", "Dog Owner"],
    ]);
    for (const r of revs) {
      expect(r.stars).toBe(5);
      expect(r.avatar).toContain("cdn/shop/files");
      expect(r.text.length).toBeGreaterThan(40);
    }
    // Verbatim, untruncated: the inference pass used to cut Gino's
    // text short and drop Shanice entirely.
    expect(revs[0]?.text).toContain("I've told everyone at work about them.");
    expect(revs[4]?.text).toContain(
      "They've made a huge difference in my daily dog walks",
    );
    // The expert section's own testimonial-card must NOT leak in.
    expect(revs.some((r) => r.role === "Targeted Relief")).toBe(false);
  });

  test("assembly pins reviews IMMEDIATELY after ugc, even when scrambled", () => {
    const order = assembleDetectedSections(
      ["main", "reviews", "intro", "use_cases", "stats"],
      new Set(["ugc"]),
    );
    expect(order.indexOf("reviews")).toBe(order.indexOf("ugc") + 1);
  });

  test("assembly restores a dropped faq module into the buy-box cluster", () => {
    // Observed live (2026-11-25): one analysis run's inference
    // list omitted "faq" although 7 Q&As were extracted — the
    // deterministic guard must put the module back after the
    // cross-sell, ahead of the tail testimonials/countdown.
    const order = assembleDetectedSections(
      ["main", "intro", "difference"],
      new Set(["sticky_bar", "upsell", "testimonials", "countdown"]),
      { testimonialsTail: true, hasFaq: true },
    );
    expect(order.indexOf("faq")).toBeGreaterThan(order.indexOf("upsell"));
    expect(order.indexOf("faq")).toBeLessThan(
      order.indexOf("testimonials"),
    );
  });
});

describe("structured endpoints — the .json second chance", () => {
  // The /products/<handle>.json payload shape, copied from the
  // live response of the sample store (fields and values as
  // served): { product } wrapper, { src } image objects, prices
  // as major-unit strings on the variants, body_html description.
  const productJson = JSON.stringify({
    product: {
      id: 9940068925773,
      title: "Massage Insoles",
      body_html: "<h2>Every Step Shouldn't Hurt.</h2>",
      vendor: "Stepprs",
      handle: "massage",
      variants: [
        { id: 1, title: "Orange / M 5 / W 6", price: "22.00", compare_at_price: "44.00" },
        { id: 2, title: "Black / M 5 / W 6", price: "22.00", compare_at_price: "44.00" },
      ],
      options: [
        { name: "COLOR", position: 1, values: ["Orange", "Black", "Grey", "Freedom", "Spooky", "Santa"] },
        { name: "SHOE SIZE", position: 2, values: ["M 5 / W 6 | UK 4 | EU 35-36", "M 6 / W 7 | UK 5 | EU 37-38"] },
      ],
      images: [
        { id: 11, src: "https://cdn.shopify.com/s/files/1/0804/7935/5213/files/stepprs-orange-insoles-black-background-hero-image.webp?v=1795697056" },
        { id: 12, src: "https://cdn.shopify.com/s/files/1/0804/7935/5213/files/stepprs-massage-insoles-orange-features.webp?v=1774891485" },
      ],
    },
  });

  test("parses into the same facts the .js endpoint yields", () => {
    const f = parseShopifyProductJson(productJson);
    expect(f).not.toBeNull();
    expect(f?.title).toBe("Massage Insoles");
    expect(f?.vendor).toBe("Stepprs");
    expect(f?.priceMajor).toBe("22");
    expect(f?.compareMajor).toBe("44");
    expect(f?.colorValues).toEqual([
      "Orange",
      "Black",
      "Grey",
      "Freedom",
      "Spooky",
      "Santa",
    ]);
    expect(f?.colorOptionName).toBe("COLOR");
    expect(f?.sizeOptionName).toBe("SHOE SIZE");
    expect(f?.sizeValues.length).toBe(2);
    expect(f?.imageUrls.length).toBe(2);
    expect(f?.imageUrls[0]).toContain("stepprs-orange-insoles");
    expect(f?.descriptionText).toContain("Every Step Shouldn't Hurt.");
  });

  test("a challenge page or junk body parses to null, never to facts", () => {
    expect(parseShopifyProductJson("<html>Verifying your connection…</html>")).toBeNull();
    expect(parseShopifyProductJson("{}")).toBeNull();
    expect(parseShopifyProductJson("not json")).toBeNull();
  });
});

describe("HTML-only path parity (production regression, 2026-11-26)", () => {
  // The user's real run fell back to source "html" and shipped 7
  // usecase_image_missing criticals + an unassigned intro, while
  // every use-case photo sat mirrored in the draft. The HTML path
  // must reach the same media verdicts as the JSON path.
  const htmlOnly = mergeDetMedia(null, extractMediaFromHtml(html, URL));

  test("use-case photos classify as page media, not gallery", () => {
    const byFile = new Map(
      htmlOnly.map((im) => [
        (im.url.split("?")[0] ?? "").split("/").pop() ?? "",
        im.origin,
      ]),
    );
    for (const f of [
      "Adventure_Hiking.webp",
      "Athlete_runner.webp",
      "Long_shifts_Warehouse_worker.webp",
      "Healthy_lifestyles_Dog_walking.webp",
      "Social_pickleball.webp",
      "On_Site_Construction_Worker.webp",
      "Saving_lives_Nurse.webp",
    ]) {
      expect(byFile.get(f), f).toBe("page");
    }
    // The before/after pair and the expert portrait are page media
    // too; the product's own 12 photos stay the gallery.
    expect(byFile.get("Left_1.jpg")).toBe("page");
    expect(byFile.get("Right_1.jpg")).toBe("page");
    expect(byFile.get("Gino_Compressed.jpg")).toBe("page");
    expect(htmlOnly.filter((im) => im.origin === "gallery").length).toBe(12);
  });

  test("every production use-case label resolves on the HTML path", () => {
    const draft = {
      useCases: [
        "Adventure",
        "Athlete",
        "Long Shifts",
        "Lifestyle",
        "Social",
        "On Site",
        "Saving Lives",
      ],
      images: htmlOnly.map((im) => ({
        url: im.url,
        alt: "",
        origin: im.origin,
        sourceUrl: "",
        mirrored: false,
        mirrorFailed: false,
      })),
    } as Parameters<typeof draftUseCasesMissingImages>[0];
    expect(draftUseCasesMissingImages(draft)).toEqual([]);
    const keys = draftUseCaseImageKeys(draft);
    expect(keys.size).toBe(7);
  });

  test("the intro section's media is its video file + poster", () => {
    const media = extractSectionMedia(html, URL, /walk\s+pain-free/i);
    expect(media.headingFound).toBe(true);
    expect(media.video).toContain("fa08e56c368a4a1f834c8ddb89314112");
    expect(media.video).toContain(".mp4");
    expect(media.poster).toContain("fa08e56c368a4a1f834c8ddb89314112.thumbnail");
  });

  test("the intro video is DECORATIVE (muted ambient loop, no controls)", () => {
    // Measured live on the source: no play button, no player
    // chrome, clicking does nothing — the element declares muted +
    // loop + playsinline and no controls. The clone must assign
    // its POSTER as a still, never a click-to-play player.
    const media = extractSectionMedia(html, URL, /walk\s+pain-free/i);
    expect(media.videoDecorative).toBe(true);
    // A video the source presents as a player classifies playable.
    const playable = extractSectionMedia(
      `<div id="shopify-section-x"><h2>Watch it</h2><video controls src="https://cdn.test/demo.mp4"></video></div>`,
      "https://x.test/products/p",
      /watch/i,
    );
    expect(playable.video).toContain("demo.mp4");
    expect(playable.videoDecorative).toBe(false);
  });
});

describe("heading measurement (Dawn scale classes)", () => {
  test("section headings measure at the h0 pair: 33 mobile / 43 desktop", () => {
    // Dawn h0 = 3.25rem mobile / 4.25rem desktop at the theme's
    // --font-heading-scale 1.0 and 62.5% root (1rem = 10px) →
    // 32.5/42.5px, rounded to 33/43.
    const scales = extractHeadingScales(html);
    for (const text of [
      "The Stepprs Difference",
      "Built for All Purposes",
      "Look At How Others Are Loving Their Stepprs",
      "What Makes Stepprs So Special?",
    ]) {
      expect(scales.get(text), `heading not measured: ${text}`).toEqual({
        mobile: 33,
        desktop: 43,
      });
    }
    expect(dominantHeadingPair(html)).toEqual({ mobile: 33, desktop: 43 });
  });
});
