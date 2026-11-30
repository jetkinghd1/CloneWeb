// The Shopify-fidelity round (2026-11-26): items 5–12 of the user's
// brief, encoded against the linked source page (Stepprs fixture —
// the regression case; every mechanism is a general construct).
// Item 12's three mandatory assertion groups live here:
//   (a) the clone's VISIBLE section/block inventory matches the
//       source inventory — no stray blocks, no duplicated surfaces;
//   (b) every source section with an image has a REAL image in the
//       clone (extracted link or crop), never a dark placeholder;
//   (c) expert / eBook / Description geometry (relative image–text
//       position, real frame ratio) in the generated markup, which
//       is one responsive layout for desktop and mobile widths.
// Editor-chrome items (1–4) are verified in the audit probe against
// the built app; the code-page helpers they rely on (file mapping,
// problem counting, formatting) are pinned here.

import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  extractExpertSubheading,
  extractSectionMedia,
  extractVideoPlayers,
} from "../server/src/actions";
import {
  applyDraft,
  blankForm,
  buildEditorTree,
  includedVideos,
  modulesFromDetected,
  playerForVideo,
  treePathToNode,
  upsellTreeLabel,
  type CloneForm,
  type Draft,
  type ModuleState,
} from "../client/src/clone-shared";
import {
  buildOfflineHtml,
  buildPreviewHtml,
  buyBoxColumnHtml,
  formatLiquidCode,
  generatedCodeForNode,
} from "../client/src/export";
import { Preview } from "../client/src/preview";
import {
  codeFileForNode,
  codeProblems,
  highlightLiquid,
} from "../client/src/editor";

const html = await Bun.file("tests/fixtures/stepprs-massage.html").text();
const draftJson = await Bun.file("tests/fixtures/stepprs-draft.json").json();
const draft = draftJson as unknown as Draft;
const form = applyDraft(
  blankForm(),
  draft,
  "https://stepprs.com/products/massage",
);
const modules = modulesFromDetected(draft.detectedSections);
const opts = { showImageFrames: true, showVideoFrame: true };
const preview = buildPreviewHtml(form, modules, opts);
const offline = buildOfflineHtml(form, modules, opts);
const canvas = renderToStaticMarkup(
  createElement(Preview, {
    form,
    modules,
    opts,
    full: true,
    editorSelected: null,
  }),
);
const TIER_LABELS = ["1 Pair", "2 Pairs", "3 Pairs", "5 Pairs"];
const count = (haystack: string, needle: string) =>
  haystack.split(needle).length - 1;

describe("item 12(a) — visible inventory matches the source, no strays, no duplicates", () => {
  test("the enabled module set is exactly the detected source sections", () => {
    const enabled = modules.filter((m) => m.enabled).map((m) => m.id);
    expect([...enabled].sort()).toEqual([...draft.detectedSections].sort());
  });

  test("no sale_banner surface in the default clone (item 6)", () => {
    expect(draft.detectedSections).not.toContain("sale_banner");
    expect(modules.find((m) => m.id === "sale_banner")?.enabled ?? false).toBe(
      false,
    );
  });

  test("key visible surfaces appear exactly once on the page", () => {
    expect(count(preview, "Stepprs_Doctor")).toBe(1);
    expect(count(preview, "Stepprs_eBook")).toBe(1);
    expect(count(preview, "Shop Kids")).toBe(1);
    expect(count(preview, "data-description-block")).toBe(0);
  });
});

describe("item 6 — bundle tiers have exactly ONE home: the buy box", () => {
  test("each tier label appears exactly once in preview and offline", () => {
    for (const label of TIER_LABELS) {
      expect(count(preview, label)).toBe(1);
      expect(count(offline, label)).toBe(1);
    }
  });

  test("the Sale Banner section renders a plain slot — no tiers — even when force-enabled", () => {
    const saleHtml = generatedCodeForNode(form, opts, "sale_banner");
    for (const label of TIER_LABELS) {
      expect(saleHtml).not.toContain(label);
    }
    const withSale: ModuleState[] = [
      ...modules,
      { id: "sale_banner", enabled: true },
    ];
    const p2 = buildPreviewHtml(form, withSale, opts);
    for (const label of TIER_LABELS) {
      expect(count(p2, label)).toBe(1);
    }
  });
});

describe("item 7 — the cross-sell card is labelled and placed by its real content", () => {
  test("tree label comes from the card's content (Kids), not a bundle name", () => {
    expect(upsellTreeLabel(form)).toBe("Kids Cross-Sell");
    const tree = buildEditorTree(form, modules);
    const upsellNode = tree.find((n) => n.moduleId === "upsell");
    expect(upsellNode?.label).toBe("Kids Cross-Sell");
    const allLabels = JSON.stringify(tree);
    expect(allLabels).not.toContain("Bundle Stacks Upsell");
  });

  test("the badge is data-driven from the source card, not hard-coded", () => {
    expect(form.upsellBadge).toBe("Bundle Stacks");
    expect(canvas).toContain("Bundle Stacks");
    const relabelled = { ...form, upsellBadge: "For the Family" };
    const c2 = renderToStaticMarkup(
      createElement(Preview, {
        form: relabelled,
        modules,
        opts,
        full: true,
        editorSelected: null,
      }),
    );
    expect(c2).toContain("For the Family");
    expect(c2).not.toContain("Bundle Stacks");
  });

  test("dragged between Gallery and Product Details, the card still slots into the buy column", () => {
    const without = modules.filter((m) => m.id !== "upsell");
    const gi = without.findIndex((m) => m.id === "gallery");
    const moved: ModuleState[] = [
      ...without.slice(0, gi + 1),
      { id: "upsell", enabled: true },
      ...without.slice(gi + 1),
    ];
    const p = buildPreviewHtml(form, moved, opts);
    const kids = p.indexOf("Shop Kids");
    const sticky = p.indexOf("data-sticky-bar");
    expect(kids).toBeGreaterThan(0);
    // Inside the buy-box cluster: before the sticky-bar part the
    // module loop emits after the buy box.
    expect(kids).toBeLessThan(sticky);
  });
});

describe("item 8 + 12(b) — section images are assigned by position, never silently empty", () => {
  test("extractSectionMedia finds the images inside the sections carrying the headings", () => {
    const expert = extractSectionMedia(html, "https://stepprs.com/products/massage", /expert|recommend/i);
    expect(expert.image).toContain("Stepprs_Doctor.webp");
    const ebook = extractSectionMedia(html, "https://stepprs.com/products/massage", /e-?book/i);
    expect(ebook.image).toContain("Stepprs_eBook");
    const intro = extractSectionMedia(html, "https://stepprs.com/products/massage", /Walk\s+Pain-Free/i);
    // The intro section's media is a VIDEO: its poster is captured,
    // and no still image is invented for the frame.
    expect(intro.poster).toContain("preview_images/fa08e56c");
    expect(intro.image).toBe("");
  });

  test("the applied clone carries the real images and reports no gaps", () => {
    expect(form.expertImage).toContain("Stepprs_Doctor.webp");
    expect(form.ebookImage).toContain("Stepprs_eBook");
    expect(draft.mediaGaps ?? []).toEqual([]);
  });

  test("the rendered expert/eBook sections use the real images — no placeholder frame", () => {
    const expertHtml = generatedCodeForNode(form, opts, "expert");
    expect(expertHtml).toContain("Stepprs_Doctor");
    const ebookHtml = generatedCodeForNode(form, opts, "ebook");
    expect(ebookHtml).toContain("Stepprs_eBook");
    expect(preview).toContain("Stepprs_Doctor");
    expect(preview).toContain("Stepprs_eBook");
  });

  test("a user-assigned frame image is never overwritten on reopen", () => {
    const mine = {
      ...blankForm(),
      expertImage: "https://example.com/my-doctor.jpg",
      ebookImage: "https://example.com/my-book.jpg",
    };
    const applied = applyDraft(mine, draft, "https://stepprs.com/products/massage");
    expect(applied.expertImage).toBe("https://example.com/my-doctor.jpg");
    expect(applied.ebookImage).toBe("https://example.com/my-book.jpg");
  });
});

describe("item 9 + 12(c) — expert / eBook / Description geometry matches the measured source layout", () => {
  // Geometry measured directly on the source at mobile ~514px AND
  // desktop 1920px (desktop re-measurement, 2026-11-26): expert
  // stays ONE centered column at both widths — photo ≈1:1 (the
  // extracted photo itself is 1420×1420; ~483×475px on mobile,
  // ~610–650px wide on desktop, quote ~620–650px), heading ABOVE
  // the photo, quote below — so the column cap is 650px (the
  // earlier 600px cap is superseded by the desktop reading). The
  // eBook section is responsive: mobile cover ~205×330px ≈ 5:8
  // ABOVE the heading; desktop switches to two columns (cover
  // left ~165×270px, ~610px text column, ~290px card, ~925px
  // section).
  test("expert: 650px centered column, 1/1 frame, heading BEFORE the image, quote AFTER it", () => {
    const h = generatedCodeForNode(form, opts, "expert");
    expect(h).toContain("max-width:650px");
    expect(h).not.toContain("max-width:600px");
    expect(h).toContain("text-align:center");
    expect(h).toContain("aspect-ratio:1/1");
    expect(h).not.toContain("aspect-ratio:4/5");
    // (The heading's highlighted segment splits its text with a
    // <span>, so locate the <h2> tag itself.)
    const heading = h.indexOf("<h2");
    const img = h.indexOf("Stepprs_Doctor");
    const quote = h.indexOf("<blockquote");
    expect(heading).toBeGreaterThan(0);
    expect(img).toBeGreaterThan(heading);
    expect(quote).toBeGreaterThan(img);
  });

  test("eBook: responsive construct — mobile stacked 205px cover, desktop two columns (165px cover / 925px section / 290px card)", () => {
    const h = generatedCodeForNode(form, opts, "ebook");
    expect(h).toContain("aspect-ratio:5/8");
    expect(h).not.toContain("aspect-ratio:3/4");
    // Desktop geometry from the direct 1920px measurement
    // (2026-11-26), superseding the earlier 240px-cap reading:
    // two columns in a ~925px section, cover flex-basis 165px,
    // text column capped ~610px, card capped ~290px; the mobile
    // base layer keeps the stacked 205px cover.
    expect(h).toContain("@container(min-width:768px)");
    expect(h).toContain("max-width:925px");
    expect(h).toContain("flex:0 0 165px");
    expect(h).toContain("max-width:610px");
    expect(h).toContain("max-width:290px");
    expect(h).toContain("max-width:205px");
    expect(h).not.toContain("max-width:240px");
    const img = h.indexOf("Stepprs_eBook");
    const heading = h.indexOf("eBook Offer");
    const card = h.indexOf("data-ebook-card");
    expect(img).toBeGreaterThan(0);
    expect(heading).toBeGreaterThan(img);
    expect(card).toBeGreaterThan(heading);
  });

  test("item 10 — NO Description block renders anywhere, and the buy cluster's tree carries NO Description block", () => {
    // Final user ruling 2026-11-26 (assembly level): the block
    // was removed from the block model — it renders at NO
    // position, not after the countdown strip, not anywhere.
    const slot = preview.indexOf("data-countdown-slot");
    expect(slot).toBeGreaterThan(0);
    expect(preview.indexOf("data-description-block")).toBe(-1);
    // The tree assertion is FLIPPED from the previous round on the
    // user's explicit order (2026-11-26, their second complaint
    // about this block): the description bullet block is out of
    // the buy column entirely, so the buy cluster's visible block
    // inventory — this tree — must contain no Description node.
    // (It previously asserted a "details:description" node
    // labelled "from product description".)
    const tree = buildEditorTree(form, modules);
    const flat: string[] = [];
    const walk = (ns: ReturnType<typeof buildEditorTree>) => {
      for (const n of ns) {
        flat.push(`${n.id}::${n.label}`);
        if (n.children) walk(n.children);
      }
    };
    walk(tree);
    expect(flat.some((s) => s.startsWith("details:description"))).toBe(false);
    expect(flat.join("\n")).not.toContain("from product description");
  });
});

describe("expert sub-heading — the card's own h3 between the portrait and the quote", () => {
  // Measured on the source card (fixture markup, in order): the
  // doctor's photo → <h3>Targeted Relief</h3> → the quote (.rte) →
  // the author line. The clone's data model carried no field for
  // the middle line, so it was missing entirely.
  test("extraction reads the exact line from the fixture markup", () => {
    expect(extractExpertSubheading(html, draft.expertQuote)).toBe(
      "Targeted Relief",
    );
    expect(draft.expertSubheading).toBe("Targeted Relief");
    expect(form.expertSubheading).toBe("Targeted Relief");
  });

  test("render order portrait → sub-heading → quote on canvas, preview, offline and generated code", () => {
    const surfaces = [
      canvas,
      preview,
      offline,
      generatedCodeForNode(form, opts, "expert"),
    ];
    for (const surface of surfaces) {
      const img = surface.indexOf("Stepprs_Doctor");
      const sub = surface.indexOf("Targeted Relief");
      const quote = surface.indexOf("As a podiatrist");
      expect(img).toBeGreaterThanOrEqual(0);
      expect(sub).toBeGreaterThan(img);
      expect(quote).toBeGreaterThan(sub);
    }
  });

  test("a source card without the sub-heading yields \"\" and renders no empty line", () => {
    const noSub = html.replace(/<h3>\s*Targeted Relief<\/h3>/, "");
    expect(noSub).not.toBe(html);
    expect(extractExpertSubheading(noSub, draft.expertQuote)).toBe("");
    expect(extractExpertSubheading(html, "")).toBe("");
    expect(
      extractExpertSubheading(
        html,
        "A quote this page never printed anywhere at all.",
      ),
    ).toBe("");
    const bare = { ...form, expertSubheading: "" };
    const gen = generatedCodeForNode(bare, opts, "expert");
    expect(gen).not.toContain("Targeted Relief");
    expect(gen).not.toMatch(/<h3[^>]*>\s*<\/h3>/);
    const bareCanvas = renderToStaticMarkup(
      createElement(Preview, {
        form: bare,
        modules,
        opts,
        full: true,
        editorSelected: null,
      }),
    );
    expect(bareCanvas).not.toContain("Targeted Relief");
  });

  test("the sub-heading is editable form data: a user-set value survives an empty re-extraction and renders", () => {
    const mine = { ...blankForm(), expertSubheading: "Custom Relief Line" };
    const applied = applyDraft(
      mine,
      { ...draft, expertSubheading: "" },
      "https://stepprs.com/products/massage",
    );
    expect(applied.expertSubheading).toBe("Custom Relief Line");
    expect(generatedCodeForNode(applied, opts, "expert")).toContain(
      "Custom Relief Line",
    );
  });
});

describe("item 11 — video players: Step 2 sanitize keeps URL + poster only", () => {
  test("the extractor strips every source player attribute (autoplay/muted/loop/controls/style)", () => {
    // Basis: pipeline spec Step 2 — a draft video entry is
    // exactly { src, poster }; the source markup's muted + loop
    // intro player and its controls/style attributes must NOT
    // survive into the draft.
    const players = extractVideoPlayers(html, "https://stepprs.com/products/massage");
    expect(players.length).toBe(5);
    for (const p of players) {
      expect(Object.keys(p).sort()).toEqual(["poster", "src"]);
    }
    const intro = players[0];
    expect(intro?.poster).toContain("fa08e56c");
    expect(intro?.src).toContain(".mp4");
  });

  test("the export shows poster + play button and wires click-to-play with controls (playable intro)", () => {
    // Decorative-media ruling (user, 2026-11-27, corrected the
    // same day): the sample's own intro is decorative, so the
    // fixture's export renders it as an ambient autoplay video
    // (next test). The click-to-play wiring contract
    // is pinned on the same page with its intro assigned as the
    // playable video file — the construct a playable intro gets.
    const playableOffline = buildOfflineHtml(
      { ...form, introImage: form.videoPlayers?.[0]?.src ?? "" },
      modules,
      opts,
    );
    expect(playableOffline).toContain("data-video-play");
    expect(playableOffline).toContain("v.controls=true");
    expect(playableOffline).toContain("fa08e56c");
    // Step 2: no source loop/muted flags on the exported frame.
    expect(playableOffline).not.toContain("data-video-loop");
    expect(playableOffline).not.toContain("data-video-muted");
  });

  test("the sample's decorative intro exports as an ambient autoplay video (no player wiring)", () => {
    expect(offline).toContain("preview_images/fa08e56c");
    expect(offline).not.toContain("data-click-video=");
    const ambient = (offline.match(/<video\b[^>]*>/gi) ?? []).filter((t) =>
      t.includes("data-ambient-video"),
    );
    expect(ambient.length).toBe(1);
    const tag = (ambient[0] ?? "").toLowerCase();
    expect(tag).toContain("autoplay");
    expect(tag).toContain("muted");
    expect(tag).toContain("loop");
    expect(tag).toContain("playsinline");
    expect(tag).not.toContain("controls");
    expect(ambient[0]).toContain(form.videoPlayers?.[0]?.src ?? " ");
    expect(ambient[0]).toContain("preview_images/fa08e56c");
  });

  test("the ambient intro is the ONLY autoplaying video, and no video carries controls", () => {
    for (const tag of offline.match(/<video\b[^>]*>/gi) ?? []) {
      expect(tag.toLowerCase()).not.toContain("controls");
      if (!tag.includes("data-ambient-video")) {
        expect(tag.toLowerCase()).not.toContain("autoplay");
      }
    }
  });
});

describe("item 5 — code page: file mapping, formatting, real problem counts", () => {
  test("nodes map to theme files the way Shopify maps them", () => {
    expect(codeFileForNode("details:title")).toEqual({
      folder: "blocks",
      file: "details-title.liquid",
    });
    expect(codeFileForNode("expert")).toEqual({
      folder: "sections",
      file: "expert.liquid",
    });
    expect(codeFileForNode("__template__")).toEqual({
      folder: "templates",
      file: "product.json",
    });
    expect(codeFileForNode("__settings__")).toEqual({
      folder: "config",
      file: "settings_data.json",
    });
  });

  test("generated code is formatted with indentation, never minified onto one line", () => {
    const raw = generatedCodeForNode(form, opts, "expert");
    const formatted = formatLiquidCode(raw);
    expect(formatted.split("\n").length).toBeGreaterThan(
      raw.split("\n").length,
    );
    expect(formatted).toMatch(/\n {2,}</);
    // Formatting is a pure whitespace change and is idempotent.
    expect(formatted.replace(/\s+/g, "")).toBe(raw.replace(/\s+/g, ""));
    expect(formatLiquidCode(formatted)).toBe(formatted);
  });

  test("the {% schema %} JSON is pretty-printed by the formatter", () => {
    const out = formatLiquidCode(
      `<div><p>Hi</p></div>{% schema %}{"name":"T","settings":[{"type":"text","id":"x"}]}{% endschema %}`,
    );
    expect(out).toContain('"name": "T"');
    expect(out).toContain('\n  "settings"');
    expect(JSON.parse(out.split("{% schema %}")[1]?.split("{% endschema %}")[0] ?? "")).toEqual({
      name: "T",
      settings: [{ type: "text", id: "x" }],
    });
  });

  test("problem counts reflect the file's real state", () => {
    expect(codeProblems("{% if x %}a{% endif %}")).toEqual({
      errors: 0,
      warnings: 0,
    });
    expect(codeProblems("{% if x %}a").errors).toBeGreaterThan(0);
    expect(
      codeProblems('{% schema %}{bad json{% endschema %}').errors,
    ).toBeGreaterThan(0);
    const generated = generatedCodeForNode(form, opts, "expert");
    expect(codeProblems(formatLiquidCode(generated))).toEqual({
      errors: 0,
      warnings: 0,
    });
  });

  test("the highlighter colours Liquid keywords blue and strings brown-red", () => {
    const hl = highlightLiquid(`{% if x %}<p>Hi</p>{% endif %}`);
    expect(hl).toContain('style="color:#0550ae">if<');
    const hl2 = highlightLiquid(`{{ "sale" }}`);
    expect(hl2).toContain('style="color:#a31515"');
    // Raw markup never leaks unescaped into the highlight layer.
    expect(highlightLiquid(`<div title="a<b">`)).not.toContain("a<b");
  });
});

describe("item 3 — canvas → tree sync: the ancestor path a canvas pick expands", () => {
  const tree = buildEditorTree(form, modules);

  test("a details block's path walks module → content → group → block", () => {
    const path = treePathToNode(tree, "details:title");
    expect(path).not.toBeNull();
    const ids = (path ?? []).map((n) => n.id);
    expect(ids[0]).toBe("product_details");
    expect(ids[ids.length - 1]).toBe("details:title");
    // Every ancestor the editor must un-collapse is on the path.
    expect(ids).toContain("details:group");
    expect((path ?? [])[0]?.moduleId).toBe("product_details");
  });

  test("a bundle tier resolves through the Bundle group", () => {
    const path = treePathToNode(tree, "details:tier-0");
    expect(path).not.toBeNull();
    const ids = (path ?? []).map((n) => n.id);
    expect(ids).toContain("details:bundle");
    expect(ids[ids.length - 1]).toBe("details:tier-0");
  });

  test("a bare module id resolves to the module node itself", () => {
    const path = treePathToNode(tree, "faq");
    expect(path).toHaveLength(1);
    expect(path?.[0]?.kind).toBe("module");
  });

  test("an FAQ row resolves under its module; unknown ids give null", () => {
    const path = treePathToNode(tree, "faq:row-0");
    // The middle node is the Content row, which since the UI
    // Polish founding batch (2026-11-28) carries its own id
    // ("faq:content") instead of sharing the module's id.
    expect((path ?? []).map((n) => n.id)).toEqual([
      "faq",
      "faq:content",
      "faq:row-0",
    ]);
    expect(treePathToNode(tree, "nope:missing")).toBeNull();
  });
});

describe("user fixes 2026-11-26 (second report) — intro player, description block, canvas chips, UGC player", () => {
  // Item 1: the intro video must NEVER autoplay — even when the
  // source player the analyzer read declares autoplay (the user's
  // own clone hit exactly that: the video started on its own in
  // the editor, with no control bar). Force the declaration on
  // every extracted player and pin the clone's behaviour against
  // it: rest state is poster + play button everywhere, and the
  // click wires a video WITH the full native control bar
  // (play/pause, "0:00 / 0:02" time, mute, fullscreen, progress).
  const autoForm: CloneForm = {
    ...form,
    // The intro assigned as the playable video file: the no-autoplay
    // contract below is about a PLAYABLE intro (the sample's own
    // intro media is decorative and renders as an ambient autoplay
    // loop — decorative-media ruling, user 2026-11-27).
    introImage: form.videoPlayers?.[0]?.src ?? form.introImage,
    videoPlayers: (form.videoPlayers ?? []).map((p) => ({
      ...p,
      autoplay: true,
    })),
  };
  const renderCanvas = (f: CloneForm, mods: ModuleState[]) =>
    renderToStaticMarkup(
      createElement(Preview, {
        form: f,
        modules: mods,
        opts,
        full: true,
        editorSelected: null,
      }),
    );

  test("item 1 — the variant's forced autoplay is stripped by the Step 2 lookup (player = URL + poster only)", () => {
    // Basis: pipeline spec Step 2 — even a stored player entry
    // that still carries a source autoplay flag comes back from
    // playerForVideo as { src, poster } and nothing else.
    const vid = includedVideos(autoForm)[0];
    expect(vid?.kind).toBe("file");
    const player = playerForVideo(autoForm, vid?.url, vid?.poster);
    expect(player).toBeDefined();
    expect(Object.keys(player ?? {}).sort()).toEqual(["poster", "src"]);
    expect((player as unknown as { autoplay?: boolean })?.autoplay).toBeUndefined();
  });

  test("item 1 — canvas: the intro rests at poster + play button, no <video>, no autoplay, even when the source declares it", () => {
    const c = renderCanvas(autoForm, modules);
    const at = c.indexOf('data-media-frame="intro"');
    expect(at).toBeGreaterThan(-1);
    const region = c.slice(at, at + 1500);
    expect(region).toContain("fa08e56c"); // the source poster
    expect(region).toContain('data-video-play="intro"');
    expect(region).not.toContain("<video");
    expect(region).not.toContain("autoplay");
    expect(c).not.toMatch(/<video[^>]*autoplay/);
  });

  test("item 1 — export + offline: no autoplaying <video> tag anywhere; the click wires a controlled video (the full bar)", () => {
    for (const doc of [
      buildPreviewHtml(autoForm, modules, opts),
      buildOfflineHtml(autoForm, modules, opts),
    ]) {
      expect(doc).not.toMatch(/<video[^>]*\sautoplay/);
      expect(doc).toContain("data-click-video=");
      expect(doc).toContain("data-video-play");
      // The control bar exists in the player markup: the play
      // script swaps in a <video controls> — native bar with
      // play/pause, elapsed/total time, mute, fullscreen,
      // progress — exactly what the user's screenshot shows.
      expect(doc).toContain("v.controls=true");
      const frameAt = doc.indexOf("data-click-video=");
      const frame = doc.slice(frameAt, frameAt + 1200);
      expect(frame).toContain("preview_images/fa08e56c");
      expect(frame).toContain("data-video-play");
    }
  });

  // Item 2: the description bullet block is out of the buy column
  // on every surface, in every module arrangement. The direct
  // column builder must never contain the bullets; and in the
  // arrangement that used to trigger the in-column fallback
  // (countdown NOT after the buy box), the bullets may only appear
  // AFTER the whole buy-box flex part — as their own part.
  const bullets = (form.descriptionPoints ?? []).filter((p) => p.trim());
  const divCloseEnd = (doc: string, openIdx: number): number => {
    const re = /<div\b|<\/div>/g;
    re.lastIndex = openIdx;
    let depth = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(doc)) !== null) {
      if (m[0] === "</div>") {
        depth--;
        if (depth === 0) return m.index + m[0].length;
      } else depth++;
    }
    return -1;
  };
  const tagCloseEnd = (
    doc: string,
    openIdx: number,
    tag: string,
  ): number => {
    const re = new RegExp(`<${tag}\\b|<\\/${tag}>`, "g");
    re.lastIndex = openIdx;
    let depth = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(doc)) !== null) {
      if (m[0] === `</${tag}>`) {
        depth--;
        if (depth === 0) return m.index + m[0].length;
      } else depth++;
    }
    return -1;
  };

  test("item 2 — the buy column builder never contains the description bullets (data itself stays on the form)", () => {
    expect(bullets.length).toBe(5);
    expect(form.descriptionPoints?.length).toBe(5);
    const column = buyBoxColumnHtml(form, "<div>slots</div>");
    for (const b of bullets) expect(column).not.toContain(b);
    expect(column).not.toContain("data-description-block");
  });

  test("item 2 — countdown moved BEFORE the buy box: the bullets render NOWHERE (export + offline)", () => {
    const cd = modules.find((mm) => mm.id === "countdown");
    expect(cd).toBeDefined();
    const reordered: ModuleState[] = cd
      ? [cd, ...modules.filter((mm) => mm.id !== "countdown")]
      : modules;
    for (const doc of [
      buildPreviewHtml(form, reordered, opts),
      buildOfflineHtml(form, reordered, opts),
    ]) {
      // The buy box itself still renders…
      expect(doc).toContain("display:flex;gap:20px;flex-wrap:wrap");
      // …but the description-bullet block exists at no position
      // (user ruling 2026-11-26, assembly level): no marker and
      // no bullet text, whatever the module arrangement.
      expect(doc).not.toContain("data-description-block");
      for (const b of bullets) expect(doc).not.toContain(b);
    }
  });

  test("item 2 — canvas: NO description block in either arrangement", () => {
    const cd = modules.find((mm) => mm.id === "countdown");
    const reordered: ModuleState[] = cd
      ? [cd, ...modules.filter((mm) => mm.id !== "countdown")]
      : modules;
    for (const mods of [modules, reordered]) {
      const c = renderCanvas(form, mods);
      expect(c).not.toContain("data-description-block");
      for (const b of bullets) expect(c).not.toContain(b);
    }
  });

  test("item 3 — the editor canvas renders NO '+' insert chips between sections", () => {
    expect(canvas).not.toContain("data-insert-after");
    const sel = renderToStaticMarkup(
      createElement(Preview, {
        form,
        modules,
        opts,
        full: true,
        editorSelected: "ebook",
      }),
    );
    expect(sel).not.toContain("data-insert-after");
    // The unit wrappers themselves are untouched.
    expect(sel).toContain("data-editor-unit");
  });

  test("item A — the UGC player gets NO control bar: centre toggle + growing timeline only (observed playing on the source)", () => {
    const ugcAt = preview.indexOf("data-ugc-slider");
    const ugcRegion = preview.slice(
      ugcAt,
      preview.indexOf("data-reviews-carousel"),
    );
    const script = ugcRegion.slice(ugcRegion.indexOf("<script"));
    // The video the UGC script creates must not be given native
    // controls (the full bar belongs to the intro player only).
    expect(script).not.toContain("controls=true");
    expect(script).not.toContain("controls = true");
    // The centre toggle returns on pause; the timeline tracks the
    // real progress; the segment is ~5px tall (user re-spec
    // 2026-11-27: a thin 4–5px progress segment, superseding the
    // earlier ~8px reading).
    expect(script).toContain("data-ugc-toggle");
    expect(script).toContain("addEventListener('pause'");
    expect(script).toContain("addEventListener('play'");
    expect(script).toContain("timeupdate");
    expect(ugcRegion).toContain("height:5px");
    // Canvas rest state: same 5px timeline + the responsive
    // frame-sized play button.
    const cUgc = canvas.slice(
      canvas.indexOf("data-ugc-slider"),
      canvas.indexOf("data-reviews-carousel"),
    );
    expect(cUgc).toContain("h-[5px]");
    expect(cUgc).toContain("clamp(46px, 19%, 72px)");
  });

  test("item C — the canvas expert column caps at 650px (desktop measurement)", () => {
    expect(canvas).toContain("max-w-[650px]");
  });
});
