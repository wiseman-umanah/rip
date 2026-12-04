import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProfileResponse } from "../../shared/progression";
import * as progress from "./progress";
import { earnedPerks, refreshProgress, resetProgressForTests, risenGraves } from "./progress";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const PROFILE: ProfileResponse = {
  xp: 148,
  level: { level: 2, rank: "Restless Spirit", nextRank: "Lantern Bearer", floor: 100, next: 300 },
  questsFixed: 2,
  gravesRisen: 1,
  streak: { current: 2, longest: 3, atRisk: true },
  today: "2026-03-02",
  activity: [{ date: "2026-03-01", count: 2 }],
  perks: [
    { id: "first-candle", earnedAt: "2026-03-01T10:00:00.000Z" },
    { id: "first-light", earnedAt: "2026-03-01T11:00:00.000Z" },
  ],
  tending: [
    { graveId: "a--b", verified: 2, inProgress: 0, risen: true },
    { graveId: "c--d", verified: 0, inProgress: 1, risen: false },
  ],
  risings: [{ graveId: "a--b", kind: "merged", tier: "restless", at: "2026-03-01T11:00:00.000Z" }],
};

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  resetProgressForTests();
});
afterEach(() => vi.unstubAllGlobals());

describe("the progress store", () => {
  it("holds nothing before it loads (no sample baseline)", () => {
    expect(earnedPerks()).toEqual([]);
    expect(risenGraves()).toEqual([]);
  });

  it("loads /api/me/profile and reads perks and risen graves from it", async () => {
    fetchMock.mockResolvedValueOnce(json(PROFILE));
    await refreshProgress();
    expect(String(fetchMock.mock.calls[0]![0])).toBe("/api/me/profile");
    expect(earnedPerks()).toEqual(["first-candle", "first-light"]);
    expect(risenGraves()).toEqual(["a--b"]);
  });

  it("keeps the last data when a refresh fails", async () => {
    fetchMock.mockResolvedValueOnce(json(PROFILE));
    await refreshProgress();
    fetchMock.mockResolvedValueOnce(json({}, 500));
    await refreshProgress();
    expect(earnedPerks()).toEqual(["first-candle", "first-light"]);
  });

  it("rejects a body of the wrong shape and keeps nothing from it", async () => {
    fetchMock.mockResolvedValueOnce(json({ ...PROFILE, perks: [{ id: "made-up", earnedAt: "x" }] }));
    await refreshProgress();
    expect(earnedPerks()).toEqual([]);
  });

  it("has no way to earn XP, perks or risings from the browser", () => {
    for (const name of ["toggleQuest", "resurrect", "totalXp", "questsFixed"]) expect(progress).not.toHaveProperty(name);
  });
});
