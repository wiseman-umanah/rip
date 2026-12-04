import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { TreeEntry } from "../github/scan-client";
import { TREE_NODE_CAP, buildTree, markNeedsFix } from "./tree";

const blob = (path: string): TreeEntry => ({ path, type: "blob" });
const dir = (path: string): TreeEntry => ({ path, type: "tree" });

describe("buildTree", () => {
  it("shows two levels, workflows as one level, directories first then alphabetical", () => {
    const { nodes, truncated } = buildTree([
      blob("package.json"),
      blob("README.md"),
      blob(".gitignore"),
      dir("src"),
      blob("src/index.ts"),
      dir("src/lib"),
      blob("src/lib/deep.ts"),
      blob("src/a.ts"),
      dir("test"),
      blob("test/x.test.ts"),
      dir(".github"),
      dir(".github/workflows"),
      blob(".github/workflows/ci.yml"),
      blob(".github/ISSUE_TEMPLATE.md"),
    ]);
    expect(truncated).toBe(false);
    expect(nodes).toEqual([
      { path: ".github/workflows/", depth: 0, kind: "dir" },
      { path: "ci.yml", depth: 1, kind: "file" },
      { path: "src/", depth: 0, kind: "dir" },
      { path: "lib/", depth: 1, kind: "dir" },
      { path: "a.ts", depth: 1, kind: "file" },
      { path: "index.ts", depth: 1, kind: "file" },
      { path: "test/", depth: 0, kind: "dir" },
      { path: "x.test.ts", depth: 1, kind: "file" },
      { path: ".gitignore", depth: 0, kind: "file" },
      { path: "package.json", depth: 0, kind: "file" },
      { path: "README.md", depth: 0, kind: "file" },
    ]);
  });

  it("caps at 200 nodes and says so", () => {
    const entries = Array.from({ length: 250 }, (_, i) => blob(`file-${String(i).padStart(3, "0")}.txt`));
    const { nodes, truncated } = buildTree(entries);
    expect(nodes).toHaveLength(TREE_NODE_CAP);
    expect(truncated).toBe(true);
  });

  it("is not truncated at exactly 200, and passes on GitHub's own truncation flag", () => {
    const entries = Array.from({ length: 200 }, (_, i) => blob(`f${i}`));
    expect(buildTree(entries).truncated).toBe(false);
    expect(buildTree([blob("a")], true).truncated).toBe(true);
  });

  it("never exceeds the cap and keeps every node on depth 0 or 1", () => {
    const path = fc.array(fc.stringMatching(/^[a-z]{1,3}$/), { minLength: 1, maxLength: 4 }).map((p) => p.join("/"));
    fc.assert(
      fc.property(fc.array(fc.tuple(path, fc.constantFrom<"blob" | "tree">("blob", "tree")), { maxLength: 400 }), (items) => {
        const { nodes } = buildTree(items.map(([p, type]) => ({ path: p, type })));
        expect(nodes.length).toBeLessThanOrEqual(TREE_NODE_CAP);
        for (const n of nodes) expect([0, 1]).toContain(n.depth);
      }),
      { numRuns: 100 },
    );
  });
});

describe("markNeedsFix", () => {
  const { nodes } = buildTree([
    blob("package.json"),
    blob("src/index.ts"),
    blob(".github/workflows/ci.yml"),
    blob(".github/workflows/release.yml"),
  ]);
  const fixed = (over: Partial<Parameters<typeof markNeedsFix>[1]>) =>
    markNeedsFix(nodes, { ciFailing: false, manifestPath: "package.json", dependencyProblem: false, ...over })
      .filter((n) => n.needsFix)
      .map((n) => n.path);

  it("flags workflow files only when CI is failing", () => {
    expect(fixed({ ciFailing: true })).toEqual(["ci.yml", "release.yml"]);
    expect(fixed({})).toEqual([]);
  });
  it("flags only the manifest that was read, only on a dependency problem", () => {
    expect(fixed({ dependencyProblem: true })).toEqual(["package.json"]);
    expect(fixed({ dependencyProblem: true, manifestPath: null })).toEqual([]);
  });
  it("flags nothing else even when everything is wrong", () => {
    expect(fixed({ ciFailing: true, dependencyProblem: true })).toEqual(["ci.yml", "release.yml", "package.json"]);
  });
});
