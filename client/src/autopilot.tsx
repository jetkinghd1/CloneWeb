// Build 43 — Presence heartbeat + Preflight badge + Autopilot
// surface (WS3 client + WS4).
//
// The diagnosis this answers (Carbon): the bottleneck was the
// owner acting as a manual bridge — reinstalling Companion
// zips, pressing F5, babysitting tabs. This bar removes the
// human from the loop:
// - every ~10s the open tab writes its presence heartbeat
//   (machine, app build, last-seen Companion version, bridge
//   reachability) so the server's preflight can judge reality;
// - the readiness badge shows the EXACT blocker the preflight
//   names (or ready) — the same reason queueVerificationJob
//   refuses with;
// - when the server runs a newer build, the tab reloads
//   itself (never over unsaved edits) — no more manual F5;
// - [Sync 4 Benchmarks] walks the benchmark URLs: fresh vault
//   entry → done; a Companion manifest waiting on the bridge →
//   converted into a vault capture; otherwise the row names
//   the one human step that remains (open the page, capture).
// - [▶ Verify Ready Build] + the persisted Auto-run toggle:
//   with the toggle ON (the owner's grant), a READY build —
//   preflight green + static Gate-3 half green — fires the
//   Companion's generic Stage-3 runner automatically.
import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { acquireWork } from "./work-arbiter";
import { BUILD_ID } from "./build-info";
import {
  bridgeCall,
  bridgeReleaseOf,
  probeCompanionVersion,
  windowCompanionChannel,
} from "./bridge-transport";
import { fetchBridgeManifest } from "./verification";
import { vaultArgsFromManifest } from "./vault-contract";
import { CURRENT_COMPANION_VERSION } from "./parity-probes";
import { queueWatchdog } from "./clone-shared";

export const BENCHMARK_URLS: { name: string; url: string }[] = [
  { name: "Stepprs", url: "https://stepprs.com/products/massage" },
  { name: "CloudSole", url: "https://shopcloudsole.com/products/cloudsole-insoles" },
  { name: "FeetyFirst", url: "https://feetyfirst.com/products/cloud-insoles" },
  { name: "Steppillow", url: "https://steppillow.com/products/steppillow-insoles" },
];

const BRIDGE_BASE = "http://127.0.0.1:4173";

const REASON_TEXT: Record<string, string> = {
  no_presence: "Chưa có tab app nào đang mở báo danh — mở app trên máy của bạn.",
  presence_stale: "Tab app không còn báo danh (quá 30s) — quay lại tab app.",
  companion_outdated: `Companion chưa đạt ${CURRENT_COMPANION_VERSION} — cài bản Companion ${CURRENT_COMPANION_VERSION}.`,
  bridge_unreachable: "Bridge Local Preview (127.0.0.1:4173) chưa chạy.",
  no_vault_source: "Chưa có capture Vault cho trang này — Sync benchmark trước.",
  static_gate3_blockers: "Cổng tĩnh Gate 3 còn blocker (xem chi tiết bên dưới).",
};

function machineLabel(): string {
  try {
    const KEY = "csp-machine-label";
    let label = window.localStorage.getItem(KEY);
    if (!label) {
      label = `${navigator.platform || "machine"}-${Math.random()
        .toString(36)
        .slice(2, 8)}`;
      window.localStorage.setItem(KEY, label);
    }
    return label;
  } catch {
    return "machine";
  }
}

function lastCompanionVersion(): string {
  try {
    return window.sessionStorage.getItem("csp-companion-version") ?? "";
  } catch {
    return "";
  }
}

// Build 43 amendment (Carbon Q6) — the auto-reload
// dictation guard: the app tab NEVER reloads while a text
// field is focused or received input within the last 10s,
// and any unsent text is persisted to sessionStorage before
// a reload and restored after it. The owner dictates by
// voice into these fields; a reload mid-dictation loses the
// sentence and steals the moment.
const UNSENT_KEY = "csp-unsent-text";
let lastInputAt = 0;

function isTextField(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === "TEXTAREA") return true;
  if (tag === "INPUT") {
    const t = (el as HTMLInputElement).type;
    return t === "text" || t === "search" || t === "url" || t === "";
  }
  return (el as HTMLElement).isContentEditable === true;
}

function fieldKey(el: Element, index: number): string {
  return (
    el.id ||
    el.getAttribute("name") ||
    el.getAttribute("placeholder") ||
    `field-${index}`
  );
}

function persistUnsentText(): void {
  try {
    const fields = Array.from(
      document.querySelectorAll("input, textarea, [contenteditable]"),
    ).filter((el) => isTextField(el));
    const saved: { key: string; value: string }[] = [];
    fields.forEach((el, i) => {
      const value = (el as HTMLElement).isContentEditable
        ? (el as HTMLElement).innerText
        : (el as HTMLInputElement).value;
      if (value) saved.push({ key: fieldKey(el, i), value });
    });
    if (saved.length > 0) {
      window.sessionStorage.setItem(UNSENT_KEY, JSON.stringify(saved));
    }
  } catch {
    // Storage unavailable — the guard still prevents the
    // reload while the user is typing.
  }
}

function restoreUnsentText(): void {
  try {
    const raw = window.sessionStorage.getItem(UNSENT_KEY);
    if (!raw) return;
    window.sessionStorage.removeItem(UNSENT_KEY);
    const saved = JSON.parse(raw) as { key: string; value: string }[];
    const fields = Array.from(
      document.querySelectorAll("input, textarea, [contenteditable]"),
    ).filter((el) => isTextField(el));
    fields.forEach((el, i) => {
      const hit = saved.find((s) => s.key === fieldKey(el, i));
      if (!hit) return;
      if ((el as HTMLElement).isContentEditable) {
        (el as HTMLElement).innerText = hit.value;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        return;
      }
      const input = el as HTMLInputElement;
      const proto =
        input.tagName === "TEXTAREA"
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(input, hit.value);
      else input.value = hit.value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  } catch {
    // A failed restore loses nothing the reload didn't
    // already cost; never block the bar over it.
  }
}

type Readiness = {
  ready: boolean;
  reason: string;
  serverBuildId: string;
} | null;

type SyncRow = { name: string; url: string; state: string };

export function AutopilotBar(props: { analysisId: number | null }) {
  const [readiness, setReadiness] = useState<Readiness>(null);
  const [syncRows, setSyncRows] = useState<SyncRow[] | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [verifyNote, setVerifyNote] = useState("");
  const [autoRun, setAutoRun] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("csp-autopilot") === "on";
    } catch {
      return false;
    }
  });
  const firedForRef = useRef<string>("");

  // Heartbeat (~10s) + readiness poll (~15s) + auto-reload.
  useEffect(() => {
    let stopped = false;
    // Defect 3 (Build 44): reachability hysteresis — the
    // bridge is a single-threaded listener and the MV3
    // service worker sleeps; one slow beat must not flap the
    // readiness badge. Two consecutive failures report down.
    let lastReachable = false;
    let failStreak = 0;
    let lastBridgeRelease = "";
    const beat = async () => {
      // Defect 1 (Build 44): the Companion version is
      // MEASURED every beat by asking the Companion itself
      // (bridge:companion_info → the SW reads its own
      // manifest). The sessionStorage value remains only as
      // a fallback for a beat where the probe times out.
      const [health, probedVersion] = await Promise.all([
        bridgeCall({
          base: BRIDGE_BASE,
          path: "/health",
          command: "bridge:health",
          timeoutMs: 9000,
        }).catch(() => null),
        probeCompanionVersion(windowCompanionChannel).catch(() => ""),
      ]);
      if (health && health.ok) {
        failStreak = 0;
        lastReachable = true;
        // Defect 2 (Build 44): /health names the field
        // `release`, not `buildId`.
        lastBridgeRelease = bridgeReleaseOf(health.body);
      } else {
        failStreak += 1;
        if (failStreak >= 2) lastReachable = false;
      }
      if (probedVersion) {
        try {
          window.sessionStorage.setItem(
            "csp-companion-version",
            probedVersion,
          );
        } catch {
          // The beat still reports the probed value directly.
        }
      }
      try {
        await api.reportClientPresence({
          machineLabel: machineLabel(),
          appBuildId: BUILD_ID,
          companionVersion: probedVersion || lastCompanionVersion(),
          bridgeReachable: lastReachable,
          bridgeBuildId: lastBridgeRelease,
        });
      } catch {
        // The heartbeat is best-effort; the readiness poll
        // below surfaces a dead server honestly.
      }
    };
    const poll = async () => {
      try {
        const r = await api.getPresenceReadiness({});
        if (stopped) return;
        setReadiness(r);
        // Auto-reload: the server runs a newer build → reload
        // onto it, no F5. Dictation guard (Q6): never while a
        // text field is focused or received input within the
        // last 10s; unsent text is persisted first and
        // restored by the mount effect after the reload.
        if (r.serverBuildId && r.serverBuildId !== BUILD_ID) {
          const typingNow =
            isTextField(document.activeElement) ||
            Date.now() - lastInputAt < 10_000;
          if (!typingNow) {
            persistUnsentText();
            window.location.reload();
          }
        }
      } catch {
        if (!stopped) setReadiness(null);
      }
    };
    const noteInput = (e: Event) => {
      if (isTextField(e.target as Element | null)) {
        lastInputAt = Date.now();
      }
    };
    window.addEventListener("input", noteInput, true);
    window.addEventListener("focusin", noteInput, true);
    void beat();
    void poll();
    const beatTimer = window.setInterval(() => void beat(), 10_000);
    const pollTimer = window.setInterval(() => void poll(), 15_000);
    return () => {
      stopped = true;
      window.clearInterval(beatTimer);
      window.clearInterval(pollTimer);
      window.removeEventListener("input", noteInput, true);
      window.removeEventListener("focusin", noteInput, true);
    };
  }, []);

  // Restore any unsent text a guarded reload persisted.
  useEffect(() => {
    restoreUnsentText();
  }, []);

  const runStage3 = async (analysisId: number): Promise<string> => {
    const gate = await api.getStage3Readiness({ analysisId });
    if (!gate.ready) {
      return `Chưa READY_FOR_STAGE_3: ${REASON_TEXT[gate.reason] ?? gate.reason}${
        gate.blockers.length > 0 ? ` — blockers: ${gate.blockers.join(", ")}` : ""
      }`;
    }
    const reply = await windowCompanionChannel.request(
      "bridge:stage3_run",
      {
        draftId: String(analysisId),
        // Carbon Q2: measure the clone in the harness iframe
        // at exactly the capture's recorded viewport.
        vw: gate.capturedViewport?.innerWidth ?? 0,
        vh: gate.capturedViewport?.innerHeight ?? 0,
      },
      60_000,
    );
    if (!reply.ok) {
      return `Runner không chạy được (${reply.error ?? "companion_unreachable"}) — kiểm tra Companion 2.0 + bridge.`;
    }
    const probe = (
      reply.body as { probe?: { brokenImages?: string[]; geometryMap?: unknown[] } } | null
    )?.probe;
    return `Stage 3 runner xong: ${probe?.geometryMap?.length ?? 0} phần tử đo được, ${probe?.brokenImages?.length ?? 0} ảnh hỏng. Báo cáo đầy đủ chạy qua nút kiểm chứng trong editor.`;
  };

  // Auto-run: the toggle is the owner's grant — when it is ON
  // and this tab is preflight-ready, a saved draft on the
  // current build fires the runner once per draft.
  useEffect(() => {
    if (!autoRun || !readiness?.ready || props.analysisId == null) return;
    const key = `${props.analysisId}|${BUILD_ID}`;
    if (firedForRef.current === key) return;
    firedForRef.current = key;
    void (async () => {
      try {
        setVerifyNote(await runStage3(props.analysisId!));
      } catch (e) {
        setVerifyNote(`Autopilot lỗi: ${String(e).slice(0, 160)}`);
      }
    })();
  }, [autoRun, readiness?.ready, props.analysisId]);

  // Q7: the export staleness prompt's [Sync Fresh Store
  // First] choice lands here as a session flag — when the
  // bar mounts with the flag set, Sync runs once on its own.
  const syncRequestedRef = useRef(false);
  useEffect(() => {
    if (syncRequestedRef.current) return;
    let wanted = false;
    try {
      wanted = window.sessionStorage.getItem("csp-sync-requested") === "1";
      if (wanted) window.sessionStorage.removeItem("csp-sync-requested");
    } catch {
      wanted = false;
    }
    if (!wanted) return;
    syncRequestedRef.current = true;
    void syncBenchmarks();
    // syncBenchmarks is re-created per render; this mount-only
    // effect intentionally runs it once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Build 46: reasons are DATA now, not guesses — the SW's
  // sync_capture returns a per-URL outcome (captured | failed
  // + reason), and a bridge manifest that cannot enter the
  // Vault yields its contract violation. Both land here so
  // the second pass can name the real cause on the row.
  const syncOutcomesRef = useRef<Record<string, string>>({});
  const syncCapturedRef = useRef<Record<string, string>>({});
  const staleReasonsRef = useRef<Record<string, string>>({});

  const syncBenchmarks = async (secondPass = false) => {
    setSyncing(true);
    const rows: SyncRow[] = [];
    const missing: { name: string; url: string }[] = [];
    for (const b of BENCHMARK_URLS) {
      try {
        const got = await api.getVaultCapture({ url: b.url });
        if (got.entry && !got.entry.expired) {
          // Build 48 (B9a): freshness is versioned. A capture
          // taken by an OLDER Companion than the current one
          // lacks the current sensors' data (the 2.0.3
          // countdown sensor had no Stepprs reading until the
          // owner re-captured BY HAND, because Sync kept
          // calling the 2.0.2 vault entry "fresh"). Such an
          // entry is stale: remember why and fall through to
          // the capture path instead of short-circuiting.
          const entryVersion = got.entry.companionVersion || "";
          const versionStale = (() => {
            if (!entryVersion) return true;
            const a = entryVersion
              .split(".")
              .map((x) => parseInt(x, 10) || 0);
            const b2 = CURRENT_COMPANION_VERSION.split(".").map(
              (x) => parseInt(x, 10) || 0,
            );
            for (let i = 0; i < Math.max(a.length, b2.length); i++) {
              const d = (a[i] ?? 0) - (b2[i] ?? 0);
              if (d !== 0) return d < 0;
            }
            return false;
          })();
          if (!versionStale) {
            rows.push({
              name: b.name,
              url: b.url,
              state: `✓ Vault tươi (capture ${got.entry.capturedAt.slice(0, 10)}, ${got.entry.capturedCurrency || "?"}${got.entry.captureMethod === "manual_popup" ? ", chụp thủ công qua popup" : ""})`,
            });
            continue;
          }
          staleReasonsRef.current[b.url] =
            `capture bởi Companion ${entryVersion || "(không rõ phiên bản)"} — cũ hơn bản hiện hành ${CURRENT_COMPANION_VERSION}, cần chụp lại để có dữ liệu sensor mới`;
        }
        const manifest = await fetchBridgeManifest(b.url).catch(() => null);
        if (manifest) {
          // Build 51 (A4): freshness floor for bridge
          // manifests. The bridge store is last-write-wins
          // with no semantics — all morning on 2026-12-04 it
          // served a Companion 1.14.0 manifest for Stepprs
          // while 2.0.6 was installed, because the automated
          // capture never re-fired. A manifest below the
          // current Companion floor, or OLDER than the newest
          // vault capture for the URL (e.g. a manual popup
          // capture), is refused BY NAME and the URL falls
          // through to the fresh-capture path.
          const mVer = (manifest as { companionVersion?: string })
            .companionVersion ?? "";
          const mAt = (manifest as { capturedAt?: string }).capturedAt ?? "";
          const belowFloor = (() => {
            if (!mVer) return true;
            const a = mVer.split(".").map((x) => parseInt(x, 10) || 0);
            const b2 = CURRENT_COMPANION_VERSION.split(".").map(
              (x) => parseInt(x, 10) || 0,
            );
            for (let i = 0; i < Math.max(a.length, b2.length); i++) {
              const d = (a[i] ?? 0) - (b2[i] ?? 0);
              if (d !== 0) return d < 0;
            }
            return false;
          })();
          const vaultAt = got.entry?.capturedAt ?? "";
          if (belowFloor || (vaultAt && mAt && mAt < vaultAt)) {
            staleReasonsRef.current[b.url] = belowFloor
              ? `bridge manifest bởi Companion ${mVer || "(không rõ)"} — dưới floor ${CURRENT_COMPANION_VERSION}, từ chối dùng, cần capture mới`
              : `bridge manifest (${mAt.slice(0, 16)}) cũ hơn capture trong Vault (${vaultAt.slice(0, 16)}) — từ chối dùng bản cũ`;
            missing.push({ name: b.name, url: b.url });
            rows.push({
              name: b.name,
              url: b.url,
              state: `⏳ Manifest cầu nối đã cũ — ${staleReasonsRef.current[b.url]}`,
            });
            continue;
          }
          // A manifest in hand is a measured Companion
          // version — seed the stash the heartbeat falls
          // back to (the per-beat probe stays authoritative).
          const seenVersion = (
            manifest as { companionVersion?: string }
          ).companionVersion;
          if (seenVersion) {
            try {
              window.sessionStorage.setItem(
                "csp-companion-version",
                seenVersion,
              );
            } catch {
              // Fallback only — a storage failure changes
              // nothing about the Sync itself.
            }
          }
          // Build 46: ONE conversion, owned by the shared
          // vault contract. A manifest that can never enter
          // the Vault (error manifest, oversize HTML, a stale
          // 1.x shape with an out-of-contract field) does NOT
          // die inside the action with a masked error — the
          // URL is treated as needing a FRESH capture and the
          // violation is remembered for the row.
          const converted = vaultArgsFromManifest(
            manifest as unknown as Record<string, unknown>,
            b.url,
          );
          if ("violation" in converted) {
            staleReasonsRef.current[b.url] = converted.violation.reason;
          } else {
            const saved = await api.saveVaultCapture({
              ...converted.args,
              // Build 51 (A4): the same capture refreshes
              // source_manifests server-side in the same call.
              behaviorManifestJson: JSON.stringify(manifest),
            });
            if (!saved.ok) {
              rows.push({
                name: b.name,
                url: b.url,
                state: `✗ Vault từ chối: ${saved.error?.message ?? "không rõ lý do"}`,
              });
              continue;
            }
            rows.push({
              name: b.name,
              url: b.url,
              state: `✓ Đã khoá vào Vault (capture #${saved.id}, mirror ${saved.mirrored} file)`,
            });
            continue;
          }
        }
        missing.push({ name: b.name, url: b.url });
        rows.push({
          name: b.name,
          url: b.url,
          state: secondPass
            ? (() => {
                const outcome = syncOutcomesRef.current[b.url];
                if (outcome) {
                  return outcome.startsWith("capture_")
                    ? `✗ NEEDS_COMPANION_SYNC — ${outcome}`
                    : `⏳ Chưa có capture — ${outcome}`;
                }
                const stale = staleReasonsRef.current[b.url];
                if (stale) return `⏳ Chưa có capture — ${stale}`;
                // Build 48 (B10a): the SW said "captured" but
                // no manifest for this URL reached the store —
                // name the inconsistency, never silence.
                const capturedNote = syncCapturedRef.current[b.url];
                if (capturedNote) {
                  return `⏳ Chưa có capture — capture_ok_but_manifest_missing: Companion báo đã chụp (${capturedNote}) nhưng bridge chưa có manifest cho URL này — thử Sync lại`;
                }
                return "⏳ Chưa có capture — Companion không báo lý do (kiểm tra cửa sổ capture + bridge).";
              })()
            : "⏳ Chưa có capture — đang mở cửa sổ capture 1440×900…",
        });
      } catch (e) {
        rows.push({
          name: b.name,
          url: b.url,
          state: `✗ Lỗi: ${String(e).slice(0, 120)}`,
        });
      }
    }
    setSyncRows(rows);
    syncRowsRef.current = rows;
    // Carbon Q2/Q6: the missing captures are taken by ONE
    // dedicated capture window (owner-initiated — this click),
    // sequentially in a single tab; then the pass re-runs for
    // those URLs and locks the fresh manifests into the Vault.
    if (missing.length > 0 && !secondPass) {
      try {
        const reply = await windowCompanionChannel.request(
          "bridge:sync_capture",
          { urls: missing.map((m) => m.url) },
          300_000,
        );
        if (reply.ok) {
          const outcomes = (
            reply as {
              outcomes?: { url: string; status: string; reason: string }[];
            }
          ).outcomes;
          if (Array.isArray(outcomes)) {
            for (const o of outcomes) {
              if (o.status !== "captured" && o.reason) {
                syncOutcomesRef.current[o.url] = o.reason;
              }
              if (o.status === "captured") {
                syncCapturedRef.current[o.url] = o.reason || "captured";
              }
            }
          }
          setSyncing(false);
          await syncBenchmarks(true);
          return;
        }
        // Build 47 (M1): the channel answered but not ok —
        // every still-missing URL gets THAT reason and the
        // second pass renders it, instead of silence.
        for (const m of missing) {
          syncOutcomesRef.current[m.url] ??=
            `sync_channel_error: ${String(reply.error ?? "kênh Companion không trả lời").slice(0, 140)}`;
        }
        setSyncing(false);
        await syncBenchmarks(true);
        return;
      } catch (e) {
        // Build 47 (M1): the channel itself threw (timeout /
        // no answer) — name it on every missing row rather
        // than leaving the first-pass placeholder text.
        for (const m of missing) {
          syncOutcomesRef.current[m.url] ??=
            `sync_channel_error: ${String(e instanceof Error ? e.message : e).slice(0, 140)}`;
        }
        setSyncing(false);
        await syncBenchmarks(true);
        return;
      }
    }
    setSyncing(false);
    return syncRowsRef.current;
  };

  // Build 50 (A4): the one-button unattended pipeline —
  // Sync → build drafts from the Vault → queue Stage 3 for
  // every fresh draft. Each stage reports by name per
  // benchmark; a failure names its stage and never stops
  // the other benchmarks. Claimed jobs then run through the
  // App claim loop with no further clicks.
  const syncRowsRef = useRef<SyncRow[]>([]);
  const [pipelineRows, setPipelineRows] = useState<
    { name: string; state: string }[] | null
  >(null);
  const [pipelineRunning, setPipelineRunning] = useState(false);
  const [pipelineWaiting, setPipelineWaiting] = useState(false);
  const runFullPipeline = async () => {
    setPipelineRunning(true);
    setPipelineRows(null);
    // Build 51 (Step 5): the serialized workflow — a
    // pipeline request during a verification run WAITS for
    // the work gate (it must not rebuild or re-queue work
    // against the draft under test); the wait is shown, not
    // silent, and never a terminal failure.
    setPipelineWaiting(true);
    const releasePipeline = await acquireWork("pipeline");
    setPipelineWaiting(false);
    try {
      await runFullPipelineGated();
    } finally {
      releasePipeline();
      setPipelineRunning(false);
    }
  };
  const runFullPipelineGated = async () => {
    const lines: { name: string; state: string }[] = [];
    const rows = (await syncBenchmarks().catch(() => null)) ?? syncRowsRef.current;
    for (const b of BENCHMARK_URLS) {
      const row = rows.find((r) => r.url === b.url);
      if (!row || !row.state.startsWith("✓")) {
        lines.push({
          name: b.name,
          state: `✗ Chặng Sync: ${row?.state ?? "không có hàng Sync"}`,
        });
        continue;
      }
      let draftId: number | null = null;
      try {
        const built = await api.buildDraftFromVault({ url: b.url });
        draftId = built.id;
      } catch (e) {
        lines.push({
          name: b.name,
          state: `✓ Sync · ✗ Chặng Dựng nháp: ${String(e instanceof Error ? e.message : e).slice(0, 140)}`,
        });
        continue;
      }
      try {
        const q = await api.queueVerificationJob({ analysisId: draftId });
        lines.push({
          name: b.name,
          state: `✓ Sync · ✓ Dựng nháp #${draftId} · ✓ Stage 3 đã xếp (job #${q.job.id}) — báo cáo tự chạy qua vòng claim của app, không cần bấm thêm`,
        });
      } catch (e) {
        lines.push({
          name: b.name,
          state: `✓ Sync · ✓ Dựng nháp #${draftId} · ✗ Chặng Xếp Stage 3: ${String(e instanceof Error ? e.message : e).slice(0, 140)}`,
        });
      }
    }
    setPipelineRows(lines);
  };

  // Build 50 (A3): the queue watchdog — a job queued >2 min
  // while presence is ready means the claim loop wedged;
  // the panel names it instead of a silent expiry.
  const [watchdogNote, setWatchdogNote] = useState("");
  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      try {
        const l = await api.listVerificationJobs({ limit: 10 });
        if (stopped) return;
        const w = queueWatchdog({
          jobs: l.jobs.map((j) => ({
            id: j.id,
            state: j.state,
            createdAtMs: Date.parse(j.createdAt),
          })),
          presenceReady: readiness?.ready === true,
          claimBlockedReason: "",
          nowMs: Date.now(),
        });
        setWatchdogNote(
          w
            ? `⚠ Watchdog: job #${w.jobId} đã chờ ${Math.round(w.waitedMs / 60000)} phút chưa được claim dù presence sẵn sàng — ${w.reason}. Kiểm tra tab app đang mở (vòng claim chạy trong tab app).`
            : "",
        );
      } catch {
        if (!stopped) setWatchdogNote("");
      }
    };
    void tick();
    const t = window.setInterval(() => void tick(), 30_000);
    return () => {
      stopped = true;
      window.clearInterval(t);
    };
  }, [readiness?.ready]);

  const ready = readiness?.ready === true;
  return (
    <div
      style={{
        border: "1.5px solid var(--border)",
        borderRadius: 12,
        padding: "10px 14px",
        marginBottom: 16,
        background: "var(--surface)",
      }}
    >
      {syncing && (
        <div
          role="status"
          style={{
            background: "#fdf6e0",
            border: "1px solid #f0d48a",
            color: "#6b5410",
            borderRadius: 8,
            padding: "6px 10px",
            marginBottom: 8,
            fontWeight: 600,
          }}
        >
          ⏸ Đang Sync — tạm dừng gõ phím / đọc voice tới khi
          xong (cửa sổ capture đang chạy).
        </div>
      )}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 10,
          alignItems: "center",
        }}
      >
        <span
          style={{
            fontWeight: 700,
            color: ready ? "#16a34a" : "#dc2626",
          }}
        >
          {readiness === null
            ? "⏳ Đang kiểm tra readiness…"
            : ready
              ? "🟢 Sẵn sàng kiểm chứng"
              : `🔴 Chưa sẵn sàng: ${REASON_TEXT[readiness.reason] ?? readiness.reason}`}
        </span>
        <button
          type="button"
          onClick={() => void syncBenchmarks()}
          disabled={syncing}
          style={{ padding: "6px 12px", borderRadius: 8 }}
        >
          {syncing ? "Đang sync…" : "Sync 4 Benchmarks"}
        </button>
        <button
          type="button"
          disabled={pipelineRunning || syncing}
          onClick={() => void runFullPipeline()}
          style={{ padding: "6px 12px", borderRadius: 8, fontWeight: 600 }}
        >
          {pipelineWaiting
            ? "Đang chờ kiểm chứng kết thúc…"
            : pipelineRunning
              ? "Đang chạy pipeline…"
              : "▶▶ Chạy toàn trình (Sync → Dựng nháp → Stage 3)"}
        </button>
        <button
          type="button"
          disabled={props.analysisId == null}
          onClick={() => {
            if (props.analysisId == null) return;
            void (async () => {
              setVerifyNote("Đang chạy…");
              try {
                setVerifyNote(await runStage3(props.analysisId!));
              } catch (e) {
                setVerifyNote(`Lỗi: ${String(e).slice(0, 160)}`);
              }
            })();
          }}
          style={{ padding: "6px 12px", borderRadius: 8 }}
        >
          ▶ Verify Ready Build
        </button>
        <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <input
            type="checkbox"
            checked={autoRun}
            onChange={(e) => {
              setAutoRun(e.target.checked);
              try {
                window.localStorage.setItem(
                  "csp-autopilot",
                  e.target.checked ? "on" : "off",
                );
              } catch {
                // Persistence is a convenience; the toggle still works.
              }
            }}
          />
          Auto-run Stage 3 khi READY
        </label>
      </div>
      {verifyNote ? (
        <div style={{ marginTop: 8, fontSize: 13 }}>{verifyNote}</div>
      ) : null}
      {syncRows ? (
        <ul style={{ marginTop: 8, fontSize: 13, paddingLeft: 18 }}>
          {syncRows.map((r) => (
            <li key={r.url}>
              <strong>{r.name}</strong>: {r.state}
            </li>
          ))}
        </ul>
      ) : null}
      {pipelineRows ? (
        <ul style={{ marginTop: 8, fontSize: 13, paddingLeft: 18 }}>
          {pipelineRows.map((r) => (
            <li key={r.name}>
              <strong>{r.name}</strong>: {r.state}
            </li>
          ))}
        </ul>
      ) : null}
      {watchdogNote ? (
        <div style={{ marginTop: 8, fontSize: 13, color: "#b02a2a" }}>{watchdogNote}</div>
      ) : null}
    </div>
  );
}
