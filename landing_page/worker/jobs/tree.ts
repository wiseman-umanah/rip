import type { TreeNode } from "../../shared/grave";
import type { TreeEntry } from "../github/scan-client";

export const TREE_NODE_CAP = 200;
const WORKFLOWS = ".github/workflows";

export type BuiltTree = { nodes: TreeNode[]; truncated: boolean };

// Directories before files, then by name. Compared on lower-case first so "README.md" and "readme" sit together.
const byKind = (a: { dir: boolean; name: string }, b: { dir: boolean; name: string }) =>
  a.dir === b.dir
    ? a.name.toLowerCase() < b.name.toLowerCase()
      ? -1
      : a.name.toLowerCase() > b.name.toLowerCase()
        ? 1
        : a.name < b.name
          ? -1
          : a.name > b.name
            ? 1
            : 0
    : a.dir
      ? -1
      : 1;

type Item = { dir: boolean; name: string };

/**
 * Turns GitHub's flat recursive tree into the nodes the grave panel draws: the root level (depth 0) and
 * one level below it (depth 1), shaped like the sample trees. `.github/workflows/` is shown as one directory
 * level. Capped at 200 nodes. No `needsFix` here: that depends on signals that change on a rescan, so it is
 * applied afterwards by `markNeedsFix` and the cached tree stays valid for 24 hours.
 */
export function buildTree(entries: TreeEntry[], githubTruncated = false): BuiltTree {
  const roots = new Map<string, Item>();
  const children = new Map<string, Map<string, Item>>();
  const addChild = (dir: string, item: Item) => {
    const list = children.get(dir) ?? new Map<string, Item>();
    list.set(item.name, item);
    children.set(dir, list);
  };

  for (const entry of entries) {
    const parts = entry.path.split("/");
    if (parts.some((p) => p === "")) continue;
    const [top, second] = parts as [string, ...string[]];

    if (top === ".github") {
      // Only the workflow files are worth a node; the rest of .github is noise.
      if (parts[1] === "workflows" && parts.length === 3 && entry.type === "blob") {
        roots.set(WORKFLOWS, { dir: true, name: WORKFLOWS });
        addChild(WORKFLOWS, { dir: false, name: parts[2]! });
      }
      continue;
    }
    if (parts.length === 1) {
      roots.set(top, { dir: entry.type === "tree", name: top });
      continue;
    }
    roots.set(top, { dir: true, name: top });
    // Depth 1: a direct child is a file or a directory; a deeper path means its first segment is a directory.
    if (parts.length === 2) addChild(top, { dir: entry.type === "tree", name: second! });
    else addChild(top, { dir: true, name: second! });
  }

  const nodes: TreeNode[] = [];
  let available = 0;
  const push = (node: TreeNode) => {
    available += 1;
    if (nodes.length < TREE_NODE_CAP) nodes.push(node);
  };
  for (const root of [...roots.values()].sort(byKind)) {
    if (!root.dir) {
      push({ path: root.name, depth: 0, kind: "file" });
      continue;
    }
    push({ path: `${root.name}/`, depth: 0, kind: "dir" });
    for (const child of [...(children.get(root.name)?.values() ?? [])].sort(byKind)) {
      push({ path: child.dir ? `${child.name}/` : child.name, depth: 1, kind: child.dir ? "dir" : "file" });
    }
  }
  return { nodes, truncated: available > TREE_NODE_CAP || githubTruncated };
}

/**
 * Flags the files that need fixing and nothing else: workflow files when CI is failing, and the one
 * manifest the scanner read when a dependency problem was found.
 */
export function markNeedsFix(
  nodes: TreeNode[],
  opts: { ciFailing: boolean; manifestPath: string | null; dependencyProblem: boolean },
): TreeNode[] {
  let inWorkflows = false;
  return nodes.map((node) => {
    if (node.depth === 0) inWorkflows = node.path === `${WORKFLOWS}/`;
    if (node.kind !== "file") return node;
    const fix =
      (inWorkflows && node.depth === 1 && opts.ciFailing) ||
      (node.depth === 0 && opts.dependencyProblem && opts.manifestPath !== null && node.path === opts.manifestPath);
    return fix ? { ...node, needsFix: true } : node;
  });
}
