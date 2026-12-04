import { describe, expect, it } from "vitest";
import { QUEST_LIMITS } from "../worker/jobs/weights";
import { QUEST_XP, RISING_XP_FORK, RISING_XP_MERGED, risingXp } from "./quest-xp";

describe("quest xp constants", () => {
  it("match the owner's answers (R2)", () => {
    expect(QUEST_XP).toBe(24);
    expect(RISING_XP_MERGED).toBe(100);
    expect(RISING_XP_FORK).toBe(50);
    expect(risingXp("merged")).toBe(100);
    expect(risingXp("fork")).toBe(50);
    expect(QUEST_LIMITS.questXp).toBe(QUEST_XP);
  });

  it("lists the phase 3 limits", () => {
    expect(QUEST_LIMITS).toMatchObject({
      questDependencyCap: 15,
      throttleWindowSeconds: 30,
      pollWindowDays: 60,
      groupRevisitHours: 6,
      claimLimit: 20,
      staleIssueDays: 30,
      eventTextMax: 200,
      eventsPerClaim: 200,
      eventsReturned: 100,
      webhookMaxBytes: 1048576,
      deliveryRetentionDays: 7,
      generationFailureCacheSeconds: 60,
    });
  });
});
