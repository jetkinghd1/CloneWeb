// Build 61 · WS2 — verifier & probe contract repairs.
// Each block pins one Gemini-ruling contract with its
// Red-Before-Fix case and, where the ruling demands it, a
// sabotage lock:
//   Q3 — parity_gallery: no source-click equality; the
//        clone's dot-click OCCUPANCY invariant binds.
//   Q4 — resolveVideoPlaybackMode conflict rule + keyed
//        facts; the CloudSole inversion (report 196) heals
//        on the real stored capture.
//   Q5.1 — semantic card counting is painted-instance +
//        signature-deduped: CloudSole FBW reads 6, not 12/8.
//   Q6 — flow.inter_band_dead_space inside
//        evaluateRoleBoxGeometry (+ padding sabotage).
//   Q2 — visual.no_unrendered_icon_ligature detector +
//        sabotage (svg swapped back to a raw span).

import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  resolveVideoPlaybackMode,
  videoHtmlContractsFromHtml,
  type VideoHtmlContract,
} from "../client/src/video-playback";
import {
  ligatureCandidatesFromHtml,
  findUnrenderedLigatureText,
  isGlyphName,
} from "../client/src/icon-ligature";
import { evaluateRoleBoxGeometry, type RoleBoxSection } from "../client/src/rolebox";
import { deriveSemanticScanFromGeometry } from "../client/src/geometry-adapter";
import {
  computeVerificationReport,
  deriveManifestFields,
  type CloneProbeTelemetry,
  type SourceBehaviorManifest,
} from "../client/src/verification";
import { vaultArgsFromManifest } from "../client/src/vault-contract";
import {
  parseVaultPayload,
  stampVideoPlaybackModes,
  draftFromVaultPayload,
  deriveBuyBoxSlide,
} from "../server/src/actions";
import { applyDraft, blankForm, modulesFromDetected } from "../client/src/clone-shared";
import { buildLocalPreviewFiles } from "../client/src/shopify-export";
import { buildVerificationFiles } from "../client/src/verification-probe";
import { chromium } from "playwright";

const db = new Database("app.db", { readonly: true });
function captureOf(pat: string): any {
  const row = db
    .query("SELECT manifest_json FROM source_manifests WHERE url LIKE ?")
    .get(pat) as { manifest_json: string } | null;
  if (!row) throw new Error(`no capture for ${pat}`);
  return JSON.parse(row.manifest_json);
}

const AMBIENT_CONTRACT: VideoHtmlContract = {
  autoplay: true,
  muted: true,
  controls: false,
  hasPlayOverlay: false,
};
const CLICK_CONTRACT: VideoHtmlContract = {
  autoplay: false,
  muted: false,
  controls: true,
  hasPlayOverlay: true,
};

describe("Build 61 · WS2/Q4 — video conflict rule", () => {
  test("in-viewport probe is the unconditional oracle, both directions", () => {
    expect(
      resolveVideoPlaybackMode(
        { playing: false, playingAtRest: false, inViewportAtObservation: true },
        AMBIENT_CONTRACT,
      ),
    ).toBe("click_to_play");
    expect(
      resolveVideoPlaybackMode(
        { playing: true, playingAtRest: true, inViewportAtObservation: true },
        CLICK_CONTRACT,
      ),
    ).toBe("ambient_autoplay");
  });
  test("off-screen playing=true still proves ambient", () => {
    expect(
      resolveVideoPlaybackMode({ playing: true, playingAtRest: true }, CLICK_CONTRACT),
    ).toBe("ambient_autoplay");
  });
  test("off-screen playing=false is uninformative — the ambient HTML contract wins", () => {
    expect(
      resolveVideoPlaybackMode({ playing: false, playingAtRest: false }, AMBIENT_CONTRACT),
    ).toBe("ambient_autoplay");
    // legacy capture: field absent entirely — same law
    expect(resolveVideoPlaybackMode({ playing: false }, AMBIENT_CONTRACT)).toBe(
      "ambient_autoplay",
    );
  });
  test("off-screen playing=false with no ambient contract stays click-to-play", () => {
    expect(
      resolveVideoPlaybackMode({ playing: false, playingAtRest: false }, CLICK_CONTRACT),
    ).toBe("click_to_play");
    expect(resolveVideoPlaybackMode({ playing: false }, null)).toBe("click_to_play");
  });
  test("contracts extractor reads the CloudSole-shaped tag as ambient", () => {
    const html = `<video class="video__ b-lazy b-loaded" autoplay="true" loop="true" muted="" playsinline="" controlslist="nodownload" src="https://cdn.example/v.mp4?"></video>`;
    const cs = videoHtmlContractsFromHtml(html);
    expect(cs.length).toBe(1);
    // Build 74: the contract also carries the measured
    // wrapper-chrome evidence (all absent on this tag).
    expect(cs[0]).toEqual({
      autoplay: true,
      muted: true,
      controls: false,
      hasPlayOverlay: false,
      hasProgressBar: false,
      hasMuteButton: false,
      hasDurationText: false,
    });
  });
  test("contracts extractor: a deferred-media wrapper is a play overlay", () => {
    const html = `<deferred-media><video muted src="https://cdn.example/v.mp4"></video></deferred-media>`;
    const cs = videoHtmlContractsFromHtml(html);
    expect(cs[0]?.hasPlayOverlay).toBe(true);
  });
  test("REAL CloudSole capture: extractor and parity resolve ambient (report 196 inversion)", () => {
    const man = captureOf("%cloudsole%");
    const conv: any = vaultArgsFromManifest(man);
    const payload = parseVaultPayload(JSON.stringify(conv.args)) as any;
    const draft: any = {
      videoPlayers: [
        { src: "https://cdn.shopify.com/videos/c/o/v/abb3fc1ec44842a5b4fbc3bb20a15712.mp4?", poster: "" },
      ],
      preservedSections: [],
    };
    stampVideoPlaybackModes(draft, payload, "https://shopcloudsole.com/products/cloudsole-insoles");
    expect(draft.videoPlayers[0].playbackMode).toBe("ambient_autoplay");
    const enriched = deriveManifestFields(man as SourceBehaviorManifest);
    expect(enriched?.videoModes).toEqual(["ambient_autoplay"]);
  });
});

describe("Build 61 · WS2/Q3 — parity_gallery click law", () => {
  const USD_FMT = {
    symbol: "$",
    position: "prefix",
    thousandsSep: ",",
    decimalSep: ".",
    decimals: 2,
    symbolSpace: false,
  } as never;
  function telemetry(gallery: Record<string, unknown>): CloneProbeTelemetry {
    return {
      url: "http://127.0.0.1:4173/verify/?run=x",
      capturedAt: new Date().toISOString(),
      images: { total: 3, broken: [] },
      videos: [],
      countdown: { present: false, slotOnly: false, textAt0: null, textAt1200: null, ticking: false },
      gallery: {
        present: true,
        slideCount: 7,
        activeBefore: 0,
        activeAfter: 1,
        mediaBefore: "",
        mediaAfter: "",
        clickChangesMedia: false,
        ...gallery,
      },
      accordion: { present: false, itemCount: 0, openBefore: false, openAfter: false, clickChangesState: false },
      bundleTotal: { present: false, visible: false, text: "", totalPrice: null, tierPrice: null, matchesTier: false },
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
    } as CloneProbeTelemetry;
  }
  function manifest(): SourceBehaviorManifest {
    return {
      url: "https://shopcloudsole.com/products/cloudsole-insoles",
      capturedAt: new Date().toISOString(),
      source: "chrome-companion",
      videos: [],
      countdown: { present: false, textAt0: null, textAt1200: null, format: null },
      gallery: {
        present: true,
        slideCount: 7,
        countVia: "dots",
        clickChangesMedia: false, // the static-capture artifact
        clickAttempted: false,
      },
      accordions: { itemCount: 0, initiallyOpenCount: 0 },
      priceSamples: [],
      currencySymbol: "$",
      priceFormat: USD_FMT,
      marqueePresent: false,
      roleBoxes: [],
    } as unknown as SourceBehaviorManifest;
  }
  function parityGallery(t: CloneProbeTelemetry) {
    const r = computeVerificationReport({
      runId: "b61-test",
      analysisId: 1,
      sourceUrl: "https://shopcloudsole.com/products/cloudsole-insoles",
      bridgeOnline: true,
      telemetry: t,
      manifest: manifest(),
      expected: {
        currency: "USD",
        priceFormat: USD_FMT,
        hasCountdown: false,
        countdownSlotOnly: false,
        hydrationRequired: false,
        bundleShowTotal: false,
      } as never,
    });
    return r.parityChecks.find((c) => c.id === "parity_gallery");
  }
  test("source click=false (artifact) + clone occupancy invariant holds → PASS", () => {
    const c = parityGallery(
      telemetry({ dotCount: 7, dotClickChangesCenter: true, centerMediaBefore: "a.jpg", centerMediaAfter: "b.jpg" }),
    );
    expect(c?.state).toBe("VERIFIED_PASS");
  });
  test("clone occupancy invariant broken → FAIL", () => {
    const c = parityGallery(telemetry({ dotCount: 7, dotClickChangesCenter: false }));
    expect(c?.state).toBe("VERIFIED_FAIL");
  });
  test("painted dot count != N → FAIL (the 14-for-7 scar, at the parity layer)", () => {
    const c = parityGallery(telemetry({ dotCount: 14, dotClickChangesCenter: true }));
    expect(c?.state).toBe("VERIFIED_FAIL");
  });
});

describe("Build 61 · WS2/Q5.1 — painted-instance card counting", () => {
  test("REAL CloudSole capture: FBW region reads 6 logical cards, first row 3", () => {
    const man = captureOf("%cloudsole%");
    const raw = man.rawV2 ?? man;
    const scan = deriveSemanticScanFromGeometry(raw.elementGeometryMap ?? []);
    const fbw = (scan.regions ?? []).find((r: any) =>
      /frequently bought with/i.test(r.heading ?? ""),
    );
    expect(fbw).toBeTruthy();
    // the comparison basis (verification.ts cardsOf /
    // firstRowOf) is the distinct count; raw stays raw.
    expect((fbw as any).cardsDistinct).toBe(6);
    expect((fbw as any).firstRowDistinct).toBe(3);
    expect((fbw as any).cards).toBe(6);
  });
});

describe("Build 61 · WS2/Q6 — flow.inter_band_dead_space", () => {
  function box(key: string, hash: string, span: RoleBoxSection["paintSpan"]): RoleBoxSection {
    return {
      key,
      headingHash: hash,
      viewportWidth: 1456,
      moduleAR: 0.5,
      paintSpan: span,
    } as RoleBoxSection;
  }
  const srcA = box("a", "h1", { boxTop: 0, boxBottom: 300, leafTop: 0, leafBottom: 300 });
  const srcB = box("b", "h2", { boxTop: 300, boxBottom: 900, leafTop: 300, leafBottom: 900 });
  test("flush pair → flow PASS, module records untouched", () => {
    const ev = evaluateRoleBoxGeometry(
      [srcA, srcB],
      [
        box("a", "h1", { boxTop: 0, boxBottom: 300, leafTop: 0, leafBottom: 300 }),
        box("b", "h2", { boxTop: 300, boxBottom: 900, leafTop: 300, leafBottom: 900 }),
      ],
      [],
    );
    expect(ev.records.length).toBe(2);
    expect(ev.flow.length).toBe(1);
    expect(ev.flow[0]?.verdict).toBe("PASS");
    expect(ev.flow[0]?.sourceGap).toBe(0);
    expect(ev.flow[0]?.cloneGap).toBe(0);
  });
  test("SABOTAGE: clone span inflated by 420px of padding → flow FAIL", () => {
    const ev = evaluateRoleBoxGeometry(
      [srcA, srcB],
      [
        box("a", "h1", { boxTop: 0, boxBottom: 300, leafTop: 0, leafBottom: 300 }),
        box("b", "h2", { boxTop: 300, boxBottom: 1320, leafTop: 720, leafBottom: 1320 }),
      ],
      [],
    );
    expect(ev.flow[0]?.verdict).toBe("FAIL");
    expect(ev.flow[0]?.cloneGap).toBe(420);
    expect(ev.records.length).toBe(2);
  });
  test("unpaired painted sections between paired ones do NOT inflate the gap (Stepprs witness shape)", () => {
    // Source: A, then an unpaired section X painting at
    // 400-900, then B. Clone: A, then a differently-keyed
    // generic block painting at 350-1200, then B. Adjacent-
    // PAIRED pairing measured A->B across ~6k px of painted
    // content on the real Stepprs witness and false-FAILed;
    // the painted-stream gap after A is X/G's leafTop.
    const ev = evaluateRoleBoxGeometry(
      [
        box("a", "h1", { boxTop: 0, boxBottom: 300, leafTop: 0, leafBottom: 300 }),
        box("x", "hx", { boxTop: 400, boxBottom: 900, leafTop: 400, leafBottom: 900 }),
        box("b", "h2", { boxTop: 1000, boxBottom: 1300, leafTop: 1000, leafBottom: 1300 }),
      ],
      [
        box("a", "h1", { boxTop: 0, boxBottom: 300, leafTop: 0, leafBottom: 300 }),
        box("g", "hg", { boxTop: 350, boxBottom: 1200, leafTop: 350, leafBottom: 1200 }),
        box("b", "h2", { boxTop: 1300, boxBottom: 1600, leafTop: 1300, leafBottom: 1600 }),
      ],
      [],
    );
    const rec = ev.flow.find((f) => f.beforeKey === "a");
    expect(rec?.sourceGap).toBe(100);
    expect(rec?.cloneGap).toBe(50);
    expect(rec?.verdict).toBe("PASS");
    expect(ev.flow.every((f) => f.verdict !== "FAIL")).toBe(true);
  });
  test("the Steppillow shape: source 0, clone 159 → FAIL", () => {
    const ev = evaluateRoleBoxGeometry(
      [srcA, srcB],
      [
        box("a", "h1", { boxTop: 0, boxBottom: 296, leafTop: 34, leafBottom: 251 }),
        box("b", "h2", { boxTop: 338, boxBottom: 961, leafTop: 410, leafBottom: 929 }),
      ],
      [],
    );
    expect(ev.flow[0]?.cloneGap).toBe(159);
    expect(ev.flow[0]?.verdict).toBe("FAIL");
  });
});

describe("Build 61 · WS2/Q2 — no_unrendered_icon_ligature", () => {
  test("REAL Stepprs capture: candidates include the four Difference ligatures", () => {
    const man = captureOf("%stepprs%");
    const raw = man.rawV2 ?? man;
    const names = new Set(ligatureCandidatesFromHtml(raw.renderedHtml ?? "").map((c) => c.name));
    for (const n of ["star", "bolt", "straighten", "washing"]) {
      expect(names.has(n)).toBe(true);
    }
  });
  test("healthy svg form → no offenders", () => {
    const html = `<div class="icon-bar-card__icon"><svg data-csp-icon="material:star" viewBox="0 -960 960 960"><path d="M1 2"/></svg></div>`;
    expect(findUnrenderedLigatureText(html, ["star"])).toEqual([]);
  });
  test("SABOTAGE: svg swapped back to a raw span → exactly one offender", () => {
    const html = `<div class="icon-bar-card__icon"><span class="material-icon material-symbols-outlined filled"> star </span></div>`;
    expect(findUnrenderedLigatureText(html, ["star"])).toEqual(["star"]);
  });
  test("prose never fires: a glyph word in plain copy is not a candidate", () => {
    expect(isGlyphName("star")).toBe(true);
    const cands = ligatureCandidatesFromHtml(`<p>Our star product shines</p>`);
    expect(cands).toEqual([]);
  });
});

describe("Build 61 · WS2/Q3+Q5 — probe execution + repeater invariant (real CloudSole)", () => {
  const CS_URL = "https://shopcloudsole.com/products/cloudsole-insoles";
  function cloudsoleDraft(): any {
    const man = captureOf("%cloudsole%");
    const conv: any = vaultArgsFromManifest(man);
    const payload = parseVaultPayload(JSON.stringify(conv.args)) as any;
    const { draft } = draftFromVaultPayload(payload, CS_URL) as any;
    try {
      draft.buyBoxSlide = deriveBuyBoxSlide(payload.elementGeometryMap ?? []);
    } catch {}
    return draft;
  }
  test(
    "repeater invariant: every FBW card's heading leaves carry its OWN title",
    () => {
      const draft = cloudsoleDraft();
      const sec = (draft.preservedSections ?? []).find((x: any) =>
        String(x.sourceSectionId ?? "").includes("featured_collection_zRKRx7"),
      );
      const items = sec?.blocks?.[0]?.items ?? [];
      expect(items.length).toBe(6);
      const h1 = items.map((it: any) => it.values?.item_4);
      const h2 = items.map((it: any) => it.values?.item_5);
      expect(new Set(h1).size).toBe(6);
      expect(new Set(h2).size).toBe(6);
      expect(h1).toEqual(h2);
    },
    60_000,
  );
  test(
    "probe execution: painted dotCount is 7 (not 14) and the dot click moves the center media",
    async () => {
      const draft = cloudsoleDraft();
      const form = applyDraft(blankForm(), draft, CS_URL);
      const modules = modulesFromDetected(draft.detectedSections);
      const fetcher = async (u: string) => {
        const r = await fetch(u);
        if (!r.ok) return null;
        return new Uint8Array(await r.arrayBuffer());
      };
      const built: any = await buildLocalPreviewFiles(
        form,
        modules,
        { showImageFrames: true, showVideoFrame: true },
        { sourceUrl: CS_URL },
        fetcher as never,
      );
      if (!built.ok) throw new Error("package build failed");
      const pkg = buildVerificationFiles(built.files, "b61-dots", "http://127.0.0.1:4419");
      const byPath = new Map(pkg.map((f: any) => [f.path, f.data]));
      let telemetryBody: any = null;
      const server = Bun.serve({
        port: 4419,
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
          const type = p.endsWith(".html") ? "text/html" : p.endsWith(".mp4") ? "video/mp4" : p.endsWith(".jpg") || p.endsWith(".jpeg") ? "image/jpeg" : p.endsWith(".webp") ? "image/webp" : p.endsWith(".png") ? "image/png" : "application/octet-stream";
          return new Response(data as BodyInit, { headers: { "Content-Type": type } });
        },
      });
      const browser = await chromium.launch({
        headless: true,
        args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"],
      });
      try {
        const page = await browser.newPage();
        await page.goto("http://127.0.0.1:4419/verify/?run=b61-dots", {
          waitUntil: "load",
          timeout: 30_000,
        });
        const deadline = Date.now() + 90_000;
        while (!telemetryBody && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 250));
        }
      } finally {
        await browser.close();
        server.stop();
      }
      const t = telemetryBody?.telemetry;
      expect(t).toBeTruthy();
      expect(t.gallery.dotCount).toBe(7);
      expect(t.gallery.dotClickChangesCenter).toBe(true);
    },
    300_000,
  );
});

describe("Build 61 · WS3/Q4 — preserved-video placeholder pairing", () => {
  test("REAL CloudSole capture: the preserved section's video is stamped ambient through its [[csp-set:]] placeholder", () => {
    const man = captureOf("%cloudsole%");
    const conv: any = vaultArgsFromManifest(man);
    const payload = parseVaultPayload(JSON.stringify(conv.args)) as any;
    const { draft } = draftFromVaultPayload(
      payload,
      "https://shopcloudsole.com/products/cloudsole-insoles",
    ) as any;
    const withVideo = (draft.preservedSections ?? []).filter((s: any) =>
      /<video\b/i.test(s.html ?? ""),
    );
    expect(withVideo.length).toBeGreaterThan(0);
    const stamped = withVideo.filter((s: any) =>
      /data-csp-playback="ambient_autoplay"/.test(s.html),
    );
    expect(stamped.length).toBe(withVideo.length);
  }, 120_000);
  test("placeholder src resolves through the section's own settings (synthetic)", () => {
    const man = captureOf("%cloudsole%");
    const conv: any = vaultArgsFromManifest(man);
    const payload = parseVaultPayload(JSON.stringify(conv.args)) as any;
    const draft: any = {
      videoPlayers: [],
      preservedSections: [
        {
          id: "sec-x",
          html: `<video autoplay="true" loop="true" muted playsinline src="[[csp-set:link_1]]"></video>`,
          settings: [
            {
              id: "link_1",
              type: "url",
              label: "Video",
              value:
                "https://cdn.shopify.com/videos/c/o/v/abb3fc1ec44842a5b4fbc3bb20a15712.mp4?",
            },
          ],
        },
      ],
    };
    stampVideoPlaybackModes(draft, payload, "https://shopcloudsole.com/products/cloudsole-insoles");
    expect(draft.preservedSections[0].html).toContain(
      'data-csp-playback="ambient_autoplay"',
    );
  });
});
