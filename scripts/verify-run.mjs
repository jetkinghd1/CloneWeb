// npm run verify:ui runner — manages the verify server's lifecycle
// (the webapp-testing with_server pattern, in Node): start the stub
// server, run the Playwright checks against it, always shut down.

import { spawn } from "node:child_process";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const port = process.env.VERIFY_PORT || "4317";

const server = spawn("bun", ["scripts/verify-server.mjs"], {
  cwd: root,
  env: { ...process.env, VERIFY_PORT: port },
  stdio: "inherit",
});

async function waitReady() {
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("verify server did not start");
}

let code = 1;
try {
  await waitReady();
  code = await new Promise((resolve) => {
    const child = spawn("node", ["scripts/verify-ui.mjs"], {
      cwd: root,
      env: { ...process.env, VERIFY_BASE: `http://127.0.0.1:${port}` },
      stdio: "inherit",
    });
    child.on("exit", (c) => resolve(c ?? 1));
  });
} finally {
  server.kill();
}
process.exit(code);
