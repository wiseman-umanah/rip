import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { graves, risings } from "../db/schema";
import app from "../index";
import { runDiscoveryStep } from "../jobs/discovery";
import { runRescanStep } from "../jobs/rescan";
import { scoreCandidate } from "../jobs/score-candidate";
import { insertActive } from "../test/graves-fixtures";
import { insertUser } from "../test/helpers";
import { createMockFetch, json } from "../test/mock-fetch";
import { DAY, NOW, db, makeDeps, repoJson, resetScanTables, scanRoutes } from "../test/scan-fixtures";

beforeEach(async () => {
  await resetScanTables();
});
afterEach(() => vi.unstubAllGlobals());

let souls = 0;
async function raise(graveId: string) {
  souls += 1;
  const user = await insertUser({ githubId: 9000 + souls, login: `soul${souls}` });
  await db().insert(risings).values({ graveId, userId: user.id, kind: "merged", prNumber: 1, prUrl: "u", tierAtRising: "banshee", risenAt: NOW });
}

type ListBody = { graves: Array<{ id: string; risen: boolean; tier: string; score: number }>; totals: Record<string, number> };
const list = async (qs = "") => {
  vi.stubGlobal("fetch", createMockFetch([]));
  const res = await app.request(`/api/graves${qs}`, {}, env);
  return (await res.json()) as ListBody;
};

describe("listing risen graves", () => {
  it("keeps a raised active grave listed with risen true and its tier and score unchanged", async () => {
    await insertActive({ id: "a--up", githubRepoId: 1, owner: "a", name: "up", score: 90 });
    await insertActive({ id: "a--down", githubRepoId: 2, owner: "a", name: "down", score: 40 });
    await raise("a--up");
    const body = await list();
    expect(body.graves.map((g) => [g.id, g.risen, g.tier, g.score])).toEqual([
      ["a--up", true, "banshee", 90],
      ["a--down", false, "restless", 40],
    ]);
    expect(body.totals).toEqual({ matching: 2, all: 2, banshees: 1, risen: 1 });
  });

  it("lists a revived grave only when it has a rising, and never a removed one", async () => {
    await insertActive({ id: "a--woke", githubRepoId: 1, owner: "a", name: "woke", status: "revived", score: 80 });
    await insertActive({ id: "a--plain", githubRepoId: 2, owner: "a", name: "plain", status: "revived", score: 80 });
    await insertActive({ id: "a--gone", githubRepoId: 3, owner: "a", name: "gone", status: "removed", score: 80 });
    await insertActive({ id: "a--goneup", githubRepoId: 4, owner: "a", name: "goneup", status: "removed", score: 80 });
    await raise("a--woke");
    await raise("a--goneup");
    const body = await list();
    expect(body.graves.map((g) => g.id)).toEqual(["a--woke"]);
    expect(body.totals).toMatchObject({ all: 1, risen: 1 });

    vi.stubGlobal("fetch", createMockFetch([]));
    expect((await app.request("/api/graves/a--woke", {}, env)).status).toBe(200);
    expect((await app.request("/api/graves/a--plain", {}, env)).status).toBe(404);
    expect((await app.request("/api/graves/a--goneup", {}, env)).status).toBe(404);
  });

  it("counts distinct risen graves regardless of search and filters; matching and banshees follow the filters", async () => {
    await insertActive({ id: "a--ban", githubRepoId: 1, owner: "a", name: "ban", score: 95, language: "Rust" });
    await insertActive({ id: "a--low", githubRepoId: 2, owner: "a", name: "low", score: 10, language: "Go" });
    await raise("a--ban");
    // A second soul raising the same grave still counts one grave.
    const other = await insertUser({ githubId: 77, login: "other" });
    await db().insert(risings).values({ graveId: "a--ban", userId: other.id, kind: "fork", tierAtRising: "banshee", risenAt: NOW });

    const filtered = await list("?language=Go");
    expect(filtered.graves.map((g) => g.id)).toEqual(["a--low"]);
    expect(filtered.totals).toEqual({ matching: 1, all: 2, banshees: 0, risen: 1 });
    const searched = await list("?query=nomatch");
    expect(searched.totals).toEqual({ matching: 0, all: 2, banshees: 0, risen: 1 });
    const match = await list("?language=Rust");
    expect(match.totals).toEqual({ matching: 1, all: 2, banshees: 1, risen: 1 });
  });
});

describe("the scanner leaves a raised grave alone", () => {
  it("Rescan_Job skips a due, raised grave and scoreCandidate changes nothing", async () => {
    const grave = await insertActive({ id: "hollow-oak--kanban", githubRepoId: 7, owner: "hollow-oak", name: "kanban", nextScanAt: new Date(NOW.getTime() - DAY) });
    await raise(grave.id);
    const before = (await db().select().from(graves).where(eq(graves.id, grave.id)))[0]!;
    const { deps, mock } = makeDeps(scanRoutes({ repo: repoJson({ pushed_at: "2026-11-01T00:00:00Z" }) }));
    expect(await runRescanStep(deps)).toBeNull();
    expect(await scoreCandidate({ ...deps, grave: before })).toEqual({ outcome: "risen" });
    expect(mock.calls).toHaveLength(0);
    expect((await db().select().from(graves).where(eq(graves.id, grave.id)))[0]).toEqual(before);
  });

  it("Discovery_Job leaves a raised, revived grave's status, signals, score and counts unchanged", async () => {
    const grave = await insertActive({
      id: "o--r1",
      githubRepoId: 1,
      owner: "o",
      name: "r1",
      status: "revived",
      score: 88,
      stars: 50,
      nextScanAt: null,
    });
    await raise(grave.id);
    const before = (await db().select().from(graves).where(eq(graves.id, grave.id)))[0]!;
    const { scan, budget } = makeDeps([
      {
        match: "/search/repositories",
        respond: json({ total_count: 1, items: [repoJson({ id: 1, name: "r1", owner: { login: "o" }, stargazers_count: 999 })] }),
      },
    ]);
    await runDiscoveryStep({ db: db(), scan, budget, now: () => NOW, sleep: async () => {} });
    expect((await db().select().from(graves).where(eq(graves.id, grave.id)))[0]).toEqual(before);
  });
});
