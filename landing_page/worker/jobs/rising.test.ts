import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { decideRising } from "./rising";

type Input = Parameters<typeof decideRising>[0];
const merged = { number: 7, url: "https://github.com/o/r/pull/7", mergedAt: new Date("2026-01-01T00:00:00Z") };
const ready: Input = {
  allClaimsVerified: true,
  hasAtLeastOneClaim: true,
  existingRising: null,
  pullRequest: null,
  forkDefaultBranchCi: "passing",
  forkHasQualifyingReleaseOrTag: true,
  resurrectBranchContainedInForkDefault: true,
};

const input = fc.record({
  allClaimsVerified: fc.boolean(),
  hasAtLeastOneClaim: fc.boolean(),
  existingRising: fc.option(fc.record({ kind: fc.constantFrom("merged" as const, "fork" as const) }), { nil: null }),
  pullRequest: fc.option(
    fc.record({ number: fc.integer({ min: 1, max: 9999 }), url: fc.constant("https://github.com/o/r/pull/1"), mergedAt: fc.option(fc.date({ noInvalidDate: true }), { nil: null }) }),
    { nil: null },
  ),
  forkDefaultBranchCi: fc.constantFrom("failing" as const, "none" as const, "passing" as const, null),
  forkHasQualifyingReleaseOrTag: fc.boolean(),
  resurrectBranchContainedInForkDefault: fc.boolean(),
});

describe("decideRising", () => {
  // Feature: 03-quests, Property 13: The Rising decision matches exactly the merged-PR or revived-fork criteria
  it("records merged or fork exactly under the stated criteria", () => {
    fc.assert(
      fc.property(input, (i) => {
        const d = decideRising(i);
        const verified = i.allClaimsVerified && i.hasAtLeastOneClaim;
        const wantMerged = verified && i.existingRising?.kind !== "merged" && i.pullRequest?.mergedAt != null;
        const wantFork =
          verified && !i.existingRising && i.pullRequest?.mergedAt == null &&
          i.forkDefaultBranchCi === "passing" && i.resurrectBranchContainedInForkDefault && i.forkHasQualifyingReleaseOrTag;
        if (wantMerged) expect(d).toMatchObject({ record: true, kind: "merged" });
        else if (wantFork) expect(d).toEqual({ record: true, kind: "fork" });
        else expect(d).toEqual({ record: false });
      }),
      { numRuns: 300 },
    );
  });

  it("records nothing for a merged pull request with unverified claims", () => {
    expect(decideRising({ ...ready, allClaimsVerified: false, pullRequest: merged })).toEqual({ record: false });
    expect(decideRising({ ...ready, hasAtLeastOneClaim: false, pullRequest: merged })).toEqual({ record: false });
  });

  it("records nothing while the fork's CI is pending (null) or failing", () => {
    expect(decideRising({ ...ready, forkDefaultBranchCi: null })).toEqual({ record: false });
    expect(decideRising({ ...ready, forkDefaultBranchCi: "failing" })).toEqual({ record: false });
  });

  it("never downgrades or duplicates, and upgrades a fork rising to merged", () => {
    expect(decideRising({ ...ready, existingRising: { kind: "merged" }, pullRequest: merged })).toEqual({ record: false });
    expect(decideRising({ ...ready, existingRising: { kind: "fork" } })).toEqual({ record: false });
    expect(decideRising({ ...ready, existingRising: { kind: "fork" }, pullRequest: merged })).toEqual({
      record: true,
      kind: "merged",
      pr: { number: 7, url: merged.url },
    });
  });

  it("raises a revived fork", () => {
    expect(decideRising(ready)).toEqual({ record: true, kind: "fork" });
  });
});
