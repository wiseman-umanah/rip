import { describe, expect, it } from "vitest";

import { tierFor as sharedTierFor } from "../../shared/tier";
import { TIERS, languageStyle, stoneFor, tierFor } from "./repos";

describe("repos", () => {
  it("stone is stable per id and both styles occur", () => {
    const ids = Array.from({ length: 60 }, (_, i) => `owner--repo-${i}`);
    const stones = ids.map(stoneFor);
    expect(ids.map(stoneFor)).toEqual(stones);
    expect(new Set(stones)).toEqual(new Set(["rip", "cracked"]));
  });

  it("falls back to a default chip colour for an unlisted language", () => {
    expect(languageStyle("Haskell")).toBeTruthy();
    expect(languageStyle("Haskell")).not.toBe(languageStyle("Rust"));
    expect(languageStyle("constructor")).toBe(languageStyle("Haskell"));
    expect(languageStyle("Rust")).toContain("e05aa0");
  });

  it("tierFor matches the shared function", () => {
    for (let s = 0; s <= 100; s++) expect(tierFor(s).spirit).toBe(sharedTierFor(s));
    expect(TIERS).toHaveLength(4);
  });
});
