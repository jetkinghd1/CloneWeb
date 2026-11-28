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

