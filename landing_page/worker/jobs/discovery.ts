import { asc, eq, inArray, ne, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { discoveryCycle, graves, scanSlices } from "../db/schema";
import type { RepoInfo, ScanClient } from "../github/scan-client";
import { joinGraveId } from "../../shared/grave-id";
import { canSpend, tryCharge, type Budget } from "./budget";
import { buildInitialSlices, isAtomic, parseSliceId, sliceId, sliceQuery, splitSlice } from "./slices";
import { WEIGHTS } from "./weights";

export type DiscoveryStop = "done_for_run" | "rest" | "rate_limited" | "reserve" | "failed";

const DAY = 86_400_000;
const CYCLE_REST_MS = 7 * DAY;
const SEARCH_RESULT_CAP = 1000;
const SEARCH_SPACING_MS = 2000;
// One search, one write, and a read to find the slice.
const MIN_COST = 3;

export type DiscoveryDeps = {
  db: Db;
  scan: ScanClient;
  budget: Budget;
  now: () => Date;
  /** Waits between two search requests of one run (2 s). Tests pass a no-op. */
  sleep?: (ms: number) => Promise<void>;
};

// High-star band first (the id's leading digit), then the newest date window (the `from` date after the first
// `|`), so the first runs search years that have repos. Reads the stored id, so no migration is needed.
const sliceOrder = [sql`substr(${scanSlices.id}, 1, 1) asc`, sql`substr(${scanSlices.id}, 3, 10) desc`, asc(scanSlices.id)] as const;

type SliceRow = typeof scanSlices.$inferSelect;

/** What the search query cannot express: license declared, an open issue, public, and the basics again. */
export function qualifiesAsCandidate(repo: RepoInfo): boolean {
  return (
    !repo.archived &&
    !repo.fork &&
    !repo.isTemplate &&
    !repo.isPrivate &&
    repo.license !== null &&
    repo.openIssuesCount > 0 &&
    repo.stars >= WEIGHTS.abandonment.minStars
  );
}

function insertSlices(db: Db, specs: ReturnType<typeof buildInitialSlices>) {
  const rows = specs.map((s) => ({ id: sliceId(s), query: sliceQuery(s), page: 1, state: "todo" }));
  // D1 allows 100 bound values per statement, so rows go in small groups.
  const groups = [];
  for (let i = 0; i < rows.length; i += 20) {
    groups.push(db.insert(scanSlices).values(rows.slice(i, i + 20)).onConflictDoNothing());
  }
  return groups;
}

/**
 * Searches the next page of the next slice and records the candidates it finds. It advances the stored
 * cursor after every processed page, so each cron run picks up where the last one stopped, and rests
 * for 7 days once every slice is done.
 */
export async function runDiscoveryStep(
  deps: DiscoveryDeps,
): Promise<{ searches: number; stop: DiscoveryStop }> {
  const { db, scan, budget } = deps;
  const now = deps.now();
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const maxSearches = Math.min(WEIGHTS.searchRequestsPerRun, WEIGHTS.searchPagesPerRun);
  const priorKeep = scan.keepReserve;
  scan.keepReserve = false; // discovery may use the reserve that rescanning left free
  let searches = 0;

  try {
    if (!canSpend(budget, MIN_COST, false)) return { searches, stop: "reserve" };
    tryCharge(budget, 2, false); // the cycle row and the next slice
    const [cycle] = await db.select().from(discoveryCycle).limit(1);
    let slice: SliceRow | undefined;
    [slice] = await db
      .select()
      .from(scanSlices)
      .where(ne(scanSlices.state, "done"))
      .orderBy(...sliceOrder)
      .limit(1);

    if (!slice) {
      if (cycle && now.getTime() - cycle.startedAt.getTime() < CYCLE_REST_MS) return { searches, stop: "rest" };
      // Start a new cycle: replace the old slices with a fresh set and stamp the cycle start.
      const initial = buildInitialSlices(now);
      if (!tryCharge(budget, 1, false)) return { searches, stop: "reserve" };
      await db.batch([
        db.delete(scanSlices),
        ...insertSlices(db, initial),
        db
          .insert(discoveryCycle)
          .values({ id: 1, startedAt: now })
          .onConflictDoUpdate({ target: discoveryCycle.id, set: { startedAt: now } }),
      ] as Parameters<typeof db.batch>[0]);
      const first = initial[0];
      if (!first) return { searches, stop: "done_for_run" };
      slice = { id: sliceId(first), query: sliceQuery(first), page: 1, state: "todo", lastRunAt: null };
    }

    while (slice && searches < maxSearches) {
      if (!canSpend(budget, 2, false)) return { searches, stop: "reserve" };
      if (searches > 0) await sleep(SEARCH_SPACING_MS);
      const page = await scan.searchRepositories(slice.query, slice.page, WEIGHTS.searchPerPage);
      searches += 1;
      if (!page.ok) {
        // The cursor stays at the page before this request.
        if (page.reason === "rate_limited") return { searches, stop: "rate_limited" };
        return { searches, stop: page.reason === "budget" ? "reserve" : "failed" };
      }

      // The first page of a slice doubles as the size probe: too big means narrow it before reading it.
      if (slice.page === 1 && page.value.totalCount > SEARCH_RESULT_CAP) {
        const spec = parseSliceId(slice.id);
        const children = spec && !isAtomic(spec) ? splitSlice(spec) : null;
        if (children) {
          if (!tryCharge(budget, 1, false)) return { searches, stop: "reserve" };
          await db.batch([
            db.delete(scanSlices).where(eq(scanSlices.id, slice.id)),
            ...insertSlices(db, children),
          ] as Parameters<typeof db.batch>[0]);
          const [first] = children;
          slice = first
            ? { id: sliceId(first), query: sliceQuery(first), page: 1, state: "todo", lastRunAt: null }
            : undefined;
          continue;
        }
      }

      slice = await recordPage(deps, slice, page.value.totalCount, page.value.items);
    }
    return { searches, stop: "done_for_run" };
  } finally {
    scan.keepReserve = priorKeep;
  }
}

/** Stores the candidates and the new page in one batch. Returns the next slice to read in this run, if any. */
async function recordPage(
  deps: DiscoveryDeps,
  slice: SliceRow,
  totalCount: number,
  items: RepoInfo[],
): Promise<SliceRow | undefined> {
  const { db, budget } = deps;
  const now = deps.now();

  const candidates = items.flatMap((repo) => {
    const id = qualifiesAsCandidate(repo) ? joinGraveId(repo.owner, repo.name) : null;
    return id ? [{ id, repo }] : [];
  });

  // A different repository already holds this Grave_Id: keep the old row, skip the newer repo (R15.3).
  let taken = new Map<string, number>();
  if (candidates.length > 0 && tryCharge(budget, 1, false)) {
    const rows = await db
      .select({ id: graves.id, repoId: graves.githubRepoId })
      .from(graves)
      .where(inArray(graves.id, candidates.map((c) => c.id)));
    taken = new Map(rows.map((r) => [r.id, r.repoId]));
  }

  const effectiveTotal = Math.min(totalCount, SEARCH_RESULT_CAP);
  const finished = items.length < WEIGHTS.searchPerPage || slice.page * WEIGHTS.searchPerPage >= effectiveTotal;
  const sliceUpdate = db
    .update(scanSlices)
    .set(finished ? { state: "done", lastRunAt: now } : { page: slice.page + 1, lastRunAt: now })
    .where(eq(scanSlices.id, slice.id));

  const upserts = candidates
    .filter((c) => (taken.get(c.id) ?? c.repo.githubRepoId) === c.repo.githubRepoId)
    .map(({ id, repo }) =>
      db
        .insert(graves)
        .values({
          id,
          githubRepoId: repo.githubRepoId,
          owner: repo.owner,
          name: repo.name,
          language: repo.language,
          description: repo.description,
          license: repo.license,
          defaultBranch: repo.defaultBranch,
          stars: repo.stars,
          createdYear: repo.createdYear,
          pushedAt: repo.pushedAt,
          openIssuesCount: repo.openIssuesCount,
          status: "pending",
          // Provisional until the scan reads the real commits.
          lastActivityAt: repo.pushedAt,
          discoveredAt: now,
        })
        .onConflictDoUpdate({
          target: graves.githubRepoId,
          // A grave someone raised keeps its row as it is (status, signals, score and the rest).
          setWhere: sql`not exists (select 1 from risings where risings.grave_id = ${graves.id})`,
          // Never touches score, signals, cause, pushed_at or last_activity_at, and an active row stays active.
          // A revived or removed one that qualifies again goes back to pending.
          set: {
            owner: repo.owner,
            name: repo.name,
            language: repo.language,
            description: repo.description,
            license: repo.license,
            defaultBranch: repo.defaultBranch,
            stars: repo.stars,
            openIssuesCount: repo.openIssuesCount,
            status: sql`CASE WHEN ${graves.status} IN ('revived', 'removed') THEN 'pending' ELSE ${graves.status} END`,
            nextScanAt: sql`CASE WHEN ${graves.status} IN ('revived', 'removed') THEN NULL ELSE ${graves.nextScanAt} END`,
            consecutiveFailures: sql`CASE WHEN ${graves.status} IN ('revived', 'removed') THEN 0 ELSE ${graves.consecutiveFailures} END`,
          },
        }),
    );

  if (!tryCharge(budget, 1, false)) return undefined;
  await db.batch([sliceUpdate, ...upserts] as Parameters<typeof db.batch>[0]);

  if (!finished) return { ...slice, page: slice.page + 1 };
  if (!tryCharge(budget, 1, false)) return undefined;
  const [next] = await db
    .select()
    .from(scanSlices)
    .where(ne(scanSlices.state, "done"))
    .orderBy(asc(scanSlices.id))
    .limit(1);
  return next;
}
