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

import type { LocalPreviewFile } from "./shopify-export";

/* eslint-disable @typescript-eslint/no-explicit-any */
function verificationProbeMain(): void {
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
  function text(el: any): string {
    return String((el && el.textContent) || "")
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 80);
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
      d.setAttribute(
        "style",
        "position:fixed;right:10px;bottom:10px;z-index:99999;background:" +
          (ok ? "rgba(20,83,45,.92)" : "rgba(127,29,29,.92)") +
          ";color:#fff;font:12px/1.5 system-ui,sans-serif;padding:8px 10px;border-radius:8px;max-width:320px",
      );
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
    marqueePresent: false,
  };

  function run(): any {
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
    return decodeRace
      .then(function () {
        return sleep(250);
      })
      .then(function () {
        // images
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
        // videos t0
        const vids = Array.prototype.slice.call(
          doc.querySelectorAll("video"),
        );
        vids.forEach(function (v: any, i: number) {
          v.setAttribute("data-cspv-video", String(i));
          telemetry.videos.push({
            index: i,
            src: String(v.getAttribute("src") || v.currentSrc || "").slice(
              0,
              300,
            ),
            muted: !!v.muted,
            playsInline: !!v.playsInline,
            autoplay: v.hasAttribute("autoplay"),
            paused: !!v.paused,
            readyState: v.readyState || 0,
            t0: Number((v.currentTime || 0).toFixed(2)),
            t1: 0,
            isPlaying: false,
          });
        });
        // countdown t0
        const cd = findCountdown();
        if (cd) {
          cd.setAttribute("data-cspv-countdown", "1");
          telemetry.countdown.present = true;
          telemetry.countdown.textAt0 = text(cd);
        }
        telemetry.countdown.slotOnly = !!doc.querySelector(
          "[data-countdown-slot]",
        );
        // prices (rendered strings, source-format evidence)
        const bodyText = String(
          (doc.body && doc.body.innerText) || "",
        );
        const priceRe =
          /[₫$€£¥₹₽₩]\s?\d[\d.,]*|\d[\d.,]*\s?[₫$€£¥₹₽₩]/g;
        const seen: Record<string, boolean> = {};
        const samples: string[] = [];
        const matches = bodyText.match(priceRe) || [];
        for (const m of matches) {
          const v = m.trim();
          if (v && !seen[v]) {
            seen[v] = true;
            samples.push(v);
          }
          if (samples.length >= 8) break;
        }
        telemetry.priceSamples = samples;
        telemetry.marqueePresent = !!doc.querySelector(
          ".csp-marquee-track, [data-marquee], [class*='marquee' i]",
        );
        return sleep(1300);
      })
      .then(function () {
        // videos t1
        telemetry.videos = telemetry.videos.map(function (rec: any) {
          const v = doc.querySelector(
            'video[data-cspv-video="' + rec.index + '"]',
          );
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
        // countdown t1
        const cd = doc.querySelector('[data-cspv-countdown="1"]');
        if (cd) {
          telemetry.countdown.textAt1200 = text(cd);
          telemetry.countdown.ticking =
            telemetry.countdown.textAt0 !== null &&
            telemetry.countdown.textAt1200 !== null &&
            telemetry.countdown.textAt0 !== telemetry.countdown.textAt1200;
        }
        // gallery interaction
        const dots = Array.prototype.slice.call(
          doc.querySelectorAll("[data-gallery-dot]"),
        );
        if (dots.length > 0) {
          telemetry.gallery.present = true;
          telemetry.gallery.slideCount = dots.length;
          let root = dots[0];
          for (let up = 0; up < 6 && root; up++) {
            root = root.parentElement;
            if (root && root.querySelector && root.querySelector("img")) break;
          }
          const mainImg =
            root && root.querySelector ? root.querySelector("img") : null;
          const activeIdx = function (): number {
            for (let i = 0; i < dots.length; i++) {
              const bg = String(
                (dots[i].style && dots[i].style.background) || "",
              );
              if (bg && bg.indexOf("255, 255, 255") === -1) return i;
            }
            return -1;
          };
          telemetry.gallery.activeBefore = activeIdx();
          telemetry.gallery.mediaBefore = mainImg
            ? String(mainImg.currentSrc || mainImg.getAttribute("src") || "")
            : "";
          const before = telemetry.gallery.activeBefore;
          const target =
            dots[(before >= 0 ? before + 1 : 1) % dots.length] || dots[0];
          if (target && dots.length > 1) target.click();
          return sleep(450).then(function () {
            telemetry.gallery.activeAfter = activeIdx();
            telemetry.gallery.mediaAfter = mainImg
              ? String(mainImg.currentSrc || mainImg.getAttribute("src") || "")
              : "";
            telemetry.gallery.clickChangesMedia =
              telemetry.gallery.mediaAfter !== telemetry.gallery.mediaBefore ||
              telemetry.gallery.activeAfter !== telemetry.gallery.activeBefore;
          });
        }
        return null;
      })
      .then(function () {
        // accordion interaction (native <details> in the clone)
        const items = Array.prototype.slice.call(doc.querySelectorAll("details"));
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
      })
      .then(function () {
        telemetry.consoleErrors = collected.errors.slice(0, 20);
        telemetry.failedRequests = collected.failed.slice(0, 20);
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
): string {
  const configJson = JSON.stringify({ runId, bridgeBase }).replace(
    /</g,
    "\\u003c",
  );
  const headSnippet = `<script>window.__CSP_VERIFY_CONFIG__=${configJson};</script><script>${PROBE_HEAD_HOOK}</script>`;
  const bodySnippet = `<script>(${verificationProbeMain.toString()})();</script>`;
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
): LocalPreviewFile[] {
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  return files.map((f) => {
    if (f.path !== "index.html") return f;
    const html = dec.decode(f.data);
    return {
      path: f.path,
      data: enc.encode(injectVerificationProbe(html, runId, bridgeBase)),
    };
  });
}
