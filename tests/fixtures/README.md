# Regression fixtures — provenance manifest

Static page snapshots the test suite runs against **offline** (no
test ever fetches the live page). Each fixture was captured with a
plain browser-UA `curl` of the public page, exactly as served, and
is never edited by hand — to refresh one, re-download it and update
this manifest (URL, capture date, byte size) in the same change.
`tests/fixture-validation.test.ts` runs every fixture through
analysis → assembly → gate → Shopify .zip export and locks the
invariants + gate baselines recorded there; a parser/exporter
change that alters a baseline must update that test consciously.

| # | Files | Source URL | Captured | Bytes | Shape it pins |
|---|-------|-----------|----------|-------|---------------|
| 1 | `stepprs-massage.html` + `stepprs-massage.json` | https://stepprs.com/products/massage (+ its `/products/massage.js`) | 2026-11-25 | 1,242,486 + 104,692 | Standard Shopify product page: COLOR × SHOE SIZE variants, 12-image gallery, UGC/comparison/stats/expert/eBook sections. Gate baseline: score 96, warnings = `order_diff`. |
| 1b | `stepprs-base.css` | https://stepprs.com/cdn/shop/t/54/assets/base.css?v=142729178553851219191793479789 (the theme stylesheet the fixture page links) | 2026-11-27 | 353,664 | The Stepprs theme's base.css, captured with the page: the `.h0` heading sizes, the `title-with-highlight` span colour and the root font-size expressions live ONLY here, so the heading-typography resolver's fixture lane needs it as the supplied stylesheet (the live analysis fetches the same file). |
| 2 | `bloom-energy-sticks.html` + `bloom-energy-sticks.json` | https://bloomnu.com/products/energy-sticks (+ its `/products/energy-sticks.js`) | 2026-11-26 | 1,770,654 + 60,447 | Complex bundle/variant Shopify product, deliberately a different shape from fixture 1: Flavor(7) × Count(3) = 21 variants, 18 gallery images, bundle/subscribe buy-box constructs (inventory reads `hasBundles`), no colour/size option names at all. Gate baseline: score 100, no warnings. |
| 3 | `mudwtr-home.html` | https://mudwtr.com/ | 2026-11-26 | 542,338 | Long-form landing page (store homepage, 16 h2 / 65 h3 sections, FAQ + reviews content): no product JSON endpoint and no cart form in the static HTML, so it exercises the pure-HTML analysis path end to end. Gate baseline: score 100, no warnings. |

Notes:

- Fixtures 1–2 keep the product JSON snapshot next to the HTML,
  mirroring the analyzer's own two fetch paths (Shopify `.js` fast
  path + raw HTML). Fixture 3 intentionally has none.
- The HTML files are the pages' full served markup (scripts and
  all); the analyzer's extractors read them exactly as they would
  read a live fetch.
- Media URLs inside the fixtures still point at the source CDNs —
  that is expected: fixtures are parser inputs, and the suite never
  downloads them (the zip checks run on an injected stub fetcher).
