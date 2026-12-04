import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loginUrl, logout } from "./auth";
import { ApiError } from "./client";
import { getMe } from "./me";
import { deleteAccount, resetSoulForTests, useSoul, type Soul } from "./use-soul";

const ME = { id: 1, login: "ada", name: "Ada Lovelace", avatarIndex: 3 };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  resetSoulForTests();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Renders a consumer that records the latest hook value. */
function mount() {
  const seen: { current: Soul | null } = { current: null };
  function Probe() {
    seen.current = useSoul();
    return null;
  }
  render(<Probe />);
  return seen;
}

/** Lets the pending fetch promise chain settle inside act(). */
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

describe("api client", () => {
  it("getMe returns the soul and sends credentials", async () => {
    fetchMock.mockResolvedValue(json(ME));
    await expect(getMe()).resolves.toEqual(ME);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/me");
    expect(init?.credentials).toBe("include");
  });

  it("getMe returns null on 401", async () => {
    fetchMock.mockResolvedValue(json({ error: { code: "unauthorized", message: "x" } }, 401));
    await expect(getMe()).resolves.toBeNull();
  });

  it("getMe throws a typed error on 500, network failure and invalid avatarIndex", async () => {
    fetchMock.mockResolvedValueOnce(json({}, 500));
    await expect(getMe()).rejects.toMatchObject({ name: "ApiError", status: 500 });
    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    await expect(getMe()).rejects.toBeInstanceOf(ApiError);
    fetchMock.mockResolvedValueOnce(json({ ...ME, avatarIndex: 25 }));
    await expect(getMe()).rejects.toBeInstanceOf(ApiError);
  });

  it("prefixes NEXT_PUBLIC_API_ORIGIN", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_ORIGIN", "http://localhost:8787/");
    fetchMock.mockResolvedValue(json(ME));
    await getMe();
    expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:8787/api/me");
    expect(loginUrl("/profile", "UTC")).toBe("http://localhost:8787/api/auth/login?return=%2Fprofile&tz=UTC");
  });

  it("loginUrl encodes the return path and timezone", () => {
    const url = new URL(loginUrl("/graveyard?grave=a-b", "Europe/Lisbon"), "http://x");
    expect(url.pathname).toBe("/api/auth/login");
    expect(url.searchParams.get("return")).toBe("/graveyard?grave=a-b");
    expect(url.searchParams.get("tz")).toBe("Europe/Lisbon");
  });

  it("logout posts with credentials", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await logout();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/auth/logout");
    expect(init?.method).toBe("POST");
    expect(init?.credentials).toBe("include");
  });
});

describe("useSoul", () => {
  it("starts loading, then signed-in with the soul", async () => {
    fetchMock.mockResolvedValue(json(ME));
    const seen = mount();
    expect(seen.current?.status).toBe("loading");
    await settle();
    expect(seen.current).toMatchObject({ status: "signed-in", soul: ME });
  });

  it("reports signed-out on 401 without an error flag", async () => {
    fetchMock.mockResolvedValue(json({}, 401));
    const seen = mount();
    await settle();
    expect(seen.current?.status).toBe("signed-out");
    expect(seen.current).not.toHaveProperty("error");
  });

  it.each([
    ["status 500", () => fetchMock.mockResolvedValue(json({}, 500))],
    ["network error", () => fetchMock.mockRejectedValue(new TypeError("offline"))],
    ["invalid avatarIndex", () => fetchMock.mockResolvedValue(json({ ...ME, avatarIndex: 99 }))],
  ])("reports signed-out with the error flag on %s", async (_name, arrange) => {
    arrange();
    const seen = mount();
    await settle();
    expect(seen.current).toMatchObject({ status: "signed-out", error: true });
  });

  it("makes one request for several consumers", async () => {
    fetchMock.mockResolvedValue(json(ME));
    const a = mount();
    const b = mount();
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(a.current?.status).toBe("signed-in");
    expect(b.current?.status).toBe("signed-in");
  });

  it("logout ends signed-out after the API answers", async () => {
    fetchMock.mockResolvedValueOnce(json(ME));
    const seen = mount();
    await settle();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await act(async () => seen.current?.logout());
    expect(seen.current?.status).toBe("signed-out");
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: "POST", credentials: "include" });
  });

  it("logout ends signed-out even when the request fails", async () => {
    fetchMock.mockResolvedValueOnce(json(ME));
    const seen = mount();
    await settle();
    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    await act(async () => seen.current?.logout());
    expect(seen.current?.status).toBe("signed-out");
  });
});

describe("deleteAccount", () => {
  it("sends DELETE /api/me and leaves the visitor signed out", async () => {
    fetchMock.mockResolvedValueOnce(json(ME));
    const seen = mount();
    await settle();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await act(async () => deleteAccount());
    expect(fetchMock.mock.calls.at(-1)).toEqual(["/api/me", expect.objectContaining({ method: "DELETE", credentials: "include" })]);
    expect(seen.current?.status).toBe("signed-out");
  });

  it("throws and keeps the soul signed in when the server refuses", async () => {
    fetchMock.mockResolvedValueOnce(json(ME));
    const seen = mount();
    await settle();
    fetchMock.mockResolvedValueOnce(json({ error: { code: "forbidden" } }, 403));
    await expect(deleteAccount()).rejects.toBeInstanceOf(ApiError);
    expect(seen.current?.status).toBe("signed-in");
  });
});
