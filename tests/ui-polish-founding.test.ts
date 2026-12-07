// UI Polish founding batch (2026-11-28) — Mục 2+3+4:
// (2) Content rows carry their OWN tree id ("<id>:content") so
//     selecting Content no longer also lights the module row;
// (3) the split modules (ebook / upsell / cta / expert, plus
//     intro added later) split Content into Title + Text block
//     rows, and the legacy
//     "<id>:content" hidden-blocks key from older drafts keeps
//     working in the Preview render (alias, no data migration);
// (4) withUgcVideo — the pure helper behind the UGC panel's
//     per-card video control.

import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  TITLE_TEXT_MODULES,
  blankForm,
  buildEditorTree,
  faqItem,
  withUgcVideo,
  type CloneForm,
  type EditorTreeNode,
  type ModuleState,
} from "../client/src/clone-shared";
import { buildPreviewHtml } from "../client/src/export";

const mods = (ids: string[]): ModuleState[] =>
  ids.map((id) => ({ id, enabled: true }));

const form: CloneForm = {
  ...blankForm(),
  faqs: [faqItem("Câu hỏi mẫu?", "Trả lời mẫu.")],
};

const MODULE_IDS = [
  "gallery",
  "product_details",
  "ebook",
  "upsell",
  "cta",
  "expert",
  "intro",
  "stats",
  "faq",
];
const tree = buildEditorTree(form, mods(MODULE_IDS));
const byId = (id: string) => tree.find((n) => n.moduleId === id && n.kind === "module");

function walk(ns: EditorTreeNode[], out: EditorTreeNode[] = []): EditorTreeNode[] {
  for (const n of ns) {
    out.push(n);
    if (n.children) walk(n.children, out);
  }
  return out;
}

describe("Mục 3 — Title/Text split for the split modules", () => {
  test("TITLE_TEXT_MODULES is exactly ebook/upsell/cta/expert/intro", () => {
    expect([...TITLE_TEXT_MODULES]).toEqual([
      "ebook",
      "upsell",
      "cta",
      "expert",
      "intro",
    ]);
  });

  for (const id of ["ebook", "upsell", "cta", "expert", "intro"]) {
    test(`${id}: children are [Heading, Title, Text] with no Content row`, () => {
      const node = byId(id);
      expect(node).toBeDefined();
      const children = node?.children ?? [];
      expect(children.map((c) => c.id)).toEqual([
        `${id}:heading`,
        `${id}:title`,
        `${id}:text`,
      ]);
      expect(children.map((c) => c.label)).toEqual(["Heading", "Title", "Text"]);
      expect(children[1]?.kind).toBe("block");
      expect(children[2]?.kind).toBe("block");
      expect(children[1]?.blockId).toBe(`${id}:title`);
      expect(children[2]?.blockId).toBe(`${id}:text`);
      expect(children.some((c) => c.kind === "content")).toBe(false);
    });
  }
});

describe("Mục 2 — Content rows carry their own id", () => {
  for (const id of ["stats"]) {
    test(`${id}: children stay [Heading, Content] with content id "<id>:content"`, () => {
      const children = byId(id)?.children ?? [];
      expect(children.map((c) => c.id)).toEqual([`${id}:heading`, `${id}:content`]);
      expect(children[1]?.kind).toBe("content");
      expect(children[1]?.blockId).toBe(`${id}:content`);
    });
  }

  test("gallery: Media Slider is a direct child of the section (UI Round P3)", () => {
    const children = byId("gallery")?.children ?? [];
    expect(children.map((c) => c.id)).toEqual([
      "gallery:heading",
      "gallery:content",
      "gallery:media",
    ]);
  });

  test("product_details: blocks are direct children of the section (UI Round P3)", () => {
    const children = byId("product_details")?.children ?? [];
    expect(children.map((c) => c.id).slice(0, 2)).toEqual([
      "product_details:heading",
      "product_details:content",
    ]);
    expect(children.map((c) => c.id)).toContain("details:title");
    expect(children.map((c) => c.id)).not.toContain("details:group");
  });

  test("faq rows are direct children of the faq section (UI Round P3)", () => {
    const content = (byId("faq")?.children ?? []).find((c) => c.kind === "content");
    expect(content?.id).toBe("faq:content");
    // UI Round P3: the row is the content node's SIBLING (a
    // direct child of the faq section), not its child.
    expect(content?.children).toBeUndefined();
    expect((byId("faq")?.children ?? []).map((c) => c.id)).toContain("faq:row-0");
  });

  test("tree-wide invariant: no content node shares its module's id", () => {
    for (const n of walk(tree)) {
      if (n.kind === "content") {
        expect(n.id).not.toBe(n.moduleId);
        expect(n.id).toBe(`${n.moduleId}:content`);
      }
    }
  });
});

describe("Mục 3 — canvas hooks: data-editor-block on title/text elements", () => {
  const opts = { showImageFrames: true, showVideoFrame: true };
  const render = (f: CloneForm, ids: string[]) =>
    buildPreviewHtml(f, mods(ids), opts);

  test("ebook title/text elements carry ebook:title / ebook:text", () => {
    const markup = render(
      { ...blankForm(), ebookTitle: "Ebook Title X", ebookText: "Ebook text Y" },
      ["ebook"],
    );
    expect(markup).toContain('data-csp-block="ebook:title"');
    expect(markup).toContain('data-csp-block="ebook:text"');
    expect(markup).toContain("Ebook Title X");
    expect(markup).toContain("Ebook text Y");
  });

  test("upsell title/text elements carry upsell:title / upsell:text", () => {
    const markup = render(
      { ...blankForm(), upsellTitle: "Upsell Title X", upsellText: "Upsell text Y" },
      ["upsell"],
    );
    expect(markup).toContain('data-csp-block="upsell:title"');
    expect(markup).toContain('data-csp-block="upsell:text"');
  });

  test("expert title/text elements carry expert:title / expert:text", () => {
    const markup = render(
      {
        ...blankForm(),
        expertSubheading: "Expert Sub X",
        expertQuote: "Expert quote Y",
      },
      ["expert"],
    );
    expect(markup).toContain('data-csp-block="expert:title"');
    expect(markup).toContain('data-csp-block="expert:text"');
  });

  test("cta headline/subtext elements carry cta:title / cta:text", () => {
    const markup = render(
      { ...blankForm(), ctaHeadline: "Cta Headline X", ctaSubtext: "Cta sub Y" },
      ["cta"],
    );
    expect(markup).toContain('data-csp-block="cta:title"');
    expect(markup).toContain('data-csp-block="cta:text"');
  });

  test("intro heading/text elements carry intro:title / intro:text", () => {
    const markup = render(
      {
        ...blankForm(),
        tagline: "Tagline mẫu",
        introHeading: "Intro Heading X",
        introText: "Intro text Y",
      },
      ["intro"],
    );
    expect(markup).toContain('data-csp-block="intro:title"');
    expect(markup).toContain('data-csp-block="intro:text"');
    expect(markup).toContain("Intro Heading X");
    expect(markup).toContain("Intro text Y");
  });
});

describe("Mục 3 — legacy draft alias: hiddenBlocks '<id>:content' still applies", () => {
  const opts = { showImageFrames: true, showVideoFrame: true };
  const render = (f: CloneForm, ids: string[]) =>
    buildPreviewHtml(f, mods(ids), opts);

  test("hiddenBlocks ['upsell:content'] hides the upsell card (title gone)", () => {
    const base: CloneForm = {
      ...blankForm(),
      upsellTitle: "Upsell Title X",
      upsellText: "Upsell text Y",
    };
    expect(render(base, ["upsell"])).toContain("Upsell Title X");
    const hidden = render(
      { ...base, hiddenBlocks: ["upsell:content"] },
      ["upsell"],
    );
    expect(hidden).not.toContain("Upsell Title X");
    expect(hidden).not.toContain("Upsell text Y");
  });

  test("hiddenBlocks ['ebook:content'] leaves only the heading (title/text gone)", () => {
    const base: CloneForm = {
      ...blankForm(),
      ebookTitle: "Ebook Title X",
      ebookText: "Ebook text Y",
    };
    expect(render(base, ["ebook"])).toContain("Ebook text Y");
    const hidden = render(
      { ...base, hiddenBlocks: ["ebook:content"] },
      ["ebook"],
    );
    expect(hidden).not.toContain("Ebook Title X");
    expect(hidden).not.toContain("Ebook text Y");
  });

  test("hiddenBlocks ['intro:content'] leaves only the heading (intro text gone)", () => {
    const base: CloneForm = {
      ...blankForm(),
      tagline: "Tagline mẫu",
      introHeading: "Intro Heading X",
      introText: "Intro text Y",
    };
    expect(render(base, ["intro"])).toContain("Intro text Y");
    const hidden = render(
      { ...base, hiddenBlocks: ["intro:content"] },
      ["intro"],
    );
    // The generic content-hidden path renders the module heading
    // only (for intro that heading is the tagline); the intro's
    // own heading copy and body text are both gone.
    expect(hidden).toContain("Tagline mẫu");
    expect(hidden).not.toContain("Intro Heading X");
    expect(hidden).not.toContain("Intro text Y");
  });
});

describe("Mục 4 — withUgcVideo", () => {
  const images: NonNullable<CloneForm["ugcImages"]> = [
    { url: "https://x.test/a.jpg", alt: "a" },
    { url: "https://x.test/b.jpg", alt: "b", video: "https://x.test/old.mp4" },
  ];

  test("assigning a link changes only the target item; others keep their reference", () => {
    const next = withUgcVideo(images, 0, "https://x.test/new.mp4");
    expect(next).not.toBe(images);
    expect(next[0]?.video).toBe("https://x.test/new.mp4");
    expect(next[0]?.url).toBe("https://x.test/a.jpg");
    expect(next[1]).toBe(images[1]);
    // The input array/items are never mutated.
    expect(images[0]?.video).toBeUndefined();
  });

  test("assigning an empty string removes the video", () => {
    const next = withUgcVideo(images, 1, "");
    expect(next[1]?.video).toBeUndefined();
    expect(next[0]).toBe(images[0]);
    expect(images[1]?.video).toBe("https://x.test/old.mp4");
  });

  test("undefined input yields an empty array", () => {
    expect(withUgcVideo(undefined, 0, "https://x.test/v.mp4")).toEqual([]);
  });
});
