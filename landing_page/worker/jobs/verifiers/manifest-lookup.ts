import {
  type Dependency,
  parsePackageJson,
  parsePyprojectDependencies,
  parseRequirementsTxt,
  pypiKey,
} from "../manifest-parser";

// A manifest read for verification must never lose a package to the scanner's 25-entry cap,
// or a package past the cap would look removed and pass.
const NO_CAP = Number.MAX_SAFE_INTEGER;

/** The entry for `pkg` in the manifest text, or null when it is not declared. */
export function findDeclared(
  manifestText: string,
  file: string,
  ecosystem: "npm" | "pypi",
  pkg: string,
): Dependency | null {
  const parse =
    ecosystem === "npm"
      ? parsePackageJson
      : file.toLowerCase().endsWith("pyproject.toml")
        ? parsePyprojectDependencies
        : parseRequirementsTxt;
  const same = (name: string) => (ecosystem === "npm" ? name === pkg : pypiKey(name) === pypiKey(pkg));
  return parse(manifestText, NO_CAP).find((dep) => same(dep.name)) ?? null;
}
