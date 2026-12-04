import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { claims, graves, notifications, quests } from "../db/schema";
import { insertUser } from "../test/helpers";
import { json } from "../test/mock-fetch";
import { DAY, NOW, db, humanCommit, insertGrave, makeDeps, repoJson, resetScanTables, rowById, scanRoutes } from "../test/scan-fixtures";
import { runPendingStep } from "./pending";
import { runRescanStep } from "./rescan";
import { scoreCandidate } from "./score-candidate";

beforeEach(resetScanTables);

/** An active, scored grave that is due for a rescan. */
async function dueGrave() {
  const grave = await insertGrave();
  const { deps } = makeDeps(scanRoutes());
  await scoreCandidate({ ...deps, grave });
  await db().update(graves).set({ nextScanAt: new Date(NOW.getTime() - DAY) }).where(eq(graves.id, grave.id));
  return (await rowById())!;
}

const botCommit = (date: string, login: string, type = "Bot") => ({
  sha: "bot1",
  commit: { committer: { date } },
  author: { login, type },
});

describe("Rescan_Job", () => {
  it("does nothing when no grave is due", async () => {
    const grave = await insertGrave({ status: "active", scannedAt: NOW, nextScanAt: new Date(NOW.getTime() + DAY) });
    expect(grave.status).toBe("active");
    const { deps } = makeDeps([]);
    expect(await runRescanStep(deps)).toBeNull();
  });

  it("tells the souls digging on a grave when a rescan finds more open issues (a banshee wails)", async () => {
    const grave = await dueGrave();
    const user = await insertUser({ login: "digger", githubId: 4242 });
    const [quest] = await db()
      .insert(quests)
      .values({ graveId: grave.id, type: "issue_triage", identity: "triage", params: "{}", xp: 24, createdAt: NOW })
      .returning();
    await db().insert(claims).values({ questId: quest!.id, userId: user.id, status: "in_progress", claimedAt: NOW });
    const { deps } = makeDeps(scanRoutes({ repo: repoJson({ open_issues_count: grave.openIssuesCount + 3 }) }));
    expect((await runRescanStep(deps))?.outcome).toBe("scored");
    const notes = await db().select().from(notifications);
    expect(notes.map((n) => [n.userId, n.kind, n.body])).toEqual([[user.id, "banshee", "3 more open issues since the last look. It's getting louder."]]);
  });

  it("stays quiet when the issue count did not grow", async () => {
    const grave = await dueGrave();
    const user = await insertUser({ login: "digger", githubId: 4242 });
    const [quest] = await db()
      .insert(quests)
      .values({ graveId: grave.id, type: "issue_triage", identity: "triage", params: "{}", xp: 24, createdAt: NOW })
      .returning();
    await db().insert(claims).values({ questId: quest!.id, userId: user.id, status: "in_progress", claimedAt: NOW });
    const { deps } = makeDeps(scanRoutes());
    await runRescanStep(deps);
    expect(await db().select().from(notifications)).toHaveLength(0);
  });

  it("picks the longest overdue grave first", async () => {
    await insertGrave({ id: "a--new", githubRepoId: 1, status: "active", scannedAt: NOW, nextScanAt: new Date(NOW.getTime() - DAY) });
    await insertGrave({ id: "b--old", githubRepoId: 7, status: "active", scannedAt: NOW, nextScanAt: new Date(NOW.getTime() - 5 * DAY) });
    const { deps } = makeDeps(scanRoutes());
    const result = await runRescanStep(deps);
    expect(result?.graveId).toBe("b--old");
  });

  it("revives on a newer human commit and stops scoring", async () => {
    await dueGrave();
    const fresh = "2026-11-01T00:00:00Z";
    const { deps, mock } = makeDeps(scanRoutes({ repo: repoJson({ pushed_at: fresh }), commits: [humanCommit(fresh)] }));
    const result = await runRescanStep(deps);
    expect(result?.outcome).toBe("revived");
    const row = (await rowById())!;
    expect(row.status).toBe("revived");
    expect(mock.calls.some((c) => c.url.includes("/issues"))).toBe(false);
  });

  it.each([
    ["a login ending in [bot]", botCommit("2026-11-01T00:00:00Z", "renovate[bot]", "User")],
    ["the Bot user type", botCommit("2026-11-01T00:00:00Z", "autobumper", "Bot")],
  ])("does not revive when the newer pushes are bots (%s)", async (_label, bot) => {
    await dueGrave();
    const old = humanCommit("2022-01-01T00:00:00Z", "old");
    const { deps } = makeDeps(scanRoutes({ repo: repoJson({ pushed_at: "2026-11-01T00:00:00Z" }), commits: [bot, old] }));
    const result = await runRescanStep(deps);
    expect(result?.outcome).toBe("scored");
    const row = (await rowById())!;
    expect(row.status).toBe("active");
    expect(row.lastActivityAt).toEqual(new Date("2022-01-01T00:00:00Z"));
    expect(row.nextScanAt).toEqual(new Date(NOW.getTime() + 7 * DAY));
  });

  it("removes a grave GitHub no longer finds", async () => {
    await dueGrave();
    const { deps } = makeDeps(scanRoutes({ repo: json({ message: "Not Found" }, 404) }));
    expect((await runRescanStep(deps))?.outcome).toBe("removed");
    expect((await rowById())!.status).toBe("removed");
  });

  it("removes an archived grave", async () => {
    await dueGrave();
    const { deps } = makeDeps(scanRoutes({ repo: repoJson({ archived: true }) }));
    expect((await runRescanStep(deps))?.outcome).toBe("removed");
  });

  it("keeps the Grave_Id when the repository was renamed", async () => {
    await dueGrave();
    const { deps } = makeDeps(
      scanRoutes({ owner: "new-home", name: "board", repo: repoJson({ name: "board", owner: { login: "new-home" } }) }),
    );
    await runRescanStep(deps);
    const row = (await rowById("hollow-oak--kanban"))!;
    expect([row.owner, row.name]).toEqual(["new-home", "board"]);
  });

  it("reuses stored dependency signals when nothing was pushed", async () => {
    await dueGrave();
    const { deps, mock } = makeDeps(scanRoutes());
    await runRescanStep(deps);
    const urls = mock.calls.map((c) => c.url);
    expect(urls.some((u) => u.includes("/contents/") || u.includes("registry.npmjs.org") || u.includes("osv.dev"))).toBe(false);
    expect(urls.some((u) => u.includes("per_page=100") && u.includes("/commits?"))).toBe(false);
  });

  it("gives the same row when the same rescan runs twice on unchanged data", async () => {
    await dueGrave();
    const run = async () => {
      const { deps } = makeDeps(scanRoutes());
      await runRescanStep(deps);
      const { id, score, signals, causeOfDeath, status, lastActivityAt } = (await rowById())!;
      await db().update(graves).set({ nextScanAt: new Date(NOW.getTime() - DAY) }).where(eq(graves.id, id));
      return { id, score, signals, causeOfDeath, status, lastActivityAt };
    };
    expect(await run()).toEqual(await run());
  });

  it("writes old values or new values, never a mixture, when a rescan fails mid-way", async () => {
    const before = await dueGrave();
    const { deps } = makeDeps(
      scanRoutes({ repo: repoJson({ stargazers_count: 999 }), issues: json({}, 500) }),
    );
    expect((await runRescanStep(deps))?.outcome).toBe("failed");
    const after = (await rowById())!;
    expect({ ...after, consecutiveFailures: 0 }).toEqual({ ...before, consecutiveFailures: 0 });
    expect(after.consecutiveFailures).toBe(1);
  });

  it("does not pick the same failing grave twice in one run", async () => {
    await dueGrave();
    const { deps } = makeDeps(scanRoutes({ issues: json({}, 500) }));
    const first = await runRescanStep(deps);
    const second = await runRescanStep({ ...deps, skipIds: [first!.graveId] });
    expect(second).toBeNull();
  });
});

describe("pending scoring", () => {
  it("takes the most-starred pending candidate first, then the lower id", async () => {
    await insertGrave({ id: "a--low", githubRepoId: 1, stars: 20 });
    await insertGrave({ id: "z--top", githubRepoId: 3, stars: 500 });
    await insertGrave({ id: "b--top", githubRepoId: 7, stars: 500 });
    const { deps } = makeDeps(scanRoutes());
    const result = await runPendingStep(deps);
    expect(result?.graveId).toBe("b--top");
  });

  it("skips a candidate that is waiting out a delay", async () => {
    await insertGrave({ nextScanAt: new Date(NOW.getTime() + DAY) });
    const { deps } = makeDeps([]);
    expect(await runPendingStep(deps)).toBeNull();
  });
});
