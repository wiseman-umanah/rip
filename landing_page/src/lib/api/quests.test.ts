import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "./client";
import { checkMyWork, claimQuest, getQuests, letQuestRest } from "./quests";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

const QUEST = { id: 1, type: "ci_green", title: "Fix the failing build", summary: "s", file: null, command: "npm test", xp: 24, params: { type: "ci_green", failingChecks: [] }, diggers: 0 };
const PUBLIC = { upstream: "o/r", branch: "resurrect/r", defaultBranch: "main", risen: false, quests: [QUEST] };
const SIGNED = { ...PUBLIC, claims: [], fork: null, pullRequest: null, shipState: "locked", compareUrl: null, rising: null, installUrl: null };

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const lastCall = () => {
  const [url, init] = fetchMock.mock.calls.at(-1)!;
  return { url: String(url), init: init ?? {} };
};

describe("quests client", () => {
  it("reads a signed-out (public) body and a signed-in body with the same function", async () => {
    fetchMock.mockResolvedValueOnce(json(PUBLIC));
    expect((await getQuests("o--r")).claims).toBeUndefined();
    fetchMock.mockResolvedValueOnce(json(SIGNED));
    expect((await getQuests("o--r")).shipState).toBe("locked");
    expect(lastCall().url).toBe("/api/graves/o--r/quests");
    expect(lastCall().init.credentials).toBe("include");
  });

  it("claims with POST and an optional fork, and lets a quest rest with DELETE", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(json(SIGNED, 201)));
    await claimQuest("o--r", 7);
    expect(lastCall()).toMatchObject({ url: "/api/graves/o--r/quests/7/claim", init: { method: "POST", body: "{}", credentials: "include" } });
    await claimQuest("o--r", 7, "ada/r");
    expect(lastCall().init.body).toBe(JSON.stringify({ fork: "ada/r" }));
    await letQuestRest("o--r", 7);
    expect(lastCall()).toMatchObject({ url: "/api/graves/o--r/quests/7/claim", init: { method: "DELETE" } });
  });

  it("surfaces a 429's Retry-After as whole seconds and the server's error code", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { code: "rate_limited", message: "x" } }, 429, { "Retry-After": "17" }));
    const error = await checkMyWork("o--r").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(429);
    expect((error as ApiError).retryAfterSeconds).toBe(17);
    expect((error as ApiError).code).toBe("rate_limited");
  });

  it("turns a 503, a network failure and a bad shape into ApiError", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { code: "service_unavailable" } }, 503));
    await expect(checkMyWork("o--r")).rejects.toMatchObject({ status: 503 });
    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    await expect(getQuests("o--r")).rejects.toMatchObject({ status: 0 });
    fetchMock.mockResolvedValueOnce(json({ claims: "nope" }));
    await expect(getQuests("o--r")).rejects.toBeInstanceOf(ApiError);
  });

  it("checks my work with POST and returns `complete`", async () => {
    fetchMock.mockResolvedValueOnce(json({ ...SIGNED, complete: false }));
    expect((await checkMyWork("o--r")).complete).toBe(false);
    expect(lastCall()).toMatchObject({ url: "/api/graves/o--r/quests/check", init: { method: "POST" } });
  });
});
