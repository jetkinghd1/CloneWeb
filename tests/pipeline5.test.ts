// Pipeline tests for the 5-step analysis spec
// (~/workspace/phantichtrang/AGENTS.md, ratified 2026-11-26):
// Step 1 lazy-load resolution + design tokens + media mirror
// planning, Step 2 sanitize (video URL+poster only, source links
// stripped, brand/email flagged), Step 3 hard Buy Box / Page Body
// split + module whitelist, Step 4 comparison gate
// (critical/warning classification), Step 5 retry-loop stop
// conditions. Plus the editor follow-ups from the same day:
// the right panel carries NO Code group / Edit code button /
// Lên–Xuống buttons anymore, and the editor frame follows the
// shopify-theme-editor-ui skill VERBATIM (user decision,
// 2026-11-26: the skill's measurements win over the earlier
// measured-from-live-Shopify set wherever they conflict).

import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  applyMediaMirror,
  buildSourceInventory,
  compareDraftWithSource,
  extractDesignTokens,
  extractMediaFromHtml,
  extractVideoPlayers,
  formDraftSchema,
  gateCriticals,
  mediaFileKey,
  MODULE_WHITELIST,
  normalizeDetectedSections,
  parseShopifyJson,
  pickBestGateCandidate,
  pickSrcsetUrl,
  planMediaMirror,
  sanitizeDraftTraces,
  shouldRunAnotherRound,
  type FormDraft,
  type SourceInventory,
} from "../server/src/actions";
import {
  applyDraft,
  blankForm,
  defaultModules,
  modulesFromDetected,
  type CloneForm,
} from "../client/src/clone-shared";
import {
  buildOfflineHtml,
  buildPreviewHtml,
  buildTemplate,
} from "../client/src/export";

const URL = "https://stepprs.com/products/massage";
const html = await Bun.file("tests/fixtures/stepprs-massage.html").text();
const shopifyRaw = await Bun.file("tests/fixtures/stepprs-massage.json").text();
const facts = parseShopifyJson(shopifyRaw);
const draftJson = (await Bun.file(
  "tests/fixtures/stepprs-draft.json",
).json()) as Record<string, unknown>;
const fixtureDraft = formDraftSchema.parse(draftJson);
const editorSrc = await Bun.file("client/src/editor.tsx").text();

const cloneDraft = (): FormDraft =>
  formDraftSchema.parse(JSON.parse(JSON.stringify(fixtureDraft)));

describe("Step 1 — lazy-load media resolution", () => {
  test("pickSrcsetUrl picks the largest candidate (w and x descriptors)", () => {
    expect(
      pickSrcsetUrl(
        "https://x.com/a-400.jpg 400w, https://x.com/a-1200.jpg 1200w, https://x.com/a-800.jpg 800w",
      ),
    ).toBe("https://x.com/a-1200.jpg");
    expect(pickSrcsetUrl("https://x.com/a.jpg 1x, https://x.com/a@2x.jpg 2x")).toBe(
      "https://x.com/a@2x.jpg",
    );
  });

  test("data-srcset / data-src win over the placeholder src; video data-src is read", () => {
    const lazy = `<html><body>
      <img src="https://x.com/placeholder.gif" data-src="https://x.com/real.jpg"
        data-srcset="https://x.com/real-400.jpg 400w, https://x.com/real-1600.jpg 1600w">
      <img data-lazy-src="https://x.com/lazy2.jpg" src="https://x.com/placeholder2.gif">
      <video data-src="https://x.com/clip.mp4" poster="https://x.com/clip.jpg"></video>
    </body></html>`;
    const media = extractMediaFromHtml(lazy, "https://x.com/products/p");
    const urls = media.images.map((i) => i.url);
    expect(urls).toContain("https://x.com/real-1600.jpg");
    expect(urls).toContain("https://x.com/lazy2.jpg");
    expect(urls).not.toContain("https://x.com/placeholder.gif");
    expect(urls).not.toContain("https://x.com/placeholder2.gif");
    expect(JSON.stringify(media.videos)).toContain("https://x.com/clip.mp4");
  });
});

describe("Step 1 — design tokens from the source CSS", () => {
  test("font, accent colour and button radius come out of the fixture", () => {
    const tokens = extractDesignTokens(html);
    expect(tokens.fontFamily).toBe("Poppins");
    expect(tokens.accentColor.toLowerCase()).toBe("#ff5b00");
    expect(tokens.buttonRadius).toBe(6);
    expect(typeof tokens.buttonColor).toBe("string");
    expect(typeof tokens.background).toBe("string");
  });

  test("the extracted accent is pre-applied to the clone form", () => {
    const withTokens = cloneDraft();
    withTokens.designTokens = extractDesignTokens(html);
    const form = applyDraft(blankForm(), withTokens as never, URL);
    expect(form.accentHex.toLowerCase()).toBe("#ff5b00");
  });
});

describe("Step 1 — media mirror plan/apply", () => {
  test("the plan lists unique remote media; the draft then references the stored copies with provenance", () => {
    const draft = cloneDraft();
    const targets = planMediaMirror(draft);
    expect(targets.length).toBeGreaterThan(0);
    // Budget raised 40 → 80 (2026-11-28, Việc A): the current
    // Stepprs page carries 45 unique media files and the 40 cap
    // silently cut its last gallery heroes (analyses 78–81).
    expect(targets.length).toBeLessThanOrEqual(80);
    expect(new Set(targets.map((t) => t.url)).size).toBe(targets.length);
    // The plan leads with the per-frame fields (promo / expert /
    // eBook / …) so the cap can never starve a visible frame
    // behind the bulk image list — targets[0] is the promo image,
    // and the images-list assertion below uses the first target
    // whose FILE backs an images-list row (matched by file key:
    // the row's own URL is a different width variant of it).
    // (Plan order changed deliberately in the 2026-11-26 hotlink
    // fix; see tests/mirror-hotlink-faq.test.ts for the full
    // regression.)
    const first = targets[0];
    expect(first).toBeDefined();
    const stored = "./blobs/analysis-media/test/stored-copy.webp";
    const storedImg = "./blobs/analysis-media/test/stored-img.webp";
    const imgTarget = targets
      .slice(2)
      .find((t) =>
        draft.images.some((i) => mediaFileKey(i.url) === mediaFileKey(t.url)),
      );
    expect(imgTarget).toBeDefined();
    const imgRowUrl = draft.images.find(
      (i) => mediaFileKey(i.url) === mediaFileKey(imgTarget!.url),
    )!.url;
    const results = new Map<string, string | null>([
      [first!.url, stored],
      ...(targets[1] ? [[targets[1].url, null] as [string, null]] : []),
      [imgTarget!.url, storedImg],
    ]);
    const originalFirst = first!.url;
    applyMediaMirror(draft, results);
    // The draft now references the app's own copy…
    expect(JSON.stringify(draft.images)).toContain(storedImg);
    const img = draft.images.find((i) => i.url === storedImg);
    expect(img?.mirrored).toBe(true);
    expect(img?.sourceUrl).toBe(imgRowUrl);
    // …and the provenance log records both the success and the
    // failure (a failed mirror keeps the original link + flag).
    expect(
      draft.mediaProvenance.some(
        (p) => p.sourceUrl === originalFirst && p.ok && p.mirroredUrl === stored,
      ),
    ).toBe(true);
    if (targets[1]) {
      expect(
        draft.mediaProvenance.some(
          (p) => p.sourceUrl === targets[1]!.url && !p.ok,
        ),
      ).toBe(true);
      expect(JSON.stringify(draft)).toContain(targets[1]!.url);
    }
  });
});

describe("Step 2 — sanitize", () => {
  test("every extracted player is exactly { src, poster }", () => {
    const players = extractVideoPlayers(html, URL);
    expect(players.length).toBeGreaterThan(0);
    for (const p of players) {
      expect(Object.keys(p).sort()).toEqual(["poster", "src"]);
    }
  });

  test("the draft schema strips legacy player attributes on parse", () => {
    const legacy = cloneDraft() as unknown as {
      videoPlayers: Record<string, unknown>[];
    };
    legacy.videoPlayers = [
      {
        src: "https://x.com/v.mp4",
        poster: "https://x.com/p.jpg",
        autoplay: true,
        muted: true,
        loop: true,
        controls: true,
        style: "width:100%",
      },
    ];
    const parsed = formDraftSchema.parse(legacy);
    expect(Object.keys(parsed.videoPlayers[0] ?? {}).sort()).toEqual([
      "poster",
      "src",
    ]);
  });

  test("source-domain links are stripped from description + FAQ; brand and email are flagged, never rewritten", () => {
    const draft = cloneDraft();
    draft.brand = "Stepprs";
    draft.descriptionPoints = [
      "See [our full guide](https://stepprs.com/pages/guide) or mail help@stepprs.com — Stepprs quality in every step",
    ];
    draft.faqs = [
      {
        q: "How do I track my Stepprs order?",
        a: "Track it at https://stepprs.com/track or on stepprs.com/help any time",
      },
    ];
    const out = sanitizeDraftTraces(draft, URL);
    const body = [...out.descriptionPoints, ...out.faqs.map((f) => f.a)].join(
      "\n",
    );
    expect(body).not.toContain("stepprs.com/pages");
    expect(body).not.toContain("stepprs.com/track");
    expect(body).not.toContain("stepprs.com/help");
    // The link label survives as plain text.
    expect(out.descriptionPoints[0]).toContain("our full guide");
    // Flags: the brand name and the email are reported for the
    // user to fix — the words themselves stay in the content.
    expect(
      out.sourceFlags.some((f) => f.kind === "email" && f.term === "help@stepprs.com"),
    ).toBe(true);
    expect(
      out.sourceFlags.some(
        (f) => f.kind === "brand" && f.term.toLowerCase() === "stepprs",
      ),
    ).toBe(true);
    expect(out.descriptionPoints[0]).toContain("Stepprs");
  });
});

describe("Step 3 — hard Buy Box / Page Body split + whitelist", () => {
  test("the fresh fixture draft's buy-box benefits share nothing with the description bullets", () => {
    const norm = (s: string) =>
      s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
    const bullets = fixtureDraft.descriptionPoints.map(norm);
    for (const b of fixtureDraft.benefits.map(norm)) {
      expect(bullets).not.toContain(b);
      for (const bullet of bullets) {
        expect(bullet.includes(b)).toBe(false);
        expect(b.includes(bullet)).toBe(false);
      }
    }
  });

  test("every detected section of the fresh draft is in the whitelist; unknown ids are dropped by normalization", () => {
    for (const id of fixtureDraft.detectedSections) {
      expect(MODULE_WHITELIST).toContain(id);
    }
    expect(MODULE_WHITELIST).toContain("gallery");
    expect(MODULE_WHITELIST).toContain("product_details");
    const normalized = normalizeDetectedSections([
      "faq",
      "not_a_module",
      "faq",
      "blog_feed",
    ]);
    expect(normalized).toContain("faq");
    expect(normalized).not.toContain("not_a_module");
    expect(normalized).not.toContain("blog_feed");
    expect(new Set(normalized).size).toBe(normalized.length);
  });

  test("the gate finds no buy-box leak and no missing buy box on the fresh fixture draft", () => {
    const inv = buildSourceInventory(html, URL, facts?.descriptionText ?? "");
    expect(inv.sections).toContain("product_details");
    expect(inv.buyBox.hasName).toBe(true);
    expect(inv.buyBox.hasPrice).toBe(true);
    const gate = compareDraftWithSource(fixtureDraft, inv, []);
    expect(gate.items.filter((i) => i.code === "buybox_description_leak")).toEqual([]);
    expect(gate.items.filter((i) => i.code === "buybox_missing")).toEqual([]);
  });
});

describe("Step 4 — gate classification", () => {
  const baseInv = (over: Partial<SourceInventory>): SourceInventory => ({
    sections: ["gallery", "product_details"],
    headings: {},
    mediaSections: { gallery: true },
    buyBox: {
      hasName: true,
      hasPrice: true,
      hasColors: false,
      hasSizes: false,
      hasBundles: false,
    },
    descriptionBullets: [],
    ...over,
  });

  test("missing buy box on the source side is critical", () => {
    const draft = cloneDraft();
    draft.detectedSections = draft.detectedSections.filter(
      (s) => s !== "gallery" && s !== "product_details",
    );
    const gate = compareDraftWithSource(draft, baseInv({}), []);
    expect(
      gate.items.some((i) => i.level === "critical" && i.code === "buybox_missing"),
    ).toBe(true);
  });

  test("a missing IMPORTANT module is critical; a missing minor one is only a warning", () => {
    const draft = cloneDraft();
    draft.detectedSections = ["gallery", "product_details"];
    const invImportant = baseInv({
      sections: ["gallery", "product_details", "faq"],
    });
    const gateImportant = compareDraftWithSource(draft, invImportant, []);
    expect(
      gateImportant.items.some(
        (i) => i.level === "critical" && i.code === "missing_module" && i.module === "faq",
      ),
    ).toBe(true);
    const invMinor = baseInv({
      sections: ["gallery", "product_details", "guarantee"],
    });
    const gateMinor = compareDraftWithSource(draft, invMinor, []);
    expect(
      gateMinor.items.some(
        (i) => i.level === "warning" && i.code === "missing_module" && i.module === "guarantee",
      ),
    ).toBe(true);
    expect(gateCriticals(gateMinor)).toEqual([]);
  });

  test("a dead media URL is critical", () => {
    const draft = cloneDraft();
    const dead = draft.images[0]?.url ?? "";
    expect(dead).not.toBe("");
    const gate = compareDraftWithSource(draft, baseInv({}), [dead]);
    expect(
      gate.items.some((i) => i.level === "critical" && i.code === "dead_media"),
    ).toBe(true);
  });

  test("a swapped section order is a warning, not a critical", () => {
    const draft = cloneDraft();
    draft.detectedSections = ["gallery", "product_details", "faq", "intro"];
    const inv = baseInv({
      sections: ["gallery", "product_details", "intro", "faq"],
    });
    const gate = compareDraftWithSource(draft, inv, []);
    expect(
      gate.items.some((i) => i.level === "warning" && i.code === "order_diff"),
    ).toBe(true);
    expect(gate.items.filter((i) => i.code === "order_diff" && i.level === "critical")).toEqual([]);
  });
});

describe("Step 5 — retry loop stop conditions", () => {
  const crit = {
    rounds: 1,
    score: 40,
    items: [
      { level: "critical" as const, code: "dead_media", module: "", message: "x" },
    ],
  };
  const clean = { rounds: 1, score: 100, items: [] };

  test("another round runs only while criticals remain and fewer than 3 rounds ran", () => {
    expect(shouldRunAnotherRound(crit, 1)).toBe(true);
    expect(shouldRunAnotherRound(crit, 2)).toBe(true);
    expect(shouldRunAnotherRound(crit, 3)).toBe(false);
    expect(shouldRunAnotherRound(clean, 1)).toBe(false);
  });

  test("the best-matching candidate wins; ties keep the later one", () => {
    const best = pickBestGateCandidate([
      { gate: { ...crit, score: 40 }, tag: "r1" },
      { gate: { ...crit, score: 85 }, tag: "r2" },
      { gate: { ...crit, score: 85 }, tag: "r3" },
      { gate: { ...crit, score: 60 }, tag: "r4" },
    ]);
    expect(best?.tag).toBe("r3");
    expect(() => pickBestGateCandidate([])).toThrow();
  });
});

describe("related item — intro GIF slot", () => {
  test("a pasted GIF renders as the intro frame's animated image on canvas, preview and export — ahead of the video", () => {
    const form = applyDraft(blankForm(), fixtureDraft as never, URL);
    form.introGif = "https://x.com/intro-anim.gif";
    const modules = modulesFromDetected(fixtureDraft.detectedSections);
    const opts = { showImageFrames: true, showVideoFrame: true };
    const canvas = buildPreviewHtml(form, modules, opts);
    expect(canvas).toContain("data-intro-gif");
    expect(canvas).toContain("https://x.com/intro-anim.gif");
    expect(buildPreviewHtml(form, modules, opts)).toContain("data-intro-gif");
    expect(buildOfflineHtml(form, modules, opts)).toContain("data-intro-gif");
  });
});

describe("editor follow-ups — panel cleanup + skill-verbatim editor frame (2026-11-26)", () => {
  test("the right panel renders no Code group, no Edit code button and no Lên/Xuống buttons", () => {
    expect(editorSrc).not.toContain("Hiện module trên trang");
    // The removed module move buttons carried these aria-labels
    // (the bundle-tier panel's own ↑/↓ reorder buttons are a
    // different, kept control).
    expect(editorSrc).not.toContain("Đưa module");
    // Both removed Edit code buttons used this label form.
    expect(editorSrc).not.toContain("Edit code của");
    // The panel's style groups no longer include the Code group.
    expect(editorSrc).not.toContain('g.header === "Code"');
  });

  test("Edit code stays reachable from the tree context menu and the panel header menu", () => {
    // UI Round P2 (2026-12-07): chrome labels are Vietnamese —
    // the menu entry is "Sửa code" now; reachability is the pin.
    expect(editorSrc).toContain("Sửa code ${header.title}");
    expect(editorSrc).toContain("Sửa code ${ctxMenu.label}");
  });

  test("editor frame follows the shopify-theme-editor-ui skill verbatim (user decision, 2026-11-26)", () => {
    // Basis: the user ordered the skill "shopify-theme-editor-ui"
    // applied VERBATIM, measurements included — its values WIN
    // over the earlier measured-from-live-Shopify set (348px
    // sidebars, #2E5BFF inset pill, 17px panel title, 26px indent)
    // wherever the two conflict. Do not "correct" these back.
    // Step 1 — 4-zone fixed layout: 48px top bar, left sidebar
    // 272px (skill range 260–280), right inspector 320px,
    // light-grey canvas. (Inspector width history: 288px →
    // Việc 2's 300px → the outer-shell round's 320px, user spec
    // 2026-11-27 addendum adopting the Gemini shell prompt's
    // 320px — the newest user decision wins.)
    // NEWEST DELTA (user 2026-11-27 15:23, supersedes the width
    // figures above): BOTH side panels are 300px — equal — after
    // the user circled the dead grey space beside the canvas;
    // and (15:22) panel text is 15px, the inspector title
    // included. The skill frame otherwise stands.
    // UI Round (2026-12-07, user decisions 1B + 4B) supersedes
    // the 300px/light-shell figures below: ONE dark zinc shell,
    // tree panel 240px, inspector 280px, chrome text 13px.
    expect(editorSrc).toContain("h-12 shrink-0");
    expect(editorSrc).toContain("md:w-[240px]");
    expect(editorSrc).toContain("lg:w-[280px]");
    expect(editorSrc).not.toContain("bg-[#f1f1f1]");
    // Step 2 — tree rows: solid #2563eb selection (an inset pill
    // since the shell round, per the user's 15:47 measured
    // re-survey), 24px-per-level padding indent.
    // UI Round 1B: the selection pill is the orange accent now.
    expect(editorSrc).toContain("bg-[var(--accent)]");
    expect(editorSrc).not.toContain("bg-[#2563eb]");
    expect(editorSrc).not.toContain("bg-[#2e5bff]");
    expect(editorSrc).toContain("depth * 24");
    // Step 4 — inspector title semibold 15px (Việc 2 spec had
    // ~14px; user 2026-11-27 15:22 raised all panel text to
    // 15px), not the old 17px.
    // UI Round 4B: editor chrome text is 13px.
    expect(editorSrc).toContain("text-[13px] font-semibold leading-snug");
    expect(editorSrc).not.toContain("text-[17px] font-semibold");
    // Hidden rows keep the earlier behaviour: grey italic text on
    // a transparent background.
    expect(editorSrc).not.toContain("bg-[#f1f2f3] italic");
    expect(editorSrc).toContain("italic text-[var(--dim)]");
    // Step 5 — the "+ Add block" popover: search input, Blocks |
    // Apps tabs, categories, hover preview pane.
    expect(editorSrc).toContain("Tìm block");
    expect(editorSrc).toContain("DETAILS_BLOCK_CATEGORY");
    expect(editorSrc).toContain("BlockArt");
    // Step 4 accordions at the inspector's foot.
    expect(editorSrc).toContain('title="Cài đặt giao diện"');
    expect(editorSrc).toContain('title="CSS tùy chỉnh"');
  });

  test("canvas selection outline + label: 2px solid accent (UI Round 1B supersedes the #2563eb skill colour)", async () => {
    const themeCss = await Bun.file("client/src/theme.css").text();
    expect(themeCss).toContain("outline: 2px solid var(--accent-strong)");
    // Lối A (2026-11-30): the selection outline is painted by
    // the bridge-page overlay (canvas-bridge.ts) — same 2px
    // spec; UI Round 1B (2026-12-07) moves the colour to the
    // orange accent (#f97316 = --accent-strong).
    const overlaySrc = await Bun.file("client/src/canvas-bridge.ts").text();
    expect(overlaySrc).toContain("2px solid #f97316");
  });

  test("custom CSS from the inspector accordion applies live and ships in exports", () => {
    const form = {
      ...blankForm(),
      customCss: ".my-flag { color: rgb(1, 2, 3); }",
    } as CloneForm;
    const modules = defaultModules();
    const opts = { showImageFrames: true, showVideoFrame: true };
    expect(buildPreviewHtml(form, modules, opts)).toContain(
      ".my-flag { color: rgb(1, 2, 3); }",
    );
    expect(buildTemplate(form, modules, opts).json).toContain(
      ".my-flag { color: rgb(1, 2, 3); }",
    );
  });
});
