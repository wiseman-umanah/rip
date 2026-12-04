import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { isProduction, type Bindings } from "../env";

export const STATE_COOKIE_PATH = "/api/auth/callback";
export const STATE_COOKIE_MAX_AGE = 10 * 60;
export const SESSION_COOKIE_MAX_AGE = 30 * 24 * 60 * 60;

export const STATE_COOKIE_NAME = "revenant_oauth_state";

// `__Host-` cookies must be Secure, so over plain-HTTP localhost the plain name is used.
export const sessionCookieName = (
  env: Pick<Bindings, "ENVIRONMENT">,
): string =>
  isProduction(env) ? "__Host-revenant_session" : "revenant_session";

// Generic so middleware with extra Variables can use these helpers too.
type WithBindings = { Bindings: Bindings };
type Ctx<E extends WithBindings> = Context<E>;

const StatePayloadSchema = z.object({
  state: z.string().min(1),
  returnPath: z.string(),
  tz: z.string(),
});
export type StatePayload = z.infer<typeof StatePayloadSchema>;

export function setStateCookie<E extends WithBindings>(
  c: Ctx<E>,
  payload: StatePayload,
): void {
  setCookie(c, STATE_COOKIE_NAME, JSON.stringify(payload), {
    httpOnly: true,
    sameSite: "Lax",
    secure: isProduction(c.env),
    path: STATE_COOKIE_PATH,
    maxAge: STATE_COOKIE_MAX_AGE,
  });
}

export function readStateCookie<E extends WithBindings>(
  c: Ctx<E>,
): StatePayload | null {
  const raw = getCookie(c, STATE_COOKIE_NAME);
  if (!raw) return null;
  try {
    const parsed = StatePayloadSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function clearStateCookie<E extends WithBindings>(c: Ctx<E>): void {
  deleteCookie(c, STATE_COOKIE_NAME, {
    path: STATE_COOKIE_PATH,
    secure: isProduction(c.env),
  });
}

export function setSessionCookie<E extends WithBindings>(
  c: Ctx<E>,
  token: string,
  maxAgeSeconds: number = SESSION_COOKIE_MAX_AGE,
): void {
  setCookie(c, sessionCookieName(c.env), token, {
    httpOnly: true,
    sameSite: "Lax",
    secure: isProduction(c.env),
    path: "/",
    maxAge: maxAgeSeconds,
  });
}

export function readSessionCookie<E extends WithBindings>(
  c: Ctx<E>,
): string | undefined {
  return getCookie(c, sessionCookieName(c.env));
}

export function clearSessionCookie<E extends WithBindings>(c: Ctx<E>): void {
  deleteCookie(c, sessionCookieName(c.env), {
    path: "/",
    secure: isProduction(c.env),
  });
}
