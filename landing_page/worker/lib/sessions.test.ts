import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import app from "../index";
import { sessions, users } from "../db/schema";
import {
  allSessions,
  db,
  insertUser,
  resetTables,
  signedInToken,
} from "../test/helpers";
import { sha256Hex } from "./crypto";
import {
  createSession,
  deleteSession,
  findSession,
  renewIfNeeded,
  SESSION_LIFETIME_MS,
} from "./sessions";

const DAY = 24 * 60 * 60 * 1000;

beforeEach(resetTables);

describe("session service", () => {
  it("stores the hash of the token, never the token", async () => {
    const user = await insertUser();
    const token = await createSession(db(), user.id);
    const rows = await allSessions();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(await sha256Hex(token));
    expect(rows[0]!.id).not.toBe(token);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
  });

  it("sets expiry 30 days out", async () => {
    const user = await insertUser();
    const now = new Date();
    await createSession(db(), user.id, now);
    expect((await allSessions())[0]!.expiresAt.getTime()).toBe(
      Math.floor((now.getTime() + SESSION_LIFETIME_MS) / 1000) * 1000,
    );
  });

  it("accepts a live session and rejects unknown and expired tokens", async () => {
    const { user, token } = await signedInToken();
    expect((await findSession(db(), token))?.soul.id).toBe(user.id);
    expect(await findSession(db(), "f".repeat(64))).toBeNull();
    const later = new Date(Date.now() + 31 * DAY);
    expect(await findSession(db(), token, later)).toBeNull();
  });

  it("renews under 15 days left and not above", async () => {
    const { token } = await signedInToken();
    const now = new Date();
    const fresh = (await findSession(db(), token, now))!;
    expect(await renewIfNeeded(db(), token, fresh, now)).toBeNull();

    const sixteenDaysOn = new Date(now.getTime() + 16 * DAY);
    const old = (await findSession(db(), token, sixteenDaysOn))!;
    const renewed = await renewIfNeeded(db(), token, old, sixteenDaysOn);
    expect(renewed?.getTime()).toBe(
      sixteenDaysOn.getTime() + SESSION_LIFETIME_MS,
    );
    const stored = (await allSessions())[0]!;
    expect(stored.expiresAt.getTime()).toBe(
      Math.floor(renewed!.getTime() / 1000) * 1000,
    );
    const user = (
      await db().select().from(users).where(eq(users.id, old.soul.id))
    )[0]!;
    expect(user.lastSeenAt.getTime()).toBe(
      Math.floor(sixteenDaysOn.getTime() / 1000) * 1000,
    );
  });

  it("deletes the row", async () => {
    const { token } = await signedInToken();
    await deleteSession(db(), token);
    expect(await allSessions()).toHaveLength(0);
  });
});

describe("session cookie over HTTP", () => {
  const meWith = (token: string, e: object = env) =>
    app.request(
      "/api/me",
      { headers: { cookie: `revenant_session=${token}` } },
      e,
    );

  it("clears the cookie for an unknown token", async () => {
    const res = await meWith("a".repeat(64));
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("clears the cookie for an expired session", async () => {
    const { token } = await signedInToken();
    await db()
      .update(sessions)
      .set({ expiresAt: new Date(Date.now() - 1000) });
    const res = await meWith(token);
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("does not refresh the cookie when plenty of life remains", async () => {
    const { token } = await signedInToken();
    const res = await meWith(token);
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("renews and refreshes the cookie with a Max-Age matching expires_at", async () => {
    const { token } = await signedInToken();
    await db()
      .update(sessions)
      .set({ expiresAt: new Date(Date.now() + 5 * DAY) });
    const res = await meWith(token);
    expect(res.status).toBe(200);
    const header = res.headers.get("set-cookie")!;
    const maxAge = Number(/Max-Age=(\d+)/.exec(header)![1]);
    const stored = (await allSessions())[0]!;
    const secondsLeft = (stored.expiresAt.getTime() - Date.now()) / 1000;
    expect(Math.abs(maxAge - secondsLeft)).toBeLessThan(5);
    expect(maxAge).toBeGreaterThan(29 * 86400);
  });
});
