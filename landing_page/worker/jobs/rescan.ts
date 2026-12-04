import { and, asc, lte, eq, notInArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { graves } from "../db/schema";
import type { RegistryClient } from "../github/registry-client";
import type { ScanClient } from "../github/scan-client";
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
        ...(skip.length > 0 ? [notInArray(graves.id, skip)] : []),
      ),
    )
    .orderBy(asc(graves.nextScanAt), asc(graves.id))
    .limit(1);
  if (!grave) return null;
  const result = await scoreCandidate({ ...deps, grave });
  return { graveId: grave.id, outcome: result.outcome, retryAt: result.retryAt };
}
