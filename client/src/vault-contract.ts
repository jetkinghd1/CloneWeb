// Vault payload contract — the SINGLE source for every size
// bound on the Companion → bridge → Vault path (Build 46).
//
// Why this module exists: Build 45's first production Sync
// failed on Stepprs with a masked "Something went wrong"
// while Steppillow saved fine. The bounds lived as pairs of
// hand-matched literals in capture.js and the saveVaultCapture
// zod schema, the bridge's /manifest route carried a THIRD
// bound (5MB) smaller than what a CAPTURE_SCHEMA_V2 manifest
// legitimately weighs (HTML + CSS + geometry), and every
// rejection in the chain was silent or generic. From Build 46
// the numbers live HERE; capture.js and bridge.ps1 carry the
// same literals, pinned equal by contract tests
// (tests/build46-vault-contract.test.ts), and violations are
// reported as {field, limit, actual} — never masked.

export const VAULT_CAPS = {
  /** Rendered HTML, chars. Raised 6M → 16M in Build 46:
   *  Stepprs-class pages exceed 6M of outerHTML, and the old
   *  cap turned that into renderedHtml=null → "" → a masked
   *  min(1) rejection. 16M matches the manifest-persistence
   *  envelope the N4 fix already proved in production. */
  htmlMaxChars: 16_000_000,
  /** Stylesheets per capture and chars per sheet. */
  cssSheetsMax: 12,
  cssSheetMaxChars: 600_000,
  /** /products/<handle>.js body, chars. */
  productJsonMaxChars: 2_000_000,
  /** Geometry-map entries. Capture and action share ONE
   *  number (was 4,000 at capture vs 30,000 at the action —
   *  the capture side silently truncated the map in document
   *  order, dropping the page's lower sections from parity).
   *  Hitting the cap at capture sets geometryTruncated on
   *  the payload — an explicit marker, never a silent cut. */
  geometryMaxEntries: 30_000,
  /** Countdown tick deltas (was 200 at capture vs 2,000 at
   *  the action — same one-number rule now). */
  tickDeltasMax: 2_000,
} as const;

/** Whole-manifest JSON bound for saveSourceBehaviorManifest:
 *  the capture envelope's own sum (16M HTML + 7.2M CSS + 2M
 *  product JSON + ~6M geometry/behavior) plus headroom. */
export const MANIFEST_JSON_MAX_CHARS = 40_000_000;

/** Bridge POST /manifest body bound, BYTES. The bridge route
 *  carried 5MB from the 1.x era — a 2.0 manifest (HTML + CSS
 *  + geometry as UTF-8 JSON) legitimately exceeds it, so
 *  CloudSole/FeetyFirst manifests were 413'd at the bridge
 *  and Sync reported a guessed "page may be blocking" text.
 *  64 MiB covers the envelope above at ~2 bytes/char. */
export const MANIFEST_POST_MAX_BYTES = 67_108_864;

export interface VaultCapViolation {
  field: string;
  limit: number;
  actual: number;
}

export interface VaultPayloadShape {
  renderedHtml: string;
  cssBundle: string[];
  shopifyProductJson: string;
  elementGeometryMap: unknown[];
  tickDeltas: unknown[];
}

/** The first size violation in a vault payload, or null.
 *  Shared by the server handler (structured rejection) and
 *  the client (pre-flight of a bridge manifest, so a stale
 *  out-of-contract manifest is treated as "needs a fresh
 *  capture" instead of dying inside the action). */
export function vaultPayloadViolation(
  p: VaultPayloadShape,
): VaultCapViolation | null {
  if (p.renderedHtml.length < 1) {
    return { field: "renderedHtml", limit: 1, actual: 0 };
  }
  if (p.renderedHtml.length > VAULT_CAPS.htmlMaxChars) {
    return {
      field: "renderedHtml",
      limit: VAULT_CAPS.htmlMaxChars,
      actual: p.renderedHtml.length,
    };
  }
  if (p.cssBundle.length > VAULT_CAPS.cssSheetsMax) {
    return {
      field: "cssBundle",
      limit: VAULT_CAPS.cssSheetsMax,
      actual: p.cssBundle.length,
    };
  }
  for (let i = 0; i < p.cssBundle.length; i++) {
    const len = p.cssBundle[i]!.length;
    if (len > VAULT_CAPS.cssSheetMaxChars) {
      return {
        field: `cssBundle.${i}`,
        limit: VAULT_CAPS.cssSheetMaxChars,
        actual: len,
      };
    }
  }
  if (p.shopifyProductJson.length > VAULT_CAPS.productJsonMaxChars) {
    return {
      field: "shopifyProductJson",
      limit: VAULT_CAPS.productJsonMaxChars,
      actual: p.shopifyProductJson.length,
    };
  }
  if (p.elementGeometryMap.length > VAULT_CAPS.geometryMaxEntries) {
    return {
      field: "elementGeometryMap",
      limit: VAULT_CAPS.geometryMaxEntries,
      actual: p.elementGeometryMap.length,
    };
  }
  if (p.tickDeltas.length > VAULT_CAPS.tickDeltasMax) {
    return {
      field: "tickDeltas",
      limit: VAULT_CAPS.tickDeltasMax,
      actual: p.tickDeltas.length,
    };
  }
  return null;
}

export interface VaultArgs {
  url: string;
  capturedCurrency: string;
  companionVersion: string;
  capturedAtIso?: string;
  renderedHtml: string;
  cssBundle: string[];
  shopifyProductJson: string;
  capturedViewport?: { innerWidth: number; innerHeight: number };
  elementGeometryMap: Record<string, unknown>[];
  tickDeltas: Record<string, unknown>[];
  /** Build 47 (M4b): the sensor's countdown observation,
   *  carried so the vault path's draft + parity layers see
   *  the same measured presence the bridge path sees. */
  /** Build 48 (B11): how the capture reached the Vault —
   *  the automated Sync sweep, or the owner's manual
   *  popup capture ("Save Current Tab to Vault"). */
  captureMethod?: "automated_sync" | "manual_popup";
  countdown?: {
    present: boolean;
    textAt0: string | null;
    textAt1200: string | null;
    format: string | null;
    via: string | null;
    observedTick: boolean;
  } | null;
  /** Build 64 (EXIT adjudication): the companion's observed
   *  marquee strips. The converter used to DROP this field
   *  (Single-Path Ingress violation): a manifest-derived
   *  payload arrived with marqueeStrips undefined, the
   *  draft's observed-strip recovery never fired, and the
   *  announcement landmark read DROPPED on that path while
   *  the production Vault path built clean. */
  marqueeStrips?: string[];
  /** Build 56 (G-PROBE): BehaviorProbe 2.1 raw facts,
   *  recorded by Companion 2.1.0+ at the end of the
   *  capture session. Absent on older captures — the
   *  server treats probe-dependent facts as
   *  UNVERIFIED_MISSING_FIELD, never as a default. */
  /** Build 60 (B60-2): the capture's per-video OBSERVED
   *  rest-state facts (captureVideos), page DOM order —
   *  the playback-mode derivation's input. Absent on
   *  captures that predate the field. */
  videos?: {
    playing?: boolean;
    muted?: boolean;
    hasProgressBar?: boolean;
    hasVolumeControl?: boolean;
    startsWithSound?: boolean;
    playingAtRest?: boolean;
    effectiveMuted?: boolean;
    effectiveLoop?: boolean;
    controlsVisible?: boolean;
  }[] | null;
  behaviorProbe?: {
    version: string;
    videoDims: { src: string; w: number; h: number }[];
    sticky: {
      tag: string;
      cls: string;
      atRest: { display: string; visibility: string; opacity: string; transform: string; rect: number[] } | null;
      afterScroll: { display: string; visibility: string; opacity: string; transform: string; rect: number[] } | null;
      checkpointY: number;
    } | null;
    disclosure: {
      shape: string;
      count: number;
      restOpen: boolean[];
      afterFirstOpen: boolean[] | null;
      afterSecondOpen: boolean[] | null;
    } | null;
    colorFallback: {
      label: string;
      gallerySrcBefore: string | null;
      gallerySrcAfter: string | null;
    } | null;
  } | null;
}

/** Convert a Companion manifest (2.0 rawV2 shape, or the 1.x
 *  top-level shape an older bridge store may still hold)
 *  into saveVaultCapture args — OR report why this manifest
 *  can never enter the Vault (error manifest, oversize HTML,
 *  out-of-contract field), so the caller treats the URL as
 *  needing a fresh capture and can show the real reason. */
export function vaultArgsFromManifest(
  manifest: Record<string, unknown>,
  url: string,
): { args: VaultArgs } | { violation: VaultCapViolation & { reason: string } } {
  const captureError = manifest.captureError;
  if (typeof captureError === "string" && captureError) {
    return {
      violation: {
        field: "capture",
        limit: 0,
        actual: 0,
        reason: `capture_error: ${captureError.slice(0, 160)}`,
      },
    };
  }
  const raw = (manifest.rawV2 ?? null) as Record<string, unknown> | null;
  if (raw?.htmlOversize === true) {
    return {
      violation: {
        field: "renderedHtml",
        limit: VAULT_CAPS.htmlMaxChars,
        actual: VAULT_CAPS.htmlMaxChars + 1,
        reason: `renderedHtml vượt ${VAULT_CAPS.htmlMaxChars} ký tự tại capture (htmlOversize)`,
      },
    };
  }
  const args: VaultArgs = {
    url,
    capturedCurrency:
      (raw?.capturedCurrency as string) ??
      (manifest.currencySymbol as string) ??
      "",
    companionVersion: (manifest.companionVersion as string) ?? "",
    captureMethod:
      manifest.captureMethod === "manual_popup"
        ? "manual_popup"
        : "automated_sync",
    capturedAtIso: manifest.capturedAt as string | undefined,
    renderedHtml:
      (raw?.renderedHtml as string) ??
      (manifest.renderedHtml as string) ??
      "",
    cssBundle:
      (raw?.cssBundle as string[]) ??
      (manifest.resolvedStylesheets as string[]) ??
      [],
    shopifyProductJson:
      (raw?.shopifyProductJson as string) ??
      (manifest.sameOriginProductJs as string) ??
      "",
    capturedViewport: (() => {
      // Build 50 (B50-A1): the viewport travels in three
      // shapes depending on the writer — rawV2.viewport
      // {w,h} (capture.js), a top-level viewport {w,h}
      // (envelope stamp / older writers), or an already-
      // converted capturedViewport {innerWidth,innerHeight}.
      // Read them all, first valid wins (the B49-1 hoist
      // pattern) — a shape mismatch must never masquerade
      // as a 0px window at the Vault gate.
      const rawVp = raw?.viewport as { w?: number; h?: number } | undefined;
      const topVp = manifest.viewport as { w?: number; h?: number } | undefined;
      const usable = (v: { w?: number; h?: number } | undefined) =>
        v && typeof v.w === "number" && typeof v.h === "number" && v.w > 0
          ? v
          : undefined;
      const cand = usable(rawVp) ?? usable(topVp);
      if (cand) {
        return { innerWidth: cand.w!, innerHeight: cand.h! };
      }
      const conv = manifest.capturedViewport as
        | { innerWidth?: number; innerHeight?: number }
        | undefined;
      if (conv && typeof conv.innerWidth === "number" && conv.innerWidth > 0) {
        return {
          innerWidth: conv.innerWidth,
          innerHeight: typeof conv.innerHeight === "number" ? conv.innerHeight : 0,
        };
      }
      return undefined;
    })(),
    elementGeometryMap:
      (raw?.elementGeometryMap as Record<string, unknown>[]) ?? [],
    tickDeltas: (raw?.tickDeltas as Record<string, unknown>[]) ?? [],
    countdown:
      (raw?.countdown as VaultArgs["countdown"]) ??
      (manifest.countdown as VaultArgs["countdown"]) ??
      null,
    marqueeStrips:
      (raw?.marqueeStrips as string[]) ??
      (manifest.marqueeStrips as string[]) ??
      undefined,
    behaviorProbe:
      (raw?.behaviorProbe as VaultArgs["behaviorProbe"]) ??
      (manifest.behaviorProbe as VaultArgs["behaviorProbe"]) ??
      null,
    videos:
      (manifest.videos as VaultArgs["videos"]) ??
      (raw?.videos as VaultArgs["videos"]) ??
      null,
  };
  const v = vaultPayloadViolation(args);
  if (v) {
    return {
      violation: {
        ...v,
        reason: `${v.field} vượt giới hạn ${v.limit} (thực tế ${v.actual})`,
      },
    };
  }
  return { args };
}
