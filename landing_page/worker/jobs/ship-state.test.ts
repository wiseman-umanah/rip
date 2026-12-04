import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { computeShipState } from "./ship-state";

const status = fc.constantFrom("in_progress" as const, "verified" as const);
const pr = fc.option(fc.record({ state: fc.constantFrom("open" as const, "closed" as const, "merged" as const) }), { nil: null });
const rising = fc.option(fc.record({ kind: fc.constantFrom("merged" as const, "fork" as const) }), { nil: null });
const STATES = ["locked", "ready", "waiting", "merged", "fork_risen"];

describe("computeShipState", () => {
  // Feature: 03-quests, Property 12: The Ship_State function is total and never regresses out of a risen state
  it("is total and never leaves a risen state when a claim becomes verified", () => {
    fc.assert(
      fc.property(fc.array(status, { maxLength: 6 }), pr, rising, (claimStatuses, pullRequest, r) => {
        const state = computeShipState({ claimStatuses, pullRequest, rising: r });
        expect(STATES).toContain(state);
        const idx = claimStatuses.indexOf("in_progress");
        if (r && idx >= 0) {
          const verified = claimStatuses.map((s, i) => (i === idx ? ("verified" as const) : s));
          expect(computeShipState({ claimStatuses: verified, pullRequest, rising: r })).toBe(state);
          expect(state).toBe(r.kind === "merged" ? "merged" : "fork_risen");
        }
      }),
      { numRuns: 200 },
    );
  });

  it("follows the locked, ready, waiting ladder", () => {
    const base = { pullRequest: null, rising: null };
    expect(computeShipState({ ...base, claimStatuses: [] })).toBe("locked");
    expect(computeShipState({ ...base, claimStatuses: ["verified", "in_progress"] })).toBe("locked");
    expect(computeShipState({ ...base, claimStatuses: ["verified"] })).toBe("ready");
    expect(computeShipState({ claimStatuses: ["verified"], pullRequest: { state: "closed" }, rising: null })).toBe("ready");
    expect(computeShipState({ claimStatuses: ["verified"], pullRequest: { state: "open" }, rising: null })).toBe("waiting");
    expect(computeShipState({ claimStatuses: ["in_progress"], pullRequest: { state: "open" }, rising: null })).toBe("locked");
  });
});
