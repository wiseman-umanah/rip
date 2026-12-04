import { Hono } from "hono";
import type { AppEnv } from "../env";
import { runScan } from "../jobs/scheduled";
import { sha256Hex } from "../lib/crypto";
import { jsonError } from "../middleware/require-soul";

export const admin = new Hono<AppEnv>();

/** Compares two secrets without stopping at the first different character: both are hashed to equal length first. */
async function sameSecret(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([sha256Hex(a), sha256Hex(b)]);
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha.charCodeAt(i) ^ hb.charCodeAt(i);
  return diff === 0;
}

// Owner-only: runs exactly one scan batch, the same entry point the cron calls. Each call is its own
// invocation with its own budget, so the owner can fill the graveyard quickly after the first deploy.
admin.use("/admin/scan", async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
});

admin.all("/admin/scan", async (c) => {
  const secret = c.env.ADMIN_TOKEN?.trim();
  // Not configured: the route does not exist.
  if (!secret) return c.json(jsonError("not_found", "Not found."), 404);
  if (c.req.method !== "POST") {
    c.header("Allow", "POST");
    return c.json(jsonError("method_not_allowed", "Use POST."), 405);
  }
  const match = /^Bearer (.+)$/.exec(c.req.header("Authorization") ?? "");
  if (!match || !(await sameSecret(match[1]!, secret))) {
    c.header("WWW-Authenticate", "Bearer");
    return c.json(jsonError("unauthorized", "Wrong token."), 401);
  }
  return c.json(await runScan(c.env));
});

/**
 * Owner-only: throws on purpose so the owner can see an error arrive in Workers Logs ("unhandled error
 * TestError"). Same token rules as /admin/scan.
 */
admin.all("/admin/test-error", async (c) => {
  c.header("Cache-Control", "no-store");
  const secret = c.env.ADMIN_TOKEN?.trim();
  if (!secret) return c.json(jsonError("not_found", "Not found."), 404);
  if (c.req.method !== "POST") {
    c.header("Allow", "POST");
    return c.json(jsonError("method_not_allowed", "Use POST."), 405);
  }
  const match = /^Bearer (.+)$/.exec(c.req.header("Authorization") ?? "");
  if (!match || !(await sameSecret(match[1]!, secret))) {
    c.header("WWW-Authenticate", "Bearer");
    return c.json(jsonError("unauthorized", "Wrong token."), 401);
  }
  const error = new Error("Revenant test error: if you can read this in Workers Logs, error reporting works.");
  error.name = "TestError";
  throw error;
});
