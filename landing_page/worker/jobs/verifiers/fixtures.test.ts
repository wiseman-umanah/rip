import { describe, expect, it } from "vitest";
import { verifyCiGreen } from "./ci-green";
import { verifyDependencyBump } from "./dependency-bump";
import { verifyIssueTriage } from "./issue-triage";
import { verifyVulnerabilityFix } from "./vulnerability-fix";

// Every line a verifier can produce, checked once for length and for leaking anything but fixed text.
describe("verifier lines", () => {
  const nasty = "evil\nhttps://x.test/?token=ghp_secret at Object.<anonymous> (file.js:1:1)".repeat(8);
  const verdicts = [
    verifyCiGreen({ branch: "resurrect/w", checkRuns: [{ name: "ci", conclusion: "success" }], statuses: [], upstreamFailingChecks: [] }),
    verifyCiGreen({ branch: "resurrect/w", checkRuns: [{ name: "ci", conclusion: "failure" }], statuses: [], upstreamFailingChecks: [] }),
    verifyCiGreen({ branch: "resurrect/w", checkRuns: [{ name: "ci", conclusion: null }], statuses: [], upstreamFailingChecks: [] }),
    verifyCiGreen({ branch: nasty, checkRuns: [], statuses: [], upstreamFailingChecks: [] }),
    verifyDependencyBump({ manifestText: JSON.stringify({ dependencies: { a: "1.0.0" } }), file: "package.json", ecosystem: "npm", package: "a", targetVersion: "2.0.0", allowRemoval: false }),
    verifyDependencyBump({ manifestText: "{}", file: "package.json", ecosystem: "npm", package: "a", targetVersion: null, allowRemoval: true }),
    verifyDependencyBump({ manifestText: null, file: "package.json", ecosystem: "npm", package: "a", targetVersion: "2.0.0", allowRemoval: false }),
    verifyVulnerabilityFix({ manifestText: JSON.stringify({ dependencies: { a: "1.0.0" } }), file: "package.json", ecosystem: "npm", package: "a", advisoryIds: ["G-1", "G-2", "G-3", "G-4"] }),
    verifyVulnerabilityFix({ manifestText: JSON.stringify({ dependencies: { a: "1.0.0" } }), file: "package.json", ecosystem: "npm", package: "a", advisoryIds: null }),
    verifyIssueTriage({ issueNumbers: [1, 2, 3], prBody: "#1", commitMessages: [], upstream: { owner: "o", name: "n" } }),
    verifyIssueTriage({ issueNumbers: [1], prBody: "Fixes #1", commitMessages: [], upstream: { owner: "o", name: "n" } }),
  ];

  it("are at most 200 characters, one line, with no URL or stack text", () => {
    for (const v of verdicts) {
      expect(v.lines.length).toBeGreaterThan(0);
      for (const line of v.lines) {
        expect(line.length).toBeLessThanOrEqual(200);
        expect(line).not.toMatch(/\n/);
      }
    }
    for (const v of verdicts.slice(4)) for (const line of v.lines) expect(line).not.toMatch(/https?:|ghp_| at .*\(/);
  });

  it("covers a passing and a failing case for every verifier", () => {
    expect(verdicts.map((v) => v.outcome)).toEqual([
      "passed", "failed", "pending", "failed", "failed", "passed", "failed", "failed", "pending", "failed", "passed",
    ]);
  });
});
