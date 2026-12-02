// Reset 2B item 4 — the intro split renderer honors the measured
// split. Report 128 (production, build 34): parity_geometry
// failed the intro — source two-column, clone one-column — while
// the clone's renderer used a fixed 50/50 flex record and NO IR
// field carried the intro section's own split (the measurement
// stack existed only for the ebook section). Fix: introMediaPct /
// introMediaSide measured with the same stack (static-CSS
// inference + Companion probe resolution, evidence-tagged as
// introSplitMedia), and the shared split row renders the measured
// shares with no min-width wrap collapse at desktop.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  buildDeterministicDraft,
  headingHashOf,
} from "../server/src/actions";
import { blankForm, parseEvidence } from "../client/src/clone-shared";
import { sectionHtml } from "../client/src/export";
import type { CloneForm } from "../client/src/clone-shared";

const stepprs = readFileSync("tests/fixtures/stepprs-massage.html", "utf8");
const URL1 = "https://stepprs.com/products/massage";

describe("Reset 2B item 4: intro split IR", () => {
  test("the intro section's role box lands in introMediaPct/Side (observed)", () => {
    // The Stepprs intro has no shopify-section wrapper of its own
    // (it lives inside the product section), so no layoutProbe
    // can anchor it — its observed split travels in the Companion
    // role box (two primary columns + the media frame's share).
    const base = buildDeterministicDraft(stepprs, URL1, {}).draft;
    const hash = headingHashOf(base.introHeading);
    const roleBoxes = [
      {
        key: hash,
        sectionId: "",
        headingHash: hash,
        viewportWidth: 1440,
        moduleAR: 0.5,
        media: {
          fillH: 1,
          fillW: 1,
          frameAR: 1.4,
          contentAR: 1.4,
          naturalAR: 1.4,
          yOff: 0,
          frameX: 0.52,
          frameW: 0.48,
        },
        columns: {
          boxes: [
            { x: 0.52, y: 0, w: 0.48, h: 1 },
            { x: 0, y: 0, w: 0.48, h: 1 },
          ],
          mediaTextHRatio: 1,
        },
      },
    ];
    const { draft } = buildDeterministicDraft(stepprs, URL1, {
      roleBoxes: roleBoxes as never,
    });
    expect(draft.introMediaPct).toBe(48);
    expect(draft.introMediaSide).toBe("right");
    const ev = parseEvidence(draft as never);
    expect(
      (ev as { introSplitMedia?: { provenance?: string } }).introSplitMedia
        ?.provenance,
    ).toBe("observed");
  });
});

describe("Reset 2B item 4: split renderer counterfactuals", () => {
  const formWith = (over: Partial<CloneForm>): CloneForm => ({
    ...blankForm(),
    tagline: "Walk Pain-Free",
    introHeading: "Walk Pain-Free",
    introText: "Body copy.",
    introImage: "https://cdn.example.com/intro.webp",
    ...over,
  });

  test("measured 35% left renders flex shares 35/65, no wrap", () => {
    const html = sectionHtml("intro", formWith({ introMediaPct: 35, introMediaSide: "left" }), {
      showImageFrames: false,
      showVideoFrame: false,
    });
    expect(html).toContain("cspsplit-row");
    expect(html).toContain("flex:35 1 0%");
    expect(html).toContain("flex:65 1 0%");
    expect(html).toContain("flex-wrap:nowrap");
  });

  test("measured 50% right renders row-reverse at 50/50", () => {
    const html = sectionHtml("intro", formWith({ introMediaPct: 50, introMediaSide: "right" }), {
      showImageFrames: false,
      showVideoFrame: false,
    });
    expect(html).toContain("flex-direction:row-reverse");
    expect(html).toContain("flex:50 1 0%");
  });

  test("no measurement + stack hint renders the stacked layout (no split row)", () => {
    const form = formWith({});
    form.moduleStyles = {
      ...(form.moduleStyles ?? {}),
      intro: { ...(form.moduleStyles?.intro as never), mediaSide: "stack" } as never,
    };
    const html = sectionHtml("intro", form, {
      showImageFrames: false,
      showVideoFrame: false,
    });
    expect(html).not.toContain("cspsplit-row");
  });
});
