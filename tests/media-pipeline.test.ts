// Media pipeline round (2026-11-29): generic-block de-duplication,
// splide mapping, render loading policy, and mirror-time image
// optimization policy. The dedup/splide cases are shaped from the
// REAL draft-83 evidence (Stepprs: the source renders the intro
// video, the use-case splide and the UGC splide twice — natively
// and as independent generic captures).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  applyDraft,
  blankForm,
  resolveMediaUrl,
  type CloneForm,
} from "../client/src/clone-shared";
import {
  buildShopifyProject,
  collectShopifyAssets,
  mediaBudgetExclusions,
} from "../client/src/shopify-export";
import {
  absorbGenericBlocks,
  applyMediaLoadingPolicy,
  buildPreviewHtml,
  genericBlocksHtml,
  mediaIdentitiesOf,
  transformGenericCarousel,
} from "../client/src/export";
import {
  IMAGE_CEILING,
  detectStickyGallery,
  imagePassThrough,
  imageQualityFor,
  parseShopifyJson,
  planMediaMirror,
  variantWidthsForCeiling,
  type FormDraft,
} from "../server/src/actions";

const ROOT = join(import.meta.dir, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

function formWith(over: Partial<CloneForm>): CloneForm {
  return { ...blankForm(), ...over } as CloneForm;
}

const GALLERY_IMG =
  "https://cdn.shopify.com/s/files/1/0804/7935/5213/files/Adventure_Hiking.webp?width=3840";

describe("media identities", () => {
  test("a CDN original and its mirrored blob token share an identity", () => {
    const token =
      "./blobs/" +
      Buffer.from("analysis-media/yfg400/Adventure_Hiking.jpg", "utf8").toString("base64url");
    const a = mediaIdentitiesOf(GALLERY_IMG);
    const b = mediaIdentitiesOf(token);
    expect(a.some((id) => b.includes(id))).toBe(true);
  });

  test("a video's mp4 and .m3u8 forms share the hash-prefix identity", () => {
    const mp4 = mediaIdentitiesOf(
      "https://cdn.example.com/v/fa08e56c368a4a1f834c8ddb89314112-HD-720p.mp4",
    );
    const hls = mediaIdentitiesOf(
      "https://cdn.example.com/v/fa08e56c368a4a1f834c8ddb89314112/fa08e56c368a4a1f834c8ddb89314112.m3u8",
    );
    expect(mp4.some((id) => hls.includes(id))).toBe(true);
  });
});

describe("generic-block absorption", () => {
  const native = formWith({
    images: [
      { url: GALLERY_IMG, alt: "", included: true, origin: "page" } as never,
    ],
    useCases: [{ label: "Adventure", image: "" } as never],
  });

  test("a block whose media ALL render natively is absorbed, data kept", () => {
    const form = formWith({
      ...native,
      genericBlocks: [
        {
          id: "generic-dup",
          placement: "after:final_cta",
          label: "",
          provenance: "",
          html: `<div><img src="${GALLERY_IMG}"><p>Adventure</p></div>`,
        },
      ],
    });
    const { kept, absorbed } = absorbGenericBlocks(form);
    expect(kept.length).toBe(0);
    expect(absorbed).toEqual([{ id: "generic-dup", mediaCount: 1 }]);
    // The draft data itself is untouched — only rendering skips it.
    expect(form.genericBlocks?.length).toBe(1);
    const html = genericBlocksHtml(form);
    expect(html).toContain("absorbed");
    expect(html).toContain("generic-dup");
    expect(html).not.toContain("Adventure_Hiking");
  });

  test("a block with ANY unique media is kept", () => {
    const form = formWith({
      ...native,
      genericBlocks: [
        {
          id: "generic-unique",
          placement: "",
          label: "",
          provenance: "",
          html: `<div><img src="${GALLERY_IMG}"><img src="https://cdn.example.com/other/unique-diagram-98765.png"></div>`,
        },
      ],
    });
    const { kept, absorbed } = absorbGenericBlocks(form);
    expect(absorbed.length).toBe(0);
    expect(kept.map((g) => g.id)).toEqual(["generic-unique"]);
  });

  test("a media-less block is never absorbed (fail-closed)", () => {
    const form = formWith({
      ...native,
      genericBlocks: [
        {
          id: "generic-text",
          placement: "",
          label: "",
          provenance: "",
          html: `<div><p>Adventure Adventure Adventure</p></div>`,
        },
      ],
    });
    expect(absorbGenericBlocks(form).kept.length).toBe(1);
  });

  test("media match with an UNCOVERED text signature is kept", () => {
    const form = formWith({
      ...native,
      genericBlocks: [
        {
          id: "generic-text-mismatch",
          placement: "",
          label: "",
          provenance: "",
          html: `<div><img src="${GALLERY_IMG}"><p>zanzibar quixotic watermelon jamboree telescopes ultraviolet kangaroo</p></div>`,
        },
      ],
    });
    expect(absorbGenericBlocks(form).kept.length).toBe(1);
  });
});

describe("splide mapping for kept blocks", () => {
  const splide = `<div><h2>Rail</h2><splide-component data-type="loop"><ul class="splide__list"><li class="splide__slide"><img src="https://cdn.example.com/x/photo-alpha-111.jpg"></li><li class="splide__slide"><internal-video><video poster="https://cdn.example.com/x/poster-beta-222.jpg" preload="metadata"><source src="https://cdn.example.com/x/clip-beta-222.mp4"></video><button class="internal-video__play"></button></internal-video></li></ul></splide-component></div>`;

  test("slides become the shared slider (arrows + dots + loop); video gets poster, preload=none and a CSS play badge", () => {
    const t = transformGenericCarousel(splide, "#E4571D");
    expect(t.transformed).toBe(true);
    expect(t.html).toContain('class="cspc"');
    expect((t.html.match(/class="cspc-slide"/g) ?? []).length).toBe(2);
    expect(t.html).toContain("cspc-nav prev");
    expect(t.html).toContain("cspc-nav next");
    expect(t.html).toContain("cspc-dots");
    expect(t.html).toContain("n>m?0");
    expect(t.html).not.toContain("setInterval");
    expect(t.html).not.toContain("<li");
    expect(t.html).not.toContain("splide-component");
    expect(t.html).not.toContain("internal-video__play");
    expect(t.html).toContain("csp-play");
    expect(t.html).toContain('preload="none"');
    expect(t.html).toContain("<h2>Rail</h2>");
  });

  test("non-splide html and splide without slides pass through untouched", () => {
    expect(transformGenericCarousel("<p>hi</p>", "#000").transformed).toBe(false);
    expect(
      transformGenericCarousel("<splide-component></splide-component>", "#000")
        .transformed,
    ).toBe(false);
  });
});

describe("buy-box button label + reviews link (user ruling 2026-11-29 21:37)", () => {
  // The 9C "Select SHOE SIZE" label gate was REMOVED by the
  // user's ruling: the buy button's label is a constant
  // "Add to Cart" on every surface — picking a size is the
  // shopper's behaviour on the picker, not a button state.
  test("with sizes, the buy button is a constant Add to Cart (no gate, no label-add machinery)", () => {
    const html = buildPreviewHtml(
      formWith({ sizes: ["Men 7", "Men 8"], ratingText: "4.8 (1,234 reviews)", testimonials: [{ name: "A", role: "", text: "Great", stars: 5, avatar: "" } as never] } as never),
      [{ id: "gallery", enabled: true } as never, { id: "testimonials", enabled: true } as never],
      {} as never,
    );
    expect(html).toContain("data-atc-button");
    expect(html).not.toContain("Select SHOE SIZE");
    expect(html).not.toContain("data-label-add");
    expect(html).toContain("data-size-option");
    // no size starts pre-selected
    expect(html).not.toContain("background:#fff1e8\"");
    // the button fills the buy column (Part 9 width fix)
    expect(html).toContain("display:block;text-align:center");
    // See all reviews link + exactly one reviews anchor target
    expect(html).toContain('href="#csp-reviews"');
    expect(html.split('id="csp-reviews"').length - 1).toBe(1);
  });

  test("deleting the size block changes nothing about the button", () => {
    const html = buildPreviewHtml(
      formWith({ sizes: ["Men 7"], deletedBlocks: ["details:sizes"] } as never),
      [{ id: "gallery", enabled: true } as never],
      {} as never,
    );
    expect(html).toContain("data-atc-button");
    expect(html).not.toContain("SHOE SIZE");
  });

  test("without sizes, the buy button is the same constant Add to Cart", () => {
    const html = buildPreviewHtml(
      formWith({ sizes: [] } as never),
      [{ id: "gallery", enabled: true } as never],
      {} as never,
    );
    expect(html).toContain("data-atc-button");
    expect(html).not.toContain("Select SHOE SIZE");
  });
});

describe("media policy v2 — mirror rules", () => {
  test("variant widths follow the role table; small roles get none", () => {
    expect(variantWidthsForCeiling(2048)).toEqual([800, 1400, 2048]);
    expect(variantWidthsForCeiling(1920)).toEqual([800, 1400, 1920]);
    expect(variantWidthsForCeiling(1500)).toEqual([768, 1500]);
    expect(variantWidthsForCeiling(1200)).toEqual([640, 1200]);
    expect(variantWidthsForCeiling(600)).toEqual([]);
  });

  test("quality: PNG graphics 86, JPEG photos floored at 78, avatar 76", () => {
    expect(imageQualityFor(1200, "png")).toBe(86);
    expect(imageQualityFor(600, "jpg")).toBe(78);
    expect(imageQualityFor(600, "webp")).toBe(76);
    expect(imageQualityFor(2048, "jpg")).toBe(82);
    expect(imageQualityFor(1920, "png")).toBe(86);
  });

  test("transcode wiring: contract, allowlist, plan pairing, provenance", () => {
    const priv = readFileSync("server/src/privileged.ts", "utf8");
    expect(priv).toContain("transcodeVideo");
    expect(priv).toContain("ffmpeg-static");
    expect(priv).toContain("ffmpeg_unavailable");
    const gen = readFileSync("server/.generated/privileged.contract.ts", "utf8");
    expect(gen).toContain("transcodeVideo");
    const actions = readFileSync("server/src/actions.ts", "utf8");
    expect(actions).toContain("privileged.transcodeVideo");
    // Stage-3 fix (bản 86): the mirror transcodes the STORED
    // object by token — no video bytes cross the bridge as a
    // base64 argument (large request bodies throw
    // contract_error in production) — and the provenance
    // baseline is recorded before the attempt so a failure
    // still carries true byte counts.
    expect(priv).toContain("transcodeStoredVideo");
    expect(gen).toContain("transcodeStoredVideo");
    expect(actions).toContain("privileged.transcodeStoredVideo");
    expect(actions).toContain("privileged.readBlobChunk");
    expect(actions).toContain("readback_incomplete");
    expect(actions).toContain('videoKind: "ambient"');
    expect(actions).toContain("transcoded: vid?.transcoded");
    const plan = planMediaMirror({
      ...blankForm(),
      useCases: [],
      videoPlayers: [
        { src: "https://cdn.example.com/intro-clip.mp4", poster: "https://cdn.example.com/intro-poster.jpg" },
      ],
      ugcImages: [
        { url: "https://cdn.example.com/ugc-thumb.jpg", video: "https://cdn.example.com/ugc-clip.mp4" },
      ],
    } as never);
    const intro = plan.find((t) => t.url.includes("intro-clip"));
    expect(intro?.videoKind).toBe("ambient");
    expect(intro?.posterUrl).toContain("intro-poster.jpg");
    const ugc = plan.find((t) => t.url.includes("ugc-clip"));
    expect(ugc?.videoKind).toBe("ugc");
    expect(ugc?.posterUrl).toContain("ugc-thumb.jpg");
  });

  test("transcode kind: a file that is also a UGC video keeps the ugc class", () => {
    // Regression (bản 96): the analyzer collects UGC <video>
    // elements BOTH as ugcImages entries and as generic
    // videoPlayers. The planner's videoPlayers loop stamps
    // "ambient" and runs first; the merge kept the first
    // kind, so all 4 UGC clips were transcoded with -an
    // and lost their audio. A ugc registration must win
    // the merge — ambient rendering mutes its element
    // regardless of the stored track, so this is safe for
    // the ambient role too.
    const plan = planMediaMirror({
      ...blankForm(),
      useCases: [],
      videoPlayers: [
        {
          src: "https://cdn.example.com/shared-clip.mp4",
          poster: "https://cdn.example.com/shared-poster.jpg",
        },
      ],
      ugcImages: [
        {
          url: "https://cdn.example.com/shared-poster.jpg",
          video: "https://cdn.example.com/shared-clip.mp4",
        },
      ],
    } as never);
    const shared = plan.find((t) => t.url.includes("shared-clip"));
    expect(shared?.videoKind).toBe("ugc");
  });
});

describe("media policy v2 — render facts + export budget", () => {
  const tok = (key: string) =>
    "./blobs/" + Buffer.from(key, "utf8").toString("base64url");
  const HERO = tok("analysis-media/h1/hero-photo.webp");
  const HERO800 = tok("analysis-media/h1/hero-photo-800w.webp");
  const HERO1400 = tok("analysis-media/h1/hero-photo-1400w.webp");
  const SIDE = tok("analysis-media/h1/side-photo.webp");
  const provForm = () =>
    formWith({
      images: [
        { url: HERO, sourceUrl: "https://cdn.example.com/x/hero-photo.jpg", alt: "", included: true, origin: "gallery" } as never,
        { url: SIDE, sourceUrl: "https://cdn.example.com/x/side-photo.jpg", alt: "", included: true, origin: "gallery" } as never,
      ],
      mediaProvenance: [
        {
          sourceUrl: "https://cdn.example.com/x/hero-photo.jpg",
          mirroredUrl: HERO,
          ok: true,
          width: 2048,
          height: 2048,
          dominantColor: "#a84b2a",
          variants: [
            { width: 800, url: HERO800, bytes: 50000 },
            { width: 1400, url: HERO1400, bytes: 120000 },
          ],
        } as never,
      ],
    } as never);

  test("gallery slide carries srcset + sizes and NO dimension attributes; the page preloads exactly the LCP image", () => {
    const html = buildPreviewHtml(provForm(), [{ id: "gallery", enabled: true } as never], {} as never);
    expect(html).toContain(`srcset="${HERO800} 800w, ${HERO1400} 1400w, ${HERO} 2048w"`);
    expect(html).toContain('sizes="(max-width: 749px) 100vw, 50vw"');
    // Layout round (2026-11-29): dimension attributes on an
    // aspect-ratio-sized img defeat the CSS ratio (the height
    // hint becomes the used height) and slice the media — the
    // slide img must carry none. The CSS aspect-ratio reserves
    // the space instead.
    expect(html).not.toContain('width="2048" height="2048"');
    expect(html).toContain('rel="preload" as="image" imagesrcset=');
    expect(html).toContain("background:#a84b2a");
    expect(html).toContain('decoding="async"');
  });

  test("media policy: dimension attributes land only on CSS-unsized imgs (layout round, 2026-11-29)", () => {
    // Regression for the sliced-media defect on bản 87: the
    // enrichment pass stamped width/height on EVERY img; on
    // aspect-ratio-sized frames (eBook cover, upsell, use-case
    // cards) the height hint broke the box to width × natural
    // height and object-fit:cover showed a centre slice.
    const form = provForm();
    const policy = applyMediaLoadingPolicy(
      `<img src="${HERO}" style="width:100%;aspect-ratio:5/8;object-fit:cover">` +
        `<img src="${HERO}" style="width:96px;aspect-ratio:2/3;object-fit:cover">` +
        `<img src="${HERO}">`,
      form,
    );
    const tags = policy.match(/<img\b[^>]*>/g) ?? [];
    expect(tags.length).toBe(3);
    expect(tags[0]).not.toContain('width="2048"');
    expect(tags[1]).not.toContain('width="2048"');
    expect(tags[2]).toContain('width="2048" height="2048"');
  });

  test("export: srcset variant files ship as assets and their refs resolve to asset_url", () => {
    const project = buildShopifyProject(
      provForm(),
      [{ id: "gallery", enabled: true } as never],
      {} as never,
    );
    const fetchUrls = project.assets.map((a) => a.fetchUrl);
    expect(fetchUrls).toContain(HERO800);
    expect(fetchUrls).toContain(HERO1400);
    const allContent = project.files.map((f) => f.content).join("\n");
    expect(allContent).not.toContain(HERO800);
    expect(allContent).not.toContain(HERO1400);
    expect(allContent).toContain("hero-photo-800w.webp");
    expect(allContent).toContain("hero-photo-1400w.webp");
  });

  test("export budget: a >8MB video is excluded and its refs point back outside; notes name it", () => {
    const VID = tok("analysis-media/v1/big-movie.mp4");
    const form = formWith({
      videos: [{ kind: "file", url: VID, included: true } as never],
      mediaProvenance: [
        { sourceUrl: "https://cdn.example.com/big-movie.mp4", mirroredUrl: VID, ok: true, finalBytes: 12_500_000 } as never,
      ],
    } as never);
    const assets = collectShopifyAssets(form);
    const { excluded, notes } = mediaBudgetExclusions(form, assets);
    expect(excluded.get(VID)).toBe("https://cdn.example.com/big-movie.mp4");
    expect(notes.length).toBe(1);
    expect(notes[0]).toContain("Shopify Files");
    const project = buildShopifyProject(form, [{ id: "gallery", enabled: true } as never], {} as never);
    expect(project.assets.some((a) => a.fetchUrl === VID)).toBe(false);
    expect(project.mediaBudgetNotes.length).toBe(1);
  });
});

describe("swatch → gallery sync (build 10)", () => {
  const productJson = JSON.stringify({
    title: "Insoles",
    vendor: "X",
    price: 2200,
    compare_at_price: 4400,
    options: [
      { name: "Color", values: ["Orange", "Black"] },
      { name: "Shoe Size", values: ["M 7"] },
    ],
    images: [
      "https://cdn.example.com/o1.jpg",
      "https://cdn.example.com/o2.jpg",
      "https://cdn.example.com/b1.jpg",
      "https://cdn.example.com/b2.jpg",
      "https://cdn.example.com/b3.jpg",
    ],
    variants: [
      { id: 11, option1: "Orange", option2: "M 7", featured_image: { src: "https://cdn.example.com/o1.jpg" } },
      { id: 12, option1: "Black", option2: "M 7", featured_image: { src: "https://cdn.example.com/b1.jpg" } },
    ],
  });

  test("contiguous runs partition at each color's featured image", () => {
    const facts = parseShopifyJson(productJson);
    expect(facts?.colorMedia.Orange).toEqual([
      "https://cdn.example.com/o1.jpg",
      "https://cdn.example.com/o2.jpg",
    ]);
    expect(facts?.colorMedia.Black).toEqual([
      "https://cdn.example.com/b1.jpg",
      "https://cdn.example.com/b2.jpg",
      "https://cdn.example.com/b3.jpg",
    ]);
  });

  test("no featured images and no variant_ids → no mapping (shared gallery)", () => {
    const bare = JSON.stringify({
      title: "T",
      price: 100,
      options: [{ name: "Color", values: ["A", "B"] }],
      images: ["https://cdn.example.com/1.jpg"],
      variants: [
        { id: 1, option1: "A" },
        { id: 2, option1: "B" },
      ],
    });
    expect(parseShopifyJson(bare)?.colorMedia).toEqual({});
  });

  test("render: slides carry their set, non-default slides start hidden, swatches broadcast", () => {
    const form = formWith({
      colors: [
        { name: "Orange", hex: "#E4571D" } as never,
        { name: "Black", hex: "#111111" } as never,
      ],
      images: ["o1", "o2", "b1", "b2", "b3"].map((n) => ({
        url: `https://cdn.example.com/${n}.jpg`,
        sourceUrl: `https://cdn.example.com/${n}.jpg`,
        alt: "",
        included: true,
        origin: "gallery",
      })) as never,
      colorGallery: [
        { color: "Orange", images: ["https://cdn.example.com/o1.jpg", "https://cdn.example.com/o2.jpg"] },
        { color: "Black", images: ["https://cdn.example.com/b1.jpg", "https://cdn.example.com/b2.jpg", "https://cdn.example.com/b3.jpg"] },
      ] as never,
    });
    const html = buildPreviewHtml(
      form,
      [
        { id: "gallery", enabled: true } as never,
        { id: "product_details", enabled: true } as never,
      ],
      {} as never,
    );
    expect(html).toContain('data-cset="0"');
    expect(html).toContain('data-cset="1"');
    expect(html).toContain('data-color-option="Black"');
    expect(html).toContain("csp:color-change");
    // Black slides start hidden; the default (Orange) set shows
    // 2 dots per pagination chrome — đợt 2 renders BOTH the
    // desktop and mobile chromes (CSS picks by container), so
    // the document carries 2 × 2 dot buttons.
    expect((html.match(/data-gallery-dot=/g) ?? []).length).toBe(4);
  });

  test("rebuilt dots keep the data-gallery-dot contract (Stage-3 fix, bản 86)", () => {
    // Regression: renderDots() wiped the dots container and
    // rebuilt the buttons WITHOUT data-gallery-dot, so the
    // live DOM had zero probe targets and the verification
    // gallery check reported probe_target_not_present on a
    // draft whose gallery worked. The runtime rebuild must
    // re-emit every attribute the server render contracts on.
    const form = formWith({
      colors: [
        { name: "Orange", hex: "#e4571d", swatch: "color" },
        { name: "Black", hex: "#111111", swatch: "color" },
      ],
      images: ["o1", "o2", "b1"].map((n) => ({
        url: `https://cdn.example.com/${n}.jpg`,
        sourceUrl: `https://cdn.example.com/${n}.jpg`,
        alt: "",
        included: true,
        origin: "gallery",
      })) as never,
      colorGallery: [
        { color: "Orange", images: ["https://cdn.example.com/o1.jpg", "https://cdn.example.com/o2.jpg"] },
        { color: "Black", images: ["https://cdn.example.com/b1.jpg"] },
      ] as never,
    });
    const html = buildPreviewHtml(
      form,
      [
        { id: "gallery", enabled: true } as never,
        { id: "product_details", enabled: true } as never,
      ],
      {} as never,
    );
    expect(html).toContain("setAttribute('data-gallery-dot',k)");
    expect(html).toContain("querySelectorAll('[data-gallery-dot]')");
  });
});

describe("sticky gallery by detection (build 10)", () => {
  test("detector: CSS sticky class on a media ancestor counts; plain pages do not", () => {
    const css = [
      { css: ".product__media-wrapper{position:sticky;top:30px}.x{color:red}" },
    ];
    const htmlSticky =
      `<section><div class="product__media-wrapper"><img src="https://cdn.example.com/hero.jpg"></div></section>`;
    expect(
      detectStickyGallery(htmlSticky, css, "https://cdn.example.com/hero.jpg"),
    ).toBe(true);
    const htmlPlain =
      `<section><div class="media-col"><img src="https://cdn.example.com/hero.jpg"></div></section>`;
    expect(
      detectStickyGallery(htmlPlain, css, "https://cdn.example.com/hero.jpg"),
    ).toBe(false);
    const htmlInline =
      `<section><div style="position:sticky;top:24px"><img src="https://cdn.example.com/hero.jpg"></div></section>`;
    expect(
      detectStickyGallery(htmlInline, [], "https://cdn.example.com/hero.jpg"),
    ).toBe(true);
  });

  test("detector: a sticky rule nested in @media still counts (đợt 2)", () => {
    const css = [
      { css: "@media screen and (min-width:990px){.product__media-wrapper{position:sticky;top:30px}}.x{color:red}" },
    ];
    const htmlSticky =
      `<section><div class="product__media-wrapper"><img src="https://cdn.example.com/hero.jpg"></div></section>`;
    expect(
      detectStickyGallery(htmlSticky, css, "https://cdn.example.com/hero.jpg"),
    ).toBe(true);
  });

  test("renderer: detected=false no longer kills the pin (đợt 2 precedence: not observed ≠ absent); an Inspector value wins", () => {
    const twoImgs = [
      { url: "https://cdn.example.com/a.jpg", alt: "", included: true, origin: "gallery" } as never,
      { url: "https://cdn.example.com/b.jpg", alt: "", included: true, origin: "gallery" } as never,
    ];
    const off = buildPreviewHtml(
      formWith({ stickyGalleryDetected: false, images: twoImgs } as never),
      [{ id: "gallery", enabled: true } as never],
      {} as never,
    );
    expect(off).toContain("position:sticky");
    const on = buildPreviewHtml(
      formWith({ stickyGalleryDetected: true, images: twoImgs } as never),
      [{ id: "gallery", enabled: true } as never],
      {} as never,
    );
    expect(on).toContain("position:sticky");
    const inspectorWins = buildPreviewHtml(
      formWith({
        stickyGalleryDetected: true,
        images: twoImgs,
        schemaValues: { gallery: { sticky_gallery: false } },
      } as never),
      [{ id: "gallery", enabled: true } as never],
      {} as never,
    );
    expect(inspectorWins).not.toContain("position:sticky");
  });

  test("companion records the sticky measurement (1.3.1)", () => {
    const cap = readFileSync("tools/chrome-companion/capture.js", "utf8");
    expect(cap).toContain("result.sticky = true");
    expect(cap).toContain("getComputedStyle(anc).position");
  });
});

describe("sticky ATC bar + zoom (build 10)", () => {
  const barForm = () =>
    formWith({
      productName: "Massage Insoles",
      price: "22.00",
      compareAtPrice: "44.00",
      priceBadge: "SAVE 50%",
      sizes: ["Men 7", "Men 8"],
      sizeLabel: "SHOE SIZE",
    } as never);
  const mods = [
    { id: "gallery", enabled: true } as never,
    { id: "product_details", enabled: true } as never,
    { id: "sticky_bar", enabled: true } as never,
  ];

  test("the bar carries name, prices, badge and a constant-label button; it observes the main button", () => {
    const html = buildPreviewHtml(barForm(), mods, {} as never);
    expect(html).toContain("data-sticky-atc");
    expect(html).toContain("SAVE 50%");
    expect(html).toContain('data-sticky-atc-button');
    // Constant label (user ruling 2026-11-29 21:37): no size gate.
    expect(html).not.toContain("Select SHOE SIZE");
    expect(html).toContain("IntersectionObserver");
    // Build 74 (WS3, ruling F3) supersedes the fixed-bar
    // translateY hide: the bar is in-flow position:sticky,
    // hidden by visibility until the buy box scrolls off.
    expect(html).toContain("position:sticky;bottom:0");
    expect(html).not.toContain("translateY(110%)");
  });

  test("without sizes the bar button is a plain Add to Cart", () => {
    const html = buildPreviewHtml(
      formWith({ productName: "X", price: "10.00" } as never),
      mods,
      {} as never,
    );
    expect(html).toContain("data-sticky-atc-button");
    expect(html).not.toContain("Select SHOE SIZE");
  });

  test("export: the sticky bar section is gated by its own enable_sticky_atc setting", () => {
    const project = buildShopifyProject(barForm(), mods, {} as never);
    const sec = project.files.find((f) => f.path.includes("sticky"));
    expect(sec?.content).toContain("{% if section.settings.enable_sticky_atc %}");
    expect(sec?.content).toContain('"id": "enable_sticky_atc"');
    const entry = (project.template as { sections?: Record<string, { settings?: Record<string, unknown> }> }).sections?.clone_sticky_bar;
    expect(entry?.settings?.enable_sticky_atc).toBe(true);
    // No checkout URL: the bar button rides the native product
    // form as a plain submit (constant label, no size gate).
    expect(sec?.content).toContain("{% form 'product', product %}");
    expect(sec?.content).toContain('type="submit"');
  });

  test("zoom is an opt-in gallery setting: off by default, lightbox markup only when enabled", () => {
    const off = buildPreviewHtml(barForm(), mods, {} as never);
    expect(off).not.toContain("data-gallery-lightbox");
    const on = buildPreviewHtml(
      formWith({
        images: [
          { url: "https://cdn.example.com/a.jpg", alt: "", included: true, origin: "gallery" } as never,
          { url: "https://cdn.example.com/b.jpg", alt: "", included: true, origin: "gallery" } as never,
        ],
        schemaValues: { gallery: { enable_zoom: true } },
      } as never),
      [{ id: "gallery", enabled: true } as never],
      {} as never,
    );
    expect(on).toContain("data-gallery-lightbox");
    expect(on).toContain("data-gallery-lightbox-img");
  });
});

describe("render loading policy", () => {
  test("first image is LCP (eager + fetchpriority), later images lazy, videos preload=none", () => {
    const out = applyMediaLoadingPolicy(
      `<img src="a.jpg"><img src="b.jpg"><video src="v.mp4" poster="p.jpg"></video><video autoplay src="w.mp4"></video>`,
    );
    expect(out).toContain('<img fetchpriority="high" loading="eager" src="a.jpg">');
    expect(out).toContain('<img loading="lazy" src="b.jpg">');
    expect(out).toContain('<video preload="none" src="v.mp4"');
    expect(out).toContain('<video autoplay src="w.mp4">');
  });
});

describe("mirror-time optimization policy", () => {
  test("pass-through formats: svg and gif only", () => {
    expect(imagePassThrough("svg")).toBe(true);
    expect(imagePassThrough("gif")).toBe(true);
    expect(imagePassThrough("jpg")).toBe(false);
    expect(imagePassThrough("png")).toBe(false);
    expect(imagePassThrough("webp")).toBe(false);
  });

  test("plan assigns role ceilings; a multi-role file takes the highest", () => {
    const draft = {
      promoImage: "",
      expertImage: "",
      ebookImage: "",
      sizeChartImage: "",
      introImage: "",
      beforeImage: "",
      afterImage: "",
      upsellImage: "",
      features: [{ image: "https://cdn.example.com/f/feature-photo-1.jpg" }],
      reviews: [{ avatar: "https://cdn.example.com/f/feature-photo-1.jpg" }],
      testimonials: [],
      videoPlayers: [],
      ugcImages: [],
      genericBlocks: [],
      bundleFallbackHtml: "",
      images: [
        { url: "https://cdn.example.com/g/hero-main-1.jpg", origin: "gallery", sourceUrl: "" },
        { url: "https://cdn.example.com/g/avatar-tiny-1.jpg", origin: "page", sourceUrl: "" },
      ],
      videos: [],
      useCases: [],
    } as unknown as FormDraft;
    const plan = planMediaMirror(draft);
    const byUrl = new Map(plan.map((t) => [t.url, t]));
    expect(byUrl.get("https://cdn.example.com/g/hero-main-1.jpg")?.ceiling).toBe(
      IMAGE_CEILING.hero,
    );
    // Same file as a feature (1200) and a review avatar (600) → 1200.
    expect(byUrl.get("https://cdn.example.com/f/feature-photo-1.jpg")?.ceiling).toBe(
      IMAGE_CEILING.content,
    );
  });

  test("wiring pins: contract, handler guards, mirror call, generated copy in sync", () => {
    const priv = read("server/src/privileged.ts");
    const gen = read("server/.generated/privileged.contract.ts");
    const actions = read("server/src/actions.ts");
    expect(priv).toContain("optimizeImage: {");
    expect(gen).toContain("optimizeImage: {");
    // Fail-closed guards in the handler.
    expect(priv).toContain('passthrough("animated"');
    expect(priv).toContain('passthrough("engine_unavailable")');
    expect(priv).toContain('passthrough("already_webp_within_ceiling"');
    // EXIF orientation applied before re-encode.
    expect(priv).toContain(".rotate()");
    // The mirror uses it, for images only, never for pass-throughs.
    expect(actions).toContain("privileged.optimizeImage");
    expect(actions).toContain("privileged.optimizeImage,");
    expect(actions).toContain("!imagePassThrough(ext)");
    // Provenance records the optimization facts.
    expect(actions).toContain("optInfo");
  });
});
describe("mediaResolver modes (đợt 2)", () => {
  const token = `./blobs/${Buffer.from("analysis-media/h1/clip.mp4").toString("base64url")}`;
  test("editor and standalone keep the stored token verbatim", () => {
    expect(resolveMediaUrl(token, "editor")).toBe(token);
    expect(resolveMediaUrl(token, "standalone")).toBe(token);
    expect(resolveMediaUrl("https://cdn.example.com/a.jpg", "editor")).toBe(
      "https://cdn.example.com/a.jpg",
    );
  });
  test("shopify rewrites to the packaged asset's asset_url ref", () => {
    expect(resolveMediaUrl(token, "shopify", "clip.mp4")).toBe(
      "{{ 'clip.mp4' | asset_url }}",
    );
    // No packaged asset (over budget / external) → token untouched.
    expect(resolveMediaUrl(token, "shopify")).toBe(token);
  });
});

describe("sticky buy-box gallery (desktop)", () => {
  const withGallery = (over: Partial<CloneForm>) =>
    formWith({
      images: [
        { url: GALLERY_IMG, alt: "", included: true, origin: "gallery" } as never,
      ],
      ...over,
    });

  test("the gallery carries the desktop sticky rule by default", () => {
    const page = buildPreviewHtml(withGallery({}), [{ id: "gallery", enabled: true } as never], {} as never);
    // [SUPERSEDED READING, build-36 round Mục A]: the sticky
    // element moved from the inner .cspg-wrap to the buy-box
    // row's gallery column itself, so the column's box is its
    // content height (the source's measured media/text column
    // ratio ~0.30, not a stretched 1.00). Same setting, same
    // container query, same top offset.
    expect(page).toContain('@container csp-page (min-width:990px){[data-csp-unit="gallery"]{position:sticky;top:30px}}');
  });

  test("the schema setting can switch it off per clone", () => {
    const form = withGallery({
      schemaValues: { gallery: { sticky_gallery: false } } as never,
    });
    const page = buildPreviewHtml(form, [{ id: "gallery", enabled: true } as never], {} as never);
    expect(page).not.toContain('[data-csp-unit="gallery"]{position:sticky');
    const lib = read("client/src/schema-library.ts");
    expect(lib).toContain('id: "sticky_gallery"');
    expect(lib).toContain("default: true");
  });
});

describe("mid-page CTA scrolls to the buy box (9C)", () => {
  test("a dead final CTA is rewired to the buy-box anchor; a real checkout URL wins", () => {
    const dead = buildPreviewHtml(
      formWith({ ctaHeadline: "Help Your Feet Today!" } as never),
      [
        { id: "gallery", enabled: true } as never,
        { id: "cta", enabled: true } as never,
      ],
      {} as never,
    );
    expect(dead).toContain('href="#csp-buy-box"');
    expect(dead).toContain('id="csp-buy-box"');
    expect(dead).toContain("scroll-behavior:smooth");
    const live = buildPreviewHtml(
      formWith({
        ctaHeadline: "Help Your Feet Today!",
        checkoutUrl: "https://checkout.example.com/x",
      } as never),
      [{ id: "cta", enabled: true } as never],
      {} as never,
    );
    expect(live).toContain('href="https://checkout.example.com/x"');
    expect(live).not.toContain('href="#csp-buy-box"');
  });
});

