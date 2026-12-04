import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { TIER_BANDS, tierFor, tierIndexFor } from "./tier";

describe("tierFor", () => {
  // Feature: 02-graveyard, Property 4: Tier index matches the score band
  it("uses the integer part of score / 25, limited to 3", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100 }), (score) => {
        const index = Math.min(3, Math.floor(score / 25));
        expect(tierIndexFor(score)).toBe(index);
        expect(tierFor(score)).toBe(TIER_BANDS[index]);
      }),
      { numRuns: 101 },
    );
  });

  it.each([
    [0, "whisper"],
    [24, "whisper"],
    [25, "restless"],
    [49, "restless"],
    [50, "poltergeist"],
    [74, "poltergeist"],
    [75, "banshee"],
    [100, "banshee"],
  ])("maps %i to %s", (score, tier) => {
    expect(tierFor(score)).toBe(tier);
  });
});
