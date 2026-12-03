// Build 48 — vault round 2 regression proofs (reports 140's
// clean-evidence failures + the end-of-session lifecycle gaps).
//
// B1 section order on the vault path (flip credit + domIndex
//    stamps + sectionDomOrder + renderer interleave + gate
//    re-base), B2 role-box aggregation across segmentation
//    mismatch, B3 buy-box-scoped gallery capture, B4 unit-pair
//    countdown observation, B5 captured-CTA anchor wiring,
//    B6 template-token neutralization + named leak evidence,
//    B7 card fingerprints keyed by media identity, B8 named
//    overflow evidence + clip guards, B9 stale-capture /
//    stale-verdict lifecycle, B10 sync outcome guarantee +
//    dashboard draft identity.
import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { eq } from "drizzle-orm";
import { readdirSync, readFileSync } from "node:fs";
import {
  Actions,
  buildDeterministicDraft,
  VERDICT_CONTRACT,
} from "../server/src/actions";
import * as schema from "../server/src/schema";
import {
  applyDraft,
  blankForm,
  type CloneForm,
  type ModuleState,
} from "../client/src/clone-shared";
import {
  buildPreviewHtml,
  finalizePreservedHtml,
  genericBlocksHtml,
  neutralizeTemplateTokens,
  preservedOverflowGuardCss,
  CSP_PAGE_OPEN,
  wireCapturedCtas,
} from "../client/src/export";
import { buildShopifyProject } from "../client/src/shopify-export";
import { diffRoleBoxes, roleboxHeadingHash, type RoleBoxSection } from "../client/src/rolebox";
import {
  computeVerificationReport,
  evaluateP0Blockers,
} from "../client/src/verification";
import { deriveVideosScopedFromGeometry } from "../client/src/geometry-adapter";
import { vaultArgsFromManifest } from "../client/src/vault-contract";
import { evaluateVaultCloneability } from "../server/src/actions";

const captureSrc = readFileSync("tools/chrome-companion/capture.js", "utf8");
const swSrc = readFileSync("tools/chrome-companion/sw.js", "utf8");
const probeSrc = readFileSync("client/src/verification-probe.ts", "utf8");
const appSrc = readFileSync("client/src/App.tsx", "utf8");
const autopilotSrc = readFileSync("client/src/autopilot.tsx", "utf8");

describe("Build 48 · B1 — section order on the vault path", () => {
  const html = readFileSync("tests/fixtures/stepprs-massage.html", "utf8");
  const url = "https://stepprs.com/products/massage";
  const { draft } = buildDeterministicDraft(html, url, "Massage Insoles");

  test("flip modules earn domIndex keys (ugc/stats/expert/ebook/comparison)", () => {
    const dom = (draft.sectionDomOrder ?? {}) as Record<string, number>;
    for (const id of ["use_cases", "ugc", "stats", "comparison", "expert", "ebook"]) {
      expect(typeof dom[id]).toBe("number");
    }
    // Source DOM order on the fixture: use_cases < ugc < stats
    // < comparison < expert < ebook.
    expect(dom["use_cases"]!).toBeLessThan(dom["ugc"]!);
    expect(dom["ugc"]!).toBeLessThan(dom["stats"]!);
    expect(dom["stats"]!).toBeLessThan(dom["comparison"]!);
    expect(dom["comparison"]!).toBeLessThan(dom["expert"]!);
    expect(dom["expert"]!).toBeLessThan(dom["ebook"]!);
  });

  test("preserved sections and generic blocks carry domIndex stamps", () => {
    const form = applyDraft(blankForm(), draft as never, url);
    const byRegion = new Map((form.preservedSections ?? []).map((p) => [p.regionId, p.domIndex]));
    expect(byRegion.get("region-44")).toBe(23); // Improve Posture
    expect(byRegion.get("region-48")).toBe(27); // ugc
    expect(byRegion.get("region-59")).toBe(38); // expert
    for (const g of form.genericBlocks ?? []) {
      expect(typeof g.domIndex).toBe("number");
    }
  });

  test("the rendered preview interleaves the captured flow in DOM order", () => {
    const form = applyDraft(blankForm(), draft as never, url);
    const modules = (draft.detectedSections as string[]).map((id) => ({
      id,
      enabled: true,
    })) as ModuleState[];
    const out = buildPreviewHtml(form, modules, {});
    const pos = (needle: string) => out.indexOf(needle);
    // region-44 (Improve Posture, dom 23) precedes use_cases'
    // section (dom 24); region-54 (dom 33) sits between ugc
    // (27) and stats (35); the tail flow stays ascending.
    expect(pos("region-44")).toBeGreaterThan(0);
    expect(pos("region-44")).toBeLessThan(pos('data-csp-module="use_cases"'));
    expect(pos("region-54")).toBeGreaterThan(pos('data-csp-module="ugc"'));
    expect(pos("region-54")).toBeLessThan(pos('data-csp-module="stats"'));
    expect(pos("region-61")).toBeLessThan(pos("region-62"));
    expect(pos("region-62")).toBeLessThan(pos("generic-region-65"));
    expect(pos("generic-region-65")).toBeLessThan(pos("region-67"));
  });

  test("counterfactual: interleave follows domIndex, not module/capture order", () => {
    const form = blankForm();
    form.sectionDomOrder = { generic_block: 0 };
    form.preservedSections = [
      {
        id: "sec-late",
        regionId: "r-late",
        label: "Late",
        order: 1,
        basis: "test",
        domIndex: 9,
        html: `<div><h2>LATE-SECTION</h2></div>`,
        css: "",
        settings: [],
        blocks: [],
        animations: [],
      },
      {
        id: "sec-early",
        regionId: "r-early",
        label: "Early",
        order: 2,
        basis: "test",
        domIndex: 4,
        html: `<div><h2>EARLY-SECTION</h2></div>`,
        css: "",
        settings: [],
        blocks: [],
        animations: [],
      },
    ] as CloneForm["preservedSections"];
    const modules = [
      { id: "generic_block", enabled: true },
      { id: "footer", enabled: true },
    ] as ModuleState[];
    const out = buildPreviewHtml(form, modules, {});
    expect(out.indexOf("EARLY-SECTION")).toBeGreaterThan(0);
    expect(out.indexOf("EARLY-SECTION")).toBeLessThan(out.indexOf("LATE-SECTION"));
  });

  test("legacy drafts (no sectionDomOrder) keep the bucket rendering", () => {
    const form = blankForm();
    form.preservedSections = [
      {
        id: "sec-a",
        regionId: "r-a",
        label: "A",
        order: 1,
        basis: "test",
        html: `<div><h2>BUCKET-SECTION</h2></div>`,
        css: "",
        settings: [],
        blocks: [],
        animations: [],
      },
    ] as CloneForm["preservedSections"];
    const html = genericBlocksHtml(form);
    expect(html).toContain("BUCKET-SECTION");
  });

  test("the Shopify export interleaves preserved sections by domIndex", () => {
    const form = applyDraft(blankForm(), draft as never, url);
    const modules = (draft.detectedSections as string[]).map((id) => ({
      id,
      enabled: true,
    })) as ModuleState[];
    const project = buildShopifyProject(form, modules, {});
    const order = (project.template["order"] as string[]) ?? [];
    const idx = (k: string) => order.findIndex((x) => x.includes(k));
    // Flipped modules export AS their preserved sections
    // (region-45 = use_cases, region-48 = ugc, region-56 =
    // stats): the flow sections interleave among them in
    // DOM order, not bucket order.
    expect(idx("preserved_sec-region-44")).toBeGreaterThan(-1);
    expect(idx("preserved_sec-region-44")).toBeLessThan(idx("preserved_sec-region-45"));
    expect(idx("preserved_sec-region-54")).toBeLessThan(idx("preserved_sec-region-56"));
    expect(idx("preserved_sec-region-54")).toBeGreaterThan(idx("preserved_sec-region-48"));
    expect(idx("preserved_sec-region-61")).toBeLessThan(idx("preserved_sec-region-62"));
    expect(idx("preserved_sec-region-62")).toBeLessThan(idx("preserved_sec-region-67"));
  });
});

describe("Build 48 · B2 — role-box aggregation by source-section identity (Carbon Q1)", () => {
  const box = (over: Partial<RoleBoxSection>): RoleBoxSection => ({
    key: "k",
    headingHash: "",
    viewportWidth: 1440,
    moduleAR: 1,
    ...over,
  });

  test("three clone sub-regions sharing one sourceSectionId aggregate into the source section and pass", () => {
    const h = roleboxHeadingHash("Look At How Others");
    const source = [box({ key: "s", headingHash: h, moduleAR: 3.0, sourceSectionId: "sec-main" })];
    const clone = [
      box({ key: "c1", headingHash: h, moduleAR: 1.0, sourceSectionId: "sec-main" }),
      box({ key: "c2", headingHash: roleboxHeadingHash("sub two"), moduleAR: 1.0, sourceSectionId: "sec-main" }),
      box({ key: "c3", headingHash: roleboxHeadingHash("sub three"), moduleAR: 1.0, sourceSectionId: "sec-main" }),
    ];
    const entries = diffRoleBoxes(source, clone);
    // moduleBox reports failures only — a passing aggregate
    // is the ABSENCE of a moduleBox fail, and grouped clones
    // must not surface as unpaired either.
    expect(entries.some((e) => e.role === "moduleBox" && e.status === "fail")).toBe(false);
    expect(entries.some((e) => e.status === "unpaired")).toBe(false);
    expect(entries.some((e) => e.status === "fail")).toBe(false);
  });

  test("source-side sub-sections sharing an id aggregate too (22 -> 11 direction)", () => {
    const h = roleboxHeadingHash("Look At How Others");
    const source = [
      box({ key: "s1", headingHash: h, moduleAR: 1.5, sourceSectionId: "sec-main" }),
      box({ key: "s2", headingHash: roleboxHeadingHash("sub two"), moduleAR: 1.5, sourceSectionId: "sec-main" }),
    ];
    const clone = [box({ key: "c1", headingHash: h, moduleAR: 3.0, sourceSectionId: "sec-main" })];
    const entries = diffRoleBoxes(source, clone);
    expect(entries.some((e) => e.status === "fail")).toBe(false);
    expect(entries.some((e) => e.status === "unpaired")).toBe(false);
  });

  test("sections with DIFFERENT ids (or none) never merge", () => {
    const h = roleboxHeadingHash("Look At How Others");
    const source = [box({ key: "s", headingHash: h, moduleAR: 3.0 })];
    const clone = [
      box({ key: "c1", headingHash: h, moduleAR: 1.0, sourceSectionId: "sec-a" }),
      box({ key: "c2", headingHash: roleboxHeadingHash("sub two"), moduleAR: 1.0, sourceSectionId: "sec-b" }),
      box({ key: "c3", headingHash: roleboxHeadingHash("sub three"), moduleAR: 1.0 }),
    ];
    const entries = diffRoleBoxes(source, clone);
    // No identity group formed: c1 pairs alone and drifts.
    expect(entries.some((e) => e.role === "moduleBox" && e.status === "fail")).toBe(true);
  });

  test("a genuinely wrong aggregate still fails, naming the aggregate", () => {
    const h = roleboxHeadingHash("Look At How Others");
    const source = [box({ key: "s", headingHash: h, moduleAR: 3.0, sourceSectionId: "sec-main" })];
    const clone = [
      box({ key: "c1", headingHash: h, moduleAR: 1.0, sourceSectionId: "sec-main" }),
      box({ key: "c2", headingHash: roleboxHeadingHash("sub two"), moduleAR: 0.5, sourceSectionId: "sec-main" }),
      box({ key: "c3", headingHash: roleboxHeadingHash("sub three"), moduleAR: 0.5, sourceSectionId: "sec-main" }),
    ];
    const entries = diffRoleBoxes(source, clone);
    const moduleBox = entries.filter((e) => e.role === "moduleBox");
    expect(moduleBox.length).toBe(1);
    expect(moduleBox[0]!.status).toBe("fail");
    // The fail detail proves the merge happened (and names it).
    expect(moduleBox[0]!.detail).toContain("aggregate of 3 clone sections");
  });

  test("the fixture draft carries sectionSourceIds and the preview stamps them", () => {
    const html = readFileSync("tests/fixtures/stepprs-massage.html", "utf8");
    const url = "https://stepprs.com/products/massage";
    const { draft } = buildDeterministicDraft(html, url, "Massage Insoles");
    const ids = (draft as { sectionSourceIds?: Record<string, string> }).sectionSourceIds ?? {};
    expect(ids.product_details).toContain("__main");
    expect(Object.keys(ids).length).toBeGreaterThan(3);
    const form = applyDraft(blankForm(), draft as never, url);
    const modules = (draft.detectedSections as string[]).map((id) => ({
      id,
      enabled: true,
    })) as ModuleState[];
    const page = buildPreviewHtml(form, modules, {});
    expect(page).toContain("data-source-section-id=");
    expect(page).toContain("__main");
  });

  test("an unpaired SOURCE section is still reported (no silent drop)", () => {
    const source = [
      box({ key: "s1", headingHash: roleboxHeadingHash("One"), moduleAR: 1 }),
      box({ key: "s2", headingHash: roleboxHeadingHash("Two"), moduleAR: 1 }),
    ];
    const clone = [box({ key: "c1", headingHash: roleboxHeadingHash("One"), moduleAR: 1 })];
    const entries = diffRoleBoxes(source, clone);
    expect(entries.some((e) => e.status === "unpaired" && e.key === "s2")).toBe(true);
  });
});

describe("Build 48 · B3+B4 — Companion sensor (capture.js)", () => {
  test("B3: gallery capture is buy-box scoped and reports its counting path", () => {
    expect(captureSrc).toContain("countVia");
    expect(captureSrc).toContain("/cart/add");
    // The old page-wide fallback (root = document) is gone.
    expect(captureSrc).not.toContain("root = document");
  });

  test("B4: the unit-pair countdown shape parses the real Stepprs bar", () => {
    expect(captureSrc).toContain("unitPairs");
    expect(captureSrc).toContain("hrs?");
    // Logic mirror of the sensor's unit-pair rule, run on the
    // verbatim bar text from report 140's manifest miss.
    const UNIT_PAIR = /(\d{1,3})\s*(hours?|hrs?|minutes?|mins?|seconds?|secs?|h|m|s)\b/gi;
    const rank = (u: string) => (u.startsWith("h") ? 3 : u.startsWith("m") ? 2 : 1);
    const text = "CYBER WEEK SALE UP TO 60% OFF 10 HRS : 09 MIN : 47 SEC";
    const pairs: { n: number; r: number }[] = [];
    for (const m of text.matchAll(UNIT_PAIR)) {
      pairs.push({ n: parseInt(m[1]!, 10), r: rank(m[2]!.toLowerCase()) });
    }
    expect(pairs.length).toBe(3);
    expect(pairs.map((p) => p.r)).toEqual([3, 2, 1]);
    const seconds = pairs.reduce(
      (acc, p) => acc + p.n * (p.r === 3 ? 3600 : p.r === 2 ? 60 : 1),
      0,
    );
    expect(seconds).toBe(10 * 3600 + 9 * 60 + 47);
  });
});

describe("Build 48 · B5+B6 — captured CTA wiring + token sealing", () => {
  test("B5: a source-product CTA anchor rewires to the clone buy box", () => {
    const out = finalizePreservedHtml(
      `<a href="/products/insole" class="button btn--mt-center button--primary">CLAIM OFFER</a>`,
    );
    expect(out).toContain('href="#csp-buy-box"');
    expect(out).toContain("CLAIM OFFER");
  });

  test("B5: in-page anchors, mailto and non-CTA links are untouched", () => {
    expect(wireCapturedCtas(`<a href="#faq" class="button">CLAIM OFFER</a>`)).toContain('href="#faq"');
    expect(wireCapturedCtas(`<a href="mailto:help@x.com">GET HELP</a>`)).toContain("mailto:");
    const plain = `<a href="/pages/about">About our story</a>`;
    expect(wireCapturedCtas(plain)).toBe(plain);
    const controller = `<a class="splide__arrow" href="/products/x">CLAIM OFFER</a>`;
    expect(wireCapturedCtas(controller)).toBe(controller);
  });

  test("B5: the Build 47 button rule still applies", () => {
    const out = wireCapturedCtas(`<button type="button" class="btn">CLAIM OFFER</button>`);
    expect(out).toContain('<a href="#csp-buy-box"');
    const submit = `<button type="submit">ADD TO CART</button>`;
    expect(wireCapturedCtas(submit)).toBe(submit);
  });

  test("B6: neutralization strips the §12 token openers, keeps honest text", () => {
    expect(neutralizeTemplateTokens(`<p>{{amount}} and {% if %} [object Object]</p>`)).toBe(
      `<p>amount}} and  if %} </p>`,
    );
    const honest = `<p>Prices in {USD} — 100% natural</p>`;
    expect(neutralizeTemplateTokens(honest)).toBe(honest);
  });

  test("B6: the P0 report names the first leak's token + module", () => {
    const blockers = evaluateP0Blockers({
      blocked: null,
      checks: [],
      parityChecks: [],
      manifest: null,
      telemetry: {
        rawTokenLeaks: 1,
        leakDetails: [{ token: "{{", module: "stats", snippet: "price {{amount}}" }],
      } as never,
    });
    const leak = blockers.find((b) => b.id === "RAW_TEMPLATE_LEAK");
    expect(leak).toBeDefined();
    expect(leak!.detail).toContain('"{{"');
    expect(leak!.detail).toContain("stats");
  });

  test("B6: the probe records leak details (source pin)", () => {
    expect(probeSrc).toContain("leakDetails");
    expect(probeSrc).toContain("noteLeak");
    // Addendum: the token can hide in an attribute value —
    // the probe scans those too and names the attribute.
    expect(probeSrc).toContain("(attr ${attr.name})");
  });
});

describe("Build 48 · B7 — card fingerprints keyed by media identity", () => {
  test("811c9dc5 is the FNV-1a hash of the EMPTY string (the root cause)", () => {
    // Mirror of parity-probes' textHash (FNV-1a 32-bit).
    const textHash = (t: string): string => {
      let h = 0x811c9dc5;
      for (let i = 0; i < t.length; i++) {
        h ^= t.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
      }
      return ("0000000" + (h >>> 0).toString(16)).slice(-8);
    };
    expect(textHash("")).toBe("811c9dc5");
    // Two text-less cards with different media now fingerprint
    // differently under the text + media-key composition.
    expect(textHash("\nhttps://cdn.example/a.mp4")).not.toBe(textHash("\nhttps://cdn.example/b.mp4"));
    expect(textHash("Same text\nhttps://cdn.example/a.mp4")).toBe(textHash("Same text\nhttps://cdn.example/a.mp4"));
  });

  test("the semantic scan composes card fingerprints from text + media (source pin)", () => {
    const probes = readFileSync("client/src/parity-probes.ts", "utf8");
    expect(probes).toContain("mediaKey");
    expect(probes).toContain("811c9dc5");
  });
});

describe("Build 48 · B7 (addendum) — shared-placeholder lazy promotion", () => {
  test("four slides sharing one src with distinct data-srcs get their own images", async () => {
    const { sanitizeForPreservation } = await import("../server/src/preservation");
    const html = `<div class="rail">
      <div class="card"><img src="https://cdn.example/first.webp" data-src="https://cdn.example/a.webp"><span>Athlete</span></div>
      <div class="card"><img src="https://cdn.example/first.webp" data-src="https://cdn.example/b.webp"><span>Long Shifts</span></div>
      <div class="card"><img src="https://cdn.example/first.webp" data-src="https://cdn.example/c.webp"><span>Lifestyle</span></div>
      <div class="card"><img src="https://cdn.example/first.webp" data-src="https://cdn.example/d.webp"><span>Social</span></div>
    </div>`;
    const out = sanitizeForPreservation(html, "https://shop.example", "sec-x").html;
    for (const f of ["a.webp", "b.webp", "c.webp", "d.webp"]) {
      expect(out).toContain(`src="https://cdn.example/${f}"`);
    }
    expect(out).not.toContain('src="https://cdn.example/first.webp"');
  });

  test("a genuinely repeated photo (no distinct data-src) is left alone", async () => {
    const { sanitizeForPreservation } = await import("../server/src/preservation");
    const html = `<div>
      <img src="https://cdn.example/same.webp">
      <img src="https://cdn.example/same.webp">
      <img src="https://cdn.example/other.webp" data-src="https://cdn.example/other.webp">
    </div>`;
    const out = sanitizeForPreservation(html, "https://shop.example", "sec-y").html;
    expect((out.match(/same\.webp/g) ?? []).length).toBe(2);
  });
});

describe("Build 48 · B8 — horizontal overflow evidence + guards", () => {
  test("the page root and preserved scopes clip horizontal overflow", () => {
    expect(CSP_PAGE_OPEN).toContain("overflow-x:clip");
    expect(preservedOverflowGuardCss("scope-x")).toContain("#scope-x{overflow-x:clip}");
  });

  test("the probe's widest-element evidence carries class + text + rect (source pin)", () => {
    expect(probeSrc).toContain("right=${Math.round(r.right)}");
    expect(probeSrc).toContain("w=${Math.round(r.width)}");
  });
});

describe("Build 48 · B9+B10 — capture lifecycle", () => {
  test("B9a: the autopilot freshness branch compares companion versions (source pin)", () => {
    expect(autopilotSrc).toContain("companionVersion");
    expect(autopilotSrc).toContain("cần chụp lại");
  });

  test("B10a: the service worker guarantees an outcome per URL (source pins)", () => {
    expect(swSrc).toContain("hasOutcome");
    expect(swSrc).toContain("capture_no_outcome");
    expect(swSrc).toContain("getPlatformInfo");
    expect(swSrc).toContain("capture_exception");
  });

  test("B10b: dashboard cards lead with the draft number + creation time (source pin)", () => {
    expect(appSrc).toContain("Bản {a.id}");
  });

  test("B9b: the verdict contract is v2 (post-M2 semantics)", () => {
    expect(VERDICT_CONTRACT).toBe("canonical-5/v2");
  });
});

function provisionedDb() {
  const sqlite = new Database(":memory:");
  const files = readdirSync("drizzle").filter((n) => n.endsWith(".sql")).sort();
  for (const name of files) {
    const sql = readFileSync(`drizzle/${name}`, "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) {
      const s = stmt.trim();
      if (s) sqlite.exec(s);
    }
  }
  return drizzle(sqlite, { schema });
}

function fakeCtx(db: ReturnType<typeof provisionedDb>) {
  return {
    db: () => db,
    blobs: { put: async () => {}, get: async () => null, delete: async () => {} },
    invalidateQueries: () => {},
  } as never;
}

describe("Build 48 · B9b — stale-contract verdicts are re-evaluated at draft build", () => {
  test("a v1-stored SKIP_UNSUPPORTED does not survive into a new draft", async () => {
    const db = provisionedDb();
    const url = "https://store.invalid/products/widget-pro";
    const html = `<!doctype html><html><head><title>Widget Pro</title></head><body><main><h1>Widget Pro</h1><p class="price">$42.00</p><section><h2>Key Features</h2><p>Feather light build with real product content for shoppers.</p></section></main></body></html>`;
    const saved = (await Actions.saveVaultCapture.handler(
      fakeCtx(db),
      Actions.saveVaultCapture.request.parse({
        url,
        capturedCurrency: "USD",
        companionVersion: "2.0.4",
        renderedHtml: html,
        cssBundle: ["h1{font-size:32px}"],
        shopifyProductJson: JSON.stringify({ id: 1, title: "Widget Pro", vendor: "V", handle: "widget-pro", price: 4200, variants: [{ id: 1, title: "Default", price: 4200 }], images: [], options: [] }),
        capturedViewport: { innerWidth: 1440, innerHeight: 900 },
        elementGeometryMap: [{ nid: 1, tag: "H1" }],
        tickDeltas: [],
      }),
    )) as { id: number };
    // Simulate the Build 46-era stored state: a SKIP verdict
    // stamped under the old contract.
    await db
      .update(schema.captureVault)
      .set({
        cloneabilityVerdict: "SKIP_UNSUPPORTED",
        cloneabilityTriggers: JSON.stringify(["canvas_or_webgl_core"]),
        verdictContract: "canonical-5/v1",
      })
      .where(eq(schema.captureVault.id, saved.id));
    const built = (await Actions.buildDraftFromVault.handler(
      fakeCtx(db),
      Actions.buildDraftFromVault.request.parse({ url }),
    )) as { draft: { cloneabilityVerdict?: string; stepStatuses?: { step: string; message?: string }[] } };
    expect(built.draft.cloneabilityVerdict).not.toBe("SKIP_UNSUPPORTED");
    expect(
      (built.draft.stepStatuses ?? []).some((s) => s.step === "cloneability"),
    ).toBe(true);
    // The row converged to the current contract.
    const rows = await db
      .select()
      .from(schema.captureVault)
      .where(eq(schema.captureVault.id, saved.id));
    expect(rows[0]!.verdictContract).toBe("canonical-5/v2");
    expect(rows[0]!.cloneabilityVerdict).not.toBe("SKIP_UNSUPPORTED");
  });
});

describe("Build 48 · Q5 — opaque_dom_deficit hygiene (Carbon ruling)", () => {
  test("capture resolves main the standard way and suppresses hidden text (source pins)", () => {
    expect(captureSrc).toContain("document.querySelector('main, [role=\"main\"], #MainContent')");
    expect(captureSrc).toContain("entry.main = true");
    expect(captureSrc).toContain('[aria-hidden="true"]');
  });

  const geoMap = (mainH: number) => [
    { nid: 1, parentNid: 0, tag: "DIV", main: true, rect: [0, 0, 1000, mainH], text: "", sec: "s" },
    { nid: 2, parentNid: 1, tag: "P", rect: [0, 0, 500, 20], text: "hello world", sec: "s" },
    { nid: 3, parentNid: 0, tag: "DIV", rect: [0, 0, 1000, 3000], text: "", sec: "x" },
  ] as never;

  test("the stamped main entry drives mainHeight (tall main + few words -> deficit)", () => {
    const v = evaluateVaultCloneability({
      url: "https://x.invalid/p",
      renderedHtml: "<main></main>",
      shopifyProductJson: null,
      elementGeometryMap: geoMap(2000),
    });
    expect(v.triggers).toContain("opaque_dom_deficit");
  });

  test("a SHORT stamped main does not inherit the document-wide fallback height", () => {
    const v = evaluateVaultCloneability({
      url: "https://x.invalid/p",
      renderedHtml: "<main></main>",
      shopifyProductJson: null,
      elementGeometryMap: geoMap(100),
    });
    expect(v.triggers).not.toContain("opaque_dom_deficit");
  });
});

describe("Build 48 · Q2 — UNVERIFIED_MISSING_FIELD(countdown)", () => {
  const USD_FMT = {
    symbol: "$",
    position: "prefix",
    thousandsSep: ",",
    decimalSep: ".",
    decimals: 2,
    symbolSpace: false,
  } as never;
  const baseManifest = (rawV2: unknown) =>
    ({
      url: "https://example.com/products/x",
      capturedAt: new Date().toISOString(),
      source: "chrome-companion",
      schemaVersion: "2.0",
      companionVersion: "2.0.2",
      probeContractVersion: "2.0",
      renderedHtml: "<main></main>",
      shopifyProductJson: "{}",
      videos: [],
      countdown: { present: false, textAt0: null, textAt1200: null, format: null },
      gallery: { present: false, slideCount: 0, clickChangesMedia: false, countVia: "none" },
      accordions: { itemCount: 0, initiallyOpenCount: 0 },
      priceSamples: [],
      currencySymbol: "$",
      priceFormat: USD_FMT,
      marqueePresent: false,
      roleBoxes: [],
      rawV2,
    }) as never;
  const telemetry = {
    url: "http://127.0.0.1:4173/verify/?run=x",
    capturedAt: new Date().toISOString(),
    images: { total: 0, broken: [] },
    videos: [],
    countdown: { present: false, slotOnly: false, textAt0: null, textAt1200: null, ticking: false },
    gallery: { present: false, slideCount: 0, countVia: "none", activeBefore: 0, activeAfter: 0, mediaBefore: "", mediaAfter: "", clickChangesMedia: false },
    accordion: { present: false, itemCount: 0, openBefore: false, openAfter: false, clickChangesState: false },
    consoleErrors: [],
    failedRequests: [],
    priceSamples: [],
    marqueePresent: false,
    roleBoxes: [],
  } as never;
  const expected = {
    currency: "USD",
    priceFormat: USD_FMT,
    hasCountdown: false,
    countdownSlotOnly: false,
    hydrationRequired: false,
  } as never;
  const countdownCheck = (manifest: never) =>
    computeVerificationReport({
      runId: "verify-q2",
      analysisId: 1,
      sourceUrl: "https://example.com/products/x",
      bridgeOnline: true,
      telemetry,
      manifest,
      expected,
    }).parityChecks.find((c) => c.id === "parity_countdown");

  test("a capture whose rawV2 never recorded countdown -> UNVERIFIED_MISSING_FIELD(countdown)", () => {
    const chk = countdownCheck(
      baseManifest({ schema: "2.0", elementGeometryMap: [], tickDeltas: [], viewport: { w: 1440, h: 900 } }),
    );
    expect(chk?.state).toBe("UNVERIFIED");
    expect(chk?.reason).toBe("missing_field");
    expect(chk?.evidence).toContain("UNVERIFIED_MISSING_FIELD(countdown)");
  });

  test("a capture that recorded countdown present:false is a real observation, not a missing field", () => {
    const chk = countdownCheck(
      baseManifest({
        schema: "2.0",
        elementGeometryMap: [],
        tickDeltas: [],
        viewport: { w: 1440, h: 900 },
        countdown: { present: false, textAt0: null, textAt1200: null, format: null, via: "text-cluster", observedTick: false },
      }),
    );
    expect(chk?.reason).toBe("vacuous_both_absent");
  });
});

describe("Build 48 · B12 — parity_videos eligible-section scope", () => {
  const e = (over: Record<string, unknown>) =>
    ({ nid: 0, parentNid: 0, tag: "DIV", rect: [0, 0, 100, 100], text: "", ...over }) as never;
  test("only eligible main-section videos count; header/app-slot/loop-clone/dupes excluded", () => {
    const map = [
      e({ nid: 1, tag: "MAIN", main: true }),
      e({ nid: 2, parentNid: 1, tag: "HEADER" }),
      e({ nid: 3, parentNid: 2, tag: "VIDEO", sec: "hdr", src: "https://cdn.example/header.mp4" }),
      e({ nid: 4, parentNid: 1, tag: "SECTION", sec: "sec-a" }),
      e({ nid: 5, parentNid: 4, tag: "VIDEO", sec: "sec-a", src: "https://cdn.example/a.mp4?x=1" }),
      e({ nid: 6, parentNid: 4, tag: "VIDEO", sec: "sec-a", src: "https://cdn.example/a.mp4" }),
      e({ nid: 7, parentNid: 1, tag: "DIV", cls: "swiper-slide-duplicate", sec: "sec-a" }),
      e({ nid: 8, parentNid: 7, tag: "VIDEO", sec: "sec-a", src: "https://cdn.example/clone.mp4" }),
      e({ nid: 9, parentNid: 1, tag: "DIV", cls: "jdgm-widget", sec: "sec-r" }),
      e({ nid: 10, parentNid: 9, tag: "VIDEO", sec: "sec-r", src: "https://cdn.example/review.mp4" }),
      e({ nid: 11, parentNid: 1, tag: "SECTION", sec: "sec-b" }),
      e({ nid: 12, parentNid: 11, tag: "VIDEO", sec: "sec-b", src: "https://cdn.example/b.mp4" }),
    ];
    const scoped = deriveVideosScopedFromGeometry(map as never);
    expect(scoped.total).toBe(2);
    expect(scoped.regions).toEqual([
      { region: "sec-a", kind: "video", count: 1 },
      { region: "sec-b", kind: "video", count: 1 },
    ]);
  });
});

describe("Build 48 · B11 — Manual Capture -> Vault (captureMethod: manual_popup)", () => {
  const popupHtml = readFileSync("tools/chrome-companion/popup.html", "utf8");
  const popupJs = readFileSync("tools/chrome-companion/popup.js", "utf8");

  test("the popup offers Save Current Tab to Vault (source pins)", () => {
    expect(popupHtml).toContain("Lưu tab này vào Vault");
    expect(popupJs).toContain('m.captureMethod = "manual_popup"');
    expect(swSrc).toContain('manifest.captureMethod = "automated_sync"');
  });

  test("vaultArgsFromManifest carries the manual provenance into the upsert args", () => {
    const out = vaultArgsFromManifest(
      {
        url: "https://feety.example/products/x",
        captureMethod: "manual_popup",
        companionVersion: "2.0.4",
        capturedAt: new Date().toISOString(),
        renderedHtml: "<main></main>",
        rawV2: {
          schema: "2.0",
          renderedHtml: "<main></main>",
          shopifyProductJson: "{}",
          elementGeometryMap: [],
          tickDeltas: [],
          viewport: { w: 1440, h: 900 },
        },
      } as never,
      "https://feety.example/products/x",
    );
    expect("args" in out && out.args.captureMethod).toBe("manual_popup");
  });

  test("a manual capture round-trips through saveVaultCapture -> getVaultCapture", async () => {
    const db = provisionedDb();
    const url = "https://feety.invalid/products/anti-clone";
    const html = `<!doctype html><html><head><title>Anti Clone</title></head><body><main><h1>Anti Clone</h1><p class="price">$10.00</p></main></body></html>`;
    await Actions.saveVaultCapture.handler(
      fakeCtx(db),
      Actions.saveVaultCapture.request.parse({
        url,
        capturedCurrency: "USD",
        companionVersion: "2.0.4",
        captureMethod: "manual_popup",
        renderedHtml: html,
        cssBundle: [],
        shopifyProductJson: "",
        capturedViewport: { innerWidth: 1440, innerHeight: 900 },
        elementGeometryMap: [],
        tickDeltas: [],
      }),
    );
    const got = (await Actions.getVaultCapture.handler(
      fakeCtx(db),
      Actions.getVaultCapture.request.parse({ url }),
    )) as { entry: { captureMethod?: string } | null };
    expect(got.entry?.captureMethod).toBe("manual_popup");
  });
});
