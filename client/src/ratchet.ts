// Ratchet locks (Handoff 4B WS4 — Carbon's Monotonic Ratchet).
//
// A VERIFIED_LOCKED section's rendered output contract is
// snapshotted into docs/qa/ratchet-locks.json. From then on the
// section may only stay locked or BLOCK CI: any commit whose
// benchmark render drifts from the locked fragment fails the
// ratchet test (tests/ratchet-locks.test.ts). Locks are added
// ONLY with a liveFreshDraftProof (fresh draft on the live
// build + Stage 3 + visual sign-off) — this module is the
// machinery; docs/qa/ratchet-locks.json is the record.

export interface RatchetLock {
  /** Benchmark page key (stepprs | cloudsole | feetyfirst | steppillow | mudwtr | bloom). */
  page: string;
  /** The preserved section's id in the rendered output
   *  (data-preserved-section) or the module id
   *  (data-csp-module) when the section is archetype-rendered. */
  sectionKey: string;
  /** FNV-1a 32-bit hash (hex) of the section's rendered
   *  fragment — a drift detector, not a security hash. */
  outputHash: string;
  /** AGENTS.md §12 contract fields: the section's order index
   *  in the page, its text fingerprint, and its item/media
   *  counts at lock time. Compared when the caller supplies
   *  the benchmark's semantic profile. */
  orderIndex?: number;
  textFingerprint?: string;
  itemCount?: number;
  mediaCount?: number;
  lockedAt: string;
  /** The liveFreshDraftProof reference (draft id + build). */
  proof: string;
}

/** A benchmark page's semantic profile for §12 contract
 *  comparison: sectionKey → measured contract values. */
export interface SectionProfile {
  orderIndex: number;
  textFingerprint: string;
  itemCount: number;
  mediaCount: number;
}

export interface RatchetLocksFile {
  version: number;
  locks: RatchetLock[];
}

/** Deterministic FNV-1a hash of a rendered fragment. */
export function fragmentHash(html: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < html.length; i++) {
    h ^= html.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Extract a section's rendered fragment from a standalone /
 *  preview HTML document: the element carrying
 *  data-preserved-section="<key>" or data-csp-module="<key>",
 *  from its opening tag to its matching close (depth-counted
 *  over the same tag name). Returns null when absent. */
export function extractSectionFragment(
  html: string,
  sectionKey: string,
): string | null {
  const marker = new RegExp(
    `<(\\w+)[^>]*(?:data-preserved-section|data-csp-module)="${sectionKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>`,
  );
  const m = marker.exec(html);
  if (!m || m.index === undefined) return null;
  const tag = m[1]!.toLowerCase();
  const openRe = new RegExp(`<${tag}(\\s|>)`, "gi");
  const closeRe = new RegExp(`</${tag}>`, "gi");
  let depth = 1;
  let pos = m.index + m[0].length;
  while (pos < html.length) {
    openRe.lastIndex = pos;
    closeRe.lastIndex = pos;
    const o = openRe.exec(html);
    const c = closeRe.exec(html);
    if (!c) return null;
    if (o && o.index < c.index) {
      depth++;
      pos = o.index + o[0].length;
    } else {
      depth--;
      if (depth === 0) return html.slice(m.index, c.index + c[0].length);
      pos = c.index + c[0].length;
    }
  }
  return null;
}

export interface RatchetDrift {
  page: string;
  sectionKey: string;
  reason: "missing_section" | "hash_mismatch" | "contract_mismatch";
  lockedHash: string;
  currentHash: string | null;
  detail?: string;
}

/** Compare locked contracts against rendered benchmark pages.
 *  `renders` maps page key → rendered HTML. A lock whose page
 *  has no render in the map is reported missing_section only
 *  when `requireRenders` is set (CI passes every locked page's
 *  render; partial local runs may omit pages). */
export function checkRatchetLocks(
  locks: RatchetLock[],
  renders: Map<string, string>,
  opts?: {
    requireRenders?: boolean;
    /** page → sectionKey → §12 profile (semantic scan of the
     *  benchmark render). When supplied for a lock's page, the
     *  lock's contract fields are compared too. */
    profiles?: Map<string, Map<string, SectionProfile>>;
  },
): RatchetDrift[] {
  const drifts: RatchetDrift[] = [];
  for (const lock of locks) {
    const html = renders.get(lock.page);
    if (html === undefined) {
      if (opts?.requireRenders) {
        drifts.push({
          page: lock.page,
          sectionKey: lock.sectionKey,
          reason: "missing_section",
          lockedHash: lock.outputHash,
          currentHash: null,
        });
      }
      continue;
    }
    const frag = extractSectionFragment(html, lock.sectionKey);
    if (!frag) {
      drifts.push({
        page: lock.page,
        sectionKey: lock.sectionKey,
        reason: "missing_section",
        lockedHash: lock.outputHash,
        currentHash: null,
      });
      continue;
    }
    const currentHash = fragmentHash(frag);
    if (currentHash !== lock.outputHash) {
      drifts.push({
        page: lock.page,
        sectionKey: lock.sectionKey,
        reason: "hash_mismatch",
        lockedHash: lock.outputHash,
        currentHash,
      });
      continue;
    }
    const profile = opts?.profiles?.get(lock.page)?.get(lock.sectionKey);
    if (profile) {
      const bad: string[] = [];
      if (lock.orderIndex !== undefined && lock.orderIndex !== profile.orderIndex)
        bad.push(`order ${lock.orderIndex}→${profile.orderIndex}`);
      if (
        lock.textFingerprint !== undefined &&
        lock.textFingerprint !== profile.textFingerprint
      )
        bad.push("text fingerprint changed");
      if (lock.itemCount !== undefined && lock.itemCount !== profile.itemCount)
        bad.push(`items ${lock.itemCount}→${profile.itemCount}`);
      if (lock.mediaCount !== undefined && lock.mediaCount !== profile.mediaCount)
        bad.push(`media ${lock.mediaCount}→${profile.mediaCount}`);
      if (bad.length > 0) {
        drifts.push({
          page: lock.page,
          sectionKey: lock.sectionKey,
          reason: "contract_mismatch",
          lockedHash: lock.outputHash,
          currentHash,
          detail: bad.join("; "),
        });
      }
    }
  }
  return drifts;
}
