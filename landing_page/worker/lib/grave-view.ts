import type { graves } from "../db/schema";
import { GraveDetailsSchema, GraveSummarySchema, type GraveDetails, type GraveSummary, type TreeNode } from "../../shared/grave";
import { tierFor } from "../../shared/tier";
import { score as scoreSignals } from "../jobs/scorer";
import { parseStoredSignals } from "../jobs/signals";

export type GraveRow = typeof graves.$inferSelect;

const DAY = 86_400_000;

/** Only the fields the shared schema names leave the Worker, so no stored column can leak into a response. */
/** `risen` comes from the risings table: callers read it with `hasRising` (lib/listed.ts). */
export function toSummary(row: GraveRow, risen = false): GraveSummary {
  const score = row.score ?? 0;
  return GraveSummarySchema.parse({
    id: row.id,
    name: row.name,
    owner: row.owner,
    language: row.language,
    born: row.createdYear,
    died: row.lastActivityAt.getUTCFullYear(),
    lastCommit: row.lastActivityAt.toISOString().slice(0, 10),
    stars: row.stars,
    causeOfDeath: row.causeOfDeath ?? "",
    score,
    tier: tierFor(score),
    risen,
  });
}

/** The details body for an active grave. Null when its stored signals can't be read (a half-written row). */
export function toDetails(
  row: GraveRow,
  tree: { nodes: TreeNode[]; available: boolean; truncated: boolean },
  now: Date,
  risen = false,
): GraveDetails | null {
  const signals = parseStoredSignals(row.signals);
  if (!signals) return null;
  return GraveDetailsSchema.parse({
    ...toSummary(row, risen),
    silentDays: Math.max(0, Math.floor((now.getTime() - row.lastActivityAt.getTime()) / DAY)),
    description: row.description,
    license: row.license,
    defaultBranch: row.defaultBranch,
    components: scoreSignals(signals).components,
    signalsSummary: {
      ciState: signals.ciState,
      unansweredCount: signals.unansweredCount,
      outdatedCount: signals.outdatedCount,
      deprecatedCount: signals.deprecatedCount,
      vulnerableCount: signals.vulnerableCount,
      dependenciesInspected: signals.dependenciesInspected,
      ecosystem: signals.ecosystem,
    },
    tree: tree.nodes,
    treeAvailable: tree.available,
    treeTruncated: tree.truncated,
  });
}
