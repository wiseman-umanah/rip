import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { causeOfDeath } from "./cause";
import { score, type GraveSignals } from "./scorer";
import { signalsArb } from "./scorer.test";
import { WEIGHTS } from "./weights";

const calm: GraveSignals = {
  silentDays: 0,
  unansweredCount: 0,
  ciState: "passing",
  dependenciesInspected: 0,
  outdatedOrDeprecatedCount: 0,
  vulnerableCount: 0,
  ecosystem: "npm",
};

describe("causeOfDeath properties", () => {
  // Feature: 02-graveyard, Property 5: The selected cause of death is never a zero-valued signal
  it("is backed by a non-zero component, or is the silence phrase when all are zero", () => {
    fc.assert(
      fc.property(signalsArb, (signals) => {
        const { components: c, score: total } = score(signals);
        const phrase = causeOfDeath(signals, WEIGHTS);
        if (total === 0) {
          expect(phrase).toMatch(/year(s)? of silence$/);
          return;
        }
        const p = WEIGHTS.causePhrases;
        const backing =
          phrase === p.ciFailing || phrase === p.ciNone
            ? c.ci
            : /known vulnerabilit/.test(phrase)
              ? c.vulnerabilities
              : phrase === p.dependenciesDeprecated || phrase === p.dependenciesStale
                ? c.dependencies
                : /unanswered/.test(phrase)
                  ? c.unanswered
                  : c.silence;
        expect(backing).toBeGreaterThan(0);
      }),
      { numRuns: 200 },
    );
  });

  // Feature: 02-graveyard, Property 6: Cause of death is idempotent
  it("returns the same phrase twice", () => {
    fc.assert(
      fc.property(signalsArb, (signals) => {
        expect(causeOfDeath(signals, WEIGHTS)).toBe(causeOfDeath(signals, WEIGHTS));
      }),
      { numRuns: 100 },
    );
  });

  // Feature: 02-graveyard, Property 7: Cause of death phrase always fits the epitaph
  it("is non-empty and at most 60 characters", () => {
    fc.assert(
      fc.property(signalsArb, (signals) => {
        const phrase = causeOfDeath(signals, WEIGHTS);
        expect(phrase.length).toBeGreaterThan(0);
        expect(phrase.length).toBeLessThanOrEqual(60);
      }),
      { numRuns: 200 },
    );
  });
});

describe("causeOfDeath branches", () => {
  it("failing CI", () => {
    expect(causeOfDeath({ ...calm, ciState: "failing" }, WEIGHTS)).toBe("a build nobody fixed");
  });

  it("no CI", () => {
    expect(causeOfDeath({ ...calm, ciState: "none" }, WEIGHTS)).toBe("a build that never existed");
  });

  it("vulnerabilities, singular and plural", () => {
    expect(causeOfDeath({ ...calm, vulnerableCount: 1 }, WEIGHTS)).toBe("1 known vulnerability left to rot");
    expect(causeOfDeath({ ...calm, vulnerableCount: 4 }, WEIGHTS)).toBe("4 known vulnerabilities left to rot");
  });

  it("dependencies, deprecated and merely outdated", () => {
    const stale = { ...calm, dependenciesInspected: 4, outdatedOrDeprecatedCount: 4 };
    expect(causeOfDeath({ ...stale, deprecatedCount: 1 }, WEIGHTS)).toBe("a deprecated dependency");
    expect(causeOfDeath({ ...stale, deprecatedCount: 0 }, WEIGHTS)).toBe("dependency hell");
    expect(causeOfDeath(stale, WEIGHTS)).toBe("dependency hell");
  });

  it("unanswered items, singular and plural", () => {
    expect(causeOfDeath({ ...calm, unansweredCount: 1 }, WEIGHTS)).toBe("silence after 1 unanswered issue");
    expect(causeOfDeath({ ...calm, unansweredCount: 12 }, WEIGHTS)).toBe("silence after 12 unanswered issues");
  });

  it("silence, singular and plural, with at least one year", () => {
    expect(causeOfDeath({ ...calm, silentDays: 400 }, WEIGHTS)).toBe("1 year of silence");
    expect(causeOfDeath({ ...calm, silentDays: 1500 }, WEIGHTS)).toBe("4 years of silence");
    expect(causeOfDeath({ ...calm, silentDays: 100 }, WEIGHTS)).toBe("1 year of silence");
    expect(causeOfDeath(calm, WEIGHTS)).toBe("1 year of silence");
  });

  it("picks the highest share of a component's maximum", () => {
    // silence 30/30 (100%) beats no-CI 8/20 (40%)
    expect(causeOfDeath({ ...calm, ciState: "none", silentDays: 2000 }, WEIGHTS)).toBe("5 years of silence");
  });

  it("breaks ties in the order CI, Vulnerabilities, Dependencies, Unanswered, Silence", () => {
    const all100 = {
      ...calm,
      ciState: "failing" as const,
      vulnerableCount: 5,
      dependenciesInspected: 2,
      outdatedOrDeprecatedCount: 2,
      deprecatedCount: 1,
      unansweredCount: 40,
      silentDays: 1460,
    };
    expect(causeOfDeath(all100, WEIGHTS)).toBe("a build nobody fixed");
    expect(causeOfDeath({ ...all100, ciState: "passing" }, WEIGHTS)).toBe("5 known vulnerabilities left to rot");
    expect(causeOfDeath({ ...all100, ciState: "passing", vulnerableCount: 0 }, WEIGHTS)).toBe("a deprecated dependency");
    expect(
      causeOfDeath({ ...all100, ciState: "passing", vulnerableCount: 0, dependenciesInspected: 0 }, WEIGHTS),
    ).toBe("silence after 40 unanswered issues");
    expect(
      causeOfDeath(
        { ...all100, ciState: "passing", vulnerableCount: 0, dependenciesInspected: 0, unansweredCount: 0 },
        WEIGHTS,
      ),
    ).toBe("4 years of silence");
  });
});
