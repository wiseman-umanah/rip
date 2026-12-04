import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type CheckRunInput, type CommitStatusInput, verifyCiGreen } from "./ci-green";

const BRANCH = "resurrect/widget";
const run = (name: string, conclusion: string | null): CheckRunInput => ({ name, conclusion });
const verify = (checkRuns: CheckRunInput[], statuses: CommitStatusInput[] = [], upstreamFailingChecks: string[] = []) =>
  verifyCiGreen({ branch: BRANCH, checkRuns, statuses, upstreamFailingChecks });

const OK = ["success", "neutral", "skipped"];
const BAD = ["failure", "timed_out", "cancelled", "startup_failure", "action_required"];

describe("verifyCiGreen", () => {
  // Feature: 03-quests, Property 3: Verifiers are pure, deterministic classifiers over their inputs
  it("fails on any failure, else pends on any unfinished entry, else fails when empty, else passes", () => {
    const runs = fc.array(
      fc.record({ name: fc.constantFrom("a", "b", "c"), conclusion: fc.constantFrom(...OK, ...BAD, null) }),
      { maxLength: 6 },
    );
    const statuses = fc.array(fc.record({ context: fc.constantFrom("s1", "s2"), state: fc.constantFrom("success", "failure", "error", "pending") }), { maxLength: 4 });
    fc.assert(
      fc.property(runs, statuses, (checkRuns, commitStatuses) => {
        const v = verify(checkRuns, commitStatuses);
        const failed = checkRuns.some((r) => r.conclusion && BAD.includes(r.conclusion)) || commitStatuses.some((s) => s.state === "failure" || s.state === "error");
        const pending = checkRuns.some((r) => r.conclusion === null) || commitStatuses.some((s) => s.state === "pending");
        const empty = checkRuns.length + commitStatuses.length === 0;
        expect(v.outcome).toBe(failed || empty ? "failed" : pending ? "pending" : "passed");
        expect(verify(checkRuns, commitStatuses)).toEqual(v);
        for (const line of v.lines) expect(line.length).toBeLessThanOrEqual(200);
      }),
      { numRuns: 200 },
    );
  });

  it("uses the house lines", () => {
    expect(verify([run("ci", "success")]).lines).toEqual(["check runs green on resurrect/widget"]);
    expect(verify([run("ci", "failure"), run("lint", "timed_out")], [{ context: "x", state: "error" }]).lines).toEqual(["3 checks failing on resurrect/widget"]);
    expect(verify([]).lines).toEqual(["no checks ran on resurrect/widget"]);
    expect(verify([run("ci", null)])).toMatchObject({ outcome: "pending" });
    expect(verify([run("ci", "stale")]).outcome).toBe("pending");
  });

  // R1: the quest's stored failing names decide, so replacing CI cannot pass it.
  it("R1: a renamed or removed failing check does not verify", () => {
    expect(verify([run("new-ci", "success")], [], ["build"]).outcome).toBe("failed");
    expect(verify([], [{ context: "other", state: "success" }], ["build"]).outcome).toBe("failed");
  });

  it("R1: the same names going green verifies, with other checks allowed", () => {
    expect(verify([run("build", "success"), run("extra", "success")], [], ["build"]).outcome).toBe("passed");
    expect(verify([], [{ context: "ci/legacy", state: "success" }], ["ci/legacy"]).outcome).toBe("passed");
    expect(verify([run("build", "success"), run("extra", "failure")], [], ["build"]).outcome).toBe("failed");
  });

  it("R1: with no upstream CI at all, any new passing check verifies", () => {
    expect(verify([run("brand-new", "success")], [], []).outcome).toBe("passed");
  });
});
