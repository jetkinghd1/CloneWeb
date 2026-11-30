// Render-fix tests (2026-11-26, the user's screenshot round):
// (1) the intro play button rendered GREEN (#47A051) instead of
//     the clone's accent — the design-token extractor now takes
//     the accent from the values declared on the heading elements
//     themselves, and every player surface paints its play button
//     with the clone's accent token (no hardcoded player colour);
// (2) the use-cases carousel rendered empty frames although the
//     analysis had every photo — mirrored blob urls broke the
//     file-name matching; matching now reads the SOURCE url's
//     file name, scores candidates, and tolerates plurals;
// (3) the UGC next chevron sat on the peek slide — chevrons now
//     sit fully inside the active frame's edges, preview + export;
// (4) the comparison gate gained a render-level media check: a
//     use-case label (or gallery entry) that resolves to no image
//     is a critical, not a silent empty slide;
// (5) the description-bullet block was removed at the
//     analysis/assembly level (user ruling): the data stays in
//     the draft, the block renders on NO surface.

import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  compareDraftWithSource,
  buildSourceInventory,
  cssChromeNotes,
  draftUseCasesMissingImages,
  extractDesignTokens,
  formDraftSchema,
  parseShopifyJson,
  type FormDraft,
} from "../server/src/actions";
import {
  applyDraft,
  blankForm,
  buildEditorTree,
  detailsBlockPresent,
  modulesFromDetected,
  useCaseImage,
  type CloneForm,
  type Draft,
} from "../client/src/clone-shared";
import { buildOfflineHtml, buildPreviewHtml } from "../client/src/export";
import { Preview } from "../client/src/preview";

const URL = "https://stepprs.com/products/massage";
const html = await Bun.file("tests/fixtures/stepprs-massage.html").text();
const shopifyRaw = await Bun.file("tests/fixtures/stepprs-massage.json").text();
const facts = parseShopifyJson(shopifyRaw);
const draftJson = (await Bun.file(
  "tests/fixtures/stepprs-draft.json",
).json()) as Record<string, unknown>;
const fixtureDraft = (): FormDraft =>
  formDraftSchema.parse(JSON.parse(JSON.stringify(draftJson)));
const form = applyDraft(
  blankForm(),
  draftJson as unknown as Draft,
  URL,
);
const modules = modulesFromDetected(
  (draftJson as unknown as Draft).detectedSections,
);
const opts = { showImageFrames: true, showVideoFrame: true };

const previewSrc = await Bun.file("client/src/preview.tsx").text();
const exportSrc = await Bun.file("client/src/export.ts").text();

describe("(1) accent — the play button can never go green again", () => {
  test("heading-declared highlight values outvote widget stylesheet declarations", () => {
    const crafted =
      `<style>:root{--highlight-color:#47A051;--highlight-color:#47A051;--highlight-color:#47A051;--highlight-color:#47A051;--highlight-color:#47A051}</style>` +
      `<h2 class="title-with-highlight" style="--hightlight-color:#ff5b00">Walk <strong>Pain-Free</strong></h2>` +
      `<h2 class="title-with-highlight" style="--hightlight-color:#ff5b00">Built for <strong>All Purposes</strong></h2>`;
    expect(extractDesignTokens(crafted).accentColor).toBe("#ff5b00");
  });

  test("the fixture page still extracts the orange accent", () => {
    expect(extractDesignTokens(html).accentColor).toBe("#ff5b00");
  });

  test("the global scan still applies when no heading declares a colour", () => {
    const crafted = `<style>:root{--color-accent:#2244aa}</style><h2>Plain</h2>`;
    expect(extractDesignTokens(crafted).accentColor).toBe("#2244aa");
  });

  test("no player surface hardcodes its play-button colour", () => {
    const ugcStart = previewSrc.indexOf("function UgcSlider");
    const ugcEnd = previewSrc.indexOf("// Profession-reviews carousel");
    expect(ugcStart).toBeGreaterThan(-1);
    const ugc = previewSrc.slice(ugcStart, ugcEnd);
    expect(ugc).not.toContain("#e4571d");
    expect(ugc).toContain("background: accent");
    // The intro/file player and the exports take the accent token.
    expect(previewSrc).toContain("style={{ background: accent }}");
    expect(exportSrc).toContain("background:${accent}");
  });

  test("the rendered UGC play button carries the form's own accent", () => {
    const f: CloneForm = {
      ...blankForm(),
      accentHex: "#123abc",
      ugcImages: [
        { url: "https://x.test/poster.jpg", alt: "", video: "https://x.test/v.mp4" },
      ],
    };
    const markup = renderToStaticMarkup(
      createElement(Preview, {
        form: f,
        modules: [{ id: "ugc", enabled: true }],
        opts,
        full: false,
      }),
    );
    // normalizeHex uppercases, so the button paints #123ABC.
    expect(markup).toContain("background:#123ABC");
    expect(markup).not.toContain("#e4571d");
    expect(markup).not.toContain("#E4571D");
  });
});

describe("(2) use cases — every slide resolves its own photo", () => {
  const B = "./blobs/";
  const img = (url: string, sourceUrl: string) => ({
    url,
    alt: "Massage Insoles",
    included: true,
    origin: "page" as const,
    sourceUrl,
    mirrored: true,
    mirrorFailed: false,
  });
  const mirroredForm: CloneForm = {
    ...blankForm(),
    images: [
      img(B + "YW5hbHlzaXMtbWVkaWEveWZnNDAwL0FkdmVudHVyZV9IaWtpbmcuanBn", "https://stepprs.com/cdn/shop/files/Adventure_Hiking.webp?v=1"),
      img(B + "YW5hbHlzaXMtbWVkaWEvMWFscmkwcC9BdGhsZXRlX3J1bm5lci5qcGc", "https://stepprs.com/cdn/shop/files/Athlete_runner.webp?v=1"),
      img(B + "YW5hbHlzaXMtbWVkaWEveTJteXRnL0xvbmdfc2hpZnRzX1dhcmVob3VzZV93b3JrZXIuanBn", "https://stepprs.com/cdn/shop/files/Long_shifts_Warehouse_worker.webp?v=1"),
      img(B + "YW5hbHlzaXMtbWVkaWEvcDRmaGRkL0hlYWx0aHlfbGlmZXN0eWxlc19Eb2dfd2Fsa2luZy5qcGc", "https://stepprs.com/cdn/shop/files/Healthy_lifestyles_Dog_walking.webp?v=1"),
      img(B + "YW5hbHlzaXMtbWVkaWEvMWl2OTEzYS9Tb2NpYWxfcGlja2xlYmFsbC5qcGc", "https://stepprs.com/cdn/shop/files/Social_pickleball.webp?v=1"),
      img(B + "YW5hbHlzaXMtbWVkaWEvMWszYjB6eS9Pbl9TaXRlX0NvbnN0cnVjdGlvbl9Xb3JrZXIuanBn", "https://stepprs.com/cdn/shop/files/On_Site_Construction_Worker.webp?v=1"),
      img(B + "YW5hbHlzaXMtbWVkaWEvOXhla2ozL1NhdmluZ19saXZlc19OdXJzZS5qcGc", "https://stepprs.com/cdn/shop/files/Saving_lives_Nurse.webp?v=1"),
    ],
    useCases: [
      "Adventure",
      "Athlete",
      "Long Shifts",
      "Lifestyle",
      "Social",
      "On Site",
      "Saving Lives",
    ].map((label) => ({ label, image: "" })),
  };

  test("mirrored urls: all seven labels resolve (the shipped bug resolved none)", () => {
    for (const u of mirroredForm.useCases) {
      expect(useCaseImage(mirroredForm, u), u.label).toBeDefined();
    }
  });

  test("each label gets its OWN photo, not a substring neighbour", () => {
    const pick = (label: string) =>
      useCaseImage(mirroredForm, { label, image: "" })?.sourceUrl ?? "";
    expect(pick("Saving Lives")).toContain("Saving_lives_Nurse");
    expect(pick("Lifestyle")).toContain("Healthy_lifestyles");
    expect(pick("Social")).toContain("Social_pickleball");
    expect(pick("On Site")).toContain("On_Site_Construction");
  });

  test("plural labels match singular file names", () => {
    const pick = (label: string) =>
      useCaseImage(mirroredForm, { label, image: "" })?.sourceUrl ?? "";
    expect(pick("Athletes")).toContain("Athlete_runner");
    expect(pick("Nurses")).toContain("Saving_lives_Nurse");
  });

  test("the plain preview renders a photo for every use-case slide", () => {
    const markup = renderToStaticMarkup(
      createElement(Preview, {
        form,
        modules,
        opts: { showImageFrames: false, showVideoFrame: true },
        full: false,
      }),
    );
    // The fixture draft's own labels (plural forms included).
    for (const label of [
      "Adventure",
      "Athletes",
      "Long Shifts",
      "Lifestyle",
      "Social",
      "On Site",
      "Nurses",
    ]) {
      expect(markup, label).toContain(label);
    }
    expect(markup).toContain("Adventure_Hiking");
    expect(markup).toContain("Athlete_runner");
    expect(markup).toContain("Social_pickleball");
    expect(markup).toContain("Saving_lives_Nurse");
  });

  test("an unresolvable case renders no slide in the plain preview, but keeps its editor frame", () => {
    const f: CloneForm = {
      ...blankForm(),
      images: [],
      useCases: [{ label: "Underwater Chess", image: "" }],
    };
    const plain = renderToStaticMarkup(
      createElement(Preview, {
        form: f,
        modules: [{ id: "use_cases", enabled: true }],
        opts,
        full: false,
      }),
    );
    expect(plain).not.toContain("Underwater Chess");
    const canvas = renderToStaticMarkup(
      createElement(Preview, {
        form: f,
        modules: [{ id: "use_cases", enabled: true }],
        opts,
        full: false,
        editorSelected: null,
      }),
    );
    expect(canvas).toContain("Underwater Chess");
  });
});

describe("(3) UGC chrome — pure CSS, centred on the frame's edge lines", () => {
  // User rule (2026-11-27): player chrome that CSS can build is
  // recreated in CSS for balance — chevron circles centred
  // geometrically ON the active frame's edge lines (left edge at
  // the +22px peek offset, right edge at −22px / 38% − 22px on
  // wide canvases), chevrons drawn from CSS borders, the play
  // toggle a CSS circle + clip-path triangle + thin outer ring,
  // the progress segment ~5px. No font glyphs, no SVG, no images.
  test("preview chevrons centre on the frame edges, drawn in CSS", () => {
    expect(previewSrc).toContain('left: "22px", transform: "translate(-50%, -50%)"');
    expect(previewSrc).toContain('"calc(38% - 22px)" : "22px"');
    expect(previewSrc).toContain('transform: "translate(50%, -50%)"');
    expect(previewSrc).toContain('borderTop: "3px solid #fff"');
    expect(previewSrc).not.toContain('left: "28px"');
  });

  test("export positions and shapes match the preview's", () => {
    expect(exportSrc).toContain(
      ".cspugc-arrow.prev{left:22px;transform:translate(-50%,-50%)}",
    );
    expect(exportSrc).toContain(
      ".cspugc-arrow.next{right:22px;transform:translate(50%,-50%)}",
    );
    expect(exportSrc).toContain(
      "@container(min-width:768px){.cspugc-arrow.next{right:calc(38% - 22px)}}",
    );
    expect(exportSrc).toContain(
      ".cspugc-chev{width:11px;height:11px;border-top:3px solid #fff;border-right:3px solid #fff}",
    );
    expect(exportSrc).not.toContain("&#8249;");
    expect(exportSrc).not.toContain("&#8250;");
  });

  test("play toggle and progress segment follow the CSS spec on both surfaces", () => {
    // Thin light outer ring on the toggle, clip-path triangle.
    expect(previewSrc).toContain("0 0 0 2px rgba(255,255,255,0.85)");
    expect(previewSrc).toContain('clipPath: "polygon(0 0, 100% 50%, 0 100%)"');
    expect(exportSrc).toContain("0 0 0 2px rgba(255,255,255,.85)");
    expect(exportSrc).toContain("clip-path:polygon(0 0,100% 50%,0 100%)");
    // Progress segment ~5px at the card's bottom edge.
    expect(previewSrc).toContain('className="absolute bottom-0 left-0 h-[5px]"');
    expect(exportSrc).toContain("height:5px;width:20%");
    expect(exportSrc).not.toContain("height:8px");
  });
});

describe("(6) gallery dots — the shared 10px standard, min-size exempt", () => {
  // Standing gallery standard: small fixed round dots ~10×10px,
  // active = accent, inactive = light grey, no arrows, no counter
  // chip — and exempt from the global button min-height rule
  // (theme.css gives every button a 2rem min-height; the defect
  // the user photographed was dots swollen in the editor canvas).
  test("preview dots pin their 10px box inline, beyond any global rule", () => {
    expect(previewSrc).toContain("data-gallery-dot={i}");
    expect(previewSrc).toContain("width: 10,");
    expect(previewSrc).toContain("height: 10,");
    expect(previewSrc).toContain("minWidth: 0,");
    expect(previewSrc).toContain("minHeight: 0,");
  });

  test("export dots carry the same 10px standard", () => {
    expect(exportSrc).toContain(
      ".cspg-dot{width:10px;height:10px;min-width:0;min-height:0;",
    );
  });

  test("the analysis records which chrome was CSS-recreated", () => {
    const draft = fixtureDraft();
    const notes = cssChromeNotes(draft);
    // The fixture carries UGC videos and a gallery: both notes.
    expect(notes.length).toBe(2);
    expect(notes[0]).toContain("CSS thuần");
    expect(notes[0]).toContain("UGC");
    expect(notes[1]).toContain("10×10px");
    // A draft with neither module records nothing.
    const bare = fixtureDraft();
    bare.ugcImages = [];
    bare.images = [];
    expect(cssChromeNotes(bare)).toEqual([]);
  });
});

describe("(4) the gate now sees empty slides", () => {
  test("the fixture draft resolves every use-case photo — no render criticals", () => {
    const draft = fixtureDraft();
    expect(draftUseCasesMissingImages(draft)).toEqual([]);
    const inv = buildSourceInventory(html, URL, facts?.descriptionText ?? "");
    const gate = compareDraftWithSource(draft, inv, []);
    expect(gate.items.filter((i) => i.code === "usecase_image_missing")).toEqual([]);
    expect(gate.items.filter((i) => i.code === "gallery_image_missing")).toEqual([]);
  });

  test("a photo misclassified as gallery still resolves — the pool is the fallback", () => {
    // The production HTML-path failure mode: the use-case photos
    // were in the draft but classified "gallery", and the
    // page-only matcher reported every slide missing. The matcher
    // now falls back to the whole media pool (page winners still
    // take precedence), on the server gate and the renderer alike.
    const draft = fixtureDraft();
    draft.images = draft.images.map((im) =>
      /Adventure_Hiking|Athlete_runner|Long_shifts|Healthy_lifestyles|Social_pickleball|On_Site|Saving_lives/.test(
        im.url,
      )
        ? { ...im, origin: "gallery" as const }
        : im,
    );
    expect(draftUseCasesMissingImages(draft)).toEqual([]);
    const form: CloneForm = {
      ...blankForm(),
      images: draft.images.map((im) => ({
        url: im.url,
        alt: im.alt,
        included: true,
        origin: im.origin,
        sourceUrl: "",
        mirrored: false,
        mirrorFailed: false,
      })),
      useCases: draft.useCases.map((label) => ({ label, image: "" })),
    };
    for (const u of form.useCases) {
      expect(useCaseImage(form, u), u.label).toBeDefined();
    }
    expect(
      useCaseImage(form, { label: "Saving Lives", image: "" })?.url ?? "",
    ).toContain("Saving_lives_Nurse");
  });

  test("a label with no matching photo is a critical", () => {
    const draft = fixtureDraft();
    draft.useCases = [...draft.useCases, "Underwater Basket Weaving"];
    expect(draftUseCasesMissingImages(draft)).toEqual([
      "Underwater Basket Weaving",
    ]);
    const inv = buildSourceInventory(html, URL, facts?.descriptionText ?? "");
    const gate = compareDraftWithSource(draft, inv, []);
    const hit = gate.items.find((i) => i.code === "usecase_image_missing");
    expect(hit?.level).toBe("critical");
    expect(hit?.module).toBe("use_cases");
  });

  test("a gallery entry without a URL is a critical", () => {
    const draft = fixtureDraft();
    draft.images = [
      ...draft.images,
      { url: "", alt: "", origin: "gallery" as const },
    ];
    const inv = buildSourceInventory(html, URL, facts?.descriptionText ?? "");
    const gate = compareDraftWithSource(draft, inv, []);
    expect(
      gate.items.some(
        (i) => i.level === "critical" && i.code === "gallery_image_missing",
      ),
    ).toBe(true);
  });
});

describe("(5) the description-bullet block is gone at the assembly level", () => {
  test("the fresh fixture draft keeps the data but renders no block anywhere", () => {
    // Data stays (product content)…
    expect(form.descriptionPoints?.length).toBe(5);
    // …but the block is not in the model…
    expect(detailsBlockPresent(form, "description")).toBe(false);
    const tree = buildEditorTree(form, modules);
    const flat: string[] = [];
    const walk = (ns: ReturnType<typeof buildEditorTree>) => {
      for (const n of ns) {
        flat.push(n.id);
        if (n.children) walk(n.children);
      }
    };
    walk(tree);
    expect(flat.some((id) => id.includes("description"))).toBe(false);
    // …and no surface renders it.
    const canvas = renderToStaticMarkup(
      createElement(Preview, {
        form,
        modules,
        opts,
        full: true,
        editorSelected: null,
      }),
    );
    for (const doc of [
      canvas,
      buildPreviewHtml(form, modules, opts),
      buildOfflineHtml(form, modules, opts),
    ]) {
      expect(doc).not.toContain("data-description-block");
      expect(doc).not.toContain("details:description");
      expect(doc).not.toContain(
        "Acupressure massage nodes stimulate circulation",
      );
    }
  });
});
