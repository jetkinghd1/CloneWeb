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

describe("Build 51 · A3 — reconciliation: the parity family reconciles clean", () => {
  test("a complete run with parity_* ids has no missing checks; a dropped clone check still fails", async () => {
    const { reconcileChecks, CLONE_CHECK_DEFS } = await import(
      "../client/src/verification"
    );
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
    const parityChecks = [
      { id: "parity_gallery" },
      { id: "parity_countdown" },
      { id: "parity_videos" },
    ] as never[];
    const complete = reconcileChecks({ manifest, checks, parityChecks });
    expect(complete.systemFailure).toBe(false);
    expect(complete.missing).toEqual([]);
    const dropped = reconcileChecks({
      manifest,
      checks: checks.filter(
        (c) => (c as { id: string }).id !== "section_paint",
      ),
      parityChecks,
    });
    expect(dropped.systemFailure).toBe(true);
    expect(dropped.missing).toEqual(["section_paint"]);
    // No parity axis ran at all → the family is genuinely missing.
    const noParity = reconcileChecks({ manifest, checks, parityChecks: [] });
    expect(noParity.missing).toContain("parity");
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
