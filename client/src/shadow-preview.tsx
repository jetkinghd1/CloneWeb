// In-app preview host (đợt 2, 2026-11-30; light-DOM mount since
// đợt 2 vòng 2, 2026-11-30): the ONE storefront surface for the
// editor canvas and the in-app previews. It mounts the
// renderer's own HTML (buildPreviewBodyHtml — the exact string
// the standalone document carries) into a plain container IN
// THE APP DOCUMENT — no iframe (the four iframe media
// mechanisms that failed in production stay retired) and, since
// vòng 2, NO Shadow DOM either:
//
// Stage 3 on build 17 (draft 93) proved the production shell
// refuses <img> loads of the stored ./blobs media inside a
// shadow tree (editor chip: 3/43 loaded — only the 3 external
// https review images painted; banner and gallery solid black)
// while the SAME ./blobs tokens load fine from light-DOM <img>
// elements in the very same document (dashboard card thumbnail,
// the editor's own left-panel preview). The shadow boundary was
// the only differing variable, so the mount moved to light DOM
// — the architecture the user already confirmed working in
// đợt 1 ("clone okie rồi", 2026-11-26). Media keeps its stored
// relative ./blobs/ paths verbatim (AGENTS.md Canvas rule 2:
// no absolutizing, no data: inlining, no blob: minting).
//
// The component/handle names (ShadowPreviewHost,
// data-csp-shadow-host) are kept from the đợt 2 landing because
// importers, gates and source-pinning tests key on them; only
// the mount changed. Style isolation is now by convention,
// audited 2026-11-30: the renderer's CSS is class/attribute
// scoped throughout (105 selectors on a real draft; the single
// bare-element rule, html{scroll-behavior:smooth}, duplicates
// the app shell's own rule), and the shell's Tailwind v4
// preflight lives in cascade layers, which unlayered storefront
// rules always beat; the selection chrome below is scoped
// under [data-csp-content] so it cannot leak out either.
//
// Updates are per-module: the host diffs the incoming HTML
// against the last APPLIED fresh HTML per [data-csp-module]
// and swaps only changed modules, so typing in the inspector
// does not reset the state (scroll, carousel position, playing
// video) of untouched modules. Swapped subtrees get their
// scoped scripts re-executed and their behaviours re-wired
// (storefront-behaviors.ts); document-level behaviours live in
// one session per content root.

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";
import {
  createBehaviorSession,
  executeScopedScripts,
  type BehaviorSession,
} from "./storefront-behaviors";

export interface ShadowPreviewHandle {
  // The root the storefront tree lives under (a light-DOM
  // container element since vòng 2; a ShadowRoot before).
  rootNode(): HTMLElement | null;
  query(selector: string): Element | null;
  queryAll(selector: string): Element[];
}

interface ShadowPreviewProps {
  html: string;
  mode: "edit" | "preview";
  selectedUnit?: string | null;
  selectedBlock?: string | null;
  getScrollEl?: () => HTMLElement | null;
  className?: string;
  style?: React.CSSProperties;
  hostAttrs?: Record<string, string>;
}

// Environment parity (đợt 2 vòng 2): the renderer was authored
// against a bare UA-default environment — that is what the
// standalone document runs in. Inside the app document the
// shell's LAYERED styles (Tailwind v4 preflight + theme.css's
// @layer base tap-target rule: button min-height 2rem,
// h1–h6/p margin 0, img height auto, controls font inherit…)
// reach every canvas element the renderer leaves unstyled, and
// the freeze gate measured the drift exactly (buy box +68px of
// min-height floors, carousel navs 9px → 32px, feature cells
// −26px where an unstyled h3 lost its UA size). These
// zero-specificity REVERT rules restore the UA value for any
// property the storefront does not set itself: unlayered beats
// layered at any specificity, :where() keeps this rule at
// specificity 0 so the renderer's own rules always win, and
// `revert` discards the shell's author-origin value, leaving
// the UA default — the standalone's environment.
const HOST_CSS_ENV = `
:where([data-csp-content]) :where(*,*::before,*::after){margin:revert;padding:revert;box-sizing:revert;border-width:revert;border-style:revert;border-color:revert}
:where([data-csp-content]) :where(h1,h2,h3,h4,h5,h6){font-size:revert;font-weight:revert}
:where([data-csp-content]) :where(button,[role="button"],select,summary,input,textarea){min-height:revert}
:where([data-csp-content]) :where(button,input,select,textarea,optgroup){font-family:revert;font-size:revert;font-weight:revert;color:revert;background-color:revert;letter-spacing:revert}
:where([data-csp-content]) :where(img,svg,video,canvas,audio,iframe,embed,object){display:revert;vertical-align:revert}
:where([data-csp-content]) :where(img,video){max-width:revert;height:revert}
:where([data-csp-content]) :where(ol,ul,menu){list-style:revert}
:where([data-csp-content]) :where(a){color:revert;text-decoration:revert}
:where([data-csp-content]) :where(table){border-collapse:revert}
:where([data-csp-content]) :where(hr){height:revert}
`;

// Selection chrome follows the shopify-theme-editor-ui spec the
// old same-document canvas used (theme.css): hover = 1px dashed
// guide, selected unit AND selected block = 2px solid #2563eb.
// Scoped under [data-csp-content] — in light DOM an unscoped
// rule would restyle the editor shell too.
const HOST_CSS_EDIT = `
[data-csp-host]{display:block;background:#fff}
${HOST_CSS_ENV}
[data-csp-content] [data-csp-module],[data-csp-content] [data-csp-unit],[data-csp-content] [data-csp-block]{cursor:pointer}
[data-csp-content] [data-csp-module]:hover,[data-csp-content] [data-csp-unit]:hover,[data-csp-content] [data-csp-block]:hover{outline:1px dashed rgba(37,99,235,.75);outline-offset:-1px}
[data-csp-content] .csp-sel-unit,[data-csp-content] .csp-sel-block{outline:2px solid #2563eb!important;outline-offset:-2px}
`;
const HOST_CSS_PREVIEW = `
[data-csp-host]{display:block;background:#fff}
${HOST_CSS_ENV}
[data-csp-content] .csp-sel-unit,[data-csp-content] .csp-sel-block{outline:2px solid #2563eb!important;outline-offset:-2px}
`;

function childKey(el: Element, index: number): string {
  return (
    el.getAttribute("data-csp-module") ??
    `__${el.tagName.toLowerCase()}:${index}`
  );
}

export const ShadowPreviewHost = forwardRef<
  ShadowPreviewHandle,
  ShadowPreviewProps
>(function ShadowPreviewHost(props, ref) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLElement | null>(null);
  const styleRef = useRef<HTMLStyleElement | null>(null);
  const sessionRef = useRef<BehaviorSession | null>(null);
  // Last APPLIED fresh outerHTML per module key + fixed layers,
  // so runtime-mutated live DOM (countdown digits, carousel
  // transforms) never masquerades as a content change.
  const appliedRef = useRef<Map<string, string>>(new Map());
  const appliedFixedRef = useRef<string>("");
  const propsRef = useRef(props);
  propsRef.current = props;

  useImperativeHandle(ref, () => ({
    rootNode: () => contentRef.current,
    query: (sel) => contentRef.current?.querySelector(sel) ?? null,
    queryAll: (sel) =>
      contentRef.current
        ? Array.from(contentRef.current.querySelectorAll(sel))
        : [],
  }));

  function paintSelection(): void {
    const root = contentRef.current;
    if (!root) return;
    root
      .querySelectorAll(".csp-sel-unit,.csp-sel-block")
      .forEach((e) => e.classList.remove("csp-sel-unit", "csp-sel-block"));
    const { selectedUnit, selectedBlock } = propsRef.current;
    const esc = (v: string) =>
      typeof CSS !== "undefined" && CSS.escape ? CSS.escape(v) : v;
    if (selectedBlock) {
      const el = root.querySelector(
        `[data-csp-block="${esc(selectedBlock)}"]`,
      );
      if (el) el.classList.add("csp-sel-block");
    }
    if (selectedUnit) {
      const el =
        root.querySelector(`[data-csp-unit="${esc(selectedUnit)}"]`) ??
        root.querySelector(`[data-csp-module="${esc(selectedUnit)}"]`);
      if (el) el.classList.add("csp-sel-unit");
    }
  }

  // Mount the content container once (light DOM: a style
  // element + a content div as children of the host element;
  // the style element lives OUTSIDE the diffed content so
  // applyHtml's innerHTML resets never wipe it).
  useEffect(() => {
    const host = hostRef.current;
    if (!host || contentRef.current) return;
    const style = document.createElement("style");
    style.setAttribute("data-csp-host-css", "");
    style.textContent =
      propsRef.current.mode === "edit" ? HOST_CSS_EDIT : HOST_CSS_PREVIEW;
    const content = document.createElement("div");
    content.setAttribute("data-csp-content", "");
    host.append(style, content);
    styleRef.current = style;
    contentRef.current = content;
    sessionRef.current = createBehaviorSession(content, {
      scrollEl: () => propsRef.current.getScrollEl?.() ?? null,
    });
    applyHtml(propsRef.current.html, true);
    return () => {
      sessionRef.current?.dispose();
      sessionRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Mode flips only restyle the host CSS.
  useEffect(() => {
    if (styleRef.current) {
      styleRef.current.textContent =
        props.mode === "edit" ? HOST_CSS_EDIT : HOST_CSS_PREVIEW;
    }
  }, [props.mode]);

  function applyHtml(html: string, force = false): void {
    const content = contentRef.current;
    if (!content) return;
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    const nextKids = Array.from(tpl.content.children);
    const liveKids = Array.from(content.children);
    const nextPage = nextKids[0];
    const livePage = liveKids[0];
    const structural =
      force ||
      !nextPage ||
      !livePage ||
      nextPage.children.length !== livePage.children.length ||
      Array.from(nextPage.children).some(
        (el, i) => childKey(el, i) !== childKey(livePage.children[i]!, i),
      );
    if (structural) {
      content.innerHTML = html;
      appliedRef.current = new Map(
        Array.from(content.querySelector(".csp-page")?.children ?? []).map(
          (el, i) => [childKey(el, i), el.outerHTML],
        ),
      );
      appliedFixedRef.current = Array.from(content.children)
        .slice(1)
        .map((el) => el.outerHTML)
        .join("\n");
      executeScopedScripts(content);
      sessionRef.current?.wireSubtree(content);
      paintSelection();
      return;
    }
    // Per-module swap for changed modules only.
    const nextPageKids = Array.from(nextPage.children);
    const livePageKids = Array.from(livePage!.children);
    let swapped = false;
    nextPageKids.forEach((nextEl, i) => {
      const key = childKey(nextEl, i);
      const fresh = nextEl.outerHTML;
      if (appliedRef.current.get(key) === fresh) return;
      const imported = document.importNode(nextEl, true);
      livePageKids[i]!.replaceWith(imported);
      appliedRef.current.set(key, fresh);
      executeScopedScripts(imported);
      swapped = true;
    });
    // Fixed layers (sticky bar, size modal, lightbox) ride
    // outside the page wrapper; swap them as one group.
    const nextFixed = nextKids
      .slice(1)
      .map((el) => el.outerHTML)
      .join("\n");
    if (nextFixed !== appliedFixedRef.current) {
      Array.from(content.children).slice(1).forEach((el) => el.remove());
      nextKids.slice(1).forEach((el) => {
        const imported = document.importNode(el, true);
        content.appendChild(imported);
        executeScopedScripts(imported);
      });
      appliedFixedRef.current = nextFixed;
      swapped = true;
    }
    if (swapped) {
      sessionRef.current?.wireSubtree(content);
      paintSelection();
    }
  }

  useEffect(() => {
    applyHtml(props.html);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.html]);

  useEffect(() => {
    paintSelection();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.selectedUnit, props.selectedBlock]);

  return (
    <div
      ref={hostRef}
      data-csp-host=""
      className={props.className}
      style={props.style}
      {...props.hostAttrs}
    />
  );
});
