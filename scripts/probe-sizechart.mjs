// One-off probe (2026-11-27 size-chart round): drive the editor on
// the stubbed Stepprs project — the Size Chart block must exist in
// the tree, its inspector must show the extracted table, and the
// canvas trigger must open the dialog with the source's own table.
import { chromium } from "playwright";
import { join } from "node:path";

const BASE = process.env.VERIFY_BASE || "http://127.0.0.1:4319";
const failures = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(name);
};

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
page.on("pageerror", (e) => check("no page errors", false, String(e)));
try {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  const reopen = page.getByRole("button", { name: "Mở lại vào form" });
  if (await reopen.count()) {
    await reopen.first().click();
    await page.waitForLoadState("networkidle");
  }
  const editorBtn = page.getByRole("button", { name: /Sửa trực quan/ });
  await editorBtn.first().waitFor({ state: "visible", timeout: 20000 });
  await editorBtn.first().click();
  await page.waitForSelector("[data-rail-node]", { timeout: 20000 });
  await page.waitForTimeout(600);

  // Expand the Product Details module if its children are hidden.
  if (!(await page.locator('[data-rail-node="details:title"]').count())) {
    const expand = page.getByRole("button", { name: "Expand Product Details" });
    if (await expand.count()) await expand.first().click();
    await page.waitForTimeout(300);
  }
  const chartRow = page.locator('[data-rail-node="details:sizechart"]');
  check("tree has a Size Chart block row", (await chartRow.count()) > 0);
  if (await chartRow.count()) {
    await chartRow.getByRole("button", { name: "Select Size Chart" }).click();
    await page.waitForTimeout(300);
    const panelText = await page.locator(".csp-panel").innerText();
    // Field VALUES live in inputs — read them as values, not text
    // (innerText never contains an input's current value).
    const inputValues = await page
      .locator(".csp-panel input")
      .evaluateAll((els) => els.map((e) => e.value));
    check("inspector shows the SIZE CHART label field", inputValues.includes("SIZE CHART"));
    check("inspector shows the dialog title field", inputValues.includes("Shoe Sizing Chart"));
    check("inspector shows table header editor", panelText.includes("Hàng tiêu đề của bảng"));
    const cell = page.getByLabel("Dòng 1 cột 5");
    check("inspector cell (row 1, Length) editable, value 23.5", (await cell.count()) > 0 && (await cell.inputValue()) === "23.5");
  }

  const trigger = page.locator(".csp-editor-canvas [data-size-chart-open]");
  check("canvas renders the size-chart trigger", (await trigger.count()) > 0);
  await trigger.first().scrollIntoViewIfNeeded();
  await trigger.first().click();
  await page.waitForTimeout(400);
  const modal = page.locator(".csp-editor-canvas [data-size-chart-modal]");
  check("clicking the trigger opens the dialog", (await modal.count()) > 0);
  if (await modal.count()) {
    const text = await modal.innerText();
    check("dialog shows the source title", text.includes("Shoe Sizing Chart"));
    check("dialog shows the conversion table", text.includes("Length (cm)") && text.includes("23.5") && text.includes("55-56"));
    await page.screenshot({ path: join("verify-output", "06-sizechart-dialog.png") });
    await page.locator(".csp-editor-canvas [data-size-chart-close]").click();
    await page.waitForTimeout(300);
    check("close button dismisses the dialog", (await page.locator(".csp-editor-canvas [data-size-chart-modal]").count()) === 0);
  }
} catch (err) {
  check("flow completed without exception", false, String(err));
} finally {
  await browser.close();
}
if (failures.length) {
  console.error(`probe: ${failures.length} failed`);
  process.exit(1);
}
console.log("probe: all size-chart checks passed");
