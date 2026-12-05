// Bridge CORS / Private-Network-Access contract (2026-11-28).
//
// Field evidence: on the user's real machine the bridge answered
// http://127.0.0.1:4173/health directly in a tab, yet every call
// from the app (a PUBLIC https origin) was rejected by Chrome
// before reaching the bridge, and the panel blamed a bridge that
// was in fact running. Sandbox client tests can never reproduce
// the block — their page origin is local, so public→loopback
// rules never engage. The bridge script is therefore pinned as
// TEXT: every header behaviour Chrome demands of a public→loopback
// preflight must be present in bridge.ps1, on every route, and
// the client must stop claiming "not running" for a call the
// browser may have blocked.
import { describe, expect, test } from "bun:test";

const ps1 = (
  await Bun.file("tools/local-preview-bridge/bridge.ps1").text()
).replace(/^\uFEFF/, "");
const editorSrc = await Bun.file("client/src/editor.tsx").text();

describe("bridge.ps1 — preflight + CORS/PNA contract", () => {
  test("GET /favicon.ico is served 200 with an embedded icon (never a counted 404)", () => {
    // Chrome auto-requests /favicon.ico for the verify tab; an
    // unserved favicon became a 404 that the probe's failed-
    // request check honestly counted (user's machine, build 4,
    // 2026-11-28). The fix is at the source — the bridge serves
    // the icon — NOT a filter exception in the probe/report.
    expect(ps1).toContain("$path -eq '/favicon.ico'");
    expect(ps1).toContain("[Convert]::FromBase64String(");
    expect(ps1).toContain("Send-Bytes $res $req 200 'image/png' $iconBytes");
  });

  test("OPTIONS is answered 204 with the CORS header set, before routing", () => {
    expect(ps1).toContain("$method -eq 'OPTIONS'");
    expect(ps1).toContain("$res.StatusCode = 204");
    expect(ps1).toContain("Add-CorsHeaders $res $req");
  });

  test("Allow-Origin echoes the caller's Origin (no fixed '*' on the app path)", () => {
    expect(ps1).toContain("$Request.Headers['Origin']");
    expect(ps1).toContain(
      "$Response.Headers.Add('Access-Control-Allow-Origin', $origin)",
    );
  });

  test("Allow-Headers echoes whatever the client asked for", () => {
    expect(ps1).toContain(
      "$Request.Headers['Access-Control-Request-Headers']",
    );
    expect(ps1).toContain(
      "$Response.Headers.Add('Access-Control-Allow-Headers', $reqHeaders)",
    );
  });

  test("Private Network Access is granted when the preflight asks", () => {
    expect(ps1).toContain(
      "$Request.Headers['Access-Control-Request-Private-Network']",
    );
    expect(ps1).toContain(
      "$Response.Headers.Add('Access-Control-Allow-Private-Network', 'true')",
    );
  });

  test("Allow-Methods covers every verb the client uses", () => {
    expect(ps1).toContain(
      "'Access-Control-Allow-Methods', 'GET, POST, OPTIONS'",
    );
  });

  test("EVERY routed response goes through the header-adding senders", () => {
    const callLines = ps1
      .split("\n")
      .filter((l) => /Send-(Json|StaticFile) \$res/.test(l));
    expect(callLines.length).toBeGreaterThanOrEqual(15);
    for (const line of callLines) {
      expect(line).toContain("$res $req");
    }
    // The shared senders themselves attach the headers.
    expect(ps1).toContain("Add-CorsHeaders $Response $Request");
  });

  test("session upload endpoints: plan → disk chunks → status → commit", () => {
    // Start validates the chunk plan through the same path
    // safety as file packages; chunks land on disk as .part
    // files and are acked only after the write; commit refuses
    // (409) while any planned seq is missing.
    expect(ps1).toContain("$path -like '/session/*'");
    expect(ps1).toContain("$action -eq 'start'");
    expect(ps1).toContain("$action -eq 'chunk'");
    expect(ps1).toContain("$action -eq 'status'");
    expect(ps1).toContain("$action -eq 'commit'");
    expect(ps1).toContain("Test-SafeRelPath $rel");
    expect(ps1).toContain("'.part'");
    expect(ps1).toContain("[IO.File]::WriteAllBytes");
    expect(ps1).toContain('"error":"incomplete"');
    expect(ps1).toContain("$sessionId -notmatch '^[A-Za-z0-9-]{1,64}$'");
  });

  test("endpoint contracts + loopback-only safety are unchanged", () => {
    for (const p of ["/health", "/preview", "/verify", "/telemetry", "/manifest"]) {
      expect(ps1).toContain(`'${p}'`);
    }
    expect(ps1).toContain('"version":2');
    expect(ps1).toContain(
      '"capabilities":["preview","verify","telemetry","manifest","canvas"]',
    );
    // Bridge release 2.8 (Build 46: /manifest cap raised to
    // the vault contract's 64MB; was 2.4 in Build 43 amendment
    // Q2, 2.3 in Reset 1B): Cache-Control: no-store on every
    // response + the bumped health release.
    expect(ps1).toContain('"release":"2.8"');
    expect(ps1).toContain("Cache-Control");
    expect(ps1).toContain("no-store");
    // Canvas channel (Lối A, bridge 2.2): package slot + event
    // ring + control state, canvasId-guarded like session ids.
    for (const p of ["/canvas", "/canvas-event", "/canvas-events/", "/canvas-state", "/canvas-state/"]) {
      expect(ps1).toContain(`'${p}'`);
    }
    expect(ps1).toContain("$CanvasRoot");
    expect(ps1).toContain("kind -ne 'canvas'");
    expect(ps1).toContain("http://127.0.0.1:$Port/");
    expect(ps1).not.toContain("http://+");
    expect(ps1).not.toContain("0.0.0.0");
  });
});

describe("client — a rejected bridge call is never reported as 'not running'", () => {
  test("the bridge_offline reason names both causes + the decisive manual check", () => {
    const tableStart = editorSrc.indexOf("UNVERIFIED_REASON_VI");
    expect(tableStart).toBeGreaterThan(-1);
    const start = editorSrc.indexOf("bridge_offline:", tableStart);
    expect(start).toBeGreaterThan(-1);
    const entry = editorSrc.slice(start, start + 700);
    expect(entry).toContain("hoặc trình duyệt đã chặn");
    expect(entry).toContain("127.0.0.1:4173/health");
    expect(entry).not.toContain("Cầu nối chưa chạy trên máy bạn");
  });

  test("the panel header no longer asserts the bridge is down", () => {
    expect(editorSrc).not.toContain("cầu nối chưa chạy — chưa đo được");
    expect(editorSrc).toContain("chưa gọi được cầu nối — chưa đo được");
  });
});
