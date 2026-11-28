# UI & Editor Specifications — full spec

Moved verbatim from `AGENTS.md` §3 during the 2026-11-28 slimming. `AGENTS.md` §3 keeps only the summary; this file is the complete pixel/size spec.

## 3. UI & Editor Specifications

### A. Visual Theme Editor Mode (Shopify OS 2.0 + Polaris)
- **4-Zone Fixed Viewport (`h-screen overflow-hidden`):** Never allow global page scrolling; each pane scrolls independently (`overflow-y-auto`).
  1. **Top Bar (~48px):** Exit/sidebar mode icons (left), template selector (center), Desktop/Mobile container toggle (Mobile = 375px container), Undo/Redo, Save, and Export `.zip` (right).
  2. **Left Sidebar (~270px):** Nested collapsible tree (`Region Group -> Section -> Block -> Sub-block`), active row in `#2563eb` with white text, type icon, truncated label, eye visibility toggle, and `+ Add section` / `+ Add block` triggers.
  3. **Center Canvas (`flex-1`):** Same-document preview — the cloned page renders inside a container in the app's own document through the same renderer as the form live preview (NO iframe; see "Canvas Preview & Asset Path Rules"). Active section/block wrapped in `2px solid #2563eb` outline with a top-left blue label tag.
  4. **Right Inspector (~290px):** Compact typography (`12px-13px`). Dynamically binds to `selectedNodeId` using Polaris controls (Segmented Control, Dropdown, Toggle Switch, Range Slider + `px` input, Color Picker, bottom Accordions).
- **`+ Add Block` Popover:** Anchored floating popover with search/tabs (`Blocks | Apps`) and categorized list on the left, plus a live hover-preview card on the right.

### B. Edit Code Mode (VS Code Web / Monaco Editor)
- Use `@monaco-editor/react` (Light Theme `vs`) inside `h-screen overflow-hidden`:
  1. **Activity Bar (~48px):** Explorer, Search, switch to Visual Editor, and bottom Settings icon.
  2. **Explorer Sidebar (~348px, `#f8f8f8`):** `EXPLORER` header, project title + 4 quick actions, nested Shopify folders (`assets`, `blocks`, `config`, `layout`, `locales`, `sections`, `snippets`, `templates`) with green droplet icons for `.liquid` files, and bottom accordions (`OUTLINE`, `TIMELINE`, `REFERENCES`, `DEPENDENCIES`).
  3. **Main Editor (`flex-1`):** Tab bar with close buttons and `Save` action, breadcrumbs bar (`sections > file.liquid`), and Monaco Editor (`lineNumbers: 'on'`, `folding: true`).
  4. **Bottom Status Bar (~24px):** Project/domain name and error/warning counts (left); `Ln X, Col Y`, `Spaces: 2`, `UTF-8`, `LF`, language mode (right).

---
