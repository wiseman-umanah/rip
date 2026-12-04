import { QUEST_XP } from "../../shared/quest-xp";

// Every number and phrase that shapes a haunt score lives here, so tuning touches one file.
// The numbers in the README's request budget table must match these constants.
export const WEIGHTS = {
  silence: { max: 30, saturationDays: 1460 },
  unanswered: { max: 20, saturationCount: 40, staleDays: 30 },
  ci: { failing: 20, none: 8, passing: 0 },
  dependencies: { max: 15 },
  vulnerabilities: { max: 15, perVulnerability: 3 },
  abandonment: { silentMonthsCutoff: 12, minStars: 10 },
  burying: { silentMonthsCutoff: 6 },
  dependencyCap: 25,
  // Workers Free plan allows 50 subrequests per invocation; stay under it. Paid plans change only this number.
  subrequestBudget: 45,
  // Subrequests that rescanning and scoring must leave free for the discovery search.
  discoveryReserve: 6,
  // The Free plan gives a cron run 10 ms of CPU, and a 100-result search page is ~600 KB of JSON.
  // Small pages and one page per run keep the parsing work small. The Paid plan lifts this limit.
  searchPerPage: 30,
  searchPagesPerRun: 1,
  searchRequestsPerRun: 10,
  // Read after "Died of ". {n} is replaced by a count. Keep each result at 60 characters or fewer.
  causePhrases: {
    ciFailing: "a build nobody fixed",
    ciNone: "a build that never existed",
    vulnerabilitiesOne: "1 known vulnerability left to rot",
    vulnerabilitiesMany: "{n} known vulnerabilities left to rot",
    dependenciesDeprecated: "a deprecated dependency",
    dependenciesStale: "dependency hell",
    unansweredOne: "silence after 1 unanswered issue",
    unansweredMany: "silence after {n} unanswered issues",
    silenceOneYear: "1 year of silence",
    silenceManyYears: "{n} years of silence",
  },
};

export type Weights = typeof WEIGHTS;

// Phase 3 (quests). The README's request budget table reads these numbers.
export const QUEST_LIMITS = {
  /** Dependencies the Quest_Generator inspects for one grave. */
  questDependencyCap: 15,
  /** A second check request inside this window answers from the last result. */
  throttleWindowSeconds: 30,
  /** The cron polls claims whose branch was active in this many days. */
  pollWindowDays: 60,
  /** A grave polled for one soul is not polled again for another inside this many hours. */
  groupRevisitHours: 6,
  /** Claims a soul may hold in progress at once. */
  claimLimit: 20,
  /** XP of one verified quest; the rising amounts live beside it in shared/quest-xp.ts. */
  questXp: QUEST_XP,
  /** Open issues older than this many days count as stale for issue_triage. */
  staleIssueDays: 30,
  eventTextMax: 200,
  eventsPerClaim: 200,
  eventsReturned: 100,
  webhookMaxBytes: 1_048_576,
  deliveryRetentionDays: 7,
  generationFailureCacheSeconds: 60,
};
