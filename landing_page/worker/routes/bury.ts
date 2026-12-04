import { and, count, eq, gte } from "drizzle-orm";
import { Hono } from "hono";
import { BuryBodySchema } from "../../shared/grave";
import { joinGraveId } from "../../shared/grave-id";
import { getDb } from "../db/client";
import { graves } from "../db/schema";
import type { CriterionName } from "../jobs/criteria";
import { scoreCandidate } from "../jobs/score-candidate";
import { toSummary, type GraveRow } from "../lib/grave-view";
import { openGithub } from "../lib/github-access";
import { originAllowed } from "../lib/origin";
import { soulAllowed, tooMany } from "../middleware/rate-limit";
import { jsonError, requireSoul, type SoulEnv } from "../middleware/require-soul";

export const bury = new Hono<SoulEnv>();

const DAY = 86_400_000;
const BURIALS_PER_DAY = 10;

// The first failed criterion, told as a fact about the repo.
function stillBreathes(failed: CriterionName[], row: GraveRow | undefined, now: Date): string {
  const first = failed[0];
  switch (first) {
    case "silence": {
      const days = row ? Math.max(0, Math.floor((now.getTime() - row.lastActivityAt.getTime()) / DAY)) : 0;
      const ago = days >= 14 ? `${Math.floor(days / 7)} weeks ago` : days === 1 ? "1 day ago" : `${days} days ago`;
      return `This one still breathes: last human commit ${ago}.`;
    }
    case "archived":
      return "This grave is already sealed: the repository is archived.";
    case "fork":
      return "A fork has no grave of its own: it lives off another repository.";
    case "template":
      return "Templates were never meant to die: this one is a template repository.";
    case "license":
      return "No license, no burial: declare one so others may touch the remains.";
    default:
      return "This one is not ready for the graveyard.";
  }
}

// Set after the handler so the 401 and 405 are never cached either.
bury.use("/graves/bury", async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
});

bury.post("/graves/bury", requireSoul, async (c) => {
  const soul = c.get("soul");
  const now = new Date();

  if (!originAllowed(c.req, c.env)) return c.json(jsonError("forbidden", "Cross-origin burial refused."), 403);
  if (!(await soulAllowed(c.env, soul.id))) return tooMany(c, 60);

  const body = BuryBodySchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json(jsonError("bad_request", "Send { \"repo\": \"owner/name\" }."), 400);
  const [owner, name] = body.data.repo.split("/") as [string, string];

  if (owner.toLowerCase() !== soul.login.toLowerCase()) {
    return c.json(jsonError("not_owner", "You can only bury your own repositories."), 403);
  }
  const id = joinGraveId(owner, name);
  if (!id) return c.json(jsonError("bad_request", "That repository name is too long to carve on a stone."), 400);

  const db = getDb(c.env.DB);
  const [byId] = await db.select().from(graves).where(eq(graves.id, id)).limit(1);
  if (byId?.status === "active") return c.json(toSummary(byId), 200);

  const [recent] = await db
    .select({ n: count() })
    .from(graves)
    .where(and(eq(graves.buriedByUserId, soul.id), gte(graves.buriedAt, new Date(now.getTime() - DAY))));
  if ((recent?.n ?? 0) >= BURIALS_PER_DAY) {
    return c.json(jsonError("rate_limited", "Ten burials a day is all the gravedigger can manage. Come back tomorrow."), 429);
  }

  const github = await openGithub(c.env, () => now);
  if (!github.ok) {
    return c.json(jsonError("service_unavailable", "The gravedigger is away. Try again later."), 503);
  }
  const unavailable = () => c.json(jsonError("service_unavailable", "The gravedigger could not reach GitHub. Try again later."), 503);

  try {
    const found = await github.scan.getRepo({ owner, name });
    if (!found.ok) {
      return found.reason === "not_found"
        ? c.json(jsonError("repo_not_found", "No public repository by that name."), 404)
        : unavailable();
    }
    const repo = found.value;
    if (repo.isPrivate) return c.json(jsonError("repo_not_found", "No public repository by that name."), 404);
    // A transferred repository redirects to its new owner: that is no longer the Soul's.
    if (repo.owner.toLowerCase() !== soul.login.toLowerCase()) {
      return c.json(jsonError("not_owner", "You can only bury your own repositories."), 403);
    }
    const realId = joinGraveId(repo.owner, repo.name);
    if (!realId) return c.json(jsonError("bad_request", "That repository name is too long to carve on a stone."), 400);

    // The same repository may sit under an older name; match on GitHub's id.
    const [existing] = await db.select().from(graves).where(eq(graves.githubRepoId, repo.githubRepoId)).limit(1);
    if (existing?.status === "active") return c.json(toSummary(existing), 200);

    let row: GraveRow;
    if (existing) {
      [row] = await db
        .update(graves)
        .set({ buriedByUserId: soul.id, buriedAt: now })
        .where(eq(graves.id, existing.id))
        .returning();
    } else {
      const inserted = await db
        .insert(graves)
        .values({
          id: realId,
          githubRepoId: repo.githubRepoId,
          owner: repo.owner,
          name: repo.name,
          language: repo.language,
          description: repo.description,
          license: repo.license,
          defaultBranch: repo.defaultBranch,
          stars: repo.stars,
          createdYear: repo.createdYear,
          pushedAt: repo.pushedAt,
          openIssuesCount: repo.openIssuesCount,
          status: "pending",
          lastActivityAt: repo.pushedAt,
          discoveredAt: now,
          buriedByUserId: soul.id,
          buriedAt: now,
        })
        .onConflictDoNothing()
        .returning();
      if (inserted.length === 0) {
        return c.json(jsonError("conflict", "A different repository already rests under that name."), 409);
      }
      row = inserted[0]!;
    }
    if (!row) return unavailable();

    const result = await scoreCandidate({
      db,
      scan: github.scan,
      registry: github.registry,
      budget: github.budget,
      grave: row,
      now: () => now,
    });

    const [after] = await db.select().from(graves).where(eq(graves.id, row.id)).limit(1);
    if (result.outcome === "scored" && after?.status === "active") return c.json(toSummary(after), 201);

    // Not buried. A row we just made goes away; one that already existed gets its old attribution back.
    if (existing) {
      await db
        .update(graves)
        .set({ buriedByUserId: existing.buriedByUserId, buriedAt: existing.buriedAt })
        .where(eq(graves.id, existing.id));
    } else {
      await db.delete(graves).where(eq(graves.id, row.id));
    }

    // A raised grave was not touched: it is already in the graveyard.
    if (result.outcome === "risen" && after) return c.json(toSummary(after, true), 200);
    if (result.outcome === "rejected" && result.failed) {
      return c.json(
        {
          error: {
            code: "still_breathes",
            message: stillBreathes(result.failed, after, now),
            failed: result.failed,
          },
        },
        422,
      );
    }
    if (result.outcome === "removed") {
      return repo.archived
        ? c.json(
            { error: { code: "still_breathes", message: stillBreathes(["archived"], after, now), failed: ["archived"] } },
            422,
          )
        : c.json(jsonError("repo_not_found", "No public repository by that name."), 404);
    }
    return unavailable();
  } finally {
    await github.finish();
  }
});

bury.all("/graves/bury", (c) => {
  c.header("Allow", "POST");
  return c.json(jsonError("method_not_allowed", "Use POST."), 405);
});
