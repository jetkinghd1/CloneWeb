// Build 65 (WS4) — capture reliability (Gemini ruling Q6):
// adaptive budget 45-120s, scrollytelling fast-stride,
// Stage-A lock + heartbeat before the BehaviorProbe,
// probes capped at 4s, and the app claim loop's watchdog
// (20s heartbeat silence / 135s ceiling, abort + ONE
// retry, then FAILED). Counterfactuals: a 35,000px page
// with a 15,000px sticky hero must produce a full Stage-A
// manifest inside its ~105s budget; a silent bridge must
// abort at ~20s, retry once, and fail at ~42s.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { runSyncCaptureWithWatchdog } from "../client/src/capture-ingest";

const captureSrc = readFileSync(
  new URL("../tools/chrome-companion/capture.js", import.meta.url),
  "utf8",
);
const swSrc = readFileSync(
  new URL("../tools/chrome-companion/sw.js", import.meta.url),
  "utf8",
);
const relaySrc = readFileSync(
  new URL("../tools/chrome-companion/relay.js", import.meta.url),
  "utf8",
);

describe("Build 65 WS4 — adaptive budget formula", () => {
  const m = /function adaptiveBudgetMs\(screens, sections\) \{[\s\S]*?\n  \}/
    .exec(captureSrc);
  const budget = new Function(
    `${m![0]}; return adaptiveBudgetMs;`,
  )() as (screens: number, sections: number) => number;

  test("floor, scaling, and ceiling", () => {
    expect(budget(1, 0)).toBe(45000);
    // The ruling's simulated page: 35,000px / 900px
    // viewport = 39 screens, 10 sections -> ~105s.
    expect(budget(39, 10)).toBe(30000 + 39 * 1800 + 10 * 800);
    expect(budget(39, 10)).toBeGreaterThanOrEqual(100000);
    expect(budget(39, 10)).toBeLessThanOrEqual(110000);
    expect(budget(200, 100)).toBe(120000);
  });

  test("the fixed 45s race is gone; stage locks + caps are in the source", () => {
    expect(captureSrc).not.toContain("capture exceeded 45s");
    expect(captureSrc).toContain("TIMEOUT_STAGE_A");
    expect(captureSrc).toContain('captureHeartbeat("stage_a_locked")');
    expect(captureSrc).toContain('captureHeartbeat("manifest_ready")');
    expect(captureSrc).toContain("timedOutProbes");
    // Stage-A heartbeat fires BEFORE the probe race.
    const lockIdx = captureSrc.indexOf('captureHeartbeat("stage_a_locked")');
    const raceIdx = captureSrc.indexOf("captureBehaviorProbe(),", lockIdx);
    expect(lockIdx).toBeGreaterThan(0);
    expect(raceIdx).toBeGreaterThan(lockIdx);
    // Probe cap.
    expect(captureSrc).toContain("sleep(4000)");
    // Heartbeat plumbing on the SW + relay sides.
    expect(swSrc).toContain("csp-capture-heartbeat");
    expect(swSrc).toContain("bridge:capture_status");
    expect(swSrc).toContain("bridge:abort_capture");
    expect(relaySrc).toContain('"bridge:capture_status": true');
    expect(relaySrc).toContain('"bridge:abort_capture": true');
  });
});

describe("Build 65 WS4 — claim-loop watchdog counterfactual", () => {
  test("silent bridge: abort at ~20s, ONE retry, FAILED at ~42s", async () => {
    let t = 0;
    let aborts = 0;
    let syncCalls = 0;
    const err = await runSyncCaptureWithWatchdog("https://x.example/p", {
      requestSync: () => {
        syncCalls++;
        return new Promise(() => {});
      },
      fetchHeartbeat: async () => null,
      abort: async () => {
        aborts++;
      },
      now: () => t,
      sleepMs: async (ms) => {
        t += ms;
      },
    }).catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("capture_watchdog_timeout");
    expect(syncCalls).toBe(2);
    expect(aborts).toBe(2);
    expect(t).toBeGreaterThanOrEqual(40000);
    expect(t).toBeLessThanOrEqual(46000);
  });

  test("live heartbeats + a reply: returns on attempt 1, no abort", async () => {
    let t = 0;
    let aborts = 0;
    const out = await runSyncCaptureWithWatchdog("https://x.example/p", {
      requestSync: async () => {
        t += 6000;
        return { ok: true, outcomes: [{ url: "https://x.example/p", status: "captured", reason: "" }] };
      },
      fetchHeartbeat: async () => ({ phase: "scroll_progress", url: "https://x.example/p", at: t }),
      abort: async () => {
        aborts++;
      },
      now: () => t,
      sleepMs: async (ms) => {
        t += ms;
      },
    });
    expect(out.attempts).toBe(1);
    expect(out.reply.ok).toBe(true);
    expect(aborts).toBe(0);
  });
});

describe("Build 65 WS4 — simulated tall-page capture (Playwright)", () => {
  test("35,000px page with a sticky hero returns a full Stage-A manifest", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1470, height: 950 } });
      const sections = Array.from({ length: 10 }, (_, i) =>
        `<section style="min-height:2000px;padding:20px"><h2>Section ${i}</h2><p>${"Long product copy about comfort and support. ".repeat(12)}</p><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="200" height="200"></section>`,
      ).join("");
      await page.setContent(
        `<!doctype html><html><head><title>Tall</title></head><body><main>` +
          `<div style="position:sticky;top:0;height:15000px;background:#eef">Sticky hero</div>` +
          sections +
          `</main></body></html>`,
        { waitUntil: "load" },
      );
      await page.addScriptTag({
        content: `
          window.__cspBeats = [];
          window.chrome = {
            runtime: {
              onMessage: {
                addListener: function (fn) { window.__cspListener = fn; },
              },
              sendMessage: function (msg, cb) {
                if (msg && msg.type === "csp-capture-heartbeat") {
                  window.__cspBeats.push({ phase: String(msg.phase || "") });
                  return;
                }
                if (cb) cb({ ok: false, tiles: [] });
              },
            },
          };
        `,
      });
      await page.addScriptTag({
        content: readFileSync(
          new URL("../tools/chrome-companion/capture.js", import.meta.url),
          "utf8",
        ),
      });
      const manifest = await page.evaluate(
        () =>
          new Promise<Record<string, unknown>>((resolve, reject) => {
            const w = window as unknown as {
              __cspListener: (
                msg: unknown,
                sender: unknown,
                sendResponse: (r: unknown) => void,
              ) => boolean;
            };
            const timer = setTimeout(
              () => reject(new Error("capture did not answer in 100s")),
              100000,
            );
            const keep = w.__cspListener(
              { type: "csp-capture-behavior" },
              {},
              (resp: unknown) => {
                clearTimeout(timer);
                resolve(
                  (resp as { manifest: Record<string, unknown> }).manifest,
                );
              },
            );
            void keep;
          }),
      );
      const beats = await page.evaluate(
        () =>
          (window as unknown as { __cspBeats: { phase: string }[] })
            .__cspBeats.map((b) => b.phase),
      );
      expect(manifest.captureError ?? null).toBeNull();
      expect(typeof manifest.renderedHtml).toBe("string");
      expect((manifest.renderedHtml as string).length).toBeGreaterThan(1000);
      expect(beats).toContain("window_open");
      expect(beats).toContain("stage_a_locked");
      expect(beats).toContain("manifest_ready");
      expect(beats.indexOf("stage_a_locked")).toBeLessThan(
        beats.indexOf("manifest_ready"),
      );
    } finally {
      await browser.close();
    }
  }, 120000);
});
