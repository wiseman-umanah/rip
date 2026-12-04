import { describe, expect, it } from "vitest";
import { createMockFetch, json } from "../test/mock-fetch";
import { createRegistryClient, hasAdvisory, npmPath, pypiCanonical } from "./registry-client";

describe("npm", () => {
  it("reads the latest version and its deprecation", async () => {
    const mock = createMockFetch([
      { match: "registry.npmjs.org/left-pad/latest", respond: json({ version: "2.0.0", deprecated: "use String.padStart", extra: 1 }) },
      { match: "registry.npmjs.org/fine/latest", respond: json({ version: "1.2.3" }) },
    ]);
    const client = createRegistryClient({ fetch: mock });
    expect(await client.getNpmLatest("left-pad")).toEqual({ ok: true, value: { version: "2.0.0", deprecated: true } });
    expect(await client.getNpmLatest("fine")).toEqual({ ok: true, value: { version: "1.2.3", deprecated: false } });
  });

  it("encodes scoped names as @scope%2fname", async () => {
    expect(npmPath("@babel/core")).toBe("@babel%2Fcore");
    const mock = createMockFetch([{ match: "/@babel%2Fcore/latest", respond: json({ version: "7.0.0" }) }]);
    expect((await createRegistryClient({ fetch: mock }).getNpmLatest("@babel/core")).ok).toBe(true);
  });

  it("treats 404 as neither outdated nor deprecated, and bad bodies as failures", async () => {
    const mock = createMockFetch([
      { match: "/gone/latest", respond: new Response("nope", { status: 404 }) },
      { match: "/weird/latest", respond: json({ version: 5 }) },
      { match: "/down/latest", respond: new Response("x", { status: 503 }) },
      { match: "/offline/latest", respond: new Error("net") },
    ]);
    const client = createRegistryClient({ fetch: mock });
    expect(await client.getNpmLatest("gone")).toEqual({ ok: true, value: null });
    expect(await client.getNpmLatest("weird")).toEqual({ ok: false, reason: "invalid_shape" });
    expect(await client.getNpmLatest("down")).toEqual({ ok: false, reason: "http" });
    expect(await client.getNpmLatest("offline")).toEqual({ ok: false, reason: "network" });
  });
});

describe("PyPI", () => {
  it("reads the version and the Inactive classifier from the canonical name", async () => {
    expect(pypiCanonical("Foo_Bar.baz")).toBe("foo-bar-baz");
    const mock = createMockFetch([
      {
        match: "pypi.org/pypi/foo-bar/json",
        respond: json({ info: { version: "3.1", classifiers: ["Development Status :: 7 - Inactive"] }, urls: [] }),
      },
      { match: "pypi.org/pypi/live/json", respond: json({ info: { version: "1.0" } }) },
      { match: "pypi.org/pypi/missing/json", respond: new Response("", { status: 404 }) },
    ]);
    const client = createRegistryClient({ fetch: mock });
    expect(await client.getPyPiLatest("Foo_Bar")).toEqual({ ok: true, value: { version: "3.1", deprecated: true } });
    expect(await client.getPyPiLatest("live")).toEqual({ ok: true, value: { version: "1.0", deprecated: false } });
    expect(await client.getPyPiLatest("missing")).toEqual({ ok: true, value: null });
  });

  it("fails on a malformed body", async () => {
    const mock = createMockFetch([{ match: "pypi.org", respond: json({ info: {} }) }]);
    expect(await createRegistryClient({ fetch: mock }).getPyPiLatest("x")).toEqual({ ok: false, reason: "invalid_shape" });
  });
});

describe("OSV batch", () => {
  const query = (n: number) => ({ name: `p${n}`, ecosystem: "npm" as const, version: "1.0.0" });

  it("sends one batch and maps results by position", async () => {
    const mock = createMockFetch([
      { match: "api.osv.dev/v1/querybatch", respond: json({ results: [{ vulns: [{ id: "GHSA-1" }] }, {}] }) },
    ]);
    const result = await createRegistryClient({ fetch: mock }).queryOsvBatch([query(1), query(2)]);
    expect(result).toEqual({ ok: true, value: [["GHSA-1"], []] });
    expect(JSON.parse(String(mock.calls[0]!.init?.body))).toEqual({
      queries: [
        { package: { name: "p1", ecosystem: "npm" }, version: "1.0.0" },
        { package: { name: "p2", ecosystem: "npm" }, version: "1.0.0" },
      ],
    });
  });

  it("returns several ids per query in order, and an empty list for a clean one", async () => {
    const mock = createMockFetch([
      { match: "querybatch", respond: json({ results: [{ vulns: [{ id: "GHSA-b" }, { id: "GHSA-a" }] }, { vulns: [] }] }) },
    ]);
    const result = await createRegistryClient({ fetch: mock }).queryOsvBatch([query(1), query(2)]);
    expect(result).toEqual({ ok: true, value: [["GHSA-b", "GHSA-a"], []] });
  });

  it("rejects a malformed body and maps a non-200 to http", async () => {
    const bad = createMockFetch([{ match: "querybatch", respond: json({ results: [{ vulns: [{ nope: 1 }] }] }) }]);
    expect(await createRegistryClient({ fetch: bad }).queryOsvBatch([query(1)])).toEqual({ ok: false, reason: "invalid_shape" });
    const down = createMockFetch([{ match: "querybatch", respond: json({}, 500) }]);
    expect(await createRegistryClient({ fetch: down }).queryOsvBatch([query(1)])).toEqual({ ok: false, reason: "http" });
  });

  it("keeps the scanner's boolean mapping", () => {
    expect([["GHSA-1"], []].map(hasAdvisory)).toEqual([true, false]);
  });

  it("caps a batch at 100 queries", async () => {
    const mock = createMockFetch([
      {
        match: "querybatch",
        respond: (_u, init) => json({ results: JSON.parse(String(init?.body)).queries.map(() => ({})) }),
      },
    ]);
    const result = await createRegistryClient({ fetch: mock }).queryOsvBatch(Array.from({ length: 130 }, (_, i) => query(i)));
    expect(result.ok && result.value).toHaveLength(100);
    expect(mock.calls).toHaveLength(1);
  });

  it("makes no request for an empty list and rejects a result count mismatch", async () => {
    const mock = createMockFetch([{ match: "querybatch", respond: json({ results: [] }) }]);
    const client = createRegistryClient({ fetch: mock });
    expect(await client.queryOsvBatch([])).toEqual({ ok: true, value: [] });
    expect(mock.calls).toHaveLength(0);
    expect(await client.queryOsvBatch([query(1)])).toEqual({ ok: false, reason: "invalid_shape" });
  });
});

describe("budget", () => {
  it("stops with a budget failure when charging is refused", async () => {
    const mock = createMockFetch([]);
    const client = createRegistryClient({ fetch: mock, charge: () => false });
    expect(await client.getNpmLatest("x")).toEqual({ ok: false, reason: "budget" });
  });
});
