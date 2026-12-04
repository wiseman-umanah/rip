import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  addDays,
  isMidnightShift,
  levelFloor,
  levelFor,
  localDate,
  MarkReadBodySchema,
  perksFrom,
  RANKS,
  streakFrom,
  type LedgerEvent,
} from "./progression";

const quest = (iso: string, graveId = "a--b"): LedgerEvent => ({ kind: "quest", graveId, tier: null, amount: 24, at: new Date(iso) });
const rising = (iso: string, graveId: string, kind: LedgerEvent["kind"] = "rising_merged", tier: LedgerEvent["tier"] = "restless"): LedgerEvent => ({
  kind,
  graveId,
  tier,
  amount: 100,
  at: new Date(iso),
});

describe("levels and ranks", () => {
  it("has the documented floors and starts every soul as a Wandering Soul", () => {
    expect([1, 2, 3, 4, 5].map(levelFloor)).toEqual([0, 100, 300, 600, 1000]);
    expect(levelFor(0)).toEqual({ level: 1, rank: "Wandering Soul", nextRank: "Restless Spirit", floor: 0, next: 100 });
  });

  it("moves up exactly at each floor", () => {
    expect(levelFor(99).level).toBe(1);
    expect(levelFor(100)).toMatchObject({ level: 2, rank: "Restless Spirit", nextRank: "Lantern Bearer" });
    expect(levelFor(300).rank).toBe("Lantern Bearer");
    expect(levelFor(levelFloor(12)).rank).toBe("Revenant");
    expect(levelFor(levelFloor(12)).nextRank).toBeNull();
  });

  it("is monotonic and always sits between its floor and the next", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 200_000 }), fc.integer({ min: 0, max: 5_000 }), (xp, more) => {
        const a = levelFor(xp);
        const b = levelFor(xp + more);
        expect(a.floor).toBeLessThanOrEqual(xp);
        expect(a.next).toBeGreaterThan(xp);
        expect(b.level).toBeGreaterThanOrEqual(a.level);
        expect(RANKS.map((r) => r.name)).toContain(a.rank);
      }),
    );
  });

  it("treats negative or fractional XP safely", () => {
    expect(levelFor(-50).level).toBe(1);
    expect(levelFor(99.9).level).toBe(1);
  });
});

describe("local time", () => {
  it("reads the date on the soul's clock, not UTC's", () => {
    // 23:30 UTC on 1 March is already 2 March in Lagos (UTC+1) and still 1 March in New York.
    const at = new Date("2026-03-01T23:30:00Z");
    expect(localDate(at, "UTC")).toBe("2026-03-01");
    expect(localDate(at, "Africa/Lagos")).toBe("2026-03-02");
    expect(localDate(at, "America/New_York")).toBe("2026-03-01");
    expect(localDate(at, "Not/AZone")).toBe("2026-03-01");
  });

  it("Midnight Shift is 00:00 up to 05:00 local, 05:00 not included", () => {
    expect(isMidnightShift(new Date("2026-03-01T00:00:00Z"), "UTC")).toBe(true);
    expect(isMidnightShift(new Date("2026-03-01T04:59:59Z"), "UTC")).toBe(true);
    expect(isMidnightShift(new Date("2026-03-01T05:00:00Z"), "UTC")).toBe(false);
    expect(isMidnightShift(new Date("2026-03-01T23:59:00Z"), "UTC")).toBe(false);
    // 22:00 UTC is 03:00 in Asia/Karachi (UTC+5), and 17:00 in New York.
    expect(isMidnightShift(new Date("2026-03-01T22:00:00Z"), "Asia/Karachi")).toBe(true);
    expect(isMidnightShift(new Date("2026-03-01T22:00:00Z"), "America/New_York")).toBe(false);
  });

  it("adds days across month, year and leap-day edges", () => {
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
  });

  it("counts a DST change as one day", () => {
    // Clocks went forward in New York on 2026-03-08.
    const days = ["2026-03-07", "2026-03-08", "2026-03-09"];
    expect(streakFrom(days, "2026-03-09").current).toBe(3);
    expect(localDate(new Date("2026-03-08T06:30:00Z"), "America/New_York")).toBe("2026-03-08");
  });
});

describe("streaks", () => {
  it("is zero with nothing verified", () => {
    expect(streakFrom([], "2026-03-10")).toEqual({ current: 0, longest: 0, atRisk: false });
  });

  it("counts days ending today", () => {
    expect(streakFrom(["2026-03-08", "2026-03-09", "2026-03-10"], "2026-03-10")).toEqual({ current: 3, longest: 3, atRisk: false });
  });

  it("stays alive but at risk when the last night was yesterday", () => {
    expect(streakFrom(["2026-03-08", "2026-03-09"], "2026-03-10")).toEqual({ current: 2, longest: 2, atRisk: true });
  });

  it("is broken after a missed day, keeping the longest", () => {
    expect(streakFrom(["2026-03-01", "2026-03-02", "2026-03-03", "2026-03-07"], "2026-03-10")).toEqual({ current: 0, longest: 3, atRisk: false });
  });

  it("ignores duplicates and future days", () => {
    expect(streakFrom(["2026-03-10", "2026-03-10", "2026-03-11"], "2026-03-10")).toEqual({ current: 1, longest: 1, atRisk: false });
  });

  it("current never exceeds longest", () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.integer({ min: 0, max: 60 }), { maxLength: 40 }), (offsets) => {
        const days = offsets.map((o) => addDays("2026-01-01", o));
        const s = streakFrom(days, addDays("2026-01-01", 60));
        expect(s.current).toBeLessThanOrEqual(s.longest);
        expect(s.longest).toBeLessThanOrEqual(days.length);
      }),
    );
  });
});

describe("perks from the ledger", () => {
  it("earns nothing from an empty ledger", () => {
    expect(perksFrom([], "UTC")).toEqual([]);
  });

  it("First Candle at the first quest and Grave Digger at the third, with their times", () => {
    const events = [quest("2026-03-03T10:00:00Z"), quest("2026-03-01T10:00:00Z"), quest("2026-03-02T10:00:00Z")];
    expect(perksFrom(events, "UTC")).toEqual([
      { id: "first-candle", earnedAt: new Date("2026-03-01T10:00:00Z") },
      { id: "grave-digger", earnedAt: new Date("2026-03-03T10:00:00Z") },
    ]);
  });

  it("a revived fork is a rising, and a later merge of the same grave is not a second one", () => {
    const events = [
      rising("2026-03-01T10:00:00Z", "a--b", "rising_fork"),
      rising("2026-03-02T10:00:00Z", "a--b", "rising_upgrade"),
      rising("2026-03-03T10:00:00Z", "c--d"),
    ];
    const ids = perksFrom(events, "UTC").map((p) => p.id);
    expect(ids).toEqual(["first-light"]);
    const third = perksFrom([...events, rising("2026-03-04T10:00:00Z", "e--f", "rising_fork")], "UTC");
    expect(third.find((p) => p.id === "spirit-guide")?.earnedAt).toEqual(new Date("2026-03-04T10:00:00Z"));
  });

  it("Banshee Hushed for raising a banshee-tier grave", () => {
    expect(perksFrom([rising("2026-03-01T10:00:00Z", "a--b", "rising_merged", "banshee")], "UTC").map((p) => p.id)).toContain("banshee-hushed");
    expect(perksFrom([rising("2026-03-01T10:00:00Z", "a--b", "rising_merged", "poltergeist")], "UTC").map((p) => p.id)).not.toContain("banshee-hushed");
  });

  it("Midnight Shift depends on the soul's timezone", () => {
    const late = [quest("2026-03-01T22:30:00Z")];
    expect(perksFrom(late, "UTC").map((p) => p.id)).not.toContain("midnight-shift");
    expect(perksFrom(late, "Asia/Karachi").map((p) => p.id)).toContain("midnight-shift");
  });
});

describe("mark-read body", () => {
  it("takes ids or upTo, nothing else", () => {
    expect(MarkReadBodySchema.safeParse({ ids: [1, 2] }).success).toBe(true);
    expect(MarkReadBodySchema.safeParse({ upTo: 9 }).success).toBe(true);
    expect(MarkReadBodySchema.safeParse({}).success).toBe(false);
    expect(MarkReadBodySchema.safeParse({ ids: [] }).success).toBe(false);
    expect(MarkReadBodySchema.safeParse({ ids: [1], userId: 3 }).success).toBe(false);
  });
});
