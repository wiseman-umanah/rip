import type { RepoRef, ScanClient } from "../github/scan-client";
import type { ScanFailure } from "../github/result";

export type Fork = { owner: string; name: string };

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export const resurrectBranch = (graveName: string): string => `resurrect/${graveName}`;

/**
 * Reads `owner/name` and accepts it as the soul's fork only when it is a fork whose parent is the upstream
 * (compared without regard to case). `none` means "not there or not a fork of this grave"; any other
 * failure is passed on so the caller can tell "nothing" from "could not look".
 */
export async function lookupFork(
  scan: ScanClient,
  candidate: Fork,
  upstream: RepoRef,
): Promise<{ ok: true; fork: Fork | null } | ScanFailure> {
  const result = await scan.getRepo(candidate);
  if (!result.ok) return result.reason === "not_found" ? { ok: true, fork: null } : result;
  const { fork, parentFullName, owner, name } = result.value;
  if (!fork || !parentFullName || !same(parentFullName, `${upstream.owner}/${upstream.name}`)) {
    return { ok: true, fork: null };
  }
  return { ok: true, fork: { owner, name } };
}
