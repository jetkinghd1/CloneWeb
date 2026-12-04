// Build 51 — fidelity round + verification-plane residuals.
// Handoff 2026-12-04 09:17 (user-approved order 06:50): Class A
// verification-plane residuals (editor_busy terminal failure,
// expired-unsaved reports, reconciliation false flag, manifest
// freshness), Class B fidelity (sticky coherence, countdown,
// leak stragglers, section paint shells, gallery scope, FBW
// media). Every fix is a general mechanism (oracle rule).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

describe("Build 51 · A1 — editor_busy requeues with backoff", () => {
  test("pickClaimableJob skips a freshly requeued editor_busy job, takes it after the backoff", async () => {
    const { pickClaimableJob, VERIFICATION_JOB_REQUEUE_BACKOFF_MS } =
      await import("../server/src/actions");
    const now = new Date(1_000_000_000_000);
    const mk = (id: number, failReason: string, updatedAgoMs: number) => ({
      id,
      state: "queued" as const,
      createdAt: new Date(now.getTime() - 600_000),
      claimedAt: null,
      expiresAt: new Date(now.getTime() + 600_000),
      failReason,
      updatedAt: new Date(now.getTime() - updatedAgoMs),
    });
    const fresh = mk(1, "editor_busy", 10_000);
    expect(pickClaimableJob([fresh], now)).toBeNull();
    const aged = mk(2, "editor_busy", VERIFICATION_JOB_REQUEUE_BACKOFF_MS + 1);
    expect(pickClaimableJob([aged], now)?.id).toBe(2);
    // A plain queued job is never held back by the backoff.
    const plain = mk(3, "", 0);
    expect(pickClaimableJob([plain], now)?.id).toBe(3);
  });

  test("the editor's busy path requeues instead of failing; the server action exists", async () => {
    const editor = readFileSync("client/src/editor.tsx", "utf8");
    expect(editor).toContain("requeueVerificationJob");
    expect(editor).not.toContain(
      'failVerificationJob({ jobId, reason: "editor_busy" })',
    );
    const actions = readFileSync("server/src/actions.ts", "utf8");
    expect(actions).toContain("requeueVerificationJob: defineAction({");
  });
});

describe("Build 51 · A2 — outbox flush beyond mount + sweep auto-link", () => {
  test("the shared flush exists and App wires it to the poll tick + visibilitychange", async () => {
    const flush = readFileSync("client/src/report-outbox.ts", "utf8");
    expect(flush).toContain("flushReportOutbox");
    expect(flush).toContain("REPORT_OUTBOX_PREFIX");
    const app = readFileSync("client/src/App.tsx", "utf8");
    expect(app).toContain("flushReportOutbox()");
    expect(app).toContain("visibilitychange");
  });

  test("the server sweep links a finished run's report instead of expiring its job", async () => {
    const actions = readFileSync("server/src/actions.ts", "utf8");
    const sweep = actions.slice(
      actions.indexOf("export async function sweepVerificationJobs"),
      actions.indexOf("export async function claimOldestQueuedVerificationJob"),
    );
    expect(sweep).toContain("recovered_after_expiry");
    expect(sweep).toContain("verificationReports");
  });
});

describe("Build 51 · A3 — reconciliation: exact versioned parity aggregate", () => {
  test("all nine children reconcile clean; ONE missing child flags by its own id", async () => {
    const { reconcileChecks, CLONE_CHECK_DEFS, PARITY_AGGREGATE } =
      await import("../client/src/verification");
    const manifest = {
      countdown: { present: true },
      gallery: { slideCount: 3 },
      accordions: { itemCount: 2 },
      videosScoped: { total: 1 },
      videos: [{}],
      priceSamples: [{}],
      bundleBehavior: { measured: true },
    } as never;
    const checks = CLONE_CHECK_DEFS.map((d) => ({ id: d.id }) as never);
    const parityChecks = PARITY_AGGREGATE.children.map(
      (id) => ({ id }) as never,
    );
    const complete = reconcileChecks({ manifest, checks, parityChecks });
    expect(complete.systemFailure).toBe(false);
    expect(complete.missing).toEqual([]);
    expect(complete.parityContractVersion).toBe("parity-aggregate/v1");
    // One required child missing → flagged by name (the
    // prefix rule this replaces would have passed it).
    const oneMissing = reconcileChecks({
      manifest,
      checks,
      parityChecks: parityChecks.filter(
        (c) => (c as { id: string }).id !== "parity_geometry",
      ),
    });
    expect(oneMissing.systemFailure).toBe(true);
    expect(oneMissing.missing).toEqual(["parity_geometry"]);
    // A dropped clone check still flags too.
    const dropped = reconcileChecks({
      manifest,
      checks: checks.filter(
        (c) => (c as { id: string }).id !== "section_paint",
      ),
      parityChecks,
    });
    expect(dropped.missing).toEqual(["section_paint"]);
    // No parity axes at all → every child is missing.
    const noParity = reconcileChecks({ manifest, checks, parityChecks: [] });
    expect(noParity.missing.length).toBe(PARITY_AGGREGATE.children.length);
  });

  test("replay: real Build 50 reports reconcile clean under the exact aggregate", async () => {
    const { existsSync } = await import("node:fs");
    if (!existsSync("app.db")) return;
    const { Database } = await import("bun:sqlite");
    const db = new Database("app.db", { readonly: true });
    const { reconcileChecks } = await import("../client/src/verification");
    // Reports 148 + 157 are Build 50 Stage 3 reports — the
    // current contract's own output. (Report 147 is NOT used:
    // it predates the bundle_coherence check, and replaying it
    // correctly flags that check as missing — the contract
    // doing its job across versions, verified by hand.)
    for (const rid of [148, 157]) {
      const row = db
        .query("SELECT report_json FROM verification_reports WHERE id=?")
        .get(rid) as { report_json: string } | null;
      if (!row) continue;
      const rep = JSON.parse(row.report_json) as {
        checks: { id: string }[];
        parityChecks: { id: string }[];
        sourceUrl: string;
      };
      const mrow = db
        .query("SELECT manifest_json FROM source_manifests WHERE url=?")
        .get(rep.sourceUrl) as { manifest_json: string } | null;
      if (!mrow) continue;
      const manifest = JSON.parse(mrow.manifest_json);
      const r = reconcileChecks({
        manifest: manifest as never,
        checks: rep.checks as never,
        parityChecks: rep.parityChecks as never,
      });
      expect(r.systemFailure).toBe(false);
      expect(r.missing).toEqual([]);
    }
  });
});

describe("Build 51 · Step 2 — expected-quote correctness (CAL-1 unit half)", () => {
  test("quoteMismatch: agreeing surfaces pass; one wrong surface is named; no quote → silent", async () => {
    const { quoteMismatch } = await import("../client/src/verification");
    const exp = {
      expectedSelectedTierTotal: "26.99",
      expectedSelectedTierCompareAt: "33.99",
    } as never;
    expect(
      quoteMismatch(exp, {
        tierPriceText: "$26.99",
        totalPriceText: "$26.99",
        stickyPriceText: "$26.99",
        stickyCompareText: "$33.99",
      }),
    ).toBeNull();
    const bad = quoteMismatch(exp, {
      tierPriceText: "$99.99",
      totalPriceText: "$99.99",
      stickyPriceText: "$99.99",
      stickyCompareText: "$88.88",
    });
    expect(bad).toContain("tier");
    expect(bad).toContain("99.99");
    // No expectation → the axis stays silent (coherence alone).
    expect(quoteMismatch({} as never, { tierPriceText: "$1.00" })).toBeNull();
    // Formatting differences never false-fail (numeric compare).
    expect(
      quoteMismatch(exp, { tierPriceText: "$26.990" }),
    ).toBeNull();
  });
});

describe("Build 51 · Step 3 — the purchase-state controller", () => {
  test("the bundle fragment ships ONE owner; the other surfaces are projections with a revision guard", async () => {
    const { bundleCustomLiquid } = await import(
      "../client/src/modules/bundle/exporter"
    );
    const out = bundleCustomLiquid({
      renderTier: 1,
      tiers: [
        { title: "1 Pair", price: "29.99", compareAtPrice: "36.99", nestedVariants: [], selected: false },
        { title: "2 Pairs · Size: XL", price: "26.99", compareAtPrice: "33.99", nestedVariants: [], selected: true },
      ],
      currency: "USD",
      priceFormat: null,
      tokens: { accent: "#111", radiusPx: 12, selectedBg: "#fff7ed", badgeBg: "#111", badgeColor: "#fff", badgeStyle: "floating", priceLayout: "stacked" },
      typography: {
        title: { fontSizePx: 15, letterSpacingPx: 0, lineHeight: 1.3 },
        subtitle: { fontSizePx: 13, letterSpacingPx: 0, lineHeight: 1.3 },
        price: { fontSizePx: 15, letterSpacingPx: 0, lineHeight: 1.3 },
        badge: { fontSizePx: 11, letterSpacingPx: 0, lineHeight: 1.3 },
      },
      header: "",
      showTotal: true,
      totalLabel: "Total",
      pricingAuthority: "native_variant_priced",
    } as never);
    // One owner, one projection, subscribe + revision.
    expect(out).toContain("window.__cspPurchase=");
    expect(out).toContain("subscribe:function");
    expect(out).toContain("revision");
    expect(out).toContain("selectTier");
    expect(out).toContain("selectSize");
    // The per-tier size table rides the fragment (tier 2 → XL).
    expect(out).toContain('"XL"');
    const exp = readFileSync("client/src/export.ts", "utf8");
    // Main price + sticky + size picker: projections only —
    // each guards on revision and initializes via subscribe.
    const projections = exp.match(/__cspPurchase\.subscribe/g) ?? [];
    expect(projections.length).toBeGreaterThanOrEqual(3);
    expect(exp).toContain("d.revision<lastRev");
  });
});

describe("Build 51 · A5 — canvas-open never fails silently", () => {
  test("an openTab push with no canvas check-in arms a named notice carrying the canvas URL", async () => {
    const src = readFileSync("client/src/editor.tsx", "utf8");
    expect(src).toContain("canvasOpenNotice");
    expect(src).toContain("tab canvas chưa mở");
    // The URL is rendered as a real anchor (clickable) whose
    // text is the address itself (copyable).
    expect(src).toContain("href={canvasOpenNotice.url}");
    expect(src).toContain("{canvasOpenNotice.url}");
    // Armed only after an openTab push + a grace period, and
    // cleared by the canvas tab's own ready/heartbeat event.
    expect(src).toContain("if (openTab)");
    expect(src).toContain("setCanvasOpenNotice(null)");
  });
});

describe("Build 51 · Step 5 — the serialized verification workflow", () => {
  test("the work arbiter serializes, prioritizes waiting verification, and ignores stale releases", async () => {
    const { acquireWork, workSnapshot } = await import(
      "../client/src/work-arbiter"
    );
    const order: string[] = [];
    const relPipeline = await acquireWork("pipeline");
    expect(workSnapshot().active).toBe("pipeline");
    // Both kinds queue behind the holder.
    const pVer = acquireWork("verification").then((rel) => {
      order.push("verification");
      return rel;
    });
    const pPipe2 = acquireWork("pipeline").then((rel) => {
      order.push("pipeline2");
      return rel;
    });
    expect(workSnapshot().waiting).toEqual(["verification", "pipeline"]);
    relPipeline();
    // Verification is granted BEFORE the earlier-queued
    // second pipeline request (anti-starvation grant order).
    const relVer = await pVer;
    expect(order).toEqual(["verification"]);
    expect(workSnapshot().active).toBe("verification");
    // A stale release (the first pipeline release called
    // again) must not free the current holder.
    relPipeline();
    expect(workSnapshot().active).toBe("verification");
    relVer();
    const relPipe2 = await pPipe2;
    expect(order).toEqual(["verification", "pipeline2"]);
    relPipe2();
    expect(workSnapshot().active).toBeNull();
  });

  test("the workflow is wired: gate before claim, idempotent delivery, retryable interruption", async () => {
    const app = readFileSync("client/src/App.tsx", "utf8");
    // The claim waits for the gate BEFORE claiming, so the
    // job's deadlines measure the run, not the wait.
    expect(app).toContain('acquireWork("verification")');
    expect(app.indexOf('acquireWork("verification")')).toBeLessThan(
      app.indexOf("api.claimVerificationJobFromPage({})"),
    );
    // Tab-vanish before the editor opens = requeue (retryable),
    // not a terminal fail.
    expect(app).toContain('requeueVerificationJob');
    expect(app).toContain('"editor_not_open"');
    const autopilot = readFileSync("client/src/autopilot.tsx", "utf8");
    expect(autopilot).toContain('acquireWork("pipeline")');
    const actions = readFileSync("server/src/actions.ts", "utf8");
    // Delivery idempotency: an existing (analysisId, runId)
    // report is returned, not duplicated.
    expect(actions).toContain("eq(schema.verificationReports.runId, args.runId)");
  });
});

describe("Build 51 · A4 — vault save refreshes the manifest; Sync refuses stale bridge manifests", () => {
  test("saveVaultCapture upserts source_manifests from behaviorManifestJson", async () => {
    const actions = readFileSync("server/src/actions.ts", "utf8");
    expect(actions).toContain("upsertSourceManifest");
    expect(actions).toContain("behaviorManifestJson");
    const autopilot = readFileSync("client/src/autopilot.tsx", "utf8");
    expect(autopilot).toContain("behaviorManifestJson: JSON.stringify(manifest)");
    expect(autopilot).toContain("dưới floor");
  });
});

describe("Build 51 · B1 — the sticky bar reads the shared selected-tier price", () => {
  test("selectedTierPrice ignores the per-unit guard; the sticky uses it", async () => {
    const { selectedTierPrice } = await import("../client/src/export");
    const { blankForm } = await import("../client/src/clone-shared");
    const form = blankForm();
    form.price = "29.99";
    form.compareAtPrice = "36.99";
    // CloudSole shape: per-pair tier prices BELOW the unit
    // price — selectedTierTotal's guard returned null here
    // and the sticky fell back to the unit price.
    form.bundleTiers = [
      { label: "1 Pair", qty: 1, price: "29.99", compareAtPrice: "36.99", badge: "", selected: false, nestedVariants: [] },
      { label: "2 Pairs", qty: 2, price: "26.99", compareAtPrice: "33.99", badge: "", selected: true, nestedVariants: [] },
    ] as never;
    expect(selectedTierPrice(form)?.price).toBe("26.99");
    const src = readFileSync("client/src/export.ts", "utf8");
    expect(src).toContain("const stickyTier = selectedTierPrice(form);");
  });
});

describe("Build 51 · B2 — countdown: backslash-free hydration, one bar, a findable clock", () => {
  test("the evaluated hydration script's regexes match digits (no eaten escapes)", async () => {
    const src = readFileSync("client/src/export.ts", "utf8");
    const start = src.indexOf("const ANNOUNCEMENT_HYDRATION_SCRIPT = ");
    const litStart = start + "const ANNOUNCEMENT_HYDRATION_SCRIPT = ".length;
    const end = src.indexOf("`;", litStart);
    const value = eval(src.slice(litStart, end + 1)) as string;
    // The evaluated (runtime) script must contain working
    // character classes — the pre-fix value had /^d{1,3}$/
    // because single-backslash escapes inside a template
    // literal are evaluated away.
    expect(value).toContain("[0-9]{1,3}");
    expect(value).not.toContain("/^d{");
    // Step 4 (found by CAL-5): both text walkers must skip
    // SCRIPT/STYLE/TEMPLATE text — the script's own source
    // (incl. its example-timer comment) is a text node under
    // the same root, and the labelled walker collected the
    // comment's groups as phantom digits, inflating the
    // total (bar showed 34:01 for a 09:58 clock).
    expect(value).toContain("SCRIPT|STYLE|TEMPLATE");
    const bare = /[0-9]{1,3}/;
    expect(bare.test("49")).toBe(true);
  });

  test("the bar renders once (flow + module-slot exclusions) and is stamped when the model mounts there", async () => {
    const src = readFileSync("client/src/export.ts", "utf8");
    expect(src).toContain('p.zone !== "announcement_bar"');
    expect(src).toContain("data-csp-countdown-bar");
  });
});

describe("Build 51 · B3 — leak stragglers on the archetype + generic paths", () => {
  test("a loading-placeholder badge never renders; extraction drops it", async () => {
    const { isLoadingPlaceholderText } = await import("../client/src/export");
    expect(isLoadingPlaceholderText("Loading...")).toBe(true);
    expect(isLoadingPlaceholderText("LOADING…")).toBe(true);
    expect(isLoadingPlaceholderText("Best Seller")).toBe(false);
    const actions = readFileSync("server/src/actions.ts", "utf8");
    expect(actions).toContain("badgeRaw");
  });

  test("genericBlocksHtml runs the ligature replacement", async () => {
    const src = readFileSync("client/src/export.ts", "utf8");
    const fn = src.slice(
      src.indexOf("export function genericBlocksHtml"),
      src.indexOf("export function genericBlocksHtml") + 700,
    );
    expect(fn).toContain("replaceMaterialLigatures");
  });
});

describe("Build 51 · B4 — carrier-less shells become app slots", () => {
  test("a carrier-less, block-less section stamps an app widget; a content section does not", async () => {
    const { buildPreservedSection } = await import(
      "../server/src/preservation"
    );
    const shell = buildPreservedSection({
      sectionId: "sec-x",
      rawHtml: `<div class="jdgm-review-snippet-widget">&nbsp; &nbsp;</div>`,
      sourceOrigin: "https://example.com",
      cssTexts: [".jdgm-review-snippet-widget{display:block}"],
    });
    expect(shell.appWidget).toBe("Judge.me");
    const content = buildPreservedSection({
      sectionId: "sec-y",
      rawHtml: `<div><h2>Real heading</h2><p>Real body text for a real section.</p></div>`,
      sourceOrigin: "https://example.com",
      cssTexts: [],
    });
    expect(content.appWidget).toBeUndefined();
  });
});

describe("Build 51 · B5 — the gallery is scoped to the buy-box cluster's file set", () => {
  test("galleryClusterFiles returns the cluster's distinct files; no form → null", async () => {
    const { galleryClusterFiles } = await import("../server/src/actions");
    expect(galleryClusterFiles([])).toBeNull();
    expect(galleryClusterFiles(undefined)).toBeNull();
    const map = [
      { nid: 1, parentNid: 0, tag: "DIV", cls: "shopify-section", sec: "s1", secSelf: true, rect: [0, 0, 1400, 800] as [number, number, number, number] },
      { nid: 2, parentNid: 1, tag: "FORM", cls: "", sec: "s1", rect: [700, 0, 600, 800] as [number, number, number, number] },
      { nid: 3, parentNid: 1, tag: "DIV", cls: "media-col", sec: "s1", rect: [0, 0, 650, 800] as [number, number, number, number] },
      { nid: 4, parentNid: 3, tag: "IMG", sec: "s1", src: "https://cdn.example.com/a.jpg?v=1", rect: [0, 0, 640, 640] as [number, number, number, number] },
      { nid: 5, parentNid: 3, tag: "IMG", sec: "s1", src: "https://cdn.example.com/b.jpg", rect: [0, 650, 100, 100] as [number, number, number, number] },
      { nid: 6, parentNid: 3, tag: "IMG", sec: "s1", src: "https://cdn.example.com/a.jpg?v=2", rect: [650, 0, 640, 640] as [number, number, number, number] },
    ];
    expect(galleryClusterFiles(map as never)).toEqual(["a.jpg", "b.jpg"]);
  });
});

describe("Build 51 · B6 — the Dawn media belt", () => {
  test("preservedSectionHtml injects the belt for card media without a sizing rule", async () => {
    const { preservedSectionHtml } = await import("../client/src/export");
    const out = preservedSectionHtml({
      id: "sec-fbw",
      regionId: "fbw",
      moduleId: "generic_block",
      html: `<div class="card"><div class="card__media"><div class="media media--transparent"><img src="x.jpg"></div></div></div>`,
      css: ".card{display:block}",
      settings: [],
      blocks: [],
    } as never);
    expect(out).toContain("--ratio-percent");
    expect(out).toContain(".card__media{position:relative");
  });
});
