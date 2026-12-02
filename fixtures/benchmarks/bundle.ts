// Benchmark bundle format + loader (Handoff 4A, WS1).
//
// A bundle is ONE stored Companion capture payload for a
// benchmark page — the exact envelope the Companion 1.14.0+
// ingestion path delivers ({ renderedHtml, sameOriginProductJs,
// resolvedStylesheets, behaviorManifest }) — persisted as
// fixtures/benchmarks/<name>.bundle.json so the ratchet can
// re-run Extract → Render over a frozen capture with zero
// network. Live bundles are recorded at publish time from the
// user's own tabs; the seeded bundles come from the best
// captures already on disk (tests/fixtures + stored manifests).
import { readdir } from "node:fs/promises";
import { join } from "node:path";

export interface BenchmarkBundle {
  formatVersion: 1;
  name: string;
  url: string;
  capturedAt: string;
  companionVersion: string;
  renderedHtml: string;
  sameOriginProductJs: string | null;
  resolvedStylesheets: string[];
  behaviorManifest: Record<string, unknown> | null;
}

const DIR = import.meta.dir;

export function parseBenchmarkBundle(raw: string): BenchmarkBundle {
  const b = JSON.parse(raw) as Partial<BenchmarkBundle>;
  if (b.formatVersion !== 1) {
    throw new Error(`benchmark bundle formatVersion must be 1, got ${String(b.formatVersion)}`);
  }
  if (typeof b.name !== "string" || typeof b.url !== "string") {
    throw new Error("benchmark bundle needs name + url");
  }
  if (typeof b.renderedHtml !== "string" || b.renderedHtml.length === 0) {
    throw new Error(`benchmark bundle ${b.name}: renderedHtml missing`);
  }
  return {
    formatVersion: 1,
    name: b.name,
    url: b.url,
    capturedAt: typeof b.capturedAt === "string" ? b.capturedAt : "",
    companionVersion: typeof b.companionVersion === "string" ? b.companionVersion : "",
    renderedHtml: b.renderedHtml,
    sameOriginProductJs:
      typeof b.sameOriginProductJs === "string" ? b.sameOriginProductJs : null,
    resolvedStylesheets: Array.isArray(b.resolvedStylesheets)
      ? b.resolvedStylesheets.filter((x): x is string => typeof x === "string")
      : [],
    behaviorManifest:
      b.behaviorManifest && typeof b.behaviorManifest === "object"
        ? (b.behaviorManifest as Record<string, unknown>)
        : null,
  };
}

export async function loadBenchmarkBundle(name: string): Promise<BenchmarkBundle> {
  const file = Bun.file(join(DIR, `${name}.bundle.json`));
  if (!(await file.exists())) {
    throw new Error(`benchmark bundle not found: ${name}`);
  }
  return parseBenchmarkBundle(await file.text());
}

export async function listBenchmarkBundles(): Promise<string[]> {
  const entries = await readdir(DIR);
  return entries
    .filter((e) => e.endsWith(".bundle.json"))
    .map((e) => e.replace(/\.bundle\.json$/, ""))
    .sort();
}
