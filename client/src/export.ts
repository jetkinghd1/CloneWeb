// Export builders: turn the form + module selection into (a) a Shopify
// template JSON whose sections are custom-liquid blocks carrying generated
// HTML, and (b) a standalone preview HTML page using the same markup.
// Pure functions — the self-check panel exercises these directly.

import {
SHOPIFY_MAP,
ambientVideoForPoster,
beforeAfterImages,
blockHidden,
buyBoxBenefits,
colorSwatchType,
countdownModelFromForm,
detailsBlockOrder,
detailsBlockPresent,
focusPosition,
galleryImages,
genericBlocksFor,
type GenericBlockForm,
headingHighlightFor,
headingPxFor,
headingRecordFor,
headingSegmentsFor,
headingTextFor,
imageIndexForColor,
includedImages,
includedVideos,
isVideoMediaUrl,
moduleStyleFor,
normalizeHex,
pageLabels,
parseEvidence,
playerForVideo,
recordTypographyCss,
galleryValues,
libraryValuesFor,
sizeChartFor,
splitHeadingHighlight,
templateFileName,
textBlockCssFor,
trustItemsFor,
useCaseImage,
videoEmbedUrl,
type CloneForm,
type PreservedSectionForm,
type ModuleState,
  SUBSUMING_MODULE_IDS,
  UNKNOWN_ACCENT_HEX,
} from "./clone-shared";
import { applyVideoPlaybackContract } from "./video-playback";
import { iconDef, slotIconHtml } from "./icons";
import { formatPriceDisplay, normalizePricePair } from "./price-format";
import { BUILD_ID } from "./build-info";
import { bundleStandaloneHtml } from "./modules/bundle/exporter";
import { bundleDataFromForm, selectedTierIndex } from "./modules/bundle/schema";
import { purifyBundleHtml } from "./modules/bundle/purify";
import { countdownStandaloneHtml } from "./modules/countdown/exporter";

// Inert comment stamped at the top of each generated section naming the
// Shopify construct the module mirrors (section/block type), so the
// exported file itself documents the mapping.
function constructComment(moduleLabel: string): string {
  const row = SHOPIFY_MAP.find((r) => r.module === moduleLabel);
  return row
    ? `<!-- Clone Studio Pro · Shopify construct: ${esc(row.construct)} -->`
    : "";
}

const MODULE_LABEL: Record<string, string> = {
  gallery: "Gallery",
  product_details: "Product Details",
  trust_marquee: "Dải chữ chạy tin cậy",
  promo_banner: "Banner khuyến mãi đầu trang",
  testimonials: "Carousel trích dẫn ngắn",
  upsell: "Thẻ bán chéo trong khung mua",
  countdown: "Dải đếm ngược & cam kết",
  generic_block: "Generic block (chưa nhận diện)",
  intro: "Giới thiệu mở đầu",
  difference: "Khác biệt Before / After",
  features: "Tính năng nổi bật",
  use_cases: "Dùng cho ai",
  ugc: "Thư viện UGC",
  reviews: "Reviews theo nghề",
  stats: "Số liệu nổi bật",
  sale_banner: "Banner khuyến mãi",
  comparison: "Bảng so sánh",
  expert: "Chuyên gia khuyên dùng",
  ebook: "Tặng eBook",
  guarantee: "Cam kết & giao hàng",
  faq: "Câu hỏi thường gặp",
  cta: "Kêu gọi mua cuối trang",
  sticky_bar: "Thanh mua dính",
  footer: "Chân trang & newsletter",
};

export interface ExportOptions {
  showImageFrames: boolean;
  showVideoFrame: boolean;
  // Đợt 2: set by the editor canvas's buildShadowPreview call —
  // the editor keeps unresolvable use-case slides as assignable
  // frames (the old React Preview's inEditor behaviour), while
  // storefront surfaces drop them (an empty slide in the
  // carousel is a critical display defect).
  editorCanvas?: boolean;
  // Đợt 2: set internally by buildShadowPreview — marks the
  // in-app shadow surfaces (editor canvas + previews) as opposed
  // to a true export document, where the frames toggle governs.
  shadowSurface?: boolean;
}

/** Build 74 (WS1, ruling F5): a card grid's desktop track
 *  count is capped at the ITEM count — a 1-card section in
 *  a repeat(3,1fr) grid shrinks the card to a third of the
 *  section (the Stepprs eBook-family defect). */
export function cappedRepeat(maxCols: number, count: number): string {
  const n = Math.max(1, Math.min(maxCols, Math.max(1, count)));
  return `repeat(${n},1fr)`;
}

export function esc(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function money(form: CloneForm, value: string): string {
  // Item 5: when the analysis extracted the source's own price
  // display format, prices render in that format ("526.000₫");
  // without it, formatPriceDisplay keeps the legacy convention.
  return formatPriceDisplay(value, form.currency, form.priceFormat ?? null);
}

/** Build 49 (B49-10): the bundle's INITIAL display state. When
 *  the draft's selected tier carries a TOTAL price (its price
 *  exceeds the single-unit price at qty > 1 — a per-unit tier
 *  price stays below it), the buy-box price and the sticky bar
 *  initialize from that tier, not from the tier-1 product
 *  price: the source page loads with that tier pre-selected
 *  and its price showing. Per-unit-priced bundles (Stepprs:
 *  tier "2 Pairs" priced 35.70 against a 42 unit price) keep
 *  the product price — their tier price is per pair, not a
 *  total. Display state only; checkout pricing stays
 *  app-owned. */
export function selectedTierTotal(form: CloneForm): { price: string; compareAtPrice: string } | null {
  try {
    const data = bundleDataFromForm(form);
    if (data.tiers.length === 0) return null;
    const tier = data.tiers[selectedTierIndex(data.tiers)];
    if (!tier || !tier.selected) return null;
    const tp = Number(String(tier.price).replace(/[^0-9.]/g, ""));
    const up = Number(String(form.price ?? "").replace(/[^0-9.]/g, ""));
    if (!Number.isFinite(tp) || tp <= 0) return null;
    if (tier.qty > 1 && Number.isFinite(up) && tp <= up) return null;
    return { price: tier.price, compareAtPrice: tier.compareAtPrice || "" };
  } catch {
    return null;
  }
}

/** Build 51 (B1): the selected tier's DISPLAYED price — the
 *  one runtime source of truth every price surface reads.
 *  The bundle section prints the tier card's price as its
 *  total; the sticky bar must print the same value. The
 *  sticky previously read selectedTierTotal(), whose
 *  per-unit guard privately re-derived a different answer
 *  (CloudSole sticky $29.99 vs tier $26.99; Stepprs $27.00
 *  vs $22.95 — the ONLY failing axis on both pages while
 *  pressed/selected/total/size agreed). No guard here: the
 *  tier's displayed price IS the price, by the same rule
 *  the bundle surface itself renders by. */
export function selectedTierPrice(
  form: CloneForm,
): { price: string; compareAtPrice: string } | null {
  try {
    const data = bundleDataFromForm(form);
    if (data.tiers.length === 0) return null;
    const tier = data.tiers[selectedTierIndex(data.tiers)];
    if (!tier || !tier.price) return null;
    return { price: tier.price, compareAtPrice: tier.compareAtPrice || "" };
  } catch {
    return null;
  }
}

/** Build 49 (B49-10): the size the selected tier's nested
 *  variants name ("#1 — Color: Orange · Size: XS") — the
 *  picker's initial selection, so the buy box opens in the
 *  same state the source widget shows. */
export function selectedTierSize(form: CloneForm): string {
  try {
    const data = bundleDataFromForm(form);
    const tier = data.tiers[selectedTierIndex(data.tiers)];
    if (!tier || !tier.selected) return "";
    for (const v of tier.nestedVariants) {
      const m = /size:\s*([^·|]+)/i.exec(v);
      if (m && m[1]!.trim()) return m[1]!.trim();
    }
    return "";
  } catch {
    return "";
  }
}

// Empty media slots export as PLAIN soft-coloured tiles with no text
// inside (the user's chosen look); an HTML comment right before the
// tile keeps the frame identifiable in the template code so it can
// still be found and replaced in the Theme Editor.
function frame(label: string, ratio = "4/3"): string {
  return `<!-- Image placeholder — ${esc(label)} --><div style="background:#e8edf2;border-radius:10px;aspect-ratio:${ratio}"></div>`;
}

function videoFrame(): string {
  return `<!-- Video placeholder — 16:9 --><div style="background:#e8edf2;border-radius:10px;aspect-ratio:16/9"></div>`;
}

// THE clone-wide media frame for the generated outputs, mirroring
// the app preview's AdaptiveMediaFrame: a full-width wrapper whose
// aspect starts at the fallback and ADAPTS to the media's own
// format via ADAPT_SCRIPT (the source pages build their frames from
// the media's intrinsic size — Dawn's media--adapt / ratio wrappers
// — so a square, portrait or landscape video shows IN FULL). The
// media inside is stretched over the whole frame (absolute inset 0,
// w/h 100%) with object-fit: cover as the guarantee: it always fills
// the frame edge-to-edge, no letterbox, pillarbox or inset gap. The
// poster (the video's own thumbnail, same aspect) seeds the ratio
// before the video's metadata arrives.
function adaptFrameHtml(
  mediaHtml: string,
  fallbackRatio: string,
  posterUrl?: string,
): string {
  const poster = posterUrl
    ? ` data-adapt-poster="${esc(posterUrl)}"`
    : "";
  return `<div data-adapt-frame${poster} style="position:relative;width:100%;aspect-ratio:${fallbackRatio};overflow:hidden;border-radius:10px;background:#000">${mediaHtml}</div>`;
}

// Wires every [data-adapt-frame] in the document once (idempotent —
// modules that emit frames include it, the first copy wins): poster
// estimate first, the media's own intrinsic size when it loads.
const ADAPT_SCRIPT = `<script>(function(){if(window.__cspAdapt)return;window.__cspAdapt=1;function wire(){document.querySelectorAll('[data-adapt-frame]').forEach(function(w){if(w.__cspWired)return;w.__cspWired=1;var apply=function(nw,nh){if(nw>0&&nh>0)w.style.aspectRatio=nw+'/'+nh;};var poster=w.getAttribute('data-adapt-poster');if(poster){var pi=new Image();pi.onload=function(){apply(pi.naturalWidth,pi.naturalHeight);};pi.src=poster;}var v=w.querySelector('video');if(v){if(v.videoWidth>0)apply(v.videoWidth,v.videoHeight);v.addEventListener('loadedmetadata',function(){apply(v.videoWidth,v.videoHeight);});}var im=w.querySelector('img');if(im){if(im.naturalWidth>0)apply(im.naturalWidth,im.naturalHeight);im.addEventListener('load',function(){apply(im.naturalWidth,im.naturalHeight);});}});}if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',wire);else wire();})();</script>`;

const ADAPT_MEDIA_STYLE =
  "position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block";

// Click-to-play wiring for exported file-video players (idempotent,
// first copy wins): a click on a [data-video-play] button swaps the
// frame's poster for a real <video> WITH the full native control
// bar — play/pause, elapsed/total time, mute toggle, fullscreen,
// progress — starting playback immediately (the play() call below
// is the click's own playback start, never a page-load autoplay),
// with the loop/muted behaviour the source player declared.
const VIDEO_PLAY_SCRIPT = `<script>(function(){if(window.__cspVideoPlay)return;window.__cspVideoPlay=1;document.addEventListener('click',function(e){var b=e.target.closest('[data-video-play]');if(!b)return;var f=b.closest('[data-click-video]');if(!f)return;var v=document.createElement('video');v.src=f.getAttribute('data-click-video');v.controls=true;v.playsInline=true;v.setAttribute('playsinline','');v.style.cssText='position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;background:#000';f.innerHTML='';f.appendChild(v);var p=v.play();if(p&&p.catch)p.catch(function(){});});})();</script>`;

// A PLAYABLE file video always renders as poster + orange play
// button, and the click swaps in a controlled <video> that plays
// in place (the full native bar: play/pause, time, mute,
// fullscreen, progress). It never autoplays — the ambient
// construct (ambientVideoHtml) is the separate decorative case.
// Playback uses the app's DEFAULT
// player configuration only — the analyzer sanitized the source
// players down to URL + poster (pipeline Step 2), so no source
// loop/muted/autoplay attribute exists in the data to apply.
function sourceVideoHtml(
  form: CloneForm,
  src: string,
  poster: string | undefined,
  accent: string,
): string {
  const player = playerForVideo(form, src, poster);
  const effPoster = poster?.trim() || player?.poster || "";
  // Build 60 (B60-2): a player the source was OBSERVED
  // playing ambiently renders the ambient construct, not
  // the click-to-play frame — the mode is measured IR
  // (BehaviorProbe facts), not a markup guess.
  if (player?.playbackMode === "ambient_autoplay") {
    return ambientVideoHtml(src, effPoster);
  }
  const inner = `${effPoster ? `<img src="${esc(effPoster)}" alt="" loading="lazy" style="${ADAPT_MEDIA_STYLE}">` : ""}<button type="button" data-video-play aria-label="Play video" style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:60px;height:60px;border-radius:50%;border:0;background:${accent};cursor:pointer;display:flex;align-items:center;justify-content:center;box-shadow:0 6px 20px rgba(0,0,0,.35);z-index:2"><svg viewBox="0 0 24 24" style="width:28px;height:28px;fill:#fff;margin-left:3px"><path d="M8 5v14l11-7z"/></svg></button>`;
  const frame = adaptFrameHtml(inner, "16/9", effPoster || undefined);
  const wired = frame.replace(
    "data-adapt-frame",
    `data-adapt-frame data-click-video="${esc(src)}"`,
  );
  return wired + ADAPT_SCRIPT + VIDEO_PLAY_SCRIPT;
}

// Ambient (decorative) video for the exported surfaces: the intro's
// assigned media is a video's POSTER still (the analyzer's
// decorative-media representation), and the construct the user ruled
// (2026-11-27) is the video itself playing silently in place —
// autoplay + muted + loop + playsinline, with NO player chrome: no
// play button, no controls, no control bar, no click-to-play wiring.
// Ambient playback bootstrap for the exported surfaces: the
// `autoplay` attribute alone is silently ignored wherever autoplay
// policy blocks it (embedded shells, low-engagement browsers), and
// the frame then freezes on its poster forever — so, exactly like
// the source pages' own JS-driven constructs, start playback
// programmatically: muted property + play() on load, a retry when
// the frame scrolls into view, and a one-time first-interaction
// unlock when the browser still refuses.
const AMBIENT_PLAY_SCRIPT = `<script>(function(){if(window.__cspAmbient)return;window.__cspAmbient=1;function attempt(v){if(!v.paused)return;try{var p=v.play();if(p&&p.catch)p.catch(function(){arm(v);});}catch(e){arm(v);}}function arm(v){if(v.__cspUnlock)return;v.__cspUnlock=1;document.addEventListener('pointerdown',function(){attempt(v);},{once:true});document.addEventListener('keydown',function(){attempt(v);},{once:true});}function wire(){document.querySelectorAll('video[data-ambient-video]').forEach(function(v){if(v.__cspAmbientWired)return;v.__cspAmbientWired=1;v.muted=true;attempt(v);var retry=function(){if(v.paused)attempt(v);};v.addEventListener('loadeddata',retry);v.addEventListener('canplay',retry);[400,1200,2500].forEach(function(ms){setTimeout(retry,ms);});v.addEventListener('error',function(){if(v.__cspReloaded){arm(v);return;}v.__cspReloaded=1;var s=v.currentSrc||v.getAttribute('src');if(s){v.src=s;v.load();attempt(v);}});if(typeof IntersectionObserver!=='undefined'){var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting){attempt(v);io.disconnect();}});},{threshold:0.25});io.observe(v);}});}if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',wire);else wire();})();</script>`;

function ambientVideoHtml(src: string, poster: string): string {
  const inner = `<video src="${esc(src)}" poster="${esc(poster)}" data-ambient-video="intro" autoplay muted loop playsinline preload="auto" style="${ADAPT_MEDIA_STYLE};background:#000"></video>`;
  return adaptFrameHtml(inner, "16/9", poster) + ADAPT_SCRIPT + AMBIENT_PLAY_SCRIPT;
}

// Real video block for an extracted/included video link: YouTube & Vimeo
// become proper iframe embeds (autoplay/muted/loop/no-controls params),
// direct files become an autoplay muted looping <video> with NO
// controls, and anything else degrades to a labelled link block.
function videoEmbedHtml(form: CloneForm): string | null {
  const v = includedVideos(form)[0];
  if (!v) return null;
  const embed = videoEmbedUrl(v.url, v.kind);
  if (v.kind === "youtube" || v.kind === "vimeo" || v.kind === "embed") {
    return `<div style="position:relative;aspect-ratio:16/9;border-radius:10px;overflow:hidden;background:#000"><iframe src="${esc(embed)}" title="Product video" style="position:absolute;inset:0;width:100%;height:100%;border:0" loading="lazy" allow="accelerometer;autoplay;encrypted-media;picture-in-picture" allowfullscreen></iframe></div>`;
  }
  if (v.kind === "file") {
    // The file player: poster + orange play button with
    // click-to-play and the full native control bar (play/pause,
    // time, mute, fullscreen, progress) — never autoplay, even
    // when the source player declared it. The frame keeps the
    // clone-wide adapt behaviour (the video's own aspect).
    return sourceVideoHtml(
      form,
      v.url,
      v.poster?.trim() || undefined,
      normalizeHex(form.accentHex, UNKNOWN_ACCENT_HEX),
    );
  }
  return `<div style="border:1px solid #ddd;border-radius:10px;padding:14px;text-align:center"><a href="${esc(v.url)}" target="_blank" rel="noopener">▶ Watch the product video</a></div>`;
}

// Section wrapper honouring the module's "Kiểu section" settings:
// the background colour and top/bottom padding go on a full-width
// outer band, the text alignment on it too, and the content keeps the
// app's centered 1100px column inside.
function sectionWrap(form: CloneForm, id: string, inner: string, opts?: { container?: boolean; padVars?: { topPx: number; bottomPx: number }; containerMaxPx?: number }): string {
  const st = moduleStyleFor(form, id);
  const bg = st.bg.trim() ? `background:${esc(st.bg.trim())};` : "";
  // Measured section padding (Handoff 3B, Việc 2): when the IR
  // carries the source section's own padding, it is stamped as
  // --sec-pt / --sec-pb on the wrapper and the inner padding
  // reads the vars — the section's chrome follows its own
  // measurement instead of the module-style default.
  const padVars = opts?.padVars
    ? `--sec-pt:${opts.padVars.topPx}px;--sec-pb:${opts.padVars.bottomPx}px;`
    : "";
  const padTop = opts?.padVars ? "var(--sec-pt)" : `${st.padTop}px`;
  const padBottom = opts?.padVars ? "var(--sec-pb)" : `${st.padBottom}px`;
  // data-csp-module stamps the section so layout verification
  // (verify:layout) can name the module a defect belongs to
  // instead of describing page regions in prose.
  // container-type:inline-size makes THIS section the container
  // its constructs' @container rules respond to (đợt 1, 2026-11-30):
  // a module's layout mode follows the width of the box it is
  // actually rendered in — the standalone page (box = viewport),
  // an embedded preview, the verification page — never the
  // surrounding window. Breakpoint values are unchanged from
  // the @media era, so full-width rendering is identical.
  // The section padding lives on the INNER div, never on the
  // container itself: @container measures the container's
  // content box, so 16px of side padding on the container would
  // shift every threshold by +32px against the source page's
  // viewport breakpoints (Gemini cross-check, 2026-11-30).
  // opts.container === false renders the same wrapper WITHOUT
  // container-type — for the section whose content is a
  // position:fixed layer (the sticky ATC bar): containment
  // makes the wrapper a containing block for fixed descendants
  // in spec terms, which would pin the layer to the section
  // instead of the viewport in engines that implement it.
  // Đợt 2 (2026-11-30): the container moved OFF the sections
  // onto ONE named page wrapper (.csp-page, stamped by
  // buildPreviewBodyHtml / the ShadowPreviewHost). Per-section
  // containers let nested wrappers shadow each other and made
  // layout mode depend on which surface assembled the page;
  // with a single named container, every @container csp-page
  // rule answers to the page box on every surface. Fixed layers
  // are hoisted OUT of the wrapper by hoistFixedLayers, so no
  // section needs a container exemption anymore (the opts
  // parameter stays for call-site compatibility).
  void opts;
  // Build 48 (B2/Q1): the module's top-level source section,
  // when the draft recorded one — the geometry probe groups
  // clone sub-regions by this identity.
  const srcSec = form.sectionSourceIds?.[id];
  const srcSecAttr = srcSec ? ` data-source-section-id="${esc(srcSec)}"` : "";
  // Build 65 (WS1): the buy-box root carries the t0 rest-state
  // contract (integer indices as JSON) for cspRestStateBoot.
  const restAttr =
    id === "product_details" && form.restState
      ? ` data-csp-rest="${esc(JSON.stringify(form.restState))}"`
      : "";
  return `<div data-csp-module="${esc(id)}"${srcSecAttr}${restAttr} style="${bg}${padVars}text-align:${st.align}"><div style="max-width:${opts?.containerMaxPx && opts.containerMaxPx > 0 ? `${Math.round(opts.containerMaxPx)}px` : "1100px"};margin:0 auto;padding:${padTop} 16px ${padBottom};font-family:system-ui,sans-serif;color:#1c1c1e;font-size:16px;line-height:1.55">${inner}</div></div>`;
}
// Section heading at the module's configured desktop title size,
// weight and line-height (defaults reproduce the measured sample
// spec: h0 headings at 42px / 700 / 1.3). The Heading sub-section's
// own settings win: a code override replaces the generated heading,
// a text override replaces the words, and the heading spacing
// (headPadTop/headPadBottom) becomes its margins.
const h2s = (form: CloneForm, section: string, text: string) => {
  // The tree's eye on the Heading sub-section removes the heading
  // from every export surface.
  if (blockHidden(form, `${section}:heading`)) return "";
  const codeOv = form.codeOverrides?.[`${section}:heading`];
  if (codeOv) return codeOv;
  const st = moduleStyleFor(form, section);
  const override = form.moduleHeadings?.[section]?.trim();
  const shown = override ? override : text;
  const color = st.titleColor?.trim() ? `color:${esc(st.titleColor.trim())};` : "";
  const align = st.align && st.align !== "left" ? `text-align:${st.align};` : "";
  const mt = st.headPadTop != null ? `${st.headPadTop}px` : "0";
  const mb = st.headPadBottom != null ? `${st.headPadBottom}px` : "14px";
  const hiColor = st.highlightColor?.trim() || normalizeHex(form.accentHex, UNKNOWN_ACCENT_HEX);
  // The analyzer's heading record (2026-11-27): the heading renders
  // as its own segments — each highlight span in its own resolved
  // colour/style — and a fluid source size keeps its expression.
  const record = headingRecordFor(form, section);
  const recTypo = recordTypographyCss(record);
  const segs = record ? headingSegmentsFor(form, section, shown) : null;
  let inner: string;
  if (segs && segs.some((s) => s.span)) {
    inner = segs
      .map((s) => {
        if (!s.span) return esc(s.text);
        const sp = s.span;
        const bits: string[] = [];
        if (sp.gradient) {
          bits.push(`background:${esc(sp.gradient)}`);
          bits.push("-webkit-background-clip:text");
          bits.push("background-clip:text");
          bits.push("color:transparent");
        } else {
          bits.push(`color:${esc(st.highlightColor?.trim() ? hiColor : sp.color || hiColor)}`);
          if (sp.background) bits.push(`background:${esc(sp.background)}`);
        }
        if (sp.weight > 0 && sp.weight !== (st.titleWeight ?? 800)) {
          bits.push(`font-weight:${sp.weight}`);
        }
        if (sp.italic) bits.push("font-style:italic");
        return `<span style="${bits.join(";")}">${esc(s.text)}</span>`;
      })
      .join("");
  } else {
    // The segment the source page itself highlighted (extracted from
    // its heading markup) renders in the highlight colour — the
    // editor's Title-group highlight colour when set, else the accent.
    const seg = splitHeadingHighlight(shown, headingHighlightFor(form, section));
    inner = seg
      ? `${esc(seg[0])}<span style="color:${esc(hiColor)}">${esc(seg[1])}</span>${esc(seg[2])}`
      : esc(shown);
  }
  const fontSize = recTypo.fontSizeRaw ?? `${st.titlePxDesktop}px`;
  const extra = [
    recTypo.letterSpacing ? `letter-spacing:${esc(recTypo.letterSpacing)};` : "",
    recTypo.textTransform ? `text-transform:${esc(recTypo.textTransform)};` : "",
    recTypo.fontFamily ? `font-family:${esc(recTypo.fontFamily)};` : "",
  ].join("");
  return `<h2 data-csp-block="${section}:title" style="font-size:${fontSize};${color}${align}${extra}line-height:${st.titleLineHeight ?? 1.2};margin:${mt} 0 ${mb};font-weight:${st.titleWeight ?? 800}">${inner}</h2>`;
}

// Editor selection stamps (đợt 2): generated headings carry
// data-csp-block="<module>:title" from h2s itself; a user's code
// override owns its own markup and is returned unstamped.


// Page header strip for the exports, mirroring the sample page's own
// header: menu icon left, the store logo CENTERED (the logo image
// when one is set, the brand name as bold text when it is not — never
// a broken frame), search + cart icons right. Rendered at the very
// top of the exported page (directly under the announcement marquee
// section when that module is enabled and renders first).
function headerHtml(form: CloneForm): string {
  const accent = normalizeHex(form.accentHex, UNKNOWN_ACCENT_HEX);
  const icon =
    "width:22px;height:22px;flex:none;color:#1c1c1e;display:block";
  const center = form.logoUrl.trim()
    ? `<img src="${esc(form.logoUrl)}" alt="${esc(form.brand || "Store logo")}" style="height:36px;width:auto;max-width:220px;object-fit:contain;display:block">`
    : `<span style="font-size:20px;font-weight:800;color:${accent};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(form.brand || "Brand")}</span>`;
  return `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;background:#fff;border-bottom:1px solid #e6eaee;padding:10px 16px;font-family:system-ui,sans-serif"><span style="display:flex;width:64px;align-items:center"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" style="${icon}"><path d="M4 7h16M4 12h16M4 17h16"/></svg></span><span style="display:flex;flex:1;min-width:0;align-items:center;justify-content:center">${center}</span><span style="display:flex;width:64px;align-items:center;justify-content:flex-end;gap:14px"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" style="${icon}"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/></svg><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="${icon}"><path d="M6 8h15l-1.5 9h-12z"/><path d="M6 8 5.2 3.8A1 1 0 0 0 4.2 3H2"/><circle cx="9" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/></svg></span></div>`;
}

// ---------------------------------------------------------------------
// Self-contained interactive blocks. Clone Studio Pro does NOT copy the
// source store's theme code, CSS or JS (that code belongs to the source
// store / its theme author). Instead it generates fresh, equivalent,
// dependency-free implementations from the extracted structure — the
// markup, <style> and <script> below are written for this app and work
// as-is inside a Shopify custom-liquid section (Dawn / Horizon) or in a
// standalone HTML file.
// ---------------------------------------------------------------------

/** Per-color gallery sets resolved against the gallery's own
 *  image list (build 10 swatch sync). Returns null unless at
 *  least two DISTINCT sets resolve onto real slides — anything
 *  less and the gallery stays one shared set. A slide in no set
 *  is shared (visible under every color). */
export function galleryColorSets(
  form: CloneForm,
  imgs: { url: string; sourceUrl?: string }[],
): { names: string[]; perSlide: number[][]; defaultSet: number } | null {
  const sets = (form.colorGallery ?? []).filter(
    (s) => s.color.trim() && s.images.length > 0,
  );
  if (sets.length < 2) return null;
  const perSlide: number[][] = imgs.map(() => []);
  sets.forEach((set, si) => {
    const setIds = new Set(set.images.flatMap((u) => mediaIdentitiesOf(u)));
    imgs.forEach((im, ii) => {
      const ids = mediaIdentitiesOf(im.url);
      if (im.sourceUrl) ids.push(...mediaIdentitiesOf(im.sourceUrl));
      if (ids.some((id) => setIds.has(id))) perSlide[ii]?.push(si);
    });
  });
  const resolved = new Set(perSlide.flat());
  if (resolved.size < 2) return null;
  // Build 50 (S3, Steppillow amendment): variant-image sets
  // are not gallery partitions. The thumbnail signature is
  // THREE OR MORE color sets where at most one carries >=2
  // slides (one real set + per-variant single shots: 5/1/1/1)
  // — partitioning on those collapsed the clone gallery to
  // the default color's first image while the source gallery
  // is one shared set of 8. Two-set galleries partition even
  // at 1/1 (each color genuinely owns its image), and so do
  // 3+ sets when at least two are rich.
  if (sets.length >= 3) {
    const richSets = sets.filter(
      (_set, si) => perSlide.filter((owners) => owners.includes(si)).length >= 2,
    );
    if (richSets.length < 2) return null;
  }
  const names = sets.map((s) => s.color);
  // Default Variant Fidelity (Reset 2B item 1): the gallery
  // opens on the source's default color's set when the IR names
  // one; the first-slide rule remains only as the unmeasured
  // fallback.
  const wanted = (form.defaultColorName ?? "").trim().toLowerCase();
  const byDefault = wanted
    ? names.findIndex((n) => n.trim().toLowerCase() === wanted)
    : -1;
  return {
    names,
    perSlide,
    defaultSet: byDefault >= 0 ? byDefault : (perSlide[0]?.[0] ?? 0),
  };
}

function galleryCarouselHtml(form: CloneForm, opts: ExportOptions): string {
  const accent = normalizeHex(form.accentHex, UNKNOWN_ACCENT_HEX);
  // Only the product's own gallery images — page graphics extracted
  // from elsewhere on the source page never enter the product slider.
  const imgs = galleryImages(form);
  // The Media Slider renders from its {% schema %} values (the ONE
  // resolver, galleryValues) — the same values the Right Inspector
  // edits and the OS 2.0 template JSON carries: presentation,
  // icons, desktop pagination (this standalone document is the
  // desktop rendering), aspect, fit, radius, thumbnails, padding.
  const gv = galleryValues(form);
  const fit = gv.media_fit === "contain" ? "contain" : "cover";
  const radius =
    typeof gv.media_radius === "number"
      ? Math.max(0, Math.min(32, gv.media_radius))
      : 12;
  const aspectRaw = String(gv.aspect_ratio ?? "adapt");
  // Build 56 (R3 restored): with no explicit schema
  // aspect, the gallery frame follows the source's
  // MEASURED slide box (buyBoxSlide IR from the geometry
  // map) instead of the square default — a 715x653 Dawn
  // slide renders 715/653, not 1/1. An explicit schema
  // aspect still wins (it is a user/inspector choice, not
  // a default).
  const aspect =
    aspectRaw === "adapt"
      ? form.buyBoxSlide
        ? `${form.buyBoxSlide.w}/${form.buyBoxSlide.h}`
        : "1/1"
      : aspectRaw;
  const pagination = String(gv.slideshow_controls_style ?? "dots");
  const mPagination = String(gv.slideshow_mobile_controls_style ?? "dots");
  const iconsStyle = String(gv.icons_style ?? "arrow");
  const glyphs: Record<string, [string, string]> = {
    arrow: ["←", "→"],
    chevron: ["‹", "›"],
    arrows_large: ["←", "→"],
    chevron_large: ["‹", "›"],
  };
  const [gPrev, gNext] = glyphs[iconsStyle] ?? ["←", "→"];
  const largeIcons = iconsStyle.endsWith("_large");
  const pad = (k: string) =>
    typeof gv[k] === "number" ? (gv[k] as number) : 0;
  const wrapPad = `padding:${pad("padding-block-start")}px ${pad("padding-inline-end")}px ${pad("padding-block-end")}px ${pad("padding-inline-start")}px`;
  // Sticky buy-box gallery (desktop, 2026-11-29): the media
  // column pins while the longer details column scrolls, and
  // releases at the buy box's end — a layout BEHAVIOUR of the
  // media block, carried by its own schema setting
  // (sticky_gallery, default on) so it applies identically in
  // the canvas, the previews and the Shopify export. Mobile
  // stacks the columns, where the rule is disabled by the
  // min-width media query.
  // Sticky moved OUT of the wrap (build-36 round, Mục A): the
  // pinning element is now the buy-box row's gallery column
  // itself (see the page assembly), so the column's BOX is its
  // content height — the source's measured geometry (its media
  // column reads ~0.30 of the module height while the details
  // column runs full height; a stretched wrap made the clone's
  // columns read 1.00). The sticky_gallery setting now gates
  // the assembly-level rule instead of this wrap.
  const stickyCss = "";
  if (imgs.length === 0) {
    return opts.showImageFrames
      ? frame(
          "Main buy box: No image yet — analyze a source page link",
          "1/1",
        )
      : "";
  }
  // --- Grid presentation (the schema's Grid group) ----------------
  if (gv.media_presentation === "grid") {
    const two = gv.media_columns === "two";
    const gap = typeof gv.image_gap === "number" ? (gv.image_gap as number) : 0;
    const cells = imgs
      .map(
        (im, i) =>
          `<img src="${esc(im.url)}"${mediaAttrsFor(form, im.url, GALLERY_SIZES)} alt="${esc(im.alt || form.productName)}" loading="lazy" draggable="false" style="width:100%;aspect-ratio:${aspect};object-fit:${fit};border-radius:${radius}px;display:block${two && gv.large_first_image === true && i === 0 ? ";grid-column:span 2" : ""}">`,
      )
      .join("");
    return `${stickyCss}<div class="cspg-wrap" style="${wrapPad}"><div data-gallery data-gallery-mode="grid" style="display:grid;grid-template-columns:${two ? "1fr 1fr" : "1fr"};gap:${gap}px">${cells}</div></div>`;
  }
  if (imgs.length === 1) {
    const im = imgs[0];
    if (!im) return "";
    return `${stickyCss}<div class="cspg-wrap" style="${wrapPad}"><img src="${esc(im.url)}"${mediaAttrsFor(form, im.url, GALLERY_SIZES)} alt="${esc(im.alt || form.productName)}" style="width:100%;aspect-ratio:${aspect};object-fit:${fit};border-radius:${radius}px;display:block"></div>`;
  }
  const colorSets = galleryColorSets(form, imgs);
  const inDefaultSet = (k: number): boolean =>
    !colorSets ||
    (colorSets.perSlide[k]?.length ?? 0) === 0 ||
    (colorSets.perSlide[k]?.includes(colorSets.defaultSet) ?? false);
  const slides = imgs
    .map(
      (im, k) =>
        `<div class="cspg-slide"${colorSets ? ` data-cset="${(colorSets.perSlide[k] ?? []).join(",")}"` : ""}${colorSets && !inDefaultSet(k) ? ` style="display:none"` : ""}><img src="${esc(im.url)}"${mediaAttrsFor(form, im.url, GALLERY_SIZES)} alt="${esc(im.alt || form.productName)}" loading="lazy" draggable="false" style="aspect-ratio:${aspect}"></div>`,
    )
    .join("");
  const showThumbs = pagination === "thumbnails" || mPagination === "thumbnails";
  const visibleCount = colorSets
    ? imgs.filter((_, k) => inDefaultSet(k)).length
    : imgs.length;
  // Dual-mode pagination chrome (đợt 2): the ONE renderer emits
  // the desktop style's chrome and the mobile style's chrome,
  // and the @container csp-page rules below show exactly one —
  // the mode the page container is in. (The React canvas used
  // to switch values by measured width; a static document
  // cannot, so both ride along and CSS picks.) The script
  // keeps both sets in sync and stamps data-pagination-mode.
  const dotsFor = (style: string): string =>
    style === "dots"
      ? `<div class="cspg-dots" data-gallery-dots>${imgs
          .slice(0, visibleCount)
          .map(
            (_, i) =>
              `<button type="button" class="cspg-dot${i === 0 ? " on" : ""}" data-gallery-dot="${i}" aria-label="Go to slide ${i + 1}"></button>`,
          )
          .join("")}</div>`
      : "";
  const counterFor = (style: string): string =>
    style === "counter"
      ? `<div class="cspg-counter" data-gallery-counter>1 / ${visibleCount}</div>`
      : "";
  const chromeD = `<span class="cspg-chrome cspg-chrome-d">${dotsFor(pagination)}${counterFor(pagination)}</span>`;
  const chromeM = `<span class="cspg-chrome cspg-chrome-m">${dotsFor(mPagination)}${counterFor(mPagination)}</span>`;
  // STEP-V1 (Handoff 4B): the thumbnail strip obeys the same
  // variant partition as the slides at FIRST PAINT — thumbs
  // outside the default color set start hidden (applySet
  // re-scopes them on color change), and the active thumb is
  // the first VISIBLE slide's, not blindly index 0.
  const firstVisibleThumb = colorSets
    ? Math.max(0, imgs.findIndex((_, k) => inDefaultSet(k)))
    : 0;
  const thumbs = showThumbs
    ? `<div class="cspg-thumbs">${imgs
        .map(
          (im, i) =>
            `<button type="button" class="cspg-thumb${i === firstVisibleThumb ? " on" : ""}" data-gallery-thumb="${i}" aria-label="View slide ${i + 1}"${colorSets && !inDefaultSet(i) ? ` style="display:none"` : ""}><img src="${esc(im.url)}" alt="" loading="lazy"></button>`,
        )
        .join("")}</div>`
    : "";
  const thumbsCss = showThumbs
    ? `
.cspg-thumbs{display:flex;gap:6px;margin-top:8px;overflow-x:auto;padding-bottom:2px;scrollbar-width:none}
.cspg-thumbs::-webkit-scrollbar{display:none}
.cspg-thumb{flex:none;width:${typeof gv.thumbnail_width === "number" ? (gv.thumbnail_width as number) : 64}px;height:${typeof gv.thumbnail_width === "number" ? (gv.thumbnail_width as number) : 64}px;border-radius:${typeof gv.thumbnail_radius === "number" ? (gv.thumbnail_radius as number) : 0}px;border:0;padding:0;overflow:hidden;cursor:pointer;opacity:.65;background:#eef1f4}
.cspg-thumb img{width:100%;height:100%;object-fit:cover;display:block}
.cspg-thumb.on{opacity:1;outline:2px solid ${accent};outline-offset:1px}`
    : "";
  const thumbsJsDecl = showThumbs
    ? `var thumbs=w.querySelectorAll('[data-gallery-thumb]');`
    : "";
  const thumbsJsGo = showThumbs
    ? colorSets
      ? `thumbs.forEach(function(d,k){d.classList.toggle('on',allSlides.indexOf(visible[i])===k)});`
      : `thumbs.forEach(function(d,k){d.classList.toggle('on',k===i)});`
    : "";
  const thumbsJsClick = showThumbs
    ? colorSets
      ? `thumbs.forEach(function(d,k){d.addEventListener('click',function(){var vi=visible.indexOf(allSlides[k]);if(vi>=0)go(vi)});});`
      : `thumbs.forEach(function(d,k){d.addEventListener('click',function(){go(k)})});`
    : "";
  const counterJsGo =
    pagination === "counter" || mPagination === "counter"
      ? colorSets
        ? `w.querySelectorAll('[data-gallery-counter]').forEach(function(c){c.textContent=(i+1)+' / '+visible.length;});`
        : `w.querySelectorAll('[data-gallery-counter]').forEach(function(c){c.textContent=(i+1)+' / '+slides.length;});`
      : "";
  // Swatch → gallery set switching (build 10): the carousel's
  // slide list becomes the VISIBLE subset of the active color
  // set; dots are rebuilt per set; a csp:color-change event from
  // the buy box's swatches switches the set and resets to its
  // first slide. Without sets the script is byte-identical to
  // the pre-sync gallery.
  const setsDecl = colorSets
    ? `var allSlides=[].slice.call(slides);var visible=allSlides.filter(function(s){return s.style.display!=='none'});var curSet=${colorSets.defaultSet};var SETNAMES=${JSON.stringify(colorSets.names)};function applySet(){visible=allSlides.filter(function(s){var cs=s.getAttribute('data-cset');if(!cs)return true;return cs.split(',').indexOf(String(curSet))>=0;});allSlides.forEach(function(s){s.style.display=visible.indexOf(s)>=0?'':'none';});${showThumbs ? "thumbs.forEach(function(d,k){d.style.display=visible.indexOf(allSlides[k])>=0?'':'none';});" : ""}}function markDots(){var ds=w.querySelectorAll('[data-gallery-dot]');ds.forEach(function(d){d.classList.toggle('on',Number(d.getAttribute('data-gallery-dot'))===i)});}function renderDots(){w.querySelectorAll('.cspg-dots').forEach(function(wrap){wrap.innerHTML='';visible.forEach(function(_,k){var b=document.createElement('button');b.type='button';b.className='cspg-dot'+(k===i?' on':'');b.setAttribute('data-gallery-dot',k);b.setAttribute('aria-label','Go to slide '+(k+1));b.addEventListener('click',function(){go(k)});wrap.appendChild(b);});});}document.addEventListener('csp:color-change',function(e){var name=e&&e.detail&&e.detail.name;var si=SETNAMES.indexOf(name);if(si<0||si===curSet)return;curSet=si;i=0;applySet();renderDots();go(0);});`
    : "";
  const goLen = colorSets ? "visible.length" : "slides.length";
  const dotsToggle = colorSets
    ? "markDots();"
    : "dots.forEach(function(d){d.classList.toggle('on',Number(d.getAttribute('data-gallery-dot'))===i)});";
  const dotsBind = colorSets
    ? "renderDots();"
    : "dots.forEach(function(d){d.addEventListener('click',function(){go(Number(d.getAttribute('data-gallery-dot'))||0)})});";
  // Zoom / lightbox (build 10): an opt-in Media setting, OFF by
  // default — the source is only cloned with it when the page
  // proved zoom exists or the seller enables it. A tap (not a
  // drag) on the current slide opens the overlay at full size.
  const zoomOn = gv.enable_zoom === true;
  const lightboxHtml = zoomOn
    ? `<div class="cspg-lightbox" data-gallery-lightbox style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.92);z-index:200;align-items:center;justify-content:center;cursor:zoom-out"><img data-gallery-lightbox-img alt="" style="max-width:94cqi;max-height:92vh;border-radius:8px"><span style="position:absolute;top:14px;right:18px;color:#fff;font-size:30px;line-height:1" aria-hidden="true">×</span></div>`
    : "";
  const zoomJs = zoomOn
    ? `var lb=document.querySelector('[data-gallery-lightbox]');var lbImg=document.querySelector('[data-gallery-lightbox-img]');var zx=null,zm=0;view.addEventListener('pointerdown',function(e){zx=e.clientX;zm=0;});view.addEventListener('pointermove',function(e){if(zx!==null)zm=Math.max(zm,Math.abs(e.clientX-zx));});view.addEventListener('click',function(){if(zm>=8||!lb||!lbImg)return;var cur=(typeof visible!=='undefined'?visible[i]:slides[i]);if(!cur)return;var im=cur.querySelector('img');if(!im)return;lbImg.src=im.currentSrc||im.src;lb.style.display='flex';});if(lb)lb.addEventListener('click',function(){lb.style.display='none';});`
    : "";
  const navSize = largeIcons ? 44 : 34;
  const navFont = largeIcons ? 26 : 19;
  return `${stickyCss}<div class="cspg-wrap" style="${wrapPad}">
<style>
.cspg{position:relative}
.cspg-chrome-d{display:contents}
.cspg-chrome-m{display:none}
@container csp-page (max-width:767.98px){.cspg-chrome-d{display:none}.cspg-chrome-m{display:contents}}
@container csp-page (max-width:767.98px){.cspsplit-row{flex-direction:column!important}.cspsplit-row>*{flex:none!important;width:100%}}
.cspg-view{overflow:hidden;border-radius:${radius}px;cursor:grab;touch-action:pan-y${gv.constrain_to_viewport === true ? ";max-height:85vh" : ""}}
.cspg-track{display:flex;transition:transform .3s ease}
.cspg-slide{flex:0 0 100%}
.cspg-slide img{width:100%;aspect-ratio:${aspect};object-fit:${fit};display:block;-webkit-user-drag:none;user-select:none}
.cspg-dots{position:absolute;left:0;right:0;bottom:10px;display:flex;gap:6px;justify-content:center;flex-wrap:wrap;z-index:3}
.cspg-dot{width:10px;height:10px;min-width:0;min-height:0;border-radius:50%;border:0;background:rgba(255,255,255,.88);box-shadow:0 1px 3px rgba(0,0,0,.45);cursor:pointer;padding:0}
.cspg-dot.on{background:${accent}}
.cspg-counter{position:absolute;bottom:10px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,.55);color:#fff;font:600 12px/1 system-ui,sans-serif;padding:5px 10px;border-radius:999px;z-index:3}
.cspg-nav{position:absolute;top:50%;transform:translateY(-50%);width:${navSize}px;height:${navSize}px;border-radius:50%;border:0;background:rgba(255,255,255,.92);box-shadow:0 1px 4px rgba(0,0,0,.35);font-size:${navFont}px;line-height:1;color:#1c1c1e;cursor:pointer;z-index:3;display:flex;align-items:center;justify-content:center;padding:0}
.cspg-nav.prev{left:8px}.cspg-nav.next{right:8px}${thumbsCss}
</style>
<div class="cspg" data-gallery data-gallery-mode="carousel" data-csp-block="gallery:media" data-icon-style="${esc(iconsStyle)}" data-pagination-mode="desktop">
<div class="cspg-view"><div class="cspg-track" data-gallery-track>${slides}</div></div>
${iconsStyle === "none" ? "" : `<button type="button" class="cspg-nav prev" data-gallery-prev data-icon-style="${esc(iconsStyle)}" aria-label="Previous slide">${gPrev}</button>
<button type="button" class="cspg-nav next" data-gallery-next data-icon-style="${esc(iconsStyle)}" aria-label="Next slide">${gNext}</button>`}
${chromeD}${chromeM}
</div>${thumbs}${lightboxHtml}
<script>
(function(){var w=document.currentScript.parentElement;if(!w)return;var track=w.querySelector('[data-gallery-track]');var view=w.querySelector('.cspg-view');var slides=w.querySelectorAll('.cspg-slide');var dots=w.querySelectorAll('[data-gallery-dot]');${thumbsJsDecl}${setsDecl}var i=0;function go(n){i=((${goLen})===0?0:((n%(${goLen}))+(${goLen}))%(${goLen}));track.style.transform='translateX(-'+(i*100)+'%)';${dotsToggle}${thumbsJsGo}${counterJsGo}}${dotsBind}${thumbsJsClick}var pv=w.querySelector('[data-gallery-prev]');var nx=w.querySelector('[data-gallery-next]');if(pv)pv.addEventListener('click',function(){go(i-1)});if(nx)nx.addEventListener('click',function(){go(i+1)});var sx=null,dx=0;view.addEventListener('pointerdown',function(e){if(e.target.closest('button'))return;e.preventDefault();try{view.setPointerCapture(e.pointerId);}catch(_){}sx=e.clientX;dx=0;track.style.transition='none';});view.addEventListener('pointermove',function(e){if(sx===null)return;dx=e.clientX-sx;track.style.transform='translateX(calc(-'+(i*100)+'% + '+dx+'px))';});function endDrag(){if(sx===null)return;track.style.transition='';if(dx<=-48)go(i+1);else if(dx>=48)go(i-1);else go(i);sx=null;dx=0;}view.addEventListener('pointerup',endDrag);view.addEventListener('pointercancel',endDrag);var rootEl=w.querySelector('[data-gallery]');var pageEl=w.closest('.csp-page');function pm(){if(rootEl)rootEl.setAttribute('data-pagination-mode',(pageEl?pageEl.clientWidth:window.innerWidth)>=768?'desktop':'mobile');}pm();if(pageEl&&'ResizeObserver' in window)new ResizeObserver(pm).observe(pageEl);${zoomJs}})();
</script>
</div>`;
}

// Before/After comparison slider with the geometry measured on the
// sample page: ONE composited frame at a near-square aspect (~0.95:1) —
// the Before layer clipped over the After layer — the Before/After
// labels as small orange pills ABOVE the frame (outside the image), a
// thin BLACK divider, and a 48px circular handle with a dark border and
// ◀ ▶ arrows, driven by a range input (0–100, default 50, keyboard
// accessible; pointer/touch drag works through it). With fewer than two
// distinct included images it renders two DISTINCT placeholder frames
// instead of duplicating a single photo onto both sides.
function beforeAfterHtml(form: CloneForm, opts: ExportOptions): string {
  const pair = beforeAfterImages(form);
  const ph = (label: string, bg: string) =>
    `<!-- Image placeholder — ${esc(label)} --><div style="position:absolute;inset:0;background:${bg}"></div>`;
  const beforeInner = pair
    ? `<img src="${esc(pair.before.url)}" alt="${esc(pair.before.alt || `${form.productName} — Before`)}" loading="lazy">`
    : opts.showImageFrames
      ? ph("Difference: Before", "#20242b")
      : `<div style="position:absolute;inset:0;background:#20242b"></div>`;
  // The after image rides in NORMAL FLOW (the source's underlay
  // rule: width 100%, height auto) — it defines the box height.
  // The placeholder/empty variants therefore need a flow block
  // with its own aspect, not the absolute fill the overlay uses.
  const afterInner = pair
    ? `<img src="${esc(pair.after.url)}" alt="${esc(pair.after.alt || `${form.productName} — After`)}" loading="lazy">`
    : opts.showImageFrames
      ? `<!-- Image placeholder — Difference: After --><div style="width:100%;aspect-ratio:1/1;background:#31363f"></div>`
      : `<div style="width:100%;aspect-ratio:1/1;background:#31363f"></div>`;
  // Construct rebuilt from the SOURCE's own code (Archetype wave
  // 2): the sample's comparison slider is Dawn's comparison-slider
  // — widget max-width 45rem (=450px at Dawn's 62.5% root font),
  // the UNDERLAY (after) image in normal flow defines the box
  // height by its natural aspect, the OVERLAY (before) is clipped
  // at the handle position (source input value=50), the Before /
  // After texts sit INSIDE the box at its top corners, the handle
  // is a dark circle (~5rem) with light arrows, and the divider
  // line overshoots the box (the source line's segments run 50rem
  // above/below its circle; on the live page ~50px shows below
  // the image). Build 58 (C6): the overshoot is DESKTOP-only —
  // at mobile widths the line hanging 50px into the section's
  // white space below the frame reads as a defect (owner eye
  // pass), so below 768px the divider clips to the box and
  // the wrap drops its overshoot padding. The previous clone construct (680px box, fixed
  // 19/20 aspect, accent pills ABOVE the box, white handle) came
  // from the clone's own measurements and was never the source's
  // construct — superseded by the source CSS + markup.
  return `<div class="cspba-wrap">
<style>
.cspba-wrap{padding-bottom:0}
@media (min-width:768px){.cspba-wrap{padding-bottom:50px}}
.cspba{position:relative;max-width:450px;margin:0 auto;--pos:50%}
.cspba-box{position:relative;border-radius:14px;overflow:hidden;background:#e9edf1}
.cspba-under{display:block;width:100%}
.cspba-under img{width:100%;height:auto;display:block}
.cspba-layer{position:absolute;inset:0}
.cspba-layer img{width:100%;height:100%;object-fit:cover;object-position:top left;display:block}
.cspba-before{clip-path:inset(0 calc(100% - var(--pos)) 0 0);-webkit-clip-path:inset(0 calc(100% - var(--pos)) 0 0);z-index:2}
.cspba-label{position:absolute;top:0;z-index:4;background:rgba(255,255,255,.92);color:#1c1c1e;font:700 12px/1 system-ui,sans-serif;letter-spacing:.08em;padding:6px 13px 7px;text-transform:uppercase}
.cspba-label-b{left:0}
.cspba-label-a{right:0}
.cspba-divider{position:absolute;top:0;height:100%;left:var(--pos);width:3px;background:#111;transform:translateX(-50%);z-index:3;pointer-events:none}
@media (min-width:768px){.cspba-divider{height:calc(100% + 50px)}}
.cspba-handle{position:absolute;top:50%;left:var(--pos);transform:translate(-50%,-50%);width:52px;height:52px;border-radius:50%;background:#111;box-shadow:0 2px 12px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;font-size:12px;letter-spacing:1px;color:#fff;z-index:5;pointer-events:none}
.cspba-range{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:ew-resize;z-index:6;margin:0;padding:0}
</style>
<div class="cspba" data-ba-slider>
<div class="cspba-box" data-ba-labels>
<div class="cspba-under">${afterInner}</div>
<div class="cspba-layer cspba-before" data-ba-before>${beforeInner}</div>
<span class="cspba-label cspba-label-b">Before</span>
<span class="cspba-label cspba-label-a">After</span>
</div>
<div class="cspba-divider" data-ba-divider></div>
<div class="cspba-handle" data-ba-handle aria-hidden="true">◀ ▶</div>
<input class="cspba-range" data-ba-range type="range" min="0" max="100" value="50" step="1" aria-label="Drag to compare Before and After">
</div>
<script>
(function(){var w=document.currentScript.parentElement;if(!w)return;var box=w.querySelector('[data-ba-slider]');var range=w.querySelector('[data-ba-range]');if(!box||!range)return;range.addEventListener('input',function(){box.style.setProperty('--pos',range.value+'%');});})();
</script>
</div>`;
}

// Use-cases carousel, as measured on the sample page: portrait (~4:5)
// cards, 3 visible at once on desktop, ONE card per view below
// 768px (adjudicated in đợt 2 from the source's mobile layout:
// cards run nearly full width; the old 2-up mobile was the
// export renderer's own invention and diverged from the canvas).
// Navigation follows the clone-wide carousel standard (same as the
// gallery): NO prev/next arrow buttons — pointer drag / touch swipe
// with snap, plus clickable dots. Self-contained markup + vanilla
// JS, same drag pattern as the gallery carousel.
function useCasesCarouselHtml(form: CloneForm, opts: ExportOptions): string {
  const accent = normalizeHex(form.accentHex, UNKNOWN_ACCENT_HEX);
  // A case whose photo cannot be resolved is dropped from the
  // rendered carousel (no empty frame on a storefront surface);
  // only the labelled-frame template mode keeps a placeholder the
  // user can assign in Shopify. The gate flags the missing photo
  // on the draft as a critical.
  const cases = form.useCases
    .filter((u) => u.label.trim())
    .filter(
      (u) =>
        useCaseImage(form, u) !== undefined ||
        opts.editorCanvas === true ||
        (opts.showImageFrames && opts.shadowSurface !== true),
    );
  // Measured carousel geometry (build-36 round, Mục A): slide
  // share of the stage, content aspect, edge nav, full-bleed
  // stage — from the section's role box via the IR. Unmeasured
  // (0/false) keeps the archetype's neutral defaults exactly.
  const ucBasis =
    typeof form.useCaseSlidePct === "number" && form.useCaseSlidePct >= 10 && form.useCaseSlidePct <= 62
      ? form.useCaseSlidePct
      : 33.333;
  const ucVis = Math.max(1, Math.floor(100 / ucBasis));
  const ucAspectCss =
    typeof form.useCaseMediaAspect === "number" && form.useCaseMediaAspect >= 0.3 && form.useCaseMediaAspect <= 3.2
      ? `${form.useCaseMediaAspect}/1`
      : "4/5";
  const ucArrows = form.useCaseNav
    ? `<button type="button" class="cspuc-arrow prev" data-uc-prev aria-label="Previous"><span aria-hidden="true"></span></button><button type="button" class="cspuc-arrow next" data-uc-next aria-label="Next"><span aria-hidden="true"></span></button>`
    : "";
  const cards = cases
    .map((u) => {
      const img = useCaseImage(form, u);
      const unresolved =
        !img && opts.editorCanvas === true && !opts.showImageFrames
          ? `<div style="aspect-ratio:4/5;background:#eef1f4;border-radius:10px"></div>`
          : frame(`Use case: ${u.label}`, "4/5");
      return `<div class="cspuc-card">${img ? `<img src="${esc(img.url)}" alt="${esc(u.label)}" loading="lazy" draggable="false" style="width:100%;aspect-ratio:${ucAspectCss};object-fit:cover;${focusPosition(u) ? `object-position:${focusPosition(u)};` : ""}border-radius:10px;display:block">` : unresolved}<p style="font-weight:700;margin:8px 0 0;font-size:14px">${esc(u.label)}</p></div>`;
    })
    .join("");
  const dots = cases
    .map(
      (_, i) =>
        `<button type="button" class="cspuc-dot${i === 0 ? " on" : ""}" data-uc-dot="${i}" aria-label="Go to position ${i + 1}"></button>`,
    )
    .join("");
  return `<div class="cspuc-wrap">
<style>
.cspuc-view{overflow:hidden;cursor:grab;touch-action:pan-y}
.cspuc-track{display:flex;transition:transform .45s ease}
.cspuc-card{flex:0 0 100%;padding:0 5px;box-sizing:border-box;text-align:center}
.cspuc-card img{-webkit-user-drag:none;user-select:none}
@container csp-page (min-width:768px){.cspuc-card{flex-basis:${ucBasis}%}}
.cspuc{position:relative}${form.useCaseNav ? `
.cspuc-arrow{position:absolute;top:38%;z-index:5;width:40px;height:40px;border-radius:50%;border:0;background:rgba(0,0,0,.7);cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}
.cspuc-arrow span{width:11px;height:11px;border-top:3px solid #fff;border-left:3px solid #fff;display:block}
.cspuc-arrow.prev{left:10px}.cspuc-arrow.prev span{transform:rotate(-45deg);margin-left:4px}
.cspuc-arrow.next{right:10px}.cspuc-arrow.next span{transform:rotate(135deg);margin-right:4px}` : ""}
.cspuc-nav{display:flex;align-items:center;justify-content:center;margin-top:10px}
.cspuc-dots{display:flex;gap:6px}
.cspuc-dot{width:9px;height:9px;border-radius:50%;border:0;background:#cfd6dd;cursor:pointer;padding:0}
.cspuc-dot.on{background:${accent}}
</style>
<div class="cspuc" data-uc-carousel${form.useCaseFullBleed ? ` style="width:100cqw;margin-left:calc(50% - 50cqw)"` : ""}>
<div class="cspuc-view"><div class="cspuc-track" data-uc-track>${cards}</div></div>${ucArrows}
<div class="cspuc-nav"><span class="cspuc-dots">${dots}</span></div>
</div>
<script>
(function(){var w=document.currentScript.parentElement;if(!w)return;var view=w.querySelector('.cspuc-view');var track=w.querySelector('[data-uc-track]');var cards=w.querySelectorAll('.cspuc-card');var dots=w.querySelectorAll('[data-uc-dot]');var i=0;function vis(){var cw=w.closest('.csp-page');return (cw?cw.clientWidth:window.innerWidth)>=768?${ucVis}:1;}function stepPct(){var cw=w.closest('.csp-page');return (cw?cw.clientWidth:window.innerWidth)>=768?${ucBasis}:100;}function max(){return Math.max(0,cards.length-vis());}function go(n){i=Math.max(0,Math.min(max(),n));track.style.transform='translateX(-'+(i*stepPct())+'%)';dots.forEach(function(d,k){d.classList.toggle('on',k===i)});}${form.useCaseNav ? "var pv=w.querySelector('[data-uc-prev]');if(pv)pv.addEventListener('click',function(){go(i-1)});var nx=w.querySelector('[data-uc-next]');if(nx)nx.addEventListener('click',function(){go(i+1)});" : ""}dots.forEach(function(d,k){d.addEventListener('click',function(){go(k)})});var sx=null,dx=0;view.addEventListener('pointerdown',function(e){if(e.target.closest('button'))return;e.preventDefault();try{view.setPointerCapture(e.pointerId);}catch(_){}sx=e.clientX;dx=0;track.style.transition='none';});view.addEventListener('pointermove',function(e){if(sx===null)return;dx=e.clientX-sx;track.style.transform='translateX(calc(-'+(i*stepPct())+'% + '+dx+'px))';});function endDrag(){if(sx===null)return;track.style.transition='';var th=Math.max(48,view.clientWidth*0.18);if(dx<=-th)go(i+1);else if(dx>=th)go(i-1);else go(i);sx=null;dx=0;}view.addEventListener('pointerup',endDrag);view.addEventListener('pointercancel',endDrag);go(0);})();
</script>
</div>`;
}

// UGC VIDEO CAROUSEL for the exports — the same construct as the
// live preview (and the source pages): ONE full portrait card at a
// time (~5:6 per the latest direct measurement at ~514px, which
// supersedes an earlier ~2:3 estimate at ~411px; rounded),
// neighbours peeking ~22px at each edge, dark round prev/next
// buttons with white chevrons overlaid on the card edges, a dot
// row directly under the card (current dot dark). Nothing
// autoplays: each card is a poster with an orange round play
// button whose diameter is the analyzer-measured IR value
// (form.ugcPlayPx) when the source declares it, else the
// library standard 56px (the sample's source re-measured
// 2026-11-30 19:24 at Ø55–60 with a thin outer ring; this
// supersedes the earlier "≈19% of frame width, clamp 46–72px"
// reading, which rendered up to 72px and failed Stage 3 on
// build 21) and the source
// player's own progress element (an `internal-video__timeline`
// div in the source markup) as a thin accent segment at the
// frame's bottom-left (~20% of the frame width at rest). The
// player was observed playing on the source: the centre button
// is the ONLY control — clicking it plays the video in the card
// with the button gone and NO control bar (no time, no volume,
// no fullscreen, no scrubber); clicking the frame again pauses
// with the button back over the frozen frame, and the timeline
// segment grows with the real playback progress. Arrows and
// drag/swipe step one card and WRAP at the ends (the body-
// carousel loop standard; the clamped + disabled-at-ends
// behaviour failed Stage 3 on build 21).
function ugcSliderHtml(form: CloneForm, accent: string): string {
  // Play-toggle diameter: the IR value the analyzer measured
  // from the source's declared player CSS (form.ugcPlayPx)
  // when it could; otherwise the library's standard chrome
  // size, 56px. A wide physical clamp (32-120) only — no
  // bucket fitted to one page (oracle rule, 2026-11-30).
  const playPx = Math.min(120, Math.max(32, Math.round(form.ugcPlayPx ?? 56)));
  const items = (form.ugcImages ?? []).filter((im) => im.url.trim());
  const cards = items
    .map((im, i) => {
      const poster =
        im.url && im.url !== im.video ? im.url : im.url;
      if (!im.video) {
        return `<div class="cspugc-card"><div class="cspugc-frame" data-ugc-frame="${i}"><img src="${esc(poster)}" alt="${esc(im.alt)}" loading="lazy" draggable="false" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block"></div></div>`;
      }
      // Build 74 (Gemini UGC-controls ruling): the
      // Source-Measured Video Chrome spec decides the
      // player. native → the plain <video controls>
      // element and ZERO custom chrome. custom → controls
      // stay false forever; only the measured sub-slots
      // mount. Unmeasured (legacy) → the library's custom
      // centre-toggle + progress bar.
      const spec =
        playerForVideo(form, im.video, im.url)?.chromeSpec ?? {
          chromeKind: "custom" as const,
          playToggle: "center_overlay" as const,
          timeline: "progress_bar" as const,
          muteControl: false,
          initialAudio: "unmuted" as const,
        };
      if (spec.chromeKind === "native") {
        return `<div class="cspugc-card"><div class="cspugc-frame" data-ugc-frame="${i}"><video src="${esc(im.video)}" poster="${esc(poster)}" controls preload="metadata" playsinline style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;background:#000"></video></div></div>`;
      }
      const play = `<button type="button" data-ugc-play="${i}" data-ugc-toggle data-playing="false" aria-label="Play video ${i + 1}" style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:${playPx}px;height:${playPx}px;border-radius:50%;border:0;background:${accent};cursor:pointer;display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 2px rgba(255,255,255,.85),0 6px 20px rgba(0,0,0,.35);z-index:3"><span aria-hidden="true" style="width:32%;height:36%;background:#fff;clip-path:polygon(0 0,100% 50%,0 100%);margin-left:6%"></span></button>`;
      const timeline =
        spec.timeline && spec.timeline !== "none"
          ? `<div data-ugc-timeline="${i}" aria-hidden="true" style="position:absolute;left:0;bottom:0;height:5px;width:0;background:${accent}"></div>${spec.timeline === "progress_with_duration" ? `<span data-ugc-time="${i}" style="position:absolute;right:8px;bottom:10px;font-size:11px;font-weight:700;color:#fff;text-shadow:0 1px 4px rgba(0,0,0,.6)">0:00 / 0:00</span>` : ""}`
          : "";
      // The <video> element exists at rest (paused,
      // poster shown, NO controls attribute ever) — the
      // toggle + timeline are the only chrome.
      return `<div class="cspugc-card"><div class="cspugc-frame" data-ugc-frame="${i}"><video src="${esc(im.video)}" poster="${esc(poster)}" preload="metadata" playsinline${spec.initialAudio === "muted" ? " muted" : ""} data-ugc-video="${i}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;background:#000"></video>${play}${timeline}</div></div>`;
    })
    .join("");
  const dots = items
    .map(
      (_, i) =>
        `<button type="button" class="cspugc-dot${i === 0 ? " on" : ""}" data-ugc-dot="${i}" aria-label="Go to video ${i + 1}"></button>`,
    )
    .join("");
  const arrows =
    items.length > 1
      ? `<button type="button" class="cspugc-arrow prev" data-ugc-prev aria-label="Previous video"><span class="cspugc-chev prev" aria-hidden="true"></span></button><button type="button" class="cspugc-arrow next" data-ugc-next aria-label="Next video"><span class="cspugc-chev next" aria-hidden="true"></span></button>`
      : "";
  const nav =
    items.length > 1
      ? `<div class="cspugc-nav"><span class="cspugc-dots">${dots}</span></div>`
      : "";
  return `<div class="cspugc-wrap">
<style>
.cspugc{position:relative}
.cspugc-stage{position:relative}
.cspugc-view{overflow:hidden;cursor:grab;touch-action:pan-y}
.cspugc-track{display:flex;transition:transform .45s ease}
.cspugc-card{flex:0 0 calc(100% - 44px);box-sizing:border-box}
@container csp-page (min-width:768px){.cspugc-card{flex-basis:62%}}
.cspugc-frame{position:relative;width:100%;aspect-ratio:5/6;border-radius:16px;overflow:hidden;background:#111}
.cspugc-frame video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;background:#000}
/* Carousel arrows anchor to the STAGE (the carousel frame)
   edges at every width — never to a card. A desktop rule once
   pulled the next arrow to the first card's right edge
   (right:calc(38% - 22px)), which read as a control row
   bunched over card 1; the verify:layout gate now asserts
   arrow placement against the stage box. */
.cspugc-arrow{position:absolute;top:50%;z-index:5;width:40px;height:40px;border-radius:50%;border:0;background:rgba(0,0,0,.7);cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}
.cspugc-chev{width:11px;height:11px;border-top:3px solid #fff;border-right:3px solid #fff}
.cspugc-chev.prev{transform:rotate(-135deg)}
.cspugc-chev.next{transform:rotate(45deg)}
.cspugc-arrow.prev{left:22px;transform:translate(-50%,-50%)}
.cspugc-arrow.next{right:22px;transform:translate(50%,-50%)}
.cspugc-nav{display:flex;align-items:center;justify-content:center;margin-top:12px}
.cspugc-dots{display:flex;gap:6px}
.cspugc-dot{width:10px;height:10px;border-radius:50%;border:0;background:#cfd6dd;cursor:pointer;padding:0}
.cspugc-dot.on{background:#1c1c1e}
</style>
<div class="cspugc" data-ugc-slider>
<div class="cspugc-stage"><div class="cspugc-view"><div class="cspugc-track" data-ugc-track>${cards}</div></div>
${arrows}</div>
${nav}
</div>
<script>
(function(){var w=document.currentScript.parentElement;if(!w)return;var view=w.querySelector('.cspugc-view');var track=w.querySelector('[data-ugc-track]');var cards=w.querySelectorAll('.cspugc-card');var dots=w.querySelectorAll('[data-ugc-dot]');var prev=w.querySelector('[data-ugc-prev]');var next=w.querySelector('[data-ugc-next]');var i=0;function step(){return cards.length?cards[0].offsetWidth:0;}function paint(dx){track.style.transform='translateX('+(-i*step()+22+(dx||0))+'px)';dots.forEach(function(d,k){d.classList.toggle('on',k===i)});}function go(n){var len=cards.length;if(!len)return;i=((n%len)+len)%len;paint(0);}dots.forEach(function(d,k){d.addEventListener('click',function(){go(k)})});if(prev)prev.addEventListener('click',function(){go(i-1)});if(next)next.addEventListener('click',function(){go(i+1)});w.querySelectorAll('[data-ugc-toggle]').forEach(function(b){var f=b.closest('[data-ugc-frame]');if(!f)return;var v=f.querySelector('video');if(!v)return;var tl=f.querySelector('[data-ugc-timeline]');var tm=f.querySelector('[data-ugc-time]');function fmt(x){x=Math.max(0,Math.floor(x||0));return Math.floor(x/60)+':'+('0'+(x%60)).slice(-2);}function toggle(){if(v.paused)v.play().catch(function(){});else v.pause();}b.addEventListener('click',toggle);v.addEventListener('click',toggle);v.addEventListener('play',function(){b.setAttribute('data-playing','true');b.style.display='none';});v.addEventListener('pause',function(){b.setAttribute('data-playing','false');b.style.display='flex';});v.addEventListener('timeupdate',function(){if(v.duration>0){if(tl)tl.style.width=(v.currentTime/v.duration*100)+'%';if(tm)tm.textContent=fmt(v.currentTime)+' / '+fmt(v.duration);}});});var sx=null,dx=0;view.addEventListener('pointerdown',function(e){if(e.target.closest('button')||e.target.closest('video'))return;e.preventDefault();try{view.setPointerCapture(e.pointerId);}catch(_){}sx=e.clientX;dx=0;track.style.transition='none';});view.addEventListener('pointermove',function(e){if(sx===null)return;dx=e.clientX-sx;paint(dx);});function endDrag(){if(sx===null)return;track.style.transition='';var th=Math.max(48,view.clientWidth*0.18);if(dx<=-th)go(i+1);else if(dx>=th)go(i-1);else go(i);sx=null;dx=0;}view.addEventListener('pointerup',endDrag);view.addEventListener('pointercancel',endDrag);paint(0);})();
</script>
</div>`;
}

// Profession-reviews carousel for the exports, mirroring the live
// preview card for card: ONE review at a time — portrait photo,
// orange quote badge overlapping the photo's bottom-right, star row,
// bold role, verbatim text, reviewer name — with the sample's own
// pagination: dots flanked by small prev/next arrows (this module
// genuinely has them on the sample). Drag/swipe works too; no
// auto-advance; no section heading (the sample has none here).
function reviewsCarouselHtml(form: CloneForm, accent: string): string {
  const revs = form.reviews.filter((r) => r.text.trim());
  const cards = revs
    .map((r) => {
      const photo = r.avatar.trim()
        ? `<img src="${esc(r.avatar)}" alt="${esc(r.name || r.role)}" loading="lazy" draggable="false" style="width:100%;aspect-ratio:1/1;object-fit:cover;display:block">`
        : `<div style="width:100%;aspect-ratio:1/1;background:#eef1f4;display:flex;align-items:center;justify-content:center;font-size:48px;font-weight:800;color:#8b96a3">${esc((r.name.trim()[0] ?? "★").toUpperCase())}</div>`;
      return `<div class="csprv-card"><figure data-review-card style="max-width:430px;margin:0 auto;background:#fff;border:1px solid #e6eaee;border-radius:16px;overflow:hidden;box-shadow:0 1px 3px rgba(16,24,40,.08)"><div style="position:relative">${photo}<span data-quote-badge aria-hidden="true" style="position:absolute;right:16px;bottom:-20px;width:44px;height:44px;border-radius:50%;background:${accent};color:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 10px rgba(16,24,40,.25)"><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M10.2 7.2H6.6a3.4 3.4 0 0 0-3.4 3.4v6.2h6.4v-6.4H6.4c0-1.8 1.5-3.2 3.3-3.2h.5V7.2zm10 0h-3.6a3.4 3.4 0 0 0-3.4 3.4v6.2h6.4v-6.4h-3.2c0-1.8 1.5-3.2 3.3-3.2h.5V7.2z"/></svg></span></div><div style="padding:28px 20px 20px;text-align:center"><div style="color:${accent};font-size:17px;letter-spacing:2px">${"★".repeat(Math.max(0, Math.min(5, Math.round(r.stars))))}</div>${r.role.trim() ? `<p style="margin:8px 0 0;font-size:17px;font-weight:800;color:#1c1c1e">${esc(r.role)}</p>` : ""}<blockquote style="margin:8px 0 0;color:#39424d;line-height:1.55;font-size:15px">${esc(r.text)}</blockquote>${r.name.trim() ? `<figcaption style="margin-top:12px;color:#5b6672;font-size:15px">${esc(r.name)}</figcaption>` : ""}</div></figure></div>`;
    })
    .join("");
  const dots = revs
    .map(
      (_, i) =>
        `<button type="button" class="csprv-dot${i === 0 ? " on" : ""}" data-reviews-dot="${i}" aria-label="Go to review ${i + 1}"></button>`,
    )
    .join("");
  return `<div class="csprv-wrap">
<style>
.csprv-view{overflow:hidden;cursor:grab;touch-action:pan-y}
.csprv-track{display:flex;transition:transform .45s ease}
.csprv-card{flex:0 0 100%;padding:0 4px;box-sizing:border-box}
.csprv-card img{-webkit-user-drag:none;user-select:none}
.csprv-nav{display:flex;align-items:center;justify-content:center;gap:16px;margin-top:12px}
.csprv-arrow{width:32px;height:32px;border:0;background:transparent;font-size:20px;font-weight:700;line-height:1;cursor:pointer;color:#5b6672}
.csprv-arrow:disabled{opacity:.35;cursor:default}
.csprv-dots{display:flex;gap:6px}
.csprv-dot{width:9px;height:9px;border-radius:50%;border:0;background:#cfd6dd;cursor:pointer;padding:0}
.csprv-dot.on{background:#1c1c1e}
</style>
<div class="csprv" data-reviews-carousel>
<div class="csprv-view"><div class="csprv-track" data-reviews-track>${cards}</div></div>
${revs.length > 1 ? `<div class="csprv-nav"><button type="button" class="csprv-arrow" data-reviews-prev aria-label="Previous review">‹</button><span class="csprv-dots">${dots}</span><button type="button" class="csprv-arrow" data-reviews-next aria-label="Next review">›</button></div>` : ""}
</div>
<script>
(function(){var w=document.currentScript.parentElement;if(!w)return;var view=w.querySelector('.csprv-view');var track=w.querySelector('[data-reviews-track]');var cards=w.querySelectorAll('.csprv-card');var dots=w.querySelectorAll('[data-reviews-dot]');var prev=w.querySelector('[data-reviews-prev]');var next=w.querySelector('[data-reviews-next]');var i=0;function go(n){i=Math.max(0,Math.min(cards.length-1,n));track.style.transform='translateX(-'+(i*100)+'%)';dots.forEach(function(d,k){d.classList.toggle('on',k===i)});if(prev)prev.disabled=i<=0;if(next)next.disabled=i>=cards.length-1;}if(prev)prev.addEventListener('click',function(){go(i-1)});if(next)next.addEventListener('click',function(){go(i+1)});dots.forEach(function(d,k){d.addEventListener('click',function(){go(k)})});var sx=null,dx=0;view.addEventListener('pointerdown',function(e){if(e.target.closest('button'))return;e.preventDefault();try{view.setPointerCapture(e.pointerId);}catch(_){}sx=e.clientX;dx=0;track.style.transition='none';});view.addEventListener('pointermove',function(e){if(sx===null)return;dx=e.clientX-sx;track.style.transform='translateX(calc(-'+(i*100)+'% + '+dx+'px))';});function endDrag(){if(sx===null)return;track.style.transition='';var th=Math.max(48,view.clientWidth*0.18);if(dx<=-th)go(i+1);else if(dx>=th)go(i-1);else go(i);sx=null;dx=0;}view.addEventListener('pointerup',endDrag);view.addEventListener('pointercancel',endDrag);go(0);})();
</script>
</div>`;
}

// The FAQ accordion's inner markup (heading + rows), shared by the
// standalone FAQ section and the buy-column placement in the exported
// preview page: on the source page the accordion sits INSIDE the main
// product section's info column under the buy buttons, so when the
// FAQ module immediately follows Main Product, buildPreviewHtml
// nests this markup in the buy column instead of emitting a separate
// section (on narrow screens the flex buy box wraps and the FAQ
// stacks full-width under it, like the sample's mobile layout).
function faqRowHtml(form: CloneForm, f: CloneForm["faqs"][number], open: boolean, rowIndex?: number): string {
  const marker =
    form.faqIconStyle === "plus"
      ? ` <span aria-hidden="true" style="float:right;font-weight:800">+</span>`
      : form.faqIconStyle === "caret"
        ? ` <span aria-hidden="true" style="float:right;font-weight:800">▾</span>`
        : "";
  // Đợt 2: rows carry their tree block id (original index) so
  // the editor overlay can select a single row.
  const stamp = rowIndex !== undefined ? ` data-csp-block="faq:row-${rowIndex}"` : "";
  // Build 56 (G-BEHAVIOR b): a measured exclusive group
  // rides the native details name — opening one row closes
  // the others with no script.
  const nameAttr =
    form.faqGroupMode === "exclusive" ? ` name="csp-faq-group"` : "";
  // Build 65 (WS2): every answer region is labelled by its
  // OWN question — the stamp-72 FeetyFirst failure had all
  // five regions carrying Q1's name. The key is the row's
  // own index (or a question hash when unindexed).
  const qKey =
    rowIndex !== undefined
      ? String(rowIndex)
      : String(Math.abs([...f.q].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)));
  return `<details${stamp}${nameAttr}${open ? " open" : ""} style="border-bottom:1px solid #e3e3e3;padding:10px 0"><summary id="csp-faq-q-${qKey}" style="font-weight:700;cursor:pointer">${slotIconHtml(f, { color: "#1c1c1e", filled: true, fallback: "check" })} ${esc(f.q)}${marker}</summary><p role="region" aria-labelledby="csp-faq-q-${qKey}" style="color:#444;margin:8px 0 0">${esc(f.a)}</p></details>`;
}

function faqInnerHtml(form: CloneForm): string | null {
  // Rows keep their ORIGINAL indices: the tree's per-row eye keys
  // off `faq:row-<original i>`, exactly like the canvas.
  const faqs = form.faqs
    .map((f, i) => ({ f, i }))
    .filter(({ f }) => f.q.trim());
  if (faqs.length === 0) return null;
  const heading = h2s(form, "faq", headingTextFor(form, "faq"));
  // The Content eye hides the rows, keeping the heading.
  if (blockHidden(form, "faq:content")) return heading;
  return `${heading}${faqs
    .filter(({ i }) => !blockHidden(form, `faq:row-${i}`))
    .map(({ f, i }, pos) =>
      faqRowHtml(
        form,
        f,
        form.faqInitialOpen
          ? form.faqInitialOpen[pos] === true
          : form.faqOpenFirst === true && pos === 0,
        i,
      ),
    )
    .join("")}`;
}

// The testimonial carousel's inner markup (orange panel + cards +
// dots), shared by the standalone testimonials section and the
// buy-column placement in the exported preview page: on the source
// page the extracted quotes are a block in the main product
// section's tail (inside the info column, after the FAQ), so when
// the module sits in the buy-box cluster, buildPreviewHtml nests
// this markup in the buy column instead of emitting a separate
// section — the same splice as the FAQ.
function testimonialsInnerHtml(
  form: CloneForm,
  accent: string,
): string | null {
  const items = (form.testimonials ?? []).filter((t) => t.text.trim());
  if (items.length === 0) return null;
  // The Content eye keeps only the heading (mirrors the canvas).
  if (blockHidden(form, "testimonials:content")) {
    if (!form.testimonialsHeading?.trim()) return null;
    return `<span id="${REVIEWS_ANCHOR_ID}" style="display:block;scroll-margin-top:30px"></span><div data-tm-carousel style="background:${accent};border-radius:16px;padding:20px 16px"><h2 style="color:#fff;text-align:center;font-size:${moduleStyleFor(form, "testimonials").titlePxDesktop}px;margin:0;font-weight:800">${esc(form.testimonialsHeading.trim())}</h2></div>`;
  }
  const cards = items
    .map(
      (t) =>
        `<figure style="flex:0 0 100%;scroll-snap-align:start;background:#fff;border-radius:16px;padding:16px;margin:0;box-sizing:border-box"><div style="display:flex;align-items:center;gap:12px">${t.avatar.trim() ? `<img src="${esc(t.avatar)}" alt="" loading="lazy" draggable="false" style="width:44px;height:44px;aspect-ratio:1/1;border-radius:50%;object-fit:cover">` : `<span style="width:44px;height:44px;aspect-ratio:1/1;border-radius:50%;background:${accent};color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800">${esc((t.name.trim()[0] ?? "?").toUpperCase())}</span>`}<figcaption style="font-weight:700">${esc(t.name)}</figcaption></div><blockquote style="margin:8px 0 0;color:#39424d;line-height:1.55">“${esc(t.text)}”</blockquote></figure>`,
    )
    .join("");
  const dots = items
    .map(
      (_, i) =>
        `<button type="button" data-tm-dot="${i}" aria-label="Go to testimonial ${i + 1}" style="width:9px;height:9px;border-radius:50%;border:0;padding:0;cursor:pointer;background:${i === 0 ? "#1c1c1e" : "rgba(255,255,255,.65)"}"></button>`,
    )
    .join("");
  // Navigation: drag/swipe the scroll-snap strip (mouse drag via
  // drag-to-scroll) + clickable dots. No arrow buttons.
  return `<span id="${REVIEWS_ANCHOR_ID}" style="display:block;scroll-margin-top:30px"></span><div data-tm-carousel style="background:${accent};border-radius:16px;padding:20px 16px">${form.testimonialsHeading?.trim() ? `<h2 style="color:#fff;text-align:center;font-size:${moduleStyleFor(form, "testimonials").titlePxDesktop}px;margin:0 0 14px;font-weight:800">${esc(form.testimonialsHeading.trim())}</h2>` : ""}<style>[data-tm-strip]{scrollbar-width:none}[data-tm-strip]::-webkit-scrollbar{display:none}</style><div data-tm-strip style="display:flex;gap:12px;overflow-x:auto;scroll-snap-type:x mandatory;padding-bottom:4px;cursor:grab">${cards}</div>${items.length > 1 ? `<div style="display:flex;gap:6px;justify-content:center;margin-top:10px">${dots}</div><script>(function(){var w=document.currentScript.parentElement;if(!w)return;var strip=w.querySelector('[data-tm-strip]');var dots=w.querySelectorAll('[data-tm-dot]');function paint(){var k=strip.clientWidth?Math.round(strip.scrollLeft/strip.clientWidth):0;dots.forEach(function(d,j){d.style.background=j===k?'#1c1c1e':'rgba(255,255,255,.65)';});}dots.forEach(function(d,k){d.addEventListener('click',function(){strip.scrollTo({left:k*strip.clientWidth,behavior:'smooth'});});});strip.addEventListener('scroll',paint,{passive:true});var sx=null,sl=0;strip.addEventListener('pointerdown',function(e){if(e.target.closest('button'))return;e.preventDefault();try{strip.setPointerCapture(e.pointerId);}catch(_){}sx=e.clientX;sl=strip.scrollLeft;});strip.addEventListener('pointermove',function(e){if(sx===null)return;strip.scrollLeft=sl-(e.clientX-sx);});function up(){sx=null;}strip.addEventListener('pointerup',up);strip.addEventListener('pointercancel',up);})();</script>` : ""}</div>`;
}

// The cross-sell card's inner markup, shared by the standalone
// upsell section and the buy-column placement in the exported
// preview page: on the source page the card is a block inside the
// main section's info column (under the payment row, above the
// FAQ), so when the module sits in the buy-box cluster,
// buildPreviewHtml nests this markup in the buy column instead of
// emitting a separate section — the same splice as the FAQ.
/** Build 51 (B3): a captured LOADING placeholder is a
 *  non-content state, never a badge/label — the source
 *  widget's JS would have replaced it with real content.
 *  The preservation path prunes these at capture (B49-4);
 *  archetype fields extracted from the same capture need
 *  the same law at extraction AND at render (stored drafts
 *  already carry "Loading..." as an upsell badge — a
 *  benchmark report's visible LOADING... on the cross-sell
 *  card). */
export function isLoadingPlaceholderText(text: string): boolean {
  return /^loading[.\u2026]*$/i.test(text.trim());
}

function upsellInnerHtml(form: CloneForm, accent: string): string | null {
  if (!form.upsellTitle?.trim()) return null;
  // The card is the module's content; its Content eye hides it.
  if (blockHidden(form, "upsell:content")) return null;
  return `<a href="#" style="display:flex;gap:16px;align-items:center;background:#fff5ee;border:1px solid #ffd9bd;border-radius:12px;padding:12px;text-decoration:none;color:inherit">${form.upsellImage?.trim() ? `<img src="${esc(form.upsellImage)}" alt="${esc(form.upsellTitle)}" loading="lazy" style="width:96px;aspect-ratio:2/3;object-fit:cover;border-radius:8px;flex:none">` : ""}<span>${form.upsellBadge?.trim() && !isLoadingPlaceholderText(form.upsellBadge) ? `<span data-upsell-badge style="display:inline-block;background:${accent};color:#fff;font-size:10px;font-weight:700;letter-spacing:.8px;text-transform:uppercase;padding:5px 10px;border-radius:100px;line-height:1;margin-bottom:4px">${esc(form.upsellBadge.trim())}</span>` : ""}<strong data-csp-block="upsell:title" style="display:block;font-size:17px;margin-top:2px">${esc(form.upsellTitle)}</strong>${form.upsellText?.trim() ? `<span data-csp-block="upsell:text" style="display:block;color:#5b6672;margin-top:2px">${esc(form.upsellText)}</span>` : ""}${form.upsellCta?.trim() ? `<span style="display:block;color:${accent};font-weight:700;margin-top:6px">${esc(form.upsellCta)}</span>` : ""}</span></a>`;
}

// NO description-bullet block is emitted on any export surface
// (user ruling 2026-11-26, applied at the analysis/assembly
// level): the raw description bullets stay in the form's data
// (descriptionPoints, product content) but are never assembled
// into a rendered module — the block no longer exists in the
// block model, so no export path can emit it.

// Stats as circular progress rings (the sample's results construct):
// a vertical list; each stat is an SVG ring filled to its percentage
// with the % centred, and the bold lead-in + sentence to its right.
// The clinical-studies footnote closes the list, and the section's
// own call-to-action button (the page's verbatim text) follows.
export function statsRingsHtml(form: CloneForm, accent: string): string {
  const stats = form.stats.filter((s) => s.value.trim());
  // Build 63 (WS-D): the stats_band visual variant measured
  // from the source's gauge geometry. "ring" (and the
  // unmeasured legacy default) keep the SVG-ring rendering
  // below byte-identical; "bar" renders a measured progress
  // bar; "plain" renders the value + label with no gauge —
  // the variant the source itself painted.
  const variant = (form.statsVariant ?? "").trim().toLowerCase();
  if (variant === "bar" || variant === "plain") {
    const splitLabel = (label: string): { title: string; rest: string } => {
      const t = label.trim();
      const colon = t.indexOf(":");
      return colon > 0
        ? { title: t.slice(0, colon + 1), rest: t.slice(colon + 1).trim() }
        : { title: "", rest: t };
    };
    const cells = stats
      .map((s) => {
        const pct = Number.parseFloat(s.value.replace(/[^0-9.]/g, ""));
        const filled = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
        const { title, rest } = splitLabel(s.label);
        const labelHtml = `<p style="margin:0;font-size:16px;line-height:1.55;color:#39424d">${title ? `<strong style="color:#1c1c1e">${esc(title)}</strong> ` : ""}${esc(rest)}</p>`;
        if (variant === "bar") {
          return `<div data-stat-bar-cell style="display:flex;gap:18px;align-items:center"><div style="flex:1;min-width:0">${labelHtml}<div style="margin-top:8px;height:10px;background:#f3e2d8;border-radius:999px;overflow:hidden"><div data-stat-bar style="width:${filled}%;height:100%;background:${accent};border-radius:999px"></div></div></div><strong style="flex:none;font-size:22px;color:#1c1c1e">${esc(s.value.trim())}</strong></div>`;
        }
        return `<div data-stat-plain-cell style="display:flex;gap:18px;align-items:center"><strong data-stat-plain style="flex:none;font-size:28px;line-height:1.1;color:#1c1c1e">${esc(s.value.trim())}</strong><div style="flex:1;min-width:0">${labelHtml}</div></div>`;
      })
      .join("");
    return `<div data-stats-${variant}><style>[data-stats-${variant}] .cspstats-grid{display:grid;grid-template-columns:1fr;gap:18px}@container csp-page (min-width:768px){[data-stats-${variant}] .cspstats-grid{grid-template-columns:${cappedRepeat(3, stats.length)}}}</style><div class="cspstats-grid">${cells}</div><p style="margin:14px 0 0;font-size:13px;color:#5b6672">* Results according to clinical/consumer studies.</p>${form.statsCta?.trim() ? `${SMOOTH_SCROLL_STYLE}<div style="text-align:center;margin-top:18px"><a href="#${BUY_BOX_ANCHOR_ID}" style="display:inline-block;background:${accent};color:#fff;padding:13px 34px;border-radius:999px;font-weight:800;text-decoration:none">${esc(form.statsCta.trim())}</a></div>` : ""}</div>`;
  }
  const ring = (pct: number) => {
    const c = 2 * Math.PI * 34;
    const filled = Math.max(0, Math.min(100, pct));
    return `<svg data-stat-ring width="84" height="84" viewBox="0 0 84 84" role="img" aria-label="${filled}%"><circle cx="42" cy="42" r="34" fill="none" stroke="#f3e2d8" stroke-width="9"/><circle cx="42" cy="42" r="34" fill="none" stroke="${accent}" stroke-width="9" stroke-linecap="round" stroke-dasharray="${((filled / 100) * c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 42 42)"/><text x="42" y="48" text-anchor="middle" font-size="19" font-weight="800" fill="#1c1c1e">${filled}%</text></svg>`;
  };
  const cells = stats
    .map((s) => {
      const pct = Number.parseFloat(s.value.replace(/[^0-9.]/g, ""));
      const label = s.label.trim();
      const colon = label.indexOf(":");
      const title = colon > 0 ? label.slice(0, colon + 1) : "";
      const rest = colon > 0 ? label.slice(colon + 1).trim() : label;
      return `<div style="display:flex;gap:18px;align-items:center"><div style="flex:none">${ring(Number.isFinite(pct) ? pct : 0)}</div><p style="margin:0;font-size:16px;line-height:1.55;color:#39424d">${title ? `<strong style="color:#1c1c1e">${esc(title)}</strong> ` : ""}${esc(rest)}</p></div>`;
    })
    .join("");
  // The SOURCE lays the three stats out in three COLUMNS on
  // desktop (Stage-3 defect, 2026-11-30: both old renderers
  // stacked them in rows). The grid follows the page container:
  // one column below 768, three columns at/above it. Cell
  // content (ring + label) is unchanged from the measured rows.
  return `<div data-stats-rings><style>[data-stats-rings] .cspstats-grid{display:grid;grid-template-columns:1fr;gap:18px}@container csp-page (min-width:768px){[data-stats-rings] .cspstats-grid{grid-template-columns:${cappedRepeat(3, stats.length)}}}</style><div class="cspstats-grid">${cells}</div><p style="margin:14px 0 0;font-size:13px;color:#5b6672">* Results according to clinical/consumer studies.</p>${form.statsCta?.trim() ? `${SMOOTH_SCROLL_STYLE}<div style="text-align:center;margin-top:18px"><a href="#${BUY_BOX_ANCHOR_ID}" style="display:inline-block;background:${accent};color:#fff;padding:13px 34px;border-radius:999px;font-weight:800;text-decoration:none">${esc(form.statsCta.trim())}</a></div>` : ""}</div>`;
}

// The comparison table as the sample's CARD: rounded corners, the
// criteria column solid accent-orange with white bold text, the
// brand column's header an orange pill carrying the white wordmark,
// the rival header plain text, green ✓ / dark ✕ centred. The first
// column's header cell is blank on the sample.
export function comparisonCardHtml(form: CloneForm, accent: string): string {
  const parsedRows = (form.comparisonRows ?? []).filter((r) => r.label.trim());
  const rival = form.comparisonRival?.trim() || "Regular";
  const feats = form.features.filter((f) => f.title.trim()).slice(0, 7);
  const mark = (yes: boolean) =>
    yes
      ? `<span style="color:#53af01;font-weight:800;font-size:18px">✓</span>`
      : `<span style="color:#121212;font-weight:800;font-size:18px">✗</span>`;
  const rows =
    parsedRows.length > 0
      ? parsedRows
          .map(
            (r) =>
              `<tr><td style="background:${accent};color:#fff;font-weight:700;padding:12px 14px;border-bottom:1px solid rgba(255,255,255,.35)">${esc(r.label)}</td><td style="padding:12px;text-align:center;border-bottom:1px solid #eef1f4">${mark(r.ours)}</td><td style="padding:12px;text-align:center;border-bottom:1px solid #eef1f4">${mark(r.theirs)}</td></tr>`,
          )
          .join("")
      : feats
          .map(
            (f) =>
              `<tr><td style="background:${accent};color:#fff;font-weight:700;padding:12px 14px;border-bottom:1px solid rgba(255,255,255,.35)">${esc(f.title)}</td><td style="padding:12px;text-align:center;border-bottom:1px solid #eef1f4">${mark(true)}</td><td style="padding:12px;text-align:center;border-bottom:1px solid #eef1f4">${mark(false)}</td></tr>`,
          )
          .join("");
  const brandCell = form.logoUrl.trim()
    ? `<img src="${esc(form.logoUrl)}" alt="${esc(form.brand || "Brand")}" style="height:26px;width:auto;max-width:150px;object-fit:contain;display:inline-block;vertical-align:middle">`
    : esc(form.brand || "Ours");
  return `<div data-comparison-card style="border-radius:20px;overflow:hidden;border:1px solid #e6eaee;box-shadow:0 2px 10px rgba(16,24,40,.06)"><style>[data-comparison-card] td:first-child,[data-comparison-card] th:first-child{min-width:140px}</style><table style="width:100%;border-collapse:collapse;background:#fff"><thead><tr><th style="padding:12px 14px;text-align:left"></th><th style="padding:10px;text-align:center"><span style="display:inline-block;background:${accent};color:#fff;font-weight:800;padding:5px 16px;border-radius:8px">${brandCell}</span></th><th style="padding:12px;text-align:center;font-weight:800">${esc(rival)}</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

// The sample's eBook card: a black "eBook" badge overlapping the
// card's top centre, an orange header band with a curved (scooped)
// bottom edge holding the white title, the "FREE with every
// purchase" line, the orange-check list and a full-width orange
// CLAIM OFFER button; rounded card, soft shadow.
export function ebookCardHtml(form: CloneForm, accent: string): string {
  const points = (form.ebookPoints ?? []).filter((p) => p.trim());
  const list = points.length
    ? `<ul style="list-style:none;margin:14px 0 18px;padding:0">${points
        .map(
          (p) =>
            `<li style="display:flex;gap:10px;align-items:flex-start;margin:9px 0;font-size:16px;color:#1c1c1e"><span aria-hidden="true" style="color:${accent};font-weight:900;font-size:18px;line-height:1.3">✓</span><span>${esc(p)}</span></li>`,
        )
        .join("")}</ul>`
    : "";
  return `<div data-ebook-card style="position:relative;max-width:430px;margin:14px auto 0;background:#fff;border-radius:18px;box-shadow:0 10px 34px rgba(16,24,40,.16);padding:0 22px 22px;text-align:left"><span style="position:absolute;top:-13px;left:50%;transform:translateX(-50%);background:#111;color:#fff;font-weight:800;font-size:14px;padding:4px 16px;border-radius:8px">eBook</span><div style="background:${accent};margin:0 -22px;padding:30px 22px 34px;border-radius:0 0 50% 50% / 0 0 26px 26px;text-align:center"><h3 data-csp-block="ebook:title" style="margin:0;color:#fff;font-size:23px;line-height:1.25;font-weight:800">${esc(form.ebookTitle)}</h3></div><p style="text-align:center;margin:16px 0 0;font-size:17px;color:#1c1c1e"><strong style="font-size:19px">FREE</strong> with every purchase</p>${list}<a href="#${BUY_BOX_ANCHOR_ID}" style="display:block;text-align:center;background:${accent};color:#fff;padding:14px;border-radius:10px;font-weight:800;text-decoration:none;letter-spacing:.02em">CLAIM OFFER</a>${SMOOTH_SCROLL_STYLE}</div>`;
}

// The buy column's trust row: the page's own icon-with-text items
// (icon above label), centred in a row under the buy buttons.
export function trustRowHtml(form: CloneForm): string {
  const items = trustItemsFor(form);
  if (items.length === 0) return "";
  return `<div data-trust-row style="display:flex;gap:8px;justify-content:space-between;margin-top:18px;text-align:center">${items
    .map(
      (t) =>
        `<div style="flex:1;min-width:0">${slotIconHtml({ icon: t.icon, iconImage: "", iconWidth: 34 }, { color: "#1c1c1e", filled: true, fallback: "check" })}<p style="margin:5px 0 0;font-size:13.5px;font-weight:700;line-height:1.3;color:#1c1c1e">${esc(t.label)}</p></div>`,
    )
    .join("")}</div>`;
}

// One Product Details block's generated HTML. The buy column is
// composed from these blocks (in the user's block order), and the
// editor's Edit code shows exactly this per block. A block the user
// hid or deleted generates nothing; a code override replaces the
// generated block unless `raw` asks for the generated code itself.
export function detailsBlockHtml(
  form: CloneForm,
  key: string,
  raw = false,
): string {
  const accent = normalizeHex(form.accentHex, UNKNOWN_ACCENT_HEX);
  const blockId = `details:${key}`;
  if (!raw) {
    const ov = form.codeOverrides?.[blockId];
    if (ov) return ov;
    if (blockHidden(form, blockId)) return "";
    // Group / sub-section eyes (2026-11-27), mirroring the canvas:
    // Product Details → Content, the Details group and the Header
    // group each hide every block under them.
    if (blockHidden(form, "product_details:content")) return "";
    if (blockHidden(form, "details:group")) return "";
    if (
      blockHidden(form, "details:group-header") &&
      ["rating", "title", "text", "price"].includes(key)
    ) {
      return "";
    }
  }
  const labels = pageLabels(form);
  switch (key) {
    case "rating": {
      if (!form.ratingText?.trim()) return "";
      // "See all reviews" under the stars scrolls to the reviews
      // section (measured source behaviour) — only when a reviews
      // or testimonials section will actually render below.
      const hasReviewsTarget =
        form.reviews.some((r) => r.text.trim()) ||
        testimonialsInnerHtml(form, accent) !== null;
      return `<p style="margin:0 0 6px;font-size:15px;font-weight:600"><span style="color:${accent}">★★★★★</span> ${esc(form.ratingText.trim())}</p>${hasReviewsTarget ? `${SMOOTH_SCROLL_STYLE}<p style="margin:0 0 6px"><a href="#${REVIEWS_ANCHOR_ID}" style="color:${accent};font-weight:600">See all reviews</a></p>` : ""}`;
    }
    case "title": {
      // The Product title block (standard frame): the schema values
      // render into the h1's style — alignment, colour, background,
      // padding, max width, typography preset — the same values the
      // canvas consumes through textBlockCssFor.
      const tc = textBlockCssFor(form, "details:title");
      const tStyle = [
        `font-size:${tc.presetFontPx > 0 ? tc.presetFontPx : headingPxFor(form, "product_details")}px`,
        "line-height:1.15",
        "margin:4px 0 8px",
        `text-align:${tc.textAlign}`,
        tc.color ? `color:${tc.color}` : "",
        tc.backgroundColor ? `background:${tc.backgroundColor}` : "",
        tc.cornerRadius ? `border-radius:${tc.cornerRadius}px` : "",
        tc.paddingTop ? `padding-top:${tc.paddingTop}px` : "",
        tc.paddingBottom ? `padding-bottom:${tc.paddingBottom}px` : "",
        tc.paddingLeft ? `padding-left:${tc.paddingLeft}px` : "",
        tc.paddingRight ? `padding-right:${tc.paddingRight}px` : "",
        tc.maxWidth ? `max-width:${tc.maxWidth}` : "",
        tc.uppercase ? "text-transform:uppercase" : "",
        tc.fontFamily ? `font-family:${tc.fontFamily}` : "",
        tc.lineHeight ? `line-height:${tc.lineHeight}` : "",
        tc.letterSpacing ? `letter-spacing:${tc.letterSpacing}` : "",
      ].filter(Boolean).join(";");
      return `<h1 style="${tStyle}">${esc(form.productName)}</h1>`;
    }
    case "text": {
      // The short description as its OWN Text block (blocks/text.liquid).
      if (!form.tagline?.trim()) return "";
      const xc = textBlockCssFor(form, "details:text");
      const xStyle = [
        "margin:2px 0 0",
        `font-size:${xc.presetFontPx > 0 ? xc.presetFontPx : 15}px`,
        `color:${xc.color || "#5b6672"}`,
        `text-align:${xc.textAlign}`,
        xc.backgroundColor ? `background:${xc.backgroundColor}` : "",
        xc.cornerRadius ? `border-radius:${xc.cornerRadius}px` : "",
        xc.paddingTop ? `padding-top:${xc.paddingTop}px` : "",
        xc.paddingBottom ? `padding-bottom:${xc.paddingBottom}px` : "",
        xc.paddingLeft ? `padding-left:${xc.paddingLeft}px` : "",
        xc.paddingRight ? `padding-right:${xc.paddingRight}px` : "",
        xc.maxWidth ? `max-width:${xc.maxWidth}` : "",
        xc.uppercase ? "text-transform:uppercase" : "",
      ].filter(Boolean).join(";");
      return `<p style="${xStyle}">${esc(form.tagline.trim())}</p>`;
    }
    case "price": {
      const pc = textBlockCssFor(form, "details:price");
      const badgeHtml = form.priceBadge?.trim()
        ? ` <span style="background:${accent};color:#fff;font-size:12px;font-weight:800;padding:3px 9px;border-radius:6px;vertical-align:middle">${esc(form.priceBadge.trim())}</span>`
        : "";
      const saleFirst =
        libraryValuesFor(form, "details:price").show_sale_price_first !== false;
      // Bundle price sync. Build 52 (A1): the Reset 2B
      // opt-in gate (bundlePriceSyncTargets) is REMOVED —
      // the gate rested on the Companion's follows-measurement,
      // which clicked the RESTING selection and so measured
      // "does not follow" by construction on the benchmarks
      // (drafts 175–178 all carried targets=[] while their
      // surfaces diverged three ways after a user click).
      // When a bundle exists, the main price is a projection
      // of the purchase controller like every other surface —
      // but its RESTING state follows B49-10, not the
      // controller's resting projection: a TOTAL-priced
      // selected tier initializes the block (selectedTierTotal
      // encodes that rule); a per-unit bundle opens on the
      // product price, because its tier prices are per-pair
      // rates the source never shows as the main price at
      // rest. The sync script therefore ignores the
      // controller's revision-0 projection and repaints from
      // the first real tier change onward — post-click, every
      // surface shows the clicked tier's displayed price
      // (the A1 coherence contract the checker asserts).
      const tierPrice = selectedTierPrice(form);
      const syncMain = tierPrice !== null;
      const tierTotal = selectedTierTotal(form);
      const initPrice = tierTotal?.price || form.price;
      const initCompare =
        tierTotal?.compareAtPrice || form.compareAtPrice;
      const saleHtml = syncMain
        ? `<span data-sync-price>${esc(money(form, initPrice))}</span>`
        : esc(money(form, initPrice));
      // Build 65 (WS2): compare-at renders only when it is
      // numerically greater than the payable price.
      const compareNum = parseFloat(initCompare.replace(/[^0-9.]/g, ""));
      const priceNum = parseFloat(initPrice.replace(/[^0-9.]/g, ""));
      const compareHtml = (
        initCompare.trim() &&
        !(Number.isFinite(compareNum) && Number.isFinite(priceNum) && compareNum <= priceNum)
      )
        ? syncMain
          ? `<s data-sync-compare style="color:#999;font-weight:400;font-size:17px">${esc(money(form, initCompare))}</s>`
          : `<s style="color:#999;font-weight:400;font-size:17px">${esc(money(form, initCompare))}</s>`
        : "";
      const ordered = saleFirst
        ? `${saleHtml} ${compareHtml}`
        : `${compareHtml} ${saleHtml}`;
      const syncScript = syncMain
        ? `<script>(function(){var w=document.currentScript.parentElement;if(!w)return;var p=w.querySelector('[data-sync-price]');var c=w.querySelector('[data-sync-compare]');var lastRev=0;function apply(d){if(!d||typeof d.revision!=='number'||d.revision<=lastRev)return;lastRev=d.revision;if(p&&d.priceText)p.textContent=d.priceText;if(c)c.textContent=d.compareText||'';}if(window.__cspPurchase)window.__cspPurchase.subscribe(apply);document.addEventListener('csp:bundle-tier-change',function(e){apply(e&&e.detail);});})();</script>`
        : "";
      return `<p style="font-size:22px;font-weight:800;margin:6px 0;text-align:${pc.textAlign}${pc.color ? `;color:${pc.color}` : ""}${pc.paddingTop ? `;padding-top:${pc.paddingTop}px` : ""}${pc.paddingBottom ? `;padding-bottom:${pc.paddingBottom}px` : ""}">${ordered}${badgeHtml}</p>${syncScript}`;
    }
    case "benefits": {
      const bens = buyBoxBenefits(form).filter((b) => b.text.trim());
      if (bens.length === 0) return "";
      return `<ul style="padding-left:0;list-style:none;color:#333;font-size:15px;margin:8px 0">${bens.map((b, idx) => `<li style="margin:5px 0;display:flex;gap:8px;align-items:flex-start"><span style="flex:0 0 auto;font-weight:700;color:${accent}">${idx + 1}.</span>${slotIconHtml(b, { color: "#1c1c1e", filled: false, fallback: "check" })}<span>${esc(b.text)}</span></li>`).join("")}</ul>`;
    }
    case "colors": {
      const colors = form.colors.filter((c) => c.name.trim());
      if (colors.length === 0) return "";
      const gImgs = galleryImages(form);
      // Swatch → gallery sync (build 10): when the analysis
      // proved per-color gallery sets, swatches become real
      // pickers — a click paints the ring and broadcasts
      // csp:color-change; the gallery script switches its set.
      // Default Variant Fidelity + Visible Option Label Readout
      // (Reset 2B items 1 + 2): the picker opens on the source's
      // default color, its name reads as text beside the label
      // ("COLOR: Orange"), and every swatch is a live picker —
      // a click repaints the ring, updates the readout, and
      // broadcasts csp:color-change (the gallery set switch
      // still only engages when per-color sets were proved).
      const defaultName = (() => {
        const wanted = (form.defaultColorName ?? "").trim().toLowerCase();
        const hit = wanted
          ? colors.find((c) => c.name.trim().toLowerCase() === wanted)
          : undefined;
        return (hit ?? colors[0])?.name ?? "";
      })();
      const swatchHtml = colors
        .map((c) => {
          const mi =
            colorSwatchType(c) === "image"
              ? imageIndexForColor(form, c.name)
              : -1;
          const img = mi >= 0 ? gImgs[mi] : undefined;
          const attrs = ` data-color-option="${esc(c.name)}"`;
          const ring =
            c.name === defaultName
              ? `outline:2px solid ${accent};outline-offset:2px;`
              : "";
          return img
            ? `<span title="${esc(c.name)}"${attrs} style="cursor:pointer;${ring}width:30px;height:30px;border-radius:50%;background:${normalizeHex(c.hex)};border:2px solid #ddd;display:inline-block;overflow:hidden;vertical-align:middle"><img src="${esc(img.url)}" alt="" loading="lazy" style="width:100%;height:100%;object-fit:cover;display:block"></span>`
            : `<span title="${esc(c.name)}"${attrs} style="cursor:pointer;${ring}width:30px;height:30px;border-radius:50%;background:${normalizeHex(c.hex)};border:2px solid #ddd;display:inline-block"></span>`;
        })
        .join("");
      const syncScript = `<script>(function(){var w=document.currentScript.parentElement;if(!w)return;var opts=w.querySelectorAll('[data-color-option]');var readout=w.querySelector('[data-color-readout]');function paint(sel){opts.forEach(function(o){o.style.outline=o===sel?'2px solid ${accent}':'';o.style.outlineOffset='2px';});}opts.forEach(function(o){o.addEventListener('click',function(){paint(o);var n=o.getAttribute('data-color-option');if(readout)readout.textContent=n;document.dispatchEvent(new CustomEvent('csp:color-change',{detail:{name:n,label:${JSON.stringify(labels.color)}}}));});});})();</script>`;
      return `<p style="margin:10px 0 4px;font-weight:700">${esc(labels.color)}: <span data-color-readout>${esc(defaultName)}</span></p><div style="display:flex;gap:8px">${swatchHtml}</div>${syncScript}`;
    }
    case "sizes": {
      // Variant picker construct: the option list as an EVEN pill
      // grid (two equal columns in the buy column). Picking a
      // size is the shopper's behaviour on the picker itself —
      // per the user's ruling (2026-11-29 21:37) the buy button
      // does NOT gate on it: its label stays a constant
      // "ADD TO CART" (the 9C "SELECT SHOE SIZE" label gate was
      // removed by that ruling). The script only paints the
      // picked option.
      const sizes = form.sizes.map((x) => x.trim()).filter(Boolean);
      if (sizes.length === 0) return "";
      const initSize = selectedTierSize(form);
      return `<p style="margin:10px 0 4px;font-weight:700">${esc(labels.size)}</p><div data-variant-picker style="display:grid;grid-template-columns:1fr 1fr;gap:6px">${sizes.map((sz) => `<span data-size-option="${esc(sz)}"${sz === initSize ? ' data-csp-size-selected="true"' : ""} style="border:2px solid ${sz === initSize ? accent : "#c9d1d9"};border-radius:8px;padding:7px 10px;font-size:13px;text-align:center;cursor:pointer${sz === initSize ? ";font-weight:700;background:#fff1e8" : ""}">${esc(sz)}</span>`).join("")}</div><script>(function(){var w=document.currentScript.parentElement;if(!w)return;var opts=w.querySelectorAll('[data-size-option]');function paint(sel){opts.forEach(function(o){var on=o===sel;o.style.borderColor=on?'${accent}':'#c9d1d9';o.style.fontWeight=on?'700':'';o.style.background=on?'#fff1e8':'';if(on){o.setAttribute('data-csp-size-selected','true');}else{o.removeAttribute('data-csp-size-selected');}});}opts.forEach(function(o){o.addEventListener('click',function(){paint(o);if(window.__cspPurchase)window.__cspPurchase.selectSize(o.getAttribute('data-size-option')||o.textContent.trim());});});var lastRev=-1;function apply(d){if(!d||typeof d.revision!=='number'||d.revision<lastRev)return;lastRev=d.revision;if(!d.sizeText)return;opts.forEach(function(o){if((o.getAttribute('data-size-option')||'')===d.sizeText)paint(o);});}if(window.__cspPurchase)window.__cspPurchase.subscribe(apply);document.addEventListener('csp:bundle-tier-change',function(e){apply(e&&e.detail);});})();</script>`;
    }
    case "sizechart": {
      // The size-chart popup construct: an underlined trigger
      // (ruler icon + label) beside the size picker and the dialog
      // it opens — heading + the page's own conversion table (or
      // its chart image). Chrome (icon, underline, dialog frame)
      // is recreated in CSS/markup, never copied as an image.
      const chart = sizeChartFor(form);
      if (!chart) return "";
      const icon = slotIconHtml(
        { icon: chart.icon, iconImage: "", iconWidth: 20 },
        { color: "#1c1c1e", filled: true, fallback: "straighten" },
      );
      const table =
        chart.rows.length > 0
          ? `<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;text-align:center;font-size:13px">${chart.columns.length > 0 ? `<thead><tr>${chart.columns.map((c) => `<th style="background:#1c1c1e;color:#fff;padding:8px 6px;font-weight:700">${esc(c)}</th>`).join("")}</tr></thead>` : ""}<tbody>${chart.rows.map((r) => `<tr>${r.map((cell) => `<td style="border-bottom:1px solid #e3e6ea;padding:6px">${esc(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
          : chart.image
            ? `<img src="${esc(chart.image)}" alt="${esc(chart.title || chart.label)}" loading="lazy" style="display:block;margin:0 auto;max-width:100%">`
            : "";
      return `<div style="margin:12px 0"><button type="button" data-size-chart-open aria-haspopup="dialog" style="background:none;border:0;padding:0;cursor:pointer;display:inline-flex;align-items:center;gap:6px;font:inherit;font-size:15px;font-weight:800;color:#1c1c1e;text-decoration:underline;text-underline-offset:4px">${icon}<span>${esc(chart.label)}</span></button><div data-size-chart-modal role="dialog" aria-modal="true" aria-label="${esc(chart.title || chart.label)}" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:999;align-items:center;justify-content:center;padding:16px"><div style="background:#fff;color:#1c1c1e;border-radius:12px;max-width:640px;width:100%;max-height:86vh;overflow:auto;padding:20px;position:relative"><button type="button" data-size-chart-close aria-label="Close size chart" style="position:absolute;right:10px;top:8px;background:none;border:0;font-size:22px;line-height:1;cursor:pointer;color:#5b6672;padding:4px 8px">×</button>${chart.title ? `<h3 style="text-align:center;margin:0 0 12px;font-size:18px">${esc(chart.title)}</h3>` : ""}${table}${chart.notes.length > 0 ? `<div data-size-chart-notes style="margin-top:12px;text-align:center">${chart.notes.map((n) => `<p style="margin:4px 0;font-size:13px;line-height:1.5;color:#39424d">${esc(n)}</p>`).join("")}</div>` : ""}</div></div><script>(function(){var w=document.currentScript.parentElement;if(!w)return;var m=w.querySelector('[data-size-chart-modal]');var o=w.querySelector('[data-size-chart-open]');var c=w.querySelector('[data-size-chart-close]');if(!m||!o)return;function show(v){m.style.display=v?'flex':'none';}o.addEventListener('click',function(){show(true)});if(c)c.addEventListener('click',function(){show(false)});m.addEventListener('click',function(e){if(e.target===m)show(false)});document.addEventListener('keydown',function(e){if(e.key==='Escape')show(false)});})();</script></div>`;
    }
    case "bundle": {
      // Universal Bundle Cloning: the standalone HTML export ships
      // the bundle module's self-contained fragment (scoped CSS +
      // interactive tier switching), same as the Shopify export.
      return bundleStandaloneHtml(bundleDataFromForm(form));
    }
    case "cta": {
      // The buy button's label is a CONSTANT (user ruling
      // 2026-11-29 21:37, superseding the 9C label gate): always
      // the draft's Add to Cart text — no "Select SHOE SIZE"
      // state, no price suffix. Picking a size happens on the
      // picker, not on this button. The button fills the buy
      // column edge to edge (Part 9: the shrink-to-fit
      // inline-block measured only ~35–48% of the tier cards'
      // width on the user's 380px screen). data-atc-button stays
      // as the sticky bar's IntersectionObserver target.
      return `<a data-atc-button href="${esc((form.checkoutUrl ?? "").trim() || "#")}" style="display:block;text-align:center;background:${accent};color:#fff;padding:13px 26px;border-radius:999px;font-weight:700;text-decoration:none">${esc(labels.addToCart)}</a><!-- payment icons are Shopify-native: not rendered -->${form.hsaNote?.trim() ? `<p style="margin:8px 0 0;text-align:center;color:#5b6672;font-size:13px">${esc(form.hsaNote.trim())}</p>` : ""}`;
    }
    case "trust":
      return trustRowHtml(form);
    default:
      return "";
  }
}

// The whole Product Details column: the blocks in their effective
// order, then the in-column slots (cross-sell, FAQ, testimonials)
// the caller nests. The description bullets are never part of
// this column — or of any rendered part (see the note at the top
// of this file's block model: the block no longer exists).
// Mid-page CTA → buy box (2026-11-29, build 9C): purchase-intent
// buttons in content sections (stats CTA, eBook claim, final CTA)
// ship with a dead "#" href in the clone — on the source they
// take the shopper back to the buy box. The mechanism: dead CTAs
// point at the buy-box anchor, the details column carries the
// anchor at its top (same Y as the gallery in the pair layout),
// and the page scrolls smoothly. A REAL checkout URL always wins
// — only the dead "#" case is rewired.
export const BUY_BOX_ANCHOR_ID = "csp-buy-box";
export const REVIEWS_ANCHOR_ID = "csp-reviews";
export const SMOOTH_SCROLL_STYLE = `<style>html{scroll-behavior:smooth}</style>`;
export function buyBoxAnchorHtml(): string {
  return `<span id="${BUY_BOX_ANCHOR_ID}" style="display:block;scroll-margin-top:30px"></span>`;
}

export function buyBoxColumnHtml(
  form: CloneForm,
  slotsHtml: string,
): string {
  const parts = detailsBlockOrder(form)
    .filter((k) => detailsBlockPresent(form, k))
    .map((k) => {
      const h = detailsBlockHtml(form, k);
      // Editor selection stamp (đợt 2): the ShadowPreviewHost's
      // overlay finds buy-box blocks by data-csp-block, the same
      // ids the inspector uses (details:<key>).
      return h ? `<div data-csp-block="details:${esc(k)}">${h}</div>` : h;
    });
  let html = buyBoxAnchorHtml() + parts.join("");
  html += slotsHtml;
  // WS3-V2 (Handoff 4A): the buy box's OWN <details> disclosures
  // render inside the buy box — they are buy-box content, never
  // the body FAQ section's items.
  const disclosures = form.buyBoxDisclosures ?? [];
  if (disclosures.length > 0) {
    html += `<div data-buy-box-disclosures>${disclosures
      .map(
        (d) =>
          `<details style="border-top:1px solid #e5e7eb;padding:10px 0"><summary style="cursor:pointer;font-weight:600">${esc(d.q)}</summary><div style="padding-top:8px;color:#444">${esc(d.a)}</div></details>`,
      )
      .join("")}</div>`;
  }
  // The Product Details Gap setting (schema product_details.gap):
  // once the user stores a value, the column becomes a flex
  // column with that gap — the behaviour the React canvas had;
  // the one renderer now carries it on every surface, stamped
  // data-details-gap for the editor gate.
  const pdStored = form.schemaValues?.["product_details"] ?? {};
  if ((pdStored as Record<string, unknown>)["gap"] !== undefined) {
    const gapVal = Number(libraryValuesFor(form, "product_details")["gap"] ?? 12);
    const gap = Number.isFinite(gapVal) ? gapVal : 12;
    html = `<div data-details-column data-details-gap="${gap}" style="display:flex;flex-direction:column;gap:${gap}px">${html}</div>`;
  }
  return html;
}

/** Countdown Tier 3 placeholder for the exports: a countdown was
 *  detected but could not be cloned (app mount / JS-only / blocked
 *  fetch), so the export carries a diagnostic placeholder naming
 *  the detection source + warnings — never a fake timer. Mirrors
 *  how the bundle's Tier 3 diagnostic surfaces instead of a widget. */
export function countdownTier3Html(form: CloneForm): string {
  const model = countdownModelFromForm(form);
  const d = model.diagnostics;
  const items = [
    d.detection_source !== "none" ? `Detection: ${d.detection_source}` : "",
    d.fetch_status === "blocked"
      ? "The page fetch was blocked — this is not a no-countdown page."
      : "",
    ...d.warnings,
  ].filter(Boolean);
  return `<!-- Countdown detected but not cloned automatically (Tier 3): ${esc(d.detection_source)} --><div data-countdown-diagnostic="${esc(d.detection_source)}" style="border:2px dashed #d97706;background:#fffbeb;color:#78350f;border-radius:12px;padding:14px 16px;font-size:13.5px"><p style="margin:0 0 6px;font-weight:700;font-size:14.5px">Countdown detected — could not be cloned automatically</p>${items.length ? `<ul style="margin:0;padding-left:18px">${items.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}<p style="margin:8px 0 0">Recovery: fill the end behavior in by hand in Clone Studio Pro, or paste the timer's rendered HTML there and re-run detection.</p></div>`;
}

/** Wave 0 generic captures as scoped, purified HTML (the bundle
 *  Tier 2 rule: capture-time sanitize + DOMPurify before export,
 *  never raw). One scoped wrapper per captured region. */

// ---------------------------------------------------------------------
// Generic-block de-duplication + carousel mapping (2026-11-29).
//
// The source page itself often renders the same content TWICE —
// once in a region the analyzer maps to a native module and once
// inside a theme component (a Splide use-case rail, an ambient
// video band, a UGC rail) that lands in genericBlocks. Rendering
// both copies stacked a duplicated tail longer than half the page
// (draft 83: three generic blocks repeating the intro video, the
// use-case carousel and the UGC rail verbatim). The FeetyFirst-era
// subsumption only covered Tier-2 captures NESTED inside another
// rendering region; these blocks are INDEPENDENT captures, so the
// absorption lives here, at the one render entry every surface
// shares (canvas, previews, packages, Shopify export).
//
// A block is absorbed only on PROOF of duplication: it carries at
// least one media file, EVERY media identity in it is already
// rendered by a native module, and its visible-text signature is
// covered by the native text corpus. Absorbed blocks stay in the
// draft (data untouched) and are DECLARED in the output as an
// HTML comment — accounted, never a silent drop.
// ---------------------------------------------------------------------

/** Media identities for one URL: the last-two-segments file key,
 *  the bare filename stem (≥10 chars — unifies a CDN original with
 *  its mirrored copy, whose folder/extension differ), and a
 *  24-char stem prefix for hash-named files (a video's poster,
 *  mp4 and .m3u8 playlist share the hash prefix). Blob tokens are
 *  decoded first — the real path lives inside the token. */
export function mediaIdentitiesOf(url: string): string[] {
  let s = String(url ?? "").trim();
  if (!s) return [];
  if (s.startsWith("./blobs/") || s.startsWith("/blobs/")) {
    const tok = s.slice(s.indexOf("/blobs/") + 7);
    try {
      s = atob(tok.replace(/-/g, "+").replace(/_/g, "/"));
    } catch {
      s = tok;
    }
  }
  const path = s.split(/[?#]/)[0]!.replace(/\/+$/, "").toLowerCase();
  const segs = path.split("/").filter(Boolean);
  if (segs.length === 0) return [];
  const out: string[] = [];
  if (segs.length >= 2) out.push(`k:${segs.slice(-2).join("/")}`);
  const file = segs[segs.length - 1]!;
  const stem = file.replace(/\.[a-z0-9]+$/, "");
  if (stem.length >= 10) out.push(`n:${stem}`);
  if (stem.length >= 24) out.push(`p:${stem.slice(0, 24)}`);
  return out;
}

function addMediaIdentities(set: Set<string>, url: string): void {
  for (const id of mediaIdentitiesOf(url)) set.add(id);
}

/** Every media identity the page's NATIVE modules render, taken
 *  from the form's media-bearing fields (stored copy + source URL
 *  forms alike). */
export function nativeMediaIdentities(form: CloneForm): Set<string> {
  const set = new Set<string>();
  const f = form as unknown as Record<string, unknown>;
  const walk = (v: unknown): void => {
    if (typeof v === "string") {
      if (/^(https?:)?\/\/|\.\/blobs\/|\/blobs\//.test(v)) addMediaIdentities(set, v);
      return;
    }
    if (Array.isArray(v)) return v.forEach(walk);
    if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  for (const [k, v] of Object.entries(f)) {
    if (k === "genericBlocks" || k === "codeOverrides") continue;
    walk(v);
  }
  return set;
}

/** Word-token corpus of everything the native modules render
 *  (all form strings except the generic captures themselves). */
export function nativeTextCorpus(form: CloneForm): Set<string> {
  const words = new Set<string>();
  const f = form as unknown as Record<string, unknown>;
  const walk = (v: unknown): void => {
    if (typeof v === "string") {
      for (const w of v.toLowerCase().split(/[^a-z0-9à-ỹ]+/i)) {
        if (w.length >= 3) words.add(w);
      }
      return;
    }
    if (Array.isArray(v)) return v.forEach(walk);
    if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  for (const [k, v] of Object.entries(f)) {
    if (k === "genericBlocks" || k === "codeOverrides" || k === "customCss") continue;
    walk(v);
  }
  return words;
}

function genericBlockMedia(html: string): string[] {
  const urls: string[] = [];
  const re = /(?:src|data-src|poster)\s*=\s*["']([^"']+)["']|srcset\s*=\s*["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (m[1]) urls.push(m[1]);
    if (m[2]) {
      for (const part of m[2].split(",")) {
        const u = part.trim().split(/\s+/)[0];
        if (u) urls.push(u);
      }
    }
  }
  return urls;
}

export interface AbsorbedGenericBlock {
  id: string;
  mediaCount: number;
}

export function absorbGenericBlocks(form: CloneForm): {
  kept: GenericBlockForm[];
  absorbed: AbsorbedGenericBlock[];
} {
  const blocks = genericBlocksFor(form);
  const nativeMedia = nativeMediaIdentities(form);
  const corpus = nativeTextCorpus(form);
  const kept: GenericBlockForm[] = [];
  const absorbed: AbsorbedGenericBlock[] = [];
  for (const g of blocks) {
    const urls = genericBlockMedia(g.html ?? "");
    const identities = new Set<string>();
    for (const u of urls) for (const id of mediaIdentitiesOf(u)) identities.add(id);
    // Group identities per FILE (any one of a file's identity
    // forms matching natively covers that file).
    const files = new Map<string, string[]>();
    for (const u of urls) {
      const ids = mediaIdentitiesOf(u);
      if (ids.length) files.set(ids[0]!, ids);
    }
    let duplicate = files.size > 0;
    if (duplicate) {
      for (const ids of files.values()) {
        if (!ids.some((id) => nativeMedia.has(id))) {
          duplicate = false;
          break;
        }
      }
    }
    if (duplicate) {
      // Content signature: the block's visible words must be
      // covered by the native corpus (short/absent text passes —
      // the media proof already carries the block).
      const text = (g.html ?? "")
        .replace(/<[^>]+>/g, " ")
        .toLowerCase();
      const words = [...new Set(text.split(/[^a-z0-9à-ỹ]+/i).filter((w) => w.length >= 3))];
      if (words.length >= 5) {
        const covered = words.filter((w) => corpus.has(w)).length;
        if (covered / words.length < 0.7) duplicate = false;
      }
    }
    if (duplicate) absorbed.push({ id: g.id || "", mediaCount: files.size });
    else kept.push(g);
  }
  return { kept, absorbed };
}

// ---------------------------------------------------------------------
// Splide / custom-element carousel mapping for KEPT generic blocks:
// a surviving <splide-component> (or sibling theme carousel element)
// has no runtime in the clone, so its slides render as raw stacked
// <li> with bullets and empty buttons. The slides are rebuilt as a
// scroll-snap row (the accepted minimum mapping); video slides get
// a poster + a CSS-recreated play badge, and the theme's empty
// play <button> artifacts are removed.
// ---------------------------------------------------------------------

const GENERIC_CAROUSEL_CSS = `<style>
.cspc{position:relative}
.cspc-view{overflow:hidden}
.cspc-track{display:flex;gap:16px;transition:transform .45s ease}
.cspc-slide{flex:0 0 calc((100% - (var(--per,1) - 1) * 16px) / var(--per,1));min-width:0}
.cspc-slide img{max-width:100%;height:auto}
.cspc-nav{position:absolute;top:38%;width:40px;height:40px;min-height:0;border-radius:50%;border:1px solid #d5dbe1;background:#fff;color:#1c1c1e;font-size:22px;line-height:1;display:flex;align-items:center;justify-content:center;cursor:pointer;z-index:2;box-shadow:0 2px 8px rgba(16,24,40,.15);padding:0}
.cspc-nav.prev{left:-4px}
.cspc-nav.next{right:-4px}
.cspc-dots{display:flex;gap:6px;justify-content:center;margin-top:10px}
.cspc-dots button{width:10px;height:10px;min-height:0;border-radius:50%;border:0;padding:0;background:#d5dbe1;cursor:pointer}
.cspc-dots button[aria-current="true"]{background:var(--cspc-accent,#202223)}
.csp-vid{position:relative;display:block}
.csp-vid video{width:100%;height:auto;display:block;border-radius:12px;background:#000}
.csp-play{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:56px;height:56px;border-radius:50%;pointer-events:none}
.csp-play::after{content:"";position:absolute;left:23px;top:17px;border-left:16px solid #fff;border-top:11px solid transparent;border-bottom:11px solid transparent}
</style>`;

// A surviving theme carousel maps to the clone's shared slider
// with the source's measured behaviour (Stepprs inventory
// 2026-11-29): arrows on both edges + dots + LOOP (Next on the
// last page returns to the first) and NO autoplay, slides-per-
// view from the component's own data attributes. (The buy-box
// gallery's dots-only standard is separate and does not apply
// to body carousels.)
const GENERIC_CAROUSEL_SCRIPT = `<script>(function(){var w=document.currentScript.parentElement;if(!w)return;var track=w.querySelector('.cspc-track');var slides=w.querySelectorAll('.cspc-slide');var dots=w.querySelector('.cspc-dots');var prev=w.querySelector('.cspc-nav.prev');var next=w.querySelector('.cspc-nav.next');if(!track||slides.length===0)return;var i=0;function per(){return window.matchMedia('(max-width:749px)').matches?parseFloat(w.getAttribute('data-per-mobile'))||1:parseFloat(w.getAttribute('data-per-desktop'))||1;}function maxI(){return Math.max(0,Math.ceil(slides.length-per()));}function paint(){var p=per();w.style.setProperty('--per',p);track.style.transform='translateX(-'+(i*(100/p))+'%)';var m=maxI();dots.innerHTML='';for(var k=0;k<=m;k++){(function(k){var b=document.createElement('button');b.type='button';b.setAttribute('aria-label','Go to page '+(k+1));if(k===i)b.setAttribute('aria-current','true');b.addEventListener('click',function(){go(k);});dots.appendChild(b);})(k);}var hide=m===0;prev.style.display=hide?'none':'';next.style.display=hide?'none':'';dots.style.display=hide?'none':'';}function go(n){var m=maxI();i=n>m?0:(n<0?m:n);paint();}prev.addEventListener('click',function(){go(i-1);});next.addEventListener('click',function(){go(i+1);});window.addEventListener('resize',function(){if(i>maxI())i=maxI();paint();});paint();})();</script>`;

function genericCarouselHtml(slides: string[], compTag: string, accent: string): string {
  const perOf = (name: string, dflt: number): number => {
    const m = compTag.match(new RegExp(`${name}=["']([0-9.]+)["']`));
    const v = m ? parseFloat(m[1]!) : NaN;
    return Number.isFinite(v) && v > 0 ? v : dflt;
  };
  const perDesktop = perOf("data-slides-desktop", 1);
  const perMobile = perOf("data-slides-mobile", perDesktop);
  return `<div class="cspc" data-per-desktop="${perDesktop}" data-per-mobile="${perMobile}" style="--cspc-accent:${accent}"><div class="cspc-view"><div class="cspc-track">${slides.map((s) => `<div class="cspc-slide">${s}</div>`).join("")}</div></div><button type="button" class="cspc-nav prev" aria-label="Previous slide"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button><button type="button" class="cspc-nav next" aria-label="Next slide"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button><div class="cspc-dots"></div>${GENERIC_CAROUSEL_SCRIPT}</div>`;
}

function cleanGenericSlide(slideHtml: string, accent: string): string {
  let s = slideHtml;
  // Unwrap the theme's video custom element; keep its children.
  s = s.replace(/<internal-video\b[^>]*>/gi, "").replace(/<\/internal-video>/gi, "");
  // The theme's play button is dressed by its own JS; without the
  // runtime it is an empty square — remove it and, when the slide
  // holds a video, wrap the video with a CSS play badge instead.
  s = s.replace(/<button\b[^>]*class="[^"]*internal-video__play[^"]*"[^>]*>[\s\S]*?<\/button>/gi, "");
  if (/<video\b/i.test(s)) {
    s = s.replace(/<video\b([^>]*)>/i, (_m, attrs: string) => {
      let a = attrs;
      a = /preload\s*=/i.test(a) ? a.replace(/preload\s*=\s*["'][^"']*["']/i, 'preload="none"') : `${a} preload="none"`;
      if (!/controls/i.test(a)) a = `${a} controls`;
      return `<video${a}>`;
    });
    s = s.replace(/(<video\b[\s\S]*?<\/video>)/i, `<span class="csp-vid">$1<span class="csp-play" style="background:${accent}"></span></span>`);
  }
  s = s.replace(/<img\b(?![^>]*\bloading=)/gi, '<img loading="lazy"');
  return s;
}

export function transformGenericCarousel(html: string, accent: string): { html: string; transformed: boolean } {
  if (!/splide/i.test(html)) return { html, transformed: false };
  const compRe = /<splide-component\b[\s\S]*?<\/splide-component>/i;
  const comp = html.match(compRe);
  if (!comp) return { html, transformed: false };
  const slideRe = /<li\b[^>]*class="[^"]*splide__slide[^"]*"[^>]*>([\s\S]*?)<\/li>/gi;
  const slides: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = slideRe.exec(comp[0]))) slides.push(m[1]!);
  if (slides.length === 0) return { html, transformed: false };
  const tagM = comp[0].match(/<splide-component\b[^>]*>/i);
  const slider = genericCarouselHtml(
    slides.map((s) => cleanGenericSlide(s, accent)),
    tagM ? tagM[0] : "",
    accent,
  );
  return { html: html.replace(compRe, slider), transformed: true };
}

// Tier B preserved sections (Phase 2): settings substitution +
// block-group expansion + the distilled scoped CSS inlined, all
// wrapped in the scope element the CSS was distilled for
// (#csp-sec-<id>).
export function preservedSectionsFor(
  form: CloneForm,
): PreservedSectionForm[] {
  return (form.preservedSections ?? []).filter((p) => (p.html ?? "").trim());
}

function substitutePreservedSettings(
  text: string,
  settings: { id: string; value: string; icon?: boolean }[],
): string {
  let out = text;
  for (const s of settings) {
    out = out
      .split(`[[csp-set:${s.id}]]`)
      .join(s.icon ? ligatureIconSvg(s.value) : s.value);
  }
  return out;
}

/** Carousel micro-controller for preserved slider sections
 *  (Handoff 3B, Việc 2): source sliders (Splide/Swiper/Flickity)
 *  arrive with JS-frozen state — inline transforms that pin the
 *  track, slides beyond the first unreachable. The controller
 *  unfreezes the track into a native scroll-snap rail and wires
 *  the source's own prev/next buttons to scroll exactly one
 *  card stride. Plain page APIs only (never setAttribute),
 *  anchored on document.currentScript per the §10 rule. */
export const PRESERVED_SLIDER_CSS = (scopeId: string) =>
  `#${scopeId} .splide__track,#${scopeId} .swiper-wrapper,#${scopeId} .flickity-viewport{scrollbar-width:none}` +
  `#${scopeId} .splide__track::-webkit-scrollbar,#${scopeId} .swiper-wrapper::-webkit-scrollbar{display:none}` +
  // Build 76 (WS-A): the Slick formation — the track is
  // a flex row (its slides keep their captured widths,
  // so the visible count emerges from the source's own
  // sizing) and the list is the scroll window. Without
  // this the frozen capture formation (block track,
  // translate3d offset) stacked every slide at one
  // off-screen x (Mirel stamp 75: visible 3 -> 0).
  `#${scopeId} .slick-track{display:flex;flex-direction:row;align-items:stretch}` +
  `#${scopeId} .slick-slide{flex:0 0 auto;height:auto;min-height:0}` +
  `#${scopeId} .slick-list{scrollbar-width:none}` +
  `#${scopeId} .slick-list::-webkit-scrollbar{display:none}`;
const PRESERVED_GENERIC_SLIDER_CSS = (scopeId: string) =>
  `#${scopeId} .csp-snap-track{scrollbar-width:none}` +
  `#${scopeId} .csp-snap-track::-webkit-scrollbar{display:none}`;
/** Generic preserved-slider wiring (STEP-V5, Handoff 4B): a
 *  preserved image-slider section whose source construct is
 *  NOT a JS library rail (no splide/swiper/flickity markup —
 *  theme-native sliders) gets the same scroll-snap
 *  micro-controller treatment. The script self-verifies at
 *  runtime: it adopts the first track-like container that
 *  actually overflows horizontally with >=2 children, turns
 *  it into a snap scroller, and wires the section-level
 *  prev/next buttons (never buttons inside the cards). When
 *  nothing overflows it is a no-op. */
const PRESERVED_GENERIC_SLIDER_SCRIPT = `<script>(function(){var s=document.currentScript;var root=s&&s.parentElement;if(!root)return;var cands=root.querySelectorAll('[class*="slider" i],[class*="carousel" i],[class*="rail" i],[class*="track" i]');var track=null;for(var ci=0;ci<cands.length;ci++){var c=cands[ci];if(c.children.length>=2&&c.scrollWidth>c.clientWidth+8){track=c;break;}}if(!track){var all=root.querySelectorAll("div,ul,section");for(var ai=0;ai<all.length;ai++){var a=all[ai];if(a.children.length>=2&&a.scrollWidth>a.clientWidth+8){track=a;break;}}}if(!track)return;track.classList.add("csp-snap-track");track.style.overflowX="auto";track.style.scrollSnapType="x mandatory";var kids=track.children;for(var i=0;i<kids.length;i++){kids[i].style.scrollSnapAlign="start";}function stride(){if(kids.length>1){var d=kids[1].offsetLeft-kids[0].offsetLeft;if(d>0)return d;}return kids.length?kids[0].offsetWidth:track.clientWidth;}function wire(dir,re){var bs=root.querySelectorAll("button,a");for(var j=0;j<bs.length;j++){var b=bs[j];if(track.contains(b))continue;var tag=(b.getAttribute("aria-label")||"")+" "+(b.className&&b.className.baseVal!==undefined?"":String(b.className||""));if(re.test(tag)){(function(btn){btn.addEventListener("click",function(ev){ev.preventDefault();track.scrollBy({left:dir*stride(),behavior:"smooth"});});})(b);}}}wire(-1,/prev|previous|arrow-left|chevron-left/i);wire(1,/next|arrow-right|chevron-right/i);})();</script>`;
export const PRESERVED_SLIDER_SCRIPT = `<script>(function(){var s=document.currentScript;var root=s&&s.parentElement;if(!root)return;var slick=root.querySelector(".slick-track");if(slick){var win=slick.parentElement;if(win){slick.style.transform="";win.style.overflowX="auto";win.style.scrollSnapType="x mandatory";var sk=slick.children;for(var i2=0;i2<sk.length;i2++){sk[i2].style.scrollSnapAlign="start";}var stride2=function(){if(sk.length>1){var d=sk[1].offsetLeft-sk[0].offsetLeft;if(d>0)return d;}return sk.length?sk[0].offsetWidth:win.clientWidth;};var wire2=function(sel,dir){var bs=root.querySelectorAll(sel);for(var j2=0;j2<bs.length;j2++){(function(b){b.addEventListener("click",function(ev){ev.preventDefault();win.scrollBy({left:dir*stride2(),behavior:"smooth"});});})(bs[j2]);}};wire2(".slick-prev",-1);wire2(".slick-next",1);}return;}var track=root.querySelector(".splide__track,.swiper-wrapper,.flickity-viewport");if(!track)return;var list=track.querySelector(".splide__list")||track;track.style.transform="";list.style.transform="";track.style.overflowX="auto";track.style.scrollSnapType="x mandatory";var kids=list.children;for(var i=0;i<kids.length;i++){kids[i].style.scrollSnapAlign="start";}function stride(){if(kids.length>1){var d=kids[1].offsetLeft-kids[0].offsetLeft;if(d>0)return d;}return kids.length?kids[0].offsetWidth:track.clientWidth;}function wire(sel,dir){var bs=root.querySelectorAll(sel);for(var j=0;j<bs.length;j++){(function(b){b.addEventListener("click",function(ev){ev.preventDefault();track.scrollBy({left:dir*stride(),behavior:"smooth"});});})(bs[j]);}}wire(".splide__arrow--prev,.swiper-button-prev",-1);wire(".splide__arrow--next,.swiper-button-next",1);})();</script>`;

// Preserved media wiring (Handoff 3B): a preserved section's
// own <video> elements keep their source markup, but the
// source component's JS (which toggled play/pause from its
// overlay button) is stripped by the sanitizer — an unwired
// overlay button would be a dead control in the Stage 3
// interaction sweep. This generic wiring pairs every button
// with the <video> held by its smallest enclosing card and
// toggles playback. Nav/arrow buttons are excluded (the
// slider controller owns those).
/** Build 56 (G-CAROUSEL): the vanilla Splide construct for
 *  a preserved section whose carousel was MEASURED at the
 *  source (PreservedSectionForm.carousel, from the
 *  component's own data attributes). The track becomes the
 *  window (overflow hidden), the list a translating flex
 *  row whose slides take the measured per-view share, the
 *  source's own arrows step it, pagination dots are
 *  generated per position, and autoplay runs ONLY when the
 *  source measured it. Loop-clone slides were removed at
 *  extraction; the runtime also hides any stragglers on
 *  legacy drafts. destroyDesktop sections get the
 *  construct only under the mobile media query — on
 *  desktop the source itself destroys the carousel. */
// Build 57 (WS1 follow-on): a carousel is SELF-FORMED when
// the source library's runtime already sized + spaced the
// slides — either the precalc class system (width/margin
// from inline CSS vars) or INLINE styles the library wrote
// onto the slide elements at capture (Splide applies its
// gap as inline margin-right and its per-view width as
// inline width). A self-formed track must not receive the
// construct's own gap/basis: the two spacing systems add
// (region-67: stride 455+40 inline margin+40 flex gap = 535
// vs the source's 495, displacing the whole window by
// idx×40px). Detection is structural — the slide elements'
// own attributes — never a section or store identity.
export const slideSelfFormed = (html: string): boolean =>
  /splide--precalc-width/.test(html) ||
  /<[^>]*class="[^"]*splide__slide[^"]*"[^>]*style="[^"]*(?:margin-right|width)\s*:/.test(html) ||
  /<[^>]*style="[^"]*(?:margin-right|width)\s*:[^"]*"[^>]*class="[^"]*splide__slide/.test(html);

/** Build 62 (WS-C): the mobile re-formation for
 *  self-formed carousel tracks — shared verbatim by the
 *  preview (CAROUSEL_CSS) and Liquid surfaces so both
 *  emit identical CSS for the same section. */
export const carouselMobileReformCss = (
  scopeId: string,
  c: NonNullable<import("./clone-shared").PreservedSectionForm["carousel"]>,
): string => {
  const perM = c.perViewMobile > 0 ? c.perViewMobile : 1;
  const gapM = Math.max(0, Math.round(c.gapMobilePx));
  const spM = Math.max(0, Math.round(c.sidePaddingMobilePx ?? 0));
  return (
    `@media (max-width: 749px){` +
    (spM > 0
      ? `#${scopeId} .splide__track{padding-right:${spM}px!important}`
      : "") +
    `#${scopeId} .splide__slide{width:calc((100% - ${Math.round(gapM * (perM - 1))}px) / ${perM})!important;margin-right:${gapM}px!important}` +
    `#${scopeId} .splide__slide:last-child{margin-right:0!important}}`
  );
};

const CAROUSEL_CSS = (
  scopeId: string,
  c: NonNullable<import("./clone-shared").PreservedSectionForm["carousel"]>,
  precalc = false,
) => {
  // Build 56 (G-CAROUSEL): themes with the splide--precalc-
  // width system form slides THEMSELVES — width from
  // (100% + var(--gap)) / var(--columns) - var(--gap) and
  // spacing from margin-right: var(--gap), with the vars
  // inline on the component. The construct then contributes
  // ONLY the track window + runtime translation; imposing
  // its own gap/basis/margin on top double-spaces the
  // stride (clone 440.7/300 vs source 421/280).
  if (precalc) {
    const minimal =
      `#${scopeId} splide-component{display:block}` +
      `#${scopeId} .splide__track{overflow:hidden}` +
      // Build 76 (WS-A): the construct guarantees the
      // list's box model itself (a flex row) — on stamp
      // 75 the list's formation depended on the theme's
      // own CSS surviving into the clone, and where it
      // didn't the slides stacked as a block list under
      // the translating script (blank carousel zones).
      `#${scopeId} .splide__list{display:flex;flex-direction:row;margin:0;padding:0;list-style:none;transition:transform .5s ease;will-change:transform}` +
      `#${scopeId} .splide__pagination{list-style:none}`;
    // Build 62 (WS-C): a self-formed track's inline styles
    // are the DESKTOP formation frozen at capture (Stepprs
    // testimonials: width calc(50% − 20px), margin-right
    // 40px — the source's JS re-forms it at mobile, the
    // clone has no such JS, so at 380px the cards squeezed
    // to 95px columns with 1258px-tall text). The measured
    // mobile config (perViewMobile / gapMobilePx, read off
    // the source's own data attributes at extraction)
    // re-forms the slides at ≤749px; !important because the
    // frozen formation is inline. Desktop is untouched —
    // the inline desktop formation stands there.
    const mobileReform = carouselMobileReformCss(scopeId, c);
    return c.destroyDesktop
      ? `@media (max-width: 749px){${minimal}}` + mobileReform
      : minimal + mobileReform;
  }
  const basis = (per: number, gap: number) =>
    `flex:0 0 calc((100% - ${Math.max(0, Math.round(gap * (per - 1)))}px) / ${per});min-width:0`;
  const core =
    `#${scopeId} splide-component{display:block}` +
    `#${scopeId} .splide__track{overflow:hidden}#${scopeId} .splide__slide{margin:0}` +
    `#${scopeId} .splide__list{display:flex;gap:${c.gapDesktopPx}px;transition:transform .5s ease;will-change:transform;margin:0;padding:0;list-style:none}` +
    `#${scopeId} .splide__slide{${basis(c.visibleColsDesktop ?? c.perViewDesktop, c.gapDesktopPx)}}` +
    `#${scopeId} .splide__pagination{list-style:none}`;
  const mobile =
    `@media (max-width: 749px){` +
    `#${scopeId} .splide__list{gap:${c.gapMobilePx}px}` +
    `#${scopeId} .splide__slide{${basis(c.perViewMobile, c.gapMobilePx)}}` +
    `}`;
  return c.destroyDesktop
    ? `@media (max-width: 749px){` +
        `#${scopeId} splide-component{display:block}` +
        `#${scopeId} .splide__track{overflow:hidden}#${scopeId} .splide__slide{margin:0}` +
        `#${scopeId} .splide__list{display:flex;gap:${c.gapMobilePx}px;transition:transform .5s ease;will-change:transform;margin:0;padding:0;list-style:none}` +
        `#${scopeId} .splide__slide{${basis(c.perViewMobile, c.gapMobilePx)}}` +
        `}`
    : core + mobile;
};
// Build 62 (WS-C): the captured initial offset is a
// DESKTOP-formation quantity — its within-slide phase
// (off % stride) reproduces the source's frozen scroll
// position only at the capture formation. At mobile the
// source's own JS rests on a slide boundary, so the
// runtime applies phase 0 there (the slide INDEX still
// carries over); a desktop phase at the mobile stride
// rested the Stepprs testimonials track mid-slide, with
// card text clipped at the viewport edge (mobile-fidelity
// CONTAIN). Identical logic in CAROUSEL_SCRIPT_LIQUID.
const CAROUSEL_SCRIPT = `<script>(function(){var s=document.currentScript;var root=s&&s.parentElement;if(!root)return;var comp=root.querySelector("splide-component");if(!comp)return;var list=comp.querySelector(".splide__list");if(!list)return;var kids=[];for(var i=0;i<list.children.length;i++){var ch=list.children[i];if(/--clone/.test(String(ch.className||""))){ch.style.display="none";}else{kids.push(ch);}}if(kids.length===0)return;for(var q=0;q<kids.length;q++){kids[q].removeAttribute("aria-hidden");}function num(n,d){var v=parseFloat(comp.getAttribute(n));return isFinite(v)&&v>0?v:d;}var perM=num("data-slides-mobile",1),perD=num("data-slides-desktop",1);var move=num("data-per-move-desktop",1);var loop=comp.getAttribute("data-type")==="loop";var destroy=comp.getAttribute("data-destroy-desktop")==="true";var idx=0;function mobile(){return window.matchMedia("(max-width: 749px)").matches;}function active(){return !(destroy&&!mobile());}function per(){return mobile()?perM:perD;}function maxI(){return Math.max(0,kids.length-Math.ceil(per()));}function stride(){if(kids.length>1){var d=kids[1].offsetLeft-kids[0].offsetLeft;if(d>0)return d;}return kids.length?kids[0].offsetWidth:0;}var base=0,phase=0;if(loop&&active()&&kids.length>=2){var pc=Math.min(kids.length,Math.ceil(per()));for(var a=kids.length-pc;a<kids.length;a++){var c1=kids[a].cloneNode(true);c1.classList.add("splide__slide--clone");c1.setAttribute("aria-hidden","true");c1.removeAttribute("id");list.insertBefore(c1,list.firstChild);}for(var b=0;b<pc;b++){var c2=kids[b].cloneNode(true);c2.classList.add("splide__slide--clone");c2.setAttribute("aria-hidden","true");c2.removeAttribute("id");list.appendChild(c2);}base=pc*(stride()||0);}var dotsBox=comp.querySelector(".splide__pagination");function paintDots(){if(!dotsBox)return;var m=maxI();if(dotsBox.children.length!==m+1){dotsBox.innerHTML="";for(var k=0;k<=m;k++){(function(k){var b=document.createElement("button");b.type="button";b.setAttribute("aria-label","Go to slide "+(k+1));b.addEventListener("click",function(){go(k);});dotsBox.appendChild(b);})(k);}}for(var j=0;j<dotsBox.children.length;j++){var on=j===idx;dotsBox.children[j].classList.toggle("is-active",on);dotsBox.children[j].style.opacity=on?"1":"0.35";}}function paintNav(){if(!prev&&!next)return;if(loop){if(prev)prev.disabled=false;if(next)next.disabled=false;return;}if(prev)prev.disabled=idx<=0;if(next)next.disabled=idx>=maxI();}function go(n){var m=maxI();if(loop){idx=((n%(m+1))+(m+1))%(m+1);}else{idx=Math.max(0,Math.min(m,n));}list.style.transform="translateX("+(-(base+phase+idx*stride()))+"px)";paintDots();paintNav();}var prev=comp.querySelector(".splide__arrow--prev"),next=comp.querySelector(".splide__arrow--next");if(prev){prev.removeAttribute("disabled");prev.addEventListener("click",function(e){e.preventDefault();go(idx-move);});}if(next){next.removeAttribute("disabled");next.addEventListener("click",function(e){e.preventDefault();go(idx+move);});}window.addEventListener("resize",function(){go(idx);});var off=parseFloat(comp.getAttribute("data-csp-initial-offset"))||0;if(off>0&&stride()>0){phase=mobile()?0:off%stride();go(Math.floor(off/stride()));}else{go(0);}if(comp.getAttribute("data-autoplay")==="true"){var t=setInterval(function(){if(active())go(idx+move);},num("data-autoplay-speed",5)*1000);comp.addEventListener("pointerdown",function(){clearInterval(t);},{once:true});}})();</script>`;

const PRESERVED_MEDIA_SCRIPT = `<script>(function(){var s=document.currentScript;var root=s&&s.parentElement;if(!root)return;function wire(b){if(/arrow|prev|next|swiper-button/i.test(b.className||""))return;var card=b.parentElement,vid=null;while(card&&root.contains(card)){var v=card.querySelector("video");if(v){vid=v;break;}card=card.parentElement;}if(!vid)return;function paint(){var playing=!vid.paused&&!vid.ended;b.style.opacity=playing?"0":"";b.style.pointerEvents=playing?"none":"";}function toggle(ev){if(ev)ev.preventDefault();if(vid.paused){var pr=vid.play();if(pr&&pr.catch)pr.catch(function(){});}else{vid.pause();}paint();}b.addEventListener("click",toggle);vid.addEventListener("click",toggle);vid.addEventListener("play",paint);vid.addEventListener("pause",paint);vid.addEventListener("ended",paint);paint();}var btns=root.querySelectorAll("button");for(var i=0;i<btns.length;i++){wire(btns[i]);}})();</script>`;

/** Build 63 (WS-E): the disclosure_group runtime for
 *  preserved sections whose accordions are NOT native
 *  <details> — button[aria-expanded] + panel divs whose
 *  toggle behaviour lived in the source theme's JS (which
 *  the clone never ships). At init the runtime enforces
 *  the CAPTURED rest state (the trigger's aria-expanded as
 *  preserved): a closed-at-capture panel is hidden even if
 *  the distilled CSS paints it, an open one stays open.
 *  Clicks flip aria-expanded and the panel's hidden state
 *  together — the construct's behaviour, cloned. Panel
 *  resolution: aria-controls id, else the trigger's item
 *  container's panel-marked descendant, else the trigger's
 *  next element sibling. */
export const PRESERVED_DISCLOSURE_SCRIPT = `<script>(function(){var s=document.currentScript;var root=s&&s.parentElement;if(!root)return;function panelFor(t){var id=t.getAttribute("aria-controls");if(id){var p=root.querySelector('[id="'+id+'"]');if(p)return p;}var box=t.parentElement;for(var up=0;up<3&&box&&root.contains(box);up++){var cand=box.querySelector("[data-disclosure-panel],.accordion__content,.collapsible__content,.faq__answer,.disclosure__panel");if(cand&&cand!==t&&!cand.contains(t))return cand;box=box.parentElement;}var n=t.nextElementSibling;return n||null;}function apply(t){var open=t.getAttribute("aria-expanded")==="true";var p=panelFor(t);if(p)p.hidden=!open;}var ts=root.querySelectorAll("[aria-expanded]");for(var i=0;i<ts.length;i++){(function(t){apply(t);t.addEventListener("click",function(){var open=t.getAttribute("aria-expanded")==="true";t.setAttribute("aria-expanded",open?"false":"true");apply(t);});})(ts[i]);}})();</script>`;

export function sectionHasDisclosureGroup(html: string): boolean {
  return /aria-expanded/i.test(html);
}

/** Build 64 (WS2): the preserved-modal runtime. Sections
 *  whose dialog trigger was wired at build time
 *  (wirePreservedModals: trigger carries
 *  data-csp-modal-open, body is a native <dialog
 *  data-csp-modal>) get open/close behaviour: showModal
 *  on the trigger, close on the marked close buttons,
 *  on backdrop click, and on Esc (native). */
export const PRESERVED_MODAL_SCRIPT = `<script>(function(){var s=document.currentScript;var root=s&&s.parentElement;if(!root)return;var opens=root.querySelectorAll("[data-csp-modal-open]");for(var i=0;i<opens.length;i++){(function(btn){btn.addEventListener("click",function(){var id=btn.getAttribute("data-csp-modal-open");var d=root.querySelector('[data-csp-modal="'+id+'"]');if(d&&typeof d.showModal==="function"){try{d.showModal();}catch(e){d.setAttribute("open","");}}});})(opens[i]);}var closes=root.querySelectorAll("[data-csp-modal-close]");for(var j=0;j<closes.length;j++){(function(btn){btn.addEventListener("click",function(){var d=btn.closest("dialog");if(d&&typeof d.close==="function")d.close();});})(closes[j]);}var dialogs=root.querySelectorAll("dialog[data-csp-modal]");for(var k=0;k<dialogs.length;k++){(function(d){d.addEventListener("click",function(e){if(e.target===d&&typeof d.close==="function")d.close();});})(dialogs[k]);}})();</script>`;

export function sectionHasModal(html: string): boolean {
  return /data-csp-modal-open/i.test(html);
}

/** Fail-closed token sweep (CS-1, Handoff 4A): after every
 *  substitution pass, NO raw [[csp-…]] placeholder may reach a
 *  rendered surface — a legacy stored draft whose block values
 *  predate path-bound binding can still carry keys the template
 *  no longer fills. Unfilled tokens render as nothing, never as
 *  visible text. */
export function sweepCspTokens(html: string): string {
  return html.replace(/\[\[csp-(?:set|block):[\w-]+\]\]/g, "");
}

/** Legacy splice repair (Handoff 4B, D3 tail): drafts distilled
 *  before the declaration-boundary fix carry spliced properties
 *  — the old reveal neutralizer ate the "visibility:hidden" tail
 *  of "backface-visibility:hidden" and fused the NEXT declaration
 *  onto the stump ("backface-display:-ms-flexbox",
 *  "backface-box-sizing:border-box"), destroying that declaration.
 *  No real CSS property starts with "backface-" except
 *  backface-visibility itself, so the pattern is unambiguous:
 *  restore both declarations. A no-op on clean CSS. */
export function repairSplicedDeclarations(text: string): string {
  return text.replace(
    /(?<![-\w])backface-(?!visibility\b)([a-z][a-z-]*)\s*:/gi,
    "backface-visibility:hidden;$1:",
  );
}

/** Legacy unbalanced-rule sweep (Handoff 4B, D3 tail): drafts
 *  distilled before the selector-balance fix carry rule preludes
 *  whose functional pseudo-classes were shredded by naive
 *  comma-splitting — ":not([disabled]" with its ")" lost (and
 *  fragments cross-spliced across rules). In CSS tokenization an
 *  unclosed "(" consumes everything until its match, so ONE such
 *  prelude silently swallows every following rule in the sheet
 *  (draft 141's UGC sheet lost ~265 of 380 rules this way,
 *  including the play button's overlay layout). The shredded
 *  selector itself is unrecoverable, so the sweep DROPS any rule
 *  whose prelude parens are unbalanced and any declaration whose
 *  value parens are unbalanced, recursing into grouping blocks
 *  (@media/@supports/@keyframes…). Valid CSS is untouched:
 *  parens balance per prelude and per declaration by definition
 *  (strings and comments excluded from the count). */
export function dropUnbalancedCssRules(css: string): string {
  const isGroup = (prelude: string) =>
    /^@(media|supports|layer|container|scope|keyframes|-[a-z]+-keyframes)\b/i.test(
      prelude.trim(),
    );
  // Split a rule list into (prelude, block|null) items. The scan
  // is string/comment aware; parens are counted in preludes only.
  function scanRules(text: string): { prelude: string; block: string | null }[] {
    const items: { prelude: string; block: string | null }[] = [];
    let i = 0;
    const n = text.length;
    while (i < n) {
      let prelude = "";
      let paren = 0;
      let str: string | null = null;
      let comment = false;
      let terminator: "{" | ";" | null = null;
      while (i < n) {
        const ch = text[i];
        const nx = text[i + 1] ?? "";
        if (comment) {
          prelude += ch;
          if (ch === "*" && nx === "/") { prelude += nx; i += 2; comment = false; continue; }
          i++; continue;
        }
        if (str) {
          prelude += ch;
          if (ch === "\\") { prelude += nx; i += 2; continue; }
          if (ch === str) str = null;
          i++; continue;
        }
        if (ch === "/" && nx === "*") { comment = true; prelude += ch; i++; continue; }
        if (ch === '"' || ch === "'") { str = ch; prelude += ch; i++; continue; }
        if (ch === "(") paren++;
        else if (ch === ")") paren--;
        // The prelude ends at the first unquoted "{" or ";"
        // REGARDLESS of paren depth: a shredded prelude's "(" is
        // unclosed by definition, and letting it hold the scan
        // open would merge the following rules into the corpse —
        // the very swallow this sweep exists to contain. (In
        // valid CSS a prelude's "{" never sits inside parens
        // except within a quoted string, handled above.)
        else if (ch === "{") { terminator = "{"; i++; break; }
        else if (ch === ";") { terminator = ";"; i++; break; }
        prelude += ch; i++;
      }
      if (terminator === null) {
        if (prelude.trim()) items.push({ prelude, block: null });
        break;
      }
      if (terminator === ";") {
        items.push({ prelude: prelude + ";", block: null });
        continue;
      }
      // Consume the block with brace counting (string/comment
      // aware, paren-agnostic: braces delimit the block even when
      // a broken value inside carries stray parens).
      let block = "";
      let depth = 1;
      str = null; comment = false;
      while (i < n && depth > 0) {
        const ch = text[i];
        const nx = text[i + 1] ?? "";
        if (comment) {
          block += ch;
          if (ch === "*" && nx === "/") { block += nx; i += 2; comment = false; continue; }
          i++; continue;
        }
        if (str) {
          block += ch;
          if (ch === "\\") { block += nx; i += 2; continue; }
          if (ch === str) str = null;
          i++; continue;
        }
        if (ch === "/" && nx === "*") { comment = true; block += ch; i++; continue; }
        if (ch === '"' || ch === "'") { str = ch; block += ch; i++; continue; }
        if (ch === "{") depth++;
        else if (ch === "}") { depth--; if (depth === 0) { i++; break; } }
        block += ch; i++;
      }
      items.push({ prelude, block });
    }
    return items;
  }
  function parenBalance(text: string): number {
    let bal = 0;
    let str: string | null = null;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (str) {
        if (ch === "\\") i++;
        else if (ch === str) str = null;
        continue;
      }
      if (ch === '"' || ch === "'") { str = ch; continue; }
      if (ch === "(") bal++;
      else if (ch === ")") bal--;
    }
    return bal;
  }
  // Drop declarations whose VALUE parens are unbalanced; a ";"
  // inside parens or strings never splits.
  function cleanDeclarations(block: string): string {
    const decls: string[] = [];
    let cur = "";
    let paren = 0;
    let str: string | null = null;
    for (let i = 0; i < block.length; i++) {
      const ch = block[i];
      if (str) {
        cur += ch;
        if (ch === "\\") { cur += block[i + 1] ?? ""; i++; }
        else if (ch === str) str = null;
        continue;
      }
      if (ch === '"' || ch === "'") { str = ch; cur += ch; continue; }
      if (ch === "(") paren++;
      else if (ch === ")") paren--;
      if (ch === ";" && paren <= 0) { decls.push(cur); cur = ""; continue; }
      cur += ch;
    }
    if (cur.trim()) decls.push(cur);
    return decls
      .filter((d) => parenBalance(d) === 0)
      .join(";");
  }
  function process(text: string): string {
    let out = "";
    for (const item of scanRules(text)) {
      if (item.block === null) { out += item.prelude; continue; }
      if (parenBalance(item.prelude) !== 0) continue; // shredded selector: drop the rule, save the sheet
      if (isGroup(item.prelude)) {
        out += item.prelude + "{" + process(item.block) + "}";
      } else {
        out += item.prelude + "{" + cleanDeclarations(item.block) + "}";
      }
    }
    return out;
  }
  return process(css);
}

/** CS-4 overflow guard (Handoff 4A): media inside a preserved
 *  section can never blow out past its container — unless the
 *  element was explicitly marked as an ambient background
 *  cover at sanitize time (data-csp-cover). */
export const preservedOverflowGuardCss = (scopeId: string) =>
  `#${scopeId}{overflow-x:clip}` +
  // Build 57 (WS2): the media rule is ZERO-SPECIFICITY
  // (:where() on the scope anchor AND on the :not) — at its
  // old #id specificity (1,1,1) it overrode the theme's own
  // formed-media rules (.media>img{height:100%} at 0,1,1),
  // collapsing ratio-box media to natural height inside
  // their frames (the multicolumn fillH failures). The guard
  // is a safety net for UNFORMED media; formed media obeys
  // the theme. The scope-root overflow-x:clip above keeps
  // full specificity — it is the blowout backstop.
  `:where(#${scopeId}) img:where(:not([data-csp-cover])),:where(#${scopeId}) svg,:where(#${scopeId}) video:where(:not([data-csp-cover])){max-width:100%;height:auto}` +
  // Build 49 (B49-5): reveal end-state belt. Dawn-family
  // scroll-trigger elements sit at opacity .01 until the
  // theme's IntersectionObserver adds the in-class; the
  // observer never ships in a clone, so any reveal-vocabulary
  // element that SURVIVES sanitize (a stored draft predating
  // the vocabulary, a variant spelling) is forced to its
  // revealed end state here — the section paints its content
  // instead of a tinted blank (CloudSole Testimonials /
  // Frequently Bought With, FeetyFirst below-fold, report
  // 141–144 eye pass).
  `#${scopeId} .scroll-trigger,#${scopeId} [data-aos]{opacity:1!important;visibility:visible!important;transform:none!important}` +
  // Build 49 (B49-11): closed-<details> semantics. The UA
  // hides a closed details' non-summary children, but author
  // display rules in distilled theme CSS (Dawn's accordion
  // content grids) override the UA rule and paint every FAQ
  // answer open. Restate the UA rule at author level inside
  // preserved scopes.
  `#${scopeId} details:not([open])>*:not(summary){display:none!important}`;

/** CS-3 PUA fallback (Handoff 4A): when the section's icon
 *  webfont (a distilled @font-face) fails to load — cross-origin
 *  blocked or missing — private-use-area glyphs in rating/star
 *  elements would render as empty boxes. After fonts settle,
 *  any family that failed its check has its PUA glyphs inside
 *  star/rating elements replaced with a plain ★. Plain page
 *  APIs only. */

/** Build 57 (WS4) — the preserved buy-box variant→gallery
 *  controller. A preserved (Tier-B) buy box keeps the
 *  source theme's variant picker and media gallery as
 *  markup, but the theme JS that wired them is gone, so a
 *  swatch click changed nothing (Build 54 eye pass B-1:
 *  0/3 clones synced). The controller rebuilds the wiring
 *  from the section's OWN surviving data, exactly the way
 *  the theme did: the selected variant id (the product
 *  form's [name="id"] control, kept current by the picker
 *  markup itself) -> the variant's featured media (the
 *  section's embedded product JSON, when it survived
 *  sanitization) -> the gallery item carrying that
 *  data-media-id, brought into the window (track transform
 *  for library galleries, scroll for scrollable lists).
 *  No data, no behavior: when the JSON or the media ids
 *  did not survive, the controller no-ops. */
export const VARIANT_GALLERY_SCRIPT = `<script>(function(){var s=document.currentScript;var root=s&&s.parentElement;if(!root)return;var media=root.querySelectorAll("[data-media-id]");if(media.length<2)return;var map=null;var scripts=root.querySelectorAll('script[type="application/json"]');for(var i=0;i<scripts.length;i++){var t=scripts[i].textContent||"";if(t.indexOf("featured_media")<0&&t.indexOf("featured_image")<0)continue;try{var j=JSON.parse(t);var vs=j.variants||(j.product&&j.product.variants);if(vs&&vs.length){map={};for(var k=0;k<vs.length;k++){var v=vs[k];var fm=v.featured_media||v.featured_image;if(fm&&fm.id!=null)map[String(v.id)]=String(fm.id);}break;}}catch(e){}}if(!map)return;function selectedId(){var idEl=root.querySelector('[name="id"]');if(idEl&&idEl.value)return String(idEl.value);var chk=root.querySelector("[data-variant-id]:checked,[data-variant-id][aria-checked=\"true\"]");if(chk)return String(chk.getAttribute("data-variant-id"));return null;}function activate(mid){var item=null;for(var i=0;i<media.length;i++){if(String(media[i].getAttribute("data-media-id"))===String(mid)){item=media[i];break;}}if(!item)return;for(var j=0;j<media.length;j++){media[j].removeAttribute("aria-hidden");}var list=item.parentElement;var track=item.closest("[class*=\"__list\"],[class*=\"track\"],[data-gallery-track]");if(track&&track!==list){var base=track.children&&track.children[0]?track.children[0].offsetLeft:0;track.style.transform="translateX("+(-(item.offsetLeft-base))+"px)";return;}var scroller=item.parentElement;while(scroller&&scroller!==root){var cs=getComputedStyle(scroller);if(/(auto|scroll)/.test(cs.overflowX||"")){scroller.scrollTo({left:Math.max(0,item.offsetLeft-scroller.offsetLeft-8),behavior:"smooth"});return;}scroller=scroller.parentElement;}if(item.scrollIntoView)item.scrollIntoView({block:"nearest",inline:"center",behavior:"smooth"});}function sync(){var id=selectedId();if(id&&map[id])activate(map[id]);}root.addEventListener("change",function(){setTimeout(sync,0);});root.addEventListener("click",function(e){var t=e.target;if(t&&t.closest&&t.closest("[data-variant-id],label,button"))setTimeout(sync,30);});})();</script>`;

/** The emission gate for VARIANT_GALLERY_SCRIPT: the
 *  section's own html must carry BOTH a media gallery
 *  (data-media-id items) and a variant control surface
 *  (the product form's id control or a variant picker). */
export function sectionHasVariantGallery(html: string): boolean {
  if (!/data-media-id/.test(html)) return false;
  return /name="id"|data-variant|variant-selects|variant-radios|product-form/i.test(html);
}

const PRESERVED_FONT_FALLBACK_SCRIPT = `<script>(function(){var s=document.currentScript;var root=s&&s.parentElement;if(!root||!document.fonts||!document.fonts.check)return;var styleText="";var styles=root.querySelectorAll("style");for(var i=0;i<styles.length;i++)styleText+=styles[i].textContent||"";var fams=[];var re=/@font-face *\{[^}]*font-family *: *([^;}]+)/gi;}]+)/gi;var m;while((m=re.exec(styleText))){var f=m[1].trim().replace(/["']/g,"");if(f&&fams.indexOf(f)<0)fams.push(f);}if(!fams.length)return;document.fonts.ready.then(function(){var failed=false;for(var i=0;i<fams.length;i++){try{if(!document.fonts.check('16px "'+fams[i]+'"'))failed=true;}catch(e){}}if(!failed)return;var els=root.querySelectorAll('[class*="star" i],[class*="rating" i],[class*="jdgm" i]');for(var j=0;j<els.length;j++){var el=els[j];var walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);var nodes=[];var n;while((n=walker.nextNode()))nodes.push(n);for(var k=0;k<nodes.length;k++){if(/[\uE000-\uF8FF]/.test(nodes[k].nodeValue||""))nodes[k].nodeValue=(nodes[k].nodeValue||"").replace(/[\uE000-\uF8FF]/g,"\u2605");}}});})();</script>`;

/** Announcement-bar countdown hydration (WS3-V4, Handoff 4A):
 *  a preserved announcement bar carries the source's static
 *  timer digits; this wiring finds the digit cluster (the last
 *  three bare digit text nodes — HH MM SS, or the last two —
 *  MM SS) inside the bar and ticks it down once per second,
 *  preserving each node's zero-padded width. Plain page APIs. */
const ANNOUNCEMENT_HYDRATION_SCRIPT = `<script>(function(){var s=document.currentScript;var root=s&&s.parentElement;if(!root)return;var walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);var digits=[];var n;while((n=walker.nextNode())){var pn=n.parentNode;if(pn&&/^(SCRIPT|STYLE|TEMPLATE)$/.test(pn.nodeName))continue;var t=(n.nodeValue||"").trim();if(/^[0-9]{1,3}$/.test(t))digits.push({node:n,text:t});}if(digits.length>=2){var groups=digits.slice(-3);var vals=groups.map(function(g){return parseInt(g.text,10);});var total=vals.length===3?vals[0]*3600+vals[1]*60+vals[2]:vals[0]*60+vals[1];if(!(total>0))return;var adopted=false;setInterval(function(){var mt=(typeof window!=="undefined")?window.__cspCountdownEnd:undefined;if(typeof mt==="number"){var mr=Math.max(0,Math.round((mt-Date.now())/1000));if(adopted||Math.abs(mr-total)<=120){adopted=true;total=mr;}}if(!adopted)total=total>0?total-1:0;var v=vals.length===3?[Math.floor(total/3600),Math.floor(total%3600/60),total%60]:[Math.floor(total/60),total%60];for(var i=0;i<groups.length;i++){var str=String(v[i]);while(str.length<groups[i].text.length)str="0"+str;groups[i].node.nodeValue=str;groups[i].text=str;}},1000);return;}
// Build 50 (unit-labelled bars): unit-labelled timers — the digits
// ride inside mixed text ("00 Days 16 Hrs 24 Mins 05 Secs"),
// so the bare-digit walk above finds nothing and the bar
// froze at its captured text. Collect the labelled groups
// in order, tick the same total, rewrite each number in
// place keeping its label and zero-padding.
var labelled=[];var walker2=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);var m;var unitRe=/([0-9]{1,3}) *(days?|hrs?|hours?|mins?|minutes?|secs?|seconds?)/gi;
while((m=walker2.nextNode())){var pn2=m.parentNode;if(pn2&&/^(SCRIPT|STYLE|TEMPLATE)$/.test(pn2.nodeName))continue;var tv=m.nodeValue||"";var mm;unitRe.lastIndex=0;while((mm=unitRe.exec(tv))){var u=mm[2].toLowerCase();var mult=u.indexOf("day")===0?86400:(u.indexOf("hr")===0||u.indexOf("hour")===0)?3600:(u.indexOf("min")===0)?60:1;labelled.push({node:m,index:mm.index,len:mm[1].length,val:parseInt(mm[1],10),mult:mult,pad:mm[1].length});}}
if(labelled.length<2)return;var total2=0;for(var li=0;li<labelled.length;li++)total2+=labelled[li].val*labelled[li].mult;if(!(total2>0))return;
var adopted2=false;setInterval(function(){var mt2=(typeof window!=="undefined")?window.__cspCountdownEnd:undefined;if(typeof mt2==="number"){var mr2=Math.max(0,Math.round((mt2-Date.now())/1000));if(adopted2||Math.abs(mr2-total2)<=120){adopted2=true;total2=mr2;}}if(!adopted2)total2=total2>0?total2-1:0;var byNode={};for(var li=0;li<labelled.length;li++){var g=labelled[li];var v=Math.floor(total2/g.mult)%(g.mult===86400?100000:(g.mult===3600||g.mult===60)?60:60);if(g.mult===86400)v=Math.floor(total2/86400);var str=String(v);while(str.length<g.pad)str="0"+str;(byNode[g.node.nodeValue]=byNode[g.node.nodeValue]||[]);}
// rewrite per node from the end so indices stay valid
var perNode={};for(var li=0;li<labelled.length;li++){var g2=labelled[li];var key=String(g2.node);perNode[key]=perNode[key]||{node:g2.node,parts:[]};perNode[key].parts.push(g2);}
for(var key in perNode){var rec=perNode[key];var text=rec.node.nodeValue||"";rec.parts.sort(function(a,b){return b.index-a.index;});for(var pi=0;pi<rec.parts.length;pi++){var g3=rec.parts[pi];var v3=g3.mult===86400?Math.floor(total2/86400):Math.floor(total2/g3.mult)%60;var s3=String(v3);while(s3.length<g3.pad)s3="0"+s3;text=text.slice(0,g3.index)+s3+text.slice(g3.index+g3.len);}rec.node.nodeValue=text;}},1000);})();</script>`;

export function announcementBarHtml(form: CloneForm): string {
  const bar = preservedSectionsFor(form).find(
    (p) => p.zone === "announcement_bar",
  );
  if (!bar) return "";
  const html = preservedSectionHtml(bar);
  // Build 51 (B2): when the draft's countdown model mounts
  // in the announcement bar, the bar IS the page's clock —
  // stamp it so behavior probes (and the eye) can find the
  // countdown on this path. Without the marker the probe's
  // countdown search found no clock on Stepprs although the
  // (hydrated) bar carried the digits (report 157).
  if (form.hasCountdown && form.countdownMountZone === "announcement_bar") {
    return html.replace(
      'data-preserved-section=',
      'data-countdown data-csp-countdown-bar data-preserved-section=',
    );
  }
  return html;
}

/** Build 74 (WS1, ruling F7a): assembled-DOM conservation —
 *  every IR node the assembly intends to mount must be
 *  present as a stamped root in the final HTML. Returns the
 *  ids of unmounted nodes (empty = conserved). Covers the
 *  preserved-section population (announcement bar included)
 *  and the modeled marquee strip: the two families that
 *  silently vanished from a surface (CloudSole's marquee
 *  existed in the preview's module list but no Liquid
 *  section was ever emitted for it). */
export function assertAssembledDomConservation(
  finalHtml: string,
  form: CloneForm,
): string[] {
  const missing: string[] = [];
  for (const p of preservedSectionsFor(form)) {
    if (!finalHtml.includes(`data-preserved-section="${p.id}"`)) {
      missing.push(`preserved:${p.id}`);
    }
  }
  const hasMarquee =
    (form.marqueeItems ?? []).some((s) => s.trim()) ||
    (form.marqueeStrips ?? []).some((s) =>
      (s.items ?? []).some((i) => String(i).trim()),
    );
  if (hasMarquee && !finalHtml.includes("data-marquee-strip")) {
    missing.push("module:trust_marquee");
  }
  // Build 74 (WS5, ruling F9): the identity assert — every
  // modeled module root in the assembled page carries its
  // source-section identity. Preserved roots are exempt
  // here: they carry their own identity surface
  // (data-preserved-section, checked above). A modeled root
  // without data-source-section-id is an unstamped root and
  // fails assembly.
  for (const m of finalHtml.matchAll(
    /<[a-z][a-z0-9]*\b[^>]*\bdata-csp-module="([^"]+)"[^>]*>/gi,
  )) {
    const tag = m[0];
    if (/data-preserved-section=/.test(tag)) continue;
    if (!/data-source-section-id="[^"]+"/.test(tag)) {
      missing.push(`unstamped:${m[1]}`);
    }
  }
  return missing;
}

/** Build 74 (WS5, ruling F9): renderSectionRoot — the ONE
 *  emission point that stamps a top-level construct's root
 *  with its source identity. Every top-level part passes
 *  through here at assembly: the root gains
 *  data-source-section-id (a non-empty id is REQUIRED — an
 *  unidentified root is a build error, never a silent
 *  omission), and overlay constructs (the sticky bar,
 *  dialogs) gain data-csp-overlay so geometry and overlap
 *  checks can tell an overlay from in-flow content.
 *  Sub-splits inside the root inherit the root's identity
 *  by containment. A part with no structural tag is wrapped
 *  so it still carries exactly one stamped root. */
export function renderSectionRoot(
  html: string,
  sourceSectionId: string,
  opts?: { overlay?: boolean },
): string {
  const id = (sourceSectionId ?? "").trim();
  if (!id) {
    throw new Error(
      "renderSectionRoot: sourceSectionId trống — mọi root section phải mang identity nguồn",
    );
  }
  const overlayAttr = opts?.overlay ? ` data-csp-overlay="true"` : "";
  const m = /<(div|section|article|header|footer|main|aside|nav)\b[^>]*>/i.exec(
    html,
  );
  if (!m) {
    return `<div data-source-section-id="${esc(id)}"${overlayAttr}>${html}</div>`;
  }
  let tag = m[0];
  if (!/data-source-section-id=/.test(tag)) {
    tag = tag.replace(/>$/, ` data-source-section-id="${esc(id)}">`);
  }
  if (opts?.overlay && !/data-csp-overlay=/.test(tag)) {
    tag = tag.replace(/>$/, `${overlayAttr}>`);
  }
  return html.slice(0, m.index) + tag + html.slice(m.index + m[0].length);
}

/** Build 74 (WS5): sub-split inheritance — a module root
 *  NESTED inside a stamped part (the countdown / upsell /
 *  FAQ / testimonials splits inside the buy-box cluster)
 *  inherits its HOST part's source identity when it carries
 *  none of its own. Preserved roots keep their own identity
 *  surface and are never touched. */
export function stampInheritedModuleRoots(
  html: string,
  inheritedId: string,
): string {
  const id = (inheritedId ?? "").trim();
  if (!id) return html;
  return html.replace(
    /<[a-z][a-z0-9]*\b[^>]*\bdata-csp-module="[^"]+"[^>]*>/gi,
    (tag) => {
      if (/data-preserved-section=/.test(tag)) return tag;
      if (/data-source-section-id="[^"]+"/.test(tag)) return tag;
      return tag.replace(/>$/, ` data-source-section-id="${esc(id)}">`);
    },
  );
}

/** Build 48 (B6): fail-closed template-token neutralization
 *  for CAPTURED surfaces. A preserved section's substituted
 *  output must never carry the §12 token set — a setting
 *  value can inject one (a live app island's "{{amount}}"
 *  money format is the canonical carrier), and the static
 *  distill cannot see it because the token only exists
 *  AFTER substitution. Applied to preserved HTML only:
 *  archetype-rendered text is our own output, and the
 *  editor's fields are the owner's words. */
export function neutralizeTemplateTokens(html: string): string {
  return html.replace(/\{\{|\{%|\[object Object\]/g, "");
}

const CSP_CTA_LABEL =
  /^(claim|buy|get|order|shop|grab|try|add|unlock|activate)\b/i;
const CSP_CONTROLLER_ATTRS =
  /splide|swiper|slick|accordion|faq|toggle|arrow|prev|next|play|thumb|tab-/i;

/** Build 47 (M3a/M3b) + Build 48 (B5): the wiring pass over
 *  CAPTURED section HTML (preserved sections and generic
 *  captures — both are source markup whose own JS is gone).
 *  Three fail-closed rules:
 *  1. A leftover repeater placeholder whose group is
 *     missing from p.blocks survives substitution as a bare
 *     <div data-csp-blocks="..."></div> — the §12 sweep
 *     counts the literal attribute as a RAW_TEMPLATE_LEAK
 *     (report 137's single leak). Strip any that remain.
 *  2. A CTA-shaped <button> with no live wiring (no
 *     onclick, not a submit, no controller class hook)
 *     becomes a buy-box anchor keeping its classes/styles —
 *     the behaviour the source's own JS gave it (scroll to
 *     the offer). The archetype stats renderer already
 *     wires its CTA exactly this way; preserved sections
 *     get the same law.
 *  3. Build 48 (B5): a CTA-shaped ANCHOR whose href points
 *     at the SOURCE's product ("/products/insole" on
 *     Stepprs — the stats section's CLAIM OFFER) is equally
 *     dead in the clone: in the harness it navigates away
 *     from the measured page, on a storefront it leaves the
 *     clone for the source's product. It rewires to the
 *     clone's own buy box, the destination the source's
 *     shoppers reached. In-page anchors (#...), mailto: and
 *     tel: keep their href; non-CTA links are untouched. */
export function wireCapturedCtas(html: string): string {
  let out = html.replace(
    /<div data-csp-blocks="[\w-]+"><\/div>/g,
    "",
  );
  out = out.replace(
    /<button\b([^>]*)>([\s\S]*?)<\/button>/gi,
    (m, attrs: string, inner: string) => {
      if (/\bonclick\s*=|\btype\s*=\s*["']submit/i.test(attrs)) return m;
      if (CSP_CONTROLLER_ATTRS.test(attrs)) return m;
      const label = inner
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      // Build 74 (WS4, ruling F10b): the universal footerCta
      // rule — a button whose own attributes name it a buy
      // trigger (buy / cart / checkout / order classes or
      // data hooks) converts on its attributes alone; the
      // label list no longer gates it, so a trailing CTA in
      // any wording survives as a live buy-box anchor
      // instead of being stripped as an unwired button.
      const buyAttr = /buy|add-to-cart|atc|checkout|order-now/i.test(attrs);
      if (
        label.length < 3 ||
        label.length > 64 ||
        (!CSP_CTA_LABEL.test(label) && !buyAttr)
      )
        return m;
      const kept = attrs.replace(/\s*type\s*=\s*["'][^"']*["']/i, "");
      return `<a href="#${BUY_BOX_ANCHOR_ID}"${kept}>${inner}</a>`;
    },
  );
  out = out.replace(
    /<a\b([^>]*)>([\s\S]*?)<\/a>/gi,
    (m, attrs: string, inner: string) => {
      if (CSP_CONTROLLER_ATTRS.test(attrs)) return m;
      const label = inner
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (label.length < 3 || label.length > 48 || !CSP_CTA_LABEL.test(label))
        return m;
      const hrefM = /\bhref\s*=\s*["']([^"']*)["']/i.exec(attrs);
      const href = hrefM ? hrefM[1]!.trim() : "";
      // Build 74 (WS4): a bare "#" (or empty) href is an
      // in-page trigger by construction — it converts with
      // any CTA wording; a NAMED in-page anchor (#faq) is a
      // real destination and keeps its href.
      if (href.startsWith("#") && href.length > 1) return m;
      if (/^(mailto:|tel:)/i.test(href)) return m;
      if (hrefM) {
        return `<a${attrs.replace(hrefM[0], `href="#${BUY_BOX_ANCHOR_ID}"`)}>${inner}</a>`;
      }
      return `<a href="#${BUY_BOX_ANCHOR_ID}"${attrs}>${inner}</a>`;
    },
  );
  return out;
}

const CSP_MONEY_TOKEN =
  /(?:[$€£¥]|AUD|USD|EUR|GBP)\s*\d[\d.,]*|\d[\d.,]*\s*(?:[$€£¥]|AUD|USD|EUR|GBP|₫)/;

/** Build 74 (WS4, ruling F7c): price-pair normalisation on
 *  the preserved-item path — the last price path that did
 *  not flow through normalizePricePair. Inside ONE
 *  repeater item (an FBW / cross-sell card), a compare-at
 *  element (<s>, <del>, or a compare-classed element) whose
 *  value does not exceed the item's own price is removed:
 *  an equal compare-at is not a discount and must not
 *  render as one (the CloudSole FBW $62.00 = $62.00 card).
 *  The modeled FBW path goes through the card_rail belt +
 *  this normaliser; the legacy donor-DOM expansion keeps
 *  no price semantics of its own. */
/** Build 75 (WS4, ruling J.4): a block-item VALUE that is
 *  exactly a money pair (compare-at + price, nothing
 *  else) — Dawn's price__sale leaf is captured as one
 *  text value ("$62.00 AUD … $62.00 AUD"), so the
 *  element-level normaliser above never sees an <s> to
 *  remove. The pair goes through normalizePricePair:
 *  compare-at ≤ price collapses to the price alone;
 *  a real discount keeps both tokens verbatim. */
export function normalizeMoneyPairValue(v: string): string {
  const t = v.trim();
  if (!t) return v;
  const tokens = t.match(new RegExp(CSP_MONEY_TOKEN.source, "g")) ?? [];
  if (tokens.length !== 2) return v;
  const rest = t
    .replace(new RegExp(CSP_MONEY_TOKEN.source, "g"), " ")
    .replace(/\b(?:AUD|USD|EUR|GBP|CAD|NZD)\b|[$€£¥₫]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (rest.length > 0) return v;
  const { priceCents, compareAtCents } = normalizePricePair(
    tokens[1]!,
    tokens[0]!,
  );
  if (priceCents !== null && compareAtCents === null) {
    // Keep the price token WITH its currency suffix as
    // written ("$62.00 AUD", not "$62.00").
    const at = t.indexOf(tokens[1]!, t.indexOf(tokens[0]!) + tokens[0]!.length);
    return (at >= 0 ? t.slice(at) : tokens[1]!).trim();
  }
  return v;
}

export function normalizeItemPricePairs(itemHtml: string): string {
  const compareRe =
    /<(s|del)\b[^>]*>([\s\S]*?)<\/\1>|<([a-z0-9]+)\b[^>]*class="[^"]*compare[^"]*"[^>]*>([\s\S]*?)<\/\3>/gi;
  const compares: { full: string; value: string }[] = [];
  let m: RegExpExecArray | null;
  while ((m = compareRe.exec(itemHtml)) !== null) {
    const inner = (m[2] ?? m[4] ?? "").replace(/<[^>]+>/g, " ");
    const token = CSP_MONEY_TOKEN.exec(inner)?.[0];
    if (token) compares.push({ full: m[0], value: token });
  }
  if (compares.length === 0) return itemHtml;
  let rest = itemHtml;
  for (const c of compares) rest = rest.split(c.full).join(" ");
  const priceToken = CSP_MONEY_TOKEN.exec(rest.replace(/<[^>]+>/g, " "))?.[0];
  if (!priceToken) return itemHtml;
  let out = itemHtml;
  for (const c of compares) {
    const { priceCents, compareAtCents } = normalizePricePair(
      priceToken,
      c.value,
    );
    if (priceCents !== null && compareAtCents === null) {
      out = out.split(c.full).join("");
    }
  }
  return out;
}

/** Build 58 (A4): images inside table/comparison cells
 *  keep their intrinsic ratio. A cell (or a page-builder
 *  rule like `... img { width:100%; height:100% }`) can
 *  force a logo's box to a ratio its artwork does not
 *  have; with the default object-fit: fill the artwork
 *  stretches to the box (the eye-caught "stepprs." logo
 *  stretched vertically in the comparison table — no
 *  machine check saw it). The construct: every <img>
 *  inside a <td>/<th> carries object-fit: contain inline
 *  (inline style beats the builder's stylesheet rules for
 *  the property those rules never set), so the artwork
 *  letterboxes instead of distorting. An img that already
 *  declares object-fit inline keeps its own choice. */
const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
export function guardTableCellImages(html: string): string {
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>/g;
  const stack: string[] = [];
  let out = "";
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html)) !== null) {
    const closing = m[1] ?? "";
    const rawName = m[2] ?? "";
    const attrs = m[3] ?? "";
    const name = rawName.toLowerCase();
    out += html.slice(last, m.index);
    last = m.index + m[0].length;
    if (closing) {
      const i = stack.lastIndexOf(name);
      if (i >= 0) stack.length = i;
      out += m[0];
      continue;
    }
    if (name === "img" && (stack.includes("td") || stack.includes("th"))) {
      if (/object-fit\s*:/i.test(attrs)) {
        out += m[0];
      } else if (/style\s*=\s*"([^"]*)"/i.test(attrs)) {
        out += m[0].replace(/style\s*=\s*"([^"]*)"/i, (_x, st) => `style="${st}${/;\s*$/.test(st) || st === "" ? "" : ";"}object-fit:contain"`);
      } else if (/style\s*=\s*'([^']*)'/i.test(attrs)) {
        out += m[0].replace(/style\s*=\s*'([^']*)'/i, (_x, st) => `style='${st}${/;\s*$/.test(st) || st === "" ? "" : ";"}object-fit:contain'`);
      } else {
        out += m[0].replace(/\s*\/?>$/, (t) => ` style="object-fit:contain"${t.trim() === "/>" ? "/>" : ">"}`);
      }
    } else {
      out += m[0];
    }
    if (!VOID_TAGS.has(name) && !/\/\s*>$/.test(m[0])) stack.push(name);
  }
  out += html.slice(last);
  return out;
}

export function finalizePreservedHtml(html: string): string {
  return neutralizeTemplateTokens(guardTableCellImages(wireCapturedCtas(html)));
}

export /** Build 50 (S7, Steppillow amendment): Material icon
 *  ligatures. Source icon bars use the Material Symbols font
 *  — the icon IS a text ligature ("health_and_safety") that
 *  only a loaded icon font turns into a glyph. The clone
 *  ships no such font, so the literal word painted (draft
 *  156's benefit bar). Per the CSS-recreation rule the
 *  ligature is recreated as an inline SVG; unknown names
 *  fall back to a neutral spark glyph and the verification
 *  sweep flags any ligature that still reaches the page. */
const MATERIAL_ICON_PATHS: Record<string, string> = {
  health_and_safety:
    '<path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6l7-3z" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 8v6M9 11h6" stroke="currentColor" stroke-width="1.8"/>',
  clean_hands:
    '<path d="M7 11.5V6a1.5 1.5 0 013 0V5a1.5 1.5 0 013 0v1a1.5 1.5 0 013 0v5c0 4-2.5 7-6.5 7S4 15.5 3.2 12l-.7-3c-.2-1 .8-1.8 1.7-1.3L7 9z" fill="none" stroke="currentColor" stroke-width="1.6"/>',
  straighten:
    '<rect x="3" y="9" width="18" height="6" rx="1" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M7 9v3M11 9v3M15 9v3M19 9v3" stroke="currentColor" stroke-width="1.4"/>',
  steps:
    '<ellipse cx="9" cy="7" rx="3" ry="4.5" fill="none" stroke="currentColor" stroke-width="1.6" transform="rotate(-18 9 7)"/><ellipse cx="16" cy="16" rx="3" ry="4.5" fill="none" stroke="currentColor" stroke-width="1.6" transform="rotate(-18 16 16)"/>',
  verified:
    '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8.5 12.5l2.5 2.5 4.5-5" fill="none" stroke="currentColor" stroke-width="1.8"/>',
  local_shipping:
    '<path d="M3 7h11v9H3zM14 10h4l3 3v3h-7z" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="7" cy="18" r="1.8" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="17" cy="18" r="1.8" fill="none" stroke="currentColor" stroke-width="1.5"/>',
  payments:
    '<rect x="3" y="6" width="18" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="12" r="2.6" fill="none" stroke="currentColor" stroke-width="1.5"/>',
  support_agent:
    '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 7v5l3.5 2" fill="none" stroke="currentColor" stroke-width="1.6"/>',
};
export function materialIconSvg(name: string): string {
  const body =
    MATERIAL_ICON_PATHS[name] ??
    '<path d="M12 4l1.8 5.2L19 11l-5.2 1.8L12 18l-1.8-5.2L5 11l5.2-1.8L12 4z" fill="currentColor"/>';
  return `<svg viewBox="0 0 24 24" width="1.6em" height="1.6em" aria-hidden="true" data-csp-icon="material:${name}" style="display:inline-block;vertical-align:-0.35em">${body}</svg>`;
}

/** Build 59 (F1): the SVG for an icon-font ligature NAME bound
 *  as a preserved setting value. Prefers the full embedded
 *  Material Symbols path data (icons.ts) so any page's named
 *  icon renders its real glyph; the hand-drawn set and the
 *  neutral spark remain the fallback for unknown names. */
export function ligatureIconSvg(name: string): string {
  const key = (name ?? "").trim().toLowerCase();
  const def = key ? iconDef(key) : undefined;
  if (def?.material) {
    return `<svg viewBox="0 -960 960 960" width="1.6em" height="1.6em" fill="currentColor" aria-hidden="true" data-csp-icon="material:${key}" style="display:inline-block;vertical-align:-0.35em">${def.body}</svg>`;
  }
  return materialIconSvg(key);
}

/** Replace Material ligature text inside icon elements with
 *  the recreated SVG. Two shapes, one mechanism:
 *  (1) elements carrying a material icon class whose whole
 *      text is one ligature name (Build 50 S7);
 *  (2) Build 52 (A4 — the 2nd recurrence): a LEAF element of
 *      ANY tag whose whole text is one snake_case token. The
 *      Steppillow escape route was a theme icon-bar cell
 *      (<div class="icon-bar-card__icon">health_and_safety
 *      </div>) — no material class, not a span — so shape (1)
 *      never matched and the bare word painted as text
 *      (report 168). A leaf element holding exactly one
 *      snake_case word is an icon ligature by shape: prose
 *      never consists of a lone snake_case token in its own
 *      element. The class rule keeps covering single-word
 *      names ("star"); the leaf rule requires the underscore
 *      so ordinary one-word labels stay text. */
export function replaceMaterialLigatures(html: string): string {
  const withClassRule = html.replace(
    /<([a-z][a-z0-9]*)(\s[^>]*class="[^"]*(?:material-symbols|material-icons)[^"]*"[^>]*)>\s*([a-z][a-z0-9_]*)\s*<\/\1>/gi,
    (_m, tag: string, attrs: string, name: string) =>
      `<${tag}${attrs}>${materialIconSvg(name.toLowerCase())}</${tag}>`,
  );
  return withClassRule.replace(
    /<([a-z][a-z0-9]*)(\s[^>]*)?>\s*([a-z][a-z0-9]*_[a-z0-9_]+)\s*<\/\1>/gi,
    (m, tag: string, attrs: string | undefined, name: string) => {
      // Never rewrite inside script/style (their text is code)
      // and never an element whose attributes already carry
      // the recreated icon.
      if (tag === "script" || tag === "style") return m;
      if (attrs && attrs.includes("data-csp-icon")) return m;
      return `<${tag}${attrs ?? ""}>${materialIconSvg(name.toLowerCase())}</${tag}>`;
    },
  );
}

/** Build 57 (WS2): structural belt CSS for ONE preserved
 *  section, shared by the preview renderer here and the
 *  Liquid exporter (identical CSS on both surfaces — the
 *  belts are part of the shared section compiler). Each
 *  belt fires when (a) the measured formation exists and
 *  (b) an element carrying the measured class tokens is
 *  present in the section html. There is deliberately NO
 *  distilled-CSS suppression gate: the belt's values ARE
 *  the source's measured boxes, so a theme rule that works
 *  already produces exactly them (the belt is then a
 *  harmless duplicate), while a rule that is lost, scoped
 *  to a dead selector, or trapped in a non-matching media
 *  query demonstrably does not — and text-level heuristics
 *  cannot tell the two apart (the formation section's css
 *  carries THREE plausible page-width rules, none of which
 *  constrains the clone's wrapper). The belt is scoped to
 *  the section + the wrapper's full class compound and is
 *  emitted after the section's own css, so the measured
 *  box wins exactly where the theme lost it. */
export function beltClassSelector(cls: string): string {
  return cls
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => "." + t.replace(/[^a-zA-Z0-9_-]/g, (ch) => "\\" + ch))
    .join("");
}
function beltTokenPresent(html: string, cls: string): boolean {
  const first = cls.split(/\s+/).filter(Boolean)[0];
  return !!first && html.includes(first);
}
export function structuralBeltCss(
  scopeId: string,
  p: {
    containedFrameBelt?: { cls: string; w: number } | null;
    mediaFrameBelt?: { cls: string; w: number; h: number; objectFit: string } | null;
  },
  html: string,
  // The section's distilled CSS — currently unused: the
  // belts carry measured values and need no css gate (see
  // the doc comment above). Kept in the signature so both
  // surfaces call the helper identically.
  _css: string,
): string {
  let out = "";
  const cf = p.containedFrameBelt;
  if (cf && beltTokenPresent(html, cf.cls)) {
    // display:block is part of the frame: the measured
    // wrapper is a block box on the source, but a custom
    // element (Dawn's <slider-component>) renders INLINE in
    // the clone when the theme rule that blockified it did
    // not survive distillation — and an inline box ignores
    // width/max-width entirely (the formation case: computed
    // max-width read 1200px while the rect stayed 1456).
    out += `#${scopeId} ${beltClassSelector(cf.cls)}{display:block;max-width:${cf.w}px;width:100%;margin-inline:auto;box-sizing:border-box}`;
  }
  const mf = p.mediaFrameBelt;
  if (mf && beltTokenPresent(html, mf.cls)) {
    const sel = beltClassSelector(mf.cls);
    out +=
      `#${scopeId} ${sel}{display:block;aspect-ratio:${mf.w}/${mf.h};width:100%;max-width:100%;padding-bottom:0;overflow:hidden;flex:0 0 auto}` +
      `#${scopeId} ${sel} img,#${scopeId} ${sel} video{width:100%;height:100%;object-fit:${mf.objectFit}}`;
  }
  return out ? `<style>${out}</style>` : "";
}

/** Build 58 (A1 — the card-frame construct): recreate the
 *  card media stack's formation from the measured chain
 *  (deriveCardFramesBySection in server/src/actions.ts).
 *  On the source, the stack (frame + media wrapper, both
 *  absolute at the media's box, inside a ratio host) is
 *  formed by the theme's LINKED component stylesheet,
 *  which never reaches the clone — the frame collapses to
 *  width 0 and every card image measures 0x0. The emitted
 *  rules ARE the source's measured formation: the host
 *  takes the media's aspect, the frame and media wrapper
 *  fill the host absolutely, the img fills the frame with
 *  the measured object-fit. Like the belts, there is NO
 *  distilled-CSS suppression gate — a working theme rule
 *  makes these duplicates, a lost one makes them the fix.
 *  Emitted only when the section carries a measured card
 *  frame AND the frame's class tokens are present in the
 *  section's own markup. */
export function cardFrameCss(
  scopeId: string,
  p: PreservedSectionForm,
  html: string,
): string {
  const cf = p.cardFrame;
  if (!cf) return "";
  if (!beltTokenPresent(html, cf.frameCls)) return "";
  const host = beltClassSelector(cf.hostCls);
  const frame = beltClassSelector(cf.frameCls);
  const media = beltClassSelector(cf.mediaCls);
  return (
    `<style>` +
    `#${scopeId} ${host}{aspect-ratio:${cf.w}/${cf.h}}` +
    `#${scopeId} ${frame}{position:absolute;inset:0;width:100%;height:100%}` +
    `#${scopeId} ${frame} ${media}{position:absolute;inset:0;width:100%;height:100%}` +
    `#${scopeId} ${frame} img{width:100%;height:100%;object-fit:${cf.objectFit};display:block}` +
    `</style>`
  );
}

/** Build 58 (A6): the strip belt's CSS — a heading-only
 *  ultra-low-AR section keeps its measured formation: the
 *  heading's frame is pinned to its measured max-width
 *  (centred), and the solo heading carries no vertical
 *  margin (in the source its box IS the section's content
 *  box; the clone's un-reset UA heading margin was the
 *  strip's entire height excess). Emitted only when both
 *  class chains are present in the section's html. */
export function stripBeltCss(
  scopeId: string,
  p: PreservedSectionForm,
  html: string,
): string {
  const b = p.stripBelt;
  if (!b) return "";
  if (!beltTokenPresent(html, b.frameCls)) return "";
  const frame = beltClassSelector(b.frameCls);
  if (!frame) return "";
  let css = `#${scopeId} ${frame}{max-width:${b.frameW}px;width:100%;margin-inline:auto;box-sizing:border-box}`;
  if (beltTokenPresent(html, b.headingCls)) {
    const head = beltClassSelector(b.headingCls);
    if (head) css += `#${scopeId} ${head}{margin-top:0;margin-bottom:0}`;
  }
  return `<style>${css}</style>`;
}

/** Build 62 (WS-B): the icon_bar construct's CSS — the
 *  glyph-size pin ONLY. Dual-viewport readout on the real
 *  Stepprs capture (correct production path, geometry map
 *  present) showed the card formation is ALREADY held by
 *  the section's own slider grid (desktop 4×245px at the
 *  source x positions; 380px 2-col) — an earlier stacked
 *  reading came from a scratch path that dropped the
 *  geometry map, and wrapping the items in a second grid
 *  demonstrably crushed the cards (245px → 31px). The one
 *  real residual defect: the recreated SVG glyph sizes at
 *  1.6em of the local font context (~26px) while the
 *  source's icon font paints its measured box (50px).
 *  The belt pins the glyph to the measured box. Formation
 *  parameters (cols/cardW/gap) stay in the belt as the
 *  construct's measurement record and the witness's
 *  comparison basis; they are not re-imposed as CSS. */
export function iconBarBeltCss(
  scopeId: string,
  p: PreservedSectionForm,
): string {
  const b = p.iconBarBelt;
  if (!b) return "";
  const glyph = Math.max(12, Math.round(b.glyphPx));
  return `<style>#${scopeId} svg[data-csp-icon]{width:${glyph}px;height:${glyph}px}</style>`;
}

/** Build 62 (WS-C): the card_rail construct's mobile law.
 *  A measured multi-column card grid keeps its desktop
 *  columns in the distilled CSS at phone width — Dawn's
 *  grid has no JS-free reason to collapse, so cards land
 *  at 110–180px and badges/prices wrap into each other
 *  (CloudSole FBW at 380px, stamp-67 eye pass). The
 *  construct's law: at ≤767px a card is at least 260px
 *  wide or the rail stacks — with a 380px viewport and
 *  ordinary section padding only a single column satisfies
 *  it. The rule targets the MEASURED track (its captured
 *  class chain, the structural-belts pattern) inside this
 *  section's scope only, and only when the desktop
 *  formation actually has ≥2 columns. */
export function cardRailBeltCss(
  scopeId: string,
  p: PreservedSectionForm,
): string {
  const b = p.cardRailBelt;
  if (!b || b.cols < 2) return "";
  // Build 64 (WS3, ruling Q-C): an ultra-compact rail is
  // the one card kind allowed a 2-col mobile formation —
  // no forced stack; the distilled formation governs.
  if (b.compact) return "";
  const track = beltClassSelector(b.trackCls);
  if (!track) return "";
  return (
    `<style>@media (max-width:767px){` +
    `#${scopeId} ${track}{grid-template-columns:minmax(0,1fr)!important}` +
    `#${scopeId} ${track}>*{width:100%!important;max-width:100%!important;flex-basis:100%!important}` +
    `}</style>`
  );
}

/** Build 63 (WS-A): the media_story construct's laws.
 *  (1) Phone stack law: a measured split/stack story keeps
 *  its foreign fractional widths (.col-6/.col-8 wrappers
 *  distilled without their parent grid) at phone width —
 *  content paints in the left half with the right half
 *  empty (the unseen store's half-width disease). At ≤767px the two
 *  MEASURED boxes (media wrapper + text block, addressed
 *  by their captured class chains) go full width. Desktop
 *  formation is NOT re-imposed: the pinned stores prove
 *  their preserved desktop splits.
 *  (2) Hero collapse: a scroll-scrub stage (section taller
 *  than 2.5 viewports with a video) collapses to a single
 *  ≤85vh contained hero — the measured media box is capped
 *  and its media paints contained, never zoom-cropped.
 *  (3) Build 77 (Ruling 02 Q4): compositionMode-driven layout:
 *  overlay | prose_only | media_only | split | stack —
 *  determines how media and text are arranged in the section. */
export function mediaStoryBeltCss(
  scopeId: string,
  p: PreservedSectionForm,
): string {
  const b = p.mediaStoryBelt;
  if (!b) return "";
  const media = beltClassSelector(b.mediaCls);
  const text = beltClassSelector(b.textCls);
  const mode = b.compositionMode ?? (b.layout === "split" ? "split" : "stack");
  let css = "";
  
  // Build 77 (Ruling 02 Q4): compositionMode-driven CSS
  switch (mode) {
    case "overlay": {
      // CSS Grid 1 vùng: media full-bleed + text overlay tại tâm B_T trong B_M
      if (media && text) {
        css +=
          `#${scopeId} {display:grid;grid-template-areas:"media";}` +
          `#${scopeId} ${media}{grid-area:media;width:100%;height:100%;object-fit:cover}` +
          `#${scopeId} ${text}{grid-area:media;display:flex;flex-direction:column;justify-content:center;align-items:center;padding:clamp(24px,5vw,64px);text-align:center;color:#fff;background:linear-gradient(180deg,rgba(0,0,0,.4) 0%,rgba(0,0,0,0) 60%,rgba(0,0,0,.4) 100%)}` +
          `#${scopeId} ${media} img,#${scopeId} ${media} video{width:100%;height:100%;object-fit:cover}`;
      }
      break;
    }
    case "prose_only": {
      // Ép 1 track 1fr, chỉ text
      if (text) {
        css +=
          `#${scopeId} {display:flex;flex-direction:column}` +
          `#${scopeId} ${text}{width:100%;max-width:100%;flex:1 1 auto}` +
          `#${scopeId} ${media}{display:none!important}`;
      }
      break;
    }
    case "media_only": {
      // Ép 1 track 1fr, chỉ media
      if (media) {
        css +=
          `#${scopeId} {display:flex;flex-direction:column}` +
          `#${scopeId} ${media}{width:100%;max-width:100%;flex:1 1 auto;object-fit:contain}` +
          `#${scopeId} ${text}{display:none!important}`;
      }
      break;
    }
    case "split": {
      // Split 2 cột hiện tại
      if (media && text) {
        const side = b.mediaSide === "left" ? "row" : "row-reverse";
        const mediaPct = Math.max(10, Math.min(90, b.splitPct));
        const textPct = 100 - mediaPct;
        css +=
          `#${scopeId} {display:flex;flex-direction:${side};flex-wrap:nowrap;gap:0}` +
          `#${scopeId} ${media}{flex:0 0 ${mediaPct}%;max-width:${mediaPct}%;min-width:0;overflow:hidden}` +
          `#${scopeId} ${text}{flex:0 0 ${textPct}%;max-width:${textPct}%;min-width:0}` +
          `#${scopeId} ${media} img,#${scopeId} ${media} video{width:100%;height:100%;object-fit:cover}`;
      }
      // Responsive mobile: flatten to stack
      if (media && text) {
        css +=
          `@media (max-width:767px){` +
          `#${scopeId} {flex-direction:column!important}` +
          `#${scopeId} ${media},#${scopeId} ${text}{flex:0 0 100%!important;max-width:100%!important;width:100%!important}` +
          `}`;
      }
      break;
    }
    case "stack": {
      // Stack dọc: media trên, text dưới (hoặc ngược)
      if (media && text) {
        css +=
          `#${scopeId} {display:flex;flex-direction:column;flex-wrap:nowrap;gap:clamp(16px,3vw,32px)}` +
          `#${scopeId} ${media}{width:100%;max-width:100%;flex:0 0 auto}` +
          `#${scopeId} ${text}{width:100%;max-width:100%;flex:1 1 auto}` +
          `#${scopeId} ${media} img,#${scopeId} ${media} video{width:100%;height:auto;object-fit:contain}`;
        // Set order if needed
        if (b.mediaSide === "top") {
          css += `#${scopeId} ${media}{order:1}#${scopeId} ${text}{order:2}`;
        } else {
          css += `#${scopeId} ${media}{order:2}#${scopeId} ${text}{order:1}`;
        }
      }
      break;
    }
  }
  
  // Hero collapse (applies to split/stack/overlay with media)
  if (b.heroCollapse && media) {
    css +=
      `#${scopeId} ${media}{max-height:85vh!important;overflow:hidden}` +
      `#${scopeId} ${media} img,#${scopeId} ${media} video{width:100%;height:100%;max-height:85vh;object-fit:contain!important}`;
  }
  
  return css ? `<style>${css}</style>` : "";
}

/** Build 58 (A5b): the accordion belt's CSS — a preserved
 *  DETAILS/SUMMARY section keeps its measured summary
 *  formation: flex row + measured vertical padding, the
 *  title margin-free and flexing (its un-reset UA margins
 *  and the block-layout stack were the rows' entire
 *  height excess). Emitted only when the section's html
 *  carries details rows, the title's class chain is
 *  present. No distilled-CSS absence gate: the section's
 *  distilled bundle carries FOREIGN summary rules (the
 *  cart drawer's `.drawer__footer summary`) that say
 *  nothing about the accordion, while a genuine accordion
 *  rule outranks the belt on specificity anyway (ID +
 *  class + element beats ID + elements) — the same
 *  no-gate discipline as the strip belt. */
export function accordionBeltCss(
  scopeId: string,
  p: PreservedSectionForm,
  html: string,
  css: string,
): string {
  const b = p.accordionBelt;
  if (!b) return "";
  if (!/<details\b/i.test(html)) return "";
  void css;
  let out = `#${scopeId} details summary{display:flex;align-items:center;padding:${b.padY}px 0}`;
  if (beltTokenPresent(html, b.titleCls)) {
    const title = beltClassSelector(b.titleCls);
    if (title) out += `#${scopeId} details summary ${title}{margin:0;flex:1}`;
  }
  return `<style>${out}</style>`;
}

/** Build 63 (WS-B): the callout_badge mediaFit law — the
 *  measured contain fit for a compact seal/badge image,
 *  pinned against the clone's generic cover frame rules
 *  (which zoom-cropped the source's guarantee seal).
 *  Scoped to the badge image's own captured class chain
 *  inside the section. */
export function mediaFitBeltCss(
  scopeId: string,
  belt: { cls: string; fit: string } | null | undefined,
): string {
  if (!belt || !belt.cls || belt.fit !== "contain") return "";
  const sel =
    "#" + scopeId + " img" + belt.cls.trim().split(/\s+/).map((t) => "." + t).join("");
  return `<style>${sel}{object-fit:contain!important;}</style>`;
}

/** Build 64 (WS3 — Gemini consolidated ruling Q-C/Q-E):
 *  the SectionShell law, one owner for every preserved
 *  section's outer formation on BOTH surfaces:
 *  - margin-block 0 on the shell and its root child (the
 *    stamp-69 dead bands were stacked section margins +
 *    desktop padding surviving at phone width);
 *  - at <=767px the root child's padding-block becomes
 *    clamp(24px, 5vw, 40px) and fixed heights/min-heights
 *    collapse to auto — renderer-owned mobile formation,
 *    never foreign breakpoint parsing;
 *  - a prose-dominant section additionally gets the
 *    FreeformProse shell: a 760px reading column with
 *    16px inline padding (its internal inline box widths
 *    are stripped by stripProseInlineBoxes). */
/** Build 65 (WS1): boolean-state attribute normalization.
 *  HTML boolean attributes are PRESENCE-based: a source
 *  framework's `checked="false"` / `selected="false"` /
 *  `open="false"` still CHECKS the radio, SELECTS the
 *  option, OPENS the details — and when several items in a
 *  group carry the attribute, the browser settles on the
 *  LAST one (the stamp-72 "last item selected" family:
 *  last tier, last swatch, largest size, last gallery dot,
 *  all FAQs open). The renderer therefore OMITS the
 *  attribute entirely on inactive items: a ="false" value
 *  is removed; any other value is left untouched. Script
 *  and style bodies are never rewritten. */
const BOOLEAN_STATE_ATTRS =
  /\s(?:checked|selected|open|disabled|hidden|required|readonly|multiple)\s*=\s*(?:"false"|'false')/gi;
export function normalizeBooleanStateAttrs(html: string): string {
  const parts = html.split(/(<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>)/gi);
  return parts
    .map((part, i) =>
      i % 2 === 1 ? part : part.replace(BOOLEAN_STATE_ATTRS, ""),
    )
    .join("");
}

export function isProseDominantSection(html: string): boolean {
  if (/<(img|video|table|iframe|form)\b/i.test(html)) return false;
  const clean = html
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ");
  const text = clean
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length < 400) return false;
  // Build 64 (EXIT adjudication — the PACKAGE regression):
  // total text length alone is not prose. A stats band's
  // expanded blocks carry 593 chars of FRAGMENTED text
  // (stat values + labels, longest block 113) and the
  // old rule shelled it, capping its root column at 760px
  // — 54% of the 1400px primary at 1920. Prose means the
  // text lives in long paragraphs: the longest single
  // paragraph block must reach 150 chars. Measured on the
  // four pinned captures this keeps every genuine prose
  // section shelled (FAQ answers 180-199, rich text 191-203)
  // and drops only the fragmented structures.
  let longest = 0;
  for (const m of clean.matchAll(
    /<(?:p|h[1-6]|li|blockquote)[^>]*>([\s\S]*?)<\/(?:p|h[1-6]|li|blockquote)>/gi,
  )) {
    const block = (m[1] ?? "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (block.length > longest) longest = block.length;
  }
  return longest >= 150;
}

const PROSE_INLINE_BOX_PROPS =
  /^(width|min-width|max-width|margin|margin-top|margin-right|margin-bottom|margin-left|padding|padding-top|padding-right|padding-bottom|padding-left)$/;

/** Strip the internal inline box sizing of a prose
 *  section: width/max-width/margin/padding declarations
 *  in style attributes (the source's desktop column
 *  widths pinning prose into a narrow strip at phone
 *  width — the Phase-2 prose-width failure). Declarations
 *  carrying a [[csp-…]] settings placeholder are kept:
 *  they are bindings, not measurements. */
export function stripProseInlineBoxes(html: string): string {
  return html.replace(/style="([^"]*)"/gi, (_m, body: string) => {
    const kept = body
      .split(";")
      .map((d) => d.trim())
      .filter((d) => {
        if (!d) return false;
        if (d.includes("[[")) return true;
        const prop = (d.split(":")[0] ?? "").trim().toLowerCase();
        return !PROSE_INLINE_BOX_PROPS.test(prop);
      });
    return kept.length > 0 ? `style="${kept.join(";")}"` : "";
  });
}

/** Build 76 (WS-A): the Dawn slider-component
 *  formation. A preserved section whose list carries
 *  slider semantics (a <slider-component>, a `.slider`
 *  list, `.slider__slide` items) is a scroll-snap rail
 *  at the breakpoint its own classes name
 *  (slider--tablet <= 989px, slider--mobile <= 749px);
 *  Dawn's component-slider.css is a linked theme sheet
 *  that never distills into the clone, so without this
 *  belt the rail renders as a stacked grid (FeetyFirst
 *  Difference, stamp 75). Slide width follows the
 *  section's own grid--peek marker (Dawn's formation:
 *  full column minus the peek) — no store values. */
export function sliderFormationCss(scopeId: string, html: string): string {
  if (
    !/slider__slide/.test(html) &&
    !/<slider-component\b/.test(html) &&
    !/class="[^"]*\bslider\b/.test(html)
  )
    return "";
  const peek = /grid--peek/.test(html);
  const slideW = peek ? "calc(100% - 3rem)" : "100%";
  const block = (bp: number) =>
    `@media (max-width: ${bp}px){#${scopeId} .slider{display:flex!important;flex-wrap:nowrap!important;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}#${scopeId} .slider::-webkit-scrollbar{display:none}#${scopeId} .slider__slide{flex:0 0 ${slideW}!important;max-width:${slideW};scroll-snap-align:start}}`;
  let out = "";
  if (/slider--tablet/.test(html) || /<slider-component\b/.test(html))
    out += block(989);
  if (/slider--mobile/.test(html)) out += block(749);
  return out ? `<style>${out}</style>` : "";
}

export function sectionShellCss(
  scopeId: string,
  prose: boolean,
  opts?: {
    /** Build 65 (WS3): measured painted span (W_span,source)
     *  + rho from the capture geometry. */
    spanPx?: number;
    spanRho?: number;
    /** Build 65 (WS3): multi-column container class
     *  signatures to flatten at phone width. */
    flattenSelectors?: string[] | null;
    /** Section carries a <table> (comparison formation). */
    hasTable?: boolean;
    /** Build 74 (WS3, ruling F2): the [intro|widget]
     *  two-column split measured on the source. */
    split2Col?: { selector: string; fr: [number, number] } | null;
  },
): string {
  let css =
    `#${scopeId}{margin-block:0}` +
    `#${scopeId}>*{margin-block:0}` +
    `@media (max-width:767px){` +
    `#${scopeId}>div:first-of-type,#${scopeId}>section:first-of-type{padding-block:clamp(24px,5vw,40px)!important;padding-inline:0!important;min-height:0!important;height:auto!important}` +
    `#${scopeId} [style*="min-height"]{min-height:0!important}` +
    `#${scopeId} :where(p,li,td,th,h2,h3,h4,h5,h6,blockquote){max-width:100%!important;box-sizing:border-box}` +
    `}`;
  // Build 65 (WS3): mobile recursive flattening — the
  // containers measured multi-column on the source (grid
  // >= 2 cols or wide flex rows, icon/pill rows exempt at
  // derivation) collapse to ONE column at phone width and
  // their children take the full width.
  const flat = (opts?.flattenSelectors ?? []).filter(Boolean);
  if (flat.length > 0) {
    const sels = flat.map((s) => `#${scopeId} ${s}`).join(",");
    const kids = flat.map((s) => `#${scopeId} ${s}>*`).join(",");
    css +=
      `@media (max-width:767px){` +
      // Build 74 (WS3, ruling F3): stacked cells also reset
      // their equal-height machinery — grid-auto-rows and
      // leftover min-height/height are what manufacture
      // the mobile intra-section voids.
      `${sels}{grid-template-columns:1fr!important;flex-direction:column!important;grid-auto-rows:auto!important}` +
      `${kids}{width:100%!important;max-width:100%!important;flex:1 1 auto!important;box-sizing:border-box!important;height:auto!important;min-height:0!important}` +
      `}`;
  }
  // Build 74 (WS3, ruling F2): the layoutFrame applies to
  // EVERY preserved section, not only prose shells — the
  // measured span caps the root child on desktop, and a
  // measured [intro|widget] split keeps its captured fr
  // (grid-template-columns is inert on non-grid containers,
  // so this is safe where the source container is flex).
  {
    const span = opts?.spanPx ?? 0;
    const rho = opts?.spanRho ?? 0;
    if (span > 0 && rho < 0.93 && !prose) {
      css +=
        `@media (min-width:768px){` +
        `#${scopeId}>div:first-of-type,#${scopeId}>section:first-of-type{width:100%;max-width:${Math.round(span + 32)}px;margin-inline:auto}` +
        `}`;
    }
    const split = opts?.split2Col;
    if (split && split.selector) {
      css +=
        `@media (min-width:768px){` +
        `#${scopeId} ${split.selector}{grid-template-columns:${split.fr[0]}fr ${split.fr[1]}fr}` +
        `}`;
    }
  }
  // Build 65 (WS3): comparison formation — the label
  // column keeps a readable floor on both viewports.
  if (opts?.hasTable) {
    css +=
      `#${scopeId} table td:first-child,#${scopeId} table th:first-child{min-width:140px}`;
  }
  if (prose) {
    // Build 65 (WS3): the desktop column width comes from
    // the MEASURED span (W_span,source + 32), never from
    // Build 64's hardcoded 760px cap (Gemini ruling: the
    // cap crushed 1160-1240px sections to ~660-760px).
    // rho >= 0.93 means the source section is effectively
    // full-bleed: no cap at all. Unmeasured: no cap either
    // — an unmeasured width is never invented.
    const span = opts?.spanPx ?? 0;
    const rho = opts?.spanRho ?? 0;
    const maxW =
      span > 0
        ? rho < 0.93
          ? `max-width:${Math.round(span + 32)}px;`
          : `max-width:none;`
        : `max-width:760px;`;
    css +=
      `#${scopeId}.csp-prose-shell>div:first-of-type,#${scopeId}.csp-prose-shell>section:first-of-type{width:100%;${maxW}margin-inline:auto;padding-inline:16px;box-sizing:border-box}`;
  }
  return `<style>${css}</style>`;
}

/** Build 64 (WS3): sticky-bar clearance — when the fixed
 *  bar ships, the document gains bottom room equal to the
 *  bar plus the safe area plus 16px, so the footer can
 *  scroll fully clear of it (the stamp-69 Stepprs footer
 *  line sat under the bar). No bar -> no rule -> 0. */
export const STICKY_CLEARANCE_STYLE = `<style>:root{--csp-sticky-bar-h:0px}</style>`;

/** Build 75 (WS3, ruling J.3): no carousel auto-rotation
 *  at rest unless a VERIFIED source auto-advance
 *  behaviour enables it. A captured `data-autoplay="true"`
 *  attribute is a static config remnant (splide web
 *  components ship it in markup regardless of the theme's
 *  live config), not a verified behaviour — the Stepprs
 *  clone rotated at rest while its recorded rest state
 *  was slide 0. Sections whose capture verified the
 *  behaviour carry autoplayVerified and keep rotation. */
export function applyCarouselRestGuard(
  html: string,
  verified: boolean,
): string {
  if (verified) return html;
  return html
    .replace(/data-autoplay\s*=\s*"true"/gi, 'data-autoplay="false"')
    .replace(/data-autoplay\s*=\s*'true'/gi, "data-autoplay='false'");
}

/** Build 76 (WS-A): Slick's dot controls carry
 *  library-generated aria-labels ("N of M") frozen at
 *  capture — on Mirel they read "1 of 2"…"5 of 2" for
 *  five slides (the library miscounted its own pages
 *  at capture time). The labels are runtime state, not
 *  content: re-derive them from the section's real
 *  slide count (non-clone slides) so the pagination
 *  count equals the slide count in the clone. */
export function fixSlickDotLabels(html: string): string {
  if (!/slick-slide-control/.test(html)) return html;
  const slides =
    (html.match(/class="[^"]*\bslick-slide\b(?!-)[^"]*"/g) ?? []).filter(
      (c) => !/slick-cloned/.test(c),
    ).length || 0;
  if (slides === 0) return html;
  let n = 0;
  return html.replace(
    /(<[^>]*id="slick-slide-control\d+"[^>]*aria-label=")\d+ of \d+(")/g,
    (_m, a: string, b: string) => `${a}${++n} of ${slides}${b}`,
  );
}

export function preservedSectionHtml(
  p: PreservedSectionForm,
  opts?: {
    comparisonRows?: CloneForm["comparisonRows"];
    restState?: CloneForm["restState"];
  },
): string {
  // Build 50 (B50-B5): an app-widget shell renders as its
  // SLOT (the app-owned-parts rule: slot + config + a
  // placeholder good enough to judge layout) — never as the
  // empty shell, which paints a dead white zone and fails
  // the paint gate for content that can only exist at the
  // app's runtime.
  if (p.appWidget) {
    const moduleAttr = p.moduleId ?? "generic_block";
    const srcSecAttr = p.sourceSectionId
      ? ` data-source-section-id="${esc(p.sourceSectionId)}"`
      : "";
    const summaryText = p.html
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ");
    const rating = /(\d+(?:[.,]\d+)?)\s*out of\s*5/i.exec(summaryText)?.[1];
    const count = /based on\s*(\d[\d.,]*)\s*reviews?/i.exec(summaryText)?.[1];
    const summary =
      rating || count
        ? ` — ${rating ? `${rating}/5` : ""}${rating && count ? " · " : ""}${count ? `${count} reviews` : ""}`
        : "";
    return `<div class="csp-preserved-scope" id="csp-sec-${esc(p.id)}" data-preserved-section="${esc(p.id)}" data-csp-module="${esc(moduleAttr)}" data-csp-app-slot="true"${srcSecAttr}><div style="border:1.5px dashed #b6bec7;border-radius:12px;padding:22px 16px;text-align:center;color:#5b6672;font-size:14px;background:#fafbfc">KHUNG APP — ${esc(p.appWidget)}${esc(summary)}: vùng này do app ${esc(p.appWidget)} tự hiển thị trên trang thật (đánh giá / review), bản clone giữ đúng vị trí của nó.</div></div>`;
  }
  let html = substitutePreservedSettings(p.html, p.settings);
  for (const g of p.blocks ?? []) {
    const iconKeys = new Set(
      (g.settings ?? []).filter((s) => s.icon).map((s) => s.id),
    );
    const items = (g.items ?? [])
      .map((item, itemIdx) => {
        let h = g.itemHtml ?? "";
        for (const [k, v] of Object.entries(item.values ?? {})) {
          h = h
            .split(`[[csp-block:${k}]]`)
            .join(iconKeys.has(k) ? ligatureIconSvg(v) : normalizeMoneyPairValue(v));
        }
        // Build 75 (WS5, ruling J.5): per-item id
        // uniquification — the repeater template carries
        // the FIRST item's literal ids, so every expanded
        // item repeated them (FeetyFirst: all six FAQ
        // rows' answers carried row 1's aria-labelledby).
        // Items after the first get an ordinal suffix on
        // every id and every in-item reference to it, so
        // each answer region labels from its OWN summary.
        if (itemIdx > 0) {
          const ids = new Set<string>();
          for (const m of h.matchAll(/\bid="([^"]+)"/g)) ids.add(m[1]!);
          for (const id of ids) {
            const suf = `${id}-${itemIdx + 1}`;
            h = h
              .split(`id="${id}"`).join(`id="${suf}"`)
              .split(`aria-labelledby="${id}"`).join(`aria-labelledby="${suf}"`)
              .split(`aria-controls="${id}"`).join(`aria-controls="${suf}"`)
              .split(`for="${id}"`).join(`for="${suf}"`)
              .split(`href="#${id}"`).join(`href="#${suf}"`);
          }
        }
        // Build 58 (A1): an item that does not carry a text
        // leaf's anchor gets "" substituted for its bound
        // href — unwrap the anchor so the card keeps plain
        // text instead of a dead link.
        h = h.replace(/<a\b[^>]*\bhref=""[^>]*>([\s\S]*?)<\/a>/gi, "$1");
        // Build 49 (B49-7) render belt: a stored draft whose
        // item template still carries the FIRST item's
        // literal srcset (pre-binding drafts) would paint
        // that photo on every card — browsers prefer srcset
        // over src. Reconcile per item: an img whose srcset's
        // first file is not its (substituted) src's file gets
        // its srcset collapsed to the item's own src.
        h = h.replace(/<img\b[^>]*>/gi, (tag) => {
          const srcM = /\bsrc="([^"]+)"/.exec(tag);
          const setM = /\bsrcset="([^"]+)"/.exec(tag);
          if (!srcM || !setM) return tag;
          const fileOf = (u: string) =>
            u.split(/[?#]/)[0]!.split("/").pop() ?? "";
          const firstSet = setM[1]!.split(",")[0]!.trim().split(/\s+/)[0]!;
          if (!firstSet || fileOf(firstSet) === fileOf(srcM[1]!)) return tag;
          return tag.replace(setM[0], `srcset="${srcM[1]}"`);
        });
        // Build 74 (WS4): the shared price-pair normaliser
        // runs on every expanded item (FBW / cross-sell
        // cards included) — an equal compare-at never
        // survives substitution.
        h = normalizeItemPricePairs(h);
        return h;
      })
      .join("");
    html = html
      .split(`<div data-csp-blocks="${g.id}"></div>`)
      .join(items);
  }
  // Build 50 (B50-B6): a preserved comparison table's icon
  // cells keep the SOURCE's icon semantics (a check image
  // means "the attribute applies" — for a negative row like
  // "Expensive" the source paints a check under its own
  // brand), while the parsed row data carries the clone's
  // benefit semantics (ours=false). Rebind the mark cells
  // to the data, per row, when the counts align exactly.
  if (p.moduleId === "comparison" && opts?.comparisonRows && opts.comparisonRows.length > 0) {
    const rows = opts.comparisonRows.filter((r) => r.label.trim());
    const tbodyMatch = /<tbody\b[^>]*>([\s\S]*?)<\/tbody>/i.exec(html);
    if (tbodyMatch && rows.length > 0) {
      const bodyRows = tbodyMatch[1]!.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) ?? [];
      if (bodyRows.length === rows.length) {
        const mark = (yes: boolean) =>
          yes
            ? `<svg data-csp-icon="check" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#2f9e44" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:middle"><path d="M20 6L9 17l-5-5"/></svg>`
            : `<svg data-csp-icon="cross" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#e03131" stroke-width="3" stroke-linecap="round" style="display:inline-block;vertical-align:middle"><path d="M18 6L6 18M6 6l12 12"/></svg>`;
        const rebound = bodyRows.map((tr, ri) => {
          const cells = tr.match(/<td\b[^>]*>[\s\S]*?<\/td>/gi) ?? [];
          if (cells.length < 3) return tr;
          let out = tr;
          const setCell = (cellHtml: string, yes: boolean) =>
            cellHtml.replace(/(<td\b[^>]*>)[\s\S]*?(<\/td>)/i, `$1${mark(yes)}$2`);
          const ours = setCell(cells[1]!, rows[ri]!.ours);
          const theirs = setCell(cells[2]!, rows[ri]!.theirs);
          out = out.replace(cells[1]!, ours).replace(cells[2]!, theirs);
          return out;
        });
        html = html.replace(tbodyMatch[1]!, rebound.join(""));
      }
    }
  }
  html = finalizePreservedHtml(
    repairSplicedDeclarations(sweepCspTokens(html)),
  );
  // Build 50 (B50-B3): accordion initial state comes from
  // the CAPTURED per-item state recorded at build
  // (detailsOpenFlags) — strip every open attribute the
  // pipeline may have invented or lost, then re-apply the
  // source's flags in document order. (Build 49's
  // first-open-when-none-open rule is retired: it invented
  // state — FeetyFirst's source FAQ is all-closed, yet the
  // clone painted rows open.) Without flags the captured
  // HTML stands as-is.
  if (p.detailsOpenFlags && p.detailsOpenFlags.length > 0) {
    const flags = p.detailsOpenFlags;
    let di = 0;
    html = html.replace(/<details\b[^>]*>/g, (tag) => {
      const bare = tag.replace(/\sopen(=("[^"]*"|'[^']*'))?/g, "");
      const open = flags[di] === true;
      di += 1;
      return open ? bare.replace(/<details\b/, "<details open") : bare;
    });
  }
  const css = dropUnbalancedCssRules(
    repairSplicedDeclarations(
      sweepCspTokens(substitutePreservedSettings(p.css, p.settings)),
    ),
  );
  // Handoff 3B: the wrapper carries the module identity so
  // Stage 3 role-box pairing sees preserved sections as the
  // modules they replaced (moduleId) or as generic_block.
  const moduleAttr = p.moduleId ?? "generic_block";
  // Build 50 (S7): Material ligature text becomes the
  // recreated SVG icon — never the literal word.
  html = replaceMaterialLigatures(html);
  const isLibrarySlider = /splide|swiper|flickity|slick/i.test(html);
  // Build 56 (G-CAROUSEL): a measured Splide carousel takes
  // the vanilla construct (window geometry + wired nav +
  // measured autoplay); other library sliders keep the
  // legacy snap controller.
  const carouselCfg = p.carousel;
  if (carouselCfg && carouselCfg.initialOffsetPx > 0) {
    html = html.replace(
      /<splide-component\b/i,
      `<splide-component data-csp-initial-offset="${carouselCfg.initialOffsetPx}"`,
    );
  }
  // STEP-V5: theme-native slider constructs (an image-slider /
  // carousel class on the section markup, no library rail)
  // get the generic snap controller instead.
  const isGenericSlider =
    !isLibrarySlider &&
    /class="[^"]*(?:image[-_]?slider|slider|carousel)/i.test(html);
  const hasPlayableMedia = /<video\b/i.test(html) && /<button\b/i.test(html);
  const needsFontFallback =
    css.includes("@font-face") && /[\uE000-\uF8FF]/.test(html);
  // Build 50 (B50-B4): Dawn's multicolumn list layout rule
  // is global theme CSS (display:flex on .multicolumn-list)
  // and never distills into the section — without it the
  // cards stack full-width, screens apart (FeetyFirst's
  // posture carousel). Recreate the row when the section
  // carries the markup but no such rule.
  const isBar = p.zone === "announcement_bar";
  const scopeId = `csp-sec-${esc(p.id)}`;
  const structuralBelts = structuralBeltCss(scopeId, p, html, css);
  const multicolumnBelt =
    /multicolumn-list/.test(html) && !/\.multicolumn-list\s*\{[^}]*display\s*:/.test(css)
      ? `<style>#${scopeId} .multicolumn-list{display:flex;flex-wrap:wrap;gap:24px;list-style:none;margin:0;padding:0}#${scopeId} .multicolumn-list__item{flex:1 1 0;min-width:160px}</style>`
      : "";
  const sliderBelt = sliderFormationCss(scopeId, html);
  // Build 56 (G-COMPONENT-CSS): the multicolumn card IMAGE
  // WRAPPER's formation, recreated from the section's
  // measured geometry (multicolumnBelt IR) when the
  // distilled CSS carries no wrapper sizing rule — the
  // capture cssBundle lacks Dawn's component stylesheet
  // on some captures, leaving the wrapper full-width
  // where the live card insets it (FeetyFirst 219/269,
  // CloudSole 215/245). Zero-specificity not needed: the
  // gate is absence, and the belt yields to any real rule.
  const multicolumnWrapperBelt =
    p.multicolumnBelt &&
    /multicolumn-card__image-wrapper/.test(html) &&
    !/multicolumn-card__image-wrapper[^{}]*\{[^}]*?(?:width|aspect-ratio)\s*:/.test(css)
      ? `<style>#${scopeId} .multicolumn-card__image-wrapper{width:${p.multicolumnBelt.widthPct}%;margin-left:auto;margin-right:auto;aspect-ratio:${p.multicolumnBelt.w}/${p.multicolumnBelt.h}}</style>`
      : "";
  // Build 58 (A5a): the multicolumn card INFO padding,
  // measured into the same belt — emitted under the same
  // absence gate (no info padding rule in the distilled
  // CSS). Restores the card's internal formation: content
  // inset + vertical rhythm (FeetyFirst 25px on all sides).
  const multicolumnInfoPadBelt =
    p.multicolumnBelt?.infoPad &&
    /multicolumn-card__info/.test(html) &&
    !/multicolumn-card__info[^{}]*\{[^}]*padding\s*:/.test(css)
      ? `<style>#${scopeId} .multicolumn-card__info{padding:${p.multicolumnBelt.infoPad.top}px ${p.multicolumnBelt.infoPad.side}px ${p.multicolumnBelt.infoPad.bottom}px}</style>`
      : "";
  // Build 58 (A5a): the card's measured background, same
  // absence gate (no .multicolumn-card background rule in
  // the distilled CSS).
  const multicolumnCardBgBelt =
    p.multicolumnBelt?.cardBg &&
    /multicolumn-card[\s"]/.test(html) &&
    !/multicolumn-card(?![\w-])[^{}]*\{[^}]*background\s*:/.test(css)
      ? `<style>#${scopeId} .multicolumn-card{background:${p.multicolumnBelt.cardBg}}</style>`
      : "";
  const srcSecAttr = p.sourceSectionId
    ? ` data-source-section-id="${esc(p.sourceSectionId)}"`
    : "";
  // Build 53 (Carbon C): rem-resolution provenance — the
  // source root size this section's CSS was resolved
  // against at distillation time.
  const remAttr =
    typeof p.sourceRemPx === "number"
      ? ` data-source-rem="${p.sourceRemPx}px"`
      : "";
  // Build 49 (B49-15): captured Dawn-family .button anchors
  // whose core face rule never distilled (its background is
  // rgb(var(--color-button)) fed by :root theme vars that are
  // global-only and dropped) render as plain serif text. When
  // the section carries .button anchors but its CSS holds no
  // .button rule with a background, recreate the button face
  // (CSS-recreate rule) from the section's own dominant color.
  const hasButtonAnchors = /class="[^"]*\bbutton\b/.test(html);
  const cssHasButtonFace = /\.button[^{]*\{[^}]*background/.test(css);
  const beltColor =
    (p.settings ?? []).find((st) => st.type === "color")?.value || "#1c1c1e";
  const buttonBelt =
    hasButtonAnchors && !cssHasButtonFace
      ? `<style>#${scopeId} .button{display:inline-flex;align-items:center;justify-content:center;background:${beltColor};color:#fff;padding:13px 30px;border-radius:8px;font-weight:600;letter-spacing:.02em;text-decoration:none;border:1px solid transparent;cursor:pointer}#${scopeId} .button--full-width{width:100%}</style>`
      : "";
  // Build 51 (B6): the Dawn media belt. Dawn cards size
  // their product media through GLOBAL theme CSS (.media
  // ratio box + absolutely-filled img) that the section
  // distillation cannot carry — CloudSole's Frequently
  // Bought With cards measured card 360x360 but media 0x360
  // and img 0x0, painting as solid blocks (report 148 eye).
  //
  // Build 55C (R1): the belt is TWO independent fallbacks,
  // each gated on the section's own distilled CSS lacking
  // that piece — never a blanket override:
  // (a) ratio box: fires only when NO ratio-FORMING rule for
  // a media-family selector exists in the distilled CSS
  // (modifier classes and ::before/::after spacers count —
  // the old gate only matched a bare `.media{` rule, so it
  // fired over CloudSole's distilled
  // .media--portrait{padding-bottom:125%} and painted 100%,
  // and double-formed Stepprs' UGC box whose distilled
  // .ratio::before spacer already formed it — the wrapper
  // measured exactly x2.00). Its padding sits at ZERO
  // specificity (:where) so any section rule that does
  // exist wins regardless of order.
  // (b) img fill: fires only when the distilled CSS has no
  // .media>img/picture/video child rule at all.
  const hasMediaEls = /card__media|class="[^"]*\bmedia\b/.test(html);
  // Build 76 (WS-A): rule-by-rule scan — a media-family
  // selector (`.media`, BEM `.banner__media`,
  // `.card__media`, `.ratio`) carrying a ratio-forming
  // declaration. The old single regex both missed BEM
  // classes (literal `\.media`) and could not cross
  // @media block braces, so it missed the Dawn banner's
  // own `.banner__media::before{padding-bottom:100%}`
  // spacer and the belt formed the ratio a second time
  // on the element itself — Mirel's banners rendered at
  // exactly 2x their frame height on stamp 75.
  const cssHasRatioRule = (() => {
    const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
    let m: RegExpExecArray | null;
    while ((m = ruleRe.exec(css))) {
      if (
        /(?:padding-bottom|padding-top|aspect-ratio)\s*:/.test(m[2]!) &&
        /(?:\.[\w-]*media\b|\.ratio\b)/.test(m[1]!)
      )
        return true;
    }
    return false;
  })();
  const cssHasMediaFill = /\.media\s*>\s*(?:img|picture|video)/.test(css);
  const dawnMediaBelt = !hasMediaEls
    ? ""
    : [
        !cssHasMediaFill
          ? `<style>#${scopeId} .card__media{position:relative;width:100%}#${scopeId} .media>img,#${scopeId} .media>picture{position:absolute;inset:0;width:100%;height:100%}#${scopeId} .media>img,#${scopeId} .media>picture>img{width:100%;height:100%;object-fit:cover;display:block}</style>`
          : "",
        !cssHasRatioRule
          ? `<style>#${scopeId} .media{position:relative;overflow:hidden;width:100%}#${scopeId} :where(.media){padding-bottom:var(--ratio-percent,100%)}</style>`
          : "",
      ].join("");
  // Build 52 (A2): the section's effective source surface,
  // measured from the capture geometry (surfaceBg). A
  // fragment whose surface lived on a cut-away ancestor
  // (the announcement timer widget on its black bar) paints
  // that surface as the scope's base background — unless
  // the distilled CSS already paints the scope itself.
  const surfaceBelt =
    p.surfaceBg && !new RegExp(`#${scopeId}\\s*\\{[^}]*background`).test(css)
      ? `<style>#${scopeId}{background:${p.surfaceBg}}</style>`
      : "";
  // Build 62 (WS-E): Computed-Layout Baking is KILLED —
  // a legacy draft's bakedCss is never emitted again;
  // unbaked preserved replay is the only preserved mode
  // (identical in the Liquid export).
  // Build 60 (B60-2): stamped videos take their measured
  // playback contract (ambient vs click-to-play) — the
  // same normalization the Liquid export applies.
  html = applyVideoPlaybackContract(html);
  html = applyCarouselRestGuard(html, p.autoplayVerified === true);
  html = fixSlickDotLabels(html);
  // Build 65 (WS1): boolean-state attributes with ="false"
  // values are REMOVED (presence alone activates them in
  // HTML — the last-item-wins rest-state corruption).
  html = normalizeBooleanStateAttrs(html);
  // Build 64 (WS3): the SectionShell + FreeformProse shell.
  const proseShell = isProseDominantSection(html);
  if (proseShell) html = stripProseInlineBoxes(html);
  // Build 65 (WS1): a preserved section holding the product
  // form IS the buy-box root — it carries the rest contract.
  const restAttr =
    opts?.restState && /\/cart\/add|product-form/i.test(html)
      ? ` data-csp-rest="${esc(JSON.stringify(opts.restState))}"`
      : "";
  return `<div class="csp-preserved-scope${proseShell ? " csp-prose-shell" : ""}" id="${scopeId}" data-preserved-section="${esc(p.id)}" data-csp-module="${esc(moduleAttr)}"${srcSecAttr}${remAttr}${restAttr}>${sectionShellCss(scopeId, proseShell, { spanPx: p.spanPx, spanRho: p.spanRho, flattenSelectors: p.mobileFlatten, hasTable: /<table\b/i.test(html) , split2Col: p.split2Col })}${css.trim() ? `<style>${css}</style>` : ""}${surfaceBelt}${buttonBelt}${multicolumnBelt}${sliderBelt}${multicolumnWrapperBelt}${multicolumnInfoPadBelt}${multicolumnCardBgBelt}${structuralBelts}${cardFrameCss(scopeId, p, html)}${iconBarBeltCss(scopeId, p)}${cardRailBeltCss(scopeId, p)}${mediaStoryBeltCss(scopeId, p)}${mediaFitBeltCss(scopeId, p.mediaFitBelt)}${stripBeltCss(scopeId, p, html)}${accordionBeltCss(scopeId, p, html, css)}${dawnMediaBelt}<style>${preservedOverflowGuardCss(scopeId)}</style>${isLibrarySlider && !carouselCfg ? `<style>${PRESERVED_SLIDER_CSS(scopeId)}</style>` : ""}${carouselCfg ? `<style>${CAROUSEL_CSS(scopeId, carouselCfg, slideSelfFormed(html))}</style>` : ""}${isGenericSlider ? `<style>${PRESERVED_GENERIC_SLIDER_CSS(scopeId)}</style>` : ""}${html}${carouselCfg ? CAROUSEL_SCRIPT : isLibrarySlider ? PRESERVED_SLIDER_SCRIPT : ""}${isGenericSlider ? PRESERVED_GENERIC_SLIDER_SCRIPT : ""}${hasPlayableMedia ? PRESERVED_MEDIA_SCRIPT : ""}${sectionHasDisclosureGroup(html) ? PRESERVED_DISCLOSURE_SCRIPT : ""}${sectionHasModal(html) ? PRESERVED_MODAL_SCRIPT : ""}${sectionHasVariantGallery(html) ? VARIANT_GALLERY_SCRIPT : ""}${needsFontFallback ? PRESERVED_FONT_FALLBACK_SCRIPT : ""}${isBar ? ANNOUNCEMENT_HYDRATION_SCRIPT : ""}</div>`;
}

/** Build 48 (B1): the captured flow as ENTRIES — generic
 *  captures and unflipped preserved sections, each carrying
 *  its source region domIndex when the draft recorded one.
 *  genericBlocksHtml (the legacy bucket) and the DOM-order
 *  interleavers in buildPreviewParts / the Shopify exporter
 *  are two assemblies over this one list. */
/** Build 49 (B49-8): the stamped-section dedupe may only
 *  drop a flow entry when the stamping module's archetype
 *  render SUBSUMES the source section wholesale (a media
 *  hero / media gallery IS its section). Other modules
 *  (reviews, stats, expert…) render a summary beside the
 *  preserved flow content by design — dropping their flow
 *  twins would lose content (the Build 48 B1 fixture's
 *  region-54 reviews grid proved it). */
const SUBSUMING_MODULES = SUBSUMING_MODULE_IDS;

export function genericFlowEntries(
  form: CloneForm,
  opts?: { includePreserved?: boolean },
): {
  entries: { domIndex?: number; order: number; html: string }[];
  prefixCss: string;
  absorbedComment: string;
} {
  const accent = normalizeHex(form.accentHex, UNKNOWN_ACCENT_HEX);
  const { kept: keptAll, absorbed } = absorbGenericBlocks(form);
  // Build 49 (B49-8): the same dedupe for generic captures —
  // a block whose stamped section a module part renders (or
  // that an earlier flow entry already carried) is dropped.
  const moduleSecs = new Set(
    Object.entries(form.sectionSourceIds ?? {})
      .filter(([m]) => SUBSUMING_MODULES.has(m))
      .map(([, sec]) => sec),
  );
  const seenSecs = new Set<string>();
  const kept = keptAll.filter((g) => {
    if (g.sourceSectionId && moduleSecs.has(g.sourceSectionId)) return false;
    if (g.sourceSectionId) {
      if (seenSecs.has(g.sourceSectionId)) return false;
      seenSecs.add(g.sourceSectionId);
    }
    return true;
  });
  let usedCarouselCss = false;
  const entries: { domIndex?: number; order: number; html: string }[] = kept.map(
    (g, i) => {
      const purified = purifyBundleHtml(g.html);
      const t = transformGenericCarousel(purified, accent);
      if (t.transformed) usedCarouselCss = true;
      // Media loading policy inside generic captures: images
      // lazy, non-autoplay videos poster-only until played.
      let html = t.html.replace(/<video\b(?![^>]*\bautoplay)([^>]*)>/gi, (_m, attrs: string) =>
        /preload\s*=/i.test(attrs)
          ? `<video${attrs.replace(/preload\s*=\s*["'][^"']*["']/i, 'preload="none"')}>`
          : `<video${attrs} preload="none">`,
      );
      if (!t.transformed) {
        html = html.replace(/<img\b(?![^>]*\bloading=)/gi, '<img loading="lazy"');
      }
      // Build 48 (B5): generic captures are source markup
      // too — a CTA captured here (the stats region fell to
      // generic capture on the vault path) gets the same
      // buy-box wiring as a preserved section.
      html = wireCapturedCtas(html);
      return {
        domIndex: g.domIndex,
        order: g.order ?? i + 1,
        // Build 75 (WS2 follow-through): every generic
        // root carries an identity — its source section
        // when it has one, else its own block id as the
        // honest fallback identity for a synthesized
        // construct (the renderSectionRoot doctrine). An
        // unstamped root fails the package's assembly
        // assertion and is invisible to measurement.
        html: `<div class="csp-generic-scope" id="generic-${esc(g.id || `block-${i + 1}`)}" data-generic-block="${esc(g.id)}" data-source-section-id="${esc(g.sourceSectionId || g.id || `block-${i + 1}`)}">${html}</div>`,
      };
    },
  );
  if (opts?.includePreserved !== false) {
    // Build 49 (B49-8): dedupe by stamped source section —
    // a section that a module part already renders (its id
    // is in form.sectionSourceIds) must not ALSO appear as
    // a flow entry, and two flow entries sharing one id
    // keep only the first. A section renders exactly once.
    const moduleSectionIds = new Set(
      Object.entries(form.sectionSourceIds ?? {})
        .filter(([m]) => SUBSUMING_MODULES.has(m))
        .map(([, sec]) => sec),
    );
    const flowSeen = new Set<string>();
    for (const p of preservedSectionsFor(form)) {
      // Module-linked preserved sections render at their
      // module's slot via sectionHtml (Handoff 3B) — never
      // twice. Build 51 (B2): the announcement bar likewise
      // renders only via announcementBarHtml.
      if (p.zone === "announcement_bar") continue;
      if (p.moduleId) continue;
      if (p.sourceSectionId && moduleSectionIds.has(p.sourceSectionId)) continue;
      if (p.sourceSectionId) {
        if (flowSeen.has(p.sourceSectionId)) continue;
        flowSeen.add(p.sourceSectionId);
      }
      entries.push({
        domIndex: p.domIndex,
        order: p.order ?? entries.length + 1,
        html: preservedSectionHtml(p, { restState: form.restState }),
      });
    }
  }
  const absorbedComment = absorbed.length
    ? `<!-- generic blocks absorbed — media already rendered by native modules (accounted, not dropped): ${absorbed.map((a) => `${a.id} (${a.mediaCount} media)`).join(", ")} -->`
    : "";
  return {
    entries,
    prefixCss: usedCarouselCss ? GENERIC_CAROUSEL_CSS : "",
    absorbedComment,
  };
}

/** The smallest domIndex among the KEPT generic blocks —
 *  the Shopify exporter's key for the generic custom-liquid
 *  section when it interleaves the captured flow (B1). */
export function genericBlocksMinDomIndex(form: CloneForm): number | undefined {
  const { kept } = absorbGenericBlocks(form);
  const ds = kept
    .map((g) => g.domIndex)
    .filter((d): d is number => d !== undefined);
  return ds.length > 0 ? Math.min(...ds) : undefined;
}

export function genericBlocksHtml(
  form: CloneForm,
  opts?: { includePreserved?: boolean },
): string {
  const { entries, prefixCss, absorbedComment } = genericFlowEntries(form, opts);
  const sorted = [...entries].sort((a, b) => a.order - b.order);
  // Build 51 (B3): Material ligature words in generic-block
  // HTML become recreated SVG icons — Build 50's S7 wired
  // this into preservedSectionHtml only, and Steppillow's
  // "health_and_safety" still painted as text through THIS
  // path (report 149).
  const rendered = sorted.map((e) => replaceMaterialLigatures(e.html)).join("");
  return `${prefixCss}${rendered}${absorbedComment}`;
}

// One ticker strip's HTML (Archetype wave 1): the strip renders the
// items it is GIVEN — the module's own strip passes form.marqueeItems,
// each anchored repeat passes its own strip's items, so strips with
// different phrases no longer share one content set. Captured items
// win verbatim; the derived guarantee/shipping/checkout items are
// the fallback when a strip carries no captured items.
export function marqueeStripHtml(
  form: CloneForm,
  rawItems: string[],
): string | null {
  const captured = (rawItems ?? []).map((s) => s.trim()).filter(Boolean);
  const items =
    captured.length > 0
      ? captured
      : [
          form.guaranteeDays ? `${form.guaranteeDays}-Day Money-Back Guarantee` : "",
          form.shippingNote,
          "Secure Checkout",
          form.stats[0]?.value ? `${form.stats[0].value} ${form.stats[0].label}` : "",
        ].filter(Boolean);
  if (items.length === 0) return null;
  const seq = items.map((t) => esc(t)).join(" &nbsp;•&nbsp; ");
  const mqStyle = moduleStyleFor(form, "trust_marquee");
  // Strip chrome follows the source's shared ticker component
  // (Archetype wave 3, measured on the live source 2026-11-30):
  // black background, BOLD white text, scrolling left. The old
  // 600/13px clone type was visibly smaller than every source
  // strip. Background/padding/align stay editor-overridable via
  // the module style; the text size is IR (measured from the
  // source's declared ticker styles, library standard 19px
  // when unmeasured).
  // LOOP MECHANISM (Stage-3 repair, 2026-11-30): the track is
  // TWO IDENTICAL GROUPS and the keyframes shift exactly one
  // group width (translateX -50%), so the loop point is
  // invisible at every phase. Each group repeats the sequence
  // until it spans >= ~300 chars (~2,900px at 19px bold), wider
  // than any realistic container, so no phase can show an empty
  // stretch. The previous mechanism (padding-left:100% + the
  // sequence twice + translateX(-100%) of the whole track) had
  // entry/exit phases BY CONSTRUCTION: for ~31% of the cycle
  // the tail drained off the left leaving a long black gap —
  // the exact defect the user photographed on the 🧡 strip
  // (build 21 Stage 3). Duration scales with group width so
  // scroll speed (~135px/s) is constant across pages.
  // Strips are spliced raw (repeated ticker instances, no
  // sectionWrap), so the strip carries the module stamp itself —
  // the editor overlay selects the module by it.
  const plainLen = items.join(" • ").length;
  const reps = Math.max(1, Math.ceil(300 / Math.max(24, plainLen)));
  const groupSeq = Array.from({ length: reps }, () => seq).join(" &nbsp;•&nbsp; ");
  const group = `<span style="display:inline-block;padding-right:0.6em">${groupSeq} &nbsp;•&nbsp;</span>`;
  const seconds = Math.max(
    10,
    Math.round(((plainLen * reps + 3) * 9.6) / 135),
  );
  // Text size is IR (form.marqueeFontPx, measured from the
  // source's declared ticker styles); 19px is only the library
  // standard when the page declares none inline.
  const fontPx = Math.min(48, Math.max(10, Math.round(form.marqueeFontPx ?? 19)));
  // Build 57 (WS4): the server-side estimate sizes each
  // group from a CHARACTER count (9.6px/char at the library
  // font) — at other font sizes the group can land narrower
  // than the container and the loop shows a gap (the check:
  // the strip must cover >= 2x the view at every phase).
  // The runtime fill measures the REAL group, clones it to
  // an even group count whose track spans >= 2x the strip,
  // and re-times the animation from the measured half-track
  // so the ~135px/s speed survives the fill.
  const fillScript = `<script>(function(){var s=document.currentScript;var strip=s&&s.parentElement;if(!strip)return;var track=strip.querySelector("[data-marquee-track]");if(!track||track.children.length<2)return;var g=track.children[0];var gw=g.offsetWidth;if(!gw)return;var need=strip.clientWidth*2;var guard=0;while(track.scrollWidth<need&&guard<12){track.appendChild(g.cloneNode(true));track.appendChild(g.cloneNode(true));guard++;}var half=track.scrollWidth/2;if(half>0)track.style.animationDuration=Math.max(4,Math.round(half/135))+"s";})();</script>`;
  return `<div data-marquee-strip data-csp-module="trust_marquee" style="position:relative;isolation:isolate;margin-block:0;background:${mqStyle.bg.trim() ? esc(mqStyle.bg.trim()) : "#111"};color:#fff;overflow:hidden;padding:${mqStyle.padTop}px 0 ${mqStyle.padBottom}px;font:700 ${fontPx}px/1.15 system-ui,sans-serif;white-space:nowrap;text-align:${mqStyle.align}"><div data-marquee-track style="display:inline-flex;width:max-content;animation:csp-marquee ${seconds}s linear infinite">${group}${group}</div><style>@keyframes csp-marquee{to{transform:translateX(-50%)}}</style>${fillScript}</div>`;
}

// The anchored repeat strips a page's marquee module splices in
// (Archetype wave 1): when the form carries per-strip data, every
// strip after the first renders with its OWN items at its own
// anchor; older forms fall back to the marqueeAfter/marqueeBefore
// anchor lists sharing the module's items. A repeat whose own
// items render nothing is dropped from the list.
export function marqueeRepeats(
  form: CloneForm,
): { html: string; after?: string; before?: string }[] {
  const strips = form.marqueeStrips ?? [];
  if (strips.length > 1) {
    const out: { html: string; after?: string; before?: string }[] = [];
    for (const s of strips.slice(1)) {
      const html = marqueeStripHtml(form, s.items ?? []);
      if (html) out.push({ html, after: s.after, before: s.before });
    }
    return out;
  }
  const html = marqueeStripHtml(form, form.marqueeItems ?? []);
  if (!html) return [];
  return [
    ...(form.marqueeAfter ?? []).map((after) => ({ html, after })),
    ...(form.marqueeBefore ?? []).map((before) => ({ html, before })),
  ];
}

// ── Split-media-text archetype (Archetype wave 2) ─────────────
// ONE layout-parameterized row renderer for the split-media-text
// family (intro / expert side layouts; the eBook instance carries
// the same layout semantics in its container-query CSS: media
// column ~40%, text column the rest). The marketing name is only
// a label — what differs per instance is the LAYOUT record below
// (container, gap, column flex/min widths, DOM order) plus its
// slots (heading / body / media / extra). The records reproduce
// each module's historical geometry exactly; per-instance layout
// measured from a source page lands here as data, not as new
// renderer code.
interface SplitMediaLayout {
  containerStyle: string;
  gapPx: number;
  mediaFlex: string;
  mediaMinPx: number;
  textFlex: string;
  textMinPx: number;
  mediaFirst: boolean;
}

const SPLIT_MEDIA_LAYOUTS: Record<"intro" | "expert" | "difference", SplitMediaLayout> = {
  intro: {
    containerStyle: "",
    gapPx: 24,
    mediaFlex: "1",
    mediaMinPx: 260,
    textFlex: "1",
    textMinPx: 240,
    mediaFirst: false,
  },
  expert: {
    containerStyle: "max-width:900px;margin:0 auto;",
    gapPx: 24,
    mediaFlex: "1",
    mediaMinPx: 240,
    textFlex: "1.2",
    textMinPx: 260,
    mediaFirst: true,
  },
  // Handoff 3B: the source's comparison-slider construct is
  // slider-first (media column first in DOM, content placed
  // second on desktop) — the measured split decides the rest.
  difference: {
    containerStyle: "",
    gapPx: 24,
    mediaFlex: "1",
    mediaMinPx: 260,
    textFlex: "1",
    textMinPx: 240,
    mediaFirst: true,
  },
};

function splitMediaRowHtml(
  layout: SplitMediaLayout,
  mediaHtml: string,
  textHtml: string,
  mediaSide: string,
  measuredPct?: number,
  textVAlign?: string,
): string {
  // Visual media side = DOM order COMPOSED with flex direction:
  // mediaFirst layouts (expert) were correct under the old
  // side-only rule, but text-first layouts (intro) rendered the
  // media on the OPPOSITE side from the IR (build-36 round,
  // Mục A — the role-box heading x exposed it: source text
  // column left, clone text column right). Direction must flip
  // exactly when the DOM order and the wanted side disagree.
  const dir =
    layout.mediaFirst !== (mediaSide === "left") ? "row-reverse" : "row";
  // Measured split (Reset 2B item 4): when the IR carries the
  // section's own split, the row honors it exactly — flex shares
  // from the measurement, no min-widths that could wrap the row
  // into one column at desktop, tops aligned like the source's
  // split construct. The .cspsplit-row class stacks the row at
  // the page container's mobile width (rule in the page CSS).
  if (
    typeof measuredPct === "number" &&
    Number.isFinite(measuredPct) &&
    measuredPct >= 10 &&
    measuredPct <= 90
  ) {
    const pct = Math.round(measuredPct);
    const mediaDiv = `<div style="flex:${pct} 1 0%;min-width:0">${mediaHtml}</div>`;
    // Measured geometry (build-36 round, Mục A): the source's
    // split columns are EQUAL-HEIGHT (its role box reads
    // mediaTextHRatio 1.00) — the row stretches both columns,
    // and the text column carries its content at the measured
    // vertical alignment (the source's split headings sit
    // mid-column, not at the top). The media frame inside keeps
    // its own aspect (frameOf measures the frame element, not
    // the stretched column), so fill ratios are untouched.
    const justify = textVAlign === "center" ? "center" : "flex-start";
    const textDiv = `<div style="flex:${100 - pct} 1 0%;min-width:0;display:flex;flex-direction:column;justify-content:${justify}">${textHtml}</div>`;
    const inner = layout.mediaFirst ? mediaDiv + textDiv : textDiv + mediaDiv;
    return `<div class="cspsplit-row" style="${layout.containerStyle}display:flex;gap:${layout.gapPx}px;flex-wrap:nowrap;align-items:stretch;flex-direction:${dir}">${inner}</div>`;
  }
  const mediaDiv = `<div style="flex:${layout.mediaFlex};min-width:${layout.mediaMinPx}px">${mediaHtml}</div>`;
  const textDiv = `<div style="flex:${layout.textFlex};min-width:${layout.textMinPx}px">${textHtml}</div>`;
  const inner = layout.mediaFirst ? mediaDiv + textDiv : textDiv + mediaDiv;
  return `<div style="${layout.containerStyle}display:flex;gap:${layout.gapPx}px;flex-wrap:wrap;align-items:center;flex-direction:${dir}">${inner}</div>`;
}

export function sectionHtml(
  id: string,
  form: CloneForm,
  opts: ExportOptions,
  raw = false,
): string | null {
  const accent = normalizeHex(form.accentHex, UNKNOWN_ACCENT_HEX);
  const btn = `display:inline-block;background:${accent};color:#fff;padding:13px 26px;border-radius:999px;font-weight:700;text-decoration:none`;
  if (!raw) {
    const ov = form.codeOverrides?.[id];
    if (ov) return ov;
    // The tree's Content eye (2026-11-27), mirroring the canvas:
    // for modules without a dedicated inner builder, a hidden
    // Content leaves only the heading. (FAQ / testimonials /
    // upsell handle their own Content state in their builders;
    // the buy-box pair handles it block by block.)
    if (
      blockHidden(form, `${id}:content`) &&
      !["gallery", "product_details", "faq", "testimonials", "upsell"].includes(id)
    ) {
      const ht = headingTextFor(form, id);
      const head = ht.trim() ? h2s(form, id, ht) : "";
      return head ? sectionWrap(form, id, head) : "";
    }
  }
  // Tier B substitution (Handoff 3B, router inversion): a
  // preserved section linked to this module by the coverage
  // router REPLACES the archetype rendering — the source's own
  // scoped HTML/CSS is the higher-fidelity construct. (The
  // code-override path above still wins: an explicit user
  // override beats the router's choice.)
  // Build 51 (B2): an announcement-bar section never renders
  // at a module slot — announcementBarHtml owns it at the top
  // of the page. Before this exclusion the bar rendered TWICE
  // (top + the generic_block slot; CloudSole + Stepprs eye
  // passes, reports 148/157: "countdown duplicated").
  const linkedPreserved = preservedSectionsFor(form).find(
    (p) => p.moduleId === id && p.zone !== "announcement_bar",
  );
  if (linkedPreserved)
    return preservedSectionHtml(
      linkedPreserved,
      id === "comparison" ? { comparisonRows: form.comparisonRows } : undefined,
    );
  switch (id) {
    case "gallery":
      if (blockHidden(form, "gallery:content")) {
        return sectionWrap(form, "gallery", "");
      }
      return sectionWrap(form, "gallery", galleryCarouselHtml(form, opts));
    case "product_details":
      return sectionWrap(form, "product_details", buyBoxColumnHtml(form, ""));
    case "trust_marquee": {
      // WS3-V4 (Handoff 4A): when the strip's source position is
      // the announcement bar AND that bar was preserved whole,
      // the bar already carries the strip (with its sale text
      // and countdown) — rendering the animated module too
      // would duplicate it.
      if (
        form.marqueeMountZone === "announcement_bar" &&
        preservedSectionsFor(form).some((p) => p.zone === "announcement_bar")
      ) {
        return null;
      }
      // The module's own strip = the first strip's items
      // (form.marqueeItems); anchored repeats render their own
      // strips via marqueeStripHtml at the splice sites.
      return marqueeStripHtml(form, form.marqueeItems ?? []);
    }
    case "promo_banner": {
      const promo = form.promoImage?.trim();
      if (!promo) return null;
      return sectionWrap(
        form,
        "promo_banner",
        `<img src="${esc(promo)}"${mediaAttrsFor(form, promo, "100vw")} alt="${esc(form.promoAlt ?? "")}" loading="lazy" style="width:100%;aspect-ratio:5/1;object-fit:cover;border-radius:12px;display:block">`,
      );
    }
    case "testimonials": {
      const inner = testimonialsInnerHtml(form, accent);
      if (inner === null) return null;
      return sectionWrap(form, "testimonials", inner);
    }
    case "upsell": {
      const inner = upsellInnerHtml(form, accent);
      if (inner === null) return null;
      return sectionWrap(form, "upsell", inner);
    }
    case "countdown": {
      // WS3-V4 mountZone (Handoff 4A): a countdown whose source
      // node lives in the announcement bar renders THERE (the
      // preserved bar carries its digits + hydration), never as
      // a transplanted buy-box block. Without a preserved bar
      // the module still renders (honest fallback — the timer
      // must not silently vanish).
      if (
        form.countdownMountZone === "announcement_bar" &&
        preservedSectionsFor(form).some((p) => p.zone === "announcement_bar")
      ) {
        return null;
      }
      // Build 49 (B49-9): a cart_drawer mount zone used to
      // suppress the module outright — the clone has no cart
      // drawer, so the timer vanished entirely while the
      // draft carried a full countdown model and the source
      // manifest recorded one (Steppillow bản 151: probe
      // countdown FAIL, no ticking element anywhere). The
      // module now renders in its standard page slot; the
      // announcement_bar suppression above stays, because
      // that mount has a real home (the preserved bar).
      void form.countdownMountZone;
      const cdTier = form.countdownRenderTier ?? 0;
      if (cdTier === 1) {
        // Universal Countdown Cloning Tier 1: the module's own
        // self-contained fragment (scoped CSS + ticking script,
        // fixed scope #countdown-clone on this surface).
        const urgency = (form.urgencyText ?? "").trim();
        const heading = (form.countdownHeading ?? "").trim();
        return sectionWrap(
          form,
          "countdown",
          `${countdownStandaloneHtml(countdownModelFromForm(form))}${urgency && urgency.toLowerCase() !== heading.toLowerCase() ? `<p style="margin:10px 0 0;text-align:center;font-weight:800;text-transform:uppercase;letter-spacing:.04em">${esc(urgency)}</p>` : ""}`,
        );
      }
      if (cdTier === 3) {
        return sectionWrap(form, "countdown", countdownTier3Html(form));
      }
      // Tier 0 / unset: LEGACY app-slot rendering, unchanged.
      if (!form.urgencyText?.trim() && !form.hasCountdown) return null;
      return sectionWrap(
        form,
        "countdown",
        `<div style="background:#111;color:#fff;border-radius:12px;padding:14px 16px;text-align:center">${form.hasCountdown ? `<!-- Countdown timer: app block (e.g. a timer app) sits here on the live store --><p style="margin:0 0 6px;color:#c9d1d9;font-size:12px;font-weight:600" data-countdown-slot>Countdown timer — app block</p>` : ""}${form.urgencyText?.trim() ? `<p style="margin:0;font-weight:800;text-transform:uppercase;letter-spacing:.04em">${esc(form.urgencyText.trim())}</p>` : ""}</div>`,
      );
    }
    case "generic_block": {
      const html = genericBlocksHtml(form);
      if (!html) return null;
      return sectionWrap(form, "generic_block", html);
    }
    case "ugc": {
      const ugcImgs = (form.ugcImages ?? []).filter((im) => im.url.trim());
      if (ugcImgs.length === 0) return null;
      return sectionWrap(
        form,
        "ugc",
        `${form.ugcHeading?.trim() ? h2s(form, "ugc", form.ugcHeading.trim()) : ""}${ugcSliderHtml(form, accent)}`,
      );
    }
    case "sticky_bar": {
      // Sticky add-to-cart bar (build 10, measured source
      // behaviour): a full-width strip fixed to the page bottom
      // that stays hidden while the buy box's own button is on
      // screen and slides in once it scrolls away, carrying the
      // product name, price, compare-at price, the promo badge
      // and a buy button whose label is the same constant as the
      // main button's (user ruling 2026-11-29 21:37 — no size
      // gate on either button). Rendered WITHOUT container-type
      // (see sectionWrap): the bar is position:fixed and must
      // pin to the viewport, never to its section wrapper.
      // Empty-module guard (Archetype wave 1): an analysis that
      // read NO sticky bar on the source keeps the module in the
      // tree flagged, but no bar is painted. Legacy forms carry
      // no flag (undefined) — module presence then implies the
      // bar was warranted under the old drop rule, so it renders.
      if (form.stickyBar === false) return null;
      const thumb = galleryImages(form)[0];
      const labels = pageLabels(form);
      const btnLabel = labels.addToCart;
      const href = (form.checkoutUrl ?? "").trim() || "#csp-buy-box";
      // Build 50 (B50-B2): the sticky compare-at follows the
      // selected tier too (B49-10 wired the sale price only;
      // draft 155's sticky showed tier 1's compare against
      // tier 2's price). Build 51 (B1): both values now come
      // from selectedTierPrice — the shared selected-tier
      // state — not selectedTierTotal's guarded derivation.
      const stickyTier = selectedTierPrice(form);
      const compare = (
        stickyTier?.compareAtPrice ||
        form.compareAtPrice ||
        ""
      ).trim();
      const badge = (form.priceBadge ?? "").trim();
      return STICKY_CLEARANCE_STYLE + sectionWrap(
        form,
        "sticky_bar",
        `<div data-sticky-bar data-sticky-atc style="position:sticky;bottom:0;z-index:80;background:rgba(255,255,255,.98);border-top:1px solid #d5dbe1;box-shadow:0 -6px 24px rgba(0,0,0,.14);padding:10px 16px;visibility:hidden;opacity:0;transition:opacity .3s ease">${SMOOTH_SCROLL_STYLE}<div style="max-width:1100px;margin:0 auto;display:flex;align-items:center;gap:12px">${thumb ? `<img src="${esc(thumb.url)}" alt="" loading="lazy" style="width:44px;height:44px;border-radius:8px;object-fit:cover;flex:none">` : ""}<div style="flex:1;min-width:0"><div style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(form.productName)}</div><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><span data-sticky-price style="color:${accent};font-weight:800">${esc(money(form, stickyTier?.price || form.price))}</span>${compare ? `<span data-sticky-compare style="color:#8a94a0;text-decoration:line-through;font-size:13px">${esc(money(form, compare))}</span>` : ""}${badge ? `<span style="background:${accent};color:#fff;font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px">${esc(badge)}</span>` : ""}</div></div><a data-sticky-atc-button href="${esc(href)}" style="background:${accent};color:#fff;padding:11px 20px;border-radius:999px;font-weight:700;text-decoration:none;flex:none">${esc(btnLabel)}</a></div></div><script>(function(){var bar=document.querySelector('[data-sticky-atc]');if(!bar)return;var main=document.querySelector('[data-atc-button]');function show(v){bar.style.visibility=v?'visible':'hidden';bar.style.opacity=v?'1':'0';}function onScroll(){if(!main){show(window.scrollY>600);return;}var r=main.getBoundingClientRect();show(r.bottom<0);}if(main&&'IntersectionObserver' in window){new IntersectionObserver(function(es){for(var i=0;i<es.length;i++){show(!es[i].isIntersecting&&es[i].boundingClientRect.bottom<0);}}).observe(main);}window.addEventListener('scroll',onScroll,{passive:true});onScroll();{var sp=bar.querySelector('[data-sticky-price]');var sc=bar.querySelector('[data-sticky-compare]');var lastRev=-1;var applyS=function(d){if(!d||typeof d.revision!=='number'||d.revision<lastRev)return;lastRev=d.revision;if(sp&&d.priceText)sp.textContent=d.priceText;if(sc)sc.textContent=d.compareText||'';};if(window.__cspPurchase)window.__cspPurchase.subscribe(applyS);document.addEventListener('csp:bundle-tier-change',function(e){applyS(e&&e.detail);});}})();</script>`,
        // Build 74 (WS3, ruling F3): the in-flow sticky
        // bar must sit FLUSH at the document end — the
        // wrapper's bottom padding would leave it floating
        // above the viewport bottom at max scroll. The bar
        // carries its own 10px padding; wrapper bottom = 0.
        { container: false, padVars: { topPx: 8, bottomPx: 0 } },
      );
    }
    case "footer": {
      const cols = (form.footerColumns ?? []).filter(
        (c) => c.heading.trim() && c.links.length > 0,
      );
      // Build 74 (WS4): a legal-only footer (0 columns, no
      // newsletter) is a real footer and renders its line.
      if (
        !form.footerNewsletter?.trim() &&
        cols.length === 0 &&
        !(form.footerLegalText ?? "").trim()
      )
        return null;
      // Build 56 (R4 restored): the source's own subheading
      // copy under the newsletter heading (it was never
      // carried before — the clone's block was a heading +
      // form where the source has heading + subheading +
      // form).
      const newsSub = form.footerNewsletterSub?.trim()
        ? `<p style="color:#444;margin:0 0 14px;font-size:15px">${esc(form.footerNewsletterSub.trim())}</p>`
        : "";
      const newsHtml = form.footerNewsletter?.trim()
        ? `<div style="text-align:center;border-bottom:1px solid #e6eaee;padding-bottom:16px;margin-bottom:16px"><h2 style="font-size:${moduleStyleFor(form, "footer").titlePxDesktop}px;margin:0 0 10px;font-weight:800">${esc(form.footerNewsletter.trim())}</h2>${newsSub}<form style="display:flex;gap:8px;max-width:420px;margin:0 auto" onsubmit="return false"><label style="position:absolute;left:-9999px" for="csp-news-email">Email address</label><input id="csp-news-email" type="email" placeholder="Email address" style="flex:1;min-width:0;border:1px solid #c9d1d9;border-radius:999px;padding:10px 16px;font-size:14px"><button type="submit" style="background:${accent};color:#fff;border:0;border-radius:999px;padding:10px 18px;font-weight:700;cursor:pointer">Sign up</button></form></div>`
        : "";
      // Build 56 (R4 restored): when the capture proves the
      // newsletter is its OWN section (footer-group section
      // above the <footer>), the clone renders TWO boxes —
      // the newsletter box (with its measured vertical
      // padding) and the columns box (column headings as
      // h2, the source footer's own heading level, so the
      // pair anchors like the source's two sections). A
      // combined source footer keeps the single box.
      const split =
        !!form.footerSplitSections && !!newsHtml && cols.length > 0;
      const colsHtml = cols.length
        ? `<div style="display:flex;gap:24px;flex-wrap:wrap">${cols
            .map(
              (c) =>
                `<div style="flex:1;min-width:140px">${split ? `<h2 style="font-size:16px;font-weight:800;margin:0 0 8px">${esc(c.heading)}</h2>` : `<p style="font-weight:800;margin:0 0 8px">${esc(c.heading)}</p>`}<ul style="list-style:none;margin:0;padding:0">${c.links
                  .map(
                    (l) =>
                      // Build 65 (WS2): footer links carry no
                      // URL in the IR — an unroutable link
                      // renders as a <span>, never a dead
                      // href="#" anchor (the stamp-72 Track
                      // My Order P0).
                      `<li style="margin:4px 0"><span style="color:#5b6672">${esc(l)}</span></li>`,
                  )
                  .join("")}</ul></div>`,
            )
            .join("")}</div>`
        : "";
      // Build 76 (WS-D): the footer's legal line is the
      // EXTRACTED one. The generated "© brand" line is a
      // fallback for drafts with no extracted legal text
      // — when the extracted line exists it already
      // carries the ©, and rendering both printed two
      // legal lines on FeetyFirst/Steppillow (stamp 75;
      // the Build 75 dedupe cleaned the extracted text
      // itself, but the duplication lived HERE, in the
      // renderer, one layer below it).
      const legalLine = (form.footerLegalText ?? "").trim();
      const copyHtml = legalLine
        ? `<p style="color:#8b96a3;font-size:12px;margin:16px 0 0">${esc(legalLine)}</p>`
        : `<p style="color:#8b96a3;font-size:13px;margin:16px 0 0">© ${esc(form.brand || "Brand")}</p>`;
      if (split) {
        const pads = form.footerNewsPads;
        return (
          sectionWrap(
            form,
            "footer",
            newsHtml.replace(
              "border-bottom:1px solid #e6eaee;padding-bottom:16px;margin-bottom:16px",
              "padding-bottom:0",
            ),
            pads ? { padVars: { topPx: pads.top, bottomPx: pads.bottom } } : undefined,
          ) +
          sectionWrap(form, "footer", `${colsHtml}${copyHtml}`)
        );
      }
      return sectionWrap(
        form,
        "footer",
        `${newsHtml}${colsHtml}${copyHtml}`,
      );
    }
    case "intro": {
      const introHeading = form.introHeading?.trim() ?? "";
      if (!form.tagline.trim() && !introHeading) return null;
      const introHead = introHeading || form.tagline;
      const introBody = form.introText?.trim()
        ? `<p data-csp-block="intro:text" style="color:#444;margin:0 0 6px;font-size:16px">${esc(form.introText.trim())}</p>`
        : "";
      const introImg = form.introImage.trim();
      // Decorative intro media (assigned value = a video's poster
      // still) resolves to the video behind the poster and renders
      // as an ambient autoplay loop (user ruling, 2026-11-27).
      const ambientIntro = ambientVideoForPoster(form, introImg);
      const introGif = form.introGif?.trim() ?? "";
      // The user's pasted GIF (intro GIF slot) wins the frame over
      // any assigned image/video — an explicit per-frame choice,
      // rendered as an animated image like every other surface.
      const assigned = introGif
        ? adaptFrameHtml(
            `<img src="${esc(introGif)}" alt="${esc(form.tagline)}" data-intro-gif loading="lazy" style="${ADAPT_MEDIA_STYLE}">`,
            "16/9",
          ) + ADAPT_SCRIPT
        : introImg
          ? isVideoMediaUrl(introImg)
          ? sourceVideoHtml(
              form,
              introImg,
              form.introPoster?.trim() || undefined,
              accent,
            )
          : ambientIntro
            ? ambientVideoHtml(ambientIntro.src, introImg)
            : adaptFrameHtml(
                `<img src="${esc(introImg)}" alt="${esc(form.tagline)}" loading="lazy" style="${ADAPT_MEDIA_STYLE}">`,
                "16/9",
              ) + ADAPT_SCRIPT
        : null;
      const video = videoEmbedHtml(form);
      const mediaHtml =
        assigned ?? video ?? (opts.showVideoFrame ? videoFrame() : "");
      const introStyle = moduleStyleFor(form, "intro");
      // Measured split first (Reset 2B item 4): the IR's own
      // pct/side for THIS section outrank the layout hint — a
      // two-column measurement renders two columns at desktop.
      const introPct =
        typeof form.introMediaPct === "number" &&
        Number.isFinite(form.introMediaPct)
          ? form.introMediaPct
          : undefined;
      const introSide =
        form.introMediaSide === "right"
          ? "right"
          : form.introMediaSide === "left"
            ? "left"
            : introStyle.mediaSide;
      if (introSide !== "stack") {
        return sectionWrap(
          form,
          "intro",
          splitMediaRowHtml(
            SPLIT_MEDIA_LAYOUTS.intro,
            mediaHtml,
            `${h2s(form, "intro", introHead)}${introBody}`,
            introSide,
            introPct,
            form.introTextVAlign,
          ),
        );
      }
      return sectionWrap(
        form,
        "intro",
        `${h2s(form, "intro", introHead)}${introBody}${mediaHtml}`,
      );
    }
    case "difference": {
      // Empty-module guard (Archetype wave 1): with no before/after
      // image the module stays in the tree flagged, but paints no
      // heading + empty slider shell.
      if (!form.beforeImage.trim() && !form.afterImage.trim()) return null;
      // Heading + comparison slider ONLY — the sample's construct.
      // (A previous build's Before/After bullet lists here were an
      // invented block — the "After" lines came from the page's
      // separate benefits ticker and the "Before" list was made up —
      // removed entirely at the user's order, data fields included.)
      const diffHeading = h2s(
        form,
        "difference",
        `The ${form.brand || "Our"} Difference`,
      );
      // Build 59 (F3): the content column's prose, when the
      // extraction measured it — rendered under the heading in
      // both layouts (a dropped paragraph is content loss, not
      // a layout choice). Absent → byte-identical legacy render.
      const diffBody = form.differenceText?.trim()
        ? `<p data-csp-block="difference:text" style="color:#444;margin:0 0 6px;font-size:16px">${esc(form.differenceText.trim())}</p>`
        : "";
      // Measured split (Handoff 3B, Việc 3 — FROZEN_UNLOCK_ON_
      // SOURCE_DEFECT): the source lays the slider and the
      // heading in two columns; when the IR carries the measured
      // split, render the split row (slider component itself —
      // drag JS + handle — untouched). Unmeasured drafts keep
      // the legacy stacked render byte-identically.
      if (
        typeof form.differenceMediaPct === "number" &&
        form.differenceMediaPct >= 10 &&
        form.differenceMediaPct <= 90
      ) {
        return sectionWrap(
          form,
          "difference",
          splitMediaRowHtml(
            SPLIT_MEDIA_LAYOUTS.difference,
            beforeAfterHtml(form, opts),
            `${diffHeading}${diffBody}`,
            form.differenceMediaSide === "right" ? "right" : "left",
            form.differenceMediaPct,
            form.differenceTextVAlign,
          ),
        );
      }
      return sectionWrap(
        form,
        "difference",
        `${diffHeading}${diffBody}${beforeAfterHtml(form, opts)}`,
      );
    }
    case "features": {
      const feats = form.features.filter((f) => f.title.trim());
      if (feats.length === 0) return null;
      // Tiles: ICON + TEXT by default (the sample's construct,
      // same family as the buy box's trust row). When the analyzer
      // extracted a real image-card grid, a tile carries its
      // card's own photo instead of the icon — an extracted photo,
      // never an invented frame. 2 columns on narrow screens, 4
      // on desktop.
      return sectionWrap(
        form,
        "features",
        `<style>.cspfeat-grid{display:grid;grid-template-columns:1fr 1fr;gap:24px 12px}@container csp-page (min-width:768px){.cspfeat-grid{grid-template-columns:${cappedRepeat(4, feats.length)}}}</style><div class="cspfeat-grid">${feats
          .map(
            (f) =>
              `<div data-feature-tile style="text-align:center;padding:0 4px">${f.image ? `<img src="${esc(f.image)}" alt="${esc(f.title)}" loading="lazy" style="width:100%;aspect-ratio:${form.featureMediaAspect && form.featureMediaAspect > 0 ? `${Math.round(form.featureMediaAspect * 1000)}/1000` : "4/3"};object-fit:cover;border-radius:12px">` : `<div>${slotIconHtml({ icon: f.icon, iconImage: "", iconWidth: Math.max(30, f.iconWidth) }, { color: accent, filled: true, fallback: "sparkle" })}</div>`}<h3 style="margin:10px 0 6px;font-size:17px">${esc(f.title)}</h3><p style="margin:0;color:#444;font-size:15px">${esc(f.text)}</p></div>`,
          )
          .join("")}</div>`,
      );
    }
    case "use_cases": {
      const cases = form.useCases.filter((u) => u.label.trim());
      if (cases.length === 0) return null;
      // Measured section padding (Handoff 3B, Việc 2): the
      // source section's own data-shopify padding, stamped as
      // --sec-pt / --sec-pb; unmeasured drafts render the
      // module-style padding exactly as before.
      const ucPad =
        (form.useCasePadTopPx ?? 0) > 0 || (form.useCasePadBottomPx ?? 0) > 0
          ? {
              topPx: form.useCasePadTopPx ?? 0,
              bottomPx: form.useCasePadBottomPx ?? 0,
            }
          : undefined;
      return sectionWrap(
        form,
        "use_cases",
        `${form.useCaseHeadingAlign === "center" ? `<div style="display:flex;justify-content:center">${h2s(form, "use_cases", "Built for All Purposes")}</div>` : h2s(form, "use_cases", "Built for All Purposes")}${useCasesCarouselHtml(form, opts)}`,
        ucPad ? { padVars: ucPad } : undefined,
      );
    }
    case "reviews": {
      const revs = form.reviews.filter((r) => r.text.trim());
      if (revs.length === 0) return null;
      // The profession-reviews carousel directly under UGC. No
      // heading (the sample has none — a previous build rendered a
      // mangled duplicate of the UGC heading here) and no summary
      // block: just the sample's carousel. It carries the reviews
      // anchor only when no testimonials section renders above it
      // (one #csp-reviews target per page).
      const anchor =
        testimonialsInnerHtml(form, accent) === null
          ? `<span id="${REVIEWS_ANCHOR_ID}" style="display:block;scroll-margin-top:30px"></span>`
          : "";
      return sectionWrap(form, "reviews", `${anchor}${reviewsCarouselHtml(form, accent)}`);
    }
    case "stats": {
      const stats = form.stats.filter((s) => s.value.trim());
      if (stats.length === 0) return null;
      const heading = form.statsHeading?.trim()
        ? h2s(form, "stats", form.statsHeading.trim())
        : "";
      return sectionWrap(form, "stats", `${heading}${statsRingsHtml(form, accent)}`);
    }
    case "sale_banner": {
      // The bundle tiers live in exactly ONE home: the Bundle block
      // inside Product Details. This module is only the bundle app's
      // reserved slot — a plain banner with the heading and the slot
      // marker, NEVER a second listing of the tier cards.
      return sectionWrap(
        form,
        "sale_banner",
        `<!-- BUNDLE APP SLOT — embed the bundle app here. The bundle picker itself is rendered by the app; the clone's tier cards live only in the Product Details bundle block. --><div data-bundle-app-slot="true" style="border:2px dashed ${accent};border-radius:14px;padding:20px;background:#fffaf6;text-align:center"><p style="margin:0;font-weight:800;font-size:20px;color:#111">${esc(headingTextFor(form, "sale_banner") || "Bundle & Save")} <span style="background:${accent};color:#fff;font-size:11px;font-weight:800;padding:3px 9px;border-radius:999px;vertical-align:middle">APP SLOT</span></p><p style="margin:6px 0 0;color:#5b6672;font-size:13px">Reserved for a bundle app — the app renders the bundle picker here and handles pricing + checkout.</p></div>`,
      );
    }
    case "comparison": {
      // The sample's comparison CARD: criteria column solid accent
      // with white bold text, the brand header an orange pill with
      // the wordmark, marks in the sample's colours. Rows parsed
      // from the page's own table win; feature-derived rows are the
      // fallback.
      const parsedRows = (form.comparisonRows ?? []).filter((r) =>
        r.label.trim(),
      );
      const feats = form.features.filter((f) => f.title.trim()).slice(0, 7);
      if (parsedRows.length === 0 && feats.length === 0) return null;
      return sectionWrap(
        form,
        "comparison",
        `${h2s(form, "comparison", form.comparisonTitle?.trim() || `${form.brand || "Ours"} vs. ${form.comparisonRival?.trim() || "Regular"}`)}${comparisonCardHtml(form, accent)}`,
      );
    }
    case "expert": {
      if (!form.expertQuote.trim()) return null;
      const expertImgHtml = form.expertImage.trim()
        ? `<img src="${esc(form.expertImage)}" alt="${esc(form.expertName || "Expert")}" loading="lazy" style="width:100%;aspect-ratio:1/1;object-fit:cover;border-radius:10px;display:block">`
        : opts.showImageFrames
          ? frame("Expert: Expert photo", "1/1")
          : "";
      const expertHeadingHtml = h2s(form, "expert", headingTextFor(form, "expert") || "See Why Experts Recommend Us");
      const expertSubHtml = form.expertSubheading?.trim()
        ? `<h3 data-csp-block="expert:title" style="font-size:18px;font-weight:700;margin:0 0 8px">${esc(form.expertSubheading.trim())}</h3>`
        : "";
      const expertBodyHtml = `${expertSubHtml}<blockquote data-csp-block="expert:text" style="margin:0;font-size:18px;line-height:1.5">“${esc(form.expertQuote)}”</blockquote><p style="font-weight:700;margin:10px 0 0">${esc(form.expertName)}${form.expertRole ? ` <span style="color:#777;font-weight:400">· ${esc(form.expertRole)}</span>` : ""}</p>`;
      const expertTextHtml = `${expertHeadingHtml}${expertBodyHtml}`;
      const expertSide = moduleStyleFor(form, "expert").mediaSide;
      if (expertSide !== "stack") {
        return sectionWrap(
          form,
          "expert",
          splitMediaRowHtml(
            SPLIT_MEDIA_LAYOUTS.expert,
            expertImgHtml,
            expertTextHtml,
            expertSide,
          ),
        );
      }
      // Default layout (measured directly on the sample at mobile
      // ~514px AND desktop 1920px — the desktop re-measurement
      // confirmed the same single centered column): text centered
      // — the heading first, then the photo (≈1:1; the extracted
      // photo itself is square), then the card's own sub-heading
      // (when the source card carries one), the quote and the
      // doctor's name BELOW it. The column caps at 650px so the
      // desktop photo (~610–650px wide) and quote (~620–650px)
      // land in their measured band.
      return sectionWrap(
        form,
        "expert",
        `<div style="max-width:650px;margin:0 auto;text-align:center">${expertHeadingHtml}${expertImgHtml}<div style="margin-top:16px">${expertBodyHtml}</div></div>`,
      );
    }
    case "ebook": {
      if (!form.ebookTitle.trim()) return null;
      // The sample's eBook section is Dawn's image-with-text
      // (source markup, captured by the analyzer): media frame
      // --adapt (natural aspect), media column 35% / text 65%
      // of a page-width section on desktop (declared in the
      // section's own <style data-shopify> block), stacked
      // full-width on mobile; the heading ("Free" in the
      // accent) → intro line → the eBook CARD (badge, curved
      // orange header, FREE line, checklist, CLAIM OFFER) under
      // the text at ~290px. An earlier clone construct (165px
      // column, 5:8 crop frame) came from the clone's own rect
      // measurements and was superseded by the source's markup
      // + CSS (Archetype W2); the 955px/40% intermediate was
      // superseded by the declared 35%/65% split (Stage-3
      // repair, 2026-11-30).
      const headingHtml = (() => {
        const ov = form.codeOverrides?.["ebook:heading"];
        if (ov) return ov;
        const text = headingTextFor(form, "ebook");
        const st = moduleStyleFor(form, "ebook");
        const hi = st.highlightColor?.trim() || accent;
        const seg = splitHeadingHighlight(text, headingHighlightFor(form, "ebook"));
        const colored = seg
          ? `${esc(seg[0])}<span style="color:${esc(hi)}">${esc(seg[1])}</span>${esc(seg[2])}`
          : text.startsWith("Free")
            ? `<span style="color:${esc(hi)}">Free</span>${esc(text.slice(4))}`
            : esc(text);
        const align = st.align && st.align !== "left" ? `text-align:${st.align};` : "";
        const mt = st.headPadTop != null ? `${st.headPadTop}px` : "0";
        const mb = st.headPadBottom != null ? `${st.headPadBottom}px` : "14px";
        return `<h2 style="font-size:${st.titlePxDesktop}px;${align}line-height:${st.titleLineHeight ?? 1.2};margin:${mt} 0 ${mb};font-weight:${st.titleWeight ?? 800}">${colored}</h2>`;
      })();
      // Construct rebuilt from the SOURCE's own markup
      // (Archetype wave 2, split made IR-driven in the Stage-3
      // repair): the sample's eBook section is Dawn's
      // image-with-text with an --adapt media frame — the cover
      // paints at the image's NATURAL aspect inside the media
      // column, whose width is the measured IR split (on the
      // sample: 35% of the ~1100px page-width content, so its
      // square mockup shows its book at ~169px wide on desktop,
      // matching the live measurement; the old clone construct —
      // 165px column, 5:8 frame, object-fit cover — cropped the
      // square file and shrank the painted book to ~110px, the
      // "sách bị co" defect). No aspect-ratio, no object-fit: the
      // frame IS the image's own shape, exactly like --adapt.
      // The frame's HEIGHT is part of the measured IR too
      // (2026-12-01, draft 110 Stage 3): the Companion probe
      // records the source media column's aspect
      // (evidence.splitMedia.aspect — for a Dawn --adapt
      // section that IS the image's ratio). When a measured
      // aspect exists, the cover box is ratio-locked so no
      // surface can stretch the frame to the text column's
      // height and leave the image floating in a void (the
      // 385×385 cover in a 595px row defect); object-fit:cover
      // is a no-op at the measured ratio and only guards an
      // editor-swapped image. Without a measurement the img
      // keeps the plain height:auto behaviour — the frame
      // follows the loaded image, never a fitted constant.
      const splitEv = parseEvidence(form)?.splitMedia;
      const measuredAspect = (() => {
        const a = splitEv?.aspect;
        return typeof a === "number" && a >= 0.2 && a <= 5 ? a : null;
      })();
      // Frame MODE (IR Promotion, 2026-12-01): how the
      // source's frame treats its content varies by store,
      // so the measured mode drives the render — adapt:
      // frame follows the content ratio (above); fixed: the
      // content is cropped to the FRAME's own measured
      // ratio; stretch: the frame takes the row's full
      // height and the content covers it. Unmeasured →
      // adapt, the archetype neutral.
      const frameMode = splitEv?.frameMode ?? "adapt";
      const frameAspect = (() => {
        const a = splitEv?.frameAspect;
        return typeof a === "number" && a >= 0.2 && a <= 5 ? a : null;
      })();
      const coverImgStyle =
        frameMode === "stretch"
          ? "width:100%;height:100%;object-fit:cover;"
          : frameMode === "fixed" && frameAspect
            ? `width:100%;height:auto;aspect-ratio:${frameAspect};object-fit:cover;`
            : `width:100%;height:auto;${measuredAspect ? `aspect-ratio:${measuredAspect};object-fit:cover;` : ""}`;
      const coverHtml = form.ebookImage.trim()
        ? `<img src="${esc(form.ebookImage)}" alt="${esc(form.ebookTitle)}" loading="lazy" style="${coverImgStyle}border-radius:10px;display:block">`
        : opts.showImageFrames
          ? frame("eBook: eBook cover", "1/1")
          : "";
      // The media/text split is an IR value (form.ebookMediaPct)
      // the analyzer MEASURED from the source section's own
      // declared styles (Dawn per-section <style data-shopify>:
      // media-item X% / text-item Y%, gapless grid, inside
      // .page-width — the block therefore fills this renderer's
      // page column instead of carrying a fitted max-width).
      // When the page declares nothing measurable, the split
      // falls back to 50 — Dawn's own "medium" image-width tier,
      // the archetype's neutral — NEVER to a value fitted to
      // one sample page (oracle rule, 2026-11-30: the earlier
      // 955px/40% construct was a pair of compensating errors
      // that reproduced the sample's painted book by accident
      // while shrinking its text column 533 vs ~650-715px, the
      // residual "still wrong" of build 21's Stage 3). Mobile:
      // the source content is --mobile-center, so the stacked
      // layout centres its text.
      const ebookPct = Math.min(85, Math.max(15, form.ebookMediaPct ?? 50));
      // Media position is IR too (form.ebookMediaSide, measured
      // from the section's grid --reverse modifier): "right"
      // flips the desktop row; absent = the archetype's default
      // flow (media left).
      const ebookDir = form.ebookMediaSide === "right" ? ";flex-direction:row-reverse" : "";
      const ebookStyle = `<style>.cspebook{margin:0 auto}.cspebook-cover{margin:0 auto 18px}.cspebook-cover img{max-width:100%}.cspebook-main{text-align:center}.cspebook-cardwrap{max-width:430px;margin:0 auto}@container csp-page (min-width:768px){.cspebook{display:flex;gap:0;align-items:flex-start${ebookDir}}.cspebook-cover{flex:0 0 ${ebookPct}%;max-width:${ebookPct}%;min-width:0;margin:0;align-self:${frameMode === "stretch" ? "stretch" : "flex-start"}}.cspebook-main{flex:1;min-width:0;text-align:left}.cspebook-cardwrap{max-width:290px;margin:0}}</style>`;
      const coverWrap = coverHtml
        ? `<div class="cspebook-cover">${coverHtml}</div>`
        : "";
      return sectionWrap(
        form,
        "ebook",
        `${ebookStyle}<div class="cspebook">${coverWrap}<div class="cspebook-main">${headingHtml}${form.ebookText.trim() ? `<p data-csp-block="ebook:text" style="color:#444;margin:0 0 6px;font-size:16px">${esc(form.ebookText)}</p>` : ""}<div class="cspebook-cardwrap">${ebookCardHtml(form, accent)}</div></div></div>`,
      );
    }
    case "guarantee": {
      if (!form.guaranteeDays.trim() && !form.shippingNote.trim()) return null;
      return sectionWrap(
        form,
        "guarantee",
        `<div style="display:flex;gap:16px;flex-wrap:wrap">${form.guaranteeDays.trim() ? `<div style="flex:1;min-width:220px;border:1px solid #e3e3e3;border-radius:12px;padding:16px"><strong>${esc(form.guaranteeDays)}-Day Money-Back Guarantee</strong><p style="color:#444;margin:6px 0 0">Love them or send them back for a full refund.</p></div>` : ""}${form.shippingNote.trim() ? `<div style="flex:1;min-width:220px;border:1px solid #e3e3e3;border-radius:12px;padding:16px"><strong>Shipping &amp; Delivery</strong><p style="color:#444;margin:6px 0 0">${esc(form.shippingNote)}</p></div>` : ""}</div>`,
      );
    }
    case "faq": {
      const inner = faqInnerHtml(form);
      if (inner === null) return null;
      return sectionWrap(form, "faq", inner);
    }
    case "cta": {
      if (!form.ctaHeadline.trim()) return null;
      return sectionWrap(
        form,
        "cta",
        `${SMOOTH_SCROLL_STYLE}<div style="text-align:center">${h2s(form, "cta", form.ctaHeadline)}${form.ctaSubtext.trim() ? `<p data-csp-block="cta:text" style="color:#444;margin:0 0 16px">${esc(form.ctaSubtext)}</p>` : ""}<a href="${esc((form.checkoutUrl ?? "").trim() || `#${BUY_BOX_ANCHOR_ID}`)}" style="${btn}">Get yours — ${esc(money(form, form.price))}</a></div>`,
      );
    }
    default:
      return null;
  }
}

export interface BuiltTemplate {
  json: string;
  parsed: Record<string, unknown>;
  sectionIds: string[];
  fileName: string;
}

export function buildTemplate(
  form: CloneForm,
  modules: ModuleState[],
  opts: ExportOptions,
): BuiltTemplate {
  const sections: Record<string, unknown> = {};
  const order: string[] = [];
  for (const mod of modules) {
    if (!mod.enabled) continue;
    if (mod.id === "gallery") {
      // The Gallery is its own section: the clone ships its
      // self-contained carousel (fresh code generated by this app)
      // right before the native main-product section whenever the
      // clone carries at least two included GALLERY images — or a
      // hand-written code override for the section. With fewer
      // images the theme's own product media shows the one image.
      const ov = form.codeOverrides?.["gallery"];
      if (
        !blockHidden(form, "gallery:content") &&
        (ov || galleryImages(form).length >= 2)
      ) {
        sections["clone_gallery"] = {
          type: "custom-liquid",
          settings: {
            custom_liquid:
              ov ??
              sectionWrap(
                form,
                "gallery",
                `${constructComment("Gallery")}${galleryCarouselHtml(form, opts)}`,
              ),
            color_scheme: "scheme-1",
            padding_top: 0,
            padding_bottom: 0,
          },
        };
        order.push("clone_gallery");
      }
      continue;
    }
    if (mod.id === "product_details") {
      // Note on FAQ placement: the canvas/preview/HTML exports nest
      // the FAQ accordion inside the buy column when FAQ follows
      // Product Details (as on the source page). A template JSON
      // cannot nest a custom-liquid section inside the theme's
      // native main-product section, so here the FAQ section simply
      // follows main in the order — on the live store the in-column
      // accordion is the theme's own collapsible-tab block of the
      // buy box.
      const ov = form.codeOverrides?.["product_details"];
      if (ov) {
        // The user hand-wrote the section's code: ship it as a
        // custom-liquid section in the native section's place.
        sections["clone_product_details"] = {
          type: "custom-liquid",
          settings: {
            custom_liquid: ov,
            color_scheme: "scheme-1",
            padding_top: 0,
            padding_bottom: 0,
          },
        };
        order.push("clone_product_details");
      } else {
        sections["main"] = { type: "main-product", settings: {} };
        order.push("main");
      }
      continue;
    }
    const html = sectionHtml(mod.id, form, opts);
    if (html === null) continue;
    const key = `clone_${mod.id}`;
    const comment = constructComment(MODULE_LABEL[mod.id] ?? "");
    sections[key] = {
      type: "custom-liquid",
      settings: {
        custom_liquid: comment ? `${comment}\n${html}` : html,
        color_scheme: "scheme-1",
        padding_top: 0,
        padding_bottom: 0,
      },
    };
    order.push(key);
  }
  // Page header section (logo strip): the cloned page shows the logo
  // at the very top like the sample — a custom-liquid header row
  // (menu icon left, logo/brand centered, search + cart icons right)
  // placed first in the template order — directly under the
  // announcement marquee section only when that module is the first
  // section, otherwise first, so the logo is always at the very top.
  // (On the live store the theme's own header also exists; this strip
  // is the clone's in-template header so the exported page carries
  // the logo at the top exactly as previewed.)
  if (order.length > 0) {
    sections["clone_header"] = {
      type: "custom-liquid",
      settings: {
        custom_liquid: `<!-- Clone Studio Pro · Page header: store logo centered, menu icon left, search + cart icons right -->\n${form.customCss?.trim() ? `<style>\n${form.customCss.trim()}\n</style>\n` : ""}${headerHtml(form)}`,
        color_scheme: "scheme-1",
        padding_top: 0,
        padding_bottom: 0,
      },
    };
    const marqueeIdx = order.indexOf("clone_trust_marquee");
    order.splice(marqueeIdx === 0 ? 1 : 0, 0, "clone_header");
  }
  // Repeated marquee strips as their own custom-liquid sections at
  // the anchored positions (the analyzer read every ticker
  // instance's place on the source page — the template models
  // exactly those places, no fixed count).
  if (modules.some((m) => m.id === "trust_marquee" && m.enabled)) {
    const repeats = marqueeRepeats(form);
    if (repeats.length > 0) {
      const keyFor = (anchorId: string): string | null => {
        const cands =
          anchorId === "product_details"
            ? ["main", "clone_product_details"]
            : anchorId === "gallery"
              ? ["clone_gallery", "main"]
              : [`clone_${anchorId}`];
        for (const c of cands) if (order.includes(c)) return c;
        return null;
      };
      const inserts: { at: number; html: string; n: number }[] = [];
      repeats.forEach((r, n) => {
        if (r.after) {
          const k = keyFor(r.after);
          if (k) inserts.push({ at: order.indexOf(k) + 1, html: r.html, n });
        } else if (r.before) {
          const k = keyFor(r.before);
          if (k) inserts.push({ at: order.indexOf(k), html: r.html, n });
        }
      });
      // Descending by position so earlier splices never shift later
      // targets; ties (two strips between the same pair of modules)
      // splice in reverse source order so the final order matches
      // the source page's.
      inserts
        .sort((a, b) => b.at - a.at || b.n - a.n)
        .forEach(({ at, html }, n) => {
          const key = `clone_trust_marquee_rep_${n + 1}`;
          sections[key] = {
            type: "custom-liquid",
            settings: {
              custom_liquid: `${constructComment("Trust Marquee")}\n${html}`,
              color_scheme: "scheme-1",
              padding_top: 0,
              padding_bottom: 0,
            },
          };
          order.splice(at, 0, key);
        });
    }
  }
  // Traceability notes, stamped as inert HTML comments so they render
  // nothing on the storefront: the AliExpress supplier link (which DSers
  // product this clone belongs to) and the media extracted from the source
  // page that the user left switched on (image URLs + video links, so the
  // exported file itself records where the clone's media comes from).
  const noteLines: string[] = [];
  const supplier = form.supplierUrl.trim();
  if (supplier) {
    noteLines.push(`DSers supplier — AliExpress: ${esc(supplier)}`);
  }
  const imgs = includedImages(form);
  if (imgs.length > 0) {
    noteLines.push(
      `Images from the source page (${imgs.length}): ${imgs.map((im) => esc(im.url)).join(" | ")}`,
    );
  }
  const vids = includedVideos(form);
  if (vids.length > 0) {
    noteLines.push(
      `Videos from the source page (${vids.length}): ${vids.map((v) => esc(v.url)).join(" | ")}`,
    );
  }
  if (noteLines.length > 0) {
    const comment = `<!-- Clone Studio Pro — ${noteLines.join(" · ")} -->`;
    const firstCustom = order.find((k) => k !== "main");
    const sec = firstCustom ? sections[firstCustom] : undefined;
    const settings = (sec as { settings?: { custom_liquid?: string } } | undefined)
      ?.settings;
    if (settings?.custom_liquid) {
      settings.custom_liquid = `${comment}\n${settings.custom_liquid}`;
    } else {
      // No custom-liquid section to ride on: add a dedicated note section
      // holding only the comment (invisible on the storefront).
      sections["clone_media_note"] = {
        type: "custom-liquid",
        settings: {
          custom_liquid: comment,
          color_scheme: "scheme-1",
          padding_top: 0,
          padding_bottom: 0,
        },
      };
      const mainIdx = order.indexOf("main");
      if (mainIdx >= 0) order.splice(mainIdx + 1, 0, "clone_media_note");
      else order.unshift("clone_media_note");
    }
  }
  const parsed: Record<string, unknown> = {
    layout: "theme",
    sections,
    order,
  };
  return {
    json: JSON.stringify(parsed, null, 2),
    parsed,
    sectionIds: order,
    fileName: templateFileName(form),
  };
}

// The GENERATED code of one editor node — what the editor's Edit
// code dialog opens with (before any hand-written override), and
// what "Reset to generated code" restores. Node ids follow the
// editor's selection scheme: a module id, "<module>:heading",
// "gallery:media", "details:<block>", "faq:row-<i>".
export function generatedCodeForNode(
  form: CloneForm,
  opts: ExportOptions,
  nodeId: string,
): string {
  if (nodeId.endsWith(":heading")) {
    const moduleId = nodeId.slice(0, -":heading".length);
    return h2s(form, moduleId, headingTextFor(form, moduleId));
  }
  if (nodeId === "gallery:media") return galleryCarouselHtml(form, opts);
  if (nodeId.startsWith("details:")) {
    return detailsBlockHtml(form, nodeId.slice("details:".length), true);
  }
  if (nodeId.startsWith("faq:row-")) {
    const i = Number(nodeId.slice("faq:row-".length));
    const f = form.faqs[i];
    return f
      ? faqRowHtml(
          form,
          f,
          form.faqInitialOpen
            ? form.faqInitialOpen[i] === true
            : form.faqOpenFirst === true && i === 0,
          i,
        )
      : "";
  }
  return sectionHtml(nodeId, form, opts, true) ?? "";
}

// ---------------------------------------------------------------------
// Code-page formatting (Shopify code-editor mould): generated code is
// stored compact, but the Edit code page — like Shopify's editor —
// always shows it FORMATTED: one construct per line, two-space
// indentation by block depth, and the {% schema %} JSON pretty
// printed. Pure whitespace transformation: no token is added,
// removed or reordered.
const FORMAT_BLOCK_TAGS = new Set([
  "address", "article", "aside", "blockquote", "button", "dd", "details",
  "div", "dl", "dt", "fieldset", "figcaption", "figure", "footer",
  "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "li", "main",
  "nav", "ol", "p", "section", "select", "summary", "table", "tbody",
  "td", "tfoot", "th", "thead", "tr", "ul", "video",
]);
const FORMAT_VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
  "meta", "source", "track", "wbr", "path", "circle", "rect", "use",
]);
const LIQUID_OPEN_RE =
  /\{%-?\s*(if|for|unless|case|form|capture|raw|schema|style|javascript|paginate|tablerow)\b/g;
const LIQUID_CLOSE_RE =
  /\{%-?\s*end(if|for|unless|case|form|capture|raw|schema|style|javascript|paginate|tablerow)\b/g;

export function formatLiquidCode(code: string): string {
  let src = code.replace(
    /\{%-?\s*schema\s*-?%\}([\s\S]*?)\{%-?\s*endschema\s*-?%\}/g,
    (_m, json: string) => {
      try {
        return `{% schema %}\n${JSON.stringify(JSON.parse(json), null, 2)}\n{% endschema %}`;
      } catch {
        return _m;
      }
    },
  );
  src = src
    .replace(/>\s*</g, ">\n<")
    .replace(/%\}\s*</g, "%}\n<")
    .replace(/>\s*\{%/g, ">\n{%")
    .replace(/\}\}\s*</g, "}}\n<")
    .replace(/>\s*\{\{/g, ">\n{{");
  const rawLines = src
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const out: string[] = [];
  let depth = 0;
  let jsonDepth = 0;
  let inSchema = false;
  for (const line of rawLines) {
    if (/\{%-?\s*schema\s*-?%\}/.test(line)) {
      out.push("  ".repeat(depth) + line);
      inSchema = true;
      jsonDepth = 0;
      continue;
    }
    if (inSchema) {
      if (/\{%-?\s*endschema\s*-?%\}/.test(line)) {
        inSchema = false;
        out.push("  ".repeat(depth) + line);
        continue;
      }
      const dedent = /^[}\]]/.test(line) ? 1 : 0;
      out.push(
        "  ".repeat(depth + Math.max(0, jsonDepth - dedent)) + line,
      );
      const opens = (line.match(/[{[]/g) ?? []).length;
      const closes = (line.match(/[}\]]/g) ?? []).length;
      jsonDepth = Math.max(0, jsonDepth + opens - closes);
      continue;
    }
    const startsClose =
      /^<\//.test(line) ||
      /^\{%-?\s*end(if|for|unless|case|form|capture|raw|schema|style|javascript|paginate|tablerow)\b/.test(
        line,
      );
    const startsMid = /^\{%-?\s*(else|elsif|when)\b/.test(line);
    if (startsClose || startsMid) depth = Math.max(0, depth - 1);
    out.push("  ".repeat(depth) + line);
    // Net block delta of the rest of the line.
    let delta = 0;
    const tagRe = /<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
    let tm: RegExpExecArray | null;
    let firstTag = true;
    while ((tm = tagRe.exec(line)) !== null) {
      const tag = (tm[2] ?? "").toLowerCase();
      if (!FORMAT_BLOCK_TAGS.has(tag) || FORMAT_VOID_TAGS.has(tag)) {
        firstTag = false;
        continue;
      }
      const isCloseTag = tm[1] === "/";
      const selfClose = /\/\s*$/.test(tm[3] ?? "");
      if (isCloseTag) {
        if (!(firstTag && startsClose)) delta -= 1;
      } else if (!selfClose) {
        delta += 1;
      }
      firstTag = false;
    }
    const liquidOpens = (line.match(LIQUID_OPEN_RE) ?? []).length;
    let liquidCloses = (line.match(LIQUID_CLOSE_RE) ?? []).length;
    if (startsClose && liquidCloses > 0) liquidCloses -= 1;
    delta += liquidOpens - liquidCloses;
    if (startsMid) delta += 1;
    depth = Math.max(0, depth + delta);
  }
  return out.join("\n");
}

// The exported page's body parts, in render order, each tagged
// with the module id that produced it ("buy_box" for the Gallery +
// Product Details pair). Shared by the plain preview document and
// the visual editor's iframe document, which wraps every part in a
// selectable unit. `headerAt` is where the page header (logo strip)
// is spliced in: right under the marquee part when the marquee
// renders first, otherwise at the very top.
function buildPreviewParts(
  form: CloneForm,
  modules: ModuleState[],
  opts: ExportOptions,
): { parts: string[]; partIds: string[]; headerAt: number } {
  const accent = normalizeHex(form.accentHex, UNKNOWN_ACCENT_HEX);
  const parts: string[] = [];
  // Parallel to `parts`: which module produced each part, so the page
  // header can be spliced in right under the marquee part.
  const partIds: string[] = [];
  // FAQ placement, mirroring the source page (see faqInnerHtml): when
  // the FAQ module sits in the buy-box cluster after Main Product,
  // its accordion is nested inside the buy column under the buy
  // button instead of becoming a separate part after the buy box.
  // The buy box is a
  // wrapping flex row, so on narrow screens the column (FAQ included)
  // stacks full-width under the gallery — the sample's mobile layout.
  const enabledIds = modules.filter((m) => m.enabled).map((m) => m.id);
  // The buy box is the Gallery + Product Details pair; the cluster
  // anchor for the nesting rules is the pair's LAST position.
  const pairIdxs = ["gallery", "product_details"]
    .map((id) => enabledIds.indexOf(id))
    .filter((i) => i >= 0);
  const mainOrderIdx =
    pairIdxs.length > 0 ? Math.max(...pairIdxs) : -1;
  // Same buy-box-cluster rule as the live preview: the FAQ nests
  // when only the other in-main constructs (sticky bar, cross-sell
  // card) sit between it and the buy box — strict adjacency never
  // fired on pages whose cluster carries those blocks.
  const faqOrderIdx = enabledIds.indexOf("faq");
  // Build 75 (WS2): the buy-box nesting path must honour
  // the same Tier B substitution as sectionHtml — a
  // preserved section linked to the module replaces the
  // modeled inner HTML at the nested slot too. Without
  // it, a preserved FAQ (Mirel's collapsible_content)
  // never mounted anywhere: the standalone part is
  // skipped when nested, and the nested slot rendered
  // only the modeled inner — the package build failed
  // conservation (package_build_failed, job 142).
  const nestedPreserved = (moduleId: string) =>
    preservedSectionsFor(form).find(
      (p) => p.moduleId === moduleId && p.zone !== "announcement_bar",
    );
  const faqLinked = nestedPreserved("faq");
  const faqNestedHtml =
    mainOrderIdx >= 0 &&
    faqOrderIdx > mainOrderIdx &&
    enabledIds
      .slice(mainOrderIdx + 1, faqOrderIdx)
      .every((id) => ["sticky_bar", "upsell"].includes(id))
      ? faqLinked
        ? preservedSectionHtml(faqLinked)
        : faqInnerHtml(form)
      : null;
  // Testimonials placement, same rule as the live preview: when the
  // module sits in the buy-box cluster (only sticky_bar / upsell /
  // faq between it and main), its carousel nests in the buy column
  // after the FAQ instead of becoming a separate section.
  const testimonialsIdx = enabledIds.indexOf("testimonials");
  const testimonialsNested =
    mainOrderIdx >= 0 &&
    testimonialsIdx > mainOrderIdx &&
    enabledIds
      .slice(mainOrderIdx + 1, testimonialsIdx)
      .every((id) => ["sticky_bar", "upsell", "faq"].includes(id));
  const testimonialsLinked = nestedPreserved("testimonials");
  const testimonialsNestedHtml = testimonialsNested
    ? testimonialsLinked
      ? preservedSectionHtml(testimonialsLinked)
      : testimonialsInnerHtml(form, accent)
    : null;
  // Cross-sell placement, same rule as the live preview: the card
  // nests in the buy column whenever it sits anywhere inside the
  // buy-box cluster — from right after the Gallery (even dragged
  // between Gallery and Product Details) through the cluster tail.
  const galleryIdx = enabledIds.indexOf("gallery");
  const upsellIdx = enabledIds.indexOf("upsell");
  const upsellNested =
    galleryIdx >= 0 &&
    upsellIdx > galleryIdx &&
    enabledIds
      .slice(galleryIdx + 1, upsellIdx)
      .every((id) => ["product_details", "sticky_bar"].includes(id));
  const upsellLinked = nestedPreserved("upsell");
  const upsellNestedHtml = upsellNested
    ? upsellLinked
      ? preservedSectionHtml(upsellLinked)
      : upsellInnerHtml(form, accent)
    : null;
  // Countdown placement is a MEASURED parameter (G6b, 2026-12-01):
  // when the detector placed the source timer inside the buy box
  // (form.countdownPlacement === "buy_box"), the clone nests it
  // in the buy column like the other in-cluster constructs —
  // the module's position in the detected order does not
  // override the measured placement (FeetyFirst: placement
  // buy_box, order after FAQ → the clone shipped the timer as
  // a late standalone section under the FAQ). The measurement
  // only exists when a cloned countdown model is present
  // (countdownRenderTier >= 1): a legacy form carries the
  // field's DEFAULT "buy_box" without any measurement, and
  // nesting on a default would move a timer the source keeps
  // standalone (Stepprs fixture form: tier 0, order after the
  // buy column — generation order tests pin that position).
  const countdownEnabled = enabledIds.includes("countdown");
  const countdownNestedHtml =
    countdownEnabled &&
    mainOrderIdx >= 0 &&
    (form.countdownRenderTier ?? 0) >= 1 &&
    (form.countdownPlacement ?? "") === "buy_box"
      ? sectionHtml("countdown", form, opts)
      : null;
  // Build 48 (B1): DOM-order interleave of the captured
  // flow. When the draft carries sectionDomOrder and at
  // least one flow entry has a domIndex, the generic_block
  // bucket dissolves: each preserved section / generic
  // capture becomes its own part at its true DOM position
  // (report 140: the bucket sat at the builder's slot and
  // dragged Improve Posture behind See Why Experts).
  // Drafts without the key map render byte-identically.
  const domOrderMap = form.sectionDomOrder;
  const flow = genericFlowEntries(form);
  const interleaveFlow =
    !!domOrderMap &&
    Object.keys(domOrderMap).length > 0 &&
    flow.entries.some((e) => e.domIndex !== undefined);
  for (const mod of modules) {
    if (!mod.enabled) continue;
    if (mod.id === "generic_block" && interleaveFlow) continue;
    if (mod.id === "gallery" || mod.id === "product_details") {
      // The buy box renders ONCE, at the position of whichever of
      // the pair comes first: Gallery left (~52%), Product Details
      // right (~48%); on narrow screens the column stacks under the
      // gallery. A code override replaces its own section's markup.
      const firstBuyId = enabledIds.find(
        (id) => id === "gallery" || id === "product_details",
      );
      if (mod.id !== firstBuyId) continue;
      const galleryHtml =
        form.codeOverrides?.["gallery"] ?? galleryCarouselHtml(form, opts);
      const slots = `${countdownNestedHtml ? `<div data-csp-unit="countdown" style="margin-top:22px">${countdownNestedHtml}</div>` : ""}${upsellNestedHtml ? `<div data-csp-unit="upsell" style="margin-top:22px">${upsellNestedHtml}</div>` : ""}${faqNestedHtml ? `<div data-csp-unit="faq" style="margin-top:22px">${faqNestedHtml}</div>` : ""}${testimonialsNestedHtml ? `<div data-csp-unit="testimonials" style="margin-top:22px">${testimonialsNestedHtml}</div>` : ""}`;
      const columnHtml =
        form.codeOverrides?.["product_details"] ??
        buyBoxColumnHtml(form, slots);
      parts.push(
        sectionWrap(
          form,
          "product_details",
          `${libraryValuesFor(form, "gallery")["sticky_gallery"] !== false ? `<style>@container csp-page (min-width:990px){[data-csp-unit="gallery"]{position:sticky;top:30px}}</style>` : ""}<style>@media (max-width: 480px){[data-csp-unit="gallery"],[data-csp-unit="product_details"]{flex:1 1 100%!important;min-width:0!important;width:100%!important}}[data-csp-unit="gallery"]{order:1}[data-csp-unit="product_details"]{order:2}</style><div style="display:flex;gap:${form.buyBoxSlide?.gapPx ?? 20}px;flex-wrap:wrap"><div data-csp-unit="gallery" style="flex:${form.buyBoxSlide ? `${form.buyBoxSlide.mediaPct} 1 0%` : "1.08"};min-width:260px;align-self:flex-start">${galleryHtml}</div><div data-csp-unit="product_details" style="flex:${form.buyBoxSlide ? `${100 - form.buyBoxSlide.mediaPct} 1 0%` : "1"};min-width:260px">${columnHtml}</div></div>`,
          form.buyBoxSlide
            ? { containerMaxPx: form.buyBoxSlide.contentW }
            : undefined,
        ),
      );
      partIds.push("buy_box");
      continue;
    }
    if (mod.id === "countdown") {
      // Nested into the buy column when its measured placement
      // is the buy box (see countdownNestedHtml above).
      if (countdownNestedHtml !== null) continue;
      const html = sectionHtml(mod.id, form, opts);
      if (html !== null) {
        parts.push(html);
        partIds.push(mod.id);
      }
      continue;
    }
    // Cross-sell card already nested inside the buy column above.
    if (mod.id === "upsell" && upsellNestedHtml !== null) continue;
    // FAQ already nested inside the buy column above — no separate
    // section part for it.
    if (mod.id === "faq" && faqNestedHtml !== null) continue;
    // Testimonials already nested inside the buy column above.
    if (mod.id === "testimonials" && testimonialsNestedHtml !== null)
      continue;
    const html = sectionHtml(mod.id, form, opts);
    if (html !== null) {
      parts.push(html);
      partIds.push(mod.id);
    }
  }
  if (interleaveFlow) {
    const dom = domOrderMap!;
    const pairKey = Math.min(
      dom["gallery"] ?? Number.MAX_SAFE_INTEGER,
      dom["product_details"] ?? Number.MAX_SAFE_INTEGER,
    );
    const keyOfPart = (pid: string): number =>
      pid === "buy_box"
        ? pairKey
        : (dom[pid] ?? Number.MAX_SAFE_INTEGER);
    const keyed = flow.entries
      .filter((e) => e.domIndex !== undefined)
      .sort((a, b) => a.domIndex! - b.domIndex! || a.order - b.order);
    const unkeyed = flow.entries.filter((e) => e.domIndex === undefined);
    // A parallel key array: a flow part's own key is its
    // domIndex, NOT the generic_block module key — keying
    // inserted parts by module id made every later entry
    // insert before all earlier ones (the stack came out
    // reversed on the first fixture run).
    const partKeys = partIds.map((pid) => keyOfPart(pid));
    let firstFlowAt = -1;
    for (const e of keyed) {
      let at = parts.length;
      for (let i = 0; i < parts.length; i++) {
        // Build 75 (WS4, ruling J.3): an UNKEYED part
        // (no domIndex — key MAX) is not an insertion
        // barrier: it keeps its assembly position, but a
        // keyed flow section passes it to reach its true
        // domIndex slot. An app-injected marquee
        // (unkeyed, assembled before the buy box) made
        // every preserved section (domIndex 11+) insert
        // BEFORE the buy box — the buy box rendered
        // mid-page though its domIndex is 0.
        if (
          partIds[i] === "footer" ||
          (partKeys[i] !== Number.MAX_SAFE_INTEGER &&
            partKeys[i]! > e.domIndex!)
        ) {
          at = i;
          break;
        }
      }
      parts.splice(at, 0, e.html);
      partIds.splice(at, 0, "generic_block");
      partKeys.splice(at, 0, e.domIndex!);
      if (firstFlowAt < 0) firstFlowAt = at;
    }
    if (unkeyed.length === 0 && flow.absorbedComment && keyed.length > 0) {
      // The absorbed-media accounting comment rides the
      // last flow part when no unkeyed tail exists.
      let lastAt = -1;
      for (let i = parts.length - 1; i >= 0; i--) {
        if (partIds[i] === "generic_block") {
          lastAt = i;
          break;
        }
      }
      if (lastAt >= 0) parts[lastAt] = parts[lastAt]! + flow.absorbedComment;
    }
    // Entries with no measured position keep the legacy
    // bucket's home: together, just before the footer.
    const tailHtml =
      unkeyed
        .sort((a, b) => a.order - b.order)
        .map((e) => e.html)
        .join("") + flow.absorbedComment;
    if (tailHtml) {
      const fi = partIds.indexOf("footer");
      const at = fi >= 0 ? fi : parts.length;
      parts.splice(at, 0, tailHtml);
      partIds.splice(at, 0, "generic_block");
      if (firstFlowAt < 0) firstFlowAt = at;
    }
    if (flow.prefixCss && firstFlowAt >= 0) {
      parts[firstFlowAt] = flow.prefixCss + parts[firstFlowAt]!;
    }
  }
  // Repeated marquee strips at their anchored positions (every
  // ticker instance the analyzer found on the source page, modelled
  // where it sits — no fixed count). Anchors pointing at the buy
  // box or at a nested module resolve to the buy-box part.
  if (modules.some((m) => m.id === "trust_marquee" && m.enabled)) {
    const repeats = marqueeRepeats(form);
    if (repeats.length > 0) {
      const inserts: { at: number; html: string; n: number }[] = [];
      const resolveIdx = (anchorId: string) => {
        const direct = partIds.indexOf(anchorId);
        if (direct >= 0) return direct;
        return partIds.indexOf("buy_box");
      };
      repeats.forEach((r, n) => {
        if (r.after) {
          const idx = resolveIdx(r.after);
          if (idx >= 0) inserts.push({ at: idx + 1, html: r.html, n });
        } else if (r.before) {
          const idx = resolveIdx(r.before);
          if (idx >= 0) inserts.push({ at: idx, html: r.html, n });
        }
      });
      // Same ordering rule as the template splice: descending
      // position, ties in reverse source order.
      inserts
        .sort((a, b) => b.at - a.at || b.n - a.n)
        .forEach(({ at, html }) => {
          parts.splice(at, 0, html);
          partIds.splice(at, 0, "trust_marquee");
        });
    }
  }
  // Page header (logo strip) at the very top of the exported page:
  // directly under the announcement marquee part only when that
  // module rendered FIRST (the sample page's arrangement); otherwise
  // the header goes first so the logo is always at the top. The logo
  // no longer sits inside the buy box.
  const headerAt =
    parts.length > 0 ? (partIds.indexOf("trust_marquee") === 0 ? 1 : 0) : 0;
  // Build 74 (WS3, ruling F3): the sticky bar mounts IN FLOW
  // after the footer — its part moves to the very end of
  // the page regardless of module order, so at max scroll
  // it settles below the footer and can never cover it.
  {
    const at = partIds.indexOf("sticky_bar");
    if (at >= 0 && at < parts.length - 1) {
      const [barPart] = parts.splice(at, 1);
      const [barId] = partIds.splice(at, 1);
      if (barPart !== undefined && barId !== undefined) {
        parts.push(barPart);
        partIds.push(barId);
      }
    }
  }
  // Build 74 (WS5, ruling F9): every top-level part is
  // emitted through renderSectionRoot — the part's root
  // carries its source-section identity (the analysis'
  // sectionSourceIds mapping, the module id as the honest
  // fallback identity for synthesized constructs), and the
  // sticky bar is stamped as an overlay construct.
  for (let i = 0; i < parts.length; i++) {
    const pid = partIds[i] ?? "";
    const sid = form.sectionSourceIds?.[pid] ?? pid;
    parts[i] = stampInheritedModuleRoots(
      renderSectionRoot(parts[i]!, sid, {
        overlay: pid === "sticky_bar",
      }),
      sid,
    );
  }
  return { parts, partIds, headerAt };
}

/** Page-level media loading policy (2026-11-29, per the CWV
 *  guide): the first image in document order is the LCP
 *  candidate — eager + fetchpriority="high"; every later image
 *  without an explicit loading attribute lazy-loads; non-autoplay
 *  videos carry preload="none" so only their poster ships until
 *  the user presses play. The verification probe force-eageres
 *  lazy images before judging them, so measurement is unaffected. */
// --- Media policy v2 render facts (2026-11-29) ----------------
// The mirror records each stored file's pixel size, dominant
// colour and responsive variants in the draft's provenance; the
// render layer resolves them back by media identity (the same
// identity machinery the de-duplication uses), so hand-made or
// pre-v2 drafts simply miss and render as before.
export interface MediaFacts {
  width: number;
  height: number;
  dominantColor: string;
  variants: { width: number; url: string; bytes: number }[];
}

export function mediaFactsFor(
  form: CloneForm,
  url: string,
): MediaFacts | undefined {
  const prov = form.mediaProvenance ?? [];
  if (prov.length === 0 || !url) return undefined;
  for (const p of prov) {
    if (!p.ok) continue;
    if (p.mirroredUrl === url || p.sourceUrl === url) {
      return {
        width: p.width ?? 0,
        height: p.height ?? 0,
        dominantColor: p.dominantColor ?? "",
        variants: p.variants ?? [],
      };
    }
  }
  const ids = new Set(mediaIdentitiesOf(url));
  for (const p of prov) {
    if (!p.ok) continue;
    for (const c of [p.mirroredUrl, p.sourceUrl]) {
      if (!c) continue;
      for (const id of mediaIdentitiesOf(c)) {
        if (ids.has(id)) {
          return {
            width: p.width ?? 0,
            height: p.height ?? 0,
            dominantColor: p.dominantColor ?? "",
            variants: p.variants ?? [],
          };
        }
      }
    }
  }
  return undefined;
}

export function srcsetFor(facts: MediaFacts, baseUrl: string): string {
  const byWidth = new Map<number, string>();
  for (const v of facts.variants) {
    if (v.width > 0 && v.url) byWidth.set(v.width, v.url);
  }
  if (facts.width > 0) byWidth.set(facts.width, baseUrl);
  return [...byWidth.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([w, u]) => `${u} ${w}w`)
    .join(", ");
}

const GALLERY_SIZES = "(max-width: 749px) 100vw, 50vw";

function mediaAttrsFor(
  form: CloneForm,
  url: string,
  sizes: string,
): string {
  const f = mediaFactsFor(form, url);
  if (!f) return "";
  const ss = srcsetFor(f, url);
  // NO width/height attributes here (layout round, 2026-11-29):
  // every caller sizes its img with a CSS aspect-ratio, and a
  // height attribute is a presentational hint that survives as
  // the USED height when the CSS sets only the width — it
  // defeats the aspect-ratio, the box becomes width × natural
  // height, and object-fit:cover shows only a centre slice of
  // the image (bản 87's eBook cover / Kids card / use-case
  // cards on the standalone page, while the attribute-free
  // canvas rendered correctly). The CSS ratio already reserves
  // the layout space, so the attributes bought nothing.
  return ss ? ` srcset="${esc(ss)}" sizes="${sizes}"` : "";
}

/** Preload for exactly ONE LCP image (the first gallery slide),
 *  with its responsive set when variants were stored. */
export function lcpPreloadLink(form: CloneForm): string {
  const first = galleryImages(form)[0];
  if (!first) return "";
  const f = mediaFactsFor(form, first.url);
  if (f && f.variants.length > 0) {
    return `\n<link rel="preload" as="image" imagesrcset="${esc(srcsetFor(f, first.url))}" imagesizes="${GALLERY_SIZES}">`;
  }
  return `\n<link rel="preload" as="image" href="${esc(first.url)}">`;
}

export function applyMediaLoadingPolicy(html: string, form?: CloneForm): string {
  let firstImgSeen = false;
  let out = html.replace(/<img\b[^>]*>/gi, (tag) => {
    let t = tag;
    if (!firstImgSeen) {
      firstImgSeen = true;
      if (!/\bloading\s*=/i.test(t)) t = t.replace(/<img\b/i, '<img loading="eager"');
      if (!/\bfetchpriority\s*=/i.test(t)) t = t.replace(/<img\b/i, '<img fetchpriority="high"');
    } else if (!/\bloading\s*=/i.test(t)) {
      t = t.replace(/<img\b/i, '<img loading="lazy"');
    }
    // Media policy v2 enrichment: real pixel dimensions for
    // CSS-unsized imgs (no layout shift), async decoding under
    // the fold, and the dominant colour as the loading frame's
    // background.
    if (form) {
      const src = /\bsrc="([^"]+)"/i.exec(t)?.[1];
      const facts = src ? mediaFactsFor(form, src) : undefined;
      if (facts) {
        // Dimension attributes only for imgs the CSS leaves
        // unsized. When the inline style declares width, height
        // or aspect-ratio, the height attribute would survive
        // as the used height and defeat the CSS sizing — the
        // sliced-media defect of the 2026-11-29 layout round
        // (see mediaAttrsFor). Those boxes are already reserved
        // by their CSS, so skipping costs no layout shift.
        const styleAttr = /\bstyle="([^"]*)"/i.exec(t)?.[1] ?? "";
        const cssSized = /\b(?:width|height|aspect-ratio)\s*:/i.test(styleAttr);
        if (
          !cssSized &&
          facts.width > 0 &&
          facts.height > 0 &&
          !/\bwidth\s*=/i.test(t)
        ) {
          t = t.replace(/<img\b/i, `<img width="${facts.width}" height="${facts.height}"`);
        }
        if (
          facts.dominantColor &&
          !/background/i.test(t)
        ) {
          if (/\bstyle="[^"]*"/i.test(t)) {
            t = t.replace(/\bstyle="([^"]*)"/i, (_m, s: string) => `style="${s};background:${facts.dominantColor}"`);
          } else {
            t = t.replace(/<img\b/i, `<img style="background:${facts.dominantColor}"`);
          }
        }
      }
      if (/\bloading="lazy"/i.test(t) && !/\bdecoding\s*=/i.test(t)) {
        t = t.replace(/<img\b/i, '<img decoding="async"');
      }
    }
    return t;
  });
  out = out.replace(/<video\b[^>]*>/gi, (tag) => {
    // Build 60 (B60-2): a playback-contract video keeps
    // its measured preload (ambient "auto" / click-to-play
    // "metadata") — the lazy policy must not rewrite it
    // back to "none" (that rewrite is what left the
    // Steppillow clone's ambient video unloaded at rest).
    if (/data-csp-playback/i.test(tag)) return tag;
    if (/\bautoplay\b/i.test(tag)) return tag;
    if (/preload\s*=\s*["']none["']/i.test(tag)) return tag;
    if (/preload\s*=/i.test(tag)) return tag.replace(/preload\s*=\s*["'][^"']*["']/i, 'preload="none"');
    return tag.replace(/<video\b/i, '<video preload="none"');
  });
  return out;
}

// ---------------------------------------------------------------------
// Fixed-layer hoisting (đợt 1, Gemini cross-check 2026-11-30):
// the size-chart modal and the gallery lightbox are
// position:fixed layers generated INSIDE their sections. A
// section wrapper is a container-type box, and containment
// makes it a containing block for fixed descendants in spec
// terms — the layer would pin to the section, not the
// viewport, in engines that implement that clause. The page
// assemblers therefore lift both layers out of their sections
// to the end of the document body. Their scripts look them up
// at document level, so the move is transparent to behaviour.
function extractBalancedDiv(html: string, marker: string): { block: string; rest: string } | null {
  const start = html.indexOf(marker);
  if (start < 0) return null;
  const tagRe = /<div\b|<\/div>/g;
  tagRe.lastIndex = start;
  let depth = 0;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html)) !== null) {
    if (m[0] === "</div>") {
      depth--;
      if (depth === 0) {
        const end = m.index + m[0].length;
        return { block: html.slice(start, end), rest: html.slice(0, start) + html.slice(end) };
      }
    } else {
      depth++;
    }
  }
  return null;
}

function hoistFixedLayers(html: string): string {
  let out = html;
  const layers: string[] = [];
  // The sticky ATC bar's whole section block hoists too (đợt 2):
  // in đợt 1 its own section wrapper carried no container-type,
  // but the page-level .csp-page container would otherwise
  // become the fixed bar's containing block.
  for (const marker of ['<div data-csp-module="sticky_bar"', "<div data-size-chart-modal", '<div class="cspg-lightbox" data-gallery-lightbox']) {
    const hit = extractBalancedDiv(out, marker);
    if (hit) {
      layers.push(hit.block);
      out = hit.rest;
    }
  }
  return layers.length > 0 ? `${out}\n${layers.join("\n")}` : out;
}

// The page body shared by EVERY surface (đợt 2, 2026-11-30):
// the standalone document, the local-preview package, and the
// editor's Shadow DOM host all render THIS string, so the
// surfaces cannot diverge. Parts are wrapped in the single
// named page container (.csp-page) that every @container
// csp-page rule answers to; position:fixed layers (sticky ATC
// bar, size-chart modal, gallery lightbox) are hoisted OUT of
// the wrapper to the body's end, where no container can become
// their containing block.
export const CSP_PAGE_OPEN = `<div class="csp-page" style="container-type:inline-size;container-name:csp-page;overflow-x:clip">`;
/** Build 65 (WS1): cspRestStateBoot — the SINGLE owner of
 *  cold-load rest-state projection. Construct scripts render
 *  their own defaults; source-framework markup can carry
 *  presence-based boolean attributes that settle on the
 *  LAST item of every group (the stamp-72 family). After
 *  layout settles (fonts + ResizeObserver), the boot applies
 *  the capture's recorded t0 indices ONCE across every
 *  channel: bundle tier (via the purchase controller when
 *  present, else class projection), radio groups, selects
 *  (including tier-card embedded selects), the gallery dot,
 *  and carousel nav state (a post-layout resize re-measure).
 *  It also hard-sets carousel chevron contrast (#111 on
 *  #fff). window.__cspResetRestState re-applies the same
 *  projection — the Stage-3 verifier calls it after its
 *  interaction sweeps so later phases measure rest, not
 *  sweep residue. Unrecorded (null) channels are untouched. */
export function cspRestStateBootScript(
  rest: NonNullable<CloneForm["restState"]>,
): string {
  const json = JSON.stringify(rest).replace(/</g, "\\u003c");
  return `<script>(function(){var REST=${json};function scope(){var s=document.querySelector("[data-csp-rest]");if(s)return s;var f=document.querySelector('form[action*="/cart/add"]');if(f)return f.closest("[data-preserved-section],[data-csp-module],section,div")||f;return document.body;}function apply(){var root=scope();if(!root)return;try{if(typeof REST.initialTierIndex==="number"&&window.__cspPurchase&&window.__cspPurchase.selectTier){window.__cspPurchase.selectTier(REST.initialTierIndex);}else if(typeof REST.initialTierIndex==="number"){var tiers=root.querySelectorAll("[data-bundle-tier]");tiers.forEach(function(t,i){var on=i===REST.initialTierIndex;t.classList.toggle("is-selected",on);t.setAttribute("aria-pressed",on?"true":"false");});var br=root.querySelector(".csp-bundle-scope")||root;br.setAttribute("data-csp-selected-tier",String(REST.initialTierIndex));}}catch(e){}var ctrls=[];var seen={};root.querySelectorAll('input[type="radio"]').forEach(function(r){var n=r.getAttribute("name")||"";if(seen[n])return;seen[n]=1;ctrls.push({at:r,apply:function(idx){var g=root.querySelectorAll('input[type="radio"][name="'+CSS.escape(n)+'"]');if(idx!=null&&g[idx]){g[idx].checked=true;g[idx].dispatchEvent(new Event("change",{bubbles:true}));}}});});root.querySelectorAll("select").forEach(function(sl){if(sl.hasAttribute("data-bundle-variant-select"))return;ctrls.push({at:sl,apply:function(idx){if(idx!=null&&sl.options[idx]){sl.selectedIndex=idx;sl.dispatchEvent(new Event("change",{bubbles:true}));}}});});ctrls.sort(function(a,b){var pos=a.at.compareDocumentPosition(b.at);return pos&4?1:pos&2?-1:0;});var rec=REST.initialOptionIndices||[];ctrls.forEach(function(c,i){if(i<rec.length)c.apply(rec[i]);});try{var selTier=typeof REST.initialTierIndex==="number"?root.querySelectorAll("[data-bundle-tier]")[REST.initialTierIndex]:null;var scope2=selTier||root;scope2.querySelectorAll("select[data-bundle-variant-select]").forEach(function(sl){var marked=-1;for(var oi=0;oi<sl.options.length;oi++){if(sl.options[oi].hasAttribute("selected"))marked=oi;}if(marked>=0)sl.selectedIndex=marked;});}catch(e){}try{if(typeof REST.initialGallerySlideIndex==="number"&&REST.initialGallerySlideIndex>0){var dots=document.querySelectorAll("[data-gallery-dot],[data-csp-gallery-dot]");var target=null;dots.forEach(function(d){var v=d.getAttribute("data-gallery-dot")||d.getAttribute("data-csp-gallery-dot");if(v!==null&&Number(v)===REST.initialGallerySlideIndex)target=d;});if(target)target.click();else if(dots[REST.initialGallerySlideIndex])dots[REST.initialGallerySlideIndex].click();}}catch(e){}try{window.dispatchEvent(new Event("resize"));}catch(e){}}window.__cspResetRestState=apply;var done=false;function run(){if(done)return;done=true;apply();}if(document.fonts&&document.fonts.ready){document.fonts.ready.then(function(){setTimeout(run,60);});}if("ResizeObserver"in window){var ro=new ResizeObserver(function(){setTimeout(run,80);ro.disconnect();});ro.observe(document.body);}setTimeout(run,900);})();</script><style>.splide__arrow{color:#111!important;background:rgba(255,255,255,.92)!important}.splide__arrow svg{fill:#111!important}</style>`;
}

export function buildPreviewBodyHtml(
  form: CloneForm,
  modules: ModuleState[],
  opts: ExportOptions,
): string {
  const { parts, headerAt } = buildPreviewParts(form, modules, opts);
  if (parts.length > 0) parts.splice(headerAt, 0, headerHtml(form));
  // WS3-V4 (Handoff 4A): the preserved announcement bar sits
  // above everything — it IS the page's top strip in the source.
  const bar = announcementBarHtml(form);
  const body = hoistFixedLayers(
    applyMediaLoadingPolicy(
      sweepCspTokens(`${CSP_PAGE_OPEN}${bar}${parts.join("\n")}</div>`),
      form,
    ),
  );
  // Build 65 (WS1): the rest-state boot rides at the very
  // end of the body, after every construct script.
  return form.restState ? body + cspRestStateBootScript(form.restState) : body;
}

// The in-app host's input (ShadowPreviewHost — light-DOM
// mount since đợt 2 vòng 2; the name predates the mount
// change): the same body HTML the standalone document
// carries, plus the module order so the host can diff per
// module instead of rebuilding the world.
export function buildShadowPreview(
  form: CloneForm,
  modules: ModuleState[],
  opts: ExportOptions,
): { html: string; partIds: string[] } {
  const shadowOpts: ExportOptions = { ...opts, shadowSurface: true };
  const { partIds } = buildPreviewParts(form, modules, shadowOpts);
  return { html: buildPreviewBodyHtml(form, modules, shadowOpts), partIds };
}

export function buildPreviewHtml(
  form: CloneForm,
  modules: ModuleState[],
  opts: ExportOptions,
): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="csp-build-id" content="${BUILD_ID}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(form.brand)} — ${esc(form.productName)}</title>${lcpPreloadLink(form)}${form.customCss?.trim() ? `\n<style>\n${form.customCss.trim()}\n</style>` : ""}
</head>
<body style="margin:0;background:#fff">
${buildPreviewBodyHtml(form, modules, opts)}
</body>
</html>`;
}

// ---------------------------------------------------------------------
// The visual editor's TRUE iframe preview document: the same parts
// as the exported page, each wrapped in a [data-editor-unit] shell
// the editor selects through a postMessage bridge (the iframe is an
// isolated document; module constructs respond to their section
// container's width via @container — see sectionWrap — so a
// 375px-wide preview gets the compact layout, not the editor's).
// Clicks/dblclicks/hovers inside the iframe report the unit id and
// its rect; the parent posts back highlight / scroll commands.
// Anchor navigation is suppressed inside the editor document so a
// click selects instead of navigating the preview away.
const EDITOR_BRIDGE_CSS = `
[data-editor-unit]{cursor:pointer}
[data-editor-unit]:hover{outline:1px dashed rgba(37,99,235,.75);outline-offset:-1px}
.csp-iframe-selected{outline:2px solid #2563eb!important;outline-offset:-2px}
`;

const EDITOR_BRIDGE_SCRIPT = `<script>(function(){
function unitOf(t){return t&&t.closest?t.closest('[data-editor-unit]'):null}
function rectOf(el){var r=el.getBoundingClientRect();return{top:r.top,left:r.left,width:r.width,height:r.height}}
function send(type,el,extra){var msg={source:'csp-preview',type:type};if(el){msg.id=el.getAttribute('data-editor-unit');msg.rect=rectOf(el)}if(extra){for(var k in extra)msg[k]=extra[k]}parent.postMessage(msg,'*')}
document.addEventListener('click',function(e){var a=e.target.closest?e.target.closest('a'):null;if(a){e.preventDefault()}var u=unitOf(e.target);if(u)send('select',u)},true);
document.addEventListener('dblclick',function(e){var u=unitOf(e.target);if(u)send('edit',u)},true);
var hov=null;
document.addEventListener('mousemove',function(e){var u=unitOf(e.target);if(u!==hov){hov=u;if(u)send('hover',u,{isImage:!!(e.target.closest&&e.target.closest('img'))})}},true);
var scrollT=0;
document.addEventListener('scroll',function(){var now=Date.now();if(now-scrollT<120)return;scrollT=now;parent.postMessage({source:'csp-preview',type:'scroll',y:window.scrollY},'*')},true);
// --- Pull-based Asset Registry -------------------------------------
// Media bytes NEVER travel inside this document's HTML string (the
// old data-URL embedding ballooned the srcDoc past 30MB on a real
// clone and froze the editor's main thread). Media elements carry
// only an asset path: <img data-asset="PATH">, a video frame's
// [data-click-video="PATH"] / [data-video="PATH"], a frame's
// [data-asset-poster="PATH"]. The registry below PULLS each asset
// from the parent editor (requestAsset) in three tiers: images at
// or near the viewport right away (IntersectionObserver,
// rootMargin 300px — above-the-fold images intersect immediately),
// images further down lazily as they approach, and videos ONLY
// when their Play button is clicked. The parent answers with the
// file's bytes as a transferred ArrayBuffer; the blob: URL is
// minted HERE, inside this document, so it belongs to this
// document's origin (even an opaque one) and blob partitioning /
// CORP / CSP on URL loads cannot apply. Every minted URL is
// revoked when this document dies.
var ASSETS={},ASSET_FAIL={},ASSET_SENT={},ASSET_WAIT={};
function requestAsset(p){if(!p||ASSETS[p]||ASSET_FAIL[p]||ASSET_SENT[p])return;ASSET_SENT[p]=1;parent.postMessage({source:'csp-preview',type:'requestAsset',path:p},'*')}
function whenAsset(p,cb){if(ASSETS[p]){cb(ASSETS[p]);return}if(ASSET_FAIL[p]){cb(null);return}(ASSET_WAIT[p]=ASSET_WAIT[p]||[]).push(cb);requestAsset(p)}
function applyAsset(p){var u=ASSETS[p];if(!u)return;
var imgs=document.querySelectorAll('img[data-asset]');for(var i=0;i<imgs.length;i++){if(imgs[i].getAttribute('data-asset')===p&&imgs[i].getAttribute('src')!==u)imgs[i].src=u}
var frs=document.querySelectorAll('[data-asset-poster]');for(var j=0;j<frs.length;j++){if(frs[j].getAttribute('data-asset-poster')===p){var el=frs[j];var pi=new Image();pi.onload=function(){if(pi.naturalWidth>0)el.style.aspectRatio=pi.naturalWidth+'/'+pi.naturalHeight};pi.src=u}}
var cvs=document.querySelectorAll('[data-click-video],[data-video]');for(var k=0;k<cvs.length;k++){if(cvs[k].getAttribute('data-click-video')===p)cvs[k].setAttribute('data-click-video',u);if(cvs[k].getAttribute('data-video')===p)cvs[k].setAttribute('data-video',u)}
}
var assetIo=('IntersectionObserver' in window)?new IntersectionObserver(function(es){for(var i=0;i<es.length;i++){if(es[i].isIntersecting){var t=es[i].target;assetIo.unobserve(t);requestAsset(t.getAttribute('data-asset'))}}},{rootMargin:'300px'}):null;
function watchAssets(){var list=document.querySelectorAll('img[data-asset]');for(var i=0;i<list.length;i++){var p=list[i].getAttribute('data-asset');if(ASSETS[p])applyAsset(p);else if(assetIo)assetIo.observe(list[i]);else requestAsset(p)}}
// Video tier: a Play click on a frame whose video bytes have not
// arrived yet is held (capture phase, so the page's own bubble
// click scripts stay quiet), the asset is pulled, the frame's
// data-click-video / data-video is rewritten to the blob: URL by
// applyAsset, and the click is re-dispatched so the page's player
// wiring runs with a playable URL. A path the parent cannot serve
// (assetError) is never intercepted again — the click falls
// through to the page script with the original URL, as before.
document.addEventListener('click',function(e){var b=e.target.closest?e.target.closest('[data-video-play],[data-ugc-play]'):null;if(!b)return;var f=b.closest('[data-click-video],[data-ugc-frame]');if(!f)return;var p=f.getAttribute('data-click-video')||f.getAttribute('data-video');if(!p||ASSETS[p]||ASSET_FAIL[p]||p.indexOf('blob:')===0||p.indexOf('data:')===0)return;e.preventDefault();e.stopPropagation();whenAsset(p,function(){b.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}))})},true);
window.addEventListener('message',function(e){var d=e.data||{};if(d.source!=='csp-editor')return;
if(d.type==='highlight'){var prev=document.querySelectorAll('.csp-iframe-selected');for(var i=0;i<prev.length;i++)prev[i].classList.remove('csp-iframe-selected');if(d.id){var el=document.querySelector('[data-editor-unit="'+d.id+'"]');if(el)el.classList.add('csp-iframe-selected')}}
if(d.type==='scrollTo'&&d.id){var t=document.querySelector('[data-editor-unit="'+d.id+'"]');if(t){var rr=t.getBoundingClientRect();if(rr.bottom<8||rr.top>window.innerHeight-8){t.scrollIntoView({block:'center'})}send('rect',t)}}
if(d.type==='rectOf'&&d.id){var r=document.querySelector('[data-editor-unit="'+d.id+'"]');if(r)send('rect',r)}
if(d.type==='restoreScroll'){window.scrollTo(0,d.y||0)}
if(d.type==='asset'&&d.path&&d.buffer){try{var bu=URL.createObjectURL(new Blob([d.buffer],{type:d.mime||'application/octet-stream'}));var old=ASSETS[d.path];ASSETS[d.path]=bu;if(old&&old!==bu)URL.revokeObjectURL(old);applyAsset(d.path);var ws=ASSET_WAIT[d.path]||[];ASSET_WAIT[d.path]=[];for(var i=0;i<ws.length;i++)ws[i](bu);mediaGateKick()}catch(err){ASSET_FAIL[d.path]=1;mediaGateKick()}}
if(d.type==='assetError'&&d.path){ASSET_FAIL[d.path]=1;var we=ASSET_WAIT[d.path]||[];ASSET_WAIT[d.path]=[];for(var j=0;j<we.length;j++)we[j](null);mediaGateKick()}
});
window.addEventListener('pagehide',function(){for(var k in ASSETS){try{URL.revokeObjectURL(ASSETS[k])}catch(err){}}});
window.addEventListener('load',function(){parent.postMessage({source:'csp-preview',type:'ready'},'*')});
for(var li=0;li<document.images.length;li++){if(document.images[li].loading==='lazy')document.images[li].loading='eager'}
watchAssets();
var mrTimer=0,mrTries=0;
function mediaReport(){var imgs=document.images,total=0,broken=0,pending=0;for(var i=0;i<imgs.length;i++){var im=imgs[i];var p=im.getAttribute('data-asset');if(p){total++;if(ASSET_FAIL[p]){broken++;continue}if(!ASSETS[p]){pending++;continue}if(!im.complete)pending++;else if(im.naturalWidth===0)broken++;continue}if(!im.getAttribute('src'))continue;total++;if(!im.complete)pending++;else if(im.naturalWidth===0)broken++}parent.postMessage({source:'csp-preview',type:'mediaReport',total:total,broken:broken,pending:pending},'*');return pending}
function mediaGate(){mrTries++;if(mediaReport()>0&&mrTries<25){mrTimer=setTimeout(mediaGate,700)}}
function mediaGateKick(){mrTries=0;clearTimeout(mrTimer);mrTimer=setTimeout(mediaGate,250)}
window.addEventListener('load',function(){mediaGateKick()});
document.addEventListener('load',mediaGateKick,true);
document.addEventListener('error',mediaGateKick,true);
})();</script>`;

export function buildEditorPreviewHtml(
  form: CloneForm,
  modules: ModuleState[],
  opts: ExportOptions,
  // The app document's own location (window.location.href),
  // passed by callers that embed this document standalone — the
  // media path rule for generated documents (the editor canvas
  // itself renders same-document per AGENTS.md "Canvas Preview &
  // Asset Path Rules", 2026-11-26, and never calls this): mirrored
  // media URLs are stored RELATIVE ("./blobs/…") and no relative
  // path may survive into a standalone iframe document. When a base
  // is given, the editor document therefore (a) carries a <base>
  // tag pointing at the app document's location, on the app's
  // current origin, and (b) has every relative blob URL rewritten
  // to its absolute form — new URL("./blobs/…", location).href,
  // the exact absolute URL the app document itself loads in the
  // form's live preview — so the iframe never resolves a media
  // path on its own, in any environment. Without a base (exports,
  // tests) the document is byte-identical to before. The bridge
  // script additionally reports every <img> that finished loading
  // with naturalWidth === 0 back to the editor (the verification
  // gate from the same rule), so a broken frame is visible in the
  // editor itself instead of only on the user's machine.
  mediaBaseUrl?: string,
  // The stored-media URLs an embedding caller serves through the
  // bridge's pull-based Asset Registry. Media bytes NEVER enter this
  // document's string: an earlier mechanism embedded them as
  // base64 data: URLs, which ballooned the srcDoc past 30MB on a
  // real clone (25MB of media ≈ 34MB of base64), rebuilt the
  // whole document on every edit and media batch, and froze the
  // editor's main thread so clicks were never processed. Instead,
  // each listed asset is virtualized: an <img src> becomes
  // <img data-asset="KEY"> (no loadable src at all) and a video
  // frame's poster attribute becomes data-asset-poster="KEY",
  // where KEY is the asset's absolute URL (the same absolutized
  // form the base rewrite below produces; the stored form when no
  // base is given). The bridge requests each KEY from the parent
  // editor — images near the viewport immediately, the rest
  // lazily, videos only on a Play click — and the parent answers
  // with the bytes as a transferred ArrayBuffer, from which the
  // bridge mints a blob: URL inside this document and assigns it.
  // Video URLs in data-click-video / data-video attributes stay
  // as plain KEYs: nothing loads them at rest, and the bridge
  // rewrites the attribute to the blob: URL once the bytes land.
  // Assets NOT listed keep the base + absolutized rewrite.
  mediaAssets?: readonly string[],
): string {
  const { parts, partIds, headerAt } = buildPreviewParts(form, modules, opts);
  const wrapped = parts.map((part, i) => {
    const id = partIds[i] ?? "";
    if (id === "buy_box") {
      // The pair's two columns are separate selectable units (the
      // gallery on the left, the details column on the right); the
      // wrapper itself resolves to Product Details in the editor.
      const tagged = part
        .split('<div style="flex:1.08;min-width:260px">')
        .join('<div data-editor-unit="gallery" style="flex:1.08;min-width:260px">')
        .split('<div style="flex:1;min-width:260px">')
        .join('<div data-editor-unit="product_details" style="flex:1;min-width:260px">');
      return `<div data-editor-unit="buy_box">${tagged}</div>`;
    }
    return `<div data-editor-unit="${esc(id)}">${part}</div>`;
  });
  if (parts.length > 0) wrapped.splice(headerAt, 0, headerHtml(form));
  let doc = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="csp-build-id" content="${BUILD_ID}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(form.brand)} — ${esc(form.productName)}</title>${lcpPreloadLink(form)}${form.customCss?.trim() ? `\n<style>\n${form.customCss.trim()}\n</style>` : ""}
<style>${EDITOR_BRIDGE_CSS}</style>
</head>
<body style="margin:0;background:#fff">
${hoistFixedLayers(applyMediaLoadingPolicy(wrapped.join("\n"), form))}
${EDITOR_BRIDGE_SCRIPT}
</body>
</html>`;
  let blobsAbs: string | null = null;
  if (mediaBaseUrl) {
    // One shared media-resolution path with the form preview (see
    // the parameter note above): pin this srcDoc document's base to
    // the app document, and rewrite every relative mirrored-media
    // URL ("./blobs/…" in src/poster attributes, CSS url() and
    // inline styles alike) to the absolute URL the app document
    // itself resolves it to.
    try {
      blobsAbs = new URL("./blobs/", mediaBaseUrl).href;
    } catch {
      blobsAbs = null;
    }
    if (blobsAbs) {
      doc = doc.split("./blobs/").join(blobsAbs);
      doc = doc
        .split('"blobs/')
        .join(`"${blobsAbs}`)
        .split("'blobs/")
        .join(`'${blobsAbs}`)
        .split("(blobs/")
        .join(`(${blobsAbs}`);
    }
    doc = doc.replace(
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      `<base href="${esc(mediaBaseUrl)}">\n<meta name="viewport" content="width=device-width, initial-scale=1">`,
    );
  }
  if (mediaAssets && mediaAssets.length > 0) {
    // Virtualize the registry-served assets (see the parameter
    // note): the registry key is the asset's absolute URL — the
    // exact string the absolutization above produced in the
    // document — or the stored URL itself when no base was given.
    // Longest key first, so a key that is a prefix of another can
    // never rewrite the longer one's head.
    const keys = mediaAssets
      .map((stored) =>
        blobsAbs
          ? blobsAbs + stored.replace(/^\.?\/?blobs\//, "")
          : stored,
      )
      .filter((k) => k.length > 0)
      .sort((a, b) => b.length - a.length);
    for (const key of keys) {
      doc = doc
        .split(`src="${key}"`)
        .join(`data-asset="${key}"`)
        .split(`data-adapt-poster="${key}"`)
        .join(`data-asset-poster="${key}"`);
    }
  }
  return doc;
}

// Standalone offline package: one self-contained HTML file the user can
// keep on their own computer. It carries the product summary, the DSers
// supplier link, the attach-to-Shopify steps, the full template JSON (with
// a copy button), and the rendered page preview — no server needed to open
// it. It honestly states that link analysis itself needs the online app.
export function buildOfflineHtml(
  form: CloneForm,
  modules: ModuleState[],
  opts: ExportOptions,
): string {
  const built = buildTemplate(form, modules, opts);
  const previewDoc = buildPreviewHtml(form, modules, opts);
  const bodyMatch = previewDoc.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const previewBody = bodyMatch?.[1] ?? "";
  const supplier = form.supplierUrl.trim();
  const offImgs = includedImages(form);
  const offVids = includedVideos(form);
  const mediaBlock =
    offImgs.length > 0 || offVids.length > 0
      ? `<div class="card">
    <h2 style="margin-top:0">Ảnh & video lấy từ trang mẫu</h2>
    ${offImgs.length > 0 ? `<div style="display:flex;gap:8px;flex-wrap:wrap">${offImgs.map((im) => `<a href="${esc(im.url)}"><img src="${esc(im.url)}" alt="${esc(im.alt || form.productName)}" style="width:110px;height:110px;object-fit:cover;border-radius:8px;display:block"></a>`).join("")}</div>` : ""}
    ${offVids.length > 0 ? `<p style="margin-bottom:0"><strong>Video:</strong> ${offVids.map((v) => `<a href="${esc(v.url)}">${esc(v.url)}</a>`).join(" · ")}</p>` : ""}
    <p style="color:#555">Ảnh/video thuộc về trang mẫu — khi import sản phẩm (qua DSers hoặc tạo qua Shopify), nạp media theo các link này; khi bán thật hãy thay bằng ảnh/video của chính bạn.</p>
  </div>`
      : "";
  const supplierBlock = supplier
    ? `<p><strong>Link AliExpress (nguồn hàng DSers):</strong><br><a href="${esc(supplier)}">${esc(supplier)}</a></p>
       <p>Import sản phẩm này qua DSers vào Shopify trước (DSers → dán link → Import list → Push to Shopify), rồi gán template bên dưới lên đúng sản phẩm DSers vừa tạo.</p>`
    : `<p><strong>Link AliExpress (nguồn hàng DSers):</strong> chưa điền. Điền link nguồn hàng trong Clone Studio Pro trước khi xuất để mỗi bản clone luôn truy được về đúng sản phẩm AliExpress của nó.</p>`;
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="csp-build-id" content="${BUILD_ID}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Bản offline — ${esc(form.brand)} ${esc(form.productName)}</title>
<style>
  body{font-family:system-ui,sans-serif;margin:0;background:#f6f6f4;color:#1c1c1e}
  .box{max-width:900px;margin:0 auto;padding:24px 16px}
  .card{background:#fff;border:1px solid #e3e3e3;border-radius:12px;padding:18px;margin-bottom:16px}
  pre{background:#111;color:#eee;padding:14px;border-radius:10px;overflow:auto;font-size:12px;max-height:420px}
  button{background:#e4571d;color:#fff;border:0;padding:10px 18px;border-radius:999px;font-weight:700;cursor:pointer}
  a{color:#c2410c;word-break:break-all}
</style>
</head>
<body>
<div class="box">
  <div class="card">
    <h1 style="margin:0 0 6px">${esc(form.brand)} — ${esc(form.productName)}</h1>
    <p style="margin:0;color:#555">Bản đóng gói offline của Clone Studio Pro — mở file này trên máy tính của bạn không cần mạng.</p>
    <p><strong>Giá:</strong> ${esc(money(form, form.price))}${form.compareAtPrice.trim() ? ` (giá gốc ${esc(money(form, form.compareAtPrice))})` : ""} · <strong>Tiền tệ:</strong> ${esc(form.currency)}</p>
    ${supplierBlock}
  </div>
  ${mediaBlock}
  <div class="card">
    <h2 style="margin-top:0">Cách gắn lên Shopify (không cần cài app)</h2>
    <ol>
      <li>Nếu bán qua DSers: import sản phẩm AliExpress ở trên vào Shopify bằng DSers trước.</li>
      <li>Shopify Admin → Online Store → Themes → nút ⋯ ở theme → Edit code.</li>
      <li>Thư mục Templates → Add a new template → tạo file <strong>${esc(built.fileName)}</strong> (loại product, JSON), xoá nội dung mặc định rồi dán toàn bộ template JSON ở mục dưới vào → Save.</li>
      <li>Products → mở sản phẩm → mục Theme template → chọn template vừa tạo → Save.</li>
    </ol>
    <p><strong>Lưu ý về kết nối mạng:</strong> file offline này chỉ chứa form đã điền và file xuất. Tính năng “dán link → app tự đọc trang” cần bản Clone Studio Pro trực tuyến, vì việc đọc trang mẫu chạy trên máy chủ của Muse — bản tải về máy không tự đọc được link mới.</p>
    <p><strong>Lưu ý về code:</strong> app không sao chép nguyên văn code theme / CSS / JS của trang mẫu (code đó thuộc bản quyền của cửa hàng và tác giả theme gốc). Slider Before/After và carousel ảnh trong file này là code mới do app tự sinh ra từ cấu trúc đã trích xuất (bố cục, hàng/cột, cỡ chữ, nội dung) — chạy độc lập, không phụ thuộc thư viện ngoài.</p>
  </div>
  <div class="card">
    <h2 style="margin-top:0">Template JSON (${esc(built.fileName)})</h2>
    <button type="button" onclick="navigator.clipboard.writeText(document.getElementById('tpl').textContent)">Copy template JSON</button>
    <pre id="tpl">${esc(built.json)}</pre>
  </div>
  <div class="card">
    <h2 style="margin-top:0">Xem trước trang</h2>
    ${previewBody}
  </div>
</div>
</body>
</html>`;
}

export function downloadFile(name: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
