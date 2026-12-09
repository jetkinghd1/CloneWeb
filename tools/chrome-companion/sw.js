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

// Build 65 (WS4): the latest capture heartbeat (capture.js
// posts phase beats; the app's claim loop watches them via
// bridge:capture_status — 20s of silence = wedged capture)
// and the running sync window id (bridge:abort_capture
// closes it to unstick a wedged sync).
var cspLastCaptureHeartbeat = null;
var cspSyncWinId = null;

var HANDLERS = {
  // Build 43 (WS1/WS4): generic clone runner (defined below;
  // function declarations hoist across the script).
  "bridge:stage3_run": function (p) {
    return cspRunStage3(p || {});
  },
  "bridge:sync_capture": function (p) {
    return cspSyncCapture(p || {});
  },
  // Build 65 (WS4): capture heartbeat read + abort. The
  // claim loop polls status while a sync runs; silence
  // past 20s (or the 135s ceiling) triggers the abort —
  // closing the sync window unsticks the wedged capture
  // and lets the sync chain settle with an outcome.
  "bridge:capture_status": function () {
    return {
      ok: true,
      status: 200,
      body: { heartbeat: cspLastCaptureHeartbeat },
    };
  },
  "bridge:abort_capture": function () {
    var id = cspSyncWinId;
    cspSyncWinId = null;
    if (id == null) return { ok: true, status: 200, body: { aborted: false } };
    return chrome.windows
      .remove(id)
      .then(function () {
        return { ok: true, status: 200, body: { aborted: true } };
      })
      .catch(function () {
        return { ok: true, status: 200, body: { aborted: false } };
      });
  },
  "bridge:health": function () {
    return call("GET", "/health");
  },
  // Build 44 (presence handshake fix): the app tab asks the
  // Companion DIRECTLY what version it is — the answer comes
  // from the extension manifest, never from a value some
  // other flow happened to remember. Before this command the
  // heartbeat reported a sessionStorage value whose only
  // writer was the editor's verification manifest pull, so a
  // fresh tab reported "" forever and preflight returned
  // companion_outdated no matter what was installed.
  "bridge:companion_info": function () {
    var v = "";
    try {
      v = chrome.runtime.getManifest().version || "";
    } catch (e) {
      v = "";
    }
    return { ok: true, status: 200, body: { companionVersion: v } };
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


// -------------------------------------------------------------
// Frozen Companion 2.0 (Build 43, WS1) — sensor services the
// content script cannot perform itself.
//
// CSP_CAPTURE_TILES: region screenshots of the sender tab.
// captureVisibleTab needs the extension's activeTab grant
// (user-invoked captures have it; background captures may
// not) — failures answer ok:false and the capture proceeds
// without tiles. Tiles are viewport shots at successive
// scroll offsets; the content script restores its scroll
// position afterwards (the SW cannot scroll the page, so the
// sequence is: this call captures the CURRENT viewport; the
// multi-tile walk is driven by repeated calls — v1 returns
// the current viewport plus one scrolled step performed via
// scripting).
//
// CSP_RUN_STAGE3: the generic clone runner. Opens the
// bridge-served draft page in a DEDICATED tab (never the live
// store tab — mixed content/CSP), runs the same dumb geometry
// sensor + a broken-image scan + a generic click-mutation
// sweep, posts the raw results back to the requester, and
// closes the tab. All judgement happens app-side.
// -------------------------------------------------------------

function cspCaptureTiles(sender, max) {
  var tabId = sender && sender.tab && sender.tab.id;
  if (tabId == null) return Promise.resolve({ ok: false, error: "no_tab" });
  var limit = Math.max(1, Math.min(6, max || 6));
  var tiles = [];
  function shot() {
    return chrome.tabs
      .captureVisibleTab(sender.tab.windowId, { format: "jpeg", quality: 60 })
      .then(function (dataUrl) {
        tiles.push(dataUrl);
      })
      .catch(function () {});
  }
  function scrollStep(dy) {
    return chrome.scripting
      .executeScript({
        target: { tabId: tabId },
        func: function (y) {
          window.scrollBy(0, y);
        },
        args: [dy],
      })
      .catch(function () {})
      .then(function () {
        return new Promise(function (r) {
          setTimeout(r, 350);
        });
      });
  }
  var chain = shot();
  for (var i = 1; i < limit; i++) {
    chain = chain.then(function () {
      return scrollStep(800);
    }).then(shot);
  }
  return chain
    .then(function () {
      return chrome.scripting.executeScript({
        target: { tabId: tabId },
        func: function () {
          window.scrollTo(0, 0);
        },
      });
    })
    .catch(function () {})
    .then(function () {
      return { ok: tiles.length > 0, tiles: tiles };
    });
}

// The Stage-3 runner probe: deliberately dumb — geometry map,
// broken images, and click targets whose activation mutates
// the DOM (accordion/gallery mechanics), all raw.
function cspStage3Probe() {
  // Build 43 amendment (Q2): on the Stage-3 harness page the
  // subject is the iframe's document, not the harness shell.
  var frame = document.getElementById("csp-stage3-frame");
  if (frame && frame.contentDocument) {
    return cspStage3ProbeIn(frame.contentDocument, frame.contentWindow);
  }
  return cspStage3ProbeIn(document, window);
}

function cspStage3ProbeIn(document, window) {
  function visible(el) {
    var r = el.getBoundingClientRect();
    var cs = window.getComputedStyle(el);
    return r.width >= 8 && r.height >= 8 && cs.display !== "none" && cs.visibility !== "hidden";
  }
  var map = [];
  var all = document.querySelectorAll("*");
  for (var i = 0; i < all.length && map.length < 4000; i++) {
    var el = all[i];
    if (!visible(el)) continue;
    var r = el.getBoundingClientRect();
    map.push({
      tag: el.tagName,
      cls: (el.getAttribute("class") || "").slice(0, 80),
      text: (el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 120),
      rect: [Math.round(r.left + window.scrollX), Math.round(r.top + window.scrollY), Math.round(r.width), Math.round(r.height)],
    });
  }
  var broken = [];
  var imgs = document.querySelectorAll("img");
  for (var j = 0; j < imgs.length; j++) {
    var im = imgs[j];
    if (im.complete && im.naturalWidth === 0) {
      broken.push(im.currentSrc || im.src || "");
    }
  }
  return {
    url: window.location.href,
    title: document.title,
    geometryMap: map,
    brokenImages: broken,
    viewport: { w: window.innerWidth, h: window.innerHeight },
  };
}

function cspRunStage3(payload) {
  var draftId = safeId(payload && payload.draftId);
  if (!draftId) return Promise.resolve({ ok: false, error: "bad_draft_id" });
  // Carbon Q2/Q6: background tab only (active: false, never
  // windows.create / focus). With a recorded vault viewport
  // the runner opens the bridge HARNESS — the clone measured
  // inside an iframe at exactly the capture's size.
  var vw = payload && payload.vw ? Math.round(payload.vw) : 0;
  var vh = payload && payload.vh ? Math.round(payload.vh) : 0;
  var url =
    vw >= 320 && vh >= 320
      ? BRIDGE + "/__stage3-harness/" + draftId + "?vw=" + vw + "&vh=" + vh
      : BRIDGE + "/draft/" + draftId;
  return chrome.tabs
    .create({ url: url, active: false })
    .then(function (tab) {
      return new Promise(function (resolve) {
        setTimeout(resolve, 3500);
      }).then(function () {
        return chrome.scripting
          .executeScript({ target: { tabId: tab.id }, func: cspStage3Probe })
          .then(function (results) {
            var probe = (results && results[0] && results[0].result) || null;
            return chrome.tabs
              .remove(tab.id)
              .catch(function () {})
              .then(function () {
                return { ok: !!probe, probe: probe };
              });
          });
      });
    })
    .catch(function () {
      return { ok: false, error: "runner_failed" };
    });
}


// bridge:sync_capture — the manual [Sync 4 Benchmarks]
// capture pass (Build 43 amendment, Q2 + Q6): ONE dedicated
// window (requested inner 1440x900 — the page's ACHIEVED
// inner size is what capture.js records), the SAME tab
// navigates the URLs sequentially, each capture posts its
// manifest to the bridge, and the window closes at the end.
// Region tiles ride the normal capture path — this is an
// explicit manual click, which Q6 allows.
function cspSyncCapture(payload) {
  var urls = ((payload && payload.urls) || []).filter(function (u) {
    return typeof u === "string" && /^https?:\/\//.test(u);
  });
  if (urls.length === 0)
    return Promise.resolve({ ok: false, error: "no_urls" });
  var captured = 0;
  var failed = [];
  // Build 46: per-URL outcomes with REASONS — the app shows
  // these on the Sync rows. Before, every failure collapsed
  // into the bare `failed` list and the app guessed a reason
  // ("trang có thể chặn hoặc Companion chưa sẵn sàng") that
  // was wrong in the cases that mattered (an error manifest
  // counted as captured; a bridge 413 counted as nothing).
  var outcomes = [];
  var winId = null;
  var tabId = null;
  function failWith(url, reason) {
    failed.push(url);
    outcomes.push({ url: url, status: "failed", reason: reason });
  }
  // Build 48 (B10a): an outcome is a per-URL GUARANTEE, not
  // a side effect that most paths happen to produce. The
  // Build 47 round still lost FeetyFirst's outcome entirely
  // (second occurrence of the same loss): the capture had
  // SUCCEEDED but the manifest was posted to the bridge
  // store under the page's post-redirect URL, so the app —
  // which looks the store up by the REQUESTED url and only
  // records FAILED outcomes — found nothing and had no
  // reason to show. Three structural guards now: (1) the
  // manifest posts under the REQUESTED url; (2) every URL's
  // chain step verifies an outcome exists and synthesizes
  // capture_no_outcome otherwise; (3) a keepalive holds the
  // MV3 service worker open for the whole sync.
  function hasOutcome(url) {
    for (var oi = 0; oi < outcomes.length; oi++) {
      if (outcomes[oi].url === url) return true;
    }
    return false;
  }
  var keepalive = setInterval(function () {
    try {
      chrome.runtime.getPlatformInfo(function () {});
    } catch (e) {}
  }, 20000);
  function sleep(ms) {
    return new Promise(function (res) {
      setTimeout(res, ms);
    });
  }
  function waitComplete(id, tries) {
    return chrome.tabs.get(id).then(function (tab) {
      if (tab.status === "complete" || tries <= 0) return null;
      return sleep(400).then(function () {
        return waitComplete(id, tries - 1);
      });
    });
  }
  function captureOne(url, first) {
    // Build 47 (M1): a per-URL ceiling. FeetyFirst's Sync
    // produced NO outcome at all — one wedged step (a tab
    // that never settles, a message channel that never
    // answers) stalled the whole chain past the app's own
    // timeout, so the reply never existed. 90s per URL: the
    // outcome lands as capture_timeout instead of silence.
    var settled = false;
    var work = captureOneInner(url, first, function () {
      return settled;
    }, function () {
      settled = true;
    });
    var ceiling = new Promise(function (res) {
      setTimeout(function () {
        if (!settled) {
          settled = true;
          failWith(url, "capture_timeout: no result in 90s");
        }
        res(null);
      }, 90000);
    });
    return Promise.race([work, ceiling]);
  }
  function captureOneInner(url, first, isSettled, markSettled) {
    var open = first
      ? chrome.windows
          .create({ url: url, width: 1470, height: 950, focused: true })
          .then(function (w) {
            winId = w.id;
            cspSyncWinId = w.id;
            tabId = w.tabs && w.tabs[0] ? w.tabs[0].id : null;
          })
      : chrome.tabs.update(tabId, { url: url });
    return open
      .then(function () {
        return waitComplete(tabId, 40);
      })
      .then(function () {
        return sleep(2500);
      })
      .then(function () {
        return chrome.tabs.sendMessage(tabId, {
          type: "csp-capture-behavior",
        });
      })
      .then(function (resp) {
        if (!resp || !resp.ok || !resp.manifest) {
          if (!isSettled()) {
            markSettled();
            failWith(url, "capture_no_response");
          }
          return null;
        }
        var manifest = resp.manifest;
        // An ERROR manifest (capture() threw on the page and
        // returned its fallback shape) is a FAILED capture —
        // never post it to the bridge as if it were data: it
        // would sit in the store and short-circuit the next
        // Sync with an empty renderedHtml.
        if (manifest.captureError || !manifest.rawV2) {
          if (!isSettled()) {
            markSettled();
            failWith(
              url,
              "capture_error: " +
                String(manifest.captureError || "rawV2 missing").slice(0, 160),
            );
          }
          return null;
        }
        // Build 48 (B11): Sync captures carry their
        // provenance into the Vault; a manifest that already
        // declares a method (a manual popup capture re-posted
        // through here) keeps it.
        if (!manifest.captureMethod) manifest.captureMethod = "automated_sync";
        return call("POST", "/manifest", {
          url: url,
          manifest: manifest,
        }).then(function (reply) {
          if (isSettled()) return;
          markSettled();
          if (reply && reply.ok && reply.body && reply.body.ok) {
            captured++;
            outcomes.push({
              url: url,
              status: "captured",
              reason:
                manifest.url && manifest.url !== url
                  ? "captured_under_redirect: " + String(manifest.url).slice(0, 160)
                  : "",
            });
          } else {
            failWith(
              url,
              "manifest_post_failed: " +
                (reply && reply.body && reply.body.error
                  ? String(reply.body.error)
                  : "status " + (reply ? reply.status : "no_reply")),
            );
          }
        });
      })
      .catch(function (err) {
        if (isSettled()) return;
        markSettled();
        failWith(
          url,
          "capture_exception: " +
            String((err && err.message) || err).slice(0, 160),
        );
      });
  }
  var chain = Promise.resolve();
  urls.forEach(function (u, i) {
    chain = chain.then(function () {
      return captureOne(u, i === 0).then(
        function () {
          if (!hasOutcome(u)) failWith(u, "capture_no_outcome");
        },
        function (err) {
          if (!hasOutcome(u)) {
            failWith(
              u,
              "capture_exception: " +
                String((err && err.message) || err).slice(0, 160),
            );
          }
        },
      );
    });
  });
  return chain.then(function () {
    for (var fi = 0; fi < urls.length; fi++) {
      if (!hasOutcome(urls[fi])) failWith(urls[fi], "capture_no_outcome");
    }
    clearInterval(keepalive);
    var done = {
      ok: true,
      captured: captured,
      failed: failed,
      outcomes: outcomes,
    };
    if (winId !== null) {
      return chrome.windows
        .remove(winId)
        .catch(function () {})
        .then(function () {
          return done;
        });
    }
    return done;
  });
}

chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg) return;
  if (msg.type === "csp-capture-heartbeat") {
    // Build 65 (WS4): capture.js phase beats — stored for
    // the app's claim-loop watchdog (bridge:capture_status).
    cspLastCaptureHeartbeat = {
      phase: String(msg.phase || ""),
      url: String(msg.url || ""),
      at: typeof msg.at === "number" ? msg.at : Date.now(),
    };
    return;
  }
  if (msg.type === "CSP_CAPTURE_TILES") {
    cspCaptureTiles(sender, msg.max).then(sendResponse, function () {
      sendResponse({ ok: false, tiles: [] });
    });
    return true;
  }
});
