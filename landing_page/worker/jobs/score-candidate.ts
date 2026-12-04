import { eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { graves, risings } from "../db/schema";
import type { RegistryClient } from "../github/registry-client";
import type { RepoInfo, ScanClient } from "../github/scan-client";
import { countUnanswered } from "../github/scan-client";
import type { ScanFailure, ScanResult } from "../github/result";
import { causeOfDeath } from "./cause";
import { failedCriteria, type CriterionName } from "./criteria";
import { inspectDependencies } from "./dependencies";
import { canSpend, tryCharge, type Budget } from "./budget";
import {
  parsePackageJson,
  parsePyprojectDependencies,
  parseRequirementsTxt,
  type Dependency,
} from "./manifest-parser";
import { computeLastActivityAt, decideRevival } from "./revival";
import { score, type GraveSignals } from "./scorer";
import { parseStoredSignals, type StoredSignals } from "./signals";
import { WEIGHTS } from "./weights";

export type GraveRow = typeof graves.$inferSelect;

export type ScoreOutcome =
  | "scored"
  | "revived"
  | "removed"
  | "rejected"
  | "risen"
  | "failed"
  | "insufficient_budget"
  | "rate_limited";

export type ScoreResult = {
  outcome: ScoreOutcome;
  /** For `rejected`: the criteria the repository failed (the Bury route turns these into a 422). */
  failed?: CriterionName[];
  retryAt?: Date;
};

export type ScoreDeps = {
  db: Db;
  scan: ScanClient;
  registry: RegistryClient;
  budget: Budget;
  grave: GraveRow;
  now: () => Date;
};

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const FAILURES_BEFORE_DELAY = 5;
// Repo, commits and the final write at the very least. Below this a grave is not even started.
const MIN_START_COST = 4;

/** Where the dependency manifest lives for a language, in the order to try. Null: unsupported language. */
function manifestPlan(language: string): { ecosystem: "npm" | "pypi"; files: string[] } | null {
  if (language === "JavaScript" || language === "TypeScript") return { ecosystem: "npm", files: ["package.json"] };
  if (language === "Python") return { ecosystem: "pypi", files: ["requirements.txt", "pyproject.toml"] };
  return null;
}

function parseManifest(path: string, text: string): Dependency[] {
  if (path === "package.json") return parsePackageJson(text);
  return path === "requirements.txt" ? parseRequirementsTxt(text) : parsePyprojectDependencies(text);
}

/**
 * Scans one grave and writes the result in a single D1 statement. A grave that is `active` and already
 * scored is a rescan: it can be revived, and with no new push it reuses its dependency signals.
 * Any other grave (pending, or revived/removed being re-checked) is read from scratch.
 * Nothing is written when the run ends mid-way, so the API never shows a half-scored grave.
 */
export async function scoreCandidate(deps: ScoreDeps): Promise<ScoreResult> {
  const { db, scan, registry, budget, grave } = deps;
  const now = deps.now();
  const mode = grave.buriedByUserId === null ? "abandonment" : "burying";
  const isRescan = grave.status === "active" && grave.scannedAt !== null;

  if (!canSpend(budget, MIN_START_COST, true)) return { outcome: "insufficient_budget" };

  // A grave someone raised stays exactly as the rising left it: no rescore, no revival, no removal.
  if (!tryCharge(budget, 1, true)) return { outcome: "insufficient_budget" };
  const [risen] = await db.select({ id: risings.id }).from(risings).where(eq(risings.graveId, grave.id)).limit(1);
  if (risen) return { outcome: "risen" };

  const stop = (failure: ScanFailure): Promise<ScoreResult> | ScoreResult => {
    if (failure.reason === "rate_limited") return { outcome: "rate_limited", retryAt: failure.retryAt };
    if (failure.reason === "budget") return { outcome: "insufficient_budget" };
    return recordFailure(deps);
  };
  const need = async <T>(
    result: Promise<ScanResult<T>>,
  ): Promise<{ ok: true; value: T } | { ok: false; done: ScoreResult }> => {
    const r = await result;
    return r.ok ? r : { ok: false, done: await stop(r) };
  };

  // 1. The repository itself. Fetched by id, so a rename shows up as a changed owner/name.
  const repoResult = await scan.getRepoById(grave.githubRepoId);
  if (!repoResult.ok && repoResult.reason === "not_found") return markGone(deps, now, "removed");
  if (!repoResult.ok) return stop(repoResult);
  const repo: RepoInfo = repoResult.value;
  if (repo.archived || repo.isPrivate) return markGone(deps, now, "removed");
  const ref = { owner: repo.owner, name: repo.name };

  // 2. Last activity. A rescan with no new push and a stored head commit skips the commits call.
  const stored = isRescan ? parseStoredSignals(grave.signals) : null;
  const pushedChanged = repo.pushedAt.getTime() > grave.pushedAt.getTime();
  const reuse = isRescan && !pushedChanged && stored !== null && stored.headSha !== null;

  let headSha: string | null = stored?.headSha ?? null;
  let lastActivityAt = grave.lastActivityAt;
  if (!reuse) {
    const commits = await need(scan.getRecentCommits(ref));
    if (!commits.ok) return commits.done;
    headSha = commits.value[0]?.sha ?? null;
    if (isRescan) {
      const decision = decideRevival(
        { pushedAt: grave.pushedAt, lastActivityAt: grave.lastActivityAt },
        { pushedAt: repo.pushedAt, commits: commits.value },
      );
      if (decision.revived) return markGone(deps, now, "revived", repo, decision.lastActivityAt);
      lastActivityAt = decision.lastActivityAt;
    } else {
      lastActivityAt = computeLastActivityAt(commits.value) ?? repo.pushedAt;
    }
  }

  // 3. Does it still qualify? Checked before the costly reads so a repo that "still breathes" costs little.
  const failed = failedCriteria({ ...repo, lastActivityAt }, now, mode);
  if (failed.length > 0) {
    const status = failed.includes("silence") ? "revived" : "removed";
    const done = await markGone(deps, now, status, repo, lastActivityAt);
    return done.outcome === "revived" || done.outcome === "removed" ? { outcome: "rejected", failed } : done;
  }

  // 4. Signals: unanswered items, CI, dependencies.
  const items = await need(scan.getOldestOpenItems(ref));
  if (!items.ok) return items.done;
  const unansweredCount = countUnanswered(items.value, now, WEIGHTS.unanswered.staleDays);

  let ciState = stored?.ciState ?? "none";
  if (headSha) {
    const ci = await need(scan.getCheckRunsAndStatus(ref, headSha));
    if (!ci.ok) return ci.done;
    ciState = ci.value;
  }

  let dependencySignals: Pick<
    StoredSignals,
    | "ecosystem"
    | "dependenciesInspected"
    | "outdatedOrDeprecatedCount"
    | "vulnerableCount"
    | "deprecatedCount"
    | "outdatedCount"
    | "manifestPath"
  >;
  if (reuse && stored) {
    dependencySignals = stored;
  } else {
    const plan = manifestPlan(repo.language);
    dependencySignals = {
      ecosystem: plan ? "none" : "unsupported",
      dependenciesInspected: 0,
      outdatedOrDeprecatedCount: 0,
      vulnerableCount: 0,
      deprecatedCount: 0,
      outdatedCount: 0,
      manifestPath: null,
    };
    if (plan) {
      for (const path of plan.files) {
        const file = await need(scan.getFileContent(ref, path));
        if (!file.ok) return file.done;
        if (file.value === null) continue;
        const parsed = parseManifest(path, file.value);
        const report = await inspectDependencies(registry, parsed, plan.ecosystem === "npm" ? "npm" : "PyPI");
        if (!report.ok) return stop({ ok: false, reason: report.reason });
        dependencySignals = {
          ecosystem: plan.ecosystem,
          dependenciesInspected: report.value.inspected,
          outdatedOrDeprecatedCount: report.value.outdated + report.value.deprecated,
          vulnerableCount: report.value.vulnerable,
          deprecatedCount: report.value.deprecated,
          outdatedCount: report.value.outdated,
          manifestPath: path,
        };
        break;
      }
    }
  }

  // 5. Score and write, all at once.
  const silentDays = Math.max(0, Math.floor((now.getTime() - lastActivityAt.getTime()) / DAY));
  const signals: StoredSignals = {
    silentDays,
    unansweredCount,
    ciState,
    headSha,
    ...dependencySignals,
  };
  const forScoring: GraveSignals = signals;
  const result = score(forScoring);

  if (!tryCharge(budget, 1, false)) return { outcome: "insufficient_budget" };
  await db
    .update(graves)
    .set({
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
      status: "active",
      signals: JSON.stringify(signals),
      score: result.score,
      causeOfDeath: causeOfDeath(forScoring),
      lastActivityAt,
      scannedAt: now,
      nextScanAt: new Date(now.getTime() + WEEK),
      consecutiveFailures: 0,
    })
    .where(eq(graves.id, grave.id));
  return { outcome: "scored" };
}

/** Writes `revived` or `removed` (one statement) and stops scoring. */
async function markGone(
  deps: ScoreDeps,
  now: Date,
  status: "revived" | "removed",
  repo?: RepoInfo,
  lastActivityAt?: Date,
): Promise<ScoreResult> {
  if (!tryCharge(deps.budget, 1, false)) return { outcome: "insufficient_budget" };
  await deps.db
    .update(graves)
    .set({
      status,
      scannedAt: now,
      nextScanAt: null,
      consecutiveFailures: 0,
      ...(repo ? { pushedAt: repo.pushedAt, stars: repo.stars, openIssuesCount: repo.openIssuesCount } : {}),
      ...(lastActivityAt ? { lastActivityAt } : {}),
    })
    .where(eq(graves.id, deps.grave.id));
  return { outcome: status };
}

/** A typed failure leaves everything as it was except the counter; five in a row delay the next try a day. */
async function recordFailure(deps: ScoreDeps): Promise<ScoreResult> {
  if (tryCharge(deps.budget, 1, false)) {
    const failures = deps.grave.consecutiveFailures + 1;
    await deps.db
      .update(graves)
      .set({
        consecutiveFailures: sql`${graves.consecutiveFailures} + 1`,
        ...(failures >= FAILURES_BEFORE_DELAY ? { nextScanAt: new Date(deps.now().getTime() + DAY) } : {}),
      })
      .where(eq(graves.id, deps.grave.id));
  }
  return { outcome: "failed" };
}
