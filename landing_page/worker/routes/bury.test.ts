import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GraveSummarySchema } from "../../shared/grave";
import { graves } from "../db/schema";
import app from "../index";
import { signedInToken } from "../test/helpers";
import { insertActive, withToken } from "../test/graves-fixtures";
import { createMockFetch, json, type MockRoute } from "../test/mock-fetch";
import { db, humanCommit, repoJson, resetScanTables, scanRoutes } from "../test/scan-fixtures";

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

beforeEach(resetScanTables);
afterEach(() => vi.unstubAllGlobals());

/** GitHub as seen by the burying route: ada-demo's repo "old-repo" (id 77), silent for `silentDays`. */
function github(opts: { silentDays?: number; repo?: Record<string, unknown> | Response; stars?: number; issues?: number } = {}): MockRoute[] {
  const silent = ago(opts.silentDays ?? 210);
  const repo = repoJson({
    id: 77, name: "old-repo", owner: { login: "ada-demo" }, stargazers_count: opts.stars ?? 0,
    open_issues_count: opts.issues ?? 0, pushed_at: silent, ...(opts.repo instanceof Response ? {} : opts.repo),
  });
  return [
    { match: (url) => url.toLowerCase().endsWith("/repos/ada-demo/old-repo"), respond: opts.repo instanceof Response ? opts.repo : json(repo) },
    ...scanRoutes({ repoId: 77, owner: "ada-demo", name: "old-repo", repo, commits: [humanCommit(silent)], issues: [] }),
  ];
}

type BuryBody = { id?: string; score?: number; owner?: string; stars?: number; error: { code: string; message: string; failed?: string[] } };

async function post(routes: MockRoute[], over: { token?: string | null; body?: unknown; headers?: Record<string, string>; e?: typeof env; method?: string } = {}) {
  const mock = createMockFetch(routes);
  vi.stubGlobal("fetch", mock);
  const token = over.token === undefined ? (await signedInToken()).token : over.token;
  const res = await app.request(
    "/api/graves/bury",
    {
      method: over.method ?? "POST",
      headers: { "content-type": "application/json", ...(token ? { cookie: `revenant_session=${token}` } : {}), ...over.headers },
      body: over.method === "GET" ? undefined : JSON.stringify(over.body === undefined ? { repo: "ada-demo/old-repo" } : over.body),
    },
    over.e ?? withToken,
  );
  return { res, mock, body: (await res.json()) as BuryBody };
}

describe("POST /api/graves/bury", () => {
  it("buries the repo with 201: 7 months of silence, no stars, no issues", async () => {
    const { res, body, mock } = await post(github());
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(GraveSummarySchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({ id: "ada-demo--old-repo", owner: "ada-demo", stars: 0 });
    const [row] = await db().select().from(graves).where(eq(graves.id, "ada-demo--old-repo"));
    expect(row).toMatchObject({ status: "active", githubRepoId: 77 });
    expect(row?.buriedByUserId).toEqual(expect.any(Number));
    expect(row?.buriedAt).toBeInstanceOf(Date);
    // Only the app's own read credentials were used, never a visitor token.
    for (const call of mock.calls.filter((c) => c.url.includes("api.github.com"))) {
      expect(new Headers(call.init?.headers).get("authorization")).toBe("Bearer pat");
    }
  });

  it("answers 200 and changes nothing when the grave is already active", async () => {
    await insertActive({ id: "ada-demo--old-repo", githubRepoId: 77, owner: "ada-demo", name: "old-repo", score: 42 });
    const { res, body, mock } = await post([]);
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ id: "ada-demo--old-repo", score: 42 });
    expect(mock.calls).toHaveLength(0);
  });

  it("answers 200 for an active grave found by GitHub id after a rename", async () => {
    await insertActive({ id: "ada-demo--older-name", githubRepoId: 77, owner: "ada-demo", name: "older-name", score: 42 });
    const { res, body } = await post(github());
    expect(res.status).toBe(200);
    expect(body.id).toBe("ada-demo--older-name");
  });

  it("re-scans a revived grave and makes it active under the burying rules", async () => {
    await insertActive({ id: "ada-demo--old-repo", githubRepoId: 77, owner: "ada-demo", name: "old-repo", status: "revived", stars: 0, openIssuesCount: 0 });
    const { res } = await post(github());
    expect(res.status).toBe(201);
    const [row] = await db().select().from(graves).where(eq(graves.id, "ada-demo--old-repo"));
    expect(row?.status).toBe("active");
    expect(row?.buriedByUserId).not.toBeNull();
  });

  it("answers 422 still_breathes with the failed criteria for 5 months of silence, and stores nothing active", async () => {
    const { res, body } = await post(github({ silentDays: 150 }));
    expect(res.status).toBe(422);
    expect(body.error.code).toBe("still_breathes");
    expect(body.error.failed).toEqual(["silence"]);
    expect(body.error.message).toMatch(/still breathes: last human commit \d+ weeks ago/);
    expect(await db().select().from(graves)).toHaveLength(0);
  });

  it("restores the old attribution when a re-scan of an existing grave is refused", async () => {
    await insertActive({ id: "ada-demo--old-repo", githubRepoId: 77, owner: "ada-demo", name: "old-repo", status: "removed" });
    const { res } = await post(github({ silentDays: 150 }));
    expect(res.status).toBe(422);
    const [row] = await db().select().from(graves).where(eq(graves.id, "ada-demo--old-repo"));
    expect(row?.status).not.toBe("active");
    expect(row?.buriedByUserId).toBeNull();
  });

  it("still refuses an archived repository, naming the reason", async () => {
    const { res, body } = await post(github({ repo: { archived: true } }));
    expect(res.status).toBe(422);
    expect(body.error.failed).toEqual(["archived"]);
  });

  it("refuses a repository without a license", async () => {
    const { res, body } = await post(github({ repo: { license: null } }));
    expect(res.status).toBe(422);
    expect(body.error.failed).toEqual(["license"]);
    expect(body.error.message).toMatch(/license/i);
  });

  it("answers 404 repo_not_found when GitHub does not know it, or it is private", async () => {
    const { token } = await signedInToken();
    const gone = await post(github({ repo: json({}, 404) }), { token });
    expect(gone.res.status).toBe(404);
    expect(gone.body.error.code).toBe("repo_not_found");
    const hidden = await post(github({ repo: { private: true } }), { token });
    expect(hidden.res.status).toBe(404);
    expect(await db().select().from(graves)).toHaveLength(0);
  });

  it("answers 503 when GitHub fails or the rate limit is hit, and stores no active grave", async () => {
    const { token } = await signedInToken();
    const failed = await post(github({ repo: json({}, 500) }), { token });
    expect(failed.res.status).toBe(503);
    const routes = github();
    routes.unshift({ match: "/issues?", respond: json({ message: "rate limit" }, 429) });
    const limited = await post(routes, { token });
    expect(limited.res.status).toBe(503);
    expect(await db().select().from(graves)).toHaveLength(0);
  });

  it("answers 503 naming no secret when no GitHub credentials are configured", async () => {
    const { res, body, mock } = await post([], { e: env });
    expect(res.status).toBe(503);
    expect(body.error.code).toBe("service_unavailable");
    expect(JSON.stringify(body)).not.toMatch(/GITHUB|TOKEN|KEY/);
    expect(mock.calls).toHaveLength(0);
  });

  it("answers 400 for a missing, malformed or invalid body", async () => {
    const { token } = await signedInToken();
    for (const body of [undefined, null, {}, { repo: "no-slash" }, { repo: "a/b/c" }, { repo: 5 }, { repo: "ada demo/x" }]) {
      const res = await post([], { token, body: body === undefined ? "" : body });
      expect(res.res.status, JSON.stringify(body)).toBe(400);
    }
    const mock = createMockFetch([]);
    vi.stubGlobal("fetch", mock);
    const notJson = await app.request(
      "/api/graves/bury",
      { method: "POST", headers: { cookie: `revenant_session=${token}` }, body: "{nope" },
      withToken,
    );
    expect(notJson.status).toBe(400);
  });

  it("answers 401 without a session", async () => {
    const { res, mock } = await post([], { token: null });
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(mock.calls).toHaveLength(0);
  });

  it("answers 403 not_owner for someone else's repo, without a GitHub call", async () => {
    const { res, body, mock } = await post(github(), { body: { repo: "someone-else/old-repo" } });
    expect(res.status).toBe(403);
    expect(body.error.code).toBe("not_owner");
    expect(mock.calls).toHaveLength(0);
  });

  it("compares the owner case-insensitively", async () => {
    const { res } = await post(github(), { body: { repo: "Ada-Demo/old-repo" } });
    expect(res.status).toBe(201);
  });

  it("answers 403 for a cross-origin request, without a GitHub call", async () => {
    const { res, body, mock } = await post(github(), { headers: { Origin: "https://evil.example" } });
    expect(res.status).toBe(403);
    expect(body.error.code).toBe("forbidden");
    expect(mock.calls).toHaveLength(0);
    expect(await db().select().from(graves)).toHaveLength(0);
  });

  it("accepts the Worker's own origin and the dev frontend origin", async () => {
    expect((await post(github(), { headers: { Origin: "http://localhost" } })).res.status).toBe(201);
    await resetScanTables();
    expect((await post(github(), { headers: { Origin: "http://localhost:3000" } })).res.status).toBe(201);
  });

  it("answers 429 after 10 burials in 24 hours, without a GitHub call", async () => {
    const { user, token } = await signedInToken();
    for (let i = 1; i <= 10; i++) {
      await insertActive({ id: `ada-demo--r${i}`, githubRepoId: 500 + i, owner: "ada-demo", name: `r${i}`, buriedByUserId: user.id, buriedAt: new Date() });
    }
    const { res, body, mock } = await post(github(), { token });
    expect(res.status).toBe(429);
    expect(body.error.code).toBe("rate_limited");
    expect(mock.calls).toHaveLength(0);
  });

  it("does not count burials older than 24 hours", async () => {
    const { user, token } = await signedInToken();
    for (let i = 1; i <= 10; i++) {
      await insertActive({ id: `ada-demo--r${i}`, githubRepoId: 500 + i, owner: "ada-demo", name: `r${i}`, buriedByUserId: user.id, buriedAt: new Date(Date.now() - 2 * DAY) });
    }
    const { res } = await post(github(), { token });
    expect(res.status).toBe(201);
  });

  it("answers 405 for other methods", async () => {
    for (const method of ["GET", "PUT", "DELETE"]) {
      const { res } = await post([], { method, token: null });
      expect(res.status, method).toBe(405);
      expect(res.headers.get("allow")).toBe("POST");
    }
  });
});
