// Single-file preview (.html) — Playwright file:// proof
// (2026-11-28). Generates the single-file preview from the locked
// Stepprs fixture draft (stored media resolved from the local
// blobs store, exactly like scripts/visual-proof.mjs), writes it
// to a temp folder, opens it via file:// in headless Chromium and
// asserts the Stage-3 contract:
//   - no uncaught JS errors on load
//   - every inlined (data:) image actually decodes (naturalWidth>0)
//   - no <script type="module"> anywhere (file:// blocks them)
//   - localStorage access does not throw (guard shim works)

import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { applyDraft, blankForm, modulesFromDetected } from "../client/src/clone-shared.ts";
import { buildSingleFilePreviewHtml } from "../client/src/shopify-export.ts";

const root = join(import.meta.dir, "..");
const outDir = join(root, "verify-output", "single-file");
mkdirSync(outDir, { recursive: true });

function resolveBlobBytes(token) {
  let key;
  try {
    key = Buffer.from(token, "base64url").toString("utf8");
  } catch {
    return null;
  }
  const idx = new Database(join(root, "blobs", "index.sqlite"), { readonly: true });
  const row = idx.query("select object_id from blobs where key = ?").get(key);
  idx.close();
  if (!row?.object_id) return null;
  const file = join(root, "blobs", "objects", row.object_id.slice(0, 2), row.object_id);
  return existsSync(file) ? new Uint8Array(readFileSync(file)) : null;
}

const fetcher = async (url) => {
  const stored = /^\.?\/?blobs\/(\S+)$/.exec(url);
  if (stored) {
    const bytes = resolveBlobBytes(stored[1]);
    if (bytes) return bytes;
    throw new Error("stored blob missing");
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
};

const draft = JSON.parse(
  readFileSync(join(root, "tests", "fixtures", "stepprs-draft.json"), "utf8"),
);
const form = applyDraft(blankForm(), draft, "https://stepprs.com/products/massage");
const modules = modulesFromDetected(draft.detectedSections);
const built = await buildSingleFilePreviewHtml(
  form,
  modules,
  { showImageFrames: true, showVideoFrame: true },
  { sourceUrl: "https://stepprs.com/products/massage" },
  fetcher,
);
if (!built.ok) {
  console.error(`FAIL  single-file build: ${built.errors.join("; ")}`);
  process.exit(1);
}
const filePath = join(outDir, built.fileName);
writeFileSync(filePath, built.html);
console.log(
  `built ${built.fileName}: ${(built.totalBytes / 1048576).toFixed(2)}MB, ${built.inlinedCount} images inlined, ${built.skipped.length} skipped`,
);

let failures = 0;
const check = (ok, label, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? ` — ${extra}` : ""}`);
  if (!ok) failures++;
};

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 200)));
  await page.goto(pathToFileURL(filePath).href, { waitUntil: "load", timeout: 30000 });
  await page.waitForTimeout(1200);
  // Force lazy data: images to decode before judging them.
  await page.evaluate(async () => {
    for (const img of document.images) {
      if (img.src.startsWith("data:") && !img.complete) {
        img.loading = "eager";
        await img.decode().catch(() => {});
      }
    }
  });
  await page.waitForTimeout(300);
  const probe = await page.evaluate(() => {
    const dataImgs = [...document.images].filter((i) => i.src.startsWith("data:"));
    let storageOk = true;
    try {
      window.localStorage.setItem("__probe__", "1");
      window.localStorage.removeItem("__probe__");
    } catch {
      storageOk = false;
    }
    return {
      dataImgCount: dataImgs.length,
      dataImgBroken: dataImgs.filter((i) => !i.complete || i.naturalWidth === 0).length,
      moduleScripts: document.querySelectorAll('script[type="module"]').length,
      storageOk,
      title: document.title,
    };
  });
  check(pageErrors.length === 0, "no uncaught JS errors on file:// load", pageErrors[0] ?? "");
  check(probe.dataImgCount > 0, "file carries inlined data: images", `${probe.dataImgCount} imgs`);
  check(probe.dataImgBroken === 0, "every inlined image decodes (naturalWidth > 0)", `${probe.dataImgBroken} broken`);
  check(probe.moduleScripts === 0, "no script type=\"module\" in the file");
  check(probe.storageOk, "localStorage access does not throw (guard shim)");
} finally {
  await browser.close();
}

if (failures > 0) {
  console.error(`SINGLE-FILE PROOF: ${failures} check(s) failed`);
  process.exit(1);
}
console.log("SINGLE-FILE PROOF: PASS");
