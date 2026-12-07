// Build 53 (Carbon A): the execution-witness Vault
// differential — the exit gate for a Fixer handoff.
// For every fix in the build, run the UNMOCKED pipeline
// on the stored Vault captures (capture -> enrich ->
// extract -> render -> verify) and assert two numbers:
//   (1) branchHitCount > 0 on the modified production
//       code path (an inert fix fails here immediately);
//   (2) the exact check that FAILed in the defect ledger
//       flips on the intact Vault payload.
// Synthetic unit tests stay the inner loop; this script
// is the handoff gate. Run: bun scripts/verify-vault-differential.mjs
import { Database } from "bun:sqlite";
import { chromium } from "playwright";
import { vaultArgsFromManifest } from "../client/src/vault-contract.ts";
import { parseVaultPayload, draftFromVaultPayload, deriveBuyBoxSlide, deriveFooterNewsPads } from "../server/src/actions.ts";
import { blankForm, applyDraft, modulesFromDetected } from "../client/src/clone-shared.ts";
import { buildLocalPreviewFiles } from "../client/src/shopify-export.ts";
import { measureRoleBoxes, diffRoleBoxes, validateReportAccounting, evaluateRoleBoxGeometry } from "../client/src/rolebox.ts";
import { deriveRoleBoxesFromGeometry } from "../client/src/geometry-adapter.ts";
import { deriveManifestFields, computeVerificationReport } from "../client/src/verification.ts";
import { bakePreservedSections } from "../server/src/baking.ts";
import { measureEffectivePaint, effectivePaintFailures } from "../client/src/effective-paint.ts";

const db = new Database("app.db", { readonly: true });
const manifestOf = (pat) =>
  JSON.parse(db.query("SELECT manifest_json FROM source_manifests WHERE url LIKE ?").get(pat).manifest_json);
const draftOf = (man, url) => {
  const conv = vaultArgsFromManifest(man);
  if ("violation" in conv) throw new Error("vault conversion refused for " + url);
  const payload = parseVaultPayload(JSON.stringify(conv.args));
  if (!payload) throw new Error("payload parse failed for " + url);
  const { draft } = draftFromVaultPayload(payload, url);
  // Build 56 (witness fidelity): apply the SAME post-build
  // enrichments the production buildDraftFromVault action
  // applies, so the witness measures the draft production
  // actually ships (measured buy-box slide + footer
  // newsletter pads) instead of the raw payload draft.
  if (!draft.buyBoxSlide) {
    try { draft.buyBoxSlide = deriveBuyBoxSlide(payload.elementGeometryMap ?? []); } catch { draft.buyBoxSlide = null; }
  }
  if (draft.footerSplitSections && !draft.footerNewsPads) {
    try { draft.footerNewsPads = deriveFooterNewsPads(payload.elementGeometryMap ?? [], draft.footerNewsletter ?? ""); } catch { draft.footerNewsPads = null; }
  }
  return draft;
};

let failures = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? "PASS" : "FAIL"} · ${name} · ${detail}`);
  if (!ok) failures++;
};

// ------------------------------------------------------------------
// Fix B53-A1 (rem resolution): branch hits on all four
// captures + the traced Stepprs section flips FAIL->PASS.
// ------------------------------------------------------------------
const pages = [
  ["%stepprs%", "https://stepprs.com/products/massage"],
  ["%feetyfirst%", "https://feetyfirst.com/products/cloud-insoles"],
  ["%cloudsole%", "https://shopcloudsole.com/products/cloudsole-insoles"],
  ["%steppillow%", "https://steppillow.com/products/steppillow-insoles"],
];
const drafts = {};
for (const [pat, url] of pages) {
  const draft = draftOf(manifestOf(pat), url);
  drafts[pat] = draft;
  const hits = (draft.preservedSections ?? []).reduce((n, p) => n + (p.remHits ?? 0), 0);
  check(
    `B53-A1 branch hits ${pat}`,
    hits > 0 && draft.documentContext?.rootFontSizePx === 10,
    `remHits total ${hits} · root ${draft.documentContext?.rootFontSizePx}px`,
  );
}

{
  const man = manifestOf("%stepprs%");
  const draft = drafts["%stepprs%"];
  const srcBoxes = deriveRoleBoxesFromGeometry(man.rawV2.elementGeometryMap, man.rawV2.viewport?.w ?? 1440);
  const form = applyDraft(blankForm(), draft, pages[0][1]);
  const modules = modulesFromDetected(draft.detectedSections);
  const fetcher = async (u) => {
    const r = await fetch(u);
    if (!r.ok) throw new Error("http " + r.status);
    return new Uint8Array(await r.arrayBuffer());
  };
  const built = await buildLocalPreviewFiles(form, modules, { showImageFrames: true, showVideoFrame: true }, { sourceUrl: pages[0][1] }, fetcher);
  if (!built.ok) {
    check("B53-A1 traced-section flip", false, "package build failed: " + (built.errors ?? []).join("; ").slice(0, 160));
  } else {
    const byPath = new Map(built.files.map((f) => [f.path, f.data]));
    const server = Bun.serve({
      port: 4995,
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
    const page = await browser.newPage({ viewport: { width: 1662, height: 975 } });
    await page.goto("http://127.0.0.1:4995/index.html", { waitUntil: "load", timeout: 120000 }).catch(() => {});
    await page.waitForTimeout(2500);
    await page.addScriptTag({ content: `window.__measure = ${measureRoleBoxes.toString()};` });
    const cloneBoxes = await page.evaluate(() => window.__measure(document));
    await browser.close();
    server.stop();
    const diffs = diffRoleBoxes(srcBoxes, cloneBoxes);
    const srcExpert = srcBoxes.find((b) => b.key === "b77c41b0");
    const badExpert = diffs.filter((d) => d.key === "b77c41b0" && (d.status === "fail" || d.status === "missing_clone"));
    check(
      "B53-A1 traced-section flip (report 170: moduleBox+heading FAIL)",
      !!srcExpert && badExpert.length === 0,
      `expert section bad predicates now: ${badExpert.length} (${badExpert.map((d) => d.role).join(",") || "none"})`,
    );
    const varHits = (draft.preservedSections ?? []).reduce((n, p) => n + (p.rootVarHits ?? 0), 0);
    check(
      "Carbon (ii) referenced-vars branch hits (Stepprs)",
      varHits > 0,
      `scoped vars emitted across sections: ${varHits} · expert section: ${(draft.preservedSections ?? []).find((p) => p.html.includes("testimonials_FxEfpK"))?.rootVarHits ?? 0}`,
    );
    const passKeys = new Set(srcBoxes.map((b) => b.key));
    for (const d of diffs) if (d.status === "fail" || d.status === "missing_clone" || d.status === "unpaired") passKeys.delete(d.key);
    console.log(`INFO · Stepprs geometry on the fresh Build 53 package: ${passKeys.size}/${srcBoxes.length} modules PASS (report 170 baseline: 0 enumerated PASS)`);

    // --------------------------------------------------------------
    // Fix (D) persistence: the same measurement, run through
    // computeVerificationReport, must persist every verdict.
    // --------------------------------------------------------------
    const telemetry = {
      url: "http://127.0.0.1:4995/",
      capturedAt: new Date().toISOString(),
      images: { total: 0, broken: [] },
      videos: [],
      countdown: { present: false, slotOnly: false, textAt0: "", textAt1200: "", ticking: false },
      gallery: { present: false, slideCount: 0, activeBefore: 0, activeAfter: 0, mediaBefore: "", mediaAfter: "", clickChangesMedia: false },
      accordion: { present: false, itemCount: 0, openBefore: false, openAfter: false, clickChangesState: false, regions: [] },
      bundleTotal: { present: false, visible: false, text: "", totalPrice: "", tierPrice: "", matchesTier: false },
      interactionSweep: { total: 0, dead: 0, controls: [] },
      consoleErrors: [],
      failedRequests: [],
      priceSamples: [],
      marqueePresent: false,
      overflowX: { px: 0, widest: "" },
      rawTokenLeaks: 0,
      tofuGlyphs: 0,
      roleBoxes: cloneBoxes,
    };
    const enriched = deriveManifestFields(man);
    const report = computeVerificationReport({
      runId: "witness-b53",
      analysisId: 1,
      sourceUrl: pages[0][1],
      bridgeOnline: true,
      telemetry,
      manifest: enriched,
      expected: { currency: "USD", hasCountdown: false, countdownSlotOnly: false, hydrationRequired: false, bundleShowTotal: false },
    });
    check(
      "Carbon D persistence (100% verdicts, accounting reconciles)",
      (report.moduleVerdicts?.length ?? 0) === (report.accounting?.totalSourceSections ?? -1) &&
        validateReportAccounting(report) === null,
      `moduleVerdicts ${report.moduleVerdicts?.length} · total ${report.accounting?.totalSourceSections} · passed ${report.accounting?.passed} failed ${report.accounting?.failed}`,
    );
  }
}

// ------------------------------------------------------------------
// Fix (iii) zoning derivation: the FeetyFirst source FAQ
// distribution flips from unmeasured (0 regions) to
// measured (faq 6) on the intact Vault payload.
// ------------------------------------------------------------------
{
  const man = manifestOf("%feetyfirst%");
  const stored = man.accordions?.regions ?? [];
  const enriched = deriveManifestFields(man);
  const faq = (enriched?.accordions?.regions ?? []).find((r) => r.kind === "faq");
  check(
    "Carbon iii zoning branch (stored regions [] -> derived faq region)",
    stored.length === 0 && faq?.count === 6 && faq?.headingFaq === true,
    `stored ${stored.length} regions · derived faq count ${faq?.count} headingFaq ${faq?.headingFaq}`,
  );
}


// ------------------------------------------------------------------
// Build 54 (A1/A2): base-rule branch hits on all four
// captures + the per-page geometry verdict diff against
// the Build 53 Stage-3 batch (reports 173–176). This is
// the kill-switch instrument: Carbon's rule fires when,
// with A1+A2 in, the static pass rate stays <70% AND the
// traces point to non-local causes.
// ------------------------------------------------------------------
{
  const REPORT_OF = { "%stepprs%": 173, "%cloudsole%": 174, "%feetyfirst%": 175, "%steppillow%": 176 };
  let port = 4996;
  let eligNow = 0;
  let passNow = 0;
  for (const [pat, url] of pages) {
    const man = manifestOf(pat);
    const draft = drafts[pat];
    const baseHits = (draft.preservedSections ?? []).reduce((n, p) => n + (p.baseHits ?? 0), 0);
    check(`B54-A1 base-rule branch hits ${pat}`, baseHits > 0, `baseHits total ${baseHits}`);
    const storedRow = db.query("SELECT report_json FROM verification_reports WHERE id = ?").get(REPORT_OF[pat]);
    const storedVerdicts = new Map((JSON.parse(storedRow.report_json).moduleVerdicts ?? []).map((v) => [v.key, v.verdict]));
    const srcBoxes = deriveRoleBoxesFromGeometry(man.rawV2.elementGeometryMap, man.rawV2.viewport?.w ?? 1440);
    const form = applyDraft(blankForm(), draft, url);
    const modules = modulesFromDetected(draft.detectedSections);
    const fetcher = async (u) => {
      const r = await fetch(u);
      if (!r.ok) throw new Error("http " + r.status);
      return new Uint8Array(await r.arrayBuffer());
    };
    const built = await buildLocalPreviewFiles(form, modules, { showImageFrames: true, showVideoFrame: true }, { sourceUrl: url }, fetcher);
    if (!built.ok) {
      check(`B54 verdict diff ${pat}`, false, "package build failed: " + (built.errors ?? []).join("; ").slice(0, 160));
      continue;
    }
    const byPath = new Map(built.files.map((f) => [f.path, f.data]));
    const myPort = port++;
    const server = Bun.serve({
      port: myPort,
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
    const pg = await browser.newPage({ viewport: { width: man.rawV2.viewport?.w ?? 1440, height: man.rawV2.viewport?.h ?? 975 } });
    await pg.goto(`http://127.0.0.1:${myPort}/index.html`, { waitUntil: "load", timeout: 120000 }).catch(() => {});
    await pg.waitForTimeout(2500);
    await pg.addScriptTag({ content: `window.__measure = ${measureRoleBoxes.toString()};` });
    const cloneBoxes = await pg.evaluate(() => window.__measure(document));
    await browser.close();
    server.stop();
    // Build 59 (WS1): the witness is a local CLI caller of
    // the SAME evaluator the formal report uses — verdicts
    // and the eligibility filter (denominator lock) come
    // from evaluateRoleBoxGeometry, never a local
    // re-derivation; stored verdicts remain only the
    // flip/regression baseline.
    const evaluation = evaluateRoleBoxGeometry(srcBoxes, cloneBoxes, man.rawV2.elementGeometryMap ?? []);
    const verdictNow = new Map(evaluation.records.map((r) => [r.key, r.verdict]));
    const flips = [];
    const regressions = [];
    let elig = 0;
    let passed = 0;
    for (const b of srcBoxes) {
      const was = storedVerdicts.get(b.key) ?? "ABSENT";
      const now = verdictNow.get(b.key) ?? "ABSENT";
      if (now === "EXEMPT") continue;
      elig++;
      if (now === "PASS") passed++;
      if (was !== "PASS" && now === "PASS") flips.push(b.key);
      if (was === "PASS" && now !== "PASS") regressions.push(b.key);
    }
    eligNow += elig;
    passNow += passed;
    console.log(`INFO · B54 geometry ${pat}: eligible ${elig} · PASS now ${passed} (report ${REPORT_OF[pat]} baseline in stored verdicts) · flips FAIL->PASS: ${flips.join(", ") || "none"} · regressions: ${regressions.join(", ") || "none"}`);
    check(`B54 no geometry regressions ${pat}`, regressions.length === 0, regressions.join(", ") || "none");
  }
  console.log(`INFO · B54 static pass rate (A1 in, A2 pending): ${passNow}/${eligNow} = ${eligNow ? Math.round((100 * passNow) / eligNow) : 0}% (kill-switch threshold 70%)`);
}

// ------------------------------------------------------------------
// Build 55: Dual-Viewport Structural Baking + reveal
// neutralization + effective paint. Drafts are baked from
// the SAME Vault payloads (no recapture), packages rebuilt,
// and geometry is counted with the B54 block's method
// against the latest formal baseline per page (Build 54
// Stage-3 reports 179/180 for Steppillow/FeetyFirst; the
// Build 53 batch 173/174 for Stepprs/CloudSole, whose
// Build 54 re-runs were still pending on Main's side).
// ------------------------------------------------------------------
{
  const REPORT_OF = { "%stepprs%": 173, "%cloudsole%": 174, "%feetyfirst%": 180, "%steppillow%": 179 };
  let port = 4981;
  let eligNow = 0;
  let passNow = 0;
  for (const [pat, url] of pages) {
    const man = manifestOf(pat);
    const draft = drafts[pat];
    const conv = vaultArgsFromManifest(man);
    const payload = parseVaultPayload(JSON.stringify(conv.args));
    const baked = await bakePreservedSections({
      renderedHtml: payload.renderedHtml,
      cssBundle: payload.cssBundle,
      sections: (draft.preservedSections ?? []).map((p) => ({ id: p.id, sourceSectionId: p.sourceSectionId, html: p.html })),
      geometryMap: payload.elementGeometryMap ?? [],
    });
    const byId = new Map(baked.map((b) => [b.sectionId, b]));
    for (const p of draft.preservedSections ?? []) {
      const b = byId.get(p.id);
      if (!b) continue;
      p.bakedCss = b.bakedCss;
      p.bakeHits = b.bakeHits;
      p.neutralizedCount = b.neutralizedCount;
    }
    const bakeHits = baked.reduce((n, b) => n + b.bakeHits, 0);
    const neutralized = baked.reduce((n, b) => n + b.neutralizedCount, 0);
    check(
      `B55 baking branch hits ${pat}`,
      baked.length > 0 && bakeHits > 0,
      `baked ${baked.length}/${(draft.preservedSections ?? []).length} sections · bakeHits ${bakeHits} · neutralized ${neutralized}`,
    );
    const storedRow = db.query("SELECT report_json FROM verification_reports WHERE id = ?").get(REPORT_OF[pat]);
    const storedVerdicts = new Map((JSON.parse(storedRow.report_json).moduleVerdicts ?? []).map((v) => [v.key, v.verdict]));
    const raw = man.rawV2 ?? man;
    const srcBoxes = deriveRoleBoxesFromGeometry(raw.elementGeometryMap, raw.viewport?.w ?? 1440);
    const form = applyDraft(blankForm(), draft, url);
    const modules = modulesFromDetected(draft.detectedSections);
    const fetcher = async (u) => {
      const r = await fetch(u);
      if (!r.ok) throw new Error("http " + r.status);
      return new Uint8Array(await r.arrayBuffer());
    };
    const built = await buildLocalPreviewFiles(form, modules, { showImageFrames: true, showVideoFrame: true }, { sourceUrl: url }, fetcher);
    if (!built.ok) {
      check(`B55 package ${pat}`, false, "package build failed: " + (built.errors ?? []).join("; ").slice(0, 160));
      continue;
    }
    const byPath = new Map(built.files.map((f) => [f.path, f.data]));
    const myPort = port++;
    const server = Bun.serve({
      port: myPort,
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
    const pg = await browser.newPage({ viewport: { width: raw.viewport?.w ?? 1440, height: raw.viewport?.h ?? 975 } });
    await pg.goto(`http://127.0.0.1:${myPort}/index.html`, { waitUntil: "load", timeout: 120000 }).catch(() => {});
    await pg.waitForTimeout(2500);
    await pg.addScriptTag({ content: `window.__measure = ${measureRoleBoxes.toString()}; window.__measureEP = ${measureEffectivePaint.toString()};` });
    const cloneBoxes = await pg.evaluate(() => window.__measure(document));
    const paint = await pg.evaluate(() => window.__measureEP());
    const shellDupes = await pg.evaluate(() => {
      const counts = new Map();
      for (const el of document.querySelectorAll("[data-source-section-id]")) {
        const id = el.getAttribute("data-source-section-id");
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      return [...counts.entries()].filter(([, n]) => n > 1).map(([id]) => id);
    });
    await browser.close();
    server.stop();
    check(`B55 one shell per source section ${pat}`, shellDupes.length === 0, shellDupes.join(", ") || "all unique");
    const paintFails = effectivePaintFailures(paint);
    console.log(`INFO · B55 effective paint ${pat}: failing sections ${paintFails.length} (${paintFails.map((f) => `${f.id}@${f.ratio.toFixed(2)}`).join(", ") || "none"})`);
    if (pat === "%feetyfirst%") {
      check("B55 FeetyFirst unpainted sections 6/10 -> 0", paintFails.length === 0, `${paintFails.length} failing`);
    }
    // Build 59 (WS1): same shared evaluator as the B54
    // block and the formal report (denominator lock).
    const evaluation = evaluateRoleBoxGeometry(srcBoxes, cloneBoxes, raw.elementGeometryMap ?? []);
    const verdictNow = new Map(evaluation.records.map((r) => [r.key, r.verdict]));
    const flips = [];
    const regressions = [];
    let elig = 0;
    let passed = 0;
    for (const b of srcBoxes) {
      const was = storedVerdicts.get(b.key) ?? "ABSENT";
      const now = verdictNow.get(b.key) ?? "ABSENT";
      if (now === "EXEMPT") continue;
      elig++;
      if (now === "PASS") passed++;
      if (was !== "PASS" && now === "PASS") flips.push(b.key);
      if (was === "PASS" && now !== "PASS") regressions.push(b.key);
    }
    eligNow += elig;
    passNow += passed;
    console.log(`INFO · B55 geometry ${pat}: eligible ${elig} · PASS now ${passed} (report ${REPORT_OF[pat]} baseline) · flips FAIL->PASS: ${flips.join(", ") || "none"} · regressions: ${regressions.join(", ") || "none"}`);
    check(`B55 no geometry regressions ${pat}`, regressions.length === 0, regressions.join(", ") || "none");
  }
  console.log(`INFO · B55 static pass rate (baking in): ${passNow}/${eligNow} = ${eligNow ? Math.round((100 * passNow) / eligNow) : 0}%`);
}

console.log(failures === 0 ? "WITNESS: ALL CHECKS PASS" : `WITNESS: ${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
