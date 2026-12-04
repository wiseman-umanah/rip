import { WEIGHTS } from "./weights";

export type CriterionName =
  | "silence"
  | "archived"
  | "fork"
  | "template"
  | "private"
  | "license"
  | "stars"
  | "open_issues";

export type CriteriaInput = {
  archived: boolean;
  fork: boolean;
  isTemplate: boolean;
  isPrivate: boolean;
  license: string | null;
  stars: number;
  openIssuesCount: number;
  lastActivityAt: Date;
};

/** The instant `months` calendar months before `now` (UTC). */
export function monthsBefore(now: Date, months: number): Date {
  const d = new Date(now.getTime());
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
}

/**
 * The criteria a repository fails at scan time; empty means it qualifies. Abandonment is for discovered
 * repos (12 months of silence, 10 stars, an open issue). Burying is for an owner's own repo
 * (6 months of silence, no star or open-issue minimum: a quiet repo with no issues is still abandoned).
 */
export function failedCriteria(
  input: CriteriaInput,
  now: Date,
  mode: "abandonment" | "burying",
): CriterionName[] {
  const months = mode === "burying" ? WEIGHTS.burying.silentMonthsCutoff : WEIGHTS.abandonment.silentMonthsCutoff;
  const failed: CriterionName[] = [];
  if (input.lastActivityAt.getTime() > monthsBefore(now, months).getTime()) failed.push("silence");
  if (input.archived) failed.push("archived");
  if (input.fork) failed.push("fork");
  if (input.isTemplate) failed.push("template");
  if (input.isPrivate) failed.push("private");
  if (!input.license) failed.push("license");
  if (mode === "abandonment" && input.stars < WEIGHTS.abandonment.minStars) failed.push("stars");
  if (mode === "abandonment" && input.openIssuesCount < 1) failed.push("open_issues");
  return failed;
}
