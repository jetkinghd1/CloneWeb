// Monaco, bundled LOCALLY (the steer for the code page forbids
// the CDN default of @monaco-editor/react: the loader is pointed
// at the monaco-editor package installed in this project, so the
// editor works with no network at all). This module is imported
// DYNAMICALLY by code-editor.tsx — never statically — so test
// environments without a DOM never evaluate monaco's DOM code.
//
// The "liquid" language + the "csp-vs-light" theme reproduce the
// token colours measured on the real Shopify code editor
// (2026-11-26, hero.liquid): Liquid keywords purple/magenta,
// {% %} / {{ }} delimiters and section/settings variables dark
// blue, single-quoted strings brown-red, HTML attribute values in
// double quotes blue, comments green #008000, JSON keys blue /
// strings brown-red / numbers blue. Minimap is OFF (the real
// editor has none) — the caller passes that option.

import * as monaco from "monaco-editor";
import Editor, { loader } from "@monaco-editor/react";
import type { editor as MonacoEditorNS } from "monaco-editor";

export type MonacoEditorInstance = MonacoEditorNS.IStandaloneCodeEditor;

export const MONACO_THEME = "csp-vs-light";

// No web workers: a no-op worker keeps monaco in its supported
// main-thread mode (Monarch tokenizing, folding and editing all
// run there); the language-service workers are not needed because
// the page computes its own problem counts.
const selfRef = self as unknown as {
  MonacoEnvironment?: { getWorker: () => Worker };
};
if (!selfRef.MonacoEnvironment) {
  selfRef.MonacoEnvironment = {
    getWorker: () =>
      new Worker(
        URL.createObjectURL(
          new Blob(["/* main-thread mode */"], {
            type: "text/javascript",
          }),
        ),
      ),
  };
}
loader.config({ monaco });

let configured = false;
export function ensureMonacoConfigured(): void {
  if (configured) return;
  configured = true;

  monaco.languages.register({
    id: "liquid",
    extensions: [".liquid"],
    aliases: ["Liquid", "liquid"],
  });
  monaco.languages.setMonarchTokensProvider("liquid", {
    tokenizer: {
      root: [
        [/\{%-?\s*comment\s*-?%\}/, "comment.liquid", "@liquidComment"],
        [/\{%-?\s*schema\s*-?%\}/, "delimiter.liquid", "@schemaJson"],
        [/<!--/, "comment", "@htmlComment"],
        [/\{%/, { token: "delimiter.liquid", next: "@liquidTag" }],
        [/\{\{/, { token: "delimiter.liquid", next: "@liquidOutput" }],
        [
          /<(\/?)([a-zA-Z][\w-]*)/,
          { token: "tag", next: "@tagInner" },
        ],
        [/[^<{]+/, ""],
        [/./, ""],
      ],
      liquidComment: [
        [/\{%-?\s*endcomment\s*-?%\}/, "comment.liquid", "@pop"],
        [/[^%]+/, "comment"],
        [/./, "comment"],
      ],
      htmlComment: [
        [/-->/, "comment", "@pop"],
        [/[^-]+/, "comment"],
        [/./, "comment"],
      ],
      schemaJson: [
        [/\{%-?\s*endschema\s*-?%\}/, "delimiter.liquid", "@pop"],
        [/"[^"]*"(?=\s*:)/, "string.key.json"],
        [/"[^"]*"/, "string"],
        [/\b\d+(\.\d+)?\b/, "number"],
        [/[^"{%]+/, ""],
        [/./, ""],
      ],
      tagInner: [
        [/\{%/, { token: "delimiter.liquid", next: "@liquidTag" }],
        [/\{\{/, { token: "delimiter.liquid", next: "@liquidOutput" }],
        [/"[^"]*"/, "string.attr"],
        [/'[^']*'/, "string.attr.single"],
        [/[a-zA-Z-]+(?==)/, "attribute.name"],
        [/>/, { token: "tag", next: "@pop" }],
        [/[^>"'{]+/, ""],
        [/./, ""],
      ],
      liquidTag: [
        [/-?%\}/, { token: "delimiter.liquid", next: "@pop" }],
        [/'[^']*'/, "string"],
        [/"[^"]*"/, "string"],
        [
          /\b(section|settings|shop|product|block|template|forloop|canonical_url|routes)\b/,
          "variable.liquid",
        ],
        [
          /\b(if|elsif|else|endif|for|endfor|in|unless|endunless|case|when|endcase|assign|capture|endcapture|render|include|form|endform|raw|endraw|schema|endschema|style|endstyle|javascript|endjavascript|paginate|endpaginate|tablerow|endtablerow|break|continue|cycle|liquid|echo|and|or|not|contains|true|false|nil|null|blank|empty)\b/,
          "keyword.liquid",
        ],
        [/\b\d+(\.\d+)?\b/, "number"],
        [/[a-zA-Z_][\w-]*/, "variable.liquid"],
        [/\s+/, ""],
        [/./, ""],
      ],
      liquidOutput: [
        [/-?\}\}/, { token: "delimiter.liquid", next: "@pop" }],
        [/'[^']*'/, "string"],
        [/"[^"]*"/, "string"],
        [
          /\b(section|settings|shop|product|block|template|forloop|canonical_url|routes)\b/,
          "variable.liquid",
        ],
        [
          /\b(and|or|not|contains|true|false|nil|null|blank|empty)\b/,
          "keyword.liquid",
        ],
        [/\b\d+(\.\d+)?\b/, "number"],
        [/[a-zA-Z_][\w-]*/, "variable.liquid"],
        [/\s+/, ""],
        [/./, ""],
      ],
    },
  });
  monaco.languages.setLanguageConfiguration("liquid", {
    comments: { blockComment: ["{% comment %}", "{% endcomment %}"] },
    brackets: [
      ["{%", "%}"],
      ["{{", "}}"],
      ["{", "}"],
      ["[", "]"],
      ["(", ")"],
    ],
    autoClosingPairs: [
      { open: "{%", close: " %}" },
      { open: "{{", close: " }}" },
      { open: "{", close: "}" },
      { open: "[", close: "]" },
      { open: "(", close: ")" },
      { open: '"', close: '"' },
      { open: "'", close: "'" },
    ],
    folding: {
      markers: {
        start:
          /^\s*\{%-?\s*(if|for|unless|case|form|capture|raw|schema|style|javascript|comment|paginate|tablerow)\b/,
        end: /^\s*\{%-?\s*end(if|for|unless|case|form|capture|raw|schema|style|javascript|comment|paginate|tablerow)\b/,
      },
    },
  });

  monaco.editor.defineTheme(MONACO_THEME, {
    base: "vs",
    inherit: true,
    rules: [
      { token: "keyword.liquid", foreground: "AF00DB" },
      { token: "delimiter.liquid", foreground: "0000FF" },
      { token: "variable.liquid", foreground: "0451A5" },
      { token: "string", foreground: "A31515" },
      { token: "string.attr", foreground: "0000FF" },
      { token: "string.attr.single", foreground: "A31515" },
      { token: "comment", foreground: "008000", fontStyle: "italic" },
      { token: "comment.liquid", foreground: "008000", fontStyle: "italic" },
      { token: "number", foreground: "0000FF" },
      { token: "tag", foreground: "0550AE" },
      { token: "attribute.name", foreground: "001080" },
      { token: "string.key.json", foreground: "0451A5" },
      { token: "string.value.json", foreground: "A31515" },
      { token: "number.json", foreground: "0000FF" },
    ],
    colors: {
      "editorLineNumber.foreground": "#8A8F98",
      "editorLineNumber.activeForeground": "#202223",
      "editor.lineHighlightBackground": "#F6F8FA",
      "editorIndentGuide.background1": "#E3E6E9",
    },
  });
}

export function languageForFile(file: string): "liquid" | "json" {
  return file.endsWith(".json") ? "json" : "liquid";
}

export function languageLabelForFile(file: string): string {
  return file.endsWith(".json") ? "JSON with Comments" : "{} Liquid";
}

export { Editor as MonacoEditorComponent };
