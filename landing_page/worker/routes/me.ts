import { Hono } from "hono";
import { MeResponseSchema } from "../../shared/me";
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
