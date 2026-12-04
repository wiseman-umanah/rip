import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { sessions, users } from "../db/schema";
import { randomToken, sha256Hex } from "./crypto";

export const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
export const RENEW_BELOW_MS = 15 * 24 * 60 * 60 * 1000;

export type Soul = typeof users.$inferSelect;

/** Makes a session for the user. Only the hash is stored; the token goes to the cookie. */
export async function createSession(
  db: Db,
  userId: number,
  now = new Date(),
): Promise<string> {
  const token = randomToken();
  await db.insert(sessions).values({
    id: await sha256Hex(token),
    userId,
    createdAt: now,
    expiresAt: new Date(now.getTime() + SESSION_LIFETIME_MS),
  });
  return token;
}

export interface FoundSession {
  soul: Soul;
  expiresAt: Date;
}

/** The Soul for a token, or null when the token is unknown or expired. */
export async function findSession(
  db: Db,
  token: string,
  now = new Date(),
): Promise<FoundSession | null> {
  const rows = await db
    .select({ soul: users, expiresAt: sessions.expiresAt })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.id, await sha256Hex(token)))
    .limit(1);
  const row = rows[0];
  if (!row || row.expiresAt.getTime() <= now.getTime()) return null;
  return row;
}

/**
 * Extends a session that has under 15 days left back to 30 days and records activity.
 * Returns the new expiry, or null when nothing was renewed.
 */
export async function renewIfNeeded(
  db: Db,
  token: string,
  found: FoundSession,
  now = new Date(),
): Promise<Date | null> {
  if (found.expiresAt.getTime() - now.getTime() >= RENEW_BELOW_MS) return null;
  const expiresAt = new Date(now.getTime() + SESSION_LIFETIME_MS);
  await db.batch([
    db
      .update(sessions)
      .set({ expiresAt })
      .where(eq(sessions.id, await sha256Hex(token))),
    db
      .update(users)
      .set({ lastSeenAt: now })
      .where(eq(users.id, found.soul.id)),
  ]);
  return expiresAt;
}

export async function deleteSession(db: Db, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.id, await sha256Hex(token)));
}
