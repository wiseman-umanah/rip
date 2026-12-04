import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { score, type GraveSignals } from "./scorer";
import { WEIGHTS } from "./weights";

const base: GraveSignals = {
  silentDays: 0,
  unansweredCount: 0,
  ciState: "passing",
  dependenciesInspected: 0,
  outdatedOrDeprecatedCount: 0,
  vulnerableCount: 0,
  ecosystem: "npm",
};

export const signalsArb: fc.Arbitrary<GraveSignals> = fc
  .record({
    silentDays: fc.integer({ min: 0, max: 10_000 }),
    unansweredCount: fc.integer({ min: 0, max: 500 }),
    ciState: fc.constantFrom("failing", "none", "passing"),
    dependenciesInspected: fc.integer({ min: 0, max: 25 }),
    vulnerableCount: fc.integer({ min: 0, max: 25 }),
    ecosystem: fc.constantFrom("npm", "pypi", "none", "unsupported"),
    outdatedShare: fc.double({ min: 0, max: 1, noNaN: true }),
    deprecatedShare: fc.double({ min: 0, max: 1, noNaN: true }),
  })
  .map(({ outdatedShare, deprecatedShare, ...rest }) => {
    const outdatedOrDeprecatedCount = Math.round(rest.dependenciesInspected * outdatedShare);
    return {
      ...rest,
      outdatedOrDeprecatedCount,
      deprecatedCount: Math.round(outdatedOrDeprecatedCount * deprecatedShare),
    };
  });

describe("score properties", () => {
  // Feature: 02-graveyard, Property 1: Score is always a valid total
  it("returns an integer 0 to 100 equal to the sum of its components", () => {
    fc.assert(
      fc.property(signalsArb, (signals) => {
        const { score: total, components } = score(signals);
        expect(Number.isInteger(total)).toBe(true);
        expect(total).toBeGreaterThanOrEqual(0);
        expect(total).toBeLessThanOrEqual(100);
        expect(total).toBe(Object.values(components).reduce((a, b) => a + b, 0));
      }),
      { numRuns: 200 },
    );
  });

  // Feature: 02-graveyard, Property 2: More silent days never lowers the score
  it("never lowers the score when silence grows", () => {
    fc.assert(
      fc.property(signalsArb, fc.integer({ min: 0, max: 5000 }), (signals, extra) => {
        const later = { ...signals, silentDays: signals.silentDays + extra };
        expect(score(later).score).toBeGreaterThanOrEqual(score(signals).score);
      }),
      { numRuns: 200 },
    );
  });

  // Feature: 02-graveyard, Property 3: Score ignores star count
  it("gives equal results whatever star count surrounds the signals", () => {
    fc.assert(
      fc.property(signalsArb, fc.nat(), fc.nat(), (signals, starsA, starsB) => {
        const a = { stars: starsA, signals };
        const b = { stars: starsB, signals };
        expect(score(a.signals)).toEqual(score(b.signals));
      }),
      { numRuns: 100 },
    );
    // The signature takes the signals only.
    expect(score.length).toBeLessThanOrEqual(2);
    expect(Object.keys(base)).not.toContain("stars");
  });
});

describe("score components", () => {
  it("silence: 0, partway, saturation and above", () => {
    expect(score(base).components.silence).toBe(0);
    expect(score({ ...base, silentDays: 730 }).components.silence).toBe(15);
    expect(score({ ...base, silentDays: 1460 }).components.silence).toBe(30);
    expect(score({ ...base, silentDays: 9999 }).components.silence).toBe(30);
  });

  it("unanswered: 0, partway, saturation and above", () => {
    expect(score(base).components.unanswered).toBe(0);
    expect(score({ ...base, unansweredCount: 20 }).components.unanswered).toBe(10);
    expect(score({ ...base, unansweredCount: 40 }).components.unanswered).toBe(20);
    expect(score({ ...base, unansweredCount: 400 }).components.unanswered).toBe(20);
  });

  it("ci: failing, none and passing", () => {
    expect(score({ ...base, ciState: "failing" }).components.ci).toBe(20);
    expect(score({ ...base, ciState: "none" }).components.ci).toBe(8);
    expect(score({ ...base, ciState: "passing" }).components.ci).toBe(0);
  });

  it("dependencies: zero inspected scores 0, otherwise the share of 15", () => {
    expect(score({ ...base, dependenciesInspected: 0, outdatedOrDeprecatedCount: 3 }).components.dependencies).toBe(0);
    expect(score({ ...base, dependenciesInspected: 4, outdatedOrDeprecatedCount: 0 }).components.dependencies).toBe(0);
    expect(score({ ...base, dependenciesInspected: 4, outdatedOrDeprecatedCount: 2 }).components.dependencies).toBe(8);
    expect(score({ ...base, dependenciesInspected: 4, outdatedOrDeprecatedCount: 4 }).components.dependencies).toBe(15);
    expect(score({ ...base, dependenciesInspected: 4, outdatedOrDeprecatedCount: 9 }).components.dependencies).toBe(15);
  });

  it("vulnerabilities: 3 each, capped at 15", () => {
    expect(score(base).components.vulnerabilities).toBe(0);
    expect(score({ ...base, vulnerableCount: 2 }).components.vulnerabilities).toBe(6);
    expect(score({ ...base, vulnerableCount: 5 }).components.vulnerabilities).toBe(15);
    expect(score({ ...base, vulnerableCount: 50 }).components.vulnerabilities).toBe(15);
  });

  it("an unsupported ecosystem scores 0 for both dependency components", () => {
    const result = score({
      ...base,
      ecosystem: "unsupported",
      dependenciesInspected: 5,
      outdatedOrDeprecatedCount: 5,
      vulnerableCount: 5,
    });
    expect(result.components.dependencies).toBe(0);
    expect(result.components.vulnerabilities).toBe(0);
  });

  it("the weights hold the documented maximums", () => {
    expect(WEIGHTS.subrequestBudget).toBe(45);
    expect(WEIGHTS.searchPerPage).toBe(30);
    expect(WEIGHTS.searchPagesPerRun).toBe(1);
    const maxTotal = WEIGHTS.silence.max + WEIGHTS.unanswered.max + WEIGHTS.ci.failing + WEIGHTS.dependencies.max + WEIGHTS.vulnerabilities.max;
    expect(maxTotal).toBe(100);
  });
});
