// "Fixes #7", "closes #7" and a bare "#7" all mention issue 7, so one pattern covers every keyword form.
// An optional "owner/name" in front decides which repository the number belongs to.
const REFERENCE = /(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#(\d{1,15})(?!\d)/g;

/** Issue numbers that `text` refers to in `repoFullName` ("owner/name"). Other repositories are ignored. */
export function referencedIssues(text: string, repoFullName: string): Set<number> {
  const found = new Set<number>();
  try {
    const own = repoFullName.toLowerCase();
    for (const match of text.matchAll(REFERENCE)) {
      const repo = match[1];
      if (repo !== undefined && repo.toLowerCase() !== own) continue;
      const number = Number(match[2]);
      if (number > 0) found.add(number);
    }
  } catch {
    // Unreadable text refers to nothing.
  }
  return found;
}
