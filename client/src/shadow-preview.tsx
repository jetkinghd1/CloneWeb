// ShadowPreviewHost (đợt 2, 2026-11-30): the ONE storefront
// surface for the editor canvas and the in-app previews. It
// mounts the renderer's own HTML (buildPreviewBodyHtml — the
// exact string the standalone document carries) into an OPEN
// Shadow DOM in the SAME document: not an iframe (the four
// iframe media mechanisms that failed in production are not
// involved — media keeps its relative ./blobs/ paths and
// resolves against the app document, exactly as the old
// same-document canvas did), while the shadow boundary keeps
// the storefront's styles and the editor shell's styles from
// ever leaking into each other.
//
// Updates are per-module: the host diffs the incoming HTML
// against the last APPLIED fresh HTML per [data-csp-module]
// and swaps only changed modules, so typing in the inspector
// does not reset the state (scroll, carousel position, playing
// video) of untouched modules. Swapped subtrees get their
// scoped scripts re-executed and their behaviours re-wired
// (storefront-behaviors.ts); document-level behaviours live in
// one session per shadow root.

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
  shadowRoot(): ShadowRoot | null;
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

// Selection chrome follows the shopify-theme-editor-ui spec the
// old same-document canvas used (theme.css): hover = 1px dashed
// guide, selected unit AND selected block = 2px solid #2563eb.
const HOST_CSS_EDIT = `
:host{display:block;background:#fff}
[data-csp-module],[data-csp-unit],[data-csp-block]{cursor:pointer}
[data-csp-module]:hover,[data-csp-unit]:hover,[data-csp-block]:hover{outline:1px dashed rgba(37,99,235,.75);outline-offset:-1px}
.csp-sel-unit,.csp-sel-block{outline:2px solid #2563eb!important;outline-offset:-2px}
`;
const HOST_CSS_PREVIEW = `
:host{display:block;background:#fff}
.csp-sel-unit,.csp-sel-block{outline:2px solid #2563eb!important;outline-offset:-2px}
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
  const shadowRef = useRef<ShadowRoot | null>(null);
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
    shadowRoot: () => shadowRef.current,
    query: (sel) => shadowRef.current?.querySelector(sel) ?? null,
    queryAll: (sel) =>
      shadowRef.current ? Array.from(shadowRef.current.querySelectorAll(sel)) : [],
  }));

  function paintSelection(): void {
    const shadow = shadowRef.current;
    if (!shadow) return;
    shadow
      .querySelectorAll(".csp-sel-unit,.csp-sel-block")
      .forEach((e) => e.classList.remove("csp-sel-unit", "csp-sel-block"));
    const { selectedUnit, selectedBlock } = propsRef.current;
    const esc = (v: string) =>
      typeof CSS !== "undefined" && CSS.escape ? CSS.escape(v) : v;
    if (selectedBlock) {
      const el = shadow.querySelector(
        `[data-csp-block="${esc(selectedBlock)}"]`,
      );
      if (el) el.classList.add("csp-sel-block");
    }
    if (selectedUnit) {
      const el =
        shadow.querySelector(`[data-csp-unit="${esc(selectedUnit)}"]`) ??
        shadow.querySelector(`[data-csp-module="${esc(selectedUnit)}"]`);
      if (el) el.classList.add("csp-sel-unit");
    }
  }

  // Mount the shadow tree once.
  useEffect(() => {
    const host = hostRef.current;
    if (!host || shadowRef.current) return;
    const shadow = host.attachShadow({ mode: "open" });
    shadowRef.current = shadow;
    const style = document.createElement("style");
    style.setAttribute("data-csp-host-css", "");
    style.textContent =
      propsRef.current.mode === "edit" ? HOST_CSS_EDIT : HOST_CSS_PREVIEW;
    const content = document.createElement("div");
    content.setAttribute("data-csp-content", "");
    shadow.append(style, content);
    styleRef.current = style;
    contentRef.current = content;
    sessionRef.current = createBehaviorSession(shadow, {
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
    const shadow = shadowRef.current;
    if (!content || !shadow) return;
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
      sessionRef.current?.wireSubtree(shadow);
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
      sessionRef.current?.wireSubtree(shadow);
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
      className={props.className}
      style={props.style}
      {...props.hostAttrs}
    />
  );
});
