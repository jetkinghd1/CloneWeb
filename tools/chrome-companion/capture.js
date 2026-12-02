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
        for (var hi = 0; hi < hs.length; hi++) if (rbVisible(hs[hi])) { headingEl = hs[hi]; break; }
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
        var ctas = sec.querySelectorAll("a,button");
        // Primary-CTA semantics mirror (rolebox.ts, build-36
        // round Mục A): a conversion-named control (add to
        // cart / buy now / checkout) wins over the first large
        // link; fallback is first-big.
        var firstBig = null;
        for (var ti = 0; ti < ctas.length; ti++) {
          var el = ctas[ti];
          if (!rbVisible(el)) continue;
          var r2 = rbRect(el);
          if (r2.width * r2.height < 1500) continue;
          var txt2 = String(el.textContent || "").trim();
          if (txt2.length < 2) continue;
          if (content) {
            var cr3 = rbRect(content);
            if (r2.left >= cr3.left - 2 && r2.right <= cr3.right + 2 && r2.top >= cr3.top - 2 && r2.bottom <= cr3.bottom + 2) continue;
          }
          if (!firstBig) firstBig = el;
          if (/add to cart|buy now|checkout/i.test(txt2)) { firstBig = el; break; }
        }
        if (firstBig) {
          var cb = norm(rbRect(firstBig));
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
          resolve({ measured: false, themeOwned: false, mainFollows: false, stickyFollows: false, showsTotal: false });
          return;
        }
        var appOwned = !!document.querySelector(
          '[class*="kaching" i], [class*="pumper" i], [class*="widebundle" i], [id*="kaching" i]',
        );
        var mainEl = findMainPrice();
        var stickyEl = findStickyPrice();
        var before = { main: priceTextOf(mainEl), sticky: priceTextOf(stickyEl) };
        var totalBefore = "";
        var scopeEl = clickables[0];
        for (var up = 0; up < 5 && scopeEl; up++) {
          scopeEl = scopeEl.parentElement;
          if (!scopeEl) break;
          var t = String(scopeEl.textContent || "");
          if (/total/i.test(t) && /[$€£¥₫]\s?\d|\d[\d.,]*\s?[$€£¥₫]/.test(t)) {
            totalBefore = "yes";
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
            mainFollows: !!before.main && !!after.main && before.main !== after.main,
            stickyFollows: !!before.sticky && !!after.sticky && before.sticky !== after.sticky,
            showsTotal: totalBefore === "yes",
          });
        }, 600);
      } catch (e) {
        resolve({ measured: false, themeOwned: false, mainFollows: false, stickyFollows: false, showsTotal: false });
      }
    });
  }

  function captureNow() {
    var cd = findCountdown();
    var cdText0 = null;
    if (cd) {
      cd.setAttribute("data-csp-companion-countdown", "1");
      cdText0 = String(cd.textContent || "").trim().replace(/\s+/g, " ").slice(0, 80);
    }
    var galleryPromise = captureGallery();
    var probesPromise = captureLayoutProbes();
    return sleep(1200)
      .then(function () {
        var cdEl = document.querySelector("[data-csp-companion-countdown='1']");
        var cdText1 = cdEl
          ? String(cdEl.textContent || "").trim().replace(/\s+/g, " ").slice(0, 80)
          : null;
        return galleryPromise.then(function (gallery) {
          return probesPromise.then(function (layoutProbes) {
            return captureBundleBehavior().then(function (bundleBehavior) {
            var prices = capturePrices();
            return {
              url: window.location.href,
              capturedAt: new Date().toISOString(),
              source: "chrome-companion",
              schemaVersion: "2.0",
              sourceMass: captureSourceMass(),
              videos: captureVideos(),
              countdown: {
                present: !!cd,
                textAt0: cdText0,
                textAt1200: cdText1,
                format: timerFormatOf(cdText0),
              },
              gallery: gallery,
              accordions: captureAccordions(),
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
      })
      .catch(function (err) {
        return {
          url: window.location.href,
          capturedAt: new Date().toISOString(),
          source: "chrome-companion",
          schemaVersion: "2.0",
          sourceMass: null,
          videos: [],
          countdown: { present: false, textAt0: null, textAt1200: null, format: null },
          gallery: {
            present: false,
            slideCount: 0,
            clickChangesMedia: false,
            sticky: false,
          },
          accordions: { itemCount: 0, initiallyOpenCount: 0 },
          priceSamples: [],
          currencySymbol: "",
          priceFormat: null,
          selectedVariant: null,
          bundleBehavior: { measured: false, themeOwned: false, mainFollows: false, stickyFollows: false, showsTotal: false },
          marqueePresent: false,
          marqueeStrips: [],
          layoutProbes: [],
          roleBoxes: [],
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
