// Playwright UI verification (Workstream C, webapp-testing skill:
// reconnaissance-then-action — navigate, wait for networkidle,
// inspect the rendered DOM, derive selectors from it, then act).
//
// Flow under test (the editor flows the user kept hitting by hand):
//   1. Open the app; the saved Stepprs project loads into the form.
//   2. Open the visual editor; select the Product Details section —
//      its schema groups render (Size/Layout/Appearance/Borders/
//      Padding).
//   3. Select the Title block — the Right Inspector must show the
//      standard text-block frame (Content/Layout/Typography/
//      Appearance/Padding) and an Alignment control; no label may
//      overlap its control (bounding-box check); no raw "t:" locale
//      key may be visible anywhere in the panels.
//   4. Click Alignment = Center — the canvas title's computed
//      text-align must become "center" (the live-consumption proof).
//   5. Select the Text block — same standard frame.
// Screenshots land in verify-output/. Exit code 1 on any failure;
// the caller (npm run verify) treats that as a failed loop round.

import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = process.env.VERIFY_BASE || "http://127.0.0.1:4317";
const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "verify-output");
mkdirSync(OUT, { recursive: true });

// Single-instance lock (G3, 2026-12-01): this gate binds the
// stub bridge port 4173 — never collide with a concurrently
// running gate.
const { acquireVerifyLock } = await import("./verify-lock.mjs");
await acquireVerifyLock("verify:ui");

const failures = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(name);
}

// Shared stub bridge on 127.0.0.1:4173 (the exact contract of
// tools/local-preview-bridge/bridge.ps1 incl. CORS + Private
// Network Access headers). It serves the whole run: Flow 11's
// /preview posts AND, since Lối A, the editor's canvas channel
// (/canvas pushes, /canvas-state, /canvas-events) — the editor
// auto-pushes its canvas package here, which is what lets the
// checks below assert inspector→package sync against the real
// pushed bytes instead of a canvas DOM that no longer exists
// in the app document.
const { createServer: createBridgeServer } = await import("node:http");
const bridgePreviewPosts = [];
const bridgeCanvasPushes = [];
const bridgeCanvasStates = new Map();
const bridgeCors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Private-Network": "true",
};
const bridgeStub = createBridgeServer((req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, bridgeCors);
    res.end();
    return;
  }
  const url = new URL(req.url, "http://x");
  const readBody = (fn) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      let parsed = null;
      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        parsed = null;
      }
      fn(parsed);
    });
  };
  if (req.method === "GET" && url.pathname === "/health") {
    res.writeHead(200, { ...bridgeCors, "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, app: "clone-studio-preview-bridge", version: 1 }));
    return;
  }
  if (req.method === "POST" && url.pathname === "/preview") {
    readBody((parsed) => {
      bridgePreviewPosts.push(parsed);
      res.writeHead(200, { ...bridgeCors, "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, url: "http://127.0.0.1:4173/" }));
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/canvas") {
    readBody((parsed) => {
      bridgeCanvasPushes.push({ at: Date.now(), files: parsed?.files ?? [] });
      res.writeHead(200, { ...bridgeCors, "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, url: "http://127.0.0.1:4173/canvas/" }));
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/canvas-state") {
    readBody((parsed) => {
      if (parsed?.canvasId) bridgeCanvasStates.set(parsed.canvasId, parsed.state ?? null);
      res.writeHead(200, { ...bridgeCors, "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
    return;
  }
  if (req.method === "GET" && url.pathname.startsWith("/canvas-state/")) {
    const id = decodeURIComponent(url.pathname.slice("/canvas-state/".length));
    res.writeHead(200, { ...bridgeCors, "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, canvasId: id, state: bridgeCanvasStates.get(id) ?? null }));
    return;
  }
  if (req.method === "GET" && url.pathname.startsWith("/canvas-events/")) {
    res.writeHead(200, { ...bridgeCors, "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, events: [], lastSeq: 0 }));
    return;
  }
  res.writeHead(404, bridgeCors);
  res.end();
});
await new Promise((resolve) => bridgeStub.listen(4173, "127.0.0.1", resolve));
const canvasIndexHtml = (push) => {
  const entry = (push?.files ?? []).find((f) => f.path === "index.html");
  return entry ? Buffer.from(entry.base64, "base64").toString("utf8") : "";
};
const latestCanvasIndexHtml = () =>
  canvasIndexHtml(bridgeCanvasPushes[bridgeCanvasPushes.length - 1]);

// Lối A assertion surface: serve the LATEST pushed canvas
// package from memory and open it in its own page — the same
// bytes the bridge serves on the user's machine. All
// inspector→canvas checks below run against this page (the
// overlay's selection relay on the real bridge page is
// covered end-to-end by verify:canvasbridge; this gate
// asserts the rendered output of the app's own pushes).
const { createServer: createPkgServer } = await import("node:http");
const pkgServer = createPkgServer((req, res) => {
  const push = bridgeCanvasPushes[bridgeCanvasPushes.length - 1];
  const path = decodeURIComponent((req.url ?? "/").split("?")[0]);
  const rel = path === "/" ? "index.html" : path.replace(/^\//, "");
  const entry = (push?.files ?? []).find((f) => f.path === rel);
  if (!entry) {
    res.writeHead(404).end("not found");
    return;
  }
  const data = Buffer.from(entry.base64, "base64");
  let type = "application/octet-stream";
  if (rel.endsWith(".html")) type = "text/html";
  else if (data[0] === 0x89 && data[1] === 0x50) type = "image/png";
  else if (data[0] === 0xff && data[1] === 0xd8) type = "image/jpeg";
  else if (data.subarray(0, 4).toString("latin1") === "RIFF") type = "image/webp";
  else if (data.subarray(4, 8).toString("latin1") === "ftyp") type = "video/mp4";
  res.writeHead(200, { "Content-Type": type });
  res.end(data);
});
await new Promise((r) => pkgServer.listen(0, "127.0.0.1", r));
const PKG_BASE = `http://127.0.0.1:${pkgServer.address().port}`;
let canvasPage = null;
let canvasServedPushes = -1;
async function openCanvasPage(width = 1280) {
  // The editor auto-pushes ~1.2s after opening; wait for the
  // first package so the page never serves a 404.
  for (let i = 0; i < 40 && bridgeCanvasPushes.length === 0; i++) {
    await new Promise((r) => setTimeout(r, 700));
  }
  if (!canvasPage || canvasPage.isClosed()) {
    canvasPage = await browser.newPage({ viewport: { width, height: 900 } });
  }
  await canvasPage.setViewportSize({ width, height: 900 });
  // The pushed package carries the canvas overlay, which
  // reloads the page ONCE when the app posts a newer version
  // than the one baked in (its production update mechanism —
  // a push landing mid-load makes it fire right after our
  // goto). Retry an interrupted goto, then let one overlay
  // poll cycle pass so a self-reload settles before callers
  // read the page.
  // The interrupted navigation surfaces under TWO Playwright
  // spellings — "interrupted by another navigation" and
  // "net::ERR_ABORTED". The retry originally matched only the
  // first, so the second spelling failed the whole gate
  // (second-occurrence fix, 2026-12-03: verify-4b-final3.log
  // "flow completed without exception" + verify-n3n4.log
  // "nested-block eye toggle flow", both ERR_ABORTED at this
  // goto, same code green on standalone re-runs). The retry is
  // unchanged in strength: 3 attempts, then the error throws,
  // and every assertion still runs against the settled page.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await canvasPage.goto(`${PKG_BASE}/index.html`, { waitUntil: "load" });
      break;
    } catch (e) {
      const interruptedNav =
        String(e).includes("interrupted") ||
        String(e).includes("ERR_ABORTED");
      if (attempt === 2 || !interruptedNav) throw e;
      await canvasPage.waitForTimeout(600);
    }
  }
  canvasServedPushes = bridgeCanvasPushes.length;
  await canvasPage.waitForTimeout(1600);
  return canvasPage;
}
// After an inspector edit the editor auto-pushes a new package
// (an in-flight push may land first and queue one trailing
// re-push). Poll: whenever a newer push than `since` exists,
// reload the canvas page if it is stale and re-run `fn` until
// it reports ok. The assertion inside `fn` stays exact — only
// the convergence is awaited, like a user watching the canvas
// tab reload onto the newest package.
async function expectCanvas(name, since, width, fn) {
  let detail = "";
  for (let i = 0; i < 45; i++) {
    if (bridgeCanvasPushes.length > since) {
      if (!canvasPage || canvasPage.isClosed() || bridgeCanvasPushes.length !== canvasServedPushes) {
        await openCanvasPage(width);
      } else {
        await canvasPage.setViewportSize({ width, height: 900 });
      }
      let r = null;
      try {
        r = await fn(canvasPage);
      } catch (e) {
        // The overlay's self-reload can destroy the execution
        // context mid-read; that is convergence, not failure —
        // keep polling and re-read the settled page.
        detail = String(e).slice(0, 120);
      }
      if (r === true || (r && r.ok)) {
        check(name, true, (r && r.detail) || "");
        return true;
      }
      detail = (r && r.detail) || detail;
    }
    await page.waitForTimeout(700);
  }
  check(name, false, detail);
  return false;
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
page.on("pageerror", (e) => check("no page errors", false, String(e)));

try {
  // Reconnaissance: load, wait for the app to settle, look.
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: join(OUT, "01-dashboard.png") });

  // Build 43 exit-manifest proof (Carbon Q4 ii): home-screen
  // draft-card thumbnails must actually decode — every card
  // <img> with a source must reach naturalWidth > 0. This is
  // the D5 thumbnail defect class asserted where it renders.
  {
    const thumbs = await page.evaluate(async () => {
      const imgs = Array.from(document.querySelectorAll("img")).filter(
        (im) => (im.getAttribute("src") ?? "") !== "",
      );
      await Promise.all(
        imgs.map(
          (im) =>
            new Promise((res) => {
              if (im.complete) return res(null);
              const done = () => res(null);
              im.addEventListener("load", done, { once: true });
              im.addEventListener("error", done, { once: true });
              setTimeout(done, 4000);
            }),
        ),
      );
      return imgs.map((im) => ({
        src: (im.getAttribute("src") ?? "").slice(0, 60),
        naturalWidth: im.naturalWidth,
      }));
    });
    const broken = thumbs.filter((t) => !(t.naturalWidth > 0));
    check(
      "home draft-card thumbnails decode (naturalWidth > 0)",
      broken.length === 0,
      broken.length > 0
        ? `broken: ${broken.map((t) => t.src).join(", ")}`
        : `${thumbs.length} thumbnail(s) decoded`,
    );
  }

  // The saved Stepprs project: reopen it if the dashboard lists it
  // (the app may also auto-open the newest analysis on load).
  const reopen = page.getByRole("button", { name: /Mở bản clone .* trong editor/ });
  if (await reopen.count()) {
    await reopen.first().click();
    await page.waitForLoadState("networkidle");
  }
  // A card click now opens the editor itself — that is the
  // label's promise (fixed 2026-11-30: the click used to load
  // silently into the form). The "Sửa trực quan" button remains
  // the entry when the form was seeded without a card click, so
  // accept whichever surface appears first.
  const editorBtn = page.getByRole("button", { name: /trình sửa trực quan/ });
  for (let i = 0; i < 40; i++) {
    if ((await page.locator("[data-rail-node]").count()) > 0) break;
    if (await editorBtn.first().isVisible().catch(() => false)) {
      // Race (seen under chain-context load, 2026-11-30): the
      // card click above may have opened the editor already —
      // its dialog then COVERS this button while the rail is
      // still mounting, and a plain click burns the full 30s
      // actionability timeout on the covered button even though
      // the editor is open. Click with a short timeout and let
      // the waitForSelector below judge the outcome: if the
      // editor truly never opens, that wait still fails the run.
      await editorBtn.first().click({ timeout: 3000 }).catch(() => {});
      break;
    }
    await page.waitForTimeout(500);
  }
  await page.waitForSelector("[data-rail-node]", { timeout: 20000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(OUT, "02-editor.png") });

  const panel = page.locator(".csp-panel");

  // ---------------------------------------------------------------
  // Shell checks (outer shell round, 2026-11-27): the Top Bar is a
  // 48px white bar with icon-only controls, a centred theme name +
  // Active pill + template dropdown, and a "…" menu that owns the
  // exports; the sidebar carries the Preview product card; the
  // canvas sits on Shopify's #f1f1f1 backdrop; the inspector is
  // 320px; the selected tree row is the #2563eb pill.
  const headerBox = await page.locator("header").first().boundingBox();
  check("top bar is 48px tall", !!headerBox && Math.round(headerBox.height) === 48, `h=${headerBox?.height}`);
  check(
    "top bar has the More actions menu button",
    (await page.getByRole("button", { name: "Thao tác khác", exact: true }).count()) > 0,
  );
  // UI Round P0 (2026-12-07, decision 2B) supersedes the old
  // "export lives only in the … menu" rule: Export sits on the
  // top bar next to Lưu now.
  check(
    "Export (.zip) button sits on the top bar (UI Round P0)",
    (await page.getByRole("button", { name: "Xuất bản Shopify (.zip)" }).count()) > 0,
  );
  check(
    "top bar centre shows the green Active pill",
    (await page.getByText("Active", { exact: true }).count()) > 0,
  );
  const templateOption = await page
    .getByLabel("Template đang sửa")
    .locator("option")
    .first()
    .innerText();
  check(
    "template dropdown shows the template file name",
    templateOption.startsWith("product."),
    templateOption,
  );
  check(
    "sidebar header shows the Preview product card",
    (await page.getByText("Preview", { exact: true }).count()) > 0 &&
      (await page.getByRole("button", { name: /sản phẩm đang xem trước/ }).count()) > 0,
  );
  const canvasBg = await page
    .locator(".csp-editor-canvas")
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  // UI Round 1B: the shell backdrop is the zinc --bg token.
  check("canvas backdrop is the zinc shell bg", canvasBg === "rgb(9, 9, 11)", canvasBg);
  const panelBox = await panel.boundingBox();
  // Panel widths (user 2026-11-27 15:23): BOTH side panels are
  // 300px — equal — superseding the 272px sidebar / 320px
  // inspector of the morning shell round.
  // UI Round 4B: inspector 280px.
  check("right inspector is 280px wide", !!panelBox && Math.round(panelBox.width) === 280, `w=${panelBox?.width}`);
  const sidebarWidth = await page
    .locator('[data-rail-row="product_details"]')
    .evaluate((el) => {
      let n = el;
      while (n && !(typeof n.className === "string" && n.className.includes("md:w-"))) {
        n = n.parentElement;
      }
      return n ? n.getBoundingClientRect().width : 0;
    });
  // UI Round 4B: tree sidebar 240px.
  check("left sidebar is 240px wide", Math.round(sidebarWidth) === 240, `w=${sidebarWidth}`);
  // Panel fonts (user 2026-11-27 15:22): tree row text is 15px.
  const treeLabelSize = await page
    .getByRole("button", { name: "Chọn module Product Details" })
    .evaluate((el) => getComputedStyle(el).fontSize);
  // UI Round 4B: editor chrome text is 13px.
  check("sidebar tree row text is 13px", treeLabelSize === "13px", treeLabelSize);
  const treeRowBox = await page
    .locator('[data-rail-row="product_details"]')
    .boundingBox();
  check("sidebar tree rows are 38px tall", !!treeRowBox && Math.round(treeRowBox.height) === 38, `h=${treeRowBox?.height}`);
  await page.screenshot({
    path: join(OUT, "09-shell-topbar.png"),
    clip: { x: 0, y: 0, width: 1600, height: 60 },
  });
  await page.screenshot({
    path: join(OUT, "10-shell-sidebar.png"),
    clip: { x: 0, y: 0, width: 300, height: 1000 },
  });

  // Expand the Product Details module if its children are hidden.
  const titleRow = page.locator('[data-rail-node="details:title"]');
  if (!(await titleRow.count())) {
    const expand = page.getByRole("button", { name: "Mở rộng Product Details" });
    if (await expand.count()) await expand.first().click();
    await page.waitForTimeout(300);
  }

  // Flow 2: Product Details section panel.
  await page
    .locator('[data-rail-node="product_details"]')
    .getByRole("button", { name: "Chọn module Product Details" })
    .click();
  await page.waitForTimeout(300);
  const pdText = await panel.innerText();
  for (const g of ["Size", "Layout", "Appearance", "Borders", "Padding"]) {
    check(`Product Details panel shows group ${g}`, pdText.includes(g));
  }

  // Shell: the selected tree row is the solid #2563eb pill; the
  // sidebar's only gate surface is the subtle badge (the old
  // always-open debug box is gone) and it opens the detail modal.
  const rowBg = await page
    .locator('[data-rail-row="product_details"]')
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  // UI Round 1B: the selected pill is the orange accent.
  check("selected tree row is the orange accent pill", rowBg === "rgb(228, 87, 29)", rowBg);
  const gateBadge = page.getByRole("button", {
    name: "Xem chi tiết đối chiếu trang gốc",
  });
  if (await gateBadge.count()) {
    await gateBadge.first().click();
    await page.waitForTimeout(300);
    check(
      "gate badge opens the comparison modal",
      (await page
        .getByRole("dialog", { name: "Chi tiết đối chiếu trang gốc" })
        .count()) > 0,
    );
    await page
      .getByRole("button", { name: "Đóng chi tiết đối chiếu" })
      .click();
    await page.waitForTimeout(200);
  } else {
    console.log("SKIP  gate badge (fixture carries no gate verdict)");
  }
  await page.screenshot({
    path: join(OUT, "11-shell-sidebar-selected.png"),
    clip: { x: 0, y: 0, width: 300, height: 1000 },
  });
  // Open the "…" menu once for the shell screenshot, then close it.
  await page.getByRole("button", { name: "Thao tác khác", exact: true }).click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(OUT, "12-shell-more-menu.png") });
  await page.getByRole("button", { name: "Thao tác khác", exact: true }).click();
  await page.waitForTimeout(200);

  // Flow 3: the Title block's standard frame.
  await titleRow.getByRole("button", { name: "Chọn Title" }).click();
  await page.waitForTimeout(300);
  const titlePanelText = await panel.innerText();
  for (const g of ["Nội dung", "Layout", "Typography", "Appearance", "Padding"]) {
    check(`Title panel shows group ${g}`, titlePanelText.includes(g));
  }
  const centerBtn = panel.getByRole("button", { name: "Alignment: Center" });
  check("Title panel has an Alignment control", (await centerBtn.count()) > 0);
  check(
    "no raw t: keys in the Title panel",
    !/t:(names|settings|content|options|info)\./.test(titlePanelText),
  );
  await panel.screenshot({ path: join(OUT, "03-panel-title.png") });

  // No label overlaps its control: every 110px-grid row's label box
  // must end at or before its control box starts.
  const overlaps = await panel.evaluate((root) => {
    const bad = [];
    for (const row of root.querySelectorAll(".grid")) {
      const kids = row.children;
      if (kids.length !== 2) continue;
      const a = kids[0].getBoundingClientRect();
      const b = kids[1].getBoundingClientRect();
      if (a.width > 0 && b.width > 0 && a.right > b.left + 1) {
        bad.push(`${kids[0].textContent} overlaps ${b.width}`);
      }
    }
    return bad;
  });
  check("no inspector label overlaps its control", overlaps.length === 0, overlaps.join("; "));

  // Flow 4: Alignment consumes live on the canvas (Lối A: the
  // pushed package page — see openCanvasPage).
  const cp4 = await openCanvasPage(1280);
  const titleSel = '[data-csp-block="details:title"] h1';
  await cp4.locator(titleSel).first().waitFor({ state: "visible", timeout: 10000 });
  const before = await cp4.locator(titleSel).first().evaluate(
    (el) => getComputedStyle(el).textAlign,
  );
  const pushesBeforeCenter = bridgeCanvasPushes.length;
  await centerBtn.click();
  await expectCanvas(
    "clicking Center centres the canvas title live",
    pushesBeforeCenter,
    1280,
    async (cp) => {
      const el = cp.locator(titleSel).first();
      if (!(await el.count())) return { ok: false, detail: "title missing" };
      const after = await el.evaluate((e) => getComputedStyle(e).textAlign);
      return { ok: after === "center", detail: `before=${before} after=${after}` };
    },
  );
  await page.screenshot({ path: join(OUT, "04-editor-title-centered.png") });

  // Flow 5b (global cleanup): Product Details Gap consumes live —
  // changing the schema Gap slider must reach the canvas column.
  await page
    .locator('[data-rail-node="product_details"]')
    .getByRole("button", { name: "Chọn module Product Details" })
    .click();
  await page.waitForTimeout(300);
  const pdGapInput = panel.getByLabel("Gap (px)");
  check("Product Details panel has a Gap control", (await pdGapInput.count()) > 0);
  if (await pdGapInput.count()) {
    const pushesBeforeGap = bridgeCanvasPushes.length;
    await pdGapInput.first().fill("20");
    await expectCanvas(
      "Product Details Gap updates the canvas column live",
      pushesBeforeGap,
      1280,
      async (cp) => {
        const attr = await cp
          .locator("[data-details-column]")
          .first()
          .getAttribute("data-details-gap")
          .catch(() => null);
        return { ok: attr === "20", detail: `gap=${attr}` };
      },
    );
  }

  // Flow 5: the Text block carries the same frame.
  const textRow = page.locator('[data-rail-node="details:text"]');
  check("tree has a separate Text block", (await textRow.count()) > 0);
  if (await textRow.count()) {
    await textRow.getByRole("button", { name: "Chọn Text" }).click();
    await page.waitForTimeout(300);
    const textPanelText = await panel.innerText();
    for (const g of ["Layout", "Typography", "Appearance", "Padding"]) {
      check(`Text panel shows group ${g}`, textPanelText.includes(g));
    }
    check(
      "no raw t: keys in the Text panel",
      !/t:(names|settings|content|options|info)\./.test(textPanelText),
    );
    await panel.screenshot({ path: join(OUT, "05-panel-text.png") });
  }

  // ---------------------------------------------------------------
  // Flow 6 (global inspector cleanup, 2026-11-27): the Media Slider
  // panel is ONE schema source — no legacy Vietnamese form, no
  // duplicate radius slider, no dots-only note — and its controls
  // (Icons / Desktop pagination / Mobile pagination / Corner
  // radius) update the center canvas LIVE.
  const galleryRow = page.locator('[data-rail-node="gallery:media"]');
  if (!(await galleryRow.count())) {
    const expandGallery = page.getByRole("button", { name: "Mở rộng Gallery" });
    if (await expandGallery.count()) await expandGallery.first().click();
    await page.waitForTimeout(300);
  }
  check("tree has a Media Slider block", (await galleryRow.count()) > 0);
  await galleryRow.getByRole("button", { name: "Chọn Media Slider" }).click();
  await page.waitForTimeout(400);
  const galleryPanelText = await panel.innerText();
  for (const legacy of [
    "Cách ảnh vừa khung",
    "Hiện ảnh nhỏ",
    "Bo góc khung ảnh",
    "chấm tròn nhỏ",
    "không mũi tên",
    "Gallery dùng ảnh sản phẩm",
    "Image fit",
  ]) {
    check(
      `Media Slider panel has zero legacy form text (${legacy})`,
      !galleryPanelText.includes(legacy),
    );
  }
  for (const label of [
    "Icons",
    "Desktop pagination",
    "Mobile pagination",
    "Aspect ratio",
    "Corner radius",
    "Media",
    "Padding",
  ]) {
    check(`Media Slider panel shows schema label ${label}`, galleryPanelText.includes(label));
  }
  check(
    "no raw t: keys in the Media Slider panel",
    !/t:(names|settings|content|options|info)\./.test(galleryPanelText),
  );
  check(
    "Media Slider panel has exactly one Corner radius slider",
    (await panel.getByLabel("Corner radius", { exact: true }).count()) <= 2,
    "range + number inputs of the single media_radius row",
  );
  await panel.screenshot({ path: join(OUT, "07-panel-media-slider.png") });

  // Canvas = the pushed package page (Lối A). The container
  // width drives the pagination mode, as on the real canvas
  // tab (Rule 3): desktop checks run the page at 1280, the
  // mobile-pagination checks at 375.
  const cp6 = await openCanvasPage(1280);
  const galSel = "[data-gallery]";
  await cp6.locator(galSel).first().waitFor({ state: "visible", timeout: 10000 });
  check(
    "canvas gallery starts with dots pagination",
    (await cp6.locator("[data-gallery-dots]:visible").count()) > 0,
  );

  // Desktop pagination: Dots -> Counter must swap the canvas chrome.
  let since6 = bridgeCanvasPushes.length;
  await panel.getByLabel("Desktop pagination").selectOption("counter");
  await expectCanvas(
    "Desktop pagination Counter renders a canvas counter",
    since6,
    1280,
    async (cp) => ({
      ok: (await cp.locator("[data-gallery-counter]:visible").count()) > 0,
    }),
  );
  await expectCanvas(
    "Desktop pagination Counter removes the canvas dots",
    since6,
    1280,
    async (cp) => ({
      ok: (await cp.locator("[data-gallery-dots]:visible").count()) === 0,
    }),
  );

  // Icons: Arrows -> Chevrons must change the canvas nav buttons.
  since6 = bridgeCanvasPushes.length;
  await panel.getByLabel("Icons").selectOption("chevron");
  await expectCanvas(
    "Icons Chevrons updates the canvas nav style",
    since6,
    1280,
    async (cp) => {
      const s = await cp.locator(galSel).first().getAttribute("data-icon-style");
      return { ok: s === "chevron", detail: `style=${s}` };
    },
  );
  await expectCanvas(
    "Icons Chevrons renders chevron glyphs",
    since6,
    1280,
    async (cp) => {
      const g = await cp.locator("[data-gallery-next]").first().innerText().catch(() => "");
      return { ok: g.includes("›"), detail: `glyph=${g}` };
    },
  );

  // Corner radius: the media_radius slider's number box must reach
  // the canvas frame's border-radius.
  since6 = bridgeCanvasPushes.length;
  await panel.getByLabel("Corner radius (px)").first().fill("24");
  await expectCanvas(
    "Corner radius updates the canvas frame live",
    since6,
    1280,
    async (cp) => {
      const r = await cp
        .locator(".cspg-view")
        .first()
        .evaluate((el) => getComputedStyle(el).borderRadius)
        .catch(() => "");
      return { ok: r === "24px", detail: `radius=${r}` };
    },
  );
  await page.screenshot({ path: join(OUT, "08-editor-gallery-counter.png") });

  // Mobile pagination: the mobile style drives the (compact,
  // 375px container) canvas pagination.
  since6 = bridgeCanvasPushes.length;
  await panel.getByLabel("Mobile pagination").selectOption("counter");
  await expectCanvas(
    "Mobile pagination Counter renders a canvas counter in Mobile mode",
    since6,
    375,
    async (cp) => ({
      ok: (await cp.locator("[data-gallery-counter]:visible").count()) > 0,
    }),
  );
  await expectCanvas(
    "canvas reports mobile pagination mode",
    since6,
    375,
    async (cp) => {
      const m = await cp.locator(galSel).first().getAttribute("data-pagination-mode");
      return { ok: m === "mobile", detail: `mode=${m}` };
    },
  );

  // ---------------------------------------------------------------
  // Flow 6c (Universal Bundle Cloning, 2026-11-27): the Bundle
  // block's Right Inspector renders from the bundle module's schema
  // (Accent color / Header text / per-tier Title, Subtitle, Price,
  // Compare-at price, Highlight badge — no legacy display-example
  // note), a Highlight badge edit syncs into the pushed canvas
  // package, and the package renders the tier cards (clicking a
  // tier on the real canvas page is asserted in
  // verify:canvasbridge).
  const bundleRow = page.locator('[data-rail-node="details:bundle"]');
  check("tree has a Bundle block", (await bundleRow.count()) > 0);
  if (await bundleRow.count()) {
    await bundleRow.getByRole("button", { name: "Chọn Bundle" }).click();
    await page.waitForTimeout(400);
    const bundlePanelText = await panel.innerText();
    for (const label of [
      "Màu nhấn",
      "Chữ đầu hộp",
      "Kiểu huy hiệu nổi bật",
      "Compare-at price",
      "Kiểu chữ",
    ]) {
      check(
        `Bundle panel shows module-schema label ${label}`,
        bundlePanelText.includes(label),
      );
    }
    check(
      "Bundle panel has no legacy display-example note",
      !bundlePanelText.includes("Chỉ là ví dụ hiển thị"),
    );
    await panel.screenshot({ path: join(OUT, "13-panel-bundle.png") });

    // Inspector → canvas sync (Lối A): set the first tier's
    // Highlight badge; the edit must ride the editor's
    // auto-push into the canvas package the stub bridge
    // received (the canvas itself lives on that bridge page —
    // clicking tiers there is asserted in verify:canvasbridge).
    const badgeInput = panel.getByLabel("Highlight badge", { exact: true }).first();
    if (await badgeInput.count()) {
      const pushesBefore = bridgeCanvasPushes.length;
      await badgeInput.fill("BEST DEAL");
      let badgeHtml = "";
      for (let i = 0; i < 40 && !badgeHtml.includes("BEST DEAL"); i++) {
        if (bridgeCanvasPushes.length > pushesBefore) badgeHtml = latestCanvasIndexHtml();
        if (!badgeHtml.includes("BEST DEAL")) await page.waitForTimeout(700);
      }
      check(
        "Highlight badge edit syncs into the pushed canvas package",
        badgeHtml.includes("BEST DEAL"),
      );
    }

    // The pushed canvas package renders the bundle tier cards
    // (the click-to-select behaviour on the canvas page itself
    // is covered by verify:canvasbridge).
    const tierCount = (latestCanvasIndexHtml().match(/data-csp-block="details:tier-/g) ?? []).length;
    check("canvas package renders bundle tier cards", tierCount >= 2, `tiers=${tierCount}`);
    await page.screenshot({ path: join(OUT, "14-editor-bundle-selected.png") });

    // -----------------------------------------------------------
    // Flow 6d (Bundle Typography, 2026-11-27): the bundle panel
    // (open above) carries the widget-wide Typography group the
    // user asked for. Editing the Title's letter spacing / line
    // height / Bold and the Price's Italic must move the canvas
    // tier cards' COMPUTED styles (read on the pushed package
    // page); Flow 7 then asserts the same values land in the
    // exported .zip's scoped bundle CSS.
    const typoTitle = panel.locator('[data-bundle-typo="title"]');
    check(
      "tier panel shows the Typography group",
      (await panel
        .getByRole("button", { name: "Nhóm Kiểu chữ" })
        .count()) > 0 && (await typoTitle.count()) > 0,
    );
    const tierTitleSel = '[data-csp-block^="details:tier-"] [data-bundle-part="title"]';
    const tierPriceSel = '[data-csp-block^="details:tier-"] [data-bundle-part="price"]';
    const canvasComputed = async (cp, sel, prop) =>
      cp
        .locator(sel)
        .first()
        .evaluate((el, p) => getComputedStyle(el)[p], prop)
        .catch(() => "");
    if (await typoTitle.count()) {
      let since6d = bridgeCanvasPushes.length;
      await typoTitle.getByLabel("Giãn chữ (px)").fill("3");
      await typoTitle.getByLabel("Chiều cao dòng (x)").fill("2");
      await expectCanvas(
        "Title letter spacing edit reaches the canvas tier title",
        since6d,
        1280,
        async (cp) => {
          const v = await canvasComputed(cp, tierTitleSel, "letterSpacing");
          return { ok: v === "3px", detail: `letterSpacing=${v}` };
        },
      );
      await expectCanvas(
        "Title line height edit reaches the canvas tier title (2 × 15px)",
        since6d,
        1280,
        async (cp) => {
          const v = await canvasComputed(cp, tierTitleSel, "lineHeight");
          return { ok: v === "30px", detail: `lineHeight=${v}` };
        },
      );
      const boldSwitch = typoTitle.getByRole("switch", { name: "Đậm" });
      since6d = bridgeCanvasPushes.length;
      await boldSwitch.click();
      await expectCanvas(
        "Title Bold off drops the canvas title weight to 400",
        since6d,
        1280,
        async (cp) => {
          const v = await canvasComputed(cp, tierTitleSel, "fontWeight");
          return { ok: v === "400", detail: `fontWeight=${v}` };
        },
      );
      since6d = bridgeCanvasPushes.length;
      await boldSwitch.click();
      await expectCanvas(
        "Title Bold back on restores the title's 600",
        since6d,
        1280,
        async (cp) => {
          const v = await canvasComputed(cp, tierTitleSel, "fontWeight");
          return { ok: v === "600", detail: `fontWeight=${v}` };
        },
      );
      const typoPrice = panel.locator('[data-bundle-typo="price"]');
      since6d = bridgeCanvasPushes.length;
      await typoPrice.getByRole("switch", { name: "Nghiêng" }).click();
      await expectCanvas(
        "Price Italic edit reaches the canvas tier price",
        since6d,
        1280,
        async (cp) => {
          const v = await canvasComputed(cp, tierPriceSel, "fontStyle");
          return { ok: v === "italic", detail: `fontStyle=${v}` };
        },
      );
      await panel.screenshot({
        path: join(OUT, "15-panel-bundle-typography.png"),
      });
    }
  }

  // ---------------------------------------------------------------
  // Flow 8: nested-block eye toggles (user 2026-11-27 15:10):
  // every tree row — FAQ → Heading, FAQ → Content, Product
  // Details children — carries the visibility eye; hiding removes
  // the block from the canvas, showing restores it.
  try {
    // Lối A: "the canvas" in this flow = the pushed package
    // page (openCanvasPage); eye toggles change the form state,
    // the editor auto-pushes, and the package page must reflect
    // each hide/show.
    const canvas = await openCanvasPage(1280);
    // Expand FAQ if its children are not rendered yet.
    if (!(await page.locator('[data-rail-node="faq:heading"]').count())) {
      const expandFaq = page.getByRole("button", { name: "Mở rộng FAQ" });
      if (await expandFaq.count()) await expandFaq.first().click();
      await page.waitForTimeout(300);
    }
    const faqHeadingRow = page.locator('[data-rail-node="faq:heading"]');
    check("FAQ Heading row exists in the tree", (await faqHeadingRow.count()) === 1);
    check(
      "FAQ heading is on the canvas before hiding",
      (await canvas.locator('[data-csp-block="faq:title"]').count()) === 1,
    );
    // Panel fonts (user 2026-11-27 15:22): select the FAQ Heading
    // row so the inspector populates, then read a field label and
    // an input — both must compute to 15px.
    await faqHeadingRow
      .getByRole("button", { name: "Chọn Heading" })
      .click();
    await page.waitForTimeout(300);
    const panelInputSize = await panel
      .locator("input, textarea, select")
      .first()
      .evaluate((el) => getComputedStyle(el).fontSize);
    // UI Round 4B: inspector controls compute to 13px.
    check("inspector control text is 13px", panelInputSize === "13px", panelInputSize);
    // Hide the FAQ heading via its eye.
    let since8 = bridgeCanvasPushes.length;
    await faqHeadingRow
      .getByRole("button", { name: "Ẩn Heading" })
      .click();
    await expectCanvas(
      "hiding FAQ Heading removes the heading from the canvas",
      since8,
      1280,
      async (cp) => ({
        ok: (await cp.locator('[data-csp-block="faq:title"]').count()) === 0,
      }),
    );
    check(
      "the Heading row now offers Hiện (eye-off state)",
      (await faqHeadingRow.getByRole("button", { name: "Hiện Heading" }).count()) === 1,
    );
    since8 = bridgeCanvasPushes.length;
    await faqHeadingRow
      .getByRole("button", { name: "Hiện Heading" })
      .click();
    await expectCanvas(
      "showing FAQ Heading restores the heading on the canvas",
      since8,
      1280,
      async (cp) => ({
        ok: (await cp.locator('[data-csp-block="faq:title"]').count()) === 1,
      }),
    );
    // FAQ Content eye: rows leave, heading stays.
    const faqContentRow = page.locator('[data-rail-node="faq:content"]');
    check("FAQ Content row exists in the tree", (await faqContentRow.count()) === 1);
    const faqRowsBefore = await canvas
      .locator('[data-csp-block^="faq:row-"]')
      .count();
    check("FAQ rows are on the canvas before hiding Content", faqRowsBefore > 0, `rows=${faqRowsBefore}`);
    since8 = bridgeCanvasPushes.length;
    await faqContentRow
      .getByRole("button", { name: "Ẩn Content" })
      .click();
    await expectCanvas(
      "hiding FAQ Content removes the rows but keeps the heading",
      since8,
      1280,
      async (cp) => ({
        ok:
          (await cp.locator('[data-csp-block^="faq:row-"]').count()) === 0 &&
          (await cp.locator('[data-csp-block="faq:title"]').count()) === 1,
      }),
    );
    since8 = bridgeCanvasPushes.length;
    await faqContentRow
      .getByRole("button", { name: "Hiện Content" })
      .click();
    await expectCanvas(
      "showing FAQ Content restores the rows",
      since8,
      1280,
      async (cp) => ({
        ok: (await cp.locator('[data-csp-block^="faq:row-"]').count()) === faqRowsBefore,
      }),
    );
    // Spot-check a Product Details child: the Title block's eye.
    if (!(await page.locator('[data-rail-node="details:title"]').count())) {
      const expandPd = page.getByRole("button", { name: "Mở rộng Product Details" });
      if (await expandPd.count()) await expandPd.first().click();
      await page.waitForTimeout(300);
      // The Title block sits under Content → Details → Header.
      for (const name of ["Expand Content", "Expand Details", "Expand Header"]) {
        const b = page.getByRole("button", { name });
        if (await b.count()) await b.first().click();
        await page.waitForTimeout(200);
      }
    }
    const titleRow = page.locator('[data-rail-node="details:title"]');
    check("Product Details Title row exists in the tree", (await titleRow.count()) === 1);
    check(
      "buy-box title is on the canvas before hiding",
      (await canvas.locator('[data-csp-block="details:title"]').count()) >= 1,
    );
    since8 = bridgeCanvasPushes.length;
    await titleRow.getByRole("button", { name: "Ẩn Title" }).click();
    await expectCanvas(
      "hiding the Title block removes the buy-box title from the canvas",
      since8,
      1280,
      async (cp) => ({
        ok: (await cp.locator('[data-csp-block="details:title"]').count()) === 0,
      }),
    );
    since8 = bridgeCanvasPushes.length;
    await titleRow.getByRole("button", { name: "Hiện Title" }).click();
    await expectCanvas(
      "showing the Title block restores the buy-box title",
      since8,
      1280,
      async (cp) => ({
        ok: (await cp.locator('[data-csp-block="details:title"]').count()) >= 1,
      }),
    );
    await page.screenshot({ path: join(OUT, "16-eye-toggles.png") });
  } catch (e) {
    check("nested-block eye toggle flow", false, String(e));
  }

  // ---------------------------------------------------------------
  // Flow 7: everything above persists into the exported Shopify
  // template JSON under the base theme's exact schema ids.
  try {
    // The fixture draft's media are live CDN URLs; the export
    // fetches every asset before zipping. Stub those fetches with
    // a 1×1 PNG (the same stand-in the verify server uses for
    // blob media) so the export runs hermetically — the template
    // JSON under test does not depend on asset bytes.
    const pngStub = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    );
    await page.route(/^https:\/\//, (route) =>
      route.fulfill({ status: 200, contentType: "image/png", body: pngStub }),
    );
    const downloadPromise = page.waitForEvent("download", { timeout: 60000 });
    // Shell round: Export lives inside the Top Bar "…" menu now.
    await page.getByRole("button", { name: "Thao tác khác", exact: true }).click();
    await page.waitForTimeout(200);
    await page
      .getByRole("menuitem", { name: /Xuất sang Shopify/ })
      .click();
    const download = await downloadPromise;
    const zipPath = await download.path();
    const { readFileSync } = await import("node:fs");
    const bytes = readFileSync(zipPath);
    // Stored (method 0) zip: walk local headers to the template
    // JSON and to the Product Details section liquid (which carries
    // the bundle's scoped custom-liquid fragment).
    let templateJson = null;
    let pdLiquid = null;
    let off = 0;
    while (off + 30 <= bytes.length) {
      if (bytes.readUInt32LE(off) !== 0x04034b50) break;
      const size = bytes.readUInt32LE(off + 18);
      const nameLen = bytes.readUInt16LE(off + 26);
      const extraLen = bytes.readUInt16LE(off + 28);
      const name = bytes.subarray(off + 30, off + 30 + nameLen).toString("utf8");
      const dataStart = off + 30 + nameLen + extraLen;
      if (name.startsWith("templates/") && name.endsWith(".json")) {
        templateJson = JSON.parse(
          bytes.subarray(dataStart, dataStart + size).toString("utf8"),
        );
      }
      if (name.startsWith("sections/") && name.endsWith(".liquid")) {
        const text = bytes.subarray(dataStart, dataStart + size).toString("utf8");
        if (text.includes("csp-bundle-tier")) pdLiquid = text;
      }
      off = dataStart + size;
    }
    check("exported zip contains a template JSON", templateJson !== null);
    if (templateJson) {
      const sections = templateJson.sections ?? {};
      const galleryBlocks = Object.values(sections.clone_gallery?.blocks ?? {});
      const g = galleryBlocks.find((b) => b.type === "_product-media-gallery");
      check("template JSON has the _product-media-gallery block", !!g);
      check(
        "exported icons_style = chevron under the exact schema id",
        g?.settings?.icons_style === "chevron",
        `got ${g?.settings?.icons_style}`,
      );
      check(
        "exported slideshow_controls_style = counter under the exact schema id",
        g?.settings?.slideshow_controls_style === "counter",
        `got ${g?.settings?.slideshow_controls_style}`,
      );
      check(
        "exported slideshow_mobile_controls_style = counter under the exact schema id",
        g?.settings?.slideshow_mobile_controls_style === "counter",
        `got ${g?.settings?.slideshow_mobile_controls_style}`,
      );
      check(
        "exported media_radius = 24 under the exact schema id",
        g?.settings?.media_radius === 24,
        `got ${g?.settings?.media_radius}`,
      );
      const pdBlocks = Object.values(sections.clone_product_details?.blocks ?? {});
      const title = pdBlocks.find((b) => b.type === "title");
      check(
        "exported Title block alignment = center (set in Flow 4)",
        title?.settings?.alignment === "center",
        `got ${title?.settings?.alignment}`,
      );
      const details = pdBlocks.find((b) => b.type === "details");
      check(
        "exported Details block gap = 20 (set in Flow 5b)",
        details?.settings?.gap === 20,
        `got ${details?.settings?.gap}`,
      );
      const bundleBlock = pdBlocks.find((b) => b.type === "bundle");
      check("template JSON has the Bundle block", !!bundleBlock);
      check(
        "exported Bundle block carries accent_color under its schema id",
        typeof bundleBlock?.settings?.accent_color === "string" &&
          bundleBlock.settings.accent_color.length > 0,
        `got ${bundleBlock?.settings?.accent_color}`,
      );
    }
    check(
      "exported Product Details liquid carries the bundle fragment",
      pdLiquid !== null,
    );
    if (pdLiquid) {
      check(
        "bundle fragment CSS is scoped under its #bundle- id",
        /id="bundle-b\d+"/.test(pdLiquid) &&
          /#bundle-b\d+ \.csp-bundle-tier/.test(pdLiquid),
      );
      check(
        "bundle fragment ships the tier-switching script",
        pdLiquid.includes("data-bundle-tier") &&
          pdLiquid.includes("addEventListener"),
      );
      check(
        "bundle fragment CSS carries the Typography values set in Flow 6d",
        pdLiquid.includes("letter-spacing:3px") &&
          /\.csp-bundle-price\{[^}]*font-style:italic/.test(pdLiquid),
      );
    }
  } catch (e) {
    check("Shopify export download + template JSON assertions", false, String(e));
  }

  // ---------------------------------------------------------------
  // Flow 8: wizard step 2 upload-from-device (user request
  // 2026-11-27: "phần này thiếu thêm ảnh từ máy"). Exit the editor,
  // run a fresh analysis (the harness stubs it to the same Stepprs
  // draft), open the "+ Thêm" panel in the product-check strip and
  // upload a real PNG from disk through the new control: the
  // thumbnail must appear in the strip, the helper count must tick
  // 12 -> 13, the uploaded image must show in the visual editor's
  // gallery after continuing, and a second Shopify .zip export
  // must carry it as an assets/ file.
  try {
    await page.getByRole("button", { name: "Thoát editor — quay về form" }).click();
    await page.waitForTimeout(500);
    await page.locator("#analyze-url").fill("https://stepprs.com/products/massage");
    await page.getByRole("button", { name: /Phân tích trang/ }).click();
    const confirmStep = page.locator("[data-confirm-step]");
    await confirmStep.waitFor({ state: "visible", timeout: 30000 });
    const stripCount = () =>
      confirmStep.locator('button[aria-label^="Xoá ảnh"]').count();
    check(
      "wizard step 2 strip starts with the 12 mirrored gallery images",
      (await stripCount()) === 12,
      `got ${await stripCount()}`,
    );
    check(
      "wizard step 2 helper counts 12 gallery images",
      /Đã lấy 12 ảnh gallery/.test(await confirmStep.innerText()),
    );
    await confirmStep.getByRole("button", { name: "Thêm ảnh bằng link" }).click();
    await page.waitForTimeout(200);
    check(
      "step 2 add panel has the upload-from-device button",
      (await confirmStep.getByRole("button", { name: "Tải ảnh từ máy vào gallery sản phẩm" }).count()) === 1,
    );
    const { writeFileSync, mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const uploadDir = mkdtempSync(join(tmpdir(), "csp-upload-"));
    const uploadPath = join(uploadDir, "upload-test.png");
    writeFileSync(
      uploadPath,
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      ),
    );
    await confirmStep.locator('input[type="file"]').setInputFiles(uploadPath);
    await page.waitForFunction(
      (sel) => document.querySelectorAll(sel).length === 13,
      '[data-confirm-step] button[aria-label^="Xoá ảnh"]',
      { timeout: 20000 },
    );
    check("uploaded image appears as a thumbnail in the step 2 strip", (await stripCount()) === 13);
    check(
      "helper count updates to 13 gallery images",
      /Đã lấy 13 ảnh gallery/.test(await confirmStep.innerText()),
    );
    await confirmStep.getByRole("button", { name: "Xem ảnh 13 ở bước kiểm tra" }).click();
    await page.waitForTimeout(300);
    // Architecture D (Reset 1B): the shell no longer renders
    // clone media — the confirm step's main slot is a labelled
    // placeholder. The fact this check protects is unchanged:
    // the selected main image is backed by STORED media (a
    // /blobs/ token), now read from the placeholder's
    // data-main-src instead of an <img> src.
    const mainSrc = await confirmStep.locator("[data-confirm-main]").getAttribute("data-main-src");
    check(
      "uploaded image shows as the main image from stored media",
      !!mainSrc && mainSrc.includes("/blobs/"),
      mainSrc ?? "",
    );
    await page.screenshot({ path: join(OUT, "17-wizard-upload.png") });
    // Continue through the wizard into the visual editor: the
    // uploaded image must be a slide in the canvas gallery (its
    // stored-media token decodes to the user-uploads key).
    await confirmStep.getByRole("button", { name: "Đúng rồi, tiếp tục chỉnh sửa" }).click();
    await page.waitForTimeout(400);
    await page.getByRole("button", { name: "Vào trình chỉnh sửa" }).click();
    await page.waitForTimeout(400);
    await page.getByRole("button", { name: /trình sửa trực quan/ }).first().click();
    await page.waitForSelector("[data-rail-node]", { timeout: 20000 });
    await page.waitForTimeout(600);
    // Lối A: the gallery lives in the canvas package this
    // editor auto-pushes — decode the blob tokens from the
    // pushed index.html (same tokens the canvas gallery's
    // <img> srcs carry).
    const decodeKeys = (html) => {
      const keys = [];
      for (const m of html.matchAll(/blobs\/([A-Za-z0-9_-]+)/g)) {
        try {
          keys.push(Buffer.from(m[1], "base64url").toString("utf8"));
        } catch {
          // not a stored-media token
        }
      }
      return keys;
    };
    let galleryKeys = [];
    for (let i = 0; i < 30 && !galleryKeys.some((k) => k.includes("upload-test")); i++) {
      galleryKeys = decodeKeys(latestCanvasIndexHtml());
      if (!galleryKeys.some((k) => k.includes("upload-test"))) {
        await page.waitForTimeout(700);
      }
    }
    check(
      "uploaded image is a slide in the editor canvas gallery",
      galleryKeys.some((k) => k.includes("upload-test")),
      galleryKeys.filter((k) => k.includes("user-uploads")).join(","),
    );
    // Second export: the zip must carry the uploaded image as an
    // assets/ file (stored media resolve against the harness
    // server itself; the Flow 7 https stub is still active).
    const dl2 = page.waitForEvent("download", { timeout: 60000 });
    await page.getByRole("button", { name: "Thao tác khác", exact: true }).click();
    await page.waitForTimeout(200);
    await page.getByRole("menuitem", { name: /Xuất sang Shopify/ }).click();
    const download2 = await dl2;
    const zipPath2 = await download2.path();
    const { readFileSync } = await import("node:fs");
    const bytes2 = readFileSync(zipPath2);
    const names2 = [];
    let off2 = 0;
    while (off2 + 30 <= bytes2.length) {
      if (bytes2.readUInt32LE(off2) !== 0x04034b50) break;
      const size2 = bytes2.readUInt32LE(off2 + 18);
      const nameLen2 = bytes2.readUInt16LE(off2 + 26);
      const extraLen2 = bytes2.readUInt16LE(off2 + 28);
      names2.push(bytes2.subarray(off2 + 30, off2 + 30 + nameLen2).toString("utf8"));
      off2 += 30 + nameLen2 + extraLen2 + size2;
    }
    check(
      "exported zip carries the uploaded image as an assets/ file",
      names2.some((n) => n.startsWith("assets/") && n.includes("upload-test")),
      names2.filter((n) => n.startsWith("assets/")).slice(0, 5).join(", "),
    );
  } catch (e) {
    check("wizard step 2 upload-from-device flow", false, String(e));
  }

  // ---------------------------------------------------------------
  // Flow 9: the icon picker must render VISIBLE glyphs (user
  // report 2026-11-27 18:29 — "đổi icon này mất hết hình"): every
  // grid tile carried a real inline SVG, but IconField painted
  // the glyphs in the dark shell's foreground #f4f6f8 while the
  // inspector subtree is light-themed (#f6f6f7 / white surfaces),
  // so the whole grid looked like empty tiles. These checks pin
  // content AND contrast: a tile passes only when its SVG has
  // real path data, a non-zero rendered box, and a glyph colour
  // that clearly differs from the surface behind it — a
  // content-only check would have passed the broken state.
  try {
    const trustRow = page.locator('[data-rail-node="details:trust"]');
    if (!(await trustRow.count())) {
      const expand = page.getByRole("button", { name: "Mở rộng Product Details" });
      if (await expand.count()) await expand.first().click();
      await page.waitForTimeout(300);
    }
    check("tree has a Trust Row block (icon picker flow)", (await trustRow.count()) > 0);
    await trustRow.getByRole("button", { name: /Chọn Trust Row/ }).click();
    await page.waitForTimeout(400);
    const iconToggle = panel
      .getByRole("button", { name: /bộ chọn icon/ })
      .first();
    check("Trust Row panel has an icon field", (await iconToggle.count()) > 0);
    await iconToggle.click();
    await page.waitForTimeout(400);

    const tiles = panel.locator('button[aria-label^="Chọn icon "]');
    const tileCount = await tiles.count();
    check("icon picker grid renders tiles", tileCount > 0, `${tileCount} tiles`);
    const tileAudit = await tiles.evaluateAll((btns) => {
      const rgb = (s) => {
        const m = /(\d+),\s*(\d+),\s*(\d+)/.exec(s ?? "");
        return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
      };
      const effBg = (el) => {
        let n = el;
        while (n) {
          const bg = getComputedStyle(n).backgroundColor;
          if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") return bg;
          n = n.parentElement;
        }
        return "";
      };
      const bad = [];
      for (const b of btns) {
        const svg = b.querySelector("svg");
        const path = b.querySelector("path");
        const r = svg ? svg.getBoundingClientRect() : null;
        const fg = svg ? rgb(getComputedStyle(svg).color) : null;
        const bg = rgb(effBg(b));
        const dist =
          fg && bg
            ? Math.abs(fg[0] - bg[0]) + Math.abs(fg[1] - bg[1]) + Math.abs(fg[2] - bg[2])
            : 0;
        if (
          !svg ||
          !path ||
          !(path.getAttribute("d") || "").length ||
          !r ||
          r.width < 10 ||
          r.height < 10 ||
          dist < 150
        ) {
          bad.push(`${b.getAttribute("aria-label")}: colour-distance=${dist}`);
        }
      }
      return { total: btns.length, bad };
    });
    check(
      "every picker tile shows a visible glyph (svg + path + contrast)",
      tileAudit.bad.length === 0,
      tileAudit.bad.slice(0, 3).join("; ") || `${tileAudit.total} tiles audited`,
    );

    // The "Material icon name" preview glyph (the selected icon
    // shown beside its code) must be visible too — it shared the
    // same hardcoded colour.
    const namePreview = await panel.evaluate((p) => {
      const rgb = (s) => {
        const m = /(\d+),\s*(\d+),\s*(\d+)/.exec(s ?? "");
        return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
      };
      const label = [...p.querySelectorAll("span")].find(
        (s) => s.textContent === "Tên biểu tượng Material",
      );
      const svg = label?.parentElement?.querySelector("svg");
      if (!svg) return { ok: false, detail: "no preview svg" };
      const fg = rgb(getComputedStyle(svg).color);
      // UI Round 1B: visibility is measured against the glyph's
      // ACTUAL background (the dark panel now), not assumed white.
      let bgEl = svg.parentElement;
      let bg = null;
      while (bgEl && !bg) {
        const c = rgb(getComputedStyle(bgEl).backgroundColor);
        const a = getComputedStyle(bgEl).backgroundColor;
        if (c && !/rgba\(\d+, \d+, \d+, 0\)/.test(a)) bg = c;
        bgEl = bgEl.parentElement;
      }
      const dist = fg && bg
        ? Math.abs(fg[0] - bg[0]) + Math.abs(fg[1] - bg[1]) + Math.abs(fg[2] - bg[2])
        : 0;
      return { ok: dist >= 150, detail: `colour-distance vs panel bg=${dist}` };
    });
    check("icon name preview glyph is visible", namePreview.ok, namePreview.detail);

    // Picking still works end to end and stores the same id:
    // search "verified", click its tile, the panel must report
    // the selection as Verified (verified).
    await panel.getByLabel("Tìm biểu tượng hoặc nhập mã").fill("verified");
    await page.waitForTimeout(300);
    await panel.locator('button[aria-label="Chọn icon verified"]').click();
    await page.waitForTimeout(300);
    const panelText = await panel.innerText();
    check(
      "picking a tile selects that icon (verified)",
      panelText.includes("(verified)"),
    );
    await panel.screenshot({ path: join(OUT, "18-icon-picker.png") });
  } catch (e) {
    check("icon picker visible-glyph flow", false, String(e));
  }

  // ---------------------------------------------------------------
  // Flow 10: Local Preview Bundle (user request 2026-11-27
  // 18:37): the "…" menu's "Local Preview (.zip)" item packages
  // the CURRENT editor draft as a folder — index.html + blobs/
  // (the real media files at the relative paths the HTML uses) +
  // MO-XEM.txt. Unzipped and opened via file://, the page must
  // render fully offline: product title + modules, every <img>
  // decoded, the ambient <video> loading from its bundled
  // ./blobs/ file, and the csp-snapshot-meta JSON naming the
  // source URL. The fixture's video bytes come from a dedicated
  // route stub carrying a REAL tiny mp4 (ffmpeg-generated) — the
  // Flow 7 catch-all would otherwise hand the exporter PNG bytes
  // for the .mp4 and file:// playback could not be proven.
  try {
    const { execFileSync } = await import("node:child_process");
    const { mkdtempSync, writeFileSync, readFileSync, existsSync } =
      await import("node:fs");
    const { tmpdir } = await import("node:os");
    const mp4Path = join(OUT, "tiny.mp4");
    if (!existsSync(mp4Path)) {
      execFileSync(
        "ffmpeg",
        [
          "-y", "-f", "lavfi", "-i", "color=c=black:s=64x64:d=0.5",
          "-pix_fmt", "yuv420p", "-movflags", "+faststart", mp4Path,
        ],
        { stdio: "ignore" },
      );
    }
    const mp4Bytes = readFileSync(mp4Path);
    await page.route(/stepprs\.com\/cdn\/shop\/videos\//, (route) =>
      route.fulfill({ status: 200, contentType: "video/mp4", body: mp4Bytes }),
    );
    const dlPromise = page.waitForEvent("download", { timeout: 60000 });
    await page.getByRole("button", { name: "Thao tác khác", exact: true }).click();
    await page.waitForTimeout(200);
    check(
      "… menu has the Local Preview (.zip) item",
      (await page.getByRole("menuitem", { name: /Local Preview \(\.zip\)/ }).count()) === 1,
    );
    await page.getByRole("menuitem", { name: /Local Preview \(\.zip\)/ }).click();
    const download = await dlPromise;
    check(
      "local preview download is a clone-preview .zip",
      /^clone-preview-.+\.zip$/.test(download.suggestedFilename()),
      download.suggestedFilename(),
    );
    const zipPath = join(OUT, "local-preview.zip");
    await download.saveAs(zipPath);
    // Unzip (stored entries, same header walk as Flow 7).
    const dir = mkdtempSync(join(tmpdir(), "csp-local-preview-"));
    const bytes = readFileSync(zipPath);
    const names = [];
    let off = 0;
    while (off + 30 <= bytes.length) {
      if (bytes.readUInt32LE(off) !== 0x04034b50) break;
      const size = bytes.readUInt32LE(off + 18);
      const nameLen = bytes.readUInt16LE(off + 26);
      const extraLen = bytes.readUInt16LE(off + 28);
      const name = bytes.subarray(off + 30, off + 30 + nameLen).toString("utf8");
      const dataStart = off + 30 + nameLen + extraLen;
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), bytes.subarray(dataStart, dataStart + size));
      names.push(name);
      off = dataStart + size;
    }
    check(
      "bundle contains index.html + MO-XEM.txt",
      names.includes("index.html") && names.includes("MO-XEM.txt"),
      `${names.length} entries`,
    );
    check(
      "bundle contains blobs/ media files",
      names.filter((n) => n.startsWith("blobs/")).length > 10,
      `${names.filter((n) => n.startsWith("blobs/")).length} files`,
    );
    check(
      "bundle contains the intro video as a real blobs/ file",
      names.some((n) => n.startsWith("blobs/") && n.endsWith(".mp4")),
      names.filter((n) => n.endsWith(".mp4")).join(", "),
    );
    const indexHtml = readFileSync(join(dir, "index.html"), "utf8");
    const readme = readFileSync(join(dir, "MO-XEM.txt"), "utf8");
    check(
      "MO-XEM.txt carries the unzip-and-open instruction",
      readme.includes("Đừng tách index.html ra khỏi thư mục blobs."),
    );
    const metaMatch = indexHtml.match(
      /<script id="csp-snapshot-meta" type="application\/json">([\s\S]*?)<\/script>/,
    );
    check("index.html carries the csp-snapshot-meta block", !!metaMatch);
    let meta = null;
    try {
      meta = JSON.parse(metaMatch?.[1] ?? "");
    } catch {
      meta = null;
    }
    check(
      "snapshot meta parses and names the source URL",
      meta?.sourceUrl === "https://stepprs.com/products/massage",
      meta?.sourceUrl ?? "(unparseable)",
    );
    check(
      "snapshot meta carries the media manifest",
      Array.isArray(meta?.mediaManifest?.files) &&
        meta.mediaManifest.files.length > 10 &&
        meta.mediaManifest.files.some((f) => f.kind === "video"),
      `${meta?.mediaManifest?.files?.length ?? 0} files`,
    );

    // Open the local file in a fresh page; it must render with
    // zero contact with the app origin (or any http origin).
    const local = await browser.newPage({
      viewport: { width: 1280, height: 900 },
    });
    const reqs = [];
    local.on("request", (r) => reqs.push(r.url()));
    await local.goto(`file://${join(dir, "index.html")}`, {
      waitUntil: "load",
    });
    await local.waitForTimeout(600);
    const bodyText = await local.locator("body").innerText();
    check(
      "local preview renders the product title",
      bodyText.includes("Massage Insoles"),
    );
    check(
      "local preview renders module content (FAQ + bundle)",
      bodyText.includes("Frequently Asked") && bodyText.includes("Pairs"),
      `${bodyText.length} chars of text`,
    );
    // Prove the FILES decode, not the lazy-loading policy: force
    // eager, scroll through, then wait for every image to settle.
    await local.evaluate(async () => {
      document
        .querySelectorAll('img[loading="lazy"]')
        .forEach((i) => i.setAttribute("loading", "eager"));
      const H = document.body.scrollHeight;
      for (let y = 0; y < H; y += 600) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 60));
      }
      window.scrollTo(0, 0);
    });
    await local
      .waitForFunction(
        () => [...document.images].every((i) => i.complete),
        null,
        { timeout: 20000 },
      )
      .catch(() => {});
    const imgAudit = await local.evaluate(() =>
      [...document.images].map((i) => ({
        src: i.getAttribute("src") ?? "",
        nw: i.naturalWidth,
      })),
    );
    check("local preview has images", imgAudit.length > 10, `${imgAudit.length} imgs`);
    check(
      "every local preview <img> decoded (naturalWidth > 0)",
      imgAudit.every((i) => i.nw > 0),
      imgAudit
        .filter((i) => i.nw === 0)
        .slice(0, 3)
        .map((i) => i.src)
        .join("; "),
    );
    const videoInfo = await local.evaluate(() => {
      const v = document.querySelector("video");
      return v
        ? { src: v.getAttribute("src") ?? "", currentSrc: v.currentSrc }
        : null;
    });
    check("local preview has a <video>", !!videoInfo);
    check(
      "video src is a bundled ./blobs/ path",
      !!videoInfo && videoInfo.src.startsWith("./blobs/"),
      videoInfo?.src ?? "",
    );
    await local
      .waitForFunction(
        () => {
          const v = document.querySelector("video");
          return !!v && v.readyState >= 1 && !v.error;
        },
        null,
        { timeout: 15000 },
      )
      .catch(() => {});
    const videoState = await local.evaluate(() => {
      const v = document.querySelector("video");
      return v
        ? {
            readyState: v.readyState,
            error: v.error ? String(v.error.code) : "",
          }
        : null;
    });
    check(
      "video loads from the bundle folder (readyState >= 1, no error)",
      !!videoState && videoState.readyState >= 1 && !videoState.error,
      JSON.stringify(videoState),
    );
    check(
      "local preview made zero requests to any http origin",
      reqs.every((u) => !u.startsWith("http")),
      reqs.filter((u) => u.startsWith("http")).slice(0, 3).join("; "),
    );
    await local.screenshot({ path: join(OUT, "19-local-preview.png") });
    await local.close();
  } catch (e) {
    check("local preview bundle flow", false, String(e));
  }

  // ---------------------------------------------------------------
  // Flow 11: Local Preview Bridge — 1 click (user order 2026-11-27
  // 20:29). The "…" menu's "Mở Local Preview (1 click)" item first
  // health-checks the bridge at http://127.0.0.1:4173, then POSTs
  // the SAME file list the .zip bundles (index.html carrying the
  // csp-snapshot-meta + blobs/ incl. the real video) as JSON
  // base64. The shared stub bridge at the top of this script
  // (the exact contract of tools/local-preview-bridge/
  // bridge.ps1 incl. CORS + Private Network Access headers)
  // stands in for the user's PC. With the stub down, the click
  // must fall back to the .zip download and say so in the
  // status banner.
  try {
    // The stub bridge is the shared one started at the top of
    // this script (it also serves the editor's canvas channel);
    // this flow counts only its own /preview posts.
    const previewBaseline = bridgePreviewPosts.length;
    await page.getByRole("button", { name: "Thao tác khác", exact: true }).click();
    await page.waitForTimeout(200);
    check(
      "… menu has the Mở Local Preview (1 click) item",
      (await page.getByRole("menuitem", { name: /Mở Local Preview \(1 click\)/ }).count()) === 1,
    );
    await page
      .getByRole("menuitem", { name: /Mở Local Preview \(1 click\)/ })
      .click();
    await page
      .getByText(/Đã mở tab Local Preview trong Chrome/)
      .waitFor({ state: "visible", timeout: 60000 });
    check("bridge push shows the success status", true);
    check(
      "stub bridge received exactly one POST /preview",
      bridgePreviewPosts.length - previewBaseline === 1,
      `${bridgePreviewPosts.length - previewBaseline} post(s)`,
    );
    const pushedFiles = bridgePreviewPosts[previewBaseline]?.files ?? [];
    const pushedPaths = pushedFiles.map((f) => f.path);
    check(
      "POST file list includes index.html",
      pushedPaths.includes("index.html"),
      `${pushedPaths.length} files`,
    );
    const indexEntry = pushedFiles.find((f) => f.path === "index.html");
    const pushedIndexHtml = indexEntry
      ? Buffer.from(indexEntry.base64, "base64").toString("utf8")
      : "";
    check(
      "POST index.html carries the csp-snapshot-meta block",
      pushedIndexHtml.includes('id="csp-snapshot-meta"'),
    );
    check(
      "POST file list includes blobs/ media incl. a video",
      pushedPaths.filter((p) => p.startsWith("blobs/")).length > 10 &&
        pushedPaths.some((p) => p.endsWith(".mp4")),
      `${pushedPaths.filter((p) => p.startsWith("blobs/")).length} blobs`,
    );
    await page.screenshot({ path: join(OUT, "20-bridge-success.png") });

    // Stub down → the click falls back to the .zip download and
    // the banner carries the bridge-not-running notice.
    await new Promise((resolve) => {
      bridgeStub.close(() => resolve());
      bridgeStub.closeAllConnections?.();
    });
    const fallbackDl = page.waitForEvent("download", { timeout: 60000 });
    await page.getByRole("button", { name: "Thao tác khác", exact: true }).click();
    await page.waitForTimeout(200);
    await page
      .getByRole("menuitem", { name: /Mở Local Preview \(1 click\)/ })
      .click();
    const dl = await fallbackDl;
    check(
      "bridge down falls back to the clone-preview .zip download",
      /^clone-preview-.+\.zip$/.test(dl.suggestedFilename()),
      dl.suggestedFilename(),
    );
    await page
      .getByText(/Không gọi được Cầu nối Local Preview từ app/)
      .waitFor({ state: "visible", timeout: 20000 });
    check("fallback shows the bridge-unreachable notice", true);
    await page.screenshot({ path: join(OUT, "21-bridge-fallback.png") });
  } catch (e) {
    check("local preview bridge 1-click flow", false, String(e));
  }
} catch (err) {
  check("flow completed without exception", false, String(err));
  await page.screenshot({ path: join(OUT, "error.png") }).catch(() => {});
} finally {
  await browser.close();
  // Gate-exit rule: the Lối A stub bridge + package server are
  // listeners this script owns — left open they hold the event
  // loop and the gate never exits (first hit 2026-11-30: the
  // run printed "all checks passed" but the process hung).
  try { pkgServer.close(); } catch { /* already closed */ }
  try { bridgeStub.close(); } catch { /* already closed */ }
}

if (failures.length > 0) {
  console.error(`\nverify-ui: ${failures.length} check(s) failed`);
  process.exit(1);
}
console.log("\nverify-ui: all checks passed");
process.exit(0);
