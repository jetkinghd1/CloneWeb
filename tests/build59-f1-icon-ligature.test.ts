// Build 59 (F1): icon-font ligatures bound as preserved block
// items must render as recreated SVG glyphs, never as the bare
// ligature word. Root cause (draft 207, Stepprs benefit bar):
// the distiller bound <span class="material-symbols-outlined">
// star</span> as a plain "Short text" setting; the substitution
// painted the word "star" in accent color because the clone
// ships no icon font and the span's classes were distilled
// away. The fix types the leaf as an icon at extraction
// (icon: true on the setting) and both renderers substitute
// ligatureIconSvg for icon-typed values.
import { describe, expect, test } from "bun:test";
import { buildPreservedSection } from "../server/src/preservation";
import { preservedSectionHtml, ligatureIconSvg } from "../client/src/export";

const card = (icon: string, title: string, body: string) =>
  `<li class="splide__slide"><div class="icon-bar-card">` +
  `<div class="icon-bar-card__icon"><span class="material-icon material-symbols-outlined filled">\n  ${icon}\n</span></div>` +
  `<div class="multicolumn-card__info"><h3>${title}</h3><div class="rte"><p>${body}</p></div></div>` +
  `</div></li>`;

describe("Build 59 F1 — icon ligature binding", () => {
  const section = buildPreservedSection({
    sectionId: "sec-icons",
    rawHtml:
      `<div class="icon-bar"><ul class="splide__list">` +
      card("star", "Improve Posture", "Proper arch support promotes better spine alignment.") +
      card("bolt", "Boost Performance", "Adds a spring to each step making walking easier.") +
      card("eco", "Plant Based", "Made from renewable plant fibres and recycled foam.") +
      `</ul></div>`,
    sourceOrigin: "https://example.com",
    cssTexts: [],
  });

  test("extraction types the ligature leaf as an icon setting", () => {
    const group = (section.blocks ?? [])[0];
    expect(group).toBeTruthy();
    const iconSetting = (group!.settings ?? []).find((s) => s.icon);
    expect(iconSetting).toBeTruthy();
    const values = (group!.items ?? []).map((it) => it.values[iconSetting!.id]);
    expect(values).toEqual(["star", "bolt", "eco"]);
  });

  test("render substitutes SVG glyphs — no bare ligature words", () => {
    const form = {
      id: "sec-icons",
      regionId: "sec-icons",
      label: "icons",
      order: 0,
      basis: "test",
      html: section.html,
      css: section.css,
      settings: section.settings,
      blocks: section.blocks,
      animations: [],
    } as Parameters<typeof preservedSectionHtml>[0];
    const html = preservedSectionHtml(form);
    expect((html.match(/data-csp-icon="material:/g) ?? []).length).toBe(3);
    for (const w of ["star", "bolt", "eco"]) {
      expect(new RegExp(`>\\s*${w}\\s*<`).test(html)).toBe(false);
      expect(html).toContain(`material:${w}`);
    }
    // Counterfactual: the SAME mechanism renders a name the
    // sample page never used (eco above) — no page-specific
    // patch. A non-icon short text stays plain text:
    expect(html).toContain("Improve Posture");
  });

  test("ligatureIconSvg resolves real Material path data + spark fallback", () => {
    expect(ligatureIconSvg("star")).toContain('viewBox="0 -960 960 960"');
    expect(ligatureIconSvg("not_a_real_icon_name")).toContain('data-csp-icon="material:not_a_real_icon_name"');
  });
});

describe("Build 59 WS2/D1 — icon detection font-family routes (Gemini Q3)", () => {
  const rail = (spanAttrs: string, css: string[]) =>
    buildPreservedSection({
      sectionId: "sec-icons-ff",
      rawHtml:
        `<div class="icon-bar"><ul class="splide__list">` +
        ["star", "bolt", "eco"]
          .map(
            (icon, i) =>
              `<li class="splide__slide"><div class="icon-bar-card">` +
              `<div class="icon-bar-card__icon"><span ${spanAttrs}>${icon}</span></div>` +
              `<div class="multicolumn-card__info"><h3>Title ${i}</h3><div class="rte"><p>Body text number ${i} here.</p></div></div>` +
              `</div></li>`,
          )
          .join("") +
        `</ul></div>`,
      sourceOrigin: "https://example.com",
      cssTexts: css,
    });
  const iconTyped = (sec: ReturnType<typeof rail>) => {
    const group = (sec.blocks ?? [])[0];
    return (group?.settings ?? []).some((s) => s.icon);
  };

  test("custom class bound by section CSS to an icon font-family types the leaf", () => {
    const sec = rail(`class="glyph"`, [
      `.glyph { font-family: "Material Symbols Outlined"; font-size: 24px; }`,
    ]);
    expect(iconTyped(sec)).toBe(true);
  });

  test("inline style font-family (Font Awesome) types the leaf", () => {
    const sec = rail(`style="font-family: 'Font Awesome 6 Free'"`, []);
    expect(iconTyped(sec)).toBe(true);
  });

  test("counterfactual: custom class bound to a TEXT font does NOT type the leaf", () => {
    const sec = rail(`class="glyph"`, [
      `.glyph { font-family: "Helvetica Neue", sans-serif; }`,
    ]);
    expect(iconTyped(sec)).toBe(false);
  });
});
