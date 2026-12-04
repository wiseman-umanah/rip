import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import {
  QuestParamsSchema,
  QuestsPublicResponseSchema,
  QuestsSignedInResponseSchema,
  type QuestParams,
  type QuestsPublicResponse,
  type QuestsSignedInResponse,
} from "../../shared/quests";
import { testCommandFor } from "../../shared/test-command";
import { TierSchema } from "../../shared/grave";
import type { Db } from "../db/client";
import { claimEvents, claims, quests, risings, type graves } from "../db/schema";
import type { Bindings } from "../env";
import { resurrectBranch } from "../jobs/fork";
import { questText } from "../jobs/quest-text";
import { computeShipState, type PullRequestState } from "../jobs/ship-state";
import { parseStoredSignals } from "../jobs/signals";
import { QUEST_LIMITS } from "../jobs/weights";

type GraveRow = typeof graves.$inferSelect;

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

function parseParams(text: string): QuestParams | null {
  try {
    const parsed = QuestParamsSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** GitHub's "open a pull request" page for the soul's branch against the upstream default branch. */
export const compareUrl = (grave: GraveRow, fork: { owner: string; name: string }) =>
  `https://github.com/${grave.owner}/${grave.name}/compare/${encodeURIComponent(grave.defaultBranch)}...${fork.owner}:${resurrectBranch(grave.name)}?expand=1`;

/** Where a soul installs the app on their fork; `state` brings them back to this grave after setup. */
export const installUrl = (env: Bindings, graveId: string): string | null => {
  const slug = env.GITHUB_APP_SLUG?.trim();
  return slug && /^[a-z0-9-]{1,100}$/.test(slug)
    ? `https://github.com/apps/${slug}/installations/new?state=${encodeURIComponent(graveId)}`
    : null;
};

/**
 * Builds the quests response for a grave, field by field, from stored rows only (no GitHub request).
 * With a soul it adds their claims, fork, stored pull request, ship state and rising. Every quest whose
 * stored parameters no longer parse is left out (its id is logged), so one bad row can't break the panel.
 */
export async function buildQuestsView(
  db: Db,
  env: Bindings,
  grave: GraveRow,
  soulId: number | null,
): Promise<QuestsPublicResponse | QuestsSignedInResponse> {
  const signals = parseStoredSignals(grave.signals);
  const manifestPath = signals?.manifestPath ?? null;
  const command = testCommandFor(grave.language);

  const [questRows, diggerRows, risenRows] = await db.batch([
    db.select().from(quests).where(eq(quests.graveId, grave.id)).orderBy(asc(quests.id)),
    // Souls with a quest in progress here, other than the visitor: a count only, never who.
    db
      .select({ questId: claims.questId, n: sql<number>`count(*)` })
      .from(claims)
      .innerJoin(quests, eq(claims.questId, quests.id))
      .where(
        and(
          eq(quests.graveId, grave.id),
          eq(claims.status, "in_progress"),
          soulId === null ? undefined : ne(claims.userId, soulId),
        ),
      )
      .groupBy(claims.questId),
    db.select({ n: sql<number>`count(*)` }).from(risings).where(eq(risings.graveId, grave.id)),
  ]);
  const diggers = new Map(diggerRows.map((r) => [r.questId, Number(r.n)]));

  const questList = [];
  for (const row of questRows) {
    const params = parseParams(row.params);
    if (!params) {
      console.error("quest with unreadable params", row.id);
      continue;
    }
    const text = questText(params, manifestPath);
    questList.push({
      id: row.id,
      type: params.type,
      title: text.title,
      summary: text.summary,
      file: text.file,
      command,
      xp: row.xp,
      params,
      diggers: diggers.get(row.id) ?? 0,
    });
    if (questList.length === 4) break;
  }

  const base = {
    upstream: `${grave.owner}/${grave.name}`,
    branch: resurrectBranch(grave.name),
    defaultBranch: grave.defaultBranch,
    risen: Number(risenRows[0]?.n ?? 0) > 0,
    quests: questList,
  };
  if (soulId === null) return QuestsPublicResponseSchema.parse(base);

  const questIds = questRows.map((q) => q.id);
  const [claimRows, risingRows] = await db.batch([
    db
      .select()
      .from(claims)
      .where(and(eq(claims.userId, soulId), inArray(claims.questId, questIds.length > 0 ? questIds : [-1])))
      .orderBy(asc(claims.id)),
    db.select().from(risings).where(and(eq(risings.graveId, grave.id), eq(risings.userId, soulId))).limit(1),
  ]);

  const claimIds = claimRows.map((c) => c.id);
  const eventRows =
    claimIds.length === 0
      ? []
      : await db
          .select()
          .from(claimEvents)
          .where(inArray(claimEvents.claimId, claimIds))
          .orderBy(asc(claimEvents.at), asc(claimEvents.id));
  const eventsByClaim = new Map<number, typeof eventRows>();
  for (const e of eventRows) {
    const list = eventsByClaim.get(e.claimId) ?? [];
    list.push(e);
    eventsByClaim.set(e.claimId, list);
  }

  const active = claimRows.filter((c) => c.status !== "abandoned");
  const withFork = active.find((c) => c.forkOwner && c.forkName) ?? claimRows.find((c) => c.forkOwner && c.forkName);
  const fork = withFork ? { owner: withFork.forkOwner!, name: withFork.forkName! } : null;
  const withPr = active.find((c) => c.prNumber !== null && c.prUrl && c.prState);
  const pullRequest = withPr
    ? { number: withPr.prNumber!, url: withPr.prUrl!, state: withPr.prState as PullRequestState }
    : null;
  const risingRow = risingRows[0] ?? null;
  const rising = risingRow
    ? {
        kind: risingRow.kind === "merged" ? ("merged" as const) : ("fork" as const),
        pullRequest: risingRow.prNumber !== null && risingRow.prUrl ? { number: risingRow.prNumber, url: risingRow.prUrl } : null,
        tier: TierSchema.catch("whisper").parse(risingRow.tierAtRising),
        at: risingRow.risenAt.toISOString(),
      }
    : null;

  const shipState = computeShipState({
    claimStatuses: active.map((c) => (c.status === "verified" ? "verified" : "in_progress")),
    pullRequest,
    rising: rising ? { kind: rising.kind } : null,
  });

  return QuestsSignedInResponseSchema.parse({
    ...base,
    claims: claimRows.map((c) => ({
      questId: c.questId,
      status: c.status,
      claimedAt: c.claimedAt.toISOString(),
      verifiedAt: iso(c.verifiedAt),
      lastCheckAt: iso(c.lastCheckAt),
      fork: c.forkOwner && c.forkName ? { owner: c.forkOwner, name: c.forkName } : null,
      events: (eventsByClaim.get(c.id) ?? []).slice(-QUEST_LIMITS.eventsReturned).map((e) => ({
        at: e.at.toISOString(),
        kind: e.kind,
        text: e.text,
      })),
    })),
    fork,
    pullRequest,
    shipState,
    compareUrl: shipState === "ready" && fork ? compareUrl(grave, fork) : null,
    rising,
    installUrl: installUrl(env, grave.id),
  });
}
