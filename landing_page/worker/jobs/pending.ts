import { and, asc, desc, eq, isNull, lte, notInArray, or } from "drizzle-orm";
import { graves } from "../db/schema";
import { tryCharge } from "./budget";
import type { StepDeps, StepResult } from "./rescan";
import { scoreCandidate } from "./score-candidate";

/** Scores the pending candidate with the most stars (then lowest id) that is not waiting out a delay. */
export async function runPendingStep(deps: StepDeps): Promise<StepResult> {
  if (!tryCharge(deps.budget, 1, true)) return null;
  const skip = deps.skipIds ?? [];
  const [grave] = await deps.db
    .select()
    .from(graves)
    .where(
      and(
        eq(graves.status, "pending"),
        or(isNull(graves.nextScanAt), lte(graves.nextScanAt, deps.now())),
        ...(skip.length > 0 ? [notInArray(graves.id, skip)] : []),
      ),
    )
    .orderBy(desc(graves.stars), asc(graves.id))
    .limit(1);
  if (!grave) return null;
  const result = await scoreCandidate({ ...deps, grave });
  return { graveId: grave.id, outcome: result.outcome, retryAt: result.retryAt };
}
