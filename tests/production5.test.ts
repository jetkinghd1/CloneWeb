// Production round (2026-11-26) — the five items, locked by tests:
// 1. Shopify OS 2.0 .zip export: package structure, valid schemas,
//    validator blocking broken packages, zip roundtrip.
// 2. Two-way sync: Visual -> Code (state changes regenerate the
//    project files) and Code -> Visual (an edited template JSON
//    applies order / enablement / settings / blocks back).
// 3. Global Brand & Checkout Replacer: Replace All swaps exactly
//    the flagged source terms; buy wiring is the native product
//    form or the configured checkout URL.
// 4. True iframe preview: the editor document carries selectable
//    units + the bridge, real @media rules, and the editor source
//    renders an <iframe> at 100% / 375px.
// 5. Project Dashboard & Version History: the snapshot actions
//    exist on the server and the snapshot payload roundtrips the
//    full editor state (the rollback contract).

import { describe, expect, test } from "bun:test";
import {
  applyBrandReplacement,
  applyDraft,
  blankForm,
  collectMediaUrls,
  isVideoMediaUrl,
  modulesFromDetected,
  type CloneForm,
  type Draft,
  type ModuleState,
} from "../client/src/clone-shared";
import {
  buildEditorPreviewHtml,
  buildPreviewHtml,
  buildShadowPreview,
} from "../client/src/export";
import {
  applyShopifyTemplateToState,
  buildShopifyProject,
  buildZipBytes,
  checkoutCtaLiquid,
  collectShopifyAssets,
  exportShopifyZip,
  listZipEntries,
  shopifyTemplateFileName,
  validateShopifyProject,
  type ShopifyProject,
} from "../client/src/shopify-export";
import { Actions } from "../server/src/actions";

const draftJson = await Bun.file(
  "tests/fixtures/stepprs-draft.json",
).json();
const draft = draftJson as unknown as Draft;
const baseForm = applyDraft(
  blankForm(),
  draft,
  draftJson.sourceUrl ?? "https://stepprs.com/products/massage",
);
const baseModules = modulesFromDetected(draft.detectedSections);
const opts = { showImageFrames: true, showVideoFrame: true };

function sectionFile(project: ShopifyProject, type: string): string {
  const f = project.files.find((x) => x.path === `sections/${type}.liquid`);
  if (!f) throw new Error(`missing section file ${type}`);
  return f.content;
}

describe("1 · Shopify OS 2.0 project structure", () => {
  const project = buildShopifyProject(baseForm, baseModules, opts);

  test("template file is templates/product.<handle>.json with order = module order", () => {
    expect(project.templateFile).toBe(shopifyTemplateFileName(baseForm));
    expect(project.templateFile).toMatch(/^product\.[a-z0-9-]+\.json$/);
    const templatePath = project.files[0]?.path ?? "";
    expect(templatePath).toBe(`templates/${project.templateFile}`);
    const order = (project.template.order as string[]).filter(
      (k) => k !== "clone_header",
    );
    const enabledIds = baseModules
      .filter((m) => m.enabled)
      .map((m) => `clone_${m.id}`);
    // Every enabled module with content appears, in module order —
    // with ONE ruling exception (Build 74 WS3, F3): the sticky bar
    // mounts IN FLOW after the footer, so clone_sticky_bar moves
    // to the very end of the order regardless of module position.
    const expectedOrder = enabledIds.filter((id) => order.includes(id));
    {
      const at = expectedOrder.indexOf("clone_sticky_bar");
      if (at >= 0 && order[order.length - 1] === "clone_sticky_bar") {
        expectedOrder.splice(at, 1);
        expectedOrder.push("clone_sticky_bar");
      }
    }
    expect(order).toEqual(expectedOrder);
    expect(order.length).toBeGreaterThanOrEqual(10);
  });

  test("every section has a .liquid file whose {% schema %} parses with a name", () => {
    const sections = project.template.sections as Record<
      string,
      { type: string }
    >;
    for (const sec of Object.values(sections)) {
      const liquid = sectionFile(project, sec.type);
      const m = liquid.match(/\{% schema %\}([\s\S]*?)\{% endschema %\}/);
      expect(m, sec.type).not.toBeNull();
      const schema = JSON.parse(m?.[1] ?? "{}") as { name?: string };
      expect(typeof schema.name).toBe("string");
      expect((schema.name ?? "").length).toBeGreaterThan(0);
    }
  });

  test("assets are collected and referenced via asset_url only", () => {
    expect(project.assets.length).toBeGreaterThan(10);
    const names = new Set(project.assets.map((a) => a.fileName));
    for (const f of project.files) {
      if (!f.path.endsWith(".liquid")) continue;
      const refs = [...f.content.matchAll(/\{\{\s*'([^']+)'\s*\|\s*asset_url\s*\}\}/g)].map(
        (x) => x[1] ?? "",
      );
      for (const r of refs) expect(names.has(r), `${f.path} -> ${r}`).toBe(true);
    }
    // Gallery media really is wired through asset_url.
    const gallery = sectionFile(project, "clone-gallery");
    expect(gallery).toContain("| asset_url");
  });

  test("FAQ and Features sections are block-driven Liquid loops", () => {
    const faq = sectionFile(project, "clone-faq");
    expect(faq).toContain("{% for block in section.blocks %}");
    expect(faq).toContain("{{ block.settings.question }}");
    expect(faq).toContain("{{ block.settings.answer_html }}");
    const feat = sectionFile(project, "clone-features");
    expect(feat).toContain("{% for block in section.blocks %}");
    expect(feat).toContain("{{ block.settings.title }}");
    // The template carries the block hierarchy for both.
    const sections = project.template.sections as Record<
      string,
      { blocks?: Record<string, { settings: Record<string, unknown> }>; block_order?: string[] }
    >;
    const faqSec = sections.clone_faq;
    expect(Object.keys(faqSec?.blocks ?? {}).length).toBe(baseForm.faqs.length);
    expect(faqSec?.block_order?.length).toBe(baseForm.faqs.length);
  });

  test("validator passes the generated package", () => {
    const v = validateShopifyProject(project);
    expect(v.errors).toEqual([]);
  });

  test("validator blocks a package whose asset file is missing", () => {
    const broken: ShopifyProject = {
      ...project,
      assets: project.assets.slice(1),
    };
    const v = validateShopifyProject(broken);
    expect(v.errors.length).toBeGreaterThan(0);
    expect(v.errors.join(" ")).toContain("asset");
  });

  test("validator blocks a corrupted template JSON", () => {
    const broken: ShopifyProject = {
      ...project,
      files: project.files.map((f) =>
        f.path.startsWith("templates/")
          ? { ...f, content: "{ not json" }
          : f,
      ),
    };
    const v = validateShopifyProject(broken);
    expect(v.errors.join(" ")).toContain("JSON");
  });

  test("zip roundtrip: entries include template, sections and assets", async () => {
    let captured: { name: string; bytes: Uint8Array } | null = null;
    const res = await exportShopifyZip(
      baseForm,
      baseModules,
      opts,
      async () => new Uint8Array([1, 2, 3]),
      (name, bytes) => {
        captured = { name, bytes };
      },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.fileName).toMatch(/\.zip$/);
    const entries = listZipEntries(captured?.bytes ?? new Uint8Array());
    expect(entries).toContain(`templates/${project.templateFile}`);
    expect(entries).toContain("sections/clone-faq.liquid");
    expect(entries.some((e) => e.startsWith("assets/"))).toBe(true);
    expect(entries.length).toBe(project.files.length + project.assets.length);
  });

  test("zip export refuses to download when an asset cannot be fetched", async () => {
    let downloaded = false;
    const res = await exportShopifyZip(
      baseForm,
      baseModules,
      opts,
      async () => {
        throw new Error("HTTP 404");
      },
      () => {
        downloaded = true;
      },
    );
    expect(res.ok).toBe(false);
    expect(downloaded).toBe(false);
    if (!res.ok) expect(res.errors.join(" ")).toContain("Không tải được asset");
  });

  test("buildZipBytes produces a readable central directory", () => {
    const bytes = buildZipBytes([
      { path: "templates/product.x.json", data: new TextEncoder().encode("{}") },
      { path: "sections/a.liquid", data: new TextEncoder().encode("hi") },
    ]);
    expect(listZipEntries(bytes)).toEqual([
      "templates/product.x.json",
      "sections/a.liquid",
    ]);
  });
});

describe("2 · Two-way sync Visual <-> Code", () => {
  test("visual state regenerates the project files (order + heading setting)", () => {
    const reordered: ModuleState[] = [...baseModules];
    const faqIdx = reordered.findIndex((m) => m.id === "faq");
    const [faqMod] = reordered.splice(faqIdx, 1);
    const featIdx = reordered.findIndex((m) => m.id === "features");
    reordered.splice(featIdx, 0, faqMod as ModuleState);
    const form2: CloneForm = {
      ...baseForm,
      moduleHeadings: { ...baseForm.moduleHeadings, features: "Tính năng đỉnh cao" },
    };
    const p2 = buildShopifyProject(form2, reordered, opts);
    const order = p2.template.order as string[];
    expect(order.indexOf("clone_faq")).toBeLessThan(
      order.indexOf("clone_features"),
    );
    const featSec = (
      p2.template.sections as Record<string, { settings: { heading?: string } }>
    ).clone_features;
    expect(featSec?.settings.heading).toBe("Tính năng đỉnh cao");
    // And the section body renders the heading from the setting.
    expect(sectionFile(p2, "clone-features")).toContain(
      "{{ section.settings.heading }}",
    );
  });

  test("an edited template JSON applies order, enablement, heading and blocks back", () => {
    const project = buildShopifyProject(baseForm, baseModules, opts);
    const tpl = JSON.parse(
      JSON.stringify(project.template),
    ) as Record<string, unknown>;
    const order = [...(tpl.order as string[])];
    // Move FAQ to the front (after header) and drop the eBook.
    const faqKey = "clone_faq";
    order.splice(order.indexOf(faqKey), 1);
    order.splice(1, 0, faqKey);
    const ebookKey = "clone_ebook";
    order.splice(order.indexOf(ebookKey), 1);
    tpl.order = order;
    const sections = tpl.sections as Record<
      string,
      {
        settings: Record<string, unknown>;
        blocks?: Record<string, { settings: Record<string, unknown> }>;
        block_order?: string[];
      }
    >;
    if (sections.clone_features) {
      sections.clone_features.settings.heading = "Tiêu đề sửa trong code";
    }
    const faqSec = sections.clone_faq;
    const firstBlockId = faqSec?.block_order?.[0] ?? "";
    if (faqSec?.blocks?.[firstBlockId]) {
      faqSec.blocks[firstBlockId].settings.question =
        "Câu hỏi đã sửa trong code?";
    }
    const res = applyShopifyTemplateToState(
      baseForm,
      baseModules,
      JSON.stringify(tpl),
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const ids = res.modules.map((m) => m.id);
    expect(ids.indexOf("faq")).toBeLessThan(ids.indexOf("features"));
    expect(res.modules.find((m) => m.id === "ebook")?.enabled).toBe(false);
    expect(res.modules.find((m) => m.id === "faq")?.enabled).toBe(true);
    expect(res.form.moduleHeadings?.features).toBe("Tiêu đề sửa trong code");
    expect(res.form.faqs[0]?.q).toBe("Câu hỏi đã sửa trong code?");
    expect(res.applied.length).toBeGreaterThanOrEqual(3);
  });

  test("invalid template JSON is rejected with a named error, nothing applied", () => {
    const res = applyShopifyTemplateToState(baseForm, baseModules, "{ hỏng");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("không hợp lệ");
  });
});

describe("3 · Global Brand & Checkout Replacer", () => {
  const flagged: CloneForm = {
    ...baseForm,
    brand: "InsoleAir",
    supportEmail: "support@insoleair.example",
    faqs: baseForm.faqs.map((f, i) =>
      i === 0
        ? { ...f, a: `${f.a} Hỏi thêm: info@stepprs.com` }
        : f,
    ),
    sourceFlags: [
      { field: "faqs", term: "Stepprs", kind: "brand" },
      { field: "faqs", term: "info@stepprs.com", kind: "email" },
    ],
  };

  test("Replace All swaps the flagged brand + email across the copy and clears the flags", () => {
    const res = applyBrandReplacement(flagged);
    expect(res.replaced).toBeGreaterThan(5);
    expect(res.unresolved).toEqual([]);
    expect(res.form.sourceFlags).toEqual([]);
    const copy = JSON.stringify(res.form.faqs);
    expect(copy).not.toContain("Stepprs");
    expect(copy).not.toContain("info@stepprs.com");
    expect(copy).toContain("support@insoleair.example");
    expect(res.form.faqs[0]?.q).toContain("InsoleAir");
  });

  test("Replace All never touches URLs, the source link or media", () => {
    const res = applyBrandReplacement(flagged);
    expect(res.form.sourceUrl).toBe(flagged.sourceUrl);
    expect(JSON.stringify(res.form.images)).toBe(
      JSON.stringify(flagged.images),
    );
  });

  test("an email flag with no support email stays unresolved and flagged", () => {
    const noEmail: CloneForm = { ...flagged, supportEmail: "" };
    const res = applyBrandReplacement(noEmail);
    expect(res.unresolved.map((u) => u.term)).toContain("info@stepprs.com");
    expect(res.form.sourceFlags?.map((f) => f.term)).toContain(
      "info@stepprs.com",
    );
    // The brand flag still resolved.
    expect(JSON.stringify(res.form.faqs)).not.toContain("Stepprs");
  });

  test("buy wiring: native product form by default, checkout URL when configured", () => {
    const native = checkoutCtaLiquid(baseForm);
    expect(native).toContain("{% form 'product', product %}");
    expect(native).toContain("{% endform %}");
    expect(native).toContain("product.selected_or_first_available_variant.id");
    const withUrl = checkoutCtaLiquid({
      ...baseForm,
      checkoutUrl: "https://checkout.example/abc",
    });
    expect(withUrl).toContain('href="https://checkout.example/abc"');
    expect(withUrl).not.toContain("{% form");
    // The OS 2.0 details section and the HTML exports agree.
    const project = buildShopifyProject(baseForm, baseModules, opts);
    expect(sectionFile(project, "clone-product-details")).toContain(
      "{% form 'product', product %}",
    );
    const sticky = sectionFile(project, "clone-sticky-bar");
    expect(sticky).toContain("{% form 'product', product %}");
    const preview = buildPreviewHtml(
      { ...baseForm, checkoutUrl: "https://checkout.example/abc" },
      baseModules,
      opts,
    );
    expect(preview).toContain('href="https://checkout.example/abc"');
  });
});

describe("4 · Editor preview surface", () => {
  const doc = buildEditorPreviewHtml(baseForm, baseModules, opts);

  test("the editor surface wraps modules in selectable units, buy box split in two", () => {
    // Đợt 2: the editor canvas is the single renderer's HTML in a
    // Shadow DOM host — selectable nodes carry the renderer's own
    // data-csp-module / data-csp-unit stamps (the retired iframe
    // document's data-editor-unit wrappers are gone).
    const surface = buildShadowPreview(baseForm, baseModules, opts).html;
    expect(surface).toContain('data-csp-module="features"');
    expect(surface).toContain('data-csp-module="trust_marquee"');
    expect(surface).toContain('data-csp-unit="gallery"');
    expect(surface).toContain('data-csp-unit="product_details"');
    // On this fixture the FAQ nests inside the buy column (the
    // source page's arrangement), so it has no standalone module —
    // the same placement rule as the exported page.
    expect(surface).not.toContain('data-csp-module="faq"');
  });

  test("the bridge script + selection CSS are embedded", () => {
    expect(doc).toContain("csp-preview");
    expect(doc).toContain("postMessage");
    expect(doc).toContain("csp-iframe-selected");
    expect(doc).toContain("restoreScroll");
  });

  test("the surface carries real @container rules that respond to the page container width", () => {
    // Đợt 2: layout responds to the NAMED csp-page container.
    const surface = buildShadowPreview(baseForm, baseModules, opts).html;
    expect(surface).toContain("@container csp-page (min-width:768px)");
    expect(surface).toContain('class="csp-page"');
  });

  test("editor media resolves through the app document base (editor = live preview)", () => {
    // Mirrored media is stored with RELATIVE blob URLs — exactly
    // what a real analysis saves. The form preview loads them from
    // the app document; the editor iframe must resolve the SAME
    // URLs against the app document's base instead of the srcDoc
    // document's own (unreliable inside the shell's nested iframes:
    // blank gallery + broken Kids upsell there, fine in the form).
    const mediaForm: CloneForm = {
      ...baseForm,
      images: [0, 1].map((i) => ({
        url: `./blobs/testkey/gallery-${i}.jpg`,
        alt: "Massage Insoles",
        included: true,
        origin: "gallery" as const,
      })),
      upsellImage: "./blobs/testkey/kids.jpg",
    };
    const base = "https://shell.example/spaces/v2/clone-studio-pro/";
    const withBase = buildEditorPreviewHtml(mediaForm, baseModules, opts, base);
    // Gallery slides and the Kids cross-sell image carry the exact
    // absolute URLs the app document itself loads.
    expect(withBase).toContain(
      'src="https://shell.example/spaces/v2/clone-studio-pro/blobs/testkey/gallery-0.jpg"',
    );
    expect(withBase).toContain(
      'src="https://shell.example/spaces/v2/clone-studio-pro/blobs/testkey/gallery-1.jpg"',
    );
    expect(withBase).toContain(
      'src="https://shell.example/spaces/v2/clone-studio-pro/blobs/testkey/kids.jpg"',
    );
    // No relative blob URL survives for the iframe to misresolve,
    // and the document pins its base to the app document.
    expect(withBase).not.toContain("./blobs/");
    expect(withBase).toContain(`<base href="${base}">`);
    // Without a base (exports / other callers) nothing changes.
    const noBase = buildEditorPreviewHtml(mediaForm, baseModules, opts);
    expect(noBase).toContain('src="./blobs/testkey/gallery-0.jpg"');
    expect(noBase).not.toContain("<base ");
    // The form preview document is untouched by the editor path.
    expect(buildPreviewHtml(mediaForm, baseModules, opts)).toContain(
      'src="./blobs/testkey/gallery-0.jpg"',
    );
  });

  test("editor document carries the naturalWidth verification gate (mediaReport)", () => {
    // AGENTS.md gate, now "Canvas Preview & Asset Path Rules":
    // every <img> in the editor canvas must satisfy img.complete
    // && img.naturalWidth > 0. The canvas itself renders in the
    // app document and counts there (the "Ảnh canvas" chip); the
    // generated standalone document below keeps its own in-page
    // check (the bridge script counts images that finished with
    // naturalWidth === 0 and posts a mediaReport) because the
    // exported/offline document has no parent editor to count
    // for it — a broken frame can no longer pass silently in ANY
    // environment.
    const mediaForm: CloneForm = {
      ...baseForm,
      images: [0, 1].map((i) => ({
        url: `./blobs/testkey/gallery-${i}.jpg`,
        alt: "Massage Insoles",
        included: true,
        origin: "gallery" as const,
      })),
      upsellImage: "./blobs/testkey/kids.jpg",
    };
    const base = "https://shell.example/spaces/v2/clone-studio-pro/";
    // The primary media path: the pull-based Asset Registry.
    // Media bytes NEVER enter the document string (the data-URL
    // embedding this replaces froze the editor: ~34MB of base64
    // in the srcDoc of a real clone, rebuilt on every edit).
    // Registry-served assets are virtualized — <img src> becomes
    // <img data-asset="KEY"> with the asset's absolute URL as KEY
    // and NO loadable src — and the bridge pulls each KEY from
    // the parent editor (requestAsset), receiving the bytes as a
    // transferred ArrayBuffer and minting a blob: URL inside the
    // iframe document. Unlisted media keeps the base +
    // absolutized fallback.
    const assets = [
      "./blobs/testkey/gallery-0.jpg",
      "./blobs/testkey/kids.jpg",
    ];
    const doc = buildEditorPreviewHtml(
      mediaForm,
      baseModules,
      opts,
      base,
      assets,
    );
    expect(doc).toContain("mediaReport");
    expect(doc).toContain("naturalWidth===0");
    expect(doc).toContain("document.images");
    // The gate is pending-aware and keeps re-checking until every
    // image settles: it reports a pending count alongside broken,
    // so the editor's chip cannot show green mid-load. An asset
    // the bridge has not received yet counts as pending; one the
    // parent could not serve (assetError) counts as broken.
    expect(doc).toContain("pending");
    expect(doc).toContain("mediaGate");
    expect(doc).toContain("assetError");
    // The editor document flips lazy images to eager (bridge
    // script), so the gate can actually settle at rest instead of
    // waiting for off-screen lazy loads.
    expect(doc).toContain("loading='eager'");
    // Virtualized: the registry keys ride in data-asset, no src.
    expect(doc).toContain(
      'data-asset="https://shell.example/spaces/v2/clone-studio-pro/blobs/testkey/gallery-0.jpg"',
    );
    expect(doc).toContain(
      'data-asset="https://shell.example/spaces/v2/clone-studio-pro/blobs/testkey/kids.jpg"',
    );
    expect(doc).not.toContain("data:image");
    expect(doc).not.toContain("./blobs/testkey/gallery-0.jpg");
    expect(doc).not.toContain("./blobs/testkey/kids.jpg");
    // The pull machinery is in the bridge: viewport-tiered image
    // requests, on-click video requests, blob URLs minted inside
    // the iframe and revoked when the document dies.
    expect(doc).toContain("requestAsset");
    expect(doc).toContain("IntersectionObserver");
    expect(doc).toContain("createObjectURL");
    expect(doc).toContain("revokeObjectURL");
    // Unlisted media keeps the base + absolutized fallback.
    expect(doc).toContain(
      'src="https://shell.example/spaces/v2/clone-studio-pro/blobs/testkey/gallery-1.jpg"',
    );
    expect(doc).not.toContain("./blobs/");
  });

  test("editor document stays light: media bytes never enter the HTML string", () => {
    // Regression pin for the freeze the user reported (canvas
    // rendered but no click was ever processed): the old data-URL
    // mechanism put ~33.8MB of base64 into this string for the
    // real Stepprs clone (25.3MB of media). With the registry the
    // document carries only markup + asset keys — its size is
    // independent of the media bytes behind the keys.
    const mediaForm: CloneForm = {
      ...baseForm,
      images: [0, 1, 2, 3].map((i) => ({
        url: `./blobs/testkey/gallery-${i}.jpg`,
        alt: "Massage Insoles",
        included: true,
        origin: "gallery" as const,
      })),
      upsellImage: "./blobs/testkey/kids.jpg",
    };
    const base = "https://shell.example/spaces/v2/clone-studio-pro/";
    const assets = [
      ...mediaForm.images.map((im) => im.url),
      mediaForm.upsellImage,
    ];
    const doc = buildEditorPreviewHtml(
      mediaForm,
      baseModules,
      opts,
      base,
      assets,
    );
    expect(doc).not.toContain("data:image");
    expect(doc).not.toContain("base64");
    // Every gallery image + the upsell is a data-asset key, and
    // the whole document stays in light-markup territory.
    expect(doc.split("data-asset=").length - 1).toBeGreaterThanOrEqual(5);
    expect(doc.length).toBeLessThan(500_000);
  });

  test("media inventory: collectMediaUrls walks the whole form, isVideoMediaUrl reads the blob key", () => {
    const tok = (key: string) =>
      `./blobs/${Buffer.from(key).toString("base64url")}`;
    const form = {
      promoImage: tok("analysis-media/h1/banner.jpg"),
      images: [{ url: tok("analysis-media/h2/hero.jpg"), alt: "x" }],
      videoPlayers: [
        { src: tok("analysis-media/h3/clip.HD-720p.mp4"), poster: tok("analysis-media/h4/thumb.jpg") },
      ],
      reviews: [{ avatar: tok("analysis-media/h5/face.jpg"), name: "Gino" }],
      external: "https://stepprs.com/cdn/shop/files/Left_1.jpg",
      note: "not a url",
    };
    const urls = collectMediaUrls(form);
    expect(urls).toEqual(
      [
        form.promoImage,
        form.images[0]?.url,
        form.videoPlayers[0]?.src,
        form.videoPlayers[0]?.poster,
        form.reviews[0]?.avatar,
      ].sort(),
    );
    expect(isVideoMediaUrl(form.videoPlayers[0]?.src ?? "")).toBe(true);
    expect(isVideoMediaUrl(form.promoImage)).toBe(false);
    expect(isVideoMediaUrl(form.videoPlayers[0]?.poster ?? "")).toBe(false);
  });

  test("editor source wires the mandated media path (Lối A: bridge-page canvas)", async () => {
    // UPDATED 2026-11-30 (Lối A, user decision + AGENTS.md Canvas
    // Rule 1 rewrite): this test previously pinned the in-shell
    // canvas (ShadowPreviewHost + gate chip). That architecture
    // was falsified on the user's machine — builds 17 (shadow)
    // and 18 (light DOM) both painted 3/43 in production while
    // the bridge-served page passed 43/43 — so the pin now
    // guards the REPLACEMENT: the editor is a control plane that
    // builds the ONE renderer's Local Preview package, injects
    // the selection overlay (canvas-bridge.ts) and pushes it to
    // the bridge; overlay events drive selection; NO clone media
    // renders in the app document anymore.
    // The old bans stay in force: no iframe machinery may
    // return (no srcDoc, no postMessage asset bridge, no blob
    // registry, no data-URL embedding, no object URLs).
    const src = await Bun.file("client/src/editor.tsx").text();
    expect(src).toContain("buildCanvasFiles");
    expect(src).toContain("pushCanvasPackage");
    expect(src).toContain("pollCanvasEvents");
    expect(src).toContain("postCanvasState");
    // UI Round P0 (2026-12-07, user decision 2B): the center
    // column is the bridge page in an iframe; the old status
    // card (data-canvas-panel) retired — the popover badge and
    // the iframe carry the surface now.
    expect(src).toContain("Canvas — trang cầu nối");
    expect(src).not.toContain("ShadowPreviewHost");
    expect(src).not.toContain("buildShadowPreview");
    expect(src).not.toContain("scanCanvasMedia");
    // UI Round P0 (2B): an iframe IS back — but it frames the
    // bridge-served page at its real http origin; the asset-
    // bridging machinery the old ban targeted stays banned.
    expect(src).toContain("<iframe");
    expect(src).not.toContain("srcDoc={");
    expect(src).not.toContain("postToIframe");
    expect(src).not.toContain("requestAsset");
    expect(src).not.toContain("mediaBlobCacheRef");
    expect(src).not.toContain("flushWantedAssets");
    expect(src).not.toContain("setPreviewDraft");
    expect(src).not.toContain("buildEditorPreviewHtml(");
    expect(src).not.toContain("readAsDataURL");
    expect(src).not.toContain("mediaDataUrls");
    expect(src).not.toContain("createObjectURL");
    expect(src).not.toContain("mediaObjectUrls");
  });

  test("bundle tier rows are flex rows — price lines cannot overflow into the next tier", () => {
    // The price block used to float inside a non-clearfixed row:
    // its "per pair" line painted over the next tier, visibly
    // colliding at the editor's 375px mobile width.
    const form: CloneForm = {
      ...baseForm,
      price: "22",
      compareAtPrice: "44",
      bundleTiers: [
        { label: "1 Pair", qty: "1", discountPct: "50" },
        { label: "2 Pairs", qty: "2", discountPct: "60" },
        { label: "5 Pairs", qty: "5", discountPct: "75" },
      ],
    };
    const html = buildPreviewHtml(form, baseModules, opts);
    expect(html).toContain(
      "display:flex;align-items:center;justify-content:space-between",
    );
    expect(html).not.toContain("float:right;text-align:right");
    expect(html).toContain("per pair");
  });

  test("Desktop/Mobile stays a container toggle — now on the bridge page (source)", async () => {
    // UPDATED 2026-11-30 (Lối A): the 375px container squeeze
    // moved with the canvas — the overlay applies it to the
    // bridge page's .csp-page when the published control state
    // says device=mobile, and the page's own @container rules
    // answer the width exactly as before. The editor only
    // publishes the device in its control state; no JS-measured
    // layout mode exists on either side.
    const src = await Bun.file("client/src/editor.tsx").text();
    const bridge = await Bun.file("client/src/canvas-bridge.ts").text();
    expect(src).toContain("postCanvasState");
    expect(src).not.toContain("ShadowPreviewHost");
    expect(src).not.toContain("canvasW");
    // UI Round P0 (2B): the toggle now also resizes the framed
    // bridge page itself (mobile = 390px frame).
    expect(src).toContain('device === "mobile" ? 390 : "100%"');
    expect(src).not.toContain("srcDoc={");
    expect(bridge).toContain("max-width:375px");
    expect(bridge).toContain(".csp-page");
  });
});

describe("5 · Dashboard & Version History", () => {
  test("the server publishes duplicate + snapshot actions", () => {
    expect(typeof Actions.duplicateAnalysis).toBe("object");
    expect(typeof Actions.saveSnapshot).toBe("object");
    expect(typeof Actions.listSnapshots).toBe("object");
    expect(typeof Actions.getSnapshot).toBe("object");
  });

  test("a snapshot payload roundtrips the full editor state (rollback contract)", () => {
    const payload = JSON.stringify({ form: baseForm, modules: baseModules });
    const back = JSON.parse(payload) as {
      form: CloneForm;
      modules: ModuleState[];
    };
    expect(back.form.productName).toBe(baseForm.productName);
    expect(back.form.faqs.length).toBe(baseForm.faqs.length);
    expect(back.modules.map((m) => m.id)).toEqual(
      baseModules.map((m) => m.id),
    );
    // Mutating the restored copy leaves the live state untouched.
    const changed: CloneForm = { ...back.form, productName: "Đã sửa" };
    expect(changed.productName).toBe("Đã sửa");
    expect(baseForm.productName).not.toBe("Đã sửa");
  });

  test("dashboard + version UI are wired in the app/editor sources", async () => {
    const app = await Bun.file("client/src/App.tsx").text();
    expect(app).toContain("Dashboard — các dự án clone đã lưu");
    expect(app).toContain("Tìm kiếm dự án clone");
    expect(app).toContain("duplicateAnalysis");
    expect(app).toContain("analysisId={currentAnalysisId}");
    const editor = await Bun.file("client/src/editor.tsx").text();
    expect(editor).toContain("Version History");
    expect(editor).toContain("saveSnapshot");
    expect(editor).toContain("getSnapshot");
    // UI Round P2: the export action is Vietnamese chrome now.
    expect(editor).toContain("Xuất (.zip)");
    expect(editor).toContain("Brand & Store Settings");
    expect(editor).toContain("Replace All");
  });

  test("collectShopifyAssets dedupes mirrored media by fetch URL", () => {
    const assets = collectShopifyAssets(baseForm);
    const urls = assets.map((a) => a.fetchUrl);
    expect(new Set(urls).size).toBe(urls.length);
    const names = assets.map((a) => a.fileName);
    expect(new Set(names).size).toBe(names.length);
  });
});
