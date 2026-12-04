import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claims, notifications, risings, webhookDeliveries } from "../db/schema";
import type { Bindings } from "../env";
import wranglerConfig from "../../wrangler.jsonc?raw";
import { createMockFetch } from "../test/mock-fetch";
import { DAY, NOW, db, insertGrave, resetScanTables } from "../test/scan-fixtures";
import { claimQuests, defaultWorld, seedGraveWithQuests, soul, worldRoutes } from "../test/verify-fixtures";
import { POLL_CRON, SCAN_CRON, scheduled } from "./scheduled";
import { runVerificationPoll } from "./verify-poll";

const withToken = Object.create(env, { GITHUB_TOKEN: { value: "pat" } }) as Bindings;

/** A mocked GitHub that knows each soul's fork of the kanban grave. */
const worldFor = (...logins: string[]) => createMockFetch(logins.flatMap((login) => worldRoutes(defaultWorld(), login)));
const now = () => NOW;
const MIN = 60_000;

beforeEach(async () => {
  await resetScanTables();
  await env.DB.exec("DELETE FROM webhook_deliveries");
  for (const key of (await env.CACHE.list({ prefix: "gh:" })).keys) await env.CACHE.delete(key.name);
  vi.stubGlobal("fetch", createMockFetch(worldRoutes(defaultWorld())));
});
afterEach(() => vi.unstubAllGlobals());


describe("runVerificationPoll", () => {
  it("does nothing (no GitHub request) when there is no claim", async () => {
    const mock = createMockFetch([]);
    vi.stubGlobal("fetch", mock);
    const result = await runVerificationPoll(withToken, { now });
    expect(result.stop).toBe("no_work");
    expect(mock).not.toHaveBeenCalled();
  });

  it("prunes old notifications only on the hourly run (the first 10 minutes of the hour)", async () => {
    const user = await soul();
    const old = { userId: user.id, kind: "streak", dedupeKey: "old", title: "t", body: "b", createdAt: new Date(NOW.getTime() - 91 * DAY) };
    await db().insert(notifications).values(old);
    await runVerificationPoll(withToken, { now: () => new Date(NOW.getTime() + 25 * MIN) });
    expect(await db().select().from(notifications)).toHaveLength(1);
    await runVerificationPoll(withToken, { now: () => new Date(NOW.getTime() + 65 * MIN) });
    expect(await db().select().from(notifications)).toHaveLength(0);
  });

  it("verifies an in-progress claim nobody has checked", async () => {
    const { ids } = await seedGraveWithQuests(["ci"]);
    const user = await soul();
    await claimQuests(user.id, [ids.ci!]);
    const result = await runVerificationPoll(withToken, { now });
    expect(result.groupsVisited).toBe(1);
    const [row] = await db().select().from(claims);
    expect(row!.status).toBe("verified");
  });

  it("skips an in-progress group checked in the last 30 minutes unless a webhook marked it due", async () => {
    const { ids } = await seedGraveWithQuests(["ci"]);
    const user = await soul();
    const [row] = await claimQuests(user.id, [ids.ci!]);
    await db().update(claims).set({ lastCheckAt: new Date(NOW.getTime() - 10 * MIN) }).where(eq(claims.id, row!.id));
    expect((await runVerificationPoll(withToken, { now })).groupsVisited).toBe(0);
    await db().update(claims).set({ due: true }).where(eq(claims.id, row!.id));
    expect((await runVerificationPoll(withToken, { now })).groupsVisited).toBe(1);
  });

  it("puts due groups first, then the longest unchecked", async () => {
    const { ids } = await seedGraveWithQuests(["ci"]);
    const a = await soul("soul-a", 3001);
    const b = await soul("soul-b", 3002);
    const c = await soul("soul-c", 3003);
    const [ra] = await claimQuests(a.id, [ids.ci!]);
    const [rb] = await claimQuests(b.id, [ids.ci!]);
    const [rc] = await claimQuests(c.id, [ids.ci!]);
    await db().update(claims).set({ lastCheckAt: new Date(NOW.getTime() - 40 * MIN) }).where(eq(claims.id, ra!.id));
    await db().update(claims).set({ lastCheckAt: new Date(NOW.getTime() - 90 * MIN) }).where(eq(claims.id, rb!.id));
    await db().update(claims).set({ lastCheckAt: new Date(NOW.getTime() - 35 * MIN), due: true }).where(eq(claims.id, rc!.id));
    vi.stubGlobal("fetch", worldFor("soul-a", "soul-b", "soul-c"));
    // Each run writes last_check_at = NOW; the claims' event ids show the order they were visited in.
    // A group costs about 16 subrequests, so a 45-subrequest run reaches two groups; the third waits for the next run.
    const first = await runVerificationPoll(withToken, { now });
    expect(first.stop).toBe("budget");
    await runVerificationPoll(withToken, { now });
    const order = await env.DB.prepare(
      "SELECT c.user_id AS soul FROM claim_events e JOIN claims c ON c.id = e.claim_id GROUP BY c.user_id ORDER BY MIN(e.id)",
    ).all<{ soul: number }>();
    expect(order.results.map((r) => r.soul)).toEqual([c.id, b.id, a.id]);
  });

  it("ignores claims older than the 60-day window unless due", async () => {
    const { ids } = await seedGraveWithQuests(["ci"]);
    const user = await soul();
    const [row] = await claimQuests(user.id, [ids.ci!]);
    await db().update(claims).set({ claimedAt: new Date(NOW.getTime() - 61 * DAY) }).where(eq(claims.id, row!.id));
    expect((await runVerificationPoll(withToken, { now })).groupsVisited).toBe(0);
  });

  it("revisits a fully verified group waiting for its merge only every 6 hours, and never once risen", async () => {
    const { grave, ids } = await seedGraveWithQuests(["ci"]);
    const user = await soul();
    const [row] = await claimQuests(user.id, [ids.ci!]);
    await db().update(claims).set({ status: "verified", verifiedAt: NOW, lastCheckAt: new Date(NOW.getTime() - 2 * 3_600_000) }).where(eq(claims.id, row!.id));
    expect((await runVerificationPoll(withToken, { now })).groupsVisited).toBe(0);
    await db().update(claims).set({ lastCheckAt: new Date(NOW.getTime() - 7 * 3_600_000) }).where(eq(claims.id, row!.id));
    expect((await runVerificationPoll(withToken, { now })).groupsVisited).toBe(1);
    await db().update(claims).set({ lastCheckAt: new Date(NOW.getTime() - 7 * 3_600_000) }).where(eq(claims.id, row!.id));
    await db().insert(risings).values({ graveId: grave.id, userId: user.id, kind: "fork", tierAtRising: "restless", risenAt: NOW });
    expect((await runVerificationPoll(withToken, { now })).groupsVisited).toBe(0);
  });

  it("stops before the budget runs out and leaves the rest for the next run", async () => {
    const { ids } = await seedGraveWithQuests(["ci"]);
    const logins = Array.from({ length: 12 }, (_, i) => `soul${i}`);
    for (const [i, login] of logins.entries()) {
      const s = await soul(login, 4000 + i);
      await claimQuests(s.id, [ids.ci!]);
    }
    vi.stubGlobal("fetch", worldFor(...logins));
    const result = await runVerificationPoll(withToken, { now });
    expect(result.stop).toBe("budget");
    expect(result.groupsVisited).toBeGreaterThan(0);
    expect(result.groupsVisited).toBeLessThan(12);
    expect(result.requestsUsed).toBeLessThanOrEqual(45);
  });

  it("deletes webhook deliveries older than 7 days and keeps newer ones", async () => {
    await db().insert(webhookDeliveries).values([
      { id: "old", receivedAt: new Date(NOW.getTime() - 8 * DAY) },
      { id: "new", receivedAt: new Date(NOW.getTime() - 1 * DAY) },
    ]);
    await runVerificationPoll(env, { now });
    expect((await db().select().from(webhookDeliveries)).map((d) => d.id)).toEqual(["new"]);
  });

  it("stops with no_credentials and changes nothing when GitHub isn't configured", async () => {
    const { ids } = await seedGraveWithQuests(["ci"]);
    const user = await soul();
    await claimQuests(user.id, [ids.ci!]);
    const result = await runVerificationPoll(env, { now });
    expect(result.stop).toBe("no_credentials");
    const [row] = await db().select().from(claims);
    expect(row!.status).toBe("in_progress");
  });

  it("isolates a group whose grave is gone from the others", async () => {
    const { ids } = await seedGraveWithQuests(["ci"]);
    const a = await soul("ada-demo", 1001);
    await claimQuests(a.id, [ids.ci!]);
    await insertGrave({ id: "other--gone", githubRepoId: 8, owner: "other", name: "gone", status: "removed" });
    const result = await runVerificationPoll(withToken, { now });
    expect(result.groupsVisited).toBe(1);
  });
});

describe("scheduled dispatch", () => {
  const ctx = () => {
    const pending: Promise<unknown>[] = [];
    return { ctx: { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException() {} } as unknown as ExecutionContext, pending };
  };

  it("runs the scan on the scan cron and the poll on the poll cron", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    for (const [cron, expected] of [[SCAN_CRON, "scan run:"], [POLL_CRON, "verify poll:"]] as const) {
      const { ctx: c, pending } = ctx();
      await scheduled({ cron, scheduledTime: NOW.getTime(), noRetry() {} } as ScheduledController, env, c);
      await Promise.all(pending);
      expect(log.mock.calls.some((args) => String(args[0]).startsWith(expected))).toBe(true);
      log.mockClear();
    }
    log.mockRestore();
  });

  it("logs and does nothing for an unknown cron", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { ctx: c, pending } = ctx();
    await scheduled({ cron: "0 0 * * *", scheduledTime: 0, noRetry() {} } as ScheduledController, env, c);
    expect(pending).toHaveLength(0);
    expect(err).toHaveBeenCalledWith("unknown cron", "0 0 * * *");
    err.mockRestore();
  });

  it("declares both crons in wrangler.jsonc", () => {
    const config = wranglerConfig;
    expect(config).toContain(`"${SCAN_CRON}"`);
    expect(config).toContain(`"${POLL_CRON}"`);
  });
});
