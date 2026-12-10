// Lối A (user-approved 2026-11-30): the visual canvas lives on
// the bridge-served page, NOT in the app document. The app is
// the control plane (form + inspector + export); this module
// ships the other half:
//
//   buildCanvasFiles() — the Local Preview package with the
//   selection overlay injected into index.html. The plain
//   preview / .zip packages never carry the overlay.
//
//   The overlay itself — a SELF-CONTAINED function serialized
//   with toString(), under the same discipline as the
//   verification probe (plain page APIs only, NO setAttribute:
//   the shell compiler rewrites it in the app bundle and the
//   serialized form runs on the bridge page where the rewrite
//   target does not exist — see the TUNNEL TRAP note in
//   verification-probe.ts). It maps clicks to the renderer's
//   data-csp-* stamps (same priority as the editor's old
//   in-shell delegation: block ?? unit ?? module on the closest
//   stamped holder), POSTs events to the bridge (same origin —
//   no CSP wall), polls the control state the app publishes,
//   and reloads itself when the app pushes a newer package,
//   restoring scroll + selection across the reload.
//
//   App-side channel helpers — pushCanvasPackage (direct POST,
//   Companion session upload as fallback, exactly the
//   verification push's shape), postCanvasState and
//   pollCanvasEvents (direct fetch first, Companion relay
//   commands as fallback: the app document cannot fetch the
//   bridge under the shell's CSP).

import { bytesToBase64 } from "@hatch/space-sdk/client";
import { withInteractiveLane } from "./lane";
import {
  uploadFilesViaCompanion,
  windowCompanionChannel,
  type CompanionChannel,
} from "./bridge-transport";
import {
  LOCAL_PREVIEW_BRIDGE_BASE,
  type LocalPreviewFile,
} from "./shopify-export";

/* eslint-disable @typescript-eslint/no-explicit-any */
function canvasOverlayMain(): void {
  const w = window as any;
  const doc = document as any;
  const cfg = w.__CSP_CANVAS_CONFIG__ || {};
  const canvasId = String(cfg.canvasId || "");
  const bridgeBase = String(cfg.bridgeBase || "");
  const myVersion = String(cfg.version || "");
  if (!canvasId || !bridgeBase) return;

  let selectedStamp: string | null = null;
  let hoverEl: any = null;
  let lastFocusNonce = 0;
  let deviceMode = "";

  // --- styles -------------------------------------------------
  const styleEl = doc.createElement("style");
  styleEl.textContent =
    ".csp-canvas-badge{position:fixed;left:10px;bottom:10px;z-index:99999;" +
    "background:rgba(17,24,39,.92);color:#fff;font:12px/1.5 system-ui,sans-serif;" +
    "padding:6px 10px;border-radius:8px;max-width:340px;pointer-events:none}";
  doc.head.appendChild(styleEl);
  const deviceStyleEl = doc.createElement("style");
  doc.head.appendChild(deviceStyleEl);
  const badge = doc.createElement("div");
  badge.className = "csp-canvas-badge";
  badge.textContent = "Canvas Clone Studio: đang nối…";

  let paintedSel: any = null;
  let paintedHover: any = null;
  function paintOutlines(): void {
    // Clear exactly what was painted last time (held refs), then
    // re-resolve the live elements by stamp: behavior scripts
    // may re-render a region and detach the held node.
    if (paintedHover) {
      paintedHover.style.outline = "";
      paintedHover.style.outlineOffset = "";
      paintedHover = null;
    }
    if (paintedSel) {
      paintedSel.style.outline = "";
      paintedSel.style.outlineOffset = "";
      paintedSel = null;
    }
    const sel = selectedStamp ? findByStamp(selectedStamp) : null;
    if (sel) {
      sel.style.outline = "2px solid #f97316";
      sel.style.outlineOffset = "2px";
      paintedSel = sel;
    }
    if (hoverEl && hoverEl.isConnected && hoverEl !== paintedSel) {
      hoverEl.style.outline = "1px dashed rgba(37,99,235,.8)";
      hoverEl.style.outlineOffset = "2px";
      paintedHover = hoverEl;
    }
    badge.textContent =
      "Canvas Clone Studio" +
      (selectedStamp ? " — đang chọn: " + selectedStamp : " — bấm vào một phần để chọn");
  }

  function stampOf(el: any): string | null {
    if (!el || !el.closest) return null;
    const holder = el.closest(
      "[data-csp-block],[data-csp-unit],[data-csp-module]",
    );
    if (!holder) return null;
    return (
      holder.getAttribute("data-csp-block") ||
      holder.getAttribute("data-csp-unit") ||
      holder.getAttribute("data-csp-module") ||
      null
    );
  }

  function findByStamp(stamp: string): any {
    // Stamps are renderer-generated ([a-z0-9:_-]); refuse
    // anything else instead of building an unsafe selector.
    if (!/^[A-Za-z0-9:_-]+$/.test(stamp)) return null;
    const tries = ["data-csp-block", "data-csp-unit", "data-csp-module"];
    for (const attr of tries) {
      const el = doc.querySelector("[" + attr + '="' + stamp + '"]');
      if (el) return el;
    }
    return null;
  }

  function postEvent(event: any): void {
    try {
      w
        .fetch(bridgeBase + "/canvas-event", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ canvasId: canvasId, event: event }),
        })
        .catch(function () {});
    } catch (e) {
      /* the badge shows state; a lost event is retried by the
         next heartbeat's selectedStamp */
    }
    // UI Round P0 (2B, user decision 2026-12-07): when the
    // canvas page is EMBEDDED in the editor's iframe, mirror
    // the event to the parent window as a postMessage fast
    // path (the bridge poll above stays as the fallback when
    // framed delivery is unavailable). The payload is only a
    // selection stamp + version — no page data. The editor
    // validates origin (the bridge origin) and source (its
    // own iframe element) before acting on it.
    try {
      if (w.parent && w.parent !== w && w.parent.postMessage) {
        w.parent.postMessage(
          { source: "csp-canvas-overlay", canvasId: canvasId, event: event },
          "*",
        );
      }
    } catch (e) {}
  }

  function setSelection(stamp: string | null, fromApp: boolean): void {
    selectedStamp = stamp;
    paintOutlines();
    if (!fromApp) {
      postEvent({
        type: "select",
        stamp: stamp,
        version: myVersion,
        at: new Date().toISOString(),
      });
    }
  }

  // --- restore across reloads ---------------------------------
  const restoreKey = "csp-canvas-restore-" + canvasId;
  function saveRestore(): void {
    try {
      w.sessionStorage.setItem(
        restoreKey,
        JSON.stringify({
          scrollY: w.scrollY || 0,
          stamp: selectedStamp,
        }),
      );
    } catch (e) {}
  }
  function restore(): void {
    try {
      const raw = w.sessionStorage.getItem(restoreKey);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved && saved.stamp) {
        selectedStamp = String(saved.stamp);
        paintOutlines();
      }
      if (saved && typeof saved.scrollY === "number") {
        w.scrollTo(0, saved.scrollY);
      }
    } catch (e) {}
  }

  // --- events ---------------------------------------------------
  doc.addEventListener("click", function (e: any) {
    const anchor =
      e.target && e.target.closest ? e.target.closest("a") : null;
    if (anchor) e.preventDefault();
    setSelection(stampOf(e.target), false);
  });
  doc.addEventListener("dblclick", function (e: any) {
    const stamp = stampOf(e.target);
    if (stamp) {
      postEvent({
        type: "focus",
        stamp: stamp,
        version: myVersion,
        at: new Date().toISOString(),
      });
    }
  });
  doc.addEventListener("mouseover", function (e: any) {
    const holder =
      e.target && e.target.closest
        ? e.target.closest("[data-csp-block],[data-csp-unit],[data-csp-module]")
        : null;
    if (holder !== hoverEl) {
      hoverEl = holder;
      paintOutlines();
    }
  });

  // --- control-state polling ------------------------------------
  function applyDevice(mode: string): void {
    if (mode === deviceMode) return;
    deviceMode = mode;
    deviceStyleEl.textContent =
      mode === "mobile"
        ? ".csp-page{max-width:375px !important;margin-left:auto !important;margin-right:auto !important}"
        : "";
  }

  function pollState(): void {
    w
      .fetch(bridgeBase + "/canvas-state/" + encodeURIComponent(canvasId))
      .then(function (res: any) {
        return res.ok ? res.json() : null;
      })
      .then(function (body: any) {
        if (!body || !body.state) return;
        const st = body.state;
        if (st.version && myVersion && st.version !== myVersion) {
          saveRestore();
          w.location.reload();
          return;
        }
        if (typeof st.device === "string") applyDevice(st.device);
        const appStamp =
          typeof st.selectedStamp === "string" ? st.selectedStamp : null;
        if (appStamp !== selectedStamp) {
          setSelection(appStamp, true);
        }
        const nonce = typeof st.focusNonce === "number" ? st.focusNonce : 0;
        if (nonce !== lastFocusNonce) {
          lastFocusNonce = nonce;
          if (selectedStamp) {
            const el = findByStamp(selectedStamp);
            if (el && el.scrollIntoView) {
              el.scrollIntoView({ block: "center" });
            }
          }
        }
      })
      .catch(function () {});
  }

  function boot(): void {
    doc.body.appendChild(badge);
    restore();
    paintOutlines();
    postEvent({
      type: "ready",
      version: myVersion,
      href: String(w.location && w.location.href ? w.location.href : ""),
      at: new Date().toISOString(),
    });
    w.setInterval(pollState, 1500);
    w.setInterval(function () {
      postEvent({
        type: "heartbeat",
        version: myVersion,
        stamp: selectedStamp,
        at: new Date().toISOString(),
      });
    }, 20000);
    // Images finish loading after first paint and shift layout;
    // one delayed restore keeps scroll/selection where the app
    // left them across the reload. A second, later repaint
    // covers behavior scripts re-rendering a region (which
    // would drop the inline outline with the old node).
    w.setTimeout(restore, 700);
    w.setTimeout(paintOutlines, 1800);
  }

  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
}

/** Inject the canvas overlay into a rendered preview document. */
export function injectCanvasOverlay(
  html: string,
  opts: { canvasId: string; bridgeBase: string; version: string },
): string {
  const configJson = JSON.stringify({
    canvasId: opts.canvasId,
    bridgeBase: opts.bridgeBase,
    version: opts.version,
  }).replace(/</g, "\\u003c");
  const headSnippet = `<script>window.__CSP_CANVAS_CONFIG__=${configJson};</script>`;
  const bodySnippet = `<script>(${canvasOverlayMain.toString()})();</script>`;
  let out = html;
  const headMatch = /<head[^>]*>/i.exec(out);
  if (headMatch) {
    const at = headMatch.index + headMatch[0].length;
    out = out.slice(0, at) + headSnippet + out.slice(at);
  } else {
    out = headSnippet + out;
  }
  if (/<\/body>/i.test(out)) {
    out = out.replace(/<\/body>/i, `${bodySnippet}</body>`);
  } else {
    out = out + bodySnippet;
  }
  return out;
}

/** The canvas package: the Local Preview file list with the
 *  overlay injected into index.html; every other file passes
 *  through byte-identical. */
export function buildCanvasFiles(
  files: LocalPreviewFile[],
  opts: { canvasId: string; bridgeBase?: string; version: string },
): LocalPreviewFile[] {
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const bridgeBase = opts.bridgeBase ?? LOCAL_PREVIEW_BRIDGE_BASE;
  return files.map((f) => {
    if (f.path !== "index.html") return f;
    const html = dec.decode(f.data);
    return {
      path: f.path,
      data: enc.encode(injectCanvasOverlay(html, { ...opts, bridgeBase })),
    };
  });
}

/** Canvas id for an analysis (bridge-safe charset). */
export function canvasIdForAnalysis(analysisId: number | null): string {
  return analysisId ? `c${analysisId}` : "c0";
}

/** A package version stamp: content hash + caller counter, so
 *  an explicit re-push of identical content still reloads the
 *  canvas page. */
export function canvasPackageVersion(files: LocalPreviewFile[], counter: number): string {
  let hash = 5381;
  const index = files.find((f) => f.path === "index.html");
  const data = index?.data ?? new Uint8Array(0);
  for (let i = 0; i < data.length; i += 7) {
    hash = ((hash << 5) + hash + (data[i] ?? 0)) >>> 0;
  }
  return `v${counter}-${hash.toString(36)}`;
}

export interface CanvasControlState {
  version: string;
  device: "desktop" | "mobile";
  selectedStamp: string | null;
  focusNonce: number;
}

export interface CanvasEventRecord {
  seq: number;
  event: {
    type?: string;
    stamp?: string | null;
    version?: string;
    href?: string;
    at?: string;
  };
}

/** Build 79: every shell-side direct bridge fetch is
 *  abort-bounded. An unbounded fetch against a stalled
 *  bridge (busy serving a verification push) hung the
 *  editor on "Đang đẩy bản clone lên cầu nối…" forever —
 *  the Companion fallback only ran on rejection, never on
 *  hang. Abort turns a hang into the rejection the fallback
 *  already handles. */
async function boundedBridgeFetch(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Push the canvas package to the bridge. Direct POST first
 *  (works outside the shell); on refusal, the Companion session
 *  upload — the same two-lane shape as the verification push.
 *  Build 80 (ruling step 4): the push runs in the
 *  INTERACTIVE lane — background verification bridge reads
 *  defer to it, so opening the editor never queues behind
 *  a running verification. */
export async function pushCanvasPackage(
  files: LocalPreviewFile[],
  opts: {
    canvasId: string;
    openTab?: boolean;
    base?: string;
    companion?: CompanionChannel | null;
    directTimeoutMs?: number;
  },
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  return withInteractiveLane(() => pushCanvasPackageInner(files, opts));
}

async function pushCanvasPackageInner(
  files: LocalPreviewFile[],
  opts: {
    canvasId: string;
    openTab?: boolean;
    base?: string;
    companion?: CompanionChannel | null;
    directTimeoutMs?: number;
  },
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const base = opts.base ?? LOCAL_PREVIEW_BRIDGE_BASE;
  try {
    const res = await boundedBridgeFetch(
      `${base}/canvas`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          openTab: opts.openTab === true,
          files: files.map((f) => ({
            path: f.path,
            base64: bytesToBase64(f.data),
          })),
        }),
      },
      opts.directTimeoutMs ?? 20_000,
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json().catch(() => null)) as {
      ok?: boolean;
      url?: string;
    } | null;
    if (!body?.ok) throw new Error("bridge_refused");
    return { ok: true, url: body.url ?? `${base}/canvas/` };
  } catch {
    const companion = opts.companion ?? windowCompanionChannel;
    if (!companion) {
      return {
        ok: false,
        error:
          "Không gọi được cầu nối trực tiếp và không có Companion để đi đường vòng.",
      };
    }
    const up = await uploadFilesViaCompanion({
      files,
      kind: "canvas",
      openTab: opts.openTab === true,
      companion,
    });
    if (!up.ok) {
      return { ok: false, error: `Tải lên qua Companion thất bại (${up.code ?? "lỗi không rõ"}).` };
    }
    return { ok: true, url: `${base}/canvas/` };
  }
}

/** Publish the control state the overlay polls. */
export async function postCanvasState(
  canvasId: string,
  state: CanvasControlState,
  opts: { base?: string; companion?: CompanionChannel | null } = {},
): Promise<boolean> {
  const base = opts.base ?? LOCAL_PREVIEW_BRIDGE_BASE;
  try {
    const res = await boundedBridgeFetch(
      `${base}/canvas-state`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ canvasId, state }),
      },
      5_000,
    );
    if (res.ok) return true;
    throw new Error(`HTTP ${res.status}`);
  } catch {
    const companion = opts.companion ?? windowCompanionChannel;
    if (!companion) return false;
    const r = await companion.request(
      "bridge:canvas_state_post",
      { canvasId, state },
      4000,
    );
    return r.ok;
  }
}

/** Poll overlay events after `since` (0 = from the start). */
export async function pollCanvasEvents(
  canvasId: string,
  since: number,
  opts: { base?: string; companion?: CompanionChannel | null } = {},
): Promise<{ events: CanvasEventRecord[]; lastSeq: number } | null> {
  const base = opts.base ?? LOCAL_PREVIEW_BRIDGE_BASE;
  const parse = (body: unknown): { events: CanvasEventRecord[]; lastSeq: number } | null => {
    const b = body as {
      ok?: boolean;
      events?: CanvasEventRecord[];
      lastSeq?: number;
    } | null;
    if (!b?.ok || !Array.isArray(b.events)) return null;
    return { events: b.events, lastSeq: b.lastSeq ?? since };
  };
  try {
    const res = await boundedBridgeFetch(
      `${base}/canvas-events/${encodeURIComponent(canvasId)}?since=${since}`,
      {},
      5_000,
    );
    if (res.ok) {
      const parsed = parse(await res.json().catch(() => null));
      if (parsed) return parsed;
    }
    throw new Error(`HTTP ${res.status}`);
  } catch {
    const companion = opts.companion ?? windowCompanionChannel;
    if (!companion) return null;
    const r = await companion
      .request("bridge:canvas_events_get", { canvasId, since }, 4000)
      .catch(() => null);
    if (!r?.ok) return null;
    return parse(r.body);
  }
}
