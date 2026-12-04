import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MeResponseSchema } from "./me";

const meArb = fc.record({
  id: fc.integer(),
  login: fc.string(),
  name: fc.string(),
  avatarIndex: fc.integer({ min: 0, max: 24 }),
});

describe("MeResponseSchema", () => {
  // Feature: 01-auth, Property 3: /api/me response round-trips through its shared schema
  it("round-trips through JSON", () => {
    fc.assert(
      fc.property(meArb, (me) => {
        const parsed = MeResponseSchema.parse(JSON.parse(JSON.stringify(me)));
        expect(parsed).toEqual(me);
      }),
      { numRuns: 100 },
    );
  });

  it("rejects avatarIndex 25 and -1", () => {
    const base = { id: 1, login: "ada", name: "Ada" };
    expect(
      MeResponseSchema.safeParse({ ...base, avatarIndex: 25 }).success,
    ).toBe(false);
    expect(
      MeResponseSchema.safeParse({ ...base, avatarIndex: -1 }).success,
    ).toBe(false);
    expect(
      MeResponseSchema.safeParse({ ...base, avatarIndex: 0 }).success,
    ).toBe(true);
    expect(
      MeResponseSchema.safeParse({ ...base, avatarIndex: 24 }).success,
    ).toBe(true);
  });
});
