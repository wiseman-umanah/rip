import { env } from "cloudflare:workers";
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GraveDetailsSchema, GraveListResponseSchema } from "../../shared/grave";
import app, { createApp } from "../index";
import { createMockFetch, json } from "../test/mock-fetch";
import { NOW, db, resetScanTables } from "../test/scan-fixtures";
import { graves } from "../db/schema";
import { insertActive, storedSignals, withToken } from "../test/graves-fixtures";

beforeEach(async () => {
  await resetScanTables();
  await env.CACHE.delete("gh:tree:hollow-oak--kanban");
});
afterEach(() => vi.unstubAllGlobals());

type ListBody = {
  graves: Array<Record<string, unknown> & { id: string }>;
  nextCursor: string | null;
  totals: Record<string, number>;
  error: { code: string };
};
const list = async (qs = "", e = env) => {
  const res = await app.request(`/api/graves${qs}`, {}, e);
  return { res, body: (await res.json()) as ListBody };
};
const noGithub = () => {
  const mock = createMockFetch([]);
  vi.stubGlobal("fetch", mock);
  return mock;
};

describe("GET /api/graves", () => {
  it("lists only active graves, by score, stars, then id, with totals and the cache header", async () => {
    await insertActive({ id: "a--low", githubRepoId: 1, name: "low", owner: "a", score: 10, stars: 500 });
    await insertActive({ id: "a--tie-b", githubRepoId: 2, name: "tie-b", owner: "a", score: 80, stars: 20 });
    await insertActive({ id: "a--tie-a", githubRepoId: 3, name: "tie-a", owner: "a", score: 80, stars: 20 });
    await insertActive({ id: "a--star", githubRepoId: 4, name: "star", owner: "a", score: 80, stars: 90 });
    await insertActive({ id: "a--gone", githubRepoId: 5, name: "gone", owner: "a", status: "revived", score: 99 });
    await insertActive({ id: "a--wait", githubRepoId: 6, name: "wait", owner: "a", status: "pending", score: null });
    const mock = noGithub();
    const { res, body } = await list();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(GraveListResponseSchema.safeParse(body).success).toBe(true);
    expect(body.graves.map((g: { id: string }) => g.id)).toEqual(["a--star", "a--tie-a", "a--tie-b", "a--low"]);
    expect(body.nextCursor).toBeNull();
    expect(body.totals).toEqual({ matching: 4, all: 4, banshees: 3, risen: 0 });
    expect(body.graves[0]).toMatchObject({ tier: "banshee", born: 2019, died: 2022, lastCommit: "2022-01-01" });
    expect(mock.calls).toHaveLength(0);
  });

  it("returns exactly the shared summary fields and no stored column", async () => {
    await insertActive();
    const { body } = await list();
    expect(Object.keys(body.graves[0]).sort()).toEqual(
      ["born", "causeOfDeath", "died", "id", "language", "lastCommit", "name", "owner", "risen", "score", "stars", "tier"],
    );
    expect(JSON.stringify(body)).not.toMatch(/github_repo_id|githubRepoId|buried|signals|consecutive/);
  });

  it("filters by tier and language (case-insensitive) and searches name, owner, description, language and cause", async () => {
    await insertActive({ id: "ada--kanban", githubRepoId: 1, owner: "ada", name: "kanban", score: 80, language: "TypeScript", description: "a board" });
    await insertActive({ id: "bob--pixels", githubRepoId: 2, owner: "bob", name: "pixels", score: 30, language: "Python", description: "garden", causeOfDeath: "dependency hell" });
    const ids = async (qs: string) => (await list(qs)).body.graves.map((g: { id: string }) => g.id);
    expect(await ids("?tier=banshee")).toEqual(["ada--kanban"]);
    expect(await ids("?tier=restless")).toEqual(["bob--pixels"]);
    expect(await ids("?tier=whisper")).toEqual([]);
    expect(await ids("?language=python")).toEqual(["bob--pixels"]);
    expect(await ids("?query=KANBAN")).toEqual(["ada--kanban"]);
    expect(await ids("?query=bob")).toEqual(["bob--pixels"]);
    expect(await ids("?query=garden")).toEqual(["bob--pixels"]);
    expect(await ids("?query=typescript")).toEqual(["ada--kanban"]);
    expect(await ids("?query=hell")).toEqual(["bob--pixels"]);
    const filtered = (await list("?query=bob")).body.totals;
    expect(filtered).toEqual({ matching: 1, all: 2, banshees: 0, risen: 0 });
  });

  it("treats %, _ and backslash in the search as plain characters", async () => {
    await insertActive({ id: "a--pct", githubRepoId: 1, owner: "a", name: "pct", description: "100% sure" });
    await insertActive({ id: "a--under", githubRepoId: 2, owner: "a", name: "under", description: "snake_case" });
    await insertActive({ id: "a--slash", githubRepoId: 3, owner: "a", name: "slash", description: "C:\\temp" });
    await insertActive({ id: "a--plain", githubRepoId: 4, owner: "a", name: "plain", description: "nothing special" });
    const ids = async (q: string) =>
      (await list(`?query=${encodeURIComponent(q)}`)).body.graves.map((g: { id: string }) => g.id);
    expect(await ids("%")).toEqual(["a--pct"]);
    expect(await ids("_")).toEqual(["a--under"]);
    expect(await ids("\\")).toEqual(["a--slash"]);
    expect(await ids("100%")).toEqual(["a--pct"]);
    expect(await ids("e_c")).toEqual(["a--under"]);
  });

  it("answers a long search without error", async () => {
    await insertActive();
    const { res } = await list(`?query=${"x".repeat(100)}`);
    expect(res.status).toBe(200);
  });

  it("pages with a cursor and says when there is no next page", async () => {
    for (let i = 1; i <= 5; i++) await insertActive({ id: `a--g${i}`, githubRepoId: i, owner: "a", name: `g${i}`, score: 60, stars: 10 });
    const first = (await list("?limit=2")).body;
    expect(first.graves.map((g: { id: string }) => g.id)).toEqual(["a--g1", "a--g2"]);
    expect(first.nextCursor).toEqual(expect.any(String));
    const second = (await list(`?limit=2&cursor=${first.nextCursor}`)).body;
    expect(second.graves.map((g: { id: string }) => g.id)).toEqual(["a--g3", "a--g4"]);
    const third = (await list(`?limit=2&cursor=${second.nextCursor}`)).body;
    expect(third.graves.map((g: { id: string }) => g.id)).toEqual(["a--g5"]);
    expect(third.nextCursor).toBeNull();
    expect((await list("?limit=5")).body.nextCursor).toBeNull();
  });

  // Feature: 02-graveyard, Property 10
  it("paging through nextCursor covers every grave once, in order", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.tuple(fc.integer({ min: 0, max: 100 }), fc.integer({ min: 0, max: 5 })), { minLength: 0, maxLength: 12 }),
        fc.integer({ min: 1, max: 6 }),
        async (rows, limit) => {
          await env.DB.exec("DELETE FROM graves");
          for (const [i, [score, stars]] of rows.entries()) {
            await db().insert(graves).values({
              id: `o--r${i}`, githubRepoId: i + 1, owner: "o", name: `r${i}`, language: "Go", defaultBranch: "main",
              stars, createdYear: 2020, pushedAt: NOW, openIssuesCount: 1, status: "active", score,
              causeOfDeath: "x", signals: storedSignals(), lastActivityAt: NOW, discoveredAt: NOW,
            });
          }
          const all = (await list("?limit=50")).body.graves.map((g: { id: string }) => g.id);
          const paged: string[] = [];
          let cursor: string | null = null;
          for (let guard = 0; guard < 20; guard++) {
            const { body } = await list(`?limit=${limit}${cursor ? `&cursor=${cursor}` : ""}`);
            paged.push(...body.graves.map((g: { id: string }) => g.id));
            cursor = body.nextCursor;
            if (!cursor) break;
          }
          expect(paged).toEqual(all);
          expect(new Set(paged).size).toBe(paged.length);
          expect(all).toHaveLength(rows.length);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("answers 400 for bad parameters and bad cursors", async () => {
    for (const qs of ["?tier=ghost", "?limit=0", "?limit=51", "?limit=abc", `?query=${"x".repeat(101)}`, `?language=${"x".repeat(41)}`, "?cursor=%%%", "?cursor=bm90IGEgY3Vyc29y", `?cursor=${"a".repeat(201)}`]) {
      const { res, body } = await list(qs);
      expect(res.status, qs).toBe(400);
      expect(body.error.code).toBe("bad_request");
    }
  });

  it("is empty and 200 when nothing is buried", async () => {
    const { res, body } = await list();
    expect(res.status).toBe(200);
    expect(body).toEqual({ graves: [], nextCursor: null, totals: { matching: 0, all: 0, banshees: 0, risen: 0 } });
  });
});

const TREE_URL = "/repos/hollow-oak/kanban/git/trees/main?recursive=1";
const treeBody = {
  tree: [
    { path: "package.json", type: "blob" },
    { path: "src", type: "tree" },
    { path: "src/index.ts", type: "blob" },
    { path: ".github/workflows/ci.yml", type: "blob" },
    { path: "README.md", type: "blob" },
  ],
  truncated: false,
};
const detail = (id = "hollow-oak--kanban", e = withToken) => app.request(`/api/graves/${id}`, {}, e);

describe("GET /api/graves/:id", () => {
  it("returns the details with the tree, needsFix and the cache header", async () => {
    await insertActive({ id: "hollow-oak--kanban", githubRepoId: 7, owner: "hollow-oak", name: "kanban", score: 69, description: "a board" });
    const mock = createMockFetch([{ match: TREE_URL, respond: json(treeBody) }]);
    vi.stubGlobal("fetch", mock);
    const res = await detail();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    const body = await res.json();
    const parsed = GraveDetailsSchema.parse(body);
    expect(parsed).toMatchObject({
      id: "hollow-oak--kanban",
      description: "a board",
      license: "MIT",
      defaultBranch: "main",
      treeAvailable: true,
      treeTruncated: false,
      signalsSummary: { ciState: "failing", unansweredCount: 2, outdatedCount: 2, vulnerableCount: 1, dependenciesInspected: 4, ecosystem: "npm" },
      components: { ci: 20 },
    });
    expect(parsed.silentDays).toBeGreaterThan(1000);
    expect(parsed.tree).toEqual([
      { path: ".github/workflows/", depth: 0, kind: "dir" },
      { path: "ci.yml", depth: 1, kind: "file", needsFix: true },
      { path: "src/", depth: 0, kind: "dir" },
      { path: "index.ts", depth: 1, kind: "file" },
      { path: "package.json", depth: 0, kind: "file", needsFix: true },
      { path: "README.md", depth: 0, kind: "file" },
    ]);
    expect(JSON.stringify(body)).not.toMatch(/github_repo_id|githubRepoId|buried|consecutive|manifestPath|headSha/);
  });

  it("sets no needsFix when CI passes and no dependency is bad", async () => {
    await insertActive({
      id: "hollow-oak--kanban", githubRepoId: 7, owner: "hollow-oak", name: "kanban",
      signals: storedSignals({ ciState: "passing", outdatedOrDeprecatedCount: 0, vulnerableCount: 0, outdatedCount: 0 }),
    });
    vi.stubGlobal("fetch", createMockFetch([{ match: TREE_URL, respond: json(treeBody) }]));
    const body = GraveDetailsSchema.parse(await (await detail()).json());
    expect(body.tree.some((n) => n.needsFix)).toBe(false);
  });

  it("reads the tree once and then serves it from the cache", async () => {
    await insertActive({ id: "hollow-oak--kanban", githubRepoId: 7, owner: "hollow-oak", name: "kanban" });
    const mock = createMockFetch([{ match: TREE_URL, respond: json(treeBody) }]);
    vi.stubGlobal("fetch", mock);
    await detail();
    const second = GraveDetailsSchema.parse(await (await detail()).json());
    expect(mock.calls.filter((c) => c.url.includes("/git/trees/"))).toHaveLength(1);
    expect(second.treeAvailable).toBe(true);
    expect(second.tree.length).toBeGreaterThan(0);
  });

  it("still answers 200 with an empty tree when GitHub fails, and does not cache the failure", async () => {
    await insertActive({ id: "hollow-oak--kanban", githubRepoId: 7, owner: "hollow-oak", name: "kanban" });
    vi.stubGlobal("fetch", createMockFetch([{ match: TREE_URL, respond: json({}, 500) }]));
    const res = await detail();
    expect(res.status).toBe(200);
    const body = GraveDetailsSchema.parse(await res.json());
    expect(body).toMatchObject({ tree: [], treeAvailable: false, treeTruncated: false });
    expect(await env.CACHE.get("gh:tree:hollow-oak--kanban")).toBeNull();
  });

  it("answers 200 with treeAvailable false when no credentials are set", async () => {
    await insertActive({ id: "hollow-oak--kanban", githubRepoId: 7, owner: "hollow-oak", name: "kanban" });
    const mock = noGithub();
    const res = await detail("hollow-oak--kanban", env);
    expect(res.status).toBe(200);
    expect(GraveDetailsSchema.parse(await res.json()).treeAvailable).toBe(false);
    expect(mock.calls).toHaveLength(0);
  });

  it("marks the tree truncated when more than 200 nodes exist", async () => {
    await insertActive({ id: "hollow-oak--kanban", githubRepoId: 7, owner: "hollow-oak", name: "kanban" });
    const tree = Array.from({ length: 260 }, (_, i) => ({ path: `f${String(i).padStart(3, "0")}`, type: "blob" }));
    vi.stubGlobal("fetch", createMockFetch([{ match: TREE_URL, respond: json({ tree, truncated: false }) }]));
    const body = GraveDetailsSchema.parse(await (await detail()).json());
    expect(body.tree).toHaveLength(200);
    expect(body.treeTruncated).toBe(true);
  });

  it("answers 400 for an id that is not a grave id", async () => {
    for (const id of ["nodash", "Upper--Case", "a--b--c%20", "x".repeat(101) + "--y"]) {
      const res = await detail(id);
      expect(res.status, id).toBe(400);
    }
  });

  it("answers 404 for unknown, pending, revived and removed graves", async () => {
    await insertActive({ id: "a--revived", githubRepoId: 1, owner: "a", name: "revived", status: "revived" });
    await insertActive({ id: "a--removed", githubRepoId: 2, owner: "a", name: "removed", status: "removed" });
    await insertActive({ id: "a--pending", githubRepoId: 3, owner: "a", name: "pending", status: "pending" });
    const mock = noGithub();
    for (const id of ["a--revived", "a--removed", "a--pending", "a--nobody"]) {
      const res = await detail(id);
      expect(res.status, id).toBe(404);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("not_found");
    }
    expect(mock.calls).toHaveLength(0);
  });
});

describe("method handling", () => {
  it("answers 405 for anything but GET on the graves routes", async () => {
    for (const path of ["/api/graves", "/api/graves/a--b"]) {
      for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
        const res = await app.request(path, { method }, env);
        expect(res.status, `${method} ${path}`).toBe(405);
        expect(res.headers.get("allow")).toBe("GET");
      }
    }
  });

  it("keeps the unhandled-error body free of internals on the new routes", async () => {
    await insertActive();
    const boom = createApp();
    const res = await boom.request("/api/graves", {}, { ...env, DB: undefined } as unknown as typeof env);
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ error: { code: "internal_error", message: "Something went wrong." } });
  });
});
