import { useEffect, useState } from "react";

// UI Round P1 (user-approved plan §8.2): Dev Mode — technical
// telemetry (the benchmark/autopilot bar, build stamps,
// pipeline diagnostics) renders ONLY in dev mode: ?dev=1 in
// the URL or the Ctrl+Shift+D toggle. Normal mode shows plain
// user language only; gate U3 scans the normal-mode DOM for
// banned technical tokens.
let devOn =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("dev") === "1";
const listeners = new Set<() => void>();
function emit(): void {
  for (const f of listeners) f();
}
if (typeof window !== "undefined") {
  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey && e.shiftKey && (e.key === "D" || e.key === "d")) {
      devOn = !devOn;
      emit();
    }
  });
}

export function useDevMode(): boolean {
  const [, force] = useState(0);
  useEffect(() => {
    const f = () => force((n) => n + 1);
    listeners.add(f);
    return () => {
      listeners.delete(f);
    };
  }, []);
  return devOn;
}
