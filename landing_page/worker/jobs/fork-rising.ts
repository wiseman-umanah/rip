import type { ScanClient } from "../github/scan-client";
import type { ScanFailure } from "../github/result";
import { verifyCiGreen } from "./verifiers/ci-green";
import type { Fork } from "./fork";

export type ForkRisingFacts =
  | {
      ok: true;
      forkHasQualifyingReleaseOrTag: boolean;
      resurrectBranchContainedInForkDefault: boolean;
      forkDefaultBranchCi: "failing" | "none" | "passing" | "pending" | null;
    }
  | ScanFailure;

/**
 * The reads behind a revived-fork rising, cheapest first and stopping at the first one that says no:
 * a release (or tag) after the first claim, the branch contained in the fork's default branch, then that branch's CI.
 * Called only when every claim is verified and the soul has no rising on the grave.
 */
export async function readForkRisingFacts(
  scan: ScanClient,
  fork: Fork,
  branch: string,
  firstClaimAt: Date,
): Promise<ForkRisingFacts> {
  const none = { ok: true as const, forkHasQualifyingReleaseOrTag: false, resurrectBranchContainedInForkDefault: false, forkDefaultBranchCi: null };

  const release = await scan.getReleasesAndTags(fork, firstClaimAt);
  if (!release.ok) return release;
  if (!release.value) return none;

  const repo = await scan.getRepo(fork);
  if (!repo.ok) return repo;
  const defaultBranch = repo.value.defaultBranch;

  // `<default>...<branch>` is "ahead by 0" exactly when the default branch already has every commit of the branch.
  const contained = await scan.compareCommits(fork, defaultBranch, branch);
  if (!contained.ok) return contained;
  if (contained.value.aheadBy > 0) return { ...none, forkHasQualifyingReleaseOrTag: true };

  const entries = await scan.getCheckEntries(fork, defaultBranch);
  if (!entries.ok) return entries;
  const verdict = verifyCiGreen({
    branch: defaultBranch,
    checkRuns: entries.value.checkRuns,
    statuses: entries.value.statuses,
    upstreamFailingChecks: [],
  });
  const ci = verdict.outcome === "passed" ? "passing" : verdict.outcome === "pending" ? "pending" : entries.value.checkRuns.length + entries.value.statuses.length === 0 ? "none" : "failing";
  return { ok: true, forkHasQualifyingReleaseOrTag: true, resurrectBranchContainedInForkDefault: true, forkDefaultBranchCi: ci };
}
