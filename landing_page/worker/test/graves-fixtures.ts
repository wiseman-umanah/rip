import { env } from "cloudflare:workers";
import type { graves } from "../db/schema";
import type { Bindings } from "../env";
import { NOW, insertGrave } from "./scan-fixtures";

export const DAY = 86_400_000;

/** The test env plus a personal token, so routes that read GitHub have credentials. */
export const withToken = Object.create(env, { GITHUB_TOKEN: { value: "pat" } }) as Bindings;

export const storedSignals = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    silentDays: 1500,
    unansweredCount: 2,
    ciState: "failing",
    dependenciesInspected: 4,
    outdatedOrDeprecatedCount: 2,
    vulnerableCount: 1,
    ecosystem: "npm",
    deprecatedCount: 0,
    outdatedCount: 2,
    manifestPath: "package.json",
    headSha: "head",
    ...over,
  });

let counter = 100;

/** An `active`, scored grave with a unique repo id and a readable id. */
export function insertActive(over: Partial<typeof graves.$inferInsert> = {}) {
  counter += 1;
  return insertGrave({
    id: `owner${counter}--repo${counter}`,
    githubRepoId: counter,
    owner: `owner${counter}`,
    name: `repo${counter}`,
    status: "active",
    score: 50,
    causeOfDeath: "a build nobody fixed",
    signals: storedSignals(),
    scannedAt: NOW,
    nextScanAt: new Date(NOW.getTime() + 7 * DAY),
    ...over,
  });
}
