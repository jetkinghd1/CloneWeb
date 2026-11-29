// Layout matrix gate (2026-11-29) — render-surface × width.
//
// The defect class this gate exists for: bản 87's standalone
// page (Local Preview / verification package) rendered sliced
// media — the media-policy enrichment stamped width/height
// attributes on imgs whose CSS sizes them by aspect-ratio; the
// height attribute survived as the used height, defeated the
// ratio, and object-fit:cover showed only a centre slice (eBook
// cover 165×1000 instead of 165×264, Kids card, use-case
// cards). The editor canvas (no attributes) rendered correctly,
// and every existing gate verified models or single surfaces —
// none rendered the standalone page and measured its boxes.
// This gate builds the REAL Local Preview package from the
// locked draft-87 fixture (the draft that exhibited the
// defect), serves it, and at 1482 / 880 / 390 px asserts:
//   (a) no sliced media — an img with a CSS aspect-ratio must
//       display at that ratio; an img without one (and without
//       object-fit:cover) must display at its natural ratio;
//   (b) no horizontal overflow;
//   (c) no intrinsically clipped leaf text;
//   (d) no duplicated media dumped in the page tail.
// Any failure exits 1.

import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { chromium } from "playwright";
import {
  applyDraft,
  blankForm,
  modulesFromDetected,
} from "../client/src/clone-shared.ts";
import { buildLocalPreviewFiles } from "../client/src/shopify-export.ts";

const root = join(import.meta.dir, "..");
const draft = JSON.parse(
  readFileSync(join(root, "tests", "fixtures", "stepprs-draft-87.json"), "utf8"),
);
const SOURCE_URL = "https://stepprs.com/products/massage";
const PORT = 4411;
const BASE = `http://127.0.0.1:${PORT}`;

function blobBytes(token) {
  let key;
  try {
    key = Buffer.from(token, "base64url").toString("utf8");
  } catch {
    return null;
  }
  const oid = createHash("sha256").update(key).digest("hex");
  const f = join(root, "blobs", "objects", oid.slice(0, 2), oid);
  return existsSync(f) ? readFileSync(f) : null;
}

async function mediaFetcher(url) {
  if (url.startsWith("./blobs/")) {
    const b = blobBytes(url.slice("./blobs/".length));
    if (b) return new Uint8Array(b);
    throw new Error("blob not in local storage");
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

const failures = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(name);
}

const form = applyDraft(blankForm(), draft, SOURCE_URL);
const modules = modulesFromDetected(draft.detectedSections);
const built = await buildLocalPreviewFiles(
  form,
  modules,
  { showImageFrames: false, showVideoFrame: false },
  { sourceUrl: SOURCE_URL },
  mediaFetcher,
);
if (!built.ok) {
  console.error("package build failed:", built.errors.join("; "));
  process.exit(1);
}
check("package builds from draft-87 fixture", true, `${built.fileCount} media files, ${built.skipped.length} skipped`);

const byPath = new Map(built.files.map((f) => [f.path, f.data]));
const TYPES = { ".html": "text/html", ".webp": "image/webp", ".jpg": "image/jpeg", ".png": "image/png", ".mp4": "video/mp4", ".txt": "text/plain" };
const server = createServer((req, res) => {
  const path = decodeURIComponent((req.url ?? "/").split("?")[0]);
  const rel = path === "/" ? "index.html" : path.replace(/^\//, "");
  const data = byPath.get(rel);
  if (!data) {
    res.writeHead(404).end("not found");
    return;
  }
  res.writeHead(200, { "content-type": TYPES[extname(rel)] ?? "application/octet-stream" });
  res.end(data);
});
await new Promise((r) => server.listen(PORT, r));

const WIDTHS = [1482, 880, 390];
const browser = await chromium.launch();
for (const width of WIDTHS) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  await page.goto(`${BASE}/index.html`);
  await page.waitForTimeout(1200);
  // Walk the page so lazy media loads, exactly as a reader (or
  // the verification probe) would bring every frame into view;
  // then bring any still-unloaded rendered img into view once
  // directly — an img that loads only when looked at is fine,
  // an img that never loads is a defect. Imgs inside
  // display:none subtrees (non-default colour-set slides) are
  // excluded from measurement entirely: hidden by design.
  await page.evaluate(async () => {
    const H = document.documentElement.scrollHeight;
    for (let y = 0; y < H; y += 400) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 150));
    }
    window.scrollTo(0, 0);
    await new Promise((r) => setTimeout(r, 400));
  });
  await page.waitForTimeout(800);
  await page.evaluate(async () => {
    for (const img of document.querySelectorAll("img")) {
      if (img.naturalWidth || !img.checkVisibility()) continue;
      img.scrollIntoView({ block: "center" });
      await new Promise((r) => setTimeout(r, 350));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(800);
  const m = await page.evaluate(() => {
    const out = { sliced: [], distorted: [], unloaded: [], clipped: [], scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth, tailDupes: [] };
    const parseRatio = (s) => {
      if (!s || s === "auto") return null;
      const mm = /^([\d.]+)\s*\/\s*([\d.]+)$/.exec(s.trim());
      if (mm) return parseFloat(mm[1]) / parseFloat(mm[2]);
      const n = parseFloat(s);
      return Number.isFinite(n) ? n : null;
    };
    const imgs = [...document.querySelectorAll("img")];
    const H = document.documentElement.scrollHeight;
    const seenAbove = new Map();
    const tailCount = new Map();
    for (const img of imgs) {
      if (!img.checkVisibility()) continue;
      const r = img.getBoundingClientRect();
      const top = r.top + window.scrollY;
      const key = (img.getAttribute("src") || "").split("?")[0];
      if (top >= H * 0.7) tailCount.set(key, (tailCount.get(key) ?? 0) + 1);
      else seenAbove.set(key, (seenAbove.get(key) ?? 0) + 1);
      if (r.width < 8 || r.height < 8) continue;
      if (!img.naturalWidth) {
        out.unloaded.push(key.slice(-36));
        continue;
      }
      const cs = getComputedStyle(img);
      const cssRatio = parseRatio(cs.aspectRatio);
      const disp = r.width / r.height;
      if (cssRatio) {
        if (Math.abs(disp - cssRatio) / cssRatio > 0.03)
          out.sliced.push(`${key.slice(-28)} disp=${disp.toFixed(2)} css=${cssRatio.toFixed(2)} box=${Math.round(r.width)}x${Math.round(r.height)}`);
      } else if (cs.objectFit !== "cover") {
        const nat = img.naturalWidth / img.naturalHeight;
        if (Math.abs(disp - nat) / nat > 0.05)
          out.distorted.push(`${key.slice(-28)} disp=${disp.toFixed(2)} nat=${nat.toFixed(2)}`);
      }
    }
    for (const [key, n] of tailCount) {
      if (n >= 3 || (n >= 2 && seenAbove.has(key))) out.tailDupes.push(`${key.slice(-28)} x${n}`);
      else if (n >= 1 && seenAbove.get(key) >= 2 && n >= 2) out.tailDupes.push(`${key.slice(-28)} x${n}`);
    }
    for (const el of document.querySelectorAll("body *")) {
      if (el.children.length > 0) continue;
      const text = (el.textContent || "").trim();
      if (!text) continue;
      if (el.closest("[data-tm-strip],[data-marquee],.csp-marquee")) continue;
      if (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2) {
        const cs = getComputedStyle(el);
        if (cs.overflowX === "hidden" || cs.overflowX === "clip" || cs.textOverflow === "ellipsis")
          out.clipped.push(`${el.tagName}:${text.slice(0, 28)}`);
      }
    }
    return out;
  });
  check(`[${width}px] no sliced media (CSS aspect-ratio honoured)`, m.sliced.length === 0, m.sliced.slice(0, 3).join(" | "));
  check(`[${width}px] no distorted media`, m.distorted.length === 0, m.distorted.slice(0, 3).join(" | "));
  check(`[${width}px] every image loaded`, m.unloaded.length === 0, m.unloaded.slice(0, 3).join(" | "));
  check(`[${width}px] no horizontal overflow`, m.scrollW <= m.innerW + 1, `scrollW=${m.scrollW} inner=${m.innerW}`);
  check(`[${width}px] no clipped leaf text`, m.clipped.length === 0, m.clipped.slice(0, 3).join(" | "));
  check(`[${width}px] no duplicated media in page tail`, m.tailDupes.length === 0, m.tailDupes.slice(0, 3).join(" | "));
  await page.close();
}
await browser.close();
server.close();

if (failures.length > 0) {
  console.log(`LAYOUT GATE: FAIL (${failures.length} checks)`);
  process.exit(1);
}
console.log("LAYOUT GATE: PASS");
