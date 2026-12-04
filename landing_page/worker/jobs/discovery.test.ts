import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { discoveryCycle, graves, scanSlices } from "../db/schema";
import { json, type MockRoute } from "../test/mock-fetch";
import { DAY, NOW, db, insertGrave, makeDeps, repoJson, resetScanTables } from "../test/scan-fixtures";
import { runDiscoveryStep } from "./discovery";
import { WEIGHTS } from "./weights";

beforeEach(resetScanTables);

const noSleep = async () => {};
const item = (id: number, over: Record<string, unknown> = {}) =>
  repoJson({ id, name: `r${id}`, owner: { login: "o" }, ...over });
const searchRoute = (body: (url: string) => unknown, status = 200, headers: Record<string, string> = {}): MockRoute => ({
  match: "/search/repositories",
  respond: (url) => json(body(url), status, headers),
});
const page = (total: number, ids: number[]) => () => ({ total_count: total, items: ids.map((id) => item(id)) });

function setup(routes: MockRoute[]) {
  const made = makeDeps(routes);
  const run = () => runDiscoveryStep({ db: made.deps.db, scan: made.scan, budget: made.budget, now: () => NOW, sleep: noSleep });
  return { ...made, run };
}

const allGraves = () => db().select().from(graves).orderBy(graves.id);
const slices = () => db().select().from(scanSlices).orderBy(scanSlices.id);
const FIRST = "0|2025-01-01|2025-12-03|1000-*";

async function seedSlice(id: string, state: "todo" | "done", pageNo = 1) {
  await db().insert(scanSlices).values({ id, query: `q-${id}`, page: pageNo, state });
}

describe("starting and slicing", () => {
  it("seeds the slices and the cycle on the first run and searches the first slice", async () => {
    const { run, mock } = setup([searchRoute(page(2, [1, 2]))]);
    const result = await run();
    expect(result).toEqual({ searches: 1, stop: "done_for_run" });
    const q = new URL(mock.calls[0]!.url).searchParams.get("q")!;
    expect(q).toContain("stars:1000..* pushed:2025-01-01..2025-12-03");
    expect(q).toContain("archived:false mirror:false template:false");
    expect(new URL(mock.calls[0]!.url).searchParams.get("per_page")).toBe(String(WEIGHTS.searchPerPage));
    expect((await db().select().from(discoveryCycle))[0]?.startedAt).toEqual(NOW);
    expect((await slices()).length).toBeGreaterThan(40);
    expect((await slices()).find((s) => s.id === FIRST)?.state).toBe("done");
    expect(await allGraves()).toHaveLength(2);
  });

  it("splits a slice above 1,000 results before reading any page", async () => {
    await seedSlice(FIRST, "todo");
    const { run } = setup([searchRoute(page(4000, [1, 2]))]);
    await run();
    const ids = (await slices()).map((s) => s.id);
    expect(ids).not.toContain(FIRST);
    expect(ids).toContain("0|2025-01-01|2025-06-18|1000-*");
    expect(await allGraves()).toHaveLength(0);
  });

  it("reads the first 1,000 of a single-day, single-star slice and marks it done", async () => {
    const atom = "0|2010-05-05|2010-05-05|1500-1500";
    await seedSlice(atom, "todo");
    const ids = Array.from({ length: WEIGHTS.searchPerPage }, (_, i) => i + 1);
    const { run } = setup([searchRoute(page(5000, ids))]);
    await run();
    expect((await slices())[0]).toMatchObject({ id: atom, state: "todo", page: 2 });
    expect(await allGraves()).toHaveLength(WEIGHTS.searchPerPage);
  });
});

describe("slice order", () => {
  it("takes the newest todo window of the top band first, never a done one, and keeps band order", async () => {
    await seedSlice("0|2009-01-01|2009-12-31|1000-*", "todo");
    await seedSlice("0|2024-01-01|2024-12-31|1000-*", "todo");
    await seedSlice("0|2025-01-01|2025-12-03|1000-*", "done");
    await seedSlice("1|2025-01-01|2025-12-03|200-999", "todo");
    const { run, mock } = setup([searchRoute(page(0, []))]);
    const searched = async () => {
      await run();
      return new URL(mock.calls.at(-1)!.url).searchParams.get("q");
    };
    expect(await searched()).toBe("q-0|2024-01-01|2024-12-31|1000-*");
    expect(await searched()).toBe("q-0|2009-01-01|2009-12-31|1000-*");
    expect(await searched()).toBe("q-1|2025-01-01|2025-12-03|200-999");
    expect(mock.calls).toHaveLength(3);
  });
});

describe("paging and resuming", () => {
  it("stores the page reached and resumes at the next page", async () => {
    await seedSlice(FIRST, "todo");
    const ids = Array.from({ length: WEIGHTS.searchPerPage }, (_, i) => i + 1);
    const { run, mock } = setup([searchRoute(page(WEIGHTS.searchPerPage * 2 + 5, ids))]);
    await run();
    expect((await slices())[0]).toMatchObject({ state: "todo", page: 2 });
    await run();
    expect(new URL(mock.calls[1]!.url).searchParams.get("page")).toBe("2");
    expect((await slices())[0]?.page).toBe(3);
  });

  it("sends at most one search per run and advances across consecutive runs", async () => {
    await seedSlice("0|a", "todo");
    await seedSlice("0|b", "todo");
    await seedSlice("0|c", "todo");
    const { run, mock } = setup([searchRoute(page(0, []))]);
    expect(mock.calls).toHaveLength(0);
    for (let i = 1; i <= 3; i++) {
      expect((await run()).searches).toBe(1);
      expect(mock.calls).toHaveLength(i);
    }
    expect((await slices()).map((s) => s.state)).toEqual(["done", "done", "done"]);
  });

  it("leaves the cursor at the previous page when GitHub rate limits the search", async () => {
    await seedSlice(FIRST, "todo", 2);
    const { run } = setup([searchRoute(() => ({}), 403, { "retry-after": "60" })]);
    expect(await run()).toEqual({ searches: 1, stop: "rate_limited" });
    expect((await slices())[0]).toMatchObject({ state: "todo", page: 2 });
  });
});

describe("rest period", () => {
  it("rests for 7 days after every slice is done and sends no search", async () => {
    await seedSlice(FIRST, "done");
    await db().insert(discoveryCycle).values({ id: 1, startedAt: new Date(NOW.getTime() - 6 * DAY) });
    const { run, mock } = setup([]);
    expect(await run()).toEqual({ searches: 0, stop: "rest" });
    expect(mock.calls).toHaveLength(0);
  });

  it("starts a new cycle once 7 days have passed", async () => {
    await seedSlice("old", "done");
    await db().insert(discoveryCycle).values({ id: 1, startedAt: new Date(NOW.getTime() - 8 * DAY) });
    const { run, mock } = setup([searchRoute(page(0, []))]);
    expect((await run()).searches).toBe(1);
    expect(mock.calls).toHaveLength(1);
    expect((await slices()).map((s) => s.id)).not.toContain("old");
    expect((await db().select().from(discoveryCycle))[0]?.startedAt).toEqual(NOW);
  });
});

describe("budget reserve", () => {
  it("sends no search when fewer than the minimum subrequests remain", async () => {
    await seedSlice(FIRST, "todo");
    const { run, mock, budget } = setup([searchRoute(page(0, []))]);
    budget.used = budget.limit - 2;
    expect(await run()).toEqual({ searches: 0, stop: "reserve" });
    expect(mock.calls).toHaveLength(0);
  });

  it("may use the reserve that rescanning left free", async () => {
    await seedSlice(FIRST, "todo");
    const { run, budget, scan } = setup([searchRoute(page(1, [1]))]);
    scan.keepReserve = true;
    budget.used = budget.limit - budget.reserve; // rescan work used everything except the reserve
    expect((await run()).searches).toBe(1);
    expect(budget.used).toBeLessThanOrEqual(budget.limit);
    expect(scan.keepReserve).toBe(true);
  });
});

describe("candidates", () => {
  it("is idempotent: the same page twice leaves the same rows", async () => {
    const { run } = setup([searchRoute(page(2, [1, 2]))]);
    await seedSlice(FIRST, "todo");
    await run();
    const once = await allGraves();
    await db().update(scanSlices).set({ state: "todo", page: 1 }).where(eq(scanSlices.id, FIRST));
    await run();
    expect(await allGraves()).toEqual(once);
  });

  it("skips repos that fail the checks the query cannot express", async () => {
    await seedSlice(FIRST, "todo");
    const body = () => ({
      total_count: 5,
      items: [
        item(1),
        item(2, { license: null }),
        item(3, { open_issues_count: 0 }),
        item(4, { private: true }),
        item(5, { language: null }),
      ],
    });
    const { run } = setup([searchRoute(body)]);
    await run();
    const rows = await allGraves();
    expect(rows.map((r) => r.githubRepoId).sort()).toEqual([1, 5]);
    expect(rows.find((r) => r.githubRepoId === 5)?.language).toBe("Unknown");
    expect(rows.every((r) => r.status === "pending" && r.score === null)).toBe(true);
  });

  it("never changes the score, signals, cause or status of an active grave", async () => {
    await insertGrave({
      id: "o--r7", githubRepoId: 7, owner: "o", name: "r7", status: "active", score: 55,
      signals: '{"x":1}', causeOfDeath: "dependency hell", scannedAt: NOW, stars: 100,
    });
    await seedSlice(FIRST, "todo");
    const { run } = setup([searchRoute(() => ({ total_count: 1, items: [item(7, { stargazers_count: 300, pushed_at: "2023-01-01T00:00:00Z" })] }))]);
    await run();
    const row = (await allGraves())[0]!;
    expect(row).toMatchObject({ status: "active", score: 55, signals: '{"x":1}', causeOfDeath: "dependency hell", stars: 300 });
    expect(row.pushedAt).toEqual(new Date("2022-01-01T00:00:00Z"));
  });

  it.each(["revived", "removed"])("sends a %s grave that qualifies again back to pending", async (status) => {
    await insertGrave({ id: "o--r7", githubRepoId: 7, owner: "o", name: "r7", status, consecutiveFailures: 3 });
    await seedSlice(FIRST, "todo");
    const { run } = setup([searchRoute(page(1, [7]))]);
    await run();
    expect((await allGraves())[0]).toMatchObject({ status: "pending", consecutiveFailures: 0 });
  });

  it("keeps the existing row when another repository already holds the Grave_Id", async () => {
    await insertGrave({ id: "o--r7", githubRepoId: 999, owner: "o", name: "r7", stars: 42 });
    await seedSlice(FIRST, "todo");
    const { run } = setup([searchRoute(page(1, [7]))]);
    await run();
    const rows = await allGraves();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ githubRepoId: 999, stars: 42 });
  });
});
