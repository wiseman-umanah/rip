import type { QuestParams } from "../../shared/quests";

/** The one table of quest wording and file paths, read by the generator and by the quests route. */
export function questText(params: QuestParams, manifestPath: string | null): { title: string; summary: string; file: string | null } {
  switch (params.type) {
    case "ci_green":
      return {
        title: "Fix the failing build",
        summary: "Get the check runs on your resurrect branch passing.",
        file: ".github/workflows",
      };
    case "dependency_bump":
      if (params.allowRemoval) {
        return {
          title: `Replace ${params.package}`,
          summary: `${params.package} is deprecated. Remove it or swap it for a replacement.`,
          file: manifestPath,
        };
      }
      return {
        title: `Bump ${params.package} to ${params.targetVersion ?? "the latest version"}`,
        summary: `${params.package} is behind. Update it to ${params.targetVersion ?? "the latest version"} or later.`,
        file: manifestPath,
      };
    case "vulnerability_fix":
      return {
        title: `Patch ${params.package} (${params.advisoryId})`,
        summary: `${params.package} at ${params.declaredVersion} has a known advisory. Upgrade past it.`,
        file: manifestPath,
      };
    case "issue_triage":
      return {
        title: "Answer the stale issues",
        summary: `Reference ${params.issueNumbers.map((n) => `#${n}`).join(", ")} in your commits or pull request.`,
        file: null,
      };
  }
}

/** Stays the same when a quest is regenerated: the type plus the package, advisory or issue numbers. */
export function questIdentity(params: QuestParams): string {
  switch (params.type) {
    case "ci_green":
      return "ci_green";
    case "dependency_bump":
      return `dependency_bump:${params.package}`;
    case "vulnerability_fix":
      return `vulnerability_fix:${params.package}:${params.advisoryId}`;
    case "issue_triage":
      return `issue_triage:${[...params.issueNumbers].sort((a, b) => a - b).join(",")}`;
  }
}
