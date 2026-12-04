import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createBudget } from "../jobs/budget";
import { createMockFetch, headerOf, json } from "../test/mock-fetch";
import { countUnanswered, createScanClient, decideCiState } from "./scan-client";

const NOW = new Date("2026-12-04T12:00:00Z");
const repoBody = (over: Record<string, unknown> = {}) => ({
  id: 7,
  name: "kanban",
  owner: { login: "hollow-oak", type: "User", extra: "ignored" },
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

function setup(routes: Parameters<typeof createMockFetch>[0], limit = 45) {
  const budget = createBudget(limit, 6);
  const mock = createMockFetch(routes);
  const client = createScanClient({ token: "tok", cache: env.CACHE, budget, fetch: mock, now: () => NOW });
  return { budget, mock, client };
}

beforeEach(async () => {
  for (const key of ["gh:ratelimit", "gh:etag:https://api.github.com/repositories/7"]) await env.CACHE.delete(key);
});

describe("requests and validation", () => {
  it("sends the three fixed headers and maps the repository", async () => {
    const { client, mock } = setup([{ match: "/repositories/7", respond: json(repoBody()) }]);
    const result = await client.getRepoById(7);
    expect(result.ok && result.value).toMatchObject({ githubRepoId: 7, owner: "hollow-oak", license: "MIT", createdYear: 2019, language: "TypeScript" });
    const init = mock.calls[0]!.init;
    expect(headerOf(init, "accept")).toBe("application/vnd.github+json");
    expect(headerOf(init, "user-agent")).toBe("revenant");
    expect(headerOf(init, "x-github-api-version")).toBe("2022-11-28");
    expect(headerOf(init, "authorization")).toBe("Bearer tok");
  });

  it("returns invalid_shape and no value for a bad body", async () => {
    const { client } = setup([{ match: "/repositories/7", respond: json({ id: "nope" }) }]);
    expect(await client.getRepoById(7)).toEqual({ ok: false, reason: "invalid_shape" });
  });

  it("stores Unknown when GitHub reports no language", async () => {
    const { client } = setup([{ match: "/repositories/7", respond: json(repoBody({ language: null })) }]);
    const result = await client.getRepoById(7);
    expect(result.ok && result.value.language).toBe("Unknown");
  });

  it("maps 404 and 451 to not_found", async () => {
    for (const status of [404, 451]) {
      const { client } = setup([{ match: "/repositories/7", respond: json({ message: "x" }, status) }]);
      expect(await client.getRepoById(7)).toEqual({ ok: false, reason: "not_found" });
    }
  });

  it("failures carry no body, token or header value", async () => {
    const { client } = setup([{ match: "/repositories/7", respond: json({ message: "token tok leaked" }, 500, { "x-secret": "s" }) }]);
    const result = await client.getRepoById(7);
    expect(result).toEqual({ ok: false, reason: "http" });
    const net = setup([{ match: "/repositories/7", respond: new Error("boom tok") }]);
    expect(await net.client.getRepoById(7)).toEqual({ ok: false, reason: "network" });
  });
});

describe("ETag cache", () => {
  it("stores the ETag, sends If-None-Match and reuses the cached body on 304", async () => {
    let call = 0;
    const { client, mock } = setup([
      {
        match: "/repositories/7",
        respond: (_url, init) => {
          call += 1;
          if (call === 1) return json(repoBody(), 200, { etag: '"abc"' });
          expect(headerOf(init, "if-none-match")).toBe('"abc"');
          return new Response(null, { status: 304 });
        },
      },
    ]);
    const first = await client.getRepoById(7);
    const second = await client.getRepoById(7);
    expect(first.ok && second.ok).toBe(true);
    expect(second.ok && second.value.stars).toBe(120);
    expect(mock.calls).toHaveLength(2);
  });

  it("counts a 304 as a subrequest in the run budget", async () => {
    const { client, budget } = setup([
      { match: "/repositories/7", respond: () => new Response(null, { status: 304 }) },
    ]);
    await env.CACHE.put(
      "gh:etag:https://api.github.com/repositories/7",
      JSON.stringify({ etag: '"abc"', body: repoBody() }),
    );
    await client.getRepoById(7);
    // KV read + fetch.
    expect(budget.used).toBe(2);
  });
});

describe("rate limits", () => {
  const limited = { "x-ratelimit-limit": "5000", "x-ratelimit-remaining": "100", "x-ratelimit-reset": String(NOW.getTime() / 1000 + 600) };

  it("records the headers and stops early under the 10 percent reserve", async () => {
    const { client, mock } = setup([{ match: "/repos/", respond: json([], 200, limited) }]);
    await client.getOldestOpenItems({ owner: "a", name: "b" });
    expect(client.limitedUntil("core")?.getTime()).toBe(NOW.getTime() + 600_000);
    const next = await client.getOldestOpenItems({ owner: "a", name: "b" });
    expect(next).toMatchObject({ ok: false, reason: "rate_limited" });
    expect(mock.calls).toHaveLength(1);
  });

  it("persists the state and a later run starts limited", async () => {
    const first = setup([{ match: "/repos/", respond: json([], 200, limited) }]);
    await first.client.getOldestOpenItems({ owner: "a", name: "b" });
    await first.client.saveRateLimits();
    const second = setup([]);
    await second.client.loadRateLimits();
    expect(second.client.limitedUntil("core")).not.toBeNull();
    expect(second.mock.calls).toHaveLength(0);
  });

  it("answers 403 with Retry-After as rate_limited with the retry time", async () => {
    const { client } = setup([{ match: "/search/", respond: json({ message: "x" }, 403, { "retry-after": "30" }) }]);
    const result = await client.searchRepositories("q", 1, 30);
    expect(result).toEqual({ ok: false, reason: "rate_limited", retryAt: new Date(NOW.getTime() + 30_000) });
  });

  it("treats 403 on an exhausted primary limit as rate_limited until the reset", async () => {
    const reset = NOW.getTime() / 1000 + 900;
    const { client } = setup([
      { match: "/repos/", respond: json({}, 403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) }) },
    ]);
    const result = await client.getOldestOpenItems({ owner: "a", name: "b" });
    expect(result).toMatchObject({ ok: false, reason: "rate_limited", retryAt: new Date(reset * 1000) });
  });

  it("treats a plain 403 as an http failure", async () => {
    const { client } = setup([{ match: "/repos/", respond: json({ message: "forbidden" }, 403) }]);
    expect(await client.getOldestOpenItems({ owner: "a", name: "b" })).toEqual({ ok: false, reason: "http" });
  });
});

describe("budget", () => {
  it("refuses a call that does not fit and never exceeds the limit", async () => {
    const { client, budget, mock } = setup([{ match: "/repos/", respond: json([]) }], 2);
    client.keepReserve = false;
    await client.getOldestOpenItems({ owner: "a", name: "b" });
    await client.getOldestOpenItems({ owner: "a", name: "b" });
    const third = await client.getOldestOpenItems({ owner: "a", name: "b" });
    expect(third).toEqual({ ok: false, reason: "budget" });
    expect(budget.used).toBe(2);
    expect(mock.calls).toHaveLength(2);
  });

  it("keeps the reserve free while rescanning", async () => {
    const { client } = setup([{ match: "/repos/", respond: json([]) }], 7);
    client.keepReserve = true;
    expect((await client.getOldestOpenItems({ owner: "a", name: "b" })).ok).toBe(true);
    expect(await client.getOldestOpenItems({ owner: "a", name: "b" })).toEqual({ ok: false, reason: "budget" });
  });
});

describe("endpoints", () => {
  const ref = { owner: "a", name: "b" };

  it("maps commits with author type and skips undated ones", async () => {
    const { client } = setup([
      {
        match: "/commits?per_page=100",
        respond: json([
          { sha: "s1", commit: { committer: { date: "2022-01-01T00:00:00Z" } }, author: { login: "dependabot[bot]", type: "Bot" } },
          { sha: "s2", commit: { author: { date: "2021-01-01T00:00:00Z" } }, author: null },
          { sha: "s3", commit: { committer: { date: "garbage" } } },
        ]),
      },
    ]);
    const result = await client.getRecentCommits(ref);
    expect(result.ok && result.value.map((c) => [c.sha, c.authorLogin, c.githubUserType])).toEqual([
      ["s1", "dependabot[bot]", "Bot"],
      ["s2", null, null],
    ]);
  });

  it("returns null for a missing file and the raw text for a present one", async () => {
    const { client, mock } = setup([
      { match: "/contents/package.json", respond: new Response('{"name":"x"}') },
      { match: "/contents/requirements.txt", respond: json({}, 404) },
    ]);
    expect(await client.getFileContent(ref, "package.json")).toEqual({ ok: true, value: '{"name":"x"}' });
    expect(headerOf(mock.calls[0]!.init, "accept")).toBe("application/vnd.github.raw+json");
    expect(await client.getFileContent(ref, "requirements.txt")).toEqual({ ok: true, value: null });
  });

  it("reads check runs and status into one CI state", async () => {
    const { client } = setup([
      { match: "/check-runs", respond: json({ total_count: 1, check_runs: [{ conclusion: "failure" }] }) },
      { match: "/status", respond: json({ state: "success", total_count: 1 }) },
    ]);
    expect(await client.getCheckRunsAndStatus(ref, "abc")).toEqual({ ok: true, value: "failing" });
  });

  it("searches with the slice query and drops undated items", async () => {
    const { client, mock } = setup([
      { match: "/search/repositories", respond: json({ total_count: 2, items: [repoBody(), repoBody({ id: 8, pushed_at: null })] }) },
    ]);
    const result = await client.searchRepositories("stars:10..*", 2, 30);
    expect(result.ok && result.value.totalCount).toBe(2);
    expect(result.ok && result.value.items).toHaveLength(1);
    const url = new URL(mock.calls[0]!.url);
    expect(url.searchParams.get("q")).toBe("stars:10..*");
    expect(url.searchParams.get("per_page")).toBe("30");
    expect(url.searchParams.get("page")).toBe("2");
  });

  it("reads a tree", async () => {
    const { client } = setup([
      { match: "/git/trees/main", respond: json({ tree: [{ path: "a", type: "blob" }, { path: "m", type: "commit" }], truncated: false }) },
    ]);
    expect(await client.getTree(ref, "main")).toEqual({ ok: true, value: { entries: [{ path: "a", type: "blob" }], truncated: false } });
  });
});

describe("decideCiState", () => {
  const none = { total_count: 0, check_runs: [] };
  it.each([
    ["failure", "failing"],
    ["timed_out", "failing"],
    ["cancelled", "failing"],
    ["startup_failure", "failing"],
  ])("check run %s is failing", (conclusion, expected) => {
    expect(decideCiState({ total_count: 1, check_runs: [{ conclusion }] }, { state: "success", total_count: 1 })).toBe(expected);
  });
  it("combined status failure or error is failing", () => {
    expect(decideCiState(none, { state: "failure", total_count: 1 })).toBe("failing");
    expect(decideCiState(none, { state: "error", total_count: 1 })).toBe("failing");
  });
  it("nothing at all is none, anything else passing", () => {
    expect(decideCiState(none, { state: "pending", total_count: 0 })).toBe("none");
    expect(decideCiState({ total_count: 1, check_runs: [{ conclusion: "success" }] }, { state: "pending", total_count: 0 })).toBe("passing");
    expect(decideCiState(none, { state: "success", total_count: 2 })).toBe("passing");
  });
});

describe("countUnanswered", () => {
  it("counts only uncommented items at least 30 days old", () => {
    const day = 86_400_000;
    const at = (days: number) => new Date(NOW.getTime() - days * day);
    const items = [
      { createdAt: at(30), comments: 0 },
      { createdAt: at(29), comments: 0 },
      { createdAt: at(400), comments: 1 },
      { createdAt: at(400), comments: 0 },
    ];
    expect(countUnanswered(items, NOW, 30)).toBe(2);
  });
});
