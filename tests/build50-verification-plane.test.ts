import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";

// Build 50 — Class A: the verification plane.
// A1: capturedViewport must survive every shape it travels
// in; an absent field is a LOST field, never a "0px window".

describe("Build 50 · A1 — capturedViewport survives the capture → Vault path", () => {
  test("a REAL manual_popup-shaped payload converts with its viewport intact", async () => {
    const db = new Database("app.db", { readonly: true });
    const row = db.query("SELECT manifest_json FROM source_manifests WHERE url=?")
      .get("https://stepprs.com/products/massage") as { manifest_json: string } | null;
    expect(row).not.toBeNull();
    const stored = JSON.parse(row!.manifest_json) as Record<string, unknown>;
    // Exactly what popup.js posts to the bridge: the raw
    // capture() envelope with the provenance stamp.
    const manual = { ...stored, captureMethod: "manual_popup" };
    const { vaultArgsFromManifest } = await import("../client/src/vault-contract");
    const conv = vaultArgsFromManifest(manual, "https://stepprs.com/products/massage");
    expect("args" in conv).toBe(true);
    if ("args" in conv) {
      expect(conv.args.captureMethod).toBe("manual_popup");
      // The expectation comes from the stored row itself,
      // never a pinned constant: this test proves the
      // viewport SURVIVES the conversion intact, and the
      // live manifest's viewport legitimately changes when
      // the page is recaptured (1467 wide after the 2026-12-04
      // Stage 3 batch replaced the 1662 capture).
      const sv =
        (stored as { rawV2?: { viewport?: { w: number; h: number } } }).rawV2
          ?.viewport ??
        (stored as { viewport?: { w: number; h: number } }).viewport;
      expect(sv).toBeDefined();
      expect(sv!.w).toBeGreaterThan(0);
      expect(conv.args.capturedViewport?.innerWidth).toBe(sv!.w);
      expect(conv.args.capturedViewport?.innerHeight).toBe(sv!.h);
    }
  });

  test("top-level and pre-converted viewport shapes also convert (first valid wins)", async () => {
    const { vaultArgsFromManifest } = await import("../client/src/vault-contract");
    const base = {
      url: "https://x.example/products/p",
      capturedAt: new Date().toISOString(),
      companionVersion: "2.0.6",
      rawV2: { renderedHtml: "<html></html>", cssBundle: [], shopifyProductJson: "", elementGeometryMap: [] },
    };
    const topLevel = vaultArgsFromManifest(
      { ...base, viewport: { w: 1440, h: 900 } } as never,
      base.url,
    );
    expect("args" in topLevel && topLevel.args.capturedViewport?.innerWidth).toBe(1440);
    const converted = vaultArgsFromManifest(
      { ...base, capturedViewport: { innerWidth: 1920, innerHeight: 1080 } } as never,
      base.url,
    );
    expect("args" in converted && converted.args.capturedViewport?.innerWidth).toBe(1920);
    // A zero rawV2 read falls through to the top-level stamp.
    const zeroFirst = vaultArgsFromManifest(
      { ...base, rawV2: { ...(base.rawV2 as object), viewport: { w: 0, h: 0 } }, viewport: { w: 1500, h: 950 } } as never,
      base.url,
    );
    expect("args" in zeroFirst && zeroFirst.args.capturedViewport?.innerWidth).toBe(1500);
  });

  test("the gate names an ABSENT field as missing, and a narrow one by its pixels", async () => {
    const src = readFileSync("server/src/actions.ts", "utf8");
    expect(src).toContain("VAULT_VIEWPORT_MISSING");
    expect(src).toContain("VAULT_VIEWPORT_TOO_NARROW");
    expect(src).not.toContain("capture thiếu viewport hoặc hẹp hơn");
  });

  test("capture stamps the viewport at the envelope top level; the popup warns on a missing one", () => {
    const cap = readFileSync("tools/chrome-companion/capture.js", "utf8");
    expect(cap).toContain("viewport: vp,");
    expect(cap).toContain('var COMPANION_VERSION = "2.2.0"');
    const pop = readFileSync("tools/chrome-companion/popup.js", "utf8");
    expect(pop).toContain("KHÔNG mang viewport hợp lệ");
  });

  test("the bridge serves a normalized-key fallback and reports release 2.8 in lockstep", () => {
    const ps1 = readFileSync("tools/local-preview-bridge/bridge.ps1", "utf8");
    expect(ps1).toContain('"release":"2.8"');
    expect(ps1).toContain("Cau noi Local Preview v2.8 dang chay");
    expect(ps1).toContain("UNAMBIGUOUS");
    const bat = readFileSync("tools/local-preview-bridge/Mo-Cau-Noi-Local-Preview.bat", "utf8");
    expect(bat).toContain("v2.8");
  });
});

describe("Build 50 · A3 — queue watchdog (pure)", () => {
  test("a job queued >2 min with presence ready is named; every quiet case stays silent", async () => {
    const { queueWatchdog } = await import("../client/src/clone-shared");
    const now = 1_000_000_000;
    const job = { id: 45, state: "queued", createdAtMs: now - 150_000 };
    const w = queueWatchdog({ jobs: [job], presenceReady: true, claimBlockedReason: "", nowMs: now });
    expect(w?.jobId).toBe(45);
    expect(w?.reason).toBe("queue_unclaimed:claim_loop_silent");
    const named = queueWatchdog({ jobs: [job], presenceReady: true, claimBlockedReason: "editor_busy", nowMs: now });
    expect(named?.reason).toBe("queue_unclaimed:editor_busy");
    expect(queueWatchdog({ jobs: [job], presenceReady: false, claimBlockedReason: "", nowMs: now })).toBeNull();
    expect(queueWatchdog({ jobs: [{ ...job, createdAtMs: now - 60_000 }], presenceReady: true, claimBlockedReason: "", nowMs: now })).toBeNull();
    expect(queueWatchdog({ jobs: [{ ...job, state: "claimed" }], presenceReady: true, claimBlockedReason: "", nowMs: now })).toBeNull();
    expect(queueWatchdog({ jobs: [], presenceReady: true, claimBlockedReason: "", nowMs: now })).toBeNull();
  });

  test("the claim loop self-recovers in source (unmark on throw, cooldown release, repeatable adoption)", () => {
    const app = readFileSync("client/src/App.tsx", "utf8");
    expect(app).toContain("autoJobHandledRef.current = null;");
    // Build 51 (Step 5): adoption still runs only while
    // nothing is handled — now inside the work gate, after
    // the authoritative claim returns no job.
    expect(app).toContain("if (!autoJobHandledRef.current) {");
    const auto = readFileSync("client/src/autopilot.tsx", "utf8");
    expect(auto).toContain("queueWatchdog({");
    expect(auto).toContain("Watchdog: job #");
  });
});

describe("Build 50 · A2 — durable report delivery", () => {
  test("the outbox + ladder exist in the editor; the settle names the unsaved state", () => {
    const ed = readFileSync("client/src/editor.tsx", "utf8");
    expect(ed).toContain("csp-report-outbox:");
    expect(ed).toContain("REPORT_SAVE_RETRY_DELAYS_MS");
    expect(ed).toContain("report_unsaved_local_only");
    expect(ed).toContain("saveReportDurable");
  });

  test("completeVerificationJob revives an expired job whose report was created after the claim", async () => {
    const { drizzle } = await import("drizzle-orm/bun-sqlite");
    const { readdirSync, readFileSync } = await import("node:fs");
    const sqlite = new Database(":memory:");
    for (const name of readdirSync("drizzle").filter((n) => n.endsWith(".sql")).sort()) {
      for (const stmt of readFileSync(`drizzle/${name}`, "utf8").split("--> statement-breakpoint")) {
        const s2 = stmt.trim();
        if (s2) sqlite.exec(s2);
      }
    }
    const schema = await import("../server/src/schema");
    const db = drizzle(sqlite, { schema });
    const fakeCtx = (d: typeof db) => ({
      db: () => d,
      blobs: { put: async () => {}, getUrl: async (k: string) => `https://blobs.invalid/${k}` },
      user: { id: "test" },
    });
    const { Actions } = await import("../server/src/actions");
    const now = new Date();
    const [analysis] = await db.insert(schema.analyses).values({
      url: "https://x.example/products/p", pageTitle: "P", source: "html", partial: false,
      formJson: "{}", createdAt: now, updatedAt: now,
    }).returning();
    const claimedAt = new Date(now.getTime() - 20 * 60_000);
    const [job] = await db.insert(schema.verificationJobs).values({
      analysisId: analysis!.id, state: "expired", claimedAt,
      expiresAt: new Date(now.getTime() + 600_000), createdAt: claimedAt, updatedAt: now,
    }).returning();
    const [report] = await db.insert(schema.verificationReports).values({
      analysisId: analysis!.id, runId: "verify-recovered-1", reportJson: "{\"checks\":[]}",
      createdAt: new Date(claimedAt.getTime() + 60_000),
    }).returning();
    const revived = await Actions.completeVerificationJob.handler(
      fakeCtx(db) as never,
      Actions.completeVerificationJob.request.parse({ jobId: job!.id, reportId: report!.id }),
    );
    expect(revived.ok).toBe(true);
    const after = await db.select().from(schema.verificationJobs);
    expect(after[0]?.state).toBe("reported");
    expect(after[0]?.failReason).toBe("recovered_after_expiry");
    // A report from BEFORE the claim is not this job's run.
    const [job2] = await db.insert(schema.verificationJobs).values({
      analysisId: analysis!.id, state: "expired", claimedAt,
      expiresAt: new Date(now.getTime() + 600_000), createdAt: claimedAt, updatedAt: now,
    }).returning();
    const [oldReport] = await db.insert(schema.verificationReports).values({
      analysisId: analysis!.id, runId: "verify-old-0", reportJson: "{\"checks\":[]}",
      createdAt: new Date(claimedAt.getTime() - 60_000),
    }).returning();
    const refused = await Actions.completeVerificationJob.handler(
      fakeCtx(db) as never,
      Actions.completeVerificationJob.request.parse({ jobId: job2!.id, reportId: oldReport!.id }),
    );
    expect(refused.ok).toBe(false);
  });
});

describe("Build 50 · A4 — the one-button pipeline exists with named stages", () => {
  test("autopilot carries the pipeline: Sync → buildDraftFromVault → queueVerificationJob per benchmark", () => {
    const auto = readFileSync("client/src/autopilot.tsx", "utf8");
    expect(auto).toContain("runFullPipeline");
    expect(auto).toContain("api.buildDraftFromVault({ url: b.url })");
    expect(auto).toContain("api.queueVerificationJob({ analysisId: draftId })");
    expect(auto).toContain("Chặng Sync");
    expect(auto).toContain("Chặng Dựng nháp");
    expect(auto).toContain("Chặng Xếp Stage 3");
  });
});

// ---------------------------------------------------------------------
// Build 50 — Class B: FeetyFirst fidelity (Stage 3 on draft 155 +
// Main's eye pass, run verify-mx7qjjzu-8u56, 2026-12-03 23:12).
// ---------------------------------------------------------------------

describe("Build 50 · B4 — repeater card titles bind per item", () => {
  test("an h3 title wrapped in <strong> binds as an item leaf with distinct values", async () => {
    const { buildPreservedSection } = await import("../server/src/preservation");
    const card = (img: string, title: string, body: string) =>
      `<li class="multicolumn-list__item grid__item slider__slide"><div class="multicolumn-card"><div class="multicolumn-card__image-wrapper"><img src="${img}" alt=""></div><div class="multicolumn-card__info"><h3 class="inline-richtext"><strong>${title}</strong></h3><div class="rte"><p>${body}</p></div></div></div></li>`;
    const rawHtml = `<div class="multicolumn"><ul class="multicolumn-list">` +
      card("https://x/a.png", "Improve Your Posture", "Body one text here") +
      card("https://x/b.png", "Energized Steps", "Body two text here") +
      card("https://x/c.png", "Personalized Fit", "Body three text here") +
      card("https://x/d.png", "Simple Care", "Body four text here") +
      `</ul></div>`;
    const data = buildPreservedSection({
      sectionId: "multicolumn_test",
      rawHtml,
      sourceOrigin: "https://example.com",
      cssTexts: [],
    });
    const block = (data.blocks ?? [])[0];
    expect(block).toBeTruthy();
    const titles = (block?.items ?? []).map((it) =>
      Object.values(it.values).find((v) => /Posture|Energized|Personalized|Simple/.test(v)),
    );
    expect(new Set(titles).size).toBe(4);
    expect(titles).toContain("Improve Your Posture");
  });

  test("a multicolumn section without a distilled list rule gets the row belt", async () => {
    const { preservedSectionHtml } = await import("../client/src/export");
    const html = preservedSectionHtml({
      id: "sec-multi",
      sourceSectionId: "multicolumn_x",
      moduleId: null,
      zone: "body",
      html: `<ul class="multicolumn-list"><li class="multicolumn-list__item">A</li></ul>`,
      css: ".multicolumn-card{color:red}",
      settings: [],
      blocks: [],
    } as never);
    expect(html).toContain(".multicolumn-list{display:flex");
  });
});

describe("Build 50 · B5 — app-widget shells render as slots", () => {
  test("appWidgetOf keys on the widget ROOT marker, never a badge", async () => {
    const { appWidgetOf } = await import("../server/src/preservation");
    expect(
      appWidgetOf(
        `<div id="judgeme_product_reviews" class="jdgm-widget jdgm-review-widget" data-product-id="1"></div>`,
      ),
    ).toBe("Judge.me");
    // a preview badge inside a product card is NOT a widget root
    expect(
      appWidgetOf(
        `<div class="card"><span class="jdgm-preview-badge" data-id="1">★★★★★</span><p>Cloud Insoles</p></div>`,
      ),
    ).toBeNull();
    expect(appWidgetOf(`<div class="multicolumn">Cards</div>`)).toBeNull();
  });

  test("the render is a labelled slot keeping the section identity", async () => {
    const { preservedSectionHtml } = await import("../client/src/export");
    const html = preservedSectionHtml({
      id: "sec-jdgm",
      sourceSectionId: "reviews_x",
      moduleId: null,
      zone: "body",
      html: `<div class="jdgm-widget"></div>`,
      css: "",
      settings: [],
      blocks: [],
      appWidget: "Judge.me",
    } as never);
    expect(html).toContain('data-preserved-section="sec-jdgm"');
    expect(html).toContain("KHUNG APP — Judge.me");
  });
});

describe("Build 50 · B6 — preserved comparison icons rebind to the row data", () => {
  const sectionHtml = (rows: number) =>
    `<table><thead><tr><th></th><th>Us</th><th>Them</th></tr></thead><tbody>` +
    Array.from({ length: rows }, (_, i) =>
      `<tr><td>Row ${i + 1}</td><td><img src="check.png" alt=""></td><td><img src="check.png" alt=""></td></tr>`,
    ).join("") +
    `</tbody></table>`;

  test("a negative row's own-brand cell becomes a cross, per the data", async () => {
    const { preservedSectionHtml } = await import("../client/src/export");
    const html = preservedSectionHtml(
      {
        id: "sec-cmp",
        sourceSectionId: "cmp_x",
        moduleId: "comparison",
        zone: "body",
        html: sectionHtml(2),
        css: "",
        settings: [],
        blocks: [],
      } as never,
      {
        comparisonRows: [
          { label: "Soft", ours: true, theirs: false },
          { label: "Expensive", ours: false, theirs: true },
        ] as never,
      },
    );
    const icons = [...html.matchAll(/data-csp-icon="(check|cross)"/g)].map((m) => m[1]);
    // row order: [ours, theirs] per row — Soft ✓/✗, Expensive ✗/✓
    expect(icons).toEqual(["check", "cross", "cross", "check"]);
  });

  test("a row-count mismatch leaves the source table untouched", async () => {
    const { preservedSectionHtml } = await import("../client/src/export");
    const html = preservedSectionHtml(
      {
        id: "sec-cmp2",
        sourceSectionId: "cmp_y",
        moduleId: "comparison",
        zone: "body",
        html: sectionHtml(3),
        css: "",
        settings: [],
        blocks: [],
      } as never,
      { comparisonRows: [{ label: "Only", ours: true, theirs: true }] as never },
    );
    expect(html).not.toContain("data-csp-icon");
  });
});

describe("Build 50 · B1/B4/B5 — the REAL FeetyFirst vault rebuild", () => {
  test(
    "buy-box floor stamps the form section; posture titles distinct; region-39 is a Judge.me shell",
    async () => {
      const db = new Database("app.db", { readonly: true });
      const row = db
        .query("SELECT manifest_json FROM source_manifests WHERE url=?")
        .get("https://feetyfirst.com/products/cloud-insoles") as { manifest_json: string } | null;
      if (!row) return; // fixture DBs without the production manifest skip
      const { vaultArgsFromManifest } = await import("../client/src/vault-contract");
      const conv = vaultArgsFromManifest(
        JSON.parse(row.manifest_json),
        "https://feetyfirst.com/products/cloud-insoles",
      ) as { args?: unknown };
      expect(conv.args).toBeTruthy();
      const { parseVaultPayload, draftFromVaultPayload } = await import("../server/src/actions");
      const payload = parseVaultPayload(JSON.stringify(conv.args));
      const { draft } = draftFromVaultPayload(payload!, "https://feetyfirst.com/products/cloud-insoles");
      const d = draft as unknown as {
        sectionDomOrder?: Record<string, number>;
        sectionSourceIds?: Record<string, string>;
        preservedSections?: {
          regionId: string;
          appWidget?: string;
          blocks?: { items: { values: Record<string, string> }[] }[];
        }[];
      };
      // B1: the floor — gallery + product_details share the
      // form section's domIndex 0 (before the fix both were
      // absent and the buy box rendered last).
      expect(d.sectionDomOrder?.["gallery"]).toBe(0);
      expect(d.sectionDomOrder?.["product_details"]).toBe(0);
      expect(d.sectionSourceIds?.["product_details"]).toContain("__main");
      // B4: the posture multicolumn's per-item titles differ.
      // Build 76 (WS-G): region ids are positional — the
      // coverage inventory now also registers FeetyFirst's
      // header-group announcement section, shifting later
      // ids by one (posture region-30 -> region-31,
      // Judge.me region-39 -> region-40).
      const multi = (d.preservedSections ?? []).find((p) => p.regionId === "region-31");
      const titles = (multi?.blocks?.[0]?.items ?? [])
        .map((it) => Object.values(it.values).find((v) => /Posture|Energized|Personalized|Simple/.test(v)))
        .filter(Boolean);
      expect(new Set(titles).size).toBe(4);
      // B5: region-40 (was 39 before Build 76 WS-G) is
      // stamped as the Judge.me shell.
      const r39 = (d.preservedSections ?? []).find((p) => p.regionId === "region-40");
      expect(r39?.appWidget).toBe("Judge.me");
    },
    60_000,
  );
});
