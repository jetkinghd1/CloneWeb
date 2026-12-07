// Build 60 (B60-2) — video playback-mode parity (Gemini ruling
// 2026-12-07, Option A): the source's OBSERVED rest state is
// the oracle. Ambient source videos must render the ambient
// contract and be OBSERVED playing in view; click-to-play
// videos rest paused at 0 behind a visible trigger. A capture
// with no video facts at all is UNVERIFIED_MISSING_FIELD
// (videoPlaybackProbe), never a guessed mode. The sabotage
// lock: a page-side pause() loop (attributes intact) must
// flip the observed verdict and parity_videos to FAIL.

import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { chromium } from "playwright";
import {
  applyVideoPlaybackContract,
  playbackModeFromFact,
} from "../client/src/video-playback";
import {
  applyDraft,
  blankForm,
  modulesFromDetected,
} from "../client/src/clone-shared";
import { buildLocalPreviewFiles } from "../client/src/shopify-export";
import { buildVerificationFiles } from "../client/src/verification-probe";
import {
  computeVerificationReport,
  type CloneProbeTelemetry,
  type SourceBehaviorManifest,
  type VerificationExpectation,
} from "../client/src/verification";
import type { PriceFormat } from "../client/src/price-format";
import { vaultArgsFromManifest } from "../client/src/vault-contract";
import {
  deriveBuyBoxSlide,
  draftFromVaultPayload,
  parseVaultPayload,
} from "../server/src/actions";

const STEPPILLOW_URL = "https://steppillow.com/products/steppillow-insoles";

describe("Build 60 · B60-2 — playback mode derivation", () => {
  test("observed playing at rest → ambient_autoplay", () => {
    expect(
      playbackModeFromFact({
        playing: true,
        muted: true,
        hasProgressBar: false,
        hasVolumeControl: false,
        startsWithSound: false,
      }),
    ).toBe("ambient_autoplay");
  });
  test("2.1.1 IDL field playingAtRest → ambient_autoplay", () => {
    expect(
      playbackModeFromFact({
        playing: false,
        muted: true,
        hasProgressBar: false,
        hasVolumeControl: false,
        startsWithSound: false,
        playingAtRest: true,
      }),
    ).toBe("ambient_autoplay");
  });
  test("paused with chrome → click_to_play", () => {
    expect(
      playbackModeFromFact({
        playing: false,
        muted: false,
        hasProgressBar: true,
        hasVolumeControl: true,
        startsWithSound: false,
      }),
    ).toBe("click_to_play");
  });
});

describe("Build 60 · B60-2 — renderer contract normalization", () => {
  test("ambient stamp rewrites the tag to the ambient contract", () => {
    const out = applyVideoPlaybackContract(
      `<video data-csp-playback="ambient_autoplay" poster="p.jpg" preload="none" controls width="100%"><source src="v.mp4"></video>`,
    );
    expect(out).toContain("autoplay");
    expect(out).toContain("muted");
    expect(out).toContain("loop");
    expect(out).toContain("playsinline");
    expect(out).toContain('preload="auto"');
    expect(out).not.toContain("controls");
    expect(out).not.toContain('preload="none"');
  });
  test("click stamp rewrites the tag to the click contract", () => {
    const out = applyVideoPlaybackContract(
      `<video data-csp-playback="click_to_play" poster="p.jpg" autoplay muted loop playsinline preload="auto"><source src="v.mp4"></video>`,
    );
    expect(out).toContain("controls");
    expect(out).toContain('preload="metadata"');
    expect(out).not.toContain("autoplay");
    expect(out).not.toContain("muted");
    expect(out).not.toContain("loop");
  });
  test("counterfactual: an unstamped video passes through byte-identical", () => {
    const html = `<video poster="p.jpg" preload="none" loop muted><source src="v.mp4"></video>`;
    expect(applyVideoPlaybackContract(html)).toBe(html);
  });
});

// --- report-level parity judgments --------------------------------

const USD_FMT: PriceFormat = {
  symbol: "$",
  position: "prefix",
  thousandsSep: ",",
  decimalSep: ".",
  decimals: 2,
  symbolSpace: false,
};
const EXPECTED: VerificationExpectation = {
  currency: "USD",
  priceFormat: USD_FMT,
  hasCountdown: false,
  countdownSlotOnly: false,
  hydrationRequired: false,
  bundleShowTotal: false,
};

function telemetryWith(video: Record<string, unknown>): CloneProbeTelemetry {
  return {
    url: "http://127.0.0.1:4173/verify/?run=x",
    capturedAt: new Date().toISOString(),
    images: { total: 3, broken: [] },
    videos: [
      {
        index: 0,
        src: "./blobs/v",
        muted: true,
        playsInline: true,
        autoplay: true,
        paused: false,
        readyState: 4,
        t0: 0,
        t1: 0,
        isPlaying: false,
        ...video,
      } as never,
    ],
    countdown: {
      present: false,
      slotOnly: false,
      textAt0: null,
      textAt1200: null,
      ticking: false,
    },
    gallery: {
      present: false,
      slideCount: 0,
      activeBefore: -1,
      activeAfter: -1,
      mediaBefore: "",
      mediaAfter: "",
      clickChangesMedia: false,
    },
    accordion: {
      present: false,
      itemCount: 0,
      openBefore: false,
      openAfter: false,
      clickChangesState: false,
    },
    bundleTotal: {
      present: false,
      visible: false,
      text: "",
      totalPrice: null,
      tierPrice: null,
      matchesTier: false,
    },
    interactionSweep: { total: 0, dead: 0, controls: [] },
    rawTokenLeaks: 0,
    markupLeaks: 0,
    sectionPaint: [],
    bundleCoherence: { present: false, coherent: true, detail: "" },
    consoleErrors: [],
    failedRequests: [],
    priceSamples: [],
    marqueePresent: false,
    roleBoxes: [],
    videosScoped: { total: 1, regions: [{ region: "main", kind: "content", count: 1 }] },
  } as CloneProbeTelemetry;
}

function manifestWith(
  videos: SourceBehaviorManifest["videos"],
): SourceBehaviorManifest {
  return {
    url: STEPPILLOW_URL,
    capturedAt: new Date().toISOString(),
    source: "chrome-companion",
    videos,
    countdown: { present: false, textAt0: null, textAt1200: null, format: null },
    gallery: { present: false, slideCount: 0, clickChangesMedia: false },
    accordions: { itemCount: 0, initiallyOpenCount: 0 },
    priceSamples: [],
    currencySymbol: "$",
    priceFormat: USD_FMT,
    marqueePresent: false,
    roleBoxes: [],
    videosScoped: { total: 1, regions: [{ region: "main", kind: "content", count: 1 }] },
  } as SourceBehaviorManifest;
}

function parityVideos(
  manifest: SourceBehaviorManifest,
  telemetry: CloneProbeTelemetry,
) {
  const r = computeVerificationReport({
    runId: "b60-test",
    analysisId: 1,
    sourceUrl: STEPPILLOW_URL,
    bridgeOnline: true,
    telemetry,
    manifest,
    expected: EXPECTED,
  });
  return r.parityChecks.find((c) => c.id === "parity_videos");
}

const AMBIENT_FACT = {
  playing: true,
  muted: true,
  hasProgressBar: false,
  hasVolumeControl: false,
  startsWithSound: false,
};
const CLICK_FACT = {
  playing: false,
  muted: false,
  hasProgressBar: true,
  hasVolumeControl: true,
  startsWithSound: false,
};

describe("Build 60 · B60-2 — parity_videos observed-mode verdicts", () => {
  test("ambient source + clone observed ambient → PASS", () => {
    const c = parityVideos(
      manifestWith([AMBIENT_FACT]),
      telemetryWith({ observedAmbient: true }),
    );
    expect(c?.state).toBe("VERIFIED_PASS");
  });
  test("ambient source + clone NOT observed ambient → FAIL", () => {
    const c = parityVideos(
      manifestWith([AMBIENT_FACT]),
      telemetryWith({ observedAmbient: false }),
    );
    expect(c?.state).toBe("VERIFIED_FAIL");
  });
  test("no video facts at all + scoped videos exist → UNVERIFIED_MISSING_FIELD(videoPlaybackProbe)", () => {
    const c = parityVideos(
      manifestWith([]),
      telemetryWith({ observedAmbient: true }),
    );
    expect(c?.state).toBe("UNVERIFIED");
    expect(c?.reason).toBe("missing_field");
    expect(c?.evidence ?? "").toContain(
      "UNVERIFIED_MISSING_FIELD(videoPlaybackProbe)",
    );
  });
  test("click source + clone rests paused, trigger visible, click starts → PASS", () => {
    const c = parityVideos(
      manifestWith([CLICK_FACT]),
      telemetryWith({
        observedAmbient: false,
        restPaused: true,
        triggerVisible: true,
        clickStarted: true,
      }),
    );
    expect(c?.state).toBe("VERIFIED_PASS");
  });
  test("click source + attempted activation did NOT start playback → FAIL", () => {
    const c = parityVideos(
      manifestWith([CLICK_FACT]),
      telemetryWith({
        observedAmbient: false,
        restPaused: true,
        triggerVisible: true,
        clickStarted: false,
      }),
    );
    expect(c?.state).toBe("VERIFIED_FAIL");
  });
});

// --- the real Steppillow capture, end to end ----------------------

function steppillowDraft() {
  const db = new Database("app.db", { readonly: true });
  const row = db
    .query("SELECT manifest_json FROM source_manifests WHERE url = ?")
    .get(STEPPILLOW_URL) as { manifest_json: string } | null;
  if (!row) throw new Error("Steppillow manifest missing from app.db");
  const manifest = JSON.parse(row.manifest_json);
  const conv = vaultArgsFromManifest(manifest) as { args?: unknown };
  if (!conv.args) throw new Error("vault conversion refused");
  const payload = parseVaultPayload(JSON.stringify(conv.args));
  if (!payload) throw new Error("payload parse failed");
  const { draft } = draftFromVaultPayload(payload, STEPPILLOW_URL) as {
    draft: never;
  };
  try {
    (draft as { buyBoxSlide?: unknown }).buyBoxSlide = deriveBuyBoxSlide(
      payload.elementGeometryMap ?? [],
    );
  } catch {
    /* enrichment is best-effort in the witness recipe too */
  }
  return draft;
}

test(
  "the Steppillow capture stamps ambient_autoplay on the player AND the preserved section",
  () => {
    const draft = steppillowDraft() as {
      videoPlayers: { playbackMode?: string }[];
      preservedSections: { html: string }[];
    };
    expect(draft.videoPlayers[0]?.playbackMode).toBe("ambient_autoplay");
    const stamped = draft.preservedSections.some((s) =>
      s.html.includes('data-csp-playback="ambient_autoplay"'),
    );
    expect(stamped).toBe(true);
  },
  60_000,
);

async function buildSteppillowPackage() {
  const draft = steppillowDraft();
  const form = applyDraft(blankForm(), draft as never, STEPPILLOW_URL);
  const modules = modulesFromDetected(
    (draft as { detectedSections: never }).detectedSections,
  );
  const fetcher = async (u: string) => {
    const r = await fetch(u);
    if (!r.ok) return null;
    return new Uint8Array(await r.arrayBuffer());
  };
  const built = await buildLocalPreviewFiles(
    form,
    modules,
    { showImageFrames: true, showVideoFrame: true },
    { sourceUrl: STEPPILLOW_URL },
    fetcher as never,
  );
  if (!built.ok) throw new Error("package build failed");
  return built.files;
}

test(
  "the Steppillow package renders the ambient contract on its video tag",
  async () => {
    const files = await buildSteppillowPackage();
    const idx = files.find((f) => f.path.endsWith("index.html"));
    const html = new TextDecoder().decode(idx!.data);
    const tag = /<video\b[^>]*data-csp-playback[^>]*>/.exec(html)?.[0] ?? "";
    expect(tag).toContain('data-csp-playback="ambient_autoplay"');
    expect(tag).toContain("autoplay");
    expect(tag).toContain('preload="auto"');
    expect(tag).not.toContain("controls");
  },
  180_000,
);

// --- the sabotage lock: pause() with attributes intact ------------

async function runProbeOnPackage(sabotage: boolean) {
  const files = await buildSteppillowPackage();
  const pkg = buildVerificationFiles(files, "b60-sabotage", "http://127.0.0.1:4417");
  const byPath = new Map(pkg.map((f) => [f.path, f.data]));
  let telemetryBody: { telemetry?: CloneProbeTelemetry } | null = null;
  const server = Bun.serve({
    port: 4417,
    async fetch(req) {
      const u = new URL(req.url);
      if (u.pathname === "/telemetry" && req.method === "POST") {
        telemetryBody = (await req.json().catch(() => null)) as never;
        return new Response("{}", {
          headers: { "Content-Type": "application/json" },
        });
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
          : p.endsWith(".jpg") || p.endsWith(".jpeg")
            ? "image/jpeg"
            : p.endsWith(".webp")
              ? "image/webp"
              : p.endsWith(".png")
                ? "image/png"
                : "application/octet-stream";
      return new Response(data as BodyInit, {
        headers: { "Content-Type": type },
      });
    },
  });
  const browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"],
  });
  try {
    const page = await browser.newPage();
    if (sabotage) {
      // The ruling's sabotage: pause every video on a loop —
      // attributes stay exactly as rendered.
      await page.addInitScript(() => {
        setInterval(() => {
          document
            .querySelectorAll("video")
            .forEach((v) => {
              try {
                (v as HTMLVideoElement).pause();
              } catch {
                /* keep sabotaging */
              }
            });
        }, 100);
      });
    }
    await page.goto("http://127.0.0.1:4417/verify/?run=b60-sabotage", {
      waitUntil: "load",
      timeout: 30_000,
    });
    const deadline = Date.now() + 60_000;
    while (!telemetryBody && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 250));
    }
  } finally {
    await browser.close();
    server.stop(true);
  }
  if (!telemetryBody?.telemetry) throw new Error("probe telemetry missing");
  return telemetryBody.telemetry;
}

test(
  "healthy package: the probe OBSERVES the ambient video playing",
  async () => {
    const t = await runProbeOnPackage(false);
    expect(t.videos.length).toBeGreaterThan(0);
    expect(t.videos[0]?.observedAmbient).toBe(true);
    const c = parityVideos(manifestWith([AMBIENT_FACT]), {
      ...t,
      videosScoped: { total: 1, regions: [{ region: "main", kind: "content", count: 1 }] },
    });
    expect(c?.state).toBe("VERIFIED_PASS");
  },
  300_000,
);

test(
  "sabotage: pause() with attributes intact flips observedAmbient and parity_videos to FAIL",
  async () => {
    const t = await runProbeOnPackage(true);
    expect(t.videos.length).toBeGreaterThan(0);
    expect(t.videos[0]?.observedAmbient).toBe(false);
    const c = parityVideos(manifestWith([AMBIENT_FACT]), {
      ...t,
      videosScoped: { total: 1, regions: [{ region: "main", kind: "content", count: 1 }] },
    });
    expect(c?.state).toBe("VERIFIED_FAIL");
  },
  300_000,
);
