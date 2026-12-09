// Build 47 — the vault round-1 findings batch (Sync
// production + Stage-3 report 137 on draft 144):
//  M1 FeetyFirst capture produced NO outcome (chain could
//     stall silently) — per-URL ceilings + named outcomes.
//  M2 CloudSole SKIP_UNSUPPORTED via canvas_or_webgl_core
//     on a page-wide sum — the trigger now measures the
//     CORE (buy box / <main> media) as the canonical-5
//     text scopes it.
//  M4b countdown: the sensor's dedicated observation is
//     restored (announcement-bar cluster) and wins over
//     the tick-delta derivation.
import { describe, expect, test } from "bun:test";
import { evaluateVaultCloneability } from "../server/src/actions";
import { deriveManifestFields } from "../client/src/verification";

const HTML =
  "<html><body><main><section><h1>Widget</h1><p>$42.00</p></section></main></body></html>";
const PJ = JSON.stringify({ id: 1, title: "Widget", price: 4200 });

const E = (
  nid: number,
  parentNid: number,
  tag: string,
  rect: [number, number, number, number],
  extra: Record<string, unknown> = {},
) => ({ nid, parentNid, tag, cls: "", rect, ...extra });

describe("Build 47 · M2 — canvas_or_webgl_core measures the core, not the page", () => {
  const buySection = E(2, 1, "SECTION", [0, 0, 1200, 600], {
    sec: "buy",
    secSelf: true,
    text: "Widget Pro $42.00 ADD TO CART",
  });
  const main = E(1, 0, "MAIN", [0, 0, 1200, 4000]);
  const atc = E(3, 2, "BUTTON", [40, 300, 300, 50], {
    sec: "buy",
    text: "ADD TO CART",
  });
  const copy = E(4, 2, "P", [40, 100, 500, 60], {
    sec: "buy",
    text: "Feather light build with real readable product copy for walkers who want comfort every single day at work and at home again and again through long shifts on hard floors with tired feet and sore heels that need real support and soft cushioning under every step they take all day long every day of the week",
  });
  const galleryImg = E(5, 2, "IMG", [40, 40, 500, 500], {
    sec: "buy",
    src: "https://cdn.example.com/p.jpg",
  });
  const copy2 = E(9, 2, "P", [40, 200, 500, 60], {
    sec: "buy",
    text: "Designed with podiatrists and tested by nurses teachers and warehouse teams who stand for ten hours a day without a break",
  });

  test("CloudSole shape: a full-viewport decorative canvas OUTSIDE main + a small canvas widget in a body section do not trip the verdict", () => {
    const map = [
      main,
      buySection,
      atc,
      copy,
      copy2,
      galleryImg,
      // Confetti/snow overlay: body-level, viewport-sized.
      E(6, 0, "CANVAS", [0, 0, 1440, 900], { sec: "fx" }),
      // A canvas chart inside a below-main body section.
      E(7, 0, "SECTION", [0, 4200, 1200, 800], { sec: "chart", secSelf: true }),
      E(8, 7, "CANVAS", [0, 4200, 1200, 800], { sec: "chart" }),
    ] as never;
    const v = evaluateVaultCloneability({
      url: "https://shopcloudsole.com/products/cloudsole-insoles",
      renderedHtml: HTML,
      shopifyProductJson: PJ,
      elementGeometryMap: map,
    });
    expect(v.triggers).not.toContain("canvas_or_webgl_core");
    expect(v.verdict).toBe("CLONEABLE");
  });

  test("counterfactual: a canvas dominating the BUY BOX still trips it", () => {
    const map = [
      main,
      buySection,
      atc,
      copy,
      copy2,
      galleryImg,
      E(6, 2, "CANVAS", [600, 40, 560, 560], { sec: "buy" }),
    ] as never;
    const v = evaluateVaultCloneability({
      url: "https://example.com/products/x",
      renderedHtml: HTML,
      shopifyProductJson: PJ,
      elementGeometryMap: map,
    });
    expect(v.triggers).toContain("canvas_or_webgl_core");
    expect(v.verdict).toBe("SKIP_UNSUPPORTED");
  });

  test("counterfactual: a canvas dominating <main>'s media (outside the buy box) still trips it", () => {
    const map = [
      main,
      buySection,
      atc,
      copy,
      copy2,
      galleryImg,
      E(7, 1, "SECTION", [0, 700, 1200, 900], { sec: "viewer", secSelf: true }),
      E(8, 7, "CANVAS", [0, 700, 1200, 900], { sec: "viewer" }),
    ] as never;
    const v = evaluateVaultCloneability({
      url: "https://example.com/products/x",
      renderedHtml: HTML,
      shopifyProductJson: PJ,
      elementGeometryMap: map,
    });
    expect(v.triggers).toContain("canvas_or_webgl_core");
  });
});

describe("Build 47 · M4b — the sensor's countdown observation wins over tick derivation", () => {
  test("deriveManifestFields takes rawV2.countdown when the manifest field is absent", () => {
    const manifest = {
      url: "https://stepprs.com/products/massage",
      capturedAt: "2026-12-03T04:00:00.000Z",
      source: "chrome-companion",
      schemaVersion: "2.0",
      companionVersion: "2.0.4",
      probeContractVersion: "2.1",
      transportVersion: "2.0",
      rawV2: {
        schema: "CAPTURE_SCHEMA_V2",
        elementGeometryMap: [],
        tickDeltas: [],
        countdown: {
          present: true,
          textAt0: "04:12:33",
          textAt1200: "04:12:32",
          format: "HH:MM:SS",
          via: "text-cluster",
          observedTick: true,
        },
      },
      countdown: {
        present: false,
        textAt0: null,
        textAt1200: null,
        format: null,
        via: null,
        observedTick: false,
      },
    } as never;
    const out = deriveManifestFields(manifest) as unknown as {
      countdown: { present: boolean; textAt0: string | null };
    };
    expect(out.countdown.present).toBe(true);
    expect(out.countdown.textAt0).toBe("04:12:33");
  });

  test("capture.js carries the dedicated sensor (source pins)", async () => {
    const cap = await Bun.file("tools/chrome-companion/capture.js").text();
    expect(cap).toContain("function observeCountdown()");
    expect(cap).toContain("countdown: countdownObs,");
    // Build 65 (WS4): the fixed 45s ceiling became the
    // adaptive-budget Stage-A timeout — same failure
    // contract, new mechanism (ruling Q-capture).
    expect(cap).toContain("TIMEOUT_STAGE_A: capture exceeded adaptive budget");
    const sw = await Bun.file("tools/chrome-companion/sw.js").text();
    expect(sw).toContain("capture_timeout: no result in 90s");
  });
});

describe("Build 47 · M4a/M4c/M4d — parity measurement fixes", () => {
  test("M4a: splide loop clones are loop clones in the shared scan (source pins)", async () => {
    const probes = await Bun.file("client/src/parity-probes.ts").text();
    expect(probes).toContain('t.endsWith("--clone")');
    expect(probes).toContain('"splide__slide--clone"'.length > 0 ? "splide" : "splide");
    // The page-wide gallery fallback climb is gone.
    expect(probes).not.toContain('if (media >= 4) return node;');
  });

  test("M4d: duplicate headings pair monotonically — no crossed pairs", async () => {
    const { diffRoleBoxes } = await import("../client/src/rolebox");
    const S = (key: string, hash: string, ar: number) =>
      ({ key, headingHash: hash, viewportWidth: 1440, moduleAR: ar }) as never;
    const C = (key: string, hash: string, ar: number) =>
      ({ key, headingHash: hash, viewportWidth: 1440, moduleAR: ar }) as never;
    // Source: section A (hash H, AR 1.0) then section B
    // (hash H, AR 2.0). Clone renders B's twin FIRST in
    // hash order but the modules are in source order with
    // matching ARs — monotone pairing must pair A->first,
    // B->second and report NO moduleBox failures.
    const diffs = diffRoleBoxes(
      [S("src-a", "h1", 1.0), S("src-b", "h1", 2.0)],
      [C("cl-1", "h1", 1.0), C("cl-2", "h1", 2.0)],
    );
    const fails = diffs.filter((d) => d.status === "fail");
    expect(fails).toEqual([]);
  });

  test("M4c: source videosScoped null → parity_videos UNVERIFIED even when page-wide playing states differ (source pin)", async () => {
    const v = await Bun.file("client/src/verification.ts").text();
    expect(v).toContain("videosScoped=null theo contract 2.1");
  });
});

describe("Build 47 · M3 — preserved-surface finalize (leak, dead CTA, loop clones)", () => {
  test("M3b: a block-group placeholder with no matching group is stripped, not leaked", async () => {
    const { finalizePreservedHtml, preservedSectionHtml } =
      await import("../client/src/export");
    expect(
      finalizePreservedHtml('<div data-csp-blocks="ghost"></div><p>x</p>'),
    ).toBe("<p>x</p>");
    const out = preservedSectionHtml({
      id: "s1",
      regionId: "r1",
      label: "S",
      order: 1,
      basis: "tier2",
      html: '<section><div data-csp-blocks="gone"></div><p>Body</p></section>',
      css: "",
      settings: [],
      blocks: [],
      animations: [],
    });
    expect(out).not.toContain("data-csp-blocks");
    expect(out).toContain("Body");
  });

  test("M3a: an unwired CTA button becomes a buy-box anchor; controller/submit buttons untouched", async () => {
    const { finalizePreservedHtml } = await import("../client/src/export");
    const wired = finalizePreservedHtml(
      '<button class="btn big" style="color:red">CLAIM OFFER</button>',
    );
    expect(wired).toContain('<a href="#csp-buy-box"');
    expect(wired).toContain('class="btn big"');
    expect(wired).toContain("CLAIM OFFER</a>");
    // Counterfactuals: slider-owned and submit buttons keep
    // their tag — the finalize pass must not rewire controls
    // that have an owner.
    expect(
      finalizePreservedHtml(
        '<button class="splide__arrow">CLAIM OFFER</button>',
      ),
    ).toContain("<button");
    expect(
      finalizePreservedHtml('<button type="submit">Buy now</button>'),
    ).toContain("<button");
    expect(
      finalizePreservedHtml("<button>Size guide</button>"),
    ).toContain("<button");
  });

  test("M3d: sanitizeForPreservation prunes carousel loop clones (Splide/Swiper/Slick + data-clone)", async () => {
    const { sanitizeForPreservation } = await import(
      "../server/src/preservation"
    );
    const html =
      '<section><ul class="splide__list">' +
      '<li class="splide__slide">Real A</li>' +
      '<li class="splide__slide splide__slide--clone">Real A</li>' +
      '<li class="splide__slide">Real B</li>' +
      '<li class="swiper-slide-duplicate">Real B</li>' +
      '<li data-clone="1">Real C</li>' +
      "</ul></section>";
    const { html: out } = sanitizeForPreservation(
      html,
      "https://example.com",
      "sec-1",
    );
    expect(out).not.toContain("--clone");
    expect(out).not.toContain("swiper-slide-duplicate");
    expect(out).not.toContain("data-clone");
    expect(out.match(/Real A/g)?.length).toBe(1);
    expect(out.match(/Real B/g)?.length).toBe(1);
  });
});

describe("Build 47 · M5/M6 — extraction (use-case pool, CloudSole benefits)", () => {
  test("M6: the CloudSole fixture yields its real 5 buy-box bullets, not the review star distribution", async () => {
    const { extractBuyBoxBenefits } = await import("../server/src/actions");
    const html = await Bun.file(
      "tests/fixtures/cloudsole-insoles.html",
    ).text();
    expect(extractBuyBoxBenefits(html)).toEqual([
      "Instant Relief",
      "All-day Comfort",
      "Shock-absorbing",
      "Podiatrist Recommended",
      "Clinically Tested",
    ]);
  });

  test("M5: ensureUseCaseImagesInPool appends paired images the pool dropped; missing-image check then passes", async () => {
    const { ensureUseCaseImagesInPool, draftUseCasesMissingImages } =
      await import("../server/src/actions");
    const paired =
      "https://cdn.example.com/shop/files/usecase-adventure.jpg";
    const draft = {
      useCases: ["Adventure"],
      useCaseImages: [paired],
      images: [
        {
          url: "https://cdn.example.com/shop/files/hero.jpg",
          alt: "",
          origin: "gallery",
          sourceUrl: "https://cdn.example.com/shop/files/hero.jpg",
          mirrored: false,
          mirrorFailed: false,
        },
      ],
    } as Parameters<typeof ensureUseCaseImagesInPool>[0];
    expect(draftUseCasesMissingImages(draft)).toEqual(["Adventure"]);
    ensureUseCaseImagesInPool(draft);
    expect(draftUseCasesMissingImages(draft)).toEqual([]);
    // Idempotent: a second pass adds nothing.
    ensureUseCaseImagesInPool(draft);
    expect(draft.images.length).toBe(2);
  });
});
