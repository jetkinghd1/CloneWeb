// Build 60 (B60-1, Gemini ruling 2026-12-07): gallery
// slide-count ontology. Report 192 failed Steppillow's
// parity_gallery 9!=8 — the verifier's geometry-scope
// count (distinct URLs under the cluster root) still
// counted the trust badge the theme stamps inside every
// slide, while the extractor (F8) already excluded it.
// ONE shared pure function now defines a slide:
// selectPrimaryGallerySlides in the client geometry
// adapter; deriveGalleryFromGeometry (verifier) and
// galleryClusterFiles (extractor) both consume it, each
// measuring independently on its own surface.
import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  deriveGalleryFromGeometry,
  selectPrimaryGallerySlides,
} from "../client/src/geometry-adapter";
import { galleryClusterFiles } from "../server/src/actions";

type E = {
  nid: number;
  parentNid: number;
  tag: string;
  cls?: string;
  sec?: string;
  secSelf?: boolean;
  src?: string;
  rect: [number, number, number, number];
};

function realMap(urlLike: string): E[] {
  const db = new Database("app.db", { readonly: true });
  const row = db
    .query("SELECT manifest_json FROM source_manifests WHERE url LIKE ?")
    .get(urlLike) as { manifest_json: string } | null;
  db.close();
  if (!row) throw new Error(`no manifest for ${urlLike}`);
  const man = JSON.parse(row.manifest_json);
  return (man.rawV2?.elementGeometryMap ?? []) as E[];
}

describe("Build 60 B60-1 — shared gallery slide selection on the production maps", () => {
  const cases: [string, number][] = [
    ["%steppillow%", 8],
    ["%stepprs%", 12],
    ["%cloudsole%", 7],
    ["%feetyfirst%", 8],
  ];
  for (const [pat, expected] of cases) {
    test(`verifier count ${pat} = ${expected}`, () => {
      const g = deriveGalleryFromGeometry(realMap(pat) as never);
      expect(g?.slideCount).toBe(expected);
    });
    test(`extractor file set ${pat} = ${expected} files`, () => {
      const files = galleryClusterFiles(realMap(pat) as never);
      expect(files?.length).toBe(expected);
    });
  }
  test("Steppillow's set excludes the trust badge and keeps the 8 product media", () => {
    const files = galleryClusterFiles(realMap("%steppillow%") as never) ?? [];
    expect(files.some((f) => /stepillow_2\.png/i.test(f))).toBe(false);
    expect(new Set(files).size).toBe(8);
  });
});

// Sabotage + counterfactual fixtures (synthetic maps in the
// F8 test's shape): the badge re-included aggressively must
// still not count; a genuine full-size slide must count
// even when duplicated; a small graphic hosted by exactly
// ONE cell is chrome via the hosted branch.
const SEC = "shopify-section-template--1__main";
function base(): E[] {
  return [
    { nid: 1, parentNid: 0, tag: "SECTION", cls: "shopify-section", sec: SEC, secSelf: true, rect: [0, 0, 1400, 900] },
    { nid: 2, parentNid: 1, tag: "DIV", cls: "product__media-wrapper", sec: SEC, rect: [0, 0, 730, 900] },
    { nid: 3, parentNid: 2, tag: "UL", cls: "product__media-list", sec: SEC, rect: [0, 0, 730, 730] },
    { nid: 20, parentNid: 1, tag: "FORM", cls: "product-form", sec: SEC, rect: [760, 0, 500, 900] },
  ];
}
function slide(nidBase: number, parent: number, x: number, file: string, badgeFile?: string, badgeTwice = false): E[] {
  const out: E[] = [
    { nid: nidBase, parentNid: parent, tag: "LI", cls: "product__media-item", sec: SEC, rect: [x, 0, 715, 715] },
    { nid: nidBase + 1, parentNid: nidBase, tag: "IMG", sec: SEC, src: `https://cdn.example.com/files/${file}`, rect: [x, 0, 715, 715] },
  ];
  if (badgeFile) {
    out.push({
      nid: nidBase + 2, parentNid: nidBase, tag: "IMG", sec: SEC,
      src: `https://cdn.example.com/files/${badgeFile}`,
      rect: [x + 560, 660, 143, 48],
    });
    if (badgeTwice) {
      out.push({
        nid: nidBase + 3, parentNid: nidBase, tag: "IMG", sec: SEC,
        src: `https://cdn.example.com/files/${badgeFile}`,
        rect: [x + 20, 660, 143, 48],
      });
    }
  }
  return out;
}

describe("Build 60 B60-1 — sabotage and counterfactuals", () => {
  test("sabotage: the badge re-included twice per slide plus a thumbnail-strip copy still counts 3", () => {
    const map = [
      ...base(),
      ...slide(10, 3, 0, "a.png", "badge.png", true),
      ...slide(14, 3, 755, "b.png", "badge.png", true),
      ...slide(18, 3, 1510, "c.png", "badge.png", true),
      // badge again inside a thumbnail navigation subtree
      { nid: 30, parentNid: 2, tag: "DIV", cls: "product__media-thumbnails", sec: SEC, rect: [0, 740, 730, 90] } as E,
      { nid: 31, parentNid: 30, tag: "IMG", sec: SEC, src: "https://cdn.example.com/files/badge.png", rect: [0, 750, 143, 48] } as E,
    ];
    expect(deriveGalleryFromGeometry(map as never)?.slideCount).toBe(3);
    expect(galleryClusterFiles(map as never)).toEqual(["a.png", "b.png", "c.png"]);
  });

  test("counterfactual: a duplicated FULL-SIZE slide dedupes to one (rail order kept)", () => {
    const map = [
      ...base(),
      ...slide(10, 3, 0, "a.png"),
      ...slide(13, 3, 755, "b.png"),
      ...slide(16, 3, 1510, "a.png"),
    ];
    expect(deriveGalleryFromGeometry(map as never)?.slideCount).toBe(2);
    expect(galleryClusterFiles(map as never)).toEqual(["a.png", "b.png"]);
  });

  test("counterfactual: a small graphic hosted by exactly one cell is chrome (hosted branch)", () => {
    const map = [
      ...base(),
      ...slide(10, 3, 0, "a.png", "logo-stamp.png"),
      ...slide(14, 3, 755, "b.png"),
      ...slide(17, 3, 1510, "c.png"),
    ];
    const root = map.find((e) => e.nid === 2)!;
    const sel = selectPrimaryGallerySlides(root as never, map as never);
    expect(sel.map((s) => s.key)).toEqual(["a.png", "b.png", "c.png"]);
  });

  test("counterfactual: loose sub-primary media in the cluster is a slide record (Build 51 B5 semantics)", () => {
    // A loose small image inside the media column — not in
    // any cell, not chrome — is how strip galleries and
    // mixed-size rails record real slides (CloudSole's
    // thumbnails; the Build 51 fixture's loose 100px
    // slide). It joins the selection; only cell-hosted or
    // multi-cell small media is chrome.
    const map = [
      ...base(),
      ...slide(10, 3, 0, "a.png"),
      ...slide(13, 3, 755, "b.png"),
      ...slide(16, 3, 1510, "c.png"),
      { nid: 40, parentNid: 2, tag: "IMG", sec: SEC, src: "https://cdn.example.com/files/promo.png", rect: [0, 760, 200, 60] } as E,
    ];
    expect(deriveGalleryFromGeometry(map as never)?.slideCount).toBe(4);
    expect(galleryClusterFiles(map as never)).toEqual(["a.png", "b.png", "c.png", "promo.png"]);
  });
});
