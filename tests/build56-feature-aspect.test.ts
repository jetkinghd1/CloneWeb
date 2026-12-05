import { describe, expect, test } from "bun:test";
import { deriveFeatureMediaAspect } from "../server/src/actions";
import { blankForm } from "../client/src/clone-shared";
import { buildPreviewBodyHtml } from "../client/src/export";

// Build 56 · G-TIERA — the features archetype's media frame
// follows the MEASURED grid aspect, not a hardcoded 4/3.
describe("Build 56 · G-TIERA — deriveFeatureMediaAspect", () => {
  const entry = (sec: string, w: number, h: number, tag = "IMG") =>
    ({ nid: Math.random(), parentNid: 0, tag, cls: "", sec, secSelf: false, rect: [0, 0, w, h] }) as never;

  test("portrait card grid: median aspect 0.8", () => {
    const map = [entry("s-feat", 245, 306), entry("s-feat", 245, 306), entry("s-feat", 245, 306), entry("s-other", 800, 200)];
    expect(deriveFeatureMediaAspect(map as never, "s-feat")).toBe(0.801);
  });
  test("counterfactual landscape grid: 1.5", () => {
    const map = [entry("s-feat", 300, 200), entry("s-feat", 300, 200)];
    expect(deriveFeatureMediaAspect(map as never, "s-feat")).toBe(1.5);
  });
  test("no section / no images: null", () => {
    expect(deriveFeatureMediaAspect([] as never, "s-feat")).toBeNull();
    expect(deriveFeatureMediaAspect([entry("s-feat", 10, 10)] as never, "s-feat")).toBeNull();
    expect(deriveFeatureMediaAspect([entry("s-feat", 245, 306)] as never, undefined)).toBeNull();
  });
});

describe("Build 56 · G-TIERA — features renderer consumes the aspect", () => {
  const formWith = (aspect: number | null) => {
    const form = blankForm();
    form.features = [
      { title: "A", text: "a", image: "https://cdn.example.com/a.jpg", icon: "", iconWidth: 30 },
      { title: "B", text: "b", image: "https://cdn.example.com/b.jpg", icon: "", iconWidth: 30 },
      { title: "C", text: "c", image: "https://cdn.example.com/c.jpg", icon: "", iconWidth: 30 },
    ] as never;
    form.featureMediaAspect = aspect;
    return form;
  };
  test("measured portrait aspect renders 801/1000", () => {
    const html = buildPreviewBodyHtml(formWith(0.801) as never, [{ id: "features", enabled: true }] as never, {} as never);
    expect(html).toContain("aspect-ratio:801/1000");
  });
  test("counterfactual: unmeasured keeps the 4/3 default", () => {
    const html = buildPreviewBodyHtml(formWith(null) as never, [{ id: "features", enabled: true }] as never, {} as never);
    expect(html).toContain("aspect-ratio:4/3");
  });
});
