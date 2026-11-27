// The Edit code page, rebuilt to the measured Shopify code
// editor (study file, corrected 2026-11-26 on hero.liquid):
// a 48px Activity Bar (Explorer / Search / back to the Visual
// Editor, Settings at the bottom), a ~348px Explorer on #f8f8f8
// (EXPLORER caption, the clone's UPPERCASE name, the 8 theme
// folders, ~22px rows at 13px, ~8px/level indent, chevron-only
// folders, green .liquid / yellow "{}" .json file icons, the
// selected file on a pale blue-grey full row, OUTLINE / TIMELINE
// / REFERENCES / DEPENDENCIES accordions at the bottom), a 35px
// title bar whose centred pill carries the theme name, a 35px
// tab bar (open-file tabs, TEXT Save at the right that lights up
// when the file is dirty, Split Editor, "..."), a 30px
// breadcrumb, and a REAL Monaco editor (bundled locally via
// monaco-setup — no CDN) with line numbers, folding and the
// measured token colours, minimap OFF. The 24px status bar
// carries ">< domain" + ⊗/⚠ counts on the left and the live
// Ln/Col, Spaces: 2, UTF-8, LF, the file's language label and
// Layout: US on the right.
//
// Code data is the SAME store as before: the caller passes
// seedFor/originalFor over form.codeOverrides and Save/Reset go
// through the caller's handlers, so the canvas, previews and the
// export honour saved code exactly as they did. If Monaco cannot
// load, the page falls back to the previous textarea reader WITH
// a visible warning banner and a retry button — never silently.

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { CloneForm } from "./clone-shared";
import type { MonacoEditorInstance } from "./monaco-setup";

// --- code file mapping ------------------------------------------------
// A clone node maps to a theme file the way Shopify maps it:
// blocks (any node inside a section) live in blocks/, sections in
// sections/. Two system files complete the tree (settings_data
// view-only; the product template editable — two-way sync):
// templates/product.json (the real exported template) and
// config/settings_data.json (the clone's store settings). Files
// the user creates on this page get "file:<folder>/<name>"
// nodeIds and persist through codeOverrides like any other file.
export function codeFileForNode(nodeId: string): {
  folder: string;
  file: string;
} {
  if (nodeId === "__template__")
    return { folder: "templates", file: "product.json" };
  if (nodeId === "__settings__")
    return { folder: "config", file: "settings_data.json" };
  if (nodeId.startsWith("file:")) {
    const path = nodeId.slice("file:".length);
    const slash = path.indexOf("/");
    if (slash > 0)
      return { folder: path.slice(0, slash), file: path.slice(slash + 1) };
    return { folder: "snippets", file: path };
  }
  return {
    folder: nodeId.includes(":") ? "blocks" : "sections",
    file: `${nodeId.replace(/:/g, "-")}.liquid`,
  };
}
export const CODE_FOLDERS = [
  "assets",
  "blocks",
  "config",
  "layout",
  "locales",
  "sections",
  "snippets",
  "templates",
];

// Real problem count for the status bar: the {% schema %} JSON
// must parse and every Liquid block tag must close.
export function codeProblems(text: string): {
  errors: number;
  warnings: number;
} {
  let errors = 0;
  const schemaMatch = text.match(
    /\{%-?\s*schema\s*-?%\}([\s\S]*?)\{%-?\s*endschema\s*-?%\}/,
  );
  if (schemaMatch?.[1]) {
    try {
      JSON.parse(schemaMatch[1]);
    } catch {
      errors += 1;
    }
  }
  const stack: string[] = [];
  const tagRe =
    /\{%-?\s*(if|for|unless|case|form|capture|raw|style|javascript|paginate|tablerow|endif|endfor|endunless|endcase|endform|endcapture|endraw|endstyle|endjavascript|endpaginate|endtablerow)\b/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(text)) !== null) {
    const tag = m[1] ?? "";
    if (tag.startsWith("end")) {
      if (stack.pop() !== tag.slice(3)) errors += 1;
    } else {
      stack.push(tag);
    }
  }
  errors += stack.length;
  return { errors, warnings: 0 };
}

const HL_KEYWORDS = new Set([
  "if", "elsif", "else", "endif", "for", "endfor", "in", "unless",
  "endunless", "case", "when", "endcase", "and", "or", "not",
  "contains", "assign", "capture", "endcapture", "render", "include",
  "form", "endform", "raw", "endraw", "schema", "endschema", "style",
  "endstyle", "javascript", "endjavascript", "paginate",
  "endpaginate", "tablerow", "endtablerow", "break", "continue",
  "cycle", "liquid", "true", "false", "nil", "null", "blank", "empty",
]);
function escHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
function hlLiquidInner(inner: string): string {
  return inner
    .split(/('[^']*'|"[^"]*")/g)
    .map((part) => {
      if (/^['"]/.test(part))
        return `<span style="color:#a31515">${escHtml(part)}</span>`;
      return escHtml(part)
        .split(/(\s+|[|:,().[\]])/g)
        .map((tok) => {
          if (HL_KEYWORDS.has(tok))
            return `<span style="color:#0550ae">${tok}</span>`;
          if (/^[a-zA-Z][\w-]*$/.test(tok))
            return `<span style="color:#bc4c00">${tok}</span>`;
          if (/^[\s|:,().[\]]+$/.test(tok))
            return `<span style="color:#57606a">${tok}</span>`;
          return tok;
        })
        .join("");
    })
    .join("");
}
// Syntax highlighting for the FALLBACK reader only (Monaco is the
// real editor): escaped token by token over the raw code.
export function highlightLiquid(code: string): string {
  const tokenRe =
    /(\{%-?[\s\S]*?-?%\}|\{\{-?[\s\S]*?-?\}\}|<!--[\s\S]*?-->|<\/?[a-zA-Z][^>\n]*>|"[^"\n]*"(?=\s*:)|"[^"\n]*"|'[^'\n]*')/g;
  let out = "";
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(code)) !== null) {
    out += escHtml(code.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith("{%") || tok.startsWith("{{")) {
      const open = tok.startsWith("{%") ? "{%" : "{{";
      const close = tok.startsWith("{%") ? "%}" : "}}";
      const inner = tok.slice(2, tok.length - 2);
      out += `<span style="color:#57606a">${open}</span>${hlLiquidInner(inner)}<span style="color:#57606a">${close}</span>`;
    } else if (tok.startsWith("<!--")) {
      out += `<span style="color:#6a737d;font-style:italic">${escHtml(tok)}</span>`;
    } else if (tok.startsWith("<")) {
      const tagM = tok.match(/^(<\/?)([a-zA-Z][\w-]*)/);
      if (tagM) {
        const rest = tok.slice(tagM[0].length);
        out += `<span style="color:#57606a">${escHtml(tagM[1] ?? "")}</span><span style="color:#0550ae">${escHtml(tagM[2] ?? "")}</span>${escHtml(rest).replace(/(&quot;|")([^"&]*)(")/g, '<span style="color:#a31515">"$2"</span>')}`;
      } else {
        out += escHtml(tok);
      }
    } else if (/^"[^"]*"$/.test(tok)) {
      const isKey = /^\s*:/.test(code.slice(m.index + tok.length));
      out += `<span style="color:${isKey ? "#0550ae" : "#a31515"}">${escHtml(tok)}</span>`;
    } else {
      out += `<span style="color:#a31515">${escHtml(tok)}</span>`;
    }
    last = m.index + tok.length;
  }
  out += escHtml(code.slice(last));
  return out;
}

// --- the page ---------------------------------------------------------

export interface CodePageFile {
  nodeId: string;
  label: string;
}

export interface CodeEditorPageProps {
  form: CloneForm;
  files: CodePageFile[];
  activeNodeId: string;
  codeText: string;
  codeSaved: boolean;
  caret: { ln: number; col: number };
  drafts: Record<string, string>;
  seedFor: (nodeId: string) => string;
  originalFor: (nodeId: string) => string;
  onTextChange: (text: string) => void;
  onCaretChange: (ln: number, col: number) => void;
  onSwitchFile: (nodeId: string, label: string) => void;
  onSave: () => void;
  onReset: () => void;
  onClose: () => void;
  onCreateFile: (folder: string, name: string) => void;
}

type MonacoModule = typeof import("./monaco-setup");

function FileGlyph({ file }: { file: string }) {
  if (file.endsWith(".json")) {
    return (
      <span
        aria-hidden="true"
        className="flex w-4 shrink-0 items-center justify-center text-[10px] font-bold text-[#a67c00]"
      >
        {"{}"}
      </span>
    );
  }
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      className="h-4 w-4 shrink-0 text-[#3d9a50]"
      fill="currentColor"
    >
      <path d="M8 1.5 3.8 8.1a4.9 4.9 0 1 0 8.4 0L8 1.5Zm0 11.7a3.2 3.2 0 0 1-3.2-3.2c0-.4.1-.8.2-1.1L8 11l2.9 2c.2.3.3.7.3 1.1A3.2 3.2 0 0 1 8 13.2Z" opacity=".9" />
    </svg>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 10 10"
      aria-hidden="true"
      className={`h-[10px] w-[10px] shrink-0 text-[#8a8f98] transition-transform ${open ? "rotate-90" : ""}`}
      fill="currentColor"
    >
      <path d="M3 1.5 6.5 5 3 8.5z" />
    </svg>
  );
}

function downloadTextFile(name: string, text: string) {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function CodeEditorPage(props: CodeEditorPageProps) {
  const { form, files, activeNodeId } = props;
  const activeCf = codeFileForNode(activeNodeId);
  // Only the store-settings file stays view-only: the product
  // template JSON is EDITABLE — saving it applies its section
  // order / blocks back onto the visual editor (two-way sync).
  const viewOnly = activeNodeId === "__settings__";
  const problems = codeProblems(props.codeText);
  const cloneName = (
    form.brand ||
    form.productName ||
    "Clone"
  ).toUpperCase();
  const sourceHost = (() => {
    try {
      return new URL(form.sourceUrl).host;
    } catch {
      return "";
    }
  })();

  const byFolder = useMemo(() => {
    const map = new Map<string, CodePageFile[]>();
    for (const f of files) {
      const folder = codeFileForNode(f.nodeId).folder;
      map.set(folder, [...(map.get(folder) ?? []), f]);
    }
    return map;
  }, [files]);
  const folderNames = useMemo(() => {
    const extra = [...byFolder.keys()].filter(
      (f) => !CODE_FOLDERS.includes(f),
    );
    return [...CODE_FOLDERS, ...extra];
  }, [byFolder]);

  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [extraFolders, setExtraFolders] = useState<string[]>([]);
  const [selectedFolder, setSelectedFolder] = useState(
    activeCf.folder,
  );
  const [creating, setCreating] = useState<"file" | "folder" | null>(
    null,
  );
  const [createName, setCreateName] = useState("");
  const [sidebarMode, setSidebarMode] = useState<"explorer" | "search">(
    "explorer",
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [tabs, setTabs] = useState<string[]>([activeNodeId]);
  const [split, setSplit] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [gearOpen, setGearOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [wrap, setWrap] = useState(false);
  const [minimap, setMinimap] = useState(false);
  const [fontSize, setFontSize] = useState(14);
  const [openAccordions, setOpenAccordions] = useState<Set<string>>(
    new Set(),
  );
  const editorRef = useRef<MonacoEditorInstance | null>(null);

  useEffect(() => {
    setTabs((t) => (t.includes(activeNodeId) ? t : [...t, activeNodeId]));
  }, [activeNodeId]);

  const allFolders = useMemo(
    () => [...folderNames, ...extraFolders.filter((f) => !folderNames.includes(f))],
    [folderNames, extraFolders],
  );

  const dirtyOf = (nodeId: string): boolean =>
    nodeId === activeNodeId
      ? props.codeText !== props.seedFor(nodeId)
      : props.drafts[nodeId] !== undefined &&
        props.drafts[nodeId] !== props.seedFor(nodeId);
  const activeDirty = dirtyOf(activeNodeId);

  const labelOf = (nodeId: string): string =>
    files.find((f) => f.nodeId === nodeId)?.label ??
    codeFileForNode(nodeId).file;

  const closeTab = (nodeId: string) => {
    const next = tabs.filter((t) => t !== nodeId);
    if (next.length === 0) {
      props.onClose();
      return;
    }
    setTabs(next);
    if (nodeId === activeNodeId) {
      const neighbour = next[Math.min(tabs.indexOf(nodeId), next.length - 1)] ?? next[0];
      if (neighbour) props.onSwitchFile(neighbour, labelOf(neighbour));
    }
  };

  const commitCreate = () => {
    const raw = createName.trim().toLowerCase().replace(/\s+/g, "-");
    if (!raw) {
      setCreating(null);
      return;
    }
    if (creating === "folder") {
      const name = raw.replace(/[^a-z0-9-_]/g, "");
      if (name) {
        setExtraFolders((f) => (f.includes(name) ? f : [...f, name]));
        setSelectedFolder(name);
        setCollapsed((c) => {
          const n = new Set(c);
          n.delete(name);
          return n;
        });
      }
    } else {
      const name = raw.endsWith(".liquid") ? raw : `${raw}.liquid`;
      props.onCreateFile(selectedFolder, name);
    }
    setCreateName("");
    setCreating(null);
  };

  // Monaco loading: dynamic import, a visible loading state, and
  // a LOUD fallback (banner + retry) if it cannot load.
  const [monacoMod, setMonacoMod] = useState<MonacoModule | null>(null);
  const [monacoFailed, setMonacoFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    let loaded = false;
    import("./monaco-setup")
      .then((m) => {
        loaded = true;
        if (alive) {
          m.ensureMonacoConfigured();
          setMonacoMod(m);
        }
      })
      .catch(() => {
        if (alive) setMonacoFailed(true);
      });
    const t = setTimeout(() => {
      if (alive && !loaded) setMonacoFailed(true);
    }, 9000);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [attempt]);

  const outline = useMemo(() => {
    const lines = props.codeText.split("\n");
    const items: { label: string; line: number }[] = [];
    lines.forEach((ln, i) => {
      const tag = ln.match(
        /\{%-?\s*(if|for|unless|case|form|capture|schema|comment|paginate|tablerow)\b/,
      );
      if (tag) items.push({ label: `{% ${tag[1]} %}`, line: i + 1 });
      const key = ln.match(/^ {2}"([^"]+)":/);
      if (key && activeCf.file.endsWith(".json"))
        items.push({ label: key[1] ?? "", line: i + 1 });
    });
    return items.slice(0, 60);
  }, [props.codeText, activeCf.file]);

  const dependencies = useMemo(() => {
    const found = new Set<string>();
    for (const m of props.codeText.matchAll(
      /\{%-?\s*(?:render|section|include)\s+'([^']+)'/g,
    )) {
      if (m[1]) found.add(m[1]);
    }
    return [...found];
  }, [props.codeText]);

  const references = useMemo(() => {
    const stem = activeCf.file.replace(/\.(liquid|json)$/, "");
    return files.filter((f) => {
      if (f.nodeId === activeNodeId) return false;
      const text =
        f.nodeId === activeNodeId
          ? props.codeText
          : (props.drafts[f.nodeId] ?? props.seedFor(f.nodeId));
      return text.includes(`'${stem}'`) || text.includes(stem);
    });
  }, [files, activeNodeId, activeCf.file, props]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const out: { file: CodePageFile; snippet: string }[] = [];
    for (const f of files) {
      const cf = codeFileForNode(f.nodeId);
      const text =
        f.nodeId === activeNodeId
          ? props.codeText
          : (props.drafts[f.nodeId] ?? props.seedFor(f.nodeId));
      const line = text
        .split("\n")
        .find((ln) => ln.toLowerCase().includes(q));
      if (cf.file.toLowerCase().includes(q) || line) {
        out.push({ file: f, snippet: (line ?? "").trim().slice(0, 90) });
      }
    }
    return out.slice(0, 40);
  }, [searchQuery, files, activeNodeId, props]);

  const toggleAccordion = (name: string) =>
    setOpenAccordions((s) => {
      const n = new Set(s);
      if (n.has(name)) n.delete(name);
      else n.add(name);
      return n;
    });

  const accordion = (name: string, body: ReactNode) => (
    <div key={name} className="border-t border-[#e3e6e9]">
      <button
        type="button"
        aria-expanded={openAccordions.has(name)}
        onClick={() => toggleAccordion(name)}
        className="flex w-full items-center gap-1.5 px-3 py-[7px] text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-[#454f5b] hover:bg-[#f0f1f2]"
      >
        <Chevron open={openAccordions.has(name)} />
        {name}
      </button>
      {openAccordions.has(name) && (
        <div className="max-h-[180px] overflow-y-auto px-3 pb-2 text-[12px] leading-relaxed text-[#454f5b]">
          {body}
        </div>
      )}
    </div>
  );

  const activityBtn = (
    mode: "explorer" | "search" | "visual" | "settings",
    label: string,
    path: ReactNode,
    onClick: () => void,
    active = false,
  ) => (
    <button
      key={mode}
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active || undefined}
      onClick={onClick}
      className={`relative flex h-11 w-12 items-center justify-center transition ${
        active ? "text-[#202223]" : "text-[#8a8f98] hover:text-[#454f5b]"
      }`}
    >
      {active && (
        <span className="absolute left-0 top-1/2 h-6 w-[2px] -translate-y-1/2 bg-[#202223]" />
      )}
      {path}
    </button>
  );

  return (
    <div className="fixed inset-0 z-[90] flex flex-col bg-white text-[#202223]">
      <div className="flex min-h-0 flex-1">
        {/* Activity Bar — 48px */}
        <div className="relative flex w-12 shrink-0 flex-col items-center border-r border-[#e3e6e9] bg-[#f6f6f7] py-1">
          {activityBtn(
            "explorer",
            "Explorer — cây file",
            <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M13 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9z" /><path d="M13 3v6h6" /></svg>,
            () => setSidebarMode("explorer"),
            sidebarMode === "explorer",
          )}
          {activityBtn(
            "search",
            "Tìm trong code",
            <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth="1.7"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.8-3.8" /></svg>,
            () => setSidebarMode("search"),
            sidebarMode === "search",
          )}
          {activityBtn(
            "visual",
            "Quay về Visual Editor",
            <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M9 9v11" /></svg>,
            props.onClose,
          )}
          <div className="mt-auto relative">
            {activityBtn(
              "settings",
              "Cài đặt trình sửa code",
              <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth="1.7"><circle cx="12" cy="12" r="3.2" /><path d="M19 12a7 7 0 0 0-.14-1.4l2.1-1.63-2-3.46-2.49 1a7 7 0 0 0-2.42-1.4L13.66 2.6h-3.32l-.39 2.51a7 7 0 0 0-2.42 1.4l-2.49-1-2 3.46 2.1 1.63a7 7 0 0 0 0 2.8l-2.1 1.63 2 3.46 2.49-1a7 7 0 0 0 2.42 1.4l.39 2.51h3.32l.39-2.51a7 7 0 0 0 2.42-1.4l2.49 1 2-3.46-2.1-1.63c.1-.45.14-.92.14-1.4Z" /></svg>,
              () => setGearOpen((g) => !g),
              gearOpen,
            )}
            {gearOpen && (
              <div className="absolute bottom-1 left-[52px] z-20 w-[220px] rounded-md border border-[#d2d5d9] bg-white p-3 shadow-xl">
                <p className="pb-2 text-[12px] font-semibold">Cài đặt trình sửa</p>
                <label className="flex items-center justify-between py-1 text-[12.5px]">
                  Xuống dòng tự động (wrap)
                  <input type="checkbox" checked={wrap} onChange={(e) => setWrap(e.target.checked)} aria-label="Bật xuống dòng tự động" />
                </label>
                <label className="flex items-center justify-between py-1 text-[12.5px]">
                  Minimap
                  <input type="checkbox" checked={minimap} onChange={(e) => setMinimap(e.target.checked)} aria-label="Bật minimap" />
                </label>
                <label className="flex items-center justify-between py-1 text-[12.5px]">
                  Cỡ chữ code
                  <select aria-label="Cỡ chữ code" value={fontSize} onChange={(e) => setFontSize(Number(e.target.value))} className="border border-[#d2d5d9] rounded px-1 py-0.5">
                    <option value={13}>13px</option>
                    <option value={14}>14px</option>
                    <option value={15}>15px</option>
                  </select>
                </label>
                <button type="button" onClick={() => setGearOpen(false)} className="mt-2 w-full rounded bg-[#f0f1f2] py-1 text-[12.5px] hover:bg-[#e3e6e9]">Đóng</button>
              </div>
            )}
          </div>
        </div>

        {/* Right of the activity bar: title bar + content row */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Title bar — 35px, centred pill with the theme name */}
          <div className="relative flex h-[35px] shrink-0 items-center border-b border-[#e3e6e9] bg-white px-3">
            <span className="text-[12px] text-[#8a8f98]">{activeCf.folder} / {activeCf.file}</span>
            <span className="absolute left-1/2 top-1/2 max-w-[46%] -translate-x-1/2 -translate-y-1/2 truncate rounded-full bg-[#f0f1f2] px-4 py-[3px] text-[12.5px] text-[#454f5b]">
              {cloneName}
            </span>
            <span className="ml-auto text-[12px]">
              {props.codeSaved && (
                <span role="status" className="font-semibold text-[#008060]">
                  Đã lưu ✓
                </span>
              )}
            </span>
          </div>

          <div className="flex min-h-0 flex-1">
            {/* Explorer / Search sidebar — 348px */}
            <div className="flex w-[348px] shrink-0 flex-col border-r border-[#e3e6e9] bg-[#f8f8f8] max-md:hidden">
              {sidebarMode === "search" ? (
                <>
                  <p className="px-4 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#6d7175]">
                    Search
                  </p>
                  <div className="px-3 pb-2">
                    <input
                      aria-label="Tìm trong các file code"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Tìm theo tên file hoặc nội dung…"
                      className="w-full rounded border border-[#d2d5d9] bg-white px-2 py-1.5 text-[13px] focus:outline-none focus:ring-1 focus:ring-[#2563eb]"
                    />
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto pb-2">
                    {searchQuery.trim() && searchResults.length === 0 && (
                      <p className="px-4 text-[12.5px] text-[#6d7175]">Không file nào khớp.</p>
                    )}
                    {searchResults.map(({ file: f, snippet }) => {
                      const cf = codeFileForNode(f.nodeId);
                      return (
                        <button
                          key={f.nodeId}
                          type="button"
                          onClick={() => props.onSwitchFile(f.nodeId, f.label)}
                          className="block w-full px-4 py-1 text-left hover:bg-[#eef1f4]"
                        >
                          <span className="block truncate text-[13px] text-[#202223]">{cf.folder}/{cf.file}</span>
                          {snippet && <span className="block truncate font-mono text-[11.5px] text-[#8a8f98]">{snippet}</span>}
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : (
                <>
                  <p className="px-4 pb-0.5 pt-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#6d7175]">
                    EXPLORER
                  </p>
                  <div className="flex items-center gap-0.5 px-3 pb-1">
                    <span className="min-w-0 flex-1 truncate text-[15px] font-bold uppercase text-[#202223]">
                      {cloneName}
                    </span>
                    {(
                      [
                        ["New File", "M4 20h16M6 16.5V12l8.5-8.5a2.1 2.1 0 0 1 3 3L9 15z"],
                        ["New Folder", "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"],
                        ["Refresh", "M20 12a8 8 0 1 1-2.34-5.66M20 3v4h-4"],
                        ["Collapse All", "m7 9 5 5 5-5M7 4l5 5 5-5"],
                      ] as const
                    ).map(([label, d]) => (
                      <button
                        key={label}
                        type="button"
                        aria-label={label === "New File" ? `Tạo file mới trong thư mục ${selectedFolder}` : label === "New Folder" ? "Tạo thư mục mới" : label === "Refresh" ? "Làm mới cây file" : "Thu gọn mọi thư mục"}
                        title={label}
                        onClick={() => {
                          if (label === "New File") { setCreating("file"); setCreateName(""); }
                          else if (label === "New Folder") { setCreating("folder"); setCreateName(""); }
                          else if (label === "Refresh") { setCollapsed(new Set()); setSearchQuery(""); }
                          else setCollapsed(new Set(allFolders));
                        }}
                        className="flex h-6 w-6 items-center justify-center rounded text-[#6d7175] hover:bg-[#e3e6e9] hover:text-[#202223]"
                      >
                        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
                      </button>
                    ))}
                  </div>
                  {creating && (
                    <div className="px-3 pb-1.5">
                      <input
                        autoFocus
                        aria-label={creating === "file" ? "Tên file mới" : "Tên thư mục mới"}
                        value={createName}
                        onChange={(e) => setCreateName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") commitCreate();
                          if (e.key === "Escape") setCreating(null);
                        }}
                        onBlur={() => setCreating(null)}
                        placeholder={creating === "file" ? `ten-file.liquid — vào ${selectedFolder}/` : "ten-thu-muc"}
                        className="w-full rounded border border-[#2563eb] bg-white px-2 py-1 text-[13px] focus:outline-none"
                      />
                    </div>
                  )}
                  <div className="min-h-0 flex-1 overflow-y-auto pb-1">
                    {allFolders.map((folder) => {
                      const isOpen = !collapsed.has(folder);
                      const folderFiles = byFolder.get(folder) ?? [];
                      return (
                        <div key={folder}>
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            onClick={() => {
                              setSelectedFolder(folder);
                              setCollapsed((c) => {
                                const n = new Set(c);
                                if (n.has(folder)) n.delete(folder);
                                else n.add(folder);
                                return n;
                              });
                            }}
                            className={`flex h-[26px] w-full items-center gap-1 pl-2 pr-2 text-left text-[15px] font-semibold ${selectedFolder === folder ? "text-[#202223]" : "text-[#454f5b]"} hover:bg-[#eef1f4]`}
                          >
                            <Chevron open={isOpen} />
                            <span className="truncate">{folder}</span>
                          </button>
                          {isOpen && (
                            <div className="ml-[17px] border-l border-[#e3e6e9]">
                              {folderFiles.map((f) => {
                                const fcf = codeFileForNode(f.nodeId);
                                const active = f.nodeId === activeNodeId;
                                return (
                                  <button
                                    key={f.nodeId}
                                    type="button"
                                    title={`${fcf.folder}/${fcf.file}`}
                                    aria-label={`Mở file ${fcf.file} (${f.label})`}
                                    aria-current={active || undefined}
                                    onClick={() => props.onSwitchFile(f.nodeId, f.label)}
                                    className={`flex h-[26px] w-full items-center gap-1.5 pl-2 pr-2 text-left text-[15px] font-semibold transition ${
                                      active ? "bg-[#e8eef4] text-[#202223]" : "text-[#454f5b] hover:bg-[#eef1f4]"
                                    }`}
                                  >
                                    <FileGlyph file={fcf.file} />
                                    <span className="min-w-0 flex-1 truncate">{fcf.file}</span>
                                    {dirtyOf(f.nodeId) ? (
                                      <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-[#e4571d]" />
                                    ) : form.codeOverrides?.[f.nodeId] ? (
                                      <span aria-hidden="true" className="shrink-0 text-[11px] text-[#b7791f]">✎</span>
                                    ) : null}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <div className="shrink-0">
                    {accordion("OUTLINE",
                      outline.length === 0 ? (
                        <p>File này không có khối Liquid/JSON nào để mục lục.</p>
                      ) : (
                        <ul>
                          {outline.map((o) => (
                            <li key={`${o.line}-${o.label}`}>
                              <button
                                type="button"
                                onClick={() => {
                                  const ed = editorRef.current;
                                  if (ed) {
                                    ed.revealLineInCenter(o.line);
                                    ed.setPosition({ lineNumber: o.line, column: 1 });
                                    ed.focus();
                                  }
                                }}
                                className="w-full truncate py-0.5 text-left hover:text-[#202223]"
                              >
                                {o.label} <span className="text-[#8a8f98]">— dòng {o.line}</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      ),
                    )}
                    {accordion("TIMELINE",
                      <ul className="space-y-1">
                        {form.codeOverrides?.[activeNodeId] ? (
                          <li>Đang áp dụng code tự sửa đã lưu — khác bản gốc tự sinh.</li>
                        ) : (
                          <li>Đang dùng nguyên bản code tự sinh, chưa từng sửa.</li>
                        )}
                        {props.drafts[activeNodeId] !== undefined && props.drafts[activeNodeId] !== props.seedFor(activeNodeId) && (
                          <li>Có thay đổi chưa lưu trong phiên sửa này.</li>
                        )}
                        <li>File: {activeCf.folder}/{activeCf.file} — {viewOnly ? "file hệ thống, chỉ xem" : "sửa và lưu qua nút Save"}.</li>
                      </ul>,
                    )}
                    {accordion("REFERENCES",
                      references.length === 0 ? (
                        <p>Không file nào nhắc tới file này.</p>
                      ) : (
                        <ul>
                          {references.map((f) => {
                            const cf = codeFileForNode(f.nodeId);
                            return (
                              <li key={f.nodeId}>
                                <button type="button" onClick={() => props.onSwitchFile(f.nodeId, f.label)} className="py-0.5 hover:text-[#202223]">
                                  {cf.folder}/{cf.file}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      ),
                    )}
                    {accordion("DEPENDENCIES",
                      dependencies.length === 0 ? (
                        <p>File này không render/section file khác.</p>
                      ) : (
                        <ul>
                          {dependencies.map((d) => (
                            <li key={d} className="py-0.5">{`{% render '${d}' %}`}</li>
                          ))}
                        </ul>
                      ),
                    )}
                  </div>
                </>
              )}
            </div>

            {/* Main editor column */}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-white">
              {/* Tab bar — 35px */}
              <div className="relative flex h-[35px] shrink-0 items-stretch gap-1 border-b border-[#e3e6e9] bg-[#f6f6f7] pl-2 pr-3">
                <div className="flex min-w-0 items-stretch gap-1 overflow-x-auto">
                  {tabs.map((nodeId) => {
                    const cf = codeFileForNode(nodeId);
                    const active = nodeId === activeNodeId;
                    const dirty = dirtyOf(nodeId);
                    return (
                      <div
                        key={nodeId}
                        className={`mt-[5px] flex h-[30px] shrink-0 items-center gap-1.5 rounded-t-md px-2.5 text-[12.5px] ${
                          active ? "bg-white text-[#202223]" : "text-[#6d7175] hover:bg-[#eceef1]"
                        }`}
                      >
                        <FileGlyph file={cf.file} />
                        <button
                          type="button"
                          onClick={() => props.onSwitchFile(nodeId, labelOf(nodeId))}
                          className="max-w-[150px] truncate"
                        >
                          {cf.file}
                        </button>
                        {dirty ? (
                          <button type="button" aria-label={`Đóng tab ${cf.file} (chưa lưu)`} onClick={() => closeTab(nodeId)} className="flex h-4 w-4 items-center justify-center">
                            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[#e4571d]" />
                          </button>
                        ) : (
                          <button type="button" aria-label={`Đóng tab ${cf.file}`} onClick={() => closeTab(nodeId)} className="flex h-4 w-4 items-center justify-center rounded text-[13px] leading-none text-[#8a8f98] hover:bg-[#e3e6e9] hover:text-[#202223]">
                            ×
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className="ml-auto flex shrink-0 items-center gap-3 pl-2">
                  {form.codeOverrides?.[activeNodeId] && (
                    <span className="hidden text-[11.5px] font-semibold text-[#b7791f] lg:block">
                      Đang dùng code tự sửa
                    </span>
                  )}
                  {!viewOnly && (
                    <button
                      type="button"
                      onClick={props.onSave}
                      aria-label="Lưu code"
                      className={
                        activeDirty
                          ? "rounded bg-[#202223] px-2.5 py-[3px] text-[13px] font-semibold text-white"
                          : "px-1 py-[3px] text-[13px] text-[#6d7175] hover:text-[#202223]"
                      }
                    >
                      Save
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={split ? "Tắt chia đôi màn hình" : "Chia đôi màn hình — xem bản gốc bên cạnh"}
                    aria-pressed={split}
                    title="Split Editor"
                    onClick={() => setSplit((s) => !s)}
                    className={`flex h-6 w-6 items-center justify-center rounded ${split ? "bg-[#e3e6e9] text-[#202223]" : "text-[#6d7175] hover:bg-[#e3e6e9]"}`}
                  >
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16" /></svg>
                  </button>
                  <div className="relative">
                    <button
                      type="button"
                      aria-label="Thêm thao tác với file"
                      aria-expanded={menuOpen}
                      onClick={() => setMenuOpen((o) => !o)}
                      className="flex h-6 w-6 items-center justify-center rounded text-[#6d7175] hover:bg-[#e3e6e9]"
                    >
                      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
                    </button>
                    {menuOpen && (
                      <>
                        <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} aria-hidden="true" />
                        <div className="absolute right-0 top-7 z-20 w-[230px] rounded-md border border-[#d2d5d9] bg-white py-1 shadow-xl">
                          {!viewOnly && (
                            <button type="button" onClick={() => { props.onReset(); setMenuOpen(false); }} className="block w-full px-3 py-1.5 text-left text-[13px] hover:bg-[#f0f1f2]">
                              Đặt lại code tự sinh
                            </button>
                          )}
                          <button type="button" onClick={() => { downloadTextFile(activeCf.file, props.codeText); setMenuOpen(false); }} className="block w-full px-3 py-1.5 text-left text-[13px] hover:bg-[#f0f1f2]">
                            Tải file này xuống
                          </button>
                          <button type="button" onClick={() => { void navigator.clipboard?.writeText(props.codeText).catch(() => {}); setMenuOpen(false); }} className="block w-full px-3 py-1.5 text-left text-[13px] hover:bg-[#f0f1f2]">
                            Sao chép toàn bộ code
                          </button>
                          <button type="button" onClick={() => { setMenuOpen(false); props.onClose(); }} className="block w-full px-3 py-1.5 text-left text-[13px] hover:bg-[#f0f1f2]">
                            Đóng trình sửa code
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>
              {/* Breadcrumb — 30px */}
              <div className="flex h-[30px] shrink-0 items-center gap-1.5 border-b border-[#e3e6e9] bg-white px-3 text-[13px] text-[#6d7175]">
                <span>{activeCf.folder}</span>
                <span aria-hidden="true">›</span>
                <span className="text-[#202223]">{activeCf.file}</span>
                {viewOnly && (
                  <span className="ml-2 text-[12px]">
                    File hệ thống của bản clone — chỉ xem, sửa qua các panel cài đặt.
                  </span>
                )}
              </div>

              {/* Code area */}
              <div className="relative flex min-h-0 flex-1">
                {monacoFailed ? (
                  <FallbackCodeArea
                    codeText={props.codeText}
                    viewOnly={viewOnly}
                    label={labelOf(activeNodeId)}
                    onTextChange={props.onTextChange}
                    onCaretChange={props.onCaretChange}
                    onRetry={() => {
                      setMonacoFailed(false);
                      setMonacoMod(null);
                      setAttempt((a) => a + 1);
                    }}
                  />
                ) : !monacoMod ? (
                  <div className="flex flex-1 items-center justify-center text-[13px] text-[#8a8f98]" role="status">
                    Đang nạp trình sửa code Monaco…
                  </div>
                ) : (
                  <>
                    <div className={split ? "min-w-0 flex-1 border-r border-[#e3e6e9]" : "min-w-0 flex-1"}>
                      <monacoMod.MonacoEditorComponent
                        path={activeNodeId}
                        height="100%"
                        language={monacoMod.languageForFile(activeCf.file)}
                        theme={monacoMod.MONACO_THEME}
                        value={props.codeText}
                        onChange={(v) => props.onTextChange(v ?? "")}
                        onMount={(ed) => {
                          editorRef.current = ed;
                          ed.onDidChangeCursorPosition((e) =>
                            props.onCaretChange(e.position.lineNumber, e.position.column),
                          );
                        }}
                        options={{
                          readOnly: viewOnly,
                          minimap: { enabled: minimap },
                          fontSize,
                          lineHeight: 22,
                          lineNumbers: "on",
                          lineNumbersMinChars: 4,
                          folding: true,
                          wordWrap: wrap ? "on" : "off",
                          scrollBeyondLastLine: false,
                          automaticLayout: true,
                          padding: { top: 8 },
                          renderWhitespace: "none",
                          scrollbar: { verticalScrollbarSize: 6, horizontalScrollbarSize: 6 },
                          fontFamily: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace",
                        }}
                      />
                    </div>
                    {split && (
                      <div className="flex min-w-0 flex-1 flex-col">
                        <p className="border-b border-[#e3e6e9] bg-[#f6f6f7] px-3 py-1 text-[11.5px] font-semibold text-[#6d7175]">
                          BẢN GỐC TỰ SINH — chỉ xem, để đối chiếu
                        </p>
                        <div className="min-h-0 flex-1">
                          <monacoMod.MonacoEditorComponent
                            path={`${activeNodeId}:original`}
                            height="100%"
                            language={monacoMod.languageForFile(activeCf.file)}
                            theme={monacoMod.MONACO_THEME}
                            value={props.originalFor(activeNodeId)}
                            options={{
                              readOnly: true,
                              minimap: { enabled: false },
                              fontSize,
                              lineHeight: 22,
                              lineNumbers: "on",
                              lineNumbersMinChars: 4,
                              folding: true,
                              scrollBeyondLastLine: false,
                              automaticLayout: true,
                              padding: { top: 8 },
                              renderWhitespace: "none",
                              scrollbar: { verticalScrollbarSize: 6, horizontalScrollbarSize: 6 },
                              fontFamily: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace",
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Status bar — 24px */}
      <div className="flex h-6 shrink-0 items-center gap-4 border-t border-[#d8dee6] bg-[#eef1f5] px-3 text-[12px] text-[#454f5b]">
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className="font-bold">{"><"}</span>
          <span>{sourceHost || `${activeCf.folder}/${activeCf.file}`}</span>
        </span>
        <span aria-label={`${problems.errors} lỗi, ${problems.warnings} cảnh báo`} className="flex items-center gap-2.5">
          <span aria-hidden="true">⊗ {problems.errors}</span>
          <span aria-hidden="true">⚠ {problems.warnings}</span>
        </span>
        <span className="ml-auto flex items-center gap-4">
          <span>Ln {props.caret.ln}, Col {props.caret.col}</span>
          <span>Spaces: 2</span>
          <span>UTF-8</span>
          <span>LF</span>
          <span>{activeCf.file.endsWith(".json") ? "JSON with Comments" : "{} Liquid"}</span>
          <span>Layout: US</span>
          <span className="relative">
            <button
              type="button"
              aria-label="Thông báo"
              aria-expanded={bellOpen}
              onClick={() => setBellOpen((b) => !b)}
              className="flex items-center text-[#6d7175] hover:text-[#202223]"
            >
              <svg viewBox="0 0 24 24" className="h-[15px] w-[15px]" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M18 9a6 6 0 1 0-12 0c0 6-2.5 7-2.5 7h17S18 15 18 9ZM10 20a2.2 2.2 0 0 0 4 0" /></svg>
            </button>
            {bellOpen && (
              <span className="absolute bottom-6 right-0 w-[200px] rounded-md border border-[#d2d5d9] bg-white px-3 py-2 text-[12px] shadow-xl">
                Chưa có thông báo nào.
              </span>
            )}
          </span>
        </span>
      </div>
    </div>
  );
}

// The pre-Monaco reader, kept ONLY as the loud fallback: if the
// Monaco bundle cannot load, the page shows this WITH the amber
// banner (never silently) and a retry button.
function FallbackCodeArea(props: {
  codeText: string;
  viewOnly: boolean;
  label: string;
  onTextChange: (t: string) => void;
  onCaretChange: (ln: number, col: number) => void;
  onRetry: () => void;
}) {
  const [scroll, setScroll] = useState({ top: 0, left: 0 });
  const lineCount = props.codeText.split("\n").length;
  const updateCaret = (ta: HTMLTextAreaElement) => {
    const upto = props.codeText.slice(0, ta.selectionStart);
    const ln = upto.split("\n").length;
    const col = ta.selectionStart - (upto.lastIndexOf("\n") + 1) + 1;
    props.onCaretChange(ln, col);
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-3 border-b border-[#f0c36d] bg-[#fff8e5] px-3 py-2 text-[12.5px] text-[#7a5b00]" role="alert">
        <span>
          Trình sửa Monaco chưa nạp được — đang dùng trình xem dự phòng
          (vẫn sửa và lưu được).
        </span>
        <button
          type="button"
          onClick={props.onRetry}
          className="shrink-0 rounded border border-[#d9b64f] bg-white px-2 py-0.5 font-semibold hover:bg-[#fff3cf]"
        >
          Thử nạp lại Monaco
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1">
        <div
          aria-hidden="true"
          className="w-[52px] shrink-0 select-none overflow-hidden border-r border-[#eceef1] bg-white py-4 pr-3 text-right font-mono text-[14px] leading-[22px] text-[#8a8f98]"
        >
          <div style={{ transform: `translateY(${-scroll.top}px)` }}>
            {Array.from({ length: lineCount }, (_, i) => (
              <div key={i}>{i + 1}</div>
            ))}
          </div>
        </div>
        <div className="relative min-w-0 flex-1">
          <pre
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden p-4 font-mono text-[14px] leading-[22px] text-[#1f2328]"
          >
            <div
              style={{
                transform: `translate(${-scroll.left}px, ${-scroll.top}px)`,
                whiteSpace: "pre",
              }}
              dangerouslySetInnerHTML={{
                __html: highlightLiquid(props.codeText) + "\n",
              }}
            />
          </pre>
          <textarea
            aria-label={`Code của ${props.label}`}
            value={props.codeText}
            readOnly={props.viewOnly}
            onChange={(e) => props.onTextChange(e.target.value)}
            onScroll={(e) =>
              setScroll({
                top: e.currentTarget.scrollTop,
                left: e.currentTarget.scrollLeft,
              })
            }
            onSelect={(e) => updateCaret(e.currentTarget)}
            onKeyUp={(e) => updateCaret(e.currentTarget)}
            onClick={(e) => updateCaret(e.currentTarget)}
            spellCheck={false}
            wrap="off"
            className="absolute inset-0 h-full w-full resize-none overflow-auto whitespace-pre bg-transparent p-4 font-mono text-[14px] leading-[22px] text-transparent caret-[#202223] selection:bg-[#b6d7f2]/60 focus:outline-none"
          />
        </div>
      </div>
    </div>
  );
}
