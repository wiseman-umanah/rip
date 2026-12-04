import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { canSpend, createBudget, spend } from "./budget";

describe("budget", () => {
  // Feature: 02-graveyard, Property 13: The request-budget tracker never authorizes exceeding its limit
  it("never lets spending pass the limit, nor the reserve for non-reserve spends", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 60 }),
        fc.integer({ min: 0, max: 60 }),
        fc.array(fc.tuple(fc.integer({ min: 1, max: 10 }), fc.boolean()), { maxLength: 80 }),
        (limit, reserve, steps) => {
          const budget = createBudget(limit, Math.min(reserve, limit));
          for (const [cost, keepReserve] of steps) {
            const before = budget.used;
            if (canSpend(budget, cost, keepReserve)) {
              spend(budget, cost);
              if (keepReserve) expect(budget.used).toBeLessThanOrEqual(budget.limit - budget.reserve);
            } else {
              if (!keepReserve) expect(() => spend(budget, cost)).toThrow();
              expect(budget.used).toBe(before);
            }
            expect(budget.used).toBeLessThanOrEqual(budget.limit);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it("keeps the reserve for scoring but lets discovery use it", () => {
    const budget = createBudget(45, 6);
    spend(budget, 39);
    expect(canSpend(budget, 1, true)).toBe(false);
    expect(canSpend(budget, 6, false)).toBe(true);
    spend(budget, 6);
    expect(canSpend(budget, 1, false)).toBe(false);
    expect(() => spend(budget, 1)).toThrow();
  });

  it("rejects non-positive and fractional costs", () => {
    const budget = createBudget(10, 0);
    expect(canSpend(budget, 0, false)).toBe(false);
    expect(canSpend(budget, -1, false)).toBe(false);
    expect(canSpend(budget, 1.5, false)).toBe(false);
  });
});
