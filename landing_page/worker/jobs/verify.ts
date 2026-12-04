import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { testCommandFor } from "../../shared/test-command";
import { tierFor } from "../../shared/tier";
import {
  QuestParamsSchema,
  type ClaimEventKind,
  type QuestParams,
  type ShipState,
} from "../../shared/quests";
import type { Db } from "../db/client";
import { claimEvents, claims, graves, quests, risings, users } from "../db/schema";
import type { ScanResult } from "../github/result";
import type { OsvQuery, RegistryClient } from "../github/registry-client";
import type { PullRequestInfo, ScanClient } from "../github/scan-client";
import { clipEventText, eventLine } from "../lib/event-text";
import { settleProgress } from "../lib/progression";
import { tryCharge, type Budget } from "./budget";
import { lookupFork, resurrectBranch, type Fork } from "./fork";
import { readForkRisingFacts } from "./fork-rising";
import { lowestAdmittedVersion } from "./manifest-parser";
import { questText } from "./quest-text";
import { decideRising } from "./rising";
import { computeShipState } from "./ship-state";
import { parseStoredSignals } from "./signals";
import { verifyCiGreen } from "./verifiers/ci-green";
import { verifyDependencyBump } from "./verifiers/dependency-bump";
import { verifyIssueTriage } from "./verifiers/issue-triage";
import { findDeclared } from "./verifiers/manifest-lookup";
import type { Verdict } from "./verifiers/verdict";
import { verifyVulnerabilityFix } from "./verifiers/vulnerability-fix";
import { QUEST_LIMITS } from "./weights";

export type VerifyDeps = {
  db: Db;
  scan: ScanClient;
  registry: RegistryClient;
  budget: Budget;
  now: () => Date;
};

export type RunTarget = { soulId: number; graveId: string };

export type PullRequestFact = { number: number; url: string; state: "open" | "closed" | "merged" };

export type RunOutcome =
  | {
      outcome: "ok" | "incomplete";
      shipState: ShipState;
      pullRequest: PullRequestFact | null;
      rising: { kind: "merged" | "fork" } | null;
      fork: Fork | null;
    }
  | { outcome: "unavailable" }
  | { outcome: "rate_limited"; retryAt?: Date };

type Line = { kind: ClaimEventKind; text: string };
type Loaded = {
  claim: typeof claims.$inferSelect;
  questId: number;
  params: QuestParams | null;
};

/** Thrown inside a run to end it with a typed outcome and no write. */
class Stop extends Error {
  constructor(readonly result: RunOutcome) {
    super("stop");
  }
}

const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

const linesOf = (verdict: Verdict): Line[] =>
  verdict.lines.map((text) => ({
    kind: verdict.outcome === "passed" ? "pass" : verdict.outcome === "failed" ? "fail" : "info",
    text,
  }));

/** The last lines the claim already shows are the same as the new ones: nothing new to say. */
function sameTail(prior: Line[], lines: Line[]): boolean {
  if (lines.length === 0 || prior.length < lines.length) return false;
  const tail = prior.slice(prior.length - lines.length);
  return tail.every((e, i) => e.kind === lines[i]!.kind && e.text === lines[i]!.text);
}

/**
 * One verification pass for one soul on one grave, shared by Check my work, the cron poll and the webhook.
 * It reads only public GitHub, registry and OSV data (GET and the OSV batch POST), never writes to GitHub,
 * and writes the verdicts in one D1 batch. A rate limit or a failed read ends the run with no change at all.
 */
export async function runVerification(
  deps: VerifyDeps,
  target: RunTarget,
  options: { force?: boolean } = {},
): Promise<RunOutcome> {
  try {
    return await run(deps, target, options.force === true);
  } catch (error) {
    if (error instanceof Stop) return error.result;
    throw error;
  }
}

async function run(deps: VerifyDeps, target: RunTarget, force: boolean): Promise<RunOutcome> {
  const { db, scan, registry, budget } = deps;
  const now = deps.now();
  let incomplete = false;

  // One read for everything stored: the soul, the grave, their claims with quests, a rising, recent events.
  if (!tryCharge(budget, 1, false)) return { outcome: "unavailable" };
  const mine = and(eq(claims.userId, target.soulId), eq(quests.graveId, target.graveId), sql`${claims.status} <> 'abandoned'`);
  const [userRows, graveRows, claimRows, risingRows, eventRows] = await db.batch([
    db.select().from(users).where(eq(users.id, target.soulId)).limit(1),
    db.select().from(graves).where(eq(graves.id, target.graveId)).limit(1),
    db
      .select({ claim: claims, params: quests.params }) // no quests.id: D1 batch rows are keyed by column name, so a second `id` would overwrite the first
      .from(claims)
      .innerJoin(quests, eq(claims.questId, quests.id))
      .where(mine)
      .orderBy(claims.id),
    db.select().from(risings).where(and(eq(risings.graveId, target.graveId), eq(risings.userId, target.soulId))).limit(1),
    db
      .select({ claimId: claimEvents.claimId, kind: claimEvents.kind, text: claimEvents.text })
      .from(claimEvents)
      .where(
        inArray(
          claimEvents.claimId,
          db.select({ id: claims.id }).from(claims).innerJoin(quests, eq(claims.questId, quests.id)).where(mine),
        ),
      )
      .orderBy(desc(claimEvents.id))
      .limit(400),
  ]);
  const user = userRows[0];
  const grave = graveRows[0];
  if (!user || !grave) return { outcome: "unavailable" };
  const signals = parseStoredSignals(grave.signals);
  // A grave its maintainer woke on its own (or one that is gone) stops its claims; a raised one keeps going (R2, answer 6).
  if (grave.status !== "active" && !(grave.status === "revived" && risingRows.length > 0)) {
    return { outcome: "ok", shipState: "locked", pullRequest: null, rising: null, fork: null };
  }

  const loaded: Loaded[] = claimRows.map((row) => {
    let parsed: QuestParams | null = null;
    try {
      const result = QuestParamsSchema.safeParse(JSON.parse(row.params));
      parsed = result.success ? result.data : null;
    } catch {
      parsed = null;
    }
    return { claim: row.claim, questId: row.claim.questId, params: parsed };
  });
  const existingRising = risingRows[0] ?? null;
  const risingBefore = existingRising ? { kind: (existingRising.kind === "merged" ? "merged" : "fork") as "merged" | "fork" } : null;

  const history = new Map<number, Line[]>();
  for (const e of [...eventRows].reverse()) {
    const list = history.get(e.claimId) ?? [];
    list.push({ kind: e.kind as ClaimEventKind, text: e.text });
    history.set(e.claimId, list);
  }
  const alreadySaid = (text: string): boolean =>
    [...history.values()].some((list) => list.some((e) => e.kind === "info" && e.text === text));

  const upstream = { owner: grave.owner, name: grave.name };
  const branch = resurrectBranch(grave.name);
  const pending = loaded.filter((l) => l.claim.status === "in_progress");
  const ciClaims = pending.filter((l) => l.params?.type === "ci_green");

  /** A failure ends the run; running out of budget only leaves the rest for later. */
  const take = <T>(result: ScanResult<T>): { value: T } | null => {
    if (result.ok) return { value: result.value };
    if (result.reason === "rate_limited") throw new Stop({ outcome: "rate_limited", retryAt: result.retryAt });
    if (result.reason === "budget") {
      incomplete = true;
      return null;
    }
    throw new Stop({ outcome: "unavailable" });
  };

  // Nothing claimed: nothing to check.
  if (loaded.length === 0) {
    return { outcome: "ok", shipState: "locked", pullRequest: null, rising: null, fork: null };
  }

  const verdicts = new Map<number, { verdict: Verdict; sha: string | null }>();
  const notes = new Map<number, Line[]>(); // lines without a verdict (fork or branch problems)
  const failAll = (text: string) => {
    for (const l of pending) notes.set(l.claim.id, [{ kind: "fail", text }]);
  };

  // 1. The fork: stored on a claim, or looked up by the soul's login.
  let fork: Fork | null = null;
  const storedFork = loaded.find((l) => l.claim.forkOwner && l.claim.forkName);
  if (storedFork) fork = { owner: storedFork.claim.forkOwner!, name: storedFork.claim.forkName! };
  let forkChanged = false;
  if (!fork) {
    const found = await lookupFork(scan, { owner: user.login, name: grave.name }, upstream);
    if (!found.ok) {
      take(found); // throws unless only the budget ran out
    } else if (found.fork) {
      fork = found.fork;
      forkChanged = true;
    } else {
      failAll(eventLine("no fork of {repo} found for {login}", { repo: `${grave.owner}/${grave.name}`, login: user.login }));
    }
  }

  // 2. Pull requests from the branch (also when the branch is gone: a merged branch is often deleted).
  let pulls: PullRequestInfo[] | null = null;
  if (fork) {
    pulls = take(await scan.getPullRequests(upstream, { head: `${fork.owner}:${branch}` }))?.value ?? null;
  }
  const firstClaimAt = new Date(Math.min(...loaded.map((l) => l.claim.claimedAt.getTime())));
  const forkFullName = fork ? `${fork.owner}/${fork.name}` : "";
  const selected =
    (pulls ?? [])
      .filter(
        (p) =>
          p.baseRef === grave.defaultBranch &&
          p.headRepoFullName !== null &&
          sameName(p.headRepoFullName, forkFullName) &&
          p.createdAt.getTime() > firstClaimAt.getTime(),
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null;

  // 3. The branch against the upstream: head, commits ahead, commit messages.
  let ahead = false;
  let headSha: string | null = null;
  let commitMessages: string[] = [];
  let forkCleared = false;
  if (fork && pending.length > 0) {
    const compared = await scan.compareCommits(upstream, grave.defaultBranch, `${fork.owner}:${branch}`);
    if (!compared.ok && compared.reason === "not_found") {
      // 404 is either the branch or the whole fork. A stored fork is checked before blaming the branch.
      let forkGone = false;
      if (storedFork && !forkChanged) {
        const check = await lookupFork(scan, fork, upstream);
        if (!check.ok) take(check);
        else forkGone = check.fork === null;
      }
      if (forkGone) {
        forkCleared = true;
        fork = null;
        failAll(eventLine("fork {fork} cannot be found", { fork: forkFullName }));
      } else {
        failAll(eventLine("branch {branch} not found on {fork}", { branch, fork: forkFullName }));
      }
    } else {
      const value = take(compared)?.value;
      if (value) {
        if (value.aheadBy === 0) {
          failAll(eventLine("{branch} has no commits of its own yet", { branch }));
        } else {
          ahead = true;
          headSha = value.headSha;
          commitMessages = value.commitMessages;
        }
      }
    }
  }

  // 4. The verifiers, from what was read once and shared.
  if (fork && ahead && pending.length > 0) {
    const forkRef = { owner: fork.owner, name: fork.name };
    const ref = headSha ?? branch;
    const needsManifest = pending.some((l) => l.params?.type === "dependency_bump" || l.params?.type === "vulnerability_fix");
    const ecosystemFile = signals?.ecosystem === "pypi" ? "requirements.txt" : "package.json";
    const manifestFile = signals?.manifestPath ?? ecosystemFile;

    let manifest: { text: string | null } | null = null;
    if (needsManifest) {
      const read = take(await scan.getFileContent(forkRef, manifestFile, { branch }));
      if (read) manifest = { text: read.value };
    }
    const checks = ciClaims.length > 0 ? (take(await scan.getCheckEntries(forkRef, ref))?.value ?? null) : null;

    // One OSV batch for every vulnerability claim whose package is still declared with a lower bound.
    const osvQueries: Array<OsvQuery & { claimId: number }> = [];
    if (manifest) {
      for (const l of pending) {
        if (l.params?.type !== "vulnerability_fix" || manifest.text === null) continue;
        const declared = findDeclared(manifest.text, manifestFile, l.params.ecosystem, l.params.package);
        const lowest = declared ? lowestAdmittedVersion(declared.versionSpec, l.params.ecosystem) : null;
        if (lowest) osvQueries.push({ claimId: l.claim.id, name: l.params.package, ecosystem: l.params.ecosystem === "npm" ? "npm" : "PyPI", version: lowest });
      }
    }
    const advisories = new Map<number, string[]>();
    if (osvQueries.length > 0) {
      const osv = await registry.queryOsvBatch(osvQueries.map(({ name, ecosystem, version }) => ({ name, ecosystem, version })));
      if (!osv.ok) {
        // A failed OSV lookup is "unavailable", never a failed quest (R11.7).
        if (osv.reason === "budget") incomplete = true;
        else throw new Stop({ outcome: "unavailable" });
      } else {
        osvQueries.forEach((q, i) => advisories.set(q.claimId, osv.value[i] ?? []));
      }
    }

    for (const l of pending) {
      const params = l.params;
      if (!params) continue;
      let verdict: Verdict | null = null;
      switch (params.type) {
        case "ci_green":
          if (checks) {
            verdict = verifyCiGreen({ branch, checkRuns: checks.checkRuns, statuses: checks.statuses, upstreamFailingChecks: params.failingChecks });
          }
          break;
        case "dependency_bump":
          if (manifest) {
            verdict = verifyDependencyBump({
              manifestText: manifest.text,
              file: manifestFile,
              ecosystem: params.ecosystem,
              package: params.package,
              targetVersion: params.targetVersion,
              allowRemoval: params.allowRemoval,
            });
          }
          break;
        case "vulnerability_fix":
          if (manifest && (advisories.has(l.claim.id) || !osvQueries.some((q) => q.claimId === l.claim.id))) {
            verdict = verifyVulnerabilityFix({
              manifestText: manifest.text,
              file: manifestFile,
              ecosystem: params.ecosystem,
              package: params.package,
              advisoryIds: advisories.get(l.claim.id) ?? null,
            });
          }
          break;
        case "issue_triage":
          verdict = verifyIssueTriage({
            issueNumbers: params.issueNumbers,
            prBody: selected?.body ?? null,
            commitMessages,
            upstream,
          });
          break;
      }
      // A verifier that is still waiting on data it could not get leaves the claim alone.
      if (verdict) verdicts.set(l.claim.id, { verdict, sha: headSha });
    }
  }

  // 5. Statuses after the verdicts, then the ship state and the rising.
  const statusAfter = new Map<number, "in_progress" | "verified">();
  for (const l of loaded) {
    const passed = verdicts.get(l.claim.id)?.verdict.outcome === "passed";
    statusAfter.set(l.claim.id, l.claim.status === "verified" || passed ? "verified" : "in_progress");
  }
  const allVerified = loaded.length > 0 && loaded.every((l) => statusAfter.get(l.claim.id) === "verified");

  const infoLines: Line[] = []; // appended once, to the soul's first claim
  const say = (text: string) => {
    if (!alreadySaid(text) && !infoLines.some((l) => l.text === text)) infoLines.push({ kind: "info", text });
  };
  if (selected?.state === "closed") say(eventLine("pull request #{number} was closed without merging", { number: selected.number }));
  if (selected?.state === "merged" && !allVerified) {
    const open = loaded
      .filter((l) => statusAfter.get(l.claim.id) !== "verified")
      .map((l) => (l.params ? questText(l.params, signals?.manifestPath ?? null).title : "a quest"));
    say(eventLine("pull request #{number} merged, but these quests are not verified yet: {list}", { number: selected.number, list: open.join(", ") }));
  }

  let forkFacts: Awaited<ReturnType<typeof readForkRisingFacts>> | null = null;
  const needsForkFacts = allVerified && existingRising === null && fork !== null && selected?.state !== "merged" && !incomplete;
  if (needsForkFacts && fork) {
    forkFacts = await readForkRisingFacts(scan, fork, branch, firstClaimAt);
    if (!forkFacts.ok) {
      take(forkFacts); // a budget shortage only skips the rising for this run
      forkFacts = null;
    } else if (forkFacts.forkDefaultBranchCi === "pending") {
      say(eventLine("checks on {fork} are still running; waiting before the grave rises", { fork: `${fork.owner}/${fork.name}` }));
    }
  }

  const decision = decideRising({
    allClaimsVerified: allVerified,
    hasAtLeastOneClaim: loaded.length > 0,
    existingRising: risingBefore,
    pullRequest: selected ? { number: selected.number, url: selected.url, mergedAt: selected.mergedAt } : null,
    forkDefaultBranchCi: forkFacts && forkFacts.ok && forkFacts.forkDefaultBranchCi !== "pending" ? forkFacts.forkDefaultBranchCi : null,
    forkHasQualifyingReleaseOrTag: forkFacts?.ok === true && forkFacts.forkHasQualifyingReleaseOrTag,
    resurrectBranchContainedInForkDefault: forkFacts?.ok === true && forkFacts.resurrectBranchContainedInForkDefault,
  });

  const risingAfter: { kind: "merged" | "fork" } | null = decision.record
    ? { kind: decision.kind }
    : risingBefore;
  const shipState = computeShipState({
    claimStatuses: loaded.map((l) => statusAfter.get(l.claim.id)!),
    pullRequest: selected ? { state: selected.state } : null,
    rising: risingAfter,
  });

  // 6. One batch with everything this run decided.
  const statements: unknown[] = [];
  const firstId = loaded[0]!.claim.id;
  const command = testCommandFor(grave.language);
  for (const l of loaded) {
    const id = l.claim.id;
    const verdict = verdicts.get(id);
    const set: Partial<typeof claims.$inferInsert> = {};
    if (fork && (forkChanged || !l.claim.forkOwner)) Object.assign(set, { forkOwner: fork.owner, forkName: fork.name });
    if (forkCleared) Object.assign(set, { forkOwner: null, forkName: null });
    // Remember the pull request the run saw (or that there is none), so reads don't need GitHub.
    if (pulls !== null) {
      const pr = selected ? { prNumber: selected.number, prUrl: selected.url, prState: selected.state } : { prNumber: null, prUrl: null, prState: null };
      if (l.claim.prNumber !== pr.prNumber || l.claim.prState !== pr.prState) Object.assign(set, pr);
    }
    const covered = verdict !== undefined || l.claim.status === "verified" || notes.has(id) || pending.length === 0;
    if (covered) Object.assign(set, { lastCheckAt: now, due: false });
    if (verdict?.verdict.outcome === "passed") {
      Object.assign(set, { status: "verified", verifiedAt: now, verifiedSha: verdict.sha });
    }
    if (Object.keys(set).length > 0) statements.push(db.update(claims).set(set).where(eq(claims.id, id)));

    // A claim that was already verified keeps its log; a new line is only added for claims still open.
    let lines: Line[] = [];
    if (verdict) lines = [{ kind: "command", text: command }, ...linesOf(verdict.verdict)];
    else if (notes.has(id)) lines = notes.get(id)!;
    if (id === firstId) lines = [...lines, ...infoLines];
    if (decision.record) {
      lines = [
        ...lines,
        {
          kind: "pass",
          text: decision.kind === "merged"
            ? eventLine("pull request #{number} merged: the grave rises", { number: decision.pr.number })
            : "fork revived: the grave rises",
        },
      ];
    }
    const prior = history.get(id) ?? [];
    if (lines.length > 0 && (force || decision.record || !sameTail(prior, lines))) {
      statements.push(
        db.insert(claimEvents).values(lines.map((line) => ({ claimId: id, at: now, kind: line.kind, text: clipEventText(line.text) }))),
      );
      statements.push(
        db.delete(claimEvents).where(
          and(
            eq(claimEvents.claimId, id),
            sql`${claimEvents.id} NOT IN (SELECT id FROM claim_events WHERE claim_id = ${id} ORDER BY id DESC LIMIT ${QUEST_LIMITS.eventsPerClaim})`,
          ),
        ),
      );
    }
  }

  if (decision.record) {
    if (existingRising) {
      // A merged pull request upgrades a fork rising and keeps its time.
      if (decision.kind === "merged") {
        statements.push(
          db.update(risings).set({ kind: "merged", prNumber: decision.pr.number, prUrl: decision.pr.url }).where(eq(risings.id, existingRising.id)),
        );
      }
    } else {
      statements.push(
        db
          .insert(risings)
          .values({
            graveId: grave.id,
            userId: user.id,
            kind: decision.kind,
            prNumber: decision.kind === "merged" ? decision.pr.number : null,
            prUrl: decision.kind === "merged" ? decision.pr.url : null,
            tierAtRising: tierFor(grave.score ?? 0),
            risenAt: now,
          })
          .onConflictDoNothing(),
      );
    }
    // The rescan leaves a risen grave alone. Its signals, score and status stay as they were.
    statements.push(db.update(graves).set({ nextScanAt: null }).where(eq(graves.id, grave.id)));
  }

  if (statements.length > 0) {
    if (!tryCharge(budget, 1, false)) return { outcome: "unavailable" };
    await db.batch(statements as unknown as Parameters<typeof db.batch>[0]);
  }

  // Phase 4: a new verification or rising goes into the XP ledger (and earns perks and notices) straight away.
  // Without the budget for it, the next profile read settles the ledger instead, so nothing is lost.
  const progressed = decision.record || [...verdicts.values()].some((v) => v.verdict.outcome === "passed");
  if (progressed && tryCharge(budget, 2, false)) {
    try {
      await settleProgress(db, user.id, user.timezone, now);
    } catch (error) {
      console.error("settle progress failed", error instanceof Error ? error.name : "unknown");
    }
  }

  return {
    outcome: incomplete ? "incomplete" : "ok",
    shipState,
    pullRequest: selected ? { number: selected.number, url: selected.url, state: selected.state } : null,
    rising: risingAfter,
    fork,
  };
}
