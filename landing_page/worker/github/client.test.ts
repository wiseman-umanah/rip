import { afterEach, describe, expect, it, vi } from "vitest";
import { exchangeCode, fetchGitHubUser } from "./client";

const params = {
  clientId: "id", clientSecret: "secret", code: "abc",
  redirectUri: "https://rip.example/api/auth/callback",
};

function mockFetch(response: Response | Error) {
  const fn = vi.fn(async () => {
    if (response instanceof Error) throw response;
    return response;
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

afterEach(() => vi.unstubAllGlobals());

describe("exchangeCode", () => {
  it("returns the access token and sends the code", async () => {
    const fn = mockFetch(
      json({ access_token: "gho_x", token_type: "bearer", scope: "" }),
    );
    expect(await exchangeCode(params)).toEqual({ ok: true, value: "gho_x" });
    const [url, init] = fn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://github.com/login/oauth/access_token");
    expect(JSON.parse(init.body as string)).toEqual({
      client_id: "id",
      client_secret: "secret",
      code: "abc",
      redirect_uri: "https://rip.example/api/auth/callback",
    });
  });

  it("fails on a GitHub error body", async () => {
    mockFetch(json({ error: "bad_verification_code" }));
    expect(await exchangeCode(params)).toEqual({
      ok: false,
      reason: "github_error",
    });
  });

  it("fails on a non-200 status", async () => {
    mockFetch(json({}, 502));
    expect(await exchangeCode(params)).toEqual({ ok: false, reason: "http" });
  });

  it("fails on malformed JSON and missing token", async () => {
    mockFetch(new Response("<html>", { status: 200 }));
    expect(await exchangeCode(params)).toEqual({
      ok: false,
      reason: "invalid_shape",
    });
    mockFetch(json({ token_type: "bearer" }));
    expect(await exchangeCode(params)).toEqual({
      ok: false,
      reason: "invalid_shape",
    });
  });

  it("fails when the network throws", async () => {
    mockFetch(new Error("offline"));
    expect(await exchangeCode(params)).toEqual({
      ok: false,
      reason: "network",
    });
  });
});

describe("fetchGitHubUser", () => {
  it("returns only the named fields and sends the bearer token", async () => {
    const fn = mockFetch(
      json({ id: 7, login: "ada", name: "Ada", email: "a@b.c", plan: {} }),
    );
    const result = await fetchGitHubUser("gho_x");
    expect(result).toEqual({
      ok: true,
      value: { id: 7, login: "ada", name: "Ada" },
    });
    const [, init] = fn.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer gho_x",
    );
  });

  it("accepts a null name", async () => {
    mockFetch(json({ id: 7, login: "ada", name: null }));
    expect(await fetchGitHubUser("t")).toEqual({
      ok: true,
      value: { id: 7, login: "ada", name: null },
    });
  });

  it("fails on non-200, malformed JSON, missing fields and network errors", async () => {
    mockFetch(json({ message: "Bad credentials" }, 401));
    expect(await fetchGitHubUser("t")).toEqual({ ok: false, reason: "http" });
    mockFetch(new Response("nope", { status: 200 }));
    expect(await fetchGitHubUser("t")).toEqual({
      ok: false,
      reason: "invalid_shape",
    });
    mockFetch(json({ login: "ada" }));
    expect(await fetchGitHubUser("t")).toEqual({
      ok: false,
      reason: "invalid_shape",
    });
    mockFetch(new Error("offline"));
    expect(await fetchGitHubUser("t")).toEqual({
      ok: false,
      reason: "network",
    });
  });
});
