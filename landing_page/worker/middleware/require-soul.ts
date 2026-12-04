import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { getDb } from "../db/client";
import type { AppEnv } from "../env";
import {
  clearSessionCookie,
  readSessionCookie,
  setSessionCookie,
} from "../lib/cookies";
import { findSession, renewIfNeeded, type Soul } from "../lib/sessions";

export type SoulEnv = AppEnv & { Variables: { soul: Soul } };

export const jsonError = (code: string, message: string) => ({
  error: { code, message },
});

/** Resolves the signed-in Soul or answers 401. Bad cookies are cleared; renewed sessions get a fresh cookie. */
export const requireSoul = createMiddleware<SoulEnv>(async (c, next) => {
  const token = readSessionCookie(c);
  if (!token) return c.json(jsonError("unauthorized", "Not signed in."), 401);

  const db = getDb(c.env.DB);
  const found = await findSession(db, token);
  if (!found) {
    clearSessionCookie(c);
    return c.json(jsonError("unauthorized", "Not signed in."), 401);
  }

  const renewed = await renewIfNeeded(db, token, found);
  if (renewed) {
    setSessionCookie(
      c,
      token,
      Math.floor((renewed.getTime() - Date.now()) / 1000),
    );
  }
  c.set("soul", found.soul);
  return next();
});

/** The signed-in Soul if there is a valid session, otherwise null. Never answers 401 and never renews: for public routes. */
export async function optionalSoul<E extends AppEnv>(c: Context<E>): Promise<Soul | null> {
  const token = readSessionCookie(c);
  if (!token) return null;
  const found = await findSession(getDb(c.env.DB), token);
  return found?.soul ?? null;
}
