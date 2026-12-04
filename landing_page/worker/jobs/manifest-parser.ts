import { WEIGHTS } from "./weights";

export type Dependency = { name: string; versionSpec: string };

// Registry name syntax. Anything else is skipped, never repaired.
export const NPM_NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/;
export const PYPI_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;
// npm ranges: operators, digits, x-ranges, prerelease tags, "||" and hyphen ranges. Needs a digit unless it is * / x / latest.
const NPM_SPEC_CHARS = /^[\^~<>=v\d\s.xX*|+\-,a-zA-Z]+$/;
export const NPM_VERSION_SPEC = /^(?:\*|x|X|latest|(?=.*\d)[\^~<>=v\d\s.xX*|+\-,a-zA-Z]+)$/;
// PEP 440 specifier list such as ">=1.0,<2" or "==1.2.3". Empty means unpinned.
const PYPI_CLAUSE = "(?:===|==|~=|!=|<=|>=|<|>)\\s*[A-Za-z0-9][A-Za-z0-9.*+!_-]*";
export const PYPI_VERSION_SPEC = new RegExp(`^(?:|${PYPI_CLAUSE}(?:\\s*,\\s*${PYPI_CLAUSE})*)$`);

const MAX_NAME_LENGTH = 214;
const MAX_SPEC_LENGTH = 200;

export function pypiKey(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, "-");
}

/** Removes repeats of the same package (first wins) and keeps the first `cap` (25 for the scanner) in declaration order. */
function finish(entries: Dependency[], key: (name: string) => string, cap: number): Dependency[] {
  const seen = new Set<string>();
  const out: Dependency[] = [];
  for (const entry of entries) {
    const k = key(entry.name);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(entry);
    if (out.length >= cap) break;
  }
  return out;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parsePackageJson(text: string, cap: number = WEIGHTS.dependencyCap): Dependency[] {
  try {
    const json: unknown = JSON.parse(text);
    if (!isPlainObject(json)) return [];
    const entries: Dependency[] = [];
    for (const section of ["dependencies", "devDependencies"]) {
      const block = json[section];
      if (!isPlainObject(block)) continue;
      for (const [name, spec] of Object.entries(block)) {
        if (typeof spec !== "string") continue;
        const versionSpec = spec.trim();
        if (name.length > MAX_NAME_LENGTH || !NPM_NAME.test(name)) continue;
        if (versionSpec.length > MAX_SPEC_LENGTH || !NPM_VERSION_SPEC.test(versionSpec)) continue;
        entries.push({ name, versionSpec });
      }
    }
    return finish(entries, (name) => name, cap);
  } catch {
    return [];
  }
}

/** One requirement such as `Django[extra]>=3.2,<4 ; python_version > "3"`; null when it is not a plain registry package. */
function parseRequirement(raw: string): Dependency | null {
  const line = raw.replace(/(^|\s)#.*$/, "").trim();
  if (line === "" || line.startsWith("-") || line.startsWith(".") || line.startsWith("/") || line.startsWith("~")) return null;
  if (line.includes("://") || line.includes("@") || line.includes("\\")) return null;
  const match = /^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*([^;]*?)\s*(?:;.*)?$/.exec(line);
  if (!match) return null;
  const [, name, versionSpec] = match;
  if (name.length > MAX_NAME_LENGTH || !PYPI_NAME.test(name)) return null;
  if (versionSpec.length > MAX_SPEC_LENGTH || !PYPI_VERSION_SPEC.test(versionSpec)) return null;
  return { name, versionSpec };
}

export function parseRequirementsTxt(text: string, cap: number = WEIGHTS.dependencyCap): Dependency[] {
  try {
    const entries: Dependency[] = [];
    for (const line of text.split(/\r?\n/)) {
      const entry = parseRequirement(line);
      if (entry) entries.push(entry);
    }
    return finish(entries, pypiKey, cap);
  } catch {
    return [];
  }
}

/** String literals of a TOML array body, skipping comments. Basic and literal strings only. */
function tomlStrings(body: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < body.length) {
    const ch = body[i];
    if (ch === "#") {
      while (i < body.length && body[i] !== "\n") i++;
    } else if (ch === '"' || ch === "'") {
      let value = "";
      i++;
      while (i < body.length && body[i] !== ch && body[i] !== "\n") {
        if (ch === '"' && body[i] === "\\" && i + 1 < body.length) i++;
        value += body[i];
        i++;
      }
      // A string that hits the end of the line without closing is malformed; drop it.
      if (body[i] === ch) out.push(value);
      i++;
    } else {
      i++;
    }
  }
  return out;
}

/** `dependencies = [...]` under `[project]` (PEP 621). Not a full TOML parser; anything odd yields []. */
export function parsePyprojectDependencies(text: string, cap: number = WEIGHTS.dependencyCap): Dependency[] {
  try {
    const lines = text.split(/\r?\n/);
    let inProject = false;
    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      const header = /^\[\s*([^\]]*?)\s*\]\s*(?:#.*)?$/.exec(trimmed);
      if (header && !trimmed.startsWith("[[")) {
        inProject = header[1] === "project";
        continue;
      }
      if (!inProject) continue;
      const start = /^dependencies\s*=\s*\[(.*)$/.exec(trimmed);
      if (!start) continue;
      // Collect lines until the array closes (a "]" outside a string, such as extras, does not count).
      let body = start[1];
      let j = i;
      while (!arrayClosed(body) && j + 1 < lines.length && j - i < 500) {
        j++;
        body += `\n${lines[j]}`;
      }
      const entries: Dependency[] = [];
      for (const item of tomlStrings(body)) {
        const entry = parseRequirement(item);
        if (entry) entries.push(entry);
      }
      return finish(entries, pypiKey, cap);
    }
    return [];
  } catch {
    return [];
  }
}

function arrayClosed(body: string): boolean {
  let quote: string | null = null;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quote) {
      if (ch === "\\" && quote === '"') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "#") {
      while (i < body.length && body[i] !== "\n") i++;
    } else if (ch === "]") return true;
  }
  return false;
}

type Triple = [number, number, number];

function compareTriples(a: Triple, b: Triple): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/** The lowest version an npm range allows, or null when it has no lower bound (`*`, `<2`, `latest`). */
function lowestNpmVersion(spec: string): string | null {
  let lowest: { triple: Triple; text: string } | null = null;
  for (const alternative of spec.split("||")) {
    // The first token of an alternative carries the lower bound (also for hyphen ranges "1.2.3 - 2").
    const token = alternative.trim().split(/\s+/)[0] ?? "";
    const m = /^(\^|~|>=|=)?v?(\d+)(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.exec(token);
    if (!m) continue;
    const part = (s: string | undefined) => (s === undefined || !/^\d+$/.test(s) ? 0 : Number(s));
    const triple: Triple = [Number(m[2]), part(m[3]), part(m[4])];
    const text = `${triple.join(".")}${m[5] ?? ""}`;
    if (lowest === null || compareTriples(triple, lowest.triple) < 0) lowest = { triple, text };
  }
  return lowest?.text ?? null;
}

/** The version to ask OSV.dev about, or null to skip the dependency. */
export function pickExactVersion(dep: Dependency, ecosystem: "npm" | "PyPI"): string | null {
  const spec = dep.versionSpec.trim();
  if (ecosystem === "PyPI") {
    const pin = /^==\s*(\d[A-Za-z0-9.+!_-]*)$/.exec(spec);
    return pin && !pin[1].includes("*") ? pin[1] : null;
  }
  if (!NPM_SPEC_CHARS.test(spec)) return null;
  return lowestNpmVersion(spec);
}

/** Numeric segments of a version, ignoring a leading "v", an epoch, and any prerelease or local part. */
function versionSegments(version: string): number[] {
  const core = version.trim().replace(/^v/i, "").replace(/^\d+!/, "").split(/[-+]/)[0] ?? "";
  return core.split(".").map((part) => {
    const n = /^\d+/.exec(part);
    return n ? Number(n[0]) : 0;
  });
}

/** True when `lowest` is the same as or newer than `target`, comparing numeric segments (1.10.0 is above 1.9.0). */
export function satisfiesAtLeast(lowest: string, target: string): boolean {
  const a = versionSegments(lowest);
  const b = versionSegments(target);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return true;
}

/** Lower bound of a PEP 440 specifier list: the highest `==`, `===`, `~=`, `>=` or `>` clause; null when there is none. */
function lowestPypiVersion(spec: string): string | null {
  let best: string | null = null;
  for (const clause of spec.split(",")) {
    const m = /^\s*(===|==|~=|>=|>)\s*([A-Za-z0-9][A-Za-z0-9.*+!_-]*)\s*$/.exec(clause);
    if (!m) continue;
    const version = m[2].replace(/\.?\*$/, "");
    if (!/^\d/.test(version)) continue;
    if (best === null || !satisfiesAtLeast(best, version)) best = version;
  }
  return best;
}

/**
 * The lowest version a manifest range admits, from the text alone: exact, caret, tilde, `>=`, `~=`, `==`.
 * `*`, `latest`, an empty spec and an upper-bound-only spec have no lower bound, so they give null.
 */
export function lowestAdmittedVersion(spec: string, ecosystem: "npm" | "pypi" | "PyPI"): string | null {
  const text = spec.trim();
  if (ecosystem !== "npm") return lowestPypiVersion(text);
  if (!NPM_SPEC_CHARS.test(text)) return null;
  // One alternative with no lower bound (such as "<2 || >=3") lets old versions in, so the whole range has none.
  const alternatives = text.split("||");
  if (alternatives.some((alt) => lowestNpmVersion(alt) === null)) return null;
  return lowestNpmVersion(text);
}
