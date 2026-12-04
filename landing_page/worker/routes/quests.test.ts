import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CheckResponseSchema, QuestsPublicResponseSchema, QuestsSignedInResponseSchema } from "../../shared/quests";
import { claimEvents, claims, notifications, questGenerations, risings, users } from "../db/schema";
import type { Bindings } from "../env";
import app from "../index";
import { sessionCookieName } from "../lib/cookies";
import { createSession } from "../lib/sessions";
import { createMockFetch, json } from "../test/mock-fetch";
import { NOW, db, resetScanTables } from "../test/scan-fixtures";
import { CLAIMED_AT, claimQuests, defaultWorld, pull, seedGraveWithQuests, soul, worldRoutes, type World } from "../test/verify-fixtures";

// A personal token so the routes that read GitHub have credentials; the fetch mock answers them.
const withToken = Object.create(env, { GITHUB_TOKEN: { value: "pat" }, GITHUB_APP_SLUG: { value: "revenantrip" } }) as Bindings;
const ORIGIN = "http://localhost"; // app.request's own origin

beforeEach(async () => {
  await resetScanTables();
  for (const key of (await env.CACHE.list({ prefix: "gh:" })).keys) await env.CACHE.delete(key.name);
});
afterEach(() => vi.unstubAllGlobals());

/** A grave with stored quests marked as generated, so reads never call GitHub. */
async function seeded(keys: Array<"ci" | "bump" | "vuln" | "triage"> = ["ci", "bump"]) {
  const { grave, ids } = await seedGraveWithQuests(keys);
  await db().insert(questGenerations).values({ graveId: grave.id, generatedAt: NOW });
  return { grave, ids };
}

async function signedIn(login = "ada-demo", githubId = 1001) {
  const user = await soul(login, githubId);
  const token = await createSession(db(), user.id);
  return { user, cookie: `${sessionCookieName(env)}=${token}` };
}

function mockWorld(world: World = defaultWorld(), login = "ada-demo") {
  const mock = createMockFetch(worldRoutes(world, login));
  vi.stubGlobal("fetch", mock);
  return mock;
}

const call = (path: string, init: RequestInit & { cookie?: string } = {}, bindings: Bindings = withToken) => {
  const headers = new Headers(init.headers);
  if (init.cookie) headers.set("Cookie", init.cookie);
  return app.request(path, { ...init, headers }, bindings);
};

describe("GET /api/graves/:id/quests", () => {
  it("answers a signed-out visitor with the public body, no claims, no-store, and no GitHub request", async () => {
    const { grave } = await seeded();
    const mock = mockWorld();
    const res = await call(`/api/graves/${grave.id}/quests`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    const parsed = QuestsPublicResponseSchema.strict().parse(body);
    expect(parsed.quests.map((q) => q.type)).toEqual(["ci_green", "dependency_bump"]);
    expect(parsed.branch).toBe("resurrect/kanban");
    expect(body).not.toHaveProperty("claims");
    expect(mock).not.toHaveBeenCalled();
  });

  it("adds the soul's claims, events, the install link and a locked ship state when signed in", async () => {
    const { grave, ids } = await seeded();
    const { user, cookie } = await signedIn();
    await claimQuests(user.id, [ids.ci!]);
    mockWorld();
    const res = await call(`/api/graves/${grave.id}/quests`, { cookie });
    const body = QuestsSignedInResponseSchema.parse(await res.json());
    expect(body.claims).toHaveLength(1);
    expect(body.shipState).toBe("locked");
    expect(body.installUrl).toBe(`https://github.com/apps/revenantrip/installations/new?state=${grave.id}`);
  });

  it("counts other souls digging, never the visitor", async () => {
    const { grave, ids } = await seeded();
    const other = await soul("other", 2002);
    await claimQuests(other.id, [ids.ci!]);
    const { user, cookie } = await signedIn();
    await claimQuests(user.id, [ids.ci!]);
    mockWorld();
    const body = QuestsSignedInResponseSchema.parse(await (await call(`/api/graves/${grave.id}/quests`, { cookie })).json());
    expect(body.quests.find((q) => q.id === ids.ci)!.diggers).toBe(1);
    const pub = QuestsPublicResponseSchema.parse(await (await call(`/api/graves/${grave.id}/quests`)).json());
    expect(pub.quests.find((q) => q.id === ids.ci)!.diggers).toBe(2);
  });

  it("shows a stored open pull request as waiting, with no GitHub request", async () => {
    const { grave, ids } = await seeded(["ci"]);
    const { user, cookie } = await signedIn();
    const [row] = await claimQuests(user.id, [ids.ci!], { owner: "ada-demo", name: "kanban" });
    await db().update(claims).set({ status: "verified", verifiedAt: NOW, prNumber: 3, prUrl: "https://github.com/hollow-oak/kanban/pull/3", prState: "open" }).where(eq(claims.id, row!.id));
    const mock = mockWorld();
    const body = QuestsSignedInResponseSchema.parse(await (await call(`/api/graves/${grave.id}/quests`, { cookie })).json());
    expect(body.shipState).toBe("waiting");
    expect(body.pullRequest).toEqual({ number: 3, url: "https://github.com/hollow-oak/kanban/pull/3", state: "open" });
    expect(mock).not.toHaveBeenCalled();
  });

  it("gives a compare link only when the ship is ready", async () => {
    const { grave, ids } = await seeded(["ci"]);
    const { user, cookie } = await signedIn();
    const [row] = await claimQuests(user.id, [ids.ci!], { owner: "ada-demo", name: "kanban" });
    await db().update(claims).set({ status: "verified", verifiedAt: NOW }).where(eq(claims.id, row!.id));
    mockWorld();
    const body = QuestsSignedInResponseSchema.parse(await (await call(`/api/graves/${grave.id}/quests`, { cookie })).json());
    expect(body.shipState).toBe("ready");
    expect(body.compareUrl).toBe("https://github.com/hollow-oak/kanban/compare/main...ada-demo:resurrect/kanban?expand=1");
  });

  it("leaves out a quest whose stored params no longer parse", async () => {
    const { grave, ids } = await seeded();
    await env.DB.prepare("UPDATE quests SET params = ? WHERE id = ?").bind('{"type":"nonsense"}', ids.bump!).run();
    const body = QuestsPublicResponseSchema.parse(await (await call(`/api/graves/${grave.id}/quests`)).json());
    expect(body.quests.map((q) => q.id)).toEqual([ids.ci]);
  });

  it("answers 400 for a bad id, 404 for an unlisted grave, 405 for POST", async () => {
    await seeded();
    expect((await call(`/api/graves/NOT%20AN%20ID/quests`)).status).toBe(400);
    expect((await call(`/api/graves/nobody--nothing/quests`)).status).toBe(404);
    expect((await call(`/api/graves/hollow-oak--kanban/quests`, { method: "POST", headers: { Origin: ORIGIN } })).status).toBe(405);
  });

  it("answers 503 when the quests were never generated and GitHub can't be reached", async () => {
    const { grave } = await seedGraveWithQuests([]); // no quests, no generation row
    const res = await call(`/api/graves/${grave.id}/quests`, {}, env); // no credentials at all
    expect(res.status).toBe(503);
  });

  it("leaves the public graves routes reachable without a session (the guard is per route)", async () => {
    await seeded();
    vi.stubGlobal("fetch", createMockFetch([]));
    expect((await call("/api/graves")).status).toBe(200);
    expect((await call("/api/health")).status).toBe(200);
  });
});

describe("POST /api/graves/:id/quests/:questId/claim", () => {
  it("creates a claim (201) with a first info line, then answers 200 for a repeat", async () => {
    const { grave, ids } = await seeded();
    const { user, cookie } = await signedIn();
    mockWorld();
    const first = await call(`/api/graves/${grave.id}/quests/${ids.ci}/claim`, { method: "POST", cookie, headers: { Origin: ORIGIN } });
    expect(first.status).toBe(201);
    const second = await call(`/api/graves/${grave.id}/quests/${ids.ci}/claim`, { method: "POST", cookie, headers: { Origin: ORIGIN } });
    expect(second.status).toBe(200);
    const rows = await db().select().from(claims).where(eq(claims.userId, user.id));
    expect(rows).toHaveLength(1);
    const events = await db().select().from(claimEvents).where(eq(claimEvents.claimId, rows[0]!.id));
    expect(events.map((e) => e.text)).toEqual([expect.stringContaining("push your fix to resurrect/kanban")]);
  });

  it("lights a candle for the souls already digging, once per newcomer", async () => {
    const { grave, ids } = await seeded();
    const digger = await soul("digger", 3003);
    await claimQuests(digger.id, [ids.bump!]);
    const { cookie } = await signedIn();
    mockWorld();
    await call(`/api/graves/${grave.id}/quests/${ids.ci}/claim`, { method: "POST", cookie, headers: { Origin: ORIGIN } });
    await call(`/api/graves/${grave.id}/quests/${ids.ci}/claim`, { method: "DELETE", cookie, headers: { Origin: ORIGIN } });
    await call(`/api/graves/${grave.id}/quests/${ids.ci}/claim`, { method: "POST", cookie, headers: { Origin: ORIGIN } });
    const notes = await db().select().from(notifications).where(eq(notifications.userId, digger.id));
    expect(notes.map((n) => [n.kind, n.title])).toEqual([["candle", "A candle was lit for kanban"]]);
  });

  it("refuses a signed-out visitor (401) and a cross-origin request (403, no claim made)", async () => {
    const { grave, ids } = await seeded();
    const { cookie } = await signedIn();
    expect((await call(`/api/graves/${grave.id}/quests/${ids.ci}/claim`, { method: "POST" })).status).toBe(401);
    const res = await call(`/api/graves/${grave.id}/quests/${ids.ci}/claim`, { method: "POST", cookie, headers: { Origin: "https://evil.example" } });
    expect(res.status).toBe(403);
    expect(await db().select().from(claims)).toHaveLength(0);
  });

  it("answers 400 for a bad quest id or bad JSON, and 404 for another grave's quest", async () => {
    const { grave, ids } = await seeded();
    const { cookie } = await signedIn();
    const post = (path: string, body?: string) => call(path, { method: "POST", cookie, headers: { Origin: ORIGIN }, body });
    expect((await post(`/api/graves/${grave.id}/quests/abc/claim`)).status).toBe(400);
    expect((await post(`/api/graves/${grave.id}/quests/${ids.ci}/claim`, "{nope")).status).toBe(400);
    expect((await post(`/api/graves/${grave.id}/quests/${ids.ci}/claim`, JSON.stringify({ fork: "../etc" }))).status).toBe(400);
    expect((await post(`/api/graves/${grave.id}/quests/999999/claim`)).status).toBe(404);
  });

  it("rejects a fork owned by someone else (422 fork_not_yours) without asking GitHub", async () => {
    const { grave, ids } = await seeded();
    const { cookie } = await signedIn();
    const mock = mockWorld();
    const res = await call(`/api/graves/${grave.id}/quests/${ids.ci}/claim`, {
      method: "POST", cookie, headers: { Origin: ORIGIN }, body: JSON.stringify({ fork: "mallory/kanban" }),
    });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("fork_not_yours");
    expect(mock).not.toHaveBeenCalled();
  });

  it("rejects a repo that is not a fork of the grave (422 fork_not_found)", async () => {
    const { grave, ids } = await seeded();
    const { cookie } = await signedIn();
    mockWorld({ ...defaultWorld(), forkRepo: "wrongparent" });
    const res = await call(`/api/graves/${grave.id}/quests/${ids.ci}/claim`, {
      method: "POST", cookie, headers: { Origin: ORIGIN }, body: JSON.stringify({ fork: "ada-demo/kanban" }),
    });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("fork_not_found");
  });

  it("stores a confirmed fork on every claim the soul has on the grave", async () => {
    const { grave, ids } = await seeded();
    const { user, cookie } = await signedIn();
    await claimQuests(user.id, [ids.bump!]);
    mockWorld();
    const res = await call(`/api/graves/${grave.id}/quests/${ids.ci}/claim`, {
      method: "POST", cookie, headers: { Origin: ORIGIN }, body: JSON.stringify({ fork: "ada-demo/kanban" }),
    });
    expect(res.status).toBe(201);
    const rows = await db().select().from(claims).where(eq(claims.userId, user.id));
    expect(rows.map((r) => `${r.forkOwner}/${r.forkName}`)).toEqual(["ada-demo/kanban", "ada-demo/kanban"]);
  });

  it("stops at 20 claims in progress (429)", async () => {
    const { grave, ids } = await seeded();
    const { user, cookie } = await signedIn();
    for (let i = 0; i < 20; i++) {
      const g = await seedGraveWithQuests([]).catch(() => null); // unique grave ids aren't needed: insert quests directly
      void g;
    }
    // 20 in-progress claims on other quests of this grave (duplicated identities are fine for the count).
    for (let i = 0; i < 20; i++) {
      await env.DB.prepare("INSERT INTO quests (grave_id, type, identity, params, xp, created_at) VALUES (?, 'ci_green', ?, '{\"type\":\"ci_green\",\"failingChecks\":[]}', 24, 0)").bind(grave.id, `extra-${i}`).run();
    }
    const extra = await env.DB.prepare("SELECT id FROM quests WHERE identity LIKE 'extra-%'").all<{ id: number }>();
    await claimQuests(user.id, extra.results.map((r) => r.id));
    const res = await call(`/api/graves/${grave.id}/quests/${ids.ci}/claim`, { method: "POST", cookie, headers: { Origin: ORIGIN } });
    expect(res.status).toBe(429);
  });
});

describe("DELETE /api/graves/:id/quests/:questId/claim (let it rest)", () => {
  it("abandons an in-progress claim, keeps its log, and lets it be taken again", async () => {
    const { grave, ids } = await seeded();
    const { user, cookie } = await signedIn();
    mockWorld();
    await call(`/api/graves/${grave.id}/quests/${ids.ci}/claim`, { method: "POST", cookie, headers: { Origin: ORIGIN } });
    const rest = await call(`/api/graves/${grave.id}/quests/${ids.ci}/claim`, { method: "DELETE", cookie, headers: { Origin: ORIGIN } });
    expect(rest.status).toBe(200);
    const [row] = await db().select().from(claims).where(eq(claims.userId, user.id));
    expect(row!.status).toBe("abandoned");
    const again = await call(`/api/graves/${grave.id}/quests/${ids.ci}/claim`, { method: "POST", cookie, headers: { Origin: ORIGIN } });
    expect(again.status).toBe(201);
    const [back] = await db().select().from(claims).where(eq(claims.userId, user.id));
    expect(back!.status).toBe("in_progress");
    expect((await db().select().from(claimEvents).where(eq(claimEvents.claimId, back!.id))).length).toBe(3);
  });

  it("refuses to let a verified quest go (409) and answers 404 without a claim", async () => {
    const { grave, ids } = await seeded();
    const { user, cookie } = await signedIn();
    const [row] = await claimQuests(user.id, [ids.ci!]);
    await db().update(claims).set({ status: "verified", verifiedAt: NOW }).where(eq(claims.id, row!.id));
    expect((await call(`/api/graves/${grave.id}/quests/${ids.ci}/claim`, { method: "DELETE", cookie, headers: { Origin: ORIGIN } })).status).toBe(409);
    expect((await call(`/api/graves/${grave.id}/quests/${ids.bump}/claim`, { method: "DELETE", cookie, headers: { Origin: ORIGIN } })).status).toBe(404);
  });
});

describe("POST /api/graves/:id/quests/check", () => {
  it("verifies passing claims and answers with complete: true", async () => {
    const { grave, ids } = await seeded(["ci", "bump"]);
    const { user, cookie } = await signedIn();
    await claimQuests(user.id, [ids.ci!, ids.bump!]);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    mockWorld();
    const res = await call(`/api/graves/${grave.id}/quests/check`, { method: "POST", cookie, headers: { Origin: ORIGIN } });
    vi.useRealTimers();
    expect(res.status).toBe(200);
    const body = CheckResponseSchema.parse(await res.json());
    expect(body.complete).toBe(true);
    expect(body.claims.map((c) => c.status)).toEqual(["verified", "verified"]);
    expect(body.shipState).toBe("ready");
  });

  it("throttles a second check inside 30 seconds with Retry-After, then allows it", async () => {
    const { grave, ids } = await seeded(["ci"]);
    const { user, cookie } = await signedIn();
    await claimQuests(user.id, [ids.ci!]);
    mockWorld();
    const now = Date.now();
    await db().update(users).set({ lastCheckAt: new Date(now - 10_000) }).where(eq(users.id, user.id));
    const res = await call(`/api/graves/${grave.id}/quests/check`, { method: "POST", cookie, headers: { Origin: ORIGIN } });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThanOrEqual(19);
    await db().update(users).set({ lastCheckAt: new Date(now - 31_000) }).where(eq(users.id, user.id));
    expect((await call(`/api/graves/${grave.id}/quests/check`, { method: "POST", cookie, headers: { Origin: ORIGIN } })).status).toBe(200);
  });

  it("answers 409 with no claims, 401 signed out, 403 cross-origin", async () => {
    const { grave } = await seeded();
    const { cookie } = await signedIn();
    expect((await call(`/api/graves/${grave.id}/quests/check`, { method: "POST", cookie, headers: { Origin: ORIGIN } })).status).toBe(409);
    expect((await call(`/api/graves/${grave.id}/quests/check`, { method: "POST" })).status).toBe(401);
    expect((await call(`/api/graves/${grave.id}/quests/check`, { method: "POST", cookie, headers: { Origin: "https://evil.example" } })).status).toBe(403);
  });

  it("answers 503 without starting the throttle window when GitHub can't be reached", async () => {
    const { grave, ids } = await seeded(["ci"]);
    const { user, cookie } = await signedIn();
    await claimQuests(user.id, [ids.ci!]);
    const res = await call(`/api/graves/${grave.id}/quests/check`, { method: "POST", cookie, headers: { Origin: ORIGIN } }, env);
    expect(res.status).toBe(503);
    const [me] = await db().select().from(users).where(eq(users.id, user.id));
    expect(me!.lastCheckAt).toBeNull();
  });

  it("stores the pull request a run sees, so the next read shows it without GitHub", async () => {
    const { grave, ids } = await seeded(["ci"]);
    const { user, cookie } = await signedIn();
    await claimQuests(user.id, [ids.ci!]);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    mockWorld({ ...defaultWorld(), pulls: [pull()] });
    await call(`/api/graves/${grave.id}/quests/check`, { method: "POST", cookie, headers: { Origin: ORIGIN } });
    vi.useRealTimers();
    const mock = mockWorld();
    const body = QuestsSignedInResponseSchema.parse(await (await call(`/api/graves/${grave.id}/quests`, { cookie })).json());
    expect(body.pullRequest).toEqual({ number: 3, url: "https://github.com/hollow-oak/kanban/pull/3", state: "open" });
    expect(body.shipState).toBe("waiting");
    expect(mock).not.toHaveBeenCalled();
  });

  it("raises the grave on a merged pull request and reports it", async () => {
    const { grave, ids } = await seeded(["ci"]);
    const { user, cookie } = await signedIn();
    await claimQuests(user.id, [ids.ci!]);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    mockWorld({ ...defaultWorld(), pulls: [pull({ state: "closed", merged_at: NOW.toISOString() })] });
    const res = await call(`/api/graves/${grave.id}/quests/check`, { method: "POST", cookie, headers: { Origin: ORIGIN } });
    vi.useRealTimers();
    const body = CheckResponseSchema.parse(await res.json());
    expect(body.shipState).toBe("merged");
    expect(body.rising?.kind).toBe("merged");
    expect(body.risen).toBe(true);
    expect(await db().select().from(risings)).toHaveLength(1);
  });
});

void json;
void CLAIMED_AT;
