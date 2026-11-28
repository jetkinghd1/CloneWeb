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
  content_scripts: {
    js: string[];
    matches: string[];
    all_frames?: boolean;
    match_origin_as_fallback?: boolean;
  }[];
};
const swSrc = await Bun.file("tools/chrome-companion/sw.js").text();
const relaySrc = await Bun.file("tools/chrome-companion/relay.js").text();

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
];

describe("companion manifest", () => {
  test("service worker registered; bridge host permission held", () => {
    expect(manifest.background?.service_worker).toBe("sw.js");
    expect(manifest.host_permissions).toContain("http://127.0.0.1:4173/*");
    expect(manifest.version).toBe("1.2.0");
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

  test("the ONLY fetches in the worker target bridge URLs it builds itself, or the paired app's actions endpoint", () => {
    // Code only — the header comment itself names the forbidden
    // generic fetch(url) shape while explaining its absence.
    // (2026-11-28: the auto-verification poll adds ONE more fixed
    // target — the actions endpoint derived from the USER's own
    // configured app base via new URL("./actions", appBase). It
    // is still never a payload-supplied URL.)
    const codeOnly = swSrc
      .split("\n")
      .filter((l) => !l.trimStart().startsWith("//"))
      .join("\n");
    const fetches = codeOnly.match(/fetch\([^)]*\)/g) ?? [];
    expect(fetches.length).toBeGreaterThan(0);
    for (const f of fetches) {
      expect(f.includes("BRIDGE + path") || f.includes("endpoint")).toBe(
        true,
      );
    }
    expect(swSrc).toContain('new URL("./actions", cfg.appBase)');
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

describe("relay content script — carries messages, never fetches", () => {
  test("no network calls of its own", () => {
    expect(relaySrc).not.toContain("fetch(");
    expect(relaySrc).not.toContain("XMLHttpRequest");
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
