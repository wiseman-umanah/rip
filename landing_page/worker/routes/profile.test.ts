import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { NotificationsResponseSchema, ProfileResponseSchema } from "../../shared/progression";
import { claims, notifications } from "../db/schema";
import app from "../index";
import { sessionCookieName } from "../lib/cookies";
import { createSession } from "../lib/sessions";
import { NOW, db, resetScanTables } from "../test/scan-fixtures";
import { claimQuests, seedGraveWithQuests, soul } from "../test/verify-fixtures";

const ORIGIN = "http://localhost";

beforeEach(resetScanTables);

async function signedIn(login = "ada-demo", githubId = 1001) {
  const user = await soul(login, githubId);
  const token = await createSession(db(), user.id);
  return { user, cookie: `${sessionCookieName(env)}=${token}` };
}

const call = (path: string, init: RequestInit & { cookie?: string } = {}) => {
  const headers = new Headers(init.headers);
  if (init.cookie) headers.set("Cookie", init.cookie);
  return app.request(path, { ...init, headers }, env);
};

const post = (path: string, body: unknown, cookie: string, origin = ORIGIN) =>
  call(path, { method: "POST", cookie, body: typeof body === "string" ? body : JSON.stringify(body), headers: { Origin: origin, "content-type": "application/json" } });

describe("GET /api/me/profile", () => {
  it("needs a soul", async () => {
    expect((await call("/api/me/profile")).status).toBe(401);
  });

  it("returns the profile from the ledger, settling it first, with no-store", async () => {
    const { grave, ids } = await seedGraveWithQuests(["ci"]);
    const { user, cookie } = await signedIn();
    const [c] = await claimQuests(user.id, [ids.ci!]);
    await db().update(claims).set({ status: "verified", verifiedAt: NOW }).where(eq(claims.id, c!.id));
    const res = await call("/api/me/profile", { cookie });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = ProfileResponseSchema.strict().parse(await res.json());
    expect(body.xp).toBe(24);
    expect(body.questsFixed).toBe(1);
    expect(body.perks.map((p) => p.id)).toEqual(["first-candle"]);
    expect(body.tending).toEqual([{ graveId: grave.id, verified: 1, inProgress: 0, risen: false }]);
  });

  it("answers 405 to other methods", async () => {
    const { cookie } = await signedIn();
    const res = await call("/api/me/profile", { method: "POST", cookie });
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("GET");
  });
});

describe("notifications routes", () => {
  async function seedNotes(userId: number, n: number) {
    for (let i = 0; i < n; i++) {
      await db()
        .insert(notifications)
        .values({ userId, kind: "candle", dedupeKey: `k${i}`, graveId: "hollow-oak--kanban", title: `t${i}`, body: "b", createdAt: new Date(NOW.getTime() + i * 1000) });
    }
  }

  it("needs a soul", async () => {
    expect((await call("/api/notifications")).status).toBe(401);
    expect((await call("/api/notifications/read", { method: "POST" })).status).toBe(401);
  });

  it("lists the soul's own notices with the unread count", async () => {
    const { user, cookie } = await signedIn();
    const other = await soul("other", 2002);
    await seedNotes(user.id, 2);
    await seedNotes(other.id, 1);
    const res = await call("/api/notifications", { cookie });
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = NotificationsResponseSchema.strict().parse(await res.json());
    expect(body.notifications.map((n) => n.title)).toEqual(["t1", "t0"]);
    expect(body.unread).toBe(2);
  });

  it("marks read up to an id and returns the fresh list", async () => {
    const { user, cookie } = await signedIn();
    await seedNotes(user.id, 3);
    const list = NotificationsResponseSchema.parse(await (await call("/api/notifications", { cookie })).json());
    const res = await post("/api/notifications/read", { upTo: list.notifications[0]!.id }, cookie);
    expect(res.status).toBe(200);
    const body = NotificationsResponseSchema.parse(await res.json());
    expect(body.unread).toBe(0);
    expect(body.notifications.every((n) => n.read)).toBe(true);
  });

  it("cannot mark another soul's notices", async () => {
    const { cookie } = await signedIn();
    const other = await soul("other", 2002);
    await seedNotes(other.id, 1);
    const [theirs] = await db().select().from(notifications).where(eq(notifications.userId, other.id));
    await post("/api/notifications/read", { ids: [theirs!.id] }, cookie);
    const [after] = await db().select().from(notifications).where(eq(notifications.id, theirs!.id));
    expect(after!.readAt).toBeNull();
  });

  it("refuses a cross-origin request, a bad body and other methods", async () => {
    const { cookie } = await signedIn();
    expect((await post("/api/notifications/read", { upTo: 1 }, cookie, "https://evil.example")).status).toBe(403);
    expect((await post("/api/notifications/read", "not json", cookie)).status).toBe(400);
    expect((await post("/api/notifications/read", { upTo: -1 }, cookie)).status).toBe(400);
    expect((await post("/api/notifications/read", { ids: [1], userId: 9 }, cookie)).status).toBe(400);
    expect((await call("/api/notifications", { method: "DELETE", cookie })).status).toBe(405);
    expect((await call("/api/notifications/read", { cookie })).status).toBe(405);
  });
});
