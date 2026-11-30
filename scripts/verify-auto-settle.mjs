// Auto-verification settle proof (2026-11-30, job 8): a job the
// page claims while the editor is CLOSED must still reach a
// settled state once the editor opens — claim → editor opens →
// the core runs → the settle lands on the server. Job 8 expired
// silently in production because claiming (App) and running
// (EditorView) were decoupled and the settle's failure was
// swallowed. This gate reproduces the production shape against
// a stub server that hands out one job and records every
// settle call: with no bridge in the sandbox the honest outcome
// is a FAILED settle with a real reason — what matters is that
// the settle LANDS (failVerificationJob with the job's id),
// never silence. The supervisor's deadline decisions are unit-
// tested (tests/analyze-run-lifecycle.test.ts T7); this gate
// covers the claim → run → settle wiring end to end.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "..");
const build = spawnSync("bun", ["./client/build.mjs"], {
  cwd: root,
  stdio: "pipe",
  // Same driver flag verify:ui uses — the SDK refuses manual
  // builds without it.
  env: { ...process.env, HATCH_SPACES_BUILD_DRIVER: "1" },
});
if (build.status !== 0) {
  console.error("client build failed:\n" + build.stderr.toString());
  process.exit(1);
}
const dist = join(root, "client", "dist");
const draft = JSON.parse(
  readFileSync(join(root, "tests/fixtures/stepprs-draft.json"), "utf8"),
);
const MIME = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

const summary = {
  id: 48,
  url: "https://stepprs.com/products/massage",
  pageTitle: draft.productName || "Massage Insoles",
  source: "shopify-json",
  partial: false,
  // Old: the seed must stay silent; the job arrives via the
  // claim poll, not via a fresh landing.
  createdAt: "2026-11-20T08:00:00.000Z",
  previewImage: "",
  gateScore: 96,
};

const state = {
  claimServed: false,
  settles: [], // {action, jobId, reason?, reportId?}
};
const nowIso = () => new Date().toISOString();
function jobView() {
  const failed = state.settles.find((s) => s.action === "failVerificationJob");
  const done = state.settles.find((s) => s.action === "completeVerificationJob");
  return {
    id: 7,
    analysisId: 48,
    state: done ? "reported" : failed ? "failed" : "claimed",
    reportId: done ? done.reportId : null,
    failReason: failed ? failed.reason : "",
    createdAt: nowIso(),
    claimedAt: nowIso(),
    expiresAt: nowIso(),
  };
}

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
    case "claimVerificationJobFromPage":
      if (!state.claimServed) {
        state.claimServed = true;
        return { job: { id: 7, analysisId: 48 }, error: null };
      }
      return { job: null, error: null };
    case "listVerificationJobs":
      return { jobs: [] };
    case "getVerificationJob":
      return { job: jobView() };
    case "completeVerificationJob":
      state.settles.push({
        action,
        jobId: args?.jobId,
        reportId: args?.reportId,
      });
      return { ok: true };
    case "failVerificationJob":
      state.settles.push({ action, jobId: args?.jobId, reason: args?.reason });
      return { ok: true };
    case "getVerificationReport":
      return { report: null };
    case "saveVerificationReport":
      return { id: 900 };
    case "listSnapshots":
      return { snapshots: [] };
    case "getSourceBehaviorManifest":
      return { manifest: null };
    default:
      return null;
  }
}

const port = 4500 + (process.pid % 400);
const server = Bun.serve({
  port,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname.endsWith("/actions") && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const data = actionData(String(body.action ?? ""), body.args ?? {});
      if (data === null) return new Response("not stubbed", { status: 404 });
      return Response.json({ data });
    }
    let path = url.pathname;
    if (path === "/" || path === "") path = "/index.html";
    const file = Bun.file(join(dist, path));
    if (await file.exists()) {
      return new Response(file, {
        headers: { "content-type": MIME[extname(path)] ?? "application/octet-stream" },
      });
    }
    return new Response(Bun.file(join(dist, "index.html")), {
      headers: { "content-type": "text/html" },
    });
  },
});

const failures = [];
const check = (name, ok) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) failures.push(name);
};

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${port}/`, {
    waitUntil: "domcontentloaded",
  });
  // The claim poll fires on mount: the job is claimed while the
  // editor is still closed (the production hole's starting
  // state).
  await page.waitForTimeout(2500);
  check("page claimed job 7 while the editor was closed", state.claimServed);
  check(
    "no settle before the editor opens (job waits, claimed)",
    state.settles.length === 0,
  );
  // Open the editor: the App may already have opened it for the
  // claimed job; otherwise the card click does.
  let editorOpen = (await page.locator("[data-rail-node]").count()) > 0;
  if (!editorOpen) {
    await page
      .getByRole("button", { name: /Mở bản clone .* trong editor/ })
      .first()
      .click();
    try {
      await page.waitForSelector("[data-rail-node]", { timeout: 15000 });
      editorOpen = true;
    } catch {}
  }
  check("editor opened for the claimed job's analysis", editorOpen);
  // The auto run starts, finds no bridge in the sandbox, and
  // must settle the job as failed with an honest reason.
  let settled = false;
  for (let i = 0; i < 45 && !settled; i++) {
    settled = state.settles.length > 0;
    if (!settled) await page.waitForTimeout(1000);
  }
  check("the auto run settled the job on the server", settled);
  const s = state.settles[0] ?? {};
  check("settle carries job id 7", s.jobId === 7);
  check(
    "settle is the honest offline failure (failVerificationJob with a reason)",
    s.action === "failVerificationJob" &&
      typeof s.reason === "string" &&
      s.reason.length > 0,
  );
  // The stub records the settle when the request lands; the
  // panel note is painted by the App a tick after the settle
  // call returns. Poll for the note instead of reading the body
  // once — a single read races the render (seen 2026-11-30 on a
  // fast standalone run: settle observed, note not yet painted).
  let noteSeen = false;
  for (let i = 0; i < 15 && !noteSeen; i++) {
    const bodyText = await page.locator("body").innerText();
    noteSeen = bodyText.includes("không đo được");
    if (!noteSeen) await page.waitForTimeout(1000);
  }
  check(
    "panel note reports the settled failure, not silence",
    noteSeen,
  );
  await page.close();
} finally {
  await browser.close();
}

// The stub server above keeps the event loop alive on its own
// (Bun.serve never drains), so the script must stop it and exit
// explicitly — without this the gate printed PASS and then hung
// forever, silently blocking every later gate in the chain
// (found 2026-11-30 when the full chain timed out behind it).
server.stop(true);
if (failures.length) {
  console.log(`AUTO SETTLE PROOF: FAIL (${failures.length})`);
  process.exit(1);
}
console.log("AUTO SETTLE PROOF: PASS");
process.exit(0);
