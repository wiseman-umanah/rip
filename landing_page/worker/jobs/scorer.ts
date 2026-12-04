import { WEIGHTS, type Weights } from "./weights";

export type CiState = "failing" | "none" | "passing";

export type GraveSignals = {
  silentDays: number;
  unansweredCount: number;
  ciState: CiState;
  dependenciesInspected: number;
  outdatedOrDeprecatedCount: number;
  vulnerableCount: number;
  ecosystem: "npm" | "pypi" | "none" | "unsupported";
  /** How many of the outdated-or-deprecated ones are deprecated. Only the epitaph reads it; the score does not. */
  deprecatedCount?: number;
};

export type ScoreComponents = {
  silence: number;
  unanswered: number;
  ci: number;
  dependencies: number;
  vulnerabilities: number;
};

export type ScoreResult = {
  score: number;
  components: ScoreComponents;
};

function nonNegative(n: number): number {
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Pure: no I/O and no clock. Stars are deliberately not an input (they never change a score). */
export function score(signals: GraveSignals, weights: Weights = WEIGHTS): ScoreResult {
  const silence = Math.min(
    weights.silence.max,
    Math.round((weights.silence.max * nonNegative(signals.silentDays)) / weights.silence.saturationDays),
  );
  const unanswered = Math.min(
    weights.unanswered.max,
    Math.round((weights.unanswered.max * nonNegative(signals.unansweredCount)) / weights.unanswered.saturationCount),
  );
  const ci = weights.ci[signals.ciState];

  // Unsupported ecosystems have no manifest to read, so both dependency components stay at 0.
  const hasManifest = signals.ecosystem === "npm" || signals.ecosystem === "pypi";
  const inspected = nonNegative(signals.dependenciesInspected);
  const share = inspected === 0 ? 0 : Math.min(1, nonNegative(signals.outdatedOrDeprecatedCount) / inspected);
  const dependencies = hasManifest ? Math.round(weights.dependencies.max * share) : 0;
  const vulnerabilities = hasManifest
    ? Math.min(weights.vulnerabilities.max, weights.vulnerabilities.perVulnerability * Math.floor(nonNegative(signals.vulnerableCount)))
    : 0;

  const components = { silence, unanswered, ci, dependencies, vulnerabilities };
  return { score: silence + unanswered + ci + dependencies + vulnerabilities, components };
}
