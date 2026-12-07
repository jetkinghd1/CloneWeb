// Ambient intro video — REAL APP SURFACE proof (2026-11-28).
//
// verify:intro proves the standalone-HTML surface (buildPreviewHtml
// + its inline play script). The surface the user actually looks
// at had NO playback proof: draft 65 (production-shaped, ./blobs
// tokens) sat on its poster on the user's machine while every
// harness stayed green (§7b simulation drift).
//
// Lối A update (2026-11-30): the React preview surfaces this
// proof used to sample (the form's "Xem trước trực tiếp" and
// the in-app editor canvas) are RETIRED — the canvas now lives
// on the bridge-served package page. This proof boots the REAL
// built client against a stub action server seeded with the
// production-shaped draft-48 fixture, lets the editor auto-push
// its canvas package to a stub bridge (real blob bytes with
// their recorded content types, via getLocalPreviewMediaChunk),
// serves that pushed package, and asserts the ambient intro
// video is genuinely PLAYING (not paused, time advancing,
// loop-wrap aware) on it.

import { Database } from "bun:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { chromium } from "playwright";
import { acquireVerifyLock } from "./verify-lock.mjs";

// Single-instance lock: this gate binds the stub bridge port
// 4173 (G3, 2026-12-01 — no more EADDRINUSE fake FAILs when
// gates overlap).
await acquireVerifyLock("verify:ambient");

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
function actionData(action, args) {
  switch (action) {
    case "listAnalyses":
      return { analyses: [summary] };
    case "getAnalysis":
      return { id: 48, url: summary.url, pageTitle: summary.pageTitle, source: "shopify-json", draft };
    case "listSnapshots":
      return { snapshots: [] };
    case "getLocalPreviewMediaChunk": {
      // The canvas packager fetches stored media through this
      // action (see verify:canvasbridge for the same contract).
      const url = String(args?.url ?? "");
      const offset = Number(args?.offset ?? 0);
      const m = /\.\/blobs\/([A-Za-z0-9_-]+)/.exec(url);
      const found = m ? blobBytes(m[1]) : null;
      if (!found) {
        return { ok: false, status: 404, contentType: "", totalSize: 0, chunkBase64: "", done: true, reason: "gate: blob missing" };
      }
      const CHUNK = 4 * 1024 * 1024;
      const slice = found.bytes.subarray(offset, offset + CHUNK);
      return {
        ok: true,
        status: 200,
        contentType: found.type,
        totalSize: found.bytes.length,
        chunkBase64: Buffer.from(slice).toString("base64"),
        done: offset + slice.length >= found.bytes.length,
        reason: "",
      };
    }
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
      return Response.json({ data: actionData(String(body.action ?? ""), body.args ?? {}) });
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

// Stub bridge (4173) capturing the editor's canvas pushes, and
// a package server that serves the latest push — the ambient
// surface under test is that pushed package page.
const canvasPushes = [];
const bridgeCors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Private-Network": "true",
};
const bridge = Bun.serve({
  port: 4173,
  async fetch(req) {
    const u = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: bridgeCors });
    if (u.pathname === "/health") {
      return Response.json({ ok: true, app: "clone-studio-preview-bridge", version: 1 }, { headers: bridgeCors });
    }
    if (req.method === "POST" && u.pathname === "/canvas") {
      const body = await req.json().catch(() => ({}));
      canvasPushes.push({ at: Date.now(), files: body.files ?? [] });
      return Response.json({ ok: true, url: "http://127.0.0.1:4173/canvas/" }, { headers: bridgeCors });
    }
    if (req.method === "POST" && u.pathname === "/canvas-state") {
      return Response.json({ ok: true }, { headers: bridgeCors });
    }
    if (req.method === "GET" && u.pathname.startsWith("/canvas-events/")) {
      return Response.json({ ok: true, events: [], lastSeq: 0 }, { headers: bridgeCors });
    }
    return new Response("not found", { status: 404, headers: bridgeCors });
  },
});
const pkgServer = Bun.serve({
  port: 0,
  fetch(req) {
    const u = new URL(req.url);
    const push = canvasPushes[canvasPushes.length - 1];
    const rel = u.pathname === "/" ? "index.html" : decodeURIComponent(u.pathname.replace(/^\//, ""));
    const entry = (push?.files ?? []).find((f) => f.path === rel);
    if (!entry) return new Response("not found", { status: 404 });
    const data = Buffer.from(entry.base64, "base64");
    let type = "application/octet-stream";
    if (rel.endsWith(".html")) type = "text/html";
    else if (data[0] === 0x89 && data[1] === 0x50) type = "image/png";
    else if (data[0] === 0xff && data[1] === 0xd8) type = "image/jpeg";
    else if (data.subarray(0, 4).toString("latin1") === "RIFF") type = "image/webp";
    else if (data.subarray(4, 8).toString("latin1") === "ftyp") type = "video/mp4";
    return new Response(data, { headers: { "Content-Type": type } });
  },
});
const PKG_BASE = `http://127.0.0.1:${pkgServer.port}`;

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
  const editorBtn = page.getByRole("button", { name: /trình sửa trực quan/ });
  check((await editorBtn.count()) > 0, "editor button present");
  if (await editorBtn.count()) {
    await editorBtn.first().click();
    await page.waitForSelector("[data-rail-node]", { timeout: 20000 });
    // The editor auto-pushes its canvas package to the bridge;
    // wait for a push whose index carries the ambient intro.
    let pushedHtml = "";
    for (let i = 0; i < 60 && !pushedHtml; i++) {
      const push = canvasPushes[canvasPushes.length - 1];
      const entry = (push?.files ?? []).find((f) => f.path === "index.html");
      const html = entry ? Buffer.from(entry.base64, "base64").toString("utf8") : "";
      if (html.includes('data-ambient-video="intro"')) pushedHtml = html;
      if (!pushedHtml) await page.waitForTimeout(800);
    }
    check(pushedHtml.length > 0, "editor auto-pushed a canvas package carrying the ambient intro");
    if (pushedHtml) {
      const pkg = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      const pkgErrors = [];
      pkg.on("pageerror", (e) => pkgErrors.push(String(e).slice(0, 160)));
      await pkg.goto(`${PKG_BASE}/index.html`, { waitUntil: "load" });
      await pkg.waitForTimeout(600);
      await samplePlaying(
        pkg,
        pkg.locator('video[data-ambient-video="intro"]'),
        "canvas package (bridge surface)",
      );
      check(pkgErrors.length === 0, "no package page errors", pkgErrors[0] ?? "");
      await pkg.close();
    }
  }
  check(pageErrors.length === 0, "no page errors", pageErrors[0] ?? "");
} finally {
  await browser.close();
  server.stop();
  bridge.stop();
  pkgServer.stop();
  idx.close();
}

if (failures > 0) {
  console.error(`AMBIENT SURFACE PROOF: ${failures} check(s) failed`);
  process.exit(1);
}
console.log("AMBIENT SURFACE PROOF: PASS");
