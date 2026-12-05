import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

// Build 54 · A4 — the bridge serves each verify run its OWN
// package. The bridge is a Windows PowerShell program (it
// cannot execute in this sandbox), so the regression test
// pins the routing contract in its source — the same style
// as the capture/sw source pins elsewhere in the suite.
// The behavioral core: two runs posted back to back must
// land in two different directories, and a GET for run A
// must never be answered from run B's files.
const ps1 = readFileSync("tools/local-preview-bridge/bridge.ps1", "utf8");
const bat = readFileSync("tools/local-preview-bridge/Mo-Cau-Noi-Local-Preview.bat", "utf8");

describe("Build 54 · A4 — per-run verify packages in the bridge", () => {
  test("POST /verify writes into a per-run directory, never the shared root", () => {
    expect(ps1).toContain("$dest = Join-Path $VerifyRoot $runId");
    // The old shared-dest assignment must be gone from the verify branch.
    expect(ps1).not.toContain("if ($isVerify) { $dest = $VerifyRoot }");
    expect(ps1).not.toContain("if ($session.Kind -eq 'verify') { $dest = $VerifyRoot }");
    expect(ps1).toContain("$dest = Join-Path $VerifyRoot ([string]$session.RunId)");
  });
  test("run ids are validated before they become directory names", () => {
    expect(ps1).toContain("$runId -notmatch '^[A-Za-z0-9_-]+$'");
    expect(ps1).toContain("bad_run_id");
  });
  test("verify tabs open at the path-form URL so relative assets stay inside the run", () => {
    expect(ps1).toContain("$BaseUrl + 'verify/' + [Uri]::EscapeDataString($runId) + '/'");
    expect(ps1).not.toContain("'verify/?run='");
  });
  test("GET /verify is run-scoped and fails loudly for an unknown run (no silent substitution)", () => {
    expect(ps1).toContain("unknown_verify_run");
    expect(ps1).toContain("Send-StaticFile $res $req $runDir $rel");
    // The legacy ?run= entry redirects to the path form.
    expect(ps1).toContain("$res.StatusCode = 302");
  });
  test("GET /draft serves the LAST posted run's package, or a loud 404 when none exists", () => {
    expect(ps1).toContain("Send-StaticFile $res $req (Join-Path $VerifyRoot $LastVerifyRunId) $rel");
    expect(ps1).toContain("no_verify_package");
  });
  test("bridge release agrees across the banner, the /health payload and the .bat title", () => {
    const health = ps1.match(/"release":"(\d+\.\d+)"/)?.[1];
    const banner = ps1.match(/Cau noi Local Preview v(\d+\.\d+) dang chay/)?.[1];
    const title = bat.match(/Cau noi Local Preview v(\d+\.\d+)/)?.[1];
    expect(health).toBe("2.8");
    expect(banner).toBe(health);
    expect(title).toBe(health);
  });
});
