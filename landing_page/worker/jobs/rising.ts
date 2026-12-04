export type RisingDecision =
  | { record: false }
  | { record: true; kind: "merged"; pr: { number: number; url: string } }
  | { record: true; kind: "fork" };

/**
 * Decides whether a soul's grave rises. Merged wins and may upgrade a stored fork rising. A fork
 * rising needs green CI on the fork's default branch, the branch head contained in it, and a release or tag.
 * Nothing here ever downgrades or duplicates.
 */
export function decideRising(input: {
  allClaimsVerified: boolean;
  hasAtLeastOneClaim: boolean;
  existingRising: { kind: "merged" | "fork" } | null;
  pullRequest: { number: number; url: string; mergedAt: Date | null } | null;
  forkDefaultBranchCi: "failing" | "none" | "passing" | null;
  forkHasQualifyingReleaseOrTag: boolean;
  resurrectBranchContainedInForkDefault: boolean;
}): RisingDecision {
  if (!input.allClaimsVerified || !input.hasAtLeastOneClaim) return { record: false };
  if (input.existingRising?.kind === "merged") return { record: false };
  const pr = input.pullRequest;
  if (pr && pr.mergedAt !== null && !Number.isNaN(pr.mergedAt.getTime())) {
    return { record: true, kind: "merged", pr: { number: pr.number, url: pr.url } };
  }
  if (input.existingRising) return { record: false };
  if (
    input.forkDefaultBranchCi === "passing" &&
    input.resurrectBranchContainedInForkDefault &&
    input.forkHasQualifyingReleaseOrTag
  ) {
    return { record: true, kind: "fork" };
  }
  return { record: false };
}
