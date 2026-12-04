import { and, asc, lte, eq, notInArray, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { graves } from "../db/schema";
import type { RegistryClient } from "../github/registry-client";
import type { ScanClient } from "../github/scan-client";
import { bansheeStatement, watchersQuery } from "../lib/progression";
import { tryCharge, type Budget } from "./budget";
import { scoreCandidate, type ScoreOutcome } from "./score-candidate";

export type StepDeps = {
  db: Db;
  scan: ScanClient;
  registry: RegistryClient;
  budget: Budget;
  now: () => Date;
  /** Graves already tried in this run, so a failing one is not picked again straight away. */
  skipIds?: string[];
};

export type StepResult = { graveId: string; outcome: ScoreOutcome; retryAt?: Date } | null;

/**
 * Re-scores the active grave whose `next_scan_at` is longest overdue. Null when none is due, or when
 * the budget cannot even pay for the lookup. The scoring itself decides revival (a newer human commit),
 * removal (not found, archived, private) and the next scan date (7 days on success).
 */
export async function runRescanStep(deps: StepDeps): Promise<StepResult> {
  if (!tryCharge(deps.budget, 1, true)) return null;
  const skip = deps.skipIds ?? [];
  const [grave] = await deps.db
    .select()
    .from(graves)
    .where(
      and(
        eq(graves.status, "active"),
        lte(graves.nextScanAt, deps.now()),
        // A grave someone raised is left alone: its row stays exactly as the rising found it.
        sql`not exists (select 1 from risings where risings.grave_id = ${graves.id})`,
        ...(skip.length > 0 ? [notInArray(graves.id, skip)] : []),
      ),
    )
    .orderBy(asc(graves.nextScanAt), asc(graves.id))
    .limit(1);
  if (!grave) return null;
  const result = await scoreCandidate({ ...deps, grave });
  if (result.outcome === "scored") await wailIfLouder(deps, grave);
  return { graveId: grave.id, outcome: result.outcome, retryAt: result.retryAt };
}

/**
 * Phase 4, "a banshee wails": when a rescan finds more open issues than before, the souls working on the grave
 * (and whoever buried it) hear about it. Two D1 calls, skipped when the run's budget can't spare them.
 */
async function wailIfLouder(deps: StepDeps, before: typeof graves.$inferSelect) {
  if (!tryCharge(deps.budget, 2, true)) return;
  try {
    const [after, watchers] = await deps.db.batch([
      deps.db.select({ openIssuesCount: graves.openIssuesCount }).from(graves).where(eq(graves.id, before.id)).limit(1),
      watchersQuery(deps.db, before.id),
    ]);
    const added = (after[0]?.openIssuesCount ?? 0) - before.openIssuesCount;
    const recipients = new Set(watchers.map((w) => w.userId));
    if (before.buriedByUserId !== null) recipients.add(before.buriedByUserId);
    if (added <= 0 || recipients.size === 0) return;
    await bansheeStatement(deps.db, before, [...recipients], added, deps.now());
  } catch (error) {
    console.error("banshee notice failed", error instanceof Error ? error.name : "unknown");
  }
}
