import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { Bindings } from "../env";
import {
  clearSessionCookie,
  clearStateCookie,
  readStateCookie,
  setSessionCookie,
  setStateCookie,
} from "./cookies";

const baseEnv = {
  GITHUB_CLIENT_ID: "x",
  GITHUB_CLIENT_SECRET: "y",
} as Bindings;

function makeApp() {
  const app = new Hono<{ Bindings: Bindings }>();
  app.get("/set-state", (c) => {
    setStateCookie(c, { state: "s", returnPath: "/profile", tz: "UTC" });
    return c.body(null, 204);
  });
  app.get("/clear-state", (c) => {
    clearStateCookie(c);
    return c.body(null, 204);
  });
  app.get("/set-session", (c) => {
    setSessionCookie(c, "tok");
    return c.body(null, 204);
  });
  app.get("/clear-session", (c) => {
    clearSessionCookie(c);
    return c.body(null, 204);
  });
  app.get("/read-state", (c) => c.json(readStateCookie(c)));
  return app;
}

const call = (path: string, environment: string, headers?: HeadersInit) =>
  makeApp().request(
    path,
    { headers },
    { ...baseEnv, ENVIRONMENT: environment },
  );

describe("session cookie", () => {
  it("production: __Host- name, Secure, HttpOnly, Lax, Path=/, 30 days", async () => {
    const header = (await call("/set-session", "production")).headers.get(
      "set-cookie",
    )!;
    expect(header).toContain("__Host-revenant_session=tok");
    expect(header).toContain("Secure");
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Lax");
    expect(header).toContain("Path=/");
    expect(header).toContain("Max-Age=2592000");
    expect(header).not.toContain("Domain");
  });

  it("development: plain name and no Secure", async () => {
    const header = (await call("/set-session", "development")).headers.get(
      "set-cookie",
    )!;
    expect(header).toContain("revenant_session=tok");
    expect(header).not.toContain("__Host-");
    expect(header).not.toContain("Secure");
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Lax");
  });

  it.each([undefined, "", "prod", "Development", "staging"])(
    "fails safe when ENVIRONMENT is %j: Secure and __Host- name",
    async (environment) => {
      const app = makeApp();
      const res = await app.request(
        "/set-session",
        {},
        { ...baseEnv, ENVIRONMENT: environment },
      );
      const header = res.headers.get("set-cookie")!;
      expect(header).toContain("__Host-revenant_session=tok");
      expect(header).toContain("Secure");
    },
  );

  it("clearing expires the cookie", async () => {
    const header = (await call("/clear-session", "production")).headers.get(
      "set-cookie",
    )!;
    expect(header).toContain("__Host-revenant_session=");
    expect(header).toContain("Max-Age=0");
  });
});

describe("state cookie", () => {
  it("is HttpOnly, Lax, scoped to the callback and lives 10 minutes", async () => {
    const header = (await call("/set-state", "development")).headers.get(
      "set-cookie",
    )!;
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Lax");
    expect(header).toContain("Path=/api/auth/callback");
    expect(header).toContain("Max-Age=600");
    expect(header).not.toContain("Secure");
  });

  it("is Secure in production", async () => {
    const header = (await call("/set-state", "production")).headers.get(
      "set-cookie",
    )!;
    expect(header).toContain("Secure");
  });

  it("round-trips its payload and ignores garbage", async () => {
    const set = (await call("/set-state", "development")).headers.get(
      "set-cookie",
    )!;
    const pair = set.split(";")[0];
    const ok = await (
      await call("/read-state", "development", { cookie: pair })
    ).json();
    expect(ok).toEqual({ state: "s", returnPath: "/profile", tz: "UTC" });

    const bad = await (
      await call("/read-state", "development", {
        cookie: "revenant_oauth_state=not-json",
      })
    ).json();
    expect(bad).toBeNull();
  });

  it("clearing expires it on the same path", async () => {
    const header = (await call("/clear-state", "development")).headers.get(
      "set-cookie",
    )!;
    expect(header).toContain("Max-Age=0");
    expect(header).toContain("Path=/api/auth/callback");
  });
});
