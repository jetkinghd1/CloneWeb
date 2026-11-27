---
name: shopify-editor-ui
description: The Shopify Theme Editor UI standard — left tree, right settings panel, dedicated code page, and the {% schema %} model that generates them — for building or restyling any editor interface that should feel like Shopify's (Clone Studio Pro's visual editor follows it). Use when designing an editor/panel UI, adding a settings panel for a section or block, wiring Edit code, or reviewing an editor against the Shopify mould.
---

# Shopify Editor UI — the standard

Distilled from direct reads of the real Shopify Theme Editor (2026-11-26, theme "InsoleAir Landing v3") — three panels read in full (Product media, Disclosures, Hero), the left tree of two templates, and the `{% schema %}` blocks of hero.liquid / header.liquid. Full study notes: `~/workspace/shopify-editor-ui-study-2026-11-26.md`.

## The one idea: the panel is GENERATED from the schema

A Shopify section's settings panel is not hand-built — it is rendered from the `{% schema %}` block at the end of the section's `.liquid` file. Any editor that wants this feel must keep the same single source of truth:

- **`header` entries in the schema = panel GROUP titles.** Groups are separated by hairlines, never boxed in rounded cards.
- **The setting's `type` decides the control:**

  | schema type | control |
  |---|---|
  | `select` with 2–3 options | segmented control |
  | `select` with a long list | dropdown |
  | `checkbox` | toggle switch |
  | `range` | slider + numeric px box (same value, both editable) |
  | `color` | colour picker + hex field + Clear (when transparent is allowed) |
  | `image_picker` / `video` | dashed-border media picker with a Select button (+ pick from extracted / upload / URL) |
  | `url` | link field ("Paste a link or search") |
  | `text` / `textarea` | text field / text area |
  | `link_list` | menu picker |

- **`visible_if` = conditional rows.** A setting with `visible_if` renders only when the named setting holds the required value (e.g. `image_1` shows only when `media_type_1 = image`; the overlay colour shows only when the overlay toggle is on).
- **A section's Preset = its block layout + default values**, applied when the section is added new (hero.liquid ships 3 presets with preset `block_order` + defaults).
- **The code page and the panel are the same truth:** Edit code opens the file whose schema generates the panel; panel edits and code edits must never drift apart.

## Left tree (sections/blocks navigator)

- Three regions, in order: **Header / Template / Footer** — plain small-caps region labels, no boxes.
- Wide, light background, large readable type; labels shown in full (wrapping allowed), **no horizontal scrolling**.
- Section row: chevron (expand) + section icon + name. **The selected row is solid blue with white text.**
- Child blocks indent under their section.
- **"Add block" / "Add section" are text links with ⊕, in-tree at the exact position** where the new item lands (end of the Template region; inside a section for its blocks).
- **No per-row button clutter** (no permanent ↑ ↓ 👁 🗑 on rows). Row actions live behind selection: the row's "…" menu and the floating toolbar. Right-click opens the same menu.
- Reorder is by dragging rows (or the menu's Move up/down).

## Right panel (settings for the selected node)

- **Header:** section/block icon tile + the node's name + a **"…" menu** + a **✕ close** button.
- The "…" menu (read from Hero): **Copy · Duplicate · Rename · Hide · Edit code · Remove**.
- **Body = schema groups:** bold group title, hairline separators, one row per setting: **label left, control right**, control type per the table above.
- Panels close with a **Padding** group (slider + px rows) and a **code entry** (Custom CSS ↔ Edit code).
- Media pickers are dashed-border boxes with a Select button; colour rows carry Clear when the value can be transparent.

## Edit code = a dedicated code PAGE

- Clicking Edit code (panel "…" menu, panel code row, or tree row menu) leaves the editor for a **full code workspace**: a file tree on the left listing the page's sections/blocks as files (`<name>.liquid`), the code on the right with a **Save** button.
- Saving applies the edited code everywhere the generated code applies (canvas, previews, export) through the same override mechanism; **Reset returns to the generated code**.
- Unsaved text survives switching files (per-file drafts).

## Floating selection toolbar (on the preview canvas)

- Names the selected unit and carries its quick actions (move, hide, delete).
- **It must never cover the selected unit's own content:** place it above the unit when there is room, below it when the unit is near the top edge, docked to the visible top only when neither fits — on desktop and mobile alike.
- **No editor-only label is ever painted onto the page content itself** (no name chips overlaid on the canvas rendering).

## Measured panel anatomy (from the three panels read)

- **Product media:** Type segmented Grid/Carousel; Icons dropdown; pagination dropdowns; Aspect ratio dropdown; toggles (constrain height, extend to edge, zoom, video looping, hide unselected variant media); Media fit segmented Cover/Contain; Corner radius slider 0px; Padding 4 sides.
- **Disclosures (accordion block):** Heading text field; Heading preset dropdown; Open-by-default toggle; Icon segmented Caret/Plus; Text color picker; Dividers toggle + divider color; Padding; Remove block at the end.
- **Hero:** Media 1 / Media 2 groups (Type segmented Image/Video + dashed picker), Mobile media toggles, Section link (link field + open-in-new-tab toggle), Layout (Direction segmented, Alignment segmented, Position dropdown, Gap slider 24px, Width segmented Page/Full, Height dropdown), Appearance (Background color = Transparent, overlay toggle + color + Solid/Gradient segmented), Padding Top 100px / Bottom 72px, then Theme Settings + Custom CSS collapsed at the end.
- hero.liquid schema: 36 settings + 9 headers; 8 block types; 3 presets. header.liquid: 50 schema entries, no blocks.

## Applying it (Clone Studio Pro)

- `client/src/settings-schema.ts` is the schema of record: per-node groups (header + settings with id/type/bind/visibleIf), universal groups (Title / Layout / Padding / Code) for every module, and `MODULE_PRESETS` (block layout + defaults per module).
- The right panel renders its universal groups FROM that schema via generic controls; the code page displays the same schema beside the node's code.
- When adding a new section/block type: declare its schema first (groups, types, visible_if, preset) — the panel and code page follow from it. Never hand-build a one-off panel.
