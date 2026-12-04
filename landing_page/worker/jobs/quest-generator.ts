import { and, eq, inArray, ne } from "drizzle-orm";
import { QUEST_XP } from "../../shared/quest-xp";
import { QuestParamsSchema, type QuestParams, type QuestType } from "../../shared/quests";
import type { Db } from "../db/client";
import { claims, graves, questGenerations, quests } from "../db/schema";
import type { RegistryClient } from "../github/registry-client";
import type { ScanClient } from "../github/scan-client";
import { tryCharge, type Budget } from "./budget";
import { declaredMajor } from "./dependencies";
import {
  parsePackageJson,
  parsePyprojectDependencies,
  parseRequirementsTxt,
  pickExactVersion,
  type Dependency,
} from "./manifest-parser";
import { questIdentity, questText } from "./quest-text";
import { parseStoredSignals } from "./signals";
import { QUEST_LIMITS } from "./weights";

export const MAX_QUESTS = 4;
/** The order new quests are added when claimed ones leave little room. */
const PRIORITY: QuestType[] = ["ci_green", "vulnerability_fix", "dependency_bump", "issue_triage"];

export type GeneratedQuest = {
  identity: string;
  params: QuestParams;
  title: string;
  summary: string;
  file: string | null;
  xp: number;
};

export type DependencyFact = {
  name: string;
  ecosystem: "npm" | "pypi";
  declaredMajor: number | null;
  latestMajor: number | null;
  latestVersion: string | null;
  deprecated: boolean;
};
export type VulnerabilityFact = {
  name: string;
  ecosystem: "npm" | "pypi";
  declaredVersion: string;
  advisoryIds: string[];
};
export type StaleIssue = { number: number; createdAt: Date };

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function make(params: QuestParams, manifestPath: string | null): GeneratedQuest {
  return { identity: questIdentity(params), params, ...questText(params, manifestPath), xp: QUEST_XP };
}

/** Pure selection from facts that were already read. At most one quest per type, so at most four. */
export function selectQuests(input: {
  ciState: "failing" | "none" | "passing";
  /** Names of the checks that failed upstream (empty when there was no CI). Stored with the quest. */
  failingChecks: string[];
  manifestPath: string | null;
  dependencies: DependencyFact[];
  vulnerabilities: VulnerabilityFact[];
  staleIssues: StaleIssue[];
}): GeneratedQuest[] {
  const out: GeneratedQuest[] = [];

  if (input.ciState === "failing" || input.ciState === "none") {
    const failingChecks = input.ciState === "failing" ? [...new Set(input.failingChecks)].slice(0, 50) : [];
    out.push(make({ type: "ci_green", failingChecks }, input.manifestPath));
  }

  const gap = (d: DependencyFact) => Math.max(0, (d.latestMajor ?? 0) - (d.declaredMajor ?? 0));
  const candidates = input.dependencies
    .filter((d) => d.deprecated || (d.declaredMajor !== null && d.latestMajor !== null && d.declaredMajor < d.latestMajor))
    .sort((a, b) => gap(b) - gap(a) || byText(a.name, b.name));
  const dep = candidates[0];
  if (dep) {
    const outdated = !dep.deprecated && dep.latestVersion !== null;
    if (dep.deprecated || outdated) {
      out.push(
        make(
          {
            type: "dependency_bump",
            package: dep.name,
            ecosystem: dep.ecosystem,
            targetVersion: dep.deprecated ? null : dep.latestVersion,
            allowRemoval: dep.deprecated,
          },
          input.manifestPath,
        ),
      );
    }
  }

  const vulnerable = input.vulnerabilities
    .filter((v) => v.advisoryIds.length > 0)
    .sort((a, b) => byText(a.name, b.name))[0];
  if (vulnerable) {
    const advisoryId = [...vulnerable.advisoryIds].sort(byText)[0]!;
    out.push(
      make(
        {
          type: "vulnerability_fix",
          package: vulnerable.name,
          ecosystem: vulnerable.ecosystem,
          advisoryId,
          declaredVersion: vulnerable.declaredVersion,
        },
        input.manifestPath,
      ),
    );
  }

  const oldest = [...input.staleIssues]
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.number - b.number)
    .slice(0, 3)
    .map((i) => i.number)
    .sort((a, b) => a - b);
  if (oldest.length > 0) out.push(make({ type: "issue_triage", issueNumbers: oldest }, input.manifestPath));

  return out.sort((a, b) => PRIORITY.indexOf(a.params.type) - PRIORITY.indexOf(b.params.type)).slice(0, MAX_QUESTS);
}

export type ExistingQuest = { identity: string; claimed: boolean; params: QuestParams };
export type MergeResult = {
  /** Identities of the stored quests that stay, unchanged. */
  kept: string[];
  /** New quests to insert, in priority order. */
  added: GeneratedQuest[];
};

/**
 * Regeneration: every claimed quest stays as stored; an unclaimed one stays only when it is produced again;
 * the rest of the four places go to new quests in the order ci_green, vulnerability_fix, dependency_bump, issue_triage.
 */
export function mergeQuests(existing: ExistingQuest[], fresh: GeneratedQuest[]): MergeResult {
  const producedAgain = new Set(fresh.map((q) => q.identity));
  const kept = existing.filter((q) => q.claimed || producedAgain.has(q.identity)).map((q) => q.identity);
  // More than four claimed quests can't exist (the cap holds on every write), but never go past it.
  const room = Math.max(0, MAX_QUESTS - kept.length);
  const have = new Set(kept);
  const added = fresh
    .filter((q) => !have.has(q.identity))
    .sort((a, b) => PRIORITY.indexOf(a.params.type) - PRIORITY.indexOf(b.params.type))
    .slice(0, room);
  return { kept, added };
}

// ---- Orchestration ----

export type GenerateDeps = {
  db: Db;
  scan: ScanClient;
  registry: RegistryClient;
  budget: Budget;
  cache: KVNamespace;
  now: () => Date;
};

export type GenerateOutcome = { outcome: "generated" } | { outcome: "in_flight" } | { outcome: "unavailable"; cached?: boolean };

const failureKey = (graveId: string) => `quests:failed:${graveId}`;
// One generation at a time per grave inside this isolate; another isolate may still race, and the
// unique (grave, identity) index makes a second write harmless.
const running = new Set<string>();

type GraveRow = typeof graves.$inferSelect;

function parseManifest(path: string, text: string): Dependency[] {
  const cap = QUEST_LIMITS.questDependencyCap;
  if (path === "package.json") return parsePackageJson(text, cap);
  return path.toLowerCase().endsWith("pyproject.toml")
    ? parsePyprojectDependencies(text, cap)
    : parseRequirementsTxt(text, cap);
}

const FAILED_CONCLUSIONS = new Set(["failure", "timed_out", "cancelled", "startup_failure", "action_required"]);

/** Reads what the quests need (public data only), selects, merges and stores in one batch. Stores nothing on failure. */
export async function generateQuests(deps: GenerateDeps, grave: GraveRow): Promise<GenerateOutcome> {
  if (running.has(grave.id)) return { outcome: "in_flight" };
  running.add(grave.id);
  try {
    const result = await run(deps, grave);
    if (result.outcome === "unavailable" && !result.cached) {
      await deps.cache
        .put(failureKey(grave.id), "1", { expirationTtl: QUEST_LIMITS.generationFailureCacheSeconds })
        .catch(() => {});
    }
    return result;
  } finally {
    running.delete(grave.id);
  }
}

async function run(deps: GenerateDeps, grave: GraveRow): Promise<GenerateOutcome> {
  const { db, scan, registry, budget } = deps;
  if (!tryCharge(budget, 1, false)) return { outcome: "unavailable" };
  if ((await deps.cache.get(failureKey(grave.id)).catch(() => null)) !== null) return { outcome: "unavailable", cached: true };

  const signals = parseStoredSignals(grave.signals);
  if (!signals) return { outcome: "unavailable" };
  const ref = { owner: grave.owner, name: grave.name };

  // CI: the names of the checks that failed upstream, so the quest can't be passed by swapping the CI (R1).
  let failingChecks: string[] = [];
  if (signals.ciState === "failing" && signals.headSha) {
    const entries = await scan.getCheckEntries(ref, signals.headSha);
    if (!entries.ok) return { outcome: "unavailable" };
    failingChecks = [
      ...entries.value.checkRuns
        .filter((r) => r.conclusion !== null && FAILED_CONCLUSIONS.has(r.conclusion))
        .map((r) => r.name),
      ...entries.value.statuses.filter((s) => s.state === "failure" || s.state === "error").map((s) => s.context),
    ]
      .map((name) => name.slice(0, 200))
      .filter((name) => name.length > 0);
  }

  // Dependencies: one manifest read, at most 15 registry lookups, one OSV batch.
  const dependencies: DependencyFact[] = [];
  const vulnerabilities: VulnerabilityFact[] = [];
  const ecosystem = signals.ecosystem === "npm" || signals.ecosystem === "pypi" ? signals.ecosystem : null;
  const hasProblem = signals.outdatedOrDeprecatedCount > 0 || signals.vulnerableCount > 0;
  if (ecosystem && signals.manifestPath && hasProblem) {
    const file = await scan.getFileContent(ref, signals.manifestPath);
    if (!file.ok) return { outcome: "unavailable" };
    const osvEcosystem = ecosystem === "npm" ? "npm" : "PyPI";
    const parsed = file.value === null ? [] : parseManifest(signals.manifestPath, file.value);
    for (const dep of parsed) {
      const latest = await (ecosystem === "npm" ? registry.getNpmLatest(dep.name) : registry.getPyPiLatest(dep.name));
      if (!latest.ok) return { outcome: "unavailable" };
      if (latest.value === null) continue;
      const major = Number.parseInt(latest.value.version, 10);
      dependencies.push({
        name: dep.name,
        ecosystem,
        declaredMajor: declaredMajor(dep, osvEcosystem),
        latestMajor: Number.isFinite(major) ? major : null,
        latestVersion: latest.value.version,
        deprecated: latest.value.deprecated,
      });
    }
    const pinned = parsed.flatMap((dep) => {
      const version = pickExactVersion(dep, osvEcosystem);
      return version ? [{ name: dep.name, version }] : [];
    });
    const osv = await registry.queryOsvBatch(pinned.map((p) => ({ name: p.name, ecosystem: osvEcosystem, version: p.version })));
    if (!osv.ok) return { outcome: "unavailable" };
    pinned.forEach((p, i) =>
      vulnerabilities.push({ name: p.name, ecosystem, declaredVersion: p.version, advisoryIds: osv.value[i] ?? [] }),
    );
  }

  // Issues: open, not a pull request, at least 30 days old, nobody has answered.
  const issues = await scan.getOpenIssues(ref);
  if (!issues.ok) return { outcome: "unavailable" };
  const cutoff = deps.now().getTime() - QUEST_LIMITS.staleIssueDays * 86_400_000;
  const staleIssues = issues.value.filter((i) => i.comments === 0 && i.createdAt.getTime() <= cutoff);

  const fresh = selectQuests({
    ciState: signals.ciState,
    failingChecks,
    manifestPath: signals.manifestPath,
    dependencies,
    vulnerabilities,
    staleIssues,
  });

  // Merge with what is stored (claimed quests stay), then write everything in one batch.
  if (!tryCharge(budget, 2, false)) return { outcome: "unavailable" };
  const stored = await db.select().from(quests).where(eq(quests.graveId, grave.id));
  const claimedRows =
    stored.length === 0
      ? []
      : await db
          .selectDistinct({ questId: claims.questId })
          .from(claims)
          .where(and(inArray(claims.questId, stored.map((q) => q.id)), ne(claims.status, "abandoned")));
  const claimed = new Set(claimedRows.map((c) => c.questId));
  const existing: ExistingQuest[] = [];
  for (const row of stored) {
    let params: unknown;
    try {
      params = JSON.parse(row.params);
    } catch {
      params = null;
    }
    const parsed = QuestParamsSchema.safeParse(params);
    // A row that can't be read is dropped when unclaimed; when claimed it stays as it is.
    if (parsed.success) existing.push({ identity: row.identity, claimed: claimed.has(row.id), params: parsed.data });
    else if (claimed.has(row.id)) existing.push({ identity: row.identity, claimed: true, params: { type: "ci_green", failingChecks: [] } });
  }
  const { kept, added } = mergeQuests(existing, fresh);
  const keep = new Set(kept);
  const dropIds = stored.filter((row) => !keep.has(row.identity)).map((row) => row.id);

  if (!tryCharge(budget, 1, false)) return { outcome: "unavailable" };
  const now = deps.now();
  const writes: unknown[] = [];
  if (dropIds.length > 0) writes.push(db.delete(quests).where(inArray(quests.id, dropIds)));
  for (const q of added) {
    writes.push(
      db.insert(quests).values({
        graveId: grave.id,
        type: q.params.type,
        identity: q.identity,
        params: JSON.stringify(q.params),
        xp: q.xp,
        createdAt: now,
      }),
    );
  }
  writes.push(
    db
      .insert(questGenerations)
      .values({ graveId: grave.id, generatedAt: now })
      .onConflictDoUpdate({ target: questGenerations.graveId, set: { generatedAt: now } }),
  );
  try {
    await db.batch(writes as unknown as Parameters<typeof db.batch>[0]);
  } catch {
    return { outcome: "unavailable" };
  }
  return { outcome: "generated" };
}

/** Whether the stored quests are older than the last scan (or were never generated). */
export async function needsGeneration(db: Db, grave: GraveRow): Promise<boolean> {
  const [row] = await db.select().from(questGenerations).where(eq(questGenerations.graveId, grave.id)).limit(1);
  if (!row) return true;
  return grave.scannedAt !== null && grave.scannedAt.getTime() > row.generatedAt.getTime();
}

