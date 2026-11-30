// verify-canvasbridge (Lối A, 2026-11-30): the bridge-canvas
// gate. Replaces verify-canvasmedia, whose subject (the
// in-shell canvas host) was retired by the user's Lối A
// decision — the canvas now lives on the bridge-served page
// and the app is the control plane.
//
// Two servers, mirroring production shapes:
//   - the APP server (port 4631): the real client/dist with a
//     real production draft (93, fallback 92) and REAL blob
//     bytes — including the getLocalPreviewMediaChunk action
//     the packager fetches media through, so the editor's
//     auto-push builds a genuine canvas package.
//   - a STUB BRIDGE (port 4173, the bridge's real port): an
//     in-memory implementation of bridge.ps1's canvas contract
//     (POST /canvas, GET /canvas/*, POST/GET /canvas-state,
//     POST /canvas-event, GET /canvas-events) with the same
//     CORS/PNA echo headers. A gate-only GET /__gate exposes
//     what the bridge received.
//
// Checks:
//   1. The editor auto-pushes a canvas package + control state
//      and its panel reports the push.
//   2. The canvas page paints: every packaged <img> loads and
//      the banner + first gallery slide actually paint (pixel
//      sample, not uniformly black); zero broken after a
//      scroll sweep.
//   3. The overlay posted a ready event carrying the pushed
//      version.
//   4. Clicks select: a real click lands a select event with a
//      stamp and paints the outline; a wrapper click selects
//      exactly its module stamp.
//   5. App → canvas: a posted selectedStamp paints the outline
//      on that module; device=mobile squeezes .csp-page to
//      375px (Canvas Rule 3 on the bridge page).
//   6. Edit reload: a v2 package + state version bump reloads
//      the canvas page, which restores scroll + selection.
//   7. eBook geometry on the canvas page: flex row at desktop,
//      cover at its 165px basis, zero cover/heading overlap.
//
// Exits explicitly on every path (gate-exit rule).

import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "..");
const dist = join(root, "client", "dist");
const APP_PORT = 4631;
const APP = `http://127.0.0.1:${APP_PORT}`;
const BRIDGE_PORT = 4173;
const BRIDGE = `http://127.0.0.1:${BRIDGE_PORT}`;

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

let appServer = null;
let bridgeServer = null;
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
    createdAt: "2026-11-20T08:00:00.000Z",
    previewImage: firstToken,
    gateScore: 96,
  };
  const blobsDb = new Database(join(root, "blobs", "index.sqlite"), { readonly: true });

  function blobBytesForToken(token) {
    const b64 = token.replace(/-/g, "+").replace(/_/g, "/");
    const key = Buffer.from(b64.padEnd(Math.ceil(b64.length / 4) * 4, "="), "base64").toString("utf8");
    const oid = createHash("sha256").update(key).digest("hex");
    const file = join(root, "blobs", "objects", oid.slice(0, 2), oid);
    if (!existsSync(file)) return null;
    const meta = blobsDb.query("SELECT content_type FROM blobs WHERE object_id = ?").get(oid);
    return { bytes: readFileSync(file), contentType: meta?.content_type ?? "application/octet-stream" };
  }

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
      case "getLocalPreviewMediaChunk": {
        const url = String(args?.url ?? "");
        const offset = Number(args?.offset ?? 0);
        const m = /\.\/blobs\/([A-Za-z0-9_-]+)/.exec(url);
        if (!m) {
          return { ok: false, status: 404, contentType: "", totalSize: 0, chunkBase64: "", done: true, reason: "gate: not a stored blob" };
        }
        const found = blobBytesForToken(m[1]);
        if (!found) {
          return { ok: false, status: 404, contentType: "", totalSize: 0, chunkBase64: "", done: true, reason: "gate: blob missing" };
        }
        const CHUNK = 4 * 1024 * 1024;
        const slice = found.bytes.subarray(offset, offset + CHUNK);
        return {
          ok: true,
          status: 200,
          contentType: found.contentType,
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
  appServer = Bun.serve({
    port: APP_PORT,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname.endsWith("/actions") && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        return Response.json({ data: actionData(String(body.action ?? ""), body.args ?? {}) });
      }
      if (url.pathname.includes("/blobs/")) {
        const token = url.pathname.split("/blobs/")[1] ?? "";
        const found = blobBytesForToken(token);
        if (!found) return new Response("nf", { status: 404 });
        return new Response(found.bytes, { headers: { "content-type": found.contentType } });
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
  console.log(`canvasbridge app server on ${APP} (draft ${row.id})`);

  // --- stub bridge (bridge.ps1 canvas contract, in-memory) --
  const canvasFiles = new Map(); // path -> Uint8Array
  const canvasStates = new Map(); // canvasId -> state
  const canvasEvents = new Map(); // canvasId -> [{seq, event}]
  let canvasSeq = 0;
  const cors = (req, extra = {}) => {
    const h = new Headers(extra);
    const origin = req.headers.get("origin");
    h.set("Access-Control-Allow-Origin", origin ?? "*");
    h.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    const reqH = req.headers.get("access-control-request-headers");
    h.set("Access-Control-Allow-Headers", reqH ?? "Content-Type");
    if (req.headers.get("access-control-request-private-network") === "true") {
      h.set("Access-Control-Allow-Private-Network", "true");
    }
    h.set("Vary", "Origin, Access-Control-Request-Headers, Access-Control-Request-Private-Network");
    return h;
  };
  bridgeServer = Bun.serve({
    port: BRIDGE_PORT,
    async fetch(req) {
      const url = new URL(req.url);
      const path = url.pathname;
      if (req.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: cors(req) });
      }
      const json = (obj, status = 200) =>
        new Response(JSON.stringify(obj), { status, headers: cors(req, { "content-type": "application/json" }) });
      if (path === "/health") {
        return json({ ok: true, app: "clone-studio-preview-bridge", version: 2, release: "2.2", capabilities: ["preview", "verify", "telemetry", "manifest", "canvas"] });
      }
      if (path === "/__gate") {
        return json({
          files: [...canvasFiles.keys()],
          states: Object.fromEntries(canvasStates),
          events: Object.fromEntries(canvasEvents),
        });
      }
      if (path === "/canvas" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        canvasFiles.clear();
        for (const f of body.files ?? []) {
          canvasFiles.set(String(f.path), Buffer.from(String(f.base64 ?? ""), "base64"));
        }
        return json({ ok: true, url: `${BRIDGE}/canvas/` });
      }
      if (path === "/canvas-state" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        if (typeof body.canvasId === "string") canvasStates.set(body.canvasId, body.state ?? null);
        return json({ ok: true });
      }
      if (path.startsWith("/canvas-state/") && req.method === "GET") {
        const id = decodeURIComponent(path.slice("/canvas-state/".length));
        if (!canvasStates.has(id)) return json({ ok: false, error: "no_state" }, 404);
        return json({ ok: true, canvasId: id, state: canvasStates.get(id) });
      }
      if (path === "/canvas-event" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const id = String(body.canvasId ?? "");
        if (!canvasEvents.has(id)) canvasEvents.set(id, []);
        canvasSeq += 1;
        const list = canvasEvents.get(id);
        list.push({ seq: canvasSeq, event: body.event ?? null });
        while (list.length > 200) list.shift();
        return json({ ok: true, seq: canvasSeq });
      }
      if (path.startsWith("/canvas-events/") && req.method === "GET") {
        const id = decodeURIComponent(path.slice("/canvas-events/".length));
        const since = Number(url.searchParams.get("since") ?? 0);
        const all = canvasEvents.get(id) ?? [];
        return json({ ok: true, canvasId: id, lastSeq: canvasSeq, events: all.filter((e) => e.seq > since) });
      }
      if (path === "/canvas" || path.startsWith("/canvas/")) {
        let rel = path.slice("/canvas".length).replace(/^\//, "");
        if (rel === "") rel = "index.html";
        const data = canvasFiles.get(rel);
        if (!data) return json({ ok: false, error: "not_found" }, 404);
        // Packaged media paths are extensionless blob tokens —
        // sniff the magic bytes for a truthful content type
        // (the real bridge serves the on-disk file the same
        // way Windows serves it: by its actual format).
        let type = MIME[extname(rel)] ?? "application/octet-stream";
        if (type === "application/octet-stream" && data.length > 4) {
          const b = data;
          if (b[0] === 0xff && b[1] === 0xd8) type = "image/jpeg";
          else if (b[0] === 0x89 && b[1] === 0x50) type = "image/png";
          else if (b[0] === 0x47 && b[1] === 0x49) type = "image/gif";
          else if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57) type = "image/webp";
          else if (b[4] === 0x66 && b[5] === 0x74) type = "video/mp4";
        }
        return new Response(data, { headers: cors(req, { "content-type": type }) });
      }
      return json({ ok: false, error: "unknown" }, 404);
    },
  });
  console.log(`canvasbridge stub bridge on ${BRIDGE}`);

  const gateState = async () => {
    const res = await fetch(`${BRIDGE}/__gate`);
    return res.json();
  };

  // --- drive the real app into the editor -------------------
  // Background-throttling off: the gate drives two pages and
  // asserts on their cross-tab timing; production tabs are
  // visible to the user, so the sandbox browser must behave
  // like a focused desktop browser, not a throttled hidden one.
  browser = await chromium.launch({
    headless: true,
    args: [
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
    ],
  });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  page.on("pageerror", (e) => console.log("PAGEERROR:", String(e).slice(0, 140)));
  await page.goto(APP, { waitUntil: "domcontentloaded" });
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
  await page.waitForSelector("[data-canvas-panel]", { timeout: 20000 });

  // 1. Auto-push lands a canvas package + control state.
  let pushed = null;
  for (let i = 0; i < 40 && !pushed; i++) {
    const g = await gateState();
    const files = g.files ?? [];
    const states = Object.values(g.states ?? {});
    if (files.includes("index.html") && states.length > 0 && states[0]?.version) {
      pushed = { files, state: states[0] };
    } else {
      await page.waitForTimeout(1000);
    }
  }
  check("editor auto-pushes a canvas package + control state", !!pushed, pushed ? `files=${pushed.files.length} version=${pushed.state.version}` : "nothing received in 40s");
  const panelText = await page.locator("[data-canvas-panel]").textContent().catch(() => "");
  check("editor canvas panel reports the push", !!panelText && panelText.includes("Đã đẩy"), (panelText ?? "").slice(0, 80));
  if (!pushed) throw new Error("no canvas package — remaining checks cannot run");
  const version1 = pushed.state.version;
  const canvasId = Object.keys((await gateState()).states)[0];

  // 2. Canvas page paints.
  const canvas = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  canvas.on("pageerror", (e) => console.log("CANVAS PAGEERROR:", String(e).slice(0, 140)));
  await canvas.goto(`${BRIDGE}/canvas/`, { waitUntil: "domcontentloaded" });
  await canvas.waitForSelector("text=/Canvas Clone Studio/", { timeout: 20000 });
  const samplePaint = () =>
    canvas.evaluate(() => {
      const banner = document.querySelector(".csp-page img");
      const slide = document.querySelector("[data-gallery] img, .cspg-slide img");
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
    await canvas.waitForTimeout(1200);
    paint = await samplePaint();
  }
  check("canvas banner image loads + paints (not black)", !!paint?.banner?.loaded && paint.banner.mean > 12 && paint.banner.sd > 4, JSON.stringify(paint?.banner));
  check("canvas gallery slide loads + paints (not black)", !!paint?.slide?.loaded && paint.slide.mean > 12 && paint.slide.sd > 4, JSON.stringify(paint?.slide));
  await canvas.evaluate(async () => {
    for (let y = 0; y <= document.body.scrollHeight; y += 450) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 90));
    }
    window.scrollTo(0, 0);
  });
  await canvas.waitForTimeout(2000);
  const census = await canvas.evaluate(() => {
    const imgs = Array.from(document.querySelectorAll(".csp-page img"));
    return {
      total: imgs.length,
      loaded: imgs.filter((i) => i.complete && i.naturalWidth > 0).length,
      broken: imgs.filter((i) => i.complete && i.naturalWidth === 0).length,
    };
  });
  check("canvas: zero broken images after scroll sweep", census.total > 0 && census.broken === 0, JSON.stringify(census));

  // 3. Ready event carries the pushed version.
  let ready = null;
  for (let i = 0; i < 10 && !ready; i++) {
    const g = await gateState();
    const evs = (g.events?.[canvasId] ?? []).map((r) => r.event);
    ready = evs.find((e) => e?.type === "ready") ?? null;
    if (!ready) await canvas.waitForTimeout(700);
  }
  check("overlay posted ready with the pushed version", !!ready && ready.version === version1, JSON.stringify(ready));

  // 4. Clicks select.
  const eventsBefore = ((await gateState()).events?.[canvasId] ?? []).length;
  await canvas.locator("[data-gallery]").first().click({ position: { x: 40, y: 40 } });
  let selectEv = null;
  for (let i = 0; i < 10 && !selectEv; i++) {
    const g = await gateState();
    const evs = (g.events?.[canvasId] ?? []).slice(eventsBefore).map((r) => r.event);
    selectEv = evs.find((e) => e?.type === "select" && typeof e.stamp === "string" && e.stamp) ?? null;
    if (!selectEv) await canvas.waitForTimeout(600);
  }
  check("real click on the canvas posts a select event with a stamp", !!selectEv, JSON.stringify(selectEv));
  const outlinePainted = await canvas.evaluate(() => {
    const els = Array.from(document.querySelectorAll(".csp-page *"));
    return els.some((el) => (el.style?.outline ?? "").includes("2px"));
  });
  check("selection outline paints on the canvas page", outlinePainted);
  await canvas.evaluate(() => {
    document.querySelector('[data-csp-module="ebook"]')?.click();
  });
  let ebookEv = null;
  for (let i = 0; i < 10 && !ebookEv; i++) {
    const g = await gateState();
    const evs = (g.events?.[canvasId] ?? []).map((r) => r.event);
    ebookEv = evs.find((e) => e?.type === "select" && e.stamp === "ebook") ?? null;
    if (!ebookEv) await canvas.waitForTimeout(600);
  }
  check("wrapper click selects exactly its module stamp (ebook)", !!ebookEv);

  // 4b. Page controls stay live on the canvas (Rule 4): a real
  // click on an unselected bundle tier card selects it
  // (aria-pressed flips) — the behaviour verify:ui asserted on
  // the retired in-app canvas, now asserted where the canvas
  // actually lives.
  const tierSel = '[data-csp-block^="details:tier-"][aria-pressed="false"]';
  const tierCount = await canvas.locator('[data-csp-block^="details:tier-"]').count();
  if (tierCount >= 2 && (await canvas.locator(tierSel).count()) > 0) {
    const target = canvas.locator(tierSel).first();
    const blockId = await target.getAttribute("data-csp-block");
    await target.scrollIntoViewIfNeeded().catch(() => {});
    await target.click();
    let pressed = null;
    for (let i = 0; i < 8 && pressed !== "true"; i++) {
      pressed = await canvas
        .locator(`[data-csp-block="${blockId}"]`)
        .getAttribute("aria-pressed")
        .catch(() => null);
      if (pressed !== "true") await canvas.waitForTimeout(500);
    }
    check("clicking a bundle tier selects it on the canvas", pressed === "true", `pressed=${pressed}`);
  } else {
    check("clicking a bundle tier selects it on the canvas", false, `tiers=${tierCount} (need an unselected tier)`);
  }

  // 5. App → canvas: selection + device from the control state.
  // The app OWNS the state slot (it re-posts on every selection
  // change), so drive selection through the app itself: click
  // the module in the editor's rail and let the app's own post
  // carry it to the overlay.
  const postState = async (state) => {
    await fetch(`${BRIDGE}/canvas-state`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ canvasId, state }),
    });
  };
  const outlineFor = (stamp) =>
    canvas.evaluate((s) => {
      for (const attr of ["data-csp-block", "data-csp-unit", "data-csp-module"]) {
        const el = document.querySelector(`[${attr}="${s}"]`);
        if (el) return el.style?.outline ?? "";
      }
      return "";
    }, stamp);
  // The user clicks the rail while LOOKING at the app tab —
  // bring it to front (background pages throttle the rail's
  // pointer handling and the app's effects).
  // Rail selection is pointer-based (drag-capable rows): a
  // click occasionally lands as a drag start during re-render
  // churn, so click-then-confirm against the bridge state,
  // retrying the click like a user would (the diag runs pass
  // this path consistently; the assertion is on the state the
  // app finally posts, never on the first click).
  const railSelect = async (nodeId, wantStamp) => {
    // The rail selects on pointerup only when the press moved
    // ≤6px (drag threshold) — a locator click can straddle a
    // rail auto-scroll between down and up and read as a drag.
    // Press and release at one fixed point instead (a real
    // user's click, minus the jitter).
    for (let attempt = 0; attempt < 3; attempt++) {
      await page.bringToFront();
      const loc = page.locator(`[data-rail-node="${nodeId}"]`).first();
      await loc.scrollIntoViewIfNeeded().catch(() => {});
      await page.waitForTimeout(350);
      const box = await loc.boundingBox().catch(() => null);
      if (box) {
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      } else {
        await loc.click().catch(() => {});
      }
      for (let i = 0; i < 9; i++) {
        const g = await gateState();
        if (g.states?.[canvasId]?.selectedStamp === wantStamp) return true;
        await page.waitForTimeout(700);
      }
    }
    return false;
  };
  // Drain first: the app polls canvas events every 2s but is
  // throttled while backgrounded, so check 4's selects may still
  // be in flight. A stale select delivered AFTER a local rail
  // click would flip the app's selection back (causal order
  // inverted) and the outline check below would chase a moving
  // target. Wait until the app's posted selection matches the
  // last canvas event (ebook) — i.e. the backlog has landed.
  for (let i = 0; i < 24; i++) {
    const g = await gateState();
    if (g.states?.[canvasId]?.selectedStamp === "ebook") break;
    await page.waitForTimeout(600);
  }
  const featuresPosted = await railSelect("features", "features");
  check("app posts its rail selection to the bridge state", featuresPosted, "selectedStamp=features");
  // One recovery round: if a very late backlog delivery still
  // flipped the selection after the confirm read, click again
  // (a user would) and re-wait for the paint.
  let appSel = false;
  for (let round = 0; round < 2 && !appSel; round++) {
    if (round > 0) await railSelect("features", "features");
    await canvas.bringToFront();
    for (let i = 0; i < 16 && !appSel; i++) {
      appSel = (await outlineFor("features")).includes("2px");
      if (!appSel) await canvas.waitForTimeout(700);
    }
  }
  check("app selection (rail click) paints the outline on canvas (features)", appSel);
  // Device rides through the APP's own toggle buttons — in
  // production the app is the ONLY writer of the state slot.
  // Posting device directly from the gate raced the app: its
  // canvas-event poll, throttled while the app tab is
  // backgrounded, can deliver a stale canvas select AFTER the
  // gate's post and overwrite the whole slot (device included),
  // so the squeeze never landed (flaky 16–18/19 runs). With the
  // app as sole writer, every post carries the CURRENT device
  // and the slot converges in causal order.
  await page.bringToFront();
  await page.getByRole("button", { name: "Xem ở bề rộng Mobile" }).first().click();
  let mobilePosted = false;
  for (let i = 0; i < 28 && !mobilePosted; i++) {
    const g = await gateState();
    mobilePosted = g.states?.[canvasId]?.device === "mobile";
    if (!mobilePosted) await page.waitForTimeout(700);
  }
  check("app posts device=mobile from its own toggle", mobilePosted);
  let mobileW = 0;
  for (let i = 0; i < 18 && !(mobileW > 0 && mobileW <= 377); i++) {
    mobileW = await canvas.evaluate(() => document.querySelector(".csp-page")?.getBoundingClientRect().width ?? 0);
    if (!(mobileW > 0 && mobileW <= 377)) await canvas.waitForTimeout(700);
  }
  check("device=mobile squeezes .csp-page to 375px", mobileW > 0 && mobileW <= 377, `width=${mobileW}`);
  // Back to desktop through the app's toggle, then select ebook
  // in the rail; wait until the squeeze is actually released
  // before measuring geometry.
  await page.bringToFront();
  await page.getByRole("button", { name: "Xem ở bề rộng Desktop" }).first().click();
  let desktopPosted = false;
  for (let i = 0; i < 28 && !desktopPosted; i++) {
    const g = await gateState();
    desktopPosted = g.states?.[canvasId]?.device === "desktop";
    if (!desktopPosted) await page.waitForTimeout(700);
  }
  check("app posts device=desktop from its own toggle", desktopPosted);
  const ebookPosted = await railSelect("ebook", "ebook");
  const gAfterEbook = await gateState();
  check(
    "app posts desktop + ebook selection after the rail click",
    ebookPosted && gAfterEbook.states?.[canvasId]?.device === "desktop",
    JSON.stringify(gAfterEbook.states?.[canvasId]),
  );
  let deskW = 0;
  for (let i = 0; i < 10 && !(deskW > 400); i++) {
    deskW = await canvas.evaluate(() => document.querySelector(".csp-page")?.getBoundingClientRect().width ?? 0);
    if (!(deskW > 400)) await canvas.waitForTimeout(700);
  }
  check("device back to desktop releases the squeeze", deskW > 400, `width=${deskW}`);

  // 7 (before reload, desktop geometry). eBook construct.
  const eb = await canvas.evaluate(() => {
    const ebEl = document.querySelector(".cspebook");
    if (!ebEl) return null;
    const R = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; };
    const cover = R(ebEl.querySelector(".cspebook-cover"));
    const head = R(ebEl.querySelector("h2, h3"));
    const overlap = cover && head
      ? Math.max(0, Math.min(cover.right, head.right) - Math.max(cover.x, head.x)) *
        Math.max(0, Math.min(cover.bottom, head.bottom) - Math.max(cover.y, head.y))
      : null;
    return { display: getComputedStyle(ebEl).display, cover, head, overlap };
  });
  check("canvas ebook: flex, cover 165, no overlap", !!eb && eb.display === "flex" && eb.overlap === 0 && Math.abs((eb.cover?.w ?? 0) - 165) <= 15, JSON.stringify(eb));

  // 6. Edit reload: v2 package + version bump → reload keeps
  // scroll + selection.
  await canvas.evaluate(() => window.scrollTo(0, 900));
  await canvas.waitForTimeout(400);
  const gNow = await gateState();
  void gNow;
  const v1Html = new TextDecoder().decode(canvasFiles.get("index.html"));
  const v2Html = v1Html
    .replace(version1, "v2-gate")
    .replace(/<title>[^<]*<\/title>/, "<title>Canvas v2 gate</title>");
  const v2Files = [...canvasFiles.entries()].map(([path, data]) => ({
    path,
    base64: Buffer.from(path === "index.html" ? new TextEncoder().encode(v2Html) : data).toString("base64"),
  }));
  await fetch(`${BRIDGE}/canvas`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ openTab: false, files: v2Files }),
  });
  await postState({ version: "v2-gate", device: "desktop", selectedStamp: "ebook", focusNonce: 2 });
  let reloaded = null;
  for (let i = 0; i < 12 && !reloaded; i++) {
    const g = await gateState();
    const evs = (g.events?.[canvasId] ?? []).map((r) => r.event);
    reloaded = evs.find((e) => e?.type === "ready" && e.version === "v2-gate") ?? null;
    if (!reloaded) await canvas.waitForTimeout(800);
  }
  check("version bump reloads the canvas page onto v2", !!reloaded, JSON.stringify(reloaded));
  // The overlay restores on timers (700ms restore + 1800ms
  // repaint, covering behavior-script re-renders) — poll for
  // the restored outline instead of reading once.
  let restored = { scrollY: 0, outline: "", title: "" };
  for (let i = 0; i < 12; i++) {
    restored = await canvas.evaluate(() => {
      let outline = "";
      for (const attr of ["data-csp-block", "data-csp-unit", "data-csp-module"]) {
        const el = document.querySelector(`[${attr}="ebook"]`);
        if (el && (el.style?.outline ?? "").includes("2px")) { outline = el.style.outline; break; }
        if (el && !outline) outline = el.style?.outline ?? "";
      }
      return {
        scrollY: window.scrollY,
        outline,
        title: document.title,
      };
    });
    if (restored.outline.includes("2px") && restored.scrollY > 300) break;
    await canvas.waitForTimeout(700);
  }
  check("reload restores selection outline (ebook)", restored.outline.includes("2px"), JSON.stringify(restored));
  check("reload restores scroll position", restored.scrollY > 300, `scrollY=${restored.scrollY}`);
  check("reloaded page is the v2 package", restored.title === "Canvas v2 gate", restored.title);
}

try {
  await main();
} catch (e) {
  check("gate completed without exception", false, String(e).slice(0, 200));
} finally {
  try { await browser?.close(); } catch {}
  try { appServer?.stop(true); } catch {}
  try { bridgeServer?.stop(true); } catch {}
}
const failed = results.filter((r) => !r.ok).length;
console.log(`verify:canvasbridge — ${results.length - failed}/${results.length} PASS`);
process.exit(failed === 0 ? 0 : 1);
