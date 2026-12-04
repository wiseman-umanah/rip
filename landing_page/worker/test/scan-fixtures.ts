import { env } from "cloudflare:workers";
import { getDb } from "../db/client";
import { graves } from "../db/schema";
import { createRegistryClient } from "../github/registry-client";
import { createScanClient } from "../github/scan-client";
import { createBudget } from "../jobs/budget";
import type { StepDeps } from "../jobs/rescan";
import { createMockFetch, json, type MockRoute } from "./mock-fetch";

export const NOW = new Date("2026-12-04T12:00:00Z");
export const DAY = 86_400_000;
export const db = () => getDb(env.DB);

export async function resetScanTables(): Promise<void> {
  await env.DB.exec("DELETE FROM graves");
  await env.DB.exec("DELETE FROM scan_slices");
  await env.DB.exec("DELETE FROM discovery_cycle");
  await env.DB.exec("DELETE FROM sessions");
  await env.DB.exec("DELETE FROM users");
  for (const key of ["gh:ratelimit", "gh:install-token", "gh:etag:https://api.github.com/repositories/7"]) {
    await env.CACHE.delete(key);
  }
}

export async function insertGrave(over: Partial<typeof graves.$inferInsert> = {}) {
  const rows = await db()
    .insert(graves)
    .values({
      id: "hollow-oak--kanban",
      githubRepoId: 7,
      owner: "hollow-oak",
      name: "kanban",
      language: "TypeScript",
      description: "a board",
      license: "MIT",
      defaultBranch: "main",
      stars: 120,
      createdYear: 2019,
      pushedAt: new Date("2022-01-01T00:00:00Z"),
      openIssuesCount: 4,
      status: "pending",
      lastActivityAt: new Date("2022-01-01T00:00:00Z"),
      discoveredAt: NOW,
      ...over,
    })
    .returning();
  return rows[0]!;
}

export const repoJson = (over: Record<string, unknown> = {}) => ({
  id: 7,
  name: "kanban",
  owner: { login: "hollow-oak" },
  language: "TypeScript",
  description: "a board",
  license: { spdx_id: "MIT" },
  default_branch: "main",
  stargazers_count: 120,
  created_at: "2019-03-01T00:00:00Z",
  pushed_at: "2022-01-01T00:00:00Z",
  open_issues_count: 4,
  archived: false,
  fork: false,
  ...over,
});

export type RouteOptions = {
  /** Defaults to 7. Routes then use /repositories/<id>. */
  repoId?: number;
  owner?: string;
  name?: string;
  repo?: Record<string, unknown> | Response;
  commits?: unknown[] | Response;
  issues?: unknown[] | Response;
  checkRuns?: unknown;
  status?: unknown;
  /** package.json text, or null for 404. */
  packageJson?: string | null;
  latest?: Record<string, { version: string; deprecated?: string }>;
  osv?: boolean;
};

export const humanCommit = (date: string, sha = "head") => ({
  sha,
  commit: { committer: { date } },
  author: { login: "ada", type: "User" },
});

/** Every URL a full scan of repo 7 touches, answered with a failing, outdated, vulnerable project. */
export function scanRoutes(o: RouteOptions = {}): MockRoute[] {
  const base = `/repos/${o.owner ?? "hollow-oak"}/${o.name ?? "kanban"}`;
  const wrap = (v: unknown) => (v instanceof Response ? v : json(v));
  return [
    { match: `/repositories/${o.repoId ?? 7}`, respond: wrap(o.repo ?? repoJson()) },
    { match: `${base}/commits?per_page=100`, respond: wrap(o.commits ?? [humanCommit("2022-01-01T00:00:00Z")]) },
    { match: `${base}/issues?`, respond: wrap(o.issues ?? [{ created_at: "2022-02-01T00:00:00Z", comments: 0 }]) },
    { match: "/check-runs", respond: json(o.checkRuns ?? { total_count: 1, check_runs: [{ conclusion: "failure" }] }) },
    { match: "/status", respond: json(o.status ?? { state: "failure", total_count: 1 }) },
    {
      match: `${base}/contents/package.json`,
      respond:
        o.packageJson === null
          ? json({}, 404)
          : new Response(o.packageJson ?? '{"dependencies":{"left-pad":"^1.0.0"}}'),
    },
    {
      match: "registry.npmjs.org/",
      respond: (url) => {
        const pkg = decodeURIComponent(url.split("registry.npmjs.org/")[1]!.replace("/latest", ""));
        const hit = (o.latest ?? { "left-pad": { version: "2.0.0" } })[pkg];
        return hit ? json(hit) : json({}, 404);
      },
    },
    {
      match: "api.osv.dev",
      respond: (_u, init) =>
        json({ results: JSON.parse(String(init?.body)).queries.map(() => (o.osv === false ? {} : { vulns: [{ id: "GHSA-x" }] })) }),
    },
  ];
}

export function makeDeps(routes: MockRoute[], limit = 45) {
  const budget = createBudget(limit, 6);
  const mock = createMockFetch(routes);
  const charge = (cost = 1) => {
    if (budget.used + cost > budget.limit - budget.reserve) return false;
    budget.used += cost;
    return true;
  };
  const scan = createScanClient({ token: "tok", cache: env.CACHE, budget, fetch: mock, now: () => NOW });
  const registry = createRegistryClient({ fetch: mock, charge });
  const deps: StepDeps = { db: db(), scan, registry, budget, now: () => NOW };
  return { deps, mock, budget, scan };
}

export const rowById = async (id = "hollow-oak--kanban") => {
  const rows = await db().select().from(graves);
  return rows.find((r) => r.id === id);
};
