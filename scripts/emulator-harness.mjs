// Build 61 WS1 (Gemini Q1 ruling, 2026-12-07): the viewport
// emulator. The clone package renders inside a same-origin
// <iframe src="..."> served by a real HTTP route — NEVER
// srcdoc/blob (base-URL + CSP history), NEVER a sized wrapper
// div (media queries / 100vw / fixed positioning would still
// bind to the outer window), NEVER window resizing (breaks
// Zero-Focus-Theft and cannot reach 380px on Windows Chrome).
//
// One controller, setEmulatorViewport(w, h): sizes the iframe,
// compensates the frame's own scrollbar delta, waits for load
// + document.fonts.ready + 2 rAF, and asserts the frame's
// innerWidth/innerHeight match the target within 1px — the
// assertion always reads contentWindow.innerWidth, never the
// physical window and never clientWidth. All geometry is
// measured inside iframe.contentDocument.
// Pass 1 = the capture's capturedViewport; Pass 2 = mobile
// 380x768 in the SAME iframe. The host page carries the
// [Captured] / [Mobile 380x768] toggle for eye passes.

export function emulatorHostHtml(draftId, captured) {
  const cw = captured?.w ?? 1440;
  const ch = captured?.h ?? 975;
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>verify frame · ${draftId}</title>
<style>body{margin:0;font:13px system-ui;background:#202124;color:#e8eaed}
#bar{display:flex;gap:8px;align-items:center;padding:8px 10px}
#bar button{background:#303134;color:#e8eaed;border:1px solid #5f6368;border-radius:6px;padding:4px 10px;cursor:pointer}
#bar button.on{background:#8ab4f8;color:#202124}
#emu{border:0;background:#fff;display:block}
</style></head>
<body>
<div id="bar">
  <button id="btnCaptured" class="on">Captured ${cw}×${ch}</button>
  <button id="btnMobile">Mobile 380×768</button>
  <span id="readout"></span>
</div>
<iframe id="emu" src="/pkg/${encodeURIComponent(draftId)}/index.html"></iframe>
<script>
var CAP = { w: ${cw}, h: ${ch} };
var MOB = { w: 380, h: 768 };
var frame = document.getElementById("emu");
function applySize(t) {
  frame.style.width = t.w + "px";
  frame.style.height = t.h + "px";
  // compensate the frame's own scrollbar so innerWidth lands
  // on the target (asserted by the controller, shown here).
  setTimeout(function () {
    try {
      var iw = frame.contentWindow.innerWidth;
      var ih = frame.contentWindow.innerHeight;
      if (Math.abs(iw - t.w) > 0) frame.style.width = (t.w + (t.w - iw)) + "px";
      if (Math.abs(ih - t.h) > 0) frame.style.height = (t.h + (t.h - ih)) + "px";
      document.getElementById("readout").textContent =
        "inner " + frame.contentWindow.innerWidth + "×" + frame.contentWindow.innerHeight +
        " (target " + t.w + "×" + t.h + ")";
    } catch (e) { /* frame not ready yet */ }
  }, 60);
}
document.getElementById("btnCaptured").addEventListener("click", function () {
  this.classList.add("on"); document.getElementById("btnMobile").classList.remove("on");
  applySize(CAP);
});
document.getElementById("btnMobile").addEventListener("click", function () {
  this.classList.add("on"); document.getElementById("btnCaptured").classList.remove("on");
  applySize(MOB);
});
applySize(CAP);
</script>
</body></html>`;
}

const TYPE_OF = (p) =>
  p.endsWith(".html")
    ? "text/html"
    : p.endsWith(".webp")
      ? "image/webp"
      : p.endsWith(".jpg") || p.endsWith(".jpeg")
        ? "image/jpeg"
        : p.endsWith(".png")
          ? "image/png"
          : p.endsWith(".gif")
            ? "image/gif"
            : p.endsWith(".mp4")
              ? "video/mp4"
              : p.endsWith(".css")
                ? "text/css"
                : p.endsWith(".js")
                  ? "text/javascript"
                  : "application/octet-stream";

/** Serve emulator host pages + package files on one origin.
 *  packages: Map<draftId, { files: Map<path, Uint8Array>, captured: {w,h} }> */
export function serveEmulator({ port, packages }) {
  const server = Bun.serve({
    port,
    fetch(req) {
      const u = new URL(req.url);
      const parts = decodeURIComponent(u.pathname).split("/").filter(Boolean);
      if (parts[0] === "__verify-frame" && parts[1]) {
        const pkg = packages.get(parts[1]);
        if (!pkg) return new Response("unknown draft", { status: 404 });
        return new Response(emulatorHostHtml(parts[1], pkg.captured), {
          headers: { "Content-Type": "text/html", "Cache-Control": "no-store" },
        });
      }
      if (parts[0] === "pkg" && parts[1]) {
        const pkg = packages.get(parts[1]);
        if (!pkg) return new Response("unknown draft", { status: 404 });
        const rel = parts.slice(2).join("/") || "index.html";
        const data = pkg.files.get(rel);
        if (!data) return new Response("nf", { status: 404 });
        return new Response(data, {
          headers: { "Content-Type": TYPE_OF(rel), "Cache-Control": "no-store" },
        });
      }
      return new Response("nf", { status: 404 });
    },
  });
  return {
    base: `http://127.0.0.1:${port}`,
    register(id, files, captured) {
      packages.set(id, { files, captured });
    },
    stop() {
      server.stop(true);
    },
  };
}

/** Open the emulator host page for one package and return the
 *  viewport controller. The host window is deliberately LARGE
 *  (the frame carries the viewport, not the window). */
export async function openEmulator(browser, base, draftId) {
  const page = await browser.newPage({
    viewport: { width: 2300, height: 1400 },
  });
  await page.goto(`${base}/__verify-frame/${encodeURIComponent(draftId)}`, {
    waitUntil: "load",
    timeout: 120000,
  });
  const handle = await page.waitForSelector("iframe#emu", { timeout: 30000 });
  const frame = await handle.contentFrame();
  if (!frame) throw new Error("emulator iframe did not attach");

  async function frameReady() {
    await frame.evaluate(() =>
      Promise.all([
        document.fonts ? document.fonts.ready : Promise.resolve(),
        new Promise((res) =>
          requestAnimationFrame(() => requestAnimationFrame(() => res(1))),
        ),
      ]),
    );
  }

  /** Size the iframe so contentWindow.innerWidth/innerHeight
   *  equal (w, h) within 1px; returns the measured inner size. */
  async function setEmulatorViewport(w, h) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const cur = await frame.evaluate(() => ({
        iw: window.innerWidth,
        ih: window.innerHeight,
      }));
      if (Math.abs(cur.iw - w) <= 1 && Math.abs(cur.ih - h) <= 1) {
        await frameReady();
        return cur;
      }
      // Adjust the frame's OUTER box by the inner delta
      // (scrollbar compensation): style_new = style_now +
      // (target - inner_now). Reading the current outer size
      // from the host keeps shrink and grow both correct.
      const outer = await page.evaluate(() => {
        const r = document.getElementById("emu").getBoundingClientRect();
        return { sw: r.width, sh: r.height };
      });
      await page.evaluate(
        ([nw, nh]) => {
          const f = document.getElementById("emu");
          f.style.width = `${nw}px`;
          f.style.height = `${nh}px`;
        },
        [outer.sw + (w - cur.iw), outer.sh + (h - cur.ih)],
      );
      await page.waitForTimeout(120);
    }
    const cur = await frame.evaluate(() => ({
      iw: window.innerWidth,
      ih: window.innerHeight,
    }));
    if (Math.abs(cur.iw - w) > 1 || Math.abs(cur.ih - h) > 1) {
      throw new Error(
        `emulator viewport mismatch: inner ${cur.iw}x${cur.ih}, target ${w}x${h}`,
      );
    }
    await frameReady();
    return cur;
  }

  return {
    page,
    frame,
    setEmulatorViewport,
    /** Run a measurement inside iframe.contentDocument. */
    async measure(fn, arg) {
      return frame.evaluate(fn, arg);
    },
    async addScriptTag(content) {
      await frame.evaluate((src) => {
        const s = document.createElement("script");
        s.textContent = src;
        document.head.appendChild(s);
      }, content);
    },
    async close() {
      await page.close().catch(() => {});
    },
  };
}
