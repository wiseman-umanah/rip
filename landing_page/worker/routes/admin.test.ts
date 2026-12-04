import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bindings } from "../env";
import app from "../index";
import { createMockFetch, json } from "../test/mock-fetch";
import { insertGrave, repoJson, resetScanTables, scanRoutes } from "../test/scan-fixtures";

beforeEach(resetScanTables);
afterEach(() => vi.unstubAllGlobals());

const search = { match: "/search/repositories", respond: json({ total_count: 0, items: [] }) };
const withAdmin = (token?: string) =>
  Object.create(env, { GITHUB_TOKEN: { value: "pat" }, ...(token ? { ADMIN_TOKEN: { value: token } } : {}) }) as Bindings;
const scan = (headers: Record<string, string>, e: Bindings, method = "POST") =>
  app.request("/api/admin/scan", { method, headers }, e);

describe("POST /api/admin/scan", () => {
  it("is a 404 when ADMIN_TOKEN is not set, whatever is sent", async () => {
    const mock = createMockFetch([]);
    vi.stubGlobal("fetch", mock);
    const res = await scan({ Authorization: "Bearer anything" }, withAdmin());
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: "not_found", message: "Not found." } });
    expect((await scan({}, withAdmin(), "GET")).status).toBe(404);
    expect(mock.calls).toHaveLength(0);
  });

  it("is a 404 when ADMIN_TOKEN is blank", async () => {
    expect((await scan({ Authorization: "Bearer " }, withAdmin("  "))).status).toBe(404);
  });

  it("answers 401 for a missing or wrong token, without running a scan", async () => {
    const mock = createMockFetch([]);
    vi.stubGlobal("fetch", mock);
    for (const headers of [{} as Record<string, string>, { Authorization: "Bearer nope" }, { Authorization: "Bearer s3cret-extra" }, { Authorization: "s3cret" }, { Authorization: "Basic s3cret" }]) {
      const res = await scan(headers, withAdmin("s3cret"));
      expect(res.status, JSON.stringify(headers)).toBe(401);
      expect(JSON.stringify(await res.json())).not.toContain("s3cret");
    }
    expect(mock.calls).toHaveLength(0);
  });

  it("answers 405 for other methods once the secret is set", async () => {
    expect((await scan({ Authorization: "Bearer s3cret" }, withAdmin("s3cret"), "GET")).status).toBe(405);
  });

  it("runs exactly one scan batch and reports it", async () => {
    await insertGrave({ id: "hollow-oak--kanban", githubRepoId: 7, status: "pending" });
    const mock = createMockFetch([...scanRoutes({ repo: repoJson() }), search]);
    vi.stubGlobal("fetch", mock);
    const res = await scan({ Authorization: "Bearer s3cret" }, withAdmin("s3cret"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { requestsUsed: number; stop: string; gravesScored: number };
    expect(Object.keys(body).sort()).toEqual(["gravesScored", "requestsUsed", "stop"]);
    expect(body.gravesScored).toBe(1);
    expect(body.requestsUsed).toBeGreaterThan(0);
    expect(body.requestsUsed).toBeLessThanOrEqual(45);
    expect(mock.calls.filter((c) => c.url.includes("/search/repositories"))).toHaveLength(1);
  });

  it("reports no_credentials when the app has no GitHub access", async () => {
    const e = Object.create(env, { ADMIN_TOKEN: { value: "s3cret" } }) as Bindings;
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await scan({ Authorization: "Bearer s3cret" }, e);
    spy.mockRestore();
    expect(await res.json()).toEqual({ requestsUsed: 0, stop: "no_credentials", gravesScored: 0 });
  });
});
