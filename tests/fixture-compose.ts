// Generic deterministic draft composer for the fixture-validation
// suite (tests/fixture-validation.test.ts). build-fixture.ts does
// this job for the Stepprs snapshot only, hand-carrying the values
// the inference pass verified against the live page; this composer
// does the same ASSEMBLY for ANY saved page snapshot using only the
// deterministic extractors analyzeUrl itself runs after its
// inference pass (media merge, region reads, benefit split,
// headings layer, section assembly, sanitize, layout hints).
// Fields only the inference pass can fill (tagline, feature copy,
// FAQ answers, expert quote…) stay empty — the fixture invariants
// never depend on them, and inventing copy for a regression fixture
// would defeat its purpose. Schema caps are applied where the
// inference pass would have been held to them (reviews ≤ 6, faqs
// ≤ 8, benefits ≤ 8…), mirroring the handler's own limits.

import { swatchTypeForColorName } from "../client/src/clone-shared";
import {
  alignLayoutHintsWithRecords,
  assembleDetectedSections,
  buildSourceInventory,
  computeHeadingAbsent,
  computeLayoutHints,
  extractBeforeAfterPair,
  extractBuyBoxBenefitIcons,
  extractBuyBoxBenefits,
  extractComparisonTable,
  extractDesignTokens,
  extractDescriptionPoints,
  extractEbookPoints,
  extractExpertSubheading,
  extractFooter,
  extractHsaNote,
  extractIntroSection,
  extractMarqueeItems,
  extractMarqueePositions,
  extractMediaFromHtml,
  extractPageHeadings,
  extractProfessionReviews,
  extractPromoBanner,
  extractSectionMedia,
  extractSizeChart,
  extractSourceCurrency,
  extractStats,
  extractStatsMeta,
  extractStickyBar,
  extractTrustItems,
  extractUgc,
  extractUseCaseSlides,
  extractUpsell,
  extractUrgency,
  extractVideoPlayers,
  faqQuestionsOffset,
  formDraftSchema,
  hasStandaloneSaleBanner,
  headingRecordsForModules,
  mainSectionEnd,
  mapHeadingsToModules,
  mergeDetMedia,
  parseShopifyJson,
  sanitizeDraftTraces,
  splitDescriptionBenefits,
  type FormDraft,
} from "../server/src/actions";

export interface FixturePage {
  /** Stable id used in test names and the gate-warning baseline. */
  id: string;
  /** The exact public URL the snapshot was captured from. */
  url: string;
  /** Fixture HTML file name inside tests/fixtures/. */
  htmlFile: string;
  /** Product JSON snapshot (Shopify .js endpoint), when the page has one. */
  jsonFile?: string;
  /** The page's main external stylesheet, captured alongside the
   *  HTML (the heading-typography resolver reads the same CSS the
   *  live analysis fetches; see tests/fixtures/README.md). */
  cssFile?: string;
  /** The stylesheet's live URL (provenance + resolution base). */
  cssUrl?: string;
}

export const FIXTURE_PAGES: FixturePage[] = [
  {
    id: "stepprs-massage",
    url: "https://stepprs.com/products/massage",
    htmlFile: "stepprs-massage.html",
    jsonFile: "stepprs-massage.json",
    cssFile: "stepprs-base.css",
    cssUrl:
      "https://stepprs.com/cdn/shop/t/54/assets/base.css?v=142729178553851219191793479789",
  },
  {
    id: "bloom-energy-sticks",
    url: "https://bloomnu.com/products/energy-sticks",
    htmlFile: "bloom-energy-sticks.html",
    jsonFile: "bloom-energy-sticks.json",
  },
  {
    id: "mudwtr-home",
    url: "https://mudwtr.com/",
    htmlFile: "mudwtr-home.html",
  },
];

// The FAQ questions a page provably asks: the same evidence the
// source inventory uses (h3/h4 headings ending in "?", deduped).
// Answers are inference territory and stay empty here.
function extractFaqQuestions(html: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<h[34][^>]*>([\s\S]*?)<\/h[34]>/gi)) {
    const t = (m[1] ?? "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (t.endsWith("?") && t.length >= 8 && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      out.push(t.slice(0, 300));
    }
    if (out.length >= 8) break;
  }
  return out;
}

function firstH1Text(html: string): string {
  const inner = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "";
  return inner
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

export interface ComposedFixture {
  page: FixturePage;
  html: string;
  draft: FormDraft;
}

/** Run the deterministic analysis + assembly over one fixture. */
export async function composeFixture(
  page: FixturePage,
): Promise<ComposedFixture> {
  const html = await Bun.file(`tests/fixtures/${page.htmlFile}`).text();
  const shopifyRaw = page.jsonFile
    ? await Bun.file(`tests/fixtures/${page.jsonFile}`).text()
    : null;
  const facts = shopifyRaw ? parseShopifyJson(shopifyRaw) : null;
  const url = page.url;

  const htmlMedia = extractMediaFromHtml(html, url);
  const detImages = mergeDetMedia(facts, htmlMedia);
  const cmp = extractComparisonTable(html);
  const promo = extractPromoBanner(html, url);
  const upsell = extractUpsell(html, url);
  const urgency = extractUrgency(html);
  const ugc = extractUgc(html, url);
  const footer = extractFooter(html);
  const baPair = extractBeforeAfterPair(html, url);
  const expertMedia = extractSectionMedia(html, url, /expert|recommend/i);
  const ebookMedia = extractSectionMedia(html, url, /e-?book/i);
  const introMedia = extractSectionMedia(html, url, /pain-free|introduc|meet\s/i);
  const trustItems = extractTrustItems(html);
  const sizeChart = extractSizeChart(html, url);
  const ebookPoints = extractEbookPoints(html);
  const detStats = extractStats(html);
  const statsMeta = extractStatsMeta(html);
  const profReviews = extractProfessionReviews(html, url);
  const faqQuestions = extractFaqQuestions(html);

  // Section assembly: the deterministic inventory is the base order
  // (the inference pass's proposed order in a live run), spliced by
  // the same assembler the handler uses.
  const inv = buildSourceInventory(html, url, facts?.descriptionText ?? "");
  const found = new Set<string>();
  if (promo) found.add("promo_banner");
  if (upsell) found.add("upsell");
  if (urgency.text || urgency.hasCountdown) found.add("countdown");
  if (extractStickyBar(html)) found.add("sticky_bar");
  if (ugc) found.add("ugc");
  if (footer.newsletter || footer.columns.length > 0) found.add("footer");
  const assembled = assembleDetectedSections(inv.sections, found, {
    hasFaq: faqQuestions.length >= 2,
  });
  const saleFiltered = hasStandaloneSaleBanner(html)
    ? assembled
    : assembled.filter((s) => s !== "sale_banner");
  const ucSlides = extractUseCaseSlides(html, url);
  const withUseCases =
    ucSlides.length >= 2 && !saleFiltered.includes("use_cases")
      ? [
          ...saleFiltered.slice(
            0,
            saleFiltered.indexOf("ugc") >= 0
              ? saleFiltered.indexOf("ugc")
              : saleFiltered.length,
          ),
          "use_cases",
          ...saleFiltered.slice(
            saleFiltered.indexOf("ugc") >= 0
              ? saleFiltered.indexOf("ugc")
              : saleFiltered.length,
          ),
        ]
      : saleFiltered.filter((s) => ucSlides.length >= 2 || s !== "use_cases");
  const detected = withUseCases.includes("trust_marquee")
    ? [
        "trust_marquee",
        ...withUseCases.filter((s) => s !== "trust_marquee"),
      ]
    : withUseCases;

  // Buy-box benefits vs description bullets: the handler's own
  // deterministic split keeps the two apart (Step 3's hard split).
  // The merged list fed to the split mirrors what the inference
  // pass hands the handler on a live run: the buy box's own
  // checkmark lines plus the product description's bullet block,
  // the latter read deterministically from the description text.
  const benefitSplit = splitDescriptionBenefits(
    [
      ...extractBuyBoxBenefits(html),
      ...extractDescriptionPoints(facts?.descriptionText ?? ""),
    ],
    facts?.descriptionText ?? "",
  );
  const buyBoxBenefits = extractBuyBoxBenefits(html);
  const benefits = (
    buyBoxBenefits.length >= 2 ? buyBoxBenefits : benefitSplit.benefits
  ).slice(0, 8);
  const benefitIcons =
    buyBoxBenefits.length >= 2
      ? extractBuyBoxBenefitIcons(html).slice(0, benefits.length)
      : [];

  // Headings layer, exactly as the handler reads it.
  const pageHeadings = extractPageHeadings(html);
  const headingMap = mapHeadingsToModules(pageHeadings, {
    contentStart: mainSectionEnd(html),
    detected,
    knownTexts: {
      ugc: ugc?.heading ?? "",
      stats: statsMeta.heading,
      comparison: cmp?.title ?? "",
      cta: "",
      testimonials: "",
    },
    faqTexts: faqQuestions,
    faqOffset: faqQuestionsOffset(html, faqQuestions),
  });
  const headingHighlights: Record<string, string> = {};
  for (const [mod, h] of headingMap) {
    if (h.highlight) headingHighlights[mod] = h.highlight;
  }
  // Heading typography records, exactly as the handler builds
  // them: the fixture's captured stylesheet stands in for the CSS
  // the live fetch would download (Stepprs only — the other
  // fixtures' pages carry their heading rules inline).
  const designTokens = extractDesignTokens(html);
  const cssText = page.cssFile
    ? await Bun.file(`tests/fixtures/${page.cssFile}`).text()
    : null;
  const headingRecords = headingRecordsForModules(html, headingMap, {
    stylesheets: cssText
      ? [{ url: page.cssUrl ?? url, css: cssText }]
      : [],
    baseUrl: url,
    accentFallback: designTokens.accentColor,
  });
  for (const [mod, rec] of Object.entries(headingRecords)) {
    if (!headingHighlights[mod] && rec.spans[0]) {
      headingHighlights[mod] = rec.spans[0].text;
    }
  }
  const introSection = extractIntroSection(html, headingMap);
  const marqueePos = extractMarqueePositions(html, pageHeadings, headingMap);

  const raw = {
    brand: facts?.vendor ?? "",
    productName: facts?.title ?? firstH1Text(html),
    tagline: "",
    price: facts?.priceMajor ?? "",
    compareAtPrice: facts?.compareMajor ?? "",
    currency: extractSourceCurrency(html) ?? "USD",
    colors: (facts?.colorValues ?? []).map((name) => ({
      name,
      hex: "",
      swatch: swatchTypeForColorName(name),
    })),
    sizes: [...(facts?.sizeValues ?? [])],
    colorLabel: facts?.colorOptionName ?? "",
    sizeLabel: facts?.sizeOptionName ?? "",
    addToCartText: "",
    buyNowText: "",
    ratingText: "",
    priceBadge: "",
    benefits,
    benefitIcons,
    descriptionPoints: benefitSplit.descriptionPoints,
    bundleTiers: [],
    guaranteeDays: 0,
    shippingNote: "",
    features: [],
    useCases: ucSlides.map((s) => s.label),
    reviews: profReviews.slice(0, 6),
    stats: detStats,
    trustItems: trustItems.slice(0, 4),
    sizeChartLabel: sizeChart?.label ?? "",
    sizeChartIcon: sizeChart?.icon ?? "",
    sizeChartTitle: sizeChart?.title ?? "",
    sizeChartColumns: sizeChart?.columns ?? [],
    sizeChartRows: sizeChart?.rows ?? [],
    sizeChartImage: sizeChart?.image ?? "",
    sizeChartNotes: sizeChart?.notes ?? [],
    ebookPoints: ebookPoints.slice(0, 8),
    statsHeading: statsMeta.heading,
    statsCta: statsMeta.cta,
    expertName: "",
    expertRole: "",
    expertQuote: "",
    expertSubheading: extractExpertSubheading(html, ""),
    ebookTitle: "",
    ebookText: "",
    ctaHeadline: "",
    ctaSubtext: "",
    faqs: faqQuestions.map((q) => ({ q, a: "" })),
    comparisonRows: cmp?.rows ?? [],
    comparisonRival: cmp?.rival ?? "",
    comparisonTitle: cmp?.title ?? "",
    marqueeItems: extractMarqueeItems(html).slice(0, 8),
    introHeading: introSection?.heading ?? "",
    introText: introSection?.text ?? "",
    headingHighlights,
    headingRecords,
    headingAbsent: computeHeadingAbsent(detected, headingRecords),
    marqueeAfter: marqueePos.after,
    marqueeBefore: marqueePos.before,
    promoImage: promo?.url ?? "",
    promoAlt: promo?.alt ?? "",
    testimonialsHeading: "",
    testimonials: [],
    upsellTitle: upsell?.title ?? "",
    upsellText: upsell?.text ?? "",
    upsellCta: upsell?.cta ?? "",
    upsellImage: upsell?.image ?? "",
    upsellBadge: upsell?.badge ?? "",
    urgencyText: urgency.text,
    hasCountdown: urgency.hasCountdown,
    stickyBar: extractStickyBar(html),
    paymentIcons: false,
    hsaNote: extractHsaNote(html),
    ugcHeading: ugc?.heading ?? "",
    ugcImages: ugc?.images ?? [],
    reviewSummary: null,
    fullReviews: [],
    footerNewsletter: footer.newsletter,
    footerColumns: footer.columns.slice(0, 5),
    beforeImage: baPair?.before ?? "",
    afterImage: baPair?.after ?? "",
    expertImage: expertMedia.image,
    ebookImage: ebookMedia.image,
    introImage:
      introMedia.image ||
      (introMedia.video && !introMedia.videoDecorative
        ? introMedia.video
        : "") ||
      introMedia.poster ||
      introMedia.video,
    videoPlayers: extractVideoPlayers(html, url),
    mediaGaps: [],
    images: detImages.map((im) => ({
      url: im.url,
      alt: facts?.title ?? "",
      origin: im.origin,
    })),
    videos: htmlMedia.videos,
    detectedSections: detected,
    layoutHints: alignLayoutHintsWithRecords(
      computeLayoutHints(
        html,
        detected,
        {
          images: detImages.length,
          features: 0,
          useCases: 0,
          reviews: profReviews.length,
          stats: detStats.length,
        },
        [],
      ),
      headingRecords,
    ),
    designTokens,
    partial: false,
    partialNote: "",
  };

  const parsed = formDraftSchema.parse(raw);
  // Step 2 (sanitize) runs over the assembled draft, as in the
  // handler: source-domain links stripped, brand/email flagged.
  const draft = sanitizeDraftTraces(parsed, url);
  return { page, html, draft };
}
