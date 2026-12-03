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
import { BUILD_ID } from "./build-info";
import { bridgeCall, windowCompanionChannel } from "./bridge-transport";
import { fetchBridgeManifest } from "./verification";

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
  companion_outdated: "Companion chưa đạt 2.0.0 — cài bản Companion 2.0.0.",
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

type Readiness = {
  ready: boolean;
  reason: string;
  serverBuildId: string;
} | null;

type SyncRow = { name: string; url: string; state: string };

export function AutopilotBar(props: {
  analysisId: number | null;
  /** The visual editor is open: the user may be mid-edit, so
   *  the auto-reload stands down (the badge still reports). */
  editorOpen: boolean;
}) {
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
    const beat = async () => {
      let bridgeReachable = false;
      let bridgeBuildId = "";
      try {
        const health = await bridgeCall({
          base: BRIDGE_BASE,
          path: "/health",
          command: "bridge:health",
          timeoutMs: 3000,
        });
        if (health.ok) {
          bridgeReachable = true;
          const body = health.body as { buildId?: string } | null;
          bridgeBuildId = body?.buildId ?? "";
        }
      } catch {
        bridgeReachable = false;
      }
      try {
        await api.reportClientPresence({
          machineLabel: machineLabel(),
          appBuildId: BUILD_ID,
          companionVersion: lastCompanionVersion(),
          bridgeReachable,
          bridgeBuildId,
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
        // onto it, no F5. The one stand-down: the visual
        // editor is open (the user may be mid-edit) — the
        // reload then waits for a dashboard visit or a manual
        // refresh, never yanks an editing session.
        if (
          r.serverBuildId &&
          r.serverBuildId !== BUILD_ID &&
          !props.editorOpen
        ) {
          window.location.reload();
        }
      } catch {
        if (!stopped) setReadiness(null);
      }
    };
    void beat();
    void poll();
    const beatTimer = window.setInterval(() => void beat(), 10_000);
    const pollTimer = window.setInterval(() => void poll(), 15_000);
    return () => {
      stopped = true;
      window.clearInterval(beatTimer);
      window.clearInterval(pollTimer);
    };
  }, [props.editorOpen]);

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

  const syncBenchmarks = async (secondPass = false) => {
    setSyncing(true);
    const rows: SyncRow[] = [];
    const missing: { name: string; url: string }[] = [];
    for (const b of BENCHMARK_URLS) {
      try {
        const got = await api.getVaultCapture({ url: b.url });
        if (got.entry && !got.entry.expired) {
          rows.push({
            name: b.name,
            url: b.url,
            state: `✓ Vault tươi (capture ${got.entry.capturedAt.slice(0, 10)}, ${got.entry.capturedCurrency || "?"})`,
          });
          continue;
        }
        const manifest = await fetchBridgeManifest(b.url).catch(() => null);
        if (manifest) {
          const raw = (manifest as { rawV2?: Record<string, unknown> }).rawV2;
          const saved = await api.saveVaultCapture({
            url: b.url,
            capturedCurrency:
              (raw?.capturedCurrency as string) ??
              (manifest as { currencySymbol?: string }).currencySymbol ??
              "",
            companionVersion:
              (manifest as { companionVersion?: string }).companionVersion ?? "",
            capturedAtIso: (manifest as { capturedAt?: string }).capturedAt,
            renderedHtml:
              (raw?.renderedHtml as string) ??
              (manifest as { renderedHtml?: string }).renderedHtml ??
              "",
            cssBundle:
              (raw?.cssBundle as string[]) ??
              (manifest as { resolvedStylesheets?: string[] })
                .resolvedStylesheets ??
              [],
            shopifyProductJson:
              (raw?.shopifyProductJson as string) ??
              (manifest as { sameOriginProductJs?: string })
                .sameOriginProductJs ??
              "",
            capturedViewport: (() => {
              const vp = raw?.viewport as
                | { w?: number; h?: number }
                | undefined;
              return vp && typeof vp.w === "number" && typeof vp.h === "number"
                ? { innerWidth: vp.w, innerHeight: vp.h }
                : undefined;
            })(),
            elementGeometryMap:
              (raw?.elementGeometryMap as Record<string, unknown>[]) ?? [],
            tickDeltas:
              (raw?.tickDeltas as Record<string, unknown>[]) ?? [],
          });
          rows.push({
            name: b.name,
            url: b.url,
            state: `✓ Đã khoá vào Vault (capture #${saved.id}, mirror ${saved.mirrored} file)`,
          });
          continue;
        }
        missing.push({ name: b.name, url: b.url });
        rows.push({
          name: b.name,
          url: b.url,
          state: secondPass
            ? "⏳ Vẫn chưa có capture — trang có thể chặn hoặc Companion chưa sẵn sàng."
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
          setSyncing(false);
          await syncBenchmarks(true);
          return;
        }
      } catch {
        // Companion unreachable — the rows already say what
        // is missing; the manual popup path still works.
      }
    }
    setSyncing(false);
  };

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
    </div>
  );
}
