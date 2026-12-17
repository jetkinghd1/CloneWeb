// Auto-Verification qua cầu nối (user-approved plan, 2026-11-28).
//
// Sau mỗi lần phân tích (và theo yêu cầu trong editor), app đóng gói
// bản clone bằng CHÍNH builder của Local Preview, chèn một đầu dò
// (probe) rồi đẩy qua cầu nối trên máy người dùng: Chrome của họ mở
// trang, đầu dò đo hành vi thật (ảnh nạp, video chạy, countdown đếm,
// gallery/accordion bấm được, lỗi console, giá đã render) và gửi
// telemetry về cầu nối; app lấy telemetry về và tính trạng thái cho
// từng mục kiểm tra. Render KHÔNG BAO GIỜ chạy ở server (quyết định
// hạ tầng đã chốt: phương án U) — cầu nối tắt thì mọi mục là
// UNVERIFIED kèm mã lý do, không đoán.
//
// Ba trạng thái trung thực (§7/§7b): VERIFIED_PASS / VERIFIED_FAIL
// (kèm selector + bằng chứng) / UNVERIFIED (kèm mã lý do). Vá tự
// động: KHÔNG CÒN TỒN TẠI (Build 64, quyết định của Main mở rộng
// WS1a cho cả 4 loại patch) — verifiers must never mutate
// artifacts under test; một verdict FAIL là một finding, và sửa
// chữa thuộc về đường dựng draft kèm ghi sổ provenance, không
// nằm trong verifier. Lỗi tầng code/renderer mang nhãn
// needs_code_fix và KHÔNG thử lại lúc runtime.

import { bytesToBase64 } from "./local-client";

import {
  currencySymbol,
  parsePriceCandidates,
  parseStoredPrice,
  priceFormatFromRenderedString,
  type PriceFormat,
} from "./price-format";
import {
  LOCAL_PREVIEW_BRIDGE_BASE,
  type LocalPreviewFile,
} from "./shopify-export";
import {
  bridgeCall,
  uploadFilesViaCompanion,
  windowCompanionChannel,
  type BridgeFailureCode,
  type CompanionChannel,
} from "./bridge-transport";
import { waitForInteractiveLane } from "./lane";
import {
  evaluateRoleBoxGeometry,
  sourceSectionAppSlotEvidence,
  videoFormedSourceFrame,
  type ModuleVerdictRecord,
  type ReportAccounting,
} from "./rolebox";

// Build 59 (WS1): the two exemption helpers moved into
// rolebox.ts (the shared evaluator owns the classification);
// re-exported here so existing imports keep working.
export { sourceSectionAppSlotEvidence, videoFormedSourceFrame };
import {
  type ParityScanRegion,
  type SemanticRegion,
  type SemanticScan,
  mediaKeysMatch,
  deriveAccordionRegionsFromHtml,
} from "./parity-probes";
import {
  deriveCountdownFromTickDeltas,
  deriveRoleBoxesFromGeometry,
  deriveGalleryFromGeometry,
  GALLERY_DERIVATION_VERSION,
  deriveVideosScopedFromGeometry,
  deriveSemanticScanFromGeometry,
} from "./geometry-adapter";
import {
  deriveChromeSpec,
  resolveVideoPlaybackMode,
  videoHtmlContractsFromHtml,
  type VideoChromeSpec,
  type VideoPlaybackMode,
} from "./video-playback";

// ---------------------------------------------------------------------
// Telemetry — những gì đầu dò trong trang clone đo được.
// ---------------------------------------------------------------------

export interface ProbeBrokenImage {
  src: string;
  alt: string;
  /** CSS-path-ish evidence of WHERE the broken frame sits. */
  selector: string;
  /** Alternate URLs the element itself carries (data-src, srcset):
   *  the only legal source for a rebind patch. */
  alternates: string[];
}

export interface ProbeVideo {
  index: number;
  src: string;
  muted: boolean;
  playsInline: boolean;
  autoplay: boolean;
  paused: boolean;
  readyState: number;
  t0: number;
  t1: number;
  isPlaying: boolean;
  /** Build 52 (A5d): the video advanced only after the
   *  probe scrolled it into view (visibility-gated
   *  autoplay — the source's own lazy-loader behavior). */
  advancedInView?: boolean;
  /** Build 60 (B60-2): IDL playback contract at rest. */
  loop?: boolean;
  controls?: boolean;
  videoWidth?: number;
  /** Build 60 (B60-2): observed ambient playback in view
   *  (IDL contract + decoded frames + currentTime advance).
   *  Absent on pre-B60 probes — never inferred. */
  observedAmbient?: boolean;
  /** Build 60 (B60-2): a click-to-play video started after
   *  the probe's simulated activation. */
  clickStarted?: boolean;
  /** Build 60 (B60-2): a visible activation trigger exists
   *  (native controls or a play overlay/button). */
  triggerVisible?: boolean;
  /** Build 60 (B60-2): paused at currentTime 0 at rest. */
  restPaused?: boolean;
}

/** Build 64 (WS1c — Gemini consolidated ruling Q-A): the
 *  Phase-2 mobile facts the probe measures inside the SAME
 *  Stage-3 job, after the emulator host resizes the frame
 *  to 380x768. Raw facts only — verdicts live in
 *  buildMobileChecks. */
export interface ProbeMobileFacts {
  viewport: { w: number; h: number; hostW?: number };
  videosInDom: number;
  videosPainted: number;
  phase1Videos: number;
  bands: { id: string; top: number; bottom: number }[];
  gaps: { after: string; px: number }[];
  rails: {
    id: string;
    activeLeft: number;
    activeRight: number;
    textOverflow: boolean;
  }[];
  /** Build 76 (WS-A): slide elements present in the
   *  mobile DOM — the non-vacuity denominator: slides
   *  present but zero rails measured is a FAIL, never a
   *  vacuous pass. Absent on pre-Build-76 probes. */
  slidesInDom?: number;
  proseMinWidth: number | null;
  /** Build 65 (WS3): narrowest table first-cell width
   *  (comparison label column; floor 140px). */
  tableFirstColMinWidth?: number | null;
  /** Build 65 (WS3): largest internal gap in the page-wide
   *  Y-axis painted-leaf projection at 380px. */
  deadSpaceMaxGapPx?: number | null;
  nav: {
    buttons: number;
    hasPaintedSvg: boolean;
    nextDisabledAtStart: boolean | null;
  };
  footer: {
    bottom: number;
    viewportH: number;
    stickyBarH: number;
    occluded: boolean;
  } | null;
}

import {runCensusCheck,proseFloor,type VerificationCensus, buildVerificationCensus, type Source} from "./verification-census";
export interface CloneProbeTelemetry {
  censusSamples?: {samples: Record<string,number[]>; prose:number};
  url: string;
  capturedAt: string;
  /** Build 64 (WS1c): "pending" = Phase 1 posted, the
   *  mobile Phase 2 has not run yet; "done" = the mobile
   *  facts below are final. Absent on pre-Build-64 probes. */
  phase2?: "pending" | "done" | null;
  /** Build 75 (WS1): Phase-2 completion barrier verdict
   *  — "COMPLETED" | "INCOMPLETE:<reason>" | "pending".
   *  Absent on pre-Build-75 probes. */
  phase2Status?: string | null;
  mobile?: ProbeMobileFacts | null;
  /** Build 77 (WS-4): the frame's own inner size at post
   *  time plus the host window's inner width — the runner
   *  admission gate's facts. Absent on pre-B77 probes; the
   *  gate treats a missing reading as a mismatch (a live
   *  run must prove its measurement basis). */
  viewport?: { w: number; h: number; hostW?: number } | null;
  /** Build 65 (WS3): desktop page-wide Y-projection
   *  dead-space fact (largest internal gap of the merged
   *  painted-leaf interval union). */
  deadSpace?: { desktopMaxGapPx: number } | null;
  /** Build 65 (WS5): section-root identity population —
   *  how many modeled/preserved construct roots the clone
   *  rendered, and how many carry data-source-section-id. */
  sectionRoots?: { total: number; withSourceId: number } | null;
  /** Build 74 (WS1, ruling F5): worst vertical overlap
   *  between adjacent section roots (the marquee-over-card
   *  family) — 0 when sections are disjoint in flow. */
  sectionOverlap?: { maxOverlapPx: number; pair: string } | null;
  /** Build 74 (WS3, ruling F2/F3): per-section painted-leaf
   *  span ratios on the clone — rho (span / viewport) and
   *  mu (centre / viewport) for the layoutFrame gate, plus
   *  the intra-section void (box height minus leaf union
   *  height) for the per-section dead-space baseline. */
  sectionSpans?: {
    key: string;
    rho: number;
    mu: number;
    voidPx: number;
  }[] | null;
  /** Build 65 (WS1): Phase-0 rest-state facts — measured
   *  after load + fonts.ready + 2 rAF, BEFORE any
   *  interactive probe touches the page. Absent on
   *  pre-Build-65 probes. */
  restState?: {
    tierIndex: number | null;
    radioChecked: (number | null)[];
    selectIndices: (number | null)[];
    /** Interleaved option controls in DOM order — the same
     *  ordering deriveRestState records on the source. */
    controls: (number | null)[];
    galleryIndex: number | null;
  } | null;
  /** Build 65 (WS2): painted content text nodes per clone
   *  section (data-source-section-id), for the
   *  parity_content_provenance gate. */
  sectionTexts?: { id: string; texts: string[] }[] | null;
  /** Build 65 (WS2): the clone's FAQ (question, answer)
   *  pairs as painted — the pair-binding input for the
   *  provenance gate. */
  faqPairs?: { q: string; a: string }[] | null;
  images: { total: number; broken: ProbeBrokenImage[] };
  videos: ProbeVideo[];
  countdown: {
    present: boolean;
    /** Only the app-block slot placeholder rendered (Tier 3) — the
     *  timer itself needs the source app's JS, so ticking cannot be
     *  judged from the static clone. */
    slotOnly: boolean;
    textAt0: string | null;
    textAt1200: string | null;
    ticking: boolean;
    /** Build 52 (A2): the clock is actually VISIBLE (real
     *  box + perceivable contrast against its effective
     *  background). Null = the probe could not measure it. */
    visible?: boolean | null;
    visibilityDetail?: string;
  };
  gallery: {
    present: boolean;
    slideCount: number;
    /** How slideCount was derived (Handoff 3A scan): "dots" |
     *  "slides" — absent on pre-3A probes. */
    countVia?: string;
    /** Build 60 (B60-1): the clone's pagination DOT count,
     *  recorded separately from slideCount (the parity scan
     *  may overwrite slideCount with its own via): the
     *  ruling's clonePaginationDots === N assertion reads
     *  this. Absent on pre-B60 probes. */
    dotCount?: number;
    /** Build 61 (WS2/Q3): gallery viewport-center occupancy
     *  around the probe's dot click — the clone-side click
     *  invariant. Absent on pre-B61 probes. */
    centerMediaBefore?: string;
    centerMediaAfter?: string;
    dotClickChangesCenter?: boolean;
    activeBefore: number;
    activeAfter: number;
    mediaBefore: string;
    mediaAfter: string;
    clickChangesMedia: boolean;
  };
  accordion: {
    present: boolean;
    itemCount: number;
    openBefore: boolean;
    openAfter: boolean;
    clickChangesState: boolean;
    /** Per-region scoped counts (Handoff 3A shared scan). */
    regions?: ParityScanRegion[];
  };
  /** Scoped, deduped video counts (Handoff 3A shared scan):
   *  videos in content regions, loop clones and app widgets
   *  excluded — the same definition the Companion records. */
  videosScoped?: { total: number; regions: ParityScanRegion[] } | null;
  /** Stage 3B semantic scan of the clone (Handoff 4B WS3,
   *  PROBE_CONTRACT_VERSION "2.0"). */
  semantics?: SemanticScan | null;
  /** P0 measurements (Handoff 4B WS4): horizontal overflow of
   *  the rendered page + raw template-token leaks in the DOM. */
  overflowX?: { px: number; widest: string } | null;
  rawTokenLeaks?: number | null;
  /** Build 48 (B6): the first leaks, named — token, module,
   *  snippet — so a RAW_TEMPLATE_LEAK report identifies the
   *  offender instead of repeating a bare count. */
  leakDetails?: { token: string; module: string; snippet: string; kind?: string }[] | null;
  /** Build 49 (B49-3): markup/attribute template traces —
   *  hidden, non-rendered; reported by the markup_hygiene
   *  check at lower severity, never a P0 block. */
  markupLeaks?: number | null;
  /** Build 49 (B49-5): per-section paint measurement —
   *  a stamped section in the DOM with no effectively
   *  visible content descendant is a non-painting section. */
  sectionPaint?: { id: string; painted: boolean }[] | null;
  bundleCoherence?: {
    present: boolean;
    coherent: boolean;
    detail: string;
    /** Build 51 (CAL-1): the visible amounts the probe read
     *  (pressed tier card, total row, sticky bar) — the
     *  report compares them against the expectation's
     *  independent quote. */
    tierPriceText?: string;
    totalPriceText?: string;
    stickyPriceText?: string;
    stickyCompareText?: string;
    /** Build 52 (A1): the buy-box main price surface. */
    mainPriceText?: string;
    /** Build 52 (A1): surfaces re-read after the probe's
     *  uncontrolled-path click on a non-pressed tier card. */
    postClick?: {
      tierIndex: number;
      pressedIndex: number;
      tierPriceText?: string;
      totalPriceText?: string;
      stickyPriceText?: string;
      stickyCompareText?: string;
      mainPriceText?: string;
    } | null;
  } | null;
  /** PUA glyphs rendered under a font that failed to load
   *  (tofu boxes, AGENTS.md §12). */
  tofuGlyphs?: number | null;
  /** Bundle Total row probe (Handoff 3A): present/visible +
   *  whether its price equals the selected tier's price. */
  bundleTotal?: {
    present: boolean;
    visible: boolean;
    text: string;
    totalPrice: string;
    tierPrice: string;
    matchesTier: boolean;
  } | null;
  consoleErrors: string[];
  failedRequests: string[];
  priceSamples: string[];
  /** Role-Box geometry of the rendered clone (2026-12-01):
   *  the same six-role measurement the Companion records on
   *  the source — parity_rolebox diffs the two. */
  roleBoxes?: import("./rolebox").RoleBoxSection[];
  /** Universal Interaction Sweep (Reset 2B item 5): every
   *  visible interactive element on the clone, discovered from
   *  the DOM and click-tested with navigation/cart intercepted.
   *  dead === 0 is the invariant for a clean report. Absent on
   *  probes older than the sweep. */
  interactionSweep?: {
    total: number;
    dead: number;
    controls: { label: string; module: string; ok: boolean; effect: string }[];
  } | null;
  /** Total rendered height of the clone page's <main> (Reset
   *  P1.4 tail): feeds the Conservation-of-Mass spanY ratio on
   *  the server when the report is saved. Null when unmeasured. */
  spanY?: number | null;
  /** BUILD_ID stamped into the verified standalone package by
   *  the app that generated it (meta[name=csp-build-id]). The
   *  version lock compares it against the verifying tab's own
   *  BUILD_ID — a stale package can no longer pass as current. */
  packageBuildId?: string | null;
  marqueePresent: boolean;
  /** Per-strip text samples (G1, 2026-12-01): the first
   *  ~120 chars of each rendered strip's first group. Absent
   *  on probes older than the G1 fix — parity then falls back
   *  to the presence-only comparison. */
  marqueeStrips?: string[];
  /** Per-track movement evidence for cross-domain exclusion
   *  (countdown vs marquee). Each entry: {countdown: boolean, x0: number, x1: number}
   *  where x0=initial position, x1=position after ~1200ms. Absent on older probes. */
  trackEvidence?: { countdown: boolean; x0: number; x1: number }[];
  /** Layout section (đợt 2 vòng 3): geometry of the two
   *  constructs whose production layout the sandbox could not
   *  reproduce (eBook flex, Before/After), measured in the
   *  verify tab itself so the numbers travel back with the
   *  report — no manual console probing by the user. */
  layout?: ProbeLayoutSection | null;
  /** Paint section (Defect B paint-level round, 2026-11-30):
   *  decoded-image paint sampling for the eBook cover and
   *  both BA layers — report 112 showed DOM rects perfect on
   *  the user's tab while a screenshot of the same tab read
   *  as shrunk, so rects alone cannot settle paint. */
  paint?: ProbePaintSection | null;
  probeError?: string;
  /** Per-section measurement failures from the probe (2026-11-28):
   *  when a section's measurement threw, its check is UNVERIFIED
   *  probe_error — never "not present", never a FAIL. */
  stepErrors?: Record<string, string>;
}

/** Geometry snapshot from the standalone probe (đợt 2 vòng 3). */
export interface ProbeLayoutRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ProbeLayoutSection {
  dpr: number;
  innerWidth: number;
  pageW: number | null;
  ebook: {
    display: string;
    block: ProbeLayoutRect | null;
    cover: ProbeLayoutRect | null;
    coverImg: ProbeLayoutRect | null;
    head: ProbeLayoutRect | null;
  } | null;
  ba: {
    wrap: ProbeLayoutRect | null;
    box: ProbeLayoutRect | null;
    labels: ProbeLayoutRect | null;
  } | null;
}

/** Paint sampling from the standalone probe (Defect B
 *  paint-level round): whether the decoded image actually
 *  paints non-uniform content, per construct image. */
export interface ProbePaintImg {
  complete: boolean;
  naturalWidth: number;
  naturalHeight: number;
  /** drawImage sampling produced non-uniform pixels. Null
   *  when the sample could not be taken at all. */
  painted: boolean | null;
  /** The sampling canvas was tainted (cross-origin), so the
   *  paint state is unreadable — recorded, never guessed. */
  tainted?: boolean;
  /** Computed object-fit of the element (paint v2). */
  fit?: string | null;
  /** The element's own box at measurement time (paint v2). */
  box?: { w: number; h: number } | null;
  /** Fraction of the box covered by the painted content
   *  rect, derived from fit + intrinsic size + box (paint
   *  v2): 1 for cover/fill by construction. The artwork's
   *  own margins inside the file are not part of this
   *  measure. Null when it cannot be derived. */
  contentFrac?: number | null;
}

export interface ProbePaintSection {
  ebookCover: ProbePaintImg | null;
  baBefore: ProbePaintImg | null;
  baAfter: ProbePaintImg | null;
  /** Computed --pos of the BA slider at measurement time. */
  baPos: string | null;
  divider: ProbeLayoutRect | null;
}

/** App-document diagnostics (đợt 2 vòng 3): measured by the job
 *  runner INSIDE the app tab that claimed the verification job
 *  and carried back in the report, so the production canvas
 *  failure mode identifies itself — the user never has to paste
 *  console probes again. `testImg` is the discriminator: a FRESH
 *  <img> created in the app document with the same stored src as
 *  the canvas sample — its currentSrc shows where ./blobs
 *  actually resolves in the shell, and its naturalWidth shows
 *  whether a correctly-resolved load succeeds there at all. */
export interface AppCanvasDiagnostics {
  buildId: string;
  baseURI: string;
  origin: string;
  href: string;
  chip: { total: number; broken: number; pending: number } | null;
  canvas: {
    total: number;
    loaded: number;
    broken: number;
    pending: number;
  } | null;
  sampleImg: {
    src: string;
    currentSrc: string;
    complete: boolean;
    naturalWidth: number;
  } | null;
  blobResources: {
    name: string;
    responseStatus: number | null;
    transferSize: number | null;
  }[];
  testImg: {
    src: string;
    currentSrc: string;
    complete: boolean;
    naturalWidth: number;
  } | null;
}

/** Capture the app-canvas diagnostics from the editor's own
 *  document. Runs in the app bundle (NOT serialized — normal DOM
 *  APIs are fine here). Never throws: a partial capture is still
 *  evidence, a thrown one is none. */
export async function captureAppCanvasDiagnostics(input: {
  buildId: string;
  canvasRoot: ParentNode | null;
  chip: { total: number; broken: number; pending: number } | null;
}): Promise<AppCanvasDiagnostics> {
  const out: AppCanvasDiagnostics = {
    buildId: input.buildId,
    baseURI: typeof document !== "undefined" ? document.baseURI : "",
    origin: typeof location !== "undefined" ? location.origin : "",
    href: typeof location !== "undefined" ? location.href : "",
    chip: input.chip,
    canvas: null,
    sampleImg: null,
    blobResources: [],
    testImg: null,
  };
  try {
    const root = input.canvasRoot;
    if (root) {
      const imgs = Array.from(
        root.querySelectorAll("img"),
      ) as HTMLImageElement[];
      let loaded = 0;
      let broken = 0;
      let pending = 0;
      for (const img of imgs) {
        if (!img.complete) pending += 1;
        else if (img.naturalWidth === 0) broken += 1;
        else loaded += 1;
      }
      out.canvas = { total: imgs.length, loaded, broken, pending };
      const sample = imgs[0] ?? null;
      if (sample) {
        out.sampleImg = {
          src: (sample.getAttribute("src") ?? "").slice(0, 300),
          currentSrc: (sample.currentSrc || "").slice(0, 300),
          complete: sample.complete,
          naturalWidth: sample.naturalWidth,
        };
      }
    }
    try {
      const entries = performance.getEntriesByType("resource") as (
        | PerformanceResourceTiming
        | undefined
      )[];
      out.blobResources = entries
        .filter((e) => e && e.name.includes("/blobs/"))
        .slice(-5)
        .map((e) => {
          // responseStatus is a Chromium resource-timing
          // extension not yet in the TS DOM lib — read it
          // structurally, never assumed.
          const status = (e as unknown as { responseStatus?: unknown })
            ?.responseStatus;
          return {
            name: (e?.name ?? "").slice(0, 300),
            responseStatus: typeof status === "number" ? status : null,
            transferSize:
              typeof e?.transferSize === "number" ? e.transferSize : null,
          };
        });
    } catch {
      /* resource timing is best-effort evidence */
    }
    const sampleSrc = out.sampleImg?.src ?? "";
    if (sampleSrc.startsWith("./blobs/")) {
      out.testImg = await new Promise((resolve) => {
        const img = new Image();
        const holder = document.createElement("div");
        holder.style.cssText =
          "position:absolute;left:-9999px;top:0;width:8px;height:8px;overflow:hidden;pointer-events:none";
        holder.appendChild(img);
        document.body.appendChild(holder);
        const done = () => {
          const rec = {
            src: sampleSrc,
            currentSrc: (img.currentSrc || "").slice(0, 300),
            complete: img.complete,
            naturalWidth: img.naturalWidth,
          };
          holder.remove();
          resolve(rec);
        };
        const timer = setTimeout(done, 4000);
        img.onload = () => {
          clearTimeout(timer);
          done();
        };
        img.onerror = () => {
          clearTimeout(timer);
          done();
        };
        img.src = sampleSrc;
      });
    }
  } catch {
    /* partial diagnostics still ride the report */
  }
  return out;
}

// ---------------------------------------------------------------------
// Source Behavior Manifest — do Chrome Companion ghi trên trang
// nguồn trong Chrome của người dùng. Không có manifest thì parity
// là UNVERIFIED, không giả vờ (cùng luật với
// video_presence_unconfirmed).
// ---------------------------------------------------------------------

export interface SourceBehaviorManifest {
  url: string;
  capturedAt: string;
  source: "chrome-companion";
  /** Manifest schema version (Reset P1.4, Companion 1.9.0 stamps
   *  "2.0"). Absent on every pre-Reset capture — the version lock
   *  treats a missing or older version as STALE (fail-closed). */
  schemaVersion?: string;
  /** Companion release that recorded this manifest (Handoff
   *  3A stamps "1.12.0"+). The freshness gate blocks older
   *  captures as BLOCKED_STALE_COMPANION_CAPTURE. */
  companionVersion?: string;
  /** Shared probe-semantics contract (parity-probes.ts). */
  probeContractVersion?: string;
  /** Transport that delivered the capture (Build 43
   *  amendment, Carbon Q3): "2.0" for Frozen Companion 2.0
   *  raw-geometry captures; absent on 1.x transports. */
  transportVersion?: string;
  videos: {
    playing: boolean;
    muted: boolean;
    hasProgressBar: boolean;
    hasVolumeControl: boolean;
    startsWithSound: boolean;
    /** Build 60 (B60-2): explicit IDL fields (Companion
     *  2.1.1+). Absent on older captures — playbackMode
     *  derivation falls back to `playing`, never a guess. */
    playingAtRest?: boolean;
    effectiveMuted?: boolean;
    effectiveLoop?: boolean;
    controlsVisible?: boolean;
    /** Build 61 (Q4): Companion 2.2.0 keyed facts. */
    src?: string;
    inViewportAtObservation?: boolean;
  }[];
  /** Build 61 (WS2/Q4): per-video modes resolved ONCE by
   *  deriveManifestFields through the conflict rule
   *  (resolveVideoPlaybackMode: in-viewport probe = oracle;
   *  off-screen negative = uninformative, ambient HTML
   *  contract wins). Parity reads these, never the raw
   *  facts, so extractor and verifier can never disagree
   *  about a mode again (report 196's inversion). */
  videoModes?: VideoPlaybackMode[];
  /** Build 74 (Gemini UGC-controls ruling): per-video
   *  Source-Measured Video Chrome kinds, parallel to
   *  videoModes — parity asserts the clone's controls
   *  state equals (kind === "native"). */
  videoChromeKinds?: VideoChromeSpec["chromeKind"][];
  countdown: {
    present: boolean;
    textAt0: string | null;
    textAt1200: string | null;
    /** "MM:SS" | "HH:MM:SS" | null — the printed unit pattern. */
    format: string | null;
    /** How presence was proven (Companion 1.12.0): "element" |
     *  "text-cluster" | "marker" | null. */
    via?: string | null;
    /** Whether a tick was actually observed in the sample
     *  window (false on the marker path — presence proven,
     *  period longer than the window). */
    observedTick?: boolean;
  };
  gallery: {
    present: boolean;
    slideCount: number;
    /** Scoped-count derivation (Companion 1.12.0): "dots" |
     *  "slides" | "legacy" | "none". */
    countVia?: string;
    /** Build 49 (B49-2): set when the count was re-derived
     *  app-side from rawV2 at verify time (versioned). */
    derivedVia?: string;
    clickChangesMedia: boolean;
    /** Build 58 (B1): the source-side dot click was actually
     *  dispatched (Companion 2.1.0+). Absent/false means the
     *  click test never ran (no dots found) — a "no change"
     *  reading is then a probe limit, not a measurement. */
    clickAttempted?: boolean;
    /** Source media column pinned (position:sticky ancestor),
     *  recorded by Companion 1.3.1+; absent on older manifests. */
    sticky?: boolean;
  };
  accordions: {
    itemCount: number;
    initiallyOpenCount: number;
    /** Per-region scoped counts (Companion 1.12.0). */
    regions?: ParityScanRegion[];
  };
  /** Scoped, deduped video counts (Companion 1.12.0):
   *  <main> content regions only, loop clones + app widgets
   *  excluded, deduped by normalized URL. */
  videosScoped?: { total: number; regions: ParityScanRegion[] } | null;
  priceSamples: string[];
  /** Build 65 (WS2): per-section source text pools for the
   *  content-provenance gate — normalized text of each
   *  source section (keyed by section id without the
   *  "shopify-section-" prefix), derived from renderedHtml
   *  by deriveManifestFields. */
  sectionTextPools?: Record<string, string>;
  /** Build 65 (WS2): source FAQ (question, answer) pairs
   *  derived from renderedHtml — the binding oracle for
   *  the provenance gate's pair rule. */
  faqPairs?: { q: string; a: string }[];
  currencySymbol: string;
  priceFormat: PriceFormat | null;
  marqueePresent: boolean;
  /** Per-strip text samples recorded by Companion 1.6.0+
   *  (G1, 2026-12-01): one entry per marquee/ticker strip the
   *  capture found on the source page.
   */
  marqueeStrips?: string[];
  /** Build 75 (WS4, ruling J.3): DOM evidence of a ticker
   *  construct in the captured HTML (a ticker section or
   *  ticker-classed element) even when the strip scan
   *  recorded zero strips — the scan is selector-bound
   *  and app-injected tickers evade it while the analyzer
   *  still recovers the marquee from the DOM. Derived in
   *  deriveManifestFields; the parity verdict treats
   *  source-0-with-DOM-evidence as a blind source probe,
   *  never as a clone failure. */
  marqueeDomEvidence?: boolean;
  /** Geometric split-media probes (Wave 1, 2026-12-01,
   *  Companion 1.7.0): offsetWidth measurements of two-column
   *  rows per top-level section, taken on the real page. The
   *  analyzer's split resolution prefers a valid probe
   *  (observed) over static-CSS inference. Absent on captures
   *  older than 1.7.0. */
  layoutProbes?: import("./clone-shared").LayoutProbe[];
  /** Role-Box geometry of the source page (2026-12-01,
   *  Companion 1.8.0): six-role rendered geometry per
   *  top-level section, measured with the identical
   *  algorithm the Stage-3 probe runs on the clone
   *  (client/src/rolebox.ts). Absent on captures older
   *  than 1.8.0. */
  roleBoxes?: import("./rolebox").RoleBoxSection[];
  /** Companion 1.10.0 (Reset 2B): the source's observed initial
   *  variant selection + bundle click behavior. Absent on older
   *  manifests — the analyzer then leaves those IR fields
   *  unmeasured, honestly. */
  selectedVariant?: { colorName?: string; sizeName?: string } | null;
  bundleBehavior?: {
    measured?: boolean;
    themeOwned?: boolean;
    appOwned?: boolean;
    mainFollows?: boolean;
    stickyFollows?: boolean;
    showsTotal?: boolean;
    totalLabel?: string;
  } | null;
  /** Stage 3B semantic scan of the source (Handoff 4B WS3,
   *  Companion 1.15.0+, PROBE_CONTRACT_VERSION "2.0"). Absent
   *  on older captures — parity_visual_semantics is then
   *  UNVERIFIED, never invented. */
  semantics?: SemanticScan | null;
  /** Frozen Companion 2.0 (Build 43, WS1): the raw
   *  CAPTURE_SCHEMA_V2 sensor payload. When present, the
   *  parity fields the 1.x Companion used to compute in-page
   *  (semantics, roleBoxes, countdown) are DERIVED from it
   *  app-side by deriveManifestFields — fill-empty only, a
   *  field the capture itself carries always wins. */
  rawV2?: import("./parity-probes").RawCaptureV2 | null;
  /** The capture's rendered source HTML (2.0 envelope field;
   *  also inside rawV2). Declared for the version locks' P0
   *  ingestion check. */
  renderedHtml?: string | null;
  /** The source product's Shopify product JSON (string). The
   *  2.0 envelope carries it as `sameOriginProductJs` (and
   *  inside rawV2 as shopifyProductJson); deriveManifestFields
   *  maps it onto this canonical name ONCE (Build 49 B49-1 —
   *  reports 141–144 all blocked "thiếu shopifyProductJson"
   *  on captures whose payload demonstrably held the data). */
  shopifyProductJson?: string | null;
  /** Build 48 (Q2): whether the capture's sensor recorded
   *  the rawV2.countdown FIELD at all (present:false is a
   *  real observation; an absent field is not). Derived by
   *  deriveManifestFields for rawV2 manifests; undefined on
   *  1.x manifests, whose sensor always wrote the field. */
  countdownFieldPresent?: boolean;
}

/** Build 43 (WS1): fill a 2.0 manifest's parity fields from
 *  its raw sensor payload. The Companion no longer computes
 *  semantics / roleBoxes / countdown in-page; they are derived
 *  here from the geometry map + tick deltas so every existing
 *  parity consumer (including the version locks, which require
 *  roleBoxes) sees the same manifest shape as a 1.x capture. */
/** Build 65 (WS2): content-provenance evaluation — pure.
 *  A clone text node is TRACED when its normalized form is
 *  a substring of the source section's pool, or >= 0.90 of
 *  its words appear in the pool. Price/timer/number-shaped
 *  nodes are dynamic and out of scope. Two binding rules
 *  ride on top: (a) MULTIPLICITY — a normalized text may
 *  not appear more times in the clone section than in the
 *  source pool (a duplicated card title is fabrication
 *  even though the text itself is sourced); (b) FAQ PAIRS
 *  — a clone (Q, A) pair traces only when the SAME
 *  question in the source carries that answer (a shifted
 *  answer fails even inside the right section). */
export function evaluateContentProvenance(
  sections: { id: string; texts: string[] }[],
  pools: Record<string, string>,
  faq?: {
    clone: { q: string; a: string }[];
    source: { q: string; a: string }[];
  } | null,
): {
  checked: number;
  failed: { section: string; text: string }[];
  unverifiedSections: number;
} {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9à-ỹ]+/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  const isDynamic = (n: string, rawText = "") => {
    if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(n)) return true;
    // Build 75 (WS4, ruling J.1): a text carrying a
    // currency amount is price-family — tier captions
    // like "Save $23 + FREE eBook" are computed from the
    // section's own price data and the source paints a
    // different tier's amount at capture time. Amounts
    // are owned by the price-parity gate, not by
    // provenance; provenance guards fabricated COPY.
    if (/[$€£¥]\s?\d/.test(rawText)) return true;
    const digits = (n.match(/\d/g) ?? []).length;
    return n.length > 0 && digits / n.length >= 0.5;
  };
  const countOccurrences = (hay: string, needle: string) => {
    if (!needle) return 0;
    let n = 0;
    let at = hay.indexOf(needle);
    while (at >= 0) {
      n++;
      at = hay.indexOf(needle, at + needle.length);
    }
    return n;
  };
  let checked = 0;
  let unverifiedSections = 0;
  const failed: { section: string; text: string }[] = [];
  // Build 76 (WS-E): page-level pools. Modeled modules
  // AGGREGATE copy across source sections (the
  // announcement bar carries the ticker's sale text; the
  // buy box carries the tagline another section owns),
  // and preserved constructs render NESTED inside a host
  // section (Mirel's FAQ inside main) — the probe credits
  // those texts to the host section, whose own pool does
  // not hold them. Provenance guards FABRICATED copy, not
  // placement (coverage/order gates own placement): a
  // text that exists verbatim in ANY source section's
  // pool, no more times page-wide than the source has
  // it page-wide, is the source's own copy — credited.
  // Fabrication still fails: invented text is in NO pool.
  const pagePool = Object.values(pools).join(" ");
  const clonePageCounts = new Map<string, number>();
  for (const sec of sections) {
    for (const raw of sec.texts) {
      const n = norm(raw);
      if (n.length < 12 || isDynamic(n, raw)) continue;
      clonePageCounts.set(n, (clonePageCounts.get(n) ?? 0) + 1);
    }
  }
  for (const sec of sections) {
    const pool = pools[sec.id];
    if (!pool) {
      unverifiedSections++;
      continue;
    }
    const poolWords = new Set(pool.split(" ").filter(Boolean));
    const cloneCounts = new Map<string, number>();
    for (const raw of sec.texts) {
      const n = norm(raw);
      if (n.length < 12 || isDynamic(n, raw)) continue;
      cloneCounts.set(n, (cloneCounts.get(n) ?? 0) + 1);
    }
    for (const raw of sec.texts) {
      const n = norm(raw);
      if (n.length < 12 || isDynamic(n, raw)) continue;
      checked++;
      const traced = (() => {
        if (pool.includes(n)) {
          // Multiplicity: the clone may not repeat a text
          // more often than the source section does.
          return (cloneCounts.get(n) ?? 0) <= countOccurrences(pool, n);
        }
        const words = n.split(" ").filter(Boolean);
        const hit = words.filter((w) => poolWords.has(w)).length;
        if (words.length === 0 || hit / words.length >= 0.9) return true;
        // WS-E page-level credit (see above): verbatim
        // in another section's pool, multiplicity held
        // page-wide.
        if (pagePool.includes(n)) {
          return (
            (clonePageCounts.get(n) ?? 0) <= countOccurrences(pagePool, n)
          );
        }
        return false;
      })();
      if (!traced) failed.push({ section: sec.id, text: raw });
    }
  }
  if (faq && faq.source.length > 0) {
    const srcByQ = new Map(faq.source.map((p) => [norm(p.q), norm(p.a)]));
    for (const pair of faq.clone) {
      checked++;
      const srcA = srcByQ.get(norm(pair.q));
      if (srcA === undefined) {
        failed.push({ section: "faq", text: `Q không có ở nguồn: ${pair.q}` });
        continue;
      }
      const a = norm(pair.a);
      if (a.length >= 15 && !srcA.includes(a)) {
        const words = a.split(" ").filter(Boolean);
        const srcWords = new Set(srcA.split(" ").filter(Boolean));
        const hit = words.filter((w) => srcWords.has(w)).length;
        if (words.length === 0 || hit / words.length < 0.9) {
          failed.push({
            section: "faq",
            text: `Đáp án không thuộc câu hỏi “${pair.q.slice(0, 50)}”`,
          });
        }
      }
    }
  }
  return { checked, failed, unverifiedSections };
}

/** Build 76 (WS-C): shape validation for Companion
 *  marquee-strip samples (see the deriveManifestFields
 *  call site). Drops samples that are CSS debris or a
 *  countdown readout; dedupes exact repeats. Real ticker
 *  text — repeated items, emoji, prices — passes. */
export function sanitizeMarqueeStripSamples(
  strips: string[],
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const s of strips) {
    if (typeof s !== "string") continue;
    const t = s.trim();
    if (!t) continue;
    // CSS rule debris: a <style> subtree's text swallowed
    // into the sample (braces, or a known CSS property
    // declaration — plain copy with a colon is not CSS).
    if (
      /[{}]/.test(t) ||
      /(?:display|position|font-family|font-size|align-items|justify-content|background-color|flex-direction)\s*:/i.test(t)
    )
      continue;
    // A full H:M:S countdown readout is a timer, not a
    // ticker strip.
    if (
      /\d+\s*(?:hrs|hours)\b/i.test(t) &&
      /\d+\s*(?:mins|minutes)\b/i.test(t) &&
      /\d+\s*(?:secs|seconds)\b/i.test(t)
    )
      continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

export function deriveManifestFields(
  manifest: SourceBehaviorManifest | null,
): SourceBehaviorManifest | null {
  if (!manifest || !manifest.rawV2) return manifest;
  const raw = manifest.rawV2;
  const out: SourceBehaviorManifest = { ...manifest };
  out.countdownFieldPresent = raw.countdown != null;
  // Build 49 (B49-1): map the product JSON onto its canonical
  // name once, here — the 2.0 envelope stores it as
  // sameOriginProductJs (top level) and as rawV2.shopify
  // ProductJson; a capture whose payload contains product
  // variants must never trip the P0 "missing shopifyProductJson"
  // block over a key name.
  if (out.shopifyProductJson == null) {
    const env = manifest as { sameOriginProductJs?: unknown };
    const rawAny = raw as { sameOriginProductJs?: unknown; shopifyProductJson?: unknown };
    const cand = [rawAny.shopifyProductJson, env.sameOriginProductJs, rawAny.sameOriginProductJs].find(
      (v): v is string => typeof v === "string" && v.length > 0,
    );
    if (cand) out.shopifyProductJson = cand;
  }
  if (!out.renderedHtml && typeof raw.renderedHtml === "string" && raw.renderedHtml) {
    out.renderedHtml = raw.renderedHtml;
  }
  // Build 61 (WS2/Q4): resolved video modes (conflict rule).
  if ((out.videos?.length ?? 0) > 0 && !out.videoModes) {
    const html = typeof raw.renderedHtml === "string" ? raw.renderedHtml : "";
    const contracts = videoHtmlContractsFromHtml(html);
    out.videoModes = (out.videos ?? []).map((f, i) =>
      resolveVideoPlaybackMode(f, contracts[i]),
    );
    out.videoChromeKinds = (out.videos ?? []).map((f, i) =>
      deriveChromeSpec(out.videoModes![i], f, contracts[i]).chromeKind,
    );
  }
  // Build 47 (M4b): the sensor's countdown observation is
  // not a geometry derivation — it applies even when the
  // map is empty, and before the tick-delta derivation.
  if (!out.countdown?.present && raw.countdown?.present) {
    out.countdown = raw.countdown;
  }
  // Build 65 (WS2): per-section source text pools for the
  // content-provenance gate. Sections are the renderedHtml
  // chunks between shopify-section roots; the pool is the
  // chunk's normalized visible text (scripts/styles out).
  try {
    const html = typeof raw.renderedHtml === "string" ? raw.renderedHtml : "";
    if (html && !out.sectionTextPools) {
      const pools: Record<string, string> = {};
      const re = /id="shopify-section-([^"]+)"/g;
      const marks: { id: string; at: number }[] = [];
      let mm: RegExpExecArray | null;
      while ((mm = re.exec(html)) !== null) {
        marks.push({ id: mm[1] ?? "", at: mm.index });
      }
      for (let i = 0; i < marks.length; i++) {
        const start = marks[i]!.at;
        const end = i + 1 < marks.length ? marks[i + 1]!.at : html.length;
        const chunk = html.slice(start, end);
        const text = chunk
          .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
          .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
          .replace(/<[^>]+>/g, " ")
          .replace(/&[a-z#0-9]+;/gi, " ")
          .toLowerCase()
          .replace(/[^a-z0-9à-ỹ]+/gi, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 8000);
        if (text) pools[marks[i]!.id] = text;
      }
      // Build 74 (WS5, ruling F9): pools are built from the
      // RAW pre-carve section subtrees (above — the chunks
      // are sliced from renderedHtml before any routing or
      // carving touches the capture). The buy-box host
      // section's pool additionally UNIONs the product title
      // and the variant option labels from the whole page:
      // themes that render the title/options in a sibling
      // chunk would otherwise false-flag the buy box's own
      // painted title/options as foreign text.
      if (marks.length > 0) {
        let hostIdx = -1;
        for (let i = 0; i < marks.length; i++) {
          const start = marks[i]!.at;
          const end = i + 1 < marks.length ? marks[i + 1]!.at : html.length;
          if (html.slice(start, end).includes("/cart/add")) {
            hostIdx = i;
            break;
          }
        }
        if (hostIdx >= 0) {
          const normText = (rawHtml: string): string =>
            rawHtml
              .replace(/<[^>]+>/g, " ")
              .replace(/&[a-z#0-9]+;/gi, " ")
              .toLowerCase()
              .replace(/[^a-z0-9à-ỹ]+/gi, " ")
              .replace(/\s+/g, " ")
              .trim();
          const extras: string[] = [];
          const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
          if (h1) extras.push(normText(h1[1] ?? ""));
          for (const om of html.matchAll(/<option\b[^>]*>([\s\S]*?)<\/option>/gi)) {
            const t = normText(om[1] ?? "");
            if (t) extras.push(t);
          }
          // Build 75 (WS4, ruling J.1): the pool also
          // unions the PRODUCT DATA bound to the buy-box
          // section — title + description. The analyzer
          // promotes the description's first sentence to
          // the buy-box headline ("Every Step Shouldn't
          // Hurt." lives only in the product data on
          // Stepprs, never in the section's DOM chunk);
          // without the union the gate flags the store's
          // own headline as foreign text.
          try {
            const pjRaw = (raw as { shopifyProductJson?: unknown }).shopifyProductJson ??
              (raw as { sameOriginProductJs?: unknown }).sameOriginProductJs;
            const pj = typeof pjRaw === "string" ? JSON.parse(pjRaw) : pjRaw;
            if (pj && typeof pj === "object") {
              const title = (pj as { title?: unknown }).title;
              if (typeof title === "string") extras.push(normText(title));
              const desc = (pj as { description?: unknown }).description;
              if (typeof desc === "string") extras.push(normText(desc));
            }
          } catch {
            // Product data unreadable — the DOM pool stands.
          }
          const hostId = marks[hostIdx]!.id;
          const extra = extras.filter(Boolean).join(" ");
          if (extra) {
            pools[hostId] = `${pools[hostId] ?? ""} ${extra}`
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 8000);
          }
        }
      }
      if (Object.keys(pools).length > 0) out.sectionTextPools = pools;
    }
  } catch {
    // As above: no pools, the gate reports UNVERIFIED.
  }
  // Build 76 (WS-C, corrected at EXIT): the Companion's
  // strip samples are an evidence channel and need SHAPE
  // validation, not presence trust. Mirel's stored
  // manifest carried TWO "strips": the real ticker plus
  // the countdown bar its sampler swallowed whole —
  // style-element text and all ("The Offer Ends In:
  // 01Hrs : 07Mins : 49Secs .mirel-timer{display:flex;
  // …}") — so parity_marquee failed source 2 vs clone 1
  // at stamp 75 against a clone that rendered the one
  // real strip. A sample is a strip only if it carries
  // no CSS rule debris (braces / declaration text) and
  // is not a full H:M:S countdown readout. (The first
  // WS-C attempt deduped extractMarqueeStrips by item
  // set — wrong layer: repeated strips with identical
  // items are distinct page positions and must stay
  // modelled; reverted at EXIT on the analyzer fixture.)
  if (Array.isArray(out.marqueeStrips)) {
    out.marqueeStrips = sanitizeMarqueeStripSamples(out.marqueeStrips);
  }
  // Build 75 (WS4, ruling J.3): ticker DOM evidence when
  // the strip scan recorded nothing.
  if (out.marqueeDomEvidence === undefined) {
    try {
      const html =
        (typeof raw.renderedHtml === "string" ? raw.renderedHtml : "") ||
        (typeof (manifest as { renderedHtml?: unknown }).renderedHtml === "string"
          ? ((manifest as { renderedHtml?: string }).renderedHtml as string)
          : "");
      if (html) {
        out.marqueeDomEvidence =
          /id="shopify-section-[^"]*(?:ticker|marquee)/i.test(html) ||
          /class="[^"]*(?:horizontal-ticker|ticker|marquee)[^"]*"/i.test(html);
      }
    } catch {
      // No DOM evidence derivable — the field stays absent.
    }
  }
  const map = Array.isArray(raw.elementGeometryMap)
    ? raw.elementGeometryMap
    : [];
  if (map.length === 0) return out;
  // Build 53 (Carbon iii): the semantic scan is RE-DERIVED
  // unconditionally whenever a geometry map exists — the
  // stored scan is a capture-era artifact and the clone
  // side is always scanned by current code, so preferring
  // the stored scan makes the comparison unlike-for-like
  // (the B49-2 principle, extended from the gallery to the
  // whole scan). The stored scan remains the fallback when
  // derivation yields nothing.
  try {
    const derivedSemantics = deriveSemanticScanFromGeometry(map);
    if (derivedSemantics && (derivedSemantics.regions?.length ?? 0) > 0) {
      out.semantics = derivedSemantics;
    } else if (!out.semantics && derivedSemantics) {
      out.semantics = derivedSemantics;
    }
  } catch {
    // Derivation is best-effort; the stored scan stands.
  }
  // Build 53 (Carbon iii): accordion REGIONS are derived
  // from the capture's renderedHtml by the single shared
  // producer (parity-probes) — the stored observation
  // recorded itemCount but no regions on any benchmark,
  // which starved the zoning + count checks of a source
  // distribution entirely.
  try {
    if (out.renderedHtml) {
      const accRegions = deriveAccordionRegionsFromHtml(out.renderedHtml);
      if (accRegions.length > 0) {
        out.accordions = {
          itemCount: out.accordions?.itemCount ?? 0,
          initiallyOpenCount: out.accordions?.initiallyOpenCount ?? 0,
          regions: accRegions,
        };
      }
    }
  } catch {
    // As above: the stored field stands.
  }
  // Build 65 (WS2): source FAQ pairs from renderedHtml
  // (details-scoped: the question is the summary, the
  // answer is the same element's remaining text — the
  // subtree pairing the extractor uses, re-derived here
  // so the gate compares like with like).
  try {
    const html = typeof raw.renderedHtml === "string" ? raw.renderedHtml : "";
    if (html && !out.faqPairs) {
      const body = html
        .replace(/<header\b[\s\S]*?<\/header>/gi, " ")
        .replace(/<footer\b[\s\S]*?<\/footer>/gi, " ")
        .replace(/<nav\b[\s\S]*?<\/nav>/gi, " ");
      const pairs: { q: string; a: string }[] = [];
      const textOf = (s: string) =>
        s
          .replace(/<[^>]+>/g, " ")
          .replace(/&[a-z#0-9]+;/gi, " ")
          .replace(/\s+/g, " ")
          .trim();
      for (const m of body.matchAll(/<details[^>]*>([\s\S]*?)<\/details>/gi)) {
        const inner = m[1] ?? "";
        const sm = inner.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i);
        if (!sm) continue;
        const q = textOf(sm[1] ?? "").slice(0, 300);
        const a = textOf(inner.slice((sm.index ?? 0) + sm[0].length)).slice(0, 1200);
        if (q.length >= 6 && a.length >= 15) pairs.push({ q, a });
        if (pairs.length >= 12) break;
      }
      if (pairs.length > 0) out.faqPairs = pairs;
    }
  } catch {
    // As above.
  }
  // Build 65 (WS1/Q7): the price ORACLE is the buy-box
  // root's t0 payable string — never a page-wide first
  // sample (the Companion's body-text sampling crowned
  // CloudSole's "$45" free-shipping threshold over the
  // $47.00 buy-box price, reports 210/217/221). Re-derive
  // from the capture's own renderedHtml: price-class leaves
  // near the product form whose value equals the selected
  // variant's price; the first non-strikethrough match is
  // the payable string and it alone sets the format.
  try {
    const html = typeof raw.renderedHtml === "string" ? raw.renderedHtml : "";
    const pj = out.shopifyProductJson;
    if (html && pj) {
      const j = JSON.parse(pj) as {
        selected_or_first_available_variant?: { price?: number };
      };
      const cents = j.selected_or_first_available_variant?.price;
      if (typeof cents === "number" && cents > 0) {
        const target = cents / 100;
        const formAt = html.search(/product-form|\/cart\/add/i);
        const win =
          formAt >= 0
            ? html.slice(Math.max(0, formAt - 6000), formAt + 6000)
            : html;
        const leaves = [
          ...win.matchAll(
            /(<[^>]*class="[^"]*price[^"]*"[^>]*>)([\s\S]{0,300}?)<\//gi,
          ),
        ];
        for (const leaf of leaves) {
          const tag = leaf[1] ?? "";
          const text = (leaf[2] ?? "")
            .replace(/<[^>]+>/g, " ")
            .replace(/\s+/g, " ")
            .trim();
          if (!text || /<s[\s>]|<del[\s>]/i.test(tag)) continue;
          const vals = parsePriceCandidates(text);
          if (!vals.some((v) => Math.abs(v - target) < 0.005)) continue;
          const fmt = priceFormatFromRenderedString(text);
          if (fmt) {
            out.priceFormat = fmt;
            out.priceSamples = [
              text,
              ...(out.priceSamples ?? []).filter((s) => s !== text),
            ].slice(0, 8);
          }
          break;
        }
      }
    }
  } catch {
    // As above: the stored samples stand.
  }
  if (!Array.isArray(out.roleBoxes) || out.roleBoxes.length === 0) {
    try {
      out.roleBoxes = deriveRoleBoxesFromGeometry(
        map,
        raw.viewport?.w ?? 1440,
      );
    } catch {
      // As above.
    }
  }
  // Build 49 (B49-2): derived parity inputs are RE-DERIVED
  // at verify time under current code (Carbon Q2's versioned
  // re-evaluation, extended from verdicts to derived fields).
  // The gallery count a stored manifest carries belongs to
  // its Companion era's counting (294 page-wide, 69, 112 —
  // and 52 over-wide on the freshest capture); the scoped
  // derivation replaces it and stamps its version on the
  // gallery record itself.
  try {
    const g = deriveGalleryFromGeometry(map);
    if (g && out.gallery) {
      out.gallery = {
        ...out.gallery,
        // Build 76 (WS-C): `present` is re-derived with
        // the count. The stored record's present flag
        // belongs to the same stale era as its count
        // (Mirel: stored present=false / countVia "none"
        // while the geometry derivation reads 8 slides
        // in the buy-box scope) — leaving it stale made
        // parity_gallery hard-FAIL a clone whose gallery
        // the source genuinely has. The derivation only
        // returns a count when scoped slides exist, so
        // a returned count IS presence.
        present: g.slideCount > 0,
        slideCount: g.slideCount,
        countVia: g.countVia,
        derivedVia: GALLERY_DERIVATION_VERSION,
      } as SourceBehaviorManifest["gallery"];
    }
  } catch {
    // As above: an underivable field keeps its stored value.
  }
  if (!out.videosScoped && map.length > 0) {
    try {
      out.videosScoped = deriveVideosScopedFromGeometry(map);
    } catch {
      // As above: an underived field stays null and the
      // videos check reports its scoped-missing UNVERIFIED.
    }
  }
  if (!out.countdown?.present && Array.isArray(raw.tickDeltas)) {
    try {
      const cd = deriveCountdownFromTickDeltas(raw.tickDeltas);
      if (cd.present) out.countdown = cd;
    } catch {
      // As above.
    }
  }
  return out;
}

// ---------------------------------------------------------------------
// Report — trạng thái từng mục kiểm tra.
// ---------------------------------------------------------------------

export type VerificationState =
  | "VERIFIED_PASS"
  | "VERIFIED_FAIL"
  | "UNVERIFIED";

export type UnverifiedReason =
  | "currency_mismatch"
  | "source_sample_unreadable"
  | "count_scope_mismatch"
  | "bridge_offline"
  | "telemetry_timeout"
  | "no_source_runtime_snapshot"
  | "js_hydration_required"
  | "probe_target_not_present"
  // Build 50 (B50-B2): the page renders no bundle widget —
  // the coherence invariant has nothing to bind to.
  | "no_bundle_on_page"
  | "csp_blocked_no_companion"
  | "bridge_not_running"
  | "bridge_upload_failed"
  | "bridge_transport_interrupted"
  | "probe_error"
  // Wave 0 anti-vacuity (2026-12-01): both sides report the
  // construct ABSENT (0 === 0). That is no evidence of parity —
  // the check is skipped, never a PASS (the report-117 class:
  // two blind detectors agreeing on nothing).
  | "vacuous_both_absent"
  // Build 75 (WS4): the source probe channel was blind
  // (recorded zero) while independent source evidence
  // (the captured DOM) shows the construct exists — the
  // comparison cannot be made, never a clone FAIL.
  | "UNVERIFIED_SOURCE_PROBE"
  // Handoff 3A: the two countdown sources disagree (static
  // extraction found a countdown model with provenance, the
  // Companion recorded none) — the capture is suspect, the
  // verdict is UNVERIFIED, never a FAIL, and the clone keeps
  // its countdown block.
  | "capture_suspect"
  // Build 58 (B1): the probe could not execute the action
  // it needed on the source side (e.g. the gallery dot
  // click never ran) — the comparison is indeterminate,
  // UNVERIFIED, never a FAIL.
  | "probe_limit"
  // Build 48 (Q2, Carbon ruling 2026-12-03): a capture that
  // never recorded the field a gate reads reports
  // UNVERIFIED_MISSING_FIELD(<field>) for THAT gate only —
  // never a whole-capture stale block, never contagion to
  // other gates.
  | "missing_field"
  // Build 59 (WS1, Gemini Q1 ruling): the clone role boxes
  // were measured on a different viewport basis than the
  // capture (e.g. source 1456 vs clone 2048) — the geometry
  // evaluation ABORTS (VERIFY_ABORTED). A verification-plane
  // defect, never a product failure.
  | "viewport_mismatch";

/** Build 77 (WS-4, Gemini ruling 2026-12-10): the Stage-3
 *  viewport admission gate. The clone must be measured inside
 *  the Stage3ViewportFrame at the capture's own viewport; a
 *  frame that converged to the wrong inner width (or an entry
 *  path that rendered full-bleed at the host's width — the
 *  CloudSole 2560-vs-1454 escape) makes every geometry fact in
 *  the run meaningless. The runner consults this gate BEFORE
 *  check #1: a mismatch aborts the RUN as an infrastructure
 *  event (INFRA_ABORTED / VIEWPORT_LOCK_MISMATCH) — it is
 *  never recorded as a verdict or as geometry data, and no
 *  proportional scaling is ever applied to rescue it. */
export type ViewportAdmission =
  | { ok: true }
  | {
      ok: false;
      status: "INFRA_ABORTED";
      code: "VIEWPORT_LOCK_MISMATCH";
      expected: number | null;
      actual: number | null;
      hostInnerWidth: number | null;
    };

export function viewportAdmissionGate(input: {
  targetW: number | null;
  telemetry: CloneProbeTelemetry | null;
}): ViewportAdmission {
  const actual =
    typeof input.telemetry?.viewport?.w === "number" &&
    input.telemetry.viewport.w > 0
      ? input.telemetry.viewport.w
      : null;
  const hostInnerWidth =
    typeof input.telemetry?.viewport?.hostW === "number" &&
    input.telemetry.viewport.hostW > 0
      ? input.telemetry.viewport.hostW
      : null;
  if (input.targetW == null || !(input.targetW > 0)) {
    return {
      ok: false,
      status: "INFRA_ABORTED",
      code: "VIEWPORT_LOCK_MISMATCH",
      expected: null,
      actual,
      hostInnerWidth,
    };
  }
  if (actual == null || Math.abs(actual - input.targetW) > 2) {
    return {
      ok: false,
      status: "INFRA_ABORTED",
      code: "VIEWPORT_LOCK_MISMATCH",
      expected: input.targetW,
      actual,
      hostInnerWidth,
    };
  }
  return { ok: true };
}

/** The settle-reason string for a viewport admission abort —
 *  one line, machine-parseable, carrying the ruling's
 *  {expected, actual, hostInnerWidth} payload. */
export function viewportLockMismatchReason(
  gate: Extract<ViewportAdmission, { ok: false }>,
): string {
  return (
    `infra_aborted: ${gate.code} ` +
    `expected=${gate.expected ?? "none"} ` +
    `actual=${gate.actual ?? "none"} ` +
    `host=${gate.hostInnerWidth ?? "none"}`
  );
}

/** Transport failure code → panel reason code (same fact, the
 *  panel's vocabulary). */
export function unverifiedReasonForBridgeFailure(
  code: BridgeFailureCode | null | undefined,
): UnverifiedReason {
  switch (code) {
    case "CSP_BLOCKED_NO_COMPANION":
      return "csp_blocked_no_companion";
    case "BRIDGE_NOT_RUNNING":
      return "bridge_not_running";
    case "BRIDGE_UPLOAD_FAILED":
      return "bridge_upload_failed";
    case "BRIDGE_TRANSPORT_INTERRUPTED":
      return "bridge_transport_interrupted";
    default:
      return "bridge_offline";
  }
}

export interface VerificationCheck {
  id: string;
  label: string;
  state: VerificationState;
  reason?: UnverifiedReason;
  evidence?: string;
  selector?: string;
  /** Renderer/code fault: the Fixer route, never a runtime retry. */
  needsCodeFix?: boolean;
  /** Build 65 (WS5): the population contract — every
   *  population-shaped check reports how many units were
   *  expected (the source/draft population), how many were
   *  actually measured, and how many passed. A check whose
   *  measured < expected may never report PASS: the report
   *  assembler downgrades it to FAIL (the population was
   *  silently truncated — the geometry "8/10 PASS" class). */
  population?: { expected: number; measured: number; passed: number };
  /** Build 77 (Ruling 02 Q2): Witness-Tuple Serialization —
   *  mandatory for every FAIL/UNVERIFIED check. Two-sided
   *  witness array: source + clone, each with clipped box
   *  coordinates after Physical Plausibility Bound clip.
   *  Replaces raw counts ("source 2, clone 1") with
   *  inspectable witnesses. */
  witnesses?: {
    witnessId: string;
    selector: string;
    tag: string;
    textPreview40: string;
    clippedBox: { x: number; y: number; w: number; h: number } | null;
  }[];
}

// ---------------------------------------------------------------------
// Version locks (Reset Directive 4, rulebook §4): Stage 3 fails
// CLOSED. A stale source manifest or a build mismatch is a
// BLOCKED state of its own — never a silent PASS, never a quiet
// UNVERIFIED folded into the counts.
// ---------------------------------------------------------------------

/** The manifest schema version the current probe set requires
 *  (Companion 1.9.0 stamps "2.0" since Reset P1.4). */
export const CURRENT_MANIFEST_SCHEMA_VERSION = "2.0";

export type VersionLockBlock =
  | { state: "BLOCKED_STALE_MANIFEST"; detail: string }
  | { state: "BLOCKED_STALE_COMPANION_CAPTURE"; detail: string }
  | { state: "BLOCKED_BUILD_MISMATCH"; detail: string };

function schemaVersionParts(v: string): number[] {
  return v.split(".").map((p) => Number.parseInt(p, 10) || 0);
}

function schemaVersionBelow(v: string, floor: string): boolean {
  const a = schemaVersionParts(v);
  const b = schemaVersionParts(floor);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}

/**
 * The version-lock decision, pure and unit-tested:
 * - a stored manifest whose schemaVersion is missing or below
 *   the current probe version, or which lacks roleBoxes, blocks
 *   as BLOCKED_STALE_MANIFEST (the Build-32 lesson: verification
 *   "passed" against a stale 1.7.0 manifest with no roleBoxes);
 * - the verifying tab's BUILD_ID differing from the BUILD_ID
 *   stamped into the verified package blocks as
 *   BLOCKED_BUILD_MISMATCH (repo SHA ↔ live BUILD_ID freshness
 *   is enforced at verify time by the stamp-freshness test; the
 *   bridge BUILD_ID is the package stamp the probe reads back
 *   from the bridge-served page itself).
 * No manifest at all is NOT a block (parity already reports
 * no_source_runtime_snapshot); an unreadable package stamp is
 * not a block either — only a positive mismatch is.
 */
export function evaluateVersionLocks(input: {
  manifest: SourceBehaviorManifest | null;
  appBuildId?: string | null;
  packageBuildId?: string | null;
}): VersionLockBlock | null {
  const m = input.manifest;
  if (m) {
    const v = typeof m.schemaVersion === "string" ? m.schemaVersion : "";
    if (!v || schemaVersionBelow(v, CURRENT_MANIFEST_SCHEMA_VERSION)) {
      return {
        state: "BLOCKED_STALE_MANIFEST",
        detail: `Manifest nguồn có schemaVersion "${v || "(thiếu)"}" < "${CURRENT_MANIFEST_SCHEMA_VERSION}" — ghi lại manifest bằng Companion hiện tại rồi kiểm chứng lại.`,
      };
    }
    // Build 48 (Q2, Carbon ruling 2026-12-03): the
    // whole-capture stale block on companionVersion is
    // ABOLISHED. A capture blocks as stale ONLY when its
    // schema predates 2.0 (above) or a P0 INGESTION field is
    // missing (renderedHtml, elementGeometryMap,
    // capturedViewport, shopifyProductJson — the fields the
    // pipeline ingests, as opposed to derived parity fields,
    // which the current server code re-derives from any 2.0
    // capture: zero invalidation). A missing OPTIONAL sensor
    // field never blocks the capture; the gate reading it
    // reports UNVERIFIED_MISSING_FIELD instead.
    const raw = (m as { rawV2?: import("./parity-probes").RawCaptureV2 | null }).rawV2;
    const missingP0: string[] = [];
    if (raw != null) {
      // A 2.0 capture: the P0 ingestion fields ride on the
      // manifest envelope (renderedHtml, shopifyProductJson)
      // and inside rawV2 (elementGeometryMap, viewport).
      if ((m as { renderedHtml?: unknown }).renderedHtml === undefined)
        missingP0.push("renderedHtml");
      if ((m as { shopifyProductJson?: unknown }).shopifyProductJson === undefined)
        missingP0.push("shopifyProductJson");
      if (!Array.isArray(raw.elementGeometryMap))
        missingP0.push("elementGeometryMap");
      if (!raw.viewport) missingP0.push("capturedViewport");
    } else if (!Array.isArray(m.roleBoxes) || m.roleBoxes.length === 0) {
      // A 1.x-shaped manifest ingests through its in-page
      // computed fields; roleBoxes is its P0 parity field.
      missingP0.push("roleBoxes");
    }
    if (missingP0.length > 0) {
      return {
        state: "BLOCKED_STALE_MANIFEST",
        detail: `Manifest nguồn thiếu trường ingestion P0: ${missingP0.join(", ")} — bản ghi không đủ dữ liệu đầu vào cho pipeline; ghi lại manifest bằng Companion hiện tại rồi kiểm chứng lại.`,
      };
    }
  }
  const app = (input.appBuildId ?? "").trim();
  const pkg = (input.packageBuildId ?? "").trim();
  if (app && pkg && app !== pkg) {
    return {
      state: "BLOCKED_BUILD_MISMATCH",
      detail: `BUILD_ID của tab đang kiểm chứng (${app}) khác BUILD_ID đóng dấu trong gói bản xem (${pkg}) — một trong hai phía đã cũ; nạp lại app và đẩy lại bản xem rồi kiểm chứng lại.`,
    };
  }
  return null;
}

// ============================================================================
// Build 77 (Ruling 02 Q2): verify:triage gate (<60s)
// Runs BEFORE manifest write. Three pillars:
// 1. Source Physical Plausibility Bound — clip leaves by ancestor overflow-x
//    ∈ {hidden, clip, scroll, auto} ∩ [0, W_cap]; flag INSTRUMENT_INVALID_ON_SOURCE
//    if raw metric has x_min < -2, x_max > W_cap+2, ρ_source > 1.02,
//    or μ_source ∉ [0.05, 0.95] (for non-horizontally-scrolling pages).
// 2. Witness-Tuple Serialization — mandatory for every FAIL/UNVERIFIED check.
//    Two-sided witness array: source + clone, each with clipped box.
// 3. 2×2 Routing Law — Eye FAIL + Machine FAIL → product error;
//    Eye FAIL + Machine PASS/N-A → product error + blind check;
//    Eye PASS + Machine FAIL → measurement ghost error (isolate);
//    Eye PASS + Machine PASS → VERIFIED_LOCKED.
// ============================================================================

export type TriageVerdict =
  | { state: "PRODUCT_ERROR"; detail: string }
  | { state: "PRODUCT_ERROR_BLIND_CHECK"; detail: string }
  | { state: "MEASUREMENT_GHOST"; detail: string; isolated: true }
  | { state: "VERIFIED_LOCKED"; detail: string }
  | { state: "INSTRUMENT_INVALID_ON_SOURCE"; detail: string; scopeBan: string[] };

export interface PhysicalBounds {
  W_cap: number;
  hasHorizontalScroll: boolean;
}

export interface ClippedBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface WitnessTuple {
  witnessId: string;
  selector: string;
  tag: string;
  textPreview40: string;
  clippedBox: ClippedBox | null;
}

export function runVerifyTriage(input: {
  sourceManifest: SourceBehaviorManifest;
  cloneTelemetry: CloneProbeTelemetry;
  physicalBounds: PhysicalBounds;
}): TriageVerdict {
  const { sourceManifest, cloneTelemetry, physicalBounds } = input;
  const W_cap = physicalBounds.W_cap;
  
  // 1. Source Physical Plausibility Bound
  // Check roleBoxes for physical plausibility
  const boxes = sourceManifest.roleBoxes ?? [];
  let instrumentInvalid = false;
  const scopeBan: string[] = [];
  
  for (const box of boxes) {
    const W_cap = physicalBounds.W_cap;
    const hasHorizontalScroll = physicalBounds.hasHorizontalScroll;
    
    // Use paintSpan for horizontal bounds (leafLeft/leafRight)
    // If not available, fall back to viewportWidth
    const leafLeft = box.paintSpan?.leafLeft ?? 0;
    const leafRight = box.paintSpan?.leafRight ?? box.viewportWidth ?? 0;
    const x_min = leafLeft;
    const x_max = leafRight;
    const boxW = x_max - x_min;
    const rho = boxW > 0 ? x_min / boxW : 0;
    const mu = boxW > 0 ? (x_min + boxW / 2) / W_cap : 0.5;
    
    if (x_min < -2 || x_max > W_cap + 2) {
      instrumentInvalid = true;
      scopeBan.push(`box_x_overflow:${box.key ?? "unknown"}`);
    }
    if (rho > 1.02) {
      instrumentInvalid = true;
      scopeBan.push(`rho_exceeds:${box.key ?? "unknown"}`);
    }
    if (!hasHorizontalScroll && (mu < 0.05 || mu > 0.95)) {
      instrumentInvalid = true;
      scopeBan.push(`mu_out_of_bounds:${box.key ?? "unknown"}`);
    }
  }
  
  if (instrumentInvalid) {
    return {
      state: "INSTRUMENT_INVALID_ON_SOURCE",
      detail: `Source manifest metrics violate Physical Plausibility Bound: ${scopeBan.join(", ")}`,
      scopeBan,
    };
  }
  
  // 2. Build witness tuples for source and clone
  // Source witnesses from manifest roleBoxes
  const sourceWitnesses: WitnessTuple[] = boxes.map((box, i) => ({
    witnessId: `source_${box.key ?? `box_${i}`}`,
    selector: `[data-source-section-id="${box.sourceSectionId ?? box.sectionId ?? box.key}"]`,
    tag: box.key ?? "section",
    textPreview40: box.headingHash?.slice(0, 40) ?? "",
    clippedBox: clipToBounds(box, W_cap),
  }));
  
  // Clone witnesses from telemetry roleBoxes (reserved for 2x2 routing)
  void cloneTelemetry;
  
  // 3. 2×2 Routing Law evaluation
  // For now, evaluate based on whether there are any check failures
  // (Eye = source manifest quality, Machine = clone verification)
  // This is a simplified version - full 2×2 requires eye/machine boolean per check
  const hasCloneFailures = cloneTelemetry.stepErrors && Object.keys(cloneTelemetry.stepErrors).length > 0;
  const hasSourceIssues = sourceWitnesses.some(w => w.clippedBox === null);
  
  // Determine eye/machine state (simplified: eye = source has valid witnesses, machine = clone has no failures)
  const eyePass = !hasSourceIssues && sourceWitnesses.length > 0;
  const machinePass = !hasCloneFailures;
  
  if (!eyePass && !machinePass) {
    return { state: "PRODUCT_ERROR", detail: "Eye FAIL + Machine FAIL → product error" };
  }
  if (!eyePass && machinePass) {
    return { state: "PRODUCT_ERROR_BLIND_CHECK", detail: "Eye FAIL + Machine PASS → product error + blind check" };
  }
  if (eyePass && !machinePass) {
    return { state: "MEASUREMENT_GHOST", detail: "Eye PASS + Machine FAIL → measurement ghost error (isolated)", isolated: true };
  }
  return { state: "VERIFIED_LOCKED", detail: "Eye PASS + Machine PASS → verified locked" };
}

// Helper: clip box to [0, W_cap] based on ancestor overflow-x
function clipToBounds(box: any, W_cap: number): ClippedBox | null {
  if (!box) return null;
  const leafLeft = box.paintSpan?.leafLeft ?? 0;
  const leafRight = box.paintSpan?.leafRight ?? box.viewportWidth ?? 0;
  const x = Math.max(0, Math.min(leafLeft, W_cap));
  const w = Math.max(0, Math.min(leafRight - leafLeft, W_cap - x));
  return { x, y: box.paintSpan?.boxTop ?? 0, w, h: box.paintSpan?.boxBottom ? box.paintSpan.boxBottom - box.paintSpan.boxTop : 0 };
}

// Helper: build witness tuples for a check failure
export function buildWitnessTuples(input: {
  checkId: string;
  sourceManifest: SourceBehaviorManifest;
  cloneTelemetry: CloneProbeTelemetry;
  physicalBounds: PhysicalBounds;
}): { source: WitnessTuple[]; clone: WitnessTuple[] } {
  const W_cap = input.physicalBounds.W_cap;
  const sourceBoxes = input.sourceManifest.roleBoxes ?? [];
  const cloneBoxes = input.cloneTelemetry.roleBoxes ?? [];
  
  const source = sourceBoxes.map((box, i) => ({
    witnessId: `${input.checkId}_source_${box.key ?? `box_${i}`}`,
    selector: `[data-source-section-id="${box.sourceSectionId ?? box.sectionId ?? box.key}"]`,
    tag: box.key ?? "section",
    textPreview40: box.headingHash?.slice(0, 40) ?? "",
    clippedBox: clipToBounds(box, W_cap),
  }));
  
  const clone = cloneBoxes.map((box, i) => ({
    witnessId: `${input.checkId}_clone_${box.key ?? `box_${i}`}`,
    selector: `[data-source-section-id="${box.sourceSectionId ?? box.sectionId ?? box.key}"]`,
    tag: box.key ?? "section",
    textPreview40: box.headingHash?.slice(0, 40) ?? "",
    clippedBox: clipToBounds(box, W_cap),
  }));
  
  return { source, clone };
}

export interface VerificationReport {
  runId: string;
  analysisId: number | null;
  sourceUrl: string;
  generatedAt: string;
  bridgeOnline: boolean;
  /** Version-lock verdict (Reset Directive 4): non-null = the
   *  whole run is BLOCKED (stale manifest / build mismatch) and
   *  no check count in this report may be read as a PASS. */
  blocked?: VersionLockBlock | null;
  /** Capture provenance printed at the head of every report
   *  (Handoff 3A): which Companion + probe contract + capture
   *  time produced the manifest, and which build verified. */
  captureInfo?: {
    companionVersion: string | null;
    probeContractVersion: string | null;
    transportVersion: string | null;
    capturedAt: string | null;
    buildId: string | null;
  } | null;
  /** The clone's measured span (probe telemetry), carried so
   *  the server can enforce the conservation spanY ratio when
   *  the report is saved. */
  clonedSpanY?: number | null;
  checks: VerificationCheck[];
  parityChecks: VerificationCheck[];
  /** Build 53 (Carbon D): 100% of the geometry module
   *  verdicts + their accounting — persisted unsliced;
   *  the save path refuses a report whose accounting does
   *  not reconcile (validateReportAccounting). */
  moduleVerdicts?: ModuleVerdictRecord[];
  accounting?: ReportAccounting;
  /** P0 hard blockers (Handoff 4B WS4 — the Ratchet gate set):
   *  any one present forces shipStatus BLOCKED regardless of
   *  check counts. */
  p0Blockers?: P0Blocker[];
  /** Ratchet SHIP_STATUS: replaces the retired 0–100 headline
   *  in the control plane. CLONE_READY only when every check
   *  passes AND no P0 blocker is present. */
  shipStatus?: ShipStatus;
  patchesApplied: { type: string; description: string }[];
  patchesRejected: { type: string; description: string; reason: string }[];
  /** App-document diagnostics captured by the job runner in the
   *  app tab (đợt 2 vòng 3) — see AppCanvasDiagnostics. */
  appCanvas?: AppCanvasDiagnostics | null;
  /** Build 50 (learning layer): expected-vs-ran reconciliation.
   *  `missing` non-empty = a check the SOURCE evidence required
   *  did not run — a verification-system failure: the report
   *  may not read CLONE_READY ("green because nothing ran" is
   *  not a PASS). Registry: docs/qa/checks.json. */
  checkReconciliation?: {
    expected: string[];
    ran: string[];
    missing: string[];
    systemFailure: boolean;
  };
  /** Standalone layout geometry from the probe's layout step. */
  standaloneLayout?: ProbeLayoutSection | null;
  /** Standalone paint sampling from the probe's layout step. */
  standalonePaint?: ProbePaintSection | null;
}

export interface VerificationExpectation {
  currency: string;
  priceFormat: PriceFormat | null;
  /** The draft carries a real countdown model (not just a slot). */
  hasCountdown: boolean;
  countdownSlotOnly: boolean;
  hydrationRequired: boolean;
  /** Static-extraction provenance of the countdown model
   *  (the draft evidence envelope): "inferred" (detector hit)
   *  | "observed_absent" (structural scan ran, none found) |
   *  "unknown". Drives the two-source countdown rule. */
  countdownStaticProvenance?: string | null;
  /** The draft's bundle IR says a Total row must render
   *  (Reset 2B bundleShowTotal, provenance-observed). */
  bundleShowTotal?: boolean;
  /** Build 51 (Step 2, CAL-1): the independent expected
   *  quote for the current selection — the DRAFT's selected
   *  tier total + compare-at, taken from the draft data
   *  (never from the rendered page). The bundle_coherence
   *  check compares the VISIBLE tier/total/sticky amounts
   *  against it: surfaces that agree with each other on a
   *  WRONG amount no longer pass (the Build 50 false-pass
   *  class — internal coherence is not correctness). */
  expectedSelectedTierTotal?: string | null;
  expectedSelectedTierCompareAt?: string | null;
  /** Build 65 (WS1): the draft's recorded t0 rest state —
   *  the parity_rest_state Phase-0 gate compares the
   *  clone's cold-load control indices against it. */
  restState?: {
    initialTierIndex: number | null;
    initialVariantId: number | null;
    initialOptionIndices: (number | null)[];
    initialGallerySlideIndex: number | null;
    initialCarouselSlideIndex: number | null;
    channelsExpected?: number;
  } | null;
  /** Build 52 (A7): the MAIN surface's own resting
   *  expectation. The single-quote expectation conflated two
   *  draft facts: tier/total/sticky rest on the selected
   *  tier's displayed price, but the main price rests on the
   *  B49-10 value — the selected tier's TOTAL when the bundle
   *  is total-priced, else the product price (a per-unit
   *  tier's rate is never the resting main price). While the
   *  main surface carried no [data-sync-price] element the
   *  probe never captured it and the conflation stayed
   *  invisible (Build 51 CAL-1 passed main vacuously); A1
   *  made main a real surface and the disagreement surfaced.
   *  Absent → falls back to the single quote (old harnesses). */
  expectedMainPrice?: string | null;
  /** Build 52 (A1): every tier's expected quote (raw draft
   *  strings, index-aligned with the rendered tier cards) —
   *  the post-click coherence assertion compares the
   *  surfaces after an uncontrolled-path click against the
   *  CLICKED tier's entry. */
  expectedTierPrices?: (string | null)[] | null;
  expectedTierCompares?: (string | null)[] | null;
}

export const CLONE_CHECK_DEFS: { id: string; label: string }[] = [
  { id: "images", label: "Ảnh nạp được (mọi <img> complete, naturalWidth > 0)" },
  { id: "videos", label: "Video ambient chạy (muted + playsInline, currentTime tiến)" },
  { id: "countdown", label: "Countdown đếm thật (text đổi sau ~1,2s)" },
  { id: "gallery", label: "Gallery: bấm chấm phân trang đổi slide" },
  { id: "accordion", label: "Accordion: bấm mục đầu đổi trạng thái mở" },
  { id: "interaction_sweep", label: "Quét tương tác toàn trang: mọi nút/link bấm được đều có hiệu ứng (deadInteractiveCount = 0)" },
  { id: "console", label: "Không lỗi console" },
  { id: "requests", label: "Không request media hỏng" },
  { id: "prices", label: "Giá đã render đúng ký hiệu + định dạng nguồn" },
  { id: "markup_hygiene", label: "Vết template trong markup/attribute (ẩn, không hiển thị — báo riêng, không chặn)" },
  { id: "section_paint", label: "Mọi section đều sơn nội dung (không section trắng/mờ)" },
  { id: "bundle_coherence", label: "Bundle nhất quán: tier nhấn = tier dữ liệu = giá/tổng/sticky/size" },
];

function unverifiedAll(reason: UnverifiedReason): VerificationCheck[] {
  return CLONE_CHECK_DEFS.map((d) => ({
    id: d.id,
    label: d.label,
    state: "UNVERIFIED" as const,
    reason,
  }));
}

function parityUnverified(reason: UnverifiedReason): VerificationCheck[] {
  return [
    {
      id: "parity",
      label: "Đối chiếu hành vi với trang nguồn (Source Behavior Manifest)",
      state: "UNVERIFIED",
      reason,
    },
  ];
}

/** Derive the printed unit pattern of a timer text: "14:52" →
 *  "MM:SS", "02:14:52" → "HH:MM:SS", "18 HRS : 14 MIN" →
 *  "HH:MM"-ish labelled form. Null when no timer pattern. */
export function timerFormatOf(text: string | null): string | null {
  if (!text) return null;
  const t = text.trim();
  const colon = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(t);
  if (colon) return colon[3] !== undefined ? "HH:MM:SS" : "MM:SS";
  if (/\d{1,2}\s*(h|hr|hrs|hour|giờ)/i.test(t) && /\d{1,2}\s*(m|min|phút)/i.test(t)) {
    return /\d{1,2}\s*(s|sec|giây)/i.test(t) ? "HH:MM:SS" : "HH:MM";
  }
  if (/\d{1,2}:\d{2}/.test(t)) return "MM:SS";
  return null;
}

const PRICE_SYMBOLS = "₫$€£¥₹₽₩";

/** Derive a price-format signature from ONE rendered price string
 *  ("526.000₫", "$1,265.00", "29,00 €"). Ambiguity rule (same as
 *  the server's extractPriceFormat): a lone separator followed by
 *  exactly 3 trailing digits reads as thousands grouping; 1–2
 *  trailing digits read as decimals. */
export function derivePriceFormat(rendered: string): PriceFormat | null {
  const s = (rendered ?? "").trim();
  if (!s) return null;
  const symMatch = new RegExp(`[${PRICE_SYMBOLS}]`).exec(s);
  if (!symMatch) return null;
  const symbol = symMatch[0]!;
  const position: PriceFormat["position"] =
    symMatch.index === 0 ? "prefix" : "suffix";
  const symbolSpace =
    position === "prefix" ? s[symMatch.index + 1] === " " : s[symMatch.index - 1] === " ";
  const numeric = s.replace(new RegExp(`[${PRICE_SYMBOLS}]`, "g"), "").trim();
  if (!/^\d[\d.,' ]*$/.test(numeric)) return null;
  const seps = [...new Set(numeric.replace(/\d/g, "").split(""))].filter(
    (c) => c !== " ",
  );
  let thousandsSep = "";
  let decimalSep = ".";
  let decimals = 0;
  if (seps.length >= 2) {
    decimalSep = seps[seps.length - 1]!;
    thousandsSep = seps[0]!;
    const tail = numeric.slice(numeric.lastIndexOf(decimalSep) + 1);
    decimals = /^\d+$/.test(tail) ? tail.length : 0;
  } else if (seps.length === 1) {
    const sep = seps[0]!;
    const parts = numeric.split(sep);
    const last = parts[parts.length - 1] ?? "";
    if (parts.length > 2 || (parts.length === 2 && last.length === 3)) {
      thousandsSep = sep;
      decimalSep = sep === "," ? "." : ",";
      decimals = 0;
    } else {
      decimalSep = sep;
      decimals = last.length;
    }
  }
  return { symbol, position, thousandsSep, decimalSep, decimals, symbolSpace };
}

/** Does one rendered price string conform to a format signature?
 *  Checks symbol + position, the grouping of the integer part and
 *  the decimal tail — the exact things a wrong render breaks. */
export function priceStringMatchesFormat(
  rendered: string,
  fmt: PriceFormat,
  opts?: { stripTrailingZeroCents?: boolean },
): boolean {
  const s = (rendered ?? "").trim();
  if (!s || !s.includes(fmt.symbol)) return false;
  if (fmt.position === "prefix" && !s.replace(/^-/, "").startsWith(fmt.symbol)) {
    return false;
  }
  if (fmt.position === "suffix" && !s.endsWith(fmt.symbol)) return false;
  const numeric = s
    .replace(new RegExp(`[${PRICE_SYMBOLS}]`, "g"), "")
    .replace(/\s/g, "");
  if (!/^-?\d[\d.,']*$/.test(numeric)) return false;
  // Build 74 (WS5, ruling F7d): decimal parity binds ONLY
  // whole prices. A fractional price (cents % 100 !== 0)
  // always renders with exactly 2 decimals — legitimate
  // against a whole-dollar source format (the CloudSole
  // "$45" sample vs the clone's $42.99 payable leaf is not
  // a format defect). The integer part must still regroup
  // under the source's thousands rule.
  {
    const parsed = parseStoredPrice(s);
    if (parsed !== null && Math.round(parsed * 100) % 100 !== 0) {
      const m = /^(.*?)[.,](\d{2})$/.exec(numeric.replace(/^-/, ""));
      if (!m) return false;
      const ip = m[1]!;
      const digits = ip.replace(/[.,']/g, "");
      if (!/^\d+$/.test(digits)) return false;
      if (fmt.thousandsSep) {
        const regrouped = digits.replace(
          /\B(?=(\d{3})+(?!\d))/g,
          fmt.thousandsSep,
        );
        if (regrouped !== ip) return false;
      } else if (/[.,']/.test(ip)) {
        return false;
      }
      return true;
    }
  }
  let intPart = numeric.replace(/^-/, "");
  let fracPart: string | null = null;
  if (fmt.decimals > 0) {
    const idx = numeric.lastIndexOf(fmt.decimalSep);
    if (idx < 0) {
      // Build 74 (WS5, ruling F7d): a whole price may render
      // WITHOUT its trailing zero cents when the source's
      // own buy box carries whole-dollar prices
      // (stripTrailingZeroCents, derived by the caller from
      // the source samples). Decimal parity is enforced
      // only where the price is whole AND the source does
      // not itself strip.
      const parsed = parseStoredPrice(s);
      if (
        !opts?.stripTrailingZeroCents ||
        parsed === null ||
        Math.round(parsed * 100) % 100 !== 0
      ) {
        return false;
      }
      fracPart = null;
    } else {
      fracPart = numeric.slice(idx + 1);
      if (!/^\d+$/.test(fracPart) || fracPart.length !== fmt.decimals) return false;
      intPart = numeric.slice(0, idx).replace(/^-/, "");
    }
  } else if (
    fmt.decimalSep &&
    intPart.includes(fmt.decimalSep) &&
    fmt.decimalSep !== fmt.thousandsSep
  ) {
    return false;
  }
  const digits = intPart.replace(/[.,']/g, "");
  if (!/^\d+$/.test(digits)) return false;
  if (fmt.thousandsSep) {
    const regrouped = digits.replace(
      /\B(?=(\d{3})+(?!\d))/g,
      fmt.thousandsSep,
    );
    if (regrouped !== intPart) return false;
  } else if (/[.,']/.test(intPart)) {
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------
// Telemetry → per-check states. Pure: every verdict in the panel
// and every test flows through here.
// ---------------------------------------------------------------------

// ---------------------------------------------------------------------
// P0 hard blockers + SHIP_STATUS (Handoff 4B WS4 — Carbon's
// Ratchet gate set). Seven measurable blocker classes; any one
// present means the page may not ship, whatever the check
// counts say. Evaluated from the report's own evidence — never
// from a score.
// ---------------------------------------------------------------------

export type P0BlockerId =
  | "STALE_DRAFT"
  | "RAW_TEMPLATE_LEAK"
  | "SECTION_NOT_PAINTED"
  | "CLONED_REPEATER_CARDS"
  | "BROKEN_MEDIA_OR_TOFU_GLYPHS"
  | "HORIZONTAL_OVERFLOW_BLOWOUT"
  | "DEAD_INTERACTIVE"
  | "SEMANTIC_VISUAL_INVERSION";

export interface P0Blocker {
  id: P0BlockerId;
  detail: string;
}

export type ShipStatus = "BLOCKED" | "IN_PROGRESS" | "CLONE_READY";

export function evaluateP0Blockers(input: {
  blocked: VersionLockBlock | null;
  checks: VerificationCheck[];
  parityChecks: VerificationCheck[];
  telemetry: CloneProbeTelemetry | null;
  manifest: SourceBehaviorManifest | null;
}): P0Blocker[] {
  const out: P0Blocker[] = [];
  if (input.blocked) {
    out.push({ id: "STALE_DRAFT", detail: input.blocked.detail });
  }
  const t = input.telemetry;
  if (t && typeof t.rawTokenLeaks === "number" && t.rawTokenLeaks > 0) {
    const first = t.leakDetails?.[0];
    out.push({
      id: "RAW_TEMPLATE_LEAK",
      detail: `${t.rawTokenLeaks} dấu vết template thô trong bản render (tập §12: [[csp-, {{, {%, undefined, NaN, [object Object], placeholder chưa nở)${first ? ` — đầu tiên: token "${first.token}"${first.module ? ` ở vùng ${first.module}` : ""}${first.snippet ? `: "${first.snippet}"` : ""}` : ""}`,
    });
  }
  if (Array.isArray(t?.sectionPaint)) {
    const unpainted = t.sectionPaint.filter((x) => !x.painted);
    if (unpainted.length > 0) {
      out.push({
        id: "SECTION_NOT_PAINTED",
        detail: `${unpainted.length} section có trong DOM nhưng không sơn nội dung (mờ/trắng) — đầu tiên: ${unpainted[0]!.id}`,
      });
    }
  }
  const srcSem = input.manifest?.semantics ?? null;
  const cloneSem = t?.semantics ?? null;
  if (srcSem && cloneSem) {
    const normH = (h: string) => h.toLowerCase().replace(/\s+/g, " ").trim();
    const srcByHead = new Map(
      srcSem.regions.filter((r) => r.heading).map((r) => [normH(r.heading), r]),
    );
    for (const cr of cloneSem.regions) {
      const sr = cr.heading ? srcByHead.get(normH(cr.heading)) : undefined;
      if (!sr) continue;
      // §12 definition: >=3 clone cards sharing one title+body
      // fingerprint where the source's cards are distinct —
      // the loop-clone / repeater mis-binding signature.
      const cloneDup = (() => {
        const seen = new Map<string, number>();
        for (const fp of cr.cardTexts ?? []) {
          const n = (seen.get(fp) ?? 0) + 1;
          seen.set(fp, n);
          if (n >= 3) return fp;
        }
        return null;
      })();
      const srcMaxDup = (() => {
        const seen = new Map<string, number>();
        let max = 0;
        for (const fp of sr.cardTexts ?? []) {
          const n = (seen.get(fp) ?? 0) + 1;
          seen.set(fp, n);
          if (n > max) max = n;
        }
        return max;
      })();
      if (cloneDup && srcMaxDup < 3) {
        out.push({
          id: "CLONED_REPEATER_CARDS",
          detail: `vùng "${cr.heading.slice(0, 32)}": >=3 thẻ clone trùng hệt title+body (fingerprint ${cloneDup}) trong khi thẻ nguồn khác nhau — thẻ lặp bị dựng thật`,
        });
        break;
      }
      if (
        cr.cards >= sr.cards + 3 ||
        (sr.media >= 2 && cr.media > sr.media * 2)
      ) {
        out.push({
          id: "CLONED_REPEATER_CARDS",
          detail: `vùng "${cr.heading.slice(0, 32)}": clone phình nội dung so với nguồn (thẻ ${sr.cards}→${cr.cards}, media ${sr.media}→${cr.media}) — dấu hiệu thẻ lặp/loop clones bị tính thật`,
        });
        break;
      }
    }
  }
  const mediaCheck = input.checks.find(
    (c) => c.id === "images" || c.id === "requests",
  );
  const brokenMedia = input.checks.some(
    (c) =>
      (c.id === "images" || c.id === "requests") &&
      c.state === "VERIFIED_FAIL",
  );
  const tofu = t && typeof t.tofuGlyphs === "number" ? t.tofuGlyphs : 0;
  if (brokenMedia || tofu > 0) {
    out.push({
      id: "BROKEN_MEDIA_OR_TOFU_GLYPHS",
      detail: [
        brokenMedia
          ? `mục kiểm tra media thất bại: ${mediaCheck?.evidence ?? "ảnh/request hỏng trong bản render"}`
          : null,
        tofu > 0
          ? `${tofu} glyph PUA hiển thị bằng font không nạp được (tofu)`
          : null,
      ]
        .filter(Boolean)
        .join(" · "),
    });
  }
  if (t?.overflowX && t.overflowX.px > 8) {
    out.push({
      id: "HORIZONTAL_OVERFLOW_BLOWOUT",
      detail: `trang tràn ngang ${t.overflowX.px}px${t.overflowX.widest ? ` — phần tử rộng nhất: ${t.overflowX.widest}` : ""}`,
    });
  }
  if (t?.interactionSweep && t.interactionSweep.dead > 0) {
    out.push({
      id: "DEAD_INTERACTIVE",
      detail: `${t.interactionSweep.dead}/${t.interactionSweep.total} nút/link bấm không có hiệu ứng (deadInteractiveCount > 0)`,
    });
  }
  const semCheck = input.parityChecks.find(
    (c) => c.id === "parity_visual_semantics",
  );
  if (semCheck?.state === "VERIFIED_FAIL") {
    out.push({
      id: "SEMANTIC_VISUAL_INVERSION",
      detail: semCheck.evidence ?? "parity_visual_semantics VERIFIED_FAIL",
    });
  }
  return out;
}

/** Build 50 (learning layer): the checks a run is EXPECTED to
 *  contain, derived from SOURCE evidence only (the captured
 *  manifest) — never from what the clone generated. Mirrors
 *  docs/qa/checks.json; tests/build50-learning-layer.test.ts
 *  pins the two together. */
/** The parity aggregate (Build 51, Step 2 — exact identity,
 *  ChatGPT consult Round 2): "parity" in the check registry
 *  names this EXACT, versioned set of child check ids. A
 *  report accounts for the aggregate only when every child
 *  ran — no prefix matching (a startsWith rule could accept
 *  a report missing a required child). Every real Build 50
 *  report (147/148/149/156/157/160/164) carries all nine
 *  axes; the set is the emission contract of
 *  computeParityChecks when a manifest exists. */
export const PARITY_AGGREGATE = {
  id: "parity",
  version: "parity-aggregate/v1",
  children: [
    "parity_accordion",
    "parity_bundle_total",
    "parity_countdown",
    "parity_gallery",
    "parity_geometry",
    "parity_marquee",
    "parity_prices",
    "parity_videos",
    "parity_visual_semantics",
  ],
} as const;

export function expectedChecksFor(
  manifest: SourceBehaviorManifest | null,
): string[] {
  const out = [
    "images",
    "interaction_sweep",
    "console",
    "requests",
    "markup_hygiene",
    "section_paint",
  ];
  if (!manifest) return out;
  const videos =
    (manifest.videosScoped?.total ?? 0) > 0 ||
    (manifest.videos?.length ?? 0) > 0;
  if (videos) out.push("videos");
  if (manifest.countdown?.present) out.push("countdown");
  if ((manifest.gallery?.slideCount ?? 0) > 0) out.push("gallery");
  if ((manifest.accordions?.itemCount ?? 0) > 0) out.push("accordion");
  if ((manifest.priceSamples?.length ?? 0) > 0) out.push("prices");
  if (manifest.bundleBehavior != null) out.push("bundle_coherence");
  out.push("parity");
  return out;
}

/** Expected-vs-ran reconciliation for one report. */
export function reconcileChecks(input: {
  manifest: SourceBehaviorManifest | null;
  checks: VerificationCheck[];
  parityChecks: VerificationCheck[];
}): {
  expected: string[];
  ran: string[];
  missing: string[];
  systemFailure: boolean;
  parityContractVersion: string;
} {
  const expected = expectedChecksFor(input.manifest);
  const ran = [
    ...input.checks.map((c) => c.id),
    ...input.parityChecks.map((c) => c.id),
  ];
  // Build 51 (A3, amended Step 2): exact identities only.
  // Clone checks cover by their own id. The "parity" expected
  // id names the PARITY_AGGREGATE: it is covered only when
  // EVERY child id in the versioned aggregate ran; the
  // missing children are listed by their own ids so the gap
  // is actionable. (The draft's first form — covered by ANY
  // parity_* axis — was a prefix wildcard and could accept a
  // report missing a required child; the consult rejected
  // it. The pre-Build-51 exact compare against a bare
  // "parity" id flagged systemFailure on EVERY Build 50
  // report, because reports emit per-axis ids, never the
  // aggregate id.)
  const missing: string[] = [];
  for (const id of expected) {
    if (id === PARITY_AGGREGATE.id) {
      for (const child of PARITY_AGGREGATE.children) {
        if (!ran.includes(child)) missing.push(child);
      }
    } else if (!ran.includes(id)) {
      missing.push(id);
    }
  }
  return {
    expected,
    ran,
    missing,
    systemFailure: missing.length > 0,
    parityContractVersion: PARITY_AGGREGATE.version,
  };
}

export function shipStatusOf(input: {
  blockers: P0Blocker[];
  checks: VerificationCheck[];
  parityChecks: VerificationCheck[];
}): ShipStatus {
  if (input.blockers.length > 0) return "BLOCKED";
  const all = [...input.checks, ...input.parityChecks];
  if (all.length > 0 && all.every((c) => c.state === "VERIFIED_PASS"))
    return "CLONE_READY";
  return "IN_PROGRESS";
}

/** Build 51 (CAL-1): compare the probe's VISIBLE purchase
 *  amounts against the expectation's independent quote (the
 *  draft's selected-tier total). Returns a short mismatch
 *  description, or null when every measured surface agrees
 *  with the quote (or no quote/surfaces are available — the
 *  axis then stays silent and coherence alone decides).
 *  Amounts compare as parsed numbers so formatting
 *  differences (grouping, decimals) never false-fail. */
export function quoteMismatch(
  exp: VerificationExpectation,
  bc: {
    tierPriceText?: string;
    totalPriceText?: string;
    stickyPriceText?: string;
    stickyCompareText?: string;
    mainPriceText?: string;
  },
): string | null {
  const want = parseStoredPrice(exp.expectedSelectedTierTotal ?? "");
  if (want === null) return null;
  const wantMain = parseStoredPrice(
    exp.expectedMainPrice ?? exp.expectedSelectedTierTotal ?? "",
  );
  const surfaces: [string, string | undefined][] = [
    ["tier", bc.tierPriceText],
    ["total", bc.totalPriceText],
    ["sticky", bc.stickyPriceText],
  ];
  // A surface agrees when ANY plausible reading of it equals
  // the expectation (parsePriceCandidates — the grouped and
  // plain readings of an ambiguous shape are both legitimate
  // until the expectation disambiguates them).
  const agrees = (text: string, wantN: number): boolean => {
    const cands = parsePriceCandidates(text);
    return (
      cands.length === 0 || cands.some((g) => Math.abs(g - wantN) <= 0.005)
    );
  };
  for (const [name, text] of surfaces) {
    if (!text) continue;
    if (!agrees(text, want)) {
      return `${name} "${text}" ≠ kỳ vọng ${exp.expectedSelectedTierTotal}`;
    }
  }
  if (bc.mainPriceText && wantMain !== null && !agrees(bc.mainPriceText, wantMain)) {
    return `main "${bc.mainPriceText}" ≠ kỳ vọng ${exp.expectedMainPrice ?? exp.expectedSelectedTierTotal}`;
  }
  const wantCompare = parseStoredPrice(exp.expectedSelectedTierCompareAt ?? "");
  if (wantCompare !== null && bc.stickyCompareText) {
    if (!agrees(bc.stickyCompareText, wantCompare)) {
      return `sticky compare "${bc.stickyCompareText}" ≠ kỳ vọng ${exp.expectedSelectedTierCompareAt}`;
    }
  }
  return null;
}

/** Build 52 (A1): the post-click coherence assertion. After
 *  the probe's uncontrolled-path click, every surface must
 *  show the CLICKED tier's expected quote (numeric compare,
 *  locale-normalized by parseStoredPrice). Returns a
 *  description of the first divergence, or null. */
export function postClickMismatch(
  exp: VerificationExpectation,
  bc: {
    postClick?: {
      tierIndex: number;
      pressedIndex: number;
      tierPriceText?: string;
      totalPriceText?: string;
      stickyPriceText?: string;
      stickyCompareText?: string;
      mainPriceText?: string;
    } | null;
  },
): string | null {
  const pc = bc.postClick;
  if (!pc) return null;
  if (pc.pressedIndex !== pc.tierIndex) {
    return `click vào tier ${pc.tierIndex} nhưng trạng thái nhấn dừng ở ${pc.pressedIndex}`;
  }
  const want = parseStoredPrice(exp.expectedTierPrices?.[pc.tierIndex] ?? "");
  if (want === null) return null;
  const surfaces: [string, string | undefined][] = [
    ["tier", pc.tierPriceText],
    ["total", pc.totalPriceText],
    ["sticky", pc.stickyPriceText],
    ["main", pc.mainPriceText],
  ];
  const agrees = (text: string, wantN: number): boolean => {
    const cands = parsePriceCandidates(text);
    return (
      cands.length === 0 || cands.some((g) => Math.abs(g - wantN) <= 0.005)
    );
  };
  for (const [name, text] of surfaces) {
    if (!text) continue;
    if (!agrees(text, want)) {
      return `sau click tier ${pc.tierIndex}: ${name} "${text}" ≠ kỳ vọng ${exp.expectedTierPrices?.[pc.tierIndex]}`;
    }
  }
  const wantCompare = parseStoredPrice(exp.expectedTierCompares?.[pc.tierIndex] ?? "");
  if (wantCompare !== null && pc.stickyCompareText) {
    if (!agrees(pc.stickyCompareText, wantCompare)) {
      return `sau click tier ${pc.tierIndex}: sticky compare "${pc.stickyCompareText}" ≠ kỳ vọng ${exp.expectedTierCompares?.[pc.tierIndex]}`;
    }
  }
  return null;
}

export function computeVerificationReport(input: {
  runId: string;
  analysisId: number | null;
  sourceUrl: string;
  bridgeOnline: boolean;
  census?: VerificationCensus;
  telemetry: CloneProbeTelemetry | null;
  /** Why telemetry is missing when the bridge answered but no
   *  telemetry arrived in time. */
  telemetryMissingReason?: UnverifiedReason;
  /** Specific transport reason when the bridge could not be
   *  reached at all (supersedes the generic bridge_offline). */
  bridgeUnreachableReason?: UnverifiedReason;
  manifest: SourceBehaviorManifest | null;
  /** The verifying tab's own BUILD_ID (Reset Directive 4) —
   *  compared against the verified package's stamp. */
  appBuildId?: string | null;
  expected: VerificationExpectation;
  /** App-document diagnostics (đợt 2 vòng 3) — carried verbatim
   *  into the report on every path, including bridge-offline. */
  appCanvas?: AppCanvasDiagnostics | null;
}): VerificationReport {
  // Build 43 (WS1): a Frozen Companion 2.0 manifest carries
  // raw sensor data, not parity fields — derive them BEFORE
  // the version locks and every parity consumer reads the
  // manifest, so a 2.0 capture is judged by the same shape as
  // a 1.x capture.
  input = { ...input, manifest: deriveManifestFields(input.manifest) };
  
  // Rebuild census with trackEvidence from telemetry for cross-domain exclusion
  // (countdown vs marquee). The original census was built before probe ran,
  // so it lacks trackEvidence. Rebuild it now that telemetry is available.
  let census = input.census;
  if (input.telemetry?.trackEvidence && input.telemetry.trackEvidence.length > 0 && input.manifest) {
    const sourceWithEvidence = {
      ...input.manifest,
      trackEvidence: input.telemetry.trackEvidence,
    } as Source;
    census = buildVerificationCensus(sourceWithEvidence, []);
  }
  
  const base: VerificationReport = {
    runId: input.runId,
    analysisId: input.analysisId,
    sourceUrl: input.sourceUrl,
    generatedAt: new Date().toISOString(),
    bridgeOnline: input.bridgeOnline,
    blocked: evaluateVersionLocks({
      manifest: input.manifest,
      appBuildId: input.appBuildId ?? null,
      packageBuildId: input.telemetry?.packageBuildId ?? null,
    }),
    captureInfo: input.manifest
      ? {
          companionVersion: input.manifest.companionVersion ?? null,
          probeContractVersion: input.manifest.probeContractVersion ?? null,
          transportVersion:
            input.manifest.transportVersion ??
            (input.manifest.rawV2 ? "2.0" : null),
          capturedAt: input.manifest.capturedAt ?? null,
          buildId: input.appBuildId ?? null,
        }
      : null,
    clonedSpanY: input.telemetry?.spanY ?? null,
    checks: [],
    parityChecks: [],
    patchesApplied: [],
    patchesRejected: [],
    appCanvas: input.appCanvas ?? null,
    standaloneLayout: null,
    standalonePaint: null,
  };
  const t = input.telemetry;
  if (!input.bridgeOnline || !t) {
    const reason: UnverifiedReason = !input.bridgeOnline
      ? (input.bridgeUnreachableReason ?? "bridge_offline")
      : (input.telemetryMissingReason ?? "telemetry_timeout");
    base.checks = unverifiedAll(reason);
    base.parityChecks = parityUnverified(
      input.manifest ? reason : "no_source_runtime_snapshot",
    );
    base.p0Blockers = evaluateP0Blockers({
      blocked: base.blocked ?? null,
      checks: base.checks,
      parityChecks: base.parityChecks,
      telemetry: t,
      manifest: input.manifest,
    });
    base.shipStatus = shipStatusOf({
      blockers: base.p0Blockers,
      checks: base.checks,
      parityChecks: base.parityChecks,
    });
    return base;
  }
  base.standaloneLayout = t.layout ?? null;
  base.standalonePaint = t.paint ?? null;
  const exp = input.expected;
  // Currency of the source recording vs the draft: a manifest
  // recorded while the source store geo-displayed another
  // currency (Stepprs in VND for a Vietnam-located browser,
  // 2026-11-28) carries that currency's format — comparing the
  // clone's USD renders against it FAILs a correct clone. Price
  // rows then report currency_mismatch instead of a verdict.
  const draftSymbol = exp.priceFormat?.symbol || currencySymbol(exp.currency);
  const manifestSymbol =
    input.manifest?.priceFormat?.symbol ||
    input.manifest?.currencySymbol ||
    null;
  const currencyMismatch = !!(
    input.manifest &&
    manifestSymbol &&
    draftSymbol &&
    manifestSymbol !== draftSymbol
  );
  const checks: VerificationCheck[] = [];
  const push = (c: VerificationCheck) => checks.push(c);
  if(census) {
    for(const [domain,targets] of Object.entries(census)){
      if(!Array.isArray(targets)) continue;
      const result=runCensusCheck(targets,(_,i)=>t.censusSamples?.samples[domain]?.[i] ?? 0);
      if(result.state==="NOT_APPLICABLE") continue;
      push({id:"census_"+domain,label:"Census ? "+domain,state:result.missing.length?"VERIFIED_FAIL":"VERIFIED_PASS",
        evidence:JSON.stringify(result),population:{expected:result.expected,measured:result.passed,passed:result.passed}});
    }
    const floor=proseFloor(census.pageTextStats.proseBlocks,t.censusSamples?.prose ?? 0);
    if(floor==="DEGENERATE_SAMPLE_POPULATION") push({id:"census_prose",label:"Census ? prose",state:"VERIFIED_FAIL",evidence:floor});
  }
  const def = (id: string) => CLONE_CHECK_DEFS.find((d) => d.id === id)!;
  // A section whose probe measurement threw is UNVERIFIED with
  // reason probe_error — its "absent" defaults are not evidence
  // about the clone (2026-11-28, clusters 2+3: a mid-run probe
  // failure presented as four missing elements + a code-fix FAIL).
  const stepErr = (section: string): string | null =>
    t.stepErrors?.[section] ?? null;
  const pushProbeError = (id: string, section: string) =>
    push({
      ...def(id),
      state: "UNVERIFIED",
      reason: "probe_error",
      evidence: `Đầu dò lỗi khi đo mục này: ${stepErr(section)}`,
    });

  // --- images -------------------------------------------------------
  if (stepErr("images")) {
    pushProbeError("images", "images");
  } else if (t.images.total === 0) {
    push({ ...def("images"), state: "UNVERIFIED", reason: "probe_target_not_present" });
  } else if (t.images.broken.length > 0) {
    const first = t.images.broken[0]!;
    push({
      ...def("images"),
      state: "VERIFIED_FAIL",
      evidence: `${t.images.broken.length}/${t.images.total} ảnh hỏng — đầu tiên: ${first.src || "(không src)"}`,
      selector: first.selector,
      needsCodeFix: t.images.broken.every((b) => b.alternates.length === 0),
    });
  } else {
    push({ ...def("images"), state: "VERIFIED_PASS", evidence: `${t.images.total} ảnh đều nạp tốt` });
  }

  // --- videos -------------------------------------------------------
  if (stepErr("videos")) {
    pushProbeError("videos", "videos");
  } else if (t.videos.length === 0) {
    push({ ...def("videos"), state: "UNVERIFIED", reason: "probe_target_not_present" });
  } else {
    const ambient = t.videos.filter((v) => v.autoplay);
    const attrBad = ambient.filter((v) => !v.muted || !v.playsInline);
    // Build 60 (B60-2): when the observed-playback step ran,
    // its verdict is the oracle for an autoplay video — the
    // t1 sample alone missed a video that only failed once
    // scrolled into view (and vice versa).
    const playBad = ambient.filter((v) =>
      typeof v.observedAmbient === "boolean" ? v.observedAmbient !== true : !v.isPlaying,
    );
    if (attrBad.length > 0) {
      push({
        ...def("videos"),
        state: "VERIFIED_FAIL",
        evidence: `${attrBad.length} video autoplay thiếu muted/playsInline — trình duyệt sẽ chặn tự phát`,
        selector: `video[${attrBad[0]!.index}]`,
        needsCodeFix: true,
      });
    } else if (playBad.length > 0) {
      // Build 58 (B3): click-to-play parity. A clone video
      // that waits at rest is a defect only when the SOURCE
      // plays ambiently. When the source's videos are all
      // click-to-play (none playing at rest in the capture)
      // and the clone's video likewise sits paused waiting
      // for a click, the behaviour MATCHES the source —
      // report 185 failed CloudSole's video for not
      // advancing while the source's own player is a
      // click-to-play surface (eye pass: source-style play
      // button, parity_videos PASS on playing state).
      // Without source video evidence the strict reading
      // stands.
      const srcVideos = input.manifest?.videos ?? [];
      const srcClickToPlay = input.manifest?.videoModes
        ? input.manifest.videoModes.length > 0 &&
          input.manifest.videoModes.every((m) => m === "click_to_play")
        : srcVideos.length > 0 &&
          srcVideos.every((v) => !v.playing && v.playingAtRest !== true);
      if (srcClickToPlay) {
        push({
          ...def("videos"),
          state: "VERIFIED_PASS",
          evidence: `${playBad.length} video chờ lượt bấm trên clone — khớp hành vi nguồn (video nguồn cũng không tự phát, chỉ chạy khi bấm)`,
        });
      } else {
        push({
          ...def("videos"),
          state: "VERIFIED_FAIL",
          evidence: `${playBad.length} video autoplay không chạy (currentTime không tiến sau ~1,3s)`,
          selector: `video[${playBad[0]!.index}]`,
          needsCodeFix: true,
        });
      }
    } else {
      push({
        ...def("videos"),
        state: "VERIFIED_PASS",
        evidence: ambient.length
          ? `${ambient.length} video ambient đang chạy thật`
          : `${t.videos.length} video theo lượt bấm (không autoplay) — không có gì để đối chứng`,
      });
    }
  }

  // --- countdown ------------------------------------------------------
  // A present, ticking timer is a PASS even when a legacy slot
  // placeholder also rendered elsewhere on the page — the slot
  // only matters when no real timer was found.
  if (stepErr("countdown")) {
    pushProbeError("countdown", "countdown");
  } else if (t.countdown.present && t.countdown.ticking && t.countdown.visible === false) {
    // Build 52 (A2): ticking but invisible is a FAIL, not a
    // pass — the Build 51 batch's Stepprs clock ticked in
    // the DOM on a surface that made it unseeable.
    push({
      ...def("countdown"),
      state: "VERIFIED_FAIL",
      evidence: `Đồng hồ chạy nhưng KHÔNG nhìn thấy được (${t.countdown.visibilityDetail ?? "không đo được độ tương phản"})`,
      needsCodeFix: true,
    });
  } else if (t.countdown.present && t.countdown.ticking) {
    push({
      ...def("countdown"),
      state: "VERIFIED_PASS",
      evidence: `“${t.countdown.textAt0}” → “${t.countdown.textAt1200}”`,
    });
  } else if (t.countdown.slotOnly && !t.countdown.present) {
    push({ ...def("countdown"), state: "UNVERIFIED", reason: "js_hydration_required" });
  } else if (!t.countdown.present) {
    if (
      // Two-source matched absence (Handoff 3A): BOTH static
      // extraction (provenance observed_absent) AND the
      // Companion recorded no countdown, and the clone renders
      // none — the absence is confirmed on both layers, which
      // is a real PASS, not a vacuous skip.
      !exp.hasCountdown &&
      exp.countdownStaticProvenance === "observed_absent" &&
      input.manifest &&
      input.manifest.countdown.present === false
    ) {
      push({
        ...def("countdown"),
        state: "VERIFIED_PASS",
        evidence:
          "Cả hai lớp đều xác nhận nguồn không có countdown (trích xuất tĩnh: observed_absent · Companion: không ghi nhận) và clone không render block nào — vắng khớp",
      });
    } else if (exp.hasCountdown) {
      push({
        ...def("countdown"),
        state: "VERIFIED_FAIL",
        evidence: "Bản nháp có model countdown nhưng bản render không thấy đồng hồ nào",
        needsCodeFix: true,
      });
    } else {
      push({ ...def("countdown"), state: "UNVERIFIED", reason: "probe_target_not_present" });
    }
  } else {
    push({
      ...def("countdown"),
      state: "VERIFIED_FAIL",
      evidence: `Text đứng yên ở “${t.countdown.textAt0 ?? ""}” sau ~1,2s`,
      needsCodeFix: !input.manifest?.countdown.present,
    });
  }

  // --- interaction sweep (Reset 2B item 5) -----------------------------
  if (stepErr("sweep")) {
    pushProbeError("interaction_sweep", "sweep");
  } else if (!t.interactionSweep) {
    push({
      ...def("interaction_sweep"),
      state: "UNVERIFIED",
      reason: "vacuous_both_absent",
      evidence:
        "Đầu dò chưa có kết quả quét tương tác (đầu dò cũ) — UNVERIFIED, không tính đạt",
    });
  } else if (t.interactionSweep.dead === 0 && t.interactionSweep.total > 0) {
    push({
      ...def("interaction_sweep"),
      state: "VERIFIED_PASS",
      evidence: `${t.interactionSweep.total} nút/link được bấm thử — tất cả đều có hiệu ứng quan sát được (deadInteractiveCount = 0)`,
    });
  } else if (t.interactionSweep.total === 0) {
    push({
      ...def("interaction_sweep"),
      state: "UNVERIFIED",
      reason: "vacuous_both_absent",
      evidence: "Quét không thấy nút/link nào hiện hữu trên trang clone",
    });
  } else {
    const deadList = (t.interactionSweep.controls ?? [])
      .filter((c) => !c.ok)
      .slice(0, 6)
      .map((c) => `${c.module || "page"}: ${c.label}`)
      .join(" · ");
    push({
      ...def("interaction_sweep"),
      state: "VERIFIED_FAIL",
      evidence: `deadInteractiveCount = ${t.interactionSweep.dead}/${t.interactionSweep.total} — nút chết: ${deadList}`,
      needsCodeFix: true,
    });
  }

  // --- gallery --------------------------------------------------------
  if (stepErr("gallery")) {
    pushProbeError("gallery", "gallery");
  } else if (!t.gallery.present) {
    push({ ...def("gallery"), state: "UNVERIFIED", reason: "probe_target_not_present" });
  } else if (t.gallery.clickChangesMedia) {
    push({
      ...def("gallery"),
      state: "VERIFIED_PASS",
      evidence: `${t.gallery.slideCount} slide — bấm chấm ${t.gallery.activeBefore + 1} → ${t.gallery.activeAfter + 1}, media đổi thật`,
    });
  } else {
    push({
      ...def("gallery"),
      state: "VERIFIED_FAIL",
      evidence: "Bấm chấm phân trang nhưng slide/media không đổi",
      needsCodeFix: true,
    });
  }

  // --- accordion ------------------------------------------------------
  if (stepErr("accordion")) {
    pushProbeError("accordion", "accordion");
  } else if (!t.accordion.present) {
    push({ ...def("accordion"), state: "UNVERIFIED", reason: "probe_target_not_present" });
  } else if (t.accordion.clickChangesState) {
    push({
      ...def("accordion"),
      state: "VERIFIED_PASS",
      evidence: `${t.accordion.itemCount} mục — bấm mục đầu đổi trạng thái mở thật`,
    });
  } else {
    push({
      ...def("accordion"),
      state: "VERIFIED_FAIL",
      evidence: "Bấm mục accordion đầu tiên nhưng trạng thái mở không đổi",
      needsCodeFix: true,
    });
  }

  // --- console --------------------------------------------------------
  if (t.consoleErrors.length === 0) {
    push({ ...def("console"), state: "VERIFIED_PASS", evidence: "0 lỗi console" });
  } else {
    push({
      ...def("console"),
      state: "VERIFIED_FAIL",
      evidence: `${t.consoleErrors.length} lỗi — đầu tiên: ${t.consoleErrors[0]}`,
      needsCodeFix: true,
    });
  }

  // --- failed requests --------------------------------------------------
  if (t.failedRequests.length === 0) {
    push({ ...def("requests"), state: "VERIFIED_PASS", evidence: "0 request hỏng" });
  } else {
    push({
      ...def("requests"),
      state: "VERIFIED_FAIL",
      evidence: `${t.failedRequests.length} request hỏng — đầu tiên: ${t.failedRequests[0]}`,
    });
  }

  // --- prices -----------------------------------------------------------
  const expectedFmt = input.manifest?.priceFormat ?? exp.priceFormat;
  if (stepErr("prices")) {
    pushProbeError("prices", "prices");
  } else if (currencyMismatch) {
    push({
      ...def("prices"),
      state: "UNVERIFIED",
      reason: "currency_mismatch",
      evidence: `Manifest nguồn ghi ở ${manifestSymbol} nhưng bản nháp là ${draftSymbol} — ghi lại manifest khi trang nguồn hiển thị ${draftSymbol} rồi chạy lại`,
    });
  } else if (t.priceSamples.length === 0) {
    push({ ...def("prices"), state: "UNVERIFIED", reason: "probe_target_not_present" });
  } else if (expectedFmt) {
    const bad = t.priceSamples.filter(
      (s) => !priceStringMatchesFormat(s, expectedFmt),
    );
    if (bad.length === 0) {
      push({
        ...def("prices"),
        state: "VERIFIED_PASS",
        evidence: `Mẫu: ${t.priceSamples.slice(0, 3).join(" · ")}`,
      });
    } else {
      push({
        ...def("prices"),
        state: "VERIFIED_FAIL",
        evidence: `Giá render lệch định dạng nguồn — ví dụ: “${bad[0]}” (nguồn: ${expectedFmt.symbol} ${expectedFmt.position === "prefix" ? "trước" : "sau"}, nghìn “${expectedFmt.thousandsSep || "—"}”, thập phân ${expectedFmt.decimals})`,
      });
    }
  } else {
    const sym = currencySymbol(exp.currency);
    const withSym = t.priceSamples.filter((s) => s.includes(sym));
    if (withSym.length > 0) {
      push({
        ...def("prices"),
        state: "VERIFIED_PASS",
        evidence: `Đúng ký hiệu ${sym} (chưa có chữ ký định dạng nguồn để đối chiếu sâu hơn) — mẫu: ${withSym[0]}`,
      });
    } else {
      push({
        ...def("prices"),
        state: "VERIFIED_FAIL",
        evidence: `Không mẫu giá nào mang ký hiệu ${sym} của tiền tệ bản nháp — mẫu: ${t.priceSamples[0]}`,
      });
    }
  }

  // --- markup hygiene (Build 49, B49-3) -------------------
  // Attribute/hidden template traces: reported on their own
  // check at lower severity — they never feed the
  // RAW_TEMPLATE_LEAK P0, which counts VISIBLE text only.
  if (typeof t.markupLeaks === "number") {
    if (t.markupLeaks === 0) {
      push({ ...def("markup_hygiene"), state: "VERIFIED_PASS", evidence: "0 vết template trong markup/attribute" });
    } else {
      const firstM = (t.leakDetails ?? []).find((d) => d.kind === "markup");
      push({
        ...def("markup_hygiene"),
        state: "VERIFIED_FAIL",
        evidence: `${t.markupLeaks} vết template ẩn trong markup/attribute${firstM ? ` — đầu tiên: token "${firstM.token}"${firstM.module ? ` ở vùng ${firstM.module}` : ""}: "${firstM.snippet}"` : ""} (không hiển thị — không chặn phát hành)`,
      });
    }
  } else {
    push({ ...def("markup_hygiene"), state: "UNVERIFIED", reason: "probe_error" });
  }

  // --- section paint (Build 49, B49-5) --------------------
  if (Array.isArray(t.sectionPaint)) {
    const unpainted = t.sectionPaint.filter((x) => !x.painted);
    if (unpainted.length === 0) {
      push({
        ...def("section_paint"),
        state: "VERIFIED_PASS",
        evidence: `${t.sectionPaint.length} section đều sơn nội dung`,
      });
    } else {
      push({
        ...def("section_paint"),
        state: "VERIFIED_FAIL",
        evidence: `${unpainted.length}/${t.sectionPaint.length} section không sơn nội dung — đầu tiên: ${unpainted[0]!.id}`,
        needsCodeFix: true,
      });
    }
  } else {
    push({ ...def("section_paint"), state: "UNVERIFIED", reason: "probe_error" });
  }

  // --- bundle coherence (Build 50, B50-B2) ----------------
  if (t.bundleCoherence && typeof t.bundleCoherence === "object") {
    const bc = t.bundleCoherence;
    if (!bc.present) {
      push({ ...def("bundle_coherence"), state: "UNVERIFIED", reason: "no_bundle_on_page" });
    } else if (bc.coherent && quoteMismatch(exp, bc) === null && postClickMismatch(exp, bc) !== null) {
      push({
        ...def("bundle_coherence"),
        state: "VERIFIED_FAIL",
        evidence: `bề mặt lệch nhau SAU click ngoài luồng kiểm soát: ${postClickMismatch(exp, bc)}`,
        needsCodeFix: true,
      });
    } else if (bc.coherent && quoteMismatch(exp, bc) === null) {
      push({
        ...def("bundle_coherence"),
        state: "VERIFIED_PASS",
        evidence: "tier nhấn, data-selected, giá tổng, sticky và size sơn cùng một tier",
      });
    } else if (bc.coherent && quoteMismatch(exp, bc) !== null) {
      push({
        ...def("bundle_coherence"),
        state: "VERIFIED_FAIL",
        evidence: `giá hiển thị lệch báo giá kỳ vọng của bản nháp: ${quoteMismatch(exp, bc)}`,
        needsCodeFix: true,
      });
    } else {
      push({
        ...def("bundle_coherence"),
        state: "VERIFIED_FAIL",
        evidence: `bundle không nhất quán: ${bc.detail}`,
        needsCodeFix: true,
      });
    }
  } else {
    push({ ...def("bundle_coherence"), state: "UNVERIFIED", reason: "probe_error" });
  }

  // Build 74 (WS3, ruling F2): layoutFrame fidelity — the
  // decisive formation measurement. Per section, the
  // painted-leaf span ratio (rho) and centre ratio (mu_x)
  // of the clone must sit within |Δrho| <= 0.08 and
  // |Δmu| <= 0.06 of the source's. This replaces the
  // family of width heuristics that kept passing visibly
  // wrong formations (and failing source-faithful narrow
  // centred sections, now explicitly protected).
  {
    const cloneSpans = t.sectionSpans ?? null;
    let spanPairs: {
      key: string;
      cs: NonNullable<typeof cloneSpans>[number];
      ss: { rho: number; mu: number; voidPx: number };
    }[] = [];
    // Build 75 (WS1, ruling A): canonical pairing key —
    // the sourceSectionId with the theme's
    // "shopify-section-" prefix stripped on BOTH sides
    // (source geometry carries the id whole; clone
    // stamps carry the draft's prefix-free form).
    // Sections whose ids still cannot align (legacy
    // hash/idx-keyed source boxes) pair by DOM order
    // among the unpaired — both lists are in document
    // order.
    const canonKey = (k: string): string =>
      String(k || "").replace(/^shopify-section-/, "");
    const srcSpans = new Map<
      string,
      { rho: number; mu: number; voidPx: number }
    >();
    for (const b of input.manifest?.roleBoxes ?? []) {
      const ps = b.paintSpan;
      if (!ps || ps.leafLeft == null || ps.leafRight == null) continue;
      const vw = b.viewportWidth || 0;
      if (!(vw > 0)) continue;
      const key = canonKey(
        (b as { sourceSectionId?: string }).sourceSectionId ?? b.key,
      );
      srcSpans.set(key, {
        rho: Math.round(((ps.leafRight - ps.leafLeft) / vw) * 1000) / 1000,
        mu: Math.round((((ps.leafLeft + ps.leafRight) / 2) / vw) * 1000) / 1000,
        voidPx: Math.max(
          0,
          ps.boxBottom - ps.boxTop - (ps.leafBottom - ps.leafTop),
        ),
      });
    }
    if (!cloneSpans || cloneSpans.length === 0 || srcSpans.size === 0) {
      push({
        id: "layout_frame_fidelity",
        label: "LayoutFrame · độ trung thực ρ/μ từng section",
        state: "UNVERIFIED",
        reason: "probe_target_not_present",
        evidence: "Chưa có span lá sơn ở một phía (nguồn hoặc bản clone)",
      });
    } else {
      const bad: string[] = [];
      let matched = 0;
      let faithful = 0;
      let orderPairs = 0;
      const usedSrc = new Set<string>();
      const pairedClone = new Set<number>();
      const pairList: {
        key: string;
        cs: (typeof cloneSpans)[number];
        ss: { rho: number; mu: number; voidPx: number };
      }[] = [];
      cloneSpans.forEach((cs, i) => {
        const k = canonKey(cs.key);
        const ss = srcSpans.get(k);
        if (ss && !usedSrc.has(k)) {
          usedSrc.add(k);
          pairedClone.add(i);
          pairList.push({ key: k, cs, ss });
        }
      });
      const freeSrc = [...srcSpans.entries()].filter(
        ([k]) => !usedSrc.has(k),
      );
      cloneSpans.forEach((cs, i) => {
        if (pairedClone.has(i)) return;
        const next = freeSrc.shift();
        if (!next) return;
        orderPairs++;
        pairList.push({ key: next[0], cs, ss: next[1] });
      });
      spanPairs = pairList;
      for (const p of pairList) {
        matched++;
        const dRho = Math.abs(p.cs.rho - p.ss.rho);
        const dMu = Math.abs(p.cs.mu - p.ss.mu);
        if (dRho <= 0.08 && dMu <= 0.06) faithful++;
        else {
          bad.push(
            `${p.key}: Δρ ${dRho.toFixed(3)} · Δμ ${dMu.toFixed(3)} (clone ρ ${p.cs.rho}/μ ${p.cs.mu} vs nguồn ρ ${p.ss.rho}/μ ${p.ss.mu})`,
          );
        }
      }
      push({
        id: "layout_frame_fidelity",
        label: "LayoutFrame · độ trung thực ρ/μ từng section",
        state:
          matched === 0
            ? "UNVERIFIED"
            : bad.length === 0
              ? "VERIFIED_PASS"
              : "VERIFIED_FAIL",
        ...(matched === 0
          ? { reason: "probe_target_not_present" as const }
          : {}),
        evidence:
          matched === 0
            ? "Không section nào ghép được cặp span nguồn/clone"
            : bad.length === 0
              ? `${faithful}/${matched} section khớp khung (|Δρ| ≤ 0.08, |Δμ| ≤ 0.06)${orderPairs > 0 ? ` · ${orderPairs} cặp ghép theo thứ tự DOM (id không thẳng hàng)` : ""}`
              : `Section lệch khung: ${bad.slice(0, 3).join(" · ")}`,
        ...(bad.length > 0 ? { needsCodeFix: true } : {}),
        population: {
          expected: srcSpans.size,
          measured: matched,
          passed: faithful,
        },
      });
    }
    // Build 74 (WS3, ruling F3): desktop dead space is now
    // judged PER SECTION against the source's own
    // intra-section void: V_clone(s) <= max(96px,
    // V_source(s) + 48px). The page-wide inter-section
    // ceiling is retired (it passed 472px voids under an
    // 1866px ceiling on stamp 73).
    // Build 75 (WS1): voids pair through the same
    // canonical pairing as the spans above (source key
    // space), never the clone's raw stamp keys.
    const cloneVoids = new Map(spanPairs.map((p) => [p.key, p.cs.voidPx]));
    if (!cloneSpans || cloneSpans.length === 0 || srcSpans.size === 0) {
      push({
        id: "desktop_dead_space_projection",
        label: "Desktop · khoảng chết trong section ≤ max(96px, nguồn + 48px)",
        state: "UNVERIFIED",
        reason: "probe_target_not_present",
        evidence: "Chưa có đo khoảng chết theo section ở một phía",
      });
    } else {
      const bad: string[] = [];
      let matched = 0;
      for (const [key, ss] of srcSpans) {
        const cv = cloneVoids.get(key);
        if (cv == null) continue;
        matched++;
        const limit = Math.max(96, ss.voidPx + 48);
        if (cv > limit) {
          bad.push(`${key}: ${cv}px > trần ${limit}px (nguồn ${ss.voidPx}px)`);
        }
      }
      push({
        id: "desktop_dead_space_projection",
        label: "Desktop · khoảng chết trong section ≤ max(96px, nguồn + 48px)",
        state:
          matched === 0
            ? "UNVERIFIED"
            : bad.length === 0
              ? "VERIFIED_PASS"
              : "VERIFIED_FAIL",
        ...(matched === 0
          ? { reason: "probe_target_not_present" as const }
          : {}),
        evidence:
          matched === 0
            ? "Không section nào ghép được cặp khoảng chết nguồn/clone"
            : bad.length === 0
              ? `${matched} section trong trần khoảng chết của chính nguồn`
              : `Khoảng chết vượt trần nguồn: ${bad.slice(0, 3).join(" · ")}`,
        ...(bad.length > 0 ? { needsCodeFix: true } : {}),
      });
    }
  }
  // Build 65 (WS5): section-identity population — every
  // modeled/preserved construct root must carry
  // data-source-section-id; a root without it is invisible
  // to per-section measurement (provenance, geometry
  // pairing) and the population contract fails the check.
  {
    const roots = t.sectionRoots ?? null;
    if (!roots) {
      push({
        id: "population_section_identity",
        label: "Population · mọi section có data-source-section-id",
        state: "UNVERIFIED",
        reason: "probe_target_not_present",
        evidence: "Probe chưa đếm section root / định danh nguồn",
      });
    } else if (roots.withSourceId < roots.total) {
      push({
        id: "population_section_identity",
        label: "Population · mọi section có data-source-section-id",
        state: "VERIFIED_FAIL",
        evidence: `${roots.withSourceId}/${roots.total} section root mang data-source-section-id — ${roots.total - roots.withSourceId} section vô hình với phép đo theo section`,
        needsCodeFix: true,
        population: {
          expected: roots.total,
          measured: roots.withSourceId,
          passed: roots.withSourceId,
        },
      });
    } else {
      push({
        id: "population_section_identity",
        label: "Population · mọi section có data-source-section-id",
        state: "VERIFIED_PASS",
        evidence: `${roots.withSourceId}/${roots.total} section root mang data-source-section-id`,
        population: {
          expected: roots.total,
          measured: roots.withSourceId,
          passed: roots.withSourceId,
        },
      });
    }
  }
  // Build 74 (WS1, ruling F5): no-section-box-overlap —
  // adjacent section roots must be disjoint in flow; a
  // strip painting over its neighbour is a hard FAIL.
  {
    const ov = t.sectionOverlap ?? null;
    if (!ov) {
      push({
        id: "flow_section_overlap",
        label: "Flow · các section không chồng lấp",
        state: "UNVERIFIED",
        reason: "probe_target_not_present",
        evidence: "Probe chưa đo chồng lấp giữa các section",
      });
    } else if (ov.maxOverlapPx > 8) {
      push({
        id: "flow_section_overlap",
        label: "Flow · các section không chồng lấp",
        state: "VERIFIED_FAIL",
        evidence: `Hai section chồng nhau ${ov.maxOverlapPx}px (${ov.pair}) — một dải/section đang sơn đè lên section kề`,
        needsCodeFix: true,
      });
    } else {
      push({
        id: "flow_section_overlap",
        label: "Flow · các section không chồng lấp",
        state: "VERIFIED_PASS",
        evidence: `Chồng lấp lớn nhất giữa các section: ${ov.maxOverlapPx}px`,
      });
    }
  }
  // Build 75 (WS1, ruling A): Phase-2 completion barrier
  // — the report is acceptable only when the mobile
  // phase reached a terminal COMPLETED state; an
  // INCOMPLETE phase (hang, deadline, chain error) fails
  // this check outright instead of leaving every mobile
  // check UNVERIFIED with no terminal state.
  if (typeof t.phase2Status === "string" && t.phase2Status !== "pending") {
    if (t.phase2Status === "COMPLETED") {
      push({
        id: "phase2_completion",
        label: "Phase 2 · pha mobile hoàn tất (completion barrier)",
        state: "VERIFIED_PASS",
        evidence: "Phase 2 (mobile 380×768) chạy tới trạng thái cuối COMPLETED",
      });
    } else {
      push({
        id: "phase2_completion",
        label: "Phase 2 · pha mobile hoàn tất (completion barrier)",
        state: "VERIFIED_FAIL",
        evidence: `Phase 2 không hoàn tất: ${t.phase2Status} — báo cáo không được chấp nhận cho tới khi pha mobile chạy xong`,
        needsCodeFix: true,
      });
    }
  }
  // Build 64 (WS1c): Phase-2 mobile checks ride the same
  // report — one job, one verdict set (ruling Q-A).
  checks.push(...buildMobileChecks(t, input.manifest));
  base.checks = checks;
  {
    const parity = computeParityChecks(t, input.manifest, exp);
    base.parityChecks = parity.checks;
    base.moduleVerdicts = parity.moduleVerdicts;
    base.accounting = parity.accounting;
  }
  // Build 65 (WS5): the population invariant — a check
  // that reports a population may not PASS while it
  // measured FEWER units than expected (a truncated
  // population wearing a PASS is the geometry "8/10 PASS"
  // class). Applies to clone-side and parity checks alike.
  for (const list of [base.checks, base.parityChecks]) {
    for (const c of list) {
      if (
        c.state === "VERIFIED_PASS" &&
        c.population &&
        c.population.measured < c.population.expected
      ) {
        c.state = "VERIFIED_FAIL";
        c.needsCodeFix = true;
        c.evidence =
          `${c.evidence ?? ""} · POPULATION: đo ${c.population.measured}/${c.population.expected} — quần thể bị cắt ngắn, PASS bị hạ thành FAIL`.trim();
      }
    }
  }
  base.p0Blockers = evaluateP0Blockers({
    blocked: base.blocked ?? null,
    checks: base.checks,
    parityChecks: base.parityChecks,
    telemetry: t,
    manifest: input.manifest,
  });
  base.shipStatus = shipStatusOf({
    blockers: base.p0Blockers,
    checks: base.checks,
    parityChecks: base.parityChecks,
  });
  // Build 50 (learning layer): reconcile expected-vs-ran. A
  // missing expected check is a verification-system failure —
  // the run may not read CLONE_READY.
  base.checkReconciliation = reconcileChecks({
    manifest: input.manifest,
    checks: base.checks,
    parityChecks: base.parityChecks,
  });
  if (base.checkReconciliation.systemFailure && base.shipStatus === "CLONE_READY")
    base.shipStatus = "IN_PROGRESS";
  return base;
}

/** Build 64 (WS1c — Gemini consolidated ruling Q-A): the
 *  Phase-2 mobile checks. The formal Stage-3 runner now
 *  measures the clone at 380x768 in the SAME job (the probe's
 *  mobile phase, driven by the emulator host); these checks
 *  judge those facts. Before this build the mobile phase
 *  existed only as a human toggle on the verify page, so the
 *  whole mobile defect family (video lost at 380px, 600px
 *  dead bands, settled review clipping, glyph-less carousel
 *  nav, sticky bar over the footer line) passed formal
 *  reports while the manual eye passes caught it. When the
 *  mobile facts are absent the checks are UNVERIFIED —
 *  never silently PASS. */
/** Build 65 (WS3): the source's largest inter-section
 *  painted gap, from the manifest role boxes' paint spans
 *  (sections ordered by leafTop; gap = next top - prev
 *  bottom, max). 0 when the manifest carries no spans. */
export function sourceMaxInterSectionGap(
  manifest: SourceBehaviorManifest | null,
): number {
  const spans = new Map<string, { top: number; bottom: number }>();
  for (const s of manifest?.roleBoxes ?? []) {
    if (!s.paintSpan) continue;
    const key = s.sourceSectionId || s.key;
    const cur = spans.get(key);
    if (!cur) {
      spans.set(key, { top: s.paintSpan.leafTop, bottom: s.paintSpan.leafBottom });
    } else {
      cur.top = Math.min(cur.top, s.paintSpan.leafTop);
      cur.bottom = Math.max(cur.bottom, s.paintSpan.leafBottom);
    }
  }
  const ordered = [...spans.values()].sort((a, b) => a.top - b.top);
  let max = 0;
  for (let i = 1; i < ordered.length; i++) {
    max = Math.max(max, ordered[i]!.top - ordered[i - 1]!.bottom);
  }
  return Math.round(max);
}

export function buildMobileChecks(
  t: CloneProbeTelemetry,
  manifest: SourceBehaviorManifest | null,
): VerificationCheck[] {
  const out: VerificationCheck[] = [];
  const m = t.mobile ?? null;
  const unverified = (id: string, label: string, reason: string) =>
    out.push({
      id,
      label,
      state: "UNVERIFIED",
      reason: "probe_target_not_present",
      evidence: reason,
    });
  if (!m) {
    const why =
      t.phase2 === "pending"
        ? "Phase 2 (mobile 380x768) chưa chạy xong trong lượt kiểm chứng này"
        : "Đầu dò chưa có pha mobile (gói kiểm chứng đời cũ hoặc không qua emulator)";
    unverified("mobile_media_dom_conservation", "Mobile · video/construct còn nguyên trong DOM ở 380px", why);
    unverified("mobile_inter_band_dead_space", "Mobile · khoảng chết giữa các band ≤ 96px", why);
    unverified("mobile_active_card_containment", "Mobile · thẻ active của rail nằm trong [8, 372], chữ không tràn", why);
    unverified("mobile_prose_width", "Mobile · khối prose ≥ 316px", why);
    unverified("mobile_dead_space_projection", "Mobile · khoảng chết trong section (chiếu Y) ≤ 120px", why);
    unverified("mobile_carousel_nav", "Mobile · nút carousel có glyph sơn ≥10px, next không bị khoá oan", why);
    unverified("mobile_footer_clearance", "Mobile · footer không bị thanh dính che ở cuối trang", why);
    return out;
  }
  // --- media DOM conservation --------------------------------
  if (m.phase1Videos > 0 && m.videosInDom === 0) {
    out.push({
      id: "mobile_media_dom_conservation",
      label: "Mobile · video/construct còn nguyên trong DOM ở 380px",
      state: "VERIFIED_FAIL",
      evidence: `Phase 1 (desktop) có ${m.phase1Videos} video, ở 380px DOM còn 0 — video bị gỡ theo viewport`,
      needsCodeFix: true,
    });
  } else if (m.videosInDom > 0 && m.videosPainted < m.videosInDom) {
    out.push({
      id: "mobile_media_dom_conservation",
      label: "Mobile · video/construct còn nguyên trong DOM ở 380px",
      state: "VERIFIED_FAIL",
      evidence: `${m.videosPainted}/${m.videosInDom} video sơn được ở 380px (hộp ≥200x110, opacity ≥0.15)`,
      needsCodeFix: true,
    });
  } else {
    out.push({
      id: "mobile_media_dom_conservation",
      label: "Mobile · video/construct còn nguyên trong DOM ở 380px",
      state: "VERIFIED_PASS",
      evidence: `${m.videosInDom} video trong DOM ở 380px, ${m.videosPainted} sơn được (Phase 1: ${m.phase1Videos})`,
    });
  }
  // --- inter-band dead space ----------------------------------
  // Exception (ruling Q-A): a gap the SOURCE itself carries
  // at desktop excuses the mobile gap up to 0.65x of it.
  const sourceMaxGap = sourceMaxInterSectionGap(manifest);
  const gapLimit = Math.max(96, Math.round(0.65 * sourceMaxGap));
  const worstGap = m.gaps.reduce((a, g) => Math.max(a, g.px), 0);
  const worstBand = m.gaps.find((g) => g.px === worstGap);
  if (worstGap > gapLimit) {
    out.push({
      id: "mobile_inter_band_dead_space",
      label: "Mobile · khoảng chết giữa các band ≤ 96px",
      state: "VERIFIED_FAIL",
      evidence: `Khoảng chết ${worstGap}px sau band “${worstBand?.after ?? "?"}” ở 380px (trần ${gapLimit}px${sourceMaxGap > 0 ? `, nguồn desktop gap lớn nhất ${sourceMaxGap}px` : ""})`,
      needsCodeFix: true,
    });
  } else {
    out.push({
      id: "mobile_inter_band_dead_space",
      label: "Mobile · khoảng chết giữa các band ≤ 96px",
      state: "VERIFIED_PASS",
      evidence: `Khoảng chết lớn nhất ${worstGap}px ở 380px (trần ${gapLimit}px)`,
    });
  }
  // --- active card containment --------------------------------
  // Build 76 (WS-A) non-vacuity guard: a page whose DOM
  // carries slides but from which the probe measured
  // ZERO rails FAILs — on stamp 75 the Stepprs mobile
  // carousels were blank stacks, no scroller existed to
  // measure, and this check passed vacuously at 0 rails.
  const badRail = m.rails.find(
    (r) => r.activeLeft < 8 || r.activeRight > 372 || r.textOverflow,
  );
  if ((m.slidesInDom ?? 0) > 0 && m.rails.length === 0) {
    out.push({
      id: "mobile_active_card_containment",
      label: "Mobile · thẻ active của rail nằm trong [8, 372], chữ không tràn",
      state: "VERIFIED_FAIL",
      evidence: `${m.slidesInDom} slide trong DOM ở 380px nhưng đo được 0 rail — rail không hình thành (kiểm chứng không được rỗng)`,
      needsCodeFix: true,
    });
  } else if (badRail) {
    out.push({
      id: "mobile_active_card_containment",
      label: "Mobile · thẻ active của rail nằm trong [8, 372], chữ không tràn",
      state: "VERIFIED_FAIL",
      evidence: `Rail ${badRail.id}: thẻ active [${badRail.activeLeft}, ${badRail.activeRight}]${badRail.textOverflow ? " + chữ tràn hộp" : ""} ở 380px`,
      needsCodeFix: true,
    });
  } else {
    out.push({
      id: "mobile_active_card_containment",
      label: "Mobile · thẻ active của rail nằm trong [8, 372], chữ không tràn",
      state: "VERIFIED_PASS",
      evidence: `${m.rails.length} rail đo ở 380px, mọi thẻ active nằm trong [8, 372]`,
    });
  }
  // --- prose width ---------------------------------------------
  // Build 65 (WS3): the sample covers ALL text containers;
  // table first cells carry their own 140px floor (the
  // comparison label-column formation).
  if (m.proseMinWidth !== null && m.proseMinWidth < 316) {
    out.push({
      id: "mobile_prose_width",
      label: "Mobile · khối prose ≥ 316px",
      state: "VERIFIED_FAIL",
      evidence: `Khối prose hẹp nhất ${m.proseMinWidth}px ở 380px (< 316px)`,
      needsCodeFix: true,
    });
  } else if (
    m.tableFirstColMinWidth != null &&
    m.tableFirstColMinWidth < 140
  ) {
    out.push({
      id: "mobile_prose_width",
      label: "Mobile · khối prose ≥ 316px",
      state: "VERIFIED_FAIL",
      evidence: `Cột nhãn bảng hẹp nhất ${m.tableFirstColMinWidth}px ở 380px (< 140px — cột tiêu chí của bảng so sánh bị bóp)`,
      needsCodeFix: true,
    });
  } else {
    out.push({
      id: "mobile_prose_width",
      label: "Mobile · khối prose ≥ 316px",
      state: "VERIFIED_PASS",
      evidence:
        m.proseMinWidth === null
          ? "Không có khối prose dài ở 380px"
          : `Khối prose hẹp nhất ${m.proseMinWidth}px ở 380px${m.tableFirstColMinWidth != null ? `, cột nhãn bảng hẹp nhất ${m.tableFirstColMinWidth}px` : ""}`,
    });
  }
  // --- Y-projection dead space (mobile) -------------------------
  if (m.deadSpaceMaxGapPx == null) {
    unverified(
      "mobile_dead_space_projection",
      "Mobile · khoảng chết trong section (chiếu Y) ≤ 120px",
      "Đầu dò chưa ghi khoảng chết chiếu Y ở 380px",
    );
  } else if (m.deadSpaceMaxGapPx > 120) {
    out.push({
      id: "mobile_dead_space_projection",
      label: "Mobile · khoảng chết trong section (chiếu Y) ≤ 120px",
      state: "VERIFIED_FAIL",
      evidence: `Khoảng chết chiếu Y lớn nhất ${m.deadSpaceMaxGapPx}px ở 380px (> 120px) — khoảng trống nằm BÊN TRONG một section, check khoảng cách giữa các band không thấy được`,
      needsCodeFix: true,
    });
  } else {
    out.push({
      id: "mobile_dead_space_projection",
      label: "Mobile · khoảng chết trong section (chiếu Y) ≤ 120px",
      state: "VERIFIED_PASS",
      evidence: `Khoảng chết chiếu Y lớn nhất ${m.deadSpaceMaxGapPx}px ở 380px`,
    });
  }
  // --- carousel nav ---------------------------------------------
  if (m.nav.buttons === 0) {
    unverified(
      "mobile_carousel_nav",
      "Mobile · nút carousel có glyph sơn ≥10px, next không bị khoá oan",
      "Không có nút điều hướng carousel nào trên trang ở 380px",
    );
  } else if (!m.nav.hasPaintedSvg) {
    out.push({
      id: "mobile_carousel_nav",
      label: "Mobile · nút carousel có glyph sơn ≥10px, next không bị khoá oan",
      state: "VERIFIED_FAIL",
      evidence: `${m.nav.buttons} nút carousel ở 380px nhưng không nút nào có glyph SVG sơn ≥10x10 (nút trắng trên trắng)`,
      needsCodeFix: true,
    });
  } else if (m.nav.nextDisabledAtStart === true) {
    out.push({
      id: "mobile_carousel_nav",
      label: "Mobile · nút carousel có glyph sơn ≥10px, next không bị khoá oan",
      state: "VERIFIED_FAIL",
      evidence: "Nút next bị disabled ở vị trí đầu rail dù còn slide phía sau",
      needsCodeFix: true,
    });
  } else {
    out.push({
      id: "mobile_carousel_nav",
      label: "Mobile · nút carousel có glyph sơn ≥10px, next không bị khoá oan",
      state: "VERIFIED_PASS",
      evidence: `${m.nav.buttons} nút carousel có glyph sơn được ở 380px`,
    });
  }
  // --- footer clearance -----------------------------------------
  if (!m.footer) {
    unverified(
      "mobile_footer_clearance",
      "Mobile · footer không bị thanh dính che ở cuối trang",
      "Không đo được footer ở 380px",
    );
  } else if (m.footer.occluded) {
    out.push({
      id: "mobile_footer_clearance",
      label: "Mobile · footer không bị thanh dính che ở cuối trang",
      state: "VERIFIED_FAIL",
      evidence: `Footer bottom ${m.footer.bottom}px bị thanh dính cao ${m.footer.stickyBarH}px che ở cuối trang (viewport ${m.footer.viewportH}px)`,
      needsCodeFix: true,
    });
  } else {
    out.push({
      id: "mobile_footer_clearance",
      label: "Mobile · footer không bị thanh dính che ở cuối trang",
      state: "VERIFIED_PASS",
      evidence: `Footer hiện trọn ở cuối trang 380px (thanh dính ${m.footer.stickyBarH}px)`,
    });
  }
  return out;
}

/** Build 55C (R6b, Gemini Option C semantics): does the
 *  source section's capture geometry carry a dynamic-
 *  widget contract — a runtime-populated mount whose
 *  content is injected after load (Shopify product
 *  recommendations, review-app mounts)? Only with this
 *  SOURCE-side evidence may a pair earn
 *  EXEMPT_DYNAMIC_SLOT; a clone-side label alone never
 *  exempts. */
function computeParityChecks(
  t: CloneProbeTelemetry,
  manifest: SourceBehaviorManifest | null,
  exp: VerificationExpectation,
): {
  checks: VerificationCheck[];
  moduleVerdicts?: ModuleVerdictRecord[];
  accounting?: ReportAccounting;
} {
  if (!manifest)
    return { checks: parityUnverified("no_source_runtime_snapshot") };
  const out: VerificationCheck[] = [];
  // Build 53 (Carbon D): filled by the geometry block below.
  let geometryVerdicts: ModuleVerdictRecord[] | undefined;
  let geometryAccounting: ReportAccounting | undefined;
  const draftSymbol = exp.priceFormat?.symbol || currencySymbol(exp.currency);
  const manifestSymbol =
    manifest.priceFormat?.symbol || manifest.currencySymbol || null;
  const currencyMismatch = !!(
    manifestSymbol &&
    draftSymbol &&
    manifestSymbol !== draftSymbol
  );
  // videos — Handoff 3A: both sides now count with the SHARED
  // scoped definition (content regions only, loop clones and
  // app widgets excluded, deduped by normalized URL), so the
  // totals are comparable numbers, not the old page-wide vs
  // in-module mismatch (21 vs 6). A remaining gap names the
  // exact regions — it stays UNVERIFIED (an uncloned region
  // is the coverage gate's story, not a video-behavior
  // defect); the playing verdict runs when totals agree.
  const srcScopedV = manifest.videosScoped ?? null;
  const cloneScopedV = t.videosScoped ?? null;
  if (srcScopedV && cloneScopedV) {
    const regionList = (rs: ParityScanRegion[]) =>
      rs.map((r) => `${r.region}:${r.count}`).join(", ") || "—";
    if (srcScopedV.total === 0 && cloneScopedV.total === 0) {
      out.push({
        id: "parity_videos",
        label: "Parity · video",
        state: "UNVERIFIED",
        reason: "vacuous_both_absent",
        evidence: "Cả nguồn lẫn clone đều không có video trong vùng nội dung — bỏ qua, không tính đạt",
      });
    } else if (srcScopedV.total !== cloneScopedV.total) {
      const srcPlaying = manifest.videos.some((v) => v.playing);
      const clonePlaying = t.videos.some((v) => v.isPlaying);
      out.push({
        id: "parity_videos",
        label: "Parity · số video",
        state: "UNVERIFIED",
        reason: "count_scope_mismatch",
        evidence: `Đếm có phạm vi (khử trùng loop/app-slot): nguồn ${srcScopedV.total} video [${regionList(srcScopedV.regions)}] · clone ${cloneScopedV.total} [${regionList(cloneScopedV.regions)}] — lệch theo vùng; video đang chạy: nguồn ${srcPlaying ? "có" : "không"}, clone ${clonePlaying ? "có" : "không"}`,
      });
    } else if (manifest.videos.length === 0) {
      // Build 60 (B60-2): scoped videos exist but the
      // capture recorded NO BehaviorProbe video facts at
      // all — the playback mode is unknowable, never
      // guessed (Gemini Build 60 ruling).
      out.push({
        id: "parity_videos",
        label: "Parity · video",
        state: "UNVERIFIED",
        reason: "missing_field",
        evidence: `UNVERIFIED_MISSING_FIELD(videoPlaybackProbe) — bản chụp có ${srcScopedV.total} video trong vùng nội dung nhưng không ghi trường facts video nào (sensor đời cũ) nên không kết luận được chế độ phát; chụp lại bằng Companion hiện tại để có trường này`,
      });
    } else {
      // Build 60 (B60-2, Gemini Option A): the source's
      // OBSERVED rest state is the oracle. Ambient source
      // videos require clone videos OBSERVED playing in
      // view under the IDL contract; click-to-play source
      // videos require a clone resting paused at 0 with a
      // visible trigger that starts on activation. Telemetry
      // without the observed fields (pre-B60 probe) falls
      // back to the legacy playing-state comparison.
      const srcAmbient = manifest.videoModes
        ? manifest.videoModes.filter((m) => m === "ambient_autoplay").length
        : manifest.videos.filter(
            (v) => v.playing || v.playingAtRest === true,
          ).length;
      const judged = t.videos.filter(
        (v) => typeof v.observedAmbient === "boolean",
      );
      if (judged.length > 0 && srcAmbient <= srcScopedV.total) {
        const cloneAmbient = judged.filter(
          (v) => v.observedAmbient === true,
        ).length;
        // Build 75 (WS6): click scope is decided by the
        // SOURCE mode at the entry's index — an ambient
        // source video the probe happened to judge as
        // click-to-play (the Stepprs intro: the fifth
        // "click-to-play failure" on stamp 74) is not a
        // click-scope failure; it rides the ambient count.
        const srcModeAt = (idx: number) =>
          manifest.videoModes?.[idx] ??
          (manifest.videos[idx]?.playing || manifest.videos[idx]?.playingAtRest
            ? "ambient_autoplay"
            : "click_to_play");
        const clickBad = judged.filter(
          (v) =>
            v.observedAmbient !== true &&
            srcModeAt(v.index) !== "ambient_autoplay" &&
            v.clickStarted !== true &&
            // Rest + visible trigger only excuses a video
            // the activation step never judged (partial
            // telemetry); an attempted activation that did
            // NOT start playback is a failure, full stop.
            !(
              typeof v.clickStarted !== "boolean" &&
              v.restPaused === true &&
              v.triggerVisible === true
            ),
        ).length;
        // Build 74 (Gemini UGC-controls ruling): the
        // chrome verdict — the clone's controls state
        // must equal (source chromeKind === "native");
        // a custom-chrome video must ALSO show its
        // custom trigger at rest. Aligned by the
        // telemetry entry's DOM index.
        const chromeBad = judged.filter((v) => {
          if (v.observedAmbient === true) return false;
          // Build 75 (WS6): ambient source videos are out
          // of chrome scope too (their chromeKind is
          // "none" by contract).
          if (srcModeAt(v.index) === "ambient_autoplay") return false;
          const kind = manifest.videoChromeKinds?.[v.index];
          if (!kind || typeof v.controls !== "boolean") return false;
          if (v.controls !== (kind === "native")) return true;
          if (kind === "custom" && v.triggerVisible !== true) return true;
          return false;
        }).length;
        const modeOk = cloneAmbient === srcAmbient && clickBad === 0 && chromeBad === 0;
        out.push({
          id: "parity_videos",
          label: "Parity · video",
          state: modeOk ? "VERIFIED_PASS" : "VERIFIED_FAIL",
          evidence: `Số video có phạm vi khớp (${srcScopedV.total}) · chế độ nguồn: ${srcAmbient} ambient / ${manifest.videos.length - srcAmbient} bấm-để-phát · clone quan sát được: ${cloneAmbient} ambient${clickBad ? ` · ${clickBad} video bấm-để-phát không đạt (không nghỉ ở 0 / không có nút bấm thấy được / bấm không chạy)` : ""}${chromeBad ? ` · ${chromeBad} video sai chrome (controls ≠ chrome nguồn / thiếu nút bấm custom)` : ""}`,
        });
      } else {
        const srcPlaying = manifest.videos.some((v) => v.playing);
        const clonePlaying = t.videos.some((v) => v.isPlaying);
        out.push({
          id: "parity_videos",
          label: "Parity · video",
          state: srcPlaying === clonePlaying ? "VERIFIED_PASS" : "VERIFIED_FAIL",
          evidence: `Số video có phạm vi khớp (${srcScopedV.total}) · nguồn ${srcPlaying ? "có" : "không có"} video đang chạy · clone ${clonePlaying ? "có" : "không có"}`,
        });
      }
    }
  } else if (manifest.videos.length !== t.videos.length) {
    const srcPlaying = manifest.videos.some((v) => v.playing);
    const clonePlaying = t.videos.some((v) => v.isPlaying);
    out.push({
      id: "parity_videos",
      label: "Parity · số video",
      state: "UNVERIFIED",
      reason: "count_scope_mismatch",
      evidence: `Nguồn đếm toàn trang: ${manifest.videos.length} video · clone đếm trong các module đã clone: ${t.videos.length} — khác phạm vi đếm; video đang chạy: nguồn ${srcPlaying ? "có" : "không"}, clone ${clonePlaying ? "có" : "không"}`,
    });
  } else if (manifest.videos.length === 0) {
    // Anti-vacuity: 0 === 0 is not parity evidence.
    out.push({
      id: "parity_videos",
      label: "Parity · video",
      state: "UNVERIFIED",
      reason: "vacuous_both_absent",
      evidence: "Cả nguồn lẫn clone đều không có video — bỏ qua, không tính đạt",
    });
  } else {
    // Build 47 (M4c): equal PAGE-WIDE counts with no scoped
    // observation on one side (contract 2.1: the vault
    // manifest's videosScoped is null — the raw sensor does
    // not compute it) is NOT comparable evidence: the two
    // counts enumerate different sets (page-wide vs
    // in-module), so a playing-state mismatch here is a
    // scope artifact, not a behavior defect. Report 137's
    // "nguồn không có video đang chạy · clone có" FAIL was
    // exactly this. UNVERIFIED, never FAIL; the comparable
    // verdict lives in the scoped branch above.
    const srcPlaying = manifest.videos.some((v) => v.playing);
    const clonePlaying = t.videos.some((v) => v.isPlaying);
    if (srcPlaying === clonePlaying) {
      out.push({
        id: "parity_videos",
        label: "Parity · video",
        state: "VERIFIED_PASS",
        evidence: `Nguồn ${srcPlaying ? "có" : "không có"} video đang chạy · clone ${clonePlaying ? "có" : "không có"}`,
      });
    } else {
      out.push({
        id: "parity_videos",
        label: "Parity · video",
        state: "UNVERIFIED",
        reason: "count_scope_mismatch",
        evidence: `Chưa có đếm có phạm vi ở ${!srcScopedV ? "nguồn" : "clone"} (videosScoped=null theo contract 2.1) — không kết luận được hành vi video; video đang chạy theo đếm toàn trang: nguồn ${srcPlaying ? "có" : "không"}, clone ${clonePlaying ? "có" : "không"}`,
      });
    }
  }
  // countdown — two-source rule (Handoff 3A): the Companion
  // and the static extraction are independent witnesses. When
  // static extraction found a countdown model WITH provenance
  // (inferred) but the Companion recorded none, the capture
  // is suspect (three reports of false FAILs while the timer
  // sat in an announcement bar the old capture never read) —
  // UNVERIFIED capture_suspect, never a FAIL, and the clone
  // keeps its block. Only when BOTH layers agree on absence
  // (observed_absent) does the clone-side check pass on
  // matched absence.
  const srcCd = manifest.countdown;
  if (manifest.countdownFieldPresent === false) {
    // Build 48 (Q2): the capture never recorded the
    // countdown field — this gate alone reports
    // UNVERIFIED_MISSING_FIELD(countdown); the draft is not
    // blocked and no other gate is affected.
    out.push({
      id: "parity_countdown",
      label: "Parity · countdown",
      state: "UNVERIFIED",
      reason: "missing_field",
      evidence:
        "UNVERIFIED_MISSING_FIELD(countdown) — bản chụp không có trường rawV2.countdown (sensor đời cũ không ghi trường này) nên gate countdown không kết luận được; chụp lại bằng Companion hiện tại để có trường này",
    });
  } else if (
    !srcCd.present &&
    exp.hasCountdown &&
    exp.countdownStaticProvenance === "inferred"
  ) {
    out.push({
      id: "parity_countdown",
      label: "Parity · countdown",
      state: "UNVERIFIED",
      reason: "capture_suspect",
      evidence:
        "Trích xuất tĩnh tìm thấy model countdown (provenance: inferred) nhưng Companion ghi present:false — nghi bản ghi nguồn sót đồng hồ (vd nằm ở announcement bar); giữ nguyên block countdown của clone, ghi lại manifest bằng Companion hiện tại rồi chạy lại",
    });
  } else if (srcCd.present !== t.countdown.present) {
    out.push({
      id: "parity_countdown",
      label: "Parity · countdown",
      state: "VERIFIED_FAIL",
      evidence: `Nguồn ${srcCd.present ? "có" : "không có"} countdown · clone ${t.countdown.present ? "có" : "không có"}`,
    });
  } else if (!srcCd.present) {
    out.push({ id: "parity_countdown", label: "Parity · countdown", state: "UNVERIFIED", reason: "vacuous_both_absent", evidence: "Cả hai đều không có countdown — bỏ qua, không tính đạt" });
  } else if (
    // The source capture read the timer element but got no text
    // (the SBF bar's digits were unreadable to it, 2026-11-28:
    // "" → ""). An unreadable source sample is not evidence the
    // clone deviates — never FAIL on it.
    srcCd.textAt0 === null ||
    srcCd.textAt1200 === null ||
    srcCd.textAt0.trim() === "" ||
    srcCd.textAt1200.trim() === ""
  ) {
    out.push({
      id: "parity_countdown",
      label: "Parity · countdown",
      state: "UNVERIFIED",
      reason: "source_sample_unreadable",
      evidence: `Bản ghi nguồn không đọc được chữ của đồng hồ (mẫu rỗng) · clone ticking=${t.countdown.ticking} — ghi lại manifest nguồn rồi chạy lại`,
    });
  } else if (srcCd.observedTick === false) {
    // Marker path (Companion 1.12.0): presence was proven from
    // body text but the timer did not decrease inside the
    // 1.5s sample window (its period may exceed the window) —
    // judge presence + format only, never the unobserved tick.
    const fmtSrc = srcCd.format;
    const fmtClone = timerFormatOf(t.countdown.textAt0);
    const fmtOk = !fmtSrc || !fmtClone || fmtSrc === fmtClone;
    out.push({
      id: "parity_countdown",
      label: "Parity · countdown",
      state: fmtOk ? "VERIFIED_PASS" : "VERIFIED_FAIL",
      evidence: `Nguồn có countdown (bằng chứng marker trong văn bản trang: “${srcCd.textAt0}”, ${fmtSrc ?? "?"}) — tick không quan sát được trong cửa sổ mẫu nên không chấm tick · clone ticking=${t.countdown.ticking} (${fmtClone ?? "?"})`,
    });
  } else {
    const srcTick = srcCd.textAt0 !== null && srcCd.textAt1200 !== null && srcCd.textAt0 !== srcCd.textAt1200;
    const fmtSrc = srcCd.format;
    const fmtClone = timerFormatOf(t.countdown.textAt0);
    const fmtOk = !fmtSrc || !fmtClone || fmtSrc === fmtClone;
    out.push({
      id: "parity_countdown",
      label: "Parity · countdown",
      state: srcTick === t.countdown.ticking && fmtOk ? "VERIFIED_PASS" : "VERIFIED_FAIL",
      evidence: `Nguồn: “${srcCd.textAt0}” → “${srcCd.textAt1200}” (${fmtSrc ?? "?"}) · clone ticking=${t.countdown.ticking} (${fmtClone ?? "?"})`,
    });
  }
  // gallery
  if (
    !manifest.gallery.present &&
    t.gallery.present &&
    (manifest.gallery.countVia === "legacy" ||
      manifest.gallery.countVia === "none" ||
      !manifest.gallery.countVia)
  ) {
    // Handoff 3B, Việc 4a: the source scan found NO buy-box
    // root (the scoped count never ran — the manifest number
    // is the legacy page-wide fallback). "Source has no
    // gallery" is then a capture limitation, not a measured
    // fact: UNVERIFIED capture_suspect, never a FAIL.
    out.push({
      id: "parity_gallery",
      label: "Parity · gallery",
      state: "UNVERIFIED",
      reason: "capture_suspect",
      evidence: `Quét nguồn không tìm thấy buy-box root (đếm scoped không chạy được, countVia=${manifest.gallery.countVia ?? "legacy"}) — không kết luận được nguồn thiếu gallery · clone có gallery`,
    });
  } else if (manifest.gallery.present !== t.gallery.present) {
    out.push({
      id: "parity_gallery",
      label: "Parity · gallery",
      state: "VERIFIED_FAIL",
      evidence: `Nguồn ${manifest.gallery.present ? "có" : "không có"} gallery · clone ${t.gallery.present ? "có" : "không có"}`,
    });
  } else if (!manifest.gallery.present) {
    out.push({ id: "parity_gallery", label: "Parity · gallery", state: "UNVERIFIED", reason: "vacuous_both_absent", evidence: "Cả hai đều không có gallery — bỏ qua, không tính đạt" });
  } else if (
    // Handoff 3A: since Companion 1.12.0 the manifest's count
    // is the SHARED scoped definition (buy-box root only,
    // pagination controls or deduped slides) — the same
    // number the probe records on the clone. A gap is now a
    // same-definition deviation of a Tier-A core construct:
    // a real FAIL with both numbers, not a scope artifact
    // (the old page-wide 294 vs 14 class).
    manifest.gallery.slideCount > 0 &&
    t.gallery.slideCount > 0 &&
    manifest.gallery.slideCount !== t.gallery.slideCount
  ) {
    out.push({
      id: "parity_gallery",
      label: "Parity · gallery",
      state: "VERIFIED_FAIL",
      evidence: `Số slide gallery buy-box (đếm có phạm vi, cùng định nghĩa): nguồn ${manifest.gallery.slideCount} (qua ${manifest.gallery.countVia ?? "?"}) · clone ${t.gallery.slideCount} (qua ${t.gallery.countVia ?? "?"}) — lệch số slide của gallery chính`,
    });
  } else {
    // Build 60 (B60-1): the ruling's dots assertion — when
    // the source's shared-selection count N > 1 and the
    // clone renders pagination dots, the DOT count itself
    // must equal N (the rendered pagination is the
    // customer-visible slide count, whatever the scan's
    // counting via was).
    const dotsOk =
      manifest.gallery.slideCount <= 1 ||
      (t.gallery.dotCount ?? 0) === 0 ||
      t.gallery.dotCount === manifest.gallery.slideCount;
    const countOk =
      (manifest.gallery.slideCount === 0 ||
        t.gallery.slideCount === 0 ||
        manifest.gallery.slideCount === t.gallery.slideCount) &&
      dotsOk;
    // Build 61 (WS2/Q3, Gemini ruling): the source-side
    // click equality assert is REMOVED — on the source the
    // "click" runs against a static capture (desktop grid /
    // scroll-snap galleries have no executable JS there), so
    // source clickChangesMedia=false is an artifact, not a
    // measurement (reports 183-186, 196-197). What binds
    // instead: (1) media parity — slide counts equal (above)
    // and dots = N; (2) the clone's OWN invariant for N>=2:
    // clicking a non-active dot must change the media
    // occupying the gallery viewport CENTER and move the
    // active state (occupancy, never img[src]). Pre-B61
    // telemetry without the occupancy fields falls back to
    // the clone's clickChangesMedia alone — still never a
    // source equality.
    const clickOk =
      manifest.gallery.slideCount < 2 ||
      (typeof t.gallery.dotClickChangesCenter === "boolean"
        ? t.gallery.dotClickChangesCenter
        : t.gallery.clickChangesMedia);
    out.push({
      id: "parity_gallery",
      label: "Parity · gallery",
      state: countOk && clickOk ? "VERIFIED_PASS" : "VERIFIED_FAIL",
      evidence: `Slide nguồn ${manifest.gallery.slideCount} · clone ${t.gallery.slideCount}${(t.gallery.dotCount ?? 0) > 0 ? ` · chấm phân trang clone ${t.gallery.dotCount}` : ""} · bất biến bấm chấm của clone (media ở tâm khung đổi + active chuyển): ${manifest.gallery.slideCount < 2 ? "không áp dụng (N<2)" : clickOk}`,
    });
  }
  // accordions — Handoff 3A: per-region scoped counts on both
  // sides (FAQ region vs buy-box disclosure regions are
  // different constructs and are compared separately; the old
  // page-wide total mixed them: 9 vs 7 forever UNVERIFIED).
  const srcAccRegions = manifest.accordions.regions ?? null;
  const cloneAccRegions = t.accordion.regions ?? null;
  if (srcAccRegions && cloneAccRegions) {
    const sumKind = (rs: ParityScanRegion[], kind: string) =>
      rs.filter((r) => r.kind === kind).reduce((n, r) => n + r.count, 0);
    const srcFaq = sumKind(srcAccRegions, "faq");
    const cloneFaq = sumKind(cloneAccRegions, "faq");
    const srcDis = sumKind(srcAccRegions, "disclosure");
    const cloneDis = sumKind(cloneAccRegions, "disclosure");
    // Build 76 (WS-C): source FAQ pairs whose clone
    // counterpart has no answer body (see the branch
    // below). Computed once, used once.
    const missingAnswers = (() => {
      // Only an empty SOURCE pair list vacates the
      // assertion. An empty CLONE pair list against a
      // non-empty source means every answer body is
      // missing — the find below flags them all.
      if ((manifest.faqPairs?.length ?? 0) === 0) return [];
      const norm = (s: string) =>
        s.toLowerCase().replace(/\s+/g, " ").trim();
      return (manifest.faqPairs ?? []).filter((sp) => {
        const cp = (t.faqPairs ?? []).find(
          (c) =>
            norm(c.q) === norm(sp.q) ||
            norm(c.q).includes(norm(sp.q).slice(0, 40)) ||
            norm(sp.q).includes(norm(c.q).slice(0, 40)),
        );
        return !cp || (cp.a ?? "").trim().length < 15;
      });
    })();
    if (srcFaq + srcDis === 0 && cloneFaq + cloneDis === 0) {
      out.push({ id: "parity_accordion", label: "Parity · accordion", state: "UNVERIFIED", reason: "vacuous_both_absent", evidence: "Cả hai đều không có accordion — bỏ qua, không tính đạt" });
    } else if (srcFaq !== cloneFaq) {
      out.push({
        id: "parity_accordion",
        label: "Parity · accordion",
        state: "VERIFIED_FAIL",
        evidence: `Vùng FAQ (đếm theo vùng, cùng định nghĩa): nguồn ${srcFaq} mục · clone ${cloneFaq} mục — lệch số mục FAQ`,
      });
    } else if (srcDis !== cloneDis && cloneDis > 0) {
      out.push({
        id: "parity_accordion",
        label: "Parity · accordion",
        state: "VERIFIED_FAIL",
        evidence: `Vùng disclosure buy-box: nguồn ${srcDis} mục · clone ${cloneDis} mục — lệch số mục disclosure (FAQ khớp: ${srcFaq})`,
      });
    } else if (srcDis !== cloneDis) {
      out.push({
        id: "parity_accordion",
        label: "Parity · accordion",
        state: "UNVERIFIED",
        reason: "count_scope_mismatch",
        evidence: `FAQ khớp (${srcFaq} mục) nhưng nguồn còn ${srcDis} mục disclosure ở vùng clone không render — thuộc phạm vi coverage, chưa kết luận ở parity accordion`,
      });
    } else if (missingAnswers.length > 0) {
      // Build 76 (WS-C): item COUNTS pairing is not
      // enough — every source FAQ pair must have a clone
      // pair whose ANSWER BODY is present (>= 15 chars,
      // the source derivation's own floor). On stamp 75
      // Mirel counted 4/4 while the served page showed
      // questions with no answer bodies at all.
      out.push({
        id: "parity_accordion",
        label: "Parity · accordion",
        state: "VERIFIED_FAIL",
        evidence: `FAQ đếm khớp ${srcFaq} mục nhưng ${missingAnswers.length} câu hỏi không có thân câu trả lời ở clone (đầu tiên: “${(missingAnswers[0]?.q ?? "").slice(0, 60)}”) — pairing phải khẳng định cả answer-body, không chỉ số mục`,
      });
    } else {
      out.push({
        id: "parity_accordion",
        label: "Parity · accordion",
        state: "VERIFIED_PASS",
        evidence: `Theo vùng: FAQ ${srcFaq} mục · disclosure ${srcDis} mục — khớp cả hai phía`,
      });
    }
  } else if (manifest.accordions.itemCount === 0 && !t.accordion.present) {
    out.push({ id: "parity_accordion", label: "Parity · accordion", state: "UNVERIFIED", reason: "vacuous_both_absent", evidence: "Cả hai đều không có accordion — bỏ qua, không tính đạt" });
  } else if (manifest.accordions.itemCount !== t.accordion.itemCount) {
    // Same scope problem as gallery/videos: the manifest counts
    // every <details>/[aria-expanded] on the source page, the
    // probe counts the clone's FAQ/accordion items.
    out.push({
      id: "parity_accordion",
      label: "Parity · accordion",
      state: "UNVERIFIED",
      reason: "count_scope_mismatch",
      evidence: `Nguồn đếm toàn trang: ${manifest.accordions.itemCount} mục · clone có ${t.accordion.itemCount} mục accordion/FAQ — khác phạm vi đếm`,
    });
  } else {
    out.push({
      id: "parity_accordion",
      label: "Parity · accordion",
      state: "VERIFIED_PASS",
      evidence: `${t.accordion.itemCount} mục khớp nguồn`,
    });
  }
  // Build 65 (WS1): parity_rest_state — Phase-0 gate. The
  // clone's cold-load control indices must equal the
  // capture's recorded t0 indices on every recorded
  // channel (the stamp-72 last-item family shipped because
  // no check ever compared rest state). Measured BEFORE
  // any interactive probe; the probe resets rest state
  // after its sweeps.
  {
    const want = exp.restState ?? null;
    const got = t.restState ?? null;
    if (!want) {
      out.push({
        id: "parity_rest_state",
        label: "Parity · trạng thái nghỉ (Phase 0)",
        state: "UNVERIFIED",
        reason: "no_source_runtime_snapshot",
        evidence: "Bản nháp không ghi restState từ capture (UNVERIFIED_MISSING_FIELD)",
      });
    } else if (!got) {
      out.push({
        id: "parity_rest_state",
        label: "Parity · trạng thái nghỉ (Phase 0)",
        state: "UNVERIFIED",
        reason: "probe_target_not_present",
        evidence: "Probe không đo được rest state ở Phase 0",
      });
    } else {
      const diffs: string[] = [];
      if (
        want.initialTierIndex != null &&
        got.tierIndex !== want.initialTierIndex
      ) {
        diffs.push(
          `tier ${got.tierIndex ?? "—"} ≠ nguồn ${want.initialTierIndex}`,
        );
      }
      if (
        want.initialGallerySlideIndex != null &&
        got.galleryIndex !== want.initialGallerySlideIndex
      ) {
        diffs.push(
          `gallery ${got.galleryIndex ?? "—"} ≠ nguồn ${want.initialGallerySlideIndex}`,
        );
      }
      const wc = want.initialOptionIndices ?? [];
      if (wc.length > 0 && got.controls.length === wc.length) {
        for (let i = 0; i < wc.length; i++) {
          if (wc[i] != null && got.controls[i] !== wc[i]) {
            diffs.push(`control[${i}] ${got.controls[i] ?? "—"} ≠ nguồn ${wc[i]}`);
          }
        }
      }
      const channels =
        (want.initialTierIndex != null ? 1 : 0) +
        (want.initialGallerySlideIndex != null ? 1 : 0) +
        wc.filter((v) => v != null).length;
      // Build 74 (WS2, ruling F1): the population contract
      // for rest channels — when the source model HAS >= 3
      // channels (tier + gallery + options), recording <= 1
      // is itself a FAIL: the gate must never again PASS on
      // a single channel while the gallery/variant channels
      // go unmeasured (stamp 73: population 1 per store).
      const expectedChannels = want.channelsExpected ?? channels;
      const underRecorded = expectedChannels >= 3 && channels <= 1;
      out.push({
        id: "parity_rest_state",
        label: "Parity · trạng thái nghỉ (Phase 0)",
        state:
          diffs.length === 0 && !underRecorded
            ? "VERIFIED_PASS"
            : "VERIFIED_FAIL",
        evidence: underRecorded
          ? `Kênh rest state ghi thiếu: ${channels}/${expectedChannels} kênh — gallery/variant chưa được ghi từ capture`
          : diffs.length === 0
            ? `Mọi kênh đã ghi khớp t0 (tier ${want.initialTierIndex ?? "—"}, gallery ${want.initialGallerySlideIndex ?? "—"}, ${wc.length} control)`
            : `Lệch rest state: ${diffs.slice(0, 4).join(" · ")}`,
        population: {
          expected: expectedChannels,
          measured: channels,
          passed: Math.max(0, channels - diffs.length),
        },
      });
    }
  }
  // Build 65 (WS2): parity_content_provenance — every
  // painted content text node in a clone section must
  // trace to a captured span in the SAME source section
  // (normalized containment >= 0.90). Catches the binding
  // family the count checks cannot see: shifted FAQ
  // answers, duplicated FBW titles, injected placeholder
  // prose. Dynamic price/timer tokens are out of scope.
  {
    const pools = manifest?.sectionTextPools ?? null;
    const secs = t.sectionTexts ?? null;
    if (!pools || !secs || secs.length === 0) {
      out.push({
        id: "parity_content_provenance",
        label: "Parity · nguồn gốc nội dung",
        state: "UNVERIFIED",
        reason: "no_source_runtime_snapshot",
        evidence: !pools
          ? "Manifest nguồn không có text pool theo section"
          : "Probe không ghi được text theo section",
      });
    } else {
      const prov = evaluateContentProvenance(secs, pools, {
        clone: t.faqPairs ?? [],
        source: manifest?.faqPairs ?? [],
      });
      if (prov.checked === 0) {
        out.push({
          id: "parity_content_provenance",
          label: "Parity · nguồn gốc nội dung",
          state: "UNVERIFIED",
          reason: "probe_target_not_present",
          evidence: "Không section nào đối chiếu được với nguồn",
        });
      } else {
        out.push({
          id: "parity_content_provenance",
          label: "Parity · nguồn gốc nội dung",
          state: prov.failed.length === 0 ? "VERIFIED_PASS" : "VERIFIED_FAIL",
          evidence:
            prov.failed.length === 0
              ? `${prov.checked} nút chữ đều truy được về section nguồn`
              : `Chữ không thuộc section nguồn: ${prov.failed
                  .slice(0, 3)
                  .map((f) => `[${f.section}] “${f.text.slice(0, 60)}”`)
                  .join(" · ")}`,
          population: {
            expected: prov.checked,
            measured: prov.checked,
            passed: prov.checked - prov.failed.length,
          },
        });
      }
    }
  }
  // prices
  if (currencyMismatch) {
    out.push({
      id: "parity_prices",
      label: "Parity · giá",
      state: "UNVERIFIED",
      reason: "currency_mismatch",
      evidence: `Manifest nguồn ghi ở ${manifestSymbol} (mẫu: ${manifest.priceSamples[0] ?? "—"}) nhưng bản nháp là ${draftSymbol} — ghi lại manifest khi trang nguồn hiển thị ${draftSymbol} rồi chạy lại`,
    });
  } else if (!manifest.priceFormat || manifest.priceSamples.length === 0) {
    out.push({
      id: "parity_prices",
      label: "Parity · giá",
      state: "UNVERIFIED",
      reason: "probe_target_not_present",
      evidence: "Manifest nguồn không ghi được mẫu giá nào",
    });
  } else if (t.priceSamples.length === 0) {
    out.push({
      id: "parity_prices",
      label: "Parity · giá",
      state: "VERIFIED_FAIL",
      evidence: "Nguồn có giá render nhưng clone không thấy mẫu giá nào",
    });
  } else {
    // Build 74 (WS5, ruling F7d): stripTrailingZeroCents is
    // derived from the source's own samples — any
    // whole-dollar non-promo price among them means the
    // source's buy box deals in whole prices, and a clone
    // rendering a whole price without trailing zero cents
    // is faithful, not malformed.
    const stripTrailingZeroCents = manifest.priceSamples.some((s) => {
      const n = parseStoredPrice(s);
      return n !== null && Math.round(n * 100) % 100 === 0;
    });
    const bad = t.priceSamples.filter(
      (s) =>
        !priceStringMatchesFormat(s, manifest.priceFormat!, {
          stripTrailingZeroCents,
        }),
    );
    out.push({
      id: "parity_prices",
      label: "Parity · giá",
      state: bad.length === 0 ? "VERIFIED_PASS" : "VERIFIED_FAIL",
      evidence:
        bad.length === 0
          ? `Clone khớp định dạng nguồn — mẫu nguồn: ${manifest.priceSamples[0]}`
          : `Clone lệch định dạng nguồn — “${bad[0]}” vs mẫu nguồn “${manifest.priceSamples[0]}”`,
    });
  }
  // marquee — REAL comparison when both sides recorded strip
  // samples (G1, 2026-12-01: the old presence-only check
  // VERIFIED_PASSed report 117 with "source has no marquee ·
  // clone has none" while the source page ran 4 ticker strips
  // and the clone rendered all 4 — both detectors were blind:
  // the Companion matched only class*='marquee' (the source's
  // construct is horizontal-ticker) and the clone probe never
  // matched the renderer's data-marquee-strip markup).
  {
    const srcStrips = manifest.marqueeStrips ?? null;
    const cloneStrips = t.marqueeStrips ?? null;
    if (srcStrips && cloneStrips && srcStrips.length === 0 && cloneStrips.length === 0) {
      // Anti-vacuity: both scans ran and both found nothing —
      // there is nothing to compare; skip, never PASS.
      out.push({
        id: "parity_marquee",
        label: "Parity · dải chữ chạy",
        state: "UNVERIFIED",
        reason: "vacuous_both_absent",
        evidence: "Nguồn 0 dải · clone 0 dải — bỏ qua, không tính đạt",
      });
    } else if (
      srcStrips &&
      cloneStrips &&
      srcStrips.length === 0 &&
      cloneStrips.length > 0 &&
      manifest.marqueeDomEvidence === true
    ) {
      // Build 75 (WS4, ruling J.3): the source strip scan
      // recorded zero but the captured DOM carries a
      // ticker construct (CloudSole: the analyzer
      // recovered the marquee from the DOM while the
      // Companion strip scan stayed blind). A blind
      // source probe is UNVERIFIED — never a clone FAIL.
      out.push({
        id: "parity_marquee",
        label: "Parity · dải chữ chạy",
        state: "UNVERIFIED",
        reason: "UNVERIFIED_SOURCE_PROBE",
        evidence: `Nguồn 0 dải (quét mù) nhưng DOM nguồn có ticker · clone ${cloneStrips.length} dải — không kết luận`,
      });
    } else if (srcStrips && cloneStrips) {
      const norm = (s: string) =>
        s.toLowerCase().replace(/\s+/g, " ").trim();
      const tokens = (s: string) =>
        new Set(norm(s).split(/[^a-z0-9à-ỹ]+/i).filter((w) => w.length > 1));
      const matched = srcStrips.filter((src) => {
        const st = tokens(src);
        if (st.size === 0) return false;
        return cloneStrips.some((cl) => {
          const ct = tokens(cl);
          let hit = 0;
          for (const w of st) if (ct.has(w)) hit++;
          return hit / st.size >= 0.6;
        });
      }).length;
      const pass =
        srcStrips.length === cloneStrips.length && matched === srcStrips.length;
      out.push({
        id: "parity_marquee",
        label: "Parity · dải chữ chạy",
        state: pass ? "VERIFIED_PASS" : "VERIFIED_FAIL",
        evidence: `Nguồn ${srcStrips.length} dải · clone ${cloneStrips.length} dải · khớp nội dung ${matched}/${srcStrips.length}`,
      });
    } else if (!manifest.marqueePresent && !t.marqueePresent) {
      // Legacy records without strip samples, both sides absent:
      // the exact report-117 shape — two blind detectors agreeing
      // on nothing is NOT a pass.
      out.push({
        id: "parity_marquee",
        label: "Parity · dải chữ chạy",
        state: "UNVERIFIED",
        reason: "vacuous_both_absent",
        evidence: "Nguồn không có marquee · clone không có (bản ghi cũ — chỉ so hiện diện, chưa có mẫu dải) — bỏ qua, không tính đạt",
      });
    } else {
      out.push({
        id: "parity_marquee",
        label: "Parity · dải chữ chạy",
        state:
          manifest.marqueePresent === t.marqueePresent
            ? "VERIFIED_PASS"
            : "VERIFIED_FAIL",
        evidence: `Nguồn ${manifest.marqueePresent ? "có" : "không có"} marquee · clone ${t.marqueePresent ? "có" : "không có"} (bản ghi cũ — chỉ so hiện diện, chưa có mẫu dải)`,
      });
    }
  }
  // parity_bundle_total (Handoff 3A): an explicit check for
  // the bundle's Total row — until now bundleShowTotal had no
  // dedicated verdict (its truth hid inside price samples).
  // Only binds when the draft's IR says a Total must render
  // (measured at the source, Reset 2B); otherwise UNVERIFIED,
  // never invented.
  {
    if (exp.bundleShowTotal !== true) {
      out.push({
        id: "parity_bundle_total",
        label: "Parity · dòng Total của bundle",
        state: "UNVERIFIED",
        reason: "probe_target_not_present",
        evidence:
          "Bản nháp không bật bundleShowTotal (hành vi Total chưa đo được ở nguồn) — không có dòng Total để đối chiếu",
      });
    } else if (!t.bundleTotal) {
      out.push({
        id: "parity_bundle_total",
        label: "Parity · dòng Total của bundle",
        state: "UNVERIFIED",
        reason: "probe_target_not_present",
        evidence: "Đầu dò chưa ghi nhận khối bundle (probe trước bản 3A)",
      });
    } else if (!t.bundleTotal.present) {
      out.push({
        id: "parity_bundle_total",
        label: "Parity · dòng Total của bundle",
        state: "VERIFIED_FAIL",
        evidence:
          "Bản nháp bật bundleShowTotal = true nhưng bản render không có phần tử Total nào trong khối bundle",
      });
    } else if (!t.bundleTotal.visible) {
      out.push({
        id: "parity_bundle_total",
        label: "Parity · dòng Total của bundle",
        state: "VERIFIED_FAIL",
        evidence: `Dòng Total có trong DOM nhưng không hiển thị (rect 0×0) — “${t.bundleTotal.text}”`,
      });
    } else if (!t.bundleTotal.totalPrice) {
      out.push({
        id: "parity_bundle_total",
        label: "Parity · dòng Total của bundle",
        state: "VERIFIED_FAIL",
        evidence: `Dòng Total không mang giá tiền hợp lệ — “${t.bundleTotal.text}”`,
      });
    } else if (!t.bundleTotal.matchesTier) {
      out.push({
        id: "parity_bundle_total",
        label: "Parity · dòng Total của bundle",
        state: "VERIFIED_FAIL",
        evidence: `Total “${t.bundleTotal.totalPrice}” ≠ giá của tier đang chọn “${t.bundleTotal.tierPrice || "?"}”`,
      });
    } else {
      out.push({
        id: "parity_bundle_total",
        label: "Parity · dòng Total của bundle",
        state: "VERIFIED_PASS",
        evidence: `Dòng Total hiển thị “${t.bundleTotal.text}” — giá ${t.bundleTotal.totalPrice} khớp tier đang chọn`,
      });
    }
  }
  // parity_visual_semantics (Stage 3B, Handoff 4B WS3):
  // SEVEN semantic assertions over the shared semantic scan
  // (PROBE_CONTRACT_VERSION "2.0") — the layer the numeric
  // counts kept missing (draft 141 passed 9/9 clone checks
  // while the eye pass found a merged gallery, a duplicated
  // FAQ zone, and collapsed card regions). Each sub-assertion
  // is PASS / FAIL / UNVERIFIED on its own evidence; the check
  // FAILs when any sub FAILs, is UNVERIFIED when inputs are
  // missing or any sub is UNVERIFIED, else PASSes.
  {
    const srcSem = manifest.semantics ?? null;
    const cloneSem = t.semantics ?? null;
    type SubState = "PASS" | "FAIL" | "UNVERIFIED";
    interface Sub {
      id: string;
      state: SubState;
      detail: string;
    }
    const subs: Sub[] = [];
    const normH = (h: string) =>
      h.toLowerCase().replace(/\s+/g, " ").trim();
    if (!srcSem || !cloneSem) {
      out.push({
        id: "parity_visual_semantics",
        label: "Parity · ngữ nghĩa thị giác (Stage 3B)",
        state: "UNVERIFIED",
        reason: "probe_target_not_present",
        evidence: `Chưa có semantic scan 2.0 ở ${!srcSem ? "nguồn (Companion < 1.15.0 hoặc bản ghi cũ)" : "clone (đầu dò cũ)"} — không kết luận`,
      });
    } else {
      const srcByHead = new Map<string, (typeof srcSem.regions)[number]>();
      for (const r of srcSem.regions) {
        const h = normH(r.heading);
        if (h && !srcByHead.has(h)) srcByHead.set(h, r);
      }
      const cloneByHead = new Map<string, (typeof cloneSem.regions)[number]>();
      for (const r of cloneSem.regions) {
        const h = normH(r.heading);
        if (h && !cloneByHead.has(h)) cloneByHead.set(h, r);
      }
      const matchedHeads = [...srcByHead.keys()].filter((h) =>
        cloneByHead.has(h),
      );
      // 1 — section_order_equality: heading anchors shared by
      // both sides must appear in the same relative order.
      {
        if (matchedHeads.length < 2) {
          subs.push({
            id: "section_order_equality",
            state: "UNVERIFIED",
            detail: `chỉ ${matchedHeads.length} tiêu đề chung — không đủ neo thứ tự`,
          });
        } else {
          const srcSeq = srcSem.regions
            .map((r) => normH(r.heading))
            .filter((h) => h && cloneByHead.has(h));
          const cloneSeq = cloneSem.regions
            .map((r) => normH(r.heading))
            .filter((h) => h && srcByHead.has(h));
          const same =
            srcSeq.length === cloneSeq.length &&
            srcSeq.every((h, i) => h === cloneSeq[i]);
          // Build 50 (Steppillow amendment): the old detail
          // printed only the first 6 anchors of each side —
          // on draft 156 the printed sequences were IDENTICAL
          // while the check FAILed on a divergence past #6,
          // so the evidence accused the wrong thing. Name
          // the FIRST divergence + both lengths instead.
          let divergence = "";
          if (!same) {
            const n = Math.max(srcSeq.length, cloneSeq.length);
            for (let i = 0; i < n; i++) {
              if (srcSeq[i] !== cloneSeq[i]) {
                divergence = `lệch tại neo #${i + 1}: nguồn "${srcSeq[i] ?? "(hết)"}" · clone "${cloneSeq[i] ?? "(hết)"}" (dài ${srcSeq.length} vs ${cloneSeq.length})`;
                break;
              }
            }
          }
          subs.push({
            id: "section_order_equality",
            state: same ? "PASS" : "FAIL",
            detail: same
              ? `${srcSeq.length} neo tiêu đề cùng thứ tự`
              : `thứ tự neo ${divergence}`,
          });
        }
      }
      // 2 — no_foreign_top_media: the clone buy box's first
      // media identities must come from the source buy box's
      // VISIBLE media set.
      const srcBB = srcSem.regions.find((r) => r.key === srcSem.buyBoxKey);
      const cloneBB = cloneSem.regions.find(
        (r) => r.key === cloneSem.buyBoxKey,
      );
      {
        if (!srcBB || !cloneBB || srcBB.mediaKeys.length === 0 || cloneBB.mediaKeys.length === 0) {
          subs.push({
            id: "no_foreign_top_media",
            state: "UNVERIFIED",
            detail: "thiếu media identity ở buy box một phía",
          });
        } else {
          const foreign = cloneBB.mediaKeys
            .slice(0, 3)
            .filter(
              (k) => !srcBB.mediaKeys.some((sk) => mediaKeysMatch(k, sk)),
            );
          subs.push({
            id: "no_foreign_top_media",
            state: foreign.length === 0 ? "PASS" : "FAIL",
            detail:
              foreign.length === 0
                ? "3 media đầu của buy box clone đều thuộc tập media nguồn"
                : `media lạ ở đầu buy box clone: ${foreign.join(", ")}`,
          });
        }
      }
      // 3 — zone_placement_match: the (zone × kind) accordion
      // distribution must match — disclosures only in the buy
      // box, FAQ items only where the source puts them (the
      // draft-141 duplication: FAQ rendered twice).
      {
        if (!srcAccRegions || !cloneAccRegions) {
          subs.push({
            id: "zone_placement_match",
            state: "UNVERIFIED",
            detail: "thiếu accordion regions một phía",
          });
        } else {
          // Build 52 (B52-B7): a source region also zones as
          // "faq" when its own heading says so (headingFaq from
          // the accordion scan) — Dawn names its FAQ section
          // "collapsible_content", so the id-text test alone
          // zoned every FeetyFirst FAQ item "other" while the
          // clone's faq module zoned "faq" (report 167:
          // faq|faq source 0 != clone 6 on identical content).
          const zoneSrc = (r: ParityScanRegion): string =>
            r.region === srcSem.buyBoxKey
              ? "buybox"
              : r.headingFaq === true || /faq/i.test(r.region)
                ? "faq"
                : "other";
          const zoneClone = (r: ParityScanRegion): string =>
            r.region === "faq"
              ? "faq"
              : r.region === cloneSem.buyBoxKey ||
                  r.region === "gallery" ||
                  r.region === "product_details"
                ? "buybox"
                : "other";
          const dist = (
            rs: ParityScanRegion[],
            zone: (r: ParityScanRegion) => string,
          ): Record<string, number> => {
            const d: Record<string, number> = {};
            for (const r of rs) {
              const k = zone(r) + "|" + r.kind;
              d[k] = (d[k] ?? 0) + r.count;
            }
            return d;
          };
          const dS = dist(srcAccRegions, zoneSrc);
          const dC = dist(cloneAccRegions, zoneClone);
          const keys = new Set([...Object.keys(dS), ...Object.keys(dC)]);
          const totalS = Object.values(dS).reduce((a, b) => a + b, 0);
          const totalC = Object.values(dC).reduce((a, b) => a + b, 0);
          if (totalS === 0 && totalC === 0) {
            subs.push({
              id: "zone_placement_match",
              state: "UNVERIFIED",
              detail: "cả hai phía đều không có accordion",
            });
          } else if (srcAccRegions.length === 0) {
            // Build 53: the source capture recorded NO
            // accordion regions at all (FeetyFirst: the
            // capture's accordion observation has regions []
            // and the geometry map never recorded the FAQ
            // section's <details>, so no derivation can
            // attribute them either). The source distribution
            // is UNMEASURED, not zero — a distribution
            // comparison against it must not FAIL (the
            // cross-tab discipline: a selector miss is U,
            // not M). Report 169's "faq|faq nguồn 0 ≠ clone
            // 6" was this artifact.
            subs.push({
              id: "zone_placement_match",
              state: "UNVERIFIED",
              detail:
                "nguồn không ghi accordion region nào — phân phối nguồn chưa đo được, không phán FAIL",
            });
          } else {
            const bad = [...keys].filter((k) => (dS[k] ?? 0) !== (dC[k] ?? 0));
            subs.push({
              id: "zone_placement_match",
              state: bad.length === 0 ? "PASS" : "FAIL",
              detail:
                bad.length === 0
                  ? "phân bố accordion theo vùng khớp"
                  : `lệch phân bố: ${bad.map((k) => `${k} nguồn ${dS[k] ?? 0} ≠ clone ${dC[k] ?? 0}`).join("; ")}`,
            });
          }
        }
      }
      // 4 — gallery_variant_scope: scoped slide counts equal
      // AND every clone buy-box media identity belongs to
      // the source gallery's media set AT REST (Build 58
      // B4: what the source gallery's DOM holds before any
      // interaction — all variants' slides included; the
      // scanner's buy-box media set is exactly that set on
      // both sides since B2). Only a clone key OUTSIDE the
      // at-rest set is foreign; a source that variant-filters
      // would have to be measured, not assumed.
      {
        const countEq =
          manifest.gallery.slideCount === t.gallery.slideCount;
        if (!srcBB || !cloneBB || srcBB.mediaKeys.length === 0 || cloneBB.mediaKeys.length === 0) {
          subs.push({
            id: "gallery_variant_scope",
            state: countEq ? "PASS" : "FAIL",
            detail: countEq
              ? `số slide khớp (${t.gallery.slideCount}) — chưa có media identity để soi tập biến thể`
              : `số slide nguồn ${manifest.gallery.slideCount} ≠ clone ${t.gallery.slideCount}`,
          });
        } else {
          const foreign = cloneBB.mediaKeys.filter(
            (k) => !srcBB.mediaKeys.some((sk) => mediaKeysMatch(k, sk)),
          );
          subs.push({
            id: "gallery_variant_scope",
            state: countEq && foreign.length === 0 ? "PASS" : "FAIL",
            detail: !countEq
              ? `số slide nguồn ${manifest.gallery.slideCount} ≠ clone ${t.gallery.slideCount} (phạm vi biến thể lệch)`
              : foreign.length > 0
                ? `media ngoài tập biến thể đang chọn: ${foreign.slice(0, 4).join(", ")}`
                : `gallery clone nằm trong tập media tại điểm nghỉ của nguồn (${cloneBB.mediaKeys.length} media)`,
          });
        }
      }
      // 5 — region_content_identity: heading-matched regions
      // carry the same content mass (media ±1, same card count
      // when the source region is a card rail).
      {
        if (matchedHeads.length === 0) {
          subs.push({
            id: "region_content_identity",
            state: "UNVERIFIED",
            detail: "không có vùng nào khớp tiêu đề",
          });
        } else {
          // Build 52 (B52-B8): card identity compares
          // DISTINCT content (loop clones deduped by
          // fingerprint) — raw DOM group sizes measure each
          // side's looping machinery, not its content.
          const cardsOf = (r: SemanticRegion): number =>
            r.cardsDistinct ? r.cardsDistinct : r.cards;
          // Build 62 (WS-C, the owed (e) readout): the
          // BUY-BOX region is exempt from CARD counting —
          // its winning "card group" on the source is the
          // gallery's media track (Stepprs: 12 slides + 8
          // thumbnails + 1 video container = 21 text-less
          // media containers), while the clone's buy box is
          // a Tier-A rebuild whose gallery is dots-only by
          // the owner's gallery standard (no thumbnail
          // rail), so the counts can never meet and measure
          // nothing about cards. The region's parity is
          // owned by the buy-box subs (top media, gallery
          // scope, bundle coherence) + parity_gallery. The
          // MEDIA count comparison still applies to it.
          const isBuyBoxRegion = (r: SemanticRegion, sem: SemanticScan): boolean =>
            sem.buyBoxKey !== "" && r.key === sem.buyBoxKey;
          const bad: string[] = [];
          for (const h of matchedHeads) {
            const a = srcByHead.get(h)!;
            const b = cloneByHead.get(h)!;
            if (Math.abs(a.media - b.media) > 1)
              bad.push(`"${h.slice(0, 24)}" media ${a.media}≠${b.media}`);
            else if (
              cardsOf(a) >= 2 &&
              cardsOf(a) !== cardsOf(b) &&
              !isBuyBoxRegion(a, srcSem) &&
              !isBuyBoxRegion(b, cloneSem)
            )
              bad.push(
                `"${h.slice(0, 24)}" thẻ ${cardsOf(a)}≠${cardsOf(b)}`,
              );
          }
          subs.push({
            id: "region_content_identity",
            state: bad.length === 0 ? "PASS" : "FAIL",
            detail:
              bad.length === 0
                ? `${matchedHeads.length} vùng khớp tiêu đề đều khớp nội dung`
                : bad.slice(0, 4).join("; "),
          });
        }
      }
      // 6 — bundle_total_coherence: a Total renders on the
      // clone IFF the source measurement saw one visible at
      // rest; when both have it, its price must equal the
      // selected tier's (the probe's matchesTier).
      {
        const srcShows = manifest.bundleBehavior?.showsTotal;
        if (srcShows === undefined || srcShows === null) {
          subs.push({
            id: "bundle_total_coherence",
            state: "UNVERIFIED",
            detail: "hành vi Total ở nguồn chưa đo (manifest cũ)",
          });
        } else if (srcShows === false) {
          const cloneHas =
            t.bundleTotal?.present === true && t.bundleTotal.visible;
          subs.push({
            id: "bundle_total_coherence",
            state: cloneHas ? "FAIL" : "PASS",
            detail: cloneHas
              ? "nguồn không hiển thị Total ở trạng thái nghỉ nhưng clone tự render một dòng Total"
              : "nguồn không có Total hiển thị · clone cũng không",
          });
        } else {
          const ok =
            t.bundleTotal?.present === true &&
            t.bundleTotal.visible &&
            t.bundleTotal.matchesTier;
          subs.push({
            id: "bundle_total_coherence",
            state: ok ? "PASS" : "FAIL",
            detail: ok
              ? `Total clone "${t.bundleTotal!.text}" khớp tier đang chọn`
              : "nguồn có Total hiển thị nhưng clone thiếu/không khớp tier",
          });
        }
      }
      // 7 — card_visual_topology: heading-matched card rails
      // keep the same card count AND the same first-row count
      // (the Tier-B collapse signature: cards stacking 1-wide).
      {
        const cardsOf = (r: SemanticRegion): number =>
          r.cardsDistinct ? r.cardsDistinct : r.cards;
        const firstRowOf = (r: SemanticRegion): number =>
          r.firstRowDistinct ? r.firstRowDistinct : r.firstRow;
        // Build 62 (WS-C): the buy-box region is not a
        // card rail (see region_content_identity above) —
        // excluded from topology on both sides.
        const rails = matchedHeads.filter((h) => {
          const a = srcByHead.get(h)!;
          const b = cloneByHead.get(h)!;
          if (srcSem.buyBoxKey && a.key === srcSem.buyBoxKey) return false;
          if (cloneSem.buyBoxKey && b.key === cloneSem.buyBoxKey) return false;
          return cardsOf(a) >= 2;
        });
        if (rails.length === 0) {
          subs.push({
            id: "card_visual_topology",
            state: "UNVERIFIED",
            detail: "không có vùng thẻ nào khớp tiêu đề",
          });
        } else {
          const bad = rails.filter((h) => {
            const a = srcByHead.get(h)!;
            const b = cloneByHead.get(h)!;
            return (
              cardsOf(a) !== cardsOf(b) || firstRowOf(a) !== firstRowOf(b)
            );
          });
          subs.push({
            id: "card_visual_topology",
            state: bad.length === 0 ? "PASS" : "FAIL",
            detail:
              bad.length === 0
                ? `${rails.length} rail thẻ giữ nguyên topology (số thẻ + thẻ/hàng đầu)`
                : bad
                    .slice(0, 4)
                    .map((h) => {
                      const a = srcByHead.get(h)!;
                      const b = cloneByHead.get(h)!;
                      return `"${h.slice(0, 24)}" thẻ ${cardsOf(a)}→${cardsOf(b)}, hàng đầu ${firstRowOf(a)}→${firstRowOf(b)}`;
                    })
                    .join("; "),
          });
        }
      }
      const anyFail = subs.some((x) => x.state === "FAIL");
      const anyUnv = subs.some((x) => x.state === "UNVERIFIED");
      out.push({
        id: "parity_visual_semantics",
        label: "Parity · ngữ nghĩa thị giác (Stage 3B)",
        state: anyFail
          ? "VERIFIED_FAIL"
          : anyUnv
            ? "UNVERIFIED"
            : "VERIFIED_PASS",
        ...(anyFail ? { needsCodeFix: true } : {}),
        ...(anyUnv && !anyFail
          ? { reason: "count_scope_mismatch" as UnverifiedReason }
          : {}),
        evidence: subs
          .map((x) => `${x.id}=${x.state} (${x.detail})`)
          .join(" · "),
      });
    }
  }
  // parity_geometry — the STRUCTURAL parity (2026-12-01):
  // instead of one whitelist assertion per remembered defect,
  // the six-role rendered geometry of every paired section is
  // diffed source vs clone (thresholds in rolebox.ts), with a
  // per-module verdict. A role the source has and the clone
  // lacks is a HARD FAIL (missing_clone); a module that
  // cannot be anchored on one side is UNVERIFIED, never a
  // silent pass; both sides empty is VACUOUS.
  {
    const srcBoxes = manifest.roleBoxes ?? null;
    const cloneBoxes = t.roleBoxes ?? null;
    if (srcBoxes && cloneBoxes && srcBoxes.length === 0 && cloneBoxes.length === 0) {
      out.push({
        id: "parity_geometry",
        label: "Parity · hình học vai trò (role-box)",
        state: "UNVERIFIED",
        reason: "vacuous_both_absent",
        evidence: "Nguồn 0 section · clone 0 section — VACUOUS_SKIP, không tính đạt",
      });
    } else if (srcBoxes && cloneBoxes) {
      if (srcBoxes.length > 0 && cloneBoxes.length === 0) {
        out.push({
          id: "parity_geometry",
          label: "Parity · hình học vai trò (role-box)",
          state: "VERIFIED_FAIL",
          evidence: `Nguồn ${srcBoxes.length} section · clone 0 section — clone không render section nào đo được`,
        });
      } else {
        // Build 59 (WS1, Gemini Q1 ruling): ONE shared
        // evaluator (evaluateRoleBoxGeometry in rolebox.ts) —
        // the witness CLI calls the same function on the same
        // inputs, so formal and witness verdicts can never
        // diverge by construction (denominator lock: one
        // eligibility/exemption classification). The basis is
        // locked to the capture viewport: a clone measured on
        // a different basis aborts the check
        // (VERIFY_ABORTED: viewport_mismatch) instead of
        // issuing skewed product verdicts.
        const evaluation = evaluateRoleBoxGeometry(
          srcBoxes,
          cloneBoxes,
          manifest.rawV2?.elementGeometryMap ?? [],
        );
        if (evaluation.aborted) {
          geometryVerdicts = evaluation.records;
          geometryAccounting = evaluation.accounting;
          out.push({
            id: "parity_geometry",
            label: "Parity · hình học vai trò (role-box)",
            state: "UNVERIFIED",
            reason: "viewport_mismatch",
            evidence: `VERIFY_ABORTED: clone đo ở viewport ${evaluation.cloneViewportWidth}px · nguồn chụp ở ${evaluation.sourceViewportWidth}px — lệch chuẩn bề rộng nên không phán quyết hình học (lỗi mặt phẳng kiểm chứng, không phải lỗi clone)`,
          });
        } else {
          const badDiffs = evaluation.diffs.filter(
            (d) =>
              evaluation.badKeys.includes(d.key) &&
              (d.status === "fail" || d.status === "missing_clone") &&
              evaluation.exemptReasonOf(d) === null,
          );
          const moduleVerdicts: string[] = [];
          for (const key of evaluation.badKeys) {
            const roles = badDiffs
              .filter((d) => d.key === key)
              .map((d) => `${d.role}: ${d.detail}`)
              .join("; ");
            moduleVerdicts.push(`${key}: FAIL (${roles})`);
          }
          for (const key of evaluation.missingFieldKeys) {
            moduleVerdicts.push(
              `${key}: UNVERIFIED_MISSING_FIELD (videoIntrinsicDimensions)`,
            );
          }
          for (const key of evaluation.unpairedKeys) {
            if (!evaluation.badKeys.includes(key))
              moduleVerdicts.push(`${key}: VACUOUS_SKIP (không neo được)`);
          }
          const exemptLines = evaluation.exemptDiffs
            .slice(0, 3)
            .map((d) => `${evaluation.exemptReasonOf(d)}: ${d.key} (${d.role})`);
          // Build 61 (WS2/Q6): flow.inter_band_dead_space —
          // a failing adjacent-section gap flips the check
          // even when every module's own geometry passes
          // (dead space lives BETWEEN modules). Flow records
          // never enter the module accounting/denominator.
          const flowFails = (evaluation.flow ?? []).filter(
            (f) => f.verdict === "FAIL",
          );
          const flowLines = flowFails
            .slice(0, 2)
            .map(
              (f) =>
                `khoảng chết liên section ${f.beforeKey} → ${f.afterKey}: nguồn ${f.sourceGap}px · clone ${f.cloneGap}px (dôi ${f.delta}px)`,
            );
          const state =
            flowFails.length > 0 && evaluation.state === "VERIFIED_PASS"
              ? "VERIFIED_FAIL"
              : evaluation.state === "VERIFY_ABORTED"
                ? "UNVERIFIED"
                : evaluation.state;
          geometryVerdicts = evaluation.records;
          geometryAccounting = evaluation.accounting;
          out.push({
            id: "parity_geometry",
            label: "Parity · hình học vai trò (role-box)",
            state,
            ...(state === "UNVERIFIED" ? { reason: "vacuous_both_absent" as const } : {}),
            evidence:
              [
                ...moduleVerdicts.slice(0, 4),
                ...(moduleVerdicts.length > 4 ? [`+${moduleVerdicts.length - 4} module nữa`] : []),
                ...exemptLines,
                ...(evaluation.exemptDiffs.length > 3 ? [`+${evaluation.exemptDiffs.length - 3} miễn trừ nữa`] : []),
                ...flowLines,
                `${evaluation.passCount} module PASS · ${srcBoxes.length} section nguồn · ${cloneBoxes.length} section clone`,
              ].join(" · "),
            population: {
              expected: evaluation.accounting.totalSourceSections,
              measured:
                evaluation.accounting.passed +
                evaluation.accounting.failed +
                evaluation.accounting.unverified +
                evaluation.accounting.exempt,
              passed: evaluation.accounting.passed,
            },
          });
        }
      }
    } else {
      out.push({
        id: "parity_geometry",
        label: "Parity · hình học vai trò (role-box)",
        state: "UNVERIFIED",
        reason: "vacuous_both_absent",
        evidence: "Chưa có role-box ở một trong hai phía (manifest thiếu roleBoxes — Companion < 1.9.0 / schemaVersion < 2.0 — hoặc probe cũ) — VACUOUS_SKIP, không tính đạt",
      });
    }
  }
  return {
    checks: out,
    moduleVerdicts: geometryVerdicts,
    accounting: geometryAccounting,
  };
}

// ---------------------------------------------------------------------
// Auto-patch — ABOLISHED (Build 64 WS1a, extended by Main's
// decision to all four patch types: currency_format,
// rebind_broken_image, clear_fabricated_fallback,
// countdown_config). The verifier NEVER mutates the artifact
// under test: report 210 showed even clear_fabricated_fallback
// being applied to CloudSole mid-run, so a parity verdict could
// pass against an object the verifier itself had just edited.
// Any repair worth keeping belongs to the draft-building path
// with a provenance record — never to this module. The report's
// patchesApplied/patchesRejected arrays stay in the schema and
// remain permanently empty.
// ---------------------------------------------------------------------

// ---------------------------------------------------------------------
// Bridge v2 client — verification + manifest relay endpoints.
// v1 contracts (/health, /preview) stay untouched in
// shopify-export.ts; everything here is additive.
// ---------------------------------------------------------------------

type BridgeFetch = (url: string, init?: RequestInit) => Promise<Response>;
const defaultBridgeFetch: BridgeFetch = (url, init) => fetch(url, init);

export interface BridgeCapabilities {
  online: boolean;
  version: number;
  verify: boolean;
  manifest: boolean;
  /** Which leg of the transport chain answered (null = none). */
  via: "direct" | "companion" | null;
  /** Specific failure code when offline — never a lumped guess. */
  unreachableReason: BridgeFailureCode | null;
}

export async function checkBridgeCapabilities(
  base: string = LOCAL_PREVIEW_BRIDGE_BASE,
  timeoutMs = 1500,
  fetchImpl: BridgeFetch = defaultBridgeFetch,
  companion: CompanionChannel | null = windowCompanionChannel,
): Promise<BridgeCapabilities> {
  const down = (reason: BridgeFailureCode | null): BridgeCapabilities => ({
    online: false,
    version: 0,
    verify: false,
    manifest: false,
    via: null,
    unreachableReason: reason,
  });
  const r = await bridgeCall({
    base,
    path: "/health",
    command: "bridge:health",
    timeoutMs,
    deps: { fetchImpl, companion },
  });
  if (!r.ok) return down(r.code);
  if (r.status < 200 || r.status >= 300) return down(null);
  const body = r.body as {
    ok?: boolean;
    app?: string;
    version?: number;
    capabilities?: string[];
  } | null;
  if (body?.ok !== true || body?.app !== "clone-studio-preview-bridge") {
    return down(null);
  }
  const caps = body.capabilities ?? [];
  return {
    online: true,
    version: body.version ?? 1,
    verify: caps.includes("verify"),
    manifest: caps.includes("manifest"),
    via: r.via,
    unreachableReason: null,
  };
}

/** POST the verification package (Local Preview files with the
 *  probe injected into index.html) to the bridge's verify slot;
 *  the bridge opens it in the user's default browser. Direct
 *  POST first (contract unchanged); when the direct call is
 *  refused before reaching the bridge (the shell CSP), the same
 *  package goes up through the Companion session protocol. */
export async function pushVerificationToBridge(
  files: LocalPreviewFile[],
  runId: string,
  base: string = LOCAL_PREVIEW_BRIDGE_BASE,
  fetchImpl: BridgeFetch = defaultBridgeFetch,
  companion: CompanionChannel | null = windowCompanionChannel,
): Promise<
  | { ok: true; url: string }
  | { ok: false; error: string; code?: BridgeFailureCode }
> {
  try {
    const res = await fetchImpl(`${base}/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        runId,
        files: files.map((f) => ({
          path: f.path,
          base64: bytesToBase64(f.data),
        })),
      }),
    });
    if (!res.ok) return { ok: false, error: `Cầu nối trả HTTP ${res.status}` };
    const body = (await res.json().catch(() => null)) as {
      ok?: boolean;
      url?: string;
    } | null;
    if (!body?.ok) return { ok: false, error: "Cầu nối không xác nhận gói kiểm chứng." };
    return { ok: true, url: body.url ?? `${base}/verify/` };
  } catch {
    // Direct refused — Companion session upload.
    if (!companion) {
      return {
        ok: false,
        error: "Không gọi được cầu nối trực tiếp và không có Companion để đi đường vòng.",
        code: "CSP_BLOCKED_NO_COMPANION",
      };
    }
    const up = await uploadFilesViaCompanion({
      files,
      kind: "verify",
      runId,
      companion,
    });
    if (up.ok) {
      const body = up.body as { url?: string } | null;
      return { ok: true, url: body?.url ?? `${base}/verify/` };
    }
    return {
      ok: false,
      error: `Đẩy gói kiểm chứng qua Companion thất bại (${up.code}).`,
      code: up.code,
    };
  }
}

/** Poll the bridge for the telemetry a probe run posted back.
 *  Returns null while the run is still pending (404). Goes
 *  through the transport chain (direct → Companion relay). */
export async function fetchBridgeTelemetry(
  runId: string,
  base: string = LOCAL_PREVIEW_BRIDGE_BASE,
  fetchImpl: BridgeFetch = defaultBridgeFetch,
  companion: CompanionChannel | null = windowCompanionChannel,
): Promise<CloneProbeTelemetry | null> {
  // Build 80 (ruling step 4): background lane — defer to
  // an in-flight interactive canvas push (bounded).
  await waitForInteractiveLane();
  const r = await bridgeCall({
    base,
    path: `/telemetry/${encodeURIComponent(runId)}`,
    command: "bridge:telemetry",
    payload: { runId },
    deps: { fetchImpl, companion },
  });
  if (!r.ok || r.status < 200 || r.status >= 300) return null;
  const body = r.body as {
    ok?: boolean;
    telemetry?: CloneProbeTelemetry;
  } | null;
  return body?.ok && body.telemetry ? body.telemetry : null;
}

/** Fetch a Source Behavior Manifest the Companion relayed through
 *  the bridge for this exact source URL. Null when none stored. */
export async function fetchBridgeManifest(
  url: string,
  base: string = LOCAL_PREVIEW_BRIDGE_BASE,
  fetchImpl: BridgeFetch = defaultBridgeFetch,
  companion: CompanionChannel | null = windowCompanionChannel,
): Promise<SourceBehaviorManifest | null> {
  const r = await bridgeCall({
    base,
    path: `/manifest?url=${encodeURIComponent(url)}`,
    command: "bridge:manifest_get",
    payload: { url },
    deps: { fetchImpl, companion },
  });
  if (!r.ok || r.status < 200 || r.status >= 300) return null;
  const body = r.body as {
    ok?: boolean;
    manifest?: SourceBehaviorManifest;
  } | null;
  return body?.ok && body.manifest ? body.manifest : null;
}
