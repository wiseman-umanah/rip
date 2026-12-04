import {
  GraveDetailsSchema,
  GraveListResponseSchema,
  GraveSummarySchema,
  type GraveDetails,
  type GraveListResponse,
  type GraveSummary,
  type ListGravesQuery,
} from "../../../shared/grave";
import { request } from "./client";

export type ListGravesParams = Partial<Omit<ListGravesQuery, "limit">> & { limit?: number };

/** One page of graves. Empty filters are left out of the address. */
export function listGraves(params: ListGravesParams = {}): Promise<GraveListResponse> {
  const qs = new URLSearchParams();
  if (params.query) qs.set("query", params.query);
  if (params.tier) qs.set("tier", params.tier);
  if (params.language) qs.set("language", params.language);
  if (params.cursor) qs.set("cursor", params.cursor);
  if (params.limit) qs.set("limit", String(params.limit));
  const suffix = qs.size ? `?${qs.toString()}` : "";
  return request(`/api/graves${suffix}`, GraveListResponseSchema);
}

/** One grave with its tree and signals. A 404 arrives as an ApiError with status 404. */
export function getGrave(id: string): Promise<GraveDetails> {
  return request(`/api/graves/${encodeURIComponent(id)}`, GraveDetailsSchema);
}

/** Buries one of the signed-in soul's own repos. Not wired to any screen this phase. */
export function buryGrave(repo: string): Promise<GraveSummary> {
  return request("/api/graves/bury", GraveSummarySchema, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ repo }),
  });
}
