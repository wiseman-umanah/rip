import { eventLine } from "../../lib/event-text";
import type { Verdict } from "./verdict";

export type CheckRunInput = { name: string; status?: string | null; conclusion: string | null };
export type CommitStatusInput = { context: string; state: string };

const SUCCEEDED = new Set(["success", "neutral", "skipped"]);
const FAILED = new Set(["failure", "timed_out", "cancelled", "startup_failure", "action_required"]);

type Entry = { name: string; result: "succeeded" | "failed" | "pending" };

function classifyRun(run: CheckRunInput): Entry["result"] {
  if (run.conclusion !== null) {
    if (SUCCEEDED.has(run.conclusion)) return "succeeded";
    // "stale" and anything GitHub adds later are not a pass, and not proof of a failure either.
    return FAILED.has(run.conclusion) ? "failed" : "pending";
  }
  return "pending";
}

function classifyStatus(state: string): Entry["result"] {
  if (state === "success") return "succeeded";
  if (state === "failure" || state === "error") return "failed";
  return "pending";
}

/**
 * Pure verdict on the branch head's check runs and commit statuses (R9).
 * `upstreamFailingChecks` carries the quest's stored names (R1): when the upstream had failing checks,
 * those same names must now have run and succeeded, so swapping the CI for a different one cannot pass.
 * With none stored (the upstream had no CI), any green check counts.
 */
export function verifyCiGreen(input: {
  branch: string;
  checkRuns: CheckRunInput[];
  statuses: CommitStatusInput[];
  upstreamFailingChecks: string[];
}): Verdict {
  const entries: Entry[] = [
    ...input.checkRuns.map((run) => ({ name: run.name, result: classifyRun(run) })),
    ...input.statuses.map((status) => ({ name: status.context, result: classifyStatus(status.state) })),
  ];
  if (entries.length === 0) {
    return { outcome: "failed", lines: [eventLine("no checks ran on {branch}", { branch: input.branch })] };
  }
  const failing = entries.filter((e) => e.result === "failed").length;
  if (failing > 0) {
    return { outcome: "failed", lines: [eventLine("{count} checks failing on {branch}", { count: failing, branch: input.branch })] };
  }
  if (entries.some((e) => e.result === "pending")) {
    return { outcome: "pending", lines: [eventLine("checks still running on {branch}", { branch: input.branch })] };
  }
  const present = new Set(entries.map((e) => e.name));
  const missing = input.upstreamFailingChecks.filter((name) => !present.has(name));
  if (missing.length > 0) {
    return {
      outcome: "failed",
      lines: [
        eventLine("check {name} has not run on {branch}", { name: missing[0], branch: input.branch }),
      ],
    };
  }
  return { outcome: "passed", lines: [eventLine("check runs green on {branch}", { branch: input.branch })] };
}
