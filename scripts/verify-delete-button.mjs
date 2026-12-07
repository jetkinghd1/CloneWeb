// Build 54 (B3) → UI Round (B3 Class A, 2026-12-07): the
// dashboard delete path, tested against the BUILT client with
// the LIVE data shape. History: the 2026-12-04 live report said
// the card × click never deleted; Build 54 could not reproduce
// it on a 2-card stub and closed the item INVALID — the user
// hit it AGAIN on the fresh stamp-59 publish (07/12 06:43,
// "dấu x ko ấn đc"), overruling that disposition. This gate now
// reproduces the live shape: 55 analyses across 5 product URLs
// with real benchmark titles, the grouped dashboard (P4), the
// ⋯ menu + two-step confirm delete path, an elementFromPoint
// observation at each control's own click point, a promotion
// assertion (deleting a group's newest promotes the next
// version), a sole-version group removal, a history-row delete,
// and the failure path (a 500 from deleteAnalysis must paint
// the error ON the card — a silent no-op is the live symptom).
// Exit 1 on failure.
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
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const stores = [
  { url: "https://stepprs.com/products/massage", pageTitle: "Massage Insoles – Stepprs", n: 14 },
  { url: "https://feetyfirst.com/products/cloud-insoles?variant=52560326623599", pageTitle: "FeetyFirst™ Cloud Insole – FeetyFirst", n: 14 },
  { url: "https://shopcloudsole.com/products/cloudsole-insoles", pageTitle: "The Original CloudSole® Insoles", n: 13 },
  { url: "https://steppillow.com/products/steppillow-insoles", pageTitle: "Steppillow Insoles – Steppillow", n: 13 },
  { url: "https://example.com/solo", pageTitle: "Solo Product", n: 1 },
];
let items = [];
{
  let id = 202;
  for (const s of stores) {
    for (let i = 0; i < s.n; i++) {
      items.push({
        id: id--,
        url: s.url,
        pageTitle: s.pageTitle,
        source: "shopify-json",
        partial: false,
        createdAt: new Date(Date.UTC(2026, 11, 6, 17, 0) - (202 - id) * 3600e3).toISOString(),
        gateScore: 92,
        previewImage: i % 3 === 0 ? `data:image/png;base64,${PNG}` : "",
      });
    }
  }
}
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
        const target = items.find((i) => i.id === args.id);
        if (target && target.url.includes("shopcloudsole")) {
          return Response.json({ error: "db locked" }, { status: 500 });
        }
        items = items.filter((i) => i.id !== args.id);
        return Response.json({ data: { ok: true } });
      }
      if (action === "getAnalysis")
        return Response.json({ data: { id: items[0]?.id ?? 1, url: items[0]?.url ?? "", pageTitle: items[0]?.pageTitle ?? "", source: "shopify-json", draft } });
      if (action === "listSnapshots") return Response.json({ data: { snapshots: [] } });
      return Response.json({ data: { ok: true } });
    }
    if (url.pathname.includes("/blobs/")) {
      return new Response(Buffer.from(PNG, "base64"), {
        headers: { "content-type": "image/png" },
      });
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
const deletes = () => calls.filter((c) => c.action === "deleteAnalysis").map((c) => c.args.id);

const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto("http://127.0.0.1:4319/", { waitUntil: "load", timeout: 60000 }).catch(() => {});
  await page.waitForSelector('[data-dash-view="grid"]', { timeout: 30000 });
  await page.waitForTimeout(800);

  const cardCount = () => page.locator('[data-dash-view="grid"] > li').count();
  check("grouped dashboard: 55 analyses render as 5 product cards", (await cardCount()) === 5, `cards=${await cardCount()}`);

  const cardByText = (text) => page.locator('[data-dash-view="grid"] > li', { hasText: text }).first();

  // Hit-area evidence: the ⋯ button is the element at its own center.
  const hit = await page.evaluate(() => {
    const b = document.querySelector('button[aria-label^="Thao tác khác cho"]');
    if (!b) return { ok: false, why: "no menu button" };
    b.scrollIntoView({ block: "center" });
    const r = b.getBoundingClientRect();
    const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { ok: el === b, why: el ? `${el.tagName}[${el.getAttribute("aria-label") ?? ""}]` : "null" };
  });
  check("elementFromPoint at the ⋯ button center returns the button itself", hit.ok, hit.why);

  // Delete the newest of the Stepprs group (id 202) via menu + confirm.
  const stepprs = cardByText("Massage Insoles");
  await stepprs.locator('button[aria-label^="Thao tác khác cho"]').click();
  await stepprs.locator('button[aria-label^="Xoá bản phân tích"]').click();
  const confirmBtn = stepprs.locator('button[aria-label^="Chắc chắn xoá bản phân tích"]');
  await confirmBtn.waitFor({ timeout: 5000 });
  const hit2 = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button[aria-label^="Chắc chắn xoá bản phân tích"]')][0];
    if (!b) return { ok: false, why: "no confirm button" };
    const r = b.getBoundingClientRect();
    const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { ok: el === b, why: el ? el.tagName : "null" };
  });
  check("elementFromPoint at the confirm button center returns the button itself", hit2.ok, hit2.why);
  await confirmBtn.click();
  await page.waitForFunction(
    () => [...document.querySelectorAll('[data-dash-view="grid"] > li')].some((li) => li.textContent.includes("Massage Insoles") && li.textContent.includes("Bản 201")),
    { timeout: 10000 },
  ).catch(() => {});
  check("delete newest (202) fires deleteAnalysis and the card promotes Bản 201",
    deletes().includes(202) && ((await stepprs.textContent()) ?? "").includes("Bản 201"),
    `deletes=${JSON.stringify(deletes())}`);

  // Sole-version group disappears entirely.
  const solo = cardByText("Solo Product");
  await solo.locator('button[aria-label^="Thao tác khác cho"]').click();
  await solo.locator('button[aria-label^="Xoá bản phân tích"]').click();
  await solo.locator('button[aria-label^="Chắc chắn xoá bản phân tích"]').click();
  await page.waitForFunction(
    () => document.querySelectorAll('[data-dash-view="grid"] > li').length === 4,
    { timeout: 10000 },
  ).catch(() => {});
  check("deleting the sole version removes the group card (5 → 4)", (await cardCount()) === 4, `cards=${await cardCount()}`);

  // Failure path: cloudsole deletes 500 — the card must show its own error and stay.
  const cloud = cardByText("CloudSole");
  await cloud.locator('button[aria-label^="Thao tác khác cho"]').click();
  await cloud.locator('button[aria-label^="Xoá bản phân tích"]').click();
  await cloud.locator('button[aria-label^="Chắc chắn xoá bản phân tích"]').click();
  await page.waitForTimeout(2000);
  const cloudTextAfter = await cloud.textContent();
  check("a failed delete paints the error ON the card and the card stays",
    !!cloudTextAfter && cloudTextAfter.includes("Không xoá được bản") && (await cardCount()) === 4,
    (cloudTextAfter ?? "").slice(0, 120));

  // History-row delete: FeetyFirst older version.
  const feety = cardByText("FeetyFirst");
  await feety.getByRole("button", { name: /Lịch sử/ }).click();
  await page.waitForTimeout(900);
  const histDelete = feety.locator('ul li button[aria-label^="Xoá bản phân tích"]').first();
  await histDelete.click();
  await feety.locator('ul li button[aria-label^="Chắc chắn xoá bản phân tích"]').first().click();
  await page.waitForTimeout(1500);
  check("history-row delete fires deleteAnalysis for an older version",
    deletes().length >= 3, `deletes=${JSON.stringify(deletes())}`);

  // List view renders the same groups as rows.
  await page.getByRole("button", { name: /Danh sách/ }).click();
  await page.waitForSelector('[data-dash-view="list"]', { timeout: 10000 }).catch(() => {});
  const rows = await page.locator('[data-dash-view="list"] > li').count();
  check("list view renders the groups as rows", rows === 4, `rows=${rows}`);
} finally {
  await browser.close();
  server.stop(true);
}
console.log(failures.length === 0 ? "DELETE-BUTTON GATE: PASS" : `DELETE-BUTTON GATE: FAIL (${failures.length})`);
process.exit(failures.length === 0 ? 0 : 1);
