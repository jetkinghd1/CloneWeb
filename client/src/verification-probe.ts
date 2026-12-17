// The clone-side probe for Auto-Verification (2026-11-28).
//
// buildVerificationFiles() takes the file list produced by the ONE
// Local Preview builder (buildLocalPreviewFiles) and injects this
// probe into index.html: an early <head> hook that starts console /
// failed-request collection before the page's own scripts run, and
// the main probe before </body>. The bridge serves the package on
// the user's machine; the probe measures the rendered clone in the
// user's real Chrome (images, videos, countdown, gallery,
// accordion, console, prices) and POSTs the telemetry back to the
// bridge, where the app polls for it.
//
// The main probe is a SELF-CONTAINED function serialized with
// toString(): it may only use page globals (window, document,
// fetch, Promise, setTimeout). It is deliberately written without
// async/await or optional chaining so the serialized form runs
// identically regardless of bundler transforms.
//
// TUNNEL TRAP (bit twice, 2026-11-28): the app bundle is compiled
// for the Muse Spaces shell, whose compiler rewrites certain DOM
// calls — setAttribute becomes __tunnel.setAttr(...) — into calls
// on a shell global that exists ONLY in the app document. The
// serialized probe runs in the bridge-served verify page, where
// that global does not exist: every rewritten call throws
// "__tunnel is not defined". That one throw first masqueraded as
// four "element not present" verdicts (before step isolation),
// then as probe_error on exactly the video + countdown steps.
// RULE: the probe body must never call setAttribute (nor other
// shell-rewritten APIs); hold element references in closures
// instead of marking the DOM. tests/verification.test.ts pins
// this contract on the serialized form, and
// scripts/verify-probe-surface.mjs executes the time-based steps
// in Chromium with the rewrite simulated.

import type { LocalPreviewFile } from "./shopify-export";
import { measureRoleBoxes } from "./rolebox";
import { parityProbeScan, paritySemanticScan } from "./parity-probes";

/* eslint-disable @typescript-eslint/no-explicit-any */
function verificationProbeMain(measureRoleBoxesFn?: any, parityProbeScanFn?: any, paritySemanticScanFn?: any): void {
  const w = window as any;
  const cfg = w.__CSP_VERIFY_CONFIG__ || {};
  const collected = w.__cspVerifyCollected || { errors: [], failed: [] };
  const doc = document as any;

  function sleep(ms: number): any {
    return new Promise(function (res: any) {
      setTimeout(res, ms);
    });
  }
  function cssPath(el: any): string {
    const parts: string[] = [];
    let node = el;
    for (let depth = 0; node && depth < 4; depth++) {
      const tag = String(node.tagName || "?").toLowerCase();
      let idx = 0;
      let sib = node;
      while (sib && sib.previousElementSibling) {
        sib = sib.previousElementSibling;
        if (sib.tagName === node.tagName) idx++;
      }
      parts.unshift(tag + "[" + idx + "]");
      node = node.parentElement;
    }
    return parts.join(">");
  }
  // Visible text only: textContent also returns <style>/<script>
  // bodies, and the countdown fragment carries a big <style>
  // block — the recorded "timer text" was CSS, so ticking could
  // never be detected (draft-76 package, 2026-11-28). Walk text
  // nodes and skip STYLE/SCRIPT/NOSCRIPT subtrees. NodeFilter
  // constants as literals: SHOW_TEXT=4, ACCEPT=1, REJECT=2.
  function visibleText(root: any): string {
    let out = "";
    try {
      const walker = doc.createTreeWalker(root, 4, {
        acceptNode: function (node: any) {
          const p = node.parentElement;
          const tag = p ? String(p.tagName || "") : "";
          if (tag === "STYLE" || tag === "SCRIPT" || tag === "NOSCRIPT") {
            return 2;
          }
          return 1;
        },
      });
      let n: any;
      while ((n = walker.nextNode())) {
        out += String(n.textContent || "") + " ";
      }
    } catch (e) {
      out = String((root && root.textContent) || "");
    }
    return out.trim().replace(/\s+/g, " ").slice(0, 80);
  }
  function findCountdown(): any {
    const re = /^\s*(\d{1,2}:)?\d{2}:\d{2}\s*$/;
    const all = Array.prototype.slice.call(doc.querySelectorAll("body *"));
    const leaf = all.find(function (e: any) {
      return e.children.length === 0 && re.test(e.textContent || "");
    });
    const container =
      doc.querySelector(
        "[data-countdown], [id*='countdown' i], [class*='countdown' i]",
      ) ||
      all
        .filter(function (e: any) {
          const t = e.textContent || "";
          return /\d{1,2}:\d{2}/.test(t) && t.trim().length < 120;
        })
        .sort(function (a: any, b: any) {
          return (a.textContent || "").length - (b.textContent || "").length;
        })[0];
    return leaf || container || null;
  }
  function badge(msg: string, ok: boolean): void {
    try {
      const d = doc.createElement("div");
      // Style via cssText property, never the attribute API —
      // see the TUNNEL TRAP note at the top of this file.
      d.style.cssText =
        "position:fixed;right:10px;bottom:10px;z-index:99999;background:" +
        (ok ? "rgba(20,83,45,.92)" : "rgba(127,29,29,.92)") +
        ";color:#fff;font:12px/1.5 system-ui,sans-serif;padding:8px 10px;border-radius:8px;max-width:320px";
      d.textContent = msg;
      doc.body.appendChild(d);
    } catch (e) {
      /* badge is cosmetic only */
    }
  }

  const telemetry: any = {
    url: String(w.location && w.location.href ? w.location.href : ""),
    capturedAt: new Date().toISOString(),
    images: { total: 0, broken: [] },
    videos: [],
    countdown: {
      present: false,
      slotOnly: false,
      textAt0: null,
      textAt1200: null,
      ticking: false,
    },
    gallery: {
      present: false,
      slideCount: 0,
      dotCount: 0,
    centerMediaBefore: "",
    centerMediaAfter: "",
    dotClickChangesCenter: false,
      activeBefore: -1,
      activeAfter: -1,
      mediaBefore: "",
      mediaAfter: "",
      clickChangesMedia: false,
    },
    accordion: {
      present: false,
      itemCount: 0,
      openBefore: false,
      openAfter: false,
      clickChangesState: false,
    },
    consoleErrors: collected.errors,
    failedRequests: collected.failed,
    priceSamples: [],
    // Build 64 (WS1c): Phase 2 (mobile 380x768) runs in the
    // SAME job — the emulator host resizes the frame after
    // this telemetry lands and calls __cspRunMobilePhase;
    // the mobile pass re-posts this object with phase2
    // "done" and the mobile facts attached.
    phase2: "pending",
    // Build 75 (WS1): the Phase-2 completion barrier's
    // verdict — "COMPLETED" or "INCOMPLETE:<reason>"; a
    // report is acceptable only when it reads COMPLETED.
    phase2Status: "pending",
    mobile: null,
    // Build 65 (WS1): Phase-0 rest-state facts — filled by
    // the FIRST measurement step, before any interaction.
    restState: null,
    // Build 65 (WS2): painted text nodes per section for
    // the content-provenance gate.
    sectionTexts: null,
    faqPairs: null,
    marqueePresent: false,
    marqueeStrips: [],
    roleBoxes: [],
    // Handoff 3A: shared parity scan results + bundle total.
    videosScoped: null,
    bundleTotal: null,
    layout: null,
    paint: null,
    // Per-section measurement failures (2026-11-28): a step that
    // throws records its error here instead of silently leaving
    // its section at the "absent" defaults — a probe failure must
    // never masquerade as a missing element or a code-fix FAIL.
    stepErrors: {},
  /** Per-track movement evidence for cross-domain exclusion
   *  (countdown vs marquee). Each entry: {countdown: boolean, x0: number, x1: number}
   *  where x0=initial position, x1=position after ~1200ms. */
  trackEvidence: [],
  };

  // Element references held across the two measurement passes
  // (closure-held instead of DOM-marked — see the TUNNEL TRAP
  // note at the top of this file).
  let markedVideos: any[] = [];
  let markedCountdown: any = null;

  function step(name: string, fn: () => any): any {
    let r: any;
    try {
      r = fn();
    } catch (e: any) {
      telemetry.stepErrors[name] = String((e && e.message) || e).slice(0, 200);
      return null;
    }
    if (r && typeof r.then === "function") {
      return r.catch(function (e: any) {
        telemetry.stepErrors[name] = String((e && e.message) || e).slice(
          0,
          200,
        );
      });
    }
    return r;
  }

  // Universal Interaction Sweep (Reset 2B item 5, Directive 4):
  // DOM-discovery click test of EVERY visible interactive
  // element, top-to-bottom — never a hardcoded list. A
  // capture-phase interceptor blocks external navigation and
  // real /cart/add submits, recording them as VALID intents
  // (an intent IS an observable effect). A click passes iff it
  // produces >= 1 observable effect within ~1.5s: a DOM
  // mutation (MutationObserver), a dialog opening, a scroll
  // shift > 10px, media playback/currentTime advance, or an
  // intercepted valid intent. Already-active controls are
  // round-tripped: click an inactive sibling first, then the
  // original again. Dialogs are closed (Esc) between controls.
  function sweepInteractions(): any {
    const SEL =
      'a[href], button, [role="button"], input[type="button"], input[type="submit"], select, summary, [data-color-option], [data-size-option], [data-bundle-tier], [data-atc-button]';
    const visible = function (el: any): boolean {
      if (!el || el.disabled) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false;
      const cs = w.getComputedStyle(el);
      return cs.display !== "none" && cs.visibility !== "hidden";
    };
    const inOverlay = function (el: any): boolean {
      return !!(
        el.closest &&
        el.closest("[data-csp-overlay], [id*='csp-overlay'], [class*='csp-overlay']")
      );
    };
    const all = Array.prototype.slice.call(doc.querySelectorAll(SEL));
    const controls = all
      .filter(function (el: any) {
        // Build 50 (CloudSole C3): an anchor whose source-
        // domain href was neutralized at capture carries
        // data-csp-source-link="neutralized" — a declared
        // template placeholder for the merchant's own page,
        // not a dead button. It leaves the sweep's set.
        if (
          el.getAttribute &&
          el.getAttribute("data-csp-source-link") === "neutralized"
        )
          return false;
        return visible(el) && !inOverlay(el);
      })
      .slice(0, 48);
    let mutations = 0;
    let intent = "";
    // Build 52 (A5b): the intent signal must be an EDGE, not
    // a level. testOne compares intent before/after its own
    // click — once the first navigation anchor set the shared
    // string, every later navigation anchor produced "no new
    // intent" and read as dead (Stepprs "NEED HELP?" and
    // CloudSole "learn more", both ordinary page links). A
    // monotonically increasing sequence makes each click's
    // intent attributable to that click alone.
    let intentSeq = 0;
    const mo = new w.MutationObserver(function () {
      mutations++;
    });
    const onClickCapture = function (e: any) {
      const a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
      if (a) {
        const href = String(a.getAttribute("href") || "");
        // Any non-anchor navigation is an intent (and would
        // navigate the probe page away if let through).
        if (href && !href.startsWith("#")) {
          intent = "VALID_NAV_INTENT";
          intentSeq++;
          e.preventDefault();
        }
      }
    };
    const onSubmitCapture = function (e: any) {
      const f = e.target;
      const action = f && f.getAttribute ? String(f.getAttribute("action") || "") : "";
      if (/\/cart\/add/i.test(action) || /cart/i.test(action)) {
        intent = "VALID_CART_SUBMIT";
        intentSeq++;
        e.preventDefault();
      }
    };
    doc.addEventListener("click", onClickCapture, true);
    doc.addEventListener("submit", onSubmitCapture, true);
    mo.observe(doc.body, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    const dialogOpen = function (): boolean {
      const dlg = Array.prototype.slice.call(
        doc.querySelectorAll('[role="dialog"], dialog'),
      );
      return dlg.some(function (d: any) {
        if (d.tagName === "DIALOG") return d.open === true;
        return visible(d);
      });
    };
    const labelOf = function (el: any): string {
      const t = String(
        el.getAttribute("aria-label") ||
          el.textContent ||
          el.getAttribute("title") ||
          el.tagName,
      )
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, 40);
      return t || el.tagName;
    };
    const moduleOf = function (el: any): string {
      const m = el.closest ? el.closest("[data-csp-module]") : null;
      return m ? String(m.getAttribute("data-csp-module") || "") : "";
    };
    const isActive = function (el: any): boolean {
      return !!(
        el.getAttribute("aria-pressed") === "true" ||
        el.getAttribute("aria-checked") === "true" ||
        el.checked === true ||
        (el.classList &&
          (el.classList.contains("is-selected") ||
            el.classList.contains("active")))
      );
    };
    const results: { label: string; module: string; ok: boolean; effect: string }[] = [];
    const testOne = function (el: any): any {
      const before = {
        mut: mutations,
        scroll: w.scrollY,
        dlg: dialogOpen(),
        intent: intent,
        intentSeq: intentSeq,
      };
      const vids = Array.prototype.slice.call(doc.querySelectorAll("video"));
      const times = vids.map(function (v: any) {
        return v.currentTime || 0;
      });
      try {
        el.scrollIntoView({ block: "center" });
      } catch (e) {}
      el.click();
      const started = Date.now();
      const poll = function (): any {
        const effects: string[] = [];
        if (mutations > before.mut) effects.push("dom-mutation");
        if (Math.abs(w.scrollY - before.scroll) > 10) effects.push("scroll");
        if (dialogOpen() !== before.dlg) effects.push("dialog");
        if (intentSeq > before.intentSeq) effects.push(intent);
        for (let vi = 0; vi < vids.length; vi++) {
          if ((vids[vi].currentTime || 0) > times[vi] + 0.05) {
            effects.push("media-playback");
            break;
          }
        }
        if (effects.length > 0) {
          return { ok: true, effect: effects.join("+") };
        }
        if (Date.now() - started > 1400) return { ok: false, effect: "none" };
        return sleep(120).then(poll);
      };
      // Build 54 (B5): poll() returns a PLAIN result when
      // the effect is already visible on its first call —
      // which is exactly what a pure navigation anchor
      // produces (the capture handler raises the intent
      // sequence synchronously during el.click()). Calling
      // .then on that object threw, and the sweep's catch
      // recorded a healthy link as dead ("error") — the
      // A5b "stats: learn more" flag, report 174. Wrap so
      // the result is always a promise.
      return Promise.resolve(poll()).then(function (res: any) {
        // Close any dialog this click opened before moving on.
        if (dialogOpen()) {
          doc.dispatchEvent(
            new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
          );
          const closer = doc.querySelector(
            "[data-size-chart-close], [data-dialog-close]",
          );
          if (closer) closer.click();
        }
        return res;
      });
    };
    let chain: any = Promise.resolve();
    controls.forEach(function (el: any) {
      chain = chain.then(function () {
        const rec = { label: labelOf(el), module: moduleOf(el), ok: false, effect: "" };
        results.push(rec);
        let first: any = Promise.resolve();
        // Round-trip: an already-active control is first
        // deactivated via an inactive sibling in its group.
        if (isActive(el) && el.parentElement) {
          const sibs = Array.prototype.slice
            .call(el.parentElement.children)
            .filter(function (s: any) {
              return s !== el && visible(s) && !isActive(s) && s.tagName === el.tagName;
            });
          if (sibs.length > 0) {
            first = testOne(sibs[0]).then(function () {
              return sleep(120);
            });
          }
        }
        return first
          .then(function () {
            return testOne(el);
          })
          .then(function (res: any) {
            rec.ok = res.ok;
            rec.effect = res.effect;
          })
          .catch(function () {
            rec.ok = false;
            rec.effect = "error";
          });
      });
    });
    return chain.then(function () {
      mo.disconnect();
      doc.removeEventListener("click", onClickCapture, true);
      doc.removeEventListener("submit", onSubmitCapture, true);
      const dead = results.filter(function (r) {
        return !r.ok;
      }).length;
      telemetry.interactionSweep = {
        total: results.length,
        dead: dead,
        controls: results.slice(0, 60),
      };
    });
  }

  function scrollThrough(): any {
    // Build 58 (B3): one stepped pass over the whole page
    // BEFORE any media verdict. Lazy loaders only fire for
    // elements that have entered the viewport —
    // IntersectionObserver data-src swaps, native lazy
    // loading, video sources attached on view. A probe that
    // never scrolls reads that unloaded media as BROKEN
    // (report 185: 2/26 images + the video region failed
    // while the eye pass showed both loading fine in real
    // browsing). The Companion capture has always made this
    // pass; the clone-side probe now does it too. The pass
    // ends back at the top so rest-state measurements
    // (sticky bar, marquee, role boxes) still see the page
    // at rest.
    const win: any = doc.defaultView;
    if (!win || typeof win.scrollTo !== "function")
      return Promise.resolve();
    const vh = win.innerHeight || 800;
    const maxY = Math.max(
      0,
      ((doc.documentElement && doc.documentElement.scrollHeight) || 0) - vh,
    );
    if (maxY <= 0) return Promise.resolve();
    let stepPx = Math.max(300, Math.floor(vh * 0.9));
    if (maxY / stepPx > 60) stepPx = Math.ceil(maxY / 60);
    let chain: any = Promise.resolve();
    for (let y = stepPx; y < maxY; y += stepPx) {
      const yy = y;
      chain = chain.then(function () {
        win.scrollTo(0, yy);
        return sleep(120);
      });
    }
    chain = chain.then(function () {
      win.scrollTo(0, maxY);
      return sleep(150);
    });
    chain = chain.then(function () {
      win.scrollTo(0, 0);
      return sleep(150);
    });
    return chain;
  }

  // Build 64 (WS1c — ruling Q-A): Phase 2 of the SAME
  // Stage-3 job. The emulator host resizes the frame to
  // 380x768 after the Phase-1 telemetry lands and calls
  // window.__cspRunMobilePhase(); this pass scrolls in
  // steps (350ms settle), measures the mobile facts, and
  // re-posts the telemetry with phase2 "done". Raw facts
  // only — verdicts live in buildMobileChecks
  // (verification.ts). Serialized into the page: page
  // globals only, no attribute-API writes.
  function measureMobilePhase(): any {
    if ((telemetry as any).phase2 === "done") return Promise.resolve();
    // Build 75 (WS1, ruling A): completion barrier — the
    // phase ALWAYS terminates with a status and a
    // re-post, even if a step hangs or the chain rejects
    // (the stamp-74 class: Phase 2 "did not finish" on
    // 3 of 4 reports, leaving every mobile check
    // UNVERIFIED with no terminal state).
    let p2Finalized = false;
    const finalizePhase2 = (status: string): any => {
      if (p2Finalized) return Promise.resolve();
      p2Finalized = true;
      try {
        clearTimeout(p2Watchdog);
      } catch (e) {}
      (telemetry as any).phase2Status = status;
      telemetry.phase2 = "done";
      try {
        const cfg = (w as any).__CSP_VERIFY_CONFIG__ || {};
        return (w as any)
          .fetch(cfg.bridgeBase + "/telemetry", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ runId: cfg.runId, telemetry: telemetry }),
          })
          .catch(function () {});
      } catch (e) {
        return Promise.resolve();
      }
    };
    const p2Watchdog = setTimeout(function () {
      finalizePhase2("INCOMPLETE:deadline_60s");
    }, 60000);
    // Build 65 (WS1): Phase 1's interaction sweeps may have
    // moved controls off their rest state — reset before the
    // mobile phase measures anything (the boot re-applies
    // the recorded t0 projection).
    try {
      const w = window as any;
      if (typeof w.__cspResetRestState === "function") w.__cspResetRestState();
    } catch {
      /* no boot on this page — nothing to reset */
    }
    const win: any = doc.defaultView || w;
    const vh = win.innerHeight || 768;
    const maxY = Math.max(
      0,
      ((doc.documentElement && doc.documentElement.scrollHeight) || 0) - vh,
    );
    let chain: any = Promise.resolve();
    const stepPx = Math.max(280, Math.floor(vh * 0.9));
    for (let y = stepPx; y < maxY; y += stepPx) {
      const yy = y;
      chain = chain.then(function () {
        win.scrollTo(0, yy);
        return sleep(350);
      });
    }
    chain = chain.then(function () {
      win.scrollTo(0, maxY);
      return sleep(350);
    });
    // Collect the scrollable rails first (synchronous),
    // then visit each with a settle before measuring it.
    // Build 76 (WS-A): entries are {node, kids} — a
    // TRANSLATING rail (Splide/Slick: an overflow-hidden
    // window over a wider flex list) is not a scroller,
    // so the scroller scan never saw it and the
    // containment check passed vacuously at 0 rails
    // (stamp 75). Window constructs are collected with
    // their slide children as the measured kids.
    let railEls: any[] = [];
    chain = chain.then(function () {
      try {
        doc.querySelectorAll("*").forEach(function (el: any) {
          if (railEls.length >= 6) return;
          let cs: any = null;
          try {
            cs = win.getComputedStyle(el);
          } catch (e) {
            return;
          }
          if (!cs || (cs.overflowX !== "auto" && cs.overflowX !== "scroll"))
            return;
          if (el.scrollWidth <= el.clientWidth + 4) return;
          const kids = Array.prototype.slice
            .call(el.children || [])
            .filter(function (k: any) {
              const kr = k.getBoundingClientRect();
              return kr.width >= 60 && kr.height >= 40;
            });
          if (kids.length >= 2) railEls.push({ node: el, kids: null });
        });
        const sizedKids = function (list: any) {
          return Array.prototype.slice
            .call(list.children || [])
            .filter(function (k: any) {
              if (/--clone|cloned/.test(String(k.className || "")))
                return false;
              const kr = k.getBoundingClientRect();
              return kr.width >= 60 && kr.height >= 40;
            });
        };
        doc
          .querySelectorAll(".splide__track")
          .forEach(function (track: any) {
            if (railEls.length >= 6) return;
            const list = track.querySelector(".splide__list");
            if (!list) return;
            const kids = sizedKids(list);
            if (kids.length >= 2) railEls.push({ node: track, kids });
          });
        doc.querySelectorAll(".slick-list").forEach(function (win2: any) {
          if (railEls.length >= 6) return;
          const track = win2.querySelector(".slick-track");
          if (!track) return;
          const kids = sizedKids(track);
          if (kids.length >= 2) railEls.push({ node: win2, kids });
        });
      } catch (e) {}
    });
    const facts: any = {
      viewport: { w: 0, h: 0 },
      videosInDom: 0,
      videosPainted: 0,
      phase1Videos: (telemetry.videos || []).length,
      bands: [],
      gaps: [],
      rails: [],
      proseMinWidth: null,
      nav: { buttons: 0, hasPaintedSvg: false, nextDisabledAtStart: null },
      footer: null,
    };
    // Visit each collected rail with a settle, then measure
    // its active card. The visits are chained at EXECUTION
    // time (railEls is populated by the collection step
    // above), not at build time.
    chain = chain.then(function () {
      let sub: any = Promise.resolve();
      for (const entry of railEls) {
        const rail = entry.node;
        sub = sub
          .then(function () {
            try {
              rail.scrollIntoView({ block: "center" });
            } catch (e) {}
            return sleep(350);
          })
          .then(function () {
            try {
              const kids =
                entry.kids ||
                Array.prototype.slice
                  .call(rail.children || [])
                  .filter(function (k: any) {
                    const kr = k.getBoundingClientRect();
                    return kr.width >= 60 && kr.height >= 40;
                  });
              // The active card: the first card intersecting
              // the rail's visible window.
              const railRect = rail.getBoundingClientRect();
              let active: any = null;
              for (const k of kids) {
                const kr = k.getBoundingClientRect();
                if (
                  kr.right > railRect.left + 4 &&
                  kr.left < railRect.right - 4
                ) {
                  active = k;
                  break;
                }
              }
              if (active) {
                const ar = active.getBoundingClientRect();
                let overflow = false;
                const leaves = active.querySelectorAll("*");
                for (let li = 0; li < leaves.length && !overflow; li++) {
                  const leaf: any = leaves[li];
                  if (
                    leaf.children.length === 0 &&
                    leaf.scrollWidth > leaf.clientWidth + 1 &&
                    (leaf.textContent || "").trim().length > 0
                  ) {
                    overflow = true;
                  }
                }
                facts.rails.push({
                  id: String(
                    rail.getAttribute("data-source-section-id") ||
                      rail.className ||
                      rail.tagName,
                  ).slice(0, 60),
                  activeLeft: Math.round(ar.left),
                  activeRight: Math.round(ar.right),
                  textOverflow: overflow,
                });
              }
            } catch (e) {}
          });
      }
      return sub;
    });
    return chain.then(function () {
      // Build 77 (WS-4): the host window's inner width rides
      // along — the runner's admission gate reports it in the
      // VIEWPORT_LOCK_MISMATCH payload (the frame's parent is
      // same-origin on the bridge; a full-bleed run has no
      // parent frame, so host = own width).
      var hostW = 0;
      try {
        hostW =
          win.parent && win.parent !== win
            ? win.parent.innerWidth || 0
            : win.innerWidth || 0;
      } catch (e) {}
      facts.viewport = { w: win.innerWidth || 0, h: vh, hostW: hostW };
      try {
        // Build 76 (WS-A): the slide census — the
        // non-vacuity denominator for the rail checks.
        facts.slidesInDom = doc.querySelectorAll(
          ".splide__slide:not(.splide__slide--clone), .slick-slide:not(.slick-cloned), .swiper-slide, .slider__slide",
        ).length;
        const vids = Array.prototype.slice.call(doc.querySelectorAll("video"));
        facts.videosInDom = vids.length;
        for (const v of vids) {
          const r = v.getBoundingClientRect();
          let op = 1;
          try {
            op = parseFloat(win.getComputedStyle(v).opacity || "1");
          } catch (e) {}
          if (r.width >= 200 && r.height >= 110 && op >= 0.15)
            facts.videosPainted++;
        }
      } catch (e) {}
      try {
        const sy = win.scrollY || 0;
        const seen = new Set<any>();
        const roots: any[] = [];
        doc
          .querySelectorAll(
            "[data-preserved-section], [data-source-section-id], main > section, footer",
          )
          .forEach(function (el: any) {
            let nested = false;
            let par = el.parentElement;
            while (par) {
              if (seen.has(par)) {
                nested = true;
                break;
              }
              par = par.parentElement;
            }
            if (nested) return;
            const r = el.getBoundingClientRect();
            if (r.height < 8 || r.width < 100) return;
            seen.add(el);
            roots.push({
              id: String(
                el.getAttribute("data-source-section-id") ||
                  el.getAttribute("data-preserved-section") ||
                  el.tagName,
              ).slice(0, 60),
              top: Math.round(r.top + sy),
              bottom: Math.round(r.bottom + sy),
            });
          });
        roots.sort(function (a: any, b: any) {
          return a.top - b.top;
        });
        facts.bands = roots.slice(0, 40);
        for (let i = 1; i < facts.bands.length; i++) {
          const gap = facts.bands[i].top - facts.bands[i - 1].bottom;
          if (gap > 4)
            facts.gaps.push({
              after: facts.bands[i - 1].id,
              px: Math.round(gap),
            });
        }
      } catch (e) {}
      try {
        // Build 65 (WS3): the width sample covers ALL text
        // containers, not just <p> — the stamp-72 comparison
        // first column (~65px) and squeezed bullet lists
        // lived in td/li elements the <p>-only sample never
        // saw. Two populations: prose containers (floor
        // 316px) and table first cells (floor 140px, the
        // comparison label-column formation).
        let minW: number | null = null;
        doc
          .querySelectorAll("p, li, h2, h3, h4, h5, h6, blockquote")
          .forEach(function (p: any) {
            const txt = String(p.textContent || "")
              .replace(/\s+/g, " ")
              .trim();
            if (txt.length < 80) return;
            const r = p.getBoundingClientRect();
            if (r.width < 40) return;
            if (minW === null || r.width < minW) minW = Math.round(r.width);
          });
        facts.proseMinWidth = minW;
        let colW: number | null = null;
        doc.querySelectorAll("table").forEach(function (t: any) {
          t.querySelectorAll("tr").forEach(function (tr: any) {
            const cell = tr.querySelector("td, th");
            if (!cell) return;
            const txt = String(cell.textContent || "")
              .replace(/\s+/g, " ")
              .trim();
            if (txt.length < 4) return;
            const r = cell.getBoundingClientRect();
            if (r.width < 20) return;
            if (colW === null || r.width < colW) colW = Math.round(r.width);
          });
        });
        facts.tableFirstColMinWidth = colW;
      } catch (e) {}
      try {
        // Build 65 (WS3): page-wide Y-axis painted-leaf
        // projection (mobile) — the merged interval union's
        // largest INTERNAL gap catches intra-section voids
        // the inter-band check cannot see (Steppillow's
        // ~800-1100px benefits band rode inside one section).
        const ivals: any[] = [];
        const sy2 = win.scrollY || 0;
        doc.querySelectorAll("*").forEach(function (el: any) {
          if (ivals.length >= 4000) return;
          if (el.children && el.children.length > 0) return;
          const r = el.getBoundingClientRect();
          if (r.height <= 0 || r.width <= 0) return;
          let cs: any = null;
          try {
            cs = win.getComputedStyle(el);
          } catch (e) {
            return;
          }
          if (!cs || cs.visibility === "hidden" || cs.display === "none")
            return;
          ivals.push([r.top + sy2, r.bottom + sy2]);
        });
        ivals.sort(function (a: any, b: any) {
          return a[0] - b[0];
        });
        let maxGap = 0;
        let curEnd = ivals.length > 0 ? ivals[0][1] : 0;
        for (let i = 1; i < ivals.length; i++) {
          if (ivals[i][0] > curEnd) {
            if (ivals[i][0] - curEnd > maxGap) maxGap = ivals[i][0] - curEnd;
            curEnd = ivals[i][1];
          } else if (ivals[i][1] > curEnd) {
            curEnd = ivals[i][1];
          }
        }
        facts.deadSpaceMaxGapPx = Math.round(maxGap);
      } catch (e) {}
      try {
        const btns: any[] = [];
        doc.querySelectorAll("button, [role='button']").forEach(function (b: any) {
          const label = String(
            b.getAttribute("aria-label") || b.className || "",
          );
          if (!/slide|prev|next|carousel/i.test(label)) return;
          const r = b.getBoundingClientRect();
          if (r.width < 12 || r.height < 12) return;
          btns.push(b);
        });
        facts.nav.buttons = btns.length;
        for (const b of btns) {
          const svg = b.querySelector ? b.querySelector("svg") : null;
          if (svg) {
            const sr = svg.getBoundingClientRect();
            if (sr.width >= 10 && sr.height >= 10)
              facts.nav.hasPaintedSvg = true;
          }
          const label = String(b.getAttribute("aria-label") || "");
          if (/next/i.test(label) && facts.nav.nextDisabledAtStart === null) {
            facts.nav.nextDisabledAtStart = !!(
              b.disabled || b.getAttribute("aria-disabled") === "true"
            );
          }
        }
      } catch (e) {}
      try {
        // Build 65 (WS3): the footer finder covers the
        // modeled footer module + section-id forms too —
        // the tag-only finder missed every clone footer
        // (footer_clearance UNVERIFIED on 4/4 pages).
        const foot =
          doc.querySelector("footer") ||
          doc.querySelector('[role="contentinfo"]') ||
          doc.querySelector('[data-csp-module="footer"]') ||
          doc.querySelector(
            '[data-source-section-id*="footer" i], [data-preserved-section*="footer" i]',
          );
        let stickyH = 0;
        doc.querySelectorAll("*").forEach(function (el: any) {
          let cs: any = null;
          try {
            cs = win.getComputedStyle(el);
          } catch (e) {
            return;
          }
          if (!cs || cs.position !== "fixed") return;
          const r = el.getBoundingClientRect();
          if (r.height >= 30 && Math.abs(r.bottom - vh) <= 2)
            stickyH = Math.max(stickyH, Math.round(r.height));
        });
        if (foot) {
          const fr = foot.getBoundingClientRect();
          facts.footer = {
            bottom: Math.round(fr.bottom),
            viewportH: vh,
            stickyBarH: stickyH,
            occluded: stickyH > 0 && fr.bottom > vh - stickyH + 2,
          };
        }
      } catch (e) {}
      telemetry.mobile = facts;
      return finalizePhase2("COMPLETED");
    }).catch(function (err: any) {
      try {
        finalizePhase2(
          "INCOMPLETE:" + String((err && err.message) || err).slice(0, 120),
        );
      } catch (e) {}
    });
  }

  function run(): any {
    // Build 63 (WS-E): the t0 disclosure rest-state snapshot,
    // taken BEFORE any probe step touches the page. The
    // control sweep below clicks every interactive element
    // (its dead-control test) — including accordion triggers
    // and summaries — and the video step clicks play
    // triggers; without a snapshot + restore, the sweep left
    // every disclosure standing OPEN on the verify page
    // (FeetyFirst stamp-68 eye pass: FAQ + Find Your Fit all
    // open seconds after load, on a page whose rest state is
    // all-closed). initialOpenIndices are read HERE, at t0,
    // pre-probe — never inferred after interaction.
    const disclosureRest: {
      details: { el: any; open: boolean }[];
      triggers: { el: any; expanded: string | null }[];
    } = { details: [], triggers: [] };
    try {
      doc.querySelectorAll("details").forEach(function (d: any) {
        disclosureRest.details.push({ el: d, open: !!d.open });
      });
      doc.querySelectorAll("[aria-expanded]").forEach(function (t: any) {
        disclosureRest.triggers.push({
          el: t,
          expanded: t.getAttribute("aria-expanded"),
        });
      });
    } catch (e) {}
    telemetry.accordion.restItemCount = disclosureRest.details.length;
    telemetry.accordion.restOpenCount = disclosureRest.details.filter(
      function (d) {
        return d.open;
      },
    ).length;
    // Force lazy images to load before judging them (carousel
    // slides sit off-canvas; without this they false-positive as
    // broken — the visual-proof lesson).
    const imgs = Array.prototype.slice.call(doc.images || []);
    for (const img of imgs) {
      if (!img.complete) img.loading = "eager";
    }
    const decodeRace = Promise.race([
      Promise.allSettled(
        imgs.map(function (img: any) {
          return img.complete
            ? Promise.resolve()
            : img.decode
              ? img.decode().catch(function () {})
              : Promise.resolve();
        }),
      ),
      sleep(3500),
    ]);
    return scrollThrough()
      .then(function () {
        return decodeRace;
      })
      .then(function () {
        return sleep(250);
      })
      .then(function () {
        // Build 65 (WS1): Phase-0 rest state — measured
        // FIRST, before any interactive step (clicks, sweeps)
        // can move the page off its cold-load state.
        step("restState", function () {
          const tiers = Array.prototype.slice.call(
            doc.querySelectorAll("[data-bundle-tier]"),
          );
          let tierIndex: number | null = null;
          for (let i = 0; i < tiers.length; i++) {
            if (tiers[i].classList.contains("is-selected")) {
              tierIndex = i;
              break;
            }
          }
          if (tierIndex == null) {
            const holder = doc.querySelector("[data-csp-selected-tier]");
            const v = holder
              ? parseInt(holder.getAttribute("data-csp-selected-tier") || "", 10)
              : NaN;
            if (Number.isFinite(v)) tierIndex = v;
          }
          const groups: string[] = [];
          const radios = Array.prototype.slice.call(
            doc.querySelectorAll('input[type="radio"]'),
          );
          for (const r of radios) {
            const n = r.getAttribute("name") || "";
            if (!groups.includes(n)) groups.push(n);
          }
          const radioChecked = groups.map(function (n) {
            const g = radios.filter(function (r: any) {
              return (r.getAttribute("name") || "") === n;
            });
            const at = g.findIndex(function (r: any) {
              return r.checked;
            });
            return at >= 0 ? at : null;
          });
          const selectIndices = Array.prototype.slice
            .call(doc.querySelectorAll("select"))
            .map(function (s: any) {
              return typeof s.selectedIndex === "number" ? s.selectedIndex : null;
            });
          // Interleaved controls in DOM order (radio groups
          // at their first input, selects at their element)
          // — the ordering the source-side derivation uses.
          const ctrls: { el: any; index: number | null }[] = [];
          groups.forEach(function (n) {
            const g = radios.filter(function (r: any) {
              return (r.getAttribute("name") || "") === n;
            });
            if (g.length === 0) return;
            const at = g.findIndex(function (r: any) {
              return r.checked;
            });
            ctrls.push({ el: g[0], index: at >= 0 ? at : null });
          });
          Array.prototype.slice
            .call(doc.querySelectorAll("select"))
            .forEach(function (s: any) {
              ctrls.push({
                el: s,
                index: typeof s.selectedIndex === "number" ? s.selectedIndex : null,
              });
            });
          ctrls.sort(function (a, b) {
            const pos = a.el.compareDocumentPosition(b.el);
            return pos & 4 ? 1 : pos & 2 ? -1 : 0;
          });
          const controls = ctrls.map(function (c) {
            return c.index;
          });
          const dots = Array.prototype.slice.call(
            doc.querySelectorAll("[data-gallery-dot]"),
          );
          let galleryIndex: number | null = null;
          for (let i = 0; i < dots.length; i++) {
            if (dots[i].classList.contains("on")) {
              galleryIndex = i;
              break;
            }
          }
          if (cfg.census) {
            const area = (node: Element | undefined) => {
              if (!node || !node.checkVisibility({opacityProperty:true,visibilityProperty:true})) return 0;
              const box = node.getBoundingClientRect();
              return box.width * box.height;
            };
            const samples: Record<string,number[]> = {};
            const selectors: Record<string,string> = {
              sections:"[data-source-section-id]", rails:"[data-gallery-track],[data-reviews-track],[data-uc-track],[data-ugc-track]",
              videos:"video", galleries:"[data-gallery-track]", disclosures:"details > summary",
              marquees:"[data-marquee-strip]", countdowns:"[data-countdown]", stickyBars:"[data-sticky-bar],[data-sticky-atc]"
            };
            for (const [domain, selector] of Object.entries(selectors)) {
              const nodes = Array.from(document.querySelectorAll(selector));
              samples[domain] = cfg.census[domain].map((id:string,i:number)=>{
                if(domain!=="sections" && domain!=="rails") return area(nodes[i]);
                const index = nodes.findIndex(n=>n.closest("[data-source-section-id]")?.getAttribute("data-source-section-id")===id);
                return index<0 ? 0 : area(nodes.splice(index,1)[0]);
              });
            }
            telemetry.censusSamples = {samples, prose:Array.from(document.querySelectorAll("p")).filter(n=>n.innerText.trim() && area(n)>0).length};
          }
          telemetry.restState = {
            tierIndex,
            radioChecked,
            selectIndices,
            controls,
            galleryIndex,
          };
        });
        // Build 65 (WS2): painted content text per section
        // (provenance gate input) — leaf elements with real
        // text, visible at measurement time.
        step("sectionTexts", function () {
          const out: { id: string; texts: string[] }[] = [];
          const secs = Array.prototype.slice.call(
            doc.querySelectorAll("[data-source-section-id]"),
          );
          for (const sec of secs) {
            const id = sec.getAttribute("data-source-section-id") || "";
            if (!id) continue;
            // Build 74 (WS5, ruling F9): app-slot exclusion
            // by STRUCTURAL identity only — a root stamped
            // data-csp-app-slot is an app-owned slot (its
            // placeholder label is the clone's own chrome,
            // never source copy), so its texts never enter
            // the provenance comparison. No text patterns.
            if (sec.hasAttribute && sec.hasAttribute("data-csp-app-slot")) continue;
            const texts: string[] = [];
            const leaves = sec.querySelectorAll("*");
            for (let li = 0; li < leaves.length && texts.length < 80; li++) {
              const el = leaves[li];
              if (el.children && el.children.length > 0) continue;
              // Build 75 (WS4, ruling J.1): the app-slot
              // exclusion must fire for NESTED slots too —
              // a leaf inside any [data-csp-app-slot]
              // subtree is app chrome, never source copy.
              if (el.closest && el.closest("[data-csp-app-slot]")) continue;
              // Build 76 (WS-E): nearest-root attribution.
              // Section roots NEST in the clone DOM (the
              // FAQ section inside the buy-box part's
              // __main root): a flat querySelectorAll walk
              // credited the same leaf to EVERY ancestor
              // root, so one rendered question counted
              // twice page-wide and failed multiplicity
              // against its own source pool (Mirel). A
              // leaf belongs to its NEAREST section root.
              if (
                el.closest &&
                el.closest("[data-source-section-id]") !== sec
              )
                continue;
              const tag = (el.tagName || "").toLowerCase();
              if (tag === "script" || tag === "style" || tag === "svg" || tag === "path") continue;
              const txt = String(el.textContent || "").replace(/\s+/g, " ").trim();
              if (txt.length < 12) continue;
              const r = el.getBoundingClientRect();
              if (r.width === 0 || r.height === 0) continue;
              const cs = doc.defaultView.getComputedStyle(el);
              if (!cs || cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity || "1") < 0.05) continue;
              texts.push(txt.slice(0, 240));
            }
            out.push({ id, texts });
          }
          telemetry.sectionTexts = out;
          // FAQ pairs as painted (question = summary text,
          // answer = the details' remaining text).
          const pairs: { q: string; a: string }[] = [];
          const dets = Array.prototype.slice.call(doc.querySelectorAll("details"));
          for (const d of dets) {
            const sum = d.querySelector("summary");
            if (!sum) continue;
            const q = String(sum.textContent || "").replace(/\s+/g, " ").trim();
            const full = String(d.textContent || "").replace(/\s+/g, " ").trim();
            const a = full.startsWith(q) ? full.slice(q.length).trim() : full;
            if (q.length >= 6 && a.length >= 15) {
              pairs.push({ q: q.slice(0, 300), a: a.slice(0, 1200) });
            }
            if (pairs.length >= 12) break;
          }
          telemetry.faqPairs = pairs;
        });
        // Each section measures inside its own step() guard: a
        // failure in one section records stepErrors and leaves the
        // other sections' measurements intact.
        step("images", function () {
          const allImgs = Array.prototype.slice.call(doc.images || []);
          telemetry.images.total = allImgs.length;
          telemetry.images.broken = allImgs
            .filter(function (img: any) {
              return !img.complete || img.naturalWidth === 0;
            })
            .map(function (img: any) {
              const alternates: string[] = [];
              const ds = img.getAttribute("data-src");
              if (ds) alternates.push(ds);
              const ss = img.getAttribute("srcset");
              if (ss) {
                const first = ss.split(",")[0].trim().split(/\s+/)[0];
                if (first) alternates.push(first);
              }
              return {
                src: String(img.getAttribute("src") || "").slice(0, 300),
                alt: String(img.getAttribute("alt") || "").slice(0, 80),
                selector: cssPath(img),
                alternates: alternates,
              };
            });
        });
        step("videos", function () {
          const vids = Array.prototype.slice.call(
            doc.querySelectorAll("video"),
          );
          vids.forEach(function (v: any, i: number) {
            markedVideos[i] = v;
            telemetry.videos.push({
              index: i,
              src: String(v.getAttribute("src") || v.currentSrc || "").slice(
                0,
                300,
              ),
              muted: !!v.muted,
              playsInline: !!v.playsInline,
              autoplay: v.hasAttribute("autoplay"),
              // Build 60 (B60-2): the IDL playback contract,
              // recorded at rest — attributes alone lie both
              // ways, the observed state is the oracle.
              loop: !!v.loop,
              controls: !!v.controls,
              videoWidth: v.videoWidth || 0,
              paused: !!v.paused,
              readyState: v.readyState || 0,
              t0: Number((v.currentTime || 0).toFixed(2)),
              t1: 0,
              isPlaying: false,
            });
          });
        });
        step("countdown", function () {
          const cd = findCountdown();
          if (cd) {
            markedCountdown = cd;
            telemetry.countdown.present = true;
            telemetry.countdown.textAt0 = visibleText(cd);
            // TrackEvidence for cross-domain exclusion (countdown vs marquee)
            // Record initial x position (x0) for countdown
            try {
              const rect = cd.getBoundingClientRect();
              telemetry.trackEvidence.push({ countdown: true, x0: Math.round(rect.x), x1: 0 });
            } catch (e) {
              telemetry.trackEvidence.push({ countdown: true, x0: 0, x1: 0 });
            }
            // Build 52 (A2): VISIBILITY — a clock that ticks
            // in the DOM but paints invisibly (white digits
            // on a transparent/white surface, zero box,
            // display:none) passed this check until now
            // (Stepprs report 165: PASS while the eye found
            // no clock). Measure the clock's box, its text
            // color, and the effective background (first
            // non-transparent ancestor) and record whether a
            // viewer could actually see it.
            try {
              const rect = cd.getBoundingClientRect();
              const cs = doc.defaultView.getComputedStyle(cd);
              let digitEl: any = cd;
              const walker = doc.createTreeWalker(cd, 4, {
                acceptNode: function (n: any) {
                  const pn = n.parentElement;
                  if (!pn || /^(SCRIPT|STYLE)$/.test(pn.tagName)) return 2;
                  return /[0-9]/.test(String(n.textContent || "")) ? 1 : 2;
                },
              });
              const dn = walker.nextNode();
              if (dn && dn.parentElement) digitEl = dn.parentElement;
              const dcs = doc.defaultView.getComputedStyle(digitEl);
              // The surface UNDER the digits: walk from the
              // DIGIT element upward (not from the container —
              // the painted surface can be an intermediate
              // wrapper) and take the first SUBSTANTIALLY
              // OPAQUE background: translucent layers (the
              // Stepprs chips are rgba(255,255,255,.13) over a
              // black bar) let the surface beneath show
              // through, so they are not the surface.
              let effBg = "";
              let anc: any = digitEl;
              while (anc) {
                const bg = doc.defaultView.getComputedStyle(anc).backgroundColor || "";
                const am = /rgba\(\d+,\s*\d+,\s*\d+,\s*([0-9.]+)\)/.exec(bg);
                const alpha = !bg || bg === "transparent"
                  ? 0
                  : am
                    ? Number(am[1])
                    : 1;
                if (alpha >= 0.5) { effBg = bg; break; }
                anc = anc.parentElement;
              }
              if (!effBg) effBg = "rgb(255, 255, 255)";
              const parseRgb = (v: string): number[] | null => {
                const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([0-9.]+))?\)/.exec(v || "");
                if (!m) return null;
                const a = m[4] === undefined ? 1 : Number(m[4]);
                // Composite over white when translucent.
                return [1, 2, 3].map((i) => Math.round(Number(m[i]) * a + 255 * (1 - a)));
              };
              const lum = (rgb: number[]): number =>
                (0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!) / 255;
              const fg = parseRgb(dcs.color || "");
              const bgv = parseRgb(effBg);
              const contrastOk = fg && bgv ? Math.abs(lum(fg) - lum(bgv)) >= 0.12 : false;
              const boxOk = rect.width > 0 && rect.height > 0;
              const styleOk = cs.display !== "none" && cs.visibility !== "hidden" && Number(cs.opacity || "1") > 0;
              (telemetry.countdown as any).visible = boxOk && styleOk && contrastOk;
              (telemetry.countdown as any).visibilityDetail =
                `box ${Math.round(rect.width)}x${Math.round(rect.height)}, color ${dcs.color}, effective bg ${effBg}, contrast ${contrastOk ? "ok" : "FAIL"}`;
            } catch {
              (telemetry.countdown as any).visible = null;
            }
          }
          telemetry.countdown.slotOnly = !!doc.querySelector(
            "[data-countdown-slot]",
          );
        });
        step("prices", function () {
          // Sample rendered price VALUES: text nodes whose whole
          // trimmed content is exactly one price string. Amounts
          // buried in prose are copy, not price renders — the
          // source's own bundle caption reads "Save $22 + FREE
          // eBook" (its app trims whole dollars in captions while
          // its prices render "$22.00"), the clone captures that
          // caption verbatim, and regexing body text flagged the
          // faithful copy as a format defect (user's machine,
          // build 3, 2026-11-28). A formatter bug that renders a
          // standalone "$22" price is still caught: its text node
          // is exactly that string.
          const priceRe =
            /^(?:[₫$€£¥₹₽₩]\s?\d[\d.,]*|\d[\d.,]*\s?[₫$€£¥₹₽₩])$/;
          const seen: Record<string, boolean> = {};
          const samples: string[] = [];
          try {
            const walker = doc.createTreeWalker(doc.body, 4, {
              acceptNode: function (n: any) {
                const p = n.parentElement;
                const tag = p ? String(p.tagName || "") : "";
                if (tag === "STYLE" || tag === "SCRIPT" || tag === "NOSCRIPT")
                  return 2;
                return 1;
              },
            });
            let node: any;
            while ((node = walker.nextNode())) {
              const s = String(node.textContent || "").trim();
              if (s && priceRe.test(s) && !seen[s]) {
                seen[s] = true;
                samples.push(s);
              }
              if (samples.length >= 8) break;
            }
          } catch (e) {
            // Fall back to the body-text scan if TreeWalker is
            // unavailable for any reason.
            const bodyText = String(
              (doc.body && doc.body.innerText) || "",
            );
            const matches =
              bodyText.match(
                /[₫$€£¥₹₽₩]\s?\d[\d.,]*|\d[\d.,]*\s?[₫$€£¥₹₽₩]/g,
              ) || [];
            for (const m of matches) {
              const v = m.trim();
              if (v && !seen[v]) {
                seen[v] = true;
                samples.push(v);
              }
              if (samples.length >= 8) break;
            }
          }
          telemetry.priceSamples = samples;
          // G1 (2026-12-01): the renderer marks its strips
          // with data-marquee-strip / data-marquee-track — the
          // old selector (.csp-marquee-track, [data-marquee],
          // class*='marquee') matched NONE of that markup, so
          // the clone side reported "no marquee" while strips
          // rendered. Record per-strip text samples (first
          // group's text) for the real parity comparison.
          var stripEls = doc.querySelectorAll(
            "[data-marquee-strip], [data-marquee-track], .csp-marquee-track, [data-marquee], [class*='marquee' i]",
          );
          var seenStrips: any = {};
          var stripTexts: string[] = [];
          var stripRects: { x0: number; countdown: boolean }[] = [];
          stripEls.forEach(function (el: any) {
            var strip = el.closest
              ? el.closest("[data-marquee-strip]") || el
              : el;
            if (seenStrips[strip.className + "|" + (strip.textContent || "").slice(0, 40)]) return;
            seenStrips[strip.className + "|" + (strip.textContent || "").slice(0, 40)] = true;
            var group = strip.querySelector
              ? strip.querySelector("[data-marquee-track] > span") || strip
              : strip;
            var txt = String(group.textContent || "")
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 120);
            if (txt) stripTexts.push(txt);
            // TrackEvidence for cross-domain exclusion: record initial x0 for marquee
            try {
              const rect = strip.getBoundingClientRect();
              stripRects.push({ x0: Math.round(rect.x), countdown: false });
              telemetry.trackEvidence.push({ countdown: false, x0: Math.round(rect.x), x1: 0 });
            } catch (e) {
              stripRects.push({ x0: 0, countdown: false });
              telemetry.trackEvidence.push({ countdown: false, x0: 0, x1: 0 });
            }
          });
          telemetry.marqueeStrips = stripTexts.slice(0, 8);
          telemetry.marqueePresent = stripTexts.length > 0;
        });
        // Role-Box geometry (2026-12-01): the six-role
        // rendered geometry of every clone section, measured
        // with the IDENTICAL algorithm the Companion runs on
        // the source (measureRoleBoxes is injected as this
        // function's argument at serialization time — one
        // implementation, both sides). parity_rolebox diffs
        // the two sets in verification.ts.
        step("rolebox", function () {
          if (typeof measureRoleBoxesFn === "function") {
            telemetry.roleBoxes = measureRoleBoxesFn(doc);
          }
        });
        // Version locks + conservation span (Reset P1.4 tail /
        // Directive 4): the verified package's own BUILD_ID
        // stamp and the clone page's total main height ride the
        // telemetry — the report compares the stamp against the
        // verifying tab, and the server enforces the spanY
        // ratio when the report is saved.
        step("span", function () {
          const meta = doc.querySelector('meta[name="csp-build-id"]');
          telemetry.packageBuildId = meta
            ? String(meta.getAttribute("content") || "") || null
            : null;
          const main = doc.querySelector("main") || doc.body;
          telemetry.spanY = main
            ? Math.round(
                Math.max(main.scrollHeight || 0, main.offsetHeight || 0),
              ) || null
            : null;
        });
        // Layout section (đợt 2 vòng 3): geometry of the two
        // constructs whose production layout the sandbox never
        // reproduced (eBook flex + Before/After), measured HERE
        // in the verify tab so the numbers ride the telemetry
        // back — the user never pastes console probes again.
        // Plain page APIs only (serialized-code discipline).
        step("layout", function () {
          function R(el: any): any {
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return {
              x: Math.round(r.x),
              y: Math.round(r.y),
              w: Math.round(r.width),
              h: Math.round(r.height),
            };
          }
          const page = doc.querySelector(".csp-page");
          const eb = doc.querySelector(".cspebook");
          // Handoff 4B D3(g): a Tier B–preserved ebook section
          // carries no .cspebook markup — the probe reconciles
          // to the preserved shape (module wrapper + its first
          // image as the cover) so standaloneLayout.ebook stops
          // reading null on preserved drafts (draft 141).
          const ebPreserved = !eb
            ? doc.querySelector('[data-csp-module="ebook"]')
            : null;
          const ebCoverImg = eb
            ? eb.querySelector(".cspebook-cover img")
            : ebPreserved
              ? ebPreserved.querySelector("img")
              : null;
          const baBox = doc.querySelector("[data-ba-slider]");
          telemetry.layout = {
            dpr: w.devicePixelRatio || 1,
            innerWidth: w.innerWidth || 0,
            pageW: page
              ? Math.round(page.getBoundingClientRect().width)
              : null,
            ebook: eb
              ? {
                  display: w.getComputedStyle(eb).display,
                  block: R(eb),
                  cover: R(eb.querySelector(".cspebook-cover")),
                  coverImg: R(eb.querySelector(".cspebook-cover img")),
                  head: R(eb.querySelector("h2, h3")),
                }
              : ebPreserved
                ? {
                    display: w.getComputedStyle(ebPreserved).display,
                    block: R(ebPreserved),
                    cover: R(ebCoverImg),
                    coverImg: R(ebCoverImg),
                    head: R(ebPreserved.querySelector("h2, h3")),
                    preserved: true,
                  }
                : null,
            ba: baBox
              ? {
                  wrap: R(doc.querySelector(".cspba-wrap")),
                  // D3(f): the section CONTAINER width alongside
                  // the wrap — since the measured-split renderer
                  // (3B) the wrap legitimately sits in the media
                  // column; the container is the width that must
                  // stay at page width.
                  container: R(
                    doc.querySelector('[data-csp-module="difference"]'),
                  ),
                  box: R(baBox),
                  labels: R(doc.querySelector("[data-ba-labels]")),
                }
              : null,
          };
          // Paint section (Defect B paint-level round,
          // 2026-11-30): report 112 showed DOM rects perfect
          // on the user's tab while a screenshot of the SAME
          // tab read as shrunk — rects alone cannot settle
          // paint. For the eBook cover and both BA layers,
          // sample the DECODED image through a 2d canvas: a
          // genuinely painted image yields non-uniform
          // pixels. Bridge-served files are same-origin (not
          // tainted); a tainted canvas is recorded as such,
          // never guessed. Plain page APIs only.
          try {
            function paintOf(img: any): any {
              if (!img) return null;
              const out: any = {
                complete: !!img.complete,
                naturalWidth: img.naturalWidth || 0,
                naturalHeight: img.naturalHeight || 0,
                painted: null,
              };
              // Painted-content coverage: the content rect is
              // a deterministic function of the computed
              // object-fit, the intrinsic size and the box —
              // recorded so a report proves the media fills
              // its locked frame (cover/fill = 1) instead of
              // only proving the box is the right size. The
              // artwork's own margins inside the file are NOT
              // part of this measure.
              try {
                const br = img.getBoundingClientRect();
                const iw = img.naturalWidth || 0;
                const ih = img.naturalHeight || 0;
                out.fit = w.getComputedStyle(img).objectFit || null;
                out.box = {
                  w: Math.round(br.width),
                  h: Math.round(br.height),
                };
                out.contentFrac = null;
                if (iw > 0 && ih > 0 && br.width > 0 && br.height > 0) {
                  let cw = br.width;
                  let ch = br.height;
                  if (out.fit === "contain") {
                    const s = Math.min(br.width / iw, br.height / ih);
                    cw = iw * s;
                    ch = ih * s;
                  } else if (out.fit === "none") {
                    cw = iw;
                    ch = ih;
                  } else if (out.fit === "scale-down") {
                    const s = Math.min(1, br.width / iw, br.height / ih);
                    cw = iw * s;
                    ch = ih * s;
                  }
                  const vis =
                    Math.min(cw, br.width) * Math.min(ch, br.height);
                  out.contentFrac =
                    Math.round((vis / (br.width * br.height)) * 1000) /
                    1000;
                }
              } catch (e) {
                /* coverage is best-effort evidence */
              }
              try {
                if (img.complete && img.naturalWidth > 0) {
                  const c = doc.createElement("canvas");
                  c.width = 24;
                  c.height = 24;
                  const ctx = c.getContext("2d");
                  if (ctx) {
                    ctx.drawImage(img, 0, 0, 24, 24);
                    const d = ctx.getImageData(0, 0, 24, 24).data;
                    let mn = 255;
                    let mx = 0;
                    for (let i = 0; i < d.length; i += 4) {
                      const lum = (d[i] + d[i + 1] + d[i + 2]) / 3;
                      if (lum < mn) mn = lum;
                      if (lum > mx) mx = lum;
                    }
                    out.painted = mx - mn > 12;
                  }
                } else {
                  out.painted = false;
                }
              } catch (e) {
                out.tainted = true;
              }
              return out;
            }
            const baImgs = baBox ? baBox.querySelectorAll("img") : [];
            telemetry.paint = {
              ebookCover: paintOf(ebCoverImg),
              baAfter: paintOf(baImgs[0] || null),
              baBefore: paintOf(baImgs[1] || null),
              baPos: baBox
                ? w
                    .getComputedStyle(baBox)
                    .getPropertyValue("--pos")
                    .trim()
                : null,
              divider: R(doc.querySelector("[data-ba-divider]")),
            };
          } catch (e) {
            /* paint telemetry is best-effort evidence */
          }
        });
        return sleep(1300);
      })
      .then(function () {
        // videos t1
        // Build 52 (A5d — C10b resolved by telemetry): a
        // below-fold autoplay video may legitimately not
        // have started yet — Chromium gates offscreen
        // autoplay and the source's own lazy loader also
        // plays on visibility (CloudSole's b-lazy video:
        // readyState 4, paused at t=0 offscreen, advancing
        // once scrolled into view — reproduced locally).
        // Before judging, give every non-advancing autoplay
        // video its visibility chance: scroll it into view,
        // wait, then sample. The per-video record carries
        // the detail (advancedInView, paused, readyState)
        // so a still-stuck video is decidable from the
        // report instead of a bare count.
        // NOT a return: this block's remaining steps
        // (countdown t1, gallery) must still run — a return
        // here makes them unreachable and the transpiler
        // drops them from the serialized probe entirely
        // (Build 52 A5d regression, caught by the probe
        // injection test). The step's promise is chained
        // into the gallery step below instead.
        const videosT1 = step("videos", function () {
          const sample = function () {
            telemetry.videos = telemetry.videos.map(function (rec: any) {
              let v = markedVideos[rec.index] || null;
              if (!v || !v.isConnected) {
                v = doc.querySelectorAll("video")[rec.index] || null;
              }
              if (!v) return rec;
              const t1 = Number((v.currentTime || 0).toFixed(2));
              const advanced = t1 > rec.t0;
              const wrapped = !v.paused && rec.t0 > 0.5 && t1 < rec.t0;
              return {
                ...rec,
                t1: t1,
                paused: !!v.paused,
                readyState: v.readyState || 0,
                isPlaying: !v.paused && (v.readyState || 0) >= 2 && (advanced || wrapped),
              };
            });
          };
          sample();
          const stuck = telemetry.videos.filter(
            (rec: any) => rec.autoplay && !rec.isPlaying,
          );
          if (stuck.length === 0) return null;
          const first = markedVideos[stuck[0].index];
          if (first && first.isConnected) {
            try { first.scrollIntoView({ block: "center" }); } catch { /* best effort */ }
          }
          return sleep(900).then(function () {
            const before = new Map(
              telemetry.videos.map((rec: any) => [rec.index, rec.t1]),
            );
            sample();
            telemetry.videos = telemetry.videos.map(function (rec: any) {
              if (!rec.autoplay || rec.isPlaying) return rec;
              const advancedInView = (rec.t1 ?? 0) > (before.get(rec.index) ?? 0);
              return {
                ...rec,
                advancedInView,
                isPlaying: rec.isPlaying || advancedInView,
              };
            });
            return null;
          });
        });
        // countdown t1
        step("countdown", function () {
          let cd = markedCountdown;
          if (!cd || !cd.isConnected) cd = findCountdown();
          if (cd) {
            telemetry.countdown.textAt1200 = visibleText(cd);
            telemetry.countdown.ticking =
              telemetry.countdown.textAt0 !== null &&
              telemetry.countdown.textAt1200 !== null &&
              telemetry.countdown.textAt0 !== telemetry.countdown.textAt1200;
            // TrackEvidence: record final x position (x1) for countdown
            try {
              const rect = cd.getBoundingClientRect();
              const idx = telemetry.trackEvidence.findIndex((e: any) => e.countdown && e.x1 === 0);
              if (idx >= 0) telemetry.trackEvidence[idx].x1 = Math.round(rect.x);
            } catch (e) {}
          }
        });
        // marquee-t1: record final x position (x1) for marquee strips
        step("marquee-t1", function () {
          var stripEls = doc.querySelectorAll(
            "[data-marquee-strip], [data-marquee-track], .csp-marquee-track, [data-marquee], [class*='marquee' i]",
          );
          var seenStrips: any = {};
          var idx = 0;
          stripEls.forEach(function (el: any) {
            var strip = el.closest
              ? el.closest("[data-marquee-strip]") || el
              : el;
            if (seenStrips[strip.className + "|" + (strip.textContent || "").slice(0, 40)]) return;
            seenStrips[strip.className + "|" + (strip.textContent || "").slice(0, 40)] = true;
            // Update x1 for this marquee track
            try {
              const rect = strip.getBoundingClientRect();
              // Simple approach: update the next unmatched marquee evidence
              const nextIdx = telemetry.trackEvidence.findIndex(
                (e: any) => !e.countdown && e.x1 === 0
              );
              if (nextIdx >= 0) telemetry.trackEvidence[nextIdx].x1 = Math.round(rect.x);
            } catch (e) {}
            idx++;
          });
        });
        // Gallery interaction. The clone's gallery marks the
        // active pagination control with the "on" CLASS (CSS
        // paints it) and moves a sliding TRACK by transform —
        // the previous probe read the controls' inline
        // style.background (always empty) and the first slide
        // <img>'s src (never changes in a track slider), so it
        // could never see a working gallery change. Measure what
        // the gallery itself changes: the active control and the
        // track transform. Pagination may be dots or thumbnails.
        return Promise.resolve(videosT1).then(function () {
          // Build 60 (B60-2): OBSERVED playback-mode step
          // (Gemini Build 60 ruling, Option A). For each of
          // the first videos: an ambient-stamped (or
          // autoplay) video must be OBSERVED playing in
          // view under its IDL contract; a click-to-play
          // video must rest paused at 0 with a visible
          // trigger and START when activated. Attributes
          // alone never decide — a sabotage that pauses
          // the element (attributes intact) must fail.
          return step("videos-mode", function () {
            const modeRecs = telemetry.videos.slice(0, 6);
            const advanceOf = function (el: any, ms: number) {
              const tA = el.currentTime || 0;
              return sleep(ms).then(function () {
                const tB = el.currentTime || 0;
                return {
                  adv: tB - tA,
                  wrapped: !el.paused && tA > 0.5 && tB < tA,
                };
              });
            };
            const runOne = function (idx: number): any {
              if (idx >= modeRecs.length) return null;
              const rec = modeRecs[idx];
              let v = markedVideos[rec.index] || null;
              if (!v || !v.isConnected) {
                v = doc.querySelectorAll("video")[rec.index] || null;
              }
              if (!v) return runOne(idx + 1);
              const stamped = v.getAttribute
                ? v.getAttribute("data-csp-playback")
                : null;
              const isAmbient =
                stamped === "ambient_autoplay" || v.hasAttribute("autoplay");
              rec.loop = !!v.loop;
              rec.controls = !!v.controls;
              rec.videoWidth = v.videoWidth || 0;
              if (isAmbient) {
                try { v.scrollIntoView({ block: "center" }); } catch (e) {}
                const idlOk =
                  !!v.muted && !!v.loop && !v.controls && !!v.playsInline;
                const judge = function () {
                  return (
                    idlOk &&
                    (v.readyState || 0) >= 2 &&
                    (v.videoWidth || 0) > 0 &&
                    !v.paused
                  );
                };
                // The ruling's window: the observed condition
                // must hold WITHIN 1500ms of viewport entry.
                // Sampling retries inside that window (a cold
                // decoder under load is not a playback defect;
                // the thresholds themselves never move).
                return sleep(300).then(function () {
                  const attempt = function (n: number): any {
                    return advanceOf(v, 300).then(function (r: any) {
                      const ok = judge() && (r.adv >= 0.05 || r.wrapped);
                      if (ok) {
                        rec.observedAmbient = true;
                        return runOne(idx + 1);
                      }
                      if (n < 2) {
                        return sleep(150).then(function () {
                          return attempt(n + 1);
                        });
                      }
                      if (idlOk && doc.visibilityState === "hidden") {
                        // ONE muted play() handshake is allowed
                        // to prove decoding when the tab is
                        // hidden (autoplay may be policy-held).
                        try {
                          v.muted = true;
                          const pr = v.play();
                          if (pr && pr.catch) pr.catch(function () {});
                        } catch (e) {}
                        return sleep(400).then(function () {
                          return advanceOf(v, 300).then(function (r2: any) {
                            rec.observedAmbient =
                              judge() && (r2.adv >= 0.05 || r2.wrapped);
                            return runOne(idx + 1);
                          });
                        });
                      }
                      rec.observedAmbient = false;
                      return runOne(idx + 1);
                    });
                  };
                  return attempt(0);
                });
              }
              // click-to-play: rest state + visible trigger
              // + a simulated activation that starts it.
              rec.observedAmbient = false;
              rec.restPaused = !!v.paused && (v.currentTime || 0) === 0;
              let trigger: any = null;
              if (!v.controls) {
                let host = v.parentElement;
                for (let up = 0; up < 3 && host && !trigger; up++) {
                  trigger = host.querySelector
                    ? host.querySelector(
                        // Build 75 (WS6): the custom-chrome
                        // contract's own toggles first
                        // (the UGC toggle carries
                        // data-ugc-play / data-ugc-toggle),
                        // then any button, then the
                        // recreated CSS play badge.
                        "[data-video-play], [data-ugc-play], [data-ugc-toggle], button, .csp-play",
                      )
                    : null;
                  host = host.parentElement;
                }
              }
              rec.triggerVisible =
                !!v.controls ||
                !!(
                  trigger &&
                  trigger.getClientRects &&
                  trigger.getClientRects().length > 0
                );
              const container = v.closest
                ? v.closest("[data-click-video]") || v.parentElement
                : v.parentElement;
              // Build 74 (WS1, ruling F10a): activate like a
              // user — scroll the trigger to the CENTRE of
              // the viewport first (an off-screen carousel
              // card's trigger cannot be hit), then click
              // the elementFromPoint HIT TARGET at its
              // centre, not the buried node: an overlay or
              // poster layer may be what a real click lands
              // on, and a programmatic .click() on the
              // covered node proved nothing (Stepprs
              // parity_videos failed 5 slots the eye saw
              // working).
              const activate = function () {
                if (trigger) {
                  try {
                    trigger.scrollIntoView({
                      block: "center",
                      inline: "center",
                    });
                  } catch (e) {}
                  return sleep(180).then(function () {
                    let target: any = trigger;
                    try {
                      const r = trigger.getBoundingClientRect();
                      const hit = doc.elementFromPoint(
                        r.left + r.width / 2,
                        r.top + r.height / 2,
                      );
                      if (hit) target = hit;
                    } catch (e) {}
                    try { target.click(); } catch (e) {}
                  });
                }
                // Build 75 (WS6): no trigger node found —
                // the custom chrome's toggle may be a
                // non-button overlay (a preserved section's
                // own play layer). Activate like a user:
                // scroll the VIDEO to centre and click the
                // hit target at the video's centre, so the
                // overlay receives the click its handler is
                // bound to. A bare v.play() would bypass
                // the chrome wiring and prove nothing.
                try {
                  v.scrollIntoView({
                    block: "center",
                    inline: "center",
                  });
                } catch (e) {}
                return sleep(180).then(function () {
                  try {
                    const r = v.getBoundingClientRect();
                    const hit = doc.elementFromPoint(
                      r.left + r.width / 2,
                      r.top + r.height / 2,
                    );
                    if (hit && hit !== v) {
                      hit.click();
                      return;
                    }
                  } catch (e) {}
                  try {
                    const pr2 = v.play();
                    if (pr2 && pr2.catch) pr2.catch(function () {});
                  } catch (e) {}
                });
              };
              return activate().then(function () {
                return sleep(700);
              }).then(function () {
                let nv = v;
                if (!nv.isConnected && container && container.querySelector) {
                  nv = container.querySelector("video") || nv;
                }
                rec.clickStarted =
                  !!nv &&
                  !nv.paused &&
                  ((nv.readyState || 0) >= 2 || (nv.currentTime || 0) > 0);
                return runOne(idx + 1);
              });
            };
            return runOne(0);
          });
        }).then(function () {
          return step("gallery", function () {
          const allDots = Array.prototype.slice.call(
            doc.querySelectorAll("[data-gallery-dot]"),
          );
          // Build 61 (WS2/Q3, Gemini ruling): the dot count
          // is EFFECTIVE-PAINT at the measured viewport +
          // leaf-control dedup + thumbnail exclusion. The
          // renderer ships a desktop/mobile chrome pair; the
          // unpainted twin (0x0 at this width) is not a
          // pagination the customer can see or click, and a
          // control wrapping an image or another control is
          // a thumbnail/parent, not a dot. Raw node counting
          // read 14/16 for a painted 7/8 (reports 196/197).
          const paintedDots = allDots.filter(function (d: any) {
            for (let i = 0; i < allDots.length; i++) {
              if (allDots[i] !== d && d.contains && d.contains(allDots[i])) return false;
            }
            if (d.querySelector && d.querySelector("img, picture, video")) return false;
            const r = d.getBoundingClientRect();
            if (r.width < 4 || r.height < 4) return false;
            if (Math.max(r.width, r.height) > 28) return false;
            let n = d;
            while (n && n !== doc.body) {
              const cs = w.getComputedStyle ? w.getComputedStyle(n) : null;
              if (cs && (cs.display === "none" || cs.visibility === "hidden")) return false;
              n = n.parentElement;
            }
            return true;
          });
          const dots = paintedDots;
          const thumbs = Array.prototype.slice.call(
            doc.querySelectorAll("[data-gallery-thumb]"),
          );
          const controls = dots.length > 0 ? dots : thumbs;
          telemetry.gallery.dotCount = dots.length;
          if (controls.length === 0) return null;
          telemetry.gallery.present = true;
          telemetry.gallery.slideCount = controls.length;
          let root = controls[0];
          for (let up = 0; up < 6 && root; up++) {
            root = root.parentElement;
            if (
              root &&
              root.querySelector &&
              (root.querySelector("[data-gallery-track]") ||
                root.querySelector("img"))
            ) {
              break;
            }
          }
          const track =
            root && root.querySelector
              ? root.querySelector("[data-gallery-track]")
              : null;
          const mainImg =
            root && root.querySelector ? root.querySelector("img") : null;
          const activeIdx = function (): number {
            for (let i = 0; i < controls.length; i++) {
              if (controls[i].classList && controls[i].classList.contains("on")) {
                return i;
              }
              if (controls[i].getAttribute("aria-current") === "true") {
                return i;
              }
            }
            return -1;
          };
          const transformOf = function (): string {
            return track ? String(track.style.transform || "") : "";
          };
          telemetry.gallery.activeBefore = activeIdx();
          telemetry.gallery.mediaBefore = mainImg
            ? String(mainImg.currentSrc || mainImg.getAttribute("src") || "")
            : "";
          // Build 61 (WS2/Q3): the clone-side click
          // invariant is OCCUPANCY — the media occupying the
          // gallery viewport CENTER — not img[src] (a track
          // slider never changes the first img's src) and
          // never a source-side click comparison (the source
          // click is a static-capture artifact, reports
          // 183-186 / 196-197).
          const centerMediaKey = function (): string {
            if (!root || !root.getBoundingClientRect) return "";
            const rr = root.getBoundingClientRect();
            const cx = rr.left + rr.width / 2;
            const cy = rr.top + rr.height / 2;
            const media = Array.prototype.slice.call(
              root.querySelectorAll("img, video"),
            );
            for (let i = 0; i < media.length; i++) {
              const mr = media[i].getBoundingClientRect();
              if (cx >= mr.left && cx <= mr.right && cy >= mr.top && cy <= mr.bottom) {
                const src = String(media[i].currentSrc || media[i].getAttribute("src") || "");
                return src.split("/").pop() || src;
              }
            }
            return "";
          };
          telemetry.gallery.centerMediaBefore = centerMediaKey();
          const transformBefore = transformOf();
          const before = telemetry.gallery.activeBefore;
          const target =
            controls[(before >= 0 ? before + 1 : 1) % controls.length] ||
            controls[0];
          if (target && controls.length > 1) target.click();
          return sleep(450).then(function () {
            telemetry.gallery.activeAfter = activeIdx();
            telemetry.gallery.mediaAfter = mainImg
              ? String(mainImg.currentSrc || mainImg.getAttribute("src") || "")
              : "";
            telemetry.gallery.clickChangesMedia =
              telemetry.gallery.mediaAfter !== telemetry.gallery.mediaBefore ||
              telemetry.gallery.activeAfter !== telemetry.gallery.activeBefore ||
              transformOf() !== transformBefore;
            telemetry.gallery.centerMediaAfter = centerMediaKey();
            telemetry.gallery.dotClickChangesCenter =
              telemetry.gallery.centerMediaAfter !== "" &&
              telemetry.gallery.centerMediaBefore !== "" &&
              telemetry.gallery.centerMediaAfter !== telemetry.gallery.centerMediaBefore &&
              telemetry.gallery.activeAfter !== telemetry.gallery.activeBefore;
          });
          });
        });
      })
      .then(function () {
        // accordion interaction (native <details> in the clone)
        return step("accordion", function () {
          const items = Array.prototype.slice.call(
            doc.querySelectorAll("details"),
          );
          telemetry.accordion.itemCount = items.length;
          if (items.length > 0) {
            const first = items[0];
            const summary = first.querySelector("summary");
            if (summary) {
              telemetry.accordion.present = true;
              telemetry.accordion.openBefore = !!first.open;
              summary.click();
              return sleep(250).then(function () {
                telemetry.accordion.openAfter = !!first.open;
                telemetry.accordion.clickChangesState =
                  telemetry.accordion.openAfter !== telemetry.accordion.openBefore;
                // restore the reader's page to its initial state
                if (telemetry.accordion.clickChangesState) summary.click();
              });
            }
          }
          return null;
        });
      })
      .then(function () {
        // Handoff 3A: the SHARED parity scan (identical
        // semantics to the Companion's source-side mirror,
        // PROBE_CONTRACT_VERSION): scoped, deduped counts.
        // Runs after the gallery/accordion steps so its
        // same-definition numbers supersede the legacy
        // page-wide ones in the telemetry.
        return step("parityscan", function () {
          if (typeof parityProbeScanFn !== "function") return null;
          const scan = parityProbeScanFn(doc, w, "clone");
          telemetry.videosScoped = scan.videos;
          telemetry.accordion.regions = scan.accordions.regions;
          if (scan.buyBoxFound) {
            telemetry.gallery.slideCount = scan.gallery.count;
            telemetry.gallery.countVia = scan.gallery.via;
          }
          return null;
        });
      })
      .then(function () {
        // Stage 3B visual semantics (Handoff 4B WS3,
        // PROBE_CONTRACT_VERSION "2.0"): the semantic scan —
        // section order, per-region content identity, card
        // topology, buy-box visible-media identity — measured
        // with the identical function the Companion mirrors.
        return step("semanticscan", function () {
          if (typeof paritySemanticScanFn === "function") {
            const sem = paritySemanticScanFn(doc, w, "clone");
            (telemetry as any).semantics = sem;
          }
          // P0 measurements (Handoff 4B WS4): horizontal
          // overflow blowout (document scrollWidth beyond the
          // viewport, with the widest offender named) and raw
          // template-token leaks in the rendered DOM (unexpanded
          // [[csp-…]] tokens / leftover block placeholders).
          try {
            const de = doc.documentElement;
            let widest = "";
            let worst = 0;
            const limit = de.clientWidth + 8;
            const all = doc.body ? doc.body.querySelectorAll("*") : [];
            for (let i = 0; i < all.length; i++) {
              const r = all[i].getBoundingClientRect();
              if (r.width > 0 && r.right > worst) {
                worst = r.right;
                if (r.right > limit) {
                  // Build 48 (B8): the offender is NAMED
                  // properly — tag + class + text + rect.
                  // Reports 137-140 could only say "SPAN."
                  // (no class, no text, no numbers), which
                  // made the element unfindable for three
                  // rounds.
                  const cls =
                    typeof all[i].className === "string"
                      ? all[i].className.trim().split(/\s+/).slice(0, 2).join(".")
                      : "";
                  const txt = String(all[i].textContent || "")
                    .replace(/\s+/g, " ")
                    .trim()
                    .slice(0, 40);
                  widest =
                    String(all[i].tagName || "") +
                    (cls ? "." + cls : "") +
                    (txt ? ` "${txt}"` : "") +
                    ` right=${Math.round(r.right)} w=${Math.round(r.width)}`;
                }
              }
            }
            (telemetry as any).overflowX = {
              px: Math.max(0, de.scrollWidth - de.clientWidth),
              widest,
            };
          } catch (e) {
            (telemetry as any).overflowX = null;
          }
          try {
            // RAW_TEMPLATE_LEAK per AGENTS.md §12: the rendered
            // output must contain none of [[csp-, {{, {%, the
            // literal words undefined / NaN / [object Object].
            // Counted in VISIBLE TEXT (script/style text is
            // code, not rendered output) plus markup-level
            // leaks ([[csp- tokens, leftover data-csp-blocks
            // placeholders) in the HTML itself.
            // Build 49 (B49-3): the count is SPLIT by kind.
            // VISIBLE text leaks (this `leaks` counter) fail
            // hard as RAW_TEMPLATE_LEAK; markup/attribute
            // traces go to `markupLeaks`, reported separately
            // at lower severity. The old blanket count over
            // body.innerHTML is GONE: it counted the probe's
            // OWN serialized source (injected into this very
            // page), whose code contains the literal string
            // "data-csp-blocks" three times — exactly the
            // phantom "3" on reports 141–144, identical on
            // every page. DOM queries never see script text.
            let leaks = 0;
            let markupLeaks = 0;
            // Build 48 (B6): a leak COUNT is not evidence —
            // three reports in a row said "1" and nothing
            // else, so the token was never identified. The
            // first few leaks are recorded with the token,
            // the module they sit in, and a text snippet.
            const leakDetails: { token: string; module: string; snippet: string; kind?: string }[] = [];
            const noteLeak = function (token: string, node: any, kind?: string) {
              if (leakDetails.length >= 8) return;
              let module = "";
              try {
                const host =
                  node && node.closest
                    ? node
                    : node && node.parentElement;
                const m = host && host.closest ? host.closest("[data-csp-module]") : null;
                if (m) module = String(m.getAttribute("data-csp-module") || "");
              } catch (e3) {}
              let snippet = "";
              try {
                const holder =
                  node && node.parentElement ? node.parentElement : node;
                snippet = String((holder && holder.textContent) || "")
                  .replace(/\s+/g, " ")
                  .trim()
                  .slice(0, 60);
              } catch (e4) {}
              leakDetails.push({ token, module, snippet, kind: kind || "visible" });
            };
            try {
              const marked = doc.querySelectorAll("[data-csp-blocks]");
              markupLeaks += marked.length;
              for (let mi = 0; mi < marked.length; mi++)
                noteLeak("data-csp-blocks", marked[mi], "markup");
            } catch (e5) {}
            let tofu = 0;
            if (doc.body) {
              const walker = doc.createTreeWalker(
                doc.body,
                w.NodeFilter.SHOW_TEXT,
              );
              let node: any;
              while ((node = walker.nextNode())) {
                const parent = node.parentElement;
                if (!parent) continue;
                const ptag = String(parent.tagName || "");
                if (ptag === "SCRIPT" || ptag === "STYLE") continue;
                const text = String(node.nodeValue || "");
                if (!text) continue;
                const braceHits = text.match(/\{\{|\{%/g) || [];
                leaks += braceHits.length;
                if (braceHits.length > 0)
                  noteLeak(text.indexOf("{{") >= 0 ? "{{" : "{%", node, "visible");
                const phHits = text.match(/\[\[csp-/g) || [];
                leaks += phHits.length;
                if (phHits.length > 0) noteLeak("[[csp-", node, "visible");
                if (
                  text === "undefined" ||
                  text === "NaN" ||
                  text === "[object Object]"
                ) {
                  leaks += 1;
                  noteLeak(text, node, "visible");
                }
                // Build 49 (B49-4): the visible-text leak
                // classes the token sweep used to miss —
                // unexpanded app bracket tokens ("[quantity]
                // Pair"), captured LOADING placeholders, and
                // data-island JSON painted as text. All are
                // VISIBLE leaks (fail hard, same counter).
                const appToken = text.match(/\[(quantity|price|discount|variant|sku|count|index)\]/i) ||
                  text.match(/\[[a-z]+_[a-z0-9_]+\]/);
                if (appToken) {
                  leaks += 1;
                  noteLeak(appToken[0], node, "visible");
                }
                if (/^\s*loading[.…]+\s*$/i.test(text) || /\bLOADING\.\.\./.test(text)) {
                  leaks += 1;
                  noteLeak("LOADING...", node, "visible");
                }
                const trimmed = text.replace(/^\s+|\s+$/g, "");
                if (
                  trimmed.length > 120 &&
                  trimmed.charAt(0) === "{" &&
                  trimmed.indexOf('":') > 0
                ) {
                  leaks += 1;
                  noteLeak("data-json-payload", node, "visible");
                }
                // Build 50 (S1+S7, Steppillow amendment):
                // two more visible-leak shapes. (a) Escaped
                // markup / JSON payloads painted as text —
                // a long text node carrying markup signatures
                // or a JSON+markup mix (the Judge.me grid
                // widget's data payload survived B49-4's
                // prune in a mangled-tag form). (b) Material
                // icon ligature words — an icon font's name
                // painted literally because the font is not
                // loaded; the render belt recreates known
                // names as SVG, so any survivor is a defect.
                if (trimmed.length > 200) {
                  const markupHits =
                    (trimmed.match(/<(div|span|p|img|a|section|ul|li)[\s>]/g) || []).length;
                  const jsonMix =
                    trimmed.indexOf('":"') > 0 && trimmed.indexOf("<") > 0;
                  if (markupHits >= 2 || jsonMix) {
                    leaks += 1;
                    noteLeak("escaped-markup-payload", node, "visible");
                  }
                }
                if (
                  /^[a-z][a-z0-9]*(_[a-z0-9]+)+$/.test(trimmed) &&
                  (String(parent.className || "").indexOf("material") >= 0 ||
                    /^(health_and_safety|clean_hands|straighten|steps|verified|local_shipping|payments|support_agent|shopping_cart|arrow_forward|arrow_back|expand_more|check_circle|cancel|star|favorite|thumb_up|lock|shield|timer|schedule)$/.test(trimmed))
                ) {
                  leaks += 1;
                  noteLeak("material-ligature:" + trimmed, node, "visible");
                }
                // Tofu: PUA glyphs whose font failed to load
                // (§12) — the glyph renders as a box. A PUA
                // glyph under a font that DID load is a working
                // icon font, not tofu.
                if (/[\uE000-\uF8FF]/.test(text)) {
                  try {
                    const fam = String(
                      w.getComputedStyle(parent).fontFamily || "",
                    )
                      .split(",")[0]!
                      .trim()
                      .replace(/^["']|["']$/g, "");
                    if (
                      fam &&
                      doc.fonts &&
                      !doc.fonts.check(`16px "${fam}"`)
                    ) {
                      tofu += (text.match(/[\uE000-\uF8FF]/g) || [])
                        .length;
                    }
                  } catch (e2) {
                    /* font unreadable — do not accuse */
                  }
                }
              }
            }
            // Build 48 (B6, addendum): the eye pass on bản
            // 146's verify page saw NO token on any visible
            // surface — the leak lives in a hidden element or
            // an ATTRIBUTE value, which the text walker never
            // sees. Scan attribute values too, and name the
            // attribute in the detail.
            try {
              const els = doc.body ? doc.body.querySelectorAll("*") : [];
              for (let ai = 0; ai < els.length; ai++) {
                const elx = els[ai] as any;
                if (!elx.attributes) continue;
                for (let aj = 0; aj < elx.attributes.length; aj++) {
                  const attr = elx.attributes[aj];
                  const av = String(attr.value || "");
                  const hit =
                    av.indexOf("{{") >= 0
                      ? "{{"
                      : av.indexOf("{%") >= 0
                        ? "{%"
                        : av.indexOf("[object Object]") >= 0
                          ? "[object Object]"
                          : "";
                  if (hit) {
                    markupLeaks += 1;
                    if (leakDetails.length < 8) {
                      let module = "";
                      try {
                        const m = elx.closest
                          ? elx.closest("[data-csp-module]")
                          : null;
                        if (m) module = String(m.getAttribute("data-csp-module") || "");
                      } catch (e7) {}
                      leakDetails.push({
                        token: `${hit} (attr ${attr.name})`,
                        module,
                        snippet: av.replace(/\s+/g, " ").slice(0, 60),
                        kind: "markup",
                      });
                    }
                  }
                }
              }
            } catch (e6) {}
            (telemetry as any).rawTokenLeaks = leaks;
            (telemetry as any).markupLeaks = markupLeaks;
            (telemetry as any).leakDetails = leakDetails;
            (telemetry as any).tofuGlyphs = tofu;
            // Build 49 (B49-5): PAINTED-SECTION gate. A
            // section can sit in the DOM fully laid out yet
            // paint nothing — Dawn-family scroll-trigger
            // wrappers hold opacity .01 until an
            // IntersectionObserver that never ships in the
            // clone fires (CloudSole Testimonials / Frequently
            // Bought With painted as tinted blanks). For each
            // stamped section unit (topmost element per
            // data-source-section-id, plus preserved-section
            // wrappers), the section PAINTS when at least one
            // content descendant (text >= 4 chars or a media
            // element) has real area and an EFFECTIVE opacity
            // (multiplied up the ancestor chain) above .05
            // with no display:none / visibility:hidden on
            // the chain.
            try {
              var paintOut: { id: string; painted: boolean }[] = [];
              var paintSeen: Record<string, boolean> = {};
              var paintRoots: any[] = [];
              var stamped = doc.querySelectorAll(
                "[data-source-section-id], [data-preserved-section]",
              );
              for (var psi = 0; psi < stamped.length; psi++) {
                var sel = stamped[psi] as any;
                // Build 75 (WS5, ruling J.5): overlay roots
                // are exempt from the rest-paint population
                // — a deliberate overlay (the sticky bar,
                // hidden until the buy box scrolls off) is
                // a behaviour contract, not a paint failure.
                // effective-paint.ts has carried this
                // exemption since Build 74; this probe-side
                // paint step never got it (FeetyFirst
                // sticky_bar failed section_paint on every
                // run while the geometry side exempted it).
                if (
                  sel.closest &&
                  sel.closest("[data-csp-overlay='true']")
                )
                  continue;
                var sid =
                  sel.getAttribute("data-preserved-section") ||
                  sel.getAttribute("data-source-section-id") ||
                  "";
                if (!sid) continue;
                var par = sel.parentElement;
                var nested = false;
                while (par) {
                  var pid =
                    par.getAttribute &&
                    (par.getAttribute("data-preserved-section") ||
                      par.getAttribute("data-source-section-id"));
                  if (pid && pid === sid) {
                    nested = true;
                    break;
                  }
                  par = par.parentElement;
                }
                if (nested) continue;
                if (paintSeen[sid]) continue;
                paintSeen[sid] = true;
                paintRoots.push({ id: sid, el: sel });
              }
              var effPaint = function (el: any, rootEl: any): boolean {
                var op = 1;
                var cur = el;
                while (cur && cur !== rootEl.parentElement) {
                  var cs = w.getComputedStyle(cur);
                  if (cs.display === "none" || cs.visibility === "hidden")
                    return false;
                  op *= parseFloat(cs.opacity || "1");
                  if (op <= 0.05) return false;
                  cur = cur.parentElement;
                }
                return op > 0.05;
              };
              for (var pri = 0; pri < paintRoots.length && pri < 40; pri++) {
                var unit = paintRoots[pri];
                var painted = false;
                var cand = unit.el.querySelectorAll("*");
                for (var pci = 0; pci < cand.length && !painted; pci++) {
                  var cel = cand[pci] as any;
                  var cr = cel.getBoundingClientRect();
                  if (cr.width < 8 || cr.height < 8) continue;
                  var isMedia =
                    cel.tagName === "IMG" ||
                    cel.tagName === "VIDEO" ||
                    cel.tagName === "PICTURE" ||
                    // Build 76 (WS-C): inline SVG is a
                    // paintable carrier (wave dividers);
                    // its DOM tagName is lowercase "svg".
                    cel.tagName === "svg";
                  var hasText =
                    String(cel.textContent || "").replace(/\s+/g, " ").trim()
                      .length >= 4;
                  if (!isMedia && !hasText) continue;
                  // Only LEAF-ish carriers count: a wrapper
                  // whose text is just its children's would
                  // double-count; require no element child
                  // with the same text mass.
                  if (!isMedia && cel.children && cel.children.length > 0) {
                    var childText = 0;
                    for (var cci = 0; cci < cel.children.length; cci++) {
                      childText += String(
                        cel.children[cci].textContent || "",
                      ).length;
                    }
                    if (childText >= String(cel.textContent || "").length - 2)
                      continue;
                  }
                  if (effPaint(cel, unit.el)) painted = true;
                }
                paintOut.push({ id: unit.id, painted });
              }
              (telemetry as any).sectionPaint = paintOut;
            } catch (e8) {
              (telemetry as any).sectionPaint = null;
            }
          } catch (e) {
            (telemetry as any).rawTokenLeaks = null;
            (telemetry as any).markupLeaks = null;
            (telemetry as any).tofuGlyphs = null;
          }
          return null;
        });
      })
      .then(function () {
        // Build 50 (B50-B2): bundle coherence — ONE selected
        // tier must agree across every surface: the pressed
        // tier button, the widget root's data-selected stamp,
        // the total price, the sticky bar's price + compare,
        // and the painted size (the tier's own nested-variant
        // size). Draft 155 shipped pressed 3 / selected 2 /
        // sticky-compare 1 / size 4XL-vs-XS.
        return step("bundlecoherence", function () {
          try {
            const root = doc.querySelector("[data-csp-bundle]");
            const tiers = Array.prototype.slice.call(
              doc.querySelectorAll("[data-bundle-tier]"),
            );
            if (!root || tiers.length === 0) {
              (telemetry as any).bundleCoherence = { present: false, coherent: false, detail: "" };
              return null;
            }
            const norm = (t: string): string => (t || "").replace(/\s+/g, " ").trim();
            const pressedIdx = tiers.findIndex(
              (b: any) => b.getAttribute("aria-pressed") === "true" || b.classList.contains("is-selected"),
            );
            const pressedCount = tiers.filter(
              (b: any) => b.getAttribute("aria-pressed") === "true",
            ).length;
            const rootSel = Number(root.getAttribute("data-csp-selected-tier"));
            const problems: string[] = [];
            if (pressedCount !== 1) problems.push("pressed_count_" + pressedCount);
            if (pressedIdx < 0 || pressedIdx !== rootSel) {
              problems.push("pressed_" + pressedIdx + "_vs_root_" + rootSel);
            }
            const tier = pressedIdx >= 0 ? tiers[pressedIdx] : null;
            const tierPrice = tier?.querySelector('[data-bundle-part="price"] strong')?.textContent ?? "";
            const tierCompare = tier?.querySelector('[data-bundle-part="price"] s')?.textContent ?? "";
            const totalPrice = doc.querySelector("[data-bundle-total-price]")?.textContent ?? "";
            if (tierPrice && totalPrice && norm(totalPrice) !== norm(tierPrice)) {
              problems.push("total_" + norm(totalPrice) + "_vs_tier_" + norm(tierPrice));
            }
            const stickyPrice = doc.querySelector("[data-sticky-price]")?.textContent ?? "";
            if (tierPrice && stickyPrice && norm(stickyPrice) !== norm(tierPrice)) {
              problems.push("sticky_price_" + norm(stickyPrice) + "_vs_tier_" + norm(tierPrice));
            }
            const stickyCompare = doc.querySelector("[data-sticky-compare]")?.textContent ?? "";
            if (tierCompare && stickyCompare && norm(stickyCompare) !== norm(tierCompare)) {
              problems.push("sticky_compare_" + norm(stickyCompare) + "_vs_tier_" + norm(tierCompare));
            }
            const tierText = tier ? norm(tier.textContent || "") : "";
            const sizeMatch = /Size:\s*([A-Za-z0-9]+)/i.exec(tierText);
            if (sizeMatch) {
              const painted = doc.querySelector("[data-csp-size-selected]");
              const paintedText = painted ? norm(painted.textContent || "") : "";
              if (paintedText !== sizeMatch[1]) {
                problems.push("size_painted_" + (paintedText || "none") + "_vs_tier_" + sizeMatch[1]);
              }
            }
            const bcObj: any = {
              present: true,
              coherent: problems.length === 0,
              detail: problems.join("; ").slice(0, 200),
              // Build 51 (CAL-1): the visible amounts, for
              // the report's expected-quote comparison.
              tierPriceText: norm(tierPrice || ""),
              totalPriceText: norm(totalPrice || ""),
              stickyPriceText: norm(stickyPrice || ""),
              stickyCompareText: norm(stickyCompare || ""),
              // Build 52 (A1): the buy-box main price joins
              // the compared surfaces.
              mainPriceText: norm(doc.querySelector("[data-sync-price]")?.textContent ?? ""),
            };
            (telemetry as any).bundleCoherence = bcObj;
            // Build 52 (A1): the post-click assertion — the
            // Build 51 batch passed this check at rest while
            // the post-probe page diverged three ways, because
            // nothing asserted state AFTER a click that did
            // not travel the controlled path. Click a
            // NON-pressed tier card with a raw element click
            // (exactly what a user's tap dispatches), wait,
            // and re-read every surface into postClick; the
            // checker compares them against the CLICKED
            // tier's expected quote.
            if (tiers.length >= 2) {
              const targetIdx = tiers.findIndex(
                (_b: any, i: number) => i !== pressedIdx,
              );
              const target = targetIdx >= 0 ? tiers[targetIdx] : null;
              if (target) {
                return new Promise((resolve) => {
                  try {
                    target.click();
                  } catch {
                    resolve(null);
                    return;
                  }
                  setTimeout(() => {
                    try {
                      const pressed2 = tiers.findIndex(
                        (b: any) => b.getAttribute("aria-pressed") === "true" || b.classList.contains("is-selected"),
                      );
                      const tier2 = pressed2 >= 0 ? tiers[pressed2] : null;
                      bcObj.postClick = {
                        tierIndex: targetIdx,
                        pressedIndex: pressed2,
                        tierPriceText: norm(tier2?.querySelector('[data-bundle-part="price"] strong')?.textContent ?? ""),
                        totalPriceText: norm(doc.querySelector("[data-bundle-total-price]")?.textContent ?? ""),
                        stickyPriceText: norm(doc.querySelector("[data-sticky-price]")?.textContent ?? ""),
                        stickyCompareText: norm(doc.querySelector("[data-sticky-compare]")?.textContent ?? ""),
                        mainPriceText: norm(doc.querySelector("[data-sync-price]")?.textContent ?? ""),
                      };
                    } catch {
                      // postClick stays absent — the at-rest
                      // assertion still stands on its own.
                    }
                    resolve(null);
                  }, 450);
                });
              }
            }
          } catch (e) {
            (telemetry as any).bundleCoherence = null;
          }
          return null;
        });
      })
      .then(function () {
        // parity_bundle_total (Handoff 3A): when the bundle
        // renders a Total row, it must be visible and carry
        // the SELECTED tier's price.
        return step("bundletotal", function () {
          const totalEl = doc.querySelector(".csp-bundle-total");
          const tiers = Array.prototype.slice.call(
            doc.querySelectorAll("[data-bundle-tier]"),
          );
          if (!totalEl && tiers.length === 0) {
            telemetry.bundleTotal = {
              present: false,
              visible: false,
              text: "",
              totalPrice: "",
              tierPrice: "",
              matchesTier: false,
            };
            return null;
          }
          const priceOf = function (text: string): string {
            const m = /[$€£¥₫]\s?\d[\d.,]*|\d[\d.,]*\s?[$€£¥₫]/.exec(
              String(text || ""),
            );
            return m ? m[0].trim() : "";
          };
          const numOf = function (p: string): string {
            return String(p || "")
              .replace(/[^\d.,]/g, "")
              .replace(/,/g, "");
          };
          let selected: any = null;
          for (let i = 0; i < tiers.length; i++) {
            const t = tiers[i];
            const input = t.querySelector
              ? t.querySelector("input[type='radio'], input[type='checkbox']")
              : null;
            if (
              (input && input.checked) ||
              (t.classList && (t.classList.contains("on") || t.classList.contains("selected"))) ||
              t.getAttribute("aria-checked") === "true" ||
              // Handoff 3B, Việc 4d: the bundle renderer's own
              // selection markers are the WAI-ARIA toggle state
              // (aria-pressed="true") and its is-selected class —
              // the probe missed both and fell back to tier 0.
              t.getAttribute("aria-pressed") === "true" ||
              (t.classList && t.classList.contains("is-selected"))
            ) {
              selected = t;
              break;
            }
          }
          if (!selected && tiers.length > 0) selected = tiers[0];
          const rect = totalEl ? totalEl.getBoundingClientRect() : null;
          const totalPrice = totalEl ? priceOf(totalEl.textContent || "") : "";
          // The tier's PRICE lives in its price part — reading
          // the tier's whole text takes the first $ token,
          // which is the subtitle's savings figure ("Save $15")
          // on this renderer (report 131's "$15" misread).
          const tierPrice = (function () {
            if (!selected) return "";
            const part = selected.querySelector
              ? selected.querySelector("[data-bundle-part='price'] strong, [data-bundle-part='price']")
              : null;
            if (part) {
              const p = priceOf(part.textContent || "");
              if (p) return p;
            }
            const priceish = selected.querySelector
              ? selected.querySelector("[class*='price' i]")
              : null;
            if (priceish) {
              const p2 = priceOf(priceish.textContent || "");
              if (p2) return p2;
            }
            return priceOf(selected.textContent || "");
          })();
          telemetry.bundleTotal = {
            present: !!totalEl,
            visible: !!(rect && rect.width > 0 && rect.height > 0),
            text: String((totalEl && totalEl.textContent) || "")
              .trim()
              .replace(/\s+/g, " ")
              .slice(0, 80),
            totalPrice: totalPrice,
            tierPrice: tierPrice,
            matchesTier:
              !!totalPrice &&
              !!tierPrice &&
              numOf(totalPrice) === numOf(tierPrice),
          };
          return null;
        });
      })
      .then(function () {
        return step("sweep", function () {
          return sweepInteractions();
        });
      })
      .then(function () {
        // Build 63 (WS-E): restore the t0 disclosure rest
        // state — the probe must not leave the user-facing
        // verify/preview page mutated by its own sweep.
        return step("restore", function () {
          let restored = 0;
          for (const d of disclosureRest.details) {
            try {
              if (d.el.isConnected && !!d.el.open !== d.open) {
                d.el.open = d.open;
                restored++;
              }
            } catch (e) {}
          }
          for (const t of disclosureRest.triggers) {
            try {
              if (
                t.el.isConnected &&
                t.el.getAttribute("aria-expanded") !== t.expanded
              ) {
                t.el.click();
                restored++;
              }
            } catch (e) {}
          }
          telemetry.accordion.restoredAfterSweep = restored;
        });
      })
      .then(function () {
        // Build 74 (WS2, ruling F1): the sweep's finally —
        // project the recorded t0 rest state back onto every
        // control channel so the page the eye pass reads is
        // the cold-load page, not sweep residue (the
        // stamp-73 last-item cluster confound).
        return step("rest_reset", function () {
          try {
            const fn = (w as any).__cspResetRestState;
            if (typeof fn === "function") fn();
          } catch (e) {}
          return null;
        });
      })
      .then(function () {
        // Build 65 (WS3): desktop page-wide Y-axis
        // painted-leaf projection — largest internal gap
        // of the merged leaf interval union (intra-section
        // voids included; the inter-band check only sees
        // section-root spacing).
        try {
          const ivals: any[] = [];
          const syD = w.scrollY || 0;
          doc.querySelectorAll("*").forEach(function (el: any) {
            if (ivals.length >= 6000) return;
            if (el.children && el.children.length > 0) return;
            const r = el.getBoundingClientRect();
            if (r.height <= 0 || r.width <= 0) return;
            let cs: any = null;
            try {
              cs = w.getComputedStyle(el);
            } catch (e) {
              return;
            }
            if (!cs || cs.visibility === "hidden" || cs.display === "none")
              return;
            ivals.push([r.top + syD, r.bottom + syD]);
          });
          ivals.sort(function (a: any, b: any) {
            return a[0] - b[0];
          });
          let maxGap = 0;
          let curEnd = ivals.length > 0 ? ivals[0][1] : 0;
          for (let i = 1; i < ivals.length; i++) {
            if (ivals[i][0] > curEnd) {
              if (ivals[i][0] - curEnd > maxGap) maxGap = ivals[i][0] - curEnd;
              curEnd = ivals[i][1];
            } else if (ivals[i][1] > curEnd) {
              curEnd = ivals[i][1];
            }
          }
          (telemetry as any).deadSpace = {
            desktopMaxGapPx: Math.round(maxGap),
          };
        } catch (e) {}
        // Build 65 (WS5): section-root identity population —
        // every modeled/preserved construct root, and how
        // many carry data-source-section-id.
        try {
          const roots = doc.querySelectorAll(
            "[data-csp-module], [data-preserved-section], [data-generic-block]",
          );
          let withId = 0;
          roots.forEach(function (el: any) {
            if (el.getAttribute("data-source-section-id")) withId++;
          });
          (telemetry as any).sectionRoots = {
            total: roots.length,
            withSourceId: withId,
          };
        } catch (e) {}
        // Build 74 (WS1, ruling F5): adjacent section-root
        // overlap — a strip painting over its neighbour
        // (the Stepprs marquee over the eBook card) is a
        // measurable flow defect, not a z-index opinion.
        try {
          const all = Array.prototype.slice.call(
            doc.querySelectorAll(
              "[data-source-section-id], [data-csp-module], [data-preserved-section]",
            ),
          ) as any[];
          const outer = all.filter(
            (el: any) =>
              !all.some((o: any) => o !== el && o.contains(el)) &&
              !el.closest("[data-csp-overlay], dialog"),
          );
          const boxes = outer
            .map((el: any) => {
              const r = el.getBoundingClientRect();
              return {
                id:
                  el.getAttribute("data-source-section-id") ||
                  el.getAttribute("data-csp-module") ||
                  el.getAttribute("data-preserved-section") ||
                  "?",
                top: r.top + w.scrollY,
                bottom: r.bottom + w.scrollY,
                left: r.left,
                right: r.right,
              };
            })
            .filter((b: any) => b.bottom - b.top > 4 && b.right - b.left > 4)
            .sort((a: any, b: any) => a.top - b.top);
          let maxOv = 0;
          let pair = "";
          for (let i = 1; i < boxes.length; i++) {
            const a = boxes[i - 1]!;
            const b = boxes[i]!;
            const hInt = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            if (hInt <= 0) continue;
            const ov = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            if (ov > maxOv) {
              maxOv = ov;
              pair = a.id + "|" + b.id;
            }
          }
          (telemetry as any).sectionOverlap = {
            maxOverlapPx: Math.round(maxOv),
            pair,
          };
        } catch (e) {}
        // Build 74 (WS3, ruling F2/F3): per-section leaf
        // spans (rho/mu) + intra-section voids, measured on
        // the same [data-source-section-id] roots the
        // source role-box pass measures.
        try {
          const roots = Array.prototype.slice.call(
            doc.querySelectorAll("[data-source-section-id]"),
          ) as any[];
          const spans: any[] = [];
          for (const root of roots) {
            if (spans.length >= 60) break;
            const rr = root.getBoundingClientRect();
            if (rr.width < 40 || rr.height < 4) continue;
            let l = Infinity;
            let r = -Infinity;
            let t = Infinity;
            let b = -Infinity;
            const walker = doc.createTreeWalker(root, 1);
            let n: any;
            let guard = 0;
            while ((n = walker.nextNode()) && guard++ < 3000) {
              if (n.children && n.children.length > 0) continue;
              const cs = w.getComputedStyle(n);
              if (cs.display === "none" || cs.visibility === "hidden") continue;
              const lr0 = n.getBoundingClientRect();
              if (lr0.width < 4 || lr0.height < 4) continue;
              // Build 76 (WS-B): clip the leaf to its
              // overflow-clipping ancestors (up to the
              // section root) — off-window rail slides
              // are not painted mass (same rule as
              // measureRoleBoxes' paintSpan).
              let cl = -Infinity;
              let cr = Infinity;
              let ct = -Infinity;
              let cb = Infinity;
              let anc: any = n.parentElement;
              while (anc && anc !== root.parentElement) {
                try {
                  const acs = w.getComputedStyle(anc);
                  const ox = acs.overflowX || acs.overflow || "visible";
                  const oy = acs.overflowY || acs.overflow || "visible";
                  const clipV = (v: string) =>
                    v === "hidden" || v === "clip" || v === "auto" || v === "scroll";
                  if (clipV(ox) || clipV(oy)) {
                    const ar = anc.getBoundingClientRect();
                    if (clipV(ox)) {
                      if (ar.left > cl) cl = ar.left;
                      if (ar.right < cr) cr = ar.right;
                    }
                    if (clipV(oy)) {
                      if (ar.top > ct) ct = ar.top;
                      if (ar.bottom < cb) cb = ar.bottom;
                    }
                  }
                } catch (e) {}
                if (anc === root) break;
                anc = anc.parentElement;
              }
              const lr = {
                left: Math.max(lr0.left, cl),
                right: Math.min(lr0.right, cr),
                top: Math.max(lr0.top, ct),
                bottom: Math.min(lr0.bottom, cb),
              };
              if (lr.right - lr.left < 4 || lr.bottom - lr.top < 4) continue;
              if (lr.left < l) l = lr.left;
              if (lr.right > r) r = lr.right;
              if (lr.top < t) t = lr.top;
              if (lr.bottom > b) b = lr.bottom;
            }
            if (l === Infinity) continue;
            spans.push({
              key: root.getAttribute("data-source-section-id"),
              rho: Math.round(((r - l) / w.innerWidth) * 1000) / 1000,
              mu: Math.round((((l + r) / 2) / w.innerWidth) * 1000) / 1000,
              voidPx: Math.max(0, Math.round(rr.height - (b - t))),
            });
          }
          (telemetry as any).sectionSpans = spans;
        } catch (e) {}
        telemetry.consoleErrors = collected.errors.slice(0, 20);
        telemetry.failedRequests = collected.failed.slice(0, 20);
        // Build 77 (WS-4): stamp the frame's OWN inner width
        // at post time (after the host's fit loop converged)
        // — the runner's admission gate judges the run's
        // measurement basis from this fact, never from the
        // geometry it is about to distrust.
        try {
          var hostW1 = 0;
          try {
            hostW1 =
              w.parent && w.parent !== w
                ? w.parent.innerWidth || 0
                : w.innerWidth || 0;
          } catch (e) {}
          telemetry.viewport = {
            w: w.innerWidth || 0,
            h: w.innerHeight || 0,
            hostW: hostW1,
          };
        } catch (e) {}
        return w.fetch(cfg.bridgeBase + "/telemetry", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ runId: cfg.runId, telemetry: telemetry }),
        });
      })
      .then(function () {
        badge("Kiểm chứng tự động: đã đo xong và gửi kết quả về app ✓", true);
      })
      .catch(function (err: any) {
        telemetry.probeError = String((err && err.message) || err).slice(0, 300);
        badge("Kiểm chứng tự động: đầu dò gặp lỗi — " + telemetry.probeError, false);
        return w
          .fetch(cfg.bridgeBase + "/telemetry", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ runId: cfg.runId, telemetry: telemetry }),
          })
          .catch(function () {});
      })
      .then(function () {
        // Build 64 (WS1c): Phase 1 has posted — expose the
        // mobile Phase-2 entry point for the emulator host
        // (it resizes the frame to 380x768, then calls this).
        try {
          w.__cspRunMobilePhase = function () {
            return measureMobilePhase();
          };
        } catch (e) {}
      });
  }

  if (doc.readyState === "complete") {
    run();
  } else {
    w.addEventListener("load", function () {
      run();
    });
  }
}

/** Early <head> hook: starts console-error and failed-request
 *  collection before the page's own scripts run. Plain string —
 *  it must exist before anything else executes. */
const PROBE_HEAD_HOOK = `(function(){var c={errors:[],failed:[]};window.__cspVerifyCollected=c;var oe=console.error;console.error=function(){try{var parts=[];for(var i=0;i<arguments.length;i++){parts.push(String(arguments[i]));}c.errors.push(parts.join(" ").slice(0,300));}catch(e){}return oe.apply(console,arguments);};window.addEventListener("error",function(e){c.errors.push(String(e.message||"error").slice(0,300));});if(window.PerformanceObserver){try{var po=new PerformanceObserver(function(list){var entries=list.getEntries();for(var j=0;j<entries.length;j++){var en=entries[j];if(en.responseStatus&&en.responseStatus>=400){c.failed.push(String(en.name).slice(0,200)+" :: HTTP "+en.responseStatus);}}});po.observe({type:"resource",buffered:true});}catch(e){}}})();`;

/** Inject the probe into a rendered preview HTML document. */
export function injectVerificationProbe(
  html: string,
  runId: string,
  bridgeBase: string,
  census?: import('./verification-census').VerificationCensus,
): string {
  const configJson = JSON.stringify({ runId, bridgeBase, census }).replace(
    /</g,
    "\\u003c",
  );
  // Inline empty icon, FIRST in <head>: Chrome requests
  // /favicon.ico for every tab whose page declares no icon, and
  // the bridge 404s that request on stale copies (bridge.ps1
  // has served a 200 icon since 2026-11-28, but the running
  // bridge on the user's machine predates it — report 102's
  // requests check failed on exactly that one non-media 404).
  // The probe's failed-request collector counts ANY resource
  // >=400, so the icon link is the fix AT THE SOURCE: with an
  // explicit icon link the browser never issues the fallback
  // request, on any bridge version. The gate itself is untouched
  // — a genuinely broken media file still records and fails.
  const headSnippet = `<link rel="icon" href="data:,"><script>window.__CSP_VERIFY_CONFIG__=${configJson};</script><script>${PROBE_HEAD_HOOK}</script>`;
  const bodySnippet = `<script>(${verificationProbeMain.toString()})(${measureRoleBoxes.toString()}, ${parityProbeScan.toString()}, ${paritySemanticScan.toString()});</script>`;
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

/** The verification package: the Local Preview file list with the
 *  probe injected into index.html. Every other file passes through
 *  byte-identical, so the page the probe measures is the page the
 *  user would open from the .zip. */
export function buildVerificationFiles(
  files: LocalPreviewFile[],
  runId: string,
  bridgeBase: string,
  capturedViewport?: { innerWidth: number; innerHeight: number } | null,
  census?: import('./verification-census').VerificationCensus,
  slotContentTrace?: import('./shopify-export').SlotContentTrace,
): LocalPreviewFile[] {
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  if (
    !capturedViewport ||
    !(capturedViewport.innerWidth > 0) ||
    !(capturedViewport.innerHeight > 0)
  ) {
    return files.map((f) => {
      if (f.path !== "index.html") return f;
      const html = dec.decode(f.data);
      let injected = injectVerificationProbe(html, runId, bridgeBase, census);
      if (slotContentTrace) {
        const traceScript = `<script id="csp-stage-trace" type="application/json">${JSON.stringify(slotContentTrace).replace(/</g, "\\u003c")}</script>`;
        injected = injected.replace("</head>", `${traceScript}\n</head>`);
      }
      return {
        path: f.path,
        data: enc.encode(injected),
      };
    });
  }
  // Build 62 (WS-A): the capturedViewport emulator is now the
  // FORMAL Stage-3 surface — the same surface npm run verify's
  // witness uses (Gemini pivot ruling: one shared surface, no
  // witness-only plumbing). index.html becomes the emulator
  // HOST: it sizes an iframe to the capture's own viewport
  // (scrollbar-compensated, asserted within 1px) and the
  // package — probe included — runs INSIDE the frame, so the
  // probe measures the clone at the captured basis instead of
  // the raw tab width (the stamp-67 VERIFY_ABORTED class:
  // clone 1467 vs capture 1454). Every package file moves
  // under pkg/ so relative asset paths resolve inside the
  // frame exactly as they did at the package root.
  const moved: LocalPreviewFile[] = files.map((f) => {
    if (f.path !== "index.html") return { path: `pkg/${f.path}`, data: f.data };
    const html = dec.decode(f.data);
    let injected = injectVerificationProbe(html, runId, bridgeBase, census);
    if (slotContentTrace) {
      const traceScript = `<script id="csp-stage-trace" type="application/json">${JSON.stringify(slotContentTrace).replace(/</g, "\\u003c")}</script>`;
      injected = injected.replace("</head>", `${traceScript}\n</head>`);
    }
    return {
      path: "pkg/index.html",
      data: enc.encode(injected),
    };
  });
  moved.push({
    path: "index.html",
    data: enc.encode(
      emulatorHostPage(capturedViewport.innerWidth, capturedViewport.innerHeight),
    ),
  });
  return moved;
}

/** The emulator host page for the formal verify route (Build
 *  62 WS-A). Self-contained: a dark stage, a viewport toggle
 *  ([Captured W×H] / [Mobile 380×768] — ?vp=mobile starts in
 *  mobile), an inner-size readout, and the sizing loop that
 *  compensates the frame's scrollbar delta until the frame's
 *  inner size equals the target within 1px (the same
 *  algorithm the witness harness proved in Build 61 WS1). */
export function emulatorHostPage(capturedW: number, capturedH: number): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Stage-3 verify · captured-viewport emulator</title>
<link rel="icon" href="data:,">
<style>
  html,body{margin:0;padding:0;background:#18181b;color:#e4e4e7;font:13px/1.45 system-ui,sans-serif}
  #bar{position:sticky;top:0;z-index:10;display:flex;gap:8px;align-items:center;padding:8px 12px;background:#27272a;border-bottom:1px solid #3f3f46}
  #bar button{background:#3f3f46;color:#e4e4e7;border:1px solid #52525b;border-radius:6px;padding:4px 10px;cursor:pointer}
  #bar button[aria-pressed="true"]{background:#7c3aed;border-color:#7c3aed;color:#fff}
  #stage{display:flex;justify-content:center;padding:16px;overflow-x:auto}
  /* Build 75 (WS1): flex:none — as a flex item the frame
     SHRANK to a narrow host window (the stamp-74 drift:
     clone viewport 1418 vs capture 1467); the stage now
     scrolls horizontally instead of squeezing the frame. */
  #csp-verify-frame{flex:none;border:1px solid #52525b;background:#fff;box-shadow:0 8px 40px rgba(0,0,0,.5)}
  #readout{opacity:.85}
</style></head>
<body>
<div id="bar">
  <strong>Stage-3 verify</strong>
  <button id="btn-captured" type="button">Captured ${capturedW}×${capturedH}</button>
  <button id="btn-mobile" type="button">Mobile 380×768</button>
  <span id="readout">…</span>
</div>
<div id="stage"><iframe id="csp-verify-frame" src="./pkg/index.html" title="verify package"></iframe></div>
<script>
(function(){
  var CAPTURED={w:${capturedW},h:${capturedH}};
  var MOBILE={w:380,h:768};
  var frame=document.getElementById("csp-verify-frame");
  var readout=document.getElementById("readout");
  var btnC=document.getElementById("btn-captured");
  var btnM=document.getElementById("btn-mobile");
  var target=(new URLSearchParams(location.search).get("vp")==="mobile")?MOBILE:CAPTURED;
  function mark(){btnC.setAttribute("aria-pressed",String(target===CAPTURED));btnM.setAttribute("aria-pressed",String(target===MOBILE));}
  function fit(){
    var tries=0;
    function step(){
      tries++;
      var iw=0,ih=0;
      try{iw=frame.contentWindow.innerWidth;ih=frame.contentWindow.innerHeight;}catch(e){}
      readout.textContent="frame inner: "+iw+"×"+ih+" · target "+target.w+"×"+target.h+(Math.abs(iw-target.w)<=1&&Math.abs(ih-target.h)<=1?" ✓":" …");
      if((Math.abs(iw-target.w)>1||Math.abs(ih-target.h)>1)&&tries<40){
        var dw=target.w-iw, dh=target.h-ih;
        var w=(parseInt(frame.style.width,10)||target.w)+dw;
        var h=(parseInt(frame.style.height,10)||target.h)+dh;
        frame.style.width=w+"px"; frame.style.height=h+"px";
        // Build 77 (WS-4): pin min/max to the compensated
        // box so host layout can never move the frame
        // between fit steps — the structural lock; the
        // runner's admission gate is the hard guarantee.
        frame.style.minWidth=w+"px"; frame.style.maxWidth=w+"px";
        frame.style.minHeight=h+"px"; frame.style.maxHeight=h+"px";
        setTimeout(step,120);
      }
    }
    frame.style.width=target.w+"px"; frame.style.height=target.h+"px";
    frame.style.minWidth=target.w+"px"; frame.style.maxWidth=target.w+"px";
    frame.style.minHeight=target.h+"px"; frame.style.maxHeight=target.h+"px";
    setTimeout(step,60);
  }
  btnC.addEventListener("click",function(){target=CAPTURED;mark();fit();});
  btnM.addEventListener("click",function(){target=MOBILE;mark();fit();});
  frame.addEventListener("load",function(){fit();});
  // Build 75 (WS1): late layout (image loads toggling the
  // frame's scrollbar, host window resizes) re-runs the
  // fit loop so the lock holds for the whole run, not
  // just at load.
  window.addEventListener("resize",function(){fit();});
  mark(); fit();
  // Build 64 (WS1c): Phase 2 driver — when the frame's
  // Phase-1 telemetry lands on the bridge (same origin),
  // resize the frame to Mobile and call the probe's mobile
  // phase inside the frame. One job, two phases; the probe
  // re-posts the telemetry with phase2 "done" + mobile
  // facts. Bounded: gives up after ~90 polls.
  var p2Attempts=0, p2Started=false;
  function phase2(){
    if(p2Started||p2Attempts>90) return;
    p2Attempts++;
    var cfg=null;
    try{ cfg=frame.contentWindow.__CSP_VERIFY_CONFIG__; }catch(e){}
    if(!cfg||!cfg.runId){ setTimeout(phase2,800); return; }
    fetch("/telemetry/"+encodeURIComponent(cfg.runId)).then(function(r){ return r.ok?r.json():null; }).then(function(body){
      if(!body||!body.telemetry){ setTimeout(phase2,800); return; }
      if(body.telemetry.phase2==="done") return;
      p2Started=true;
      target=MOBILE; mark(); fit();
      var tries=0;
      setTimeout(function callProbe(){
        tries++;
        var fn=null;
        try{ fn=frame.contentWindow.__cspRunMobilePhase; }catch(e){}
        if(typeof fn==="function"){ try{ fn(); }catch(e){} return; }
        if(tries<80) setTimeout(callProbe,700);
        else readout.textContent="Phase 2: probe entry not found — INCOMPLETE";
      },1300);
    }).catch(function(){ setTimeout(phase2,800); });
  }
  frame.addEventListener("load",function(){ setTimeout(phase2,1500); });
})();
</script>
</body></html>`;
}
