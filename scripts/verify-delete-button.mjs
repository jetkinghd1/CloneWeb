// Build 54 (B3): the draft-card × (delete) button, tested
// against the BUILT client — not the source. The 2026-12-04
// live report said the click never reached deleteAnalysis
// in the published bundle while the source read correct;
// this gate exists so the built artifact itself proves the
// wiring: stub actions endpoint, two draft cards, click the
// first card's ×, require the deleteAnalysis call AND the
// card's removal after the list refetch. Exit 1 on failure.
import { readFileSync } from "node:fs";
import { extname, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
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
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};
let items = [
  { id: 48, url: "https://stepprs.com/products/massage", pageTitle: "Draft A", source: "shopify-json", partial: false, createdAt: "2026-11-20T08:00:00.000Z", gateScore: 96 },
  { id: 49, url: "https://example.com/p", pageTitle: "Draft B", source: "html", partial: false, createdAt: "2026-11-21T08:00:00.000Z", gateScore: 90 },
];
const calls = [];
const server = Bun.serve({
  port: 4319,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname.endsWith("/actions") && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const action = String(body.action ?? "");
      const args = body.args ?? {};
      calls.push({ action, args });
      if (action === "listAnalyses") return Response.json({ data: { analyses: items } });
      if (action === "deleteAnalysis") {
        items = items.filter((i) => i.id !== args.id);
        return Response.json({ data: { ok: true } });
      }
      if (action === "getAnalysis")
        return Response.json({ data: { id: 48, url: items[0]?.url ?? "", pageTitle: "Draft A", source: "shopify-json", draft } });
      if (action === "listSnapshots") return Response.json({ data: { snapshots: [] } });
      return Response.json({ data: { ok: true } });
    }
    if (url.pathname.includes("/blobs/")) {
      return new Response(
        Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"),
        { headers: { "content-type": "image/png" } },
      );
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

const failures = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(name);
};

const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto("http://127.0.0.1:4319/", { waitUntil: "load", timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(4000);
  const label = await page.evaluate(() => {
    const b = [...document.querySelectorAll("button")].find((x) =>
      (x.getAttribute("aria-label") ?? "").startsWith("Xoá bản phân tích"),
    );
    if (b) b.scrollIntoView({ block: "center" });
    return b?.getAttribute("aria-label") ?? null;
  });
  check("built client renders a draft-card delete button", !!label, label ?? "none found");
  if (label) {
    const atPoint = await page.evaluate(() => {
      const b = [...document.querySelectorAll("button")].find((x) =>
        (x.getAttribute("aria-label") ?? "").startsWith("Xoá bản phân tích"),
      );
      if (!b) return "gone";
      const r = b.getBoundingClientRect();
      const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return at === b ? "SELF" : at ? `${at.tagName}.${at.className.toString().slice(0, 60)}` : "none";
    });
    check("the delete button is the element at its own click point (no overlay)", atPoint === "SELF", atPoint);
    const before = calls.length;
    await page.click(`button[aria-label="${label}"]`, { timeout: 5000 });
    await page.waitForTimeout(2500);
    const del = calls.slice(before).find((c) => c.action === "deleteAnalysis");
    check("the click reaches deleteAnalysis with the card's id", !!del && del.args?.id === 48, JSON.stringify(del ?? null));
    const remaining = await page.evaluate(
      () => [...document.querySelectorAll("button")].filter((b) => (b.getAttribute("aria-label") ?? "").startsWith("Xoá bản phân tích")).length,
    );
    check("the deleted card leaves the list after refetch", remaining === 1, `remaining=${remaining}`);
  }
} finally {
  await browser.close();
  server.stop();
}
console.log(failures.length === 0 ? "DELETE-BUTTON GATE: PASS" : `DELETE-BUTTON GATE: ${failures.length} FAIL`);
process.exit(failures.length === 0 ? 0 : 1);
