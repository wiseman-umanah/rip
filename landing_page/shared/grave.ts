import { z } from "zod";
import { GRAVE_ID_PATTERN } from "./grave-id";
import { TIER_BANDS } from "./tier";

// The shapes of the graves API. Each schema names only the fields it allows, so a stored
// column (github_repo_id, buried_by_user_id, scan bookkeeping) can't reach a response.
export const TierSchema = z.enum(TIER_BANDS);

export const GraveSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  owner: z.string(),
  language: z.string(),
  born: z.number().int(),
  died: z.number().int(),
  lastCommit: z.string(),
  stars: z.number().int(),
  causeOfDeath: z.string(),
  score: z.number().int().min(0).max(100),
  tier: TierSchema,
  // At least one soul raised this grave. Stays listed as RISEN.
  risen: z.boolean(),
});

export const GraveListResponseSchema = z.object({
  graves: z.array(GraveSummarySchema),
  nextCursor: z.string().nullable(),
  totals: z.object({
    matching: z.number().int(),
    all: z.number().int(),
    banshees: z.number().int(),
    risen: z.number().int(),
  }),
});

export const TreeNodeSchema = z.object({
  path: z.string(),
  depth: z.number().int(),
  kind: z.enum(["dir", "file"]),
  needsFix: z.boolean().optional(),
});

export const GraveDetailsSchema = GraveSummarySchema.extend({
  silentDays: z.number().int(),
  description: z.string().nullable(),
  license: z.string().nullable(),
  defaultBranch: z.string(),
  components: z.object({
    silence: z.number().int(),
    unanswered: z.number().int(),
    ci: z.number().int(),
    dependencies: z.number().int(),
    vulnerabilities: z.number().int(),
  }),
  signalsSummary: z.object({
    ciState: z.enum(["failing", "none", "passing"]),
    unansweredCount: z.number().int(),
    outdatedCount: z.number().int(),
    deprecatedCount: z.number().int(),
    vulnerableCount: z.number().int(),
    dependenciesInspected: z.number().int(),
    ecosystem: z.enum(["npm", "pypi", "none", "unsupported"]),
  }),
  tree: z.array(TreeNodeSchema),
  treeAvailable: z.boolean(),
  treeTruncated: z.boolean(),
});

export const ListGravesQuerySchema = z.object({
  query: z.string().max(100).optional(),
  tier: TierSchema.optional(),
  language: z.string().max(40).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const GraveIdParamSchema = z.object({ id: z.string().max(100).regex(GRAVE_ID_PATTERN) });

export const BuryBodySchema = z.object({
  repo: z.string().regex(/^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/),
});

export type GraveSummary = z.infer<typeof GraveSummarySchema>;
export type GraveListResponse = z.infer<typeof GraveListResponseSchema>;
export type TreeNode = z.infer<typeof TreeNodeSchema>;
export type GraveDetails = z.infer<typeof GraveDetailsSchema>;
export type ListGravesQuery = z.infer<typeof ListGravesQuerySchema>;

export type CursorPosition = { score: number; stars: number; id: string };

const CursorPositionSchema = z.object({
  score: z.number().int().min(0).max(100),
  stars: z.number().int().min(0),
  id: z.string().max(100).regex(GRAVE_ID_PATTERN),
});

/** base64url of the JSON position. The id is ASCII, so btoa is safe. */
export function encodeCursor(pos: CursorPosition): string {
  const json = JSON.stringify({ score: pos.score, stars: pos.stars, id: pos.id });
  return btoa(json).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Returns null for anything that isn't a cursor we made, so a bad cursor is a clean 400. */
export function decodeCursor(raw: string): CursorPosition | null {
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(raw)) return null;
    const padded = raw.replace(/-/g, "+").replace(/_/g, "/");
    const json = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
    const parsed = CursorPositionSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
