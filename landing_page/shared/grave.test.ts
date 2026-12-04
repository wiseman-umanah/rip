import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  BuryBodySchema,
  GraveDetailsSchema,
  GraveListResponseSchema,
  GraveSummarySchema,
  ListGravesQuerySchema,
  decodeCursor,
  encodeCursor,
} from "./grave";
import { joinGraveId } from "./grave-id";
import { TIER_BANDS } from "./tier";

const idArb = fc
  .tuple(fc.stringMatching(/^[a-z0-9]{1,20}$/), fc.stringMatching(/^[a-z0-9._-]{1,30}$/))
  .map(([o, n]) => joinGraveId(o, n)!);

describe("cursor codec", () => {
  // Feature: 02-graveyard, Property 9: Cursor encoding round-trips
  it("round-trips any position", () => {
    fc.assert(
      fc.property(
        fc.record({ score: fc.integer({ min: 0, max: 100 }), stars: fc.nat(), id: idArb }),
        (pos) => {
          const cursor = encodeCursor(pos);
          expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
          expect(decodeCursor(cursor)).toEqual(pos);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("returns null for cursors we did not make", () => {
    expect(decodeCursor("")).toBeNull();
    expect(decodeCursor("!!!not base64!!!")).toBeNull();
    expect(decodeCursor(btoa("not json"))).toBeNull();
    expect(decodeCursor(btoa(JSON.stringify({ score: 101, stars: 1, id: "a--b" })))).toBeNull();
    expect(decodeCursor(btoa(JSON.stringify({ score: 1, stars: 1, id: "NOPE" })))).toBeNull();
    expect(decodeCursor(btoa(JSON.stringify([1, 2, 3])))).toBeNull();
  });
});

const detailsArb = fc.record({
  id: idArb,
  name: fc.string(),
  owner: fc.string(),
  language: fc.string(),
  born: fc.integer({ min: 2008, max: 2030 }),
  died: fc.integer({ min: 2008, max: 2030 }),
  lastCommit: fc.string(),
  stars: fc.nat(),
  causeOfDeath: fc.string(),
  score: fc.integer({ min: 0, max: 100 }),
  tier: fc.constantFrom(...TIER_BANDS),
  risen: fc.boolean(),
  silentDays: fc.nat(),
  description: fc.option(fc.string(), { nil: null }),
  license: fc.option(fc.string(), { nil: null }),
  defaultBranch: fc.string(),
  components: fc.record({
    silence: fc.nat(),
    unanswered: fc.nat(),
    ci: fc.nat(),
    dependencies: fc.nat(),
    vulnerabilities: fc.nat(),
  }),
  signalsSummary: fc.record({
    ciState: fc.constantFrom("failing", "none", "passing"),
    unansweredCount: fc.nat(),
    outdatedCount: fc.nat(),
    deprecatedCount: fc.nat(),
    vulnerableCount: fc.nat(),
    dependenciesInspected: fc.nat(),
    ecosystem: fc.constantFrom("npm", "pypi", "none", "unsupported"),
  }),
  tree: fc.array(
    fc.record(
      { path: fc.string(), depth: fc.nat(10), kind: fc.constantFrom("dir", "file"), needsFix: fc.boolean() },
      { requiredKeys: ["path", "depth", "kind"] },
    ),
    { maxLength: 10 },
  ),
  treeAvailable: fc.boolean(),
  treeTruncated: fc.boolean(),
});

describe("GraveDetailsSchema", () => {
  // Feature: 02-graveyard, Property 12: The shared grave-details shape round-trips through JSON
  it("round-trips through JSON", () => {
    fc.assert(
      fc.property(detailsArb, (details) => {
        expect(GraveDetailsSchema.parse(JSON.parse(JSON.stringify(details)))).toEqual(details);
      }),
      { numRuns: 100 },
    );
  });

  const FORBIDDEN = ["github_repo_id", "githubRepoId", "buried_by_user_id", "buriedByUserId", "buriedAt", "buried_at",
    "signals", "scannedAt", "nextScanAt", "consecutiveFailures", "discoveredAt", "openIssuesCount", "pushedAt"];

  it("names no internal column in any response schema", () => {
    const keys = [
      ...Object.keys(GraveSummarySchema.shape),
      ...Object.keys(GraveDetailsSchema.shape),
      ...Object.keys(GraveListResponseSchema.shape),
    ];
    for (const bad of FORBIDDEN) expect(keys).not.toContain(bad);
  });

  it("strips an internal column that sneaks into an object", () => {
    const sample = fc.sample(detailsArb, 1)[0];
    const parsed = GraveSummarySchema.parse({ ...sample, github_repo_id: 42, buried_by_user_id: 7 });
    expect(Object.keys(parsed)).not.toContain("github_repo_id");
    expect(Object.keys(parsed)).not.toContain("buried_by_user_id");
  });
});

describe("request schemas", () => {
  it("applies the list defaults and limits", () => {
    expect(ListGravesQuerySchema.parse({}).limit).toBe(20);
    expect(ListGravesQuerySchema.parse({ limit: "50" }).limit).toBe(50);
    expect(ListGravesQuerySchema.safeParse({ limit: "51" }).success).toBe(false);
    expect(ListGravesQuerySchema.safeParse({ tier: "ghoul" }).success).toBe(false);
  });

  it("accepts owner/name for burying and rejects anything else", () => {
    expect(BuryBodySchema.safeParse({ repo: "ada/thing" }).success).toBe(true);
    expect(BuryBodySchema.safeParse({ repo: "ada" }).success).toBe(false);
    expect(BuryBodySchema.safeParse({ repo: "a/b/c" }).success).toBe(false);
  });
});
