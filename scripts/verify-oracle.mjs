// verify:oracle — the anti-overfit gate (Oracle rule, user
// 2026-11-30 23:00; gate ordered as G2, 2026-12-01).
//
// Sample pages are ORACLES, never special cases: no sample
// fingerprint (domain / brand / distinctive copy / sentinel
// constant) may appear in src/ CODE. Provenance COMMENTS are
// documentation and cannot render or extract, so the scan
// strips comments (string-aware) before matching.
//
// Declared allowlist — the intentional presets, each with its
// provenance:
//  1. client/src/App.tsx — SAMPLE_LINKS + the URL input's
//     default: the sample product link is the app's built-in
//     demo preset, shown to the user as a preset.
//  2. client/src/clone-shared.ts — insoleAirSample(): the
//     user's own sample form preset (their store's product).
//  3. server/src/grounding.ts — DEFAULT_FIXTURE_TOKENS: the
//     anti-fabrication BLOCKLIST (tokens that mark content as
//     fixture-derived so the grounding gate can reject it).
//     The token appears as a detector entry, never as content
//     the pipeline emits. (Declared here explicitly; flagged
//     in the G-round FIX REPORT for main's ruling.)
//  4. client/src/autopilot.tsx — BENCHMARK_URLS (Build 43):
//     the app's declared benchmark registry — the 4 QA
//     scoreboard pages the Sync button walks. It is a user-
//     facing preset list (like entry 1), never extractor /
//     renderer logic: no clone decision reads it. (Declared
//     here explicitly; flagged in the Build 43 FIX REPORT
//     for main's ruling.)
//  5. client/src/stage3-pins.ts — STAGE3_CAPTURE_PINS
//     (Build 62 WS-A, Gemini pivot ruling 2026-12-07): the
//     pinned Stage-3 capture set — capture id + timestamp +
//     URL per benchmark store, the provenance anchor draft
//     generation asserts against. It is a declared data
//     registry (like entry 4): the pipeline branches only
//     on capture id/timestamp equality, never on the URL
//     strings. (Declared here explicitly; flagged in the
//     Build 62 EXIT for main's ruling.)
//
// Self-check: tests/oracle-gate.test.ts scans the real tree
// (must be clean) and a temp tree with an injected fingerprint
// (must be caught).

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const FINGERPRINTS = [
  { re: /stepprs\.com/i, label: "sample domain stepprs.com" },
  { re: /feetyfirst\.com/i, label: "sample domain feetyfirst.com" },
  { re: /shopcloudsole\.com/i, label: "sample domain shopcloudsole.com" },
  { re: /\bstepprs\b/i, label: "sample brand 'stepprs'" },
  { re: /\bfeetyfirst\b/i, label: "sample brand 'feetyfirst'" },
  { re: /\bcloudsole\b/i, label: "sample brand 'cloudsole'" },
  { re: /foot health mastery/i, label: "sample copy 'Foot Health Mastery'" },
  // NOTE: no bare #FF00FF pattern — #ff00ff is also the CSS
  // colour keyword "fuchsia" (a legitimate entry in the
  // colour-name table in server/src/heading-css.ts). Sentinel
  // discipline (an unmeasured value must never silently render
  // as a fitted default) is enforced by the counterfactual
  // mutation tests, not by hex-hunting.
];

// file (posix, relative to scan root's parent) -> patterns it
// may contain, per the declared allowlist above.
const ALLOWLIST = new Map([
  ["client/src/App.tsx", [/stepprs\.com/i, /\bstepprs\b/i]],
  ["client/src/autopilot.tsx", [/stepprs\.com/i, /feetyfirst\.com/i, /shopcloudsole\.com/i, /\bstepprs\b/i, /\bfeetyfirst\b/i, /\bcloudsole\b/i]],
  // insoleAirSample() is the preset: its sourceUrl AND its
  // sample ebook title are the preset's declared contents.
  ["client/src/clone-shared.ts", [/stepprs\.com/i, /\bstepprs\b/i, /foot health mastery/i]],
  ["server/src/grounding.ts", [/\bstepprs\b/i]],
  ["client/src/stage3-pins.ts", [/stepprs\.com/i, /feetyfirst\.com/i, /shopcloudsole\.com/i, /\bstepprs\b/i, /\bfeetyfirst\b/i, /\bcloudsole\b/i]],
]);

/** Blank out // and /* *\/ comments while respecting string
 *  literals ('...', "...", `...` incl. ${} nesting depth 0 —
 *  template contents are code-bearing, so only the comment
 *  markers OUTSIDE strings are stripped). */
export function stripComments(src) {
  let out = "";
  let i = 0;
  let mode = "code"; // code | sq | dq | tpl | line | block
  let prevSignificant = "";
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1] ?? "";
    if (mode === "code") {
      if (c === "/" && n === "/") { mode = "line"; out += "  "; i += 2; continue; }
      if (c === "/" && n === "*") { mode = "block"; out += "  "; i += 2; continue; }
      if (c === "/") {
        // Regex literal vs division: a regex can only start
        // where a value cannot precede it. Consume the whole
        // literal so quotes inside it never desync the scanner.
        if (!/[A-Za-z0-9_$)\]]/.test(prevSignificant)) {
          let j = i + 1;
          let inClass = false;
          while (j < src.length) {
            const rc = src[j];
            if (rc === "\\") { j += 2; continue; }
            if (rc === "[") inClass = true;
            else if (rc === "]") inClass = false;
            else if (rc === "/" && !inClass) break;
            else if (rc === "\n") break;
            j += 1;
          }
          const lit = src.slice(i, Math.min(j + 1, src.length));
          out += lit;
          i += lit.length;
          prevSignificant = "/";
          continue;
        }
        out += c; prevSignificant = c; i += 1; continue;
      }
      if (c === "'") mode = "sq";
      else if (c === '"') mode = "dq";
      else if (c === "`") mode = "tpl";
      out += c;
      if (!/\s/.test(c)) prevSignificant = c;
      i += 1; continue;
    }
    if (mode === "line") {
      if (c === "\n") { mode = "code"; out += c; } else out += " ";
      i += 1; continue;
    }
    if (mode === "block") {
      if (c === "*" && n === "/") { mode = "code"; out += "  "; i += 2; continue; }
      out += c === "\n" ? "\n" : " ";
      i += 1; continue;
    }
    // string modes: copy verbatim, honour escapes
    out += c;
    if (c === "\\") { out += n; i += 2; continue; }
    if ((mode === "sq" && c === "'") || (mode === "dq" && c === '"') || (mode === "tpl" && c === "`")) {
      mode = "code";
      prevSignificant = "x"; // a string is a value: a following / divides
    }
    i += 1;
  }
  return out;
}

function listSources(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) listSources(p, acc);
    else if (/\.tsx?$/.test(name)) acc.push(p);
  }
  return acc;
}

/** Scan a tree rooted at `root` (containing client/src and
 *  server/src). Returns [{file, line, label}] violations. */
export function scanOracle(root) {
  const violations = [];
  for (const sub of ["client/src", "server/src"]) {
    const dir = join(root, sub);
    let files = [];
    try { files = listSources(dir); } catch { continue; }
    for (const file of files) {
      const rel = relative(root, file).split("\\").join("/");
      const code = stripComments(readFileSync(file, "utf8"));
      const lines = code.split("\n");
      const allowed = ALLOWLIST.get(rel) ?? [];
      lines.forEach((line, idx) => {
        for (const fp of FINGERPRINTS) {
          if (!fp.re.test(line)) continue;
          if (allowed.some((a) => a.source === fp.re.source)) continue;
          violations.push({ file: rel, line: idx + 1, label: fp.label });
        }
      });
    }
  }
  return violations;
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const root = join(import.meta.dir, "..");
  const violations = scanOracle(root);
  if (violations.length > 0) {
    for (const v of violations) console.log(`FAIL  oracle: ${v.label} in code at ${v.file}:${v.line}`);
    console.log(`ORACLE GATE: FAIL (${violations.length})`);
    process.exit(1);
  }
  console.log("ORACLE GATE: PASS (no sample fingerprints in src code; allowlist: App.tsx presets, clone-shared insoleAirSample, grounding fixture-token blocklist)");
  process.exit(0);
}
