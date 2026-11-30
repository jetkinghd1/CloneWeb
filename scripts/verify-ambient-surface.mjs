// Ambient intro video — REAL APP SURFACE proof (2026-11-28).
//
// verify:intro proves the standalone-HTML surface (buildPreviewHtml
// + its inline play script). The surfaces the user actually looks
// at — the form's "Xem trước trực tiếp" and the editor canvas —
// render through the React <Preview> component instead, and that
// surface had NO playback proof: draft 65 (production-shaped,
// ./blobs tokens) sat on its poster on the user's machine while
// every harness stayed green (§7b simulation drift). This proof
// boots the REAL built client against a stub action server seeded
// with the production-shaped draft-48 fixture, serves the REAL
// blob bytes with their recorded content types, and asserts the
// ambient intro video is genuinely PLAYING (not paused, time
// advancing, loop-wrap aware) on BOTH React surfaces.

import { Database } from "bun:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "..");
const draft = JSON.parse(
  readFileSync(join(root, "tests", "fixtures", "stepprs-draft-48.json"), "utf8"),
);

const idx = new Database(join(root, "blobs", "index.sqlite"), { readonly: true });
function blobBytes(token) {
  let key;
  try {
    key = Buffer.from(token, "base64url").toString("utf8");
  } catch {
    return null;
  }
  const r = idx
    .query("select object_id, content_type from blobs where key = ?")
    .get(key);
  if (!r) return null;
  const f = join(root, "blobs", "objects", r.object_id.slice(0, 2), r.object_id);
  return existsSync(f)
    ? { bytes: readFileSync(f), type: r.content_type || "application/octet-stream" }
    : null;
}

const summary = {
  id: 48,
  url: "https://stepprs.com/products/massage",
  pageTitle: draft.productName || "Massage Insoles",
  source: "shopify-json",
  partial: false,
  // Deliberately OLD — see scripts/verify-server.mjs (a fresh
  // seed would open wizard step 2 over this surface).
  createdAt: "2026-11-20T08:00:00.000Z",
};
function actionData(action) {
  switch (action) {
    case "listAnalyses":
      return { analyses: [summary] };
    case "getAnalysis":
      return { id: 48, url: summary.url, pageTitle: summary.pageTitle, source: "shopify-json", draft };
    case "listSnapshots":
      return { snapshots: [] };
    default:
      return { ok: true };
  }
}

const MIME = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg",
  ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2",
};
const PORT = 4398;
const server = Bun.serve({
  port: PORT,
  async fetch(req) {
    const u = new URL(req.url);
    if (u.pathname.startsWith("/blobs/")) {
      const b = blobBytes(decodeURIComponent(u.pathname.slice(7)));
      return b
        ? new Response(b.bytes, { headers: { "Content-Type": b.type } })
        : new Response("not found", { status: 404 });
    }
    if (u.pathname.endsWith("/actions") && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      return Response.json({ data: actionData(String(body.action ?? "")) });
    }
    const p = u.pathname === "/" ? "/index.html" : u.pathname;
    const file = join(root, "client", "dist", p);
    if (existsSync(file)) {
      return new Response(readFileSync(file), {
        headers: { "Content-Type": MIME[extname(file)] || "application/octet-stream" },
      });
    }
    const index = join(root, "client", "dist", "index.html");
    return new Response(readFileSync(index), { headers: { "Content-Type": "text/html" } });
  },
});

let failures = 0;
const check = (ok, label, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? ` — ${extra}` : ""}`);
  if (!ok) failures++;
};

async function samplePlaying(page, locator, label) {
  const count = await locator.count();
  check(count > 0, `${label}: ambient intro <video> is rendered`, `count=${count}`);
  if (!count) return;
  const v = locator.first();
  await v.scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(700);
  const s1 = await v.evaluate((el) => ({
    paused: el.paused, t: el.currentTime, rs: el.readyState,
    dur: el.duration || 0, err: el.error?.code ?? null,
  }));
  await page.waitForTimeout(1500);
  const s2 = await v.evaluate((el) => ({
    paused: el.paused, t: el.currentTime, rs: el.readyState, err: el.error?.code ?? null,
  }));
  const advanced = s2.t > s1.t + 0.05;
  const wrapped = s1.dur > 0 && s1.t > s1.dur - 1.7 && s2.t < s1.t;
  check(
    !s2.paused && s2.rs >= 3 && (advanced || wrapped),
    `${label}: intro video is playing (production-shaped draft)`,
    `t ${s1.t.toFixed(2)} -> ${s2.t.toFixed(2)}, paused=${s2.paused}, readyState=${s2.rs}, err=${s2.err}`,
  );
}

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 160)));
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  const reopen = page.getByRole("button", { name: "Mở lại vào form" });
  if (await reopen.count()) {
    await reopen.first().click();
    await page.waitForLoadState("networkidle");
  }
  await page.waitForTimeout(800);
  await samplePlaying(
    page,
    page.locator('video[data-ambient-video="intro"]'),
    "form preview",
  );
  const editorBtn = page.getByRole("button", { name: /Sửa trực quan/ });
  check((await editorBtn.count()) > 0, "editor button present");
  if (await editorBtn.count()) {
    await editorBtn.first().click();
    await page.waitForSelector("[data-rail-node]", { timeout: 20000 });
    await page.waitForTimeout(800);
    await samplePlaying(
      page,
      page.locator('.csp-editor-canvas video[data-ambient-video="intro"]'),
      "editor canvas",
    );
  }
  check(pageErrors.length === 0, "no page errors", pageErrors[0] ?? "");
} finally {
  await browser.close();
  server.stop();
  idx.close();
}

if (failures > 0) {
  console.error(`AMBIENT SURFACE PROOF: ${failures} check(s) failed`);
  process.exit(1);
}
console.log("AMBIENT SURFACE PROOF: PASS");
