// Build 51 (Step 2) — CALIBRATION of blocking checks
// (ChatGPT consult 2026-12-04, Round 2 §3). Each blocking
// check must accept a known-good rendered artifact and
// reject a deliberately broken one, through the REAL
// generated artifact + production probe path. A generic
// crash does not count as detection.
//
//   CAL-1 price correctness — main/sticky/total/tier texts
//     mutated to the SAME wrong amount (selection, model and
//     attributes untouched): internal coherence still agrees,
//     so only the expected-quote axis can fail it. Control:
//     the unmutated package passes bundle_coherence.
//   CAL-2 countdown presence — the rendered countdown
//     instance removed while the draft model stays: the
//     countdown check must FAIL (zero found ≠ pass).
//     Control: the unmutated package passes.
//   CAL-3 geometry — a controlled preserved-section fixture
//     with known coordinates: displacing the primary CTA
//     beyond tolerance must be reported by the real
//     measureRoleBoxes + diffRoleBoxes adapters; the
//     unchanged control passes. Thresholds untouched.

import { Database } from "bun:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import {
  applyDraft,
  blankForm,
  modulesFromDetected,
} from "../client/src/clone-shared.ts";
import { buildLocalPreviewFiles } from "../client/src/shopify-export.ts";
import { buildVerificationFiles } from "../client/src/verification-probe.ts";
import { computeVerificationReport } from "../client/src/verification.ts";
import {
  selectedTierPrice,
  selectedTierTotal,
} from "../client/src/export.ts";
import { diffRoleBoxes, measureRoleBoxes } from "../client/src/rolebox.ts";
import {
  effectivePaintFailures,
  measureEffectivePaint,
} from "../client/src/effective-paint.ts";
import { vaultArgsFromManifest } from "../client/src/vault-contract.ts";
import {
  draftFromVaultPayload,
  parseVaultPayload,
} from "../server/src/actions.ts";
import { countdownCustomLiquid } from "../client/src/modules/countdown/exporter.ts";

const root = join(import.meta.dir, "..");
const failures = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(name);
}

// ---------- shared package machinery (mirrors verify-probe-surface) ----
const draft = JSON.parse(
  readFileSync(join(root, "tests", "fixtures", "stepprs-draft-77.json"), "utf8"),
);
const SOURCE_URL = "https://stepprs.com/products/massage";
const PORT = 4411;
const BASE = `http://127.0.0.1:${PORT}`;

const idx = new Database(join(root, "blobs", "index.sqlite"), { readonly: true });
function blobBytes(token) {
  let key;
  try {
    key = Buffer.from(token, "base64url").toString("utf8");
  } catch {
    return null;
  }
  const r = idx
    .query("select object_id, content_type from blobs where key = ?")
    .get(key);
  if (!r) return null;
  const f = join(root, "blobs", "objects", r.object_id.slice(0, 2), r.object_id);
  return existsSync(f)
    ? { bytes: readFileSync(f), type: r.content_type || "application/octet-stream" }
    : null;
}
async function mediaFetcher(url) {
  if (url.startsWith("./blobs/")) {
    const b = blobBytes(url.slice("./blobs/".length));
    if (b) return new Uint8Array(b.bytes);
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
  { showImageFrames: true, showVideoFrame: true },
  { sourceUrl: SOURCE_URL },
  mediaFetcher,
);
if (!built.ok) {
  console.error("package build failed:", built.errors.join("; "));
  process.exit(1);
}

let manifest = null;
try {
  const appDb = new Database(join(root, "app.db"), { readonly: true });
  const row = appDb
    .query("SELECT manifest_json FROM source_manifests WHERE url=?")
    .get(SOURCE_URL);
  if (row) manifest = JSON.parse(row.manifest_json);
} catch {
  manifest = null;
}

const expected = {
  currency: draft.currency || "USD",
  priceFormat: draft.priceFormat ?? null,
  hasCountdown: true,
  countdownSlotOnly: false,
  hydrationRequired: false,
  bundleShowTotal: form.bundleShowTotal === true,
  expectedSelectedTierTotal:
    selectedTierTotal(form)?.price ?? selectedTierPrice(form)?.price ?? null,
  expectedMainPrice:
    selectedTierTotal(form)?.price ?? (form.price || null),
  expectedSelectedTierCompareAt:
    selectedTierTotal(form)?.compareAtPrice ??
    selectedTierPrice(form)?.compareAtPrice ??
    null,
  expectedTierPrices: (form.bundleTiers ?? []).map((t) => t.price ?? null),
  expectedTierCompares: (form.bundleTiers ?? []).map((t) => t.compareAtPrice ?? null),
};

async function runProbe(byPath, runId) {
  let telemetryBody = null;
  const server = Bun.serve({
    port: PORT,
    async fetch(req) {
      const u = new URL(req.url);
      if (u.pathname === "/telemetry" && req.method === "POST") {
        telemetryBody = await req.json().catch(() => null);
        return new Response("{}", { headers: { "Content-Type": "application/json" } });
      }
      let p = decodeURIComponent(u.pathname);
      if (p === "/verify" || p === "/verify/") p = "/index.html";
      else if (p.startsWith("/verify/")) p = p.slice("/verify".length);
      const data = byPath.get(p.replace(/^\//, ""));
      if (!data) return new Response("not found", { status: 404 });
      const type = p.endsWith(".html")
        ? "text/html"
        : p.endsWith(".mp4")
          ? "video/mp4"
          : p.endsWith(".webp")
            ? "image/webp"
            : p.endsWith(".jpg") || p.endsWith(".jpeg")
              ? "image/jpeg"
              : p.endsWith(".png")
                ? "image/png"
                : "application/octet-stream";
      return new Response(data, { headers: { "Content-Type": type } });
    },
  });
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    await page.goto(`${BASE}/verify/?run=${runId}`, { waitUntil: "load", timeout: 30000 });
    const deadline = Date.now() + 30000;
    while (!telemetryBody && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 250));
    }
  } finally {
    await browser.close();
    server.stop(true);
  }
  return telemetryBody?.telemetry ?? null;
}

function reportFor(telemetry, runId, expectedOverride) {
  return computeVerificationReport({
    runId,
    analysisId: 77,
    sourceUrl: SOURCE_URL,
    bridgeOnline: true,
    telemetry,
    manifest,
    expected: expectedOverride ? { ...expected, ...expectedOverride } : expected,
  });
}
const checkState = (report, id) => report.checks.find((c) => c.id === id);

// ---------- healthy control --------------------------------------------
const healthyPkg = buildVerificationFiles(built.files, "cal-healthy", BASE);
const healthyMap = new Map(healthyPkg.map((f) => [f.path, f.data]));
const healthyHtml = new TextDecoder().decode(healthyMap.get("index.html"));
const tH = await runProbe(healthyMap, "cal-healthy");
check("CAL control: telemetry received", !!tH);
const repH = reportFor(tH, "cal-healthy");
const bcH = checkState(repH, "bundle_coherence");
check(
  "CAL-1 control: healthy package passes bundle_coherence (correctness axis active)",
  bcH?.state === "VERIFIED_PASS",
  `${bcH?.state} — ${bcH?.evidence ?? ""} | tier=${tH?.bundleCoherence?.tierPriceText} total=${tH?.bundleCoherence?.totalPriceText} sticky=${tH?.bundleCoherence?.stickyPriceText} expected=${expected.expectedSelectedTierTotal}`,
);
const cdH = checkState(repH, "countdown");
check(
  "CAL-2 control: healthy package passes countdown",
  cdH?.state === "VERIFIED_PASS",
  `${cdH?.state} — ${cdH?.evidence ?? ""}`,
);

// ---------- CAL-1: same wrong amount on every quote surface ------------
const bc = tH?.bundleCoherence ?? {};
// Build 52: the mutation replaces the amount EVERYWHERE it
// appears in the document — static text nodes AND the
// controller's price-table JSON. Since A1 the sticky/main
// surfaces repaint from the controller at load, so a
// text-node-only mutation self-heals (correct product
// behavior) and no longer simulates a wrong quote.
const mutations = [
  [bc.tierPriceText, bc.tierPriceText ? "$99.99" : null],
  [bc.stickyCompareText, bc.stickyCompareText ? "$88.88" : null],
].filter(([a, b]) => a && b && a !== b);
let mutatedHtml = healthyHtml;
for (const [from, to] of mutations) {
  mutatedHtml = mutatedHtml.split(from).join(to);
}
check(
  "CAL-1 setup: the mutation changed the served HTML",
  mutatedHtml !== healthyHtml,
  `${mutations.length} surfaces mutated`,
);
const mutMap = new Map(healthyMap);
mutMap.set("index.html", new TextEncoder().encode(mutatedHtml));
const tM = await runProbe(mutMap, "cal-price-wrong");
const repM = reportFor(tM, "cal-price-wrong");
const bcM = checkState(repM, "bundle_coherence");
check(
  "CAL-1: main+sticky+total agree on a WRONG amount → bundle_coherence FAILS on the expected quote",
  bcM?.state === "VERIFIED_FAIL" && /kỳ vọng|expected/i.test(bcM?.evidence ?? ""),
  `${bcM?.state} — ${bcM?.evidence ?? ""} | observed tier=${tM?.bundleCoherence?.tierPriceText} sticky=${tM?.bundleCoherence?.stickyPriceText}`,
);

// ---------- CAL-6: currency normalization (Build 52 A3) ------------------
// The FeetyFirst false-fail shape: visible "984.400₫" vs the
// draft's expected 984400 — numerically equal once locale
// grouping is normalized. Same package, VND-formatted quote
// surfaces: the correct amount must PASS, a wrong one FAIL.
{
  const vndMutations = [
    [bc.tierPriceText, bc.tierPriceText ? "984.400₫" : null],
  ].filter(([a, b]) => a && b && a !== b);
  let vndHtml = healthyHtml;
  for (const [from, to] of vndMutations) {
    vndHtml = vndHtml.split(from).join(to);
  }
  check("CAL-6 setup: VND mutation changed the served HTML", vndHtml !== healthyHtml, `${vndMutations.length} surfaces`);
  const vndMap = new Map(healthyMap);
  vndMap.set("index.html", new TextEncoder().encode(vndHtml));
  const vndExpected = { expectedSelectedTierTotal: "984400", expectedSelectedTierCompareAt: "" };
  const tV = await runProbe(vndMap, "cal-vnd-ok");
  const bcV = checkState(reportFor(tV, "cal-vnd-ok", vndExpected), "bundle_coherence");
  check(
    "CAL-6: visible 984.400₫ vs expected 984400 → bundle_coherence PASSES (grouping normalized)",
    bcV?.state === "VERIFIED_PASS",
    `${bcV?.state} — ${bcV?.evidence ?? ""} | tier=${tV?.bundleCoherence?.tierPriceText}`,
  );
  let vndWrongHtml = vndHtml;
  vndWrongHtml = vndWrongHtml.replace(/984\.400₫/g, "1.364.250₫");
  const vndWrongMap = new Map(healthyMap);
  vndWrongMap.set("index.html", new TextEncoder().encode(vndWrongHtml));
  const tW = await runProbe(vndWrongMap, "cal-vnd-wrong");
  const bcW = checkState(reportFor(tW, "cal-vnd-wrong", vndExpected), "bundle_coherence");
  check(
    "CAL-6: visible 1.364.250₫ vs expected 984400 → bundle_coherence FAILS (a wrong VND amount still fails)",
    bcW?.state === "VERIFIED_FAIL",
    `${bcW?.state} — ${bcW?.evidence ?? ""} | tier=${tW?.bundleCoherence?.tierPriceText}`,
  );
}

// ---------- CAL-7: post-click coherence (Build 52 A1) --------------------
// The probe clicks a non-pressed tier card through the raw
// DOM path and re-reads every surface. Healthy: all surfaces
// land on the clicked tier's quote. Sabotaged (the sticky's
// projection script blanked — the Build 51 production
// shape): the sticky stays at its at-rest snapshot and the
// check must FAIL on the post-click assertion.
{
  const pcH = tH?.bundleCoherence?.postClick;
  check(
    "CAL-7 control: the probe performed the uncontrolled-path click and the healthy package stays coherent",
    !!pcH && bcH?.state === "VERIFIED_PASS",
    `postClick=${JSON.stringify(pcH)} state=${bcH?.state}`,
  );
  const sabotaged = healthyHtml.replace(
    /<script>(?:(?!<\/script>)[\s\S])*?data-sticky-atc(?:(?!<\/script>)[\s\S])*?<\/script>/,
    "<script>/* sticky wiring removed (CAL-7 sabotage) */</script>",
  );
  check("CAL-7 setup: the sticky projection script was blanked", sabotaged !== healthyHtml, "");
  const sabMap = new Map(healthyMap);
  sabMap.set("index.html", new TextEncoder().encode(sabotaged));
  const tS = await runProbe(sabMap, "cal-postclick-broken");
  const bcS = checkState(reportFor(tS, "cal-postclick-broken"), "bundle_coherence");
  check(
    "CAL-7: a surface frozen at its at-rest snapshot FAILS the post-click assertion",
    bcS?.state === "VERIFIED_FAIL" && /SAU click|post/i.test(bcS?.evidence ?? ""),
    `${bcS?.state} — ${bcS?.evidence ?? ""} | postClick=${JSON.stringify(tS?.bundleCoherence?.postClick)}`,
  );
}

// ---------- CAL-2: rendered countdown instance removed ------------------
function removeCountdownElements(html) {
  // Remove every element carrying data-countdown (balanced
  // same-tag scan), leaving the rest of the document intact.
  let out = html;
  for (let guard = 0; guard < 8; guard++) {
    const m = /<([a-zA-Z][a-zA-Z0-9]*)\b[^>]*\bdata-countdown\b[^>]*>/.exec(out);
    if (!m) break;
    const tag = m[1].toLowerCase();
    const start = m.index;
    const openRe = new RegExp(`<${tag}(\\s|>)`, "g");
    const closeRe = new RegExp(`</${tag}>`, "g");
    let depth = 0;
    let end = -1;
    let i = start;
    while (i < out.length) {
      openRe.lastIndex = i;
      closeRe.lastIndex = i;
      const o = openRe.exec(out);
      const c = closeRe.exec(out);
      if (!c) break;
      if (o && o.index < c.index) {
        depth++;
        i = o.index + 2;
      } else {
        depth--;
        i = c.index + c[0].length;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end < 0) break;
    out = out.slice(0, start) + out.slice(end);
  }
  return out;
}
const noCdHtml = removeCountdownElements(healthyHtml);
// The string "data-countdown" also lives inside script text
// (the probe's own finder), so the setup assertion compares
// MARKUP only: script bodies stripped from both versions.
const markupOnly = (h) => h.replace(/<script[\s\S]*?<\/script>/g, "");
check(
  "CAL-2 setup: countdown markup existed and was removed",
  noCdHtml !== healthyHtml &&
    markupOnly(healthyHtml).includes("data-countdown") &&
    !markupOnly(noCdHtml).includes("data-countdown"),
);
const noCdMap = new Map(healthyMap);
noCdMap.set("index.html", new TextEncoder().encode(noCdHtml));
const tC = await runProbe(noCdMap, "cal-countdown-removed");
const repC = reportFor(tC, "cal-countdown-removed");
const cdC = checkState(repC, "countdown");
check(
  "CAL-2: model exists, rendered instance removed → countdown FAILS (zero found ≠ pass)",
  cdC?.state === "VERIFIED_FAIL",
  `${cdC?.state} — ${cdC?.evidence ?? ""} | probe present=${tC?.countdown?.present}`,
);

// ---------- CAL-3: geometry displacement through the real adapters -----
const cal3Page = (ctaShiftPx) => `<!doctype html><html><head><meta charset="utf-8"><style>
  body{margin:0} main{display:block}
  section{width:1200px;height:600px;position:relative;background:#fff}
  h2{font-size:32px;margin:0;padding:24px}
  img{display:block;width:400px;height:300px;margin-left:24px;background:#ccd}
  .cta{display:inline-block;margin-left:24px;margin-top:${24 + ctaShiftPx}px;padding:14px 28px;background:#e8590c;color:#fff;font-size:18px}
</style></head><body><main>
  <section data-csp-module="generic_block">
    <h2>Calibration Fixture Heading</h2>
    <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="">
    <a class="cta" href="#">Buy Now</a>
  </section>
</main></body></html>`;

const browser3 = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
async function measure(html) {
  const page = await browser3.newPage({ viewport: { width: 1440, height: 900 } });
  await page.setContent(html, { waitUntil: "load" });
  await page.waitForTimeout(300);
  const boxes = await page.evaluate(
    (fnSrc) => eval("(" + fnSrc + ")")(document),
    measureRoleBoxes.toString(),
  );
  await page.close();
  return boxes;
}
const srcBoxes = await measure(cal3Page(0));
const cloneBoxes = await measure(cal3Page(0));
const cloneShifted = await measure(cal3Page(240));
await browser3.close();
check(
  "CAL-3 setup: the fixture section is measured on both sides",
  srcBoxes.length >= 1 && cloneBoxes.length >= 1,
  `source ${srcBoxes.length} · clone ${cloneBoxes.length} sections`,
);
const diffControl = diffRoleBoxes(srcBoxes, cloneBoxes);
const controlFails = diffControl.filter((d) => d.status === "fail");
check(
  "CAL-3 control: identical fixture passes (no failing role entries)",
  controlFails.length === 0,
  diffControl.map((d) => `${d.role}:${d.status}`).join(", ") || "no entries",
);
const diffShifted = diffRoleBoxes(srcBoxes, cloneShifted);
const ctaFail = diffShifted.find(
  (d) => d.status === "fail" && /cta|heading/i.test(d.role),
);
check(
  "CAL-3: CTA displaced 240px in a 600px module → the adapters report a failing role entry",
  !!ctaFail,
  diffShifted.map((d) => `${d.role}:${d.status} ${d.detail}`).join(" | ") || "no entries",
);

// ---------- CAL-4: purchase-state controller (Step 3) -------------------
// Same package, with the form configured the way the measured
// source pages configure it (main + sticky follow the bundle).
// Tier clicks must move EVERY surface through the one owner;
// a late-mounted sticky must initialize from the CURRENT
// selection; a stale-revision event must be rejected.
const form4 = applyDraft(blankForm(), draft, SOURCE_URL);
form4.bundlePriceSyncTargets = ["main", "sticky"];
const built4 = await buildLocalPreviewFiles(
  form4,
  modules,
  { showImageFrames: true, showVideoFrame: true },
  { sourceUrl: SOURCE_URL },
  mediaFetcher,
);
check("CAL-4 setup: sync-configured package builds", built4.ok);
if (built4.ok) {
  const pkg4 = buildVerificationFiles(built4.files, "cal-controller", BASE);
  const map4 = new Map(pkg4.map((f) => [f.path, f.data]));
  let body4 = null;
  const server4 = Bun.serve({
    port: PORT,
    async fetch(req) {
      const u = new URL(req.url);
      if (u.pathname === "/telemetry" && req.method === "POST") {
        body4 = await req.json().catch(() => null);
        return new Response("{}", { headers: { "Content-Type": "application/json" } });
      }
      let pth = decodeURIComponent(u.pathname);
      if (pth === "/verify" || pth === "/verify/") pth = "/index.html";
      else if (pth.startsWith("/verify/")) pth = pth.slice("/verify".length);
      const data = map4.get(pth.replace(/^\//, ""));
      if (!data) return new Response("not found", { status: 404 });
      return new Response(data, {
        headers: { "Content-Type": pth.endsWith(".html") ? "text/html" : "application/octet-stream" },
      });
    },
  });
  const browser4 = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser4.newPage();
    await page.goto(`${BASE}/verify/?run=cal-controller`, { waitUntil: "load", timeout: 30000 });
    await page.waitForFunction(() => !!window.__cspPurchase, null, { timeout: 15000 });
    const read = () =>
      page.evaluate(() => ({
        sticky: document.querySelector("[data-sticky-price]")?.textContent ?? null,
        root: document.querySelector("[data-csp-bundle]")?.getAttribute("data-csp-selected-tier"),
        rev: window.__cspPurchase.revision(),
        cur: window.__cspPurchase.current(),
      }));
    const s0 = await read();
    check(
      "CAL-4: the owner exists and starts on the draft's selected tier",
      s0.root === String(s0.cur.tier) && !!s0.sticky,
      `root=${s0.root} rev=${s0.rev} sticky=${s0.sticky}`,
    );
    // Tier change: click the third tier card.
    await page.evaluate(() => {
      document.querySelectorAll("[data-bundle-tier]")[2].click();
    });
    await page.waitForTimeout(300);
    const s1 = await read();
    check(
      "CAL-4: tier click moves the sticky through the owner (one update path)",
      s1.root === "2" && s1.sticky === s1.cur.priceText && s1.rev === s0.rev + 1,
      `root=${s1.root} sticky=${s1.sticky} projection=${s1.cur.priceText} rev=${s1.rev}`,
    );
    // Late mount: remove the sticky, change tier, re-insert
    // the sticky fragment + re-run its script — it must
    // initialize from the CURRENT projection, not the initial.
    // The script text comes from the SERVED artifact (the
    // live DOM's script elements are the probe's transformed
    // copies — extracting from them measured the harness,
    // not the product).
    const servedHtml4 = new TextDecoder().decode(map4.get("index.html"));
    const barStart = servedHtml4.indexOf("data-sticky-bar");
    const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(
      servedHtml4.slice(barStart, barStart + 8000),
    );
    const stickyScriptText = scriptMatch ? scriptMatch[1] : "";
    check(
      "CAL-4 setup: the sticky script is extractable from the served artifact",
      stickyScriptText.includes("data-sticky-price"),
      `${stickyScriptText.length} chars`,
    );
    const late = await page.evaluate(async (scriptText) => {
      const bar = document.querySelector("[data-sticky-bar]");
      const html = bar.outerHTML.replace(/<script>[\s\S]*?<\/script>/g, "");
      bar.remove();
      document.querySelectorAll("[data-bundle-tier]")[0].click();
      await new Promise((r) => setTimeout(r, 200));
      let subCalls = 0;
      const origSub = window.__cspPurchase.subscribe;
      window.__cspPurchase.subscribe = (fn) => {
        subCalls++;
        return origSub(fn);
      };
      let scriptErr = "";
      window.addEventListener(
        "error",
        (e) => {
          scriptErr = String(e.message || e.error || "");
        },
        { once: true },
      );
      const holder = document.createElement("div");
      holder.innerHTML = html;
      document.body.appendChild(holder.firstElementChild);
      const sc = document.createElement("script");
      sc.textContent = scriptText;
      document.body.appendChild(sc);
      window.__cspPurchase.subscribe = origSub;
      await new Promise((r) => setTimeout(r, 200));
      const all = [...document.querySelectorAll("[data-sticky-price]")].map(
        (n) => n.textContent,
      );
      let manual = null;
      window.__cspPurchase.subscribe((p) => {
        manual = p.priceText;
      });
      return {
        sticky: document.querySelector("[data-sticky-price]")?.textContent ?? null,
        cur: window.__cspPurchase.current(),
        diag: `bars=${document.querySelectorAll("[data-sticky-bar]").length} prices=[${all.join(",")}] manualSub=${manual} subCalls=${subCalls} err=${scriptErr}`,
      };
    }, stickyScriptText);
    check(
      "CAL-4: a late-mounted sticky initializes from the CURRENT selection",
      late.sticky === late.cur.priceText,
      `sticky=${late.sticky} current=${late.cur.priceText} (tier ${late.cur.tier}) ${late.diag}`,
    );
    // Stale revision: a forged old event must not move surfaces.
    const stale = await page.evaluate(async () => {
      document.dispatchEvent(
        new CustomEvent("csp:bundle-tier-change", {
          detail: { tier: 3, priceText: "$0.01", compareText: "", sizeText: "", revision: 0 },
        }),
      );
      await new Promise((r) => setTimeout(r, 150));
      return document.querySelector("[data-sticky-price]")?.textContent ?? null;
    });
    check(
      "CAL-4: a stale-revision update is rejected",
      stale === late.cur.priceText,
      `sticky stayed ${stale}`,
    );
  } finally {
    await browser4.close();
    server4.stop(true);
  }
}

// ---------- CAL-5: shared-identity countdown deadlines (Step 4) ---------
// A page carrying BOTH a countdown module (the model) and a
// timer text in its announcement bar: when both are the SAME
// clock (remaining within 120s — capture skew), the bar must
// adopt the model's deadline; a genuinely different bar
// clock keeps its own. The bar script is the production
// ANNOUNCEMENT_HYDRATION_SCRIPT, byte-identical (evaluated
// out of export.ts, the same trick as the B2 unit test).
const exportSrc = readFileSync(join(root, "client/src/export.ts"), "utf8");
const hydStart = exportSrc.indexOf("const ANNOUNCEMENT_HYDRATION_SCRIPT = ");
const hydLitStart = hydStart + "const ANNOUNCEMENT_HYDRATION_SCRIPT = ".length;
const hydEnd = exportSrc.indexOf("`;`,", hydLitStart);
const hydScript = eval(exportSrc.slice(hydLitStart, exportSrc.indexOf("`;", hydLitStart) + 1));
const cdModel = {
  placement: "announcement_bar",
  layout: "inline_colon",
  heading_text: "SALE ENDS IN",
  units: [
    { unit: "minutes", label: "Mins", initial_static_value: "10" },
    { unit: "seconds", label: "Secs", initial_static_value: "00" },
  ],
  separator: " : ",
  end_behavior: { mode: "evergreen_duration", evergreen_seconds: 600, expiry_action: "show_zero" },
  tokens: {
    container_bg: "#111", box_bg: "#222", digit_color: "#fff",
    label_color: "#ccc", heading_color: "#fff", border_color: "#333",
    border_radius: 8, token_source: "preset",
  },
  diagnostics: { tier: "tier1_preset", fetch_status: "ok", detection_source: "dom", confidence: 90 },
};
const cdFragment = countdownCustomLiquid(cdModel, { scopeId: "countdown-cal5" });
const cal5Page = (barText) => `<!doctype html><html><head><meta charset="utf-8"></head><body>
<div class="announce"><p>SALE ${barText}</p>${hydScript}</div>
${cdFragment}
</body></html>`;
const browser5 = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
async function cal5Run(barText) {
  const page = await browser5.newPage();
  await page.setContent(cal5Page(barText), { waitUntil: "load" });
  await page.waitForTimeout(2600);
  const out = await page.evaluate(() => {
    const bar = document.querySelector(".announce p")?.textContent ?? "";
    const digits = [...document.querySelectorAll("[data-digit]")].map((d) => d.textContent);
    const toSec = (txt) => {
      const m = /([0-9]+) Mins ([0-9]+) Secs/.exec(txt) || /([0-9]+) Min ([0-9]+) Sec/.exec(txt);
      return m ? Number(m[1]) * 60 + Number(m[2]) : null;
    };
    return {
      barSec: toSec(bar),
      barRaw: bar,
      moduleSec: digits.length >= 2 ? Number(digits[0]) * 60 + Number(digits[1]) : null,
    };
  });
  await page.close();
  return out;
}
const same = await cal5Run("09 Mins 58 Secs");
check(
  "CAL-5: same clock — the bar adopts the module's deadline (both read the same remaining)",
  same.barSec !== null && same.moduleSec !== null && Math.abs(same.barSec - same.moduleSec) <= 1,
  `bar=${same.barSec}s module=${same.moduleSec}s raw="${same.barRaw}"`,
);
const distinct = await cal5Run("59 Mins 00 Secs");
check(
  "CAL-5: a distinct bar clock (>120s away) keeps its own deadline",
  distinct.barSec !== null && distinct.moduleSec !== null && distinct.barSec > 3000 && Math.abs(distinct.barSec - distinct.moduleSec) > 120,
  `bar=${distinct.barSec}s module=${distinct.moduleSec}s`,
);
await browser5.close();

// ---------- CAL-8: section effective paint (Build 55) ------------------
// visual.section_effective_paint (learning registry,
// docs/qa/checks.json executableChecks). RED before fix:
// on the Build 54 code this exact FeetyFirst package
// FAILED with six preserved sections at leaf ratio 0.00
// (the source's anti-print body rule lost its @media
// context in distillation and was scoped onto every
// section root). Control polarity: the current build's
// package must PASS. Sabotage polarity: forcing one
// healthy section root to the Dawn scroll-trigger shape
// (opacity 0.01 + translateY) must FAIL naming that
// section — otherwise the check is vacuous
// (VACUOUS_CHECK_REGRESSION).
{
  const appDb8 = new Database(join(root, "app.db"), { readonly: true });
  const manRow8 = appDb8
    .query("SELECT manifest_json FROM source_manifests WHERE url LIKE '%feetyfirst%'")
    .get();
  check("CAL-8 setup: FeetyFirst Vault manifest present", !!manRow8);
  if (manRow8) {
    const man8 = JSON.parse(manRow8.manifest_json);
    const payload8 = parseVaultPayload(JSON.stringify(vaultArgsFromManifest(man8).args));
    const { draft: draft8 } = draftFromVaultPayload(payload8, man8.url);
    const form8 = applyDraft(blankForm(), draft8, man8.url);
    const modules8 = modulesFromDetected(draft8.detectedSections);
    const built8 = await buildLocalPreviewFiles(
      form8,
      modules8,
      { showImageFrames: true, showVideoFrame: true },
      { sourceUrl: man8.url },
      mediaFetcher,
    );
    check("CAL-8 setup: FeetyFirst package builds", built8.ok);
    if (built8.ok) {
      const PORT8 = 4412;
      const serveAndMeasure = async (files) => {
        const byPath = new Map(files.map((f) => [f.path, f.data]));
        const server = Bun.serve({
          port: PORT8,
          fetch(req) {
            const u = new URL(req.url);
            let p = decodeURIComponent(u.pathname).replace(/^\//, "");
            if (p === "") p = "index.html";
            const data = byPath.get(p);
            if (!data) return new Response("nf", { status: 404 });
            const type = p.endsWith(".html") ? "text/html" : p.endsWith(".webp") ? "image/webp" : p.endsWith(".jpg") || p.endsWith(".jpeg") ? "image/jpeg" : p.endsWith(".png") ? "image/png" : p.endsWith(".gif") ? "image/gif" : p.endsWith(".mp4") ? "video/mp4" : "application/octet-stream";
            return new Response(data, { headers: { "Content-Type": type } });
          },
        });
        const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
        try {
          const page = await browser.newPage({ viewport: { width: 1440, height: 975 } });
          await page.goto(`http://127.0.0.1:${PORT8}/index.html`, { waitUntil: "load", timeout: 60000 }).catch(() => {});
          await page.waitForTimeout(2000);
          await page.addScriptTag({ content: "window.__measureEP = " + measureEffectivePaint.toString() });
          return await page.evaluate(() => window.__measureEP());
        } finally {
          await browser.close();
          server.stop(true);
        }
      };
      const healthy8 = await serveAndMeasure(built8.files);
      const fails8 = effectivePaintFailures(healthy8);
      check(
        "CAL-8 control: current-build FeetyFirst package passes visual.section_effective_paint",
        healthy8.length > 0 && fails8.length === 0,
        `${healthy8.length} sections, failing: ${fails8.map((f) => f.id).join(", ") || "none"}`,
      );
      const target8 = healthy8.find((x) => x.totalLeaves >= 3 && x.ratio >= 0.999);
      check("CAL-8 setup: a healthy sabotage target section exists", !!target8, target8?.id ?? "");
      if (target8) {
        const sabotagedHtml = new TextDecoder()
          .decode(built8.files.find((f) => f.path === "index.html").data)
          .replace(
            "</head>",
            `<style>[data-preserved-section="${target8.id}"], [data-source-section-id="${target8.id}"] { opacity: 0.01 !important; transform: translateY(30px); }</style></head>`,
          );
        const sabFiles = built8.files.map((f) =>
          f.path === "index.html" ? { path: f.path, data: new TextEncoder().encode(sabotagedHtml) } : f,
        );
        const sab8 = await serveAndMeasure(sabFiles);
        const sabFails8 = effectivePaintFailures(sab8);
        check(
          "CAL-8: sabotaged section (opacity 0.01 + translateY) FAILS visual.section_effective_paint by name",
          sabFails8.some((f) => f.id === target8.id),
          `failing: ${sabFails8.map((f) => f.id).join(", ") || "none"}`,
        );
      }
    }
  }
}

if (failures.length > 0) {
  console.error(`CALIBRATIONS: FAIL (${failures.length})`);
  process.exit(1);
}
console.log("CALIBRATIONS: PASS");
process.exit(0);
