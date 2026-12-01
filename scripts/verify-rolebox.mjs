// verify:rolebox — the sandbox half of the Role-Box Geometry
// Diff (2026-12-01). The SAME implementation the production
// parity uses (measureRoleBoxes + diffRoleBoxes from
// client/src/rolebox.ts — Single-Code-Path: this gate imports
// them, the Stage-3 probe serializes the measure, the
// Companion mirrors it) runs here on a real pair:
//   SOURCE: the saved Stepprs page HTML fixture, rendered in
//           Playwright (external images stubbed 1×1, external
//           scripts aborted — geometry of CSS-sized boxes
//           survives; media content ratios do not, so this
//           gate asserts pairing + the defect-class verdicts,
//           not a blanket all-pass on the offline pair).
//   CLONE:  the draft-87 standalone built by the ONE preview
//           builder, exactly as verify:layout serves it.
//
// Mandatory counterfactuals (main's done criteria):
//   (1) eBook stretch injected into the CLONE render → the
//       diff must FAIL at mediaFrame with a fillH delta.
//   (2) UGC seam rule injected into the CLONE render → the
//       diff must FAIL at navControls with a span delta.
//       Proven as a self-pair (good clone vs mutated clone)
//       because the source fixture's UGC arrows are injected
//       by the Splide library at runtime — the static HTML
//       carries an EMPTY splide__arrows container, so no
//       static render has source arrows to diff against.
//       Production manifests (Companion, live JS) do carry
//       them; parity_geometry diffs those.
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
import { diffRoleBoxes, measureRoleBoxes } from "../client/src/rolebox.ts";

const root = join(import.meta.dir, "..");
const SOURCE_URL = "https://stepprs.com/products/massage";
const failures = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(name);
}

const draft = JSON.parse(
  readFileSync(join(root, "tests", "fixtures", "stepprs-draft-87.json"), "utf8"),
);
const sourceHtml = readFileSync(join(root, "tests", "fixtures", "stepprs-massage.html"), "utf8");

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
const cloneRaw = built.files.find((f) => f.path === "index.html")?.data ?? "";
const byPath = new Map(built.files.map((f) => [f.path, f.data]));
const TYPES = { ".html": "text/html", ".webp": "image/webp", ".jpg": "image/jpeg", ".png": "image/png", ".mp4": "video/mp4", ".txt": "text/plain" };

const PORT = 4500 + (process.pid % 400);
const server = createServer((req, res) => {
  const path = decodeURIComponent((req.url ?? "/").split("?")[0]);
  if (path === "/source.html") {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(sourceHtml);
    return;
  }
  // The clone variants are served as sibling .html documents
  // (NOT extensionless paths): the standalone resolves its
  // relative blob URLs against the document path, and the
  // extensionless variant measured an empty page in practice.
  if (path === "/index.html" || path === "/stretch.html" || path === "/seam.html") {
    // NOTE: built file data may be a Uint8Array — serve it
    // RAW. String(uint8array) would serve comma-separated
    // byte values as text (the first run of this gate
    // measured exactly that: an empty text page).
    if (path === "/index.html") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(cloneRaw);
      return;
    }
    let html = Buffer.from(cloneRaw).toString("utf8");
    if (path === "/stretch.html") {
      html = html.replace(
        "</head>",
        "<style>.cspebook{align-items:stretch !important}.cspebook-cover{align-self:stretch !important}.cspebook-main{min-height:1400px}</style></head>",
      );
    } else {
      html = html.replace(
        "</head>",
        "<style>@container csp-page (min-width:768px){.cspugc-arrow.next{right:calc(38% - 22px) !important}}</style></head>",
      );
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(html);
    return;
  }
  const rel = path.replace(/^\//, "");
  const data = byPath.get(rel);
  if (!data) {
    res.writeHead(404).end("not found");
    return;
  }
  res.writeHead(200, { "content-type": TYPES[extname(rel)] ?? "application/octet-stream" });
  res.end(data);
});
await new Promise((r) => server.listen(PORT, r));
const BASE = `http://127.0.0.1:${PORT}`;
const PNG_1PX = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

const browser = await chromium.launch();
try {
  async function measure(path, stubImages) {
    const page = await browser.newPage({ viewport: { width: 1482, height: 900 } });
    if (stubImages) {
      await page.route("**/*", (route) => {
        const u = route.request().url();
        if (u.startsWith(BASE)) return route.continue();
        if (route.request().resourceType() === "image") {
          return route.fulfill({ status: 200, contentType: "image/png", body: PNG_1PX });
        }
        return route.abort();
      });
    }
    await page.goto(`${BASE}${path}`, { waitUntil: "load" });
    await page.waitForTimeout(1800);
    await page.evaluate(async () => {
      const H = document.documentElement.scrollHeight;
      for (let y = 0; y < H; y += 500) {
        window.scrollTo({ top: y, behavior: "instant" });
        await new Promise((r) => setTimeout(r, 60));
      }
      window.scrollTo({ top: 0, behavior: "instant" });
      await new Promise((r) => setTimeout(r, 300));
    });
    const boxes = await page.evaluate(
      (fnSrc) => eval("(" + fnSrc + ")")(document),
      measureRoleBoxes.toString(),
    );
    await page.close();
    return boxes;
  }

  const srcBoxes = await measure("/source.html", true);
  const cloneBoxes = await measure("/index.html", false);
  check("source fixture renders role boxes", srcBoxes.length >= 10, `${srcBoxes.length} sections`);
  check("clone fixture renders role boxes", cloneBoxes.length >= 10, `${cloneBoxes.length} sections`);

  const diff = diffRoleBoxes(srcBoxes, cloneBoxes);
  // Informational: the full per-module table of the offline pair.
  for (const d of diff) console.log(`  diff ${d.key.slice(0, 40)}/${d.role}: ${d.status} — ${d.detail}`);

  const srcUgc = srcBoxes.find((b) => b.key.includes("image_slider_B4Hbe"));
  const srcEbook = srcBoxes.find((b) => b.key.includes("image_with_text_G84qNx"));
  // The local-preview standalone carries no data-csp-module
  // attributes (those exist on the Shopify-export surface);
  // its sections resolve through the probe's main-children
  // fallback and are keyed by heading hash — so the clone
  // counterparts are found by the SOURCE sections' hashes,
  // which is exactly the anchor the diff pairs on.
  const cloneUgc = srcUgc ? cloneBoxes.find((b) => b.headingHash === srcUgc.headingHash) : undefined;
  const cloneEbook = srcEbook ? cloneBoxes.find((b) => b.headingHash === srcEbook.headingHash) : undefined;
  check("defect modules exist on both sides", !!(srcUgc && srcEbook && cloneUgc && cloneEbook), "");
  const unpairedKeys = new Set(diff.filter((d) => d.status === "unpaired").map((d) => d.key));
  check(
    "UGC + eBook modules pair across the diff (heading-hash anchor)",
    !!srcUgc && !!srcEbook && !!cloneUgc && !!cloneEbook &&
      !unpairedKeys.has(srcUgc.key) && !unpairedKeys.has(srcEbook.key) &&
      !unpairedKeys.has(cloneUgc.key) && !unpairedKeys.has(cloneEbook.key),
    "",
  );
  // The unmutated pair's content-box metrics are stub-shaped
  // (1x1 placeholder images), so this gate does NOT assert
  // the pair is clean — it asserts both sides MEASURED a
  // media role for the eBook pair (the verdict exists) and
  // prints the deltas for the record. The gate's teeth are
  // the two counterfactuals below, whose deltas dwarf the
  // stub noise; the production diff (real images both
  // sides) is parity_geometry's job.
  check(
    "unmutated pair: eBook media role measured on both sides",
    !!srcEbook?.media && !!cloneEbook?.media,
    srcEbook?.media && cloneEbook?.media
      ? `source fillH=${srcEbook.media.fillH.toFixed(2)} frameAR=${srcEbook.media.frameAR.toFixed(2)} · clone fillH=${cloneEbook.media.fillH.toFixed(2)} frameAR=${cloneEbook.media.frameAR.toFixed(2)} (offline deltas are stub-shaped, informational only)`
      : "media role missing on one side",
  );

  // Counterfactual 1 — eBook stretch on the clone.
  const stretchBoxes = await measure("/stretch.html", false);
  const stretchDiff = diffRoleBoxes(srcBoxes, stretchBoxes);
  const stretchHit = stretchDiff.find(
    (d) => d.key === srcEbook?.key && d.role === "mediaFrame" && d.status === "fail",
  );
  check(
    "counterfactual: stretched eBook frame → diff FAILs at mediaFrame with a fillH delta",
    !!stretchHit && stretchHit.detail.includes("fillH"),
    stretchHit?.detail ?? "no mediaFrame fail found",
  );

  // Counterfactual 2 — UGC seam rule on the clone (self-pair;
  // see the header for why the source side is the good clone).
  const seamBoxes = await measure("/seam.html", false);
  const seamDiff = diffRoleBoxes(cloneBoxes, seamBoxes);
  const seamHit = seamDiff.find(
    (d) => d.key === cloneUgc?.key && d.role === "navControls" && d.status === "fail",
  );
  check(
    "counterfactual: UGC seam-anchored arrow → diff FAILs at navControls with a span delta",
    !!seamHit && seamHit.detail.includes("span"),
    seamHit?.detail ?? "no navControls fail found",
  );
} finally {
  await browser.close().catch(() => {});
  server.close();
}
if (failures.length) {
  console.log(`ROLEBOX GATE: FAIL (${failures.length} checks)`);
  process.exit(1);
}
console.log("ROLEBOX GATE: PASS");
process.exit(0);
