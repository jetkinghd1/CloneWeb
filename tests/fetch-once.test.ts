// Fetch-once repair-loop tests (2026-11-28): a fresh Stepprs
// analysis on the live app died at repair_round_3 with "Không tải
// được HTML của trang: aborted" — the self-repair loop re-ran the
// full extraction per round and every pass re-fetched the source
// page's HTML, so a bot-protected page that aborted one fetch
// aborted them all and the run failed with the original fetch
// error under a repair-round stage name. The fix: the page HTML
// is fetched exactly once per run (createFetchOnce) and the
// settled outcome is reused by the first extraction, the repair
// rounds' targeted re-reads and the inference re-extractions;
// targeted fixes reuse the already-fetched pageHtml before any
// fetch at all. The Shopify structured endpoints keep their
// per-request fresh retry on purpose.

import { describe, expect, test } from "bun:test";
import { createFetchOnce } from "../server/src/fetch-once";

const PAGE = "https://stepprs.com/products/massage";
const actionsSrc = await Bun.file("server/src/actions.ts").text();

describe("F1 — createFetchOnce: one underlying fetch per run", () => {
  test("same URL called across 3 repair rounds → underlying fetch runs once", async () => {
    let calls = 0;
    const fetchOnce = createFetchOnce(async (u: string) => {
      calls++;
      return { ok: true, status: 200, text: `<html>${u}</html>` };
    });
    const r1 = await fetchOnce(PAGE);
    const r2 = await fetchOnce(PAGE);
    const r3 = await fetchOnce(PAGE);
    expect(calls).toBe(1);
    expect(r2).toBe(r1);
    expect(r3).toBe(r1);
  });

  test("different URLs still fetch separately", async () => {
    let calls = 0;
    const fetchOnce = createFetchOnce(async (u: string) => {
      calls++;
      return u;
    });
    await fetchOnce(PAGE);
    await fetchOnce("https://stepprs.com/products/other");
    expect(calls).toBe(2);
  });

  test("an aborted first fetch is replayed, never re-fetched, in later rounds", async () => {
    let calls = 0;
    const fetchOnce = createFetchOnce(async (_u: string) => {
      calls++;
      throw new Error("aborted");
    });
    await expect(fetchOnce(PAGE)).rejects.toThrow("aborted");
    // Repair rounds 2 and 3 ask again: same settled failure, and
    // crucially no new network hit that could abort the whole run
    // a second/third time.
    await expect(fetchOnce(PAGE)).rejects.toThrow("aborted");
    await expect(fetchOnce(PAGE)).rejects.toThrow("aborted");
    expect(calls).toBe(1);
  });

  test("concurrent callers share the single in-flight fetch", async () => {
    let calls = 0;
    const fetchOnce = createFetchOnce(async (u: string) => {
      calls++;
      await new Promise((r) => setTimeout(r, 5));
      return u;
    });
    const [a, b] = await Promise.all([fetchOnce(PAGE), fetchOnce(PAGE)]);
    expect(calls).toBe(1);
    expect(a).toBe(b);
  });
});

describe("F2 — actions.ts wiring: page HTML goes through fetch-once, Shopify retries stay fresh", () => {
  test("the run defines fetchPageText via createFetchOnce over fetchText", () => {
    expect(actionsSrc).toContain(
      'import { createFetchOnce } from "./fetch-once";',
    );
    // WS1 (Handoff 4A): the page leg is now the single bounded
    // 4000ms attempt — the literal carries the timeout.
    expect(actionsSrc).toContain("fetchText(ctx, u, 4000)");
  });

  test("extractOnce reads the page HTML via fetchPageText, not a raw fetchText", () => {
    const extractAt = actionsSrc.indexOf("const extractOnce");
    // Deadline round (2026-12-01): the page fetch now starts as
    // a promise BEFORE the Shopify attempt chain (concurrent
    // legs) and is awaited after it — still through the
    // fetch-once wrapper, never a raw fetchText. This search
    // string follows the new shape; the intent is unchanged.
    const htmlFetchAt = actionsSrc.indexOf(
      "return { ok: true as const, r: await fetchPageText(url) };",
      extractAt,
    );
    expect(htmlFetchAt).toBeGreaterThan(extractAt);
    // The only raw fetchText of the page URL left in the pipeline
    // is the memoized wrapper's own definition.
    const rawPageFetches =
      actionsSrc.match(/await fetchText\(ctx, url\)/g) ?? [];
    expect(rawPageFetches.length).toBe(0);
  });

  test("targeted fixes reuse the already-fetched pageHtml before fetching", () => {
    const fixAt = actionsSrc.indexOf("const targetedFix");
    const slice = actionsSrc.slice(fixAt, fixAt + 9000);
    expect(slice).toContain("pageHtml\n              ? { ok: true, status: 200, text: pageHtml }");
    expect(slice).toContain(": await fetchPageText(url);");
    expect(slice).not.toContain("await fetchText(ctx, url)");
  });

  test("Shopify structured attempts keep the fresh per-request retry (not memoized)", () => {
    expect(actionsSrc).toContain("const r = await fetchText(ctx, a.url);");
  });

  test("repair_round stage is set only when a candidate exists to repair", () => {
    // Production round 2 (2026-11-28): with the fetch-once fix in
    // place, a fresh Stepprs run blocked on BOTH channels (page
    // fetch aborted + every Shopify attempt challenged) STILL
    // surfaced as "thất bại ở khâu repair_round_3" — the loop
    // renamed the stage before each retrying pass, and the last
    // pass re-threw the original extraction error. Rounds with no
    // judged candidate are extraction retries: the stage must
    // stay "extract" so a total read failure names the step that
    // actually failed.
    expect(actionsSrc).toContain(
      "if (candidates.length > 0) await setStage(`repair_round_${round}`);",
    );
  });

  test("a total read failure names both dead channels (HTML fetch + Shopify attempts)", () => {
    expect(actionsSrc).toContain("shopifyFailDetail = failures.join(\"; \");");
    expect(actionsSrc).toContain(
      "Dữ liệu Shopify cũng không đọc được (${shopifyFailDetail})",
    );
  });

  test("a repair round that throws after a candidate exists still degrades to the best draft", () => {
    // The loop's existing hardening is part of this contract: with
    // a judged candidate in hand, a throwing round records
    // retryError and breaks instead of failing the whole run.
    expect(actionsSrc).toContain("if (current && candidates.length > 0) {");
    expect(actionsSrc).toContain("retryError = stepErrorMessage(e);");
  });
});
