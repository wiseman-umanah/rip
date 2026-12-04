import { createMiddleware } from "hono/factory";
import { originAllowed } from "../lib/origin";
import { soulAllowed, tooMany } from "./rate-limit";
import { jsonError, type SoulEnv } from "./require-soul";

/**
 * For signed-in state changes: `Cache-Control: no-store`, a 403 for any cross-origin request (CSRF), and a 429
 * when the soul is over its write limit.
 * Attach it to each route (`route.post(path, requireSoul, guard, handler)`), never with `use("*")` on a sub-app
 * mounted at "/": a wildcard there would also guard every other `/api` route.
 */
export const guard = createMiddleware<SoulEnv>(async (c, next) => {
  c.header("Cache-Control", "no-store");
  if (!originAllowed(c.req, c.env)) return c.json(jsonError("forbidden", "Cross-origin request refused."), 403);
  // Phase 5: a per-soul limit on writes, on top of the per-IP limit every /api request gets.
  if (!(await soulAllowed(c.env, c.get("soul").id))) return tooMany(c, 60);
  return next();
});
