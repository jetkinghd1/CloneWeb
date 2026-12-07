// Chrome Companion contract (2026-11-28): the Companion is the
// app's transport to the Local Preview bridge because the app
// shell's CSP refuses the page's own fetches to 127.0.0.1. The
// security shape of that transport is pinned here as text: a
// FIXED command set end to end, a relay that never fetches, a
// service worker that builds every bridge URL itself, and a
// manifest that reaches into the shell's sandboxed app frame
// (all_frames + match_origin_as_fallback for opaque origins).
import { describe, expect, test } from "bun:test";

const manifest = JSON.parse(
  await Bun.file("tools/chrome-companion/manifest.json").text(),
) as {
  version: string;
  background?: { service_worker?: string };
  host_permissions?: string[];
  permissions?: string[];
  content_scripts: {
    js: string[];
    matches: string[];
    all_frames?: boolean;
    match_origin_as_fallback?: boolean;
  }[];
};
const swSrc = await Bun.file("tools/chrome-companion/sw.js").text();
const relaySrc = await Bun.file("tools/chrome-companion/relay.js").text();
const captureSrc = await Bun.file("tools/chrome-companion/capture.js").text();

const COMMANDS = [
  "bridge:health",
  "bridge:manifest_get",
  "bridge:manifest_post",
  "bridge:telemetry",
  "bridge:session_start",
  "bridge:session_status",
  "bridge:upload_chunk",
  "bridge:session_commit",
  "bridge:ping",
  // Canvas channel (Lối A, 1.5.0): fixed commands, one bridge
  // URL each, canvasId through safeId — no generic proxy.
  "bridge:canvas_state_post",
  "bridge:canvas_state_get",
  "bridge:canvas_events_get",
  // Build 44: presence handshake — the SW answers with its
  // own manifest version; relay allows the command through.
  "bridge:companion_info",
];

describe("companion manifest", () => {
  test("service worker registered; bridge host permission held", () => {
    expect(manifest.background?.service_worker).toBe("sw.js");
    expect(manifest.host_permissions).toContain("http://127.0.0.1:4173/*");
    // 1.6.0 (2026-12-01, G1): capture.js records real marquee
    // signals (strip count + per-strip text samples) into the
    // Source Behavior Manifest so parity compares content, not
    // presence.
    // 1.7.0 (2026-12-01, Wave 1): capture.js additionally
    // records layoutProbes[] — offsetWidth geometry of
    // two-column section rows — so the analyzer can resolve
    // split-media layout from observed geometry.
    // 1.8.0 (2026-12-01, Role-Box Diff): capture.js also
    // records roleBoxes[] — the six-role rendered geometry
    // (ES5 mirror of measureRoleBoxes in client/src/
    // rolebox.ts) the Stage-3 diff compares against the
    // clone. The pin tracks the CURRENT shipped version.
    // 1.9.0 (2026-12-02, Reset P1.4): capture runs a full
    // top-to-bottom scroll pass + document.fonts.ready BEFORE
    // recording, and the manifest gains schemaVersion "2.0"
    // + sourceMass (Conservation-of-Mass totals).
    // 1.10.0 (2026-12-02, Reset 2B): capture also records the
    // observed selected variant (checked swatch/radio) and the
    // bundle click behavior (tier click → main/sticky price +
    // total), both in the success manifest shape.
    // 1.11.0 (2026-12-02, build-36 round Mục A): the role-box
    // CTA role gains primary-CTA semantics in BOTH the TS
    // measure and this ES5 mirror — a conversion-named control
    // wins over the first large link.
    // 1.12.0 (2026-12-02, Handoff 3A): the shared parity
    // probes land — captureParityScan (scoped/deduped counts),
    // the countdown capture reads body-text timer clusters
    // (announcement bars outside <main>), the CTA pick is
    // completed (form submit first, swatch/quantity/size-chart
    // /express exclusions), and every manifest is stamped
    // companionVersion + probeContractVersion.
    // 1.13.0 (2026-12-02, Handoff 3B): the parity scan's
    // buy-box root becomes media-richest-section, gallery
    // counting goes leaf-most slides + media-column fallback,
    // accordions count per (region, kind) with theme chrome
    // out of scope, and the scan runs after the settle sleep
    // (late-injected videos were missed at capture start).
    // 2.0.0 (2026-12-03, Build 43 — Frozen Companion): the
    // parity mirrors are GONE from capture.js; the Companion
    // is a raw CAPTURE_SCHEMA_V2 sensor and the derivations
    // live app-side. The version pin moves with the release.
    expect(manifest.version).toBe("2.2.0");
  });

  test("Frozen Companion 2.0 (Build 43, SUPERSEDES the 1.12.0–1.15.0 mirror pins): capture.js is a raw sensor — no parity mirrors, geometry + tick deltas instead", () => {
    // The ES5 mirrors are deleted BY DESIGN (their churn was
    // the reinstall treadmill): parity semantics now derive
    // app-side from the raw geometry map.
    expect(captureSrc).not.toContain("function captureParityScan()");
    expect(captureSrc).not.toContain("function captureSemanticScan()");
    expect(captureSrc).not.toContain("function captureRoleBoxes()");
    expect(captureSrc).not.toContain("function captureCountdown()");
    expect(captureSrc).toContain("function captureGeometry()");
    expect(captureSrc).toContain("CAPTURE_SCHEMA_V2");
    expect(captureSrc).toContain("var COMPANION_VERSION = \"2.2.0\"");
    expect(captureSrc).toContain("companionVersion: COMPANION_VERSION,");
    expect(captureSrc).toContain("probeContractVersion: PROBE_CONTRACT_VERSION,");
  });

  test("variant + bundle behavior capture (1.10.0): both functions exist and ride the manifest", () => {
    expect(captureSrc).toContain("function captureSelectedVariant()");
    expect(captureSrc).toContain("function captureBundleBehavior()");
    expect(captureSrc).toContain("selectedVariant: captureSelectedVariant(),");
    expect(captureSrc).toContain("bundleBehavior: bundleBehavior,");
    expect(captureSrc).toContain("selectedVariant: null,");
  });

  test("conservation capture (1.9.0): scroll pass + fonts before recording; schemaVersion + sourceMass in BOTH shapes", () => {
    expect(captureSrc).toContain("function scrollPass()");
    expect(captureSrc).toContain("function captureSourceMass()");
    // capture() sequences scroll → fonts → captureNow.
    expect(captureSrc).toContain("return scrollPass()");
    expect(captureSrc).toContain("captureNow()");
    expect(captureSrc).toContain('schemaVersion: "2.0",');
    expect(captureSrc).toContain("sourceMass: captureSourceMass(),");
    expect(captureSrc).toContain("sourceMass: null,");
    // The totals' field names the server consumes.
    for (const field of ["regionIds", "wordMass", "mediaMass", "spanY"]) {
      expect(captureSrc, `sourceMass must carry ${field}`).toContain(field);
    }
  });

  test("rawV2 geometry schema (2.0, SUPERSEDES the 1.8.0 roleBoxes pin): BOTH manifest shapes carry the raw payload; roleBoxes stays as the legacy empty field", () => {
    // Success shape carries the full raw payload; the
    // capture-error shape carries rawV2: null (an absent
    // measurement, never an empty one). roleBoxes remains in
    // both shapes as [] — the app derives the six roles from
    // rawV2.elementGeometryMap (deriveRoleBoxesFromGeometry).
    expect(captureSrc).toContain("rawV2: rawV2,");
    expect(captureSrc).toContain("rawV2: null,");
    expect(captureSrc).toContain("roleBoxes: [],");
    // The geometry-entry fields the app-side derivations
    // consume (parity-probes.ts GeometryEntry).
    for (const field of ["elementGeometryMap", "tickDeltas", "parentNid", "secSelf", "natural", "data-csp-nid", "capturedCurrency"]) {
      expect(captureSrc, `rawV2 must carry ${field}`).toContain(field);
    }
  });

  test("self-reattach permissions (1.4.0): scripting + shell hosts", () => {
    // Re-injecting the relay into already-open shell tabs via
    // chrome.scripting needs the scripting permission and host
    // access to the shell origins (which also lets tabs.query
    // filter by those URLs — no broad "tabs" permission).
    expect(manifest.permissions).toContain("scripting");
    expect(manifest.host_permissions).toContain("https://muse.ai/*");
    expect(manifest.host_permissions).toContain("https://*.muse.ai/*");
    expect(manifest.permissions).not.toContain("tabs");
  });

  test("relay reaches the shell's app frame (all_frames + origin fallback)", () => {
    const relay = manifest.content_scripts.find((c) =>
      c.js.includes("relay.js"),
    );
    expect(relay).toBeDefined();
    expect(relay!.all_frames).toBe(true);
    expect(relay!.match_origin_as_fallback).toBe(true);
    expect(relay!.matches.join(" ")).toContain("muse.ai");
    // The behavior-capture script keeps its own broad entry.
    const capture = manifest.content_scripts.find((c) =>
      c.js.includes("capture.js"),
    );
    expect(capture).toBeDefined();
  });
});

describe("service worker — fixed command set, no generic proxy", () => {
  test("every fixed command has a handler", () => {
    for (const cmd of COMMANDS) {
      expect(swSrc).toContain(`"${cmd}"`);
    }
    expect(swSrc).toContain("unknown_command");
  });

  test("the ONLY fetch in the worker targets bridge URLs it builds itself", () => {
    // Code only — the header comment itself names the forbidden
    // generic fetch(url) shape while explaining its absence.
    // (The 1.2.0 experiment with a second fixed target — the app
    // actions endpoint for job claiming — was measured 403 on
    // the user's machine and removed in 1.3.0: claiming moved to
    // the app page. The strict bridge-only pin is back.)
    const codeOnly = swSrc
      .split("\n")
      .filter((l) => !l.trimStart().startsWith("//"))
      .join("\n");
    const fetches = codeOnly.match(/fetch\([^)]*\)/g) ?? [];
    expect(fetches.length).toBeGreaterThan(0);
    for (const f of fetches) {
      expect(f).toContain("BRIDGE + path");
    }
    expect(swSrc).not.toContain("bridge:fetch");
    // No handler may pass a payload-supplied string as the fetch
    // target or as a call() path: paths are fixed route literals
    // (payload values appear only as encoded query/id parts).
    expect(codeOnly).not.toMatch(/call\(\s*"(GET|POST)"\s*,\s*p\./);
    expect(codeOnly).not.toMatch(/fetch\(\s*p\./);
    // Ids are validated before they enter a URL.
    expect(swSrc).toContain("safeId");
  });
});

describe("service worker — self-reattach on install/update (1.4.0)", () => {
  test("onInstalled re-injects the relay into open shell tabs", () => {
    expect(swSrc).toContain("chrome.runtime.onInstalled");
    expect(swSrc).toContain("chrome.tabs.query");
    expect(swSrc).toContain("chrome.scripting.executeScript");
    expect(swSrc).toContain('"relay.js"');
    expect(swSrc).toContain("allFrames: true");
  });

  test("never reloads a tab (reload is a conditional fallback, not this path)", () => {
    const codeOnly = swSrc
      .split("\n")
      .filter((l) => !l.trimStart().startsWith("//"))
      .join("\n");
    expect(codeOnly).not.toContain("tabs.reload");
  });
});

describe("relay content script — carries messages, never fetches", () => {
  test("no network calls of its own", () => {
    expect(relaySrc).not.toContain("fetch(");
    expect(relaySrc).not.toContain("XMLHttpRequest");
  });

  test("instance registry + teardown handshake + READY signal (1.4.0)", () => {
    // A re-injected instance supersedes the previous one: the
    // registry holds the current teardown, generations gate
    // replies so a superseded (or orphaned post-update)
    // instance stays silent, and the fresh instance announces
    // itself so the app can re-connect without a manual F5.
    expect(relaySrc).toContain("__cspBridgeRelay");
    expect(relaySrc).toContain("teardown");
    expect(relaySrc).toContain("registry.gen");
    expect(relaySrc).toContain("CSP_RELAY_READY");
    expect(relaySrc).toContain("removeEventListener");
  });

  test("namespace + source check + the same fixed command set", () => {
    expect(relaySrc).toContain("clone-studio-bridge-relay");
    expect(relaySrc).toContain("event.source !== window");
    for (const cmd of COMMANDS) {
      expect(relaySrc).toContain(`"${cmd}": true`);
    }
    expect(relaySrc).toContain("chrome.runtime.sendMessage");
    // Upload-phase keepalive port only.
    expect(relaySrc).toContain("bridge-upload");
  });
});

describe("Build 44/45 — version lockstep + relay↔SW command parity guard", () => {
  // The Build 44 failure shape: the client learned to speak
  // bridge:companion_info, but the shipped extension was
  // never version-bumped or repackaged, so the owner could
  // not install the code the client expects. These three
  // assertions make that drift unshippable: the extension
  // manifest, the client's current-version constant and the
  // server's preflight floor are ONE number, and the relay's
  // allowlist and the SW's handler table are ONE command set.
  test("manifest version === CURRENT_COMPANION_VERSION; floor deliberately held (Build 61)", async () => {
    const { CURRENT_COMPANION_VERSION } = await import(
      "../client/src/parity-probes"
    );
    const { PREFLIGHT_COMPANION_FLOOR } = await import(
      "../server/src/actions"
    );
    expect(manifest.version).toBe(CURRENT_COMPANION_VERSION);
    expect(manifest.version).toBe("2.2.0");
    // Build 61 (Q4): the floor is DELIBERATELY held at
    // 2.1.1 this round — the conflict rule
    // (resolveVideoPlaybackMode) exists precisely so 2.1.x
    // captures stay valid without a recapture; raising the
    // floor to 2.2.0 would stale-block every stored
    // capture and contradict the ruling. The divergence is
    // a decision for Main at publish, recorded here so it
    // can never read as accidental drift.
    expect(PREFLIGHT_COMPANION_FLOOR).toBe("2.1.1");
  });

  test("relay COMMANDS set === SW HANDLERS set (no one-sided commands)", () => {
    const block = (src: string, start: string) => {
      const at = src.indexOf(start);
      expect(at, `block ${start} found`).toBeGreaterThan(-1);
      const end = src.indexOf("\n}", at);
      return src.slice(at, end);
    };
    const keys = (src: string) =>
      new Set(
        [...src.matchAll(/"(bridge:[a-z_0-9]+)"/g)].map((m) => m[1]),
      );
    const relayCmds = keys(block(relaySrc, "var COMMANDS = {"));
    const swHandlers = keys(block(swSrc, "var HANDLERS = {"));
    expect(relayCmds.size).toBeGreaterThan(10);
    expect([...relayCmds].sort()).toEqual([...swHandlers].sort());
    expect(relayCmds.has("bridge:companion_info")).toBe(true);
  });
});
