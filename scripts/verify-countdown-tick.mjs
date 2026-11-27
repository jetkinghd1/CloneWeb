// Countdown Live Tick Proof (Playwright) — part of `npm run verify`.
//
// The countdown gate (countdown-cloning spec) requires proof that a
// cloned Tier 1 timer actually TICKS in a real browser and that an
// evergreen timer does NOT reset on reload (localStorage persistence
// under csp_cd_<scope>). This script renders the standalone export
// fragment (client/src/modules/countdown/exporter.ts — the same
// self-contained JS a shopper's browser runs) over a localhost HTTP
// origin (localStorage needs a real origin), then asserts:
//   1. the remaining seconds DECREASE over ~1.4s (live ticking);
//   2. after a reload the remaining time continues from where it was
//      (within tolerance) instead of resetting to the full duration.
//
// Run with bun (it imports the TS module directly):
//   bun scripts/verify-countdown-tick.mjs

import { chromium } from "playwright";
import { countdownStandaloneHtml } from "../client/src/modules/countdown/exporter.ts";
import { emptyCountdownModel } from "../client/src/modules/countdown/schema.ts";

const DURATION_SEC = 600; // 10 minutes evergreen

const model = emptyCountdownModel();
model.placement = "buy_box";
model.layout = "boxed_digits";
model.heading_text = "EXCLUSIVE SALE";
model.units = [
  { unit: "hours", label: "Hours", initial_static_value: "00" },
  { unit: "minutes", label: "Minutes", initial_static_value: "10" },
  { unit: "seconds", label: "Seconds", initial_static_value: "00" },
];
model.end_behavior.mode = "evergreen_duration";
model.end_behavior.evergreen_seconds = DURATION_SEC;
model.end_behavior.source = "data_attr";
model.end_behavior.confidence = "high";
model.diagnostics.tier = "tier1_preset";

const pageHtml = `<!doctype html><html><head><meta charset="utf-8"><title>countdown tick proof</title></head><body>${countdownStandaloneHtml(model)}</body></html>`;

const server = Bun.serve({
  port: 4319,
  fetch() {
    return new Response(pageHtml, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  },
});

const PER = { days: 86400, hours: 3600, minutes: 60, seconds: 1 };

async function remainingSeconds(page) {
  return page.evaluate(() => {
    const root = document.querySelector("[data-countdown]");
    if (!root) return -1;
    let total = 0;
    root.querySelectorAll("[data-unit]").forEach((el) => {
      const digit = el.querySelector("[data-digit]");
      const v = parseInt((digit && digit.textContent) || "0", 10) || 0;
      total += v; // unit weights applied below via attribute order
      el.setAttribute("data-seen-value", String(v));
    });
    return total;
  }).then(async () => {
    // Recompute with weights in Node-land from the painted values.
    const parts = await page.evaluate(() => {
      const out = [];
      document
        .querySelectorAll("[data-countdown] [data-unit]")
        .forEach((el) => {
          const digit = el.querySelector("[data-digit]");
          out.push({
            unit: el.getAttribute("data-unit"),
            value: parseInt((digit && digit.textContent) || "0", 10) || 0,
          });
        });
      return out;
    });
    return parts.reduce((sum, p) => sum + p.value * (PER[p.unit] ?? 0), 0);
  });
}

let browser;
try {
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.port}/`, {
    waitUntil: "load",
  });
  await page.waitForSelector("[data-countdown] [data-digit]");

  const t0 = await remainingSeconds(page);
  await new Promise((r) => setTimeout(r, 1400));
  const t1 = await remainingSeconds(page);
  const ticked = t0 - t1;
  if (!(ticked >= 1 && ticked <= 3)) {
    throw new Error(
      `live tick proof failed: remaining went ${t0} -> ${t1} over ~1.4s (expected a decrease of 1-3s)`,
    );
  }
  console.log(`tick proof: remaining ${t0}s -> ${t1}s (decreased ${ticked}s)`);

  await page.reload({ waitUntil: "load" });
  await page.waitForSelector("[data-countdown] [data-digit]");
  await new Promise((r) => setTimeout(r, 300));
  const t2 = await remainingSeconds(page);
  if (!(t2 <= t1 + 1 && t2 >= t1 - 4 && t2 <= DURATION_SEC - 2)) {
    throw new Error(
      `evergreen persistence proof failed: after reload remaining is ${t2}s (was ${t1}s, full duration ${DURATION_SEC}s) — the timer reset or jumped`,
    );
  }
  console.log(
    `persistence proof: after reload remaining ${t2}s (no reset to ${DURATION_SEC}s)`,
  );
  console.log("COUNTDOWN LIVE TICK PROOF: PASS");
} finally {
  if (browser) await browser.close();
  server.stop();
}
