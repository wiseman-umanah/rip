import { describe, expect, it } from "vitest";
import { createRegistryClient } from "../github/registry-client";
import { createMockFetch, json } from "../test/mock-fetch";
import { declaredMajor, inspectDependencies } from "./dependencies";

describe("declaredMajor", () => {
  it("reads npm ranges and PyPI specifiers", () => {
    expect(declaredMajor({ name: "a", versionSpec: "^1.2.3" }, "npm")).toBe(1);
    expect(declaredMajor({ name: "a", versionSpec: "*" }, "npm")).toBeNull();
    expect(declaredMajor({ name: "a", versionSpec: "==2.0.1" }, "PyPI")).toBe(2);
    expect(declaredMajor({ name: "a", versionSpec: ">=3.1,<4" }, "PyPI")).toBe(3);
    expect(declaredMajor({ name: "a", versionSpec: "" }, "PyPI")).toBeNull();
  });
});

describe("inspectDependencies", () => {
  it("counts outdated, deprecated (not also outdated), vulnerable and 404s as inspected", async () => {
    const mock = createMockFetch([
      { match: "npmjs.org/old/latest", respond: json({ version: "3.0.0" }) },
      { match: "npmjs.org/dead/latest", respond: json({ version: "9.0.0", deprecated: "gone" }) },
      { match: "npmjs.org/fresh/latest", respond: json({ version: "1.4.0" }) },
      { match: "npmjs.org/ghost/latest", respond: json({}, 404) },
      { match: "osv.dev", respond: (_u, init) => json({ results: JSON.parse(String(init?.body)).queries.map((q: { package: { name: string } }) => (q.package.name === "fresh" ? { vulns: [{ id: "x" }] } : {})) }) },
    ]);
    const deps = [
      { name: "old", versionSpec: "^1.0.0" },
      { name: "dead", versionSpec: "1.0.0" },
      { name: "fresh", versionSpec: "~1.2.0" },
      { name: "ghost", versionSpec: "*" },
    ];
    const result = await inspectDependencies(createRegistryClient({ fetch: mock }), deps, "npm");
    expect(result).toEqual({ ok: true, value: { inspected: 4, outdated: 1, deprecated: 1, vulnerable: 1 } });
    // 4 registry lookups and one OSV batch; ghost has "*" so it is not queried.
    expect(mock.calls).toHaveLength(5);
  });

  it("fails the whole report on a registry error", async () => {
    const mock = createMockFetch([{ match: "npmjs.org", respond: new Response("", { status: 500 }) }]);
    const result = await inspectDependencies(createRegistryClient({ fetch: mock }), [{ name: "a", versionSpec: "1.0.0" }], "npm");
    expect(result).toEqual({ ok: false, reason: "http" });
  });
});
