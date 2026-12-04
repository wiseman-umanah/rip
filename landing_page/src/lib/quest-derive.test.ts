import { describe, expect, it } from "vitest";

import type { GraveDetails } from "../../shared/grave";
import { deriveGrave, testCommandFor } from "./quest-derive";

function details(over: Partial<GraveDetails> = {}): GraveDetails {
  return {
    id: "o--r", name: "r", owner: "o", language: "Go", born: 2020, died: 2021, lastCommit: "2021-01-01", stars: 1,
    causeOfDeath: "x", score: 50, tier: "poltergeist", risen: false, silentDays: 10, description: null, license: null, defaultBranch: "main",
    components: { silence: 0, unanswered: 0, ci: 0, dependencies: 0, vulnerabilities: 0 },
    signalsSummary: { ciState: "failing", unansweredCount: 4, outdatedCount: 1, deprecatedCount: 0, vulnerableCount: 0, dependenciesInspected: 1, ecosystem: "npm" },
    tree: [
      { path: ".github/workflows/", depth: 0, kind: "dir" },
      { path: "ci.yml", depth: 1, kind: "file", needsFix: true },
      { path: "README.md", depth: 0, kind: "file" },
      { path: "package.json", depth: 0, kind: "file", needsFix: true },
    ],
    treeAvailable: true, treeTruncated: false,
    ...over,
  };
}

describe("grave panel facts", () => {
  it("picks the test command per language, with a generic fallback", () => {
    expect(testCommandFor("TypeScript")).toBe("npm test");
    expect(testCommandFor("Python")).toBe("pytest");
    expect(testCommandFor("Go")).toBe("go test ./...");
    expect(testCommandFor("Rust")).toBe("cargo test");
    expect(testCommandFor("Haskell")).toBe("make test");
  });

  it("derives counts from the tree", () => {
    const g = deriveGrave(details());
    expect(g.repo).toBe("o/r");
    expect(g.branch).toBe("resurrect/r");
    expect(g).not.toHaveProperty("quests");
    expect(g.files).toBe(3);
    expect(g.needFixing).toBe(2);
  });
});
