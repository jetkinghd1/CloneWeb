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
//
// TỰ GẮN LẠI SAU CÀI/CẬP NHẬT (1.4.0): content script theo
// manifest chỉ chạy khi tab được nạp — trước 1.4.0, mỗi lần cài
// hoặc cập nhật tiện ích, user phải F5 tab app bằng tay thì
// relay mới (hoặc relay đầu tiên) mới gắn vào, và mọi lượt kiểm
// chứng trong lúc đó chết với lý do "không thấy Companion". Nay
// service worker tiêm lại relay.js vào các tab muse.ai đang mở
// ngay khi runtime.onInstalled chạy (xem sw.js). Để việc tiêm
// lại không sinh hai trạm chuyển cùng nghe: mỗi instance đăng
// ký mình vào sổ window.__cspBridgeRelay kèm hàm teardown —
// instance mới gọi teardown của instance cũ TRƯỚC (gỡ listener
// + đóng cổng upload), và mỗi listener tự kiểm tra "thế hệ"
// (gen) của mình còn là mới nhất không rồi mới trả lời, nên
// instance cũ (kể cả bản mồ côi sau cập nhật, khi ngữ cảnh
// tiện ích của nó đã chết) giữ im lặng thay vì trả lời lỗi
// tranh với instance mới. Gắn xong, instance phát tín hiệu
// CSP_RELAY_READY để phía app tự nhận lại kết nối.
(function () {
  if (location.origin !== "http://127.0.0.1:5173") return;
  "use strict";

  var NS = "clone-studio-bridge-relay";
  var VERSION = "1.5.0";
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
    "bridge:canvas_state_post": true,
    "bridge:canvas_state_get": true,
    "bridge:canvas_events_get": true,
    // Build 43 (WS1/WS4): the generic clone runner — the SW
    // opens the bridge-served draft tab itself, so this
    // command has no bridge HTTP route behind it.
    "bridge:stage3_run": true,
    "bridge:sync_capture": true,
    // Build 65 (WS4): claim-loop watchdog commands.
    "bridge:capture_status": true,
    "bridge:abort_capture": true,
    // Build 44: presence handshake — the SW answers with the
    // extension manifest version (see sw.js). NOTE: the
    // CSP_RELAY_READY "version" field is this RELAY script's
    // own version (1.5.0), never the Companion's — the app
    // must not feed it to the presence heartbeat.
    "bridge:companion_info": true,
  };

  // --- Sổ đăng ký instance + bắt tay teardown -----------------
  var registry = (window.__cspBridgeRelay =
    window.__cspBridgeRelay || { gen: 0, teardown: null });
  if (typeof registry.teardown === "function") {
    try {
      registry.teardown();
    } catch (e) {
      // Instance cũ gỡ không sạch — thế hệ mới vẫn thắng nhờ
      // kiểm tra gen trong listener bên dưới.
    }
  }
  registry.gen += 1;
  var myGen = registry.gen;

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

  function onMessage(event) {
    // Instance đã bị thay thế thì im lặng: instance mới là
    // trạm chuyển duy nhất được trả lời.
    if (myGen !== registry.gen) return;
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
    try {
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
    } catch (e) {
      // Ngữ cảnh tiện ích của instance này đã chết (bản mồ côi
      // sau cập nhật): trả lời sw_unavailable thay vì văng lỗi.
      reply(data.id, { ok: false, error: "sw_unavailable" });
    }
  }

  window.addEventListener("message", onMessage);

  registry.teardown = function () {
    window.removeEventListener("message", onMessage);
    closeUploadPort();
  };

  // Báo cho app biết relay đang sống trong tab này — app tự
  // nhận lại kết nối (thử lại lời gọi đang chờ) thay vì bắt
  // user F5 hoặc bấm chạy lại.
  window.postMessage(
    { ns: NS, kind: "CSP_RELAY_READY", version: VERSION },
    "*",
  );
})();
