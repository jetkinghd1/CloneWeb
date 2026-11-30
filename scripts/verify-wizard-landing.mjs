// Wizard landing — REAL EXECUTION proof (2026-11-30).
//
// The defect (user report, build 14): an analysis finished,
// the result panel rendered ("Đã đọc xong · khớp 96/100"), but
// wizard step 2 never opened and step 3 was unreachable. The
// landing paths themselves were proven correct by execution
// (direct mutation success AND the recovery poll both open the
// wizard on the real production drafts 90/91); the gap is the
// REMOUNT case: if the app remounts while a run is in flight —
// page reload, or the shell swapping in a freshly published
// build — the in-flight mutation and its wizard landing die
// with the old mount, the server still saves the row, and the
// remounted app's history seed loads that row into the form +
// panel WITHOUT ever opening the wizard (reproduced exactly:
// panel of bản 91 rendered, wizard absent).
//
// The fix this gate locks:
//   1. A seed load whose newest analysis is FRESH
//      (isFreshAnalysisLanding, <= 15 min) completes the
//      interrupted landing: palette snapshot + wizard step 2.
//      An OLD saved clone still seeds silently.
//   2. The result panel carries a "Kiểm tra sản phẩm →"
//      re-entry button that opens step 2 for the loaded
//      analysis at any time.
//
// This gate serves the REAL built app against a stub whose
// only analysis is the locked Stepprs fixture, once with a
// fresh createdAt and once with an old one, and drives both
// phases in Chromium.

import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "..");
const draft = JSON.parse(
  readFileSync(join(root, "tests", "fixtures", "stepprs-draft.json"), "utf8"),
);
const URL_ = "https://stepprs.com/products/massage";
const MIME = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

const failures = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(name);
}

const build = spawnSync("bun", ["./client/build.mjs"], {
  cwd: root,
  env: { ...process.env, HATCH_SPACES_BUILD_DRIVER: "1" },
  stdio: "pipe",
});
if (build.status !== 0) {
  console.error("client build failed:\n" + build.stderr.toString());
  process.exit(1);
}

function startStub(port, createdAt) {
  const summary = {
    id: 48,
    url: URL_,
    pageTitle: draft.productName || "Massage Insoles",
    source: "shopify-json",
    partial: false,
    createdAt,
    previewImage: `./blobs/${Buffer.from("analysis-media/verifyharness/preview.webp").toString("base64url")}`,
    gateScore: 96,
  };
  const server = Bun.serve({
    port,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname.endsWith("/actions") && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const action = String(body.action ?? "");
        if (action === "listAnalyses")
          return Response.json({ data: { analyses: [summary] } });
        if (action === "getAnalysis")
          return Response.json({
            data: {
              id: 48,
              url: URL_,
              pageTitle: summary.pageTitle,
              source: "shopify-json",
              draft,
            },
          });
        if (action === "getAnalysisJob")
          return Response.json({ data: { job: null } });
        if (action === "listSnapshots")
          return Response.json({ data: { snapshots: [] } });
        return Response.json({ data: { ok: true } });
      }
      if (url.pathname.includes("/blobs/")) {
        const png = Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
          "base64",
        );
        return new Response(png, { headers: { "content-type": "image/png" } });
      }
      let path = url.pathname;
      if (path === "/" || path === "") path = "/index.html";
      const file = Bun.file(join(root, "client", "dist", path));
      if (await file.exists())
        return new Response(file, {
          headers: { "content-type": MIME[extname(path)] ?? "application/octet-stream" },
        });
      return new Response(Bun.file(join(root, "client", "dist", "index.html")), {
        headers: { "content-type": "text/html" },
      });
    },
  });
  return server;
}

const wizardSel = '[role="dialog"][aria-label^="Bước 2"]';
const browser = await chromium.launch({ args: ["--no-sandbox"] });
try {
  // --- Phase A: FRESH seed completes the interrupted landing ---
  const fresh = startStub(4421, new Date().toISOString());
  try {
    const page = await browser.newPage();
    await page.goto("http://127.0.0.1:4421/", { waitUntil: "domcontentloaded" });
    let opened = false;
    try {
      await page.locator(wizardSel).waitFor({ state: "visible", timeout: 15000 });
      opened = true;
    } catch {}
    check("fresh seed opens wizard step 2 (interrupted landing completed)", opened);
    if (opened) {
      await page.keyboard.press("Escape");
      let hidden = false;
      try {
        await page.locator(wizardSel).waitFor({ state: "hidden", timeout: 5000 });
        hidden = true;
      } catch {}
      check("Escape closes the wizard", hidden);
      await page.getByRole("button", { name: /Kiểm tra sản phẩm/ }).click();
      let reopened = false;
      try {
        await page.locator(wizardSel).waitFor({ state: "visible", timeout: 8000 });
        reopened = true;
      } catch {}
      check("panel re-entry button reopens wizard step 2", reopened);
    }
    await page.close();
  } finally {
    fresh.stop(true);
  }

  // --- Phase B: OLD seed stays silent --------------------------
  const old = startStub(4423, new Date(Date.now() - 2 * 3_600_000).toISOString());
  try {
    const page = await browser.newPage();
    await page.goto("http://127.0.0.1:4423/", { waitUntil: "domcontentloaded" });
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(4000);
    const wizVisible = await page.locator(wizardSel).isVisible().catch(() => false);
    check("old seed does NOT open the wizard", !wizVisible);
    const text = await page.locator("body").innerText();
    check("old seed still loads the result panel", text.includes("Đã đọc xong"));
    // The seed must not open the editor either — but the card
    // click must (its label promises "Mở … trong editor"; the
    // silent-load behaviour was the second half of the user's
    // 2026-11-30 report).
    check(
      "old seed does NOT open the editor",
      (await page.locator("[data-rail-node]").count()) === 0,
    );
    await page
      .getByRole("button", { name: /Mở bản clone .* trong editor/ })
      .first()
      .click();
    let editorOpened = false;
    try {
      await page.waitForSelector("[data-rail-node]", { timeout: 15000 });
      editorOpened = true;
    } catch {}
    check("dashboard card click opens the editor with the draft", editorOpened);
    await page.close();
  } finally {
    old.stop(true);
  }
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error(`WIZARD LANDING PROOF: FAIL (${failures.length})`);
  process.exit(1);
}
console.log("WIZARD LANDING PROOF: PASS");
