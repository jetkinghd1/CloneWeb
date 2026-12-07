// Build 62 · WS-B — the icon_bar construct.
//
// Root mechanism (found in WS-A): the extracted icon flag
// died in the formDraftSchema write path (zod strip) — the
// schema fix is pinned in build62-wsa.test.ts. This suite
// pins the construct itself:
// (1) structural measurement on the real Stepprs capture —
// the Difference belt is {cols 4, cardW 245, gap 40,
// glyph 50}, read off geometry, never classes;
// (2) COUNTERFACTUAL: mutate the map (2-per-row, 30px
// glyphs) and the belt follows the mutation;
// (3) the render pin: the belt's CSS pins the recreated
// SVG to the measured glyph box (the clone painted 26px
// against the source's 50px);
// (4) the ligature sweep now covers ANY element carrying
// an icon-font class (the stamp-67 escape was a non-span
// host), preserving its tag.

import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  deriveIconBarBeltsBySection,
  parseVaultPayload,
} from "../server/src/actions";
import { iconBarBeltCss, replaceMaterialLigatures } from "../client/src/export";
import type { GeometryEntry } from "../client/src/parity-probes";

function captureOf(like: string): any {
  const db = new Database("app.db", { readonly: true });
  const row = db
    .query("SELECT payload_json FROM capture_vault WHERE url LIKE ?")
    .get(like) as { payload_json: string };
  db.close();
  return parseVaultPayload(row.payload_json) as any;
}

const DIFF_SEC = "template--30510271594829__e21ff573-e051-4bf7-867b-94765a3b8f11";

describe("Build 62 · WS-B — icon_bar measurement", () => {
  test("real Stepprs capture: the Difference belt is the source formation", () => {
    const payload = captureOf("%stepprs%");
    const belts = deriveIconBarBeltsBySection(payload.elementGeometryMap ?? []);
    const belt = belts.get(DIFF_SEC);
    expect(belt).toEqual({ cols: 4, cardW: 245, gapPx: 40, glyphPx: 50 });
  });

  test("counterfactual: 2-per-row + 30px glyphs in the map → the belt follows", () => {
    const payload = captureOf("%stepprs%");
    const map = structuredClone(payload.elementGeometryMap ?? []) as GeometryEntry[];
    // Move cards 3-4 to a second row and shrink every
    // 50x50 glyph leaf in the Difference section to 30x30.
    const secEntries = map.filter((e) => (e.sec ?? "").includes("e21ff573"));
    const cards = secEntries
      .filter((e) => e.tag === "LI")
      .sort((a, b) => a.rect[0] - b.rect[0]);
    expect(cards.length).toBe(4);
    for (const [i, card] of cards.entries()) {
      if (i >= 2) {
        const dy = 248;
        const dx = -(card.rect[0] - cards[i - 2]!.rect[0]);
        // shift the whole subtree
        const byNid = new Map(map.map((e) => [e.nid, e]));
        const stack = [card];
        while (stack.length) {
          const cur = stack.pop()!;
          cur.rect = [cur.rect[0] + dx, cur.rect[1] + dy, cur.rect[2], cur.rect[3]];
          for (const e of map) if (e.parentNid === cur.nid) stack.push(e);
          void byNid;
        }
      }
    }
    for (const e of secEntries) {
      if (e.rect[2] === 50 && e.rect[3] === 50) e.rect = [e.rect[0], e.rect[1], 30, 30];
    }
    const belts = deriveIconBarBeltsBySection(map);
    const belt = belts.get(DIFF_SEC);
    expect(belt?.cols).toBe(2);
    expect(belt?.glyphPx).toBe(30);
  });

  test("no signature → no belt (a plain prose section measures nothing)", () => {
    const payload = captureOf("%stepprs%");
    const belts = deriveIconBarBeltsBySection(payload.elementGeometryMap ?? []);
    for (const [sec] of belts) {
      expect(sec).not.toContain("rich_text");
    }
  });
});

describe("Build 62 · WS-B — glyph pin + ligature sweep", () => {
  test("iconBarBeltCss pins the measured glyph box — the value comes from the belt, never a constant", () => {
    const css = iconBarBeltCss("csp-sec-x", {
      iconBarBelt: { cols: 4, cardW: 245, gapPx: 40, glyphPx: 50 },
    } as never);
    expect(css).toContain("width:50px;height:50px");
    const mutated = iconBarBeltCss("csp-sec-x", {
      iconBarBelt: { cols: 2, cardW: 300, gapPx: 16, glyphPx: 33 },
    } as never);
    expect(mutated).toContain("width:33px;height:33px");
    expect(iconBarBeltCss("csp-sec-x", {} as never)).toBe("");
  });

  test("the class-rule sweep covers a DIV host and preserves its tag", () => {
    const html = `<div class="material-symbols-outlined">health_and_safety</div>`;
    const out = replaceMaterialLigatures(html);
    expect(out).toContain("<div");
    expect(out).toContain('data-csp-icon="material:health_and_safety"');
    expect(out).not.toContain(">health_and_safety<");
  });
});
