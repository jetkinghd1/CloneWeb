// Verification probe — REAL EXECUTION proof (2026-11-28).
//
// The probe is a self-contained function serialized OUT of the
// app bundle and injected into a bridge-served page. Two failure
// classes hid from every unit test because bun runs the TS source
// while production runs the COMPILLED bundle in a different
// document:
//   1. The Muse Spaces compiler rewrites setAttribute into
//      __tunnel.setAttr(...); that global exists only in the app
//      document, so the probe's video/countdown marking calls
//      threw "__tunnel is not defined" in the verify page — first
//      masquerading as four "element not present" verdicts, then
//      (after step isolation) as probe_error on exactly the two
//      time-based steps (user's machine, builds 2–3).
//   2. The price sampler regexed body prose, flagging the
//      source's own verbatim bundle caption ("Save $22 + FREE
//      eBook") as a price-format defect.
// This gate builds the REAL verification package from the locked
// production-shaped draft-77 fixture, applies the compiler's
// rewrite to the injected probe script (any surviving attribute
// call becomes a call on an undefined global and must blow up),
// serves it bridge-style, executes it in Chromium, and asserts
// the time-based steps return real measurements and the computed
// report passes videos / countdown / prices.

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
import {
  computeVerificationReport,
  priceStringMatchesFormat,
} from "../client/src/verification.ts";

const root = join(import.meta.dir, "..");
const draft = JSON.parse(
  readFileSync(join(root, "tests", "fixtures", "stepprs-draft-77.json"), "utf8"),
);
const SOURCE_URL = "https://stepprs.com/products/massage";
const PORT = 4399;
const BASE = `http://127.0.0.1:${PORT}`;

const idx = new Database(join(root, "blobs", "index.sqlite"), {
  readonly: true,
});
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

const failures = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(name);
}

// --- build the package -------------------------------------------------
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
const pkg = buildVerificationFiles(built.files, "verify-probe-gate", BASE);
const byPath = new Map(pkg.map((f) => [f.path, f.data]));

// Simulate the Spaces compiler rewrite INSIDE the probe script:
// every attribute call becomes a call on an undefined shell
// global, exactly the production failure shape. A probe that
// contains no such call is untouched by the simulation.
let indexHtml = new TextDecoder().decode(byPath.get("index.html"));
const probeChunk = indexHtml
  .split(/(<script[^>]*>)/)
  .map((part) =>
    part.includes("stepErrors")
      ? part.replaceAll(".setAttribute(", ".__CSP_TUNNEL__.setAttr(")
      : part,
  )
  .join("");
indexHtml = probeChunk;
byPath.set("index.html", new TextEncoder().encode(indexHtml));

// --- serve bridge-style + capture telemetry ----------------------------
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

const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox"],
});
try {
  const page = await browser.newPage();
  await page.goto(`${BASE}/verify/?run=verify-probe-gate`, {
    waitUntil: "load",
    timeout: 30000,
  });
  const deadline = Date.now() + 30000;
  while (!telemetryBody && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 250));
  }
} finally {
  await browser.close();
  server.stop(true);
}

check("telemetry received from the executed probe", !!telemetryBody);
const t = telemetryBody?.telemetry ?? {};
check(
  "probeError is empty",
  !t.probeError,
  t.probeError ? String(t.probeError) : "",
);
const stepErrs = t.stepErrors ?? {};
check(
  "no stepErrors (the tunnel class is locked)",
  Object.keys(stepErrs).length === 0,
  Object.entries(stepErrs)
    .map(([k, v]) => `${k}: ${v}`)
    .join(" | "),
);
check(
  "videos measured, ambient playing",
  Array.isArray(t.videos) &&
    t.videos.length > 0 &&
    t.videos.some((v) => v.isPlaying),
  `${t.videos?.length ?? 0} videos, playing: ${t.videos?.filter((v) => v.isPlaying).length ?? 0}`,
);
check(
  "countdown present and ticking",
  t.countdown?.present === true && t.countdown?.ticking === true,
  `“${t.countdown?.textAt0 ?? ""}” → “${t.countdown?.textAt1200 ?? ""}”`,
);
const fmt = draft.priceFormat;
const samples = t.priceSamples ?? [];
check(
  "price samples are price values in the source format",
  samples.length > 0 &&
    samples.every((s) => priceStringMatchesFormat(s, fmt)),
  samples.join(" · "),
);
check(
  "the verbatim caption amount is not sampled as a price",
  !samples.includes("$22") && samples.includes("$22.00"),
  samples.join(" · "),
);

// The favicon-404 class (2026-11-30, report 102): the verify
// page carried no <link rel="icon">, so Chrome requested
// /favicon.ico from the bridge origin; a stale bridge 404s it
// and the probe's failed-request collector counts any >=400
// resource — the "requests" check failed on a request that is
// not media at all. This stub server 404s unknown paths just
// like a stale bridge, so the assertion below bites exactly
// when the page lets the favicon request happen.
check(
  "no failed requests (no favicon 404, no broken media)",
  Array.isArray(t.failedRequests) && t.failedRequests.length === 0,
  (t.failedRequests ?? []).join(" | "),
);

const report = computeVerificationReport({
  runId: "verify-probe-gate",
  analysisId: 77,
  sourceUrl: SOURCE_URL,
  bridgeOnline: true,
  telemetry: t,
  manifest: null,
  expected: {
    currency: draft.currency || "USD",
    priceFormat: fmt,
    hasCountdown: !!draft.hasCountdown,
    countdownSlotOnly: false,
    hydrationRequired: false,
  },
});
for (const id of ["videos", "countdown", "prices", "requests"]) {
  const c = report.checks.find((x) => x.id === id);
  check(
    `report check ${id} is VERIFIED_PASS`,
    c?.state === "VERIFIED_PASS",
    c ? `${c.state}${c.reason ? ` (${c.reason})` : ""} — ${c.evidence ?? ""}` : "missing",
  );
}

if (failures.length > 0) {
  console.error(`PROBE SURFACE PROOF: FAIL (${failures.length})`);
  process.exit(1);
}
console.log("PROBE SURFACE PROOF: PASS");
