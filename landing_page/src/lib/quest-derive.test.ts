import { describe, expect, it } from "vitest";

import type { GraveDetails } from "../../shared/grave";
import { deriveGrave, testCommandFor } from "./quest-derive";

function details(over: Partial<GraveDetails> = {}): GraveDetails {
  return {
    id: "o--r", name: "r", owner: "o", language: "Go", born: 2020, died: 2021, lastCommit: "2021-01-01", stars: 1,
    causeOfDeath: "x", score: 50, tier: "poltergeist", silentDays: 10, description: null, license: null, defaultBranch: "main",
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

const files = (d: GraveDetails) => deriveGrave(d).quests.map((q) => q.file);

describe("quest derivation", () => {
  it("uses needsFix files with full paths", () => {
    expect(files(details())).toEqual([".github/workflows/ci.yml", ".github/workflows/ci.yml", "package.json", "README.md"]);
  });

  it("falls back to manifest, then README, then the root, never outside the tree", () => {
    const noFix = details({ tree: [{ path: "README.md", depth: 0, kind: "file" }, { path: "go.mod", depth: 0, kind: "file" }] });
    expect(files(noFix)).toEqual(["go.mod", "go.mod", "go.mod", "README.md"]);
    const readmeOnly = details({ tree: [{ path: "README.md", depth: 0, kind: "file" }] });
    expect(new Set(files(readmeOnly))).toEqual(new Set(["README.md"]));
    for (const d of [details({ tree: [] }), details({ tree: [{ path: "LICENSE", depth: 0, kind: "file" }] }), details({ treeAvailable: false, tree: [] })]) {
      expect(new Set(files(d))).toEqual(new Set(["./"]));
    }
  });

  it("uses generic wording when CI is passing", () => {
    const q = deriveGrave(details({ signalsSummary: { ...details().signalsSummary, ciState: "passing" } })).quests[0];
    expect(q.title).not.toMatch(/failing/i);
  });

  it("counts stale issues, or triages at zero", () => {
    expect(deriveGrave(details()).quests[3].title).toBe("Close 4 stale issues");
    const zero = details({ signalsSummary: { ...details().signalsSummary, unansweredCount: 0 } });
    expect(deriveGrave(zero).quests[3].title).toBe("Triage the stale issues");
  });

  it("picks the test command per language, with a generic fallback", () => {
    expect(testCommandFor("TypeScript")).toBe("npm test");
    expect(testCommandFor("Python")).toBe("pytest");
    expect(testCommandFor("Go")).toBe("go test ./...");
    expect(testCommandFor("Rust")).toBe("cargo test");
    expect(testCommandFor("Haskell")).toBe("make test");
  });

  it("derives counts from the tree", () => {
    const g = deriveGrave(details());
    expect(g.files).toBe(3);
    expect(g.needFixing).toBe(2);
  });
});
