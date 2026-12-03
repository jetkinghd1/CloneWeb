// Handoff 4B — WS3 (Stage 3B visual semantics), WS4 (P0
// blockers, SHIP_STATUS, ratchet locks), WS5
// (CLONEABILITY_VERDICT). The semantic assertions run over
// hand-built scan data in the exact shape paritySemanticScan
// produces; the PASS case and each FAIL mutation isolate one
// sub-assertion at a time.

import { describe, expect, test } from "bun:test";
import {
  buildDeterministicDraft,
  computeCloneabilityVerdict,
  type CloneabilitySignals,
} from "../server/src/actions";
import {
  computeVerificationReport,
  evaluateP0Blockers,
  shipStatusOf,
  type CloneProbeTelemetry,
  type SourceBehaviorManifest,
} from "../client/src/verification";
import type { SemanticRegion, SemanticScan } from "../client/src/parity-probes";
import type { PriceFormat } from "../client/src/price-format";
import {
  checkRatchetLocks,
  extractSectionFragment,
  fragmentHash,
  type RatchetLock,
} from "../client/src/ratchet";
import { readFileSync } from "node:fs";

const USD_FMT: PriceFormat = {
  symbol: "$",
  position: "prefix",
  thousandsSep: ",",
  decimalSep: ".",
  decimals: 2,
  symbolSpace: false,
};

function region(over: Partial<SemanticRegion>): SemanticRegion {
  return {
    key: "k",
    heading: "",
    media: 0,
    mediaKeys: [],
    firstMediaKey: "",
    cards: 0,
    firstRow: 0,
    cardTexts: [],
    ...over,
  };
}

const SRC_SEM: SemanticScan = {
  order: ["template--1__main", "template--1__slider"],
  buyBoxKey: "template--1__main",
  regions: [
    region({
      key: "template--1__main",
      heading: "Massage Insoles",
      media: 5,
      mediaKeys: ["orange-1", "orange-2", "orange-3", "orange-4", "orange-5"],
      firstMediaKey: "orange-1",
    }),
    region({
      key: "template--1__slider",
      heading: "Made for every moment",
      media: 5,
      mediaKeys: ["trail", "ward", "gym", "beach", "trail-2"],
      cards: 5,
      firstRow: 5,
      cardTexts: ["aa01", "aa02", "aa03", "aa04", "aa05"],
    }),
  ],
};

function cloneSem(over: Partial<SemanticScan> = {}): SemanticScan {
  return {
    order: ["product_details", "use_cases"],
    buyBoxKey: "product_details",
    regions: [
      region({
        key: "product_details",
        heading: "Massage Insoles",
        media: 5,
        mediaKeys: ["orange-1", "orange-2", "orange-3", "orange-4", "orange-5"],
        firstMediaKey: "orange-1",
      }),
      region({
        key: "use_cases",
        heading: "Made for every moment",
        media: 5,
        mediaKeys: ["trail", "ward", "gym", "beach", "trail-2"],
        cards: 5,
        firstRow: 5,
        cardTexts: ["aa01", "aa02", "aa03", "aa04", "aa05"],
      }),
    ],
    ...over,
  };
}

const SRC_ACC = [
  { region: "template--1__main", kind: "disclosure", count: 3 },
  { region: "template--1__main", kind: "faq", count: 4 },
];
const CLONE_ACC_OK = [
  { region: "product_details", kind: "disclosure", count: 3 },
  { region: "product_details", kind: "faq", count: 4 },
];

function telemetry(sem: SemanticScan | null, acc = CLONE_ACC_OK): CloneProbeTelemetry {
  return {
    url: "http://127.0.0.1:4173/verify/?run=x",
    capturedAt: new Date().toISOString(),
    images: { total: 12, broken: [] },
    videos: [],
    countdown: { present: false, slotOnly: false, textAt0: "", textAt1200: "", ticking: false },
    gallery: {
      present: true,
      slideCount: 5,
      activeBefore: 0,
      activeAfter: 1,
      mediaBefore: "a.jpg",
      mediaAfter: "b.jpg",
      clickChangesMedia: true,
    },
    accordion: { present: true, itemCount: 7, openBefore: false, openAfter: true, clickChangesState: true, regions: acc },
    bundleTotal: { present: true, visible: true, text: "Total $45.90", totalPrice: "$45.90", tierPrice: "$45.90", matchesTier: true },
    interactionSweep: { total: 10, dead: 0, controls: [] },
    consoleErrors: [],
    failedRequests: [],
    priceSamples: ["$29.95"],
    marqueePresent: false,
    semantics: sem,
    overflowX: { px: 0, widest: "" },
    rawTokenLeaks: 0,
    tofuGlyphs: 0,
  } as CloneProbeTelemetry;
}

function manifest(sem: SemanticScan | null): SourceBehaviorManifest {
  return {
    url: "https://example.com/products/x",
    capturedAt: new Date().toISOString(),
    source: "chrome-companion",
    schemaVersion: "2.0",
    companionVersion: "1.15.0",
    probeContractVersion: "2.0",
    videos: [],
    countdown: { present: false, textAt0: null, textAt1200: null, format: null },
    gallery: { present: true, slideCount: 5, clickChangesMedia: true },
    accordions: { itemCount: 7, initiallyOpenCount: 0, regions: SRC_ACC },
    videosScoped: { total: 0, regions: [] },
    priceSamples: ["$29.95"],
    currencySymbol: "$",
    priceFormat: USD_FMT,
    marqueePresent: false,
    bundleBehavior: { measured: true, showsTotal: true },
    semantics: sem,
  } as SourceBehaviorManifest;
}

function semCheck(sem: SemanticScan | null, acc?: typeof CLONE_ACC_OK) {
  const r = computeVerificationReport({
    runId: "verify-4b",
    analysisId: 1,
    sourceUrl: "https://example.com/products/x",
    bridgeOnline: true,
    telemetry: telemetry(sem, acc),
    manifest: manifest(SRC_SEM),
    expected: {
      currency: "USD",
      priceFormat: USD_FMT,
      hasCountdown: false,
      countdownSlotOnly: false,
      hydrationRequired: false,
      bundleShowTotal: true,
    },
  });
  return r.parityChecks.find((c) => c.id === "parity_visual_semantics")!;
}

describe("WS3 — parity_visual_semantics: the 7 Stage 3B assertions", () => {
  test("matching scans → all 7 sub-assertions PASS", () => {
    const c = semCheck(cloneSem());
    expect(c.state).toBe("VERIFIED_PASS");
    expect(c.evidence).toContain("section_order_equality=PASS");
    expect(c.evidence).toContain("card_visual_topology=PASS");
    expect(c.evidence).toContain("bundle_total_coherence=PASS");
  });

  test("mutation: clone sections reordered → section_order_equality FAILs the check", () => {
    const sem = cloneSem();
    sem.regions = [sem.regions[1]!, sem.regions[0]!];
    const c = semCheck(sem);
    expect(c.state).toBe("VERIFIED_FAIL");
    expect(c.evidence).toContain("section_order_equality=FAIL");
  });

  test("mutation: FAQ duplicated into a second zone (draft 141's D2) → zone_placement_match FAILs", () => {
    const acc = [
      ...CLONE_ACC_OK,
      { region: "faq", kind: "faq", count: 4 },
    ];
    const c = semCheck(cloneSem(), acc);
    expect(c.state).toBe("VERIFIED_FAIL");
    expect(c.evidence).toContain("zone_placement_match=FAIL");
  });

  test("mutation: a foreign image in the clone gallery → gallery_variant_scope FAILs", () => {
    const sem = cloneSem();
    sem.regions[0] = region({
      ...sem.regions[0]!,
      mediaKeys: ["orange-1", "orange-2", "orange-3", "orange-4", "use-case-photo"],
    });
    const c = semCheck(sem);
    expect(c.state).toBe("VERIFIED_FAIL");
    expect(c.evidence).toContain("gallery_variant_scope=FAIL");
  });

  test("mutation: card rail stacks 1-wide (Tier B collapse) → card_visual_topology FAILs", () => {
    const sem = cloneSem();
    sem.regions[1] = region({ ...sem.regions[1]!, firstRow: 1 });
    const c = semCheck(sem);
    expect(c.state).toBe("VERIFIED_FAIL");
    expect(c.evidence).toContain("card_visual_topology=FAIL");
  });

  test("mutation: clone renders a Total the source never shows → bundle_total_coherence FAILs", () => {
    const m = manifest(SRC_SEM);
    m.bundleBehavior = { measured: true, showsTotal: false };
    const r = computeVerificationReport({
      runId: "verify-4b",
      analysisId: 1,
      sourceUrl: "https://example.com/products/x",
      bridgeOnline: true,
      telemetry: telemetry(cloneSem()),
      manifest: m,
      expected: {
        currency: "USD",
        priceFormat: USD_FMT,
        hasCountdown: false,
        countdownSlotOnly: false,
        hydrationRequired: false,
        bundleShowTotal: true,
      },
    });
    const c = r.parityChecks.find((x) => x.id === "parity_visual_semantics")!;
    expect(c.state).toBe("VERIFIED_FAIL");
    expect(c.evidence).toContain("bundle_total_coherence=FAIL");
  });

  test("no semantic scans (pre-1.15.0 capture) → UNVERIFIED, never a guessed verdict", () => {
    const r = computeVerificationReport({
      runId: "verify-4b",
      analysisId: 1,
      sourceUrl: "https://example.com/products/x",
      bridgeOnline: true,
      telemetry: telemetry(null),
      manifest: manifest(null),
      expected: {
        currency: "USD",
        priceFormat: USD_FMT,
        hasCountdown: false,
        countdownSlotOnly: false,
        hydrationRequired: false,
        bundleShowTotal: true,
      },
    });
    const c = r.parityChecks.find((x) => x.id === "parity_visual_semantics")!;
    expect(c.state).toBe("UNVERIFIED");
  });
});

// ---------------------------------------------------------------------
// WS4 — P0 blockers + SHIP_STATUS
// ---------------------------------------------------------------------

describe("WS4 — the 7 P0 hard blockers drive SHIP_STATUS", () => {
  const base = {
    blocked: null,
    checks: [] as never[],
    parityChecks: [] as never[],
    telemetry: telemetry(cloneSem()),
    manifest: manifest(SRC_SEM),
  };

  test("clean inputs → no blockers; all-pass → CLONE_READY", () => {
    expect(evaluateP0Blockers(base)).toEqual([]);
    expect(
      shipStatusOf({
        blockers: [],
        checks: [{ id: "images", label: "", state: "VERIFIED_PASS" }],
        parityChecks: [],
      }),
    ).toBe("CLONE_READY");
  });

  test("dead control + overflow + token leak + tofu each raise their blocker", () => {
    const t = telemetry(cloneSem());
    t.interactionSweep = { total: 9, dead: 1, controls: [] };
    t.overflowX = { px: 240, widest: "DIV.expert-card" };
    t.rawTokenLeaks = 2;
    t.tofuGlyphs = 3;
    const blockers = evaluateP0Blockers({ ...base, telemetry: t });
    const ids = blockers.map((b) => b.id);
    expect(ids).toContain("DEAD_INTERACTIVE");
    expect(ids).toContain("HORIZONTAL_OVERFLOW_BLOWOUT");
    expect(ids).toContain("RAW_TEMPLATE_LEAK");
    expect(ids).toContain("BROKEN_MEDIA_OR_TOFU_GLYPHS");
    expect(
      shipStatusOf({ blockers, checks: [], parityChecks: [] }),
    ).toBe("BLOCKED");
  });

  test("§12 repeater definition: >=3 identical clone cards where the source's are distinct", () => {
    const sem = cloneSem();
    sem.regions[1] = region({
      ...sem.regions[1]!,
      cardTexts: ["dup1", "dup1", "dup1", "aa04", "aa05"],
    });
    const blockers = evaluateP0Blockers({
      ...base,
      telemetry: telemetry(sem),
    });
    expect(blockers.map((b) => b.id)).toContain("CLONED_REPEATER_CARDS");
    // Counterfactual: the source ALSO repeats the same card
    // (a genuine loop rail) → not a blocker.
    const src2 = structuredClone(SRC_SEM);
    src2.regions[1]!.cardTexts = ["dup1", "dup1", "dup1", "aa04", "aa05"];
    const blockers2 = evaluateP0Blockers({
      ...base,
      telemetry: telemetry(sem),
      manifest: manifest(src2),
    });
    expect(blockers2.map((b) => b.id)).not.toContain(
      "CLONED_REPEATER_CARDS",
    );
  });

  test("a stale capture blocks as STALE_DRAFT", () => {
    const blockers = evaluateP0Blockers({
      ...base,
      blocked: { state: "BLOCKED_STALE_MANIFEST", detail: "stale" } as never,
    });
    expect(blockers[0]?.id).toBe("STALE_DRAFT");
  });
});

// ---------------------------------------------------------------------
// WS4 — ratchet locks machinery
// ---------------------------------------------------------------------

describe("WS4 — ratchet locks: drift is caught, stability passes", () => {
  const html = `<body><div class="csp-preserved-scope" data-preserved-section="sec-region-58"><div class="expert"><p>Quote text here</p></div></div><div data-csp-module="faq"><p>FAQ</p></div></body>`;
  const frag = extractSectionFragment(html, "sec-region-58")!;
  const lock: RatchetLock = {
    page: "stepprs",
    sectionKey: "sec-region-58",
    outputHash: fragmentHash(frag),
    orderIndex: 12,
    itemCount: 1,
    mediaCount: 0,
    lockedAt: "2026-12-02",
    proof: "synthetic",
  };

  test("fragment extraction is depth-correct over nested same-tag elements", () => {
    expect(frag).toContain("Quote text here");
    expect(frag).not.toContain("FAQ");
    expect(extractSectionFragment(html, "missing")).toBeNull();
  });

  test("an unchanged render produces zero drift", () => {
    expect(
      checkRatchetLocks([lock], new Map([["stepprs", html]])),
    ).toEqual([]);
  });

  test("mutation: one changed word inside the locked section → hash_mismatch", () => {
    const drifted = html.replace("Quote text here", "Quote text CHANGED");
    const drifts = checkRatchetLocks([lock], new Map([["stepprs", drifted]]));
    expect(drifts).toHaveLength(1);
    expect(drifts[0]?.reason).toBe("hash_mismatch");
  });

  test("mutation: the locked section disappears → missing_section", () => {
    const drifts = checkRatchetLocks(
      [lock],
      new Map([["stepprs", "<body><p>nothing</p></body>"]]),
    );
    expect(drifts[0]?.reason).toBe("missing_section");
  });

  test("§12 contract fields: an item-count change with identical prose is still drift", () => {
    const profiles = new Map([
      [
        "stepprs",
        new Map([
          [
            "sec-region-58",
            { orderIndex: 12, textFingerprint: "x", itemCount: 2, mediaCount: 0 },
          ],
        ]),
      ],
    ]);
    const drifts = checkRatchetLocks([lock], new Map([["stepprs", html]]), {
      profiles,
    });
    expect(drifts[0]?.reason).toBe("contract_mismatch");
  });

  test("the shipped locks file parses and every lock in it (none yet) is well-formed", () => {
    const file = JSON.parse(
      readFileSync("docs/qa/ratchet-locks.json", "utf8"),
    ) as { version: number; locks: RatchetLock[] };
    expect(file.version).toBe(1);
    expect(Array.isArray(file.locks)).toBe(true);
    for (const l of file.locks) {
      expect(typeof l.page).toBe("string");
      expect(typeof l.outputHash).toBe("string");
    }
  });
});

// ---------------------------------------------------------------------
// WS5 — CLONEABILITY_VERDICT pre-flight
// ---------------------------------------------------------------------

describe("WS5 — CLONEABILITY_VERDICT: canonical-5 contract (Build 43 amendment, Carbon Q5)", () => {
  // SUPERSEDES the Handoff 4B trigger set: the canonical 5
  // triggers evaluate ONLY on the post-JS browser DOM (the
  // vault snapshot — evaluateVaultCloneability, covered in
  // tests/build43-vault-preflight.test.ts). The server-fetch
  // path below is PROVISIONAL: fetch failures and unseen
  // anchors resolve to NEEDS_COMPANION_SYNC, never
  // SKIP_UNSUPPORTED; deterrent_lockdown and
  // hydration_shell_only no longer exist as triggers.
  const clean: CloneabilitySignals = {
    htmlChars: 500_000,
    hasPayload: false,
    bodyTextChars: 40_000,
    scriptTags: 30,
    hasCartForm: true,
    hasProductJson: true,
    priceSampleCount: 12,
    accessWall: false,
    deterrent: false,
  };

  test("a normal product page is CLONEABLE", () => {
    expect(computeCloneabilityVerdict(clean)).toEqual({
      verdict: "CLONEABLE",
      triggers: [],
    });
  });

  test("nothing arrived → NEEDS_COMPANION_SYNC (no_html), never SKIP_UNSUPPORTED", () => {
    const v = computeCloneabilityVerdict({
      ...clean,
      htmlChars: 0,
      hasCartForm: false,
      hasProductJson: false,
      priceSampleCount: 0,
    });
    expect(v.verdict).toBe("NEEDS_COMPANION_SYNC");
    expect(v.triggers).toContain("no_html");
  });

  test("a JS shell on the fetch path → NEEDS_COMPANION_SYNC when anchors are unseen; a payload decides on DOM signals", () => {
    const shell: CloneabilitySignals = {
      ...clean,
      bodyTextChars: 60,
      hasProductJson: false,
      hasCartForm: false,
      priceSampleCount: 0,
    };
    expect(computeCloneabilityVerdict(shell).verdict).toBe(
      "NEEDS_COMPANION_SYNC",
    );
    // The same shell AS a browser snapshot: no anchors in the
    // DOM itself → the canonical no_commerce_anchor trigger.
    const withPayload = computeCloneabilityVerdict({
      ...shell,
      hasPayload: true,
    });
    expect(withPayload.verdict).toBe("SKIP_UNSUPPORTED");
    expect(withPayload.triggers).toContain("no_commerce_anchor");
  });

  test("deterrent lockdown is NOT a trigger anymore (Carbon Q5 rejection)", () => {
    const locked: CloneabilitySignals = { ...clean, deterrent: true };
    expect(computeCloneabilityVerdict(locked).verdict).toBe("CLONEABLE");
    expect(
      computeCloneabilityVerdict({ ...locked, hasPayload: true }).verdict,
    ).toBe("CLONEABLE");
  });

  test("no commerce anchor on the fetch path → NEEDS_COMPANION_SYNC; on a snapshot → SKIP_UNSUPPORTED", () => {
    const bare: CloneabilitySignals = {
      ...clean,
      hasCartForm: false,
      hasProductJson: false,
      priceSampleCount: 0,
    };
    expect(computeCloneabilityVerdict(bare).verdict).toBe(
      "NEEDS_COMPANION_SYNC",
    );
    const v = computeCloneabilityVerdict({ ...bare, hasPayload: true });
    expect(v.verdict).toBe("SKIP_UNSUPPORTED");
    expect(v.triggers).toContain("no_commerce_anchor");
  });

  test("the Stepprs fixture stamps CLONEABLE on the built draft", async () => {
    const html = await Bun.file("tests/fixtures/stepprs-massage.html").text();
    const { draft } = buildDeterministicDraft(
      html,
      "https://stepprs.com/products/massage",
      {},
    );
    expect(draft.cloneabilityVerdict).toBe("CLONEABLE");
    expect(draft.cloneabilityTriggers).toEqual([]);
  });
});
