// Storefront behaviours for the in-app surfaces (đợt 2,
// 2026-11-30; the host mounts in light DOM since đợt 2 vòng 2 —
// the production shell refused ./blobs image loads inside a
// shadow tree, Stage 3 build 17). The standalone HTML carries
// its behaviour as inline <script> blocks; mounted via
// innerHTML those scripts are inert (innerHTML never executes
// scripts) and the document-level ones would wire the wrong
// tree anyway. This module is the in-app counterpart:
//
// - executeScopedScripts re-runs the SECTION-scoped scripts in
//   place (they anchor on document.currentScript.parentElement;
//   the host rewrites that anchor — currentScript is null for
//   scripts re-inserted from an innerHTML-parsed tree). The
//   five document-level scripts are recognised by stable
//   markers and REMOVED — the session below re-implements them
//   scoped to the content root, mirroring their logic line for
//   line.
// - createBehaviorSession wires the document-level behaviours
//   (adapt frames, click-to-play video, ambient autoplay,
//   size-chart modal, sticky ATC bar, in-page anchors) against
//   one content root, idempotently, so a per-module DOM swap
//   can re-wire just the swapped subtree.

const DOCUMENT_LEVEL_MARKERS = [
  "__cspAdapt",
  "__cspVideoPlay",
  "__cspAmbient",
  "document.querySelector('[data-size-chart-modal]')",
  "document.querySelector('[data-sticky-atc]')",
];

export function isDocumentLevelScript(text: string): boolean {
  return DOCUMENT_LEVEL_MARKERS.some((m) => text.includes(m));
}

// Execute the scoped <script> elements under `scope` by
// replacing each inert node with a fresh one (a script only
// runs when it is inserted into a connected tree). Document-
// level scripts are dropped instead — the session owns them.
//
// The section scripts anchor on
// document.currentScript.parentElement — but for scripts
// re-inserted from an innerHTML-parsed tree Chromium reported
// document.currentScript as null in the shadow-tree era
// (measured 2026-11-30 in the verify:ui probe — every section
// script threw "Cannot read properties of null"). The host
// therefore rewrites that one anchor expression to a global it
// sets to the script's parent element for the synchronous
// insertion run, which is exactly what currentScript would
// have given the script on the standalone surface. The rewrite
// is kept in the light-DOM era: it is value-identical there
// and keeps one code path for both.
const ANCHOR_EXPR = "document.currentScript.parentElement";
const ANCHOR_GLOBAL = "__cspScriptAnchor";

export function executeScopedScripts(scope: ParentNode): void {
  const scripts = scope.querySelectorAll("script");
  scripts.forEach((old) => {
    const text = old.textContent ?? "";
    if (isDocumentLevelScript(text)) {
      old.remove();
      return;
    }
    const fresh = document.createElement("script");
    if (text.includes(ANCHOR_EXPR)) {
      fresh.textContent = text.split(ANCHOR_EXPR).join(`window.${ANCHOR_GLOBAL}`);
      (window as unknown as Record<string, unknown>)[ANCHOR_GLOBAL] =
        old.parentElement;
      old.replaceWith(fresh);
      delete (window as unknown as Record<string, unknown>)[ANCHOR_GLOBAL];
    } else {
      fresh.textContent = text;
      old.replaceWith(fresh);
    }
  });
}

export interface BehaviorSession {
  // Wire element-level behaviours for elements under `scope`
  // (the whole root on mount, a swapped module afterwards).
  // Safe to call repeatedly: wired elements are remembered.
  wireSubtree(scope: ParentNode): void;
  dispose(): void;
}

export function createBehaviorSession(
  root: Element,
  opts?: { scrollEl?: HTMLElement | null | (() => HTMLElement | null) },
): BehaviorSession {
  const getScrollEl = (): HTMLElement | null =>
    typeof opts?.scrollEl === "function"
      ? (opts.scrollEl as () => HTMLElement | null)()
      : (opts?.scrollEl ?? null);
  const ac = new AbortController();
  const signal = ac.signal;
  const wiredAdapt = new WeakSet<Element>();
  const wiredAmbient = new WeakSet<Element>();
  const observers: IntersectionObserver[] = [];
  let sizeChartWired = false;
  let stickyWired = false;

  // --- click-to-play video (VIDEO_PLAY_SCRIPT mirror) -------
  root.addEventListener(
    "click",
    (e) => {
      const t = e.target as Element | null;
      const b = t?.closest?.("[data-video-play]");
      if (!b) return;
      const f = b.closest("[data-click-video]");
      if (!f) return;
      const v = document.createElement("video");
      v.src = f.getAttribute("data-click-video") ?? "";
      v.controls = true;
      v.playsInline = true;
      v.setAttribute("playsinline", "");
      v.style.cssText =
        "position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;background:#000";
      f.innerHTML = "";
      f.appendChild(v);
      const p = v.play();
      if (p && p.catch) p.catch(() => {});
    },
    { signal },
  );

  // --- in-page anchors --------------------------------------
  // Native anchor navigation would rewrite the app URL's hash
  // (and the app document carries elements with colliding ids
  // outside the canvas). Scroll the in-canvas target into view
  // instead. (Element has no getElementById — that is a
  // Document/ShadowRoot API — so this goes through a selector.)
  root.addEventListener(
    "click",
    (e) => {
      const t = e.target as Element | null;
      const a = t?.closest?.('a[href^="#"]');
      if (!a) return;
      const id = (a.getAttribute("href") ?? "").slice(1);
      if (!id) return;
      const escId =
        typeof CSS !== "undefined" && CSS.escape
          ? CSS.escape(id)
          : id.replace(/["\\]/g, "\\$&");
      const target = root.querySelector(`[id="${escId}"]`);
      if (!target) return;
      e.preventDefault();
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    { signal },
  );

  // --- adapt frames (ADAPT_SCRIPT mirror) -------------------
  function wireAdapt(scope: ParentNode): void {
    scope.querySelectorAll("[data-adapt-frame]").forEach((w) => {
      if (wiredAdapt.has(w)) return;
      wiredAdapt.add(w);
      const el = w as HTMLElement;
      const apply = (nw: number, nh: number) => {
        if (nw > 0 && nh > 0) el.style.aspectRatio = `${nw}/${nh}`;
      };
      const poster = el.getAttribute("data-adapt-poster");
      if (poster) {
        const pi = new Image();
        pi.onload = () => apply(pi.naturalWidth, pi.naturalHeight);
        pi.src = poster;
      }
      const v = el.querySelector("video");
      if (v) {
        if (v.videoWidth > 0) apply(v.videoWidth, v.videoHeight);
        v.addEventListener(
          "loadedmetadata",
          () => apply(v.videoWidth, v.videoHeight),
          { signal },
        );
      }
      const im = el.querySelector("img");
      if (im) {
        if (im.naturalWidth > 0) apply(im.naturalWidth, im.naturalHeight);
        im.addEventListener(
          "load",
          () => apply(im.naturalWidth, im.naturalHeight),
          { signal },
        );
      }
    });
  }

  // --- ambient video (AMBIENT_PLAY_SCRIPT mirror) -----------
  function wireAmbient(scope: ParentNode): void {
    scope.querySelectorAll("video[data-ambient-video]").forEach((v) => {
      if (wiredAmbient.has(v)) return;
      wiredAmbient.add(v);
      const vid = v as HTMLVideoElement & {
        __cspUnlock?: boolean;
        __cspReloaded?: boolean;
      };
      const attempt = () => {
        if (!vid.paused) return;
        try {
          const p = vid.play();
          if (p && p.catch) p.catch(() => arm());
        } catch {
          arm();
        }
      };
      const arm = () => {
        if (vid.__cspUnlock) return;
        vid.__cspUnlock = true;
        document.addEventListener("pointerdown", () => attempt(), {
          once: true,
          signal,
        });
        document.addEventListener("keydown", () => attempt(), {
          once: true,
          signal,
        });
      };
      vid.muted = true;
      attempt();
      const retry = () => {
        if (vid.paused) attempt();
      };
      vid.addEventListener("loadeddata", retry, { signal });
      vid.addEventListener("canplay", retry, { signal });
      [400, 1200, 2500].forEach((ms) => window.setTimeout(retry, ms));
      vid.addEventListener(
        "error",
        () => {
          if (vid.__cspReloaded) {
            arm();
            return;
          }
          vid.__cspReloaded = true;
          const s = vid.currentSrc || vid.getAttribute("src");
          if (s) {
            vid.src = s;
            vid.load();
            attempt();
          }
        },
        { signal },
      );
      if (typeof IntersectionObserver !== "undefined") {
        const io = new IntersectionObserver(
          (es) => {
            es.forEach((en) => {
              if (en.isIntersecting) {
                attempt();
                io.disconnect();
              }
            });
          },
          { threshold: 0.25 },
        );
        io.observe(vid);
        observers.push(io);
      }
    });
  }

  // --- size-chart modal (document-script mirror) ------------
  function wireSizeChart(): void {
    if (sizeChartWired) return;
    // Build 64 (WS2): wire EVERY trigger/modal pair by its
    // own wrapper — the page can render the buy box more
    // than once, and a first-match-only wiring leaves every
    // later pair's button dead (the Steppillow Sizing chart
    // P0 on the exported surfaces; same fix as the inline
    // script in export.ts).
    const opens = root.querySelectorAll("[data-size-chart-open]");
    if (opens.length === 0) return;
    sizeChartWired = true;
    opens.forEach((o) => {
      const w = o.parentElement;
      if (!w) return;
      const m = w.querySelector("[data-size-chart-modal]") as HTMLElement | null;
      if (!m) return;
      const c = w.querySelector("[data-size-chart-close]");
      const show = (v: boolean) => {
        m.style.display = v ? "flex" : "none";
      };
      o.addEventListener("click", () => show(true), { signal });
      if (c) c.addEventListener("click", () => show(false), { signal });
      m.addEventListener(
        "click",
        (e) => {
          if (e.target === m) show(false);
        },
        { signal },
      );
      document.addEventListener(
        "keydown",
        (e) => {
          if (e.key === "Escape") show(false);
        },
        { signal },
      );
    });
  }

  // --- sticky ATC bar (document-script mirror) --------------
  function wireSticky(): void {
    if (stickyWired) return;
    const bar = root.querySelector("[data-sticky-atc]") as HTMLElement | null;
    if (!bar) return;
    stickyWired = true;
    const main = root.querySelector("[data-atc-button]");
    const scrolled = () => {
      const el = getScrollEl();
      return (el ? el.scrollTop : window.scrollY) > 120;
    };
    const show = (v: boolean) => {
      bar.style.transform = v ? "translateY(0)" : "translateY(110%)";
    };
    if (main && "IntersectionObserver" in window) {
      const io = new IntersectionObserver(
        (es) => {
          es.forEach((e) => show(!e.isIntersecting && scrolled()));
        },
        { threshold: 0 },
      );
      io.observe(main);
      observers.push(io);
    } else {
      const el = getScrollEl();
      const target: HTMLElement | Window = el ?? window;
      target.addEventListener(
        "scroll",
        () => show((el ? el.scrollTop : window.scrollY) > 600),
        { passive: true, signal },
      );
    }
  }

  return {
    wireSubtree(scope: ParentNode): void {
      wireAdapt(scope);
      wireAmbient(scope);
      wireSizeChart();
      wireSticky();
    },
    dispose(): void {
      ac.abort();
      observers.forEach((o) => o.disconnect());
    },
  };
}
