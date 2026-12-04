import type { GraveDetails } from "../../shared/grave";
import { testCommandFor } from "../../shared/test-command";

export { testCommandFor };

/**
 * The repository facts the grave panel shows next to the tree. Quests (titles, files, commands, XP)
 * come from the server now (`GET /api/graves/:id/quests`), never from here.
 */
export function deriveGrave(d: GraveDetails) {
  const files = d.tree.filter((n) => n.kind === "file").length;
  const needFixing = d.tree.filter((n) => n.needsFix).length;
  return { repo: `${d.owner}/${d.name}`, branch: `resurrect/${d.name}`, tree: d.tree, files, needFixing };
}
