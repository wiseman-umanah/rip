import { and, eq, inArray, sql } from "drizzle-orm";
import { Hono } from "hono";
import { getDb, type Db } from "../db/client";
import { claims, graves, installationLinks, quests, webhookDeliveries } from "../db/schema";
import type { AppEnv } from "../env";
import { verifySignature } from "../github/webhook-signature";
import { runVerification } from "../jobs/verify";
import { QUEST_LIMITS } from "../jobs/weights";
import { openGithub } from "../lib/github-access";
import { isHandledEvent, parseWebhook, type WebhookAction } from "../lib/webhook-events";
import { jsonError } from "../middleware/require-soul";

export const webhook = new Hono<AppEnv>();

const lower = (s: string) => s.toLowerCase();

/** Marks the matching in-progress claims due and returns the (soul, grave) groups that were marked. */
async function markDue(db: Db, action: WebhookAction): Promise<Array<{ soulId: number; graveId: string }>> {
  let where;
  switch (action.kind) {
    case "repo_activity": {
      // Only souls who linked this installation to themselves: a delivery can't make strangers' claims due.
      if (action.installationId === null) return [];
      const linked = db
        .select({ userId: installationLinks.userId })
        .from(installationLinks)
        .where(eq(installationLinks.installationId, action.installationId));
      where = and(
        eq(claims.status, "in_progress"),
        sql`lower(${claims.forkOwner}) = ${lower(action.owner)}`,
        sql`lower(${claims.forkName}) = ${lower(action.name)}`,
        inArray(claims.userId, linked),
      );
      break;
    }
    case "pull_request": {
      if (!action.headFullName) return [];
      const [owner, name] = action.headFullName.split("/");
      if (!owner || !name) return [];
      const graveIds = db
        .select({ id: graves.id })
        .from(graves)
        .where(and(sql`lower(${graves.owner}) = ${lower(action.upstreamOwner)}`, sql`lower(${graves.name}) = ${lower(action.upstreamName)}`));
      const questIds = db.select({ id: quests.id }).from(quests).where(inArray(quests.graveId, graveIds));
      // Verified claims too: a merge is what raises a grave whose quests are all done.
      where = and(
        inArray(claims.status, ["in_progress", "verified"]),
        inArray(claims.questId, questIds),
        sql`lower(${claims.forkOwner}) = ${lower(owner)}`,
        sql`lower(${claims.forkName}) = ${lower(name)}`,
      );
      break;
    }
    case "installation_changed": {
      const linked = db
        .select({ userId: installationLinks.userId })
        .from(installationLinks)
        .where(eq(installationLinks.installationId, action.installationId));
      where = and(eq(claims.status, "in_progress"), inArray(claims.userId, linked));
      break;
    }
    case "installation_deleted":
      return [];
  }
  const marked = await db
    .update(claims)
    .set({ due: true })
    .where(where)
    .returning({ userId: claims.userId, questId: claims.questId });
  if (marked.length === 0) return [];
  const rows = await db
    .select({ id: quests.id, graveId: quests.graveId })
    .from(quests)
    .where(inArray(quests.id, [...new Set(marked.map((m) => m.questId))]));
  const graveOf = new Map(rows.map((r) => [r.id, r.graveId]));
  const groups = new Map<string, { soulId: number; graveId: string }>();
  for (const m of marked) {
    const graveId = graveOf.get(m.questId);
    if (graveId) groups.set(`${m.userId}|${graveId}`, { soulId: m.userId, graveId });
  }
  return [...groups.values()];
}

/**
 * GitHub webhook deliveries. Protected by the signature, not by cookies or origin: the raw body is checked
 * against X-Hub-Signature-256 before anything is parsed or stored. A delivery only marks claims as due and
 * then, after the response is on its way, runs one verification if the budget allows; the poll does the rest.
 * Nothing is logged beyond the event type and the delivery id.
 */
webhook.post("/github/webhook", async (c) => {
  const secret = c.env.GITHUB_WEBHOOK_SECRET?.trim();
  if (!secret) return c.json(jsonError("service_unavailable", "Webhooks are not configured."), 503);

  const declared = Number(c.req.header("Content-Length") ?? "0");
  if (declared > QUEST_LIMITS.webhookMaxBytes) return c.json(jsonError("payload_too_large", "Delivery too large."), 413);
  const raw = await c.req.text();
  if (new TextEncoder().encode(raw).length > QUEST_LIMITS.webhookMaxBytes) {
    return c.json(jsonError("payload_too_large", "Delivery too large."), 413);
  }
  if (!(await verifySignature(raw, secret, c.req.header("X-Hub-Signature-256")))) {
    return c.json(jsonError("unauthorized", "Bad signature."), 401);
  }

  const event = c.req.header("X-GitHub-Event");
  const delivery = c.req.header("X-GitHub-Delivery") ?? "";
  if (!/^[A-Za-z0-9-]{1,100}$/.test(delivery)) return c.json(jsonError("bad_request", "Missing delivery id."), 400);
  console.log("webhook", event ?? "unknown", delivery);

  const db = getDb(c.env.DB);
  // The delivery id first: a redelivery of something already seen does nothing.
  const inserted = await db.insert(webhookDeliveries).values({ id: delivery, receivedAt: new Date() }).onConflictDoNothing().returning();
  if (inserted.length === 0) return c.json({ ok: true, duplicate: true });

  if (!isHandledEvent(event)) return c.json({ ok: true, handled: false }, 202);

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return c.json(jsonError("bad_request", "Invalid JSON."), 400);
  }
  const action = parseWebhook(event, payload);
  if (!action) return c.json(jsonError("bad_request", "Unexpected payload."), 400);

  if (action.kind === "installation_deleted") {
    await db.delete(installationLinks).where(eq(installationLinks.installationId, action.installationId));
    return c.json({ ok: true });
  }

  const groups = await markDue(db, action);
  if (groups.length > 0) {
    // After the response: one verification for the first group, if credentials and budget allow.
    const work = (async () => {
      const github = await openGithub(c.env, () => new Date(), 2);
      if (!github.ok) return;
      await runVerification(
        { db, scan: github.scan, registry: github.registry, budget: github.budget, now: () => new Date() },
        groups[0]!,
      ).catch(() => undefined);
      await github.finish();
    })();
    try {
      c.executionCtx.waitUntil(work);
    } catch {
      // No execution context (tests): the claims stay due for the poll.
      void work.catch(() => undefined);
    }
  }
  return c.json({ ok: true, due: groups.length });
});

webhook.on(["GET", "PUT", "PATCH", "DELETE"], "/github/webhook", (c) => {
  c.header("Allow", "POST");
  return c.json(jsonError("method_not_allowed", "Use POST."), 405);
});
