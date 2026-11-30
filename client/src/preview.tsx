// Live preview: renders the enabled modules, in order, as a compact
// phone-width product page so the user sees the clone taking shape while
// they edit. The main gallery is a working Media Slider rendered from
// its {% schema %} values (presentation, icons, desktop/mobile
// pagination, aspect, fit, radius, padding — clone defaults are
// carousel + dots, the user's gallery standard) and the
// Before/After module is ONE composited comparison slider with the
// geometry measured on the sample page: near-square frame, Before/After
// pills above the frame, a thin black divider and a 48px circular
// ◀ ▶ handle the user drags (pointer/touch via a range input). The
// full-page mode (full=true) widens the layout and typography to the
// sample's desktop scale: difference slider left / text right, use
// cases as a 3-across carousel of portrait cards, expert as one narrow
// centered column. When the analysis extracted media from the source
// page and the user left it switched on, the gallery, carousels and
// slider show the real images; otherwise media slots render as labeled
// KHUNG ẢNH / KHUNG VIDEO frames.

import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode, type SyntheticEvent } from "react";
import type { CloneForm, ModuleState } from "./clone-shared";
import {
ambientVideoForPoster,
beforeAfterImages,
blockHidden,
buyBoxBenefits,
colorSwatchType,
countdownModelFromForm,
genericBlocksFor,
detailsBlockOrder,
focusPosition,
galleryImages,
headingHighlightFor,
headingRecordFor,
headingSegmentsFor,
headingTextFor,
imageIndexForColor,
includedVideos,
isVideoMediaUrl,
moduleStyleFor,
moduleLabelEnTree,
normalizeHex,
pageLabels,
playerForVideo,
recordTypographyCss,
sizeChartFor,
splitHeadingHighlight,
galleryValues,
libraryValuesFor,
textBlockCssFor,
trustItemsFor,
upsellTreeLabel,
useCaseImage,
videoEmbedUrl,
} from "./clone-shared";
import { money, type ExportOptions } from "./export";
import { SlotIcon } from "./icon-glyph";
import {
  BundleDiagnosticCard,
  BundleRenderer,
} from "./modules/bundle/BundleRenderer";
import {
  bundleDataFromForm,
  bundleDiagnosticModel,
  bundleTierOrigIndices,
  selectedTierIndex,
} from "./modules/bundle/schema";
import { purifyBundleHtml } from "./modules/bundle/purify";
import {
  CountdownDiagnosticCard,
  CountdownRenderer,
} from "./modules/countdown/CountdownRenderer";

// Empty image slot in the preview: a PLAIN soft-coloured rounded
// tile with no text inside (the label survives only as an aria-label
// for assistive tech). Which frame it is stays identifiable from the
// form side, where every picker keeps its caption label.
function Frame({ label, ratio = "4/3" }: { label: string; ratio?: string }) {
  return (
    <div
      data-plain-frame
      aria-label={label}
      className="rounded-lg bg-[#232d3d]"
      style={{ aspectRatio: ratio }}
    />
  );
}

// THE clone-wide media frame — one construct on every surface.
// The frame takes the module's full content width, and its aspect
// ADAPTS to the media's own format, exactly like the source pages'
// media wrappers (Dawn's media--adapt / --ratio-percent: the frame
// is built from the media's intrinsic size, so a square, portrait or
// landscape video shows IN FULL — nothing cropped, nothing inset).
// Until the intrinsic size is known (or for embed iframes, which
// stay 16:9) the fallback aspect holds the frame. Inside the frame
// the media element is stretched over the whole frame (absolute
// inset-0, w/h 100%) with object-fit: cover as the guarantee: the
// media always fills the frame edge-to-edge — no letterbox, no
// pillarbox, no inset gap — whatever the source format. The poster
// image (the video's own thumbnail, same aspect) seeds the ratio
// before the video metadata arrives.
// Start an ambient (decorative) video the way the source pages'
// own JS-driven constructs do (Stepprs: an <internal-video
// data-autoplay> element whose script starts playback). The
// `autoplay` ATTRIBUTE alone is not enough: autoplay policies
// (embedded app shells, low-engagement browsers, headless) silently
// ignore it and the frame freezes on its poster forever — the
// 2026-11-27 production defect, where the analyzer data and the
// poster→video binding were both right yet the rendered video sat
// paused at t=0 in the user's editor while harness markup checks
// passed. So: set the muted PROPERTY, call play() explicitly,
// retry when the frame scrolls into view, and if the browser still
// refuses, arm a one-time first-interaction unlock (any pointer or
// key press retries play — in the editor and on a storefront the
// visitor interacts constantly, so the loop starts at first touch).
function startAmbientVideo(el: HTMLVideoElement): void {
  el.muted = true;
  const flagged = el as HTMLVideoElement & {
    __cspUnlock?: boolean;
    __cspReloaded?: boolean;
  };
  function armUnlock() {
    if (flagged.__cspUnlock) return;
    flagged.__cspUnlock = true;
    document.addEventListener("pointerdown", attempt, { once: true });
    document.addEventListener("keydown", attempt, { once: true });
  }
  function attempt() {
    if (!el.paused) return;
    try {
      const p = el.play();
      if (p && typeof p.catch === "function") p.catch(() => armUnlock());
    } catch {
      armUnlock();
    }
  }
  attempt();
  // Self-healing retries (2026-11-28, draft-65 round): a single
  // play() at mount is not enough in the production shell — the
  // blob route can deliver a multi-MB mp4 slowly, and an early
  // play() rejected with AbortError (or a first load that errors)
  // used to leave the frame on its poster until a lucky
  // interaction. Retry as the media becomes ready, on a short
  // timer ladder while still paused, and reload the source ONCE
  // on error before falling back to the interaction unlock.
  const retry = () => {
    if (el.isConnected && el.paused) attempt();
  };
  el.addEventListener("loadeddata", retry);
  el.addEventListener("canplay", retry);
  for (const ms of [400, 1200, 2500]) {
    window.setTimeout(retry, ms);
  }
  el.addEventListener("error", () => {
    if (flagged.__cspReloaded) {
      armUnlock();
      return;
    }
    flagged.__cspReloaded = true;
    const src = el.currentSrc || el.getAttribute("src") || "";
    if (src) {
      el.src = src;
      el.load();
      attempt();
    }
  });
  if (typeof IntersectionObserver !== "undefined") {
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            attempt();
            io.disconnect();
          }
        }
      },
      { threshold: 0.25 },
    );
    io.observe(el);
  }
}

function AdaptiveMediaFrame({
  frameName,
  fallbackRatio,
  posterUrl,
  className = "",
  children,
}: {
  frameName: string;
  fallbackRatio: string;
  posterUrl?: string;
  className?: string;
  children: (adapt: {
    onVideo: (e: SyntheticEvent<HTMLVideoElement>) => void;
    onImage: (e: SyntheticEvent<HTMLImageElement>) => void;
  }) => ReactNode;
}) {
  const [ratio, setRatio] = useState<string | null>(null);
  useEffect(() => {
    if (!posterUrl) return;
    let live = true;
    const im = new Image();
    im.onload = () => {
      if (live && im.naturalWidth > 0 && im.naturalHeight > 0) {
        setRatio((r) => r ?? `${im.naturalWidth}/${im.naturalHeight}`);
      }
    };
    im.src = posterUrl;
    return () => {
      live = false;
    };
  }, [posterUrl]);
  const adapt = {
    onVideo: (e: SyntheticEvent<HTMLVideoElement>) => {
      const v = e.currentTarget;
      if (v.videoWidth > 0 && v.videoHeight > 0) {
        setRatio(`${v.videoWidth}/${v.videoHeight}`);
      }
    },
    onImage: (e: SyntheticEvent<HTMLImageElement>) => {
      const im = e.currentTarget;
      if (im.naturalWidth > 0 && im.naturalHeight > 0) {
        setRatio(`${im.naturalWidth}/${im.naturalHeight}`);
      }
    },
  };
  return (
    <div
      data-media-frame={frameName}
      data-adapt-frame
      className={`relative w-full overflow-hidden rounded-lg bg-black ${className}`}
      style={{ aspectRatio: ratio ?? fallbackRatio }}
    >
      {children(adapt)}
    </div>
  );
}

// A file-video player for the clone. The rest state is ALWAYS the
// poster with the orange play button — a player never autoplays
// (the decorative intro's ambient loop is a separate construct,
// rendered where the intro media is assigned).
// A click starts playback right inside the frame with the FULL
// native control bar at the bottom of the frame — play/pause, the
// elapsed/total time ("0:00 / 0:02"), the mute toggle, fullscreen
// and the progress bar. Playback uses the app's DEFAULT player
// configuration only: the analyzer sanitized every source player
// down to URL + poster (pipeline Step 2), so no source autoplay /
// muted / loop attribute exists in the data to apply here.
function SourceVideo({
  form,
  src,
  poster,
  frameName,
  accent,
}: {
  form: CloneForm;
  src: string;
  poster?: string;
  frameName: string;
  accent: string;
}) {
  const player = playerForVideo(form, src, poster);
  const [playing, setPlaying] = useState(false);
  const effPoster = poster?.trim() || player?.poster || undefined;
  return (
    <AdaptiveMediaFrame
      frameName={frameName}
      fallbackRatio="16/9"
      posterUrl={effPoster}
      className="mt-3"
    >
      {({ onVideo, onImage }) =>
        playing ? (
          <video
            src={src}
            poster={effPoster}
            data-video-player={frameName}
            controls
            autoPlay
            playsInline
            preload="auto"
            onLoadedMetadata={onVideo}
            className="absolute inset-0 block h-full w-full object-cover"
          />
        ) : (
          <>
            {effPoster && (
              <img
                src={effPoster}
                alt=""
                onLoad={onImage}
                className="absolute inset-0 block h-full w-full object-cover"
                loading="lazy"
              />
            )}
            <button
              type="button"
              data-video-play={frameName}
              aria-label="Play video"
              onClick={() => setPlaying(true)}
              className="absolute left-1/2 top-1/2 flex h-[60px] w-[60px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full shadow-lg transition hover:scale-105"
              style={{ background: accent }}
            >
              <svg
                viewBox="0 0 24 24"
                aria-hidden
                className="ml-1 h-7 w-7 fill-white"
              >
                <path d="M8 5v14l11-7z" />
              </svg>
            </button>
          </>
        )
      }
    </AdaptiveMediaFrame>
  );
}

function Stars({ n, accent }: { n: number; accent: string }) {  const full = Math.max(0, Math.min(5, Math.round(n)));
  return (
    <span style={{ color: accent }} aria-label={`${full}/5 stars`}>
      {"★".repeat(full)}
      <span className="text-[#3a4350]">{"★".repeat(5 - full)}</span>
    </span>
  );
}

// Working gallery carousel in the sample page's format: a SLIDING
// TRACK — the sample page's own extracted product images sit side by
// side in extraction order (first extracted image = first slide) and
// the track translates horizontally with a smooth 300ms ease whenever
// the slide changes, whether the change came from the round
// pagination DOTS overlaid at the bottom of the image frame, a colour
// swatch, or a hand
// drag/swipe. There are NO prev/next arrow buttons and no counter
// chip overlaid on the image (the sample page has neither), and NO
// thumbnail strip by default (thumbnails live only in form
// section 03, for media management) and NO instant image swap.
// While dragging, the track follows the pointer in real time; on
// release it snaps to the nearest slide (past a threshold of 48px or
// 18% of the frame width it advances one slide in the drag direction).
// The ends wrap around (go() is modulo), the standard looping
// behaviour of Shopify product galleries: the track animates back
// through the slides to the first/last one. The active dot is driven
// by the same settled index. The index is
// controlled by MainBlock so colour swatches can jump the gallery to
// the selected colour's photo.
// The buy-box Media Slider — rendered ENTIRELY from the block's
// {% schema %} values (blocks/_product-media-gallery.liquid via
// galleryValues, the single resolver): presentation (grid /
// carousel), nav icon style, desktop + mobile pagination styles,
// aspect ratio, media fit, corner radius and padding all come from
// the schema settings the Right Inspector edits — there is no
// hardcoded dots-only override anymore. Clone defaults keep the
// long-standing look (carousel + dots on both viewports, 12px
// radius) until the user changes a setting. Grid mode renders the
// schema's grid construct (columns / gap / full-width first
// image); carousel mode renders the sliding track with the chosen
// icon buttons and the pagination construct of the CURRENT
// viewport class (desktop style in full layout, mobile style in
// compact layout — the editor's Desktop/Mobile toggle switches
// exactly this). Drag/swipe with snap works in both modes'
// carousel; the ends wrap around.
const GALLERY_ICON_GLYPHS: Record<string, { prev: string; next: string }> = {
  arrow: { prev: "←", next: "→" },
  chevron: { prev: "‹", next: "›" },
  arrows_large: { prev: "←", next: "→" },
  chevron_large: { prev: "‹", next: "›" },
};

function GalleryCarousel({
  form,
  opts,
  index,
  onIndexChange,
  full,
}: {
  form: CloneForm;
  opts: ExportOptions;
  index: number;
  onIndexChange: (n: number) => void;
  full: boolean;
}) {
  // The buy-box gallery shows ONLY the product's own gallery images —
  // page graphics extracted from elsewhere on the source page never
  // leak into the product slider.
  const imgs = galleryImages(form);
  const accent = normalizeHex(form.accentHex, "#E4571D");
  const gv = galleryValues(form);
  const presentation = gv.media_presentation === "grid" ? "grid" : "carousel";
  const iconsStyle = String(gv.icons_style ?? "arrow");
  const glyphs = GALLERY_ICON_GLYPHS[iconsStyle] ??
    GALLERY_ICON_GLYPHS.arrow ?? { prev: "‹", next: "›" };
  const largeIcons = iconsStyle.endsWith("_large");
  const paginationStyle = String(
    (full ? gv.slideshow_controls_style : gv.slideshow_mobile_controls_style) ??
      "dots",
  );
  const fit = gv.media_fit === "contain" ? "contain" : "cover";
  const radius = typeof gv.media_radius === "number" ? gv.media_radius : 12;
  const aspectRaw = String(gv.aspect_ratio ?? "adapt");
  const aspect =
    aspectRaw === "1"
      ? "1/1"
      : aspectRaw === "adapt"
        ? "1/1"
        : aspectRaw.replace("/", " / ");
  const padTop = typeof gv["padding-block-start"] === "number" ? (gv["padding-block-start"] as number) : 0;
  const padBottom = typeof gv["padding-block-end"] === "number" ? (gv["padding-block-end"] as number) : 0;
  const padLeft = typeof gv["padding-inline-start"] === "number" ? (gv["padding-inline-start"] as number) : 0;
  const padRight = typeof gv["padding-inline-end"] === "number" ? (gv["padding-inline-end"] as number) : 0;
  const constrain = gv.constrain_to_viewport === true;
  // Drag/measure hooks live above every early return so the hook order
  // never changes when the image count changes between renders.
  const dragStartX = useRef<number | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [dragX, setDragX] = useState(0);
  if (imgs.length === 0) {
    return opts.showImageFrames ? (
      <Frame
        label="Main buy box: No image yet — analyze a source page link"
        ratio="1/1"
      />
    ) : null;
  }
  const first = imgs[0];
  const safe = ((index % imgs.length) + imgs.length) % imgs.length;
  const go = (n: number) =>
    onIndexChange(((n % imgs.length) + imgs.length) % imgs.length);
  const wrapStyle: CSSProperties = {
    paddingTop: padTop || undefined,
    paddingBottom: padBottom || undefined,
    paddingLeft: padLeft || undefined,
    paddingRight: padRight || undefined,
  };
  const thumbWidth =
    typeof gv.thumbnail_width === "number" ? (gv.thumbnail_width as number) : 64;
  const thumbRadius =
    typeof gv.thumbnail_radius === "number" ? (gv.thumbnail_radius as number) : 0;
  const thumbsStrip = (position: string) => (
    <div
      data-gallery-thumbs
      data-thumbnail-position={position}
      className={
        position === "left" || position === "right"
          ? "flex flex-col gap-1.5 overflow-y-auto"
          : "mt-2 flex gap-1.5 overflow-x-auto pb-1"
      }
    >
      {imgs.map((im, i) => (
        <button
          key={i}
          type="button"
          data-gallery-thumb={i}
          aria-label={`View slide ${i + 1}`}
          aria-pressed={i === safe}
          onClick={() => go(i)}
          className={`shrink-0 p-0 leading-none ring-2 transition ${
            i === safe
              ? "ring-[#e4571d]"
              : "opacity-70 ring-transparent hover:opacity-100"
          }`}
          style={{
            borderRadius: thumbRadius,
            width: thumbWidth,
            height: thumbWidth,
            minWidth: 0,
            minHeight: 0,
            overflow: "hidden",
          }}
        >
          <img
            src={im.url}
            alt=""
            className="block h-full w-full object-cover"
            style={{ borderRadius: thumbRadius }}
            loading="lazy"
          />
        </button>
      ))}
    </div>
  );

  // --- Grid presentation (the schema's Grid group) ----------------
  if (presentation === "grid") {
    const twoCols = gv.media_columns === "two";
    const gap = typeof gv.image_gap === "number" ? (gv.image_gap as number) : 0;
    return (
      <div
        data-gallery
        data-gallery-mode="grid"
        data-gallery-index={safe}
        data-replace-image="gallery:media"
        style={wrapStyle}
      >
        <div
          data-gallery-grid
          className="grid"
          style={{
            gridTemplateColumns: twoCols ? "1fr 1fr" : "1fr",
            gap,
          }}
        >
          {imgs.map((im, i) => (
            <img
              key={i}
              data-gallery-slide={i}
              data-gallery-main={i === safe || undefined}
              src={im.url}
              alt={im.alt || form.productName}
              className="block w-full select-none"
              style={{
                aspectRatio: aspect,
                objectFit: fit,
                borderRadius: radius,
                gridColumn:
                  twoCols && gv.large_first_image === true && i === 0
                    ? "span 2"
                    : undefined,
              }}
              draggable={false}
              loading="lazy"
            />
          ))}
        </div>
      </div>
    );
  }

  // --- Carousel presentation --------------------------------------
  if (imgs.length === 1 || !first) {
    return first ? (
      <div style={wrapStyle} data-gallery data-gallery-mode="carousel">
        <img
          src={first.url}
          alt={first.alt || form.productName}
          data-replace-image="gallery:media"
          className="block w-full"
          draggable={false}
          style={{ aspectRatio: aspect, objectFit: fit, borderRadius: radius }}
          loading="lazy"
        />
      </div>
    ) : null;
  }
  // Hand drag/swipe (pointer events cover mouse and touch): the whole
  // track follows the pointer; releasing past the threshold moves one
  // slide in the drag direction, otherwise the track snaps back.
  const endDrag = () => {
    if (dragStartX.current === null) return;
    const w = viewportRef.current?.clientWidth ?? 0;
    const threshold = Math.max(48, w * 0.18);
    if (dragX <= -threshold) go(safe + 1);
    else if (dragX >= threshold) go(safe - 1);
    dragStartX.current = null;
    setDragX(0);
  };
  const navBtn = (dir: "prev" | "next") => (
    <button
      key={dir}
      type="button"
      data-gallery-prev={dir === "prev" || undefined}
      data-gallery-next={dir === "next" || undefined}
      data-icon-style={iconsStyle}
      aria-label={dir === "prev" ? "Previous slide" : "Next slide"}
      onClick={() => go(dir === "prev" ? safe - 1 : safe + 1)}
      className={`absolute top-1/2 z-10 flex -translate-y-1/2 items-center justify-center rounded-full bg-white/90 shadow-[0_1px_4px_rgba(0,0,0,0.35)] ${
        dir === "prev" ? "left-2" : "right-2"
      }`}
      style={{
        width: largeIcons ? 44 : 34,
        height: largeIcons ? 44 : 34,
        minWidth: 0,
        minHeight: 0,
        padding: 0,
        fontSize: largeIcons ? 26 : 19,
        lineHeight: 1,
        color: "#1c1c1e",
      }}
    >
      {dir === "prev" ? glyphs.prev : glyphs.next}
    </button>
  );
  const thumbPos = String(gv.thumbnail_position ?? "bottom");
  return (
    <div
      data-gallery
      data-gallery-mode="carousel"
      data-gallery-index={safe}
      data-icon-style={iconsStyle}
      data-pagination-style={paginationStyle}
      data-pagination-mode={full ? "desktop" : "mobile"}
      data-replace-image="gallery:media"
      style={wrapStyle}
      className={
        paginationStyle === "thumbnails" &&
        (thumbPos === "left" || thumbPos === "right")
          ? "flex items-start gap-2"
          : undefined
      }
    >
      {paginationStyle === "thumbnails" && thumbPos === "left" &&
        thumbsStrip("left")}
      <div className="min-w-0 flex-1">
        <div
          ref={viewportRef}
          data-gallery-viewport
          className="relative cursor-grab overflow-hidden"
          style={{
            touchAction: "pan-y",
            borderRadius: radius,
            maxHeight: constrain ? "85vh" : undefined,
          }}
          onPointerDown={(e) => {
            // Drags starting on an interactive child are clicks, not swipes.
            if ((e.target as HTMLElement).closest("button")) return;
            e.preventDefault();
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              /* capture is best-effort */
            }
            dragStartX.current = e.clientX;
            setDragX(0);
          }}
          onPointerMove={(e) => {
            if (dragStartX.current !== null)
              setDragX(e.clientX - dragStartX.current);
          }}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <div
            data-gallery-track
            className="flex"
            style={{
              transform: `translateX(calc(${-safe * 100}% + ${dragX}px))`,
              transition:
                dragStartX.current === null ? "transform .3s ease" : "none",
            }}
          >
            {imgs.map((im, i) => (
              <div
                key={i}
                data-gallery-slide={i}
                className="w-full shrink-0 grow-0 basis-full"
              >
                <img
                  data-gallery-main={i === safe || undefined}
                  src={im.url}
                  alt={im.alt || form.productName}
                  className="block w-full select-none"
                  style={{ aspectRatio: aspect, objectFit: fit }}
                  draggable={false}
                  loading="lazy"
                />
              </div>
            ))}
          </div>
          {iconsStyle !== "none" && navBtn("prev")}
          {iconsStyle !== "none" && navBtn("next")}
          {paginationStyle === "dots" && (
            <div
              data-gallery-dots
              className="absolute inset-x-0 bottom-2.5 z-10 flex flex-wrap justify-center gap-1.5"
            >
              {imgs.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  data-gallery-dot={i}
                  aria-label={`Go to slide ${i + 1}`}
                  onClick={() => go(i)}
                  // Small fixed-size round dots, 10×10px, active =
                  // accent, inactive = light grey. The size is pinned
                  // INLINE: theme.css gives every button a 2rem
                  // min-height for tap targets, and any cascade slip
                  // would stretch these dots into tall bars.
                  className="h-2.5 min-h-0 w-2.5 shrink-0 rounded-full shadow-[0_1px_3px_rgba(0,0,0,0.45)]"
                  style={{
                    width: 10,
                    height: 10,
                    minWidth: 0,
                    minHeight: 0,
                    padding: 0,
                    background: i === safe ? accent : "rgba(255,255,255,0.88)",
                  }}
                />
              ))}
            </div>
          )}
          {paginationStyle === "counter" && (
            <div
              data-gallery-counter
              className="absolute bottom-2.5 left-1/2 z-10 -translate-x-1/2 rounded-full bg-black/55 px-2.5 py-1 text-[12px] font-semibold text-white"
            >
              {safe + 1} / {imgs.length}
            </div>
          )}
          {paginationStyle === "hint" && (
            <div
              data-gallery-hint
              className="absolute bottom-2.5 left-1/2 z-10 -translate-x-1/2 rounded-full bg-black/45 px-2.5 py-1 text-[11px] font-medium text-white"
            >
              Swipe
            </div>
          )}
        </div>
        {paginationStyle === "thumbnails" && thumbPos === "bottom" &&
          thumbsStrip("bottom")}
      </div>
      {paginationStyle === "thumbnails" && thumbPos === "right" &&
        thumbsStrip("right")}
    </div>
  );
}
// Before/After comparison slider, geometry measured on the sample page:
// near-square frame (~0.95:1), the Before/After labels are small orange
// pills ABOVE the frame (outside the image), the divider is a thin black
// line, and the handle is a ~48px circle with a dark border and ◀ ▶
// arrows. Dragging runs through a range input (0–100, default 50,
// keyboard accessible).
function BeforeAfterSlider({
  form,
  opts,
  accent,
}: {
  form: CloneForm;
  opts: ExportOptions;
  accent: string;
}) {
  const [pos, setPos] = useState(50);
  const pair = beforeAfterImages(form);
  const phLayer = (label: string, bg: string) =>
    opts.showImageFrames ? (
      <div
        data-plain-frame
        aria-label={label}
        className="h-full w-full"
        style={{ background: bg }}
      />
    ) : (
      <div className="h-full w-full" style={{ background: bg }} />
    );
  return (
    <div className="mx-auto w-full max-w-[560px]">
      <div data-ba-labels className="mb-2 flex items-center justify-between">
        <span
          className="rounded-full px-3 py-1 text-[13px] font-bold leading-none text-white"
          style={{ background: accent }}
        >
          Before
        </span>
        <span
          className="rounded-full px-3 py-1 text-[13px] font-bold leading-none text-white"
          style={{ background: accent }}
        >
          After
        </span>
      </div>
      <div
        data-ba-slider
        className="relative w-full select-none overflow-hidden rounded-xl bg-[#e9edf1]"
        style={{ aspectRatio: "19/20" }}
      >
        {/* After layer (bottom) */}
        <div className="absolute inset-0">
          {pair ? (
            <img
              data-ba-after-img
              src={pair.after.url}
              alt={pair.after.alt || `${form.productName} — After`}
              className="block h-full w-full object-cover"
              loading="lazy"
              draggable={false}
            />
          ) : (
            phLayer("Difference: After", "#31363f")
          )}
        </div>
        {/* Before layer (top, clipped to the handle position) */}
        <div
          data-ba-before
          className="absolute inset-0 z-10"
          style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
        >
          {pair ? (
            <img
              data-ba-before-img
              src={pair.before.url}
              alt={pair.before.alt || `${form.productName} — Before`}
              className="block h-full w-full object-cover"
              loading="lazy"
              draggable={false}
            />
          ) : (
            phLayer("Difference: Before", "#20242b")
          )}
        </div>
        <div
          data-ba-divider
          aria-hidden
          className="absolute bottom-0 top-0 z-20 w-[2px] bg-black"
          style={{ left: `${pos}%`, transform: "translateX(-50%)" }}
        />
        <div
          data-ba-handle
          aria-hidden
          className="absolute z-20 flex h-12 w-12 items-center justify-center rounded-full border-2 border-[#1c1c1e] bg-white text-[13px] tracking-[1px] text-[#1c1c1e] shadow-[0_2px_12px_rgba(0,0,0,0.35)]"
          style={{
            left: `${pos}%`,
            top: "50%",
            transform: "translate(-50%,-50%)",
          }}
        >
          ◀ ▶
        </div>
        <input
          data-ba-range
          type="range"
          min={0}
          max={100}
          step={1}
          value={pos}
          aria-label="Drag to compare Before and After"
          onChange={(e) => setPos(Number(e.target.value))}
          className="absolute inset-0 z-30 h-full w-full cursor-ew-resize opacity-0"
        />
      </div>
    </div>
  );
}

// Use-cases carousel, as measured on the sample page: portrait (~4:5)
// cards, 3 visible at once on wide screens (full-page preview), 1 in
// the compact side preview. Navigation is the clone-wide carousel
// standard (same as the top gallery): NO prev/next arrow buttons —
// the track follows a mouse drag / touch swipe and snaps on release,
// and the position dots are clickable.
function UseCasesCarousel({
  form,
  opts,
  full,
  inline,
  inEditor = false,
}: {
  form: CloneForm;
  opts: ExportOptions;
  full: boolean;
  inline?: InlineEditState | null;
  inEditor?: boolean;
}) {
  const accent = normalizeHex(form.accentHex, "#E4571D");
  // Original indices ride along so inline editing patches the right
  // form item even when earlier cases are filtered out.
  const labelled = form.useCases
    .map((u, orig) => ({ u, orig }))
    .filter(({ u }) => u.label.trim().length > 0);
  // A case whose photo cannot be resolved renders NO slide on the
  // storefront surfaces (plain preview / exports): an empty frame
  // in the carousel is a critical display defect, and the gate now
  // flags the missing photo on the draft. Only the editor canvas
  // keeps the labelled frame, so the user can assign a photo.
  const cases = inEditor
    ? labelled
    : labelled.filter(({ u }) => useCaseImage(form, u) !== undefined);
  const visible = full ? 3 : 1;
  const [idx, setIdx] = useState(0);
  const maxIdx = Math.max(0, cases.length - visible);
  const safe = Math.min(idx, maxIdx);
  const go = (n: number) => setIdx(Math.max(0, Math.min(maxIdx, n)));
  // Pointer drag, same mechanics as the buy-box gallery: the track
  // follows the pointer; releasing past the threshold (48px or 18%
  // of the frame) steps one position in the drag direction, anything
  // less snaps back.
  const dragStartX = useRef<number | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [dragX, setDragX] = useState(0);
  const endDrag = () => {
    if (dragStartX.current === null) return;
    const w = viewportRef.current?.clientWidth ?? 0;
    const threshold = Math.max(48, w * 0.18);
    if (dragX <= -threshold) go(safe + 1);
    else if (dragX >= threshold) go(safe - 1);
    dragStartX.current = null;
    setDragX(0);
  };
  if (cases.length === 0) return null;
  return (
    <div data-uc-carousel data-uc-index={safe}>
      <div
        ref={viewportRef}
        className="cursor-grab overflow-hidden"
        style={{ touchAction: "pan-y" }}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          // preventDefault stops the browser's native image drag /
          // text selection from hijacking the gesture (the old bug:
          // dragging did nothing); pointer capture keeps the move/up
          // events flowing to this viewport even off its edges.
          e.preventDefault();
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            /* capture is best-effort */
          }
          dragStartX.current = e.clientX;
          setDragX(0);
        }}
        onPointerMove={(e) => {
          if (dragStartX.current !== null)
            setDragX(e.clientX - dragStartX.current);
        }}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div
          data-uc-track
          className="flex"
          style={{
            transform: `translateX(calc(${-safe * (100 / visible)}% + ${dragX}px))`,
            transition:
              dragStartX.current === null
                ? "transform .5s ease-out"
                : "none",
          }}
        >
          {cases.map(({ u, orig }) => (
            <div
              key={orig}
              className="shrink-0 px-1"
              style={{ flexBasis: `${100 / visible}%` }}
            >
              <div className="text-center">
                {useCaseImage(form, u) ? (
                  <img
                    src={useCaseImage(form, u)?.url}
                    alt={u.label}
                    data-replace-image="use_cases"
                    draggable={false}
                    className="block w-full rounded-lg object-cover"
                    style={{
                      aspectRatio: "4/5",
                      objectPosition: focusPosition(u),
                    }}
                    loading="lazy"
                  />
                ) : opts.showImageFrames ? (
                  <Frame label={`Use case: ${u.label}`} ratio="4/5" />
                ) : (
                  <div
                    className="rounded-lg bg-[#eef1f4]"
                    style={{ aspectRatio: "4/5" }}
                  />
                )}
                {inline?.spec === `usecase:${orig}:label` ? (
                  <InlineInput
                    inline={inline}
                    className="mt-1.5 w-full text-center text-[13px] font-bold"
                  />
                ) : (
                  <p
                    className="mt-1.5 text-[13px] font-bold"
                    data-inline={`usecase:${orig}:label`}
                  >
                    {u.label}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
      {cases.length > visible && (
        <div className="mt-2 flex items-center justify-center">
          <span className="flex gap-1.5">
            {Array.from({ length: maxIdx + 1 }, (_, i) => (
              <button
                key={i}
                type="button"
                data-uc-dot={i}
                aria-label={`Go to position ${i + 1}`}
                onClick={() => go(i)}
                className="h-2.5 min-h-0 w-2.5 rounded-full"
                style={{
                  background: i === safe ? accent : "#cfd6dd",
                }}
              />
            ))}
          </span>
        </div>
      )}
    </div>
  );
}

// Short testimonial carousel, as the sample page shows it: an
// accent-coloured band with a heading, ONE quote card at a time
// (round avatar + quote + name) and small round dots underneath —
// no arrows. Auto-advances on a timer; a dot click jumps straight
// to that quote.
function TestimonialCarousel({
  form,
  accent,
}: {
  form: CloneForm;
  accent: string;
}) {
  const items = (form.testimonials ?? []).filter((t) => t.text.trim());
  const [idx, setIdx] = useState(0);
  const safe = Math.min(idx, Math.max(0, items.length - 1));
  useEffect(() => {
    if (items.length <= 1) return;
    const t = setInterval(
      () => setIdx((i) => (i + 1) % items.length),
      5000,
    );
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length]);
  // Pointer drag / swipe, same mechanics as the other carousels:
  // the track follows the pointer and snaps on release; dots stay
  // clickable. No arrows (the sample has none here).
  const dragStartX = useRef<number | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [dragX, setDragX] = useState(0);
  const endDrag = () => {
    if (dragStartX.current === null) return;
    const w = viewportRef.current?.clientWidth ?? 0;
    const threshold = Math.max(48, w * 0.18);
    if (dragX <= -threshold)
      setIdx((i) => Math.min(items.length - 1, i + 1));
    else if (dragX >= threshold) setIdx((i) => Math.max(0, i - 1));
    dragStartX.current = null;
    setDragX(0);
  };
  if (items.length === 0) return null;
  const cur = items[safe];
  if (!cur) return null;
  return (
    <div data-testimonial-carousel data-testimonial-index={safe}>
      <div
        ref={viewportRef}
        className="cursor-grab overflow-hidden"
        style={{ touchAction: "pan-y" }}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          // preventDefault stops the browser's native image drag /
          // text selection from hijacking the gesture (the old bug:
          // dragging did nothing); pointer capture keeps the move/up
          // events flowing to this viewport even off its edges.
          e.preventDefault();
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            /* capture is best-effort */
          }
          dragStartX.current = e.clientX;
          setDragX(0);
        }}
        onPointerMove={(e) => {
          if (dragStartX.current !== null)
            setDragX(e.clientX - dragStartX.current);
        }}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div
          className="flex"
          style={{
            transform: `translateX(calc(${-safe * 100}% + ${dragX}px))`,
            transition:
              dragStartX.current === null
                ? "transform .5s ease-out"
                : "none",
          }}
        >
          {items.map((t, i) => (
            <div key={i} className="w-full shrink-0 px-1">
              <figure className="mx-auto max-w-[560px] rounded-2xl bg-white p-4 text-left shadow-sm">
                <div className="flex items-center gap-3">
                  {t.avatar.trim() ? (
                    <img
                      src={t.avatar}
                      alt=""
                      data-replace-image="testimonials"
                      draggable={false}
                      className="h-11 w-11 rounded-full object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <span
                      aria-hidden
                      className="flex h-11 w-11 items-center justify-center rounded-full text-base font-extrabold text-white"
                      style={{ background: accent }}
                    >
                      {(t.name.trim()[0] ?? "?").toUpperCase()}
                    </span>
                  )}
                  <figcaption className="text-[15px] font-bold text-[#1c1c1e]">
                    {t.name}
                  </figcaption>
                </div>
                <blockquote className="mt-2 text-[15px] leading-relaxed text-[#39424d]">
                  {t.text}
                </blockquote>
              </figure>
            </div>
          ))}
        </div>
      </div>
      {items.length > 1 && (
        <div className="mt-3 flex justify-center gap-1.5">
          {items.map((_, i) => (
            <button
              key={i}
              type="button"
              data-testimonial-dot={i}
              aria-label={`Go to testimonial ${i + 1}`}
              aria-pressed={i === safe}
              onClick={() => setIdx(i)}
              className="h-2.5 min-h-0 w-2.5 rounded-full"
              style={{
                background:
                  i === safe ? "#1c1c1e" : "rgba(255,255,255,.65)",
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// UGC VIDEO CAROUSEL — the construct the source pages run for
// customer-video sections (measured directly on the reference
// sample, mobile ~514px — the latest direct measurement, which
// supersedes an earlier ~2:3 estimate taken at ~411px): ONE full
// portrait card at a time (~435×520px on the sample, ≈5:6, rounded
// corners), the neighbouring cards peeking ~22px at each edge,
// dark round prev/next buttons with white chevrons overlaid on the
// card edges at mid-height, and a dot row directly under the card
// (current dot dark, the rest light). Nothing autoplays: each card
// is a poster with an orange round play button in the centre, sized
// by the frame (≈19% of the frame width, clamped 46–72px — the
// source measured ~50px on a ~260px desktop frame and ~70px on a
// ~435px mobile frame), and the source player's own progress
// element — an `internal-video__timeline` div in the source
// markup — shows as a thin accent segment at the frame's
// bottom-left (~20% of the frame width at rest). The player itself
// was observed playing on the source (desktop measurement round):
// the centre button is the ONLY control — tap it and the video
// plays in the card with the button gone; tap the frame again and
// playback pauses with the button back in the centre over the
// FROZEN frame (it never snaps back to the poster); while playing,
// the timeline segment grows with the real progress. There is NO
// native control bar, no time readout, no volume/mute button, no
// fullscreen and no scrubber on this player. Arrows and drag/swipe
// move one card at a time, clamped at both ends. The same
// construct serves every video carousel the analyzer detects —
// it is not tied to any one page's section.
// ALL of this player's chrome is recreated in PURE CSS (user rule,
// 2026-11-27): the chevron circles (dark CSS circles centred on
// the frame's edge lines, chevrons drawn from CSS borders), the
// centre play toggle (accent circle + thin light outer ring +
// CSS clip-path triangle), the ~5px progress segment and the
// pagination dots — none of it is an image asset or a font glyph,
// so it stays geometrically balanced at any frame size. The
// clone's analysis notes record that this chrome is CSS-recreated
// (cssChromeNotes in the analyzer).
function UgcSlider({ form, full }: { form: CloneForm; full: boolean }) {
  const items = (form.ugcImages ?? []).filter(
    (im) => im.url.trim().length > 0,
  );
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(-1);
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState(0);
  const videoRefs = useRef<(HTMLVideoElement | null)[]>([]);
  const maxIdx = Math.max(0, items.length - 1);
  const safe = Math.min(idx, maxIdx);
  const go = (n: number) => {
    setPlaying(-1);
    setPaused(false);
    setProgress(0);
    setIdx(Math.max(0, Math.min(maxIdx, n)));
  };
  const startCard = (i: number) => {
    setIdx(i);
    setPlaying(i);
    setPaused(false);
    setProgress(0);
  };
  const dragStartX = useRef<number | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [dragX, setDragX] = useState(0);
  const endDrag = () => {
    if (dragStartX.current === null) return;
    const w = viewportRef.current?.clientWidth ?? 0;
    const threshold = Math.max(48, w * 0.18);
    if (dragX <= -threshold) go(safe + 1);
    else if (dragX >= threshold) go(safe - 1);
    dragStartX.current = null;
    setDragX(0);
  };
  if (items.length === 0) return null;
  // Card geometry (source measurement, re-checked this round): the
  // active card's frame leaves a ~22px peek of the neighbouring
  // card at EACH edge — so the card basis is the viewport minus
  // 2×22px, the track starts shifted +22px, and each step moves
  // exactly one card width. The prev/next chevrons are PURE CSS
  // (user rule, 2026-11-27: player chrome that CSS can build is
  // recreated in CSS, never copied as an asset or a font glyph):
  // a dark circle whose CENTRE sits exactly on the active frame's
  // edge line — left edge at +22px, right edge at −22px (on wide
  // canvases the card caps at 62%, so the right edge sits at
  // 38% − 22px from the container's right) — vertically centred,
  // with the chevron itself drawn from two CSS borders so it is
  // geometrically centred in the circle at any size. (This
  // centre-on-edge placement is the user's re-specification of
  // 2026-11-27; the earlier 6px-inset placement is superseded.)
  const stepExpr = full ? "62%" : "calc(100% - 44px)";
  const basis = full ? "62%" : "calc(100% - 44px)";
  const nextBtnRight = full ? "calc(38% - 22px)" : "22px";
  // The player accent is the clone's OWN accent token — the same
  // colour every other player surface uses. (It was hardcoded to
  // a fixed orange-red here, so this player ignored the token.)
  const accent = normalizeHex(form.accentHex, "#E4571D");
  // The centre play toggle, recreated in pure CSS: the accent
  // circle with a thin light outer ring (the source button's pale
  // rim), and the triangle as a clip-path polygon — no SVG, no
  // image, so it scales cleanly with the clamp() size.
  const playBtnStyle = {
    background: accent,
    width: "clamp(46px, 19%, 72px)",
    aspectRatio: "1/1",
    boxShadow:
      "0 0 0 2px rgba(255,255,255,0.85), 0 6px 20px rgba(0,0,0,0.35)",
  } as const;
  const playGlyph = (
    <span
      aria-hidden
      style={{
        width: "32%",
        height: "36%",
        background: "#fff",
        clipPath: "polygon(0 0, 100% 50%, 0 100%)",
        marginLeft: "6%",
      }}
    />
  );
  // The chevron inside each nav circle, drawn from two CSS borders
  // (a rotated square corner) — geometrically centred by the
  // button's flex layout at any size, unlike a font glyph whose
  // metrics drift between platforms.
  const chevGlyph = (dir: "prev" | "next") => (
    <span
      aria-hidden
      style={{
        width: 11,
        height: 11,
        borderTop: "3px solid #fff",
        borderRight: "3px solid #fff",
        transform: dir === "next" ? "rotate(45deg)" : "rotate(-135deg)",
      }}
    />
  );
  return (
    <div data-ugc-slider data-ugc-index={safe} className="relative">
      <div className="relative">
      <div
        ref={viewportRef}
        className="cursor-grab overflow-hidden"
        style={{ touchAction: "pan-y" }}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          // A started video is a play/pause toggle, not a drag
          // handle: its clicks must not start (or end) a drag,
          // which would reset the card back to its poster.
          if ((e.target as HTMLElement).closest("video")) return;
          e.preventDefault();
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            /* capture is best-effort */
          }
          dragStartX.current = e.clientX;
          setDragX(0);
        }}
        onPointerMove={(e) => {
          if (dragStartX.current !== null)
            setDragX(e.clientX - dragStartX.current);
        }}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div
          data-ugc-track
          className="flex"
          style={{
            transform: `translateX(calc(${-safe} * ${stepExpr} + 22px + ${dragX}px))`,
            transition:
              dragStartX.current === null
                ? "transform .5s ease-out"
                : "none",
          }}
        >
          {items.map((im, i) => (
            <div
              key={i}
              className="shrink-0"
              style={{ flexBasis: basis }}
            >
              <div
                data-ugc-card={i}
                data-ugc-frame={i}
                className="relative w-full overflow-hidden rounded-2xl bg-[#111]"
                style={{ aspectRatio: "5/6" }}
              >
                {im.video && playing === i ? (
                  <>
                    <video
                      ref={(el) => {
                        videoRefs.current[i] = el;
                      }}
                      data-ugc-video={i}
                      data-video-player="ugc"
                      src={im.video}
                      poster={
                        im.url && im.url !== im.video ? im.url : undefined
                      }
                      autoPlay
                      playsInline
                      preload="auto"
                      onClick={(e) => {
                        const v = e.currentTarget;
                        if (v.paused) void v.play().catch(() => {});
                        else v.pause();
                      }}
                      onPlay={() => setPaused(false)}
                      onPause={() => setPaused(true)}
                      onTimeUpdate={(e) => {
                        const v = e.currentTarget;
                        if (v.duration > 0)
                          setProgress(v.currentTime / v.duration);
                      }}
                      className="absolute inset-0 block h-full w-full object-cover"
                    />
                    {paused && (
                      // Paused: the centre button returns over the
                      // frozen frame — the video stays mounted, the
                      // poster never comes back (the source player's
                      // observed toggle behaviour).
                      <button
                        type="button"
                        data-ugc-play={i}
                        aria-label={`Play video ${i + 1}`}
                        onClick={() =>
                          void videoRefs.current[i]?.play().catch(() => {})
                        }
                        className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full transition hover:scale-105"
                        style={playBtnStyle}
                      >
                        {playGlyph}
                      </button>
                    )}
                    {/* The source player's progress timeline while
                        the video runs: the thin accent segment at
                        the frame's bottom-left grows with the real
                        playback progress. */}
                    <div
                      data-ugc-timeline={i}
                      aria-hidden
                      className="absolute bottom-0 left-0 h-[5px]"
                      style={{
                        width: `${progress * 100}%`,
                        background: accent,
                      }}
                    />
                  </>
                ) : (
                  <>
                    <img
                      src={im.url}
                      alt={im.alt}
                      data-replace-image="ugc"
                      draggable={false}
                      className="absolute inset-0 block h-full w-full object-cover"
                      loading="lazy"
                    />
                    {im.video && (
                      <button
                        type="button"
                        data-ugc-play={i}
                        aria-label={`Play video ${i + 1}`}
                        onClick={() => startCard(i)}
                        className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full transition hover:scale-105"
                        style={playBtnStyle}
                      >
                        {playGlyph}
                      </button>
                    )}
                    {im.video && (
                      // The source player's progress timeline
                      // (`internal-video__timeline` in its markup):
                      // a thin accent segment at the frame's
                      // bottom-left, ~20% of the frame width in the
                      // measured resting state.
                      <div
                        data-ugc-timeline={i}
                        aria-hidden
                        className="absolute bottom-0 left-0 h-[5px]"
                        style={{ width: "20%", background: accent }}
                      />
                    )}
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
      {items.length > 1 && (
        <>
          <button
            type="button"
            data-ugc-prev
            aria-label="Previous video"
            disabled={safe === 0}
            onClick={() => go(safe - 1)}
            style={{ left: "22px", transform: "translate(-50%, -50%)" }}
            className="absolute top-1/2 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/70 p-0 shadow transition disabled:opacity-35"
          >
            {chevGlyph("prev")}
          </button>
          <button
            type="button"
            data-ugc-next
            aria-label="Next video"
            disabled={safe === maxIdx}
            onClick={() => go(safe + 1)}
            style={{ right: nextBtnRight, transform: "translate(50%, -50%)" }}
            className="absolute top-1/2 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/70 p-0 shadow transition disabled:opacity-35"
          >
            {chevGlyph("next")}
          </button>
        </>
      )}
      </div>
      {items.length > 1 && (
        <div className="mt-3 flex items-center justify-center gap-1.5">
          {items.map((_, i) => (
            <button
              key={i}
              type="button"
              data-ugc-dot={i}
              aria-label={`Go to video ${i + 1}`}
              onClick={() => go(i)}
              className={`h-2.5 min-h-0 w-2.5 rounded-full ${
                i === safe ? "bg-[#1c1c1e]" : "bg-[#cfd6dd]"
              }`}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// Profession-reviews carousel — the module directly under the UGC
// section on the sample: ONE card at a time (the reviewer's portrait
// photo on top, an orange circular quote badge overlapping the
// photo's bottom-right, the star row, the role in bold, the verbatim
// review text and the reviewer's name), with a pagination row of
// dots flanked by small prev/next arrows — this module genuinely
// carries those arrows on the sample (a Splide slider), unlike the
// clone's other carousels. No auto-advance. The section has NO
// heading of its own on the sample.
function ReviewsCarousel({
  form,
  accent,
}: {
  form: CloneForm;
  accent: string;
}) {
  const revs = form.reviews.filter((r) => r.text.trim().length > 0);
  const [idx, setIdx] = useState(0);
  const safe = Math.min(idx, Math.max(0, revs.length - 1));
  const go = (n: number) =>
    setIdx(Math.max(0, Math.min(revs.length - 1, n)));
  const dragStartX = useRef<number | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [dragX, setDragX] = useState(0);
  const endDrag = () => {
    if (dragStartX.current === null) return;
    const w = viewportRef.current?.clientWidth ?? 0;
    const threshold = Math.max(48, w * 0.18);
    if (dragX <= -threshold) go(safe + 1);
    else if (dragX >= threshold) go(safe - 1);
    dragStartX.current = null;
    setDragX(0);
  };
  if (revs.length === 0) return null;
  return (
    <div data-reviews-carousel data-reviews-index={safe}>
      <div
        ref={viewportRef}
        className="cursor-grab overflow-hidden"
        style={{ touchAction: "pan-y" }}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          // preventDefault stops the browser's native image drag /
          // text selection from hijacking the gesture (the old bug:
          // dragging did nothing); pointer capture keeps the move/up
          // events flowing to this viewport even off its edges.
          e.preventDefault();
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            /* capture is best-effort */
          }
          dragStartX.current = e.clientX;
          setDragX(0);
        }}
        onPointerMove={(e) => {
          if (dragStartX.current !== null)
            setDragX(e.clientX - dragStartX.current);
        }}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div
          className="flex"
          style={{
            transform: `translateX(calc(${-safe * 100}% + ${dragX}px))`,
            transition:
              dragStartX.current === null
                ? "transform .5s ease-out"
                : "none",
          }}
        >
          {revs.map((r, i) => (
            <div key={i} className="w-full shrink-0 px-1">
              <figure
                data-review-card
                className="mx-auto max-w-[430px] overflow-hidden rounded-2xl border border-[#e6eaee] bg-white shadow-sm"
              >
                <div className="relative">
                  {r.avatar.trim() ? (
                    <img
                      src={r.avatar}
                      alt={r.name || r.role}
                      data-replace-image="reviews"
                      draggable={false}
                      className="block w-full object-cover"
                      style={{ aspectRatio: "1/1" }}
                      loading="lazy"
                    />
                  ) : (
                    <div
                      aria-hidden
                      className="flex w-full items-center justify-center bg-[#eef1f4] text-5xl font-extrabold text-[#8b96a3]"
                      style={{ aspectRatio: "1/1" }}
                    >
                      {(r.name.trim()[0] ?? "★").toUpperCase()}
                    </div>
                  )}
                  <span
                    data-quote-badge
                    aria-hidden
                    className="absolute -bottom-5 right-4 flex h-11 w-11 items-center justify-center rounded-full text-white shadow-md"
                    style={{ background: accent }}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      className="h-5 w-5"
                      fill="currentColor"
                      aria-hidden
                    >
                      <path d="M10.2 7.2H6.6a3.4 3.4 0 0 0-3.4 3.4v6.2h6.4v-6.4H6.4c0-1.8 1.5-3.2 3.3-3.2h.5V7.2zm10 0h-3.6a3.4 3.4 0 0 0-3.4 3.4v6.2h6.4v-6.4h-3.2c0-1.8 1.5-3.2 3.3-3.2h.5V7.2z" />
                    </svg>
                  </span>
                </div>
                <div className="px-5 pb-5 pt-7 text-center">
                  <Stars n={r.stars} accent={accent} />
                  {r.role.trim() && (
                    <p className="mt-2 text-[17px] font-extrabold text-[#1c1c1e]">
                      {r.role}
                    </p>
                  )}
                  <blockquote className="mt-2 text-[15px] leading-relaxed text-[#39424d]">
                    {r.text}
                  </blockquote>
                  {r.name.trim() && (
                    <figcaption className="mt-3 text-[15px] text-[#5b6672]">
                      {r.name}
                    </figcaption>
                  )}
                </div>
              </figure>
            </div>
          ))}
        </div>
      </div>
      {revs.length > 1 && (
        <div className="mt-3 flex items-center justify-center gap-4">
          <button
            type="button"
            data-reviews-prev
            aria-label="Previous review"
            onClick={() => go(safe - 1)}
            disabled={safe <= 0}
            className="flex h-8 w-8 items-center justify-center text-xl font-bold text-[#5b6672] disabled:opacity-35"
          >
            ‹
          </button>
          <span className="flex gap-1.5">
            {revs.map((_, i) => (
              <button
                key={i}
                type="button"
                data-reviews-dot={i}
                aria-label={`Go to review ${i + 1}`}
                onClick={() => go(i)}
                className={`h-2.5 min-h-0 w-2.5 rounded-full ${
                  i === safe ? "bg-[#1c1c1e]" : "bg-[#cfd6dd]"
                }`}
              />
            ))}
          </span>
          <button
            type="button"
            data-reviews-next
            aria-label="Next review"
            onClick={() => go(safe + 1)}
            disabled={safe >= revs.length - 1}
            className="flex h-8 w-8 items-center justify-center text-xl font-bold text-[#5b6672] disabled:opacity-35"
          >
            ›
          </button>
        </div>
      )}
    </div>
  );
}

// Inline on-canvas text editing (visual editor): double-clicking a
// text unit swaps it for this input, bound to the very same draft
// field the settings panel edits — typing in either place updates
// both. `spec` identifies the field ("productName", "faq:2:q", …).
export interface InlineEditState {
  spec: string;
  value: string;
  onChange: (v: string) => void;
  onDone: () => void;
}

export function InlineInput({
  inline,
  className,
  style,
  editorBlock,
}: {
  inline: InlineEditState;
  className?: string;
  style?: CSSProperties;
  // Optional editor selection hook (data-editor-block) so a canvas
  // click on the inline input still selects its owning block.
  editorBlock?: string;
}) {
  return (
    <input
      data-inline-input
      data-editor-block={editorBlock}
      autoFocus
      aria-label="Sửa chữ ngay trên trang"
      value={inline.value}
      onChange={(e) => inline.onChange(e.target.value)}
      onBlur={inline.onDone}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === "Escape") {
          e.preventDefault();
          inline.onDone();
        }
      }}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      className={`rounded-md border-2 border-[#2563eb] bg-white px-1.5 py-0.5 text-[#1c1c1e] outline-none ${className ?? ""}`}
      style={style}
    />
  );
}

// The buy box, interactive like the real product page: colour swatches
// are clickable (active ring + the gallery jumps to that colour's photo
// when an extracted image filename names the colour) and follow the
// sample page's own swatch construct: a PLAIN colour renders as a solid
// disc in its hex (Orange, Black, Grey — never a product photo), while
// a pattern/theme colourway (Freedom, Spooky, Santa…) renders as its
// matched product photo cropped into the circle. Size chips are
// selectable. The bundle selector is the Universal Bundle Cloning
// module's Tier 1 renderer (client/src/modules/bundle): the source
// widget's own header, badges and CSS tokens, with genuinely
// interactive tier switching — selecting a tier moves the selected
// border/background/radio, but changes NO price anywhere else (the
// CTA always shows the product's own price; checkout pricing is
// wired on Shopify later).
function MainBlock({
  form,
  opts,
  accent,
  full,
  inline,
  faqSlot,
  testimonialsSlot,
  upsellSlot,
}: {
  form: CloneForm;
  opts: ExportOptions;
  accent: string;
  full: boolean;
  inline?: InlineEditState | null;
  // The FAQ module's rendered section, slotted UNDER the buy buttons
  // inside this buy column on desktop: on the source page the FAQ
  // accordion is a block of the main product section's info column,
  // not a separate section below it. Preview passes the slot only in
  // full (desktop) mode when FAQ immediately follows Main Product in
  // the module order; on mobile the FAQ keeps its own full-width
  // section after the buy box, matching the sample's stacking.
  faqSlot?: ReactNode;
  // The testimonial carousel, slotted into the same buy column
  // right after the FAQ slot: on the source page the extracted
  // quotes are a block in the main section's tail (after the FAQ),
  // not a section above the buy box.
  testimonialsSlot?: ReactNode;
  // The cross-sell card, slotted into the same buy column between
  // the buy buttons and the FAQ slot: on the source page it is a
  // block inside the info column (under the payment row), not a
  // full-width section under the buy box.
  upsellSlot?: ReactNode;
}) {
  const [galleryIdx, setGalleryIdx] = useState(0);
  const [selColor, setSelColor] = useState(0);
  const [selSize, setSelSize] = useState(0);
  const [selTier, setSelTier] = useState(0);
  // The size-chart dialog (the source page's popup construct):
  // closed at rest; the underlined trigger beside the size picker
  // opens it, the × / backdrop / Esc closes it.
  const [sizeChartOpen, setSizeChartOpen] = useState(false);
  useEffect(() => {
    if (!sizeChartOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSizeChartOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sizeChartOpen]);
  const nonEmpty = (s: string) => s.trim().length > 0;
  const colors = form.colors.filter((c) => nonEmpty(c.name));
  // The bundle widget as render-ready data (Universal Bundle
  // Cloning module): tiers with the source's own badges/prices, the
  // widget header and its real CSS tokens. Original form indices
  // ride along so the visual editor can address each tier card as
  // its own block (details:tier-<original index>).
  const bundleData = bundleDataFromForm(form);
  const bundleOrig = bundleTierOrigIndices(form);
  const tiers = bundleData.tiers;
  const allSizes = form.sizes.map((s) => s.trim()).filter(Boolean);
  const colorIdx = Math.min(selColor, Math.max(0, colors.length - 1));
  const tierIdx = Math.min(selTier, Math.max(0, tiers.length - 1));
  // The headline price is the product's own single price and never
  // moves: bundle tier selection is visual state inside the widget
  // only, so the preview deliberately does NO bundle price
  // computation for the buy box itself.
  const displayPrice = form.price;
  const displayCompare = form.compareAtPrice;

  // Default bundle selection mirrors the source widget: the tier
  // it pre-selected (else the "Most Popular" tier, else the 2-unit
  // tier, else the first). Re-applied whenever the tier set itself
  // changes (e.g. a fresh analysis lands), never on unrelated
  // re-renders.
  const tiersKey = tiers
    .map((t) => `${t.qty}|${t.title}|${t.discountPct}|${t.highlightBadge}|${t.selected}`)
    .join(";");
  const tiersKeyRef = useRef("");
  useEffect(() => {
    if (tiersKeyRef.current === tiersKey) return;
    tiersKeyRef.current = tiersKey;
    setSelTier(selectedTierIndex(tiers));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tiersKey]);

  // Only pattern/theme colourways (swatch type "image") show a photo
  // inside their round swatch; plain colours stay flat hex discs even
  // when a gallery photo's filename happens to name them (the Stepprs
  // gallery has an "orange" photo, but the sample's Orange swatch is a
  // solid orange disc). An image-type colourway with no matched photo
  // falls back to its hex disc.
  const galleryImgs = galleryImages(form);
  const colorImgs = colors.map((c) => {
    if (colorSwatchType(c) !== "image") return undefined;
    const mi = imageIndexForColor(form, c.name);
    return mi >= 0 ? galleryImgs[mi] : undefined;
  });

  const pickColor = (i: number, name: string) => {
    setSelColor(i);
    const imgIdx = imageIndexForColor(form, name);
    if (imgIdx >= 0) setGalleryIdx(imgIdx);
  };

  const mainStyle = moduleStyleFor(form, "product_details");
  // The page's own buy-box labels (source page's language, captured
  // at analysis; English defaults otherwise) — never tool language.
  const labels = pageLabels(form);
  // Star count for the buy-box rating line: the first number in the
  // page's own rating text ("Excellent 4.8 | …" → 5 filled stars as
  // the sample renders them), 5 when the text carries no number.
  const ratingNum = /(\d+(?:\.\d+)?)/.exec(form.ratingText ?? "");
  const ratingStars = ratingNum
    ? Math.max(1, Math.min(5, Math.round(Number(ratingNum[1]))))
    : 5;
  const galleryOverride =
    form.codeOverrides?.["gallery:media"] ?? form.codeOverrides?.["gallery"];
  const galleryNode = blockHidden(form, "gallery:media") || blockHidden(form, "gallery:content") ? null : galleryOverride ? (
    <div
      data-editor-block="gallery:media"
      data-editor-label="Gallery · Media"
      dangerouslySetInnerHTML={{ __html: galleryOverride }}
    />
  ) : (
    <div data-editor-block="gallery:media" data-editor-label="Gallery · Media">
      <GalleryCarousel
        form={form}
        opts={opts}
        index={galleryIdx}
        onIndexChange={setGalleryIdx}
        full={full}
      />
    </div>
  );
  // The buy column, in the sample page's own order: rating line,
  // title, price (+ sale badge), benefit ticks, COLOR, SHOE SIZE,
  // bundle selector, buy button. On desktop it sits in its own
  // column beside the gallery (~48%); on mobile it stacks under it.
  // Every details block renders through blockNode: a block the
  // user hid or deleted in the tree vanishes from the column, a
  // hand-written code override replaces the generated block, and the
  // column follows the user's block order — the tree, the canvas and
  // the export all walk the same list (detailsBlockOrder).
  const blockNode = (key: string, node: ReactNode): ReactNode => {
    const id = `details:${key}`;
    if (blockHidden(form, id)) return null;
    // Group / sub-section eyes (2026-11-27): hiding Product
    // Details → Content, the Details group, or the Header group
    // hides every block under it, exactly like the tree shows.
    if (blockHidden(form, "product_details:content")) return null;
    if (blockHidden(form, "details:group")) return null;
    if (
      blockHidden(form, "details:group-header") &&
      ["rating", "title", "text", "price"].includes(key)
    ) {
      return null;
    }
    const ov = form.codeOverrides?.[id];
    if (ov)
      return (
        <div
          key={key}
          data-editor-block={id}
          dangerouslySetInnerHTML={{ __html: ov }}
        />
      );
    return <Fragment key={key}>{node}</Fragment>;
  };
  // The standard text-block frame (Workstream A): the title, the
  // short-description Text block and the price each consume their
  // schema values LIVE — Alignment centres the element, Text color
  // recolours it, Padding insets it — exactly what the Right
  // Inspector's schema-driven rows edit.
  const titleCss = textBlockCssFor(form, "details:title");
  const textCss = textBlockCssFor(form, "details:text");
  const priceCss = textBlockCssFor(form, "details:price");
  const priceSaleFirst =
    libraryValuesFor(form, "details:price").show_sale_price_first !== false;
  const detailsBlocks: Record<string, ReactNode> = {
    rating:     form.ratingText?.trim() ? (
            <p data-editor-block="details:rating" data-editor-label="Rating" className="mb-1.5 flex items-center gap-2 text-[15px] font-semibold">
              <Stars n={ratingStars} accent={accent} />
              <span>{form.ratingText.trim()}</span>
            </p>
          ) : null,
    title:     (<>
    {inline?.spec === "productName" ? (
            <InlineInput
              inline={inline}
              className="w-full font-extrabold leading-[1.15]"
              style={{
                fontSize:
                  titleCss.presetFontPx > 0
                    ? `${titleCss.presetFontPx}px`
                    : full
                      ? `${mainStyle.titlePxDesktop}px`
                      : `${mainStyle.titlePxMobile}px`,
                textAlign: titleCss.textAlign,
                color: titleCss.color || form.titleColor?.trim() || undefined,
              }}
            />
          ) : (
            <h3
              data-editor-block="details:title"
              data-editor-label="Product title"
              data-inline="productName"
              className="font-extrabold leading-[1.15]"
              style={{
                // Size: the block's Typography preset wins when one
                // is chosen; the Default preset keeps the module's
                // own title-size scale (Blocky-style desktop/mobile
                // px). Defaults reproduce the long-standing scale
                // (44px full / hint px compact).
                fontSize:
                  titleCss.presetFontPx > 0
                    ? `${titleCss.presetFontPx}px`
                    : full
                      ? `${mainStyle.titlePxDesktop}px`
                      : `${mainStyle.titlePxMobile}px`,
                // The standard frame, live: Alignment, Text color
                // (the legacy per-form title colour is the fallback),
                // Background + corner radius, Padding, Max width.
                textAlign: titleCss.textAlign,
                color: titleCss.color || form.titleColor?.trim() || undefined,
                backgroundColor: titleCss.backgroundColor || undefined,
                borderRadius: titleCss.cornerRadius
                  ? `${titleCss.cornerRadius}px`
                  : undefined,
                paddingTop: titleCss.paddingTop || undefined,
                paddingBottom: titleCss.paddingBottom || undefined,
                paddingLeft: titleCss.paddingLeft || undefined,
                paddingRight: titleCss.paddingRight || undefined,
                maxWidth: titleCss.maxWidth || undefined,
                width: titleCss.fill ? "100%" : "fit-content",
                textTransform: titleCss.uppercase ? "uppercase" : undefined,
                fontFamily: titleCss.fontFamily || undefined,
                lineHeight: titleCss.lineHeight || undefined,
                letterSpacing: titleCss.letterSpacing || undefined,
              }}
            >
              {form.productName || "Product Name"}
            </h3>
          )}
          </>),
    text:     form.tagline?.trim() ? (
            <p
              data-editor-block="details:text"
              data-editor-label="Text"
              className="mt-1 text-[15px]"
              style={{
                textAlign: textCss.textAlign,
                color: textCss.color || "#5b6672",
                fontSize: textCss.presetFontPx > 0 ? `${textCss.presetFontPx}px` : undefined,
                backgroundColor: textCss.backgroundColor || undefined,
                borderRadius: textCss.cornerRadius
                  ? `${textCss.cornerRadius}px`
                  : undefined,
                paddingTop: textCss.paddingTop || undefined,
                paddingBottom: textCss.paddingBottom || undefined,
                paddingLeft: textCss.paddingLeft || undefined,
                paddingRight: textCss.paddingRight || undefined,
                maxWidth: textCss.maxWidth || undefined,
                width: textCss.fill ? "100%" : "fit-content",
                textTransform: textCss.uppercase ? "uppercase" : undefined,
                fontFamily: textCss.fontFamily || undefined,
                lineHeight: textCss.lineHeight || undefined,
                letterSpacing: textCss.letterSpacing || undefined,
              }}
            >
              {form.tagline.trim()}
            </p>
          ) : null,
    price:     (<p className="mt-2" data-editor-block="details:price" data-editor-label="Giá" data-sale-first={priceSaleFirst || undefined} style={{
                textAlign: priceCss.textAlign,
                color: priceCss.color || undefined,
                fontFamily: priceCss.fontFamily || undefined,
                lineHeight: priceCss.lineHeight || undefined,
                letterSpacing: priceCss.letterSpacing || undefined,
                paddingTop: priceCss.paddingTop || undefined,
                paddingBottom: priceCss.paddingBottom || undefined,
                paddingLeft: priceCss.paddingLeft || undefined,
                paddingRight: priceCss.paddingRight || undefined,
              }}>
            {(() => {
              const saleSpan = (
                <span
                  data-price-sale
                  className="font-extrabold"
                  style={{
                    fontSize: full ? 26 : 20,
                    color: full ? accent : undefined,
                  }}
                >
                  {displayPrice ? money(form, displayPrice) : "—"}
                </span>
              );
              const compareSpan = displayCompare ? (
                <s
                  data-price-compare
                  className="font-normal text-[#8b96a3]"
                  style={{ fontSize: full ? 19 : 16 }}
                >
                  {money(form, displayCompare)}
                </s>
              ) : null;
              // blocks/price.liquid's own toggle: sale price first
              // (schema default) or the compare-at price first.
              return priceSaleFirst ? (
                <>{saleSpan}{" "}{compareSpan}</>
              ) : (
                <>{compareSpan}{compareSpan ? " " : ""}{saleSpan}</>
              );
            })()}
            {form.priceBadge?.trim() && (
              <span
                className="ml-2 rounded px-2 py-0.5 align-middle text-xs font-extrabold uppercase tracking-wide text-white"
                style={{ background: accent }}
              >
                {form.priceBadge.trim()}
              </span>
            )}
          </p>),
    benefits:     buyBoxBenefits(form).some((b) => nonEmpty(b.text)) ? (
            <ul
              data-editor-block="details:benefits"
              data-editor-label="Lợi ích"
              className="mt-3 space-y-1.5 text-[15px] text-[#39424d]"
              style={{
                fontSize: full
                  ? (form.benefitsTextPxDesktop ?? 15)
                  : (form.benefitsTextPxMobile ?? 15),
              }}
            >
              {buyBoxBenefits(form)
                .filter((b) => nonEmpty(b.text))
                .map((b, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <SlotIcon
                      slot={b}
                      color="#1c1c1e"
                      filled={false}
                      fallback="check"
                    />
                    <span>{b.text}</span>
                  </li>
                ))}
            </ul>
          ) : null,
    colors:     colors.length > 0 ? (
            <div data-editor-block="details:colors" data-editor-label="Màu sắc">
              <p
                className={`mt-3 font-bold ${
                  full ? "text-[13px] uppercase tracking-wide" : "text-[15px]"
                }`}
              >
                {labels.color}
                {colors[colorIdx] && (
                  <span className="font-normal normal-case text-[#5b6672]">
                    {" "}
                    — {colors[colorIdx].name}
                  </span>
                )}
              </p>
              <div className="mt-1 flex flex-wrap gap-2">
                {colors.map((c, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-label={`Select color ${c.name}`}
                    aria-pressed={i === colorIdx}
                    data-swatch-type={colorSwatchType(c)}
                    title={c.name}
                    onClick={() => pickColor(i, c.name)}
                    className={`h-10 w-10 overflow-hidden rounded-full border-2 p-0 transition ${
                      i === colorIdx
                        ? "border-[#1c1c1e] ring-2 ring-[#e4571d] ring-offset-2 ring-offset-white"
                        : "border-[#c9d1d9] hover:border-[#8b96a3]"
                    }`}
                    style={{ background: normalizeHex(c.hex) }}
                  >
                    {colorImgs[i] && (
                      <img
                        src={colorImgs[i]?.url}
                        alt=""
                        className="block h-full w-full rounded-full object-cover"
                        loading="lazy"
                      />
                    )}
                  </button>
                ))}
              </div>
            </div>
          ) : null,
    sizes:     allSizes.length > 0 ? (
            <div data-editor-block="details:sizes" data-editor-label="Size">
              <p
                className={`mt-3 font-bold ${
                  full ? "text-[13px] uppercase tracking-wide" : "text-[15px]"
                }`}
              >
                {labels.size}
              </p>
              {/* Variant picker construct: an EVEN pill grid — two
                  equal columns in the buy column at every width, so
                  every option cell is the same size; the selected
                  pill carries the accent border. */}
              <div data-variant-picker className="mt-1 grid grid-cols-2 gap-1.5">
                {allSizes.map((s, i) => (
                  <button
                    key={i}
                    type="button"
                    data-size-option={i}
                    aria-label={`Select size ${s}`}
                    aria-pressed={i === selSize}
                    onClick={() => setSelSize(i)}
                    className={`w-full rounded-md border px-2 py-1.5 text-[13px] transition ${
                      i === selSize
                        ? "border-[#e4571d] bg-[#fff1e8] font-bold text-[#1c1c1e]"
                        : "border-[#c9d1d9] hover:border-[#8b96a3]"
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : null,
    sizechart:     (() => {
            const chart = sizeChartFor(form);
            if (!chart) return null;
            return (
            <div data-editor-block="details:sizechart" data-editor-label="Size Chart">
              {/* The source construct: a ruler icon + bold underlined
                  label, opening the sizing dialog. Recreated in CSS
                  (icon glyph + underline), never an image asset. */}
              <button
                type="button"
                data-size-chart-open
                aria-haspopup="dialog"
                aria-label={`Open size chart: ${chart.label}`}
                onClick={() => setSizeChartOpen(true)}
                className="mt-3 inline-flex items-center gap-1.5 text-[15px] font-extrabold text-[#1c1c1e] underline underline-offset-4"
              >
                <SlotIcon
                  slot={{ icon: chart.icon, iconImage: "", iconWidth: 20 }}
                  color="#1c1c1e"
                  filled
                  fallback="straighten"
                />
                <span>{chart.label}</span>
              </button>
              {sizeChartOpen && (
                <div
                  data-size-chart-modal
                  role="dialog"
                  aria-modal="true"
                  aria-label={chart.title || chart.label}
                  className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 p-4"
                  onClick={() => setSizeChartOpen(false)}
                >
                  <div
                    className="relative max-h-[86vh] w-full max-w-[640px] overflow-auto rounded-xl bg-white p-5 text-[#1c1c1e] shadow-2xl"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      data-size-chart-close
                      aria-label="Close size chart"
                      onClick={() => setSizeChartOpen(false)}
                      className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full text-xl leading-none text-[#5b6672] hover:bg-[#f1f2f3]"
                    >
                      ×
                    </button>
                    {chart.title && (
                      <h3 className="mb-3 text-center text-lg font-bold">
                        {chart.title}
                      </h3>
                    )}
                    {chart.rows.length > 0 ? (
                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse text-center text-[13px]">
                          {chart.columns.length > 0 && (
                            <thead>
                              <tr>
                                {chart.columns.map((c, i) => (
                                  <th
                                    key={i}
                                    className="bg-[#1c1c1e] px-2 py-2 font-bold text-white"
                                  >
                                    {c}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                          )}
                          <tbody>
                            {chart.rows.map((r, i) => (
                              <tr key={i}>
                                {r.map((cell, j) => (
                                  <td
                                    key={j}
                                    className="border-b border-[#e3e6ea] px-2 py-1.5"
                                  >
                                    {cell}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : chart.image ? (
                      <img
                        src={chart.image}
                        alt={chart.title || chart.label}
                        className="mx-auto block max-w-full"
                        loading="lazy"
                      />
                    ) : (
                      <p className="text-center text-sm text-[#5b6672]">
                        {chart.label}
                      </p>
                    )}
                    {chart.notes.length > 0 && (
                      <div data-size-chart-notes className="mt-3 text-center">
                        {chart.notes.map((n, i) => (
                          <p key={i} className="mt-1 text-[13px] leading-relaxed text-[#39424d]">
                            {n}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
            );
          })(),
    bundle:     (form.bundleRenderTier ?? 0) === 3 ? (
            // Tier 3: a bundle exists (or may exist) but could not
            // be cloned — the canvas shows the diagnostic card, not
            // an empty slot or a fabricated widget. Recovery lives
            // in the editor's Bundle panel (Paste Rendered HTML).
            <div
              className="mt-3"
              data-editor-block="details:bundle"
              data-editor-label="Bundle"
            >
              <BundleDiagnosticCard model={bundleDiagnosticModel(form)} />
            </div>
          ) : tiers.length > 0 || bundleData.renderTier === 2 ? (
            <div
              className="mt-3"
              data-editor-block="details:bundle"
              data-editor-label="Bundle"
            >
              <BundleRenderer
                data={bundleData}
                selected={tierIdx}
                onSelect={setSelTier}
                tierAttrs={(i) => {
                  const orig = bundleOrig[i];
                  if (orig === undefined) return undefined;
                  return {
                    "data-editor-block": `details:tier-${orig}`,
                    "data-editor-label": `Gói combo: ${tiers[i]?.title ?? ""}`,
                  };
                }}
              />
            </div>
          ) : null,
    cta:     (<div data-editor-block="details:cta" data-editor-label="Buy Buttons">
    <button
            type="button"
            className="mt-4 w-full rounded-full py-3 font-bold text-white"
            style={{ background: accent }}
          >
            {/* Constant label on every surface (user ruling
                2026-11-29 21:37): always the draft's Add to Cart
                text — no size gate, no "— price" suffix (the old
                canvas render appended the price; the standalone
                surfaces never did). */}
            {labels.addToCart}
          </button>
          {/* No payment-icons row: payment icons are Shopify-native
              (the theme renders them from the shop's enabled providers),
              so the clone never renders them — per the user's explicit
              instruction. */}
          {form.hsaNote?.trim() && (
            <p className="mt-2 text-center text-[13px] text-[#5b6672]">
              {form.hsaNote.trim()}
            </p>
          )}
          </div>),
    trust: (
      <div data-editor-block="details:trust" data-editor-label="Trust Row">
        <TrustRow form={form} />
      </div>
    ),
  };
  // A hand-written code override for the whole Product Details
  // section replaces the generated block column (the slots after it
  // are separate modules with their own overrides).
  const detailsOverride = form.codeOverrides?.["product_details"];
  const buyColumn = detailsOverride ? (
    <div
      data-editor-block="product_details"
      dangerouslySetInnerHTML={{ __html: detailsOverride }}
    />
  ) : (
    <>
      {detailsBlockOrder(form).map((k) => blockNode(k, detailsBlocks[k]))}
    </>
  );
  // The product description's bullet block NEVER renders inside
  // this buy column — the user ordered it out of the buy cluster
  // entirely (they caught it at the column's tail twice). Preview
  // renders it as its own standalone section outside this section:
  // after the countdown section when a countdown follows the buy
  // box (the sample's order), otherwise right after this section.
  // The descriptionPoints data itself stays on the form.
  // The buy box's section + column consume their {% schema %}
  // values live (global inspector cleanup): product-information
  // drives the section background/padding, the desktop media
  // position, column equality, the column gap and the details
  // width limit; _product-details drives the details column's
  // width, background, border, radius, padding, sticky behaviour
  // and (when set) the gap between its blocks. Values resolve
  // through the ONE shared resolver; settings whose schema default
  // equals the long-standing rendering apply resolved, the rest
  // apply when the user sets them.
  const pi = libraryValuesFor(form, "product_information");
  const pd = libraryValuesFor(form, "product_details");
  const piStored = form.schemaValues?.["product_information"] ?? {};
  const pdStored = form.schemaValues?.["product_details"] ?? {};
  const pdNum = (v: unknown, d = 0) =>
    typeof v === "number" && Number.isFinite(v) ? v : d;
  const detailsColumnStyle: CSSProperties = {
    backgroundColor:
      typeof pd.background_color === "string" && pd.background_color
        ? pd.background_color
        : undefined,
    border:
      pd.border !== undefined && pd.border !== "none"
        ? `${pdNum(pd.border_width, 1)}px solid ${
            typeof pd.border_color === "string" && pd.border_color
              ? pd.border_color
              : "#d2d5d9"
          }`
        : undefined,
    borderRadius: pdNum(pd.border_radius) || undefined,
    paddingTop: pdNum(pd["padding-block-start"]) || undefined,
    paddingBottom: pdNum(pd["padding-block-end"]) || undefined,
    paddingLeft: pdNum(pd["padding-inline-start"]) || undefined,
    paddingRight: pdNum(pd["padding-inline-end"]) || undefined,
    width:
      pd.width === "custom"
        ? `${pdNum(pd.custom_width, 100)}%`
        : pd.width === "fit-content"
          ? "fit-content"
          : undefined,
    position:
      pd.sticky_details_desktop === true && full ? "sticky" : undefined,
    top: pd.sticky_details_desktop === true && full ? 16 : undefined,
    display: pdStored.gap !== undefined ? "flex" : undefined,
    flexDirection: pdStored.gap !== undefined ? "column" : undefined,
    gap: pdStored.gap !== undefined ? pdNum(pd.gap, 12) : undefined,
    justifyContent:
      pd.height === "fill"
        ? pd.details_position === "center"
          ? "center"
          : pd.details_position === "flex-end"
            ? "flex-end"
            : "flex-start"
        : undefined,
  };
  const detailsColumn = (
    <div
      data-details-column
      data-details-gap={pdStored.gap !== undefined ? pdNum(pd.gap, 12) : undefined}
      style={detailsColumnStyle}
    >
      {buyColumn}
    </div>
  );
  const mediaRight = pi.desktop_media_position === "right";
  return (
    <section
      className="p-4"
      data-product-information
      style={{
        backgroundColor:
          (typeof pi.background_color === "string" && pi.background_color
            ? pi.background_color
            : mainStyle.bg) || undefined,
        paddingTop:
          piStored["padding-block-start"] !== undefined
            ? pdNum(pi["padding-block-start"])
            : mainStyle.padTop,
        paddingBottom:
          piStored["padding-block-end"] !== undefined
            ? pdNum(pi["padding-block-end"])
            : mainStyle.padBottom,
      }}
    >
      {full ? (
        <div
          className={`grid items-start ${
            pi.equal_columns === true
              ? "lg:grid-cols-2"
              : "lg:grid-cols-[52%_1fr]"
          }`}
          style={{ gap: pdNum(pi.gap, 16) }}
        >
          <div className="min-w-0" style={{ order: mediaRight ? 2 : 1 }}>
            {galleryNode}
          </div>
          <div
            className="min-w-0"
            style={{
              order: mediaRight ? 1 : 2,
              maxWidth:
                pi.equal_columns === true && pi.limit_details_width === true
                  ? 480
                  : undefined,
            }}
          >
            {detailsColumn}
            {upsellSlot}
            {faqSlot}
            {testimonialsSlot}
          </div>
        </div>
      ) : (
        <>
          {galleryNode}
          {detailsColumn}
        </>
      )}
    </section>
  );
}

// The buy column's trust row: the page's own icon-with-text items
// — icon above its label, in a row under the buy buttons. Only
// the source page's own captured items render; an empty capture
// renders no row at all (Zero-Default Contract).
export function TrustRow({ form }: { form: CloneForm }) {
  const items = trustItemsFor(form);
  if (items.length === 0) return null;
  return (
    <div data-trust-row className="mt-4 flex gap-2 text-center">
      {items.map((t, i) => (
        <div key={i} className="min-w-0 flex-1">
          <span className="flex justify-center">
            <SlotIcon
              slot={{ icon: t.icon, iconImage: "", iconWidth: 34 }}
              color="#1c1c1e"
              filled
              fallback="check"
            />
          </span>
          <p className="mt-1 text-[13.5px] font-bold leading-tight text-[#1c1c1e]">
            {t.label}
          </p>
        </div>
      ))}
    </div>
  );
}

// One circular progress ring (the sample's results construct): an
// SVG ring filled to the stat's percentage, the % centred inside.
export function StatRing({
  pct,
  accent,
}: {
  pct: number;
  accent: string;
}) {
  const filled = Math.max(0, Math.min(100, pct));
  const c = 2 * Math.PI * 34;
  return (
    <svg
      data-stat-ring
      width="84"
      height="84"
      viewBox="0 0 84 84"
      role="img"
      aria-label={`${filled}%`}
      className="block"
    >
      <circle cx="42" cy="42" r="34" fill="none" stroke="#f3e2d8" strokeWidth="9" />
      <circle
        cx="42"
        cy="42"
        r="34"
        fill="none"
        stroke={accent}
        strokeWidth="9"
        strokeLinecap="round"
        strokeDasharray={`${((filled / 100) * c).toFixed(1)} ${c.toFixed(1)}`}
        transform="rotate(-90 42 42)"
      />
      <text
        x="42"
        y="48"
        textAnchor="middle"
        fontSize="19"
        fontWeight="800"
        fill="#1c1c1e"
      >
        {filled}%
      </text>
    </svg>
  );
}

// The stats list: ring left, bold lead-in + sentence right, the
// clinical-studies footnote under the list, and the section's own
// call-to-action button (the page's verbatim text) after it.
export function StatsRings({
  form,
  accent,
}: {
  form: CloneForm;
  accent: string;
}) {
  const stats = form.stats.filter((s) => s.value.trim());
  return (
    <div data-stats-rings>
      {stats.map((s, i) => {
        const pct = Number.parseFloat(s.value.replace(/[^0-9.]/g, ""));
        const label = s.label.trim();
        const colon = label.indexOf(":");
        const title = colon > 0 ? label.slice(0, colon + 1) : "";
        const rest = colon > 0 ? label.slice(colon + 1).trim() : label;
        return (
          <div key={i} className="mb-[18px] flex items-center gap-[18px]">
            <div className="flex-none">
              <StatRing pct={Number.isFinite(pct) ? pct : 0} accent={accent} />
            </div>
            <p className="m-0 text-base leading-relaxed text-[#39424d]">
              {title && (
                <strong className="text-[#1c1c1e]">{title} </strong>
              )}
              {rest}
            </p>
          </div>
        );
      })}
      <p className="mt-1 text-[13px] text-[#5b6672]">
        * Results according to clinical/consumer studies.
      </p>
      {form.statsCta?.trim() && (
        <div className="mt-[18px] text-center">
          <a
            href="#"
            onClick={(e) => e.preventDefault()}
            className="inline-block rounded-full px-8 py-3 font-extrabold text-white"
            style={{ background: accent }}
          >
            {form.statsCta.trim()}
          </a>
        </div>
      )}
    </div>
  );
}

// The comparison table as the sample's CARD: rounded corners, the
// criteria column solid accent-orange with white bold text, the
// brand header an orange pill carrying the wordmark (or logo), the
// rival header plain, green ✓ / dark ✕ centred. The first column's
// header cell is blank on the sample.
export function ComparisonCard({
  form,
  accent,
}: {
  form: CloneForm;
  accent: string;
}) {
  const parsedRows = (form.comparisonRows ?? []).filter((r) => r.label.trim());
  const rival = form.comparisonRival?.trim() || "Regular";
  const feats = form.features.filter((f) => f.title.trim()).slice(0, 7);
  const rows =
    parsedRows.length > 0
      ? parsedRows.map((r) => ({ label: r.label, ours: r.ours, theirs: r.theirs }))
      : feats.map((f) => ({ label: f.title, ours: true, theirs: false }));
  const mark = (yes: boolean) =>
    yes ? (
      <span className="text-lg font-extrabold text-[#53af01]">✓</span>
    ) : (
      <span className="text-lg font-extrabold text-[#121212]">✗</span>
    );
  return (
    <div
      data-comparison-card
      className="overflow-hidden rounded-[20px] border border-[#e6eaee] bg-white shadow-sm"
    >
      <table className="w-full border-collapse text-[15px]">
        <thead>
          <tr>
            <th className="p-3 text-left"></th>
            <th className="p-2.5 text-center">
              <span
                className="inline-block rounded-lg px-4 py-1 font-extrabold text-white"
                style={{ background: accent }}
              >
                {form.logoUrl.trim() ? (
                  <img
                    src={form.logoUrl}
                    alt={form.brand || "Brand"}
                    className="inline-block h-[26px] w-auto max-w-[150px] object-contain align-middle"
                    loading="lazy"
                  />
                ) : (
                  form.brand || "Ours"
                )}
              </span>
            </th>
            <th className="p-3 text-center font-extrabold">{rival}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td
                className="border-b border-white/35 px-3.5 py-3 font-bold text-white"
                style={{ background: accent }}
              >
                {r.label}
              </td>
              <td className="border-b border-[#eef1f4] p-3 text-center">
                {mark(r.ours)}
              </td>
              <td className="border-b border-[#eef1f4] p-3 text-center">
                {mark(r.theirs)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// The sample's eBook card: black "eBook" badge overlapping the top
// centre, an orange header band with a curved bottom edge holding
// the white title, the FREE line, the orange-check list and a
// full-width orange CLAIM OFFER button.
export function EbookCard({
  form,
  accent,
}: {
  form: CloneForm;
  accent: string;
}) {
  const points = (form.ebookPoints ?? []).filter((p) => p.trim());
  return (
    <div
      data-ebook-card
      className="relative mx-auto mt-3.5 max-w-[430px] rounded-[18px] bg-white px-[22px] pb-[22px] text-left shadow-[0_10px_34px_rgba(16,24,40,0.16)]"
    >
      <span className="absolute -top-[13px] left-1/2 -translate-x-1/2 rounded-lg bg-[#111] px-4 py-1 text-sm font-extrabold text-white">
        eBook
      </span>
      <div
        className="-mx-[22px] px-[22px] pb-[34px] pt-[30px] text-center"
        style={{
          background: accent,
          borderRadius: "0 0 50% 50% / 0 0 26px 26px",
        }}
      >
        <h3
          data-editor-block="ebook:title"
          className="m-0 text-[23px] font-extrabold leading-tight text-white"
        >
          {form.ebookTitle}
        </h3>
      </div>
      <p className="mt-4 text-center text-[17px] text-[#1c1c1e]">
        <strong className="text-[19px]">FREE</strong> with every purchase
      </p>
      {points.length > 0 && (
        <ul className="my-3.5 space-y-2 p-0" style={{ listStyle: "none" }}>
          {points.map((pt, i) => (
            <li
              key={i}
              className="flex items-start gap-2.5 text-base text-[#1c1c1e]"
            >
              <span
                aria-hidden
                className="text-lg font-black leading-snug"
                style={{ color: accent }}
              >
                ✓
              </span>
              <span>{pt}</span>
            </li>
          ))}
        </ul>
      )}
      <a
        href="#"
        onClick={(e) => e.preventDefault()}
        className="block rounded-[10px] py-3.5 text-center font-extrabold tracking-wide text-white"
        style={{ background: accent }}
      >
        CLAIM OFFER
      </a>
    </div>
  );
}

// Page header strip, modelled on the sample page's own header: a
// simple row at the very top of the cloned page — menu icon on the
// left, the store logo CENTERED (the uploaded logo image when one is
// set; the brand name as bold text when it is not — never a broken
// frame), search + cart icons on the right. It is page chrome, not a
// module: Preview renders it above every module (right under the
// announcement marquee when that module renders first), in the
// compact preview, the full-page preview and the editor canvas alike.
function PageHeader({ form, accent }: { form: CloneForm; accent: string }) {
  const logo = form.logoUrl.trim();
  const iconCls = "block h-[22px] w-[22px] shrink-0 text-[#1c1c1e]";
  return (
    <div
      data-page-header
      className="flex items-center justify-between gap-3 border-b border-[#e6eaee] bg-white px-4 py-2.5"
    >
      <span aria-hidden className="flex w-16 items-center">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          className={iconCls}
        >
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
      </span>
      <span className="flex min-w-0 flex-1 items-center justify-center">
        {logo ? (
          <img
            src={logo}
            alt={form.brand || "Store logo"}
            data-brand-logo
            className="block h-9 w-auto max-w-[220px] object-contain"
            loading="lazy"
          />
        ) : (
          <span
            data-brand-logo-text
            className="truncate text-lg font-extrabold leading-tight"
            style={{ color: accent }}
          >
            {form.brand || "Brand"}
          </span>
        )}
      </span>
      <span aria-hidden className="flex w-16 items-center justify-end gap-3.5">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          className={iconCls}
        >
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.8-3.8" />
        </svg>
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={iconCls}
        >
          <path d="M6 8h15l-1.5 9h-12z" />
          <path d="M6 8 5.2 3.8A1 1 0 0 0 4.2 3H2" />
          <circle cx="9" cy="20" r="1.4" />
          <circle cx="17" cy="20" r="1.4" />
        </svg>
      </span>
    </div>
  );
}

export function Preview({
  form,
  modules,
  opts,
  full = false,
  editorSelected,
  editorInline,
}: {
  form: CloneForm;
  modules: ModuleState[];
  opts: ExportOptions;
  full?: boolean;
  // Visual-editor mode: when this prop is present (null = nothing
  // selected yet), every rendered module is wrapped in a clickable
  // unit carrying data-editor-unit, and the selected unit gets a
  // strong outline + a label chip. Sub-blocks inside the buy box and
  // the FAQ rows carry data-editor-block attributes (always rendered,
  // inert outside the editor) so the editor can select them by click
  // delegation. Rendering is otherwise identical.
  editorSelected?: string | null;
  // Inline on-canvas text editing state (visual editor only).
  editorInline?: InlineEditState | null;
}) {
  const accent = normalizeHex(form.accentHex, "#E4571D");
  const nonEmpty = (s: string) => s.trim().length > 0;
  const blocks: ReactNode[] = [];
  // Parallel to `blocks`: which module produced each rendered block
  // (every switch case below pushes at most one block). Only used to
  // wrap blocks as selectable units in visual-editor mode.
  const blockIds: string[] = [];
  // Per-module "Kiểu section" settings (background + vertical padding
  // + text alignment) applied to every module's section wrapper.
  const S = (id: string): CSSProperties => {
    const st = moduleStyleFor(form, id);
    return {
      backgroundColor: st.bg || undefined,
      paddingTop: st.padTop,
      paddingBottom: st.padBottom,
      textAlign: st.align,
    };
  };
  // Section heading at the module's configured title size — the
  // desktop px in the full-page preview, the mobile px in the compact
  // one (defaults reproduce the sizes the layout hints produced).
  const H = ({ section, children }: { section: string; children: ReactNode }) => {
    // The tree's eye on the Heading sub-section hides the heading
    // on every surface (canvas, previews, exports).
    if (blockHidden(form, `${section}:heading`)) return null;
    // A hand-written code override for the Heading sub-section
    // replaces the generated heading outright.
    const codeOv = form.codeOverrides?.[`${section}:heading`];
    if (codeOv) {
      return (
        <div
          data-heading={section}
          dangerouslySetInnerHTML={{ __html: codeOv }}
        />
      );
    }
    const st = moduleStyleFor(form, section);
    // The Heading sub-section's own text (edited in its panel) wins
    // over the copy the module derives.
    const textOv = form.moduleHeadings?.[section]?.trim();
    if (textOv) children = textOv;
    const px = full ? st.titlePxDesktop : st.titlePxMobile;
    // Highlight colour (Title group in the editor): the product or
    // brand name inside the heading renders in the highlight colour,
    // like Blocky's bold-word highlight.
    let content: ReactNode = children;
    const hl = st.highlightColor?.trim();
    // The analyzer's heading record wins over every local
    // heuristic: the heading renders as the record's segments —
    // base runs plus each highlight span in its OWN resolved
    // colour/style, re-anchored onto the current text (the user
    // may have edited it). The editor's highlight colour, when
    // set, still overrides span colours.
    const record = headingRecordFor(form, section);
    const recordSegs =
      record && typeof children === "string"
        ? headingSegmentsFor(form, section, children)
        : null;
    if (recordSegs && recordSegs.some((s) => s.span)) {
      content = (
        <>
          {recordSegs.map((seg, i) => {
            if (!seg.span) return <Fragment key={i}>{seg.text}</Fragment>;
            const sp = seg.span;
            const spanStyle: CSSProperties = sp.gradient
              ? {
                  backgroundImage: sp.gradient,
                  WebkitBackgroundClip: "text",
                  backgroundClip: "text",
                  color: "transparent",
                }
              : {
                  color: hl || sp.color || accent,
                  backgroundColor: sp.background || undefined,
                };
            if (sp.weight > 0 && sp.weight !== (st.titleWeight ?? 800)) {
              spanStyle.fontWeight = sp.weight;
            }
            if (sp.italic) spanStyle.fontStyle = "italic";
            return (
              <span key={i} style={spanStyle}>
                {seg.text}
              </span>
            );
          })}
        </>
      );
    } else {
    // The segment the source page itself highlighted (extracted
    // deterministically from its heading markup) wins over every
    // local heuristic: exactly that phrase renders in the accent.
    const extractedSeg =
      typeof children === "string"
        ? splitHeadingHighlight(children, headingHighlightFor(form, section))
        : null;
    if (extractedSeg) {
      content = (
        <>
          {extractedSeg[0]}
          <span style={{ color: hl || accent }}>{extractedSeg[1]}</span>
          {extractedSeg[2]}
        </>
      );
    } else if (
      section === "ebook" &&
      typeof children === "string" &&
      children.startsWith("Free")
    ) {
      content = (
        <>
          <span style={{ color: hl || accent }}>Free</span>
          {children.slice(4)}
        </>
      );
    } else if (hl && typeof children === "string") {
      const needle = [form.productName, form.brand]
        .map((s) => s.trim())
        .find((s) => s && children.includes(s));
      if (needle) {
        const parts = children.split(needle);
        content = parts.flatMap((part, i) =>
          i === 0
            ? [part]
            : [
                <span key={i} style={{ color: hl }}>
                  {needle}
                </span>,
                part,
              ],
        );
      }
    }
    }
    // Record typography the module style does not model: a fluid
    // source size keeps its original expression; letter-spacing,
    // text-transform and font family come from the record.
    const recTypo = recordTypographyCss(record);
    return (
      <h3
        data-heading={section}
        style={{
          fontSize: recTypo.fontSizeRaw ?? `${px}px`,
          // Heading weight + line-height ride on the module's style
          // (measured on the sample: 700 / 1.3 for its h0 section
          // headings); unset keeps the app's previous 800 / 1.2.
          fontWeight: st.titleWeight ?? 800,
          lineHeight: st.titleLineHeight ?? 1.2,
          letterSpacing: recTypo.letterSpacing,
          textTransform: recTypo.textTransform as CSSProperties["textTransform"],
          fontFamily: recTypo.fontFamily,
          color: st.titleColor?.trim() || undefined,
          // The Heading sub-section's own spacing (its panel's
          // top/bottom padding) separates it from the content below.
          marginTop: st.headPadTop != null ? st.headPadTop : undefined,
          marginBottom: st.headPadBottom != null ? st.headPadBottom : undefined,
        }}
      >
        {content}
      </h3>
    );
  };

  // FAQ placement, mirroring the source page: on Stepprs (and Dawn-
  // style pages generally) the FAQ accordion is a block INSIDE the
  // main product section's info column, under the buy buttons — not
  // a standalone section. So on desktop (full mode), when the FAQ
  // module sits in the buy-box cluster — only the other in-main
  // constructs (sticky bar, cross-sell card) between it and Main
  // Product — the FAQ section renders inside the buy column and no
  // separate FAQ block is emitted. (Strict adjacency was the old
  // rule and silently never fired on pages whose cluster carries
  // those blocks, leaving the FAQ as a section under the buy box.)
  // On mobile (compact mode) it keeps stacking full-width after the
  // buy box, as the sample stacks it. Module order data is
  // untouched — this is purely a rendering splice.
  const enabledIds = modules.filter((m) => m.enabled).map((m) => m.id);
  // The buy-box cluster anchors on the Gallery + Product Details
  // pair: the cluster starts after BOTH sections (the nesting
  // slices below run from the pair's last position).
  const pairIdxs = ["gallery", "product_details"]
    .map((id) => enabledIds.indexOf(id))
    .filter((i) => i >= 0);
  const mainOrderIdx =
    pairIdxs.length > 0 ? Math.max(...pairIdxs) : -1;
  const faqOrderIdx = enabledIds.indexOf("faq");
  const faqNested =
    full &&
    mainOrderIdx >= 0 &&
    faqOrderIdx > mainOrderIdx &&
    enabledIds
      .slice(mainOrderIdx + 1, faqOrderIdx)
      .every((id) => ["sticky_bar", "upsell"].includes(id));

  // The FAQ section node, shared by its standalone placement and the
  // buy-column slot. `nested` drops the standalone section's outer
  // padding (the buy column already insets it) in favour of a top
  // margin under the buy buttons.
  const faqSection = (nested: boolean): ReactNode | null => {
    // Keep each row's index into form.faqs alongside the row so
    // the visual editor can select and edit exactly that row even
    // when earlier rows are empty and filtered out of the render.
    const faqs = form.faqs
      .map((f, i) => ({ f, i }))
      .filter(({ f }) => nonEmpty(f.q));
    if (faqs.length === 0) return null;
    // The tree's eye on FAQ → Content hides the rows, keeping the
    // heading (the Heading eye hides that too, independently).
    if (blockHidden(form, "faq:content")) {
      return (
        <section className={nested ? "mt-5" : "p-4"} style={S("faq")}>
          <div className="mb-2">
            <H section="faq">{headingTextFor(form, "faq")}</H>
          </div>
        </section>
      );
    }
    return (
      <section className={nested ? "mt-5" : "p-4"} style={S("faq")}>
        <div className="mb-2">
          <H section="faq">{headingTextFor(form, "faq")}</H>
        </div>
        {faqs.map(({ f, i }, pos) => {
          if (blockHidden(form, `faq:row-${i}`)) return null;
          return (
          <details
            key={i}
            open={form.faqOpenFirst === true && pos === 0 ? true : undefined}
            data-editor-block={`faq:row-${i}`}
            data-editor-label={`FAQ · Câu hỏi ${pos + 1}`}
            className="border-b border-[#e6eaee] py-2"
          >
            <summary className="flex cursor-pointer items-center gap-2 text-[15px] font-bold">
              <SlotIcon
                slot={f}
                color="#1c1c1e"
                filled
                fallback="check"
              />
              {editorInline?.spec === `faq:${i}:q` ? (
                <InlineInput
                  inline={editorInline}
                  className="min-w-0 flex-1 text-[15px] font-bold"
                />
              ) : (
                <span data-inline={`faq:${i}:q`}>{f.q}</span>
              )}
              {form.faqIconStyle === "plus" ? (
                <span aria-hidden className="ml-auto font-extrabold">+</span>
              ) : form.faqIconStyle === "caret" ? (
                <span aria-hidden className="ml-auto font-extrabold">▾</span>
              ) : null}
            </summary>
            <p className="mt-1 text-[15px] text-[#5b6672]">{f.a}</p>
          </details>
          );
        })}
      </section>
    );
  };
  // The slot handed to MainBlock in nested mode. In visual-editor
  // mode it carries its own data-editor-unit wrapper (with the same
  // selection outline + label chip the top-level flattening paints),
  // so the FAQ module stays selectable in place inside the column.
  const faqSlotNode = ((): ReactNode | undefined => {
    if (!faqNested) return undefined;
    // A hand-written code override replaces the generated section,
    // here in its buy-column slot as everywhere else.
    const faqOv = form.codeOverrides?.["faq"];
    const node = faqOv ? (
      <div dangerouslySetInnerHTML={{ __html: faqOv }} />
    ) : (
      faqSection(true)
    );
    if (node === null) return undefined;
    if (editorSelected === undefined) return node;
    const label = moduleLabelEnTree("faq");
    const sel = editorSelected === "faq";
    return (
      <div
        data-editor-unit="faq"
        className={`relative ${sel ? "csp-unit-selected" : ""}`}
      >
        {sel && (
          <span
            aria-hidden
            className="pointer-events-none absolute left-2 top-2 z-40 rounded-md bg-[#2563eb] px-2 py-0.5 text-[11px] font-bold leading-tight text-white shadow"
          >
            {label}
          </span>
        )}
        {node}
      </div>
    );
  })();

  // The testimonial carousel's splice mirrors the FAQ's: on the
  // sample the quotes are a block in the main product section's
  // tail — inside the buy column, after the FAQ — not a section
  // above the buy box (the carousel that renders there on the live
  // page is script-injected and is not the extracted quotes). When
  // the module order puts testimonials in the buy-box cluster
  // (only sticky_bar / upsell / faq between it and main), the full
  // preview slots it into the column; the module loop then skips
  // its standalone render. On mobile it keeps its place in the
  // stacking order, which matches the sample's column flow.
  const testimonialsIdx = enabledIds.indexOf("testimonials");
  const testimonialsNested =
    full &&
    mainOrderIdx >= 0 &&
    testimonialsIdx > mainOrderIdx &&
    enabledIds
      .slice(mainOrderIdx + 1, testimonialsIdx)
      .every((id) => ["sticky_bar", "upsell", "faq"].includes(id));
  const testimonialsSection = (nested: boolean): ReactNode | null => {
    const items = (form.testimonials ?? []).filter((t) => nonEmpty(t.text));
    if (items.length === 0) return null;
    // Content eye off: the heading stays, the carousel goes.
    if (blockHidden(form, "testimonials:content")) {
      if (!form.testimonialsHeading?.trim()) return null;
      return (
        <section
          className={nested ? "mt-5 rounded-xl p-4" : "p-4"}
          style={{ ...S("testimonials"), backgroundColor: accent }}
        >
          <div className="mb-3 text-center text-white">
            <H section="testimonials">{form.testimonialsHeading.trim()}</H>
          </div>
        </section>
      );
    }
    return (
      <section
        className={nested ? "mt-5 rounded-xl p-4" : "p-4"}
        style={{ ...S("testimonials"), backgroundColor: accent }}
      >
        {form.testimonialsHeading?.trim() && (
          <div className="mb-3 text-center text-white">
            <H section="testimonials">{form.testimonialsHeading.trim()}</H>
          </div>
        )}
        <TestimonialCarousel form={form} accent={accent} />
      </section>
    );
  };
  const testimonialsSlotNode = ((): ReactNode | undefined => {
    if (!testimonialsNested) return undefined;
    const tstOv = form.codeOverrides?.["testimonials"];
    const node = tstOv ? (
      <div dangerouslySetInnerHTML={{ __html: tstOv }} />
    ) : (
      testimonialsSection(true)
    );
    if (node === null) return undefined;
    if (editorSelected === undefined) return node;
    const label = moduleLabelEnTree("testimonials");
    const sel = editorSelected === "testimonials";
    return (
      <div
        data-editor-unit="testimonials"
        className={`relative ${sel ? "csp-unit-selected" : ""}`}
      >
        {sel && (
          <span
            aria-hidden
            className="pointer-events-none absolute left-2 top-2 z-40 rounded-md bg-[#2563eb] px-2 py-0.5 text-[11px] font-bold leading-tight text-white shadow"
          >
            {label}
          </span>
        )}
        {node}
      </div>
    );
  })();

  // Cross-sell placement, same construct: on the sample the
  // cross-sell card is a block INSIDE the buy column (under the
  // payment row, above the FAQ), not a full-width section under the
  // buy box. The card nests whenever it sits anywhere inside the
  // buy-box cluster — from right after the Gallery (even dragged
  // between Gallery and Product Details) through the cluster tail —
  // because the buy box renders as one unit and the card's home is
  // the buy column. Only the pair itself and the sticky bar may sit
  // between the Gallery and the card for the nesting to hold.
  const galleryIdx = enabledIds.indexOf("gallery");
  const upsellIdx = enabledIds.indexOf("upsell");
  const upsellNested =
    full &&
    galleryIdx >= 0 &&
    upsellIdx > galleryIdx &&
    enabledIds
      .slice(galleryIdx + 1, upsellIdx)
      .every((id) => ["product_details", "sticky_bar"].includes(id));
  const upsellCard = (nested: boolean): ReactNode | null => {
    if (!nonEmpty(form.upsellTitle ?? "")) return null;
    // The card IS the module's content (its title lives inside it),
    // so the Content eye hides the whole card.
    if (blockHidden(form, "upsell:content")) return null;
    const card = (
      <div
        className="flex items-center gap-4 rounded-xl border p-3"
        style={{ borderColor: "#ffd9bd", background: "#fff5ee" }}
      >
        {form.upsellImage?.trim() ? (
          <img
            src={form.upsellImage}
            alt={form.upsellTitle ?? ""}
            data-replace-image="upsell"
            className="block w-24 shrink-0 rounded-lg object-cover"
            style={{ aspectRatio: "2/3" }}
            loading="lazy"
          />
        ) : (
          opts.showImageFrames && (
            <div className="w-24 shrink-0">
              <Frame label="Upsell: Product image" ratio="2/3" />
            </div>
          )
        )}
        <div className="min-w-0">
          {form.upsellBadge?.trim() && (
            <p
              data-upsell-badge
              className="mb-1 inline-block rounded-full px-2.5 py-[5px] text-[10px] font-bold uppercase leading-none tracking-[0.8px] text-white"
              style={{ background: accent }}
            >
              {form.upsellBadge.trim()}
            </p>
          )}
          <h4
            data-editor-block="upsell:title"
            className="text-[17px] font-extrabold leading-snug"
          >
            {form.upsellTitle}
          </h4>
          {form.upsellText?.trim() && (
            <p
              data-editor-block="upsell:text"
              className="mt-0.5 text-[15px] text-[#5b6672]"
            >
              {form.upsellText}
            </p>
          )}
          {form.upsellCta?.trim() && (
            <span
              className="mt-1.5 inline-block font-bold"
              style={{ color: accent }}
            >
              {form.upsellCta}
            </span>
          )}
        </div>
      </div>
    );
    return nested ? (
      <div className="mt-5">{card}</div>
    ) : (
      <section className="p-4" style={S("upsell")}>
        {card}
      </section>
    );
  };
  const upsellSlotNode = ((): ReactNode | undefined => {
    if (!upsellNested) return undefined;
    const upsOv = form.codeOverrides?.["upsell"];
    const node = upsOv ? (
      <div dangerouslySetInnerHTML={{ __html: upsOv }} />
    ) : (
      upsellCard(true)
    );
    if (node === null) return undefined;
    if (editorSelected === undefined) return node;
    const label = upsellTreeLabel(form);
    const sel = editorSelected === "upsell";
    return (
      <div
        data-editor-unit="upsell"
        className={`relative ${sel ? "csp-unit-selected" : ""}`}
      >
        {sel && (
          <span
            aria-hidden
            className="pointer-events-none absolute left-2 top-2 z-40 rounded-md bg-[#2563eb] px-2 py-0.5 text-[11px] font-bold leading-tight text-white shadow"
          >
            {label}
          </span>
        )}
        {node}
      </div>
    );
  })();

  // NO description-bullet block exists anymore — at any position,
  // on any surface (user ruling 2026-11-26, applied at the
  // analysis/assembly level): a fresh analysis keeps the raw
  // description bullets in the draft's data (descriptionPoints,
  // product content) but they are never assembled into a rendered
  // module — not in the buy column, not as a standalone section.
  // The block is gone from the block model itself
  // (detailsBlockPresent("description") is always false), so no
  // renderer can bring it back.

  // Marquee strips: the trust_marquee module's own strip, and —
  // at the positions the analyzer anchored from the source page —
  // every repeated strip (form.marqueeAfter / marqueeBefore). One
  // renderer for all of them: the page's own announcement messages
  // win when captured; the derived guarantee/shipping/checkout
  // items are the fallback.
  const marqueeCaptured = (form.marqueeItems ?? [])
    .map((x) => x.trim())
    .filter(nonEmpty);
  const marqueeItemsList =
    marqueeCaptured.length > 0
      ? marqueeCaptured
      : [
          form.guaranteeDays
            ? `${form.guaranteeDays}-Day Money-Back Guarantee`
            : "",
          form.shippingNote,
          "Secure Checkout",
          form.stats[0]?.value
            ? `${form.stats[0].value} ${form.stats[0].label}`
            : "",
        ].filter(nonEmpty);
  const marqueeNode = (key: string): ReactNode | null => {
    if (marqueeItemsList.length === 0) return null;
    const seq = [...marqueeItemsList, ...marqueeItemsList];
    return (
      <div
        key={key}
        data-marquee-strip
        className="overflow-hidden bg-[#111] py-2 text-white"
        style={S("trust_marquee")}
      >
        <div className="csp-marquee-track flex w-max gap-8 whitespace-nowrap text-[13px] font-semibold">
          {seq.map((t, i) => (
            <span key={i}>• {t}</span>
          ))}
        </div>
      </div>
    );
  };

  for (const mod of modules) {
    if (!mod.enabled) continue;
    const blockStart = blocks.length;
    // A hand-written code override replaces the module's whole
    // generated section in the canvas and previews, exactly as in
    // the exports. The buy-box pair (handled inside MainBlock) and
    // the modules slotted into the buy column (their slot builders
    // check the override themselves) are exempt from the shortcut.
    const modOv = form.codeOverrides?.[mod.id];
    const slotHandled =
      (mod.id === "faq" && faqNested) ||
      (mod.id === "testimonials" && testimonialsNested) ||
      (mod.id === "upsell" && upsellNested);
    const overrideApplies =
      !!modOv &&
      mod.id !== "gallery" &&
      mod.id !== "product_details" &&
      !slotHandled;
    // The tree's Content eye (2026-11-27): for modules whose body
    // is not built by a dedicated builder (FAQ / testimonials /
    // upsell handle their own Content state; the buy-box pair
    // handles it inside MainBlock), a hidden Content leaves only
    // the module's heading on the page.
    const contentHiddenApplies =
      !overrideApplies &&
      !slotHandled &&
      !["gallery", "product_details", "faq", "testimonials", "upsell"].includes(
        mod.id,
      ) &&
      blockHidden(form, `${mod.id}:content`);
    switch (
      overrideApplies
        ? "__code_override__"
        : contentHiddenApplies
          ? "__content_hidden__"
          : mod.id
    ) {
      case "__content_hidden__": {
        const ht = headingTextFor(form, mod.id);
        if (ht.trim()) {
          blocks.push(
            <section key={mod.id} className="p-4" style={S(mod.id)}>
              <div className="mb-2">
                <H section={mod.id}>{ht}</H>
              </div>
            </section>,
          );
        }
        break;
      }
      case "__code_override__": {
        blocks.push(
          <div
            key={mod.id}
            dangerouslySetInnerHTML={{ __html: modOv as string }}
          />,
        );
        break;
      }
      case "gallery":
      case "product_details": {
        // The buy box renders ONCE, at the position of whichever of
        // the Gallery / Product Details pair comes first.
        const firstBuy = enabledIds.find(
          (id) => id === "gallery" || id === "product_details",
        );
        if (mod.id !== firstBuy) break;
        // Remount when the image set changes so gallery/selection state
        // starts fresh for each newly loaded clone.
        const galleryKey = galleryImages(form)
          .map((im) => im.url)
          .join("|");
        blocks.push(
          <MainBlock
            key={`buybox:${galleryKey}`}
            form={form}
            opts={opts}
            accent={accent}
            full={full}
            inline={editorInline}
            faqSlot={faqSlotNode}
            testimonialsSlot={testimonialsSlotNode}
            upsellSlot={upsellSlotNode}
          />,
        );
        break;
      }
      case "trust_marquee": {
        const n = marqueeNode("marquee");
        if (n) blocks.push(n);
        break;
      }
      case "promo_banner": {
        const promo = form.promoImage?.trim();
        if (!promo) break;
        blocks.push(
          <section key="promo_banner" className="p-4" style={S("promo_banner")}>
            <img
              src={promo}
              alt={form.promoAlt ?? ""}
              data-replace-image="promo_banner"
              className="block w-full rounded-xl object-cover"
              style={{ aspectRatio: "5/1" }}
              loading="lazy"
            />
          </section>,
        );
        break;
      }
      case "testimonials": {
        // Slotted into the buy column (see testimonialsSlotNode
        // above) when the module sits in the buy-box cluster.
        if (testimonialsNested) break;
        const node = testimonialsSection(false);
        if (node === null) break;
        blocks.push(<Fragment key="testimonials">{node}</Fragment>);
        break;
      }
      case "upsell": {
        // Slotted into the buy column (see upsellSlotNode above)
        // when the module sits in the buy-box cluster.
        if (upsellNested) break;
        const node = upsellCard(false);
        if (node === null) break;
        blocks.push(<Fragment key="upsell">{node}</Fragment>);
        break;
      }
      case "countdown": {
        const cdTier = form.countdownRenderTier ?? 0;
        if (cdTier === 1 || cdTier === 3) {
          // Universal Countdown Cloning: Tier 1 renders the REAL
          // ticking timer from the cloned model; Tier 3 renders the
          // diagnostic card (never a fake timer). The verbatim
          // urgency line still shows under it when it is not the
          // timer's own heading.
          const model = countdownModelFromForm(form);
          const urgency = (form.urgencyText ?? "").trim();
          blocks.push(
            <section key="countdown" className="p-4" style={S("countdown")}>
              {cdTier === 3 ? (
                <CountdownDiagnosticCard model={model} />
              ) : (
                <CountdownRenderer model={model} instanceId="preview" />
              )}
              {urgency &&
                urgency.toLowerCase() !==
                  (model.heading_text ?? "").toLowerCase() && (
                  <p className="mt-2 text-center text-[15px] font-extrabold uppercase tracking-wide">
                    {urgency}
                  </p>
                )}
            </section>,
          );
          break;
        }
        // Tier 0 / unset: LEGACY rendering, unchanged — the app
        // slot placeholder + the verbatim urgency line, so drafts
        // saved before the countdown wiring render identically.
        if (!nonEmpty(form.urgencyText ?? "") && !form.hasCountdown) break;
        blocks.push(
          <section key="countdown" className="p-4" style={S("countdown")}>
            <div className="rounded-xl bg-[#111] px-4 py-3 text-center text-white">
              {form.hasCountdown && (
                <p
                  data-countdown-slot
                  className="mx-auto mb-1.5 w-fit rounded-md border border-dashed border-[#8b96a3] px-2 py-0.5 text-[11px] font-semibold text-[#c9d1d9]"
                >
                  Countdown timer — app block
                </p>
              )}
              {form.urgencyText?.trim() && (
                <p className="text-[15px] font-extrabold uppercase tracking-wide">
                  {form.urgencyText.trim()}
                </p>
              )}
            </div>
          </section>,
        );
        break;
      }
      case "generic_block": {
        // Wave 0 Tier 2 generic capture: each preserved region's
        // HTML was sanitized at capture time and is purified AGAIN
        // here (the bundle Tier 2 rule — never render raw).
        const entries = genericBlocksFor(form);
        if (entries.length === 0) break;
        blocks.push(
          <section key="generic_block" className="p-4" style={S("generic_block")}>
            {entries.map((g, i) => (
              <div
                key={g.id || i}
                className="csp-generic-scope"
                data-generic-block={g.id || undefined}
                dangerouslySetInnerHTML={{ __html: purifyBundleHtml(g.html) }}
              />
            ))}
          </section>,
        );
        break;
      }
      case "ugc": {
        const ugcImgs = (form.ugcImages ?? []).filter((im) =>
          nonEmpty(im.url),
        );
        if (ugcImgs.length === 0) break;
        blocks.push(
          <section key="ugc" className="p-4" style={S("ugc")}>
            {form.ugcHeading?.trim() && (
              <div className="mb-3">
                <H section="ugc">{form.ugcHeading.trim()}</H>
              </div>
            )}
            <UgcSlider form={form} full={full} />
          </section>,
        );
        break;
      }
      case "sticky_bar": {
        // Synced with the real sticky-ATC module (build 10
        // Round 2/3): the same full-width strip — square thumb,
        // name line, price + compare-at + badge line, constant-
        // label buy button with the shared hooks. The canvas
        // keeps the bar visible and sticky at the preview's
        // bottom edge (an editing surface must be able to select
        // it); the scroll show/hide behaviour lives on the
        // standalone surfaces (export.ts IntersectionObserver).
        const thumb = galleryImages(form)[0];
        const compare = (form.compareAtPrice ?? "").trim();
        const badge = (form.priceBadge ?? "").trim();
        blocks.push(
          <div
            key="sticky_bar"
            data-sticky-bar
            data-sticky-atc
            className="sticky bottom-0 z-30 flex items-center gap-3 border-t border-[#d5dbe1] bg-white/95 px-4 py-2.5 shadow-[0_-6px_24px_rgba(0,0,0,0.14)]"
          >
            {thumb && (
              <img
                src={thumb.url}
                alt=""
                className="h-11 w-11 shrink-0 rounded-lg object-cover"
                loading="lazy"
              />
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14px] font-bold">
                {form.productName}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {form.price && (
                  <span className="font-extrabold" style={{ color: accent }}>
                    {money(form, form.price)}
                  </span>
                )}
                {compare && (
                  <span className="text-[13px] text-[#8a94a0] line-through">
                    {money(form, compare)}
                  </span>
                )}
                {badge && (
                  <span
                    className="rounded-full px-2 py-0.5 text-[11px] font-extrabold text-white"
                    style={{ background: accent }}
                  >
                    {badge}
                  </span>
                )}
              </div>
            </div>
            <button
              type="button"
              data-sticky-atc-button
              className="shrink-0 rounded-full px-5 py-2.5 text-[14px] font-bold text-white"
              style={{ background: accent }}
            >
              {pageLabels(form).addToCart}
            </button>
          </div>,
        );
        break;
      }
      case "footer": {
        const cols = (form.footerColumns ?? []).filter(
          (c) => nonEmpty(c.heading) && c.links.length > 0,
        );
        if (!nonEmpty(form.footerNewsletter ?? "") && cols.length === 0)
          break;
        blocks.push(
          <footer key="footer" className="p-4" style={S("footer")}>
            {form.footerNewsletter?.trim() && (
              <div className="mb-4 border-b border-[#e6eaee] pb-4 text-center">
                <H section="footer">{form.footerNewsletter.trim()}</H>
                <form
                  className="mx-auto mt-2 flex max-w-[420px] gap-2"
                  onSubmit={(e) => e.preventDefault()}
                >
                  <label className="sr-only" htmlFor="csp-newsletter-email">
                    Email address
                  </label>
                  <input
                    id="csp-newsletter-email"
                    type="email"
                    placeholder="Email address"
                    className="min-w-0 flex-1 rounded-full border border-[#c9d1d9] px-4 py-2 text-[14px]"
                  />
                  <button
                    type="submit"
                    className="shrink-0 rounded-full px-4 py-2 text-[14px] font-bold text-white"
                    style={{ background: accent }}
                  >
                    Sign up
                  </button>
                </form>
              </div>
            )}
            {cols.length > 0 && (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                {cols.map((c, i) => (
                  <div key={i}>
                    <p className="text-[14px] font-extrabold">{c.heading}</p>
                    <ul className="mt-1.5 space-y-1">
                      {c.links.map((l, j) => (
                        <li key={j} className="text-[14px] text-[#5b6672]">
                          {l}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
            <p className="mt-4 text-[13px] text-[#8b96a3]">
              © {form.brand || "Brand"}
            </p>
          </footer>,
        );
        break;
      }
      case "intro": {
        const introHeading = form.introHeading?.trim() ?? "";
        if (!nonEmpty(form.tagline) && !introHeading) break;
        const vid = includedVideos(form)[0];
        const introImg = form.introImage.trim();
        // A decorative intro (assigned value = a video's poster
        // still) resolves to the video file behind the poster; it
        // renders as an ambient autoplay loop, never a still and
        // never a click-to-play player (user ruling, 2026-11-27).
        const introAmbient = ambientVideoForPoster(form, introImg);
        const introGif = form.introGif?.trim() ?? "";
        const introStyle = moduleStyleFor(form, "intro");
        // The intro media sits in the clone-wide AdaptiveMediaFrame:
        // full content width, aspect adapting to the media's own
        // format (the sample's intro frame is built from its square
        // video — padding-bottom: 100% — so the whole video shows;
        // the old fixed 16:9 frame centre-cropped it, which is what
        // the user reported as "video chưa full").
        // Media priority in the intro frame: the user's pasted GIF
        // (the intro GIF slot) wins over everything — it is an
        // explicit per-frame choice; then the assigned image/video;
        // then the extracted video; then the empty frame.
        const mediaNode = introGif ? (
          <AdaptiveMediaFrame
            frameName="intro"
            fallbackRatio="16/9"
            className="mt-3"
          >
            {({ onImage }) => (
              <img
                src={introGif}
                alt={form.tagline}
                data-intro-gif
                data-replace-image="intro"
                onLoad={onImage}
                className="absolute inset-0 block h-full w-full object-cover"
                loading="lazy"
              />
            )}
          </AdaptiveMediaFrame>
        ) : introImg ? (
          isVideoMediaUrl(introImg) ? (
            <SourceVideo
              form={form}
              src={introImg}
              poster={form.introPoster}
              frameName="intro"
              accent={accent}
            />
          ) : introAmbient ? (
            // Decorative media whose underlying file is a VIDEO
            // (the assigned value is its poster still): the ambient
            // construct — autoplay, muted, loop, playsInline, and
            // NO player chrome at all (no play button, no controls,
            // no control bar). The muted property is set on the
            // element itself so autoplay is allowed even where the
            // rendered attribute alone would not flip the property.
            <AdaptiveMediaFrame
              frameName="intro"
              fallbackRatio="16/9"
              posterUrl={introImg}
              className="mt-3"
            >
              {({ onVideo }) => (
                <video
                  ref={(el) => {
                    if (el) startAmbientVideo(el);
                  }}
                  src={introAmbient.src}
                  poster={introImg}
                  data-ambient-video="intro"
                  data-replace-image="intro"
                  autoPlay
                  muted
                  loop
                  playsInline
                  preload="auto"
                  onLoadedMetadata={onVideo}
                  className="absolute inset-0 block h-full w-full object-cover"
                />
              )}
            </AdaptiveMediaFrame>
          ) : (
            <AdaptiveMediaFrame
              frameName="intro"
              fallbackRatio="16/9"
              posterUrl={form.introPoster?.trim() || undefined}
              className="mt-3"
            >
              {({ onImage }) => (
                <img
                  src={introImg}
                  alt={form.tagline}
                  data-replace-image="intro"
                  onLoad={onImage}
                  className="absolute inset-0 block h-full w-full object-cover"
                  loading="lazy"
                />
              )}
            </AdaptiveMediaFrame>
          )
        ) : vid ? (
          vid.kind === "file" ? (
            <SourceVideo
              form={form}
              src={vid.url}
              poster={vid.poster}
              frameName="intro"
              accent={accent}
            />
          ) : (
            <div
              data-media-frame="intro"
              className="relative mt-3 w-full overflow-hidden rounded-lg bg-black"
              style={{ aspectRatio: "16/9" }}
            >
              <iframe
                src={videoEmbedUrl(vid.url, vid.kind)}
                title="Product video"
                className="absolute inset-0 block h-full w-full border-0"
                loading="lazy"
                allow="accelerometer; autoplay; encrypted-media; picture-in-picture"
                allowFullScreen
              />
            </div>
          )
        ) : (
          opts.showVideoFrame && (
            <div className="mt-3">
              <div
                data-plain-frame
                aria-label="Khung video 16:9"
                className="rounded-lg bg-[#232d3d]"
                style={{ aspectRatio: "16/9" }}
              />
            </div>
          )
        );
        // The intro section's own heading (extracted from the page,
        // e.g. "Walk Pain-Free") leads when the analysis captured
        // one; the tagline is the fallback for pages without one.
        // The section's own body text follows the heading.
        const headingNode =
          editorInline?.spec === "tagline" && !introHeading ? (
            <InlineInput
              inline={editorInline}
              editorBlock="intro:title"
              className="w-full font-extrabold leading-[1.2]"
              style={{
                fontSize: `${full ? introStyle.titlePxDesktop : introStyle.titlePxMobile}px`,
              }}
            />
          ) : (
            <div>
              <div
                data-inline={introHeading ? undefined : "tagline"}
                data-editor-block="intro:title"
              >
                <H section="intro">{introHeading || form.tagline}</H>
              </div>
              {form.introText?.trim() && (
                <p
                  data-editor-block="intro:text"
                  className="mt-2 text-base text-[#39424d]"
                >
                  {form.introText.trim()}
                </p>
              )}
            </div>
          );
        blocks.push(
          <section key="intro" className="p-4" style={S("intro")}>
            {full && introStyle.mediaSide !== "stack" ? (
              <div className="grid items-center gap-6 lg:grid-cols-2">
                {introStyle.mediaSide === "left" ? (
                  <>
                    <div className="[&>div]:mt-0">{mediaNode}</div>
                    <div>{headingNode}</div>
                  </>
                ) : (
                  <>
                    <div>{headingNode}</div>
                    <div className="[&>div]:mt-0">{mediaNode}</div>
                  </>
                )}
              </div>
            ) : (
              <>
                {headingNode}
                {mediaNode}
              </>
            )}
          </section>,
        );
        break;
      }
      case "difference": {
        // The module is ONLY its Heading section + the comparison
        // slider — exactly the sample's construct. (A previous build
        // also rendered Before/After bullet lists here; the sample
        // has no such block in this module — the "After" lines were
        // lifted from its separate benefits ticker and a "Before"
        // list was invented to match. The user ordered the block
        // removed entirely, data fields included.)
        blocks.push(
          <section key="difference" className="p-4" style={S("difference")}>
            <div className="mb-3">
              <H section="difference">
                {headingTextFor(form, "difference")}
              </H>
            </div>
            <BeforeAfterSlider form={form} opts={opts} accent={accent} />
          </section>,
        );
        break;
      }
      case "features": {
        const feats = form.features
          .map((f, orig) => ({ f, orig }))
          .filter(({ f }) => nonEmpty(f.title));
        if (feats.length === 0) break;
        blocks.push(
          <section key="features" className="p-4" style={S("features")}>
            {/* No section heading: on the sample the feature grid
                carries none — the "What Makes … So Special?" line is
                the COMPARISON section's own heading (it sits above
                the comparison table), so it renders there, from
                form.comparisonTitle, not here. */}
            {/* Tiles: ICON + TEXT by default (the sample's
                construct, same family as the buy box's trust row).
                When the analyzer extracted a real image-card grid,
                a tile carries its card's own photo instead of the
                icon — an extracted photo, never an invented frame.
                2 columns on narrow screens, 4 on desktop. */}
            <div
              className={
                full
                  ? "grid grid-cols-2 gap-x-3 gap-y-6 lg:grid-cols-4"
                  : "grid grid-cols-2 gap-x-3 gap-y-6"
              }
            >
              {feats.map(({ f, orig }) => (
                <div
                  key={orig}
                  data-feature-tile
                  className="flex flex-col items-center px-1 text-center"
                >
                  {f.image ? (
                    <img
                      src={f.image}
                      alt={f.title}
                      className="aspect-[4/3] w-full rounded-xl object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <SlotIcon
                      slot={{
                        icon: f.icon,
                        iconImage: "",
                        iconWidth: Math.max(30, f.iconWidth),
                      }}
                      color={accent}
                      filled
                      fallback="sparkle"
                    />
                  )}
                  {editorInline?.spec === `feature:${orig}:title` ? (
                    <InlineInput
                      inline={editorInline}
                      className="mt-2.5 w-full text-center font-bold"
                    />
                  ) : (
                    <h4
                      className="mt-2.5 font-bold"
                      style={{ fontSize: full ? 20 : 17 }}
                      data-inline={`feature:${orig}:title`}
                    >
                      {f.title}
                    </h4>
                  )}
                  <p
                    className="mt-1.5 text-[#5b6672]"
                    style={{ fontSize: full ? 16 : 15 }}
                  >
                    {f.text}
                  </p>
                </div>
              ))}
            </div>
          </section>,
        );
        break;
      }
      case "use_cases": {
        const cases = form.useCases.filter((u) => nonEmpty(u.label));
        if (cases.length === 0) break;
        blocks.push(
          <section key="use_cases" className="p-4" style={S("use_cases")}>
            <div className="mb-3">
              <H section="use_cases">{headingTextFor(form, "use_cases")}</H>
            </div>
            <UseCasesCarousel
              form={form}
              opts={opts}
              full={full}
              inline={editorInline}
              inEditor={editorSelected !== undefined}
            />
          </section>,
        );
        break;
      }
      case "reviews": {
        const revs = form.reviews.filter((r) => nonEmpty(r.text));
        if (revs.length === 0) break;
        // The profession-reviews carousel directly under the UGC
        // section. NO heading of its own (the sample has none — a
        // previous build rendered a mangled duplicate of the UGC
        // heading here) and no summary block: just the sample's
        // one-card-at-a-time carousel.
        blocks.push(
          <section key="reviews" className="p-4" style={S("reviews")}>
            <ReviewsCarousel form={form} accent={accent} />
          </section>,
        );
        break;
      }
      case "stats": {
        const stats = form.stats.filter((s) => nonEmpty(s.value));
        if (stats.length === 0) break;
        // The sample's results construct: the section's own heading,
        // then a vertical list of circular progress rings.
        blocks.push(
          <section key="stats" className="p-4" style={S("stats")}>
            {form.statsHeading?.trim() && (
              <div className="mb-3">
                <H section="stats">{form.statsHeading.trim()}</H>
              </div>
            )}
            <StatsRings form={form} accent={accent} />
          </section>,
        );
        break;
      }
      case "sale_banner": {
        // The bundle tiers live in exactly ONE home: the Bundle
        // block inside Product Details. This module is only the
        // bundle app's reserved slot — a plain banner carrying the
        // heading and the slot marker, NEVER a second listing of
        // the tier cards.
        blocks.push(
          <section key="sale_banner" className="p-4" style={S("sale_banner")}>
            <div
              data-bundle-app-slot="true"
              className="rounded-xl border-2 border-dashed p-5 text-center"
              style={{ borderColor: accent, background: "#fffaf6" }}
            >
              <h3 className="text-lg font-extrabold">
                {headingTextFor(form, "sale_banner") || "Bundle & Save"}{" "}
                <span
                  className="align-middle text-[11px] font-extrabold text-white"
                  style={{
                    background: accent,
                    padding: "3px 9px",
                    borderRadius: 999,
                  }}
                >
                  APP SLOT
                </span>
              </h3>
              <p className="mt-1 text-[13px] text-[#5b6672]">
                Reserved for a bundle app — the app renders the bundle
                picker here and handles pricing + checkout.
              </p>
            </div>
          </section>,
        );
        break;
      }
      case "comparison": {
        // The sample's comparison CARD (orange criteria column,
        // brand wordmark pill, centred marks). Rows parsed from the
        // page's own table win; feature-derived rows are the
        // fallback.
        const parsedRows = (form.comparisonRows ?? []).filter((r) =>
          nonEmpty(r.label),
        );
        const feats = form.features
          .filter((f) => nonEmpty(f.title))
          .slice(0, 7);
        if (parsedRows.length === 0 && feats.length === 0) break;
        blocks.push(
          <section key="comparison" className="p-4" style={S("comparison")}>
            <div className="mb-2">
              <H section="comparison">
                {form.comparisonTitle?.trim() ||
                  `${form.brand || "Ours"} vs. ${form.comparisonRival?.trim() || "Regular"}`}
              </H>
            </div>
            <ComparisonCard form={form} accent={accent} />
          </section>,
        );
        break;
      }
      case "expert": {
        if (!nonEmpty(form.expertQuote)) break;
        // Default layout (measured directly on the sample, mobile
        // ~514px AND desktop 1920px — the desktop re-measurement
        // confirmed the same single centered column, never a
        // split): the section heading first (centered), then the
        // doctor's photo (≈1:1; ~483×475px on mobile, ~610–650px
        // wide on desktop; the extracted photo itself is
        // 1420×1420), then the card's own sub-heading (when the
        // source card carries one), the quote and the doctor's
        // name below it, text centered — the column caps at 650px
        // so the desktop photo and quote land in the measured
        // ~610–650px band. The module's media-position setting can split it
        // into two columns in the full-page (desktop) preview
        // instead.
        const expertStyle = moduleStyleFor(form, "expert");
        const expertImg = form.expertImage.trim() ? (
          <img
            src={form.expertImage}
            alt={form.expertName || "Expert"}
            data-replace-image="expert"
            className="block w-full rounded-lg object-cover"
            style={{ aspectRatio: "1/1" }}
            loading="lazy"
          />
        ) : (
          opts.showImageFrames && (
            <Frame label="Expert: Expert photo" ratio="1/1" />
          )
        );
        const expertHeadingText =
          headingTextFor(form, "expert") || "See Why Experts Recommend Us";
        const expertRecord = headingRecordFor(form, "expert");
        const expertRecTypo = recordTypographyCss(expertRecord);
        const expertSegs = headingSegmentsFor(
          form,
          "expert",
          expertHeadingText,
        );
        const expertHeading = blockHidden(form, "expert:heading") ? null : (
          <h3
            className="font-extrabold leading-[1.2]"
            style={{
              fontSize:
                expertRecTypo.fontSizeRaw ??
                `${full ? expertStyle.titlePxDesktop : expertStyle.titlePxMobile}px`,
              fontWeight: expertStyle.titleWeight ?? undefined,
              lineHeight: expertStyle.titleLineHeight ?? undefined,
              color: expertStyle.titleColor?.trim() || undefined,
              letterSpacing: expertRecTypo.letterSpacing,
              textTransform:
                expertRecTypo.textTransform as CSSProperties["textTransform"],
              fontFamily: expertRecTypo.fontFamily,
            }}
          >
            {expertSegs.some((s) => s.span)
              ? expertSegs.map((seg, i) => {
                  if (!seg.span) {
                    return <Fragment key={i}>{seg.text}</Fragment>;
                  }
                  const sp = seg.span;
                  const spanStyle: CSSProperties = sp.gradient
                    ? {
                        backgroundImage: sp.gradient,
                        WebkitBackgroundClip: "text",
                        backgroundClip: "text",
                        color: "transparent",
                      }
                    : {
                        color:
                          expertStyle.highlightColor?.trim() ||
                          sp.color ||
                          accent,
                        backgroundColor: sp.background || undefined,
                      };
                  if (
                    sp.weight > 0 &&
                    sp.weight !== (expertStyle.titleWeight ?? 800)
                  ) {
                    spanStyle.fontWeight = sp.weight;
                  }
                  if (sp.italic) spanStyle.fontStyle = "italic";
                  return (
                    <span key={i} style={spanStyle}>
                      {seg.text}
                    </span>
                  );
                })
              : expertHeadingText}
          </h3>
        );
        const expertBody = (
          <>
            {form.expertSubheading?.trim() ? (
              <h4
                data-editor-block="expert:title"
                className="text-[17px] font-bold leading-snug"
              >
                {form.expertSubheading.trim()}
              </h4>
            ) : null}
            <blockquote
              data-editor-block="expert:text"
              className="mt-1 text-[15px] leading-relaxed text-[#39424d]"
            >
              “{form.expertQuote}”
            </blockquote>
            <p className="mt-1 text-[15px] font-bold">
              {form.expertName}
              {form.expertRole && (
                <span className="font-normal text-[#8b96a3]">
                  {" "}
                  · {form.expertRole}
                </span>
              )}
            </p>
          </>
        );
        const expertText = (
          <div>
            {expertHeading}
            {expertBody}
          </div>
        );
        blocks.push(
          <section key="expert" className="p-4" style={S("expert")}>
            {full && expertStyle.mediaSide !== "stack" ? (
              <div className="mx-auto grid w-full max-w-[900px] items-center gap-6 md:grid-cols-2">
                {expertStyle.mediaSide === "left" ? (
                  <>
                    <div>{expertImg}</div>
                    {expertText}
                  </>
                ) : (
                  <>
                    {expertText}
                    <div>{expertImg}</div>
                  </>
                )}
              </div>
            ) : (
              <div className="mx-auto w-full max-w-[650px] text-center">
                {expertHeading}
                <div className="mt-3">{expertImg}</div>
                <div className="mt-3">{expertBody}</div>
              </div>
            )}
          </section>,
        );
        break;
      }
      case "ebook": {
        if (!nonEmpty(form.ebookTitle)) break;
        // The sample's eBook section is RESPONSIVE (measured
        // directly at both widths). Mobile (~514px): the book cover
        // sits ABOVE the section heading, centered — cover
        // (~205×330px, ≈5:8) → the "Free eBook Offer" heading
        // ("Free" highlighted) → the intro line → the eBook CARD
        // below. Desktop (1920px): TWO columns inside a ~925px
        // centered section — the cover on the LEFT at ~165×270px
        // (same 5:8 frame), and the right column (~610px) holding
        // the heading, the intro line and the card under the text
        // at only ~290px wide.
        const ebookCover = (wClass: string) => (
          <div className={`${wClass} flex-none`}>
            {form.ebookImage.trim() ? (
              <img
                src={form.ebookImage}
                alt={form.ebookTitle}
                data-replace-image="ebook"
                className="block w-full rounded-lg object-cover"
                style={{ aspectRatio: "5/8" }}
                loading="lazy"
              />
            ) : (
              opts.showImageFrames && (
                <Frame label="eBook: eBook cover" ratio="5/8" />
              )
            )}
          </div>
        );
        const ebookHeading = (
          <div className="mb-1">
            <H section="ebook">
              {headingTextFor(form, "ebook") || "Free eBook Offer"}
            </H>
          </div>
        );
        const ebookIntro = form.ebookText.trim() ? (
          <p data-editor-block="ebook:text" className="mb-2 text-base text-[#39424d]">
            {form.ebookText}
          </p>
        ) : null;
        blocks.push(
          <section key="ebook" className="p-4" style={S("ebook")}>
            {full ? (
              <div className="mx-auto flex w-full max-w-[925px] items-start gap-8">
                {ebookCover("w-[165px]")}
                <div className="min-w-0 max-w-[610px] flex-1">
                  {ebookHeading}
                  {ebookIntro}
                  <div className="max-w-[290px]">
                    <EbookCard form={form} accent={accent} />
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div className="mb-3 flex justify-center">
                  {ebookCover("w-[205px]")}
                </div>
                {ebookHeading}
                {ebookIntro}
                <EbookCard form={form} accent={accent} />
              </>
            )}
          </section>,
        );
        break;
      }
      case "guarantee": {
        if (!nonEmpty(form.guaranteeDays) && !nonEmpty(form.shippingNote))
          break;
        blocks.push(
          <section
            key="guarantee"
            className="grid gap-2 p-4 sm:grid-cols-2"
            style={S("guarantee")}
          >
            {nonEmpty(form.guaranteeDays) && (
              <div className="rounded-xl border border-[#d5dbe1] p-3">
                <strong className="text-[15px]">
                  {form.guaranteeDays}-Day Money-Back Guarantee
                </strong>
                <p className="mt-0.5 text-[15px] text-[#5b6672]">
                  Love them or send them back for a full refund.
                </p>
              </div>
            )}
            {nonEmpty(form.shippingNote) && (
              <div className="rounded-xl border border-[#d5dbe1] p-3">
                <strong className="text-[15px]">Shipping &amp; Delivery</strong>
                <p className="mt-0.5 text-[15px] text-[#5b6672]">
                  {form.shippingNote}
                </p>
              </div>
            )}
          </section>,
        );
        break;
      }
      case "faq": {
        // Desktop + FAQ directly after Main Product: the section was
        // already slotted into the buy column (see faqSlotNode above)
        // — emit no standalone block. Every other arrangement keeps
        // the standalone full-width section here.
        if (faqNested) break;
        const node = faqSection(false);
        if (node === null) break;
        blocks.push(<Fragment key="faq">{node}</Fragment>);
        break;
      }
      case "cta": {
        if (!nonEmpty(form.ctaHeadline)) break;
        blocks.push(
          <section key="cta" className="p-4 text-center" style={S("cta")}>
            {editorInline?.spec === "ctaHeadline" ? (
              <InlineInput
                inline={editorInline}
                editorBlock="cta:title"
                className="w-full text-center font-extrabold"
                style={{
                  fontSize: `${full ? moduleStyleFor(form, "cta").titlePxDesktop : moduleStyleFor(form, "cta").titlePxMobile}px`,
                }}
              />
            ) : (
              <div data-inline="ctaHeadline" data-editor-block="cta:title">
                <H section="cta">{form.ctaHeadline}</H>
              </div>
            )}
            {form.ctaSubtext && (
              <p
                data-editor-block="cta:text"
                className="mt-1 text-[15px] text-[#5b6672]"
              >
                {form.ctaSubtext}
              </p>
            )}
            <button
              type="button"
              className="mt-3 rounded-full px-6 py-3 font-bold text-white"
              style={{ background: accent }}
            >
              {pageLabels(form).buyNow} — {form.price ? money(form, form.price) : ""}
            </button>
          </section>,
        );
        break;
      }
      default:
        break;
    }
    for (let k = blockStart; k < blocks.length; k++) blockIds[k] = mod.id;
  }

  // Splice the page header (logo strip) into the render flow at the
  // VERY TOP of the page: directly under the announcement marquee
  // only when that module produced the FIRST block (the sample
  // page's own arrangement — announcement bar, then header); when
  // the detected module order puts the marquee anywhere else, the
  // header still goes first so the logo is always at the top. It
  // carries the sentinel id "__header" so the editor-mode wrapper
  // below renders it raw — it is page chrome, not a selectable
  // module unit.
  const dispBlocks: ReactNode[] = [...blocks];
  const dispIds: string[] = [...blockIds];
  if (blocks.length > 0) {
    const marqueeIdx = blockIds.indexOf("trust_marquee");
    const at = marqueeIdx === 0 ? 1 : 0;
    dispBlocks.splice(at, 0, <PageHeader key="page-header" form={form} accent={accent} />);
    dispIds.splice(at, 0, "__header");
  }

  // Repeated marquee strips at their anchored positions (the
  // analyzer read every ticker instance's place on the source
  // page; the clone models exactly those places — no fixed count).
  if (
    marqueeItemsList.length > 0 &&
    modules.some((m) => m.id === "trust_marquee" && m.enabled)
  ) {
    const inserts: { at: number; key: string }[] = [];
    (form.marqueeAfter ?? []).forEach((anchorId, i) => {
      const idx = dispIds.lastIndexOf(anchorId);
      if (idx >= 0)
        inserts.push({ at: idx + 1, key: `mq-after-${anchorId}-${i}` });
    });
    (form.marqueeBefore ?? []).forEach((anchorId, i) => {
      const idx = dispIds.indexOf(anchorId);
      if (idx >= 0)
        inserts.push({ at: idx, key: `mq-before-${anchorId}-${i}` });
    });
    inserts
      .sort((a, b) => b.at - a.at)
      .forEach(({ at, key }) => {
        const node = marqueeNode(key);
        if (node) {
          dispBlocks.splice(at, 0, node);
          dispIds.splice(at, 0, "trust_marquee");
        }
      });
  }

  if (editorSelected !== undefined) {
    // Flatten blocks into unit wrappers. There is NO "+" insert
    // affordance between modules on the canvas — the user ordered
    // every one of those chips removed; adding a module happens
    // from the tree (its right-click menu / Add section button),
    // the Shopify way.
    const flat: ReactNode[] = [];
    dispBlocks.forEach((b, i) => {
      const id = dispIds[i] ?? "";
      if (id === "__header") {
        // Page chrome: rendered raw, never a selectable unit, and no
        // insert row hangs off it (inserts anchor to real modules).
        flat.push(b);
        return;
      }
      const label =
        id === "upsell"
          ? upsellTreeLabel(form)
          : (form.moduleLabels?.[id] ?? moduleLabelEnTree(id));
      const sel = editorSelected === id;
      flat.push(
        <div
          key={`u${i}`}
          data-editor-unit={id}
          className={`relative ${sel ? "csp-unit-selected" : ""}`}
        >
          {sel && (
            <span
              aria-hidden
              data-unit-label={id}
              className="pointer-events-none absolute left-2 top-2 z-40 rounded-md bg-[#2563eb] px-2 py-0.5 text-[11px] font-bold leading-tight text-white shadow"
            >
              {label}
            </span>
          )}
          {b}
        </div>,
      );
    });
    return (
      <div className="overflow-hidden rounded-xl bg-white text-[#1c1c1e]">
        {form.customCss?.trim() ? <style>{form.customCss}</style> : null}
        {flat.length > 0 ? (
          flat
        ) : (
          <p className="p-6 text-center text-sm text-[#8b96a3]">
            Chưa có module nào đang bật — bật lại module trong danh sách
            bên trái.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl bg-white text-[#1c1c1e]">
      {form.customCss?.trim() ? <style>{form.customCss}</style> : null}
      {dispBlocks.length > 0 ? (
        dispBlocks
      ) : (
        <p className="p-6 text-center text-sm text-[#8b96a3]">
          Chưa có module nào đang bật.
        </p>
      )}
    </div>
  );
}
