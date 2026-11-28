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

