// Clone Studio Companion — popup.
//
// Bấm nút → bảo content script (capture.js) đo hành vi trang đang
// mở → nhận Source Behavior Manifest → POST về cầu nối Local
// Preview (http://127.0.0.1:4173/manifest) để app lấy về. Cầu nối
// không chạy thì hiện nút tải file .json thay thế (giữ lại, app sẽ
// có đường nhập file ở lượt sau — còn hiện tại hãy bật cầu nối rồi
// ghi lại).

const BRIDGE_BASE = "http://127.0.0.1:4173";

const btn = document.getElementById("capture");
const status = document.getElementById("status");
const downloadBtn = document.getElementById("download");
let lastManifest = null;

function setStatus(text) {
  status.textContent = text;
}

async function postToBridge(manifest) {
  const res = await fetch(`${BRIDGE_BASE}/manifest`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: manifest.url, manifest }),
  });
  if (!res.ok) throw new Error(`Cầu nối trả HTTP ${res.status}`);
  const body = await res.json().catch(() => null);
  if (!body?.ok) throw new Error("Cầu nối không xác nhận đã nhận manifest.");
}

btn.addEventListener("click", async () => {
  btn.disabled = true;
  downloadBtn.style.display = "none";
  setStatus("Đang đo hành vi trang (mất khoảng 2 giây)…");
  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    if (!tab?.id) throw new Error("Không thấy tab đang mở.");
    const response = await chrome.tabs.sendMessage(tab.id, {
      type: "csp-capture-behavior",
    });
    if (!response?.ok || !response.manifest) {
      throw new Error(
        "Trang không trả lời — hãy tải lại trang rồi thử lại (trang nội bộ chrome:// không ghi được).",
      );
    }
    lastManifest = response.manifest;
    const m = lastManifest;
    const summary =
      `Đã ghi: ${m.videos.length} video · countdown ${m.countdown.present ? "có" : "không"} · ` +
      `gallery ${m.gallery.slideCount} slide · accordion ${m.accordions.itemCount} mục · ` +
      `${m.priceSamples.length} mẫu giá.`;
    try {
      await postToBridge(m);
      setStatus(`${summary}\n✓ Đã gửi về cầu nối — mở Clone Studio Pro, bản clone của trang này sẽ đối chiếu được hành vi nguồn.`);
    } catch (err) {
      setStatus(
        `${summary}\n⚠ Chưa gửi được về cầu nối (${err instanceof Error ? err.message : String(err)}). Hãy chạy file Mo-Cau-Noi-Local-Preview.bat (cầu nối v2) rồi bấm ghi lại, hoặc tải file manifest bên dưới để giữ.`,
      );
      downloadBtn.style.display = "block";
    }
  } catch (err) {
    setStatus(`Không ghi được: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    btn.disabled = false;
  }
});

downloadBtn.addEventListener("click", () => {
  if (!lastManifest) return;
  const blob = new Blob([JSON.stringify(lastManifest, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "source-behavior-manifest.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
});

// --- Ghép cặp kiểm chứng tự động (2026-11-28) -------------------
// Mã ghép cặp sinh TẠI ĐÂY, lưu trong storage của tiện ích, và
// user gõ đúng mã đó MỘT LẦN vào app Clone Studio Pro (mục Kiểm
// chứng → Ghép cặp). Phía server chỉ giữ bản băm SHA-256 của mã.
const pairBase = document.getElementById("pair-base");
const pairSecret = document.getElementById("pair-secret");
const pairSave = document.getElementById("pair-save");
const pairGen = document.getElementById("pair-gen");
const pairPoll = document.getElementById("pair-poll");
const pairStatus = document.getElementById("pair-status");

function pairSetStatus(text) {
  pairStatus.textContent = text;
}

async function pairRefresh() {
  const s = await chrome.storage.local.get([
    "cspAppBase",
    "cspPairingSecret",
    "cspJobStatus",
  ]);
  if (s.cspAppBase) pairBase.value = s.cspAppBase;
  if (s.cspPairingSecret) pairSecret.value = s.cspPairingSecret;
  const st = s.cspJobStatus;
  if (!s.cspAppBase || !s.cspPairingSecret) {
    pairSetStatus("Chưa ghép cặp: điền địa chỉ app + mã ghép cặp rồi bấm Lưu.");
  } else if (!st) {
    pairSetStatus("Đã lưu ghép cặp — đang chờ lượt kiểm tra việc đầu tiên.");
  } else {
    const when = st.at ? new Date(st.at).toLocaleTimeString() : "";
    const map = {
      ok: "✓ Đang nối được với app",
      pairing_rejected: "✗ App từ chối mã ghép cặp — kiểm tra lại mã trong app",
      server_rejected: `✗ Server trả lỗi (HTTP ${st.http ?? "?"})`,
      server_unreachable: "✗ Không tới được địa chỉ app",
      bad_app_url: "✗ Địa chỉ app không hợp lệ",
      unconfigured: "Chưa ghép cặp",
    };
    pairSetStatus(`${map[st.state] ?? st.state} · ${when}`);
  }
}

pairGen.addEventListener("click", () => {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  pairSecret.value = Array.from(bytes, (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  pairSetStatus("Đã tạo mã mới — bấm Lưu, rồi gõ đúng mã này vào app (mục Kiểm chứng → Ghép cặp).");
});

pairSave.addEventListener("click", async () => {
  const appBase = pairBase.value.trim();
  const secret = pairSecret.value.trim();
  if (!appBase || secret.length < 16) {
    pairSetStatus("Cần địa chỉ app và mã ghép cặp dài ít nhất 16 ký tự.");
    return;
  }
  await chrome.storage.local.set({
    cspAppBase: appBase,
    cspPairingSecret: secret,
  });
  pairSetStatus("Đã lưu — đang kiểm tra việc…");
  chrome.runtime.sendMessage({ type: "csp-poll-now" }, () => {
    setTimeout(pairRefresh, 800);
  });
});

pairPoll.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "csp-poll-now" }, () => {
    pairSetStatus("Đã bảo tiện ích kiểm tra việc ngay…");
    setTimeout(pairRefresh, 800);
  });
});

pairRefresh();
