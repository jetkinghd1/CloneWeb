// Regression coverage for the 2026-11-27 round's two user reports:
//
// 1) Testimonial avatars (user screenshot: the short-quote carousel
//    rendered an orange initial-letter circle for "James" instead of
//    the customer's photo): the analysis now reads each quote card's
//    author photo from the source card itself (extractSourceQuoteCards),
//    fills draft items that lack one (fillQuoteAvatars), mirrors the
//    filled avatars through the existing mirror plan, flags a mirror
//    failure through the existing hotlink verdict (mediaGaps +
//    partial), and the comparison gate inventories the source cards
//    so a dropped avatar is a critical (testimonial_avatar_missing)
//    instead of a silent placeholder. The letter circle remains the
//    legitimate fallback only when the source card has no image.
//
// 2) Wizard step-2 gallery upload-from-device: uploaded files are
//    stored media ("./blobs/…" URLs) — the Shopify exporter must
//    treat them as first-class assets (collectShopifyAssets decodes
//    the blob key to the real file name), exactly like mirrored
//    analysis media, never as external URLs.

import { describe, expect, test } from "bun:test";
import {
  buildSourceInventory,
  compareDraftWithSource,
  extractSourceQuoteCards,
  fillQuoteAvatars,
  findHotlinkedMedia,
  planMediaMirror,
  type FormDraft,
} from "../server/src/actions";
import { collectShopifyAssets } from "../client/src/shopify-export";
import { composeFixture, FIXTURE_PAGES } from "./fixture-compose";

const stepprsPage = FIXTURE_PAGES.find((p) => p.id === "stepprs-massage");
if (!stepprsPage) throw new Error("stepprs fixture page missing");
const html = await Bun.file(`tests/fixtures/${stepprsPage.htmlFile}`).text();
const savedDraft = JSON.parse(
  await Bun.file("tests/fixtures/stepprs-draft.json").text(),
) as FormDraft;

const URL_OF = {
  James: "https://stepprs.com/cdn/shop/files/Wilson.jpg?v=1723056098",
  Sophia: "https://stepprs.com/cdn/shop/files/sara.jpg?v=1723056119",
  Ethan: "https://stepprs.com/cdn/shop/files/Face.jpg?v=1723055874",
} as const;

describe("testimonial avatars — source quote cards", () => {
  const cards = extractSourceQuoteCards(html, stepprsPage.url);

  test("the Stepprs quote cards parse with name, quote and avatar photo", () => {
    for (const [name, url] of Object.entries(URL_OF)) {
      const card = cards.find((c) => c.name === name);
      expect(card, name).toBeDefined();
      expect(card?.avatar).toBe(url);
      expect((card?.text.length ?? 0)).toBeGreaterThan(30);
    }
  });

  test("fillQuoteAvatars gives every saved testimonial its real photo", () => {
    const filled = fillQuoteAvatars(savedDraft.testimonials, cards);
    expect(filled).toHaveLength(3);
    for (const t of filled) {
      expect(t.avatar).toBe(URL_OF[t.name as keyof typeof URL_OF]);
    }
  });

  test("fillQuoteAvatars never overwrites an avatar already set", () => {
    const items = [
      { name: "James", text: savedDraft.testimonials[0]?.text ?? "", avatar: "./blobs/keepme" },
    ];
    expect(fillQuoteAvatars(items, cards)[0]?.avatar).toBe("./blobs/keepme");
  });

  test("a quote whose source card has no image keeps the letter fallback", () => {
    const noImg = [
      {
        name: "Proper Person",
        text: "Proper arch support promotes better spine alignment.",
        avatar: "",
      },
    ];
    const filled = fillQuoteAvatars(noImg, cards);
    expect(filled[0]?.avatar).toBe("");
    // And the gate stays silent for it: no source card with an
    // avatar matches, so no testimonial_avatar_missing fires.
    const inv = buildSourceInventory(html, stepprsPage.url, "");
    const draft = { ...savedDraft, testimonials: noImg } as FormDraft;
    const gate = compareDraftWithSource(draft, inv, []);
    expect(
      gate.items.filter((i) => i.code === "testimonial_avatar_missing"),
    ).toEqual([]);
  });
});

describe("testimonial avatars — gate + mirror wiring", () => {
  const inv = buildSourceInventory(html, stepprsPage.url, "");

  test("the inventory carries the source cards that have avatars", () => {
    const names = (inv.quoteCards ?? []).map((c) => c.name);
    expect(names).toContain("James");
    expect(names).toContain("Sophia");
    expect(names).toContain("Ethan");
  });

  test("a draft whose testimonials lost their avatars fails the gate", () => {
    const gate = compareDraftWithSource(savedDraft, inv, []);
    const item = gate.items.find((i) => i.code === "testimonial_avatar_missing");
    expect(item).toBeDefined();
    expect(item?.level).toBe("critical");
    expect(item?.message).toContain("James");
  });

  test("the filled draft passes the avatar check (baseline intact)", async () => {
    const cards = extractSourceQuoteCards(html, stepprsPage.url);
    const filled = {
      ...savedDraft,
      testimonials: fillQuoteAvatars(savedDraft.testimonials, cards),
    } as FormDraft;
    const gate = compareDraftWithSource(filled, inv, []);
    expect(
      gate.items.filter((i) => i.code.endsWith("_avatar_missing")),
    ).toEqual([]);
    // The composed-fixture baseline (96 / [order_diff]) is pinned by
    // fixture-validation; the composed draft carries no testimonial
    // items, so the avatar check must not fire there either.
    const composed = await composeFixture(stepprsPage);
    const invC = buildSourceInventory(html, stepprsPage.url, "");
    const gateC = compareDraftWithSource(composed.draft, invC, []);
    expect(
      gateC.items.filter((i) => i.code.endsWith("_avatar_missing")),
    ).toEqual([]);
  });

  test("filled avatars enter the mirror plan; a failed mirror stays hotlinked", () => {
    const cards = extractSourceQuoteCards(html, stepprsPage.url);
    const filled = {
      ...savedDraft,
      testimonials: fillQuoteAvatars(savedDraft.testimonials, cards),
    } as FormDraft;
    const targets = planMediaMirror(filled);
    for (const url of Object.values(URL_OF)) {
      expect(targets.some((t) => t.url === url && t.kind === "image")).toBe(true);
    }
    // If mirroring then fails, the avatar keeps the source URL and
    // the post-mirror hotlink scan names the field — the path that
    // folds it into mediaGaps + partial instead of a silent letter.
    const hot = findHotlinkedMedia(filled);
    expect(hot.some((h) => h.field === "testimonials[0].avatar")).toBe(true);
  });
});

describe("gallery upload — stored media are first-class zip assets", () => {
  test("an uploaded gallery image (./blobs token) becomes an asset with its real file name", () => {
    const key = "user-uploads/abc123/upload-test.png";
    const token = Buffer.from(key).toString("base64url");
    const form = {
      ...savedDraft,
      images: [
        ...savedDraft.images,
        {
          url: `./blobs/${token}`,
          alt: "upload-test",
          included: true,
          origin: "gallery" as const,
        },
      ],
    } as unknown as Parameters<typeof collectShopifyAssets>[0];
    const assets = collectShopifyAssets(form);
    const mine = assets.find((a) => a.fetchUrl === `./blobs/${token}`);
    expect(mine).toBeDefined();
    expect(mine?.fileName).toBe("upload-test.png");
    expect(mine?.kind).toBe("image");
  });

  test("mirrored analysis media (./blobs token) are assets too, named by their key", () => {
    const key = "analysis-media/q8fem/stepprs-orange-insoles.jpg";
    const token = Buffer.from(key).toString("base64url");
    const form = {
      ...savedDraft,
      images: [
        { url: `./blobs/${token}`, alt: "x", included: true, origin: "gallery" as const },
      ],
      videos: [],
    } as unknown as Parameters<typeof collectShopifyAssets>[0];
    const assets = collectShopifyAssets(form);
    expect(assets.some((a) => a.fileName === "stepprs-orange-insoles.jpg")).toBe(true);
  });
});
