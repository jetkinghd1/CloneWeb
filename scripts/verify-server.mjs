// Verify-loop server (Workstream C): serves the built client from
// client/dist and stubs the ./actions endpoint with the saved
// Stepprs analysis (tests/fixtures/stepprs-draft.json) so the
// Playwright UI tests can open the visual editor on the real saved
// project — the same draft the unit suite pins. Local test harness
// only; the production artifact is served by the runtime daemon.

import { readFileSync } from "node:fs";
import { extname, join } from "node:path";

const root = join(import.meta.dir, "..");
const dist = join(root, "client", "dist");
const draft = JSON.parse(
  readFileSync(join(root, "tests", "fixtures", "stepprs-draft.json"), "utf8"),
);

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

const summary = {
  id: 48,
  url: "https://stepprs.com/products/massage",
  pageTitle: draft.productName || "Massage Insoles",
  source: "shopify-json",
  partial: false,
  // Deliberately OLD: a FRESH newest analysis now completes its
  // landing on seed by opening wizard step 2 (interrupted-landing
  // fix, 2026-11-30 — gated by scripts/verify-wizard-landing.mjs).
  // This harness models a clone saved long ago, which must seed
  // silently or every UI flow would start behind the wizard modal.
  createdAt: "2026-11-20T08:00:00.000Z",
  // Card fields (Blocky UI round): mirror the production
  // listAnalyses shape. The preview is a ./blobs/ token (what
  // production serves for mirrored media; the harness answers
  // it with a 1×1 PNG) and the score is the Stepprs gate this
  // fixture is locked to — the fixture draft itself predates
  // the analysisDiff field.
  previewImage: `./blobs/${Buffer.from("analysis-media/verifyharness/preview.webp").toString("base64url")}`,
  gateScore: 96,
};

function actionData(action, args) {
  switch (action) {
    case "listAnalyses":
      return { analyses: [summary] };
    case "getAnalysis":
      return {
        id: 48,
        url: summary.url,
        pageTitle: summary.pageTitle,
        source: "shopify-json",
        draft,
      };
    case "analyzeUrl":
      // Same saved draft: lets the UI checks drive the wizard
      // (step 2 product check) without a live fetch.
      return {
        id: 48,
        url: String(args?.url || summary.url),
        pageTitle: summary.pageTitle,
        source: "shopify-json",
        draft,
      };
    case "uploadGalleryImage": {
      // Stand-in for blob storage: keep the uploaded file's stem so
      // the zip-export check can find it as an asset name; the
      // /blobs/ route below serves the bytes.
      const stem =
        String(args?.fileName || "anh-tai-len")
          .replace(/\.[a-z0-9]+$/i, "")
          .replace(/[^a-z0-9-_]+/gi, "-")
          .slice(0, 40) || "anh-tai-len";
      const key = `user-uploads/verifyharness/${stem}.png`;
      return { url: `./blobs/${Buffer.from(key).toString("base64url")}` };
    }
    case "listSnapshots":
      return { snapshots: [] };
    default:
      return { ok: true };
  }
}

const port = Number(process.env.VERIFY_PORT || 4317);
Bun.serve({
  port,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname.endsWith("/actions") && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      return Response.json({ data: actionData(String(body.action ?? ""), body.args ?? {}) });
    }
    // Mirrored media lives behind runtime blob URLs in production;
    // in this harness a 1×1 PNG stands in so canvas images decode.
    if (url.pathname.includes("/blobs/")) {
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      );
      return new Response(png, { headers: { "content-type": "image/png" } });
    }
    let path = url.pathname;
    if (path === "/" || path === "") path = "/index.html";
    const file = Bun.file(join(dist, path));
    if (await file.exists()) {
      return new Response(file, {
        headers: { "content-type": MIME[extname(path)] ?? "application/octet-stream" },
      });
    }
    // SPA fallback (the app is a single page).
    return new Response(Bun.file(join(dist, "index.html")), {
      headers: { "content-type": "text/html" },
    });
  },
});
console.log(`verify server on http://127.0.0.1:${port}`);
