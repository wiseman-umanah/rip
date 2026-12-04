import { env } from "cloudflare:workers";
import { claims, quests, risings } from "../db/schema";
import { createRegistryClient } from "../github/registry-client";
import { createScanClient } from "../github/scan-client";
import { createBudget } from "../jobs/budget";
import type { VerifyDeps } from "../jobs/verify";
import { insertUser } from "./helpers";
import { storedSignals } from "./graves-fixtures";
import { createMockFetch, json, type MockRoute } from "./mock-fetch";
import { DAY, NOW, db, insertGrave, repoJson } from "./scan-fixtures";

export const API = "https://api.github.com";
export const CLAIMED_AT = new Date(NOW.getTime() - 2 * DAY);

/** What the mocked GitHub says about the soul's fork, branch, pull requests and checks. */
export type World = {
  forkRepo: "fork" | "notfork" | "missing" | "wrongparent";
  /** The compare answer for resurrect/kanban against main. */
  compare: "ahead" | "behind" | "missing";
  head: string;
  commits: string[];
  pulls: unknown[];
  manifest: string | null;
  checks: { runs: unknown[]; statuses: unknown[] };
  osv: string[][] | "fail";
  releases: unknown[];
  tags: unknown[];
  tagCommitDate: string;
  forkDefaultChecks: { runs: unknown[]; statuses: unknown[] };
  /** Commits the fork default branch lacks from the resurrect branch (0: contained). */
  forkDefaultAheadBy: number;
};

export const green = (name = "build") => ({ runs: [{ name, status: "completed", conclusion: "success" }], statuses: [] });

export const defaultWorld = (): World => ({
  forkRepo: "fork",
  compare: "ahead",
  head: "abc123",
  commits: ["fix the build"],
  pulls: [],
  manifest: '{"dependencies":{"left-pad":"^3.1.0","lodash":"^4.17.21"}}',
  checks: green(),
  osv: [[]],
  releases: [],
  tags: [],
  tagCommitDate: new Date(NOW.getTime() - DAY).toISOString(),
  forkDefaultChecks: green(),
  forkDefaultAheadBy: 0,
});

export const pull = (over: Record<string, unknown> = {}) => ({
  number: 3,
  html_url: "https://github.com/hollow-oak/kanban/pull/3",
  state: "open",
  merged_at: null,
  created_at: new Date(NOW.getTime() - DAY).toISOString(),
  body: "",
  head: { repo: { full_name: "ada-demo/kanban" } },
  base: { ref: "main" },
  ...over,
});

const checkBody = (c: { runs: unknown[]; statuses: unknown[] }) => ({
  runs: json({ total_count: c.runs.length, check_runs: c.runs }),
  status: json({ state: "success", statuses: c.statuses }),
});

/** Every URL a run can touch, answered from `world`. Anything else is an unmocked request. */
export function worldRoutes(world: World, login = "ada-demo"): MockRoute[] {
  const at = (path: string) => `${API}${path}`;
  const forkJson = repoJson({
    id: 99,
    name: "kanban",
    owner: { login },
    fork: true,
    parent: { full_name: "hollow-oak/kanban" },
  });
  const is = (fn: (url: string) => boolean) => (url: string) => fn(url);
  const forkChecks = (sha: string) => checkBody(sha === "main" ? world.forkDefaultChecks : world.checks);
  return [
    {
      match: is((u) => u === at(`/repos/${login}/kanban`)),
      respond: () =>
        world.forkRepo === "missing"
          ? json({ message: "Not Found" }, 404)
          : world.forkRepo === "notfork"
            ? json(repoJson({ id: 98, owner: { login }, fork: false }))
            : world.forkRepo === "wrongparent"
              ? json({ ...forkJson, parent: { full_name: "someone/else" } })
              : json(forkJson),
    },
    { match: is((u) => u.startsWith(at("/repos/hollow-oak/kanban/pulls?"))), respond: () => json(world.pulls) },
    {
      match: is((u) => u.startsWith(at("/repos/hollow-oak/kanban/compare/"))),
      respond: () =>
        world.compare === "missing"
          ? json({ message: "Not Found" }, 404)
          : world.compare === "behind"
            ? json({ status: "behind", ahead_by: 0, commits: [] })
            : json({
                status: "ahead",
                ahead_by: world.commits.length,
                commits: world.commits.map((message, i) => ({ sha: i === world.commits.length - 1 ? world.head : `c${i}`, commit: { message } })),
              }),
    },
    {
      match: is((u) => u.startsWith(at(`/repos/${login}/kanban/contents/`))),
      respond: () => (world.manifest === null ? json({}, 404) : new Response(world.manifest)),
    },
    {
      match: is((u) => u.includes(`/repos/${login}/kanban/commits/`) && u.includes("/check-runs")),
      respond: (u) => forkChecks(u.includes("/commits/main/") ? "main" : world.head).runs,
    },
    {
      match: is((u) => u.includes(`/repos/${login}/kanban/commits/`) && u.endsWith("/status")),
      respond: (u) => forkChecks(u.includes("/commits/main/") ? "main" : world.head).status,
    },
    {
      match: is((u) => u.startsWith(at(`/repos/${login}/kanban/compare/`))),
      respond: () =>
        json({
          status: world.forkDefaultAheadBy > 0 ? "ahead" : "behind",
          ahead_by: world.forkDefaultAheadBy,
          commits: Array.from({ length: world.forkDefaultAheadBy }, (_, i) => ({ sha: `x${i}`, commit: { message: "m" } })),
        }),
    },
    { match: is((u) => u.startsWith(at(`/repos/${login}/kanban/releases`))), respond: () => json(world.releases) },
    { match: is((u) => u.startsWith(at(`/repos/${login}/kanban/tags`))), respond: () => json(world.tags) },
    {
      match: is((u) => u.startsWith(at(`/repos/${login}/kanban/commits/`)) && !u.includes("/check-runs") && !u.endsWith("/status")),
      respond: () => json({ commit: { committer: { date: world.tagCommitDate } } }),
    },
    {
      match: "api.osv.dev",
      respond: () => (world.osv === "fail" ? json({}, 500) : json({ results: world.osv.map((ids) => (ids.length ? { vulns: ids.map((id) => ({ id })) } : {})) })),
    },
  ];
}

export function makeVerifyDeps(world: World, limit = 45, extra: MockRoute[] = []) {
  // Two subrequests stay free for the run's own D1 writes, as a route that opens GitHub for a run asks for.
  const budget = createBudget(limit, 2);
  const mock = createMockFetch([...extra, ...worldRoutes(world)]);
  const charge = (cost = 1) => {
    if (budget.used + cost > budget.limit - budget.reserve) return false;
    budget.used += cost;
    return true;
  };
  const scan = createScanClient({ token: "tok", cache: env.CACHE, budget, fetch: mock, now: () => NOW });
  const registry = createRegistryClient({ fetch: mock, charge });
  const deps: VerifyDeps = { db: db(), scan, registry, budget, now: () => NOW };
  return { deps, mock, budget };
}

export const QUEST_PARAMS = {
  ci: { type: "ci_green", failingChecks: ["build"] },
  bump: { type: "dependency_bump", package: "left-pad", ecosystem: "npm", targetVersion: "3.1.0", allowRemoval: false },
  vuln: { type: "vulnerability_fix", package: "lodash", ecosystem: "npm", advisoryId: "GHSA-1", declaredVersion: "3.10.1" },
  triage: { type: "issue_triage", issueNumbers: [11] },
} as const;

/** A listed grave with the four quests; returns the grave and the quest ids by key. */
export async function seedGraveWithQuests(keys: Array<keyof typeof QUEST_PARAMS> = ["ci", "bump"]) {
  const grave = await insertGrave({
    status: "active",
    score: 60,
    signals: storedSignals({ ciState: "failing" }),
    scannedAt: NOW,
    nextScanAt: new Date(NOW.getTime() + 7 * DAY),
  });
  const ids: Record<string, number> = {};
  for (const key of keys) {
    const params = QUEST_PARAMS[key];
    const [row] = await db()
      .insert(quests)
      .values({ graveId: grave.id, type: params.type, identity: `${key}`, params: JSON.stringify(params), xp: 24, createdAt: CLAIMED_AT })
      .returning();
    ids[key] = row!.id;
  }
  return { grave, ids };
}

export async function claimQuests(userId: number, questIds: number[], fork: { owner: string; name: string } | null = null) {
  const rows = [];
  for (const questId of questIds) {
    const [row] = await db()
      .insert(claims)
      .values({
        questId,
        userId,
        status: "in_progress",
        claimedAt: CLAIMED_AT,
        due: false,
        forkOwner: fork?.owner ?? null,
        forkName: fork?.name ?? null,
      })
      .returning();
    rows.push(row!);
  }
  return rows;
}

export async function soul(login = "ada-demo", githubId = 1001) {
  return insertUser({ login, githubId });
}

export const allRisings = () => db().select().from(risings);
