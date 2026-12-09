// Universal Bundle Cloning — Shopify / standalone exporter
// (spec: .agents/skills/bundle-cloning/SKILL.md).
//
// The bundle ships as ONE self-contained custom-liquid fragment:
// markup + a <style> block whose every rule is scoped under the
// bundle's own id selector, plus a small script that moves the
// selected state between tier cards. Nothing leaks into the host
// theme's CSS and no theme rule can leak in.
//
// Scope id: for a true custom-liquid block the canonical scope is
// `#bundle-{{ block.id }}` (the default). The OS 2.0 project
// exporter passes the concrete template block id it assigned the
// bundle block (e.g. "bundle-b5") so the shipped CSS matches the
// shipped markup byte-for-byte; the standalone HTML export uses
// "bundle-clone".

import {
  bundleBoldWeight,
  formatBundleMoney,
  selectedTierIndex,
  type BundleData,
  type BundleTextStyle,
  type BundleTypography,
} from "./schema";
import { normalizePricePair, parseStoredPrice } from "../../price-format";

/** Build 65 (WS2): a compare-at price renders ONLY when it
 *  is numerically GREATER than the price — equal or lower
 *  compare-at (the CloudSole $62.00 = $62.00 FBW case, or
 *  "$62" vs "$62.00" string-different equals) is not a
 *  discount and must not render as one. */
export function compareAtRenders(
  price: string,
  compareAtPrice: string,
): boolean {
  if (!compareAtPrice) return false;
  // Build 74 (WS4): the shared normaliser decides — a
  // compare-at that does not exceed the price in CENTS
  // never renders, on this or any other price path.
  const { priceCents, compareAtCents } = normalizePricePair(
    price,
    compareAtPrice,
  );
  if (priceCents !== null && compareAtCents !== null) return true;
  if (priceCents !== null) return false;
  return parseStoredPrice(compareAtPrice) !== null;
}

/** One typography element as CSS declarations (font size, weight,
 *  style, letter spacing, line height) — the exported fragment
 *  carries the same BundleTypography values the canvas renders. */
function typoCss(el: keyof BundleTypography, s: BundleTextStyle): string {
  return (
    `font-size:${s.fontSizePx}px;font-weight:${bundleBoldWeight(el, s)};` +
    `font-style:${s.italic ? "italic" : "normal"};` +
    `letter-spacing:${s.letterSpacingPx}px;line-height:${s.lineHeight}`
  );
}
import { purifyBundleHtml } from "./purify";

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export interface BundleExportOptions {
  scopeId?: string;
}

export function bundleCustomLiquid(
  data: BundleData,
  opts: BundleExportOptions = {},
): string {
  const scope = opts.scopeId ?? "bundle-{{ block.id }}";
  const S = `#${scope}`;
  if (data.renderTier === 2 && data.fallbackHtml) {
    // Untrusted third-party markup: DOMPurify before it is embedded
    // in any exported file (see ./purify.ts).
    return `<div id="${esc(scope)}" class="csp-bundle-scope">${purifyBundleHtml(data.fallbackHtml)}</div>`;
  }
  if (data.tiers.length === 0) return "";
  const { tokens } = data;
  const typo = data.typography;
  const accent = tokens.accent || "#111827";
  const sel = selectedTierIndex(data.tiers);
  const stacked = tokens.priceLayout !== "inline";
  const css = [
    `${S}{font-family:inherit;color:#1c1c1e}`,
    `${S} .csp-bundle-header{display:flex;align-items:center;gap:12px;margin:0 0 10px}`,
    `${S} .csp-bundle-header .rule{flex:1;border-top:2px solid #1c1c1e}`,
    `${S} .csp-bundle-header .txt{font-size:15px;font-weight:800;text-transform:uppercase;letter-spacing:.02em}`,
    `${S} .csp-bundle-tiers{display:flex;flex-direction:column;gap:8px}`,
    `${S} .csp-bundle-total{display:flex;justify-content:space-between;align-items:center;margin-top:10px;padding-top:10px;border-top:1px solid #e3e6ea;font-weight:700}`,
    `${S} .csp-bundle-tiers.has-floating{padding-top:10px;gap:10px}`,
    `${S} .csp-bundle-tier{position:relative;display:flex;flex-direction:column;width:100%;text-align:left;font:inherit;font-size:15px;padding:0;background:#fff;border:2px solid #d5dbe1;border-radius:${tokens.radiusPx}px;cursor:pointer;box-sizing:border-box}`,
    `${S} .csp-bundle-tier.is-selected{border-color:${accent};background:${tokens.selectedBg}}`,
    `${S} .csp-bundle-badge{position:absolute;top:-11px;right:16px;background:${tokens.badgeBg};color:${tokens.badgeColor};${typoCss("badge", typo.badge)};text-transform:uppercase;padding:3px 10px;border-radius:999px;white-space:nowrap}`,
    `${S} .csp-bundle-badge.inline{position:static;margin-left:8px;vertical-align:middle}`,
    `${S} .csp-bundle-main{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0;width:100%;padding:10px 14px;box-sizing:border-box}`,
    `${S} .csp-bundle-radio{flex-shrink:0;width:18px;height:18px;border-radius:50%;border:2px solid #c9d1d9;box-sizing:border-box;display:flex;align-items:center;justify-content:center;background:#fff}`,
    `${S} .csp-bundle-tier.is-selected .csp-bundle-radio{border-color:${accent};background:${accent}}`,
    `${S} .csp-bundle-tier.is-selected .csp-bundle-radio::after{content:"✓";color:#fff;font-size:11px;font-weight:700;line-height:1}`,
    `${S} .csp-bundle-title{${typoCss("title", typo.title)}}`,
    `${S} .csp-bundle-save{display:inline-block;margin-left:8px;background:${accent};color:#fff;${typoCss("badge", typo.badge)};padding:2px 8px;border-radius:999px;vertical-align:middle;white-space:nowrap}`,
    `${S} .csp-bundle-sub{display:block;color:#39424d;${typoCss("subtitle", typo.subtitle)}}`,
    `${S} .csp-bundle-gift{display:block;width:100%;font-size:12.5px;font-weight:600;color:${accent};line-height:1.35;padding:6px 14px;background:${tokens.selectedBg};border-top:1px solid #e6eaee;border-radius:0 0 ${Math.max(0, tokens.radiusPx - 2)}px ${Math.max(0, tokens.radiusPx - 2)}px;box-sizing:border-box}`,
    `${S} .csp-bundle-variants{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}`,
    `${S} .csp-bundle-variants span{border:1px solid #d5dbe1;color:#5b6672;font-size:11.5px;font-weight:600;padding:2px 8px;border-radius:999px}`,
    `${S} .csp-bundle-variants span:first-child{border-color:#1c1c1e;color:#1c1c1e}`,
    // Build 58 (A2): the source quantity-breaks construct
    // renders its nested pickers as compact <select> rows —
    // recreate that formation (one row, groups side by side)
    // instead of flattening every option into wrapping
    // chips, which doubled the tier cards' height.
    `${S} .csp-bundle-variants--selects{display:flex;flex-wrap:nowrap;gap:6px;width:100%;padding:0 14px 8px 40px;margin-top:-2px;box-sizing:border-box}`,
    `${S} .csp-bundle-select{height:23px;max-width:50%;font-size:12.5px;font-weight:600;color:#1c1c1e;background:#fff;border:1px solid #d5dbe1;border-radius:6px;padding:0 4px;box-sizing:border-box}`,
    `${S} .csp-bundle-tier:has(> .csp-bundle-variants--selects) .csp-bundle-main{padding:8px 14px}`,
    // The price typography lives on the price BLOCK (the
    // element the editor treats as the price part), not only
    // on the <strong> inside it — the strong inherits it.
    `${S} .csp-bundle-price{flex-shrink:0;text-align:right;${typoCss("price", typo.price)}}`,
    ...(stacked ? [`${S} .csp-bundle-price strong{display:block}`] : []),
    stacked
      ? `${S} .csp-bundle-price s{display:block;color:#8b96a3;font-size:13px;font-weight:400;line-height:1.25}`
      : `${S} .csp-bundle-price s{margin-left:6px;color:#8b96a3;font-size:13px;font-weight:400}`,
    `${S} .csp-bundle-unit{display:block;font-size:11px;color:#8b96a3;font-weight:400}`,
    `${S} .csp-bundle-est{display:inline-block;margin-top:4px;background:#fef3c7;color:#92400e;font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;padding:2px 6px;border-radius:4px}`,
  ].join("\n");
  const anyFloating =
    tokens.badgeStyle === "floating" &&
    data.tiers.some((t) => t.highlightBadge);
  const tiersHtml = data.tiers
    .map((t, i) => {
      const badgeHtml = t.highlightBadge
        ? `<span class="csp-bundle-badge${tokens.badgeStyle === "inline" ? " inline" : ""}">${esc(t.highlightBadge)}</span>`
        : "";
      const floating = tokens.badgeStyle === "floating" ? badgeHtml : "";
      const inline = tokens.badgeStyle === "inline" ? badgeHtml : "";
      const priceHtml = t.price
        ? `<span class="csp-bundle-price" data-bundle-part="price"><strong>${esc(formatBundleMoney(t.price, data.currency, data.priceFormat))}</strong>${
            compareAtRenders(t.price, t.compareAtPrice)
              ? `<s>${esc(formatBundleMoney(t.compareAtPrice, data.currency, data.priceFormat))}</s>`
              : ""
          }${t.unitSuffix ? `<span class="csp-bundle-unit">${esc(t.unitSuffix)}</span>` : ""}${
            t.inferredPrice && !t.priceConfirmed
              ? `<span class="csp-bundle-est">Estimated — verify</span>`
              : ""
          }</span>`
        : "";
      // Build 58 (A2): a tier whose source pickers are
      // <select>s renders as a div (interactive content
      // cannot nest inside a <button>) with a compact
      // select row under its main row.
      const groups = t.nestedVariantGroups ?? [];
      const hasSelects = groups.length > 0;
      const openTag = hasSelects
        ? `<div role="button" tabindex="0" class="csp-bundle-tier${i === sel ? " is-selected" : ""}" data-bundle-tier data-csp-block="details:tier-${i}" aria-pressed="${i === sel}">`
        : `<button type="button" class="csp-bundle-tier${i === sel ? " is-selected" : ""}" data-bundle-tier data-csp-block="details:tier-${i}" aria-pressed="${i === sel}">`;
      const selectsHtml = hasSelects
        ? `<span class="csp-bundle-variants csp-bundle-variants--selects">${groups
            .map(
              (g) =>
                `<select class="csp-bundle-select" data-bundle-variant-select autocomplete="off" aria-label="Variant">${g.options
                  .map((o) => `<option${o === g.selected ? " selected" : ""}>${esc(o)}</option>`)
                  .join("")}</select>`,
            )
            .join("")}</span>`
        : "";
      return `${openTag}${floating}<span class="csp-bundle-main"><span style="display:flex;align-items:center;gap:8px;min-width:0"><span class="csp-bundle-radio" aria-hidden="true"></span><span><span class="csp-bundle-title" data-bundle-part="title">${esc(t.title)}</span>${
        t.discountBadge
          ? `<span class="csp-bundle-save">${esc(t.discountBadge)}</span>`
          : ""
      }${inline}${
        t.subtitle
          ? `<span class="csp-bundle-sub">${esc(t.subtitle)}</span>`
          : ""
      }${
        !hasSelects && t.nestedVariants.length > 0
          ? `<span class="csp-bundle-variants">${t.nestedVariants.map((v) => `<span>${esc(v)}</span>`).join("")}</span>`
          : ""
      }</span></span>${priceHtml}</span>${selectsHtml}${t.giftBar ? `<span class="csp-bundle-gift">${esc(t.giftBar)}</span>` : ""}${hasSelects ? "</div>" : "</button>"}`;
    })
    .join("");
  const headerHtml = data.header
    ? `<div class="csp-bundle-header"><span class="rule"></span><span class="txt">${esc(data.header)}</span><span class="rule"></span></div>`
    : "";
  // Tier selection + swatch sync (G6c, 2026-12-01): a buy-box
  // color pick broadcasts csp:color-change with the color
  // option's label; each tier's nested-variant line rewrites
  // its "<label>: <value>" segment to the picked color, the
  // way the source widget's per-tier variant pickers follow
  // the main picker. Plain page APIs only (serialized-code
  // discipline) — textContent, no setAttribute.
  const priceTable = data.tiers.map((t) => ({
    p: t.price ? formatBundleMoney(t.price, data.currency, data.priceFormat) : "",
    c: compareAtRenders(t.price, t.compareAtPrice)
      ? formatBundleMoney(t.compareAtPrice, data.currency, data.priceFormat)
      : "",
  }));
  // Build 51 (Step 3): the per-tier nested size, from the
  // same card evidence the verification probe reads
  // ("Size: XL" in the tier's title/subtitle/variant lines).
  const sizeTable = data.tiers.map((t) => {
    const text = [t.title, t.subtitle ?? "", ...t.nestedVariants].join(" ");
    const m = /Size:\s*([A-Za-z0-9]+)/i.exec(text);
    return m ? m[1] : "";
  });
  const totalHtml = data.showTotal
    ? `<div class="csp-bundle-total" data-bundle-total><span>${esc(data.totalLabel || "Total")}</span><strong data-bundle-total-price>${esc(priceTable[sel]?.p ?? "")}</strong></div>`
    : "";
  // STEP-V3 export notice: when an app owned the source
  // widget's pricing, the exported bundle carries a visible-
  // in-source notice that its totals were app-computed on the
  // source store and must be re-checked after import.
  const authorityNotice =
    data.pricingAuthority === "app_discount_priced"
      ? `<!-- pricing-authority: app_discount_priced — on the source store an app computed this bundle's prices/totals; verify the totals in the bundle app after import. -->`
      : "";
  // Build 51 (Step 3): the purchase-state controller. This
  // script is the ONE owner of the purchase selection
  // (tier + nested size): it holds the state, derives the
  // ONE projection (priceText / compareText / sizeText /
  // revision), paints the bundle's own surfaces, and
  // broadcasts the projection. Every other surface (main
  // price, sticky bar, size picker) is a pure projection:
  // it initializes from the owner when it mounts late
  // (subscribe fires immediately with the CURRENT
  // projection) and ignores stale revisions, so a late or
  // replayed update can never overwrite a newer selection.
  // Before this, each surface kept its own listener + the
  // bundle script wrote the total directly, the size picker
  // never followed tier changes, and a remounted sticky
  // showed the initial selection forever.
  const script = `<script>(function(){var r=document.currentScript.parentElement;if(!r)return;var prices=${JSON.stringify(priceTable)};var sizes=${JSON.stringify(sizeTable)};var ts=r.querySelectorAll('[data-bundle-tier]');var state={tier:${sel},size:sizes[${sel}]||"",revision:0};var subs=[];function projection(){var pr=prices[state.tier]||{p:"",c:""};return{tier:state.tier,priceText:pr.p,compareText:pr.c,sizeText:state.size,revision:state.revision};}function paint(){ts.forEach(function(x,xi){var on=xi===state.tier;x.classList.toggle('is-selected',on);x.setAttribute('aria-pressed',on?'true':'false');});var st=ts[state.tier];if(st&&state.size){st.querySelectorAll('select[data-bundle-variant-select]').forEach(function(sl){for(var oi=0;oi<sl.options.length;oi++){if(sl.options[oi].text===state.size){sl.selectedIndex=oi;break;}}});}r.setAttribute('data-csp-selected-tier',String(state.tier));var tp=r.querySelector('[data-bundle-total-price]');var pr=prices[state.tier];if(tp&&pr&&pr.p)tp.textContent=pr.p;}function emit(){var p=projection();for(var i=0;i<subs.length;i++){try{subs[i](p);}catch(e){}}document.dispatchEvent(new CustomEvent('csp:bundle-tier-change',{detail:p}));}function select(tier,size){if(typeof tier==='number')state.tier=tier;if(typeof size==='string'&&size)state.size=size;if(typeof tier==='number'&&sizes[tier])state.size=sizes[tier];state.revision++;paint();emit();}window.__cspPurchase={selectTier:function(i){select(i);},selectSize:function(sz){select(undefined,sz);},current:projection,subscribe:function(fn){subs.push(fn);fn(projection());},revision:function(){return state.revision;}};ts.forEach(function(b,bi){b.addEventListener('click',function(){window.__cspPurchase.selectTier(bi);});if(b.tagName!=='BUTTON'){b.addEventListener('keydown',function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();window.__cspPurchase.selectTier(bi);}});}});document.addEventListener('csp:color-change',function(e){var d=e&&e.detail;if(!d||!d.name||!d.label)return;var needle=(String(d.label)+':').toLowerCase();r.querySelectorAll('.csp-bundle-variants span').forEach(function(s){var t=s.textContent;var i=t.toLowerCase().indexOf(needle);if(i<0)return;var v=i+needle.length;var end=t.indexOf('\\u00B7',v);if(end<0)end=t.length;var seg=t.slice(v,end);var trimmed=seg.trim();if(!trimmed)return;s.textContent=t.slice(0,v)+seg.replace(trimmed,String(d.name))+t.slice(end);});});emit();})();</script>`;
  return `${authorityNotice}<div id="${esc(scope)}" class="csp-bundle" data-csp-bundle data-csp-selected-tier="${sel}"><style>${css}</style>${headerHtml}<div class="csp-bundle-tiers${anyFloating ? " has-floating" : ""}">${tiersHtml}</div>${totalHtml}${script}</div>`;
}

/** The standalone HTML export's bundle fragment (fixed scope id). */
export function bundleStandaloneHtml(data: BundleData): string {
  return bundleCustomLiquid(data, { scopeId: "bundle-clone" });
}
