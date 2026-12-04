import { and, count, eq, inArray, ne } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { GraveIdParamSchema } from "../../shared/grave";
import { CheckResponseSchema, ClaimBodySchema, QuestParamsSchema, type QuestsSignedInResponse } from "../../shared/quests";
import { getDb, type Db } from "../db/client";
import { claimEvents, claims, graves, quests, users } from "../db/schema";
import { lookupFork, resurrectBranch } from "../jobs/fork";
import { generateQuests, needsGeneration } from "../jobs/quest-generator";
import { questText } from "../jobs/quest-text";
import { parseStoredSignals } from "../jobs/signals";
import { runVerification } from "../jobs/verify";
import { QUEST_LIMITS } from "../jobs/weights";
import { clipEventText, eventLine } from "../lib/event-text";
import { openGithub } from "../lib/github-access";
import { listed } from "../lib/listed";
import { notifyCandle } from "../lib/progression";
import { buildQuestsView } from "../lib/quests-view";
import { guard } from "../middleware/guard";
import { jsonError, optionalSoul, requireSoul, type SoulEnv } from "../middleware/require-soul";

export const questRoutes = new Hono<SoulEnv>();

const QuestIdSchema = z.coerce.number().int().positive().max(2 ** 31);

const noStore = (c: { header(name: string, value: string): void }) => c.header("Cache-Control", "no-store");

/** A listed grave (active, or revived with a rising) by its URL id, or null. */
async function findListedGrave(db: Db, rawId: string) {
  const param = GraveIdParamSchema.safeParse({ id: rawId });
  if (!param.success) return { error: "bad_id" as const };
  const [row] = await db
    .select()
    .from(graves)
    .where(and(eq(graves.id, param.data.id), listed))
    .limit(1);
  return row ? { grave: row } : { error: "not_found" as const };
}

/**
 * Makes sure the grave has quests. The first read (or the first after a rescan) generates them from public
 * GitHub, registry and OSV data; later reads use what is stored and never call GitHub.
 */
async function ensureQuests(c: Context<SoulEnv>, db: Db, grave: typeof graves.$inferSelect): Promise<"ok" | "unavailable"> {
  if (!(await needsGeneration(db, grave))) return "ok";
  const github = await openGithub(c.env, () => new Date(), 1);
  const [existing] = await db.select({ n: count() }).from(quests).where(eq(quests.graveId, grave.id));
  const haveSome = Number(existing?.n ?? 0) > 0;
  if (!github.ok) return haveSome ? "ok" : "unavailable";
  const result = await generateQuests(
    { db, scan: github.scan, registry: github.registry, budget: github.budget, cache: c.env.CACHE, now: () => new Date() },
    grave,
  );
  await github.finish();
  // A failed regeneration keeps the quests that were there; only a grave with none at all is unavailable.
  return result.outcome === "generated" || haveSome ? "ok" : "unavailable";
}

// ---- GET /graves/:id/quests: public, plus the soul's own claims when signed in ----

questRoutes.get("/graves/:id/quests", async (c) => {
  noStore(c);
  const db = getDb(c.env.DB);
  const found = await findListedGrave(db, c.req.param("id"));
  if ("error" in found) {
    return found.error === "bad_id"
      ? c.json(jsonError("bad_request", "Invalid grave id."), 400)
      : c.json(jsonError("not_found", "No such grave."), 404);
  }
  if ((await ensureQuests(c, db, found.grave)) === "unavailable") {
    return c.json(jsonError("service_unavailable", "The quests could not be read from the grave yet."), 503);
  }
  const soul = await optionalSoul(c);
  return c.json(await buildQuestsView(db, c.env, found.grave, soul?.id ?? null));
});

questRoutes.on(["POST", "PUT", "PATCH", "DELETE"], "/graves/:id/quests", (c) => {
  c.header("Allow", "GET");
  return c.json(jsonError("method_not_allowed", "Use GET."), 405);
});

// ---- Signed-in actions ----


/** POST: claim a quest (or take back one you let rest). Optional body: `{ fork: "owner/name" }`. */
questRoutes.post("/graves/:id/quests/:questId/claim", requireSoul, guard, async (c) => {
  const soul = c.get("soul");
  const questId = QuestIdSchema.safeParse(c.req.param("questId"));
  if (!questId.success) return c.json(jsonError("bad_request", "Invalid quest id."), 400);

  let body: z.infer<typeof ClaimBodySchema> = {};
  const raw = await c.req.text();
  if (raw.trim() !== "") {
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return c.json(jsonError("bad_request", "Invalid JSON."), 400);
    }
    const parsed = ClaimBodySchema.safeParse(json);
    if (!parsed.success) return c.json(jsonError("bad_request", "Invalid fork name."), 400);
    body = parsed.data;
  }

  const db = getDb(c.env.DB);
  const found = await findListedGrave(db, c.req.param("id"));
  if ("error" in found) {
    return found.error === "bad_id"
      ? c.json(jsonError("bad_request", "Invalid grave id."), 400)
      : c.json(jsonError("not_found", "No such grave."), 404);
  }
  const grave = found.grave;
  const [quest] = await db
    .select()
    .from(quests)
    .where(and(eq(quests.id, questId.data), eq(quests.graveId, grave.id)))
    .limit(1);
  if (!quest) return c.json(jsonError("not_found", "No such quest on this grave."), 404);

  const [existing] = await db
    .select()
    .from(claims)
    .where(and(eq(claims.questId, quest.id), eq(claims.userId, soul.id)))
    .limit(1);

  if (!existing || existing.status === "abandoned") {
    const [open] = await db
      .select({ n: count() })
      .from(claims)
      .where(and(eq(claims.userId, soul.id), eq(claims.status, "in_progress")));
    if (Number(open?.n ?? 0) >= QUEST_LIMITS.claimLimit) {
      return c.json(jsonError("rate_limited", `You already have ${QUEST_LIMITS.claimLimit} quests in progress.`), 429);
    }
  }

  // An explicit fork is checked against GitHub: it must be the soul's own, and a fork of this grave.
  let fork: { owner: string; name: string } | null = null;
  if (body.fork) {
    const [owner, name] = body.fork.split("/") as [string, string];
    if (owner.toLowerCase() !== soul.login.toLowerCase()) {
      return c.json(jsonError("fork_not_yours", "That fork belongs to someone else."), 422);
    }
    const github = await openGithub(c.env, () => new Date(), 1);
    if (!github.ok) return c.json(jsonError("service_unavailable", "GitHub could not be reached."), 503);
    const result = await lookupFork(github.scan, { owner, name }, { owner: grave.owner, name: grave.name });
    await github.finish();
    if (!result.ok) return c.json(jsonError("service_unavailable", "GitHub could not be reached."), 503);
    if (!result.fork) return c.json(jsonError("fork_not_found", `${body.fork} is not a fork of ${grave.owner}/${grave.name}.`), 422);
    fork = result.fork;
  }

  const now = new Date();
  const params = QuestParamsSchema.safeParse(JSON.parse(quest.params));
  const title = params.success ? questText(params.data, parseStoredSignals(grave.signals)?.manifestPath ?? null).title : "a quest";
  const firstLine = clipEventText(
    eventLine("quest taken: {title}. push your fix to {branch}", { title, branch: resurrectBranch(grave.name) }),
  );

  let status = 201;
  let claimId: number;
  if (existing) {
    claimId = existing.id;
    if (existing.status === "abandoned") {
      await db.batch([
        db.update(claims).set({ status: "in_progress", claimedAt: now }).where(eq(claims.id, existing.id)),
        db.insert(claimEvents).values({ claimId: existing.id, at: now, kind: "info", text: firstLine }),
      ]);
    } else {
      status = 200;
    }
  } else {
    const [row] = await db
      .insert(claims)
      .values({ questId: quest.id, userId: soul.id, status: "in_progress", claimedAt: now })
      .onConflictDoNothing()
      .returning();
    if (!row) {
      // Lost a race with the soul's own second click: the claim exists now.
      const [again] = await db.select().from(claims).where(and(eq(claims.questId, quest.id), eq(claims.userId, soul.id))).limit(1);
      claimId = again!.id;
      status = 200;
    } else {
      claimId = row.id;
      await db.insert(claimEvents).values({ claimId, at: now, kind: "info", text: firstLine });
    }
  }

  // A fork named by the soul is shared by all their claims on this grave.
  if (fork) {
    const ids = (await db.select({ id: quests.id }).from(quests).where(eq(quests.graveId, grave.id))).map((q) => q.id);
    await db
      .update(claims)
      .set({ forkOwner: fork.owner, forkName: fork.name })
      .where(and(eq(claims.userId, soul.id), inArray(claims.questId, ids)));
  }

  // "A candle was lit": tell the grave's burier and the souls already on it (once per newcomer and grave).
  if (status === 201) {
    try {
      await notifyCandle(db, grave, soul.id, now);
    } catch (error) {
      console.error("candle notice failed", error instanceof Error ? error.name : "unknown");
    }
  }

  const view = (await buildQuestsView(db, c.env, grave, soul.id)) as QuestsSignedInResponse;
  return c.json(view, status as 200 | 201);
});

/** DELETE: "Let it rest". An in-progress claim becomes abandoned; its log is kept and it can be taken again. */
questRoutes.delete("/graves/:id/quests/:questId/claim", requireSoul, guard, async (c) => {
  const soul = c.get("soul");
  const questId = QuestIdSchema.safeParse(c.req.param("questId"));
  if (!questId.success) return c.json(jsonError("bad_request", "Invalid quest id."), 400);
  const db = getDb(c.env.DB);
  const found = await findListedGrave(db, c.req.param("id"));
  if ("error" in found) {
    return found.error === "bad_id"
      ? c.json(jsonError("bad_request", "Invalid grave id."), 400)
      : c.json(jsonError("not_found", "No such grave."), 404);
  }
  const [row] = await db
    .select({ claim: claims })
    .from(claims)
    .innerJoin(quests, eq(claims.questId, quests.id))
    .where(and(eq(claims.questId, questId.data), eq(claims.userId, soul.id), eq(quests.graveId, found.grave.id)))
    .limit(1);
  if (!row) return c.json(jsonError("not_found", "You have no claim on this quest."), 404);
  if (row.claim.status === "verified") return c.json(jsonError("conflict", "A verified quest can't be let go."), 409);
  if (row.claim.status === "in_progress") {
    const now = new Date();
    await db.batch([
      db.update(claims).set({ status: "abandoned", due: false }).where(eq(claims.id, row.claim.id)),
      db.insert(claimEvents).values({ claimId: row.claim.id, at: now, kind: "info", text: "you let this quest rest" }),
    ]);
  }
  return c.json(await buildQuestsView(db, c.env, found.grave, soul.id));
});

/** POST: Check my work. Verifies the soul's claims on the grave against GitHub now (once per 30 seconds). */
questRoutes.post("/graves/:id/quests/check", requireSoul, guard, async (c) => {
  const soul = c.get("soul");
  const db = getDb(c.env.DB);
  const found = await findListedGrave(db, c.req.param("id"));
  if ("error" in found) {
    return found.error === "bad_id"
      ? c.json(jsonError("bad_request", "Invalid grave id."), 400)
      : c.json(jsonError("not_found", "No such grave."), 404);
  }
  const grave = found.grave;

  const ids = (await db.select({ id: quests.id }).from(quests).where(eq(quests.graveId, grave.id))).map((q) => q.id);
  const [mine] = await db
    .select({ n: count() })
    .from(claims)
    .where(and(eq(claims.userId, soul.id), inArray(claims.questId, ids.length > 0 ? ids : [-1]), ne(claims.status, "abandoned")));
  if (Number(mine?.n ?? 0) === 0) return c.json(jsonError("no_claims", "Take a quest first."), 409);

  const now = new Date();
  const [me] = await db.select({ lastCheckAt: users.lastCheckAt }).from(users).where(eq(users.id, soul.id)).limit(1);
  const last = me?.lastCheckAt?.getTime() ?? 0;
  const windowMs = QUEST_LIMITS.throttleWindowSeconds * 1000;
  if (now.getTime() - last < windowMs) {
    c.header("Retry-After", String(Math.ceil((last + windowMs - now.getTime()) / 1000)));
    return c.json(jsonError("rate_limited", "The dead need a moment. Try again shortly."), 429);
  }

  // Two subrequests kept back: the run's own D1 batch and the throttle write.
  const github = await openGithub(c.env, () => now, 2);
  if (!github.ok) return c.json(jsonError("service_unavailable", "GitHub could not be reached."), 503);
  const result = await runVerification(
    { db, scan: github.scan, registry: github.registry, budget: github.budget, now: () => now },
    { soulId: soul.id, graveId: grave.id },
    { force: true },
  );
  await github.finish();
  if (result.outcome === "unavailable" || result.outcome === "rate_limited") {
    if (result.outcome === "rate_limited" && result.retryAt) {
      c.header("Retry-After", String(Math.max(1, Math.ceil((result.retryAt.getTime() - now.getTime()) / 1000))));
    }
    return c.json(jsonError("service_unavailable", "GitHub could not be read right now."), 503);
  }
  // The window starts only after a run that actually spoke to GitHub.
  await db.update(users).set({ lastCheckAt: now }).where(eq(users.id, soul.id));

  const view = (await buildQuestsView(db, c.env, grave, soul.id)) as QuestsSignedInResponse;
  return c.json(CheckResponseSchema.parse({ ...view, complete: result.outcome === "ok" }));
});

