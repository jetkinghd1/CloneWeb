// Builds tests/fixtures/stepprs-draft.json: the analyzer draft for the
// saved Stepprs snapshot, composed the same way analyzeUrl composes
// it — deterministic fields from the real extractors run against the
// fixture HTML/JSON, inference-side fields from the values verified
// against the live page (see DATA-PLAN.md and the page spec). Run:
//   bun tests/build-fixture.ts
// The generation tests consume this draft; the analyzer tests assert
// the deterministic extractors directly.

import { swatchTypeForColorName } from "../client/src/clone-shared";
import {
  assembleDetectedSections,
  extractComparisonTable,
  extractFooter,
  extractHsaNote,
  extractMarqueeItems,
  extractMediaFromHtml,
  extractEbookPoints,
  extractExpertSubheading,
  extractProfessionReviews,
  extractPromoBanner,
  extractStats,
  extractStatsMeta,
  extractStickyBar,
  extractBeforeAfterPair,
  extractTrustItems,
  extractUgc,
  extractUpsell,
  extractSectionMedia,
  extractVideoPlayers,
  extractUrgency,
  extractBuyBoxBenefits,
  extractIntroSection,
  extractMarqueePositions,
  extractPageHeadings,
  hasStandaloneSaleBanner,
  mainSectionEnd,
  mapHeadingsToModules,
  mergeDetMedia,
  normalizeDetectedSections,
  parseShopifyJson,
  splitDescriptionBenefits,
  testimonialsSitInMainTail,
} from "../server/src/actions";

const URL = "https://stepprs.com/products/massage";
const html = await Bun.file("tests/fixtures/stepprs-massage.html").text();
const shopifyRaw = await Bun.file(
  "tests/fixtures/stepprs-massage.json",
).text();
const facts = parseShopifyJson(shopifyRaw);
if (!facts) throw new Error("fixture product JSON did not parse");

const htmlMedia = extractMediaFromHtml(html, URL);
const detImages = mergeDetMedia(facts, htmlMedia);
const cmp = extractComparisonTable(html);
const promo = extractPromoBanner(html, URL);
const upsell = extractUpsell(html, URL);
const urgency = extractUrgency(html);
const ugc = extractUgc(html, URL);
const footer = extractFooter(html);
// The buy column's trust row, the eBook card's checklist and the
// stats rows + section meta — deterministic captures (the Customer
// Reviews section is NOT captured anymore: a Shopify review app
// owns it, so the draft carries reviewSummary null / fullReviews []).
const baPair = extractBeforeAfterPair(html, URL);
const expertMedia = extractSectionMedia(html, URL, /expert|recommend/i);
const ebookMedia = extractSectionMedia(html, URL, /e-?book/i);
const introMedia = extractSectionMedia(html, URL, /Walk\s+Pain-Free/i);
const trustItems = extractTrustItems(html);
const ebookPoints = extractEbookPoints(html);
const detStats = extractStats(html);
const statsMeta = extractStatsMeta(html);
// The profession-reviews carousel under UGC, read verbatim from its
// testimonial-card markup — the handler's deterministic overwrite
// (the inference pass's partial capture below is only the fallback).
const profReviews = extractProfessionReviews(html, URL);

// The expert quote (the inference pass's verbatim capture, verified
// against the live page) and the expert card's own sub-heading,
// read deterministically from the markup anchored on that quote —
// exactly as analyzeUrl reads it.
const expertQuoteText =
  "As a podiatrist with years of experience treating patients with foot conditions like flat feet and plantar fasciitis, I recommend Stepprs insoles. The unique design provides targeted relief to the arches, helping to distribute pressure evenly and reduce strain on the plantar fascia.";
const expertSubheading = extractExpertSubheading(html, expertQuoteText);

// The testimonial quotes the inference pass copies verbatim from
// the page (they render as plain text inside the main product
// section's tail, after the FAQ block — verified against the
// fixture markup; the carousel above the buy box on the live page
// is script-injected and is a different widget).
const testimonials = [
  {
    name: "James",
    text: "I've struggled with plantar fasciitis for years, but Stepprs have been a game-changer. The arch support is amazing and the pain is finally gone!",
    avatar: "",
  },
  {
    name: "Sophia",
    text: "I stand on my feet all day at work and these insoles have been a lifesaver. My feet don't ache anymore at the end of the day.",
    avatar: "",
  },
  {
    name: "Ethan",
    text: "I've tried countless insoles but none compare to Stepprs. They've made a noticeable difference in my comfort and overall well-being.",
    avatar: "",
  },
];

const found = new Set<string>();
if (promo) found.add("promo_banner");
if (upsell) found.add("upsell");
if (urgency.text || urgency.hasCountdown) found.add("countdown");
if (extractStickyBar(html)) found.add("sticky_bar");
if (ugc) found.add("ugc");
if (footer.newsletter || footer.columns.length > 0) found.add("footer");
found.add("testimonials");
const testimonialsTail = testimonialsSitInMainTail(
  html,
  testimonials[0]?.text ?? "",
  "Will Stepprs Fit my Shoes?",
);

// The inference pass's detected order for the sample page (the order
// every verified analysis of this page produced), before the
// deterministic region splice.
const inferenceOrder = [
  "gallery",
  "product_details",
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
];
const assembled = assembleDetectedSections(inferenceOrder, found, {
  testimonialsTail,
  hasFaq: true,
});
// The handler's sale-banner guard: no heading on this page
// announces a standalone bundle section, so the module the
// inference pass listed is a phantom and is dropped. The handler's
// own normalization then canonicalizes the list (legacy ids
// migrated, the Gallery + Product Details pair kept adjacent,
// marquee to the front, sticky bar after the buy box).
const saleFiltered = hasStandaloneSaleBanner(html)
  ? assembled
  : assembled.filter((s) => s !== "sale_banner");
const normalized = normalizeDetectedSections(saleFiltered);
// The handler's marquee rule: the announcement strip is the page's
// top strip by construct, so it normalises to the front.
const finalOrder = normalized.includes("trust_marquee")
  ? ["trust_marquee", ...normalized.filter((s) => s !== "trust_marquee")]
  : normalized;

// The inference pass's merged benefit list for this page (buy-box
// checkmark lines + the product description's "Why They Work"
// bullets), split back apart by the handler's deterministic rule.
const benefitSplit = splitDescriptionBenefits(
  [
    "Instant Relief",
    "Clinically Tested",
    "Podiatrist Recommended",
    "Acupressure massage nodes stimulate circulation with every step, reducing fatigue and tension naturally",
    "Deep arch support redistributes pressure evenly, relieving strain on heels and the ball of your foot",
    "Shock-absorbing base cushions impact on hard floors, pavement, and long shifts",
    "Breathable, moisture-wicking top layer keeps feet cool and odour-free all day",
    "Trim-to-fit design works in trainers, work boots, dress shoes, and everything in between",
  ],
  facts.descriptionText,
);

// The handler's headings layer: map the page's h1/h2s to the
// detected modules, then read the heading highlights, the intro
// section's heading + text, and every repeated ticker strip's
// anchored position from that single alignment.
const pageHeadings = extractPageHeadings(html);
const headingMap = mapHeadingsToModules(pageHeadings, {
  contentStart: mainSectionEnd(html),
  detected: finalOrder,
  knownTexts: {
    ugc: ugc?.heading ?? "",
    stats: statsMeta.heading,
    comparison: cmp?.title ?? "",
    cta: "Help Your Feet Today!",
    testimonials: "",
  },
  faqTexts: [
    "Will Stepprs Fit my Shoes?",
    "Help my Foot Condition?",
    "How Long do Stepprs Last?",
    "Discount Different Sizes",
    "Shipping & Delivery",
    "Return & Refund Policy",
  ],
});
const headingHighlights: Record<string, string> = {};
for (const [mod, h] of headingMap) {
  if (h.highlight) headingHighlights[mod] = h.highlight;
}
const introSection = extractIntroSection(html, headingMap);
const marqueePos = extractMarqueePositions(html, pageHeadings, headingMap);

const draft = {
  brand: facts.vendor,
  productName: facts.title,
  tagline: "Soothing Comfort & Pain Relief for Every Step",
  price: facts.priceMajor,
  compareAtPrice: facts.compareMajor,
  currency: "USD",
  colors: facts.colorValues.map((name) => ({
    name,
    hex: "",
    // The server's post-processing derives the swatch type from the
    // name deterministically (plain colour word → solid disc,
    // pattern/theme name → image disc); mirrored here via the
    // client's identical table.
    swatch: swatchTypeForColorName(name),
  })),
  sizes: [...facts.sizeValues],
  colorLabel: facts.colorOptionName,
  sizeLabel: facts.sizeOptionName,
  addToCartText: "Add to Cart",
  buyNowText: "",
  ratingText: "Excellent 4.8 | 88,552 Reviews",
  priceBadge: "BLACK FRIDAY",
  // The handler's deterministic overwrite: the buy box's checkmark
  // lines read straight from the markup win over the split result.
  benefits:
    extractBuyBoxBenefits(html).length >= 2
      ? extractBuyBoxBenefits(html)
      : benefitSplit.benefits,
  descriptionPoints: benefitSplit.descriptionPoints,
  bundleTiers: [
    { qty: 1, label: "1 Pair", discountPct: 50 },
    { qty: 2, label: "2 Pairs", discountPct: 60 },
    { qty: 3, label: "3 Pairs", discountPct: 70 },
    { qty: 5, label: "5 Pairs", discountPct: 75 },
  ],
  guaranteeDays: 90,
  shippingNote: "",
  features: [
    { title: "Improve Posture", text: "" },
    { title: "Boost Performance", text: "" },
    { title: "Size Adjustable", text: "" },
    { title: "Easily Washable", text: "" },
  ],
  useCases: [
    "Adventure",
    "Athletes",
    "Long Shifts",
    "Lifestyle",
    "Social",
    "On Site",
    "Nurses",
  ],
  reviews:
    profReviews.length >= 2
      ? profReviews
      : [
          {
            name: "Gino",
            role: "Construction Worker",
            text: "I spend my days on concrete floors in steel toe boots. Stepprs have excellent shock absorption and support, reducing the impact on my feet and joints.",
            stars: 5,
            avatar: "",
          },
          {
            name: "",
            role: "Hospital Nurse",
            text: "As a nurse, I'm on my feet all day. The moment I slipped them in, I could feel the difference. The arch support is great.",
            stars: 5,
            avatar: "",
          },
        ],
  stats:
    detStats.length >= 2
      ? detStats
      : [
          { value: "95%", label: "" },
          { value: "94%", label: "" },
          { value: "90%", label: "" },
        ],
  trustItems,
  ebookPoints,
  statsHeading: statsMeta.heading,
  statsCta: statsMeta.cta,
  expertName: "Dr. Thomas Schneider",
  expertRole: "Podiatrist",
  expertQuote: expertQuoteText,
  expertSubheading,
  ebookTitle: "Foot Health Mastery: Your Guide to Happy Feet",
  ebookText:
    "Discover the secrets with our exclusive eBook, absolutely free with every order!",
  ctaHeadline: "Help Your Feet Today!",
  ctaSubtext: "",
  faqs: [
    {
      q: "Will Stepprs Fit my Shoes?",
      a: "Yes, they're made to fit your regular shoe size perfectly. No need to size up or buy bigger shoes.",
    },
    { q: "Help my Foot Condition?", a: "" },
    { q: "How Long do Stepprs Last?", a: "" },
    { q: "Discount Different Sizes", a: "" },
    { q: "Shipping & Delivery", a: "" },
    { q: "Return & Refund Policy", a: "" },
  ],
  comparisonRows: cmp?.rows ?? [],
  comparisonRival: cmp?.rival ?? "",
  comparisonTitle: cmp?.title ?? "",
  marqueeItems: extractMarqueeItems(html),
  introHeading: introSection?.heading ?? "",
  introText: introSection?.text ?? "",
  headingHighlights,
  marqueeAfter: marqueePos.after,
  marqueeBefore: marqueePos.before,
  promoImage: promo?.url ?? "",
  promoAlt: promo?.alt ?? "",
  testimonialsHeading: "",
  testimonials,
  upsellTitle: upsell?.title ?? "",
  upsellText: upsell?.text ?? "",
  upsellCta: upsell?.cta ?? "",
  upsellImage: upsell?.image ?? "",
  upsellBadge: upsell?.badge ?? "",
  urgencyText: urgency.text,
  hasCountdown: urgency.hasCountdown,
  stickyBar: extractStickyBar(html),
  // Payment icons are Shopify-native: the analyzer never extracts
  // them and the draft field stays false/inert.
  paymentIcons: false,
  hsaNote: extractHsaNote(html),
  ugcHeading: ugc?.heading ?? "",
  ugcImages: ugc?.images ?? [],
  reviewSummary: null,
  fullReviews: [],
  footerNewsletter: footer.newsletter,
  footerColumns: footer.columns,
  beforeImage: baPair?.before ?? "",
  afterImage: baPair?.after ?? "",
  // Per-frame images by section position, exactly as analyzeUrl
  // assigns them (image inside the section carrying the heading;
  // the intro's media is a DECORATIVE video — muted ambient loop,
  // no player behaviour — so the frame takes its poster still,
  // the handler's own rule for decorative media).
  expertImage: expertMedia.image,
  ebookImage: ebookMedia.image,
  introImage:
    introMedia.image ||
    (introMedia.video && !introMedia.videoDecorative
      ? introMedia.video
      : "") ||
    introMedia.poster ||
    introMedia.video,
  videoPlayers: extractVideoPlayers(html, URL),
  mediaGaps: [],
  images: detImages.map((im) => ({
    url: im.url,
    alt: facts.title,
    origin: im.origin,
  })),
  videos: htmlMedia.videos,
  detectedSections: finalOrder,
  layoutHints: [],
  partial: false,
  partialNote: "",
};

await Bun.write(
  "tests/fixtures/stepprs-draft.json",
  JSON.stringify(draft, null, 2),
);
console.log(
  "draft written:",
  "sections=",
  finalOrder.join(","),
  "| images=",
  draft.images.length,
  "gallery=",
  draft.images.filter((i) => i.origin === "gallery").length,
  "| videos=",
  draft.videos.length,
  "| ugc=",
  draft.ugcImages.length,
  "| trustItems=",
  draft.trustItems.length,
  "| ebookPoints=",
  draft.ebookPoints.length,
);
