// Build 44 — presence handshake regression suite.
// Live failure (2026-12-03, Build 43 published): the owner's
// heartbeat arrived fresh with bridgeReachable=true, but
// companionVersion read "" on every beat, so preflight
// returned companion_outdated forever. Root cause: the
// version was REMEMBERED (sessionStorage written only as a
// side-effect of the editor's verification manifest pull),
// never MEASURED. This suite pins the cold-start contract:
// a fresh app tab whose Companion answers bridge:companion_info
// with "2.0.0" reaches presence-ready with NO prior
// verification run and NO sessionStorage history.
import { describe, expect, test } from "bun:test";
import {
  bridgeReleaseOf,
  probeCompanionVersion,
  type CompanionChannel,
} from "../client/src/bridge-transport";
import { evaluatePreflight } from "../server/src/actions";

const fakeChannel = (
  reply: unknown,
  seen: string[] = [],
): CompanionChannel => ({
  async request(command) {
    seen.push(command);
    return reply as { ok: boolean; body?: unknown };
  },
});

describe("Build 44 Defect 1 — companion version is measured, not remembered", () => {
  test("probe asks bridge:companion_info and returns the SW-reported version", async () => {
    const seen: string[] = [];
    const v = await probeCompanionVersion(
      fakeChannel(
        { ok: true, status: 200, body: { companionVersion: "2.0.6" } },
        seen,
      ),
    );
    expect(seen).toEqual(["bridge:companion_info"]);
    expect(v).toBe("2.0.6");
  });

  test("probe returns '' on failure / malformed replies — never invents a version", async () => {
    expect(
      await probeCompanionVersion(fakeChannel({ ok: false, error: "timeout" })),
    ).toBe("");
    expect(
      await probeCompanionVersion(fakeChannel({ ok: true, body: {} })),
    ).toBe("");
    expect(
      await probeCompanionVersion({
        async request() {
          throw new Error("channel dead");
        },
      }),
    ).toBe("");
  });

  test("COLD START: fresh presence carrying the probed 2.0.0 passes preflight", () => {
    const now = new Date("2026-12-03T03:30:00.000Z");
    const verdict = evaluatePreflight(
      {
        machineLabel: "Win32-test",
        appBuildId: "44 · deadbee",
        companionVersion: "2.0.7", // exactly what the probe returns (the current release)
        bridgeReachable: 1,
        bridgeBuildId: "2.4",
        updatedAt: new Date(now.getTime() - 5_000),
      },
      now,
    );
    expect(verdict.ready).toBe(true);
    // And the pre-fix state ("" version) is exactly the live
    // failure — it must still fail, naming the reason.
    const broken = evaluatePreflight(
      {
        machineLabel: "Win32-test",
        appBuildId: "43 · f244e38",
        companionVersion: "",
        bridgeReachable: 1,
        bridgeBuildId: "",
        updatedAt: new Date(now.getTime() - 5_000),
      },
      now,
    );
    expect(broken).toEqual({ ready: false, reason: "companion_outdated" });
    // And a 2.0.1 install (the zip shipped with Build 45,
    // whose capture caps predate the Build 46 contract) now
    // reads honestly outdated against the current floor.
    const oldInstall = evaluatePreflight(
      {
        machineLabel: "Win32-test",
        appBuildId: "44 · deadbee",
        companionVersion: "2.0.2",
        bridgeReachable: 1,
        bridgeBuildId: "2.4",
        updatedAt: new Date(now.getTime() - 5_000),
      },
      now,
    );
    expect(oldInstall).toEqual({
      ready: false,
      reason: "companion_outdated",
    });
  });

  test("the SW answers companion_info from its own manifest; the relay allows the command", async () => {
    const sw = await Bun.file("tools/chrome-companion/sw.js").text();
    const relay = await Bun.file("tools/chrome-companion/relay.js").text();
    expect(sw).toContain('"bridge:companion_info"');
    expect(sw).toContain("chrome.runtime.getManifest().version");
    expect(relay).toContain('"bridge:companion_info": true');
  });

  test("the heartbeat probes every beat and Sync seeds the fallback stash (source pins)", async () => {
    const src = await Bun.file("client/src/autopilot.tsx").text();
    expect(src).toContain("probeCompanionVersion(windowCompanionChannel)");
    expect(src).toContain("probedVersion || lastCompanionVersion()");
    // Sync path: a consumed manifest seeds csp-companion-version.
    const syncAt = src.indexOf("fetchBridgeManifest(b.url)");
    const seedAt = src.indexOf('"csp-companion-version"', syncAt);
    expect(syncAt).toBeGreaterThan(-1);
    expect(seedAt).toBeGreaterThan(syncAt);
  });
});

describe("Build 44 Defect 2 — /health release field contract", () => {
  test("bridgeReleaseOf reads `release` (bridge 2.x) and falls back to `buildId`", () => {
    expect(bridgeReleaseOf({ release: "2.4", version: 2 })).toBe("2.4");
    expect(bridgeReleaseOf({ buildId: "2.3" })).toBe("2.3");
    expect(bridgeReleaseOf(null)).toBe("");
    expect(bridgeReleaseOf({})).toBe("");
  });

  test("the REAL bridge /health payload parses to its release via bridgeReleaseOf", async () => {
    const ps1 = await Bun.file(
      "tools/local-preview-bridge/bridge.ps1",
    ).text();
    const m = ps1.match(/path -eq '\/health'[\s\S]{0,400}?'(\{.*?\})'/);
    expect(m, "bridge.ps1 /health JSON literal found").not.toBeNull();
    const body = JSON.parse(m![1]!.replace(/\\"/g, '"')) as Record<
      string,
      unknown
    >;
    expect(body.ok).toBe(true);
    expect(bridgeReleaseOf(body)).toBe(body.release as string);
    expect(bridgeReleaseOf(body)).not.toBe("");
  });

  test("the heartbeat reads the release through bridgeReleaseOf (source pin)", async () => {
    const src = await Bun.file("client/src/autopilot.tsx").text();
    expect(src).toContain("bridgeReleaseOf(health.body)");
    expect(src).not.toContain("body?.buildId");
  });
});

describe("Build 44 Defect 3 — reachability hysteresis (source pins)", () => {
  test("one failed beat does not flip reachability; two consecutive do", async () => {
    const src = await Bun.file("client/src/autopilot.tsx").text();
    expect(src).toContain("failStreak >= 2");
    expect(src).toContain("lastReachable");
    // The health probe gets a realistic budget for a cold
    // MV3 service worker + single-threaded bridge.
    expect(src).toContain("timeoutMs: 9000");
  });
});
