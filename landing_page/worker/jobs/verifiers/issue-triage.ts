import { eventLine } from "../../lib/event-text";
import { referencedIssues } from "./reference-parser";
import type { Verdict } from "./verdict";

/** Pure verdict on the pull request body and the branch's commit messages (R12). */
export function verifyIssueTriage(input: {
  issueNumbers: number[];
  prBody: string | null;
  commitMessages: string[];
  upstream: { owner: string; name: string };
}): Verdict {
  const repo = `${input.upstream.owner}/${input.upstream.name}`;
  const referenced = new Set<number>();
  for (const text of [input.prBody ?? "", ...input.commitMessages]) {
    for (const n of referencedIssues(text, repo)) referenced.add(n);
  }
  const missing = input.issueNumbers.filter((n) => !referenced.has(n));
  if (missing.length === 0) {
    return { outcome: "passed", lines: [eventLine("every stale issue is referenced ({list})", { list: input.issueNumbers.map((n) => `#${n}`).join(", ") })] };
  }
  return {
    outcome: "failed",
    lines: [eventLine("not referenced yet: {list}", { list: missing.map((n) => `#${n}`).join(", ") })],
  };
}
