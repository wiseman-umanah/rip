import { describe, expect, it } from "vitest";
import { verifyIssueTriage } from "./issue-triage";

const upstream = { owner: "octo", name: "widget" };

describe("verifyIssueTriage", () => {
  it("passes when every issue is referenced only in the pull request body", () => {
    const v = verifyIssueTriage({ issueNumbers: [3, 5], prBody: "Fixes #3 and closes #5", commitMessages: ["tidy"], upstream });
    expect(v.outcome).toBe("passed");
  });

  it("passes when references are spread over commits and the body", () => {
    expect(verifyIssueTriage({ issueNumbers: [3, 5], prBody: "closes #3", commitMessages: ["octo/widget#5"], upstream }).outcome).toBe("passed");
  });

  it("fails and lists what is unreferenced, ignoring other repositories and longer numbers", () => {
    const v = verifyIssueTriage({ issueNumbers: [3, 5, 7], prBody: "other/repo#5 and #77", commitMessages: ["fixes #3"], upstream });
    expect(v).toEqual({ outcome: "failed", lines: ["not referenced yet: #5, #7"] });
  });

  it("fails with no pull request and no commits", () => {
    expect(verifyIssueTriage({ issueNumbers: [1], prBody: null, commitMessages: [], upstream }).outcome).toBe("failed");
  });
});
