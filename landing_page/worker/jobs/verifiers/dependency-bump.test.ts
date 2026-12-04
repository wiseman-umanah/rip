import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { lowestAdmittedVersion, satisfiesAtLeast } from "../manifest-parser";
import { verifyDependencyBump } from "./dependency-bump";

const pkgJson = (deps: Record<string, string>) => JSON.stringify({ dependencies: deps });
const base = { file: "package.json", ecosystem: "npm" as const, package: "lodash", allowRemoval: false };

const ver = fc.tuple(fc.nat({ max: 30 }), fc.nat({ max: 30 }), fc.nat({ max: 30 })).map((t) => t.join("."));

describe("verifyDependencyBump", () => {
  // Feature: 03-quests, Property 4: Dependency-bump verdict matches the lowest-admitted-version comparison
  it("passes exactly when the lowest admitted version reaches the target", () => {
    fc.assert(
      fc.property(ver, ver, fc.constantFrom("", "^", "~", ">="), (declared, target, op) => {
        const v = verifyDependencyBump({ ...base, manifestText: pkgJson({ lodash: `${op}${declared}` }), targetVersion: target });
        expect(v.outcome).toBe(satisfiesAtLeast(lowestAdmittedVersion(`${op}${declared}`, "npm") ?? "0", target) ? "passed" : "failed");
      }),
      { numRuns: 200 },
    );
  });

  // Feature: 03-quests, Property 5: Raising a manifest's declared lower bound never turns a passed dependency-bump verdict into failed
  it("never flips passed to failed when the declared version rises", () => {
    fc.assert(
      fc.property(ver, ver, ver, (declared, target, higher) => {
        const before = verifyDependencyBump({ ...base, manifestText: pkgJson({ lodash: `^${declared}` }), targetVersion: target });
        const raised = satisfiesAtLeast(higher, declared) ? higher : declared;
        const after = verifyDependencyBump({ ...base, manifestText: pkgJson({ lodash: `^${raised}` }), targetVersion: target });
        if (before.outcome === "passed") expect(after.outcome).toBe("passed");
      }),
      { numRuns: 200 },
    );
  });

  it("fails with the still-declared version", () => {
    const v = verifyDependencyBump({ ...base, manifestText: pkgJson({ lodash: "3.10.1" }), targetVersion: "4.17.21" });
    expect(v).toEqual({ outcome: "failed", lines: ["package.json still pins lodash 3.10.1"] });
  });

  it("fails on no lower bound, a missing file and a missing declaration", () => {
    expect(verifyDependencyBump({ ...base, manifestText: pkgJson({ lodash: "*" }), targetVersion: "4.0.0" }).outcome).toBe("failed");
    expect(verifyDependencyBump({ ...base, manifestText: null, targetVersion: "4.0.0" }).lines).toEqual(["package.json is missing on the branch"]);
    expect(verifyDependencyBump({ ...base, manifestText: pkgJson({ other: "1.0.0" }), targetVersion: "4.0.0" }).lines[0]).toContain("must declare lodash 4.0.0");
  });

  it("passes a deprecated-package removal and still reads a package past the scanner's 25 entry cap", () => {
    expect(verifyDependencyBump({ ...base, manifestText: pkgJson({ other: "1.0.0" }), targetVersion: null, allowRemoval: true }).outcome).toBe("passed");
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`a${String(i).padStart(2, "0")}`, "1.0.0"]));
    const text = pkgJson({ ...many, lodash: "3.0.0" });
    expect(verifyDependencyBump({ ...base, manifestText: text, targetVersion: "4.0.0", allowRemoval: true }).outcome).toBe("failed");
  });

  it("reads PyPI requirements and pyproject files", () => {
    const py = { ecosystem: "pypi" as const, package: "Django", allowRemoval: false, targetVersion: "4.2" };
    expect(verifyDependencyBump({ ...py, file: "requirements.txt", manifestText: "django>=4.2.1\n" }).outcome).toBe("passed");
    expect(verifyDependencyBump({ ...py, file: "requirements.txt", manifestText: "Django==3.2\n" }).outcome).toBe("failed");
    expect(verifyDependencyBump({ ...py, file: "pyproject.toml", manifestText: '[project]\ndependencies = ["django>=4.2"]\n' }).outcome).toBe("passed");
  });
});
