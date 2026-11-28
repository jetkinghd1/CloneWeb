// Universal Countdown Cloning — dedicated E2E chain suite for the
// countdown module (client/src/modules/countdown). Exercises the
// whole chain the way the bundle suite does for its module:
//   detect (detect.ts, Pass A scoring + footprint) → model
//   (schema.ts) → render (CountdownRenderer.tsx, SSR) → export
//   (exporter.ts custom-liquid, 100% CSS scoped) → gate sentinel.
// The live ticking/persistence behaviour itself is proven in a real
// browser by scripts/verify-countdown-tick.mjs (part of
// `npm run verify`), since SSR cannot tick.
//
// Spec: .agents/skills/countdown-cloning/SKILL.md. Run via
// `npm run verify` (bun test tests/ discovers this file).

import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import {
  countdownSentinel,
  detectCountdown,
} from "../../client/src/modules/countdown/detect";
import { CountdownRenderer } from "../../client/src/modules/countdown/CountdownRenderer";
import {
  countdownCustomLiquid,
  countdownStandaloneHtml,
} from "../../client/src/modules/countdown/exporter";

const STEPPRS_LIKE = `
<section class="product__info-container">
  <p class="cd-heading">EXCLUSIVE SALE</p>
  <div class="cd-timer">
    <div class="cd-box"><span>02</span><label>Hours</label></div>
    <div class="cd-box"><span>08</span><label>Minutes</label></div>
    <div class="cd-box"><span>13</span><label>Seconds</label></div>
  </div>
  <p>NOT SOLD ON AMAZON/EBAY</p>
  <form action="/cart/add" method="post"><button type="submit" name="add">Add to cart</button></form>
</section>`;

describe("countdown chain — detect → model → render → export", () => {
  test("a Stepprs-like static timer becomes a Tier 1 model", () => {
    const model = detectCountdown(STEPPRS_LIKE, { fetchState: "ok" });
    expect(model).not.toBeNull();
    expect(model!.diagnostics.tier).toBe("tier1_preset");
    expect(model!.placement).toBe("buy_box");
    expect(model!.layout).toBe("boxed_digits");
    expect(model!.heading_text).toBe("EXCLUSIVE SALE");
    expect(model!.units.map((u) => u.unit)).toEqual([
      "hours",
      "minutes",
      "seconds",
    ]);
    // No script/data attrs on the source: the end behavior is an
    // HONEST estimate seeded from the static digits, flagged — never
    // silently fabricated.
    expect(model!.end_behavior.source).toBe("static_digits_inferred");
    expect(model!.end_behavior.evergreen_seconds).toBe(2 * 3600 + 8 * 60 + 13);
    expect(model!.diagnostics.gate_status).not.toBe("pass");
  });

  test("the Tier 1 model SSR-renders its heading and digits", () => {
    const model = detectCountdown(STEPPRS_LIKE, { fetchState: "ok" })!;
    const html = renderToStaticMarkup(
      createElement(CountdownRenderer, { model, instanceId: "e2e" }),
    );
    expect(html).toContain("EXCLUSIVE SALE");
    expect(html).toContain("Hours");
    expect(html).toContain("02");
  });

  test("the exported custom-liquid is fully scoped and self-contained", () => {
    const model = detectCountdown(STEPPRS_LIKE, { fetchState: "ok" })!;
    const liquid = countdownCustomLiquid(model);
    expect(liquid).toContain('data-storage-key="csp_cd_countdown-{{ block.id }}"');
    expect(liquid).toContain('data-mode="evergreen_duration"');
    // Every CSS rule lives under the block scope.
    const style = liquid.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
    expect(style.length).toBeGreaterThan(0);
    for (const rule of style.split("\n").filter(Boolean)) {
      expect(rule.startsWith("#countdown-{{ block.id }}")).toBe(true);
    }
    const standalone = countdownStandaloneHtml(model);
    expect(standalone).toContain('id="countdown-clone"');
  });

  test("the gate sentinel sees the timer in the source", () => {
    const s = countdownSentinel(STEPPRS_LIKE);
    expect(s.positive).toBe(true);
    expect(s.evidence.length).toBeGreaterThan(0);
  });
});

describe("countdown chain — FeetyFirst (Vairo app block)", () => {
  const html = readFileSync(
    "tests/fixtures/feetyfirst-cloud-insoles.html",
    "utf8",
  );

  test("the page's countdown is accounted — a real model mined from the bundle widget's data-* config, never missed", () => {
    // Superseded 2026-11-28: this test used to expect a bare
    // Tier 3 for the whole page. The page carries TWO timers —
    // the Vairo app-block mount (inline config is pure product
    // JSON, zero timer settings → that mount alone still routes
    // Tier 3 by footprint, pinned in countdown-detect.spec) and
    // the bundle widget's own timer, whose data-* config
    // (fixedDuration, 15 minutes) the data-attribute pass now
    // mines into a real Tier 1 model. "Accounted, never missed"
    // is the invariant; the tier follows the mineable config.
    const model = detectCountdown(html, { fetchState: "ok" });
    expect(model).not.toBeNull();
    expect(model!.diagnostics.tier).toBe("tier1_preset");
    expect(model!.diagnostics.detection_source).toBe("embedded_json");
    expect(model!.end_behavior.mode).toBe("evergreen_duration");
    expect(model!.end_behavior.evergreen_seconds).toBe(900);
    expect(model!.placement).toBe("buy_box");
    expect(countdownSentinel(html).positive).toBe(true);
  });
});
