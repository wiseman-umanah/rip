// Counts every subrequest the platform counts (fetch, KV, D1), including GitHub 304 answers.
export type Budget = { readonly limit: number; readonly reserve: number; used: number };

export function createBudget(limit: number, reserve: number): Budget {
  return { limit, reserve, used: 0 };
}

/**
 * Whether `cost` more subrequests fit. Rescanning and scoring pass keepReserve = true so the last
 * `reserve` subrequests stay free for the discovery search.
 */
export function canSpend(budget: Budget, cost: number, keepReserve: boolean): boolean {
  if (!Number.isInteger(cost) || cost < 1) return false;
  const ceiling = keepReserve ? budget.limit - budget.reserve : budget.limit;
  return budget.used + cost <= ceiling;
}

/** Records the cost. Throws rather than ever going past the limit. */
export function spend(budget: Budget, cost: number): Budget {
  if (!canSpend(budget, cost, false)) throw new Error("Subrequest budget exceeded");
  budget.used += cost;
  return budget;
}

/** Checks and records in one step. Returns false (and records nothing) when the cost does not fit. */
export function tryCharge(budget: Budget, cost: number, keepReserve: boolean): boolean {
  if (!canSpend(budget, cost, keepReserve)) return false;
  budget.used += cost;
  return true;
}
