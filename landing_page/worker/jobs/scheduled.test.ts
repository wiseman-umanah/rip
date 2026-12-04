import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import wranglerConfig from "../../wrangler.jsonc?raw";
import { discoveryCycle, graves, scanSlices } from "../db/schema";
import type { Bindings } from "../env";
import app from "../index";
import { createMockFetch, json, type MockRoute } from "../test/mock-fetch";
import { DAY, NOW, db, insertGrave, repoJson, resetScanTables, scanRoutes } from "../test/scan-fixtures";
import { runScan } from "./scheduled";
import { WEIGHTS } from "./weights";

beforeEach(resetScanTables);

const withToken = Object.create(env, { GITHUB_TOKEN: { value: "pat" } }) as Bindings;
const options = (fetchFn: typeof fetch) => ({ fetch: fetchFn, now: () => NOW, sleep: async () => {} });
const search = { match: "/search/repositories", respond: json({ total_count: 0, items: [] }) };

function repoRoutes(id: number, name: string) {
  return scanRoutes({ repoId: id, name, repo: repoJson({ id, name }) });
}

describe("runScan", () => {
  it("does no GitHub work without credentials and phase 1 stays untouched", async () => {
    const mock = createMockFetch([]);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const summary = await runScan(env, options(mock));
    expect(summary).toEqual({ requestsUsed: 0, stop: "no_credentials", gravesScored: 0 });
    expect(mock.calls).toHaveLength(0);
    expect(spy.mock.calls.flat().join(" ")).not.toMatch(/ghp|token=|BEGIN/);
    spy.mockRestore();
    const health = await app.request("/api/health", {}, env);
    expect(health.status).toBe(200);
  });

  it("runs rescan, then pending, then discovery, in that order", async () => {
    await insertGrave({ id: "o--due", githubRepoId: 7, name: "kanban", status: "active", scannedAt: NOW, nextScanAt: new Date(NOW.getTime() - DAY) });
    await insertGrave({ id: "o--wait", githubRepoId: 9, name: "second", status: "pending" });
    const mock = createMockFetch([...repoRoutes(7, "kanban"), ...repoRoutes(9, "second"), search]);
    const summary = await runScan(withToken, options(mock));
    const urls = mock.calls.map((c) => c.url);
    const at = (part: string) => urls.findIndex((u) => u.includes(part));
    expect(at("/repositories/7")).toBeGreaterThanOrEqual(0);
    expect(at("/repositories/7")).toBeLessThan(at("/repositories/9"));
    expect(at("/repositories/9")).toBeLessThan(at("/search/repositories"));
    expect(summary.gravesScored).toBe(2);
    expect(summary.requestsUsed).toBeLessThanOrEqual(WEIGHTS.subrequestBudget);
  });

  it("holds the reserve back so discovery still searches behind a long backlog", async () => {
    const routes: MockRoute[] = [search];
    for (let id = 10; id < 18; id++) {
      await insertGrave({ id: `o--r${id}`, githubRepoId: id, name: `r${id}`, stars: 1000 - id });
      routes.push(...repoRoutes(id, `r${id}`));
    }
    const mock = createMockFetch(routes);
    const summary = await runScan(withToken, options(mock));
    expect(summary.stop).toBe("request_limit");
    expect(mock.calls.some((c) => c.url.includes("/search/repositories"))).toBe(true);
    expect(summary.requestsUsed).toBeLessThanOrEqual(WEIGHTS.subrequestBudget);
    const left = await db().select().from(graves).where(eq(graves.status, "pending"));
    expect(left.length).toBeGreaterThan(0);
  });

  it("ends before any GitHub request while a recorded limit is still in force", async () => {
    const reset = NOW.getTime() / 1000 + 600;
    await env.CACHE.put("gh:ratelimit", JSON.stringify({ core: { limit: 5000, remaining: 10, resetAt: reset * 1000 } }));
    await insertGrave({ status: "pending" });
    const mock = createMockFetch([]);
    const summary = await runScan(withToken, options(mock));
    expect(summary.stop).toBe("rate_limited");
    expect(mock.calls).toHaveLength(0);
  });

  it("ends the run when GitHub rate limits a request", async () => {
    await insertGrave({ status: "pending" });
    const mock = createMockFetch([{ match: "/repositories/7", respond: json({}, 429, { "retry-after": "60" }) }]);
    const summary = await runScan(withToken, options(mock));
    expect(summary.stop).toBe("rate_limited");
    expect(mock.calls.some((c) => c.url.includes("/search/"))).toBe(false);
  });

  it("reports no_work when nothing is due and discovery is resting", async () => {
    await db().insert(scanSlices).values({ id: "x", query: "q", page: 1, state: "done" });
    await db().insert(discoveryCycle).values({ id: 1, startedAt: NOW });
    const mock = createMockFetch([]);
    const summary = await runScan(withToken, options(mock));
    expect(summary.stop).toBe("no_work");
    expect(mock.calls).toHaveLength(0);
  });
});

describe("wiring", () => {
  it("defines the 10-minute cron in wrangler.jsonc", () => {
    // The scan's schedule, plus phase 3's verification poll five minutes after it.
    expect(wranglerConfig).toMatch(/"crons":\s*\[\s*"\*\/10 \* \* \* \*",\s*"5-55\/10 \* \* \* \*"\s*\]/);
  });
  it("exposes scheduled on the Worker export", () => {
    expect(typeof app.scheduled).toBe("function");
    expect(typeof app.fetch).toBe("function");
  });
  it("starts no scan from an HTTP route", async () => {
    for (const path of ["/api/scan", "/api/scan/run"]) {
      expect((await app.request(path, { method: "POST" }, env)).status).toBe(404);
    }
    // /api/graves/:id exists now and answers 405 to POST; it still starts nothing.
    expect((await app.request("/api/graves/scan", { method: "POST" }, env)).status).toBe(405);
    // The owner-only admin route does not exist without ADMIN_TOKEN.
    expect((await app.request("/api/admin/scan", { method: "POST" }, env)).status).toBe(404);
  });
});
