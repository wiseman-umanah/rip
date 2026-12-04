import type { GraveDetails } from "../../shared/grave";
import type { Quest } from "./repos";

const TEST_COMMANDS: Record<string, string> = {
  JavaScript: "npm test",
  TypeScript: "npm test",
  Python: "pytest",
  Go: "go test ./...",
  Rust: "cargo test",
};
const GENERIC_COMMAND = "make test";

const MANIFESTS = ["package.json", "requirements.txt", "pyproject.toml", "go.mod", "Cargo.toml"];

export function testCommandFor(language: string): string {
  return Object.hasOwn(TEST_COMMANDS, language) ? TEST_COMMANDS[language] : GENERIC_COMMAND;
}

/** The tree's nodes with the full path of each (depth-1 nodes are named relative to their folder). */
function withFullPaths(tree: GraveDetails["tree"]) {
  let dir = "";
  return tree.map((node) => {
    if (node.depth === 0) dir = node.kind === "dir" ? node.path : "";
    return { node, full: node.depth === 0 ? node.path : `${dir}${node.path}` };
  });
}

/** Everything the grave panel derives from the details response. */
export function deriveGrave(d: GraveDetails) {
  const nodes = withFullPaths(d.tree);
  const inTree = (full: string) => nodes.some((n) => n.full === full);
  const fixable = nodes.filter((n) => n.node.needsFix);
  const workflow = fixable.find((n) => n.node.depth === 1);
  const manifestFix = fixable.find((n) => n.node.depth === 0);
  const manifest = manifestFix?.full ?? MANIFESTS.find((m) => nodes.some((n) => n.node.depth === 0 && n.node.kind === "file" && n.full === m));
  // Never name a file that isn't in the tree: README.md only when it's there, else the root.
  const readme = inTree("README.md") ? "README.md" : null;
  const fallback = manifest ?? readme ?? "./";

  const command = testCommandFor(d.language);
  const ci = d.signalsSummary.ciState;
  const stale = d.signalsSummary.unansweredCount;

  const buildFile = workflow?.full ?? fallback;
  const todoFile = fixable[0]?.full ?? fallback;
  const depFile = manifestFix?.full ?? fallback;
  const staleFile = readme ?? fallback;
  const base = (f: string) => (f === "./" ? null : (f.split("/").filter(Boolean).pop() ?? null));
  const todoName = base(todoFile);

  const quests: Quest[] = [
    {
      title: ci === "passing" ? "Tighten the CI workflow" : "Fix the failing build",
      file: buildFile,
      command,
      xp: 24,
    },
    { title: todoName ? `Resolve the TODO in ${todoName}` : "Resolve a TODO", file: todoFile, command, xp: 24 },
    { title: "Replace an outdated dependency", file: depFile, command, xp: 24 },
    {
      title: stale > 0 ? `Close ${stale} stale issue${stale === 1 ? "" : "s"}` : "Triage the stale issues",
      file: staleFile,
      command,
      xp: 24,
    },
  ];

  const files = d.tree.filter((n) => n.kind === "file").length;
  const needFixing = d.tree.filter((n) => n.needsFix).length;
  return { repo: `${d.owner}/${d.name}`, branch: `resurrect/${d.name}`, tree: d.tree, files, needFixing, quests, command };
}
