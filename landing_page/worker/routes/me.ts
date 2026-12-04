import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { MeResponseSchema } from "../../shared/me";
import { getDb } from "../db/client";
import { users } from "../db/schema";
import { clearSessionCookie } from "../lib/cookies";
import { guard } from "../middleware/guard";
import { requireSoul, type SoulEnv } from "../middleware/require-soul";

export const me = new Hono<SoulEnv>();

// Set before the session check so the 401 is never cached either.
me.use("/me", async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
});

me.get("/me", requireSoul, (c) => {
  const soul = c.get("soul");
  // Built through the shared schema so only these four fields can ever leave the Worker.
  const body = MeResponseSchema.parse({
    id: soul.id,
    login: soul.login,
    name: soul.name,
    avatarIndex: soul.avatarIndex,
  });
  return c.json(body);
});

/**
 * Phase 5: delete the account. Removes the soul and, through ON DELETE CASCADE, everything tied to them: sessions,
 * claims and their logs, risings, the XP ledger, perks, notifications and install links. Graves they buried stay
 * listed for others, with no record of who buried them. Nothing is kept. GitHub itself is untouched: the soul can
 * also revoke the app under GitHub → Settings → Applications.
 */
me.delete("/me", requireSoul, guard, async (c) => {
  const soul = c.get("soul");
  await getDb(c.env.DB).delete(users).where(eq(users.id, soul.id));
  clearSessionCookie(c);
  return c.body(null, 204);
});
