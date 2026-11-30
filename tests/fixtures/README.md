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
| 4 | `feetyfirst-cloud-insoles.html` + `feetyfirst-cloud-insoles.js.json` | https://feetyfirst.com/products/cloud-insoles (+ its `/products/cloud-insoles.js`) | 2026-11-27 | 1,658,627 + 35,302 | Stock-Dawn Shopify product page locked for the Wave 0 anti-fabrication / hydration work as the JS-hydrated buy box regression: analysis must classify `buy_box_hydration_required`, emit stub/skeleton + `flag_partial_hydration`, contain zero fabricated text, and coverage unaccounted = 0. Product JSON: title `FeetyFirst™ Cloud Insoles`, Color(3) × Size(8) = 24 variants, VND prices (price 52600000, compare-at 126500000), 10 images / 10 media. Capture note (2026-11-27, browser-UA curl, HTTP 200, no Cloudflare/challenge markers): the server HTML's `ProductInfo-template--27668811579759__main` section does contain Dawn price / `<variant-selects>` / Add-to-cart markup and ends with the `View full details` link (`<a href="/products/cloud-insoles" class="link product__view-details animate-arrow"> View full details …</a>`); the JS/app-injected parts in the served page are the Vairo countdown app block inside ProductInfo (script + empty `vairo-countdown-timer-bar` div, loaded via an external storefront.js) and the Vitals 3-tier quantity-break bundle (`tier simple-quantity-break`, e.g. `data-tpl-title="Starter"`) in a separate section — see the capture report before writing hydration assertions against this fixture. |

Draft fixtures (saved analyzer output, not page captures):

- `stepprs-draft-48.json` — production analysis id 48 of the
  Stepprs page (2026-11-27): the production-shaped draft the
  ambient-surface proof (`verify:ambient`) renders.
- `stepprs-draft-87.json` — production analysis id 87 of the same
  page (2026-11-29, saved from `app.db` unedited): the first
  draft carrying a proven `colorGallery` (swatch → gallery sync)
  and the media-policy-v2 provenance set. The layout matrix gate
  (`verify:layout`) builds its standalone page and asserts
  layout at 1482/880/390px — the draft whose verify page showed
  the sliced-media defect (dimension attributes defeating CSS
  aspect-ratio) fixed the same evening.
- `stepprs-draft-91.json` — production analysis id 91 of the same
  page (2026-11-30, saved from `app.db` unedited): the draft the
  freeze gate (`verify:freeze`) fingerprints on both renderers;
  the draft whose production rendering showed the 2026-11-30
  layout-mode recurrence (canvas running its desktop layout in
  a ~560px container).
- `frozen-modules.json` — Golden Fingerprints captured by
  `verify:freeze --capture` from draft 91 on the pre-fix code
  whose canonical-width rendering was verified correct by
  measurement (standalone 1280/880/390 + editor canvas desktop
  and 375px container). Re-capture ONLY from a state verified
  correct the same way; the gate's Parity Lock is self-relative
  (each surface vs its own mobile mode) and needs no capture.
- `stepprs-draft-77.json` — production analysis id 77 of the same
  page (2026-11-28, saved from `app.db` unedited): the first
  draft carrying the extracted `priceFormat`, the full Tier 1
  countdown model and the verbatim bundle captions. The probe
  execution proof (`verify:probe`) builds its verification
  package from it; its media tokens resolve against the local
  `blobs/` storage like draft 48's.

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
