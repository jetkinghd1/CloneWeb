// Auto-verification jobs (2026-11-28): server-queued verification
// claimed by the user's machine via the Companion SW (pairing
// secret), executed by the app page with the manual core, settled
// with the stored report. Lifecycle honesty is the contract:
// queued → claimed → reported | failed | expired; an unclaimed
// job expires and NEVER produces a report; one job = one claim =
// one run; a wrong pairing secret is rejected before any job is
// touched.
import { describe, expect, test } from "bun:test";
import {
  effectiveVerificationJobState,
  hashPairingSecret,
  pairingSecretMatches,
  pickClaimableJob,
  VERIFICATION_JOB_CLAIM_TTL_MS,
  VERIFICATION_JOB_QUEUE_TTL_MS,
  type VerificationJobLike,
} from "../server/src/actions";

const T0 = new Date("2026-11-28T07:00:00Z");
const job = (
  patch: Partial<VerificationJobLike> & { id: number },
): VerificationJobLike & { id: number } => ({
  state: "queued",
  createdAt: T0,
  claimedAt: null,
  expiresAt: new Date(T0.getTime() + VERIFICATION_JOB_QUEUE_TTL_MS),
  ...patch,
});

describe("pairing secret handling", () => {
  test("only the SHA-256 hash is ever handled server-side", () => {
    const h = hashPairingSecret("a-secret-of-some-length");
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain("a-secret");
    expect(hashPairingSecret("a-secret-of-some-length")).toBe(h);
    expect(hashPairingSecret("another-secret")).not.toBe(h);
  });

  test("matching is exact and garbage never matches or throws", () => {
    const stored = hashPairingSecret("correct-horse-battery");
    expect(pairingSecretMatches("correct-horse-battery", stored)).toBe(true);
    expect(pairingSecretMatches("wrong-horse-battery!", stored)).toBe(false);
    expect(pairingSecretMatches("correct-horse-battery", "")).toBe(false);
    expect(pairingSecretMatches("correct-horse-battery", "not-a-hash")).toBe(
      false,
    );
  });
});

describe("job lifecycle — effective states", () => {
  test("queued is claimable inside its window, expired after", () => {
    const j = job({ id: 1 });
    expect(effectiveVerificationJobState(j, T0)).toBe("queued");
    expect(
      effectiveVerificationJobState(
        j,
        new Date(T0.getTime() + VERIFICATION_JOB_QUEUE_TTL_MS + 1),
      ),
    ).toBe("expired");
  });

  test("claimed expires after the run deadline; terminal states are stable", () => {
    const c = job({ id: 2, state: "claimed", claimedAt: T0 });
    expect(
      effectiveVerificationJobState(
        c,
        new Date(T0.getTime() + VERIFICATION_JOB_CLAIM_TTL_MS - 1),
      ),
    ).toBe("claimed");
    expect(
      effectiveVerificationJobState(
        c,
        new Date(T0.getTime() + VERIFICATION_JOB_CLAIM_TTL_MS + 1),
      ),
    ).toBe("expired");
    for (const s of ["reported", "failed", "expired"] as const) {
      expect(
        effectiveVerificationJobState(
          job({ id: 3, state: s }),
          new Date(T0.getTime() + 999 * 60_000),
        ),
      ).toBe(s);
    }
  });

  test("pickClaimableJob takes the OLDEST live queued job only", () => {
    const now = new Date(T0.getTime() + 60_000);
    const jobs = [
      job({ id: 5, createdAt: new Date(T0.getTime() + 30_000) }),
      job({ id: 4, createdAt: T0 }),
      job({ id: 6, state: "claimed", claimedAt: T0 }),
      job({
        id: 3,
        createdAt: new Date(T0.getTime() - VERIFICATION_JOB_QUEUE_TTL_MS),
        expiresAt: new Date(T0.getTime() - 1),
      }),
    ];
    expect(pickClaimableJob(jobs, now)?.id).toBe(4);
    expect(pickClaimableJob([jobs[2]!], now)).toBeNull();
    expect(pickClaimableJob([], now)).toBeNull();
  });
});

const actionsSrc = await Bun.file("server/src/actions.ts").text();
const swSrc = await Bun.file("tools/chrome-companion/sw.js").text();
const relaySrc = await Bun.file("tools/chrome-companion/relay.js").text();
const appSrc = await Bun.file("client/src/App.tsx").text();
const editorSrc = await Bun.file("client/src/editor.tsx").text();
const manifest = JSON.parse(
  await Bun.file("tools/chrome-companion/manifest.json").text(),
) as { permissions?: string[]; host_permissions?: string[] };

describe("job actions — contract pins", () => {
  test("claim verifies the pairing BEFORE touching any job", () => {
    const at = actionsSrc.indexOf("claimVerificationJob: defineAction");
    const seg = actionsSrc.slice(at, at + 2600);
    const verifyAt = seg.indexOf("pairingSecretMatches");
    const pickAt = seg.indexOf("claimOldestQueuedVerificationJob");
    expect(verifyAt).toBeGreaterThan(-1);
    expect(pickAt).toBeGreaterThan(verifyAt);
    expect(seg).toContain('error: "pairing_rejected"');
  });

  test("claim + settle updates are state-guarded (one job = one run)", () => {
    expect(actionsSrc).toContain(
      'eq(schema.verificationJobs.state, "queued")',
    );
    expect(actionsSrc).toContain(
      'eq(schema.verificationJobs.state, "claimed")',
    );
  });

  test("complete binds the report to the job's own analysis", () => {
    const at = actionsSrc.indexOf("completeVerificationJob: defineAction");
    const seg = actionsSrc.slice(at, at + 2400);
    expect(seg).toContain("reports[0].analysisId !== job.analysisId");
    expect(seg).toContain('job.state !== "claimed"');
  });

  test("queue stamps the bounded expiry; pairing stores only the hash", () => {
    expect(actionsSrc).toContain("VERIFICATION_JOB_QUEUE_TTL_MS");
    const at = actionsSrc.indexOf("setPairingSecret: defineAction");
    const seg = actionsSrc.slice(at, at + 1600);
    expect(seg).toContain("secretHash: hash");
    expect(seg).not.toContain("secretHash: args.secret");
    const statusAt = actionsSrc.indexOf("getPairingStatus: defineAction");
    const statusSeg = actionsSrc.slice(statusAt, statusAt + 1200);
    expect(statusSeg).not.toContain("secretHash");
  });
});

describe("page claim channel — contract pins (2026-11-28 redesign)", () => {
  test("the SW no longer claims jobs (its /actions calls are 403)", () => {
    expect(swSrc).not.toContain("claimVerificationJob");
    expect(swSrc).not.toContain("csp-job-poll");
    expect(relaySrc).not.toContain("auto_job");
    // Permissions pinned exactly: 1.4.0 added "scripting" +
    // the shell hosts ONLY so the worker can re-inject the
    // relay into open shell tabs after install/update — the
    // job-claim ban above is unchanged (still no /actions use).
    expect(manifest.permissions).toEqual(["activeTab", "scripting"]);
    expect(manifest.host_permissions).toEqual([
      "http://127.0.0.1:4173/*",
      "https://muse.ai/*",
      "https://*.muse.ai/*",
    ]);
  });

  test("page claim is gated on an ACTIVE pairing before the atomic claim", () => {
    const at = actionsSrc.indexOf(
      "claimVerificationJobFromPage: defineAction",
    );
    const seg = actionsSrc.slice(at, at + 1500);
    const pairingAt = seg.indexOf("schema.appPairing");
    const claimAt = seg.indexOf("claimOldestQueuedVerificationJob");
    expect(pairingAt).toBeGreaterThan(-1);
    expect(claimAt).toBeGreaterThan(pairingAt);
    expect(seg).toContain('error: "not_paired"');
  });

  test("both claim channels share the one atomic claim core", () => {
    expect(actionsSrc).toContain(
      "export async function claimOldestQueuedVerificationJob",
    );
    const secretAt = actionsSrc.indexOf("claimVerificationJob: defineAction");
    expect(
      actionsSrc.slice(secretAt, secretAt + 2600),
    ).toContain("claimOldestQueuedVerificationJob");
  });

  test("clearPairingSecret deletes the pairing row (revoke path)", () => {
    const at = actionsSrc.indexOf("clearPairingSecret: defineAction");
    const seg = actionsSrc.slice(at, at + 900);
    expect(seg).toContain(".delete(schema.appPairing)");
    expect(seg).toContain("paired: false");
  });

  test("the app page polls, runs and settles jobs with the manual core", () => {
    expect(appSrc).toContain("claimVerificationJobFromPage");
    expect(appSrc).toContain("30_000");
    expect(appSrc).not.toContain("requestAutoVerificationJob");
    expect(editorSrc).toContain("completeVerificationJob");
    expect(editorSrc).toContain("failVerificationJob");
    expect(editorSrc).not.toContain("notifyAutoJobSettled");
    // The job path must run verification FRESH — the stored-report
    // restore is skipped when a job owns the open.
    expect(editorSrc).toContain("if (autoVerifyJob) return;");
  });

  test("the panel can rotate and revoke the pairing", () => {
    expect(editorSrc).toContain("clearPairingSecret");
    expect(editorSrc).toContain("Ghép cặp lại");
    expect(editorSrc).toContain("Huỷ ghép cặp");
    // Saving a (new) code returns the panel to the paired state.
    expect(editorSrc).toContain("setPairingEditing(false)");
  });
});
