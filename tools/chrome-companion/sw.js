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

// ------------------------------------------------------------------
// Việc kiểm chứng TỰ ĐỘNG (2026-11-28): service worker là phía
// DUY NHẤT với tới được cả hai đầu — nó mang phiên đăng nhập
// muse.ai của chính user (fetch kèm cookie) và host_permissions
// xuống cầu nối. Nó poll action claimVerificationJob của app
// bằng MÃ GHÉP CẶP (bí mật sinh trong popup, lưu ở storage của
// tiện ích; phía server chỉ giữ bản băm SHA-256). Nhận được việc
// → đẩy cho relay của tab app đang mở, hoặc TỰ MỞ tab app (tab
// đó tải xong sẽ xin việc qua relay). Một việc chỉ trao cho đúng
// MỘT trang chạy; trang chạy xong báo settled → SW dọn việc và
// tự đóng tab do chính nó mở. SW không tự bịa báo cáo: báo cáo
// luôn do trang app tính từ telemetry thật và lưu qua action.
// ------------------------------------------------------------------

var JOB_ALARM = "csp-job-poll";
var pendingJob = null; // { id, analysisId, handedOut, createdTabId, at }

async function jobConfig() {
  var s = await chrome.storage.local.get(["cspAppBase", "cspPairingSecret"]);
  if (!s.cspAppBase || !s.cspPairingSecret) return null;
  return { appBase: String(s.cspAppBase), secret: String(s.cspPairingSecret) };
}

async function recordPoll(patch) {
  var prev =
    (await chrome.storage.local.get(["cspJobStatus"])).cspJobStatus || {};
  var next = Object.assign({}, prev, patch, { at: Date.now() });
  await chrome.storage.local.set({ cspJobStatus: next });
}

async function claimFromServer() {
  var cfg = await jobConfig();
  if (!cfg) {
    await recordPoll({ state: "unconfigured" });
    return null;
  }
  var endpoint;
  try {
    endpoint = new URL("./actions", cfg.appBase).toString();
  } catch (e) {
    await recordPoll({ state: "bad_app_url" });
    return null;
  }
  var res;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "x-request-id": "csp-job-" + Date.now().toString(36),
      },
      body: JSON.stringify({
        action: "claimVerificationJob",
        args: { pairingSecret: cfg.secret },
        actionCallId: "csp-job-" + Date.now().toString(36),
      }),
    });
  } catch (e) {
    await recordPoll({ state: "server_unreachable" });
    return null;
  }
  var body = null;
  try {
    body = await res.json();
  } catch (e) {
    // Thân không phải JSON — coi như server từ chối.
  }
  if (!res.ok || !body || body.error) {
    await recordPoll({ state: "server_rejected", http: res.status });
    return null;
  }
  var data = body.data || {};
  if (data.error === "pairing_rejected") {
    await recordPoll({ state: "pairing_rejected" });
    return null;
  }
  await recordPoll({ state: "ok" });
  return data.job || null;
}

// Nhận việc mới khi chưa giữ việc nào. Việc đã trao quá hạn chạy
// phía server (10 phút) thì bỏ giữ — server tự đánh dấu hết hạn,
// SW không giữ thay cho một lượt chạy đã chết.
async function pollJobs(deliver) {
  if (pendingJob && Date.now() - pendingJob.at > 11 * 60 * 1000) {
    pendingJob = null;
  }
  if (pendingJob) return pendingJob;
  var job = await claimFromServer();
  if (!job) return null;
  pendingJob = {
    id: job.id,
    analysisId: job.analysisId,
    handedOut: false,
    createdTabId: null,
    at: Date.now(),
  };
  if (deliver) await deliverJob();
  return pendingJob;
}

async function deliverJob() {
  if (!pendingJob || pendingJob.handedOut) return;
  var cfg = await jobConfig();
  if (!cfg) return;
  var tabs = [];
  try {
    tabs = await chrome.tabs.query({
      url: ["https://muse.ai/*", "https://*.muse.ai/*"],
    });
  } catch (e) {
    tabs = [];
  }
  for (var i = 0; i < tabs.length; i++) {
    try {
      await chrome.tabs.sendMessage(tabs[i].id, {
        type: "csp-auto-job",
        job: { id: pendingJob.id, analysisId: pendingJob.analysisId },
      });
      pendingJob.handedOut = true;
      return;
    } catch (e) {
      // Tab không có relay nhận — thử tab kế tiếp.
    }
  }
  try {
    var tab = await chrome.tabs.create({ url: cfg.appBase });
    pendingJob.createdTabId = tab.id;
  } catch (e) {
    // Không mở được tab — việc vẫn giữ, lượt poll sau thử lại;
    // phía server việc sẽ hết hạn trung thực nếu không ai chạy.
  }
}

HANDLERS["bridge:auto_job_claim"] = async function () {
  var job = await pollJobs(false);
  if (!job || job.handedOut) return { ok: true, job: null };
  job.handedOut = true;
  return { ok: true, job: { id: job.id, analysisId: job.analysisId } };
};

HANDLERS["bridge:auto_job_settled"] = function (p) {
  if (pendingJob && pendingJob.id === Number(p.jobId)) {
    var tabId = pendingJob.createdTabId;
    pendingJob = null;
    if (tabId) {
      try {
        chrome.tabs.remove(tabId);
      } catch (e) {
        // Tab đã đóng — bỏ qua.
      }
    }
  }
  return { ok: true };
};

chrome.alarms.create(JOB_ALARM, { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(function (alarm) {
  if (alarm.name === JOB_ALARM) pollJobs(true);
});
chrome.runtime.onStartup.addListener(function () {
  pollJobs(true);
});
chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || msg.type !== "csp-poll-now") return;
  pollJobs(true).then(function () {
    sendResponse({ ok: true });
  });
  return true;
});
