// Clone Studio Companion — service worker: kênh vận chuyển tới
// cầu nối Local Preview (http://127.0.0.1:4173).
//
// Trang app Clone Studio Pro nằm dưới CSP của vỏ muse.ai nên
// không tự fetch được cầu nối. Service worker của tiện ích nằm
// NGOÀI CSP của trang và tiện ích có host_permissions cho
// 127.0.0.1:4173 — nên trang nhờ (qua relay content script),
// service worker gọi thay, kết quả trả ngược lại cùng đường.
//
// BỘ LỆNH CỐ ĐỊNH — cố ý KHÔNG có lệnh proxy fetch(url) tổng
// quát: mỗi lệnh dưới đây tự dựng đúng MỘT URL cầu nối từ các
// phần đã kiểm tra (session id / run id chỉ gồm [A-Za-z0-9-]).
// Lệnh lạ → unknown_command. Cầu nối không trả lời (fetch bị
// reject) → bridge_down; cầu nối trả HTTP (kể cả 404) → ok:true
// kèm status + body để phía app tự hiểu ngữ nghĩa.
"use strict";

var BRIDGE = "http://127.0.0.1:4173";

function safeId(value) {
  var v = String(value == null ? "" : value);
  return /^[A-Za-z0-9-]{1,80}$/.test(v) ? v : null;
}

async function call(method, path, body) {
  var res;
  try {
    res = await fetch(BRIDGE + path, {
      method: method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    return { ok: false, error: "bridge_down" };
  }
  var parsed = null;
  try {
    parsed = await res.json();
  } catch (e) {
    // Thân không phải JSON — giữ null, phía app tự xử lý.
  }
  return { ok: true, status: res.status, body: parsed };
}

var HANDLERS = {
  "bridge:health": function () {
    return call("GET", "/health");
  },
  "bridge:manifest_get": function (p) {
    return call(
      "GET",
      "/manifest?url=" + encodeURIComponent(String(p.url || "")),
    );
  },
  "bridge:manifest_post": function (p) {
    return call("POST", "/manifest", {
      url: String(p.url || ""),
      manifest: p.manifest,
    });
  },
  "bridge:telemetry": function (p) {
    var id = safeId(p.runId);
    if (!id) return { ok: false, error: "bad_payload" };
    return call("GET", "/telemetry/" + encodeURIComponent(id));
  },
  "bridge:session_start": function (p) {
    var id = safeId(p.sessionId);
    if (!id) return { ok: false, error: "bad_payload" };
    return call("POST", "/session/" + id + "/start", {
      kind: p.kind,
      runId: p.runId,
      openTab: p.openTab === true,
      chunks: p.chunks,
    });
  },
  "bridge:session_status": function (p) {
    var id = safeId(p.sessionId);
    if (!id) return { ok: false, error: "bad_payload" };
    return call("GET", "/session/" + id + "/status");
  },
  "bridge:upload_chunk": function (p) {
    var id = safeId(p.sessionId);
    if (!id) return { ok: false, error: "bad_payload" };
    return call("POST", "/session/" + id + "/chunk", {
      seq: p.seq,
      base64: p.base64,
    });
  },
  "bridge:session_commit": function (p) {
    var id = safeId(p.sessionId);
    if (!id) return { ok: false, error: "bad_payload" };
    return call("POST", "/session/" + id + "/commit", {});
  },
  "bridge:ping": function () {
    // Giữ nhịp trong pha upload — không chạm cầu nối.
    return { ok: true, status: 200, body: { ok: true } };
  },
  // Kênh canvas (Lối A, 1.5.0): tab app công bố trạng thái điều
  // khiển + poll sự kiện overlay qua cầu nối. Overlay trên trang
  // canvas gọi cầu nối trực tiếp (cùng origin) nên chỉ phía app
  // mới cần relay. Vẫn đúng nguyên tắc: mỗi lệnh dựng đúng MỘT
  // URL từ canvasId đã kiểm tra, không proxy tổng quát.
  "bridge:canvas_state_post": function (p) {
    var id = safeId(p.canvasId);
    if (!id) return { ok: false, error: "bad_payload" };
    return call("POST", "/canvas-state", {
      canvasId: id,
      state: p.state,
    });
  },
  "bridge:canvas_state_get": function (p) {
    var id = safeId(p.canvasId);
    if (!id) return { ok: false, error: "bad_payload" };
    return call("GET", "/canvas-state/" + encodeURIComponent(id));
  },
  "bridge:canvas_events_get": function (p) {
    var id = safeId(p.canvasId);
    if (!id) return { ok: false, error: "bad_payload" };
    var since = Number(p.since) || 0;
    if (since < 0) since = 0;
    return call(
      "GET",
      "/canvas-events/" + encodeURIComponent(id) + "?since=" + since,
    );
  },
};

chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || msg.type !== "csp-bridge-relay") return;
  var handler = HANDLERS[msg.command];
  if (!handler) {
    sendResponse({ ok: false, error: "unknown_command" });
    return;
  }
  Promise.resolve()
    .then(function () {
      return handler(msg.payload || {});
    })
    .then(sendResponse, function () {
      sendResponse({ ok: false, error: "sw_error" });
    });
  return true; // trả lời bất đồng bộ
});

// Kênh ping trong pha upload (relay mở khi session bắt đầu).
chrome.runtime.onConnect.addListener(function (port) {
  if (port.name !== "bridge-upload") return;
  port.onMessage.addListener(function (m) {
    if (m && m.type === "ping") port.postMessage({ type: "pong" });
  });
});

// TỰ GẮN LẠI RELAY SAU CÀI/CẬP NHẬT (1.4.0): content script
// theo manifest chỉ chạy lúc tab được nạp, nên trước đây mỗi
// lần cài/cập nhật tiện ích user phải F5 tab app bằng tay.
// Ngay khi tiện ích được cài hoặc cập nhật, service worker
// tìm các tab muse.ai đang mở và tiêm lại relay.js vào mọi
// frame của chúng bằng chrome.scripting — relay tự bắt tay
// teardown với instance cũ trong tab và phát CSP_RELAY_READY
// cho app (xem relay.js), nên việc đang dở trong editor không
// bị phá và user không phải thao tác gì. Tab nào tiêm không
// được (đang đóng băng, trang đặc biệt) thì bỏ qua: lần nạp
// trang tới của nó tự có relay theo manifest. KHÔNG dùng
// chrome.tabs.reload ở đây — nạp lại tab chỉ được phép khi
// app báo không có thay đổi chưa lưu, mà tiêm lại được thì
// không cần tới nó.
chrome.runtime.onInstalled.addListener(function (details) {
  if (details.reason !== "install" && details.reason !== "update") {
    return;
  }
  chrome.tabs.query(
    { url: ["https://muse.ai/*", "https://*.muse.ai/*"] },
    function (tabs) {
      if (chrome.runtime.lastError || !tabs) return;
      for (var i = 0; i < tabs.length; i++) {
        var tabId = tabs[i].id;
        if (typeof tabId !== "number") continue;
        try {
          chrome.scripting.executeScript(
            {
              target: { tabId: tabId, allFrames: true },
              files: ["relay.js"],
            },
            function () {
              // Tab không tiêm được — bỏ qua lặng lẽ (xem trên).
              void chrome.runtime.lastError;
            },
          );
        } catch (e) {
          // Như trên — một tab hỏng không chặn các tab còn lại.
        }
      }
    },
  );
});

