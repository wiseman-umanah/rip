import {
  CheckResponseSchema,
  QuestsSignedInResponseSchema,
  type CheckResponse,
  type QuestsSignedInResponse,
} from "../../../shared/quests";
import { request } from "./client";

/**
 * The quests of one grave. Signed out, the signed-in fields are simply absent; the response is parsed
 * with the richer schema made partial, so one type serves both.
 */
export type QuestsView = Omit<QuestsSignedInResponse, keyof SignedInOnly> & Partial<SignedInOnly>;
type SignedInOnly = Pick<QuestsSignedInResponse, "claims" | "fork" | "pullRequest" | "shipState" | "compareUrl" | "rising" | "installUrl">;

const QuestsViewSchema = QuestsSignedInResponseSchema.partial({
  claims: true,
  fork: true,
  pullRequest: true,
  shipState: true,
  compareUrl: true,
  rising: true,
  installUrl: true,
});

const path = (graveId: string) => `/api/graves/${encodeURIComponent(graveId)}/quests`;

export function getQuests(graveId: string): Promise<QuestsView> {
  return request(path(graveId), QuestsViewSchema);
}

/** Takes a quest (or takes back one you let rest). `fork` names your fork as `owner/name` if it isn't found by itself. */
export function claimQuest(graveId: string, questId: number, fork?: string): Promise<QuestsSignedInResponse> {
  return request(`${path(graveId)}/${questId}/claim`, QuestsSignedInResponseSchema, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(fork ? { fork } : {}),
  });
}

/** "Let it rest": gives up an in-progress quest. Its log is kept and it can be taken again. */
export function letQuestRest(graveId: string, questId: number): Promise<QuestsSignedInResponse> {
  return request(`${path(graveId)}/${questId}/claim`, QuestsSignedInResponseSchema, { method: "DELETE" });
}

/** Check my work. A 429 arrives as an ApiError whose `retryAfterSeconds` says when to try again. */
export function checkMyWork(graveId: string): Promise<CheckResponse> {
  return request(`${path(graveId)}/check`, CheckResponseSchema, { method: "POST" });
}
