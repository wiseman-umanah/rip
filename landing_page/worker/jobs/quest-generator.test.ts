import { env } from "cloudflare:workers";
import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import { claims, graves, questGenerations, quests } from "../db/schema";
import { eq } from "drizzle-orm";
import { json, type MockRoute } from "../test/mock-fetch";
import { insertUser, resetTables } from "../test/helpers";
import { storedSignals } from "../test/graves-fixtures";
import { NOW, db, insertGrave, makeDeps, resetScanTables, scanRoutes, type RouteOptions } from "../test/scan-fixtures";
import {
  MAX_QUESTS,
  generateQuests,
  mergeQuests,
  needsGeneration,
  selectQuests,
  type DependencyFact,
  type ExistingQuest,
  type GeneratedQuest,
} from "./quest-generator";
import { questIdentity, questText } from "./quest-text";
import type { QuestParams } from "../../shared/quests";

const DAY = 86_400_000;
const TYPES = ["ci_green", "dependency_bump", "vulnerability_fix", "issue_triage"];

const dep = fc.record({
  name: fc.stringMatching(/^[a-z][a-z0-9-]{0,8}$/),
  ecosystem: fc.constantFrom("npm" as const, "pypi" as const),
  declaredMajor: fc.option(fc.integer({ min: 0, max: 20 }), { nil: null }),
  latestMajor: fc.option(fc.integer({ min: 0, max: 20 }), { nil: null }),
  latestVersion: fc.option(fc.constant("9.9.9"), { nil: null }),
  deprecated: fc.boolean(),
});
const vuln = fc.record({
  name: fc.stringMatching(/^[a-z][a-z0-9-]{0,8}$/),
  ecosystem: fc.constantFrom("npm" as const, "pypi" as const),
  declaredVersion: fc.constant("1.0.0"),
  advisoryIds: fc.array(fc.stringMatching(/^GHSA-[a-z0-9]{1,6}$/), { maxLength: 4 }),
});
const issue = fc.record({
  number: fc.integer({ min: 1, max: 500 }),
  createdAt: fc.date({ min: new Date("2015-01-01"), max: new Date("2024-01-01"), noInvalidDate: true }),
});

describe("selectQuests", () => {
  // Feature: 03-quests, Property 1: Quest selection never exceeds the cap or an unlisted type
  it("never exceeds four quests, one per type, and picks by the rules", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("failing" as const, "none" as const, "passing" as const),
        fc.array(dep, { maxLength: 8 }),
        fc.array(vuln, { maxLength: 5 }),
        fc.array(issue, { maxLength: 8 }),
        (ciState, dependencies, vulnerabilities, staleIssues) => {
          const out = selectQuests({ ciState, failingChecks: ["build"], manifestPath: "package.json", dependencies, vulnerabilities, staleIssues });
          expect(out.length).toBeLessThanOrEqual(MAX_QUESTS);
          const types = out.map((q) => q.params.type);
          expect(new Set(types).size).toBe(types.length);
          for (const t of types) expect(TYPES).toContain(t);
          for (const q of out) expect(q.xp).toBe(24);

          const bump = out.find((q) => q.params.type === "dependency_bump")?.params;
          if (bump?.type === "dependency_bump") {
            const gap = (d: DependencyFact) => Math.max(0, (d.latestMajor ?? 0) - (d.declaredMajor ?? 0));
            const qualifying = dependencies.filter(
              (d) => d.deprecated || (d.declaredMajor !== null && d.latestMajor !== null && d.declaredMajor < d.latestMajor),
            );
            const best = Math.max(...qualifying.map(gap));
            const chosen = qualifying.filter((d) => d.name === bump.package);
            expect(chosen.some((d) => gap(d) === best)).toBe(true);
            const tied = qualifying.filter((d) => gap(d) === best).map((d) => d.name).sort();
            expect(bump.package).toBe(tied[0]);
          }
          const triage = out.find((q) => q.params.type === "issue_triage")?.params;
          if (triage?.type === "issue_triage") {
            expect(triage.issueNumbers.length).toBeLessThanOrEqual(3);
            const sorted = [...staleIssues].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.number - b.number);
            expect(triage.issueNumbers).toEqual(sorted.slice(0, 3).map((i) => i.number).sort((a, b) => a - b));
          }
          expect(out.some((q) => q.params.type === "ci_green")).toBe(ciState !== "passing");
        },
      ),
      { numRuns: 200 },
    );
  });

  it("picks the largest major gap, ties by name, and offers removal for a deprecated package", () => {
    const d = (name: string, declaredMajor: number, latestMajor: number, deprecated = false): DependencyFact => ({
      name, ecosystem: "npm", declaredMajor, latestMajor, latestVersion: `${latestMajor}.0.0`, deprecated,
    });
    const pick = (dependencies: DependencyFact[]) =>
      selectQuests({ ciState: "passing", failingChecks: [], manifestPath: "package.json", dependencies, vulnerabilities: [], staleIssues: [] })[0]!;
    expect(pick([d("b", 1, 3), d("a", 1, 3), d("c", 1, 2)]).params).toMatchObject({ package: "a", targetVersion: "3.0.0", allowRemoval: false });
    const removal = pick([d("old", 1, 1, true)]);
    expect(removal.params).toMatchObject({ package: "old", targetVersion: null, allowRemoval: true });
    expect(removal.title).toBe("Replace old");
    expect(removal.summary).toContain("Remove it");
  });

  it("names the lowest package and the lowest advisory id", () => {
    const out = selectQuests({
      ciState: "passing", failingChecks: [], manifestPath: "package.json", dependencies: [], staleIssues: [],
      vulnerabilities: [
        { name: "zed", ecosystem: "npm", declaredVersion: "1.0.0", advisoryIds: ["GHSA-1"] },
        { name: "abe", ecosystem: "npm", declaredVersion: "2.0.0", advisoryIds: ["GHSA-9", "GHSA-3"] },
        { name: "aaa", ecosystem: "npm", declaredVersion: "2.0.0", advisoryIds: [] },
      ],
    });
    expect(out[0]!.params).toMatchObject({ type: "vulnerability_fix", package: "abe", advisoryId: "GHSA-3", declaredVersion: "2.0.0" });
    expect(out[0]!.title).toBe("Patch abe (GHSA-3)");
  });

  it("stores the failing check names with the ci_green quest, and none when there was no CI", () => {
    const base = { manifestPath: null, dependencies: [], vulnerabilities: [], staleIssues: [] };
    expect(selectQuests({ ...base, ciState: "failing", failingChecks: ["build", "build", "lint"] })[0]!.params).toEqual({ type: "ci_green", failingChecks: ["build", "lint"] });
    expect(selectQuests({ ...base, ciState: "none", failingChecks: ["ignored"] })[0]!.params).toEqual({ type: "ci_green", failingChecks: [] });
  });

  it("gives the issue quest the three oldest issues, numbers ascending", () => {
    const at = (n: number) => new Date(NOW.getTime() - n * DAY);
    const out = selectQuests({
      ciState: "passing", failingChecks: [], manifestPath: null, dependencies: [], vulnerabilities: [],
      staleIssues: [{ number: 9, createdAt: at(50) }, { number: 2, createdAt: at(90) }, { number: 5, createdAt: at(70) }, { number: 1, createdAt: at(40) }],
    });
    expect(out[0]!.params).toEqual({ type: "issue_triage", issueNumbers: [2, 5, 9] });
    expect(out[0]!.summary).toBe("Reference #2, #5, #9 in your commits or pull request.");
  });
});

describe("mergeQuests", () => {
  const params = (type: string, n = 1): QuestParams =>
    type === "ci_green"
      ? { type: "ci_green", failingChecks: [] }
      : type === "dependency_bump"
        ? { type: "dependency_bump", package: `p${n}`, ecosystem: "npm", targetVersion: "2.0.0", allowRemoval: false }
        : type === "vulnerability_fix"
          ? { type: "vulnerability_fix", package: `p${n}`, ecosystem: "npm", advisoryId: "GHSA-1", declaredVersion: "1.0.0" }
          : { type: "issue_triage", issueNumbers: [n] };
  const fresh = (type: string, n = 1): GeneratedQuest => {
    const p = params(type, n);
    return { identity: questIdentity(p), params: p, ...questText(p, "package.json"), xp: 24 };
  };
  const existing = (type: string, n: number, claimed: boolean): ExistingQuest => {
    const p = params(type, n);
    return { identity: questIdentity(p), params: p, claimed };
  };

  // Feature: 03-quests, Property 2: Regeneration keeps every claimed quest and fills by priority order
  it("keeps every claimed quest, drops unclaimed ones not produced again, and fills in priority order up to four", () => {
    const typeArb = fc.constantFrom("ci_green", "dependency_bump", "vulnerability_fix", "issue_triage");
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.tuple(typeArb, fc.integer({ min: 1, max: 6 }), fc.boolean()), { maxLength: 4, selector: ([t, n]) => questIdentity(params(t, n)) }),
        fc.array(fc.tuple(typeArb, fc.integer({ min: 1, max: 6 })), { maxLength: 8 }),
        (stored, produced) => {
          const old = stored.map(([t, n, c]) => existing(t, n, c));
          const freshList = produced.map(([t, n]) => fresh(t, n));
          const { kept, added } = mergeQuests(old, freshList);
          for (const q of old.filter((o) => o.claimed)) expect(kept).toContain(q.identity);
          const again = new Set(freshList.map((f) => f.identity));
          for (const q of old.filter((o) => !o.claimed)) expect(kept.includes(q.identity)).toBe(again.has(q.identity));
          expect(kept.length + added.length).toBeLessThanOrEqual(MAX_QUESTS);
          const order = ["ci_green", "vulnerability_fix", "dependency_bump", "issue_triage"];
          const ranks = added.map((q) => order.indexOf(q.params.type));
          expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
          for (const q of added) expect(kept).not.toContain(q.identity);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("with four claimed quests adds nothing; with two it adds in order ci_green first", () => {
    const four = [existing("ci_green", 1, true), existing("dependency_bump", 1, true), existing("vulnerability_fix", 1, true), existing("issue_triage", 1, true)];
    expect(mergeQuests(four, [fresh("dependency_bump", 2)]).added).toEqual([]);
    const two = [existing("dependency_bump", 1, true), existing("issue_triage", 3, true)];
    const merged = mergeQuests(two, [fresh("issue_triage", 5), fresh("vulnerability_fix", 1), fresh("ci_green")]);
    expect(merged.added.map((q) => q.params.type)).toEqual(["ci_green", "vulnerability_fix"]);
  });
});

// ---- Orchestration ----

const checkRoutes = (): MockRoute[] => [
  { match: "/check-runs", respond: json({ total_count: 1, check_runs: [{ name: "build", status: "completed", conclusion: "failure" }] }) },
  { match: "/status", respond: json({ state: "failure", statuses: [] }) },
  {
    match: "/issues?",
    respond: json([
      { number: 11, created_at: new Date(NOW.getTime() - 90 * DAY).toISOString(), comments: 0 },
      { number: 12, created_at: new Date(NOW.getTime() - 60 * DAY).toISOString(), comments: 3 },
      { number: 13, created_at: new Date(NOW.getTime() - 5 * DAY).toISOString(), comments: 0 },
      { number: 14, created_at: new Date(NOW.getTime() - 80 * DAY).toISOString(), comments: 0, pull_request: {} },
    ]),
  },
];

const full: RouteOptions = {
  packageJson: '{"dependencies":{"left-pad":"1.0.0","fine":"^2.0.0"}}',
  latest: { "left-pad": { version: "3.1.0" }, fine: { version: "2.5.0" } },
};

function setup(over: RouteOptions = full, extra: MockRoute[] = checkRoutes(), limit = 45) {
  const made = makeDeps([...extra, ...scanRoutes(over)], limit);
  return { ...made, gen: { ...made.deps, cache: env.CACHE } };
}

async function seedGrave(signals: Record<string, unknown> = {}, over: Partial<typeof graves.$inferInsert> = {}) {
  return insertGrave({
    status: "active",
    score: 60,
    signals: storedSignals(signals),
    scannedAt: NOW,
    nextScanAt: new Date(NOW.getTime() + 7 * DAY),
    ...over,
  });
}

const stored = () => db().select().from(quests);

beforeEach(async () => {
  await resetScanTables();
  await env.CACHE.delete("quests:failed:hollow-oak--kanban");
});

describe("generateQuests", () => {
  it("creates one quest per applicable type, with the failing check names, and stays within the budget", async () => {
    const grave = await seedGrave();
    const { gen, budget } = setup();
    expect(await generateQuests(gen, grave)).toEqual({ outcome: "generated" });
    const rows = await stored();
    expect(rows.map((r) => r.type).sort()).toEqual(["ci_green", "dependency_bump", "issue_triage", "vulnerability_fix"]);
    const ci = JSON.parse(rows.find((r) => r.type === "ci_green")!.params);
    expect(ci).toEqual({ type: "ci_green", failingChecks: ["build"] });
    expect(JSON.parse(rows.find((r) => r.type === "dependency_bump")!.params)).toMatchObject({ package: "left-pad", targetVersion: "3.1.0", allowRemoval: false });
    // Issue 12 has a comment, 13 is too young, 14 is a pull request.
    expect(JSON.parse(rows.find((r) => r.type === "issue_triage")!.params)).toEqual({ type: "issue_triage", issueNumbers: [11] });
    expect(rows.every((r) => r.xp === 24)).toBe(true);
    expect(budget.used).toBeLessThanOrEqual(45);
    expect(await needsGeneration(db(), grave)).toBe(false);
  });

  it("stores only the ci_green quest when the grave has no dependency problem or stale issue", async () => {
    const grave = await seedGrave({ outdatedOrDeprecatedCount: 0, vulnerableCount: 0 });
    const { gen, mock } = setup(full, [
      ...checkRoutes().slice(0, 2),
      { match: "/issues?", respond: json([]) },
    ]);
    await generateQuests(gen, grave);
    expect((await stored()).map((r) => r.type)).toEqual(["ci_green"]);
    expect(mock.calls.some((c) => c.url.includes("/contents/"))).toBe(false);
  });

  it("stores no quest but remembers the generation when nothing applies", async () => {
    const grave = await seedGrave({ ciState: "passing", outdatedOrDeprecatedCount: 0, vulnerableCount: 0 });
    const { gen } = setup(full, [{ match: "/issues?", respond: json([]) }]);
    expect(await generateQuests(gen, grave)).toEqual({ outcome: "generated" });
    expect(await stored()).toEqual([]);
    expect(await db().select().from(questGenerations)).toHaveLength(1);
  });

  it("asks for no GitHub data when generation is current, and flags it when the grave was scanned later", async () => {
    const grave = await seedGrave();
    await generateQuests(setup().gen, grave);
    expect(await needsGeneration(db(), grave)).toBe(false);
    expect(await needsGeneration(db(), { ...grave, scannedAt: new Date(NOW.getTime() + 1000) })).toBe(true);
  });

  it("keeps a claimed quest exactly as stored when regenerating, and drops an unclaimed one not produced again", async () => {
    const grave = await seedGrave();
    await generateQuests(setup().gen, grave);
    const user = await insertUser();
    const before = await stored();
    const bump = before.find((q) => q.type === "dependency_bump")!;
    await db().insert(claims).values({ questId: bump.id, userId: user.id, status: "in_progress", claimedAt: NOW, due: false });

    // Now the grave has a different outdated package and no stale issue.
    const later = await db().update(graves).set({ scannedAt: new Date(NOW.getTime() + DAY) }).where(eq(graves.id, grave.id)).returning();
    const { gen } = setup(
      { packageJson: '{"dependencies":{"other":"1.0.0"}}', latest: { other: { version: "4.0.0" } } },
      [...checkRoutes().slice(0, 2), { match: "/issues?", respond: json([]) }],
    );
    await generateQuests(gen, later[0]!);
    const after = await stored();
    const keptBump = after.find((q) => q.id === bump.id)!;
    expect(keptBump.params).toBe(bump.params);
    expect(after.some((q) => q.type === "issue_triage")).toBe(false);
    // The claimed bump stays and the new package is added beside it (a claimed quest is never dropped).
    expect(after.filter((q) => q.type === "dependency_bump")).toHaveLength(2);
    expect(after.length).toBeLessThanOrEqual(4);
    await resetTables();
  });

  it("answers a concurrent generation for the same grave from stored state", async () => {
    const grave = await seedGrave();
    const [a, b] = await Promise.all([generateQuests(setup().gen, grave), generateQuests(setup().gen, grave)]);
    expect([a.outcome, b.outcome].sort()).toEqual(["generated", "in_flight"]);
    expect(await stored()).toHaveLength(4);
  });

  it("leaves no partial list and no generation record when a registry fails, and caches the failure for 60 seconds", async () => {
    const grave = await seedGrave();
    const failing = setup(full, [
      ...checkRoutes(),
      { match: "registry.npmjs.org/", respond: json({}, 500) },
    ]);
    expect(await generateQuests(failing.gen, grave)).toEqual({ outcome: "unavailable" });
    expect(await stored()).toEqual([]);
    expect(await db().select().from(questGenerations)).toEqual([]);
    expect(await env.CACHE.get("quests:failed:hollow-oak--kanban")).not.toBeNull();

    const again = setup();
    expect(await generateQuests(again.gen, grave)).toEqual({ outcome: "unavailable", cached: true });
    expect(again.mock.calls).toHaveLength(0);
  });

  it("stores nothing when the budget runs out", async () => {
    const grave = await seedGrave();
    const { gen } = setup(full, checkRoutes(), 8);
    expect((await generateQuests(gen, grave)).outcome).toBe("unavailable");
    expect(await stored()).toEqual([]);
  });

  it("sends only GET requests to GitHub and reads no registry for a passing, dependency-free grave", async () => {
    const grave = await seedGrave({ ciState: "passing", outdatedOrDeprecatedCount: 0, vulnerableCount: 0 });
    const { gen, mock } = setup(full, [{ match: "/issues?", respond: json([]) }]);
    await generateQuests(gen, grave);
    for (const call of mock.calls) expect(call.init?.method ?? "GET").toBe("GET");
    expect(mock.calls.some((c) => c.url.includes("registry.npmjs.org"))).toBe(false);
  });
});
