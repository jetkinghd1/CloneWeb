// Build 74 (WS1) — Stepprs visual closers (ruling F5/F6/F7a/F10):
// grid tracks capped at item count, marquee strip forced into
// normal flow + assembled-DOM conservation, PackageShell mounts
// (trust_marquee Liquid section + announcement bar header group),
// glyph icons as SVG vectors (raw text check banned), carousel
// visibleCols from capture geometry, UGC click-to-play controls,
// and the one-time Stepprs per-video inspection table.
import { describe, expect, test } from "bun:test";
import { chromium } from "playwright";
import { Database } from "bun:sqlite";
import {
  blankForm,
  applyDraft,
  modulesFromDetected,
  type CloneForm,
  type ModuleState,
} from "../client/src/clone-shared";
import {
  buildPreviewHtml,
  cappedRepeat,
  marqueeStripHtml,
  sectionHtml,
  assertAssembledDomConservation,
} from "../client/src/export";
import { buildShopifyProject } from "../client/src/shopify-export";
import { slotIconHtml } from "../client/src/icons";
import {
  parseVaultPayload,
  draftFromVaultPayload,
  deriveCarouselVisibleCols,
} from "../server/src/actions";

describe("Build 74 WS1 — grid cap + marquee flow", () => {
  test("cappedRepeat caps tracks at the item count", () => {
    expect(cappedRepeat(3, 1)).toBe("repeat(1,1fr)");
    expect(cappedRepeat(3, 3)).toBe("repeat(3,1fr)");
    expect(cappedRepeat(4, 9)).toBe("repeat(4,1fr)");
    expect(cappedRepeat(4, 0)).toBe("repeat(1,1fr)");
  });

  test("a 1-stat section renders a 1-column grid, not 1/3 width", () => {
    const form = blankForm();
    form.accentHex = "#e8641c";
    form.stats = [{ value: "94%", label: "Felt relief" }] as never;
    const html = sectionHtml("stats", form, {}) ?? "";
    expect(html).toContain("repeat(1,1fr)");
    expect(html).not.toContain("repeat(3,1fr)");
  });

  test("marquee strip root is forced into normal flow", () => {
    const form = blankForm();
    form.marqueeItems = ["Free shipping", "90-day guarantee"];
    const html = marqueeStripHtml(form, form.marqueeItems);
    expect(html).toContain("position:relative");
    expect(html).toContain("isolation:isolate");
    expect(html).toContain("margin-block:0");
  });
});

describe("Build 74 WS1 — glyph icons are vectors, never raw text", () => {
  test("glyph check renders an SVG vector, not the character", () => {
    const html = slotIconHtml(
      { icon: "glyph:✓", iconImage: "", iconWidth: 20 },
      { color: "#1c1c1e", filled: false, fallback: "check" },
    );
    expect(html).toContain("<svg");
    expect(html).toContain("data-icon-glyph-svg");
    expect(html).not.toContain(">✓<");
  });

  test("glyph cross renders an SVG vector; a content glyph (star) is preserved as the glyph (D1 lock)", () => {
    const cross = slotIconHtml(
      { icon: "glyph:✕", iconImage: "", iconWidth: 20 },
      { color: "#1c1c1e", filled: false, fallback: "close" },
    );
    expect(cross).toContain("data-icon-glyph-svg");
    expect(cross).not.toContain(">✕<");
    const star = slotIconHtml(
      { icon: "glyph:★", iconImage: "", iconWidth: 20 },
      { color: "#f5a623", filled: true, fallback: "star" },
    );
    expect(star).toContain("★");
    expect(star).not.toContain("data-icon-glyph-svg");
  });
});

describe("Build 74 WS1 — carousel visibleCols from geometry", () => {
  const geo = (cls: string, x: number, w: number) =>
    ({
      nid: Math.random(),
      parentNid: null,
      tag: "DIV",
      cls,
      sec: "shopify-section-main",
      rect: [x, 0, w, 100],
    }) as never;

  test("declared 4, visible 3: only >=50% overlapped slides count", () => {
    const map = [
      geo("splide__track", 0, 900),
      geo("splide__slide", 0, 300),
      geo("splide__slide", 310, 300),
      geo("splide__slide", 620, 300),
      geo("splide__slide", 930, 300),
      geo("splide__slide --clone", 0, 300),
    ];
    expect(deriveCarouselVisibleCols(map, "main")).toBe(3);
  });

  test("no track geometry -> null (never invented)", () => {
    expect(
      deriveCarouselVisibleCols([geo("splide__slide", 0, 300)], "main"),
    ).toBeNull();
  });
});

describe("Build 74 WS1 — PackageShell mounts + conservation", () => {
  const formWithBarAndMarquee = (): CloneForm => {
    const form = blankForm();
    form.marqueeItems = ["Free shipping"];
    form.preservedSections = [
      {
        id: "sec-bar",
        regionId: "r-bar",
        label: "Bar",
        order: 0,
        basis: "test",
        zone: "announcement_bar",
        html: `<div><p>BAR-TEXT</p></div>`,
        css: "",
        settings: [],
        blocks: [],
        animations: [],
      },
      {
        id: "sec-body",
        regionId: "r-body",
        label: "Body",
        order: 1,
        basis: "test",
        html: `<div><h2>BODY-TEXT</h2></div>`,
        css: "",
        settings: [],
        blocks: [],
        animations: [],
      },
    ] as CloneForm["preservedSections"];
    return form;
  };

  test("project mounts the bar first and the marquee as a section", () => {
    const form = formWithBarAndMarquee();
    const modules = [
      { id: "trust_marquee", enabled: true },
      { id: "generic_block", enabled: true },
    ] as ModuleState[];
    const project = buildShopifyProject(form, modules, {});
    const order = (project.template["order"] as string[]) ?? [];
    expect(order[0]).toBe("preserved_sec-bar");
    expect(order.some((k) => k.includes("trust_marquee"))).toBe(true);
    const files = project.files.map((f) => f.content).join("\n");
    expect(files).toContain("data-marquee-strip");
  });

  test("conservation assert names unmounted nodes", () => {
    const form = formWithBarAndMarquee();
    expect(assertAssembledDomConservation("<html></html>", form)).toEqual([
      "preserved:sec-bar",
      "preserved:sec-body",
      "module:trust_marquee",
    ]);
    const modules = [
      { id: "trust_marquee", enabled: true },
      { id: "generic_block", enabled: true },
    ] as ModuleState[];
    const html = buildPreviewHtml(form, modules, {});
    expect(assertAssembledDomConservation(html, form)).toEqual([]);
  });
});

describe("Build 74 WS1 — counterfactual page (live)", () => {
  test("980px card under an angled marquee: 0 overlap, icons are SVG, UGC chrome protocol (Contract B)", async () => {
    // Real media: a generated 20s clip + poster, served
    // by the test server (the chrome protocol needs a
    // real duration to bind the timeline against).
    const { execSync } = await import("node:child_process");
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ugc74-"));
    const mp4 = path.join(dir, "v.mp4");
    const jpg = path.join(dir, "p.jpg");
    execSync(
      `ffmpeg -y -v error -f lavfi -i testsrc2=duration=20:size=320x568:rate=30 -c:v libx264 -pix_fmt yuv420p -movflags +faststart "${mp4}"`,
    );
    execSync(`ffmpeg -y -v error -ss 2 -i "${mp4}" -frames:v 1 "${jpg}"`);
    let htmlBody = "";
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const u = new URL(req.url);
        if (u.pathname === "/v.mp4")
          return new Response(Bun.file(mp4), { headers: { "content-type": "video/mp4" } });
        if (u.pathname === "/p.jpg")
          return new Response(Bun.file(jpg), { headers: { "content-type": "image/jpeg" } });
        return new Response(htmlBody, { headers: { "content-type": "text/html" } });
      },
    });
    const base = `http://127.0.0.1:${server.port}`;
    const form = blankForm();
    form.accentColor = "#e8641c";
    form.stats = [{ value: "94%", label: "Felt relief fast" }] as never;
    form.marqueeItems = ["Free shipping", "90-day guarantee"];
    form.ugcImages = [
      { url: `${base}/p.jpg`, video: `${base}/v.mp4`, alt: "u1" },
    ] as never;
    form.videoPlayers = [
      {
        src: `${base}/v.mp4`,
        poster: `${base}/p.jpg`,
        playbackMode: "click_to_play",
        chromeSpec: {
          chromeKind: "custom",
          playToggle: "center_overlay",
          timeline: "progress_with_duration",
          muteControl: false,
          initialAudio: "muted",
        },
      },
    ] as never;
    const modules = [
      { id: "trust_marquee", enabled: true },
      { id: "stats", enabled: true },
      { id: "ugc", enabled: true },
    ] as ModuleState[];
    htmlBody = buildPreviewHtml(form, modules, {});
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
      await page.goto(`${base}/`, { waitUntil: "load" });
      await page.waitForTimeout(600);
      const m = await page.evaluate(() => {
        const strip = document.querySelector("[data-marquee-strip]")!;
        const stats = document.querySelector("[data-stats-plain], [data-stats-bar], [data-csp-module='stats']")!;
        const sr = strip.getBoundingClientRect();
        const tr = stats.getBoundingClientRect();
        const cell = document.querySelector(".cspstats-grid > *")!;
        return {
          overlap: Math.min(sr.bottom, tr.bottom) - Math.max(sr.top, tr.top),
          cellW: Math.round(cell.getBoundingClientRect().width),
          statsW: Math.round(tr.width),
          rawCheck: document.body.innerText.includes("\u2713"),
        };
      });
      expect(m.overlap).toBeLessThanOrEqual(0);
      expect(m.cellW).toBeGreaterThan(m.statsW * 0.8);
      expect(m.rawCheck).toBe(false);
      // ---- Contract B chrome protocol ----
      await page.locator("[data-ugc-video]").scrollIntoViewIfNeeded();
      const rest = await page.evaluate(() => {
        const v = document.querySelector("[data-ugc-video]") as HTMLVideoElement;
        const tg = document.querySelector("[data-ugc-toggle]") as HTMLElement;
        const tl = document.querySelector("[data-ugc-timeline]") as HTMLElement;
        return {
          paused: v.paused,
          t: v.currentTime,
          controls: v.controls,
          hasAttr: v.hasAttribute("controls"),
          toggleVisible: tg.offsetParent !== null || tg.getClientRects().length > 0,
          playing: tg.getAttribute("data-playing"),
          fill: tl.style.width,
        };
      });
      expect(rest.paused).toBe(true);
      expect(rest.t).toBe(0);
      expect(rest.controls).toBe(false);
      expect(rest.hasAttr).toBe(false);
      expect(rest.toggleVisible).toBe(true);
      expect(rest.playing).toBe("false");
      expect(rest.fill === "0px" || rest.fill === "0%" || rest.fill === "").toBe(true);
      // Click 1 — the centre toggle starts playback.
      await page.click("[data-ugc-toggle]");
      await page.waitForFunction(() => {
        const v = document.querySelector("[data-ugc-video]") as HTMLVideoElement;
        const tg = document.querySelector("[data-ugc-toggle]") as HTMLElement;
        return v && !v.paused && tg?.getAttribute("data-playing") === "true";
      });
      const playing = await page.evaluate(() => {
        const v = document.querySelector("[data-ugc-video]") as HTMLVideoElement;
        const tg = document.querySelector("[data-ugc-toggle]") as HTMLElement;
        return {
          muted: v.muted,
          controls: v.controls,
          hasAttr: v.hasAttribute("controls"),
          playing: tg.getAttribute("data-playing"),
        };
      });
      expect(playing.muted).toBe(true); // initialAudio === "muted"
      expect(playing.controls).toBe(false);
      expect(playing.hasAttr).toBe(false);
      expect(playing.playing).toBe("true");
      // Timeline binding: seek to 5s of 20s -> fill 25%.
      await page.evaluate(() => {
        const v = document.querySelector("[data-ugc-video]") as HTMLVideoElement;
        v.currentTime = 5;
      });
      await page.waitForFunction(() => {
        const tl = document.querySelector("[data-ugc-timeline]") as HTMLElement;
        const w = parseFloat(tl?.style.width || "0");
        return w >= 24 && w <= 26;
      });
      const timeText = await page.evaluate(
        () => document.querySelector("[data-ugc-time]")?.textContent ?? "",
      );
      expect(timeText).toContain("0:05");
      expect(timeText).toContain("0:20");
      // Click 2 — the surface click pauses; fill holds.
      await page.click("[data-ugc-video]");
      await page.waitForFunction(() => {
        const v = document.querySelector("[data-ugc-video]") as HTMLVideoElement;
        const tg = document.querySelector("[data-ugc-toggle]") as HTMLElement;
        return v && v.paused && tg?.getAttribute("data-playing") === "false";
      });
      const pausedAgain = await page.evaluate(() => {
        const v = document.querySelector("[data-ugc-video]") as HTMLVideoElement;
        const tg = document.querySelector("[data-ugc-toggle]") as HTMLElement;
        const tl = document.querySelector("[data-ugc-timeline]") as HTMLElement;
        return {
          playing: tg.getAttribute("data-playing"),
          fill: parseFloat(tl.style.width || "0"),
          controls: v.controls,
          hasAttr: v.hasAttribute("controls"),
        };
      });
      expect(pausedAgain.playing).toBe("false");
      expect(pausedAgain.fill).toBeGreaterThanOrEqual(24);
      expect(pausedAgain.fill).toBeLessThanOrEqual(26);
      expect(pausedAgain.controls).toBe(false);
      expect(pausedAgain.hasAttr).toBe(false);
    } finally {
      await browser.close();
      server.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 90000);

  test("counterfactual: chromeKind native emits controls and ZERO custom chrome", () => {
    const form = blankForm();
    form.ugcImages = [
      { url: "https://example.com/p.jpg", video: "https://example.com/v.mp4", alt: "u" },
    ] as never;
    form.videoPlayers = [
      {
        src: "https://example.com/v.mp4",
        poster: "https://example.com/p.jpg",
        playbackMode: "click_to_play",
        chromeSpec: { chromeKind: "native" },
      },
    ] as never;
    const modules = [{ id: "ugc", enabled: true }] as ModuleState[];
    const html = buildPreviewHtml(form, modules, {});
    // DOM elements only: the shared slider script (which
    // references the toggle selector for custom items)
    // is not emitted chrome.
    const ugcAt = html.indexOf("data-ugc-slider");
    const region = html.slice(ugcAt, html.indexOf("<script", ugcAt));
    expect(region).toContain("<video");
    expect(region).toContain(" controls");
    expect(region).not.toContain("data-ugc-toggle");
    expect(region).not.toContain("data-ugc-timeline");
  });
});

describe("Build 74 WS1 — Stepprs per-video inspection table (one-time)", () => {
  test("the 5-video population is 4 click-to-play UGC + 1 ambient intro", async () => {
    const db = new Database("app.db", { readonly: true });
    const row = db
      .query("SELECT payload_json FROM capture_vault WHERE id=2")
      .get() as { payload_json: string } | null;
    if (!row) return;
    const payload = parseVaultPayload(row.payload_json)!;
    const { draft } = draftFromVaultPayload(
      payload,
      "https://stepprs.com/products/massage",
    );
    const form = applyDraft(blankForm(), draft, "https://stepprs.com/products/massage");
    const modules = modulesFromDetected(draft.detectedSections);
    const html = buildPreviewHtml(form, modules, {});
    // Source census: distinct posters in the capture — the
    // UGC carousel loops 4 unique videos (21 raw <video>
    // tags with clone duplicates) + 1 intro video.
    const srcPosters = new Set(
      [...(payload.renderedHtml ?? "").matchAll(/<video[^>]*poster="([^"]+)"/g)].map(
        (m) => (m[1] ?? "").split("/").pop() ?? "",
      ),
    );
    const server = Bun.serve({
      port: 0,
      fetch: () =>
        new Response(html, { headers: { "content-type": "text/html" } }),
    });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1456, height: 900 } });
      await page.goto(`http://127.0.0.1:${server.port}/`, { waitUntil: "load" });
      await page.waitForTimeout(800);
      const table = await page.evaluate(() => {
        const vids = Array.prototype.slice.call(
          document.querySelectorAll("video"),
        ) as HTMLVideoElement[];
        return vids.map((v, i) => ({
          slot: i + 1,
          contract: v.getAttribute("data-csp-playback") ?? "ambient",
          pausedAtRest: v.paused,
          poster: (v.getAttribute("poster") ?? "").split("/").pop() ?? "",
        }));
      });
      // The inspection table (Build 74 WS1, ruling F10a)
      // settles the machine-5 vs eye-4 conflict: the page
      // carries FIVE videos — the eye's 4 UGC click-to-play
      // plus the intro's ambient loop (the source declares
      // it data-autoplay + data-no-play-btn). A parity
      // expectation of 5 click-to-play is a misclassification
      // of the ambient slot, not a missing video.
      console.log("STEPPRS VIDEO TABLE", JSON.stringify(table));
      console.log("SOURCE DISTINCT POSTERS", JSON.stringify([...srcPosters]));
      // Distinct videos are the population (loop duplicates
      // inflate raw element counts on BOTH sides: source 21
      // tags, clone 13). 5 distinct = 4 UGC click-to-play
      // (the eye's count) + 1 ambient intro.
      const distinct = new Map(table.map((t) => [t.poster, t.contract]));
      expect(distinct.size).toBe(5);
      expect(
        [...distinct.values()].filter((c) => c === "click_to_play").length,
      ).toBe(4);
      expect(
        [...distinct.values()].filter((c) => c === "ambient").length,
      ).toBe(1);
      expect(srcPosters.size).toBe(5);
    } finally {
      await browser.close();
      server.stop();
    }
  }, 120000);
});
