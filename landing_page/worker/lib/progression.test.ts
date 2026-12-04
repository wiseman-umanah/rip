import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { claims, graves, notifications, perksEarned, risings, users, xpEvents } from "../db/schema";
import { NOW, DAY, db, insertGrave, resetScanTables } from "../test/scan-fixtures";
import { claimQuests, seedGraveWithQuests, soul } from "../test/verify-fixtures";
import { buildProfile, listNotifications, markRead, notifyCandle, notifyStreaksAtRisk, pruneNotificationsStatement, settleProgress } from "./progression";

beforeEach(resetScanTables);

async function verify(claimId: number, at: Date) {
  await db().update(claims).set({ status: "verified", verifiedAt: at }).where(eq(claims.id, claimId));
}

async function rise(userId: number, graveId: string, kind: "merged" | "fork", tier = "restless", at = NOW) {
  await db().insert(risings).values({ graveId, userId, kind, tierAtRising: tier, risenAt: at });
}

const ledger = (userId: number) => db().select().from(xpEvents).where(eq(xpEvents.userId, userId));
const notes = (userId: number) => db().select().from(notifications).where(eq(notifications.userId, userId));

describe("settleProgress", () => {
  it("writes one ledger row per verified quest at its verification time, once", async () => {
    const { ids } = await seedGraveWithQuests(["ci", "bump"]);
    const user = await soul();
    const [a, b] = await claimQuests(user.id, [ids.ci!, ids.bump!]);
    await verify(a!.id, new Date(NOW.getTime() - DAY));
    expect(await settleProgress(db(), user.id, "UTC", NOW)).toEqual({ changed: true });
    expect(await settleProgress(db(), user.id, "UTC", NOW)).toEqual({ changed: false });
    const rows = await ledger(user.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "quest", source: `quest:${ids.ci}`, amount: 24, createdAt: new Date(NOW.getTime() - DAY) });
    // The in-progress claim earns nothing yet.
    expect(rows.some((r) => r.questId === b!.questId)).toBe(false);
  });

  it("stores First Candle with a notification, and never twice", async () => {
    const { ids } = await seedGraveWithQuests(["ci"]);
    const user = await soul();
    const [a] = await claimQuests(user.id, [ids.ci!]);
    await verify(a!.id, NOW);
    await settleProgress(db(), user.id, "UTC", NOW);
    await settleProgress(db(), user.id, "UTC", NOW);
    expect((await db().select().from(perksEarned)).map((p) => p.perkId)).toEqual(["first-candle"]);
    const n = await notes(user.id);
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ kind: "perk", title: "Perk unlocked: First Candle", readAt: null });
  });

  it("a fork rising earns 50, a later merge earns the other 50 once, with a notice each", async () => {
    const { grave } = await seedGraveWithQuests(["ci"]);
    const user = await soul();
    await rise(user.id, grave.id, "fork");
    await settleProgress(db(), user.id, "UTC", NOW);
    await db().update(risings).set({ kind: "merged" }).where(eq(risings.userId, user.id));
    await settleProgress(db(), user.id, "UTC", NOW);
    await settleProgress(db(), user.id, "UTC", NOW);
    const rows = await ledger(user.id);
    expect(rows.map((r) => [r.kind, r.amount])).toEqual([
      ["rising_fork", 50],
      ["rising_upgrade", 50],
    ]);
    const kinds = (await notes(user.id)).map((n) => n.kind).sort();
    expect(kinds).toEqual(["merged", "perk", "risen"]);
  });

  it("a merged rising straight away is one row worth 100, and a banshee tier earns Banshee Hushed", async () => {
    const { grave } = await seedGraveWithQuests(["ci"]);
    const user = await soul();
    await rise(user.id, grave.id, "merged", "banshee");
    await settleProgress(db(), user.id, "UTC", NOW);
    expect((await ledger(user.id)).map((r) => [r.kind, r.amount, r.tier])).toEqual([["rising_merged", 100, "banshee"]]);
    expect((await db().select().from(perksEarned)).map((p) => p.perkId).sort()).toEqual(["banshee-hushed", "first-light"]);
  });

  it("keeps earned XP when the grave is later removed", async () => {
    const { grave, ids } = await seedGraveWithQuests(["ci"]);
    const user = await soul();
    const [a] = await claimQuests(user.id, [ids.ci!]);
    await verify(a!.id, NOW);
    await settleProgress(db(), user.id, "UTC", NOW);
    await db().delete(graves).where(eq(graves.id, grave.id));
    expect(await ledger(user.id)).toHaveLength(1);
  });

  it("forgets everything when the soul is deleted", async () => {
    const { ids } = await seedGraveWithQuests(["ci"]);
    const user = await soul();
    const [a] = await claimQuests(user.id, [ids.ci!]);
    await verify(a!.id, NOW);
    await settleProgress(db(), user.id, "UTC", NOW);
    await db().delete(users).where(eq(users.id, user.id));
    expect(await db().select().from(xpEvents)).toHaveLength(0);
    expect(await db().select().from(perksEarned)).toHaveLength(0);
    expect(await db().select().from(notifications)).toHaveLength(0);
  });
});

describe("buildProfile", () => {
  it("sums XP, levels, streak and activity on the soul's clock", async () => {
    const { grave, ids } = await seedGraveWithQuests(["ci", "bump", "vuln", "triage"]);
    const user = await soul();
    const rows = await claimQuests(user.id, [ids.ci!, ids.bump!, ids.vuln!, ids.triage!]);
    // NOW is 2026-12-04 12:00 UTC. Two quests yesterday, one the day before; the fourth still open.
    await verify(rows[0]!.id, new Date("2026-12-03T10:00:00Z"));
    await verify(rows[1]!.id, new Date("2026-12-03T11:00:00Z"));
    await verify(rows[2]!.id, new Date("2026-12-02T09:00:00Z"));
    await rise(user.id, grave.id, "merged");
    const p = await buildProfile(db(), { id: user.id, timezone: "UTC" }, NOW);
    expect(p.xp).toBe(3 * 24 + 100);
    expect(p.level).toMatchObject({ level: 2, rank: "Restless Spirit", floor: 100, next: 300 });
    expect(p.questsFixed).toBe(3);
    expect(p.gravesRisen).toBe(1);
    expect(p.streak).toEqual({ current: 2, longest: 2, atRisk: true });
    expect(p.today).toBe("2026-12-04");
    expect(p.activity).toEqual([
      { date: "2026-12-02", count: 1 },
      { date: "2026-12-03", count: 2 },
    ]);
    expect(p.tending).toEqual([{ graveId: grave.id, verified: 3, inProgress: 1, risen: true }]);
    expect(p.perks.map((x) => x.id)).toEqual(["first-candle", "grave-digger", "first-light"]);
  });

  it("is empty for a new soul (no sample baseline)", async () => {
    const user = await soul();
    const p = await buildProfile(db(), { id: user.id, timezone: "UTC" }, NOW);
    expect(p).toMatchObject({ xp: 0, questsFixed: 0, gravesRisen: 0, activity: [], perks: [], tending: [], streak: { current: 0, longest: 0, atRisk: false } });
  });
});

describe("notifications", () => {
  it("lists newest first with the unread count, and marks read only the soul's own", async () => {
    const a = await soul("ada", 1);
    const b = await soul("bo", 2);
    const row = (userId: number, key: string, at: Date) => ({ userId, kind: "streak", dedupeKey: key, graveId: null, title: key, body: "b", createdAt: at });
    await db()
      .insert(notifications)
      .values([row(a.id, "one", new Date(NOW.getTime() - 2000)), row(a.id, "two", new Date(NOW.getTime() - 1000)), row(b.id, "other", NOW)]);
    const list = await listNotifications(db(), a.id);
    expect(list.notifications.map((n) => n.title)).toEqual(["two", "one"]);
    expect(list.unread).toBe(2);
    const bId = (await notes(b.id))[0]!.id;
    await markRead(db(), a.id, { ids: [list.notifications[1]!.id, bId] }, NOW);
    expect((await listNotifications(db(), a.id)).unread).toBe(1);
    expect((await listNotifications(db(), b.id)).unread).toBe(1);
    await markRead(db(), a.id, { upTo: list.notifications[0]!.id }, NOW);
    expect((await listNotifications(db(), a.id)).unread).toBe(0);
  });

  it("a candle tells the burier and the souls already digging, not the newcomer, once", async () => {
    const { grave, ids } = await seedGraveWithQuests(["ci"]);
    const burier = await soul("burier", 10);
    const digger = await soul("digger", 11);
    const newcomer = await soul("newcomer", 12);
    await db().update(graves).set({ buriedByUserId: burier.id }).where(eq(graves.id, grave.id));
    await claimQuests(digger.id, [ids.ci!]);
    const g = { ...grave, buriedByUserId: burier.id };
    await notifyCandle(db(), g, newcomer.id, NOW);
    await notifyCandle(db(), g, newcomer.id, NOW);
    expect((await notes(burier.id)).map((n) => n.title)).toEqual(["A candle was lit for kanban"]);
    expect(await notes(digger.id)).toHaveLength(1);
    expect(await notes(newcomer.id)).toHaveLength(0);
  });

  it("warns once in the evening when a streak is alive from yesterday and nothing is verified today", async () => {
    await insertGrave({ status: "active" });
    const lagos = await soul("ada", 1);
    await db().update(users).set({ timezone: "Africa/Lagos" }).where(eq(users.id, lagos.id));
    const quest = (userId: number, at: string, n: number) => ({ userId, kind: "quest", source: `quest:${n}`, graveId: "g", amount: 24, createdAt: new Date(at) });
    await db().insert(xpEvents).values([quest(lagos.id, "2026-12-02T10:00:00Z", 1), quest(lagos.id, "2026-12-03T10:00:00Z", 2)]);
    // 16:00 UTC is 17:00 in Lagos: too early.
    expect(await notifyStreaksAtRisk(db(), new Date("2026-12-04T16:00:00Z"))).toBe(0);
    // 18:30 UTC is 19:30 in Lagos.
    expect(await notifyStreaksAtRisk(db(), new Date("2026-12-04T18:30:00Z"))).toBe(1);
    await notifyStreaksAtRisk(db(), new Date("2026-12-04T19:30:00Z"));
    const n = await notes(lagos.id);
    expect(n).toHaveLength(1);
    expect(n[0]!.body).toContain("2 nights in a row");
  });

  it("does not warn when a quest was verified today", async () => {
    const user = await soul();
    await db().insert(xpEvents).values([
      { userId: user.id, kind: "quest", source: "quest:1", graveId: "g", amount: 24, createdAt: new Date("2026-12-03T10:00:00Z") },
      { userId: user.id, kind: "quest", source: "quest:2", graveId: "g", amount: 24, createdAt: new Date("2026-12-04T10:00:00Z") },
    ]);
    expect(await notifyStreaksAtRisk(db(), new Date("2026-12-04T20:00:00Z"))).toBe(0);
  });

  it("prunes notifications older than 90 days", async () => {
    const user = await soul();
    await db()
      .insert(notifications)
      .values([
        { userId: user.id, kind: "streak", dedupeKey: "old", title: "t", body: "b", createdAt: new Date(NOW.getTime() - 91 * DAY) },
        { userId: user.id, kind: "streak", dedupeKey: "new", title: "t", body: "b", createdAt: NOW },
      ]);
    await pruneNotificationsStatement(db(), NOW);
    expect((await notes(user.id)).map((n) => n.dedupeKey)).toEqual(["new"]);
  });
});
