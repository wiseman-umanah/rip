import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { users } from "../db/schema";
import {
  devFrontendOrigin,
  parseEnv,
  type AppEnv,
  type Bindings,
} from "../env";
import {
  clearSessionCookie,
  clearStateCookie,
  readSessionCookie,
  readStateCookie,
  setSessionCookie,
  setStateCookie,
} from "../lib/cookies";
import { randomToken } from "../lib/crypto";
import { DEFAULT_RETURN_PATH, validateReturnPath } from "../lib/return-path";
import {
  createSession,
  deleteSession,
  SESSION_LIFETIME_MS,
} from "../lib/sessions";
import { isValidTimeZone } from "../lib/timezone";
import { exchangeCode, fetchGitHubUser } from "../github/client";
import { jsonError } from "../middleware/require-soul";

const AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const AVATAR_COUNT = 25;

/** This deployment's callback. GitHub otherwise falls back to the app's first registered URL (localhost). */
function callbackUrl(requestUrl: string): string {
  return `${new URL(requestUrl).origin}/api/auth/callback`;
}

export const auth = new Hono<AppEnv>();

/** Redirect target: a plain path in production, the dev frontend origin + path in development. */
function landing(
  env: Bindings,
  path: string,
  authResult?: "failed" | "denied",
): string {
  const withFlag = authResult
    ? `${path}${path.includes("?") ? "&" : "?"}auth=${authResult}`
    : path;
  // An /api path (the GitHub App setup flow) lives on the Worker itself, never on the dev frontend.
  const origin = path.startsWith("/api/") ? "" : (devFrontendOrigin(env) ?? "");
  return `${origin}${withFlag}`;
}

function randomAvatarIndex(): number {
  // Rejection sampling keeps the 25 avatars equally likely (no modulo bias).
  const limit = Math.floor(0x100000000 / AVATAR_COUNT) * AVATAR_COUNT;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf);
  while (buf[0]! >= limit);
  return buf[0]! % AVATAR_COUNT;
}

auth.get("/login", (c) => {
  const parsed = parseEnv(c.env);
  if (!parsed.ok) {
    return c.json(
      jsonError("misconfigured", "Sign-in is not configured."),
      500,
    );
  }
  const state = randomToken();
  const returnPath = validateReturnPath(c.req.query("return"));
  // An unusable tz is remembered as empty, not "UTC": the callback then inserts UTC for a new
  // Soul but leaves a returning Soul's stored timezone alone (9.5), instead of resetting it.
  const queryTz = c.req.query("tz");
  const tz = isValidTimeZone(queryTz) ? queryTz : "";
  setStateCookie(c, { state, returnPath, tz });
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set("client_id", parsed.vars.GITHUB_CLIENT_ID);
  url.searchParams.set("state", state);
  url.searchParams.set("redirect_uri", callbackUrl(c.req.url));
  return c.redirect(url.toString(), 302);
});

auth.get("/callback", async (c) => {
  const cookie = readStateCookie(c);
  // The state cookie is single use: cleared whatever happens next.
  clearStateCookie(c);

  const queryState = c.req.query("state");
  if (!cookie || !queryState || queryState !== cookie.state) {
    return c.redirect(landing(c.env, DEFAULT_RETURN_PATH, "failed"), 302);
  }
  const returnPath = validateReturnPath(cookie.returnPath);

  if (c.req.query("error")) {
    return c.redirect(landing(c.env, returnPath, "denied"), 302);
  }

  const parsed = parseEnv(c.env);
  const code = c.req.query("code");
  const failed = () =>
    c.redirect(landing(c.env, DEFAULT_RETURN_PATH, "failed"), 302);
  if (!parsed.ok || !code) return failed();

  const token = await exchangeCode({
    clientId: parsed.vars.GITHUB_CLIENT_ID,
    clientSecret: parsed.vars.GITHUB_CLIENT_SECRET,
    code,
    redirectUri: callbackUrl(c.req.url),
  });
  if (!token.ok) return failed();
  const ghUser = await fetchGitHubUser(token.value);
  if (!ghUser.ok) return failed();
  const gh = ghUser.value;

  const db = getDb(c.env.DB);
  const now = new Date();
  const name = gh.name?.trim() ? gh.name.trim() : gh.login;
  const tzValid = isValidTimeZone(cookie.tz);

  const existing = await db
    .select()
    .from(users)
    .where(eq(users.githubId, gh.id))
    .limit(1);
  let userId: number;
  if (existing[0]) {
    userId = existing[0].id;
    // avatar_index and created_at are never touched: the avatar is assigned once.
    await db
      .update(users)
      .set({
        login: gh.login,
        name,
        lastSeenAt: now,
        ...(tzValid ? { timezone: cookie.tz } : {}),
      })
      .where(eq(users.id, userId));
  } else {
    // onConflictDoNothing guards a double sign-in race; the row is read back either way.
    await db
      .insert(users)
      .values({
        githubId: gh.id,
        login: gh.login,
        name,
        avatarIndex: randomAvatarIndex(),
        timezone: tzValid ? cookie.tz : "UTC",
        createdAt: now,
        lastSeenAt: now,
      })
      .onConflictDoNothing({ target: users.githubId });
    const row = await db
      .select()
      .from(users)
      .where(eq(users.githubId, gh.id))
      .limit(1);
    if (!row[0]) return failed();
    userId = row[0].id;
  }

  const sessionToken = await createSession(db, userId, now);
  setSessionCookie(c, sessionToken, SESSION_LIFETIME_MS / 1000);
  return c.redirect(landing(c.env, returnPath), 302);
});

auth.post("/logout", async (c) => {
  const origin = c.req.header("Origin");
  if (origin) {
    const allowed = new Set([new URL(c.req.url).origin]);
    // R1: in development the page lives on the Next dev server, a different origin.
    const dev = devFrontendOrigin(c.env);
    if (dev) allowed.add(dev);
    if (!allowed.has(origin)) {
      return c.json(
        jsonError("forbidden", "Cross-origin sign-out refused."),
        403,
      );
    }
  }
  const token = readSessionCookie(c);
  if (token) await deleteSession(getDb(c.env.DB), token);
  clearSessionCookie(c);
  return c.body(null, 204);
});

auth.all("/logout", (c) => {
  c.header("Allow", "POST");
  return c.json(jsonError("method_not_allowed", "Use POST."), 405);
});
