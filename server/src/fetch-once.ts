// Fetch-once memoizer for a single analysis run (2026-11-28).
//
// Production failure that prompted this: a fresh Stepprs analysis
// died at repair_round_3 with "Không tải được HTML của trang:
// aborted". The self-repair loop re-ran the full extraction on
// every round, and every pass re-fetched the source page's HTML —
// a page behind bot protection (Cloudflare) that aborts one fetch
// aborts them all, so the rounds burned the repair budget on
// identical network failures and the LAST round's stage name is
// what the job recorded, disguising a plain first-fetch failure
// as a repair-loop failure.
//
// The contract: within one run, the underlying fetch for a given
// argument set executes exactly once; every later caller reuses
// the settled outcome — success OR failure. A rejected promise
// stays rejected (the same error is re-thrown to each caller), so
// a page that aborted once is never re-hit by a later repair
// round. Callers that have their own recovery path (e.g. the
// Shopify structured endpoints, retried per-request by design)
// simply do not route through this memoizer.

export function createFetchOnce<A extends unknown[], R>(
  fn: (...args: A) => Promise<R>,
): (...args: A) => Promise<R> {
  const cache = new Map<string, Promise<R>>();
  return (...args: A) => {
    const key = JSON.stringify(args);
    let pending = cache.get(key);
    if (!pending) {
      pending = fn(...args);
      cache.set(key, pending);
    }
    return pending;
  };
}
