import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { referencedIssues } from "./reference-parser";

const REPO = "octo/widget";
const ident = fc.stringMatching(/^[a-z][a-z0-9]{0,8}$/);

describe("referencedIssues", () => {
  // Feature: 03-quests, Property 8: The issue-reference parser never throws and always finds a direct reference, never a cross-repository one
  it("never throws, finds #N, and ignores other repositories", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), fc.string({ maxLength: 200 }), fc.integer({ min: 1, max: 999_999 }), ident, ident, (a, b, n, owner, name) => {
        expect(() => referencedIssues(a, REPO)).not.toThrow();
        expect(referencedIssues(`${a} #${n} ${b}`, REPO).has(n)).toBe(true);
        expect(referencedIssues(`${a} fixes #${n}\n${b}`, REPO).has(n)).toBe(true);
        expect(referencedIssues(`${a} ${REPO.toUpperCase()}#${n} ${b}`, REPO).has(n)).toBe(true);
        if (`${owner}/${name}`.toLowerCase() !== REPO) {
          expect(referencedIssues(`x ${owner}/${name}#${n} y`, REPO).has(n)).toBe(false);
        }
      }),
      { numRuns: 200 },
    );
  });

  it("handles the documented forms", () => {
    expect([...referencedIssues("see #123", REPO)]).toEqual([123]);
    expect(referencedIssues("see #123", REPO).has(12)).toBe(false);
    expect(referencedIssues("Fixes #7", REPO).has(7)).toBe(true);
    expect(referencedIssues("closes #7, RESOLVED #8", REPO)).toEqual(new Set([7, 8]));
    expect(referencedIssues("octo/widget#7", REPO).has(7)).toBe(true);
    expect(referencedIssues("other/repo#7", REPO).has(7)).toBe(false);
    expect(referencedIssues("#12345678901234567890", REPO).size).toBe(0);
  });
});
