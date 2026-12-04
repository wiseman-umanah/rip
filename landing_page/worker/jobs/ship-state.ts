import type { ShipState } from "../../shared/quests";

export type PullRequestState = "open" | "closed" | "merged";

/**
 * Where a soul stands with "Ship it". A closed, unmerged pull request counts as none. A merged pull
 * request on fully verified claims reads as merged straight away: the same run records the Rising.
 */
export function computeShipState(input: {
  claimStatuses: Array<"in_progress" | "verified">;
  pullRequest: { state: PullRequestState } | null;
  rising: { kind: "merged" | "fork" } | null;
}): ShipState {
  if (input.rising) return input.rising.kind === "merged" ? "merged" : "fork_risen";
  const allVerified = input.claimStatuses.length > 0 && input.claimStatuses.every((s) => s === "verified");
  if (!allVerified) return "locked";
  const pr = input.pullRequest?.state;
  if (pr === "merged") return "merged";
  if (pr === "open") return "waiting";
  return "ready";
}
