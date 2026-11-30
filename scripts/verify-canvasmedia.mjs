// verify-canvasmedia (đợt 2 vòng 2, 2026-11-30): the
// production-shaped canvas media gate.
//
// Why this gate exists: Stage 3 on build 17 (draft 93, the
// user's machine) showed the editor canvas painting 40/43
// images black — the production shell refuses <img> loads of
// the stored ./blobs media inside a Shadow DOM tree (chip
// "Ảnh canvas: 3/43"; the 3 survivors were external https
// review images), while light-DOM <img> in the same document
// (dashboard thumbnail) loaded the same tokens fine. The
// sandbox gates of the shadow era could not see this: their
// Chromium loads shadow-tree images happily. The fix mounted
// the canvas in light DOM; this gate locks that in:
//
//   1. ARCHITECTURE: the canvas host element has NO shadow
//      root and the renderer's .csp-page lives under its
//      light-DOM [data-csp-content] container.
//   2. PAINT: serving the REAL app (client/dist) with a real
//      production draft (93, fallback 92) and REAL blob bytes
//      from the app store, the banner and first gallery-slide
//      images load (naturalWidth > 0) and actually paint —
//      a drawImage pixel sample must not be uniformly black.
//   3. NO BROKEN MEDIA: after a full canvas scroll sweep,
//      zero canvas <img> are broken (complete &&
//      naturalWidth === 0) and the editor's own "Ảnh canvas"
//      chip reports no "lỗi".
//
// The server below mirrors scripts/verify-server.mjs's action
// protocol; unlike that harness, /blobs/ answers real store
// bytes (a 1×1 stand-in cannot prove paint). Exits explicitly
// on every path (gate-exit rule).

import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "..");
const dist = join(root, "client", "dist");
const PORT = 4631;
const BASE = `http://127.0.0.1:${PORT}`;

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

let server = null;
let browser = null;
async function main() {
  // --- seed: a real production draft from the synced store --
  const db = new Database(join(root, "app.db"), { readonly: true });
  let row = db.query("SELECT id, form_json, url FROM analyses WHERE id = 93").get();
  if (!row) row = db.query("SELECT id, form_json, url FROM analyses WHERE id = 92").get();
  if (!row) throw new Error("neither draft 93 nor 92 exists in app.db — gate cannot run");
  const draft = JSON.parse(row.form_json);
  const firstToken = /\.\/blobs\/[A-Za-z0-9_-]+/.exec(row.form_json)?.[0] ?? "";
  const summary = {
    id: row.id,
    url: row.url,
    pageTitle: draft.productName || "Massage Insoles",
    source: "shopify-json",
    partial: false,
    // Deliberately OLD so the app seeds silently (no wizard
    // landing) — same trick as verify-server.mjs.
    createdAt: "2026-11-20T08:00:00.000Z",
    previewImage: firstToken,
    gateScore: 96,
  };
  const blobsDb = new Database(join(root, "blobs", "index.sqlite"), { readonly: true });

  function actionData(action, args) {
    switch (action) {
      case "listAnalyses":
        return { analyses: [summary] };
      case "getAnalysis":
        return { id: row.id, url: row.url, pageTitle: summary.pageTitle, source: "shopify-json", draft };
      case "analyzeUrl":
        return { id: row.id, url: String(args?.url || row.url), pageTitle: summary.pageTitle, source: "shopify-json", draft };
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
  server = Bun.serve({
    port: PORT,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname.endsWith("/actions") && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        return Response.json({ data: actionData(String(body.action ?? ""), body.args ?? {}) });
      }
      if (url.pathname.includes("/blobs/")) {
        const token = url.pathname.split("/blobs/")[1] ?? "";
        try {
          const b64 = token.replace(/-/g, "+").replace(/_/g, "/");
          const key = Buffer.from(b64.padEnd(Math.ceil(b64.length / 4) * 4, "="), "base64").toString("utf8");
          const oid = createHash("sha256").update(key).digest("hex");
          const file = join(root, "blobs", "objects", oid.slice(0, 2), oid);
          if (!existsSync(file)) return new Response("nf", { status: 404 });
          const meta = blobsDb.query("SELECT content_type FROM blobs WHERE object_id = ?").get(oid);
          return new Response(readFileSync(file), {
            headers: { "content-type": meta?.content_type ?? "application/octet-stream" },
          });
        } catch {
          return new Response("bad", { status: 400 });
        }
      }
      let path = url.pathname;
      if (path === "/" || path === "") path = "/index.html";
      const file = Bun.file(join(dist, path));
      if (await file.exists()) {
        return new Response(file, { headers: { "content-type": MIME[extname(path)] ?? "application/octet-stream" } });
      }
      return new Response(Bun.file(join(dist, "index.html")), { headers: { "content-type": "text/html" } });
    },
  });
  console.log(`canvasmedia server on ${BASE} (draft ${row.id})`);

  // --- drive the real app into the editor -------------------
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  page.on("pageerror", (e) => console.log("PAGEERROR:", String(e).slice(0, 140)));
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  const reopen = page.getByRole("button", { name: /Mở bản clone .* trong editor/ });
  if (await reopen.count()) {
    await reopen.first().click();
    await page.waitForLoadState("networkidle").catch(() => {});
  }
  const editorBtn = page.getByRole("button", { name: /Sửa trực quan/ });
  for (let i = 0; i < 12; i++) {
    if ((await page.locator("[data-rail-node]").count()) > 0) break;
    if (await editorBtn.count()) await editorBtn.first().click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(500);
  }
  await page.waitForSelector("[data-rail-node]", { timeout: 20000 });
  await page.waitForSelector('[data-csp-shadow-host="editor"]', { timeout: 20000 });
  await page.waitForTimeout(1500);

  // 1. Architecture lock: no shadow root on the canvas host.
  const arch = await page.evaluate(() => {
    const host = document.querySelector('[data-csp-shadow-host="editor"]');
    const content = host?.querySelector("[data-csp-content]");
    return {
      hasHost: !!host,
      shadowRoot: host?.shadowRoot ?? null,
      hasContent: !!content,
      hasPage: !!content?.querySelector(".csp-page"),
    };
  });
  check("canvas host mounts in light DOM (no shadow root)", arch.hasHost && arch.shadowRoot === null && arch.hasContent && arch.hasPage, JSON.stringify(arch));

  // 2. Banner + first gallery slide: loaded and painted.
  const samplePaint = () =>
    page.evaluate(() => {
      const rootEl = document.querySelector('[data-csp-shadow-host="editor"] [data-csp-content]');
      if (!rootEl) return null;
      const banner = rootEl.querySelector("img");
      const slide = rootEl.querySelector("[data-gallery] img, .cspg-slide img");
      const sample = (img) => {
        if (!img || !img.complete || img.naturalWidth === 0) return { loaded: false, nw: img?.naturalWidth ?? 0 };
        const c = document.createElement("canvas");
        c.width = 48; c.height = 48;
        const ctx = c.getContext("2d");
        ctx.drawImage(img, 0, 0, 48, 48);
        const d = ctx.getImageData(0, 0, 48, 48).data;
        let sum = 0, n = 0;
        const vals = [];
        for (let i = 0; i < d.length; i += 16) {
          const lum = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
          vals.push(lum); sum += lum; n++;
        }
        const mean = sum / n;
        const sd = Math.sqrt(vals.reduce((a, v) => a + (v - mean) ** 2, 0) / n);
        return { loaded: true, nw: img.naturalWidth, mean: Math.round(mean * 10) / 10, sd: Math.round(sd * 10) / 10 };
      };
      return { banner: sample(banner), slide: sample(slide) };
    });
  let paint = await samplePaint();
  for (let i = 0; i < 10 && !(paint?.banner?.loaded && paint?.slide?.loaded); i++) {
    await page.waitForTimeout(1200);
    paint = await samplePaint();
  }
  check("banner image loads", !!paint?.banner?.loaded, JSON.stringify(paint?.banner));
  check("banner image paints (not uniformly black)", !!paint?.banner?.loaded && paint.banner.mean > 12 && paint.banner.sd > 4, JSON.stringify(paint?.banner));
  check("gallery slide 1 loads", !!paint?.slide?.loaded, JSON.stringify(paint?.slide));
  check("gallery slide 1 paints (not uniformly black)", !!paint?.slide?.loaded && paint.slide.mean > 12 && paint.slide.sd > 4, JSON.stringify(paint?.slide));

  // 3. Scroll sweep → no broken images, chip reports no lỗi.
  await page.evaluate(() => {
    const host = document.querySelector('[data-csp-shadow-host="editor"]');
    let el = host;
    while (el && el !== document.body) {
      if (el.scrollHeight > el.clientHeight + 10) { el.setAttribute("data-cm-scroller", ""); break; }
      el = el.parentElement;
    }
  });
  const scroller = page.locator("[data-cm-scroller]").first();
  if (await scroller.count()) {
    await scroller.evaluate(async (el) => {
      for (let y = 0; y <= el.scrollHeight; y += 450) {
        el.scrollTop = y;
        await new Promise((r) => setTimeout(r, 90));
      }
      el.scrollTop = 0;
    });
  }
  await page.waitForTimeout(2500);
  const media = await page.evaluate(() => {
    const rootEl = document.querySelector('[data-csp-shadow-host="editor"] [data-csp-content]');
    const imgs = rootEl ? Array.from(rootEl.querySelectorAll("img")) : [];
    return {
      total: imgs.length,
      loaded: imgs.filter((i) => i.complete && i.naturalWidth > 0).length,
      broken: imgs.filter((i) => i.complete && i.naturalWidth === 0).length,
    };
  });
  check("no broken canvas images after scroll sweep", media.total > 0 && media.broken === 0, JSON.stringify(media));
  const chip = await page.locator("text=/Ảnh canvas/").first().textContent().catch(() => null);
  check("editor media chip reports no lỗi", !!chip && !chip.includes("lỗi"), String(chip));

  // 4. eBook construct: cover and heading must never overlap
  // (Stage 3 on build 17: the cover frame covered the "F" of
  // "Free eBook Offer" on the user's machine). Desktop: flex
  // row, cover at its 165px basis beside the heading. Mobile
  // toggle: single column, cover above the heading.
  const ebookProbe = () =>
    page.evaluate(() => {
      const rootEl = document.querySelector('[data-csp-shadow-host="editor"] [data-csp-content]');
      const eb = rootEl?.querySelector(".cspebook");
      if (!eb) return null;
      const R = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; };
      const cover = R(eb.querySelector(".cspebook-cover"));
      const head = R(eb.querySelector("h2, h3"));
      const overlap = cover && head
        ? Math.max(0, Math.min(cover.right, head.right) - Math.max(cover.x, head.x)) *
          Math.max(0, Math.min(cover.bottom, head.bottom) - Math.max(cover.y, head.y))
        : null;
      return { display: getComputedStyle(eb).display, cover, head, overlap };
    });
  await page.evaluate(() => document.querySelector(".cspebook")?.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(600);
  const ebDesk = await ebookProbe();
  check(
    "canvas ebook: cover beside heading, no overlap (desktop)",
    !!ebDesk && ebDesk.display === "flex" && ebDesk.overlap === 0 && Math.abs((ebDesk.cover?.w ?? 0) - 165) <= 15,
    JSON.stringify(ebDesk),
  );
  const mobileBtn = page.getByRole("button", { name: "Xem ở bề rộng Mobile" });
  if (await mobileBtn.count()) {
    await mobileBtn.first().click();
    await page.waitForTimeout(900);
    await page.evaluate(() => document.querySelector(".cspebook")?.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(500);
    const ebMob = await ebookProbe();
    check(
      "canvas ebook: cover above heading, no overlap (mobile)",
      !!ebMob && ebMob.overlap === 0 && (ebMob.cover?.bottom ?? Infinity) <= (ebMob.head?.y ?? -Infinity) + 4,
      JSON.stringify(ebMob),
    );
  }
}

try {
  await main();
} catch (e) {
  check("gate completed without exception", false, String(e).slice(0, 200));
} finally {
  try { await browser?.close(); } catch {}
  try { server?.stop(true); } catch {}
}
const failed = results.filter((r) => !r.ok).length;
console.log(`verify:canvasmedia — ${results.length - failed}/${results.length} PASS`);
process.exit(failed === 0 ? 0 : 1);
