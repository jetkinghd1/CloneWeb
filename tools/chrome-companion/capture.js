// Clone Studio Companion — content script.
//
// Khi người dùng bấm "Ghi lại hành vi trang này" trong popup, script
// này đo HÀNH VI THẬT của trang nguồn ngay trong Chrome của họ —
// những thứ bản đọc HTML tĩnh không bao giờ thấy được vì trang nạp
// bằng JavaScript: video có đang chạy không / có tắt tiếng không,
// countdown có đếm không, gallery bấm có đổi ảnh không, accordion
// mở sẵn mấy mục, và chuỗi giá trang ĐÃ RENDER (đúng ký hiệu + định
// dạng). Kết quả (Source Behavior Manifest) được popup gửi về cầu
// nối Local Preview (127.0.0.1:4173) để app Clone Studio Pro lấy
// về và đối chiếu với bản clone. Không có manifest thì các mục đối
// chiếu parity trong app ghi UNVERIFIED — tiện ích này sinh ra để
// lấp đúng khoảng trống đó.
//
// Script chỉ đo khi được gọi (message từ popup), không tự chạy,
// không gửi dữ liệu đi đâu khác ngoài cầu nối trên chính máy này.
(function () {
  "use strict";

  // Handoff 3A (2026-12-02): the capture stamps its release +
  // the shared probe-contract version into every manifest so
  // the app can fail closed on a stale capture
  // (BLOCKED_STALE_COMPANION_CAPTURE). COMPANION_VERSION must
  // equal manifest.json's "version".
  var COMPANION_VERSION = "2.2.0";
  var PROBE_CONTRACT_VERSION = "2.1";

  function sleep(ms) {
    return new Promise(function (res) {
      setTimeout(res, ms);
    });
  }

  // Build 65 (WS4): the adaptive capture budget — the fixed
  // 45s ceiling deterministically killed long/scrollytelling
  // pages (Mirel cold-paste jobs 2+3). The budget scales
  // with the page's own size: clamp(30s + screens*1.8s +
  // sections*0.8s, 45s, 120s). Pure + named so the verify
  // suite can extract and unit-test the exact formula.
  function adaptiveBudgetMs(screens, sections) {
    var raw = 30000 + screens * 1800 + sections * 800;
    return Math.max(45000, Math.min(120000, raw));
  }

  // Build 65 (WS4): phase heartbeats — the service worker
  // stores the latest {phase, url, at} and the app's claim
  // loop watches it: 20s of silence means the capture is
  // wedged (the CloudSole job-4 loss: claimed, never
  // returned, expired silently at the job TTL).
  function captureHeartbeat(phase) {
    try {
      chrome.runtime.sendMessage({
        type: "csp-capture-heartbeat",
        phase: phase,
        url: window.location.href,
        at: Date.now(),
      });
    } catch (e) {}
  }

  var PRICE_SYMBOLS = "₫$€£¥₹₽₩";

  function derivePriceFormat(rendered) {
    var s = String(rendered || "").trim();
    if (!s) return null;
    var symIdx = -1;
    var symbol = "";
    for (var i = 0; i < s.length; i++) {
      if (PRICE_SYMBOLS.indexOf(s[i]) !== -1) {
        symIdx = i;
        symbol = s[i];
        break;
      }
    }
    if (symIdx < 0) return null;
    var position = symIdx === 0 ? "prefix" : "suffix";
    var symbolSpace =
      position === "prefix" ? s[symIdx + 1] === " " : s[symIdx - 1] === " ";
    var numeric = s.split(symbol).join("").trim();
    if (!/^\d[\d.,' ]*$/.test(numeric)) return null;
    var seps = [];
    var chars = numeric.replace(/\d/g, "").split("");
    for (var j = 0; j < chars.length; j++) {
      if (chars[j] !== " " && seps.indexOf(chars[j]) === -1) seps.push(chars[j]);
    }
    var thousandsSep = "";
    var decimalSep = ".";
    var decimals = 0;
    if (seps.length >= 2) {
      decimalSep = seps[seps.length - 1];
      thousandsSep = seps[0];
      var tail = numeric.slice(numeric.lastIndexOf(decimalSep) + 1);
      decimals = /^\d+$/.test(tail) ? tail.length : 0;
    } else if (seps.length === 1) {
      var sep = seps[0];
      var parts = numeric.split(sep);
      var last = parts[parts.length - 1] || "";
      if (parts.length > 2 || (parts.length === 2 && last.length === 3)) {
        thousandsSep = sep;
        decimalSep = sep === "," ? "." : ",";
        decimals = 0;
      } else {
        decimalSep = sep;
        decimals = last.length;
      }
    }
    return {
      symbol: symbol,
      position: position,
      thousandsSep: thousandsSep,
      decimalSep: decimalSep,
      decimals: decimals,
      symbolSpace: symbolSpace,
    };
  }

  var videoRestStash = [];
  function captureVideos() {
    return Array.prototype.slice
      .call(document.querySelectorAll("video"))
      .map(function (v, videoIndex) {
        var container = v.parentElement;
        for (var up = 0; up < 2 && container; up++) {
          if (container.querySelector && container.querySelector("video") === v) break;
          container = container.parentElement;
        }
        var scope = container || v.parentElement || document;
        var customChrome = scope.querySelector
          ? scope.querySelector(
              "[class*='progress' i], [class*='timeline' i], [class*='seek' i], input[type='range']",
            )
          : null;
        var volumeChrome = scope.querySelector
          ? scope.querySelector(
              "[class*='volume' i], [class*='mute' i], [aria-label*='volume' i], [aria-label*='mute' i]",
            )
          : null;
        var obs = videoRestStash[videoIndex];
        var vsrc = v.currentSrc || v.getAttribute("src") || "";
        if (!vsrc) {
          var so = v.querySelector ? v.querySelector("source") : null;
          if (so) vsrc = so.getAttribute("src") || "";
        }
        return {
          // Build 61 (Q4, Companion 2.2.0): facts are KEYED
          // by src so app-side pairing survives DOM-order
          // drift between enumeration passes.
          src: String(vsrc).slice(0, 300),
          playing: !v.paused && !v.ended && v.readyState >= 2,
          muted: !!v.muted,
          hasProgressBar: !!v.controls || !!customChrome,
          hasVolumeControl: !!v.controls || !!volumeChrome,
          startsWithSound: !v.muted && !v.paused,
          // Build 60 (B60-2, Companion 2.1.1): explicit IDL
          // rest-state fields — the playback-mode oracle
          // reads these, never attribute guesses. Build 61:
          // when the re-observation protocol ran (below),
          // its in-viewport samples override the raw rest
          // read and the fact is stamped as a viewport
          // truth.
          playingAtRest: obs
            ? obs.playingAtRest
            : !v.paused && !v.ended && v.readyState >= 2,
          inViewportAtObservation: obs ? obs.inViewportAtObservation : undefined,
          effectiveMuted: !!v.muted,
          effectiveLoop: !!v.loop,
          controlsVisible: !!v.controls,
        };
      });
  }

  function captureGallery() {
    var result = {
      present: false,
      slideCount: 0,
      clickChangesMedia: false,
      clickAttempted: false,
      sticky: false,
      thumbnails: false,
      countVia: "none",
    };
    try {
      var DOT_SEL =
        "[data-gallery-dot], [class*='dot' i] > button, [class*='dots' i] button, [class*='pagination' i] button";
      var SLIDE_SEL = "[class*='slide' i], [data-slide], swiper-slide";
      // Ảnh chính: ảnh lớn nhất trong nửa trên trang.
      var imgs = Array.prototype.slice
        .call(document.images)
        .filter(function (img) {
          var r = img.getBoundingClientRect();
          return r.width >= 200 && r.height >= 150;
        })
        .sort(function (a, b) {
          var ra = a.getBoundingClientRect();
          var rb = b.getBoundingClientRect();
          return rb.width * rb.height - ra.width * ra.height;
        });
      var main = imgs[0];
      // Đếm trong phạm vi GALLERY SẢN PHẨM CHÍNH (tổ tiên gần nhất
      // của ảnh chính có chứa slide/chấm) — đếm toàn trang trộn
      // mọi carousel của trang vào một con số (Stepprs: 297, gồm
      // cả rail review/UGC) mà gallery clone 12 slide không bao
      // giờ khớp; không tìm được phạm vi thì mới đếm toàn trang.
      // Build 48 (B3): the scope is the BUY-BOX section,
      // anchored structurally — the nearest ancestor of the
      // main image that holds the cart form / add control,
      // else a section-level ancestor holding >=2 candidate
      // slides. The old climb stopped at the first ancestor
      // with >=2 slide-classed descendants and otherwise
      // counted the WHOLE DOCUMENT — on Stepprs that was
      // every carousel on the page (294 "slides", loop
      // clones included). No anchor -> NO count: countVia
      // "none", and the parity layer reports the gallery
      // unmeasured instead of inventing a number.
      var scope = null;
      if (main) {
        var up = main;
        for (var i = 0; i < 12 && up; i++) {
          up = up.parentElement;
          if (!up) break;
          if (
            up.querySelector('form[action*="/cart/add"]') ||
            up.querySelector('button[name="add"], [data-add-to-cart]')
          ) {
            scope = up;
            break;
          }
        }
        if (!scope) {
          var up3 = main;
          for (var i3 = 0; i3 < 12 && up3; i3++) {
            up3 = up3.parentElement;
            if (!up3) break;
            var isSection =
              up3.tagName === "SECTION" ||
              /section/i.test(String(up3.className || "")) ||
              up3.hasAttribute("data-section-id");
            if (isSection && up3.querySelectorAll(SLIDE_SEL).length >= 2) {
              scope = up3;
              break;
            }
          }
        }
      }
      // Sticky gallery (build 10 evidence): the media column is
      // pinned when any ancestor of the main image (up to the
      // buy-box section) computes to position:sticky.
      if (main) {
        var anc = main;
        for (var si = 0; si < 12 && anc; si++) {
          anc = anc.parentElement;
          if (!anc) break;
          try {
            if (window.getComputedStyle(anc).position === "sticky") {
              result.sticky = true;
              break;
            }
          } catch (e2) {
            /* unreadable style — leave sticky false */
          }
        }
      }
      // Build 49 (B49-5b): clamp the count to the MEDIA
      // COLUMN — the highest ancestor of the main image that
      // does NOT hold the cart form. The buy-box section also
      // hosts the info column (bundle/upsell widgets carry
      // their own slide-classed nodes — FeetyFirst counted 52
      // inside the section while its gallery has 8). This is
      // the same boundary deriveGalleryFromGeometry applies
      // to stored captures app-side.
      if (scope && main) {
        var col = null;
        var upc = main;
        for (var ci = 0; ci < 12 && upc; ci++) {
          upc = upc.parentElement;
          if (!upc) break;
          if (upc.querySelector('form[action*="/cart/add"]')) break;
          col = upc;
          if (upc === scope) break;
        }
        if (col && col !== scope && scope.contains(col)) scope = col;
      }
      var root = scope;
      var dots = [];
      if (scope) {
        var isLoopClone = function (el) {
          var toks = String(
            el.className && el.className.baseVal === undefined
              ? el.className
              : "",
          ).split(/\s+/);
          for (var ti = 0; ti < toks.length; ti++) {
            var tk = toks[ti];
            if (
              tk === "swiper-slide-duplicate" ||
              tk === "slick-cloned" ||
              tk === "cloned" ||
              /--clone$/.test(tk) ||
              el.hasAttribute("data-clone")
            )
              return true;
          }
          return false;
        };
        var firstMediaUrl = function (el) {
          var node =
            el.tagName === "IMG" || el.tagName === "VIDEO"
              ? el
              : el.querySelector("img, video");
          if (!node) return "";
          return (
            node.currentSrc ||
            node.getAttribute("src") ||
            node.getAttribute("poster") ||
            ""
          );
        };
        // Dots — the parity definition (parity-probes
        // galleryCount): explicit dot markers, library
        // pagination bullets, or buttons inside a
        // pagination container. Hidden dots do not count.
        var dotEls = Array.prototype.slice
          .call(scope.querySelectorAll("*"))
          .filter(function (el) {
            if (isLoopClone(el)) return false;
            var isDot =
              el.hasAttribute("data-gallery-dot") ||
              el.classList.contains("splide__pagination__page") ||
              el.classList.contains("swiper-pagination-bullet") ||
              (el.tagName === "BUTTON" &&
                (function () {
                  var n = el.parentElement;
                  while (n && n !== scope) {
                    if (/pagination/i.test(String(n.className || "")))
                      return true;
                    n = n.parentElement;
                  }
                  return false;
                })());
            if (!isDot) return false;
            try {
              return window.getComputedStyle(el).display !== "none";
            } catch (e4) {
              return true;
            }
          });
        dots = dotEls;
        if (dotEls.length >= 2) {
          result.slideCount = dotEls.length;
          result.countVia = "dots";
        } else {
          // Leaf-most slides, loop clones excluded, deduped
          // by media URL — the parity definition again.
          var slideEls = Array.prototype.slice
            .call(scope.querySelectorAll(SLIDE_SEL))
            .filter(function (el) {
              return !isLoopClone(el);
            });
          var leaf = slideEls.filter(function (el) {
            return !slideEls.some(function (other) {
              return other !== el && el.contains(other);
            });
          });
          var seen = {};
          var nSlides = 0;
          for (var si2 = 0; si2 < leaf.length; si2++) {
            var key = firstMediaUrl(leaf[si2]) || "el:" + si2;
            if (seen[key]) continue;
            seen[key] = true;
            nSlides++;
          }
          if (nSlides >= 2) {
            result.slideCount = nSlides;
            result.countVia = "slides";
          } else {
            // Media-column fallback: distinct media URLs in
            // the column holding the largest image.
            var col = main;
            while (col && col.parentElement && col.parentElement !== scope)
              col = col.parentElement;
            var mediaScope =
              col && col !== scope && col.tagName !== "IMG" && col.tagName !== "VIDEO"
                ? col
                : scope;
            var seenM = {};
            var nMedia = 0;
            Array.prototype.slice
              .call(mediaScope.querySelectorAll("img, video"))
              .forEach(function (node) {
                if (isLoopClone(node)) return;
                var r = node.getBoundingClientRect();
                if (r.width < 40 || r.height < 40) return;
                var u =
                  node.currentSrc ||
                  node.getAttribute("src") ||
                  node.getAttribute("poster") ||
                  "";
                if (u && !seenM[u]) {
                  seenM[u] = true;
                  nMedia++;
                }
              });
            if (nMedia >= 2) {
              result.slideCount = nMedia;
              result.countVia = "media";
            }
          }
        }
      }
      result.present = result.slideCount > 1;
      // WS1 (Handoff 4B): thumbnail strip detection — the
      // source's DESKTOP gallery presentation on this page
      // family is a row of small clickable thumbnails under
      // the main stage. Nobody measured it before, so the
      // clone never rendered one (form.galleryThumbs was
      // never set server-side). Visible small images inside
      // thumb-named containers, or a row of >=3 small
      // clickable images under the main image, count.
      try {
        var thumbImgs = Array.prototype.slice
          .call(root.querySelectorAll('[class*="thumb" i] img, [data-thumbnail] img'))
          .filter(function (im) {
            var r = im.getBoundingClientRect();
            return r.width >= 24 && r.width <= 160 && r.height >= 24;
          });
        if (thumbImgs.length >= 2) {
          result.thumbnails = true;
        } else if (main) {
          var mainR = main.getBoundingClientRect();
          var rowYs = {};
          var small = Array.prototype.slice
            .call(root.querySelectorAll("img"))
            .filter(function (im) {
              var r = im.getBoundingClientRect();
              return (
                r.width >= 32 && r.width <= 140 && r.height >= 32 &&
                r.top >= mainR.bottom - 4 &&
                r.top <= mainR.bottom + 160
              );
            });
          for (var ti = 0; ti < small.length; ti++) {
            var yk = Math.round(small[ti].getBoundingClientRect().top / 8);
            rowYs[yk] = (rowYs[yk] || 0) + 1;
            if (rowYs[yk] >= 3) result.thumbnails = true;
          }
        }
      } catch (e3) {
        /* thumbnails unmeasured — leave false */
      }
      if (result.present && main && dots.length > 1) {
        // Build 58 (B1): the click test records the gallery's
        // full state signature, not only the main image's
        // src. Track-based galleries (Dawn slider, Splide)
        // answer a dot click by moving the TRACK — the main
        // <img> is slide 1 and its src never changes — so
        // the old src-only test read "no change" on every
        // such source while the clone-side probe (which
        // also compares the track transform + the active
        // control) read "changed": parity_gallery failed
        // VERIFIED_FAIL on all four benchmark stores
        // (reports 183-186) for a measurement asymmetry.
        // clickAttempted separates "the click ran" from
        // "no clickable control existed" — the parity
        // layer treats the latter as UNVERIFIED
        // (probe_limit), never a FAIL.
        var stateSig = function () {
          var parts = [main.currentSrc || main.getAttribute("src") || ""];
          try {
            var track = null;
            var cands = root ? root.querySelectorAll("*") : [];
            for (var ci = 0; ci < cands.length && !track; ci++) {
              var cs = getComputedStyle(cands[ci]);
              if (
                cs.transform &&
                cs.transform !== "none" &&
                cands[ci].getBoundingClientRect().width >=
                  (main.getBoundingClientRect().width || 0)
              ) {
                track = cands[ci];
              }
            }
            parts.push(track ? getComputedStyle(track).transform : "");
            var sc = main;
            var scrollSig = "";
            for (var si2 = 0; si2 < 8 && sc; si2++) {
              sc = sc.parentElement;
              if (sc && sc.scrollWidth > sc.clientWidth + 4) {
                scrollSig = String(sc.scrollLeft);
                break;
              }
            }
            parts.push(scrollSig);
            var active = -1;
            for (var di = 0; di < dots.length; di++) {
              var dcs = String(dots[di].className || "");
              if (
                dots[di].getAttribute("aria-current") === "true" ||
                /(^|\s)(active|selected|is-active)(\s|$)/.test(dcs)
              ) {
                active = di;
                break;
              }
            }
            parts.push(String(active));
          } catch (e4) {
            /* signature stays src-only */
          }
          return parts.join("|");
        };
        var beforeSig = stateSig();
        result.clickAttempted = true;
        dots[1].click();
        return sleep(600).then(function () {
          result.clickChangesMedia = stateSig() !== beforeSig;
          return result;
        });
      }
    } catch (e) {
      /* gallery khó đo thì để present theo số slide đã đếm được */
    }
    return Promise.resolve(result);
  }

  function captureAccordions() {
    var details = Array.prototype.slice.call(document.querySelectorAll("details"));
    var ariaItems = Array.prototype.slice.call(
      document.querySelectorAll("[aria-expanded]"),
    );
    var itemCount = Math.max(details.length, ariaItems.length);
    var openDetails = details.filter(function (d) {
      return d.open;
    }).length;
    var openAria = ariaItems.filter(function (e) {
      return e.getAttribute("aria-expanded") === "true";
    }).length;
    return {
      itemCount: itemCount,
      initiallyOpenCount: Math.min(itemCount, Math.max(openDetails, openAria)),
    };
  }

  function capturePrices() {
    var re = /[₫$€£¥₹₽₩]\s?\d[\d.,]*|\d[\d.,]*\s?[₫$€£¥₹₽₩]/g;
    // Build 65 (WS1/Q7): the price ORACLE is the buy-box
    // root's t0 payable string — the largest painted
    // non-strikethrough price leaf inside the buy-box root.
    // Page-wide first-sample sampling crowned promo copy
    // ("FREE SHIPPING OVER $45") over the real $47.00 price.
    var oracle = null;
    try {
      var form = document.querySelector('form[action*="/cart/add"]');
      var root = form;
      while (root && root.parentElement && root.tagName !== "SECTION") {
        root = root.parentElement;
        if (root.tagName === "MAIN") break;
      }
      root = root || form;
      if (root) {
        var leaves = root.querySelectorAll("*");
        var best = null;
        for (var li = 0; li < leaves.length; li++) {
          var el = leaves[li];
          if (el.children.length > 0) continue;
          var txt = String(el.textContent || "").trim();
          if (!txt || txt.length > 24) continue;
          var mm = txt.match(re);
          if (!mm || mm[0] !== txt) continue;
          var cs = window.getComputedStyle(el);
          if (!cs || cs.display === "none" || cs.visibility === "hidden") continue;
          if (/line-through/.test(cs.textDecorationLine || "")) continue;
          var r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          var fs = parseFloat(cs.fontSize) || 0;
          if (!best || fs > best.fs) best = { txt: txt, fs: fs };
        }
        if (best) oracle = best.txt;
      }
    } catch (e) {
      oracle = null;
    }
    var bodyText = String((document.body && document.body.innerText) || "");
    var seen = {};
    var samples = [];
    if (oracle) {
      seen[oracle] = true;
      samples.push(oracle);
    }
    var matches = bodyText.match(re) || [];
    for (var i = 0; i < matches.length; i++) {
      var v = matches[i].trim();
      if (v && !seen[v]) {
        seen[v] = true;
        samples.push(v);
      }
      if (samples.length >= 8) break;
    }
    var symbol = "";
    if (samples.length > 0) {
      for (var j = 0; j < samples[0].length; j++) {
        if (PRICE_SYMBOLS.indexOf(samples[0][j]) !== -1) {
          symbol = samples[0][j];
          break;
        }
      }
    }
    return {
      priceSamples: samples,
      currencySymbol: symbol,
      priceFormat: samples.length > 0 ? derivePriceFormat(samples[0]) : null,
    };
  }

  // Marquee/ticker capture (G1, 2026-12-01): the old check
  // matched only class*='marquee' — the construct family that
  // actually occurs on product pages is the TICKER (Dawn's
  // horizontal-ticker, announcement bars): a container whose
  // class names the family (ticker|marquee|announcement) and
  // which holds repeated item elements (__item/__message) —
  // the same structural signature the analyzer's strip
  // extractor uses. Records presence + per-strip text samples
  // (first items, ~160 chars) so parity compares real content,
  // not two blind booleans.
  var marqueeCache = null;
  // Build 76 (WS-C): text of an element WITHOUT its
  // <style>/<script> subtrees — textContent swallows CSS
  // rule text whole (Mirel's countdown bar sampled as
  // "… .mirel-timer{display:flex;…}"), and a full H:M:S
  // readout is a timer, never a ticker strip. The
  // manifest plane sanitizes the same shapes
  // (sanitizeMarqueeStripSamples) for stored captures.
  function stripVisibleText(el) {
    var clone = el.cloneNode(true);
    clone
      .querySelectorAll("style, script")
      .forEach(function (n) {
        n.remove();
      });
    return String(clone.textContent || "").replace(/\s+/g, " ").trim();
  }
  function isCountdownReadout(t) {
    return (
      /\d+\s*(?:hrs|hours)\b/i.test(t) &&
      /\d+\s*(?:mins|minutes)\b/i.test(t) &&
      /\d+\s*(?:secs|seconds)\b/i.test(t)
    );
  }
  function captureMarquee() {
    if (marqueeCache) return marqueeCache;
    var strips = [];
    var seen = {};
    var candidates = document.querySelectorAll(
      "[class*='ticker' i], [class*='marquee' i], [class*='announcement' i], [data-marquee]",
    );
    candidates.forEach(function (el) {
      var cls = String(el.className || "");
      if (!/(ticker|marquee|announcement)/i.test(cls) && !el.hasAttribute("data-marquee")) return;
      var items = el.querySelectorAll(
        "[class*='__item'], [class*='__message'], [data-marquee-item]",
      );
      var text = stripVisibleText(el);
      if (items.length < 2 && text.length < 30) return;
      // Outermost candidate wins: skip elements nested inside
      // an already-recorded strip.
      var p = el.parentElement;
      var nested = false;
      while (p) {
        if (p.__cspMarqueeStrip) { nested = true; break; }
        p = p.parentElement;
      }
      if (nested) return;
      el.__cspMarqueeStrip = true;
      var sample = "";
      if (items.length > 0) {
        var parts = [];
        for (var i = 0; i < Math.min(items.length, 8); i++) {
          parts.push(stripVisibleText(items[i]));
        }
        sample = parts.join(" • ");
      } else {
        sample = text;
      }
      if (isCountdownReadout(sample)) return;
      sample = sample.slice(0, 160);
      if (sample && !seen[sample]) {
        seen[sample] = true;
        strips.push(sample);
      }
    });
    marqueeCache = { present: strips.length > 0, strips: strips.slice(0, 8) };
    return marqueeCache;
  }

  // ── Layout probes (Wave 1, 2026-12-01) ─────────────────────
  // Geometric split-media measurement on the REAL rendered
  // page: for each top-level section in <main>, find its first
  // horizontal two-column row and record the media column's
  // width share from offsetWidth geometry. Static CSS parsing
  // failed this measurement twice in production (the analyzer
  // read a declaration the page never painted); geometry read
  // in the user's own Chrome cannot drift that way. Measured
  // with offsetWidth/offsetLeft/offsetTop ONLY (never
  // getBoundingClientRect — scroll-reveal transforms poison
  // it), on column WRAPPERS (never the <img> itself), after
  // fonts settle + 2 animation frames. The user's window is
  // NEVER resized; a narrow/stacked capture simply yields
  // probes the analyzer will reject by its validity rules.
  function headingHashOf(text) {
    var norm = String(text || "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
    var h = 5381;
    for (var i = 0; i < norm.length; i++) {
      h = ((h << 5) + h + norm.charCodeAt(i)) | 0;
    }
    return ("0000000" + (h >>> 0).toString(16)).slice(-8);
  }

  function isVisibleEl(el) {
    if (!el || el.offsetWidth === 0 || el.offsetHeight === 0) return false;
    if (el.offsetParent === null && el !== document.body) {
      var cs = window.getComputedStyle(el);
      if (cs.position !== "fixed") return false;
    }
    var st = window.getComputedStyle(el);
    return st.visibility !== "hidden" && st.display !== "none";
  }

  function mediaKindOf(col) {
    // Structural media classification: the column's largest
    // media element covers >= 40% of the column's box AND the
    // column carries < 120 chars of prose.
    var media = col.querySelectorAll("img, picture, video, svg");
    var colArea = col.offsetWidth * col.offsetHeight;
    if (!colArea) return false;
    var best = 0;
    for (var i = 0; i < media.length; i++) {
      var m = media[i];
      var a = m.offsetWidth * m.offsetHeight;
      if (a > best) best = a;
    }
    var prose = String(col.textContent || "").replace(/\s+/g, " ").trim().length;
    return best >= 0.4 * colArea && prose < 120;
  }

  function findTwoColumnRow(section) {
    // Descend through single-child wrappers, then scan a
    // bounded breadth-first neighbourhood for the first
    // element with exactly two visible element children that
    // both look like columns (each >= 22% of the row's width,
    // some real height).
    var start = section;
    var guard = 0;
    while (
      start.children.length === 1 &&
      start.children[0].children.length > 0 &&
      guard++ < 6
    ) {
      start = start.children[0];
    }
    var queue = [{ el: start, depth: 0 }];
    while (queue.length) {
      var item = queue.shift();
      var el = item.el;
      if (el.children.length === 2) {
        var a = el.children[0];
        var b = el.children[1];
        if (
          isVisibleEl(a) &&
          isVisibleEl(b) &&
          el.offsetWidth > 0 &&
          a.offsetWidth >= 0.22 * el.offsetWidth &&
          b.offsetWidth >= 0.22 * el.offsetWidth &&
          a.offsetHeight >= 40 &&
          b.offsetHeight >= 40
        ) {
          return { row: el, cols: [a, b] };
        }
      }
      if (item.depth < 4) {
        for (var j = 0; j < el.children.length; j++) {
          queue.push({ el: el.children[j], depth: item.depth + 1 });
        }
      }
    }
    return null;
  }

  function measureLayoutProbes() {
    var probes = [];
    var main = document.querySelector("main") || document.body;
    var sections = [];
    for (var i = 0; i < main.children.length; i++) {
      if (main.children[i].nodeType === 1) sections.push(main.children[i]);
    }
    for (var s = 0; s < sections.length && probes.length < 12; s++) {
      var sec = sections[s];
      if (!isVisibleEl(sec)) continue;
      var found = findTwoColumnRow(sec);
      if (!found) continue;
      var c0 = found.cols[0];
      var c1 = found.cols[1];
      var m0 = mediaKindOf(c0);
      var m1 = mediaKindOf(c1);
      if (m0 === m1) continue; // both media or both text: card grid / prose
      var mediaCol = m0 ? c0 : c1;
      var textCol = m0 ? c1 : c0;
      var mediaW = mediaCol.offsetWidth;
      var textW = textCol.offsetWidth;
      if (mediaW <= 0 || textW <= 0) continue;
      var shorter = Math.min(mediaCol.offsetHeight, textCol.offsetHeight);
      var probe = {
        viewportWidth: window.innerWidth,
        rowWidthPx: found.row.offsetWidth,
        mediaSide: mediaCol.offsetLeft < textCol.offsetLeft ? "left" : "right",
        mediaWidthPct:
          Math.round((mediaW / (mediaW + textW)) * 1000) / 10,
        mediaAspectRatio:
          mediaCol.offsetHeight > 0
            ? Math.round((mediaW / mediaCol.offsetHeight) * 1000) / 1000
            : undefined,
        isSideBySide:
          shorter > 0 &&
          Math.abs(mediaCol.offsetTop - textCol.offsetTop) < 0.5 * shorter,
      };
      var secId = "";
      var node = sec;
      while (node && node !== document.body) {
        if (node.id && node.id.indexOf("shopify-section-") === 0) {
          secId = node.id.slice("shopify-section-".length);
          break;
        }
        node = node.parentElement;
      }
      if (secId) {
        probe.shopifySectionId = secId;
      } else {
        probe.mainChildIndex = s;
        var heading = sec.querySelector("h1, h2, h3");
        if (heading) probe.headingHash = headingHashOf(heading.textContent);
      }
      probes.push(probe);
    }
    return probes;
  }

  function captureLayoutProbes() {
    var fontsReady = document.fonts ? document.fonts.ready : Promise.resolve();
    return fontsReady.then(function () {
      return new Promise(function (res) {
        requestAnimationFrame(function () {
          requestAnimationFrame(function () {
            try {
              res(measureLayoutProbes());
            } catch (e) {
              res([]);
            }
          });
        });
      });
    });
  }

  // Role-Box geometry (2026-12-01): the ES5 mirror of
  // measureRoleBoxes in client/src/rolebox.ts — the IDENTICAL
  // six-role measurement the Stage-3 probe runs on the clone,
  // so the app can diff source vs clone geometry. Rects come
  // from getBoundingClientRect on both sides by design (this
  // is rendered-geometry comparison, unlike layoutProbes'
  // offset-based split measurement).
  function captureSelectedVariant() {
    try {
      var colorName = "";
      var sizeName = "";
      var radios = document.querySelectorAll('input[type="radio"]:checked');
      for (var i = 0; i < radios.length; i++) {
        var r = radios[i];
        var fs = r.closest ? r.closest("fieldset") : null;
        var legend = "";
        if (fs) {
          var lg = fs.querySelector("legend");
          legend = lg ? String(lg.textContent || "") : "";
        }
        var hay = ((r.name || "") + " " + legend).toLowerCase();
        var label = "";
        if (r.id) {
          var lb = document.querySelector('label[for="' + r.id + '"]');
          if (lb) label = String(lb.textContent || "").trim().replace(/\s+/g, " ");
        }
        if (!label) label = String(r.value || "").trim();
        if (!label) continue;
        if (!colorName && /colou?r/.test(hay)) colorName = label.slice(0, 60);
        else if (!sizeName && /size/.test(hay)) sizeName = label.slice(0, 60);
      }
      var selects = document.querySelectorAll("select");
      for (var s = 0; s < selects.length; s++) {
        var sel = selects[s];
        var shay = ((sel.name || "") + " " + (sel.getAttribute("aria-label") || "")).toLowerCase();
        var opt = sel.options && sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex] : null;
        var oval = opt ? String(opt.textContent || "").trim() : "";
        if (!oval) continue;
        if (!colorName && /colou?r/.test(shay)) colorName = oval.slice(0, 60);
        else if (!sizeName && /size/.test(shay)) sizeName = oval.slice(0, 60);
      }
      if (!colorName && !sizeName) return null;
      return { colorName: colorName, sizeName: sizeName };
    } catch (e) {
      return null;
    }
  }

  // Bundle click behavior (Reset 2B item 6, Companion 1.10.0):
  // click a DIFFERENT bundle tier on the source and watch the
  // main price, the sticky-bar price, and any bundle total —
  // then click back. Measured, never guessed: fewer than two
  // tier controls or no readable prices → measured:false.
  function captureBundleBehavior() {
    function priceTextOf(el) {
      if (!el) return "";
      var t = String(el.textContent || "").trim().replace(/\s+/g, " ");
      return /[\d]/.test(t) && t.length <= 40 ? t : "";
    }
    function findMainPrice() {
      var scope = document.querySelector('form[action*="/cart/add"]') || document.querySelector("main") || document.body;
      if (!scope) return null;
      var cands = scope.querySelectorAll('[class*="price"], [data-price]');
      for (var i = 0; i < cands.length; i++) {
        if (priceTextOf(cands[i])) return cands[i];
      }
      return null;
    }
    function findStickyPrice() {
      var bars = document.querySelectorAll('[class*="sticky"], [class*="Sticky"]');
      for (var i = 0; i < bars.length; i++) {
        var cs = window.getComputedStyle(bars[i]);
        if (cs.position !== "fixed" && cs.position !== "sticky") continue;
        var cands = bars[i].querySelectorAll('[class*="price"], [data-price]');
        for (var j = 0; j < cands.length; j++) {
          if (priceTextOf(cands[j])) return cands[j];
        }
      }
      return null;
    }
    return new Promise(function (resolve) {
      try {
        var nodes = document.querySelectorAll(
          'input[type="radio"][name*="bundle" i], input[type="radio"][name*="quantity" i], [data-bundle-cents]',
        );
        var clickables = [];
        var clickNodes = [];
        var seenEls = [];
        for (var i = 0; i < nodes.length; i++) {
          var n = nodes[i];
          var click = n;
          if (n.tagName === "INPUT" && n.id) {
            var lb = document.querySelector('label[for="' + n.id + '"]');
            if (lb) click = lb;
          }
          if (seenEls.indexOf(click) === -1) {
            seenEls.push(click);
            clickables.push(click);
            clickNodes.push(n);
          }
        }
        if (clickables.length < 2) {
          resolve({ measured: false, themeOwned: false, appOwned: false, mainFollows: false, stickyFollows: false, showsTotal: false, totalLabel: "" });
          return;
        }
        var appOwned = !!document.querySelector(
          '[class*="kaching" i], [class*="pumper" i], [class*="widebundle" i], [id*="kaching" i]',
        );
        var mainEl = findMainPrice();
        var stickyEl = findStickyPrice();
        var before = { main: priceTextOf(mainEl), sticky: priceTextOf(stickyEl) };
        // STEP-V3 (Handoff 4B): the Total must be VISIBLE AT
        // REST — a hidden total template in the widget's DOM
        // (display:none until a tier is picked) does not
        // count. Find the innermost element in the bundle
        // scope whose own text pairs a /total/i label with a
        // price, then require a real box + visible computed
        // style. Its label text (price stripped) is captured
        // so the clone renders the source's literal string.
        var totalBefore = "";
        var totalLabel = "";
        var scopeEl = clickables[0];
        for (var up = 0; up < 5 && scopeEl; up++) {
          scopeEl = scopeEl.parentElement;
          if (!scopeEl) break;
          var t = String(scopeEl.textContent || "");
          if (/total/i.test(t) && /[$€£¥₫]\s?\d|\d[\d.,]*\s?[$€£¥₫]/.test(t)) {
            var cands = scopeEl.querySelectorAll("*");
            for (var ci = 0; ci < cands.length; ci++) {
              var cel = cands[ci];
              var ownKids = 0;
              for (var cj = 0; cj < cel.children.length; cj++) {
                if (/total/i.test(String(cel.children[cj].textContent || ""))) ownKids++;
              }
              var ct = String(cel.textContent || "").trim().replace(/\s+/g, " ");
              if (
                /total/i.test(ct) &&
                /[$€£¥₫]\s?\d|\d[\d.,]*\s?[$€£¥₫]/.test(ct) &&
                ct.length <= 60 &&
                ownKids === 0
              ) {
                var cr = cel.getBoundingClientRect();
                var ccs = window.getComputedStyle(cel);
                if (cr.width > 0 && cr.height > 0 && ccs.display !== "none" && ccs.visibility !== "hidden") {
                  totalBefore = "yes";
                  totalLabel = ct
                    .replace(/[$€£¥₫]\s?\d[\d.,]*|\d[\d.,]*\s?[$€£¥₫]/g, "")
                    .replace(/[:\-\s]+$/g, "")
                    .trim()
                    .slice(0, 40);
                  break;
                }
              }
            }
            break;
          }
        }
        // Build 52 (A1): click a tier that is NOT the resting
        // selection. The pre-fix code clicked clickables[1]
        // unconditionally — on pages whose resting selection
        // IS index 1 (e.g. a "most popular" middle tier) the
        // click changed nothing and the measurement reported
        // mainFollows/stickyFollows = false BY CONSTRUCTION,
        // which the clone then obeyed as an opt-out of price
        // sync (drafts 175–178). The resting selection is
        // detected from the control itself (checked radio,
        // aria-pressed, selected/active class); the target is
        // the LAST other clickable (price differs most). The
        // original selection is restored afterward, and the
        // before/after texts are recorded so the verdict is
        // auditable from the manifest, not just two booleans.
        var isSelected = function (el, node) {
          if (node && node.tagName === "INPUT" && node.checked) return true;
          if (el.getAttribute && el.getAttribute("aria-pressed") === "true") return true;
          var cls = String(el.className || "");
          return /(^|\s)(is-)?selected(\s|$)|(^|\s)active(\s|$)/.test(cls);
        };
        var restingIdx = -1;
        for (var si = 0; si < clickables.length; si++) {
          if (isSelected(clickables[si], clickNodes[si])) { restingIdx = si; break; }
        }
        var targetIdx = -1;
        for (var ti = clickables.length - 1; ti >= 0; ti--) {
          if (ti !== restingIdx) { targetIdx = ti; break; }
        }
        if (targetIdx < 0) targetIdx = clickables.length - 1;
        clickables[targetIdx].click();
        setTimeout(function () {
          var after = { main: priceTextOf(mainEl), sticky: priceTextOf(stickyEl) };
          // Restore the visitor-visible state we found.
          if (restingIdx >= 0 && restingIdx !== targetIdx) {
            clickables[restingIdx].click();
          } else if (targetIdx !== 0) {
            clickables[0].click();
          }
          resolve({
            measured: true,
            themeOwned: !appOwned,
            appOwned: appOwned,
            totalLabel: totalLabel,
            mainFollows: !!before.main && !!after.main && before.main !== after.main,
            stickyFollows: !!before.sticky && !!after.sticky && before.sticky !== after.sticky,
            showsTotal: totalBefore === "yes",
            mainBefore: before.main || "",
            mainAfter: after.main || "",
            stickyBefore: before.sticky || "",
            stickyAfter: after.sticky || "",
          });
        }, 600);
      } catch (e) {
        resolve({ measured: false, themeOwned: false, appOwned: false, mainFollows: false, stickyFollows: false, showsTotal: false, totalLabel: "" });
      }
    });
  }

  // ----------------------------------------------------------------
  // Handoff 3A: shared parity probes — ES5 mirror of
  // client/src/parity-probes.ts (PROBE_CONTRACT_VERSION "2.0").
  // Same counting definitions as the app side: scoped counts,
  // loop-clone dedupe, per-region accordions/videos.
  // ----------------------------------------------------------------

  function captureIngestion() {
    var renderedHtml = null;
    var htmlOversize = false;
    try {
      var html = document.documentElement.outerHTML;
      // The vault contract caps html at 16,000,000 chars
      // (client/src/vault-contract.ts — pinned equal by the
      // build46 contract test). An over-cap DOM is omitted
      // rather than truncated (a truncated document parses
      // into a wrong page) and the omission is EXPLICIT:
      // htmlOversize rides the payload so the app can name
      // the reason instead of failing on an empty string.
      htmlOversize = html.length > 16000000;
      renderedHtml = htmlOversize ? null : html;
    } catch (e) {
      renderedHtml = null;
    }
    var sheets = [];
    try {
      var list = document.styleSheets;
      for (var i = 0; i < list.length && sheets.length < 12; i++) {
        try {
          var rules = list[i].cssRules;
          if (!rules) continue;
          var text = "";
          for (var j = 0; j < rules.length; j++) {
            text += rules[j].cssText + "\n";
            if (text.length > 600000) break;
          }
          if (text.trim()) sheets.push(text.slice(0, 600000));
        } catch (e2) {
          // Cross-origin sheet: unreadable here; the server's
          // own fetch may still get it on the non-blocked path.
        }
      }
    } catch (e3) {
      sheets = [];
    }
    var productJsPromise = Promise.resolve(null);
    try {
      var m = window.location.pathname.match(/\/products\/([^\/?#]+)/);
      if (m) {
        productJsPromise = fetch(
          window.location.origin + "/products/" + m[1] + ".js",
          { credentials: "same-origin" },
        )
          .then(function (r) {
            return r.ok ? r.text() : null;
          })
          .then(function (text) {
            if (!text || text.length > 2000000) return null;
            try {
              JSON.parse(text);
              return text;
            } catch (e) {
              return null;
            }
          })
          .catch(function () {
            return null;
          });
      }
    } catch (e4) {
      productJsPromise = Promise.resolve(null);
    }
    return productJsPromise.then(function (productJs) {
      return {
        renderedHtml: renderedHtml,
        htmlOversize: htmlOversize,
        sameOriginProductJs: productJs,
        resolvedStylesheets: sheets,
      };
    });
  }

  // -------------------------------------------------------------
  // FROZEN COMPANION 2.0 — CAPTURE_SCHEMA_V2 raw sensor
  // (Build 43, WS1). The Companion is a DUMB SENSOR: it records
  // what the page IS (geometry-stamped snapshot, text tick
  // deltas, stylesheets, product JSON, currency) and NOTHING
  // about what the page MEANS. All classification/parity
  // heuristics that used to live here (semantic scan, role-box
  // classification, parity scan, countdown cluster) moved to
  // the app's TypeScript derivations
  // (client/src/parity-probes.ts: derive*FromGeometry /
  // deriveCountdownFromTickDeltas) — that is what ends the
  // per-build reinstall churn: this file should not need to
  // change when parity semantics evolve.
  // -------------------------------------------------------------

  function shopifyCurrency() {
    try {
      var c = window.Shopify && window.Shopify.currency;
      if (c && c.active) return String(c.active);
    } catch (e) {}
    return "";
  }

  // Auto-USD normalization (best effort, non-destructive):
  // ask Shopify's localization endpoint to switch the session
  // to US/USD and set the currency cookie the storefront
  // reads; the RECORDED capturedCurrency is the contract —
  // whatever currency the capture actually shows is what the
  // clone is paired against, 1:1.
  function normalizeCurrency() {
    var active = shopifyCurrency();
    if (!active || active === "USD") {
      return Promise.resolve(active || "USD");
    }
    var body = new URLSearchParams();
    body.set("form_type", "localization");
    body.set("country_code", "US");
    body.set("currency_code", "USD");
    var ctl = null;
    try {
      ctl = new AbortController();
      setTimeout(function () {
        try {
          ctl.abort();
        } catch (e2) {}
      }, 5000);
    } catch (e) {}
    return fetch("/localization", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: ctl ? ctl.signal : undefined,
    })
      .catch(function () {})
      .then(function () {
        try {
          document.cookie = "currency=USD; path=/";
        } catch (e) {}
        return sleep(600);
      })
      .then(function () {
        return shopifyCurrency() || active;
      });
  }

  function sectionKeyOf(el, state) {
    var n = el;
    while (n && n !== document.body) {
      if (n.getAttribute) {
        var sid =
          n.getAttribute("data-shopify-section-id") ||
          (n.tagName === "SECTION" && n.id ? n.id : "");
        if (sid) return sid;
      }
      n = n.parentElement;
    }
    // Fallback: the nearest top-level section/main child gets a
    // positional key in document order.
    n = el;
    while (n && n.parentElement && n.parentElement !== document.body && n.parentElement !== document.documentElement) {
      n = n.parentElement;
    }
    if (!state.fallbackKeys.has(n)) {
      state.fallbackKeys.set(n, "sec-" + state.fallbackKeys.size);
    }
    return state.fallbackKeys.get(n);
  }

  function stampWalk(root, state, parentNid, out) {
    var children = root.children || [];
    for (var i = 0; i < children.length; i++) {
      var el = children[i];
      if (out.length >= 30000) {
        // Shared vault contract cap (30,000 — the same number
        // the save action enforces). Reaching it mid-walk is
        // recorded, never silent: rawV2.geometryTruncated
        // tells the parity layer the map is partial.
        state.geometryTruncated = true;
        return;
      }
      var nid = parentNid;
      try {
        var r = el.getBoundingClientRect();
        var cs = window.getComputedStyle(el);
        var visible =
          r.width >= 8 &&
          r.height >= 8 &&
          cs.display !== "none" &&
          cs.visibility !== "hidden";
        if (visible) {
          nid = state.nextNid++;
          el.setAttribute("data-csp-nid", String(nid));
          // Build 48 (Q5 hygiene): readable text counts only
          // visible Light DOM (+ open shadow roots, which this
          // walk already descends into) — subtrees rooted at
          // aria-hidden="true" and script/style/noscript carry
          // no readable words, so their stamped text is empty
          // (the geometry entry itself is kept).
          var textSuppressed =
            el.tagName === "SCRIPT" ||
            el.tagName === "STYLE" ||
            el.tagName === "NOSCRIPT" ||
            (el.closest && el.closest('[aria-hidden="true"]'));
          var text = textSuppressed
            ? ""
            : (el.innerText || el.textContent || "")
                .replace(/\s+/g, " ")
                .trim()
                .slice(0, 120);
          var entry = {
            nid: nid,
            parentNid: parentNid,
            tag: el.tagName,
            cls: (el.getAttribute("class") || "").slice(0, 80),
            sec: sectionKeyOf(el, state),
            text: text,
            rect: [
              Math.round(r.left + window.scrollX),
              Math.round(r.top + window.scrollY),
              Math.round(r.width),
              Math.round(r.height),
            ],
            styles: {
              display: cs.display,
              position: cs.position,
              flexDirection: cs.flexDirection || "",
              gridCols: (cs.gridTemplateColumns || "").slice(0, 80),
              objectFit: cs.objectFit || "",
              // Build 43 amendment (Q3): the app-side Role-Box
              // adapter's frame rule reads background / border
              // / overflow — stamped here as raw sensor data.
              backgroundColor: cs.backgroundColor || "",
              borderTopWidth: cs.borderTopWidth || "",
              borderLeftWidth: cs.borderLeftWidth || "",
              overflow: cs.overflow || "",
              overflowX: cs.overflowX || "",
              visibility: cs.visibility || "",
            },
          };
          if (el === state.secSelfOf[entry.sec]) entry.secSelf = true;
          if (state.mainEl && el === state.mainEl) entry.main = true;
          if (el.tagName === "IMG") {
            entry.src = el.currentSrc || el.src || "";
            entry.natural = [el.naturalWidth || 0, el.naturalHeight || 0];
          } else if (el.tagName === "VIDEO") {
            entry.src = el.getAttribute("poster") || el.currentSrc || "";
            entry.natural = [el.videoWidth || 0, el.videoHeight || 0];
          } else if (el.tagName === "FORM") {
            // The buy-box rule keys on the /cart/add action.
            entry.act = el.getAttribute("action") || "";
          }
          if (el.querySelector && el.querySelector("img, video")) {
            entry.hm = true;
          } else if (el.tagName === "IMG" || el.tagName === "VIDEO") {
            entry.hm = true;
          }
          out.push(entry);
          state.textByNid[nid] = text;
          state.elByNid[nid] = el;
        }
      } catch (e) {}
      stampWalk(el, state, nid, out);
      if (el.shadowRoot) stampWalk(el.shadowRoot, state, nid, out);
    }
  }

  // The raw snapshot: stamp every visible element, snapshot
  // its text, wait, and record which texts changed (tick
  // deltas — the countdown derivation consumes them app-side;
  // the sensor itself judges nothing).
  function captureGeometry() {
    var state = {
      nextNid: 1,
      textByNid: {},
      elByNid: {},
      fallbackKeys: new Map(),
      secSelfOf: {},
      // Build 48 (Q5 hygiene, Carbon ruling 2026-12-03): the
      // page's main element resolved the standard way — a
      // <main>, a [role="main"], or the theme's #MainContent
      // wrapper. Its geometry entry is stamped main:true so
      // the server's opaque_dom_deficit height reads the real
      // main instead of a document-wide fallback.
      mainEl: document.querySelector('main, [role="main"], #MainContent'),
    };
    // Pre-mark section roots so their entries can stamp
    // secSelf (the section's own box is the module box).
    var secs = document.querySelectorAll(
      "[data-shopify-section-id], main > section, body > section, main > div[id^='shopify-section']",
    );
    for (var i = 0; i < secs.length; i++) {
      var key =
        secs[i].getAttribute("data-shopify-section-id") || secs[i].id || "";
      if (key) state.secSelfOf[key] = secs[i];
    }
    var out = [];
    stampWalk(document.body, state, 0, out);
    var t0 = {};
    for (var nid in state.textByNid) t0[nid] = state.textByNid[nid];
    return sleep(1500).then(function () {
      var deltas = [];
      for (var id in t0) {
        var el = state.elByNid[id];
        if (!el) continue;
        var t1 = "";
        try {
          t1 = (el.innerText || el.textContent || "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 120);
        } catch (e) {}
        if (t1 !== t0[id] && deltas.length < 2000) {
          deltas.push({ nid: Number(id), t0: t0[id], t1: t1 });
        }
      }
      return {
        elementGeometryMap: out,
        geometryTruncated: state.geometryTruncated === true,
        tickDeltas: deltas,
        viewport: { w: window.innerWidth, h: window.innerHeight },
      };
    });
  }

  // Region screenshot tiles via the service worker
  // (captureVisibleTab lives there). Best effort: no grant /
  // no SW answer → empty list, never a failed capture.
  function requestRegionTiles() {
    return new Promise(function (res) {
      var done = false;
      var finish = function (tiles) {
        if (!done) {
          done = true;
          res(tiles || []);
        }
      };
      try {
        chrome.runtime.sendMessage(
          { type: "CSP_CAPTURE_TILES", max: 6 },
          function (resp) {
            finish(resp && resp.ok ? resp.tiles : []);
          },
        );
        setTimeout(function () {
          finish([]);
        }, 8000);
      } catch (e) {
        finish([]);
      }
    });
  }

  // Build 47 (M4b): the dedicated countdown observation.
  // The 2.0 tick-delta derivation is blind to the classic
  // announcement-bar timer: the bar's container text is
  // sliced at 120 chars in the geometry map (the digits sit
  // past the slice), and the digit leaf nodes are bare
  // numbers with no colon for the TIMER pattern. The 1.12
  // sensor read the cluster directly; this restores that
  // observation as RAW data (samples, not a verdict): full
  // innerText of candidate elements at t0 and t0+1200ms,
  // plus bare-digit clusters joined from their parent.
  function observeCountdown() {
    var TIMER = /(\d{1,2}):(\d{2})(?::(\d{2}))?/;
    // Build 48 (B4): the unit-pair form — (number + unit)
    // groups in descending magnitude, prose allowed around
    // them. The Stepprs announcement bar is ONE leaf:
    // "CYBER WEEK SALE UP TO 60% OFF 10 HRS : 09 MIN : 47
    // SEC" — its digits never touch a colon, so the TIMER
    // pattern and the bare-digit cluster both missed it and
    // the 2.0.3 manifest still recorded countdown absent.
    var UNIT_PAIR = /(\d{1,3})\s*(hours?|hrs?|minutes?|mins?|seconds?|secs?|h|m|s)\b/gi;
    function unitPairs(text) {
      var pairs = [];
      var m;
      UNIT_PAIR.lastIndex = 0;
      while ((m = UNIT_PAIR.exec(text || "")) !== null) {
        var u = m[2].toLowerCase().charAt(0);
        pairs.push({
          v: parseInt(m[1], 10),
          rank: u === "h" ? 3 : u === "m" ? 2 : 1,
        });
      }
      if (pairs.length < 2) return null;
      for (var i = 1; i < pairs.length; i++) {
        if (pairs[i].rank >= pairs[i - 1].rank) return null;
      }
      return pairs;
    }
    function secondsOf(text) {
      var m = TIMER.exec(text || "");
      if (m) {
        var a = parseInt(m[1], 10);
        var b = parseInt(m[2], 10);
        var c = m[3] !== undefined ? parseInt(m[3], 10) : null;
        return c === null ? a * 60 + b : a * 3600 + b * 60 + c;
      }
      var pairs = unitPairs(text);
      if (!pairs) return null;
      var total = 0;
      for (var j = 0; j < pairs.length; j++) {
        total += pairs[j].v * (pairs[j].rank === 3 ? 3600 : pairs[j].rank === 2 ? 60 : 1);
      }
      return total;
    }
    function formatOf(text) {
      var m = TIMER.exec(text || "");
      if (m) return m[3] !== undefined ? "HH:MM:SS" : "MM:SS";
      var pairs = unitPairs(text);
      if (!pairs) return null;
      if (pairs[0].rank === 3) return pairs.length >= 3 ? "HH:MM:SS" : "HH:MM";
      return "MM:SS";
    }
    function hasTimer(text) {
      return TIMER.test(text || "") || unitPairs(text) !== null;
    }
    function readText(el) {
      try {
        return (el.innerText || el.textContent || "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 300);
      } catch (e) {
        return "";
      }
    }
    // Candidate elements: short own text carrying a timer
    // pattern, or a parent whose bare-digit children form
    // one (HH MM SS as separate nodes — the SBF bar shape).
    function candidates() {
      var out = [];
      var all;
      try {
        all = document.querySelectorAll("body *");
      } catch (e) {
        return out;
      }
      for (var i = 0; i < all.length && out.length < 6; i++) {
        var el = all[i];
        var t = readText(el);
        if (!t || t.length > 300) continue;
        if (hasTimer(t)) {
          // Leaf-most wins: skip ancestors whose text merely
          // CONTAINS a descendant candidate's timer.
          var hasChildTimer = false;
          try {
            var kids = el.querySelectorAll("*");
            for (var k = 0; k < kids.length; k++) {
              var kt = readText(kids[k]);
              if (kt && hasTimer(kt)) {
                hasChildTimer = true;
                break;
              }
            }
          } catch (e2) {}
          if (!hasChildTimer) out.push({ el: el, cluster: false });
          continue;
        }
        // Bare-digit cluster: 2-3 element children whose texts
        // are all 1-3 digit numbers.
        try {
          var ch = el.children || [];
          if (ch.length >= 2 && ch.length <= 4) {
            var parts = [];
            var ok = true;
            for (var j = 0; j < ch.length; j++) {
              var ct = readText(ch[j]);
              if (!/^\d{1,3}$/.test(ct)) {
                ok = false;
                break;
              }
              parts.push(ct);
            }
            if (ok && parts.length >= 2) {
              out.push({ el: el, cluster: true });
            }
          }
        } catch (e3) {}
      }
      return out;
    }
    function sampleOf(c) {
      if (!c.cluster) return readText(c.el);
      var parts = [];
      var ch = c.el.children || [];
      for (var j = 0; j < ch.length; j++) parts.push(readText(ch[j]));
      return parts.join(":");
    }
    var cands = candidates();
    if (cands.length === 0) {
      return Promise.resolve({
        present: false,
        textAt0: null,
        textAt1200: null,
        format: null,
        via: null,
        observedTick: false,
      });
    }
    var t0s = cands.map(sampleOf);
    return sleep(1200).then(function () {
      for (var i = 0; i < cands.length; i++) {
        var t1 = sampleOf(cands[i]);
        var s0 = secondsOf(t0s[i]);
        var s1 = secondsOf(t1);
        if (s0 !== null && s1 !== null) {
          return {
            present: true,
            textAt0: t0s[i],
            textAt1200: t1,
            format: formatOf(t0s[i]),
            via: "text-cluster",
            observedTick: s1 < s0,
          };
        }
      }
      // Presence proven by the timer-pattern text itself;
      // the tick was not observable in the window (the 1.12
      // marker path — judged on presence + format only).
      return {
        present: true,
        textAt0: t0s[0],
        textAt1200: sampleOf(cands[0]),
        format: formatOf(t0s[0]),
        via: "text-cluster",
        observedTick: false,
      };
    });
  }

  function captureNow() {
    return normalizeCurrency().then(function (capturedCurrency) {
      return captureWithCurrency(capturedCurrency);
    });
  }

  // -------------------------------------------------------------
  // BehaviorProbe 2.1 (Build 56, G-PROBE; Gemini round-1
  // verdict): a MINIMAL physical probe at the END of the
  // capture session — raw facts only, classification lives
  // app-side. Budget < 2.5s, no navigation, every state it
  // touches is restored (scroll position, disclosure rest
  // state, selected color). Exactly four measurements:
  //   1. video intrinsic dimensions (videoWidth/Height) —
  //      the geometry walk misses unloaded videos.
  //   2. Sticky checkpoint: is a bottom-anchored fixed bar
  //      visible at rest / after a scroll checkpoint?
  //   3. Disclosure 2-click: open item 1, open item 2 —
  //      did item 1 close (exclusive) or stay (independent)?
  //   4. Color fallback (ONLY when no variant JSON on the
  //      page carries featured_media): click a color
  //      swatch, record the gallery's main image after.
  // Any failure degrades to null fields — never a failed
  // capture.
  // -------------------------------------------------------------
  function captureBehaviorProbe() {
    var probe = {
      version: "2.1",
      videoDims: [],
      sticky: null,
      disclosure: null,
      colorFallback: null,
    };
    try {
      var vids = document.querySelectorAll("video");
      for (var i = 0; i < vids.length && probe.videoDims.length < 40; i++) {
        var v = vids[i];
        var src = v.currentSrc || v.getAttribute("src") || "";
        if (!src) {
          var so = v.querySelector("source");
          if (so) src = so.getAttribute("src") || "";
        }
        if (v.videoWidth > 0 && v.videoHeight > 0) {
          probe.videoDims.push({
            src: String(src).slice(0, 300),
            w: v.videoWidth,
            h: v.videoHeight,
          });
        }
      }
    } catch (e) {}
    var restY = window.scrollY || 0;
    var visOf = function (el) {
      if (!el) return null;
      var cs = window.getComputedStyle(el);
      var r = el.getBoundingClientRect();
      return {
        display: cs.display,
        visibility: cs.visibility,
        opacity: cs.opacity,
        transform: cs.transform,
        rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
      };
    };
    // --- disclosure group discovery (details groups first,
    // then aria-expanded toggle groups) ---
    var disc = null;
    try {
      var det = Array.prototype.slice.call(document.querySelectorAll("details"));
      if (det.length >= 2) {
        disc = {
          shape: "details",
          toggles: det.slice(0, 6).map(function (d) {
            return d.querySelector("summary");
          }),
          read: det.slice(0, 6).map(function (d) {
            return function () { return d.open === true; };
          }),
          count: det.length,
        };
      } else {
        var btns = Array.prototype.slice.call(
          document.querySelectorAll("[aria-expanded][aria-controls], button[aria-expanded]"),
        );
        if (btns.length >= 2) {
          disc = {
            shape: "aria",
            toggles: btns.slice(0, 6),
            read: btns.slice(0, 6).map(function (b) {
              return function () { return b.getAttribute("aria-expanded") === "true"; };
            }),
            count: btns.length,
          };
        }
      }
    } catch (e) {}
    var discPromise = Promise.resolve();
    if (disc && disc.toggles[0] && disc.toggles[1]) {
      var rest = disc.read.map(function (f) { return f(); });
      var afterFirst = null;
      var afterSecond = null;
      discPromise = sleep(60)
        .then(function () { disc.toggles[0].click(); return sleep(180); })
        .then(function () {
          afterFirst = disc.read.map(function (f) { return f(); });
          disc.toggles[1].click();
          return sleep(180);
        })
        .then(function () {
          afterSecond = disc.read.map(function (f) { return f(); });
          // restore: re-click whatever differs from rest,
          // second item first (exclusive groups settle).
          if (afterSecond[1] !== rest[1]) disc.toggles[1].click();
          return sleep(120);
        })
        .then(function () {
          var now = disc.read.map(function (f) { return f(); });
          if (now[0] !== rest[0]) disc.toggles[0].click();
          return sleep(60);
        })
        .then(function () {
          probe.disclosure = {
            shape: disc.shape,
            count: disc.count,
            restOpen: rest,
            afterFirstOpen: afterFirst,
            afterSecondOpen: afterSecond,
          };
        })
        .catch(function () {});
    }
    // Build 61 (Q4, Companion 2.2.0): the video
    // re-observation protocol. A "paused at rest" reading
    // for a video that was never in the viewport is
    // Chromium suspension, not a mode — before any fact is
    // allowed to say playingAtRest=false it must be
    // observed IN view: scrollIntoView(center) -> settle
    // 350ms -> sample -> 350ms -> sample -> restore the
    // reader's scroll. Facts stamped
    // inViewportAtObservation=true are the unconditional
    // oracle app-side (resolveVideoPlaybackMode).
    var videoRestPromise = (function () {
      var vids2 = Array.prototype.slice.call(document.querySelectorAll("video")).slice(0, 12);
      var chain = Promise.resolve();
      vids2.forEach(function (v, i) {
        chain = chain.then(function () {
          var r0 = v.getBoundingClientRect();
          var inView =
            r0.height > 0 &&
            r0.bottom > 0 &&
            r0.top < window.innerHeight &&
            r0.right > 0 &&
            r0.left < window.innerWidth;
          var sample = function () {
            return !v.paused && !v.ended && v.readyState >= 2;
          };
          if (inView) {
            videoRestStash[i] = { playingAtRest: sample(), inViewportAtObservation: true };
            return null;
          }
          try { v.scrollIntoView({ block: "center" }); } catch (e) {}
          var s1 = false;
          return sleep(350)
            .then(function () { s1 = sample(); return sleep(350); })
            .then(function () {
              videoRestStash[i] = {
                playingAtRest: s1 || sample(),
                inViewportAtObservation: true,
              };
            })
            .catch(function () {
              videoRestStash[i] = { playingAtRest: sample(), inViewportAtObservation: false };
            });
        });
      });
      return chain.then(function () {
        try { window.scrollTo(0, restY); } catch (e) {}
      });
    })();
    return videoRestPromise
      .then(function () { return discPromise; })
      .then(function () {
        // --- sticky checkpoint ---
        try {
          var cand =
            document.querySelector("sticky-atc, [data-sticky-atc], .sticky-atc, [class*='sticky-add-to-cart']") ||
            null;
          if (!cand) {
            var all = document.querySelectorAll("body *");
            for (var j = 0; j < all.length; j++) {
              var el = all[j];
              var cs2 = window.getComputedStyle(el);
              if (cs2.position !== "fixed") continue;
              var rr = el.getBoundingClientRect();
              if (rr.width >= window.innerWidth * 0.6 && rr.bottom >= window.innerHeight - 4 && rr.height >= 24) {
                cand = el;
                break;
              }
            }
          }
          if (cand) {
            var atRest = visOf(cand);
            var target = Math.min(900, Math.max(0, document.documentElement.scrollHeight - window.innerHeight));
            window.scrollTo(0, target);
            return sleep(380).then(function () {
              var afterScroll = visOf(cand);
              window.scrollTo(0, restY);
              probe.sticky = {
                tag: cand.tagName,
                cls: String(cand.className || "").slice(0, 120),
                atRest: atRest,
                afterScroll: afterScroll,
                checkpointY: target,
              };
            });
          }
        } catch (e) {}
        return null;
      })
      .then(function () {
        // --- color fallback (only when the page's JSON
        // carries no featured_media anywhere) ---
        try {
          var hasFeatured = false;
          var scripts = document.querySelectorAll('script[type="application/json"]');
          for (var k = 0; k < scripts.length; k++) {
            if ((scripts[k].textContent || "").indexOf("featured_media") >= 0) {
              hasFeatured = true;
              break;
            }
          }
          if (hasFeatured) return null;
          var sw = document.querySelectorAll(
            "[data-color-option], .swatch__item, label.swatch, .color-swatch, input[type='radio'][name*='olor']",
          );
          if (sw.length < 2) return null;
          var galleryImg = function () {
            var g =
              document.querySelector("media-gallery img, .product__media-item img, .product-media img") ||
              document.querySelector("main img");
            return g ? String(g.currentSrc || g.getAttribute("src") || "").slice(0, 300) : null;
          };
          var before = galleryImg();
          var targetSw = sw[1];
          var label = String(targetSw.getAttribute("data-color-option") || targetSw.textContent || "").trim().slice(0, 60);
          targetSw.click();
          return sleep(420).then(function () {
            var after = galleryImg();
            sw[0].click();
            probe.colorFallback = {
              label: label,
              gallerySrcBefore: before,
              gallerySrcAfter: after,
            };
          });
        } catch (e) {}
        return null;
      })
      .then(function () {
        try { window.scrollTo(0, restY); } catch (e) {}
        return probe;
      })
      .catch(function () {
        return probe;
      });
  }

  function captureWithCurrency(capturedCurrency) {
    var countdownPromise = observeCountdown();
    var ingestionPromise = captureIngestion();
    var galleryPromise = captureGallery();
    var probesPromise = captureLayoutProbes();
    return sleep(1200)
      .then(function () {
        return galleryPromise.then(function (gallery) {
          return probesPromise.then(function (layoutProbes) {
            return captureBundleBehavior().then(function (bundleBehavior) {
            return captureGeometry().then(function (geo) {
            return countdownPromise.then(function (countdownObs) {
            return ingestionPromise.then(function (ing) {
              return requestRegionTiles().then(function (tiles) {
            var prices = capturePrices();
            // Build 50 (B50-A1): the viewport is ALSO
            // stamped at the envelope's top level and a
            // zero read at geometry time (a prerendered or
            // not-yet-visible tab reads innerWidth 0) falls
            // back to a live read — the field must never
            // silently travel as 0/missing to the Vault gate.
            var vp = geo.viewport;
            if (!vp || !vp.w) {
              vp = { w: window.innerWidth, h: window.innerHeight };
            }
            var rawV2 = {
              schema: "CAPTURE_SCHEMA_V2",
              capturedCurrency: capturedCurrency,
              viewport: vp,
              elementGeometryMap: geo.elementGeometryMap,
              geometryTruncated: geo.geometryTruncated,
              tickDeltas: geo.tickDeltas,
              regionTiles: tiles,
              countdown: countdownObs,
              behaviorProbe: null,
              renderedHtml: ing.renderedHtml,
              htmlOversize: ing.htmlOversize === true,
              cssBundle: ing.resolvedStylesheets,
              shopifyProductJson: ing.sameOriginProductJs,
            };
            var stageAManifest = {
              url: window.location.href,
              capturedAt: new Date().toISOString(),
              source: "chrome-companion",
              schemaVersion: "2.0",
              companionVersion: COMPANION_VERSION,
              probeContractVersion: PROBE_CONTRACT_VERSION,
              transportVersion: "2.0",
              // CAPTURE_SCHEMA_V2 raw payload (Companion 2.0):
              // the parity fields are derived from it app-side.
              rawV2: rawV2,
              viewport: vp,
              renderedHtml: ing.renderedHtml,
              sameOriginProductJs: ing.sameOriginProductJs,
              resolvedStylesheets: ing.resolvedStylesheets,
              sourceMass: captureSourceMass(),
              videos: captureVideos(),
              videosScoped: null,
              semantics: null,
              countdown: countdownObs,
              behaviorProbe: null,
              gallery: gallery,
              accordions: {
                itemCount: captureAccordions().itemCount,
                initiallyOpenCount: captureAccordions().initiallyOpenCount,
                // Region identity is derived app-side from the
                // geometry map (the 1.x in-page scan is gone).
                regions: [],
              },
              priceSamples: prices.priceSamples,
              currencySymbol: prices.currencySymbol,
              priceFormat: prices.priceFormat,
              marqueePresent: captureMarquee().present,
              marqueeStrips: captureMarquee().strips,
              layoutProbes: layoutProbes,
              roleBoxes: [],
              selectedVariant: captureSelectedVariant(),
              bundleBehavior: bundleBehavior,
            };
            // Build 65 (WS4): Stage-A is LOCKED here — DOM,
            // CSS, geometry, product JSON and prices are
            // final, and the heartbeat says so BEFORE the
            // BehaviorProbe runs. The probe is Stage-B,
            // capped at 4s: a timeout ships the Stage-A
            // manifest flagged (timedOutProbes) instead of
            // losing the whole capture.
            captureHeartbeat("stage_a_locked");
            return Promise.race([
              captureBehaviorProbe(),
              sleep(4000).then(function () {
                return null;
              }),
            ]).then(function (behaviorProbe) {
              stageAManifest.behaviorProbe = behaviorProbe;
              if (stageAManifest.rawV2)
                stageAManifest.rawV2.behaviorProbe = behaviorProbe;
              if (!behaviorProbe)
                stageAManifest.timedOutProbes = ["behaviorProbe"];
              captureHeartbeat("manifest_ready");
              return stageAManifest;
            });
            });
            });
            });
            });
            });
          });
        });
      })
      .catch(function (err) {
        return {
          url: window.location.href,
          capturedAt: new Date().toISOString(),
          source: "chrome-companion",
          schemaVersion: "2.0",
          companionVersion: COMPANION_VERSION,
          probeContractVersion: PROBE_CONTRACT_VERSION,
        transportVersion: "2.0",
          rawV2: null,
          sourceMass: null,
          videos: [],
          videosScoped: null,
          semantics: null,
          countdown: { present: false, textAt0: null, textAt1200: null, format: null, via: null, observedTick: false },
          gallery: {
            present: false,
            slideCount: 0,
            clickChangesMedia: false,
            clickAttempted: false,
            sticky: false,
            countVia: "none",
          },
          accordions: { itemCount: 0, initiallyOpenCount: 0, regions: [] },
          priceSamples: [],
          currencySymbol: "",
          priceFormat: null,
          selectedVariant: null,
          bundleBehavior: { measured: false, themeOwned: false, appOwned: false, mainFollows: false, stickyFollows: false, showsTotal: false, totalLabel: "" },
          marqueePresent: false,
          marqueeStrips: [],
          layoutProbes: [],
          roleBoxes: [],
          renderedHtml: null,
          sameOriginProductJs: null,
          resolvedStylesheets: [],
          captureError: String((err && err.message) || err).slice(0, 300),
        };
      });
  }

  function scrollPass() {
    return new Promise(function (res) {
      try {
        var doc = document.documentElement;
        var H = Math.max(doc.scrollHeight || 0, document.body ? document.body.scrollHeight || 0 : 0);
        // Build 65 (WS4): scrollytelling fast-stride — a
        // page taller than 20 viewports (pinned/sticky
        // heroes unspooling over tens of thousands of px)
        // strides 3 checkpoints at a time with a shorter
        // settle; lazy loaders still fire on the jumps.
        var tall = H > window.innerHeight * 20;
        var step = Math.max(
          300,
          Math.floor(window.innerHeight * 0.9 * (tall ? 3 : 1)),
        );
        var y = 0;
        var steps = 0;
        window.scrollTo(0, 0);
        captureHeartbeat("scroll_progress");
        function next() {
          y += step;
          steps++;
          if (steps % 6 === 0) captureHeartbeat("scroll_progress");
          if (y < H && steps < 90) {
            window.scrollTo(0, y);
            setTimeout(next, tall ? 50 : 90);
          } else {
            window.scrollTo(0, 0);
            setTimeout(res, 150);
          }
        }
        setTimeout(next, 60);
      } catch (e) {
        res();
      }
    });
  }

  function countWordsOf(text) {
    var t = String(text || "").trim();
    if (!t) return 0;
    return t.split(/\s+/).filter(Boolean).length;
  }

  function isAppSlotEl(el) {
    var node = el;
    while (node && node !== document.body) {
      var id = node.id || "";
      var cls = typeof node.className === "string" ? node.className : "";
      if (/jdgm|judgeme|loox|okendo/i.test(id + " " + cls)) return true;
      node = node.parentElement;
    }
    return false;
  }

  // Detector-independent source totals (Directive 3.3),
  // measured on the live page: visible top-level <main>
  // sections >= 40px tall (app_slot subtrees excluded),
  // visible word mass, media >= 60x60, and <main>'s span.
  // Region ids use the server's selector convention (#id or
  // tag.firstClass) so the server can match them against its
  // coverage inventory.
  function captureSourceMass() {
    try {
      var main = document.querySelector("main") || document.body;
      var regionIds = [];
      var kids = main.children;
      for (var i = 0; i < kids.length; i++) {
        var el = kids[i];
        var cs = window.getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden") continue;
        var r = el.getBoundingClientRect();
        if (r.height < 40) continue;
        if (isAppSlotEl(el)) continue;
        if (el.id) regionIds.push("#" + el.id);
        else {
          var cls = typeof el.className === "string" ? el.className.trim().split(/\s+/)[0] : "";
          regionIds.push(el.tagName.toLowerCase() + (cls ? "." + cls : ""));
        }
      }
      var slotWords = 0;
      var slots = main.querySelectorAll(".jdgm-widget, #judgeme_product_reviews, .loox-reviews, [class*='okendo'], [id*='judgeme']");
      for (var s = 0; s < slots.length; s++) slotWords += countWordsOf(slots[s].innerText || "");
      var media = 0;
      var mediaEls = main.querySelectorAll("img, video");
      for (var k = 0; k < mediaEls.length; k++) {
        if (isAppSlotEl(mediaEls[k])) continue;
        var mr = mediaEls[k].getBoundingClientRect();
        if (mr.width >= 60 && mr.height >= 60) media++;
      }
      return {
        regionIds: regionIds,
        wordMass: Math.max(0, countWordsOf(main.innerText || "") - slotWords),
        mediaMass: media,
        spanY: Math.round(main.getBoundingClientRect().height),
      };
    } catch (e) {
      return null;
    }
  }

  function capture() {
    captureHeartbeat("window_open");
    var fontsReady = document.fonts
      ? Promise.race([
          document.fonts.ready,
          sleep(2500),
        ])
      : Promise.resolve();
    // Build 65 (WS4): the budget adapts to THIS page —
    // screens of scroll + section count — instead of the
    // fixed 45s that killed Mirel's cold paste twice.
    var docEl = document.documentElement;
    var pageH = Math.max(
      docEl ? docEl.scrollHeight || 0 : 0,
      document.body ? document.body.scrollHeight || 0 : 0,
    );
    var screens = Math.max(
      1,
      Math.ceil(pageH / Math.max(1, window.innerHeight || 900)),
    );
    var sections = 0;
    try {
      sections = document.querySelectorAll(
        "main > section, main > div, body > section",
      ).length;
    } catch (e) {}
    var budgetMs = adaptiveBudgetMs(screens, sections);
    var work = (function () {
      return scrollPass()
        .then(function () {
          return fontsReady;
        })
        .then(function () {
          captureHeartbeat("probing");
          return captureNow();
        })
        .catch(function () {
          return captureNow();
        });
    })();
    var timeout = sleep(budgetMs).then(function () {
      return {
        url: window.location.href,
        capturedAt: new Date().toISOString(),
        source: "chrome-companion",
        schemaVersion: "2.0",
        companionVersion: COMPANION_VERSION,
        probeContractVersion: PROBE_CONTRACT_VERSION,
        transportVersion: "2.0",
        captureError:
          "TIMEOUT_STAGE_A: capture exceeded adaptive budget " +
          Math.round(budgetMs / 1000) +
          "s (screens=" +
          screens +
          ", sections=" +
          sections +
          ")",
        rawV2: null,
      };
    });
    return Promise.race([work, timeout]);
  }

  chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (msg && msg.type === "csp-capture-behavior") {
      capture().then(function (manifest) {
        sendResponse({ ok: true, manifest: manifest });
      });
      return true; // giữ kênh mở cho phản hồi bất đồng bộ
    }
    return false;
  });
})();
