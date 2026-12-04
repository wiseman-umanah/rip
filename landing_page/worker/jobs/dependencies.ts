import { hasAdvisory, type RegistryClient, type RegistryFailure } from "../github/registry-client";
import { pickExactVersion, type Dependency } from "./manifest-parser";
import { WEIGHTS } from "./weights";

export type DependencyReport = { inspected: number; outdated: number; deprecated: number; vulnerable: number };

/** The major version a manifest entry asks for, or null when it cannot be told (`*`, `latest`, no pin). */
export function declaredMajor(dep: Dependency, ecosystem: "npm" | "PyPI"): number | null {
  const exact = pickExactVersion(dep, ecosystem);
  const text = exact ?? (ecosystem === "PyPI" ? /(?:===|==|~=|>=|>)\s*v?(\d+)/.exec(dep.versionSpec)?.[1] : undefined);
  const major = text === undefined ? NaN : Number.parseInt(text, 10);
  return Number.isFinite(major) ? major : null;
}

/**
 * Looks every dependency up (one registry call each, plus one OSV batch) and counts the outdated,
 * deprecated and vulnerable ones. A deprecated dependency is not also counted as outdated.
 * Any registry failure other than a 404 fails the whole report so the component stays unscored.
 */
export async function inspectDependencies(
  registry: RegistryClient,
  deps: Dependency[],
  ecosystem: "npm" | "PyPI",
): Promise<{ ok: true; value: DependencyReport } | RegistryFailure> {
  const list = deps.slice(0, WEIGHTS.dependencyCap);
  const report: DependencyReport = { inspected: 0, outdated: 0, deprecated: 0, vulnerable: 0 };
  for (const dep of list) {
    const latest = await (ecosystem === "npm" ? registry.getNpmLatest(dep.name) : registry.getPyPiLatest(dep.name));
    if (!latest.ok) return latest;
    report.inspected += 1;
    if (latest.value === null) continue;
    if (latest.value.deprecated) {
      report.deprecated += 1;
      continue;
    }
    const major = declaredMajor(dep, ecosystem);
    const latestMajor = Number.parseInt(latest.value.version, 10);
    if (major !== null && Number.isFinite(latestMajor) && major < latestMajor) report.outdated += 1;
  }

  const queries = list.flatMap((dep) => {
    const version = pickExactVersion(dep, ecosystem);
    return version ? [{ name: dep.name, ecosystem, version }] : [];
  });
  const osv = await registry.queryOsvBatch(queries);
  if (!osv.ok) return osv;
  report.vulnerable = osv.value.filter(hasAdvisory).length;
  return { ok: true, value: report };
}
