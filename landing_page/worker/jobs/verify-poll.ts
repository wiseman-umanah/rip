import { lt } from "drizzle-orm";
import { getDb } from "../db/client";
import { webhookDeliveries } from "../db/schema";
import type { Bindings } from "../env";
import { openGithub } from "../lib/github-access";
import { notifyStreaksAtRisk, pruneNotificationsStatement } from "../lib/progression";
import { runVerification } from "./verify";
import { QUEST_LIMITS } from "./weights";

export type PollStop = "budget" | "rate_limited" | "no_work" | "no_credentials";
export type PollSummary = { stop: PollStop; groupsVisited: number; requestsUsed: number };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** An in-progress group nobody poked (no webhook) is looked at again at most this often. */
const IDLE_RECHECK_MINUTES = 30;
/** What a group usually costs, until the first one in this run tells us. */
const FIRST_GROUP_ESTIMATE = 8;
/** D1 calls the hourly progression housekeeping may use (prune, streak read, streak write). */
const HOURLY_CALLS = 3;

type Group = { soulId: number; graveId: string };

/**
 * One poll over souls' claims, offset from the scan cron. Picks (soul, grave) groups in this order: ones a
 * webhook marked due, then the longest unchecked (never-checked first). A group with quests in progress is
 * polled inside the 60-day window, at most every 30 minutes unless due; a fully verified group still
 * waiting for its pull request to merge is polled at most every 6 hours. Stops before a group could overrun
 * the budget, ends at once on a rate limit, and isolates each group so one failure can't touch another.
 */
export async function runVerificationPoll(env: Bindings, options: { now?: () => Date } = {}): Promise<PollSummary> {
  const now = options.now ?? (() => new Date());
  const at = now().getTime();
  const db = getDb(env.DB);

  // Housekeeping first, without GitHub: forget webhook deliveries older than a week.
  await db.delete(webhookDeliveries).where(lt(webhookDeliveries.receivedAt, new Date(at - QUEST_LIMITS.deliveryRetentionDays * DAY)));

  // Phase 4, once an hour (the run in the first 10 minutes): prune old notifications and warn souls whose streak
  // is at risk. Up to 3 more D1 calls, kept back from the verification budget below.
  const hourly = now().getUTCMinutes() < 10;
  if (hourly) {
    try {
      await pruneNotificationsStatement(db, now());
      await notifyStreaksAtRisk(db, now());
    } catch (error) {
      console.error("progression housekeeping failed", error instanceof Error ? error.name : "unknown");
    }
  }

  const windowStart = Math.floor((at - QUEST_LIMITS.pollWindowDays * DAY) / 1000);
  const idleBefore = Math.floor((at - IDLE_RECHECK_MINUTES * 60_000) / 1000);
  const revisitBefore = Math.floor((at - QUEST_LIMITS.groupRevisitHours * HOUR) / 1000);
  const rows = await env.DB.prepare(
    `SELECT c.user_id AS soulId, q.grave_id AS graveId,
            MAX(c.due) AS due,
            MIN(COALESCE(c.last_check_at, 0)) AS lastCheck,
            SUM(c.status = 'in_progress') AS open,
            MAX(c.claimed_at) AS latest
       FROM claims c JOIN quests q ON q.id = c.quest_id
      WHERE c.status <> 'abandoned'
      GROUP BY c.user_id, q.grave_id
     HAVING due = 1
         OR (open > 0 AND latest >= ?1 AND lastCheck < ?2)
         OR (open = 0 AND latest >= ?1 AND lastCheck < ?3
             AND NOT EXISTS (SELECT 1 FROM risings r WHERE r.grave_id = q.grave_id AND r.user_id = c.user_id))
      ORDER BY due DESC, lastCheck ASC
      LIMIT 25`,
  )
    .bind(windowStart, idleBefore, revisitBefore)
    .all<Group & { due: number }>();
  const groups: Group[] = rows.results.map((r) => ({ soulId: Number(r.soulId), graveId: String(r.graveId) }));
  if (groups.length === 0) return done({ stop: "no_work", groupsVisited: 0, requestsUsed: 0 });

  const github = await openGithub(env, now, hourly ? 1 + HOURLY_CALLS : 1);
  if (!github.ok) return done({ stop: github.reason === "no_credentials" ? "no_credentials" : "rate_limited", groupsVisited: 0, requestsUsed: 0 });
  const { budget } = github;
  const left = () => budget.limit - budget.reserve - budget.used;

  let visited = 0;
  let stop: PollStop = "no_work";
  let lastCost = FIRST_GROUP_ESTIMATE;
  for (const group of groups) {
    // One more D1 batch is always kept back on top of what the previous group cost.
    if (left() < lastCost + 1) {
      stop = "budget";
      break;
    }
    const before = budget.used;
    try {
      const result = await runVerification(
        { db: github.db, scan: github.scan, registry: github.registry, budget, now },
        group,
      );
      visited += 1;
      lastCost = Math.max(1, budget.used - before);
      if (result.outcome === "rate_limited") {
        stop = "rate_limited";
        break;
      }
    } catch (error) {
      // One group's failure leaves the others alone; it stays due for the next run.
      console.error("poll group failed", error instanceof Error ? error.name : "unknown");
      visited += 1;
    }
  }
  await github.finish();
  return done({ stop, groupsVisited: visited, requestsUsed: budget.used });
}

function done(summary: PollSummary): PollSummary {
  console.log(`verify poll: stop=${summary.stop} groups=${summary.groupsVisited} requests=${summary.requestsUsed}`);
  return summary;
}

// Re-exported for tests that want the raw SQL behaviour without timers.
export const POLL_TIMING = { IDLE_RECHECK_MINUTES, FIRST_GROUP_ESTIMATE };
