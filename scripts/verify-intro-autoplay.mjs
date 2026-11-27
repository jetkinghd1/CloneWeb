// Intro Ambient Autoplay Proof (Playwright) — part of `npm run verify`.
//
// The intro's ambient video defect (2026-11-27): the analyzer data
// and the poster→video binding were both correct, yet the rendered
// intro sat paused on its poster in the user's editor — the clone
// relied on the `autoplay` ATTRIBUTE alone, which autoplay policy
// silently ignores (embedded shells, low-engagement browsers), and
// nothing ever called play(). The source's own construct is
// JS-driven (<internal-video data-autoplay> whose script starts
// playback). The clone now starts playback programmatically on
// every surface (programmatic play() + viewport retry + a one-time
// first-interaction unlock). This proof renders the REAL analyzer
// output (tests/fixtures/stepprs-draft-48.json — the production
// draft, byte-for-byte, opaque blob tokens included) through
// buildPreviewHtml, serves it over localhost with stand-in media
// bytes routed by the decoded blob key, and asserts in a real
// browser:
//   A. with a permissive autoplay policy the intro <video> is
//      PLAYING on load and its currentTime advances;
//   B. under the default (blocking) policy the video starts
//      playing after the first pointer interaction (the unlock).
//
// Run with bun (it imports the TS modules directly):
//   bun scripts/verify-intro-autoplay.mjs

import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyDraft,
  blankForm,
  modulesFromDetected,
} from "../client/src/clone-shared.ts";
import { buildPreviewHtml } from "../client/src/export.ts";

const draft = JSON.parse(
  await readFile(
    new URL("../tests/fixtures/stepprs-draft-48.json", import.meta.url),
    "utf8",
  ),
);
const form = applyDraft(
  blankForm(),
  draft,
  "https://stepprs.com/products/massage",
);
const modules = modulesFromDetected(draft.detectedSections);
const pageHtml = buildPreviewHtml(form, modules, {
  baseUrl: "./",
  forExport: false,
});
if (!pageHtml.includes("data-ambient-video")) {
  throw new Error(
    "rendered preview carries no ambient intro video — the poster→video binding regressed",
  );
}
if (!pageHtml.includes("__cspAmbient")) {
  throw new Error(
    "rendered preview carries no ambient playback bootstrap script",
  );
}

// Stand-in media: tiny generated payloads, routed by the decoded
// blob key's real extension (the draft's tokens stay untouched).
const dir = mkdtempSync(join(tmpdir(), "csp-intro-proof-"));
execFileSync(
  "ffmpeg",
  [
    "-y", "-f", "lavfi", "-i", "color=c=orange:s=320x240:r=10:d=3",
    "-pix_fmt", "yuv420p", join(dir, "clip.mp4"),
  ],
  { stdio: "ignore" },
);
execFileSync(
  "ffmpeg",
  [
    "-y", "-f", "lavfi", "-i", "color=c=white:s=320x240:d=0.1",
    "-frames:v", "1", join(dir, "still.jpg"),
  ],
  { stdio: "ignore" },
);

const server = Bun.serve({
  port: 4321,
  fetch(req) {
    const u = new URL(req.url);
    if (u.pathname.startsWith("/blobs/")) {
      const key = Buffer.from(u.pathname.slice("/blobs/".length), "base64")
        .toString("utf8")
        .split("?")[0];
      const isVideo = key.toLowerCase().endsWith(".mp4");
      return new Response(Bun.file(join(dir, isVideo ? "clip.mp4" : "still.jpg")));
    }
    return new Response(pageHtml, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  },
});

async function videoState(page) {
  return page.evaluate(() => {
    const v = document.querySelector("video[data-ambient-video]");
    if (!v) return null;
    return {
      paused: v.paused,
      currentTime: v.currentTime,
      readyState: v.readyState,
      muted: v.muted,
    };
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let browserA;
let browserB;
try {
  // A — permissive policy: plays on load, time advances.
  browserA = await chromium.launch({
    headless: true,
    args: ["--autoplay-policy=no-user-gesture-required"],
  });
  const pageA = await browserA.newPage();
  await pageA.goto(`http://127.0.0.1:${server.port}/`, {
    waitUntil: "load",
  });
  await pageA.waitForSelector("video[data-ambient-video]");
  await sleep(700);
  const a0 = await videoState(pageA);
  await sleep(1100);
  const a1 = await videoState(pageA);
  if (!a0 || !a1) throw new Error("ambient video element missing (A)");
  if (a0.paused || a1.paused) {
    throw new Error(
      `permissive-policy proof failed: video is paused (t0=${JSON.stringify(a0)}, t1=${JSON.stringify(a1)})`,
    );
  }
  if (!(a1.currentTime > a0.currentTime || a1.currentTime < a0.currentTime)) {
    throw new Error(
      `permissive-policy proof failed: currentTime did not move (${a0.currentTime} -> ${a1.currentTime})`,
    );
  }
  console.log(
    `autoplay proof: playing on load, currentTime ${a0.currentTime.toFixed(2)} -> ${a1.currentTime.toFixed(2)}`,
  );
  await browserA.close();
  browserA = undefined;

  // B — default policy: blocked on load is acceptable, but the
  // first pointer interaction must unlock playback.
  browserB = await chromium.launch({ headless: true });
  const pageB = await browserB.newPage();
  await pageB.goto(`http://127.0.0.1:${server.port}/`, {
    waitUntil: "load",
  });
  await pageB.waitForSelector("video[data-ambient-video]");
  await sleep(700);
  await pageB.mouse.click(40, 40);
  await sleep(1200);
  const b1 = await videoState(pageB);
  if (!b1) throw new Error("ambient video element missing (B)");
  if (b1.paused) {
    throw new Error(
      `interaction-unlock proof failed: video still paused after a pointer interaction (${JSON.stringify(b1)})`,
    );
  }
  console.log(
    `unlock proof: playing after first interaction, currentTime ${b1.currentTime.toFixed(2)}`,
  );
  console.log("INTRO AMBIENT AUTOPLAY PROOF: PASS");
} finally {
  if (browserA) await browserA.close();
  if (browserB) await browserB.close();
  server.stop();
}
