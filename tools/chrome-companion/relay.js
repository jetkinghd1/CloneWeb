// Clone Studio Companion — relay content script (app shell only).
//
// Vì sao script này tồn tại: app Clone Studio Pro chạy trong vỏ
// muse.ai, và CSP (connect-src) của vỏ chặn đứng mọi fetch từ
// trang app xuống cầu nối Local Preview ở http://127.0.0.1:4173 —
// request không hề ra khỏi trang (lỗi console: "Refused to
// connect because it violates the document's Content Security
// Policy"). Content script này cũng KHÔNG tự fetch (nó vẫn bị
// luật mạng của trang trói) — nó chỉ làm trạm chuyển tin hai
// chiều giữa trang app và service worker của tiện ích:
//   trang app --window.postMessage--> relay --runtime message-->
//   service worker (fetch cầu nối, ngoài tầm CSP của trang)
//   --> trả kết quả ngược lại đúng đường đó.
// Trang app nằm trong iframe sandbox (origin "null") nên tin
// nhắn dùng targetOrigin "*" và được kiểm chứng bằng
// event.source === window + khoá namespace cố định bên dưới.
// Chỉ BỘ LỆNH CỐ ĐỊNH được chuyển tiếp — lệnh lạ bị từ chối
// ngay tại đây, và service worker cũng kiểm lại lần nữa.
(function () {
  "use strict";

  var NS = "clone-studio-bridge-relay";
  var COMMANDS = {
    "bridge:health": true,
    "bridge:manifest_get": true,
    "bridge:manifest_post": true,
    "bridge:telemetry": true,
    "bridge:session_start": true,
    "bridge:session_status": true,
    "bridge:upload_chunk": true,
    "bridge:session_commit": true,
    "bridge:ping": true,
  };

  // Port giữ nhịp trong pha upload media (mở khi session bắt
  // đầu, đóng khi commit xong). Port KHÔNG tự giữ service
  // worker sống (Chrome >= 110) — nó chỉ là kênh ping ~20s;
  // nhịp giữ thức thật là các message ngắn của chính luồng
  // upload/poll.
  var uploadPort = null;
  function openUploadPort() {
    if (uploadPort) return;
    try {
      uploadPort = chrome.runtime.connect({ name: "bridge-upload" });
      uploadPort.onDisconnect.addListener(function () {
        uploadPort = null;
      });
    } catch (e) {
      uploadPort = null;
    }
  }
  function closeUploadPort() {
    if (!uploadPort) return;
    try {
      uploadPort.disconnect();
    } catch (e) {
      // Đã ngắt — bỏ qua.
    }
    uploadPort = null;
  }

  function reply(id, result) {
    window.postMessage(
      { ns: NS, kind: "response", id: id, result: result },
      "*",
    );
  }

  window.addEventListener("message", function (event) {
    // Chỉ nhận tin trang tự gửi cho chính cửa sổ của nó.
    if (event.source !== window) return;
    var data = event.data;
    if (!data || data.ns !== NS || data.kind !== "request") return;
    if (typeof data.id !== "string" || !data.id) return;
    if (!COMMANDS[data.command]) {
      reply(data.id, { ok: false, error: "unknown_command" });
      return;
    }
    if (data.command === "bridge:session_start") openUploadPort();
    if (data.command === "bridge:ping" && uploadPort) {
      try {
        uploadPort.postMessage({ type: "ping" });
      } catch (e) {
        uploadPort = null;
      }
    }
    chrome.runtime.sendMessage(
      {
        type: "csp-bridge-relay",
        command: data.command,
        payload: data.payload || {},
      },
      function (resp) {
        if (chrome.runtime.lastError || !resp) {
          reply(data.id, { ok: false, error: "sw_unavailable" });
        } else {
          reply(data.id, resp);
        }
        if (data.command === "bridge:session_commit") closeUploadPort();
      },
    );
  });
})();
