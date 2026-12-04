import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claims, notifications, sessions, users, xpEvents } from "../db/schema";
import type { Bindings, RateLimiter } from "../env";
import app from "../index";
import { sessionCookieName } from "../lib/cookies";
import { createSession } from "../lib/sessions";
import { NOW, db, resetScanTables } from "../test/scan-fixtures";
import { claimQuests, seedGraveWithQuests, soul } from "../test/verify-fixtures";
import { scrub } from "./ops";

const ORIGIN = "http://localhost";

beforeEach(resetScanTables);
afterEach(() => vi.restoreAllMocks());

/** A limiter that allows the first `n` calls per key, recording every key it saw. */
function fakeLimiter(n: number): RateLimiter & { keys: string[] } {
  const counts = new Map<string, number>();
  const keys: string[] = [];
  return {
    keys,
    async limit({ key }) {
      keys.push(key);
      const c = (counts.get(key) ?? 0) + 1;
      counts.set(key, c);
      return { success: c <= n };
    },
  };
}

const withEnv = (over: Record<string, unknown>) =>
  Object.create(env, Object.fromEntries(Object.entries(over).map(([k, v]) => [k, { value: v }]))) as Bindings;

async function signedIn(bindings: Bindings = env) {
  const user = await soul();
  const token = await createSession(db(), user.id);
  return { user, cookie: `${sessionCookieName(bindings)}=${token}` };
}

describe("rate limits", () => {
  it("limits /api per client IP in production, with a 429 and Retry-After", async () => {
    const ip = fakeLimiter(2);
    const prod = withEnv({ ENVIRONMENT: "production", IP_LIMITER: ip });
    const get = (addr: string) => app.request("/api/graves", { headers: { "CF-Connecting-IP": addr } }, prod);
    expect((await get("203.0.113.5")).status).not.toBe(429);
    expect((await get("203.0.113.5")).status).not.toBe(429);
    const third = await get("203.0.113.5");
    expect(third.status).toBe(429);
    expect(third.headers.get("Retry-After")).toBe("60");
    expect(((await third.json()) as { error: { code: string } }).error.code).toBe("rate_limited");
    // Another visitor is unaffected.
    expect((await get("198.51.100.7")).status).not.toBe(429);
    expect(ip.keys[0]).toBe("ip:203.0.113.5");
  });

  it("never limits the GitHub webhook or the health check", async () => {
    const prod = withEnv({ ENVIRONMENT: "production", IP_LIMITER: fakeLimiter(0) });
    expect((await app.request("/api/health", {}, prod)).status).toBe(200);
    expect((await app.request("/api/github/webhook", { method: "POST", body: "{}" }, prod)).status).not.toBe(429);
  });

  it("lets requests through when the limiter itself fails, and never limits development", async () => {
    const broken: RateLimiter = { limit: () => Promise.reject(new Error("down")) };
    expect((await app.request("/api/graves", {}, withEnv({ ENVIRONMENT: "production", IP_LIMITER: broken }))).status).not.toBe(429);
    expect((await app.request("/api/graves", {}, withEnv({ ENVIRONMENT: "development", IP_LIMITER: fakeLimiter(0) }))).status).not.toBe(429);
  });

  it("limits a soul's writes on top of the IP limit", async () => {
    const perSoul = fakeLimiter(1);
    const prod = withEnv({ ENVIRONMENT: "production", SOUL_LIMITER: perSoul });
    const { user, cookie } = await signedIn(prod);
    const mark = () =>
      app.request(
        "/api/notifications/read",
        { method: "POST", headers: { Cookie: cookie, Origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ upTo: 1 }) },
        prod,
      );
    expect((await mark()).status).toBe(200);
    expect((await mark()).status).toBe(429);
    expect(perSoul.keys).toEqual([`soul:${user.id}`, `soul:${user.id}`]);
  });
});

describe("security headers", () => {
  it("are on every API answer", async () => {
    const res = await app.request("/api/health", {}, env);
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    expect(res.headers.get("Strict-Transport-Security")).toContain("max-age=31536000");
  });
});

describe("DELETE /api/me (account deletion)", () => {
  it("removes the soul and everything tied to them, clears the cookie, and signs them out", async () => {
    const { grave, ids } = await seedGraveWithQuests(["ci"]);
    const { user, cookie } = await signedIn();
    await claimQuests(user.id, [ids.ci!]);
    await db().insert(xpEvents).values({ userId: user.id, kind: "quest", source: "quest:1", graveId: grave.id, amount: 24, createdAt: NOW });
    await db().insert(notifications).values({ userId: user.id, kind: "perk", dedupeKey: "k", title: "t", body: "b", createdAt: NOW });
    const res = await app.request("/api/me", { method: "DELETE", headers: { Cookie: cookie, Origin: ORIGIN } }, env);
    expect(res.status).toBe(204);
    expect(res.headers.getSetCookie().join(";")).toMatch(/revenant_session=;|Max-Age=0/);
    expect(await db().select().from(users).where(eq(users.id, user.id))).toHaveLength(0);
    for (const table of [sessions, claims, xpEvents, notifications]) expect(await db().select().from(table)).toHaveLength(0);
    expect((await app.request("/api/me", { headers: { Cookie: cookie } }, env)).status).toBe(401);
  });

  it("refuses a signed-out or cross-origin request", async () => {
    const { user, cookie } = await signedIn();
    expect((await app.request("/api/me", { method: "DELETE" }, env)).status).toBe(401);
    expect((await app.request("/api/me", { method: "DELETE", headers: { Cookie: cookie, Origin: "https://evil.example" } }, env)).status).toBe(403);
    expect(await db().select().from(users).where(eq(users.id, user.id))).toHaveLength(1);
  });
});

describe("POST /api/errors", () => {
  const report = (body: unknown, origin = ORIGIN) =>
    app.request("/api/errors", { method: "POST", headers: { Origin: origin, "content-type": "application/json" }, body: JSON.stringify(body) }, env);

  it("logs a scrubbed report and answers 204", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await report({ kind: "error", message: "boom at https://x.example/?t=1 for ada@example.com ghp_abcdef123", path: "/graveyard" });
    expect(res.status).toBe(204);
    expect(log).toHaveBeenCalledWith("client error", expect.any(String));
    const line = String(log.mock.calls[0]![1]);
    expect(line).toContain("/graveyard");
    expect(line).not.toMatch(/x\.example|ada@example|ghp_abc/);
  });

  it("refuses bad reports, query strings, extra fields, other sites and other methods", async () => {
    expect((await report({ kind: "error", message: "x", path: "/graveyard?grave=a--b" })).status).toBe(400);
    expect((await report({ kind: "error", message: "x", path: "/", cookie: "y" })).status).toBe(400);
    expect((await report({ kind: "nope", message: "x", path: "/" })).status).toBe(400);
    expect((await report({ kind: "error", message: "x", path: "/" }, "https://evil.example")).status).toBe(403);
    expect((await app.request("/api/errors", {}, env)).status).toBe(405);
  });

  it("scrubs urls, emails, tokens and long hex", () => {
    expect(scrub("see https://a.b/c and me@x.io with github_pat_ABC_123 and " + "a".repeat(40))).toBe("see <url> and <email> with <token> and <hex>");
  });
});

describe("health and the test error", () => {
  it("checks D1 and KV on ?deep", async () => {
    const res = await app.request("/api/health?deep=1", {}, env);
    expect(await res.json()).toEqual({ ok: true, db: true, kv: true });
  });

  it("throws a TestError for the owner only, with no internals in the body", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await app.request("/api/admin/test-error", { method: "POST" }, env)).status).toBe(404);
    const owner = withEnv({ ADMIN_TOKEN: "s3cret" });
    expect((await app.request("/api/admin/test-error", { method: "POST", headers: { Authorization: "Bearer nope" } }, owner)).status).toBe(401);
    const res = await app.request("/api/admin/test-error", { method: "POST", headers: { Authorization: "Bearer s3cret" } }, owner);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("Revenant test error");
    expect(log).toHaveBeenCalledWith("unhandled error", "TestError", "POST", "/api/admin/test-error");
  });
});
