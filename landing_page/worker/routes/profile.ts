import { Hono } from "hono";
import { MarkReadBodySchema, NotificationsResponseSchema, ProfileResponseSchema } from "../../shared/progression";
import { getDb } from "../db/client";
import { buildProfile, listNotifications, markRead } from "../lib/progression";
import { guard } from "../middleware/guard";
import { jsonError, requireSoul, type SoulEnv } from "../middleware/require-soul";

export const profileRoutes = new Hono<SoulEnv>();

const methodNotAllowed = (allow: string) => (c: { header(n: string, v: string): void; json: (b: unknown, s: 405) => Response }) => {
  c.header("Allow", allow);
  return c.json(jsonError("method_not_allowed", `Use ${allow}.`), 405);
};

/** The soul's profile: XP, level and rank, streak, the activity grid, perks, and the graves they're tending. */
profileRoutes.get("/me/profile", requireSoul, async (c) => {
  c.header("Cache-Control", "no-store");
  const soul = c.get("soul");
  const profile = await buildProfile(getDb(c.env.DB), soul, new Date());
  return c.json(ProfileResponseSchema.parse(profile));
});
profileRoutes.on(["POST", "PUT", "PATCH", "DELETE"], "/me/profile", (c) => methodNotAllowed("GET")(c));

/** The soul's latest notifications (newest first) and how many are unread. */
profileRoutes.get("/notifications", requireSoul, async (c) => {
  c.header("Cache-Control", "no-store");
  return c.json(NotificationsResponseSchema.parse(await listNotifications(getDb(c.env.DB), c.get("soul").id)));
});
profileRoutes.on(["POST", "PUT", "PATCH", "DELETE"], "/notifications", (c) => methodNotAllowed("GET")(c));

/** Mark read: `{ ids: [...] }` or `{ upTo: id }`. Only the soul's own notifications are touched. */
profileRoutes.post("/notifications/read", requireSoul, guard, async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json(jsonError("bad_request", "Body must be JSON."), 400);
  }
  const body = MarkReadBodySchema.safeParse(raw);
  if (!body.success) return c.json(jsonError("bad_request", "Send { ids: [...] } or { upTo: id }."), 400);
  const db = getDb(c.env.DB);
  const soul = c.get("soul");
  await markRead(db, soul.id, body.data, new Date());
  return c.json(NotificationsResponseSchema.parse(await listNotifications(db, soul.id)));
});
profileRoutes.on(["GET", "PUT", "PATCH", "DELETE"], "/notifications/read", (c) => methodNotAllowed("POST")(c));
