import { getDb } from "../db/client";
import type { Bindings } from "../env";
import { resolveCredentials } from "../env";
import { getInstallationToken } from "../github/app-client";
import { createRegistryClient } from "../github/registry-client";
import { createScanClient } from "../github/scan-client";
import { canSpend, createBudget, spend } from "./budget";
import { runDiscoveryStep } from "./discovery";
import { runPendingStep } from "./pending";
import { runRescanStep, type StepResult } from "./rescan";
import { runVerificationPoll } from "./verify-poll";
import { WEIGHTS } from "./weights";

export type StopReason = "request_limit" | "rate_limited" | "reserve" | "no_work" | "no_credentials";

export type ScanSummary = { requestsUsed: number; stop: StopReason; gravesScored: number };

export type RunOptions = {
  fetch?: typeof fetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
};

/**
 * One scan batch, the same entry point for the cron and local runs. Order: rescan what is due, score
 * pending candidates, then discovery, with the discovery reserve held back from the first two.
 * Logs only the stop reason and the request count, never a token, key or response body.
 */
export async function runScan(env: Bindings, options: RunOptions = {}): Promise<ScanSummary> {
  const now = options.now ?? (() => new Date());
  const creds = resolveCredentials(env);
  if (!creds) return finish({ requestsUsed: 0, stop: "no_credentials", gravesScored: 0 });

  const budget = createBudget(WEIGHTS.subrequestBudget, WEIGHTS.discoveryReserve);
  const charge = (cost = 1) => {
    if (!canSpend(budget, cost, true)) return false;
    spend(budget, cost);
    return true;
  };
  const token = await getInstallationToken(env.CACHE, creds, now, { fetch: options.fetch, charge });
  if (!token.ok) return finish({ requestsUsed: budget.used, stop: token.reason === "rate_limited" ? "rate_limited" : "no_work", gravesScored: 0 });

  const scan = createScanClient({ token: token.value, cache: env.CACHE, budget, fetch: options.fetch, now });
  const registry = createRegistryClient({ fetch: options.fetch, charge });
  const db = getDb(env.DB);
  const deps = { db, scan, registry, budget, now };

  await scan.loadRateLimits();
  if (scan.limitedUntil("core")) return finish({ requestsUsed: budget.used, stop: "rate_limited", gravesScored: 0 }, scan);

  let scored = 0;
  let stop: StopReason | null = null;
  const tried: string[] = [];

  // Rescan, then pending, each until it has no more work or the budget (minus the reserve) is spent.
  for (const step of [runRescanStep, runPendingStep]) {
    while (stop === null) {
      const result: StepResult = await step({ ...deps, skipIds: tried });
      if (!result) break;
      tried.push(result.graveId);
      if (result.outcome === "rate_limited") stop = "rate_limited";
      else if (result.outcome === "insufficient_budget") stop = "request_limit";
      else if (result.outcome === "scored") scored += 1;
    }
  }

  if (stop !== "rate_limited") {
    const discovery = await runDiscoveryStep({ ...deps, sleep: options.sleep });
    if (discovery.stop === "rate_limited") stop = "rate_limited";
    else if (discovery.stop === "reserve") stop ??= "reserve";
    else if (discovery.searches === 0 && discovery.stop === "rest" && scored === 0 && tried.length === 0) stop ??= "no_work";
    else stop ??= "request_limit";
  }

  return finish({ requestsUsed: budget.used, stop: stop ?? "no_work", gravesScored: scored }, scan);
}

async function finish(summary: ScanSummary, scan?: { saveRateLimits(force?: boolean): Promise<void> }): Promise<ScanSummary> {
  await scan?.saveRateLimits(summary.stop === "rate_limited");
  console.log(`scan run: stop=${summary.stop} requests=${summary.requestsUsed} scored=${summary.gravesScored}`);
  if (summary.stop === "no_credentials") {
    console.error("scan skipped: no GitHub credentials configured");
  }
  return summary;
}

export const SCAN_CRON = "*/10 * * * *";
export const POLL_CRON = "5-55/10 * * * *";

/** The Worker's `scheduled()` export: the scan on the tens, the verification poll five minutes later. */
export async function scheduled(
  controller: ScheduledController,
  env: Bindings,
  ctx: ExecutionContext,
): Promise<void> {
  if (controller.cron === SCAN_CRON) {
    ctx.waitUntil(runScan(env).then(() => undefined));
  } else if (controller.cron === POLL_CRON) {
    ctx.waitUntil(runVerificationPoll(env).then(() => undefined));
  } else {
    console.error("unknown cron", controller.cron);
  }
}
