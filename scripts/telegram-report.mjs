#!/usr/bin/env bun
// scripts/telegram-report.mjs
// Sends overnight test summary + screenshots to Telegram

import { existsSync, readFileSync, readdirSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = join(__dirname, "..");
const RESULTS_DIR = join(ROOT, "docs", "overnight-results");
const REPORT_PATH = join(RESULTS_DIR, "OVERNIGHT_TEST_RESULTS.md");
const SCREENSHOTS_DIR = join(RESULTS_DIR, "screenshots");

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = process.env.TELEGRAM_CHAT_ID || "8842706171";

if (!BOT_TOKEN) {
  console.error("❌ TELEGRAM_BOT_TOKEN not set. Skipping Telegram report.");
  process.exit(0);
}

if (!existsSync(REPORT_PATH)) {
  console.error("❌ Report not found:", REPORT_PATH);
  process.exit(1);
}

const report = readFileSync(REPORT_PATH, "utf8");

// Extract summary from report
const lines = report.split("\n");
const summaryLine = lines.find(l => l.includes("Fixtures tested:")) || "Fixtures tested: unknown";
const screenshotLine = lines.find(l => l.includes("Screenshots captured:")) || "Screenshots captured: unknown";

const screenshots = existsSync(SCREENSHOTS_DIR)
  ? readdirSync(SCREENSHOTS_DIR).filter(f => f.endsWith(".png"))
  : [];

async function sendMessage(text) {
  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: CHAT_ID,
      text: text.slice(0, 4096),
      parse_mode: "Markdown",
      disable_web_page_preview: true,
    }),
  });
  return res.json();
}

async function sendPhoto(photoPath, caption = "") {
  const formData = new FormData();
  formData.append("chat_id", CHAT_ID);
  formData.append("photo", new Blob([readFileSync(photoPath)], { type: "image/png" }));
  if (caption) formData.append("caption", caption.slice(0, 1024));

  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendPhoto`, {
    method: "POST",
    body: formData,
  });
  return res.json();
}

async function sendMediaGroup(photos) {
  // Telegram media group: max 10 photos
  const media = photos.slice(0, 10).map((p, i) => ({
    type: "photo",
    media: `attach://photo${i}`,
    ...(i === 0 && { caption: photos[0].caption, parse_mode: "Markdown" }),
  }));

  const formData = new FormData();
  formData.append("chat_id", CHAT_ID);
  formData.append("media", JSON.stringify(media));
  photos.forEach((p, i) => {
    formData.append(`photo${i}`, new Blob([readFileSync(p.path)], { type: "image/png" }));
  });

  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMediaGroup`, {
    method: "POST",
    body: formData,
  });
  return res.json();
}

async function main() {
  console.log("📤 Sending Telegram report...");

  // Send summary message
  const summary = `🌙 *@CloneWeb Overnight Test Complete*

${summaryLine}
${screenshotLine}
Branch: \`auto/overnight-improve\`
Time: ${new Date().toISOString()}

📊 Full report: \`docs/overnight-results/OVERNIGHT_TEST_RESULTS.md\`
📸 Screenshots: ${screenshots.length} captured`;

  await sendMessage(summary);

  // Send screenshots as media group (desktop + mobile pairs)
  if (screenshots.length > 0) {
    const photoObjects = screenshots.map(name => ({
      path: join(SCREENSHOTS_DIR, name),
      caption: name.replace(/-desktop\.png$/, " — Desktop").replace(/-mobile\.png$/, " — Mobile"),
    }));

    // Send in batches of 10
    for (let i = 0; i < photoObjects.length; i += 10) {
      const batch = photoObjects.slice(i, i + 10);
      await sendMediaGroup(batch);
      await new Promise(r => setTimeout(r, 1000)); // Rate limit
    }
  }

  // Send key findings (top 3 failures if any)
  const findings = extractFindings(report);
  if (findings) {
    await sendMessage(`🔍 *Key Findings:*\n${findings}`);
  }

  console.log("✅ Telegram report sent");
}

function extractFindings(report) {
  const lines = report.split("\n");
  const findings = [];

  let inFindings = false;
  for (const line of lines) {
    if (line.includes("## Detailed Findings")) {
      inFindings = true;
      continue;
    }
    if (inFindings && line.startsWith("## ")) break;
    if (inFindings && (line.includes("❌") || line.includes("FAIL"))) {
      findings.push(line.trim());
      if (findings.length >= 5) break;
    }
  }

  return findings.length > 0 ? findings.join("\n") : null;
}

main().catch(err => {
  console.error("Telegram report failed:", err);
  process.exit(1);
});