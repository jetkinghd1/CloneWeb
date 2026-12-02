// No Dead IR Fields (2026-12-01, narrow lint from the
// Role-Box consult): a layout field the analyzer MEASURED
// (evidence: observed) that no renderer reads is a dead
// field — mediaAspectRatio sat measured-but-unused in the
// envelope while the eBook frame stretched (draft 110).
// This lint keeps a small registry: every key the evidence
// envelope's splitMedia can carry, plus the measured scalar
// fields renderers consume, must name a consumer token that
// actually appears in the renderer source. Adding a new
// measured field without a consumer (or renaming a consumer
// without updating the registry) turns verify red — by
// design: update the registry in the same commit.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const exportSrc = readFileSync(new URL("../client/src/export.ts", import.meta.url), "utf8");
const sharedSrc = readFileSync(new URL("../client/src/clone-shared.ts", import.meta.url), "utf8");

interface RegistryEntry {
  field: string;
  consumerToken: string;
}
const REGISTRY: RegistryEntry[] = [
  // splitMedia.pct/side travel through the draft's own IR
  // fields (applySplitResolution writes them); the renderer
  // reads those fields.
  { field: "splitMedia.pct", consumerToken: "form.ebookMediaPct" },
  { field: "splitMedia.side", consumerToken: "form.ebookMediaSide" },
  // aspect/frameMode/frameAspect are read from the envelope
  // itself in the split-media renderer.
  { field: "splitMedia.aspect", consumerToken: "splitEv?.aspect" },
  { field: "splitMedia.frameMode", consumerToken: "splitEv?.frameMode" },
  { field: "splitMedia.frameAspect", consumerToken: "splitEv?.frameAspect" },
  // Reset 2B item 4: the intro's own split record — pct/side
  // travel through the draft's intro IR fields into the shared
  // split renderer.
  { field: "introSplitMedia.pct", consumerToken: "form.introMediaPct" },
  { field: "introSplitMedia.side", consumerToken: "form.introMediaSide" },
  // Build-36 round, Mục A: split text-column alignment +
  // use-case carousel geometry travel through the draft's IR
  // fields into the shared renderers.
  { field: "introSplitMedia.textVAlign", consumerToken: "form.introTextVAlign" },
  // Handoff 3B: the difference section's measured split and
  // the use-case section's measured padding, same contract.
  { field: "differenceSplitMedia.pct", consumerToken: "form.differenceMediaPct" },
  { field: "differenceSplitMedia.side", consumerToken: "form.differenceMediaSide" },
  { field: "differenceSplitMedia.textVAlign", consumerToken: "form.differenceTextVAlign" },
  { field: "useCaseSectionPad.topPx", consumerToken: "form.useCasePadTopPx" },
  { field: "useCaseSectionPad.bottomPx", consumerToken: "form.useCasePadBottomPx" },
  { field: "useCaseCarousel.slidePct", consumerToken: "form.useCaseSlidePct" },
  { field: "useCaseCarousel.mediaAspect", consumerToken: "form.useCaseMediaAspect" },
  { field: "useCaseCarousel.nav", consumerToken: "form.useCaseNav" },
  // Other measured layout scalars with renderer consumers.
  { field: "ugcPlayPx", consumerToken: "ugcPlayPx" },
  { field: "marqueeFontPx", consumerToken: "marqueeFontPx" },
];

/** The lint's matching rule, shared by the real assertions
 *  and the self-test below: a field is DEAD when its consumer
 *  token does not appear in the renderer source. */
function deadFields(registry: RegistryEntry[], rendererSrc: string): string[] {
  return registry.filter((e) => !rendererSrc.includes(e.consumerToken)).map((e) => e.field);
}

describe("No Dead IR Fields lint", () => {
  test("every registered measured field has a live renderer consumer", () => {
    expect(deadFields(REGISTRY, exportSrc)).toEqual([]);
  });

  test("self-test: a fake observed field nobody reads turns the lint red, and so does a removed consumer", () => {
    // A measured field with a consumer token that exists
    // nowhere must be flagged — this is the exact failure the
    // lint exists to catch (a future field added to the
    // envelope with no renderer consumption).
    const withFake = [...REGISTRY, { field: "splitMedia.fakeObservedField", consumerToken: "__no_renderer_reads_this__" }];
    expect(deadFields(withFake, exportSrc)).toEqual(["splitMedia.fakeObservedField"]);
    // And if a real consumer disappears from the renderer,
    // its field is flagged too.
    const doctored = exportSrc.replaceAll("splitEv?.aspect", "splitEv?.removedAspect");
    expect(deadFields(REGISTRY, doctored)).toEqual(["splitMedia.aspect"]);
  });

  test("the registry covers EVERY key the splitMedia envelope can carry", () => {
    const block = /splitMedia\?: \{([^}]*)\}/.exec(sharedSrc);
    expect(block).not.toBeNull();
    const keys = [...block![1].matchAll(/(\w+)\??:/g)].map((m) => m[1]!);
    const covered = new Set(REGISTRY.filter((e) => e.field.startsWith("splitMedia.")).map((e) => e.field.slice("splitMedia.".length)));
    // provenance/source are metadata about the measurement,
    // not layout values — the renderer is not their consumer.
    const layoutKeys = keys.filter((k) => k !== "provenance" && k !== "source");
    for (const k of layoutKeys) {
      expect(covered.has(k), `splitMedia.${k} is measured but has no registry entry — dead-field risk`).toBe(true);
    }
  });
});
