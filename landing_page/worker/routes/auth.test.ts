import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { users } from "../db/schema";
import app from "../index";
import {
  allSessions,
  cookiePairs,
  db,
  insertUser,
  json,
  mockGitHub,
  resetTables,
  signedInToken,
} from "../test/helpers";

const prodEnv = { ...env, ENVIRONMENT: "production" };

beforeEach(resetTables);
afterEach(() => vi.unstubAllGlobals());

const githubOk = (over: Record<string, unknown> = {}) =>
  mockGitHub({
    token: json({
      access_token: "gho_secret_token",
      token_type: "bearer",
      scope: "",
    }),
    user: json({
      id: 4242,
      login: "octo",
      name: "Octo Cat",
      email: "x@y.z",
      ...over,
    }),
  });

/** Runs /login and returns the state value plus the cookie to send to the callback. */
async function startLogin(query = "", e: object = env) {
  const res = await app.request(`/api/auth/login${query}`, {}, e);
  const location = new URL(res.headers.get("location")!);
  return {
    res,
    location,
    state: location.searchParams.get("state")!,
    cookie: cookiePairs(res),
  };
}

const callback = (query: string, cookie = "", e: object = env) =>
  app.request(
    `/api/auth/callback${query}`,
    { headers: cookie ? { cookie } : {} },
    e,
  );

describe("GET /api/auth/login", () => {
  it("redirects to GitHub with the client id and a 128-bit+ state held in the cookie", async () => {
    const { res, location, state, cookie } = await startLogin();
    expect(res.status).toBe(302);
    expect(location.origin + location.pathname).toBe(
      "https://github.com/login/oauth/authorize",
    );
    expect(location.searchParams.get("client_id")).toBe("test-client-id");
    expect(state.length).toBeGreaterThanOrEqual(32);
    expect(cookie).toContain(encodeURIComponent(state));
    const header = res.headers.get("set-cookie")!;
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Lax");
    expect(header).toContain("Path=/api/auth/callback");
  });

  it("tells GitHub to call back on the request's own origin", async () => {
    for (const origin of ["https://rip.example.com", "http://localhost:8787"]) {
      const res = await app.request(`${origin}/api/auth/login`, {}, env);
      const location = new URL(res.headers.get("location")!);
      expect(location.searchParams.get("redirect_uri")).toBe(
        `${origin}/api/auth/callback`,
      );
    }
  });

  it("sends the same redirect_uri when exchanging the code", async () => {
    const fetchMock = githubOk();
    const origin = "https://rip.example.com";
    const login = await app.request(`${origin}/api/auth/login`, {}, prodEnv);
    const state = new URL(login.headers.get("location")!).searchParams.get(
      "state",
    )!;
    const res = await app.request(
      `${origin}/api/auth/callback?code=c&state=${state}`,
      { headers: { cookie: cookiePairs(login) } },
      prodEnv,
    );
    expect(res.status).toBe(302);
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    const call = calls.find(([u]) => String(u).includes("access_token"))!;
    expect(JSON.parse(call[1].body as string)).toMatchObject({
      redirect_uri: `${origin}/api/auth/callback`,
    });
  });

  it("falls back to /graveyard for a hostile return value", async () => {
    for (const bad of [
      "https://evil.example/",
      "//evil.example",
      "/\\evil",
      "/nope",
    ]) {
      const { res } = await startLogin(`?return=${encodeURIComponent(bad)}`);
      const stored = decodeURIComponent(
        res.headers.get("set-cookie")!.split(";")[0]!.split("=")[1]!,
      );
      expect(JSON.parse(stored).returnPath).toBe("/graveyard");
    }
  });

  it("returns a JSON 500 naming no secret when the environment is incomplete", async () => {
    const res = await app.request(
      "/api/auth/login",
      {},
      {
        ...env,
        GITHUB_CLIENT_ID: "",
        GITHUB_CLIENT_SECRET: "super-secret-value",
      },
    );
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(JSON.parse(text).error.code).toBe("misconfigured");
    expect(text).not.toContain("super-secret-value");
  });
});

describe("GET /api/auth/callback rejections", () => {
  it("rejects a missing cookie, missing state and mismatched state without calling GitHub", async () => {
    const fetchMock = githubOk();
    const { state, cookie } = await startLogin();

    for (const [query, ck] of [
      [`?code=c&state=${state}`, ""],
      ["?code=c", cookie],
      ["?code=c&state=wrong", cookie],
    ] as const) {
      const res = await callback(query, ck);
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toContain("/graveyard?auth=failed");
      expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await allSessions()).toHaveLength(0);
  });

  it("clears the state cookie on use, and a replayed state with no cookie fails", async () => {
    githubOk();
    const { state, cookie } = await startLogin();
    const first = await callback(`?code=c&state=${state}`, cookie);
    expect(
      first.headers
        .getSetCookie()
        .some((c) => c.startsWith("revenant_oauth_state=;")),
    ).toBe(true);
    // The browser dropped the cleared cookie, so the replay carries none.
    const replay = await callback(`?code=c&state=${state}`);
    expect(replay.headers.get("location")).toContain("auth=failed");
  });

  it("sends access_denied back to the return path with auth=denied and no session", async () => {
    const fetchMock = githubOk();
    const { state, cookie } = await startLogin(
      `?return=${encodeURIComponent("/profile")}`,
    );
    const res = await callback(`?error=access_denied&state=${state}`, cookie);
    expect(res.headers.get("location")).toBe(
      "http://localhost:3000/profile?auth=denied",
    );
    expect(await allSessions()).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses & when the return path already has a query", async () => {
    const { state, cookie } = await startLogin(
      `?return=${encodeURIComponent("/graveyard?grave=abc")}`,
    );
    const res = await callback(
      `?error=access_denied&state=${state}`,
      cookie,
      prodEnv,
    );
    expect(res.headers.get("location")).toBe(
      "/graveyard?grave=abc&auth=denied",
    );
  });

  it.each([
    [
      "exchange error body",
      { token: json({ error: "bad_verification_code" }) },
    ],
    ["exchange non-200", { token: json({}, 500) }],
    ["exchange network error", { token: new Error("down") }],
    [
      "invalid user shape",
      { token: json({ access_token: "t" }), user: json({ login: "no-id" }) },
    ],
    [
      "user non-200",
      { token: json({ access_token: "t" }), user: json({}, 401) },
    ],
  ])("fails safely on %s", async (_label, opts) => {
    mockGitHub(opts);
    const { state, cookie } = await startLogin();
    const res = await callback(`?code=c&state=${state}`, cookie);
    expect(res.headers.get("location")).toBe(
      "http://localhost:3000/graveyard?auth=failed",
    );
    expect(await allSessions()).toHaveLength(0);
    expect(await db().select().from(users)).toHaveLength(0);
  });
});

describe("GET /api/auth/callback success", () => {
  it("creates the user and session, sets the cookie and stores no GitHub token", async () => {
    githubOk();
    const { state, cookie } = await startLogin(
      `?return=${encodeURIComponent("/profile")}&tz=Europe/Lisbon`,
      prodEnv,
    );
    const res = await callback(`?code=c&state=${state}`, cookie, prodEnv);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/profile");

    const session = res.headers
      .getSetCookie()
      .find((c) => c.startsWith("__Host-revenant_session="))!;
    expect(session).toContain("HttpOnly");
    expect(session).toContain("SameSite=Lax");
    expect(session).toContain("Path=/");
    expect(session).toContain("Secure");
    const token = session.split(";")[0]!.split("=")[1]!;

    const rows = await allSessions();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).not.toBe(token);
    expect(rows[0]!.id).toHaveLength(64);

    const user = (await db().select().from(users))[0]!;
    expect(user).toMatchObject({
      githubId: 4242,
      login: "octo",
      name: "Octo Cat",
      timezone: "Europe/Lisbon",
    });
    // The GitHub token must not be anywhere in the database.
    const dump = JSON.stringify([rows, await db().select().from(users)]);
    expect(dump).not.toContain("gho_secret_token");
  });

  it("redirects to the dev frontend origin in development", async () => {
    githubOk();
    const { state, cookie } = await startLogin(
      `?return=${encodeURIComponent("/profile")}`,
    );
    const res = await callback(`?code=c&state=${state}`, cookie);
    expect(res.headers.get("location")).toBe("http://localhost:3000/profile");
  });

  it("R7: redirects same-origin in development when FRONTEND_ORIGIN is unset", async () => {
    githubOk();
    const e = { ...env, FRONTEND_ORIGIN: undefined };
    const { state, cookie } = await startLogin(
      `?return=${encodeURIComponent("/profile")}`,
      e,
    );
    const res = await callback(`?code=c&state=${state}`, cookie, e);
    expect(res.headers.get("location")).toBe("/profile");
  });

  it("uses the login when GitHub gives no name", async () => {
    githubOk({ name: null });
    const { state, cookie } = await startLogin();
    await callback(`?code=c&state=${state}`, cookie);
    expect((await db().select().from(users))[0]!.name).toBe("octo");
  });
});

describe("user upsert and avatar", () => {
  async function signIn(over: Record<string, unknown>, tz?: string) {
    githubOk(over);
    const { state, cookie } = await startLogin(
      tz === undefined ? "" : `?tz=${encodeURIComponent(tz)}`,
    );
    return callback(`?code=c&state=${state}`, cookie);
  }
  const theUser = async () => (await db().select().from(users))[0]!;

  it("a new account gets an avatar from 0 to 24", async () => {
    await signIn({});
    const u = await theUser();
    expect(u.avatarIndex).toBeGreaterThanOrEqual(0);
    expect(u.avatarIndex).toBeLessThanOrEqual(24);
  });

  it("a returning account keeps avatar and created_at; login, name, last_seen and valid tz update", async () => {
    const old = new Date(Date.now() - 100_000_000);
    await insertUser({
      githubId: 4242,
      login: "old",
      name: "Old",
      avatarIndex: 13,
      timezone: "UTC",
      createdAt: old,
      lastSeenAt: old,
    });
    await signIn({ login: "newlogin", name: "New Name" }, "Asia/Tokyo");
    const u = await theUser();
    expect(u).toMatchObject({
      login: "newlogin",
      name: "New Name",
      avatarIndex: 13,
      timezone: "Asia/Tokyo",
    });
    expect(u.createdAt.getTime()).toBe(Math.floor(old.getTime() / 1000) * 1000);
    expect(u.lastSeenAt.getTime()).toBeGreaterThan(old.getTime());
    expect(await db().select().from(users)).toHaveLength(1);
  });

  it("an invalid timezone becomes UTC on insert and is ignored on update", async () => {
    await signIn({}, "Not/AZone");
    expect((await theUser()).timezone).toBe("UTC");
    await db()
      .update(users)
      .set({ timezone: "Europe/Lisbon" })
      .where(eq(users.githubId, 4242));
    await signIn({}, "Not/AZone");
    expect((await theUser()).timezone).toBe("Europe/Lisbon");
  });

  // Property 5
  it("avatar index is in range and stable across repeated sign-ins", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.string({ minLength: 1, maxLength: 12 }), {
          minLength: 2,
          maxLength: 4,
        }),
        async (logins) => {
          await resetTables();
          let first: number | undefined;
          for (const login of logins) {
            await signIn({ login });
            const { avatarIndex } = await theUser();
            expect(avatarIndex).toBeGreaterThanOrEqual(0);
            expect(avatarIndex).toBeLessThanOrEqual(24);
            first ??= avatarIndex;
            expect(avatarIndex).toBe(first);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("POST /api/auth/logout", () => {
  const post = (
    cookie = "",
    headers: Record<string, string> = {},
    e: object = env,
  ) =>
    app.request(
      "/api/auth/logout",
      {
        method: "POST",
        headers: { ...(cookie ? { cookie } : {}), ...headers },
      },
      e,
    );
  const me = (cookie: string) =>
    app.request("/api/me", { headers: { cookie } }, env);

  it("deletes the session, clears the cookie and returns 204; the old cookie is then signed out", async () => {
    const { token } = await signedInToken();
    const cookie = `revenant_session=${token}`;
    const res = await post(cookie);
    expect(res.status).toBe(204);
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(await allSessions()).toHaveLength(0);
    expect((await me(cookie)).status).toBe(401);
  });

  it("returns 204 without a session", async () => {
    const res = await post();
    expect(res.status).toBe(204);
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("accepts the Worker's own origin", async () => {
    const { token } = await signedInToken();
    const res = await post(`revenant_session=${token}`, {
      Origin: "http://localhost",
    });
    expect(res.status).toBe(204);
  });

  it("refuses a cross-origin request and keeps the session", async () => {
    const { token } = await signedInToken();
    const cookie = `revenant_session=${token}`;
    const res = await post(cookie, { Origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect(await allSessions()).toHaveLength(1);
    expect((await me(cookie)).status).toBe(200);
  });

  it("R1: accepts the dev frontend origin in development only", async () => {
    const dev = await post("", { Origin: "http://localhost:3000" });
    expect(dev.status).toBe(204);
    const prod = await post("", { Origin: "http://localhost:3000" }, prodEnv);
    expect(prod.status).toBe(403);
  });

  it("R7: with FRONTEND_ORIGIN unset, a dev logout accepts only the Worker's own origin", async () => {
    const e = { ...env, FRONTEND_ORIGIN: undefined };
    expect((await post("", { Origin: "http://localhost:3000" }, e)).status).toBe(403);
    expect((await post("", { Origin: "http://localhost" }, e)).status).toBe(204);
  });

  it("returns 405 JSON for other methods", async () => {
    const res = await app.request("/api/auth/logout", {}, env);
    expect(res.status).toBe(405);
    expect((await res.json()) as { error: { code: string } }).toMatchObject({
      error: { code: "method_not_allowed" },
    });
  });
});
