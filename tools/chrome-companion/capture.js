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

  function capture() {
    var cd = findCountdown();
    var cdText0 = null;
    if (cd) {
      cd.setAttribute("data-csp-companion-countdown", "1");
      cdText0 = String(cd.textContent || "").trim().replace(/\s+/g, " ").slice(0, 80);
    }
    var galleryPromise = captureGallery();
    return sleep(1200)
      .then(function () {
        var cdEl = document.querySelector("[data-csp-companion-countdown='1']");
        var cdText1 = cdEl
          ? String(cdEl.textContent || "").trim().replace(/\s+/g, " ").slice(0, 80)
          : null;
        return galleryPromise.then(function (gallery) {
          var prices = capturePrices();
          return {
            url: window.location.href,
            capturedAt: new Date().toISOString(),
            source: "chrome-companion",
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
          };
        });
      })
      .catch(function (err) {
        return {
          url: window.location.href,
          capturedAt: new Date().toISOString(),
          source: "chrome-companion",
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
          marqueePresent: false,
          marqueeStrips: [],
          captureError: String((err && err.message) || err).slice(0, 300),
        };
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
