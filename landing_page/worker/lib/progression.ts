import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import {
  ACTIVITY_DAYS,
  addDays,
  levelFor,
  localDate,
  localParts,
  PERK_NAMES,
  perksFrom,
  RISING_UPGRADE_XP,
  streakFrom,
  type LedgerEvent,
  type NotificationKind,
  type NotificationsResponse,
  type PerkId,
  type ProfileResponse,
  type XpEventKind,
} from "../../shared/progression";
import { QUEST_XP, RISING_XP_FORK, RISING_XP_MERGED } from "../../shared/quest-xp";
import { TIER_BANDS, type Tier } from "../../shared/tier";
import type { Db } from "../db/client";
import { claims, graves, notifications, perksEarned, quests, risings, users, xpEvents } from "../db/schema";

/*
 * Phase 4. The XP ledger (`xp_events`) is the single source for XP, levels, quests fixed, graves risen, streaks,
 * the activity grid and perks. `settleProgress` brings it up to date from what verification recorded (verified
 * claims and risings), stores newly earned perks, and writes the notifications those changes deserve. It is
 * idempotent: every row it writes has a unique key, so running it twice changes nothing.
 */

export type NewNotification = {
  userId: number;
  kind: NotificationKind;
  dedupeKey: string;
  graveId: string | null;
  title: string;
  body: string;
  createdAt: Date;
};

/** The insert for some notifications; a notice already written (same user and key) is skipped. */
export function notifyStatement(db: Db, rows: NewNotification[]) {
  return db
    .insert(notifications)
    .values(rows.map((r) => ({ ...r, title: r.title.slice(0, 120), body: r.body.slice(0, 240) })))
    .onConflictDoNothing();
}

const asTier = (value: string | null): Tier | null => (value && (TIER_BANDS as readonly string[]).includes(value) ? (value as Tier) : null);

const toLedger = (r: typeof xpEvents.$inferSelect): LedgerEvent => ({
  kind: r.kind as XpEventKind,
  graveId: r.graveId,
  tier: asTier(r.tier),
  amount: r.amount,
  at: r.createdAt,
});

/** Statements that settle one soul. Two D1 calls at most: one read, one write batch (only when something is new). */
export async function settleProgress(db: Db, userId: number, timeZone: string, now: Date): Promise<{ changed: boolean }> {
  const [verified, risen, ledger, perks] = await db.batch([
    db
      .select({ questId: claims.questId, graveId: quests.graveId, xp: quests.xp, verifiedAt: claims.verifiedAt })
      .from(claims)
      .innerJoin(quests, eq(claims.questId, quests.id))
      .where(and(eq(claims.userId, userId), eq(claims.status, "verified"))),
    db
      .select({ graveId: risings.graveId, kind: risings.kind, tier: risings.tierAtRising, at: risings.risenAt, name: graves.name, prUrl: risings.prUrl })
      .from(risings)
      .innerJoin(graves, eq(risings.graveId, graves.id))
      .where(eq(risings.userId, userId)),
    db.select().from(xpEvents).where(eq(xpEvents.userId, userId)),
    db.select({ perkId: perksEarned.perkId }).from(perksEarned).where(eq(perksEarned.userId, userId)),
  ]);

  const sources = new Map(ledger.map((e) => [e.source, e]));
  const fresh: Array<typeof xpEvents.$inferInsert> = [];
  const notes: NewNotification[] = [];

  for (const v of verified) {
    const source = `quest:${v.questId}`;
    if (sources.has(source)) continue;
    fresh.push({ userId, kind: "quest", source, graveId: v.graveId, questId: v.questId, tier: null, amount: v.xp > 0 ? v.xp : QUEST_XP, createdAt: v.verifiedAt ?? now });
  }

  for (const r of risen) {
    const tier = asTier(r.tier) ?? "whisper";
    const first = sources.get(`rising:${r.graveId}`);
    if (!first) {
      const merged = r.kind === "merged";
      fresh.push({
        userId,
        kind: merged ? "rising_merged" : "rising_fork",
        source: `rising:${r.graveId}`,
        graveId: r.graveId,
        questId: null,
        tier,
        amount: merged ? RISING_XP_MERGED : RISING_XP_FORK,
        createdAt: r.at,
      });
      notes.push(
        merged
          ? {
              userId,
              kind: "merged",
              dedupeKey: `merged:${r.graveId}`,
              graveId: r.graveId,
              title: `${r.name} has risen`,
              body: `Your pull request was merged upstream. +${RISING_XP_MERGED} XP.`,
              createdAt: now,
            }
          : {
              userId,
              kind: "risen",
              dedupeKey: `risen:${r.graveId}`,
              graveId: r.graveId,
              title: `${r.name} rises in your fork`,
              body: `Every quest verified, CI green, a release tagged. +${RISING_XP_FORK} XP.`,
              createdAt: now,
            },
      );
    } else if (r.kind === "merged" && first.kind === "rising_fork" && !sources.has(`rising-merged:${r.graveId}`)) {
      // A revived fork that was later merged upstream earns the rest of the full reward.
      fresh.push({ userId, kind: "rising_upgrade", source: `rising-merged:${r.graveId}`, graveId: r.graveId, questId: null, tier, amount: RISING_UPGRADE_XP, createdAt: now });
      notes.push({
        userId,
        kind: "merged",
        dedupeKey: `merged:${r.graveId}`,
        graveId: r.graveId,
        title: `${r.name} has risen upstream`,
        body: `Your pull request was merged. +${RISING_UPGRADE_XP} XP on top of the fork.`,
        createdAt: now,
      });
    }
  }

  const all = [...ledger.map(toLedger), ...fresh.map((f) => toLedger({ id: 0, questId: null, tier: null, ...f } as typeof xpEvents.$inferSelect))];
  const held = new Set(perks.map((p) => p.perkId));
  const newPerks = perksFrom(all, timeZone).filter((p) => !held.has(p.id));
  for (const p of newPerks) {
    notes.push({
      userId,
      kind: "perk",
      dedupeKey: `perk:${p.id}`,
      graveId: null,
      title: `Perk unlocked: ${PERK_NAMES[p.id]}`,
      body: perkBody(p.id),
      createdAt: now,
    });
  }

  if (fresh.length === 0 && newPerks.length === 0) return { changed: false };
  const statements = [
    ...(fresh.length > 0 ? [db.insert(xpEvents).values(fresh).onConflictDoNothing()] : []),
    ...(newPerks.length > 0 ? [db.insert(perksEarned).values(newPerks.map((p) => ({ userId, perkId: p.id, earnedAt: p.earnedAt }))).onConflictDoNothing()] : []),
    ...(notes.length > 0 ? [notifyStatement(db, notes)] : []),
  ];
  await db.batch(statements as unknown as Parameters<typeof db.batch>[0]);
  return { changed: true };
}

function perkBody(id: PerkId): string {
  switch (id) {
    case "first-candle":
      return "Your first quest is verified. The graveyard noticed.";
    case "grave-digger":
      return "Three quests verified. Your shovel knows the way now.";
    case "first-light":
      return "Your first grave has risen.";
    case "banshee-hushed":
      return "You raised a banshee-tier grave. The wailing stopped.";
    case "midnight-shift":
      return "A quest finished between midnight and five. The candle burned late.";
    case "spirit-guide":
      return "Three graves risen. The lost follow your light.";
  }
}

/* ----------------------------------------------------------------- profile */

/** The soul's whole profile, from the ledger. Settles first so it is never behind verification. */
export async function buildProfile(db: Db, user: { id: number; timezone: string }, now: Date): Promise<ProfileResponse> {
  await settleProgress(db, user.id, user.timezone, now);
  const [ledger, perks, claimRows, risingRows] = await db.batch([
    db.select().from(xpEvents).where(eq(xpEvents.userId, user.id)).orderBy(asc(xpEvents.createdAt)),
    db.select().from(perksEarned).where(eq(perksEarned.userId, user.id)).orderBy(asc(perksEarned.earnedAt)),
    db
      .select({ graveId: quests.graveId, status: claims.status, at: claims.claimedAt })
      .from(claims)
      .innerJoin(quests, eq(claims.questId, quests.id))
      .where(and(eq(claims.userId, user.id), ne(claims.status, "abandoned"))),
    db.select().from(risings).where(eq(risings.userId, user.id)).orderBy(asc(risings.risenAt)),
  ]);

  const xp = ledger.reduce((n, e) => n + e.amount, 0);
  const questEvents = ledger.filter((e) => e.kind === "quest");
  const today = localDate(now, user.timezone);
  const first = addDays(today, -(ACTIVITY_DAYS - 1));
  const counts = new Map<string, number>();
  const days = new Set<string>();
  for (const e of questEvents) {
    const d = localDate(e.createdAt, user.timezone);
    days.add(d);
    if (d >= first && d <= today) counts.set(d, (counts.get(d) ?? 0) + 1);
  }

  // Graves this soul is tending: quests taken, verified, or risen. Most recent first.
  const tending = new Map<string, { graveId: string; verified: number; inProgress: number; risen: boolean; last: number }>();
  const touch = (graveId: string, at: Date) => {
    const t = tending.get(graveId) ?? { graveId, verified: 0, inProgress: 0, risen: false, last: 0 };
    t.last = Math.max(t.last, at.getTime());
    tending.set(graveId, t);
    return t;
  };
  for (const c of claimRows) {
    const t = touch(c.graveId, c.at);
    if (c.status === "verified") t.verified += 1;
    else t.inProgress += 1;
  }
  for (const r of risingRows) touch(r.graveId, r.risenAt).risen = true;

  return {
    xp,
    level: levelFor(xp),
    questsFixed: questEvents.length,
    gravesRisen: new Set(ledger.filter((e) => e.kind === "rising_fork" || e.kind === "rising_merged").map((e) => e.graveId)).size,
    streak: streakFrom(days, today),
    today,
    activity: [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([date, count]) => ({ date, count })),
    perks: perks.map((p) => ({ id: p.perkId as PerkId, earnedAt: p.earnedAt.toISOString() })),
    tending: [...tending.values()]
      .sort((a, b) => b.last - a.last)
      .map((t) => ({ graveId: t.graveId, verified: t.verified, inProgress: t.inProgress, risen: t.risen })),
    risings: risingRows.map((r) => ({
      graveId: r.graveId,
      kind: r.kind === "merged" ? ("merged" as const) : ("fork" as const),
      tier: asTier(r.tierAtRising) ?? "whisper",
      at: r.risenAt.toISOString(),
    })),
  };
}

/* ----------------------------------------------------------- notifications */

export const NOTIFICATION_PAGE = 30;
export const NOTIFICATION_RETENTION_DAYS = 90;

export async function listNotifications(db: Db, userId: number): Promise<NotificationsResponse> {
  const [rows, unread] = await db.batch([
    db.select().from(notifications).where(eq(notifications.userId, userId)).orderBy(desc(notifications.createdAt), desc(notifications.id)).limit(NOTIFICATION_PAGE),
    db
      .select({ n: sql<number>`count(*)` })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt))),
  ]);
  return {
    notifications: rows.map((r) => ({
      id: r.id,
      kind: r.kind as NotificationKind,
      graveId: r.graveId,
      title: r.title,
      body: r.body,
      createdAt: r.createdAt.toISOString(),
      read: r.readAt !== null,
    })),
    unread: Number(unread[0]?.n ?? 0),
  };
}

export async function markRead(db: Db, userId: number, target: { ids: number[] } | { upTo: number }, now: Date): Promise<void> {
  const which = "ids" in target ? inArray(notifications.id, target.ids) : lte(notifications.id, target.upTo);
  await db
    .update(notifications)
    .set({ readAt: now })
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt), which));
}

/* --------------------------------------------------------------- producers */

/**
 * "A candle was lit": another soul took their first quest on a grave. Tells whoever buried the grave and the souls
 * already working on it, once per newcomer and grave.
 */
export async function notifyCandle(db: Db, grave: { id: string; name: string; buriedByUserId: number | null }, claimerId: number, now: Date) {
  const workers = await db
    .selectDistinct({ userId: claims.userId })
    .from(claims)
    .innerJoin(quests, eq(claims.questId, quests.id))
    .where(and(eq(quests.graveId, grave.id), eq(claims.status, "in_progress"), ne(claims.userId, claimerId)));
  const recipients = new Set(workers.map((w) => w.userId));
  if (grave.buriedByUserId !== null && grave.buriedByUserId !== claimerId) recipients.add(grave.buriedByUserId);
  if (recipients.size === 0) return;
  await notifyStatement(
    db,
    [...recipients].map((userId) => ({
      userId,
      kind: "candle" as const,
      dedupeKey: `candle:${grave.id}:${claimerId}`,
      graveId: grave.id,
      title: `A candle was lit for ${grave.name}`,
      body: "Another soul started a quest on this grave.",
      createdAt: now,
    })),
  );
}

/** "A banshee wails": a rescan found more open issues on a grave someone is working on. */
export function bansheeStatement(
  db: Db,
  grave: { id: string; name: string },
  recipients: number[],
  added: number,
  now: Date,
) {
  return notifyStatement(
    db,
    recipients.map((userId) => ({
      userId,
      kind: "banshee" as const,
      dedupeKey: `banshee:${grave.id}:${now.toISOString().slice(0, 10)}`,
      graveId: grave.id,
      title: `A banshee wails in ${grave.name}`,
      body: `${added} more open issue${added === 1 ? "" : "s"} since the last look. It's getting louder.`,
      createdAt: now,
    })),
  );
}

/** Souls with a quest in progress on the grave, and whoever buried it. */
export function watchersQuery(db: Db, graveId: string) {
  return db
    .selectDistinct({ userId: claims.userId })
    .from(claims)
    .innerJoin(quests, eq(claims.questId, quests.id))
    .where(and(eq(quests.graveId, graveId), eq(claims.status, "in_progress")));
}

/** The hour of the day after which a live streak with nothing verified yet today counts as at risk. */
export const STREAK_WARNING_HOUR = 18;

/**
 * "Your streak is at risk": souls whose streak is alive from yesterday, with nothing verified today and the
 * evening come on their own clock. One read and at most one write; a notice is written once per local day.
 */
export async function notifyStreaksAtRisk(db: Db, now: Date): Promise<number> {
  const since = new Date(now.getTime() - 400 * 86_400_000);
  const recent = new Date(now.getTime() - 2 * 86_400_000);
  const rows = await db
    .select({ userId: xpEvents.userId, at: xpEvents.createdAt, timezone: users.timezone })
    .from(xpEvents)
    .innerJoin(users, eq(xpEvents.userId, users.id))
    .where(
      and(
        eq(xpEvents.kind, "quest"),
        gte(xpEvents.createdAt, since),
        inArray(
          xpEvents.userId,
          db.selectDistinct({ id: xpEvents.userId }).from(xpEvents).where(and(eq(xpEvents.kind, "quest"), gte(xpEvents.createdAt, recent))),
        ),
      ),
    );
  const byUser = new Map<number, { timezone: string; days: Set<string> }>();
  for (const r of rows) {
    const u = byUser.get(r.userId) ?? { timezone: r.timezone, days: new Set<string>() };
    u.days.add(localDate(r.at, r.timezone));
    byUser.set(r.userId, u);
  }
  const notes: NewNotification[] = [];
  for (const [userId, u] of byUser) {
    const { date: today, hour } = localParts(now, u.timezone);
    if (hour < STREAK_WARNING_HOUR) continue;
    const s = streakFrom(u.days, today);
    if (!s.atRisk) continue;
    notes.push({
      userId,
      kind: "streak",
      dedupeKey: `streak:${today}`,
      graveId: null,
      title: "Your streak is at risk",
      body: `${s.current} night${s.current === 1 ? "" : "s"} in a row. Verify a quest before midnight or the candle goes out.`,
      createdAt: now,
    });
  }
  if (notes.length > 0) await notifyStatement(db, notes);
  return notes.length;
}

export function pruneNotificationsStatement(db: Db, now: Date) {
  return db.delete(notifications).where(lte(notifications.createdAt, new Date(now.getTime() - NOTIFICATION_RETENTION_DAYS * 86_400_000)));
}
