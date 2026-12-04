import { Hono } from "hono";
import { ClientErrorSchema } from "../../shared/client-error";
import type { AppEnv } from "../env";
import { originAllowed } from "../lib/origin";
import { jsonError } from "../middleware/require-soul";

/**
 * Phase 5 operations routes: the browser's error reports, and the owner's test error. Both end up in Workers Logs
 * (`observability` in wrangler.jsonc), which is the error report: no third-party service sees anything.
 */
export const ops = new Hono<AppEnv>();

/** Strips anything that looks like a secret or a personal value out of a free-text message before it is logged. */
export function scrub(text: string): string {
  return text
    .replace(/https?:\/\/\S+/g, "<url>")
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, "<email>")
    .replace(/\b(gh[pousr]_|github_pat_)[A-Za-z0-9_]+/g, "<token>")
    .replace(/\b[A-Fa-f0-9]{32,}\b/g, "<hex>")
    .slice(0, 300);
}

ops.post("/errors", async (c) => {
  c.header("Cache-Control", "no-store");
  // Only the site itself reports: a page elsewhere can't fill the logs.
  if (!originAllowed(c.req, c.env)) return c.json(jsonError("forbidden", "Cross-origin report refused."), 403);
  if (Number(c.req.header("Content-Length") ?? 0) > 4096) return c.json(jsonError("payload_too_large", "Too large."), 413);
  const body = ClientErrorSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json(jsonError("bad_request", "Not an error report."), 400);
  const r = body.data;
  console.error(
    "client error",
    JSON.stringify({ kind: r.kind, path: r.path, message: scrub(r.message), source: r.source ? scrub(r.source) : undefined }),
  );
  return c.body(null, 204);
});
ops.on(["GET", "PUT", "PATCH", "DELETE"], "/errors", (c) => {
  c.header("Allow", "POST");
  return c.json(jsonError("method_not_allowed", "Use POST."), 405);
});
