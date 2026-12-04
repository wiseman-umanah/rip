import { Hono } from "hono";
import type { AppEnv } from "../env";

/**
 * `GET /api/health`: the Worker answers. `GET /api/health?deep=1` also checks that D1 and KV respond (two
 * subrequests); it answers 503 when either fails, so an uptime monitor can watch it.
 */
export const health = new Hono<AppEnv>().get("/health", async (c) => {
  c.header("Cache-Control", "no-store");
  if (c.req.query("deep") === undefined) return c.json({ ok: true });
  const check = async (f: () => Promise<unknown>) => {
    try {
      await f();
      return true;
    } catch {
      return false;
    }
  };
  const [db, kv] = await Promise.all([check(() => c.env.DB.prepare("SELECT 1").first()), check(() => c.env.CACHE.get("health:probe"))]);
  return c.json({ ok: db && kv, db, kv }, db && kv ? 200 : 503);
});
