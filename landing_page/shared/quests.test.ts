import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { GraveSummarySchema } from "./grave";
import {
  CheckResponseSchema,
  ClaimBodySchema,
  ClaimEventSchema,
  QUEST_TYPES,
  QuestParamsSchema,
  QuestsPublicResponseSchema,
  QuestsSignedInResponseSchema,
  type QuestParams,
} from "./quests";
import { testCommandFor } from "./test-command";
import { TIER_BANDS } from "./tier";

const name = fc.string({ minLength: 1, maxLength: 40 });
const iso = fc.integer({ min: 946_684_800_000, max: 4_102_444_800_000 }).map((ms) => new Date(ms).toISOString());
const ecosystem = fc.constantFrom("npm" as const, "pypi" as const);

const paramsArb: fc.Arbitrary<QuestParams> = fc.oneof(
  fc.record({
    type: fc.constant("ci_green" as const),
    failingChecks: fc.array(name, { maxLength: 10 }),
  }),
  fc.record({
    type: fc.constant("dependency_bump" as const),
    package: name,
    ecosystem,
    targetVersion: fc.option(name, { nil: null }),
    allowRemoval: fc.boolean(),
  }),
  fc.record({
    type: fc.constant("vulnerability_fix" as const),
    package: name,
    ecosystem,
    advisoryId: name,
    declaredVersion: name,
  }),
  fc.record({
    type: fc.constant("issue_triage" as const),
    issueNumbers: fc.array(fc.integer({ min: 1, max: 1_000_000 }), { minLength: 1, maxLength: 3 }),
  }),
);

const questArb = fc.record({
  id: fc.integer({ min: 1, max: 1_000_000 }),
  title: fc.string(),
  summary: fc.string(),
  file: fc.option(fc.string(), { nil: null }),
  command: fc.string(),
  xp: fc.nat({ max: 1000 }),
  params: paramsArb,
  diggers: fc.nat({ max: 100 }),
}).map((q) => ({ ...q, type: q.params.type }));

const eventArb = fc.record({
  at: iso,
  kind: fc.constantFrom("command" as const, "pass" as const, "fail" as const, "info" as const),
  text: fc.string({ maxLength: 200 }),
});
const forkArb = fc.record({ owner: name, name });
const claimArb = fc.record({
  questId: fc.integer({ min: 1, max: 1_000_000 }),
  status: fc.constantFrom("in_progress" as const, "verified" as const, "abandoned" as const),
  claimedAt: iso,
  verifiedAt: fc.option(iso, { nil: null }),
  lastCheckAt: fc.option(iso, { nil: null }),
  fork: fc.option(forkArb, { nil: null }),
  events: fc.array(eventArb, { maxLength: 5 }),
});

const publicArb = fc.record({
  upstream: name,
  branch: name,
  defaultBranch: name,
  risen: fc.boolean(),
  quests: fc.array(questArb, { maxLength: 4 }),
});
const signedInArb = fc.record({
  upstream: name,
  branch: name,
  defaultBranch: name,
  risen: fc.boolean(),
  quests: fc.array(questArb, { maxLength: 4 }),
  claims: fc.array(claimArb, { maxLength: 4 }),
  fork: fc.option(forkArb, { nil: null }),
  pullRequest: fc.option(
    fc.record({
      number: fc.integer({ min: 1, max: 100000 }),
      url: fc.webUrl(),
      state: fc.constantFrom("open" as const, "closed" as const, "merged" as const),
    }),
    { nil: null },
  ),
  shipState: fc.constantFrom("locked" as const, "ready" as const, "waiting" as const, "merged" as const, "fork_risen" as const),
  compareUrl: fc.option(fc.webUrl(), { nil: null }),
  rising: fc.option(
    fc.record({
      kind: fc.constantFrom("merged" as const, "fork" as const),
      pullRequest: fc.option(fc.record({ number: fc.integer({ min: 1, max: 100000 }), url: fc.webUrl() }), { nil: null }),
      tier: fc.constantFrom(...TIER_BANDS),
      at: iso,
    }),
    { nil: null },
  ),
  installUrl: fc.option(fc.webUrl(), { nil: null }),
});

const throughJson = <T>(value: T): unknown => JSON.parse(JSON.stringify(value));

describe("quest parameters", () => {
  // Feature: 03-quests, Property 9: Quest parameters round-trip through their stored JSON text
  it("round-trips through the stored JSON text", () => {
    fc.assert(
      fc.property(paramsArb, (params) => {
        const stored = JSON.stringify(params);
        expect(QuestParamsSchema.parse(JSON.parse(stored))).toEqual(params);
      }),
      { numRuns: 200 },
    );
  });

  it("covers every quest type and rejects out-of-range parameters", () => {
    expect(QUEST_TYPES).toHaveLength(4);
    expect(QuestParamsSchema.safeParse({ type: "issue_triage", issueNumbers: [] }).success).toBe(false);
    expect(QuestParamsSchema.safeParse({ type: "issue_triage", issueNumbers: [1, 2, 3, 4] }).success).toBe(false);
    expect(QuestParamsSchema.safeParse({ type: "issue_triage", issueNumbers: [0] }).success).toBe(false);
    expect(QuestParamsSchema.safeParse({ type: "ci_green" }).success).toBe(false);
    expect(QuestParamsSchema.safeParse({ type: "code_search" }).success).toBe(false);
  });
});

describe("quests responses", () => {
  // Feature: 03-quests, Property 14: A response built through the quests Shared_Schemas round-trips through JSON
  it("round-trips the public, signed-in and check bodies", () => {
    fc.assert(
      fc.property(publicArb, signedInArb, fc.boolean(), (pub, signed, complete) => {
        expect(QuestsPublicResponseSchema.parse(throughJson(pub))).toEqual(pub);
        expect(QuestsSignedInResponseSchema.parse(throughJson(signed))).toEqual(signed);
        const check = { ...signed, complete };
        expect(CheckResponseSchema.parse(throughJson(check))).toEqual(check);
      }),
      { numRuns: 150 },
    );
  });

  it("limits event text to 200 characters", () => {
    expect(ClaimEventSchema.safeParse({ at: new Date().toISOString(), kind: "info", text: "x".repeat(201) }).success).toBe(false);
    expect(ClaimEventSchema.safeParse({ at: new Date().toISOString(), kind: "info", text: "x".repeat(200) }).success).toBe(true);
  });

  it("never lets an internal column through, however deep it is injected", () => {
    const FORBIDDEN = ["userId", "installationId", "due", "github_repo_id", "buried_by_user_id", "verifiedSha", "githubRepoId", "buriedByUserId"];
    const taint = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(taint);
      if (value && typeof value === "object") {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value)) out[k] = taint(v);
        for (const k of FORBIDDEN) out[k] = 1;
        return out;
      }
      return value;
    };
    const [sample] = fc.sample(signedInArb.filter((s) => s.quests.length > 0 && s.claims.length > 0 && s.rising !== null), 1);
    const claim = { ...sample, complete: true };
    const parsed = JSON.stringify(CheckResponseSchema.parse(taint(claim)));
    for (const key of FORBIDDEN) expect(parsed).not.toContain(`"${key}"`);

    const summary = GraveSummarySchema.parse(
      taint({ id: "a--b", name: "b", owner: "a", language: "Go", born: 2020, died: 2021, lastCommit: "2021-01-01", stars: 1, causeOfDeath: "x", score: 10, tier: "whisper", risen: true }),
    );
    for (const key of FORBIDDEN) expect(Object.keys(summary)).not.toContain(key);
  });
});

describe("claim body", () => {
  it("accepts no fork or an owner/name fork, and nothing else", () => {
    expect(ClaimBodySchema.parse({})).toEqual({});
    expect(ClaimBodySchema.parse({ fork: "ada/vue-kanban" })).toEqual({ fork: "ada/vue-kanban" });
    expect(ClaimBodySchema.safeParse({ fork: "ada" }).success).toBe(false);
    expect(ClaimBodySchema.safeParse({ fork: "a/b/c" }).success).toBe(false);
  });
});

describe("test command table", () => {
  it("moved to shared with the same answers", () => {
    expect(testCommandFor("TypeScript")).toBe("npm test");
    expect(testCommandFor("Python")).toBe("pytest");
    expect(testCommandFor("Go")).toBe("go test ./...");
    expect(testCommandFor("Rust")).toBe("cargo test");
    expect(testCommandFor("Haskell")).toBe("make test");
    expect(testCommandFor("constructor")).toBe("make test");
  });
});
