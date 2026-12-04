import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { joinGraveId, splitGraveId } from "./grave-id";

const NAME_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-".split("");
const ALNUM = NAME_CHARS.slice(0, 62);

// GitHub owners: letters, digits and single hyphens, never starting or ending with one.
const ownerArb = fc
  .tuple(
    fc.constantFrom(...ALNUM),
    fc.array(fc.constantFrom(...ALNUM, ...ALNUM, "-"), { maxLength: 20 }),
    fc.constantFrom(...ALNUM),
  )
  .map(([a, mid, z]) => (a + mid.join("") + z).replace(/-+/g, "-"));
// Repo names may hold "." "_" "-" and even "--".
const nameArb = fc.array(fc.constantFrom(...NAME_CHARS), { minLength: 1, maxLength: 40 }).map((c) => c.join(""));

describe("Grave_Id", () => {
  // Feature: 02-graveyard, Property 11: Grave_Id join and split round-trip
  it("splits back into the lower-cased owner and name", () => {
    fc.assert(
      fc.property(ownerArb, nameArb, (owner, name) => {
        const id = joinGraveId(owner, name);
        expect(id).not.toBeNull();
        expect(splitGraveId(id!)).toEqual({ owner: owner.toLowerCase(), name: name.toLowerCase() });
      }),
      { numRuns: 200 },
    );
  });

  it("joins with a double hyphen in lower case", () => {
    expect(joinGraveId("Hollow-Oak", "Vue-Kanban")).toBe("hollow-oak--vue-kanban");
  });

  it("returns null above 100 characters and accepts exactly 100", () => {
    expect(joinGraveId("a", "b".repeat(97))).toHaveLength(100);
    expect(joinGraveId("a", "b".repeat(98))).toBeNull();
  });

  it("splits at the first double hyphen", () => {
    expect(splitGraveId("ada--my--repo")).toEqual({ owner: "ada", name: "my--repo" });
  });

  it("rejects ids that are not Grave_Ids", () => {
    expect(splitGraveId("nodelimiter")).toBeNull();
    expect(splitGraveId("Upper--case")).toBeNull();
    expect(joinGraveId("bad owner", "x")).toBeNull();
  });
});
