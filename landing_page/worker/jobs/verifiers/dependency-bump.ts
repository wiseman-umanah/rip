import { eventLine } from "../../lib/event-text";
import { lowestAdmittedVersion, satisfiesAtLeast } from "../manifest-parser";
import { findDeclared } from "./manifest-lookup";
import type { Verdict } from "./verdict";

/** Pure verdict on the manifest text read from the branch head (R10). No registry request: the target is stored. */
export function verifyDependencyBump(input: {
  manifestText: string | null;
  file: string;
  ecosystem: "npm" | "pypi";
  package: string;
  targetVersion: string | null;
  allowRemoval: boolean;
}): Verdict {
  const fail = (template: string, values: Record<string, string | number>): Verdict => ({
    outcome: "failed",
    lines: [eventLine(template, values)],
  });
  if (input.manifestText === null) return fail("{file} is missing on the branch", { file: input.file });

  const declared = findDeclared(input.manifestText, input.file, input.ecosystem, input.package);
  if (!declared) {
    if (input.allowRemoval || input.targetVersion === null) {
      return { outcome: "passed", lines: [eventLine("{package} is gone from {file}", { package: input.package, file: input.file })] };
    }
    return fail("{file} must declare {package} {version} or newer", {
      file: input.file,
      package: input.package,
      version: input.targetVersion,
    });
  }
  // Removal-only quest: still declared means not done.
  const target = input.targetVersion;
  const lowest = lowestAdmittedVersion(declared.versionSpec, input.ecosystem);
  if (target !== null && lowest !== null && satisfiesAtLeast(lowest, target)) {
    return { outcome: "passed", lines: [eventLine("{file} now declares {package} {version}", { file: input.file, package: input.package, version: declared.versionSpec })] };
  }
  if (lowest === null) {
    return fail("{file} declares {package} with no lower bound ({version})", {
      file: input.file,
      package: input.package,
      version: declared.versionSpec || "any",
    });
  }
  return fail("{file} still pins {package} {version}", { file: input.file, package: input.package, version: declared.versionSpec });
}
