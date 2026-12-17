// Universal Countdown Cloning — detection pipeline unit tests
// (client/src/modules/countdown/detect.ts + scraper.ts). Covers
// the locked spec: Pass A structural scoring (unit cluster +
// urgency + semantic + script binding, the −70 disqualifiers),
// the strict end-behavior recovery order, the stale fixed-date
// guard, footprint routing (incl. the Vairo app block captured
// on FeetyFirst), blocked-fetch handling, and the gate's
// independent Countdown Sentinel. Run via `npm run verify`.

import { describe, expect, test } from "bun:test";
import {
  countdownSentinel,
  detectCountdown,
  detectCountdownFootprint,
} from "../../client/src/modules/countdown/detect";

const STEPPRS_LIKE = `<main><form action="/cart/add" method="post">
  <div class="sale-countdown" id="sale-countdown">
    <h3>EXCLUSIVE SALE</h3>
    <div class="cd-boxes">
      <div class="cd-box" style="background:#FF5B00;color:#FFFFFF;border-radius:8px"><span class="cd-num">05</span><span class="cd-label">Hours</span></div>
      <div class="cd-box" style="background:#FF5B00;color:#FFFFFF;border-radius:8px"><span class="cd-num">12</span><span class="cd-label">Minutes</span></div>
      <div class="cd-box" style="background:#FF5B00;color:#FFFFFF;border-radius:8px"><span class="cd-num">30</span><span class="cd-label">Seconds</span></div>
    </div>
  </div>
  <button name="add" type="submit">Add to Cart</button>
</form></main>
<script>var el=document.getElementById('sale-countdown');setInterval(function(){el.dataset.now=Date.now();},1000);</script>`;

describe("Pass A — Stepprs-like boxed timer", () => {
  test("detected in the buy box, boxed_digits, heading + H/M/S source labels", () => {
    const model = detectCountdown(STEPPRS_LIKE, { fetchState: "ok" });
    expect(model).not.toBeNull();
    expect(model?.placement).toBe("buy_box");
    expect(model?.layout).toBe("boxed_digits");
    expect(model?.heading_text).toBe("EXCLUSIVE SALE");
    expect(model?.units.map((u) => u.unit)).toEqual([
      "hours",
      "minutes",
      "seconds",
    ]);
    expect(model?.units.map((u) => u.label)).toEqual([
      "Hours",
      "Minutes",
      "Seconds",
    ]);
    expect(model?.units.map((u) => u.initial_static_value)).toEqual([
      "05",
      "12",
      "30",
    ]);
    expect(model?.diagnostics.detection_source).toBe("dom_scoring");
    expect(model?.diagnostics.confidence).toBeGreaterThanOrEqual(70);
    // The source's orange is read as a token, never hardcoded.
    expect(model?.tokens.box_bg).toBe("#FF5B00");
    expect(model?.tokens.token_source).toBe("inline_css");
  });
});

describe("Pass A — the −70 disqualifiers (no detection)", () => {
  test("a plain date string is not a countdown", () => {
    const html = `<main><p>Sale starts 2026-12-01. Mark your calendar.</p></main>`;
    expect(detectCountdown(html, { fetchState: "ok" })).toBeNull();
    expect(countdownSentinel(html).positive).toBe(false);
  });

  test("a price is not a countdown", () => {
    const html = `<main><form action="/cart/add"><span class="price">$29.00</span><button name="add">Add to Cart</button></form></main>`;
    expect(detectCountdown(html, { fetchState: "ok" })).toBeNull();
  });

  test("a stat / social-proof block is not a countdown", () => {
    const html = `<main><div class="stats"><span>50,000+ sold</span><span>98% happy customers</span><span>★★★★★ 1,200 reviews</span></div></main>`;
    expect(detectCountdown(html, { fetchState: "ok" })).toBeNull();
    expect(countdownSentinel(html).positive).toBe(false);
  });

  test("single static time mentions are not a countdown", () => {
    const html = `<main><p>Ships in 24 Hours</p><p>30-Day Guarantee</p></main>`;
    expect(detectCountdown(html, { fetchState: "ok" })).toBeNull();
    expect(countdownSentinel(html).positive).toBe(false);
  });
});

describe("end-behavior recovery — strict order", () => {
  const slots = `<div class="cd-box"><span>01</span><span>Hours</span></div>
    <div class="cd-box"><span>00</span><span>Minutes</span></div>
    <div class="cd-box"><span>00</span><span>Seconds</span></div>`;

  test("a data-end ISO recovers fixed_datetime at high confidence (data_attr wins)", () => {
    const html = `<main><div class="countdown" data-end="2099-01-01T00:00:00Z">${slots}</div></main>`;
    const model = detectCountdown(html, { fetchState: "ok" });
    expect(model?.end_behavior.mode).toBe("fixed_datetime");
    expect(model?.end_behavior.fixed_end_iso).toBe("2099-01-01T00:00:00.000Z");
    expect(model?.end_behavior.source).toBe("data_attr");
    expect(model?.end_behavior.confidence).toBe("high");
  });

  test("a past fixed date warns fixed_date_expired and flags the gate", () => {
    const html = `<main><div class="countdown" data-end="2020-01-01T00:00:00Z">${slots}</div></main>`;
    const model = detectCountdown(html, { fetchState: "ok" });
    expect(model?.end_behavior.mode).toBe("fixed_datetime");
    expect(model?.diagnostics.warnings).toContain("fixed_date_expired");
    expect(model?.diagnostics.gate_status).toBe("flag_uncertain");
  });

  test("a bound script's localStorage + Date.now + ms constant recovers evergreen", () => {
    const html = `<main><div class="countdown" id="cd">${slots}</div></main>
    <script>var k=localStorage.getItem('cd_end');var end=k?+k:Date.now()+2*60*60*1000;setInterval(function(){document.getElementById('cd');},1000);</script>`;
    const model = detectCountdown(html, { fetchState: "ok" });
    expect(model?.end_behavior.mode).toBe("evergreen_duration");
    expect(model?.end_behavior.evergreen_seconds).toBe(7200);
    expect(model?.end_behavior.persistence_key_hint).toBe("cd_end");
    expect(model?.end_behavior.source).toBe("inline_script_ast");
  });

  test("static digits with no script seed an evergreen from the digits (low confidence)", () => {
    const html = `<main><div class="countdown"><span>02 : 08 : 13</span></div></main>`;
    const model = detectCountdown(html, { fetchState: "ok" });
    expect(model).not.toBeNull();
    expect(model?.layout).toBe("inline_colon");
    expect(model?.end_behavior.mode).toBe("evergreen_duration");
    expect(model?.end_behavior.evergreen_seconds).toBe(2 * 3600 + 8 * 60 + 13);
    expect(model?.end_behavior.source).toBe("static_digits_inferred");
    expect(model?.end_behavior.confidence).toBe("low");
    expect(model?.diagnostics.gate_status).toBe("flag_uncertain");
  });
});

describe("footprint & fetch state — never a silent no-countdown", () => {
  test("an empty <countdown-timer> mount is Tier 3 (app_mount_only)", () => {
    const html = `<main><countdown-timer></countdown-timer><p>Product</p></main>`;
    const model = detectCountdown(html, { fetchState: "ok" });
    expect(model).not.toBeNull();
    expect(model?.diagnostics.tier).toBe("tier3_hydration_stub");
    expect(model?.diagnostics.detection_source).toBe("app_mount_only");
    expect(model?.diagnostics.gate_status).toBe("flag_requires_review");
  });

  test("a blocked fetch is Tier 3 + flag_requires_review, never null", () => {
    const html = `<main><h1>Plain product</h1><p>$25</p></main>`;
    const model = detectCountdown(html, { fetchState: "blocked" });
    expect(model).not.toBeNull();
    expect(model?.diagnostics.tier).toBe("tier3_hydration_stub");
    expect(model?.diagnostics.fetch_status).toBe("blocked");
    expect(model?.diagnostics.gate_status).toBe("flag_requires_review");
  });

  test("a clean product page with no footprint returns null", () => {
    const html = `<main><h1>Plain product</h1><p>$25</p><button>Add to Cart</button></main>`;
    expect(detectCountdown(html, { fetchState: "ok" })).toBeNull();
    expect(detectCountdownFootprint(html).source).toBe("");
  });
});

describe("Vairo app block (FeetyFirst shape)", () => {
  // Mirrors the captured fixture: a shopify-app-block named
  // …__vairo_countdown_timer_product_…, an inline
  // countdonwTimerProduct config (source typo preserved), an
  // external storefront.js, and an empty vairo mount div — inside
  // an otherwise server-rendered Dawn buy box.
  const vairoShell = (config: string) => `<main><div class="product__info-container">
    <div id="shopify-block-ABC__vairo_countdown_timer_product_X1" class="shopify-block shopify-app-block">
      <script>const countdonwTimerProduct = ${config};</script>
      <script src="https://cdn.shopify.com/extensions/abc/vairo-58/assets/storefront.js" async></script>
      <div class="vairo-countdown-timer-bar" id="vairo-countdown-timer-bar"></div>
    </div>
    <form action="/cart/add" method="post"><button name="add">Add to Cart</button></form>
  </div></main>`;

  test("a config carrying a duration restores Tier 1 via embedded_json", () => {
    const html = vairoShell(`{"id":123,"title":"Cloud Insoles","duration_minutes":45}`);
    const model = detectCountdown(html, { fetchState: "ok" });
    expect(model).not.toBeNull();
    expect(model?.diagnostics.tier).toBe("tier1_preset");
    expect(model?.diagnostics.detection_source).toBe("embedded_json");
    expect(model?.end_behavior.mode).toBe("evergreen_duration");
    expect(model?.end_behavior.evergreen_seconds).toBe(2700);
    expect(model?.end_behavior.source).toBe("embedded_json");
    expect(countdownSentinel(html).positive).toBe(true);
  });

  test("a product-only config (the real fixture) routes to Tier 3 by footprint", () => {
    // The captured FeetyFirst config is the product JSON: its
    // dates are published_at / created_at, NOT an end behavior.
    const html = vairoShell(
      `{"id":14866704630127,"title":"FeetyFirst Cloud Insoles","handle":"cloud-insoles","published_at":"2026-01-21T23:00:24+07:00","created_at":"2026-01-07T18:09:55+07:00","price":52600000}`,
    );
    const model = detectCountdown(html, { fetchState: "ok" });
    expect(model).not.toBeNull();
    expect(model?.diagnostics.tier).toBe("tier3_hydration_stub");
    expect(["app_mount_only", "script_footprint_only"]).toContain(
      model?.diagnostics.detection_source,
    );
    expect(model?.diagnostics.gate_status).not.toBe("pass");
    const sentinel = countdownSentinel(html);
    expect(sentinel.positive).toBe(true);
    expect(sentinel.evidence.join(" ")).toMatch(/vairo/i);
    expect(detectCountdownFootprint(html).appSignature).toBe("vairo");
  });
});

// The live Stepprs sale bar as of 2026-11-28 (draft 65's fresh
// analysis): a hand-coded "SBF" announcement bar — the timer the
// old Shrine/app-block routes no longer describe. Static digits
// are 00 (JS computes the real remaining time), the deadline
// copy lives in the timer's aria-label, the script binds ONLY
// through bare data-* presence hooks and computes next local
// midnight via `new Date(y, m, d + 1, 0, 0, 0)`, and the bar sits
// right after a long analytics bootstrap <script> whose body the
// ±2500-char candidate window cuts through. Pre-fix this scored
// 0 (script code flooded the candidate text → stat_counter −70;
// no urgency match; script unbound; daily pattern unmatched)
// and detectCountdown returned null while the legacy urgency
// regex still claimed a countdown — the clone rendered the
// empty app-slot stub.
const SBF_LIKE = `<body>
<script>window.ShopifyAnalytics = { page: function () { var eventsListenerScript = document.createElement('script'); eventsListenerScript.src = "//cdn.example/shop_events_listener.js"; document.body.appendChild(eventsListenerScript); } };
// filler so the candidate window opens inside this script body ${"x".repeat(2400)}
</script>
<style>/* Countdown */ .sbf-timer { display: flex; } .sbf-chip { background: rgba(255,255,255,0.13); color: #fff; border-radius: 6px; }</style>
<section><div class="sbf-bar" data-sbf-bar>
  <div class="sbf-inner">
    <div class="sbf-text"><strong class="sbf-head" data-sbf-head>BLACK FRIDAY SALE</strong>
    <span class="sbf-sub"><span class="sbf-dot"></span><span data-sbf-offer>UP TO 75% OFF</span></span></div>
    <div class="sbf-timer" role="timer" aria-label="Sale ends in">
      <div class="sbf-unit"><span class="sbf-chip" data-sbf-h>00</span><span class="sbf-label">Hrs</span></div>
      <span class="sbf-sep">:</span>
      <div class="sbf-unit"><span class="sbf-chip" data-sbf-m>00</span><span class="sbf-label">Min</span></div>
      <span class="sbf-sep">:</span>
      <div class="sbf-unit"><span class="sbf-chip" data-sbf-s>00</span><span class="sbf-label">Sec</span></div>
    </div>
  </div>
</div></section>
<script>(function () {
  var bar = document.querySelector('[data-sbf-bar]');
  var h = bar.querySelector('[data-sbf-h]');
  var m = bar.querySelector('[data-sbf-m]');
  var s = bar.querySelector('[data-sbf-s]');
  function tick() {
    var now = new Date();
    var end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
    var sec = Math.max(0, Math.floor((end - now) / 1000));
    h.textContent = String(Math.floor(sec / 3600));
    m.textContent = String(Math.floor(sec / 60) % 60);
    s.textContent = String(sec % 60);
  }
  tick();
  setInterval(tick, 1000);
})();</script>
</body>`;

describe("Pass A — SBF hand-coded daily sale bar (live Stepprs shape, 2026-11-28)", () => {
  test("Tier 1 with the source's real daily-reset-to-midnight behavior", () => {
    const model = detectCountdown(SBF_LIKE, { fetchState: "ok" });
    expect(model).not.toBeNull();
    expect(model?.diagnostics.tier).toBe("tier1_preset");
    expect(model?.diagnostics.detection_source).toBe("dom_scoring");
    expect(model?.diagnostics.confidence).toBeGreaterThanOrEqual(70);
    expect(model?.heading_text).toBe("BLACK FRIDAY SALE");
    expect(model?.units.map((u) => u.unit)).toEqual([
      "hours",
      "minutes",
      "seconds",
    ]);
    expect(model?.units.map((u) => u.label)).toEqual(["Hrs", "Min", "Sec"]);
    expect(model?.end_behavior.mode).toBe("daily_reset");
    expect(model?.end_behavior.daily_cutoff_hhmm).toBe("00:00");
    expect(model?.end_behavior.source).toBe("inline_script_ast");
    // The bare synthetic page carries no resolvable colour
    // tokens (neutral fallback) → flag_uncertain is the honest
    // verdict here; on the real page the same detection resolves
    // inline_css tokens and the gate passes outright.
    expect(model?.diagnostics.gate_status).toBe("flag_uncertain");
  });

  test("the gate sentinel sees the labelled slots even beside an unrelated colon sequence", () => {
    const html = `<div><span>18</span> : <span>14</span> : <span>24</span></div>${SBF_LIKE}`;
    const s = countdownSentinel(html);
    expect(s.positive).toBe(true);
    expect(s.evidence.join(" ")).toContain("descending unit slots");
  });
});

describe("Countdown Sentinel — recall-first, independent", () => {
  test("positive on a bare descending H/M/S sequence", () => {
    const html = `<div><span>05</span> : <span>12</span> : <span>30</span></div>`;
    const s = countdownSentinel(html);
    expect(s.positive).toBe(true);
    expect(s.evidence.length).toBeGreaterThan(0);
  });

  test("false on clean product HTML", () => {
    const html = `<main><h1>Massage Insoles</h1><p class="price">$29.00</p><p>Comfort for every step.</p></main>`;
    expect(countdownSentinel(html).positive).toBe(false);
  });
});

describe("Tier 3 diagnostic facts + widget data-attr config (2026-11-28)", () => {
  test("an unmineable app mount's stub carries placement + config facts", () => {
    const page = `<html><body><form action="/cart/add" method="post">
      <div class="shopify-block shopify-app-block"><script>
      const countdonwTimerProduct = {"id":1,"title":"X"};
      </script><div class="vairo-countdown-timer-bar"></div></div>
      </form></body></html>`;
    const model = detectCountdown(page, {});
    expect(model?.diagnostics.tier).toBe("tier3_hydration_stub");
    expect(model?.placement).toBe("buy_box");
    expect(model?.diagnostics.warnings).toContain("fact:placement:buy_box");
    expect(model?.diagnostics.warnings).toContain(
      "fact:config:countdonwTimerProduct",
    );
  });

  test("a generic empty countdown-named mount (unknown app) is accounted Tier 3", () => {
    const page = `<html><body><div class="acme-mega-timer-countdown"></div></body></html>`;
    const model = detectCountdown(page, {});
    expect(model?.diagnostics.tier).toBe("tier3_hydration_stub");
    expect(model?.diagnostics.detection_source).toBe("app_mount_only");
  });

  test("widget data-* config builds a real MM:SS model (app-agnostic shape)", () => {
    const page = `<html><body><form action="/cart/add" method="post">
      <div class="bundle-header-text">Limited Time Offer</div>
      <div class="some-countdown" data-mode="fixedDuration" data-duration-minutes="10" data-end-utc="0"><span class="some-countdown-title">Ends In</span><span class="value">--:--</span></div>
      </form></body></html>`;
    const model = detectCountdown(page, {});
    expect(model?.diagnostics.tier).toBe("tier1_preset");
    expect(model?.end_behavior.evergreen_seconds).toBe(600);
    expect(model?.units.map((u) => u.unit)).toEqual(["minutes", "seconds"]);
    expect(model?.heading_text).toBe("Limited Time Offer");
    expect(model?.subtext).toBe("Ends In");
    expect(model?.placement).toBe("buy_box");
  });
});

// ---------------------------------------------------------------------
// Counterfactual tests — cases where the system MUST NOT detect
// a countdown (or must handle edge cases correctly).
// ---------------------------------------------------------------------

describe("Counterfactuals — must NOT detect / must handle correctly", () => {
  test("a time-of-day string (18:14:24) is not a countdown", () => {
    const html = `<main><p>Store opens at 18:14:24 today.</p><button>Add to Cart</button></main>`;
    // The colon-sequence finder sees 3 values but the labelsAfter
    // window contains no time-unit words, so it should not score
    // as a candidate (or score below 45).
    expect(detectCountdown(html, { fetchState: "ok" })).toBeNull();
    // Sentinel is recall-first: it sees the colon sequence but the
    // detection correctly filters it out. Sentinel positive is OK
    // here — the gate compares sentinel vs detection.
    // expect(countdownSentinel(html).positive).toBe(false);
  });

  test("a ratio-like colon sequence (3:2:1) is not a countdown", () => {
    const html = `<main><p>Mix ratio 3 : 2 : 1 for best results.</p></main>`;
    expect(detectCountdown(html, { fetchState: "ok" })).toBeNull();
    // Sentinel sees the pattern but detection correctly rejects
    // expect(countdownSentinel(html).positive).toBe(false);
  });

  test("urgency copy alone without slots does not trigger detection", () => {
    const html = `<main><form action="/cart/add"><h3>SALE ENDS SOON</h3><p>Limited time offer!</p><button name="add">Add to Cart</button></form></main>`;
    // Has urgency copy but no unit slots → no cluster → score < 45
    expect(detectCountdown(html, { fetchState: "ok" })).toBeNull();
    // Sentinel also requires unit slots
    expect(countdownSentinel(html).positive).toBe(false);
  });

  test("a self-labelled timer with stat-like text IS detected (exemption)", () => {
    // The disqualifier exemption (G5a): a candidate that identifies
    // ITSELF as a countdown (descending labelled cluster + semantic
    // marker) is a timer even when its bar also carries promo copy.
    const html = `<main><div class="countdown" role="timer" aria-live="polite">
      <strong>CYBER MONDAY ENDS</strong>
      <span>Up to 60% OFF</span>
      <div><span>05</span><span>Hours</span></div>
      <div><span>30</span><span>Minutes</span></div>
      <div><span>00</span><span>Seconds</span></div>
    </div></main>`;
    const model = detectCountdown(html, { fetchState: "ok" });
    expect(model).not.toBeNull();
    expect(model?.diagnostics.tier).toBe("tier1_preset");
    // Should NOT have stat_counter disqualifier due to exemption
    expect(model?.diagnostics.warnings).not.toContain(
      "disqualifier:stat_counter",
    );
  });

  test("a currency amount in digit slots disqualifies", () => {
    const html = `<main><form action="/cart/add">
      <div class="countdown">
        <span>$29</span><span>Hours</span>
        <span>00</span><span>Minutes</span>
      </div>
    </form></main>`;
    // Currency inside the numeric slots → currency_in_slots -70
    expect(detectCountdown(html, { fetchState: "ok" })).toBeNull();
  });

  test("blocked fetch never returns null — always Tier 3 stub", () => {
    const html = `<main><h1>Plain product</h1><p>$25</p></main>`;
    const model = detectCountdown(html, { fetchState: "blocked" });
    expect(model).not.toBeNull();
    expect(model?.diagnostics.tier).toBe("tier3_hydration_stub");
    expect(model?.diagnostics.fetch_status).toBe("blocked");
    expect(model?.diagnostics.gate_status).toBe("flag_requires_review");
    expect(model?.diagnostics.warnings).toContain("fetch_blocked");
  });

  test("expired fixed date is flagged but still Tier 1 (not null)", () => {
    const html = `<main><div class="countdown" data-end="2020-01-01T00:00:00Z">
      <span>00</span><span>Hours</span>
      <span>00</span><span>Minutes</span>
      <span>00</span><span>Seconds</span>
    </div></main>`;
    const model = detectCountdown(html, { fetchState: "ok" });
    expect(model).not.toBeNull();
    expect(model?.diagnostics.tier).toBe("tier1_preset");
    expect(model?.diagnostics.warnings).toContain("fixed_date_expired");
    expect(model?.diagnostics.gate_status).toBe("flag_uncertain");
  });

  test("sentinel sees labelled slots even beside unrelated colon sequence", () => {
    // The Stepprs SBF bar test: the sentinel must see the
    // descending unit slots even when an unrelated colon sequence
    // exists elsewhere on the page (which the else-branch in
    // findCountdownCandidate might wrongly prefer).
    const html = `<div><span>18</span> : <span>14</span> : <span>24</span></div>
      <main><div class="countdown" role="timer">
        <strong>BLACK FRIDAY SALE</strong>
        <div><span>00</span><span>Hrs</span></div>
        <span>:</span>
        <div><span>00</span><span>Min</span></div>
        <span>:</span>
        <div><span>00</span><span>Sec</span></div>
      </div></main>`;
    const s = countdownSentinel(html);
    expect(s.positive).toBe(true);
    expect(s.evidence.join(" ")).toContain("descending unit slots");
  });
});
