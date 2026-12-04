import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getGravesState, loadMore, prefetchFirstPage, resetGravesStoreForTests, retry, search } from "./graves-store";

function summary(id: string, score = 40) {
  return { id, name: id, owner: "o", language: "Go", born: 2020, died: 2021, lastCommit: "2021-01-01", stars: 1, causeOfDeath: "x", score, tier: "restless", risen: false };
}
function page(ids: string[], nextCursor: string | null = null) {
  return { graves: ids.map((i) => summary(i)), nextCursor, totals: { matching: ids.length, all: 9, banshees: 0, risen: 0 } };
}

type Deferred = { resolve: (body: unknown) => void; fail: () => void; url: string };
const pending: Deferred[] = [];
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  pending.length = 0;
  fetchMock.mockReset();
  fetchMock.mockImplementation(
    (input) =>
      new Promise<Response>((resolve, reject) => {
        pending.push({
          url: String(input),
          resolve: (body) => resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })),
          fail: () => reject(new Error("down")),
        });
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  resetGravesStoreForTests();
});
afterEach(() => vi.unstubAllGlobals());

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("graves store", () => {
  it("latest request wins when answers arrive out of order", async () => {
    search({ query: "a" });
    search({ query: "b" });
    pending[1].resolve(page(["b1"]));
    await flush();
    pending[0].resolve(page(["a1"]));
    await flush();
    expect(getGravesState().graves.map((g) => g.id)).toEqual(["b1"]);
    expect(getGravesState().status).toBe("loaded");
  });

  it("appends on loadMore and clears the cursor at the end", async () => {
    search({});
    pending[0].resolve(page(["a", "b"], "cur"));
    await flush();
    loadMore();
    expect(getGravesState().more).toBe("loading");
    expect(pending[1].url).toContain("cursor=cur");
    pending[1].resolve(page(["c"], null));
    await flush();
    expect(getGravesState().graves.map((g) => g.id)).toEqual(["a", "b", "c"]);
    expect(getGravesState().nextCursor).toBeNull();
  });

  it("keeps loaded graves when a request fails, and retry works", async () => {
    search({});
    pending[0].resolve(page(["a"], "cur"));
    await flush();
    loadMore();
    pending[1].fail();
    await flush();
    expect(getGravesState().more).toBe("error");
    expect(getGravesState().graves).toHaveLength(1);
    retry();
    pending[2].resolve(page(["b"]));
    await flush();
    expect(getGravesState().graves.map((g) => g.id)).toEqual(["a", "b"]);

    search({ query: "zzz" });
    pending[3].fail();
    await flush();
    expect(getGravesState().status).toBe("error");
    expect(getGravesState().graves).toHaveLength(2);
  });

  it("shares one prefetch request between callers", async () => {
    const a = prefetchFirstPage();
    const b = prefetchFirstPage();
    expect(a).toBe(b);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    pending[0].resolve(page(["a"]));
    await a;
    await prefetchFirstPage();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the lookup after a new search", async () => {
    search({});
    pending[0].resolve(page(["a"]));
    await flush();
    search({ query: "q" });
    pending[1].resolve(page(["z"]));
    await flush();
    expect(getGravesState().byId.has("a")).toBe(true);
    expect(getGravesState().byId.has("z")).toBe(true);
    expect(getGravesState().graves.map((g) => g.id)).toEqual(["z"]);
  });
});
