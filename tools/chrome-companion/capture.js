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
  var COMPANION_VERSION = "1.15.0";
  var PROBE_CONTRACT_VERSION = "2.0";

  function sleep(ms) {
    return new Promise(function (res) {
      setTimeout(res, ms);
    });
  }

  function timerFormatOf(text) {
    if (!text) return null;
    var t = String(text).trim();
    var colon = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(t);
    if (colon) return colon[3] !== undefined ? "HH:MM:SS" : "MM:SS";
    if (/\d{1,2}\s*(h|hr|hrs|hour|giờ)/i.test(t) && /\d{1,2}\s*(m|min|phút)/i.test(t)) {
      return /\d{1,2}\s*(s|sec|giây)/i.test(t) ? "HH:MM:SS" : "HH:MM";
    }
    if (/\d{1,2}:\d{2}/.test(t)) return "MM:SS";
    return null;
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

  function findCountdown() {
    var re = /^\s*(\d{1,2}:)?\d{2}:\d{2}\s*$/;
    var all = Array.prototype.slice.call(document.querySelectorAll("body *"));
    var leaf = null;
    for (var i = 0; i < all.length; i++) {
      if (all[i].children.length === 0 && re.test(all[i].textContent || "")) {
        leaf = all[i];
        break;
      }
    }
    var container =
      document.querySelector(
        "[data-countdown], [id*='countdown' i], [class*='countdown' i]",
      ) ||
      all
        .filter(function (e) {
          var t = e.textContent || "";
          return /\d{1,2}:\d{2}/.test(t) && t.trim().length < 120;
        })
        .sort(function (a, b) {
          return (a.textContent || "").length - (b.textContent || "").length;
        })[0];
    return leaf || container || null;
  }

  function captureVideos() {
    return Array.prototype.slice
      .call(document.querySelectorAll("video"))
      .map(function (v) {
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
        return {
          playing: !v.paused && !v.ended && v.readyState >= 2,
          muted: !!v.muted,
          hasProgressBar: !!v.controls || !!customChrome,
          hasVolumeControl: !!v.controls || !!volumeChrome,
          startsWithSound: !v.muted && !v.paused,
        };
      });
  }

  function captureGallery() {
    var result = {
      present: false,
      slideCount: 0,
      clickChangesMedia: false,
      sticky: false,
      thumbnails: false,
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
      var scope = null;
      if (main) {
        var up = main;
        for (var i = 0; i < 6 && up; i++) {
          up = up.parentElement;
          if (
            up &&
            (up.querySelectorAll(SLIDE_SEL).length >= 2 ||
              up.querySelectorAll(DOT_SEL).length >= 2)
          ) {
            scope = up;
            break;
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
      var root = scope || document;
      var dots = Array.prototype.slice.call(root.querySelectorAll(DOT_SEL));
      var slides = root.querySelectorAll(SLIDE_SEL);
      result.slideCount = Math.max(dots.length, slides.length);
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
        var before = main.currentSrc || main.getAttribute("src") || "";
        dots[1].click();
        return sleep(600).then(function () {
          var after = main.currentSrc || main.getAttribute("src") || "";
          result.clickChangesMedia = after !== before;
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
    var bodyText = String((document.body && document.body.innerText) || "");
    var re = /[₫$€£¥₹₽₩]\s?\d[\d.,]*|\d[\d.,]*\s?[₫$€£¥₹₽₩]/g;
    var seen = {};
    var samples = [];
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
      var text = String(el.textContent || "").replace(/\s+/g, " ").trim();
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
          parts.push(String(items[i].textContent || "").replace(/\s+/g, " ").trim());
        }
        sample = parts.join(" • ");
      } else {
        sample = text;
      }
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
  function rbRect(el) {
    var r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  }
  function rbVisible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    var cs = window.getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden";
  }
  function rbHasBoxStyle(el) {
    var cs = window.getComputedStyle(el);
    if (cs.backgroundColor && cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== "transparent") return true;
    if (parseFloat(cs.borderTopWidth) >= 1 || parseFloat(cs.borderLeftWidth) >= 1) return true;
    if (cs.overflow === "hidden" || cs.overflowX === "hidden" || cs.overflow === "clip" || cs.overflowX === "clip") return true;
    return false;
  }
  function rbIsMultiColRow(el) {
    var cs = window.getComputedStyle(el);
    if (cs.display !== "flex" && cs.display !== "grid") return false;
    var er = rbRect(el);
    var wide = 0;
    for (var i = 0; i < el.children.length; i++) {
      if (rbVisible(el.children[i]) && rbRect(el.children[i]).width >= er.width * 0.22) wide++;
    }
    return wide >= 2;
  }
  function rbFrameOf(content, sec) {
    var frame = content;
    var node = content.parentElement;
    while (node && node !== sec && sec.contains(node)) {
      var nr = rbRect(node);
      var cr = rbRect(content);
      if (rbIsMultiColRow(node)) {
        var parent = node.parentElement;
        if (parent && sec.contains(parent)) {
          var pr = rbRect(parent);
          var pcs = window.getComputedStyle(parent);
          if ((pcs.overflow === "hidden" || pcs.overflowX === "hidden" || pcs.overflow === "clip") && pr.width > cr.width * 1.1) {
            frame = parent;
          }
        }
        break;
      }
      if (nr.width <= cr.width * 1.1) {
        frame = node;
        node = node.parentElement;
        continue;
      }
      if (rbHasBoxStyle(node)) frame = node;
      break;
    }
    return frame;
  }
  function rbLargestMedia(sec) {
    var els = sec.querySelectorAll("img,video");
    var best = null;
    var bestArea = 0;
    for (var i = 0; i < els.length; i++) {
      if (!rbVisible(els[i])) continue;
      var r = rbRect(els[i]);
      var a = r.width * r.height;
      if (a > bestArea) { bestArea = a; best = els[i]; }
    }
    return best;
  }
  function rbTwoColRow(sec) {
    var level = [sec];
    for (var depth = 0; depth <= 4; depth++) {
      var next = [];
      for (var i = 0; i < level.length; i++) {
        var el = level[i];
        var cs = window.getComputedStyle(el);
        if ((cs.display === "flex" || cs.display === "grid") && el.children.length >= 2) {
          var er = rbRect(el);
          var kids = [];
          for (var k = 0; k < el.children.length; k++) {
            var c = el.children[k];
            if (rbVisible(c)) {
              var cr = rbRect(c);
              if (cr.width >= er.width * 0.22 && cr.height >= 40) kids.push(c);
            }
          }
          if (kids.length === 2) {
            var a = rbRect(kids[0]);
            var b = rbRect(kids[1]);
            if (Math.abs(a.top - b.top) < Math.min(a.height, b.height) * 0.5) return kids;
          }
        }
        for (var k2 = 0; k2 < el.children.length; k2++) next.push(el.children[k2]);
      }
      level = next;
    }
    return null;
  }
  function captureRoleBoxes() {
    try {
      var vw = window.innerWidth || 0;
      var main = document.querySelector("main") || document.body;
      var out = [];
      for (var s = 0; s < main.children.length; s++) {
        var sec = main.children[s];
        if (!rbVisible(sec)) continue;
        var sr = rbRect(sec);
        if (sr.width < 40 || sr.height < 40) continue;
        var headingEl = null;
        var hs = sec.querySelectorAll("h1,h2,h3");
        // Shared heading pick mirror (rolebox.ts headingOf,
        // Handoff 3A): skip offscreen-horizontal (negative-x
        // carousel slides), aria-hidden and loop-clone headings.
        for (var hi = 0; hi < hs.length; hi++) {
          var hcand = hs[hi];
          if (!rbVisible(hcand)) continue;
          var hr = rbRect(hcand);
          if (vw > 0 && (hr.right <= 0 || hr.left >= vw)) continue;
          var hHidden = false;
          var hn = hcand;
          while (hn && hn !== sec) {
            if (hn.getAttribute && hn.getAttribute("aria-hidden") === "true") { hHidden = true; break; }
            var hcn = String(hn.className || "");
            if ((" " + hcn + " ").indexOf(" swiper-slide-duplicate ") >= 0 || (" " + hcn + " ").indexOf(" slick-cloned ") >= 0) { hHidden = true; break; }
            hn = hn.parentElement;
          }
          if (hHidden) continue;
          headingEl = hcand;
          break;
        }
        var headingHash = headingEl ? headingHashOf(headingEl.textContent || "") : "";
        var sectionId = "";
        var node = sec;
        while (node && node !== document.body) {
          if (node.id && node.id.indexOf("shopify-section-") === 0) { sectionId = node.id.slice("shopify-section-".length); break; }
          node = node.parentElement;
        }
        var rb = {
          key: sectionId || headingHash || "idx:" + s,
          headingHash: headingHash,
          viewportWidth: vw,
          moduleAR: sr.height / sr.width,
        };
        if (sectionId) rb.sectionId = sectionId;
        // App-slot signature mirror (rolebox.ts, Handoff 3A).
        try {
          var ownSig = (String(sec.id || "") + " " + String(sec.className || "")).toLowerCase();
          if (
            /jdgm|judgeme|loox|okendo|stamped|yotpo/.test(ownSig) ||
            sec.querySelector('[class*="jdgm" i],[id*="jdgm" i],[class*="judgeme" i],[class*="loox" i],[id*="loox" i],[class*="okendo" i],[class*="stamped" i],[class*="yotpo" i],[data-app-slot]')
          ) {
            rb.appSlot = true;
          }
        } catch (e) { /* best-effort */ }
        function norm(r) {
          return { x: (r.left - sr.left) / sr.width, y: (r.top - sr.top) / sr.height, w: r.width / sr.width, h: r.height / sr.height };
        }
        var content = rbLargestMedia(sec);
        var frameR = null;
        if (content) {
          var frame = rbFrameOf(content, sec);
          var cr = rbRect(content);
          frameR = rbRect(frame);
          var natural = content.naturalWidth && content.naturalHeight ? content.naturalWidth / content.naturalHeight : content.videoWidth && content.videoHeight ? content.videoWidth / content.videoHeight : cr.width / cr.height;
          rb.media = {
            fillH: cr.height / frameR.height,
            fillW: cr.width / frameR.width,
            frameAR: frameR.width / frameR.height,
            contentAR: cr.width / cr.height,
            naturalAR: natural,
            yOff: (cr.top - frameR.top) / frameR.height,
            frameX: (frameR.left - sr.left) / sr.width,
            frameW: frameR.width / sr.width,
          };
        }
        var cols = rbTwoColRow(sec);
        if (cols) {
          var boxes = [];
          for (var ci = 0; ci < cols.length; ci++) boxes.push(norm(rbRect(cols[ci])));
          var ratio = null;
          if (content) {
            var mediaCol = null;
            var textCol = null;
            for (var cj = 0; cj < cols.length; cj++) {
              if (cols[cj].contains(content)) mediaCol = cols[cj]; else textCol = cols[cj];
            }
            if (mediaCol && textCol) ratio = rbRect(mediaCol).height / rbRect(textCol).height;
          }
          rb.columns = { boxes: boxes, mediaTextHRatio: ratio };
        }
        if (content && frameR) {
          var itemSubtree = [];
          var allMedia = sec.querySelectorAll("img,video");
          for (var mi = 0; mi < allMedia.length; mi++) {
            var mn = allMedia[mi].parentElement;
            while (mn && mn !== frame && mn !== sec) {
              if (itemSubtree.indexOf(mn) === -1) itemSubtree.push(mn);
              mn = mn.parentElement;
            }
          }
          var bandTop = frameR.top - frameR.height * 0.1;
          var bandBottom = frameR.bottom + frameR.height * 0.1;
          var extLeft = frameR.left - frameR.width * 0.1;
          var extRight = frameR.right + frameR.width * 0.1;
          var btns = sec.querySelectorAll("button,[role='button']");
          var cands = [];
          for (var bi = 0; bi < btns.length; bi++) {
            if (!rbVisible(btns[bi])) continue;
            var inItem = false;
            var bn = btns[bi];
            while (bn && bn !== sec) {
              if (itemSubtree.indexOf(bn) !== -1) { inItem = true; break; }
              bn = bn.parentElement;
            }
            if (inItem) continue;
            var br = rbRect(btns[bi]);
            var cx = br.left + br.width / 2;
            var cy = br.top + br.height / 2;
            if (cy < bandTop || cy > bandBottom) continue;
            if (cx < extLeft || cx > extRight) continue;
            cands.push({ cx: cx, cy: cy });
          }
          if (cands.length >= 2) {
            cands.sort(function (a, b) { return a.cx - b.cx; });
            var prev = cands[0];
            var nextB = cands[cands.length - 1];
            if (nextB.cx - prev.cx > sr.width * 0.1) {
              rb.nav = {
                prevCx: (prev.cx - sr.left) / sr.width,
                nextCx: (nextB.cx - sr.left) / sr.width,
                span: (nextB.cx - prev.cx) / sr.width,
                cy: (prev.cy - sr.top) / sr.height,
              };
            }
          }
        }
        var containers = sec.querySelectorAll("div,ul,ol");
        for (var ii = 0; ii < containers.length; ii++) {
          var cont = containers[ii];
          if (!rbVisible(cont) || cont.children.length < 3) continue;
          var kids = [];
          for (var kk = 0; kk < cont.children.length; kk++) if (rbVisible(cont.children[kk])) kids.push(cont.children[kk]);
          if (kids.length < 3) continue;
          var widths = kids.map(function (k) { return rbRect(k).width; }).sort(function (a, b) { return a - b; });
          var med = widths[Math.floor(widths.length / 2)];
          if (med < 30) continue;
          var similar = kids.filter(function (k) { return Math.abs(rbRect(k).width - med) / med < 0.3; });
          if (similar.length < 3) continue;
          var count = 0;
          for (var k3 = 0; k3 < similar.length; k3++) {
            var kr = rbRect(similar[k3]);
            if (kr.right > sr.left + 4 && kr.left < sr.right - 4) count++;
          }
          var first = norm(rbRect(similar[0]));
          rb.items = { count: count, axis: "x", w: first.w, h: first.h };
          break;
        }
        if (headingEl) {
          var hb = norm(rbRect(headingEl));
          rb.heading = { x: hb.x, y: hb.y, w: hb.w };
        }
        var ctas = sec.querySelectorAll("a,button,input");
        // Primary-CTA pick mirror (rolebox.ts, Handoff 3A
        // shared semantics): (1) visible /cart/add form submit
        // or [name="add"]; (2) conversion-named control;
        // (3) first-big fallback. Swatches, quantity steppers,
        // SIZE CHART triggers and express-checkout rails are
        // excluded at every step.
        function rbCtaExcluded(el2) {
          var txt3 = String(el2.textContent || "").trim();
          var label3 = (String((el2.getAttribute && el2.getAttribute("aria-label")) || "") + " " + String((el2.getAttribute && el2.getAttribute("name")) || "") + " " + txt3).toLowerCase();
          if (el2.getAttribute && (el2.getAttribute("data-color-option") || el2.getAttribute("data-size-option") || el2.getAttribute("data-swatch"))) return true;
          if (txt3 === "+" || txt3 === "-" || txt3 === "−" || /quantity|increase|decrease/.test(label3)) return true;
          if (/size chart|size guide/.test(label3)) return true;
          if (/shop pay|paypal|apple pay|g pay/.test(label3)) return true;
          var n3 = el2;
          while (n3 && n3 !== sec) {
            var sig3 = (String((n3.getAttribute && n3.getAttribute("id")) || "") + " " + String(n3.className || "")).toLowerCase();
            if (/shopify-payment-button|dynamic-checkout|swatch/.test(sig3)) return true;
            n3 = n3.parentElement;
          }
          return false;
        }
        function rbCtaUsable(el2) {
          if (!rbVisible(el2) || el2.disabled || rbCtaExcluded(el2)) return false;
          if (content) {
            var rr = rbRect(el2);
            var cc = rbRect(content);
            if (rr.left >= cc.left - 2 && rr.right <= cc.right + 2 && rr.top >= cc.top - 2 && rr.bottom <= cc.bottom + 2) return false;
          }
          return true;
        }
        var ctaPick = null;
        for (var t1 = 0; t1 < ctas.length && !ctaPick; t1++) {
          var e1 = ctas[t1];
          if (!rbCtaUsable(e1)) continue;
          var f1 = null;
          var n1 = e1;
          while (n1 && n1 !== sec) {
            if (String(n1.tagName || "") === "FORM" && String((n1.getAttribute && n1.getAttribute("action")) || "").indexOf("/cart/add") >= 0) { f1 = n1; break; }
            n1 = n1.parentElement;
          }
          var ty1 = String((e1.getAttribute && e1.getAttribute("type")) || "").toLowerCase();
          if (f1 && (String((e1.getAttribute && e1.getAttribute("name")) || "") === "add" || ty1 === "submit" || ty1 === "")) ctaPick = e1;
        }
        if (!ctaPick) {
          for (var t2 = 0; t2 < ctas.length && !ctaPick; t2++) {
            var e2 = ctas[t2];
            if (rbCtaUsable(e2) && String((e2.getAttribute && e2.getAttribute("name")) || "") === "add") ctaPick = e2;
          }
        }
        if (!ctaPick) {
          for (var t3 = 0; t3 < ctas.length && !ctaPick; t3++) {
            var e3 = ctas[t3];
            if (rbCtaUsable(e3) && /add to cart|buy now/i.test(String(e3.textContent || ""))) ctaPick = e3;
          }
        }
        if (!ctaPick) {
          for (var t4 = 0; t4 < ctas.length && !ctaPick; t4++) {
            var e4 = ctas[t4];
            if (!rbVisible(e4) || rbCtaExcluded(e4)) continue;
            var r4 = rbRect(e4);
            if (r4.width * r4.height < 1500) continue;
            if (String(e4.textContent || "").trim().length < 2) continue;
            if (content) {
              var c4 = rbRect(content);
              if (r4.left >= c4.left - 2 && r4.right <= c4.right + 2 && r4.top >= c4.top - 2 && r4.bottom <= c4.bottom + 2) continue;
            }
            ctaPick = e4;
          }
        }
        if (ctaPick) {
          var cb = norm(rbRect(ctaPick));
          rb.cta = { x: cb.x, y: cb.y, w: cb.w };
        }
        out.push(rb);
        if (out.length >= 24) break;
      }
      return out;
    } catch (e) {
      return [];
    }
  }

  // Selected variant (Reset 2B item 1, Companion 1.10.0): the
  // buy box's OBSERVED initial selection — a checked variant
  // radio or the selected option of a variant <select>, read
  // from the live DOM (never inferred from option order).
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
        clickables[1].click();
        setTimeout(function () {
          var after = { main: priceTextOf(mainEl), sticky: priceTextOf(stickyEl) };
          clickables[0].click();
          resolve({
            measured: true,
            themeOwned: !appOwned,
            appOwned: appOwned,
            totalLabel: totalLabel,
            mainFollows: !!before.main && !!after.main && before.main !== after.main,
            stickyFollows: !!before.sticky && !!after.sticky && before.sticky !== after.sticky,
            showsTotal: totalBefore === "yes",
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

  function timerClustersOf(text) {
    var t = String(text || "");
    var found = [];
    var masked = [];
    function overlaps(a, b) {
      for (var i = 0; i < masked.length; i++) if (a < masked[i][1] && b > masked[i][0]) return true;
      return false;
    }
    var m;
    var unitRe = /(\d{1,3})\s*(?:hrs?|hours?|h)\s*:?\s*(\d{1,2})\s*(?:mins?|m)\s*:?\s*(\d{1,2})\s*(?:secs?|s)?/gi;
    while ((m = unitRe.exec(t))) {
      found.push({ at: m.index, raw: m[0].trim(), seconds: Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]), format: "HH:MM:SS" });
      masked.push([m.index, m.index + m[0].length]);
    }
    var hmsRe = /(\d{1,3})\s*:\s*(\d{2})\s*:\s*(\d{2})/g;
    while ((m = hmsRe.exec(t))) {
      if (overlaps(m.index, m.index + m[0].length)) continue;
      found.push({ at: m.index, raw: m[0].trim(), seconds: Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]), format: "HH:MM:SS" });
      masked.push([m.index, m.index + m[0].length]);
    }
    var msRe = /(\d{1,2})\s*:\s*(\d{2})/g;
    while ((m = msRe.exec(t))) {
      if (overlaps(m.index, m.index + m[0].length)) continue;
      found.push({ at: m.index, raw: m[0].trim(), seconds: Number(m[1]) * 60 + Number(m[2]), format: "MM:SS" });
      masked.push([m.index, m.index + m[0].length]);
    }
    found.sort(function (a, b) { return a.at - b.at; });
    return found;
  }

  function timerDecreasedPair(text0, text1) {
    var a = timerClustersOf(text0);
    var b = timerClustersOf(text1);
    var n = Math.min(a.length, b.length);
    for (var i = 0; i < n; i++) {
      if (a[i].format === b[i].format && b[i].seconds < a[i].seconds) return { a: a[i], b: b[i] };
    }
    return null;
  }

  function collectBodyText() {
    var parts = [];
    try {
      parts.push(String((document.body && document.body.innerText) || ""));
    } catch (e) { /* innerText unavailable */ }
    try {
      var all = document.querySelectorAll("*");
      for (var i = 0; i < all.length; i++) {
        var sr = all[i].shadowRoot;
        if (sr) parts.push(String(sr.textContent || ""));
        if (parts.join(" ").length > 120000) break;
      }
    } catch (e) { /* shadow walk is best-effort */ }
    return parts.join(" ").slice(0, 160000);
  }

  // Countdown capture, redone (Handoff 3A): the Stepprs timer
  // lives in an announcement bar whose digits are split across
  // unit-word spans ("18 Hrs : 36 Min : 07 Sec") — the element
  // search missed it in three consecutive reports. Element
  // path first (unchanged semantics); then BODY-TEXT cluster
  // sampling: after the scroll pass, back to the top, two
  // samples 1500ms apart over document.body (header /
  // announcement / promo bars + open shadow roots included);
  // a decreasing timer cluster proves presence + tick.
  function captureCountdown() {
    return new Promise(function (resolve) {
      function done(v) { resolve(v); }
      try {
        window.scrollTo(0, 0);
        var el = findCountdown();
        var elText0 = null;
        if (el) {
          el.setAttribute("data-csp-companion-countdown", "1");
          elText0 = String(el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 80);
        }
        sleep(300).then(function () {
          var bodyText0 = collectBodyText();
          return sleep(1500).then(function () {
            var el2 = document.querySelector("[data-csp-companion-countdown='1']");
            var elText1 = el2 ? String(el2.textContent || "").trim().replace(/\s+/g, " ").slice(0, 80) : null;
            if (el && elText0) {
              done({
                present: true,
                textAt0: elText0,
                textAt1200: elText1,
                format: timerFormatOf(elText0),
                via: "element",
                observedTick: elText1 !== null && elText1 !== elText0,
              });
              return;
            }
            var bodyText1 = collectBodyText();
            var pair = timerDecreasedPair(bodyText0, bodyText1);
            if (pair) {
              done({
                present: true,
                textAt0: pair.a.raw,
                textAt1200: pair.b.raw,
                format: pair.a.format,
                via: "text-cluster",
                observedTick: true,
              });
              return;
            }
            var clusters = timerClustersOf(bodyText0);
            var first = null;
            for (var i = 0; i < clusters.length; i++) if (clusters[i].format === "HH:MM:SS") { first = clusters[i]; break; }
            if (!first && clusters.length) first = clusters[0];
            if (first) {
              // Marker path: a timer-shaped cluster exists but
              // did not decrease inside the sample window (its
              // period may exceed 1.5s) — presence is proven,
              // the tick is honestly unobserved.
              done({
                present: true,
                textAt0: first.raw,
                textAt1200: first.raw,
                format: first.format,
                via: "marker",
                observedTick: false,
              });
              return;
            }
            done({ present: false, textAt0: null, textAt1200: null, format: null, via: null, observedTick: false });
          });
        });
      } catch (e) {
        done({ present: false, textAt0: null, textAt1200: null, format: null, via: null, observedTick: false });
      }
    });
  }

  // ES5 mirror of parityProbeScan (mode "source").
  function captureParityScan() {
    var root = document;
    function cls(el) {
      try { return String((el && (typeof el.className === "string" ? el.className : el.getAttribute ? el.getAttribute("class") || "" : "")) || ""); } catch (e) { return ""; }
    }
    function hasC(el, token) { return (" " + cls(el) + " ").indexOf(" " + token + " ") >= 0; }
    function attr(el, name) {
      try { return String((el && el.getAttribute && el.getAttribute(name)) || ""); } catch (e) { return ""; }
    }
    function vis(el) {
      if (!el || !el.getBoundingClientRect) return false;
      var r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false;
      try {
        var cs = window.getComputedStyle(el);
        return cs.display !== "none" && cs.visibility !== "hidden";
      } catch (e) { return true; }
    }
    function walk(node, fn) {
      var kids = (node && node.children) || [];
      for (var i = 0; i < kids.length; i++) { fn(kids[i]); walk(kids[i], fn); }
    }
    function closestUp(el, pred) {
      var n = el;
      while (n) { if (pred(n)) return n; n = n.parentElement; }
      return null;
    }
    function loopClone(el) {
      return !!closestUp(el, function (n) { return hasC(n, "swiper-slide-duplicate") || hasC(n, "slick-cloned") || attr(n, "data-clone") !== ""; });
    }
    function appSlot(el) {
      return !!closestUp(el, function (n) {
        var sig = (attr(n, "id") + " " + cls(n)).toLowerCase();
        return /jdgm|judgeme|loox|okendo|stamped|yotpo/.test(sig) || attr(n, "data-app-slot") !== "";
      });
    }
    function normUrl(u) {
      var s = String(u || "").trim();
      if (s.indexOf("//") === 0) s = "https:" + s;
      var cut = s.search(/[?#]/);
      if (cut > 0) s = s.slice(0, cut);
      return s;
    }
    function regionKeyOf(el) {
      var s = closestUp(el, function (n) { return attr(n, "id").indexOf("shopify-section-") === 0; });
      return s ? attr(s, "id").slice("shopify-section-".length) : "(no-section)";
    }
    function regionElOf(el) {
      return closestUp(el, function (n) { return attr(n, "id").indexOf("shopify-section-") === 0; });
    }
    function bestMediaUrl(el) {
      var tag = String(el.tagName || "");
      if (tag === "IMG") {
        var srcA = attr(el, "src");
        if (!srcA || srcA.indexOf("data:") === 0) {
          var lazy = attr(el, "data-src") || attr(el, "data-original") || attr(el, "data-lazy-src");
          if (lazy) return normUrl(lazy);
        }
        return normUrl(srcA);
      }
      if (tag === "VIDEO") return normUrl(attr(el, "src") || el.currentSrc || attr(el, "poster"));
      return "";
    }
    function firstMediaUrl(el) {
      var url = bestMediaUrl(el);
      if (url) return url;
      walk(el, function (d) {
        if (url) return;
        var u = bestMediaUrl(d);
        if (u) url = u;
      });
      return url;
    }
    function distinctMediaCount(scope) {
      var seen = {};
      var n = 0;
      walk(scope, function (el) {
        var tag = String(el.tagName || "");
        if (tag !== "IMG" && tag !== "VIDEO") return;
        if (loopClone(el)) return;
        var u = bestMediaUrl(el);
        if (!u || seen[u]) return;
        seen[u] = true;
        n++;
      });
      return n;
    }
    function sectionAncestorOf(el) {
      return closestUp(el, function (n) {
        return String(n.tagName || "") === "SECTION" || attr(n, "id").indexOf("shopify-section-") === 0 || attr(n, "data-csp-module") !== "";
      });
    }
    function buyBoxRoot() {
      // Handoff 3B (Việc 4a mirror of parity-probes.ts): among
      // ALL /cart/add forms pick the section ancestor holding
      // the most DISTINCT media URLs; fallbacks: first form's
      // section, the CTA's section, the legacy media climb.
      var forms = [];
      walk(root, function (el) {
        if (String(el.tagName || "") === "FORM" && attr(el, "action").indexOf("/cart/add") >= 0) forms.push(el);
      });
      var best = null;
      var bestScore = -1;
      var seenSections = [];
      for (var fi = 0; fi < forms.length; fi++) {
        var sec = sectionAncestorOf(forms[fi]);
        if (!sec || seenSections.indexOf(sec) >= 0) continue;
        seenSections.push(sec);
        var score = distinctMediaCount(sec);
        if (score > bestScore) { bestScore = score; best = sec; }
      }
      if (best) return best;
      var anchor = forms.length ? forms[0] : null;
      if (!anchor) {
        walk(root, function (el) {
          if (anchor) return;
          var tag = String(el.tagName || "");
          if ((tag === "BUTTON" || tag === "A") && /add to cart|buy now/i.test(String(el.textContent || "")) && vis(el)) anchor = el;
        });
      }
      if (!anchor) return null;
      var secOfAnchor = sectionAncestorOf(anchor);
      if (secOfAnchor) return secOfAnchor;
      var node = anchor;
      for (var up = 0; up < 12 && node; up++) {
        node = node.parentElement;
        if (!node) break;
        var media = 0;
        walk(node, function (el) {
          var tag = String(el.tagName || "");
          if (tag === "IMG" || tag === "VIDEO") media++;
        });
        if (media >= 4) return node;
      }
      return null;
    }
    function galleryCount(scope) {
      if (!scope) return { count: 0, via: "none" };
      var dots = 0;
      walk(scope, function (el) {
        if (loopClone(el)) return;
        var tag = String(el.tagName || "");
        var isDot = attr(el, "data-gallery-dot") !== "" || hasC(el, "splide__pagination__page") || hasC(el, "swiper-pagination-bullet") || (tag === "BUTTON" && !!closestUp(el, function (n) { return /pagination/i.test(cls(n)); }));
        if (isDot) {
          try { if (window.getComputedStyle(el).display === "none") return; } catch (e) { /* count it */ }
          dots++;
        }
      });
      if (dots >= 2) return { count: dots, via: "dots" };
      // Leaf-most slides (3B mirror): /slide/i matches
      // containers too; a slide element with no slide-matching
      // descendant is a real slide, deduped by media URL.
      var slideEls = [];
      walk(scope, function (el) {
        if (loopClone(el)) return;
        var tag = String(el.tagName || "");
        if (/slide/i.test(cls(el)) || attr(el, "data-slide") !== "" || tag === "SWIPER-SLIDE") slideEls.push(el);
      });
      var seen = {};
      var slides = 0;
      for (var si2 = 0; si2 < slideEls.length; si2++) {
        var el2 = slideEls[si2];
        var hasDesc = false;
        walk(el2, function (d) { if (d !== el2 && slideEls.indexOf(d) >= 0) hasDesc = true; });
        if (hasDesc) continue;
        var key = firstMediaUrl(el2) || "el:" + slides;
        if (seen[key]) continue;
        seen[key] = true;
        slides++;
      }
      if (slides >= 2) return { count: slides, via: "slides" };
      // Media-column fallback: largest image in scope, climb
      // to the direct child of scope, count distinct media.
      var biggest = null;
      var biggestArea = 0;
      walk(scope, function (el) {
        if (String(el.tagName || "") !== "IMG" || loopClone(el)) return;
        try {
          var r = el.getBoundingClientRect();
          if (r.width >= 40 && r.height >= 40 && r.width * r.height > biggestArea) { biggestArea = r.width * r.height; biggest = el; }
        } catch (e) { /* no layout */ }
      });
      if (biggest) {
        var col = biggest;
        while (col.parentElement && col.parentElement !== scope) col = col.parentElement;
        if (String(col.tagName || "") === "IMG" || String(col.tagName || "") === "VIDEO") col = scope;
        var n = distinctMediaCount(col);
        if (n >= 2) return { count: n, via: "media" };
      }
      return { count: slides, via: slides > 0 ? "slides" : "none" };
    }
    function inChrome(el) {
      return !!closestUp(el, function (n) {
        var t = String(n.tagName || "");
        return t === "HEADER" || t === "FOOTER" || t === "NAV";
      });
    }
    function accordionRegions() {
      // Per-(region, kind) counting (3B mirror): dominant
      // pattern per region (details when any exist, else
      // aria), each item classified faq (region heading says
      // FAQ, or its own summary ends with "?") or disclosure;
      // theme chrome (header/footer/nav) is out of scope.
      var byRegion = {};
      function recOf(el) {
        var key = regionKeyOf(el);
        var rec = byRegion[key];
        if (!rec) {
          rec = byRegion[key] = { el: regionElOf(el), headingFaq: null, details: { faq: 0, disclosure: 0 }, aria: { faq: 0, disclosure: 0 } };
        }
        if (rec.headingFaq === null) {
          var headingText = "";
          if (rec.el) {
            walk(rec.el, function (d) {
              if (headingText) return;
              var tag = String(d.tagName || "");
              if (tag === "H1" || tag === "H2" || tag === "H3") headingText = String(d.textContent || "");
            });
          }
          rec.headingFaq = /frequently asked questions|\bfaq\b/i.test(headingText);
        }
        return rec;
      }
      function bump(el, pattern) {
        if (inChrome(el)) return;
        var rec = recOf(el);
        var summaryText = "";
        if (pattern === "details") {
          var kids = el.children || [];
          for (var i = 0; i < kids.length; i++) if (String(kids[i].tagName || "") === "SUMMARY") summaryText = String(kids[i].textContent || "");
        } else {
          summaryText = String(el.textContent || "");
        }
        var kind = rec.headingFaq || /\?\s*$/.test(summaryText.trim()) ? "faq" : "disclosure";
        rec[pattern][kind]++;
      }
      walk(root, function (el) {
        var tag = String(el.tagName || "");
        if (tag === "DETAILS") bump(el, "details");
        else if (attr(el, "aria-expanded") !== "") bump(el, "aria");
      });
      var regions = [];
      var total = 0;
      var keys = Object.keys(byRegion).sort();
      for (var ki = 0; ki < keys.length; ki++) {
        var rec2 = byRegion[keys[ki]];
        var pattern = rec2.details.faq + rec2.details.disclosure > 0 ? rec2.details : rec2.aria;
        var kinds = ["disclosure", "faq"];
        for (var kj = 0; kj < kinds.length; kj++) {
          var count = pattern[kinds[kj]];
          if (count === 0) continue;
          regions.push({ region: keys[ki], kind: kinds[kj], count: count });
          total += count;
        }
      }
      regions.sort(function (a, b) {
        if (a.region === b.region) return a.kind < b.kind ? -1 : 1;
        return a.region < b.region ? -1 : 1;
      });
      return { total: total, regions: regions };
    }
    function videoRegions() {
      var seen = {};
      var byRegion = {};
      walk(root, function (el) {
        if (String(el.tagName || "") !== "VIDEO") return;
        if (loopClone(el) || appSlot(el) || inChrome(el)) return;
        var url = normUrl(attr(el, "src") || el.currentSrc || attr(el, "poster"));
        if (url) {
          if (seen[url]) return;
          seen[url] = true;
        }
        var key = regionKeyOf(el);
        byRegion[key] = (byRegion[key] || 0) + 1;
      });
      var regions = [];
      var total = 0;
      var keys = Object.keys(byRegion).sort();
      for (var ki = 0; ki < keys.length; ki++) {
        regions.push({ region: keys[ki], kind: "video", count: byRegion[keys[ki]] });
        total += byRegion[keys[ki]];
      }
      return { total: total, regions: regions };
    }
    var bb = buyBoxRoot();
    return {
      buyBoxFound: !!bb,
      gallery: galleryCount(bb),
      accordions: accordionRegions(),
      videos: videoRegions(),
    };
  }

  // Semantic scan (PROBE_CONTRACT_VERSION "2.0", Handoff 4B
  // WS3): ES5 mirror of paritySemanticScan in
  // client/src/parity-probes.ts, source mode. Same region
  // keying, same heading/media/card definitions.
  function mediaStemKey(u) {
    var t = String(u || "").trim();
    var cut = t.search(/[?#]/);
    if (cut > 0) t = t.slice(0, cut);
    var seg = t.split("/").pop() || "";
    return seg.replace(/\.[a-z0-9]+$/i, "").toLowerCase();
  }

  function captureSemanticScan() {
    var root = document;
    function cls(el) {
      try { return String((el && (typeof el.className === "string" ? el.className : el.getAttribute ? el.getAttribute("class") || "" : "")) || ""); } catch (e) { return ""; }
    }
    function attr(el, name) {
      try { return String((el && el.getAttribute && el.getAttribute(name)) || ""); } catch (e) { return ""; }
    }
    function vis(el) {
      if (!el || !el.getBoundingClientRect) return false;
      var r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false;
      try {
        var cs = window.getComputedStyle(el);
        return cs.display !== "none" && cs.visibility !== "hidden";
      } catch (e) { return true; }
    }
    function walk(node, fn) {
      var kids = (node && node.children) || [];
      for (var i = 0; i < kids.length; i++) { fn(kids[i]); walk(kids[i], fn); }
    }
    function closestUp(el, pred) {
      var n = el;
      while (n) { if (pred(n)) return n; n = n.parentElement; }
      return null;
    }
    function normUrl(u) {
      var t = String(u || "").trim();
      if (t.indexOf("//") === 0) t = "https:" + t;
      var cut = t.search(/[?#]/);
      if (cut > 0) t = t.slice(0, cut);
      return t;
    }
    function bestMediaUrl(el) {
      var tag = String(el.tagName || "");
      if (tag === "IMG") {
        var srcA = attr(el, "src");
        if (!srcA || srcA.indexOf("data:") === 0) {
          var lazy = attr(el, "data-src") || attr(el, "data-original") || attr(el, "data-lazy-src");
          if (lazy) return normUrl(lazy);
        }
        return normUrl(srcA);
      }
      if (tag === "VIDEO") return normUrl(attr(el, "src") || el.currentSrc || attr(el, "poster"));
      return "";
    }
    function textHash(t) {
      var h = 0x811c9dc5;
      for (var i = 0; i < t.length; i++) {
        h ^= t.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
      }
      return (h >>> 0).toString(16).padStart(8, "0");
    }
    function isRootSelf(el) {
      return attr(el, "id").indexOf("shopify-section-") === 0;
    }
    function keyOfRoot(el) {
      return attr(el, "id").slice("shopify-section-".length);
    }
    var roots = [];
    walk(root, function (el) {
      if (!isRootSelf(el)) return;
      var nested = false;
      var n = el.parentElement;
      while (n) {
        if (isRootSelf(n)) { nested = true; break; }
        n = n.parentElement;
      }
      if (!nested) roots.push(el);
    });
    var buyBoxEl = null;
    var forms = [];
    walk(root, function (el) {
      if (String(el.tagName || "") === "FORM" && attr(el, "action").indexOf("/cart/add") >= 0) forms.push(el);
    });
    var bestScore = -1;
    var seenSecs = [];
    for (var fi = 0; fi < forms.length; fi++) {
      var sec = closestUp(forms[fi], function (n) {
        return String(n.tagName || "") === "SECTION" || attr(n, "id").indexOf("shopify-section-") === 0 || attr(n, "data-csp-module") !== "";
      });
      if (!sec || seenSecs.indexOf(sec) >= 0) continue;
      seenSecs.push(sec);
      var seen = {};
      var score = 0;
      walk(sec, function (d) {
        var u = bestMediaUrl(d);
        if (u && !seen[u]) { seen[u] = true; score++; }
      });
      if (score > bestScore) { bestScore = score; buyBoxEl = sec; }
    }
    if (!buyBoxEl) {
      walk(root, function (el) {
        if (buyBoxEl) return;
        var tag = String(el.tagName || "");
        if ((tag === "BUTTON" || tag === "A") && /add to cart|buy now/i.test(String(el.textContent || "")) && vis(el)) buyBoxEl = el;
      });
    }
    var buyBoxRoot = buyBoxEl
      ? closestUp(buyBoxEl, function (n) { return isRootSelf(n); })
      : null;
    var buyBoxKey = buyBoxRoot ? keyOfRoot(buyBoxRoot) : "";
    var regions = [];
    var order = [];
    for (var ri = 0; ri < roots.length; ri++) {
      var r = roots[ri];
      var key = keyOfRoot(r);
      if (order.indexOf(key) < 0) order.push(key);
      var isBuyBox = buyBoxRoot === r;
      var heading = "";
      walk(r, function (d) {
        if (heading) return;
        var tag = String(d.tagName || "");
        if (tag === "H1" || tag === "H2" || tag === "H3")
          heading = String(d.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80);
      });
      var keys = [];
      walk(r, function (d) {
        var tag = String(d.tagName || "");
        if (tag !== "IMG" && tag !== "VIDEO") return;
        if (isBuyBox && !vis(d)) return;
        var u = bestMediaUrl(d);
        if (!u) return;
        var k = mediaStemKey(u);
        if (k && keys.indexOf(k) < 0 && keys.length < 40) keys.push(k);
      });
      var groups = {};
      walk(r, function (d) {
        var c = cls(d);
        if (!c) return;
        var gk = String(d.tagName || "") + "|" + c;
        (groups[gk] = groups[gk] || []).push(d);
      });
      var cards = 0;
      var firstRow = 0;
      var cardTexts = [];
      for (var gk2 in groups) {
        if (!Object.prototype.hasOwnProperty.call(groups, gk2)) continue;
        var members = groups[gk2].filter(function (mEl) {
          var n = mEl.parentElement;
          while (n && n !== r) {
            if (groups[gk2].indexOf(n) >= 0) return false;
            n = n.parentElement;
          }
          return true;
        });
        members = members.filter(function (mEl) {
          var hasMedia = String(mEl.tagName || "") === "IMG" || String(mEl.tagName || "") === "VIDEO";
          if (!hasMedia) {
            walk(mEl, function (d) {
              var t = String(d.tagName || "");
              if (t === "IMG" || t === "VIDEO") hasMedia = true;
            });
          }
          return hasMedia || String(mEl.textContent || "").replace(/\s+/g, " ").trim().length >= 10;
        });
        if (members.length >= 2 && members.length > cards) {
          cards = members.length;
          cardTexts = members.slice(0, 24).map(function (mEl) {
            return textHash(String(mEl.textContent || "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, 120));
          });
          firstRow = 0;
          try {
            var top0 = members[0].getBoundingClientRect().top;
            for (var mi = 0; mi < members.length; mi++) {
              if (Math.abs(members[mi].getBoundingClientRect().top - top0) <= 8) firstRow++;
            }
          } catch (e) { firstRow = 0; }
        }
      }
      regions.push({
        key: key,
        heading: heading,
        media: keys.length,
        mediaKeys: keys,
        firstMediaKey: keys[0] || "",
        cards: cards,
        firstRow: firstRow,
        cardTexts: cardTexts,
      });
    }
    return { order: order, regions: regions, buyBoxKey: buyBoxKey };
  }

  // Companion-Sufficient Ingestion (Handoff 4A, WS1;
  // Companion 1.14.0): everything the server needs to build a
  // full draft from THIS tab when its own fetch is bot-blocked —
  // the post-JS rendered DOM, the same-origin product JSON
  // fetched in-tab, and the stylesheet texts this tab already
  // resolved. All three are best-effort: a part that cannot be
  // captured is null/empty, never an error.
  function captureIngestion() {
    var renderedHtml = null;
    try {
      var html = document.documentElement.outerHTML;
      // The analyzeSnapshot envelope caps html at 6,000,000 —
      // an over-cap DOM is omitted rather than truncated (a
      // truncated document parses into a wrong page).
      renderedHtml = html.length <= 6000000 ? html : null;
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
        sameOriginProductJs: productJs,
        resolvedStylesheets: sheets,
      };
    });
  }

  function captureNow() {
    var ingestionPromise = captureIngestion();
    var countdownPromise = captureCountdown();
    var galleryPromise = captureGallery();
    var probesPromise = captureLayoutProbes();
    return sleep(1200)
      .then(function () {
        return galleryPromise.then(function (gallery) {
          return probesPromise.then(function (layoutProbes) {
            return captureBundleBehavior().then(function (bundleBehavior) {
            return countdownPromise.then(function (countdown) {
            // Parity scan runs HERE, after the settle sleep
            // (Handoff 3B, Việc 4b): at capture start the DOM
            // is not settled — late-injected <video> elements
            // were missed entirely (source 0 vs legacy 21).
            var scan = null;
            try {
              scan = captureParityScan();
            } catch (e) {
              scan = null;
            }
            var semantics = null;
            try {
              semantics = captureSemanticScan();
            } catch (e) {
              semantics = null;
            }
            var prices = capturePrices();
            // (WS1 ingestion fields are merged below, just
            // before the manifest object is returned.)
            var legacyAcc = captureAccordions();
            if (scan && scan.buyBoxFound) {
              gallery = {
                present: scan.gallery.count > 1,
                slideCount: scan.gallery.count,
                clickChangesMedia: gallery.clickChangesMedia,
                sticky: gallery.sticky,
                thumbnails: gallery.thumbnails === true,
                countVia: scan.gallery.via,
              };
            } else {
              gallery.countVia = "legacy";
            }
            return ingestionPromise.then(function (ing) {
            return {
              url: window.location.href,
              capturedAt: new Date().toISOString(),
              source: "chrome-companion",
              schemaVersion: "2.0",
              companionVersion: COMPANION_VERSION,
              probeContractVersion: PROBE_CONTRACT_VERSION,
              // WS1 ingestion payload (1.14.0): the behavior
              // manifest above IS the behaviorManifest; these
              // three siblings complete the capture payload.
              renderedHtml: ing.renderedHtml,
              sameOriginProductJs: ing.sameOriginProductJs,
              resolvedStylesheets: ing.resolvedStylesheets,
              sourceMass: captureSourceMass(),
              videos: captureVideos(),
              videosScoped: scan ? scan.videos : null,
              semantics: semantics,
              countdown: countdown,
              gallery: gallery,
              accordions: {
                itemCount: scan ? scan.accordions.total : legacyAcc.itemCount,
                initiallyOpenCount: legacyAcc.initiallyOpenCount,
                regions: scan ? scan.accordions.regions : [],
              },
              priceSamples: prices.priceSamples,
              currencySymbol: prices.currencySymbol,
              priceFormat: prices.priceFormat,
              marqueePresent: captureMarquee().present,
              marqueeStrips: captureMarquee().strips,
              layoutProbes: layoutProbes,
              roleBoxes: captureRoleBoxes(),
              selectedVariant: captureSelectedVariant(),
              bundleBehavior: bundleBehavior,
            };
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
          sourceMass: null,
          videos: [],
          videosScoped: null,
          semantics: null,
          countdown: { present: false, textAt0: null, textAt1200: null, format: null, via: null, observedTick: false },
          gallery: {
            present: false,
            slideCount: 0,
            clickChangesMedia: false,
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

  // Conservation-of-Mass capture upgrade (Reset P1.4,
  // Companion 1.9.0): a full top-to-bottom scroll pass first
  // (lazy sections/images only exist after being scrolled
  // into view), then document.fonts.ready, and only then the
  // snapshot — a manifest recorded before lazy content loads
  // undercounts the page and poisons every downstream total.
  function scrollPass() {
    return new Promise(function (res) {
      try {
        var doc = document.documentElement;
        var H = Math.max(doc.scrollHeight || 0, document.body ? document.body.scrollHeight || 0 : 0);
        var step = Math.max(300, Math.floor(window.innerHeight * 0.9));
        var y = 0;
        var steps = 0;
        window.scrollTo(0, 0);
        function next() {
          y += step;
          steps++;
          if (y < H && steps < 60) {
            window.scrollTo(0, y);
            setTimeout(next, 90);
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
    var fontsReady = document.fonts ? document.fonts.ready : Promise.resolve();
    return scrollPass()
      .then(function () {
        return fontsReady;
      })
      .then(function () {
        return captureNow();
      })
      .catch(function () {
        return captureNow();
      });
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
