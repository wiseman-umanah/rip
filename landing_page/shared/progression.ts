import { z } from "zod";

import { RISING_XP_FORK, RISING_XP_MERGED } from "./quest-xp";
import { TierSchema } from "./grave";
import type { Tier } from "./tier";

/*
 * Phase 4: levels, ranks, perks and streaks. Pure rules over the XP ledger, shared by the Worker (which
 * stores the results) and the frontend (which only displays them). Every number lives here once.
 */

export const PERK_IDS = ["first-candle", "grave-digger", "first-light", "banshee-hushed", "midnight-shift", "spirit-guide"] as const;
export const PerkIdSchema = z.enum(PERK_IDS);
export type PerkId = z.infer<typeof PerkIdSchema>;

export const PERK_NAMES: Record<PerkId, string> = {
  "first-candle": "First Candle",
  "grave-digger": "Grave Digger",
  "first-light": "First Light",
  "banshee-hushed": "Banshee Hushed",
  "midnight-shift": "Midnight Shift",
  "spirit-guide": "Spirit Guide",
};

/* ------------------------------------------------------------- the ledger */

export const XP_EVENT_KINDS = ["quest", "rising_fork", "rising_merged", "rising_upgrade"] as const;
export type XpEventKind = (typeof XP_EVENT_KINDS)[number];

/** One row of the ledger, as the rules see it. */
export type LedgerEvent = { kind: XpEventKind; graveId: string; tier: Tier | null; amount: number; at: Date };

/** What a rising earns. A fork that is later merged earns the difference as a `rising_upgrade`. */
export const RISING_UPGRADE_XP = RISING_XP_MERGED - RISING_XP_FORK;

/* ----------------------------------------------------------------- levels */

/** XP needed to reach `level` (1-based): 0, 100, 300, 600, 1000, 1500, … */
export const levelFloor = (level: number): number => 50 * level * (level - 1);

/** Ranks, by the first level that holds them. */
export const RANKS: ReadonlyArray<{ from: number; name: string }> = [
  { from: 1, name: "Wandering Soul" },
  { from: 2, name: "Restless Spirit" },
  { from: 3, name: "Lantern Bearer" },
  { from: 5, name: "Grave Warden" },
  { from: 8, name: "Bone Whisperer" },
  { from: 12, name: "Revenant" },
];

export const rankFor = (level: number): string => [...RANKS].reverse().find((r) => level >= r.from)!.name;

export type LevelInfo = { level: number; rank: string; nextRank: string | null; floor: number; next: number };

export function levelFor(xp: number): LevelInfo {
  const total = Math.max(0, Math.floor(xp));
  let level = 1;
  while (levelFloor(level + 1) <= total) level += 1;
  const rank = rankFor(level);
  const nextRank = RANKS.find((r) => r.from > level)?.name ?? null;
  return { level, rank, nextRank, floor: levelFloor(level), next: levelFloor(level + 1) };
}

/* ------------------------------------------------------------ local time */

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
    } catch {
      f = formatter("UTC");
    }
    formatters.set(timeZone, f);
  }
  return f;
}

/** The calendar date (YYYY-MM-DD) and hour (0–23) of `at` on the clock of `timeZone`; UTC for an unknown zone. */
export function localParts(at: Date, timeZone: string): { date: string; hour: number } {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(at).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number.parseInt(parts.hour ?? "0", 10) % 24 };
}

export const localDate = (at: Date, timeZone: string) => localParts(at, timeZone).date;

/** A YYYY-MM-DD date moved by `days`. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Midnight Shift: 00:00 up to (not including) 05:00 on the soul's own clock. */
export const isMidnightShift = (at: Date, timeZone: string) => localParts(at, timeZone).hour < 5;

/* ---------------------------------------------------------------- streaks */

export type Streak = { current: number; longest: number; atRisk: boolean };

/**
 * Consecutive days (on the soul's clock) with at least one verified quest. The current streak ends today,
 * or yesterday if nothing is verified yet today: it is still alive then, but `atRisk`.
 */
export function streakFrom(days: Iterable<string>, today: string): Streak {
  const set = new Set(days);
  const sorted = [...set].filter((d) => d <= today).sort();
  let longest = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of sorted) {
    run = prev !== null && addDays(prev, 1) === d ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = d;
  }
  const yesterday = addDays(today, -1);
  const end = set.has(today) ? today : set.has(yesterday) ? yesterday : null;
  let current = 0;
  for (let d = end; d !== null && set.has(d); d = addDays(d, -1)) current += 1;
  return { current, longest, atRisk: current > 0 && !set.has(today) };
}

/* ------------------------------------------------------------------ perks */

export type EarnedPerk = { id: PerkId; earnedAt: Date };

/**
 * The six perk rules from product.md over the ledger, each with the time of the event that earned it. A revived
 * fork counts as a rising; a later merge of the same grave (`rising_upgrade`) is not a second one.
 */
export function perksFrom(events: readonly LedgerEvent[], timeZone: string): EarnedPerk[] {
  const sorted = [...events].sort((a, b) => a.at.getTime() - b.at.getTime());
  const quests = sorted.filter((e) => e.kind === "quest");
  const seen = new Set<string>();
  const risings = sorted.filter((e) => (e.kind === "rising_fork" || e.kind === "rising_merged") && !seen.has(e.graveId) && seen.add(e.graveId));
  const out: EarnedPerk[] = [];
  const add = (id: PerkId, e: LedgerEvent | undefined) => e && out.push({ id, earnedAt: e.at });
  add("first-candle", quests[0]);
  add("grave-digger", quests[2]);
  add("first-light", risings[0]);
  add(
    "banshee-hushed",
    sorted.find((e) => e.kind !== "quest" && e.tier === "banshee"),
  );
  add(
    "midnight-shift",
    quests.find((e) => isMidnightShift(e.at, timeZone)),
  );
  add("spirit-guide", risings[2]);
  return out;
}

/* ---------------------------------------------------------- API responses */

const Timestamp = z.iso.datetime();
const LocalDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** How many days the activity grid covers (53 weeks). */
export const ACTIVITY_DAYS = 371;

export const ProfileResponseSchema = z.object({
  xp: z.number().int().nonnegative(),
  level: z.object({
    level: z.number().int().positive(),
    rank: z.string(),
    nextRank: z.string().nullable(),
    floor: z.number().int().nonnegative(),
    next: z.number().int().positive(),
  }),
  questsFixed: z.number().int().nonnegative(),
  gravesRisen: z.number().int().nonnegative(),
  streak: z.object({ current: z.number().int().nonnegative(), longest: z.number().int().nonnegative(), atRisk: z.boolean() }),
  // "Today" on the soul's own clock, so the grid lines up with their nights, not UTC's.
  today: LocalDate,
  activity: z.array(z.object({ date: LocalDate, count: z.number().int().positive() })),
  perks: z.array(z.object({ id: PerkIdSchema, earnedAt: Timestamp })),
  tending: z.array(
    z.object({
      graveId: z.string(),
      verified: z.number().int().nonnegative(),
      inProgress: z.number().int().nonnegative(),
      risen: z.boolean(),
    }),
  ),
  risings: z.array(z.object({ graveId: z.string(), kind: z.enum(["merged", "fork"]), tier: TierSchema, at: Timestamp })),
});
export type ProfileResponse = z.infer<typeof ProfileResponseSchema>;

export const NOTIFICATION_KINDS = ["banshee", "candle", "merged", "risen", "perk", "streak"] as const;
export const NotificationKindSchema = z.enum(NOTIFICATION_KINDS);
export type NotificationKind = z.infer<typeof NotificationKindSchema>;

export const NotificationSchema = z.object({
  id: z.number().int().positive(),
  kind: NotificationKindSchema,
  graveId: z.string().nullable(),
  title: z.string(),
  body: z.string(),
  createdAt: Timestamp,
  read: z.boolean(),
});
export type Notification = z.infer<typeof NotificationSchema>;

export const NotificationsResponseSchema = z.object({ notifications: z.array(NotificationSchema), unread: z.number().int().nonnegative() });
export type NotificationsResponse = z.infer<typeof NotificationsResponseSchema>;

/** Mark read: the given ids, or everything up to and including `upTo`. */
export const MarkReadBodySchema = z.union([
  z.object({ ids: z.array(z.number().int().positive()).min(1).max(100) }).strict(),
  z.object({ upTo: z.number().int().positive() }).strict(),
]);
