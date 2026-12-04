import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { claimEvents, claims, graves, perksEarned, xpEvents } from "../db/schema";
import { json } from "../test/mock-fetch";
import { DAY, NOW, db, resetScanTables } from "../test/scan-fixtures";
import {
  CLAIMED_AT,
  allRisings,
  claimQuests,
  defaultWorld,
  green,
  makeVerifyDeps,
  pull,
  seedGraveWithQuests,
  soul,
  type World,
} from "../test/verify-fixtures";
import { runVerification } from "./verify";

async function reset() {
  await resetScanTables();
  const keys = await env.CACHE.list({ prefix: "gh:etag:" });
  for (const key of keys.keys) await env.CACHE.delete(key.name);
}

const allClaims = () => db().select().from(claims).orderBy(claims.id);
const eventsOf = async (claimId: number) =>
  (await db().select().from(claimEvents).where(eq(claimEvents.claimId, claimId)).orderBy(claimEvents.id)).map((e) => [e.kind, e.text]);

async function setup(world: World = defaultWorld(), keys: Array<"ci" | "bump" | "vuln" | "triage"> = ["ci", "bump"], fork: { owner: string; name: string } | null = null, limit = 45) {
  const { grave, ids } = await seedGraveWithQuests(keys);
  const user = await soul();
  const rows = await claimQuests(user.id, keys.map((k) => ids[k]!), fork);
  return { grave, user, rows, ids, ...makeVerifyDeps(world, limit) };
}

beforeEach(reset);

describe("fork resolution", () => {
  it("finds the fork by lookup and stores it on every claim of the soul on the grave", async () => {
    const { deps, grave, user, rows } = await setup();
    const result = await runVerification(deps, { soulId: user.id, graveId: grave.id });
    expect(result.outcome).toBe("ok");
    const stored = await allClaims();
    expect(stored.map((c) => [c.forkOwner, c.forkName])).toEqual([["ada-demo", "kanban"], ["ada-demo", "kanban"]]);
    expect(rows).toHaveLength(2);
  });

  it("rejects a repository whose parent is another repository, logging a fail and leaving the claim in progress", async () => {
    const world = { ...defaultWorld(), forkRepo: "wrongparent" as const };
    const { deps, grave, user, rows } = await setup(world);
    const result = await runVerification(deps, { soulId: user.id, graveId: grave.id });
    expect(result.outcome).toBe("ok");
    const [first] = await allClaims();
    expect(first!.status).toBe("in_progress");
    expect(first!.forkOwner).toBeNull();
    expect(await eventsOf(rows[0]!.id)).toEqual([["fail", "no fork of hollow-oak/kanban found for ada-demo"]]);
  });

  it("uses a stored fork without looking it up", async () => {
    const { deps, grave, user, mock } = await setup(defaultWorld(), ["ci"], { owner: "ada-demo", name: "kanban" });
    await runVerification(deps, { soulId: user.id, graveId: grave.id });
    expect(mock.calls.some((c) => c.url === "https://api.github.com/repos/ada-demo/kanban")).toBe(false);
  });

  it("clears a stored fork that returns 404 and logs one fail event", async () => {
    const world: World = { ...defaultWorld(), compare: "missing", forkRepo: "missing" };
    const { deps, grave, user, rows } = await setup(world, ["ci", "bump"], { owner: "ada-demo", name: "kanban" });
    await runVerification(deps, { soulId: user.id, graveId: grave.id });
    const stored = await allClaims();
    expect(stored.every((c) => c.forkOwner === null && c.forkName === null && c.status === "in_progress")).toBe(true);
    expect(await eventsOf(rows[0]!.id)).toEqual([["fail", "fork ada-demo/kanban cannot be found"]]);
  });
});

describe("the branch", () => {
  it("fails every unverified claim when the branch does not exist", async () => {
    const { deps, grave, user, rows } = await setup({ ...defaultWorld(), compare: "missing" });
    await runVerification(deps, { soulId: user.id, graveId: grave.id });
    for (const row of rows) expect(await eventsOf(row.id)).toEqual([["fail", "branch resurrect/kanban not found on ada-demo/kanban"]]);
    expect((await allClaims()).every((c) => c.status === "in_progress" && c.lastCheckAt !== null)).toBe(true);
    // Still the fork stays stored: the repository exists.
    expect((await allClaims())[0]!.forkOwner).toBe("ada-demo");
  });

  it("fails every unverified claim when the branch has no commits of its own", async () => {
    const { deps, grave, user, rows } = await setup({ ...defaultWorld(), compare: "behind" });
    await runVerification(deps, { soulId: user.id, graveId: grave.id });
    expect(await eventsOf(rows[0]!.id)).toEqual([["fail", "resurrect/kanban has no commits of its own yet"]]);
  });
});

describe("verdicts", () => {
  it("verifies passing claims with the head sha and writes command and pass lines", async () => {
    const { deps, grave, user, rows } = await setup();
    await runVerification(deps, { soulId: user.id, graveId: grave.id });
    const [ci, bump] = await allClaims();
    expect(ci).toMatchObject({ status: "verified", verifiedSha: "abc123", due: false });
    expect(ci!.verifiedAt?.getTime()).toBe(NOW.getTime());
    expect(bump!.status).toBe("verified");
    expect(await eventsOf(rows[0]!.id)).toEqual([
      ["command", "npm test"],
      ["pass", "check runs green on resurrect/kanban"],
    ]);
  });

  it("keeps a claim in progress with a fail line while the checks fail, and a pending run adds an info line only", async () => {
    const failing = { ...defaultWorld(), checks: { runs: [{ name: "build", status: "completed", conclusion: "failure" }], statuses: [] } };
    const a = await setup(failing, ["ci"]);
    await runVerification(a.deps, { soulId: a.user.id, graveId: a.grave.id });
    expect((await allClaims())[0]!.status).toBe("in_progress");
    expect((await eventsOf(a.rows[0]!.id))[1]).toEqual(["fail", "1 checks failing on resurrect/kanban"]);

    await reset();
    const queued = { ...defaultWorld(), checks: { runs: [{ name: "build", status: "queued", conclusion: null }], statuses: [] } };
    const b = await setup(queued, ["ci"]);
    await runVerification(b.deps, { soulId: b.user.id, graveId: b.grave.id });
    expect((await allClaims())[0]!.status).toBe("in_progress");
    expect((await eventsOf(b.rows[0]!.id))[1]![0]).toBe("info");
  });

  it("does not let a different CI pass the quest when the upstream had failing checks (R1)", async () => {
    const renamed = { ...defaultWorld(), checks: green("lint") };
    const { deps, grave, user } = await setup(renamed, ["ci"]);
    await runVerification(deps, { soulId: user.id, graveId: grave.id });
    expect((await allClaims())[0]!.status).toBe("in_progress");
  });

  it("verifies the vulnerability and triage quests from OSV and from commit messages", async () => {
    const world = { ...defaultWorld(), commits: ["Fixes #11"], osv: [[]] };
    const { deps, grave, user } = await setup(world, ["vuln", "triage"]);
    await runVerification(deps, { soulId: user.id, graveId: grave.id });
    expect((await allClaims()).map((c) => c.status)).toEqual(["verified", "verified"]);
  });

  it("reports unavailable and changes nothing when OSV fails", async () => {
    const { deps, grave, user } = await setup({ ...defaultWorld(), osv: "fail" }, ["vuln"]);
    const result = await runVerification(deps, { soulId: user.id, graveId: grave.id });
    expect(result).toEqual({ outcome: "unavailable" });
    const [c] = await allClaims();
    expect(c).toMatchObject({ status: "in_progress", lastCheckAt: null, forkOwner: null });
    expect(await db().select().from(claimEvents)).toEqual([]);
  });

  it("never changes a verified claim in a later run", async () => {
    const { deps, grave, user } = await setup(defaultWorld(), ["ci"]);
    await runVerification(deps, { soulId: user.id, graveId: grave.id });
    const [before] = await allClaims();

    await reset();
    // Same rows are gone after reset, so rebuild and verify in the first world, then run in a failing one.
    const seeded = await setup(defaultWorld(), ["ci"]);
    await runVerification(seeded.deps, { soulId: seeded.user.id, graveId: seeded.grave.id });
    const [verified] = await allClaims();
    const failing = makeVerifyDeps({ ...defaultWorld(), checks: { runs: [{ name: "build", status: "completed", conclusion: "failure" }], statuses: [] }, head: "zzz" });
    await runVerification(failing.deps, { soulId: seeded.user.id, graveId: seeded.grave.id });
    const [after] = await allClaims();
    expect(after).toMatchObject({ status: "verified", verifiedSha: verified!.verifiedSha });
    expect(after!.verifiedAt?.getTime()).toBe(verified!.verifiedAt?.getTime());
    expect(before!.status).toBe("verified");
  });
});

describe("event log", () => {
  const failingWorld = (): World => ({ ...defaultWorld(), checks: { runs: [{ name: "build", status: "completed", conclusion: "failure" }], statuses: [] } });

  it("adds no event when the verdict and lines repeat, but adds them with force", async () => {
    const { deps, grave, user, rows } = await setup(failingWorld(), ["ci"]);
    await runVerification(deps, { soulId: user.id, graveId: grave.id });
    const first = (await eventsOf(rows[0]!.id)).length;
    await runVerification(makeVerifyDeps(failingWorld()).deps, { soulId: user.id, graveId: grave.id });
    expect((await eventsOf(rows[0]!.id)).length).toBe(first);
    await runVerification(makeVerifyDeps(failingWorld()).deps, { soulId: user.id, graveId: grave.id }, { force: true });
    expect((await eventsOf(rows[0]!.id)).length).toBe(first * 2);
  });

  it("keeps the latest 200 events of a claim", async () => {
    const { deps, grave, user, rows } = await setup(failingWorld(), ["ci"]);
    const old = Array.from({ length: 199 }, (_, i) => ({ claimId: rows[0]!.id, at: new Date(NOW.getTime() - 1000 + i), kind: "info" as const, text: `old ${i}` }));
    for (let i = 0; i < old.length; i += 20) await db().insert(claimEvents).values(old.slice(i, i + 20));
    await runVerification(deps, { soulId: user.id, graveId: grave.id });
    const events = await eventsOf(rows[0]!.id);
    expect(events).toHaveLength(200);
    expect(events[0]).toEqual(["info", "old 1"]);
    expect(events.at(-1)![0]).toBe("fail");
  });

  it("cuts every line to 200 characters", async () => {
    const world = { ...failingWorld(), checks: { runs: [{ name: "x".repeat(500), status: "completed", conclusion: "failure" }], statuses: [] } };
    const { deps, grave, user, rows } = await setup(world, ["ci"]);
    await runVerification(deps, { soulId: user.id, graveId: grave.id });
    for (const [, text] of await eventsOf(rows[0]!.id)) expect(text!.length).toBeLessThanOrEqual(200);
  });
});

describe("limits and failures", () => {
  it("leaves unverified claims unchanged and reports incomplete when the budget runs out", async () => {
    const { deps, grave, user, budget } = await setup(defaultWorld(), ["ci", "bump"], null, 9);
    const result = await runVerification(deps, { soulId: user.id, graveId: grave.id });
    expect(result.outcome).toBe("incomplete");
    expect((await allClaims()).every((c) => c.status === "in_progress")).toBe(true);
    expect(budget.used).toBeLessThanOrEqual(9);
  });

  it("changes no claim when GitHub answers with a rate limit", async () => {
    const { deps, grave, user } = await setup(defaultWorld(), ["ci"], null, 45);
    const limited = makeVerifyDeps(defaultWorld(), 45, [
      { match: (u) => u.includes("/pulls?"), respond: json({ message: "slow down" }, 403, { "retry-after": "60" }) },
    ]);
    const result = await runVerification(limited.deps, { soulId: user.id, graveId: grave.id });
    expect(result).toMatchObject({ outcome: "rate_limited" });
    expect((await allClaims())[0]).toMatchObject({ status: "in_progress", lastCheckAt: null, forkOwner: null });
    expect(await db().select().from(claimEvents)).toEqual([]);
    void deps;
  });

  it("changes no claim on a network failure or an unexpected body", async () => {
    const { grave, user } = await setup(defaultWorld(), ["ci"]);
    for (const respond of [new Error("down"), json({ nope: true })]) {
      const broken = makeVerifyDeps(defaultWorld(), 45, [{ match: (u) => u.includes("/compare/"), respond }]);
      expect(await runVerification(broken.deps, { soulId: user.id, graveId: grave.id })).toEqual({ outcome: "unavailable" });
      expect((await allClaims())[0]).toMatchObject({ status: "in_progress", lastCheckAt: null });
    }
  });

  it("writes one D1 batch per run, sends only GET to GitHub, and stays within 45 subrequests for four claims", async () => {
    const world = { ...defaultWorld(), commits: ["Fixes #11"], osv: [[]] };
    const { deps, grave, user, mock, budget } = await setup(world, ["ci", "bump", "vuln", "triage"]);
    const batch = vi.spyOn(deps.db, "batch");
    const result = await runVerification(deps, { soulId: user.id, graveId: grave.id });
    expect(result.outcome).toBe("ok");
    // One read batch and one write batch, then the ledger settles (one read, one write).
    expect(batch).toHaveBeenCalledTimes(4);
    for (const call of mock.calls) {
      const method = call.init?.method ?? "GET";
      if (call.url.includes("api.github.com")) expect(method).toBe("GET");
    }
    expect(budget.used).toBeLessThanOrEqual(45);
    expect((await allClaims()).every((c) => c.status === "verified")).toBe(true);
    // Phase 4: the four verified quests are in the XP ledger, and First Candle and Grave Digger are earned.
    const ledger = await db().select().from(xpEvents);
    expect(ledger.map((e) => e.kind)).toEqual(["quest", "quest", "quest", "quest"]);
    expect((await db().select().from(perksEarned)).map((p) => p.perkId).sort()).toEqual(["first-candle", "grave-digger"]);
  });

  it("stops the claims of a grave its maintainer revived, with no request to GitHub", async () => {
    const { deps, grave, user, mock } = await setup();
    await db().update(graves).set({ status: "revived" }).where(eq(graves.id, grave.id));
    expect(await runVerification(deps, { soulId: user.id, graveId: grave.id })).toMatchObject({ outcome: "ok", shipState: "locked" });
    expect(mock.calls).toHaveLength(0);
    expect((await allClaims()).every((c) => c.lastCheckAt === null)).toBe(true);
  });

  it("does nothing for a soul with no claims", async () => {
    const { deps, grave, user } = await setup(defaultWorld(), []);
    expect(await runVerification(deps, { soulId: user.id, graveId: grave.id })).toMatchObject({ outcome: "ok", shipState: "locked" });
    expect(deps.budget.used).toBe(1);
  });
});

describe("ship state, pull requests and risings", () => {
  const key = { soulId: 0, graveId: "" };
  const run = (s: Awaited<ReturnType<typeof setup>>, world: World, options?: { force?: boolean }) =>
    runVerification(makeVerifyDeps(world).deps, { ...key, soulId: s.user.id, graveId: s.grave.id }, options);

  it("moves ready, waiting, merged as the pull request opens and merges, and the grave stays listed and risen", async () => {
    const s = await setup();
    expect(await run(s, defaultWorld())).toMatchObject({ outcome: "ok", shipState: "ready", pullRequest: null });
    expect(await run(s, { ...defaultWorld(), pulls: [pull()] })).toMatchObject({ shipState: "waiting", pullRequest: { number: 3, state: "open" } });
    const merged = await run(s, { ...defaultWorld(), pulls: [pull({ state: "closed", merged_at: NOW.toISOString() })] });
    expect(merged).toMatchObject({ shipState: "merged", rising: { kind: "merged" } });
    const [rising] = await allRisings();
    expect(rising).toMatchObject({ kind: "merged", prNumber: 3, tierAtRising: "poltergeist" });
    const [grave] = await db().select().from(graves);
    expect(grave).toMatchObject({ status: "active", nextScanAt: null, score: 60 });
    const lastEvents = await eventsOf((await allClaims())[0]!.id);
    expect(lastEvents.at(-1)).toEqual(["pass", "pull request #3 merged: the grave rises"]);
    // A second run records no second rising.
    await run(s, { ...defaultWorld(), pulls: [pull({ state: "closed", merged_at: NOW.toISOString() })] });
    expect(await allRisings()).toHaveLength(1);
  });

  it("records no rising for a merged pull request while a claim is unverified, and says so once", async () => {
    const s = await setup({ ...defaultWorld(), checks: { runs: [{ name: "build", status: "completed", conclusion: "failure" }], statuses: [] } });
    const world = { ...defaultWorld(), checks: { runs: [{ name: "build", status: "completed", conclusion: "failure" }], statuses: [] }, pulls: [pull({ state: "closed", merged_at: NOW.toISOString() })] };
    const first = await run(s, world);
    expect(first).toMatchObject({ outcome: "ok", shipState: "locked" });
    expect(await allRisings()).toEqual([]);
    await run(s, world);
    const infos = (await eventsOf((await allClaims())[0]!.id)).filter(([k, t]) => k === "info" && String(t).startsWith("pull request #3 merged"));
    expect(infos).toHaveLength(1);
    expect(String(infos[0]![1])).toContain("Fix the failing build");
  });

  it("ignores a pull request created before the claim", async () => {
    const s = await setup();
    const old = pull({ created_at: new Date(CLAIMED_AT.getTime() - DAY).toISOString(), state: "closed", merged_at: NOW.toISOString() });
    expect(await run(s, { ...defaultWorld(), pulls: [old] })).toMatchObject({ shipState: "ready", pullRequest: null });
    expect(await allRisings()).toEqual([]);
  });

  it("ignores a pull request to another base branch or from another repository", async () => {
    const s = await setup();
    const other = [pull({ base: { ref: "dev" } }), pull({ number: 4, head: { repo: { full_name: "someone/kanban" } } })];
    expect(await run(s, { ...defaultWorld(), pulls: other })).toMatchObject({ shipState: "ready", pullRequest: null });
  });

  it("treats a closed unmerged pull request as none, with one info line", async () => {
    const s = await setup();
    const world = { ...defaultWorld(), pulls: [pull({ state: "closed" })] };
    expect(await run(s, world)).toMatchObject({ shipState: "ready", pullRequest: { state: "closed" } });
    await run(s, world);
    const closed = (await eventsOf((await allClaims())[0]!.id)).filter(([, t]) => String(t).includes("closed without merging"));
    expect(closed).toHaveLength(1);
  });

  it("keeps two souls' claims, ship states and risings independent", async () => {
    const a = await setup();
    const other = await soul("grace", 2002);
    await claimQuests(other.id, [a.ids.ci!, a.ids.bump!]);
    const merged = { ...defaultWorld(), pulls: [pull({ state: "closed", merged_at: NOW.toISOString() })] };
    await run(a, merged);
    const rising = await allRisings();
    expect(rising.map((r) => r.userId)).toEqual([a.user.id]);
    const graceClaims = (await allClaims()).filter((c) => c.userId === other.id);
    expect(graceClaims.every((c) => c.status === "in_progress" && c.lastCheckAt === null)).toBe(true);
  });
});

describe("a revived fork", () => {
  const key = (s: Awaited<ReturnType<typeof setup>>) => ({ soulId: s.user.id, graveId: s.grave.id });
  const release = { created_at: new Date(NOW.getTime() - DAY).toISOString(), draft: false };

  it("rises as fork when everything is verified, the fork's CI is green, it contains the branch and a release followed the claim", async () => {
    const s = await setup();
    const world = { ...defaultWorld(), releases: [release] };
    const result = await runVerification(makeVerifyDeps(world).deps, key(s));
    expect(result).toMatchObject({ shipState: "fork_risen", rising: { kind: "fork" } });
    expect(await allRisings()).toMatchObject([{ kind: "fork", prNumber: null, prUrl: null }]);
  });

  it("accepts the newest tag when there is no release", async () => {
    const s = await setup();
    const world = { ...defaultWorld(), tags: [{ commit: { sha: "t1" } }] };
    expect(await runVerification(makeVerifyDeps(world).deps, key(s))).toMatchObject({ rising: { kind: "fork" } });
  });

  it("records nothing and says so once while the fork's CI is pending", async () => {
    const s = await setup();
    const world = { ...defaultWorld(), releases: [release], forkDefaultChecks: { runs: [{ name: "build", status: "in_progress", conclusion: null }], statuses: [] } };
    await runVerification(makeVerifyDeps(world).deps, key(s));
    await runVerification(makeVerifyDeps(world).deps, key(s));
    expect(await allRisings()).toEqual([]);
    const infos = (await eventsOf((await allClaims())[0]!.id)).filter(([k, t]) => k === "info" && String(t).includes("still running"));
    expect(infos).toHaveLength(1);
  });

  it("records nothing when the fork's default branch lacks the branch's commits, or the CI fails, or there is no release", async () => {
    const s = await setup();
    await runVerification(makeVerifyDeps({ ...defaultWorld(), releases: [release], forkDefaultAheadBy: 2 }).deps, key(s));
    await runVerification(makeVerifyDeps({ ...defaultWorld(), releases: [release], forkDefaultChecks: { runs: [{ name: "x", status: "completed", conclusion: "failure" }], statuses: [] } }).deps, key(s));
    await runVerification(makeVerifyDeps(defaultWorld()).deps, key(s));
    expect(await allRisings()).toEqual([]);
  });

  it("upgrades a fork rising to merged, keeping its time", async () => {
    const s = await setup();
    await runVerification(makeVerifyDeps({ ...defaultWorld(), releases: [release] }).deps, key(s));
    const [forkRising] = await allRisings();
    const later = makeVerifyDeps({ ...defaultWorld(), pulls: [pull({ state: "closed", merged_at: NOW.toISOString() })] });
    later.deps.now = () => new Date(NOW.getTime() + DAY);
    expect(await runVerification(later.deps, key(s))).toMatchObject({ shipState: "merged", rising: { kind: "merged" } });
    const rows = await allRisings();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "merged", prNumber: 3 });
    expect(rows[0]!.risenAt.getTime()).toBe(forkRising!.risenAt.getTime());
  });
});

