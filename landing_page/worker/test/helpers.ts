import { env } from "cloudflare:workers";
import { vi } from "vitest";
import { getDb } from "../db/client";
import { sessions, users } from "../db/schema";
import { createSession } from "../lib/sessions";

export const db = () => getDb(env.DB);

export async function resetTables(): Promise<void> {
  await env.DB.exec("DELETE FROM sessions");
  await env.DB.exec("DELETE FROM users");
}

export async function insertUser(
  over: Partial<typeof users.$inferInsert> = {},
) {
  const now = new Date();
  const rows = await db()
    .insert(users)
    .values({
      githubId: 1001,
      login: "ada-demo",
      name: "Ada Demo",
      avatarIndex: 7,
      timezone: "UTC",
      createdAt: now,
      lastSeenAt: now,
      ...over,
    })
    .returning();
  return rows[0]!;
}

/** A user plus a live session; returns the raw cookie token. */
export async function signedInToken(
  userOver: Partial<typeof users.$inferInsert> = {},
) {
  const user = await insertUser(userOver);
  const token = await createSession(db(), user.id);
  return { user, token };
}

export const allSessions = () => db().select().from(sessions);

/** Replaces fetch with a mock that answers the GitHub token and user endpoints. */
export function mockGitHub(opts: {
  token?: Response | Error;
  user?: Response | Error;
}) {
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const pick = url.includes("access_token") ? opts.token : opts.user;
    if (!pick) throw new Error(`unexpected fetch ${url}`);
    if (pick instanceof Error) throw pick;
    return pick.clone();
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/** Pulls `name=value` pairs out of the Set-Cookie headers so they can be sent back. */
export function cookiePairs(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0]!)
    .filter((p) => !p.endsWith("="))
    .join("; ");
}
