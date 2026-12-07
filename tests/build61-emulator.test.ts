// Build 61 WS1 (Gemini Q1 ruling): the viewport emulator —
// the clone package renders inside a same-origin iframe
// served by a real HTTP route; setEmulatorViewport must land
// contentWindow.innerWidth/innerHeight within 1px of the
// target at BOTH the captured size and mobile 380x768, and
// media queries inside the frame must bind to the FRAME (not
// the host window, which stays 2300px wide throughout).

import { describe, expect, test } from "bun:test";
import { chromium } from "playwright";
// @ts-expect-error plain-mjs harness module
import { serveEmulator, openEmulator } from "../scripts/emulator-harness.mjs";

const PAGE = `<!doctype html><html><head><style>
#probe{height:10px;background:#f00}
@media (max-width: 500px){ #probe{background:#00f} }
</style></head><body><div id="probe"></div><div style="height:3000px"></div></body></html>`;

describe("Build 61 · WS1 — viewport emulator (Q1)", () => {
  test(
    "captured + mobile passes land within 1px and media queries bind to the frame",
    async () => {
      const packages = new Map();
      const emu = serveEmulator({ port: 4992, packages });
      emu.register(
        "t1",
        new Map([["index.html", new TextEncoder().encode(PAGE)]]),
        { w: 1456, h: 975 },
      );
      const browser = await chromium.launch({
        headless: true,
        args: ["--no-sandbox"],
      });
      try {
        const ctl = await openEmulator(browser, emu.base, "t1");
        const a = await ctl.setEmulatorViewport(1456, 975);
        expect(Math.abs(a.iw - 1456)).toBeLessThanOrEqual(1);
        expect(Math.abs(a.ih - 975)).toBeLessThanOrEqual(1);
        const bgA = await ctl.measure(
          () =>
            getComputedStyle(document.getElementById("probe")!)
              .backgroundColor,
        );
        expect(bgA).toBe("rgb(255, 0, 0)");
        const b = await ctl.setEmulatorViewport(380, 768);
        expect(Math.abs(b.iw - 380)).toBeLessThanOrEqual(1);
        expect(Math.abs(b.ih - 768)).toBeLessThanOrEqual(1);
        const bgB = await ctl.measure(
          () =>
            getComputedStyle(document.getElementById("probe")!)
              .backgroundColor,
        );
        expect(bgB).toBe("rgb(0, 0, 255)");
        await ctl.close();
      } finally {
        await browser.close();
        emu.stop();
      }
    },
    60_000,
  );
});
