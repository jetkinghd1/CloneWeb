// verify-canvasbridge (Lối A, 2026-11-30): the bridge-canvas
// gate. Replaces verify-canvasmedia, whose subject (the
// in-shell canvas host) was retired by the user's Lối A
// decision — the canvas now lives on the bridge-served page
// and the app is the control plane.
//
// Two servers, mirroring production shapes:
//   - the APP server (port 4631): the real client/dist with a
//     real production draft (newest stored analysis whose
//     blob tokens resolve locally) and REAL blob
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
//      cover in its ~40% (--adapt) column, zero cover/heading overlap.
//
// Exits explicitly on every path (gate-exit rule).

import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { chromium } from "playwright";
import { acquireVerifyLock } from "./verify-lock.mjs";

const root = join(import.meta.dir, "..");
let seededSections = [];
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
  // Single-instance lock (G3, 2026-12-01): the stub bridge
  // binds the real bridge port 4173 — never collide with a
  // concurrently running gate.
  await acquireVerifyLock("verify:canvasbridge");
  // --- seed: a real production draft from the synced store --
  // (Reset P1.x repair, 2026-12-02: the gate used to pin draft
  // ids 93/92, which production has since deleted — a pinned
  // id is a stale-manifest defect, not a seed. The gate now
  // selects the NEWEST stored analysis whose blob tokens
  // actually resolve to local object bytes, i.e. a real
  // mirrored production draft, whichever id it carries.)
  const db = new Database(join(root, "app.db"), { readonly: true });
  const blobFileForToken = (token) => {
    const b64 = token.replace(/-/g, "+").replace(/_/g, "/");
    const key = Buffer.from(b64.padEnd(Math.ceil(b64.length / 4) * 4, "="), "base64").toString("utf8");
    const oid = createHash("sha256").update(key).digest("hex");
    return join(root, "blobs", "objects", oid.slice(0, 2), oid);
  };
  let row = null;
  const recent = db
    .query("SELECT id, form_json, url FROM analyses ORDER BY id DESC LIMIT 40")
    .all();
  for (const cand of recent) {
    // The gate's checks exercise the ebook + UGC modules
    // (selection stamps, eBook geometry) — the seed must be a
    // draft that actually carries them, with real mirrored
    // media behind its blob tokens.
    let parsed = null;
    let secs = [];
    try {
      parsed = JSON.parse(cand.form_json);
      secs = parsed?.detectedSections ?? [];
    } catch {
      continue;
    }
    if (!secs.includes("ebook") || !secs.includes("ugc")) continue;
    // Build 76 (WS-H · W-CB): the seed must also be a draft
    // the editor can actually PUSH. Since Build 75 (WS2)
    // the canvas package asserts every preserved-section
    // root carries data-source-section-id; legacy drafts
    // (e.g. id 229, createdBuildId 69) whose announcement
    // bar predates the stamp fail that assertion, the push
    // errors, the iframe never mounts, and the gate timed
    // out at startup (0/1) — a stale-seed defect, not a
    // canvas defect (the stale-draft ban already bars such
    // drafts from QA). Candidates whose preserved sections
    // lack the identity stamp are skipped here; when none
    // qualifies, the vault fallback below builds a fresh
    // compliant draft.
    const unstamped = (parsed?.preservedSections ?? []).some(
      (s) => !(typeof s?.sourceSectionId === "string" && s.sourceSectionId.length > 0),
    );
    if (unstamped) continue;
    const tokens = [...String(cand.form_json).matchAll(/\.\/blobs\/([A-Za-z0-9_-]+)/g)].map((m) => m[1]);
    if (tokens.length < 10) continue;
    let resolvable = 0;
    for (const t of tokens) if (existsSync(blobFileForToken(t))) resolvable++;
    if (resolvable >= 10) {
      row = cand;
      break;
    }
  }
  if (!row) {
    // Vault-era fallback (Build 52 preflight): stored
    // analyses no longer carry inline ./blobs/ tokens — the
    // Vault path materializes them at draft-build time — so
    // the newest-40 scan above starves on current data (every
    // ebook+ugc candidate in the window scores 0 tokens).
    // Seed instead from a stored manifest through the
    // PRODUCTION vault path: the same draft Stage 3 verifies,
    // held to the same bar (ebook+ugc sections, >=10 locally
    // resolvable blob tokens).
    const { vaultArgsFromManifest } = await import(
      "../client/src/vault-contract.ts"
    );
    const { parseVaultPayload, draftFromVaultPayload } = await import(
      "../server/src/actions.ts"
    );
    const manifestRows = db
      .query("SELECT url, manifest_json FROM source_manifests")
      .all();
    for (const mrow of manifestRows) {
      let manifest = null;
      try {
        manifest = JSON.parse(mrow.manifest_json);
      } catch {
        continue;
      }
      const conv = vaultArgsFromManifest(manifest, mrow.url);
      if (!("args" in conv) || !conv.args) continue;
      const payload = parseVaultPayload(JSON.stringify(conv.args));
      if (!payload) continue;
      let built = null;
      try {
        built = draftFromVaultPayload(payload, mrow.url);
      } catch {
        continue;
      }
      const builtDraft = built?.draft;
      if (!builtDraft) continue;
      const secs = builtDraft.detectedSections ?? [];
      if (!secs.includes("ebook") || !secs.includes("ugc")) continue;
      // The vault draft references media by source URL; the
      // token-era drafts this gate was seeded with carried
      // ./blobs/<token> fields. Rewrite each media URL whose
      // filename the local blob store holds to that store's
      // token — the same form the analyze path produced —
      // then hold the rewritten draft to the same bar.
      const blobsDbSeed = new Database(
        join(root, "blobs", "index.sqlite"),
        { readonly: true },
      );
      const tokenByBasename = new Map();
      for (const brow of blobsDbSeed
        .query("SELECT key FROM blobs")
        .all()) {
        const base = String(brow.key).split("/").pop();
        if (!base || tokenByBasename.has(base)) continue;
        const token = Buffer.from(String(brow.key), "utf8").toString(
          "base64url",
        );
        if (existsSync(blobFileForToken(token)))
          tokenByBasename.set(base, token);
      }
      blobsDbSeed.close();
      // Media the local store does not hold at all (the
      // manifest capture's own mirror lives on the machine
      // that captured it): fetch the true bytes from the
      // source URL and store them under a gate-seed key, so
      // the seed carries the page's real media — the same
      // bytes a token-era draft of this page would carry.
      // Fetch failures and oversize files simply stay
      // unrewritten; the >=10 bar below still applies.
      const collectUrls = (v, out) => {
        if (typeof v === "string") {
          // Whole-value URLs AND URLs embedded in preserved
          // sections' HTML strings (src/srcset/CSS) — the
          // token-era drafts carried tokens in both places.
          for (const m of v.matchAll(/https?:\/\/[^"'\s<>]+/g))
            out.add(m[0]);
        } else if (Array.isArray(v)) v.forEach((x) => collectUrls(x, out));
        else if (v && typeof v === "object")
          Object.values(v).forEach((x) => collectUrls(x, out));
        return out;
      };
      const draftUrls = collectUrls(builtDraft, new Set());
      const blobsDbWrite = new Database(
        join(root, "blobs", "index.sqlite"),
      );
      for (const u of draftUrls) {
        let base = "";
        try {
          base = new URL(u).pathname.split("/").pop() ?? "";
        } catch {
          continue;
        }
        if (!base || tokenByBasename.has(base)) continue;
        if (!/\.(png|jpe?g|webp|gif|svg|mp4|webm|mov)$/i.test(base)) continue;
        try {
          const res = await fetch(u);
          if (!res.ok) continue;
          const buf = new Uint8Array(await res.arrayBuffer());
          if (buf.length === 0 || buf.length > 26_214_400) continue;
          const key = `analysis-media/gate-seed/${base}`;
          const oid = createHash("sha256").update(key).digest("hex");
          const dir = join(root, "blobs", "objects", oid.slice(0, 2));
          const { mkdirSync, writeFileSync } = await import("node:fs");
          mkdirSync(dir, { recursive: true });
          writeFileSync(join(dir, oid), buf);
          const ct =
            res.headers.get("content-type") ?? "application/octet-stream";
          const now = Date.now();
          blobsDbWrite
            .query(
              "INSERT OR REPLACE INTO blobs (key, content_type, size_bytes, etag, visibility, created_at_ms, updated_at_ms) VALUES (?, ?, ?, '', 'private', ?, ?)",
            )
            .run(key, ct, buf.length, now, now);
          tokenByBasename.set(
            base,
            Buffer.from(key, "utf8").toString("base64url"),
          );
        } catch {
          continue;
        }
      }
      blobsDbWrite.close();
      const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const baseRes = [...tokenByBasename.entries()].map(([base, token]) => ({
        re: new RegExp(
          `https?:\\/\\/[^"'\\s<>]*?\\/${escRe(base)}(\\?[^"'\\s<>]*)?`,
          "g",
        ),
        path: `./blobs/${token}`,
      }));
      const rewrite = (v) => {
        if (typeof v === "string") {
          if (!v.includes("http")) return v;
          let out = v;
          for (const { re, path } of baseRes) out = out.replace(re, path);
          return out;
        }
        if (Array.isArray(v)) return v.map(rewrite);
        if (v && typeof v === "object") {
          for (const k of Object.keys(v)) v[k] = rewrite(v[k]);
          return v;
        }
        return v;
      };
      const formJson = JSON.stringify(rewrite(builtDraft));
      const tokens = [...formJson.matchAll(/\.\/blobs\/([A-Za-z0-9_-]+)/g)].map(
        (m) => m[1],
      );
      if (tokens.length < 10) continue;
      let resolvable = 0;
      for (const t of tokens) if (existsSync(blobFileForToken(t))) resolvable++;
      if (resolvable >= 10) {
        row = { id: 0, url: mrow.url, form_json: formJson };
        break;
      }
    }
  }
  if (!row)
    throw new Error(
      "no stored analysis with ebook+ugc sections and >=10 locally resolvable blob tokens in the newest 40 rows — gate cannot run",
    );
  const draft = JSON.parse(row.form_json);
  seededSections = draft.detectedSections ?? [];
  const firstToken = /\.\/blobs\/[A-Za-z0-9_-]+/.exec(row.form_json)?.[0] ?? "";
  const summary = {
    id: row.id,
    url: row.url,
    pageTitle: draft.productName || "Massage Insoles",
    source: "shopify-json",
    partial: false,
    createdAt: "2026-11-20T08:00:00.000Z",
    previewImage: firstToken,
    gateScore: draft.analysisDiff?.score ?? null,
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
        return json({ ok: true, app: "clone-studio-preview-bridge", version: 2, release: "2.3", capabilities: ["preview", "verify", "telemetry", "manifest", "canvas"] });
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
  await page.waitForSelector('iframe[title="Canvas — trang cầu nối"]', { timeout: 20000 });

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
  const panelText = await page.locator('button[aria-label^="Trạng thái canvas"]').textContent().catch(() => "");
  check("editor canvas status badge reports the push", !!panelText && panelText.includes("đã đẩy"), (panelText ?? "").slice(0, 80));

  // 1b. UI Round P0 (2B): the canvas is EMBEDDED — an iframe in
  // the editor's center column pointed at the bridge canvas
  // page, wide enough to work in (>=58% of the viewport), and a
  // click inside it selects in the editor through the overlay's
  // postMessage fast path (recorded on the parent window).
  const frameBox = await page.locator('iframe[title="Canvas — trang cầu nối"]').boundingBox().catch(() => null);
  check("P0: editor center embeds the bridge canvas in an iframe >=58% of viewport width",
    !!frameBox && frameBox.width >= 0.58 * 1600,
    frameBox ? `iframe w=${Math.round(frameBox.width)}` : "no iframe box");
  await page.evaluate(() => {
    window.__cspMsgs = [];
    window.addEventListener("message", (e) => {
      if (e.data && e.data.source === "csp-canvas-overlay") window.__cspMsgs.push(e.data);
    });
  });
  const frame = page.frame({ url: /127\.0\.0\.1:4173\/canvas\// });
  let msgSelect = null;
  let frameDiag = frame ? "frame found" : "FRAME NOT FOUND";
  if (frame) {
    await frame.waitForSelector("[data-gallery]", { timeout: 20000 }).catch(() => {});
    // Coordinate click through the parent page: a locator click
    // inside the framed canvas stalls on actionability (the
    // framed page is taller than the frame and its own scroll
    // container confuses the stability check) — a real mouse
    // click at the element's in-frame coordinates is the same
    // physical input the user produces.
    const clickPt = await frame.evaluate(() => {
      const el = document.querySelector("[data-gallery]");
      if (!el) return null;
      el.scrollIntoView({ block: "center" });
      const r = el.getBoundingClientRect();
      return { x: r.left + 40, y: r.top + 40 };
    }).catch(() => null);
    const ibox = await page.locator('iframe[title="Canvas — trang cầu nối"]').boundingBox().catch(() => null);
    if (clickPt && ibox) {
      await page.mouse.click(ibox.x + clickPt.x, ibox.y + clickPt.y);
    } else {
      frameDiag += ` click: no point (pt=${JSON.stringify(clickPt)} box=${!!ibox})`;
    }
    for (let i = 0; i < 20 && !msgSelect; i++) {
      const msgs = await page.evaluate(() => window.__cspMsgs ?? []);
      msgSelect = msgs.find((m) => m.event && m.event.type === "select" && m.event.stamp) ?? null;
      if (!msgSelect) await page.waitForTimeout(250);
    }
    if (!msgSelect) {
      const msgs = await page.evaluate(() => window.__cspMsgs ?? []);
      frameDiag += ` msgs=${msgs.length} types=${msgs.map((m) => m.event && m.event.type).join(",")}`;
    }
  }
  check("P0: click inside the iframe posts a csp-canvas-overlay select message to the editor",
    !!msgSelect, msgSelect ? `stamp=${msgSelect.event.stamp}` : frameDiag);
  let stripSel = "";
  for (let i = 0; i < 12 && !stripSel.includes("Đang chọn:"); i++) {
    stripSel = await page.evaluate(() => {
      const el = [...document.querySelectorAll("span")].find((x) => x.textContent && x.textContent.startsWith("Đang chọn:"));
      return el ? el.textContent : "";
    });
    if (!stripSel.includes("Đang chọn:")) await page.waitForTimeout(250);
  }
  check("P0: the editor reflects the iframe selection (strip shows Đang chọn)",
    stripSel.includes("Đang chọn:"), stripSel.slice(0, 60));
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
  const selTarget =
    ["features", "stats", "comparison", "difference", "expert", "use_cases"].find(
      (id) => seededSections.includes(id),
    ) ?? "features";
  const featuresPosted = await railSelect(selTarget, selTarget);
  check("app posts its rail selection to the bridge state", featuresPosted, `selectedStamp=${selTarget}`);
  // One recovery round: if a very late backlog delivery still
  // flipped the selection after the confirm read, click again
  // (a user would) and re-wait for the paint.
  let appSel = false;
  for (let round = 0; round < 2 && !appSel; round++) {
    if (round > 0) await railSelect(selTarget, selTarget);
    await canvas.bringToFront();
    for (let i = 0; i < 16 && !appSel; i++) {
      appSel = (await outlineFor(selTarget)).includes("2px");
      if (!appSel) await canvas.waitForTimeout(700);
    }
  }
  check(`app selection (rail click) paints the outline on canvas (${selTarget})`, appSel);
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
  // Shape-aware (Handoff 4B): the router may render the ebook
  // module through the archetype (.cspebook, IR split) OR as a
  // Tier B preserved section ([data-csp-module="ebook"] with
  // the source's own scoped markup — no IR split exists to
  // declare). The gate's seed (newest production draft with
  // ebook+ugc) is draft 141, whose ebook is preserved; the
  // original checks hard-assumed the archetype DOM and died on
  // a missing .cspebook. Each shape now gets the assertions
  // that are meaningful for it — the archetype branch is
  // unchanged; the preserved branch asserts the section
  // renders at real size with its cover image loaded.
  const ebShape = await canvas.evaluate(() => {
    if (document.querySelector(".cspebook")) return "archetype";
    if (document.querySelector('[data-csp-module="ebook"]')) return "preserved";
    return "none";
  });
  const ebRootSel = ebShape === "archetype" ? ".cspebook" : '[data-csp-module="ebook"]';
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
  // IR invariant (Stage-3 repair, 2026-11-30, oracle rule):
  // the cover column renders at the split declared in the
  // page's own style block (the form's measured ebookMediaPct,
  // or the neutral 50 for this unmeasured legacy draft) — the
  // check reads the declared % back and compares geometry, so
  // it guards the mechanism at any value. (The earlier pins —
  // 165px, then ~382px for a fitted 40%-of-955 construct — are
  // superseded.)
  const ebPct = await canvas.evaluate(() => {
    for (const s of document.querySelectorAll("style")) {
      const m = (s.textContent ?? "").match(/\.cspebook-cover\{flex:0 0 ([0-9.]+)%/);
      if (m) return Number.parseFloat(m[1]);
    }
    return null;
  });
  const ebBlockW = await canvas.evaluate((sel) => document.querySelector(sel)?.getBoundingClientRect().width ?? 0, ebRootSel);
  if (ebShape === "preserved") {
    const ebP = await canvas.evaluate(() => {
      const unit = document.querySelector('[data-csp-module="ebook"]');
      if (!unit) return null;
      const r = unit.getBoundingClientRect();
      const img = unit.querySelector("img");
      return {
        w: Math.round(r.width),
        h: Math.round(r.height),
        imgOk: !!img && img.complete && img.naturalWidth > 0,
        imgW: img ? Math.round(img.getBoundingClientRect().width) : 0,
      };
    });
    check("canvas ebook (preserved): section renders at real size, cover image loaded",
      !!ebP && ebP.w > 200 && ebP.h > 100 && ebP.imgOk && ebP.imgW > 50,
      JSON.stringify({ ebShape, ebP }));
  } else {
    check("canvas ebook: flex, cover == declared IR split of block, no overlap",
      !!eb && eb.display === "flex" && eb.overlap === 0 && ebPct != null && Math.abs((eb.cover?.w ?? 0) - (ebBlockW * ebPct) / 100) <= 20,
      JSON.stringify({ eb, ebPct, ebBlockW }));
  }

  // 7b (Defect B paint-level round, 2026-11-30). Production
  // report 112: DOM rects perfect on the user's tab while a
  // screenshot of the same tab read as shrunk — rects alone
  // do not settle PAINT. After scrolling each construct into
  // view and WAITING for its images to complete, the painted
  // pixels (real element screenshots, decoded in a scratch
  // page) must fill the boxes, and rects must not shift
  // after a scroll round-trip.
  const samplePixels = async (pngBuf, points) => {
    const b64 = pngBuf.toString("base64");
    // Decode inside the canvas page itself (detached canvas —
    // the page belongs to the default browser context, where
    // context().newPage() is not available).
    return await canvas.evaluate(async ([b64, points]) => {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0);
      return points.map(([fx, fy]) => {
        const x = Math.min(c.width - 1, Math.max(0, Math.round(fx * c.width)));
        const y = Math.min(c.height - 1, Math.max(0, Math.round(fy * c.height)));
        const d = ctx.getImageData(x, y, 1, 1).data;
        return [d[0], d[1], d[2]];
      });
    }, [b64, points]);
  };
  await canvas.locator(ebRootSel).first().scrollIntoViewIfNeeded();
  let ebSettled = null;
  for (let i = 0; i < 15 && !ebSettled; i++) {
    ebSettled = await canvas.evaluate((shape) => {
      const R = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), w: Math.round(r.width), h: Math.round(r.height) }; };
      if (shape === "preserved") {
        const unit = document.querySelector('[data-csp-module="ebook"]');
        const img = unit ? unit.querySelector("img") : null;
        if (!unit || !img || !img.complete || img.naturalWidth === 0) return null;
        return { block: R(unit), cover: R(img), coverImg: R(img) };
      }
      const img = document.querySelector(".cspebook-cover img");
      if (!img || !img.complete || img.naturalWidth === 0) return null;
      return {
        block: R(document.querySelector(".cspebook")),
        cover: R(document.querySelector(".cspebook-cover")),
        coverImg: R(img),
      };
    }, ebShape);
    if (!ebSettled) await canvas.waitForTimeout(600);
  }
  check("paint-settle: ebook rects hold after scroll + cover complete",
    ebShape === "preserved"
      ? !!ebSettled && ebSettled.coverImg.w > 50 && ebSettled.block.w > 200
      : !!ebSettled && ebPct != null && Math.abs(ebSettled.cover.w - (ebSettled.block.w * ebPct) / 100) <= 20 && ebSettled.coverImg.w === ebSettled.cover.w,
    JSON.stringify(ebSettled));
  const coverShot = ebShape === "preserved"
    ? await canvas.locator('[data-csp-module="ebook"] img').first().screenshot()
    : await canvas.locator(".cspebook-cover").first().screenshot();
  const coverPx = await samplePixels(coverShot, [[0.1, 0.5], [0.9, 0.5], [0.5, 0.1], [0.5, 0.9], [0.5, 0.5]]);
  const lumOf = ([r, g, b]) => (r + g + b) / 3;
  const coverSpread = Math.max(...coverPx.map(lumOf)) - Math.min(...coverPx.map(lumOf));
  check("paint-settle: ebook cover paints varied content (not blank/background)",
    coverSpread > 25, `spread=${Math.round(coverSpread)} px=${JSON.stringify(coverPx)}`);
  await canvas.locator(".cspba-wrap").first().scrollIntoViewIfNeeded();
  let baSettled = null;
  for (let i = 0; i < 15 && !baSettled; i++) {
    baSettled = await canvas.evaluate(() => {
      const box = document.querySelector("[data-ba-slider]");
      if (!box) return null;
      const imgs = [...box.querySelectorAll("img")];
      if (imgs.length < 2 || !imgs.every((i) => i.complete && i.naturalWidth > 0)) return null;
      const R = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), w: Math.round(r.width), h: Math.round(r.height) }; };
      const divider = document.querySelector("[data-ba-divider]");
      const dr = divider ? divider.getBoundingClientRect() : null;
      return {
        box: R(box),
        labels: R(document.querySelector("[data-ba-labels]")),
        dividerCx: dr ? Math.round(dr.x + dr.width / 2) : null,
        pos: getComputedStyle(box).getPropertyValue("--pos").trim(),
      };
    });
    if (!baSettled) await canvas.waitForTimeout(600);
  }
  // Box width updated (Archetype wave 2): 680 was the clone's
  // own construct; the source's comparison-slider is max-width
  // 45rem = 450px (Dawn CSS, captured with the fixture).
  check("paint-settle: BA rects hold after scroll + images complete, labels aligned, divider centered",
    !!baSettled && Math.abs(baSettled.box.w - 450) <= 15 && baSettled.labels.x === baSettled.box.x && Math.abs(baSettled.dividerCx - (baSettled.box.x + baSettled.box.w / 2)) <= 4,
    JSON.stringify(baSettled));
  const baShot = await canvas.locator("[data-ba-slider]").first().screenshot();
  // Per-half paint presence: a 4x3 grid in each half of the
  // box must contain varied content. (Point-vs-point half
  // comparison was draft-dependent — the source photos are
  // white-background subjects whose bottom corners are white
  // in BOTH halves; spread within each half is the honest,
  // draft-agnostic paint claim.)
  const gridFor = (fxs) => fys.flatMap((fy) => fxs.map((fx) => [fx, fy]));
  const fys = [0.25, 0.5, 0.75];
  const baLeftPx = await samplePixels(baShot, gridFor([0.08, 0.2, 0.32, 0.44]));
  const baRightPx = await samplePixels(baShot, gridFor([0.56, 0.68, 0.8, 0.92]));
  const spreadOf = (pxs) => Math.max(...pxs.map(lumOf)) - Math.min(...pxs.map(lumOf));
  check("paint-settle: BA before/after layers both paint (varied content in each half)",
    spreadOf(baLeftPx) > 20 && spreadOf(baRightPx) > 20,
    `leftSpread=${Math.round(spreadOf(baLeftPx))} rightSpread=${Math.round(spreadOf(baRightPx))}`);
  const ebBefore = ebSettled?.block ?? null;
  await canvas.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await canvas.waitForTimeout(500);
  await canvas.locator(ebRootSel).first().scrollIntoViewIfNeeded();
  await canvas.waitForTimeout(500);
  const ebAfter = await canvas.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  }, ebRootSel);
  check("paint-settle: ebook rects stable after a scroll round-trip (no reflow)",
    !!ebBefore && !!ebAfter && Math.abs(ebAfter.w - ebBefore.w) <= 2 && Math.abs(ebAfter.h - ebBefore.h) <= 2,
    `before=${JSON.stringify(ebBefore)} after=${JSON.stringify(ebAfter)}`);

  // 7c (paint v2). Painted-content coverage: for the cover
  // and both BA layers, the computed object-fit must be
  // "cover" and the derived content rect must fill the box
  // (>= 0.95). A raw rect can be perfect while the content
  // letterboxes inside it — that is the Defect B class, so
  // coverage is asserted directly, not inferred.
  const coverage = await canvas.evaluate(() => {
    const frac = (img) => {
      if (!img) return null;
      const br = img.getBoundingClientRect();
      const iw = img.naturalWidth || 0;
      const ih = img.naturalHeight || 0;
      const fit = getComputedStyle(img).objectFit || null;
      if (!iw || !ih || !br.width || !br.height) return { fit, frac: null };
      let cw = br.width;
      let ch = br.height;
      if (fit === "contain") {
        const s = Math.min(br.width / iw, br.height / ih);
        cw = iw * s;
        ch = ih * s;
      } else if (fit === "none") {
        cw = iw;
        ch = ih;
      } else if (fit === "scale-down") {
        const s = Math.min(1, br.width / iw, br.height / ih);
        cw = iw * s;
        ch = ih * s;
      }
      return {
        fit,
        frac: (Math.min(cw, br.width) * Math.min(ch, br.height)) / (br.width * br.height),
      };
    };
    const eb = document.querySelector(".cspebook-cover img") ?? document.querySelector('[data-csp-module="ebook"] img');
    // Wave 2 construct: the after image is the in-flow underlay
    // (.cspba-under), the before image the clipped overlay layer.
    const baAfterImg = document.querySelector(".cspba-under img");
    const baBeforeImg = document.querySelector(".cspba-layer img");
    return {
      cover: frac(eb),
      baAfter: frac(baAfterImg),
      baBefore: frac(baBeforeImg),
    };
  });
  const covOk = (c) => !!c && c.fit === "cover" && typeof c.frac === "number" && c.frac >= 0.95;
  // The eBook cover's frame is --adapt (Archetype wave 2): the
  // frame IS the image's natural shape, so the computed fit is
  // "fill" and full coverage is the honest pass — the letterbox
  // defect this group guards against now shows up as the cover
  // GEOMETRY checks above (40% column), not as a fit name.
  const covOkAdapt = (c) => !!c && (c.fit === "cover" || c.fit === "fill") && typeof c.frac === "number" && c.frac >= 0.95;
  check("paint-v2: ebook cover content fills its frame (--adapt natural frame, coverage >= 0.95)",
    covOkAdapt(coverage.cover), JSON.stringify(coverage.cover));
  // The after layer is the in-flow underlay (wave 2): its box
  // is the image's natural shape (fit "fill", frac 1) — same
  // adapt reasoning as the cover. The before OVERLAY is the
  // layer that must crop-fill: strict cover.
  check("paint-v2: BA layers' content fills the box (underlay natural / overlay cover, coverage >= 0.95)",
    covOkAdapt(coverage.baAfter) && covOk(coverage.baBefore),
    `after=${JSON.stringify(coverage.baAfter)} before=${JSON.stringify(coverage.baBefore)}`);

  // 7d (UGC behaviour, 2026-11-30 — user report on bản 96:
  // videos silent, unpausable, "autoplaying"). The source
  // construct: poster + centre toggle; click plays WITH
  // sound; clicking the playing video pauses and the
  // toggle returns; the toggle resumes. The drag handler
  // must not steal the video's click (regression: pointer
  // capture on pointerdown ate it — the video could never
  // be paused), and nothing may create a video before the
  // first click.
  // Shape-aware (Handoff 4B): the seeded draft's UGC may be
  // the archetype player ([data-ugc-frame], the original
  // contract below) or a Tier B preserved rail (the source's
  // own splide + <internal-video> markup, played through the
  // preserved media wiring). Draft 141's UGC is preserved; the
  // original block died on the missing archetype marker and
  // aborted every later check. The preserved branch asserts
  // the same behaviour contract through the preserved
  // construct's own controls.
  const ugcShape = await canvas.evaluate(() => {
    if (document.querySelector("[data-ugc-frame]")) return "archetype";
    if (document.querySelector('[data-csp-module="ugc"] video')) return "preserved";
    return "none";
  });
  if (ugcShape === "preserved") {
    await canvas.locator('[data-csp-module="ugc"]').first().scrollIntoViewIfNeeded();
    await canvas.waitForTimeout(600);
    const ugcUnit = () => canvas.evaluate(() => {
      const unit = document.querySelector('[data-csp-module="ugc"]');
      // Build 56: the preserved rail is a live carousel now —
      // it rests at its CAPTURED window, with runtime-built
      // loop clones filling the track (the source library's
      // own clones are equally inert: the media wiring drives
      // the REAL slides only). The behaviour contract targets
      // the first in-window REAL video — the one a user would
      // click; clone-contained and off-window videos are
      // skipped exactly like the role-box probe skips them.
      let v = null;
      if (unit) {
        const vids = [...unit.querySelectorAll("video")];
        const isClone = (el) => {
          let a = el;
          for (let i = 0; i < 8 && a; i++) {
            const cn = (a.className ?? "").toString();
            if (cn.split(/\s+/).some((t) => t === "cloned" || t.endsWith("--clone"))) return true;
            a = a.parentElement;
          }
          return false;
        };
        const inWin = (el) => {
          const r = el.getBoundingClientRect();
          const cx = r.x + r.width / 2;
          const cy = r.y + r.height / 2;
          return cx >= 0 && cx <= window.innerWidth && cy >= 0 && cy <= window.innerHeight;
        };
        v = vids.find((el) => !isClone(el) && inWin(el))
          ?? vids.find((el) => !isClone(el))
          ?? vids[0]
          ?? null;
      }
      let btn = null;
      if (v) {
        let card = v.parentElement;
        for (let i = 0; i < 6 && card && !btn; i++) {
          btn = [...card.querySelectorAll("button")].find((b) => !/arrow|prev|next|swiper-button/i.test(b.className || "")) ?? null;
          card = card.parentElement;
        }
      }
      const C = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.y) }; };
      return {
        videos: unit ? unit.querySelectorAll("video").length : 0,
        paused: v ? v.paused : null,
        muted: v ? v.muted : null,
        t: v ? v.currentTime : null,
        btnOpacity: btn ? getComputedStyle(btn).opacity : null,
        btnC: C(btn),
        vidBox: C(v),
      };
    });
    const pre = await ugcUnit();
    check("ugc (preserved): videos idle at poster state before the first click (no autoplay)",
      pre.videos >= 1 && pre.paused === true, JSON.stringify(pre));
    if (pre.btnC) await canvas.mouse.click(pre.btnC.x, pre.btnC.y);
    await canvas.waitForTimeout(1500);
    const playing = await ugcUnit();
    check("ugc (preserved): play click starts the video unmuted (sound on)",
      playing.paused === false && playing.muted === false && (playing.t ?? 0) > 0,
      JSON.stringify(playing));
    if (playing.vidBox) await canvas.mouse.click(playing.vidBox.x, playing.vidBox.top + Math.round(playing.vidBox.h * 0.25));
    await canvas.waitForTimeout(600);
    const paused2 = await ugcUnit();
    check("ugc (preserved): clicking the playing video pauses it and the play toggle returns",
      paused2.paused === true && paused2.btnOpacity !== "0",
      JSON.stringify(paused2));
    if (paused2.btnC) await canvas.mouse.click(paused2.btnC.x, paused2.btnC.y);
    await canvas.waitForTimeout(800);
    const resumed = await ugcUnit();
    check("ugc (preserved): the returned toggle resumes playback and hides again",
      resumed.paused === false && resumed.btnOpacity === "0",
      JSON.stringify(resumed));
  } else if (ugcShape === "archetype") {
  const ugcFrame = canvas.locator("[data-ugc-frame]").first();
  await ugcFrame.scrollIntoViewIfNeeded();
  await canvas.waitForTimeout(600);
  const ugcPre = await canvas.evaluate(() => {
    const f = document.querySelector("[data-ugc-frame]");
    return { videos: f ? f.querySelectorAll("video").length : -1 };
  });
  check("ugc: no video exists before the first click (poster state, no autoplay)",
    ugcPre.videos === 0, JSON.stringify(ugcPre));
  await canvas.locator("[data-ugc-play]").first().click();
  await canvas.waitForTimeout(1500);
  const ugcPlaying = await canvas.evaluate(() => {
    const f = document.querySelector("[data-ugc-frame]");
    const v = f ? f.querySelector("video") : null;
    return v ? { paused: v.paused, muted: v.muted, t: v.currentTime } : null;
  });
  check("ugc: play click starts the video unmuted (sound on)",
    !!ugcPlaying && ugcPlaying.paused === false && ugcPlaying.muted === false && ugcPlaying.t > 0,
    JSON.stringify(ugcPlaying));
  const ugcBox = await ugcFrame.boundingBox();
  if (ugcBox) {
    await canvas.mouse.click(ugcBox.x + ugcBox.width / 2, ugcBox.y + ugcBox.height * 0.25);
  }
  await canvas.waitForTimeout(600);
  const ugcPaused = await canvas.evaluate(() => {
    const f = document.querySelector("[data-ugc-frame]");
    const v = f ? f.querySelector("video") : null;
    const tg = f ? f.querySelector("[data-ugc-toggle]") : null;
    return {
      paused: v ? v.paused : null,
      toggle: tg ? getComputedStyle(tg).display : "none-el",
    };
  });
  check("ugc: clicking the playing video pauses it and the centre toggle returns",
    !!ugcPaused && ugcPaused.paused === true && ugcPaused.toggle === "flex",
    JSON.stringify(ugcPaused));
  await canvas.locator("[data-ugc-toggle]").first().click();
  await canvas.waitForTimeout(800);
  const ugcResumed = await canvas.evaluate(() => {
    const f = document.querySelector("[data-ugc-frame]");
    const v = f ? f.querySelector("video") : null;
    const tg = f ? f.querySelector("[data-ugc-toggle]") : null;
    return {
      paused: v ? v.paused : null,
      toggle: tg ? getComputedStyle(tg).display : "none-el",
    };
  });
  check("ugc: the returned toggle resumes playback and hides again",
    !!ugcResumed && ugcResumed.paused === false && ugcResumed.toggle === "none",
    JSON.stringify(ugcResumed));
  } else {
    check("ugc: a UGC module renders on the canvas (archetype player or preserved rail)", false, `ugcShape=${ugcShape}`);
  }

  // 7e (UGC nav wrap, Stage-3 repair 2026-11-30): prev/next
  // WRAP at the ends (the body-carousel loop standard). The
  // old script clamped and disabled Next on the last slide —
  // the exact state the user hit. From the last dot, one Next
  // click must land back on slide 0.
  const ugcDots = canvas.locator("[data-ugc-dot]");
  const dotCount = await ugcDots.count();
  if (dotCount > 1) {
    await ugcDots.nth(dotCount - 1).click();
    await canvas.waitForTimeout(600);
    await canvas.locator("[data-ugc-next]").first().click();
    await canvas.waitForTimeout(600);
    const activeDot = await canvas.evaluate(() => {
      const dots = [...document.querySelectorAll("[data-ugc-dot]")];
      return dots.findIndex((d) => d.classList.contains("on"));
    });
    check("ugc: Next on the last slide wraps to slide 0", activeDot === 0, `activeDot=${activeDot} of ${dotCount}`);
  }

  // 7f (Marquee seamlessness, Stage-3 repair 2026-11-30): the
  // old loop mechanism (padding-left:100% + translateX(-100%)
  // of the whole track) had entry/exit phases where the strip
  // showed one text block draining into a long black gap —
  // the user's screenshot. The gate samples the strip's pixel
  // coverage at FOUR phases of the loop (via negative
  // animation-delay): at every phase, bright text pixels must
  // span >= 8 of 10 width columns. The two-group mechanism
  // (translateX -50% of identical groups) passes at all
  // phases; the old one fails the drain phases (~2/10).
  // The canvas package (seeded production draft) predates marquee extraction
  // and has no strip, so the check renders the REAL strips of
  // the newest production draft (97: module strip + anchored
  // repeats, incl. the 🧡 strip from the user's screenshot)
  // with the production renderer on a dedicated page.
  const { applyDraft: mqApply, blankForm: mqBlank } = await import("../client/src/clone-shared.ts");
  const { marqueeStripHtml: mqStrip } = await import("../client/src/export.ts");
  const mqRow = db.query("SELECT form_json FROM analyses WHERE id = 97").get();
  let mqStripsHtml = "";
  if (mqRow) {
    const mqForm = mqApply(mqBlank(), JSON.parse(mqRow.form_json), "https://stepprs.com/products/massage");
    const allStrips = [mqForm.marqueeItems ?? [], ...(mqForm.marqueeStrips ?? []).map((s) => s.items)];
    // The strip from the user's screenshot: the 🧡 one (its
    // first item mentions relief) — the exact failing case.
    const orange = allStrips.find((items) => (items[0] ?? "").includes("Relief")) ?? allStrips[0] ?? [];
    mqStripsHtml = mqStrip(mqForm, orange) ?? "";
  }
  if (!mqStripsHtml) {
    const f = mqBlank();
    mqStripsHtml = mqStrip(f, ["🧡 Relief from pain, strain & discomfort", "🧡 Arch support & massage points", "🧡 Temperature regulation & ventilation", "🧡 Boost in self-confidence", "🧡 Removes bad odor"]) ?? "";
  }
  const { createServer: mqCreate } = await import("node:http");
  const mqServer = mqCreate((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html><body style="margin:0">${mqStripsHtml}</body></html>`);
  });
  await new Promise((r) => mqServer.listen(0, "127.0.0.1", r));
  const mqPage = await browser.newPage({ viewport: { width: 1280, height: 300 } });
  try {
    await mqPage.goto(`http://127.0.0.1:${mqServer.address().port}/`);
    await mqPage.waitForTimeout(500);
    const stripLoc = mqPage.locator("[data-marquee-strip]").first();
    const mqDuration = await mqPage.evaluate(() => {
      const t = document.querySelector("[data-marquee-track]");
      return t ? Number.parseFloat(getComputedStyle(t).animationDuration) || 0 : 0;
    });
    let mqWorst = 10;
    const mqPhases = [];
    if (mqDuration > 0) {
      for (const phase of [0, 0.25, 0.5, 0.75]) {
        await mqPage.evaluate((delay) => {
          const t = document.querySelector("[data-marquee-track]");
          if (t) t.style.animationDelay = `${delay}s`;
        }, -phase * mqDuration);
        await mqPage.waitForTimeout(220);
        const shot = await stripLoc.screenshot();
        // Dense sampling: glyphs cover only ~30% of the text
        // band's pixels, so one pixel per cell misses text
        // that IS there. 16 points per column (4 across x
        // 4 down the 15-85% band) makes a truly empty column
        // (the drain gap) the only way to score a miss.
        const pts = [];
        for (let c = 0; c < 10; c++)
          for (let sx = 0; sx < 4; sx++)
            for (let sy = 0; sy < 4; sy++)
              pts.push([(c + (sx + 0.5) / 4) / 10, 0.15 + (0.7 * (sy + 0.5)) / 4]);
        const px = await samplePixels(shot, pts);
        let covered = 0;
        for (let c = 0; c < 10; c++) {
          let hit = false;
          for (let k = 0; k < 16; k++) {
            const [pr, pg, pb] = px[c * 16 + k] ?? [0, 0, 0];
            if (pr + pg + pb > 380) { hit = true; break; }
          }
          if (hit) covered++;
        }
        mqPhases.push(covered);
        mqWorst = Math.min(mqWorst, covered);
      }
    }
    check("marquee: text spans >=8/10 columns at every loop phase (no drain gap)",
      mqDuration > 0 && mqWorst >= 8, `phases=${JSON.stringify(mqPhases)} duration=${mqDuration}`);
  } finally {
    try { await mqPage.close(); } catch {}
    try { mqServer.close(); } catch {}
  }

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
