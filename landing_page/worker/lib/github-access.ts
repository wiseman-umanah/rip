import { getDb } from "../db/client";
import { resolveCredentials, type Bindings } from "../env";
import { getInstallationToken } from "../github/app-client";
import { createRegistryClient, type RegistryClient } from "../github/registry-client";
import { createScanClient, type ScanClient } from "../github/scan-client";
import { canSpend, createBudget, spend, type Budget } from "../jobs/budget";
import { WEIGHTS } from "../jobs/weights";

export type GithubAccess =
  | { ok: true; scan: ScanClient; registry: RegistryClient; budget: Budget; db: ReturnType<typeof getDb>; finish(): Promise<void> }
  | { ok: false; reason: "no_credentials" | "unavailable" };

/**
 * A scan client for one HTTP request (the bury and tree routes). Same credentials as the cron: the App
 * installation token, or GITHUB_TOKEN. Never a token that belongs to the visitor. The request gets its own
 * subrequest budget, with no discovery reserve because nothing else shares this invocation.
 */
export async function openGithub(
  env: Bindings,
  now: () => Date = () => new Date(),
  /** Subrequests kept back for the caller's own D1 writes (a verification run keeps one for its batch). */
  reserve = 0,
): Promise<GithubAccess> {
  const creds = resolveCredentials(env);
  if (!creds) return { ok: false, reason: "no_credentials" };

  const budget = createBudget(WEIGHTS.subrequestBudget, reserve);
  const charge = (cost = 1) => {
    if (!canSpend(budget, cost, true)) return false;
    spend(budget, cost);
    return true;
  };
  const token = await getInstallationToken(env.CACHE, creds, now, { charge });
  if (!token.ok) return { ok: false, reason: "unavailable" };

  const scan = createScanClient({ token: token.value, cache: env.CACHE, budget, now });
  const registry = createRegistryClient({ charge });
  await scan.loadRateLimits();
  return {
    ok: true,
    scan,
    registry,
    budget,
    db: getDb(env.DB),
    finish: () => scan.saveRateLimits(),
  };
}
