import type { Context, Next } from "hono";
import { isDevelopment, type AppEnv, type Bindings, type RateLimiter } from "../env";
import { jsonError } from "./require-soul";

/** Paths with their own protection that must never be throttled by IP: GitHub's signed webhook and the health check. */
const EXEMPT = new Set(["/api/github/webhook", "/api/health"]);

const tooMany = (c: Context, period: number) => {
  c.header("Retry-After", String(period));
  c.header("Cache-Control", "no-store");
  return c.json(jsonError("rate_limited", "Too many requests. The dead need a moment."), 429);
};

/**
 * Checks one key against a limiter. A limiter that is missing or fails lets the request through: an outage of the
 * limiter must never take the site down with it. Development (`wrangler dev`, the test suite) is never limited;
 * every other environment is (the same fail-safe rule as `isProduction`).
 */
export async function allowed(env: Pick<Bindings, "ENVIRONMENT">, limiter: RateLimiter | undefined, key: string): Promise<boolean> {
  if (!limiter || isDevelopment(env)) return true;
  try {
    return (await limiter.limit({ key })).success;
  } catch {
    return true;
  }
}

/** Per-IP limit on every `/api` request (except the exempt paths). The key is the client IP Cloudflare saw. */
export async function ipRateLimit(c: Context<AppEnv>, next: Next) {
  if (EXEMPT.has(c.req.path)) return next();
  const ip = c.req.header("CF-Connecting-IP") ?? "unknown";
  if (!(await allowed(c.env, c.env.IP_LIMITER, `ip:${ip}`))) return tooMany(c, 60);
  return next();
}

/** Per-soul limit on state-changing requests; called from `guard` once the soul is known. */
export async function soulAllowed(env: Bindings, soulId: number): Promise<boolean> {
  return allowed(env, env.SOUL_LIMITER, `soul:${soulId}`);
}

export { tooMany };
