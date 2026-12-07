// Build 59 (F7): Steppillow report 189 — the source page's
// only video (an image-with-text section's ambient video)
// never reached the clone: parity_videos source 1, clone 0,
// and the whole section was absent from the package.
// Mechanism: the media-provenance pass stamped
// sectionSourceIds.intro = the video section, while the
// intro's stitched heading belonged to a DIFFERENT section;
// dropPhantomIntro (Build 50 S6) correctly dropped the
// intro module — but left its claim behind, and the render
// flow's B49-8 dedupe suppresses the preserved twin of any
// section a subsuming module claims. Dropped module +
// surviving claim = the section rendered NOWHERE.
// Fix: the drop releases the claim in the same operation
// (server), and applyDraft prunes claims by subsuming
// modules absent from the draft's detected set (client
// ingress), so a claim can never outlive its module.
import { describe, expect, test } from "bun:test";
import { dropPhantomIntro } from "../server/src/actions";
import { pruneOrphanedSubsumptionClaims } from "../client/src/clone-shared";

describe("Build 59 F7 — a dropped module's claim is released", () => {
  test("dropPhantomIntro drops the module AND its section claim", () => {
    const draft = {
      detectedSections: ["gallery", "intro", "use_cases"],
      introHeading: "Designed for Any Activity",
      sectionSourceIds: { intro: "sec-video", use_cases: "sec-activity" },
      preservedSections: [
        {
          regionId: "r1",
          sourceSectionId: "sec-activity",
          html: "<div><h2>Designed for Any Activity</h2><p>Adventure</p></div>",
        },
        {
          regionId: "r2",
          sourceSectionId: "sec-video",
          html: "<div><h2>Walk Without Pain</h2><video></video></div>",
        },
      ],
    } as never;
    dropPhantomIntro(draft);
    const d = draft as {
      detectedSections: string[];
      sectionSourceIds: Record<string, string>;
    };
    expect(d.detectedSections).not.toContain("intro");
    expect(d.sectionSourceIds.intro).toBeUndefined();
    // Other modules' claims are untouched.
    expect(d.sectionSourceIds.use_cases).toBe("sec-activity");
  });

  test("a kept intro keeps its claim (legitimate subsumption unchanged)", () => {
    const draft = {
      detectedSections: ["gallery", "intro"],
      introHeading: "Walk Without Pain",
      sectionSourceIds: { intro: "sec-video" },
      preservedSections: [
        {
          regionId: "r2",
          sourceSectionId: "sec-video",
          html: "<div><h2>Walk Without Pain</h2><video></video></div>",
        },
      ],
    } as never;
    dropPhantomIntro(draft);
    const d = draft as {
      detectedSections: string[];
      sectionSourceIds: Record<string, string>;
    };
    expect(d.detectedSections).toContain("intro");
    expect(d.sectionSourceIds.intro).toBe("sec-video");
  });

  test("applyDraft prune: orphan subsuming claims die, live and non-subsuming claims survive", () => {
    const claims = { intro: "sec-a", ugc: "sec-b", stats: "sec-c" };
    expect(pruneOrphanedSubsumptionClaims(claims, ["gallery", "stats"])).toEqual({
      stats: "sec-c",
    });
    expect(
      pruneOrphanedSubsumptionClaims(claims, ["gallery", "intro", "ugc"]),
    ).toEqual(claims);
    // Legacy drafts without a detected set: claims pass through.
    expect(pruneOrphanedSubsumptionClaims(claims, undefined)).toEqual(claims);
  });
});
