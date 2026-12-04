import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  NPM_NAME,
  NPM_VERSION_SPEC,
  PYPI_NAME,
  PYPI_VERSION_SPEC,
  lowestAdmittedVersion,
  parsePackageJson,
  parsePyprojectDependencies,
  parseRequirementsTxt,
  pickExactVersion,
  satisfiesAtLeast,
} from "./manifest-parser";

describe("manifest parsers", () => {
  // Feature: 02-graveyard, Property 8: Manifest parsers never throw and only return well-formed entries
  it("never throw and return only well-formed entries for arbitrary text", () => {
    const text = fc.oneof(
      fc.string({ maxLength: 400 }),
      fc.string({ unit: "binary", maxLength: 200 }),
      fc.json().map((j) => j),
      fc.record({ dependencies: fc.dictionary(fc.string(), fc.string()) }).map((o) => JSON.stringify(o)),
      fc.array(fc.string(), { maxLength: 8 }).map((lines) => `[project]\ndependencies = [${lines.map((l) => JSON.stringify(l)).join(",")}]`),
      fc.array(fc.string(), { maxLength: 8 }).map((lines) => lines.join("\n")),
    );
    fc.assert(
      fc.property(text, (input) => {
        for (const dep of parsePackageJson(input)) {
          expect(dep.name).toMatch(NPM_NAME);
          expect(dep.versionSpec).toMatch(NPM_VERSION_SPEC);
        }
        for (const dep of [...parseRequirementsTxt(input), ...parsePyprojectDependencies(input)]) {
          expect(dep.name).toMatch(PYPI_NAME);
          expect(dep.versionSpec).toMatch(PYPI_VERSION_SPEC);
        }
      }),
      { numRuns: 300 },
    );
  });
});

describe("parsePackageJson", () => {
  it("reads dependencies then devDependencies, keeping declaration order", () => {
    const text = JSON.stringify({
      dependencies: { react: "^18.2.0", "@scope/pkg": "~1.2" },
      devDependencies: { vitest: ">=1.0.0 <2" },
    });
    expect(parsePackageJson(text)).toEqual([
      { name: "react", versionSpec: "^18.2.0" },
      { name: "@scope/pkg", versionSpec: "~1.2" },
      { name: "vitest", versionSpec: ">=1.0.0 <2" },
    ]);
  });

  it("skips URLs, local paths, git specs and invalid names", () => {
    const text = JSON.stringify({
      dependencies: {
        a: "file:../a",
        b: "git+https://github.com/x/b.git",
        c: "user/repo",
        d: "https://example.com/d.tgz",
        "Bad Name": "1.0.0",
        e: 5,
        ok: "1.0.0",
      },
    });
    expect(parsePackageJson(text)).toEqual([{ name: "ok", versionSpec: "1.0.0" }]);
  });

  it("returns [] for malformed or non-object JSON", () => {
    expect(parsePackageJson("{not json")).toEqual([]);
    expect(parsePackageJson("[]")).toEqual([]);
    expect(parsePackageJson("null")).toEqual([]);
    expect(parsePackageJson("")).toEqual([]);
  });

  it("de-duplicates by name and caps at 25", () => {
    const deps = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`pkg-${i}`, "1.0.0"]));
    const result = parsePackageJson(JSON.stringify({ dependencies: deps, devDependencies: { "pkg-0": "2.0.0" } }));
    expect(result).toHaveLength(25);
    expect(result[0]).toEqual({ name: "pkg-0", versionSpec: "1.0.0" });
    expect(result[24].name).toBe("pkg-24");
  });
});

describe("parseRequirementsTxt", () => {
  it("reads pins, ranges, extras, markers and bare names", () => {
    const text = [
      "# a comment",
      "",
      "requests==2.31.0  # inline",
      "Django[argon2]>=3.2,<4",
      "numpy ; python_version >= '3.9'",
      "Flask_Login~=0.6",
    ].join("\n");
    expect(parseRequirementsTxt(text)).toEqual([
      { name: "requests", versionSpec: "==2.31.0" },
      { name: "Django", versionSpec: ">=3.2,<4" },
      { name: "numpy", versionSpec: "" },
      { name: "Flask_Login", versionSpec: "~=0.6" },
    ]);
  });

  it("ignores options, URLs, local paths, editable installs and junk", () => {
    const text = ["-r other.txt", "--index-url https://x", "-e .", "./local", "/abs/path", "git+https://x/y.git", "pkg @ https://x/p.whl", "???", "ok==1"].join("\n");
    expect(parseRequirementsTxt(text)).toEqual([{ name: "ok", versionSpec: "==1" }]);
  });

  it("de-duplicates names that differ only by case or separators", () => {
    expect(parseRequirementsTxt("Foo_Bar==1\nfoo-bar==2")).toEqual([{ name: "Foo_Bar", versionSpec: "==1" }]);
  });

  it("returns [] for binary-looking text", () => {
    expect(parseRequirementsTxt("\u0000\u0001\u0002")).toEqual([]);
  });
});

describe("parsePyprojectDependencies", () => {
  it("reads project.dependencies across lines with comments", () => {
    const text = [
      "[build-system]",
      'requires = ["setuptools"]',
      "",
      "[project]",
      'name = "demo"',
      "dependencies = [",
      '  "requests>=2.0",  # http',
      "  'click==8.1.7',",
      '  "uvicorn[standard]>=0.20",',
      "]",
      "",
      "[project.optional-dependencies]",
      'dev = ["pytest"]',
    ].join("\n");
    expect(parsePyprojectDependencies(text)).toEqual([
      { name: "requests", versionSpec: ">=2.0" },
      { name: "click", versionSpec: "==8.1.7" },
      { name: "uvicorn", versionSpec: ">=0.20" },
    ]);
  });

  it("reads a one-line array and ignores dependencies outside [project]", () => {
    expect(parsePyprojectDependencies('[project]\ndependencies = ["a==1"]')).toEqual([{ name: "a", versionSpec: "==1" }]);
    expect(parsePyprojectDependencies('[tool.x]\ndependencies = ["a==1"]')).toEqual([]);
  });

  it("returns [] for malformed TOML", () => {
    expect(parsePyprojectDependencies("[project\ndependencies = [")).toEqual([]);
    expect(parsePyprojectDependencies('[project]\ndependencies = ["unterminated')).toEqual([]);
    expect(parsePyprojectDependencies("")).toEqual([]);
  });
});

describe("pickExactVersion", () => {
  const npm = (versionSpec: string) => pickExactVersion({ name: "x", versionSpec }, "npm");
  const pypi = (versionSpec: string) => pickExactVersion({ name: "x", versionSpec }, "PyPI");

  it("npm: an exact version is used as is", () => {
    expect(npm("1.2.3")).toBe("1.2.3");
    expect(npm("v1.2.3")).toBe("1.2.3");
    expect(npm("=1.2.3")).toBe("1.2.3");
    expect(npm("1.2.3-beta.1")).toBe("1.2.3-beta.1");
  });

  it("npm: a range yields its lowest version", () => {
    expect(npm("^1.2.3")).toBe("1.2.3");
    expect(npm("~1.2")).toBe("1.2.0");
    expect(npm(">=1.0.0 <2")).toBe("1.0.0");
    expect(npm("1.x")).toBe("1.0.0");
    expect(npm("2.0.0 || 1.5.0")).toBe("1.5.0");
    expect(npm("1.2.3 - 2.0.0")).toBe("1.2.3");
  });

  it("npm: no lower bound gives null", () => {
    expect(npm("*")).toBeNull();
    expect(npm("latest")).toBeNull();
    expect(npm("<2.0.0")).toBeNull();
  });

  it("PyPI: only an == pin yields a version", () => {
    expect(pypi("==2.31.0")).toBe("2.31.0");
    expect(pypi(">=2.0")).toBeNull();
    expect(pypi("~=2.0")).toBeNull();
    expect(pypi("==2.*")).toBeNull();
    expect(pypi("==1.0,<2")).toBeNull();
    expect(pypi("")).toBeNull();
  });
});

describe("manifest extension for quests", () => {
  // Feature: 03-quests, Property 6: Manifest parsers never throw and only return well-formed dependency entries
  it("never throw with or without a cap and return named entries", () => {
    const text = fc.oneof(
      fc.string({ maxLength: 400 }),
      fc.json(),
      fc.array(fc.string(), { maxLength: 8 }).map((lines) => `[project]\ndependencies = [${lines.map((l) => JSON.stringify(l)).join(",")}]`),
      fc.array(fc.string(), { maxLength: 8 }).map((lines) => lines.join("\n")),
    );
    fc.assert(
      fc.property(text, fc.integer({ min: 1, max: 100 }), (input, cap) => {
        for (const parse of [parsePackageJson, parseRequirementsTxt, parsePyprojectDependencies]) {
          const deps = parse(input, cap);
          expect(deps.length).toBeLessThanOrEqual(cap);
          for (const dep of deps) expect(dep.name.length).toBeGreaterThan(0);
        }
      }),
      { numRuns: 200 },
    );
  });

  it("keeps the scanner's 25 entry cap by default and lifts it on request", () => {
    const deps = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`pkg${i}`, "^1.0.0"]));
    const text = JSON.stringify({ dependencies: deps });
    expect(parsePackageJson(text)).toHaveLength(25);
    expect(parsePackageJson(text, 1000)).toHaveLength(40);
  });

  it("finds the lowest admitted npm version", () => {
    const low = (s: string) => lowestAdmittedVersion(s, "npm");
    expect(low("1.2.3")).toBe("1.2.3");
    expect(low("^1.2.3")).toBe("1.2.3");
    expect(low("~2.0.0")).toBe("2.0.0");
    expect(low(">=3.1")).toBe("3.1.0");
    expect(low("=4.0.0")).toBe("4.0.0");
    expect(low("1.x")).toBe("1.0.0");
    for (const none of ["*", "latest", "", "<2", "<=1.5.0", "<2 || >=3"]) expect(low(none)).toBeNull();
  });

  it("finds the lowest admitted PyPI version", () => {
    const low = (s: string) => lowestAdmittedVersion(s, "pypi");
    expect(low("==1.2.3")).toBe("1.2.3");
    expect(low("~=2.1")).toBe("2.1");
    expect(low(">=1.0,<2")).toBe("1.0");
    expect(low("<2,>=1.5")).toBe("1.5");
    expect(low("==1.2.*")).toBe("1.2");
    expect(lowestAdmittedVersion(">=1.0", "PyPI")).toBe("1.0");
    for (const none of ["", "<2", "!=1.0", "<=3,!=2"]) expect(low(none)).toBeNull();
  });

  it("orders versions by numeric segment", () => {
    expect(satisfiesAtLeast("1.10.0", "1.9.0")).toBe(true);
    expect(satisfiesAtLeast("1.9.0", "1.10.0")).toBe(false);
    expect(satisfiesAtLeast("2", "2.0.0")).toBe(true);
    expect(satisfiesAtLeast("2.0.0-beta.1", "2.0.0")).toBe(true);
    expect(satisfiesAtLeast("1.2.3", "1.2.4")).toBe(false);
    expect(satisfiesAtLeast("v3.0.0", "2.9.9")).toBe(true);
  });
});
