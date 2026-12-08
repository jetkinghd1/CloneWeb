// Universal Countdown Cloning — Shopify / standalone exporter
// (spec: countdown-cloning spec, "Reproduction (Tier 1)").
//
// The countdown ships as ONE self-contained custom-liquid block:
// markup carrying its whole configuration in data-* attributes, a
// <style> block whose every rule is scoped under the block's own
// id selector, and a ~40-line vanilla JS IIFE that reads its own
// data-* and ticks. Nothing leaks into the host theme's CSS.
//
// Evergreen timers persist the per-visitor deadline in
// localStorage under the block-scoped key
// `csp_cd_{{ block.id }}` — a refresh must NOT reset the timer.
// Expiry actions (hide / show_zero / show_message / restart) are
// executed by the shipped script, not merely recorded.
//
// Scope id: for a true custom-liquid block the canonical scope is
// `#countdown-{{ block.id }}` (the default). The standalone HTML
// export uses "countdown-clone", mirroring the bundle exporter.

import type { CountdownModel } from "./schema";

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export interface CountdownExportOptions {
  scopeId?: string;
}

/** The block's vanilla JS: an IIFE that finds its own root via
 *  document.currentScript, computes the deadline from the root's
 *  data-* (fixed ISO / evergreen duration with a persisted
 *  localStorage deadline / next daily cutoff), ticks every 250 ms,
 *  paints each unit's digit, and runs the expiry action. Kept to
 *  ~40 lines, dependency-free, ES5-flavoured like the bundle's. */
function countdownScript(): string {
  return `<script>(function(){
var s=document.currentScript;var r=s&&s.previousElementSibling;if(!r||!r.hasAttribute("data-countdown")){r=s?s.parentElement:null;}
if(!r)return;
if(r.__cspCdMounted)return;r.__cspCdMounted=1;
var mode=r.getAttribute("data-mode")||"unknown";
var dur=parseInt(r.getAttribute("data-duration-sec")||"0",10)||0;
var key=r.getAttribute("data-storage-key")||"";
var action=r.getAttribute("data-expiry-action")||"show_zero";
function dailyDeadline(){var hh=(r.getAttribute("data-daily-hhmm")||"23:59").split(":");var d=new Date();d.setHours(parseInt(hh[0],10)||23,parseInt(hh[1],10)||59,59,999);if(d.getTime()<=Date.now())d.setDate(d.getDate()+1);return d.getTime();}
function storedDeadline(){try{var v=key?parseInt(localStorage.getItem(key)||"",10):0;if(v&&v>Date.now())return v;var d=Date.now()+dur*1000;if(key)localStorage.setItem(key,String(d));return d;}catch(e){return Date.now()+dur*1000;}}
function deadline(){if(mode==="fixed_datetime"){var t=Date.parse(r.getAttribute("data-end-iso")||"");return isNaN(t)?0:t;}if(mode==="daily_reset")return dailyDeadline();if(dur>0)return storedDeadline();return 0;}
var end=deadline();var done=false;
try{if(end>0)window.__cspCountdownEnd=end;}catch(e){}
function pad(n){return (n<10?"0":"")+n;}
function split(sec){var per={days:86400,hours:3600,minutes:60,seconds:1};var out={};var els=r.querySelectorAll("[data-unit]");for(var i=0;i<els.length;i++){var u=els[i].getAttribute("data-unit");var v=Math.floor(sec/per[u]);sec-=v*per[u];out[u]=v;}return out;}
function paint(sec){var vals=split(sec);var els=r.querySelectorAll("[data-unit]");for(var i=0;i<els.length;i++){var d=els[i].querySelector("[data-digit]");if(d)d.textContent=pad(vals[els[i].getAttribute("data-unit")]||0);}}
function expire(){if(action==="hide"){r.style.display="none";return true;}if(action==="show_message"){var m=r.querySelector("[data-expiry-message]");if(m){m.style.display="";}paint(0);return true;}if(action==="restart"&&dur>0){try{if(key)localStorage.removeItem(key);}catch(e){}end=storedDeadline();try{window.__cspCountdownEnd=end;}catch(e){}return false;}paint(0);return true;}
function tick(){var left=Math.max(0,Math.round((end-Date.now())/1000));if(left<=0&&end>0){if(expire()){done=true;clearInterval(iv);}return;}paint(left);}
var iv=setInterval(function(){if(!done)tick();},250);tick();
})();</script>`;
}

export function countdownCustomLiquid(
  model: CountdownModel,
  opts: CountdownExportOptions = {},
): string {
  const scope = opts.scopeId ?? "countdown-{{ block.id }}";
  const S = `#${scope}`;
  const t = model.tokens;
  const eb = model.end_behavior;
  const storageKey = `csp_cd_${scope}`;
  const boxed = model.layout === "boxed_digits";
  const pill = model.layout === "minimal_pill";
  const css = [
    `${S}{font-family:inherit;background:${t.container_bg};color:${t.heading_color};text-align:center;box-sizing:border-box}`,
    `${S} .csp-cd-heading{font-size:15px;font-weight:800;text-transform:uppercase;letter-spacing:.04em;color:${t.heading_color};margin:0 0 8px}`,
    `${S} .csp-cd-sub{font-size:13px;color:${t.label_color};margin:0 0 8px}`,
    pill
      ? `${S} .csp-cd-units{display:inline-flex;align-items:center;gap:6px;background:${t.box_bg};border:1px solid ${t.border_color};border-radius:999px;padding:4px 12px}`
      : `${S} .csp-cd-units{display:flex;align-items:flex-start;justify-content:center;gap:6px}`,
    boxed
      ? `${S} .csp-cd-unit{display:flex;flex-direction:column;align-items:center;gap:3px}`
      : `${S} .csp-cd-unit{display:inline-flex;align-items:baseline;gap:4px}`,
    boxed
      ? `${S} .csp-cd-digit{display:flex;align-items:center;justify-content:center;min-width:46px;padding:7px 6px;background:${t.box_bg};color:${t.digit_color};border:1px solid ${t.border_color};border-radius:${t.border_radius}px;font-size:20px;font-weight:800;line-height:1;font-variant-numeric:tabular-nums}`
      : `${S} .csp-cd-digit{color:${pill ? t.digit_color : t.heading_color};font-size:17px;font-weight:800;line-height:1;font-variant-numeric:tabular-nums}`,
    `${S} .csp-cd-label{font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:${pill ? t.digit_color : t.label_color}}`,
    `${S} .csp-cd-sep{font-size:18px;font-weight:800;line-height:1;padding-top:${boxed ? "8px" : "0"};color:${pill ? t.digit_color : t.heading_color}}`,
    `${S} .csp-cd-message{font-size:14px;font-weight:700;color:${t.heading_color}}`,
  ].join("\n");
  const unitsHtml = model.units
    .map(
      (u, i) =>
        `${i > 0 && model.separator ? `<span class="csp-cd-sep" aria-hidden="true">${esc(model.separator)}</span>` : ""}<span class="csp-cd-unit" data-unit="${esc(u.unit)}"><span class="csp-cd-digit" data-digit>${esc(u.initial_static_value || "00")}</span><span class="csp-cd-label">${esc(u.label)}</span></span>`,
    )
    .join("");
  const headingHtml = model.heading_text
    ? `<p class="csp-cd-heading">${esc(model.heading_text)}</p>`
    : "";
  const subHtml = model.subtext
    ? `<p class="csp-cd-sub">${esc(model.subtext)}</p>`
    : "";
  const messageHtml =
    eb.expiry_action === "show_message"
      ? `<p class="csp-cd-message" data-expiry-message style="display:none">${esc(eb.expiry_message ?? "This offer has ended.")}</p>`
      : "";
  const attrs = [
    `id="${esc(scope)}"`,
    `class="csp-countdown"`,
    `data-countdown`,
    `role="timer"`,
    `data-mode="${esc(eb.mode)}"`,
    `data-end-iso="${esc(eb.fixed_end_iso ?? "")}"`,
    `data-duration-sec="${eb.evergreen_seconds ?? 0}"`,
    `data-daily-hhmm="${esc(eb.daily_cutoff_hhmm ?? "")}"`,
    `data-expiry-action="${esc(eb.expiry_action)}"`,
    `data-storage-key="${esc(storageKey)}"`,
  ].join(" ");
  return `<div ${attrs}><style>${css}</style>${headingHtml}${subHtml}<div class="csp-cd-units">${unitsHtml}</div>${messageHtml}</div>${countdownScript()}`;
}

/** The standalone HTML export's countdown fragment (fixed scope). */
export function countdownStandaloneHtml(model: CountdownModel): string {
  return countdownCustomLiquid(model, { scopeId: "countdown-clone" });
}
