import { score, type GraveSignals } from "./scorer";
import { WEIGHTS, type Weights } from "./weights";

function fill(template: string, n: number): string {
  return template.replace("{n}", String(n));
}

/**
 * The epitaph phrase, read after "Died of ". Picks the component with the highest share of its own maximum,
 * so a build that never ran can outrank a few stale issues. Ties go CI, Vulnerabilities, Dependencies,
 * Unanswered, Silence. When everything is zero the Silence phrase is used.
 */
export function causeOfDeath(signals: GraveSignals, weights: Weights = WEIGHTS): string {
  const { components: c } = score(signals, weights);
  const phrases = weights.causePhrases;

  // Order here is the tie-break order; a later candidate must be strictly higher to win.
  const candidates = [
    { key: "ci", share: c.ci / weights.ci.failing },
    { key: "vulnerabilities", share: c.vulnerabilities / weights.vulnerabilities.max },
    { key: "dependencies", share: c.dependencies / weights.dependencies.max },
    { key: "unanswered", share: c.unanswered / weights.unanswered.max },
    { key: "silence", share: c.silence / weights.silence.max },
  ] as const;

  let best: (typeof candidates)[number] | null = null;
  for (const candidate of candidates) {
    if (candidate.share > 0 && (best === null || candidate.share > best.share)) best = candidate;
  }

  switch (best?.key) {
    case "ci":
      return signals.ciState === "failing" ? phrases.ciFailing : phrases.ciNone;
    case "vulnerabilities": {
      const n = Math.floor(signals.vulnerableCount);
      return n === 1 ? phrases.vulnerabilitiesOne : fill(phrases.vulnerabilitiesMany, n);
    }
    case "dependencies":
      return (signals.deprecatedCount ?? 0) > 0 ? phrases.dependenciesDeprecated : phrases.dependenciesStale;
    case "unanswered": {
      const n = Math.floor(signals.unansweredCount);
      return n === 1 ? phrases.unansweredOne : fill(phrases.unansweredMany, n);
    }
    default: {
      const years = Math.max(1, Math.floor(Math.max(0, signals.silentDays) / 365));
      return years === 1 ? phrases.silenceOneYear : fill(phrases.silenceManyYears, years);
    }
  }
}
