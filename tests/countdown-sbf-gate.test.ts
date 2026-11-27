// Countdown gate — the draft-65 failure form (2026-11-28): a
// fresh Stepprs analysis whose countdown detector returned null
// (detectionSource stamped "none", render tier 0) while the
// legacy urgency regex still claimed a countdown exists — the
// clone rendered the empty app-slot stub and the gate said
// nothing. Locked here:
//   1. The SBF-shaped page now accounts a real Tier 1 countdown
//      through the deterministic pipeline (no sentinel critical).
//   2. A draft stamped "none" with tier 0 on a sentinel-positive
//      page raises CRITICAL countdown_missed_silently even when
//      hasCountdown is true — legacy presence is not accounting.

import { describe, expect, test } from "bun:test";
import {
  applyCountdownModelToDraft,
  buildDeterministicDraft,
  buildSourceInventory,
  compareDraftWithSource,
} from "../server/src/actions";

const URL = "https://stepprs.com/products/massage";

// The live Stepprs SBF sale bar (see the SBF_LIKE fixture in
// tests/unit/countdown-detect.spec.ts for the full shape notes),
// trimmed to the bar + its bound script.
const SBF_PAGE = `<html><head><title>Massage Insoles</title></head><body>
<style>/* Countdown */ .sbf-timer { display: flex; } .sbf-chip { background: #000; color: #fff; }</style>
<section><div class="sbf-bar" data-sbf-bar>
  <div class="sbf-inner">
    <div class="sbf-text"><strong class="sbf-head" data-sbf-head>BLACK FRIDAY SALE</strong>
    <span class="sbf-sub"><span data-sbf-offer>UP TO 75% OFF</span></span></div>
    <div class="sbf-timer" role="timer" aria-label="Sale ends in">
      <div class="sbf-unit"><span class="sbf-chip" data-sbf-h>00</span><span class="sbf-label">Hrs</span></div>
      <span class="sbf-sep">:</span>
      <div class="sbf-unit"><span class="sbf-chip" data-sbf-m>00</span><span class="sbf-label">Min</span></div>
      <span class="sbf-sep">:</span>
      <div class="sbf-unit"><span class="sbf-chip" data-sbf-s>00</span><span class="sbf-label">Sec</span></div>
    </div>
  </div>
</div></section>
<p><strong>NOT SOLD ON AMAZON/EBAY</strong></p>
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
</body></html>`;

describe("countdown gate — SBF page (draft-65 failure form)", () => {
  test("the deterministic pipeline accounts a Tier 1 daily-reset countdown", () => {
    const built = buildDeterministicDraft(SBF_PAGE, URL, {});
    const draft = built.draft;
    expect(draft.countdownRenderTier).toBe(1);
    expect(draft.countdownDetectionSource).toBe("dom_scoring");
    expect(draft.countdownEndMode).toBe("daily_reset");
    expect(draft.countdownDailyCutoff).toBe("00:00");
    expect(draft.countdownHeading).toBe("BLACK FRIDAY SALE");
    const inv = buildSourceInventory(SBF_PAGE, URL, "");
    inv.coverageUnaccounted = built.coverageUnaccounted;
    const gate = compareDraftWithSource(draft, inv, []);
    expect(
      gate.items.filter((i) => i.code === "countdown_missed_silently"),
    ).toEqual([]);
  });

  test("a null-detection stamp ('none', tier 0) + legacy hasCountdown still trips the sentinel", () => {
    const built = buildDeterministicDraft(SBF_PAGE, URL, {});
    const draft = built.draft;
    // Reproduce the pre-fix pipeline outcome on the same page:
    // detector null → the "none" stamp; legacy urgency presence
    // stays true and the countdown section stays listed.
    applyCountdownModelToDraft(draft, null);
    expect(draft.countdownDetectionSource).toBe("none");
    expect(draft.countdownRenderTier).toBe(0);
    expect(draft.hasCountdown).toBe(true);
    const inv = buildSourceInventory(SBF_PAGE, URL, "");
    inv.coverageUnaccounted = built.coverageUnaccounted;
    const gate = compareDraftWithSource(draft, inv, []);
    const hits = gate.items.filter(
      (i) => i.code === "countdown_missed_silently",
    );
    expect(hits.length).toBe(1);
    expect(hits[0]?.level).toBe("critical");
  });
});
