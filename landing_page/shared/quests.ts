import { z } from "zod";
import { TierSchema } from "./grave";

// The shapes of the quests API. Each schema names only the fields it allows, so a stored column
// (soul id, installation id, due flag, verified sha, raw payload) can't reach a response.

export const QUEST_TYPES = ["ci_green", "dependency_bump", "vulnerability_fix", "issue_triage"] as const;
export const QuestTypeSchema = z.enum(QUEST_TYPES);

const Ecosystem = z.enum(["npm", "pypi"]);
const PackageName = z.string().min(1).max(214);
const Version = z.string().min(1).max(100);

/** The typed parameters, stored as JSON text in `quests.params` and sent to the browser as they are. */
export const QuestParamsSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("ci_green"),
    // The checks that were failing upstream. Empty means the upstream had no CI at all.
    failingChecks: z.array(z.string().min(1).max(200)).max(50),
  }),
  z.object({
    type: z.literal("dependency_bump"),
    package: PackageName,
    ecosystem: Ecosystem,
    targetVersion: Version.nullable(),
    allowRemoval: z.boolean(),
  }),
  z.object({
    type: z.literal("vulnerability_fix"),
    package: PackageName,
    ecosystem: Ecosystem,
    advisoryId: z.string().min(1).max(100),
    declaredVersion: Version,
  }),
  z.object({
    type: z.literal("issue_triage"),
    issueNumbers: z.array(z.number().int().positive()).min(1).max(3),
  }),
]);

export const ClaimStatusSchema = z.enum(["in_progress", "verified", "abandoned"]);
export const ClaimEventKindSchema = z.enum(["command", "pass", "fail", "info"]);
export const ShipStateSchema = z.enum(["locked", "ready", "waiting", "merged", "fork_risen"]);
export const RisingKindSchema = z.enum(["merged", "fork"]);

const Timestamp = z.iso.datetime();

export const QuestSchema = z.object({
  id: z.number().int().positive(),
  type: QuestTypeSchema,
  title: z.string(),
  summary: z.string(),
  file: z.string().nullable(),
  command: z.string(),
  xp: z.number().int(),
  params: QuestParamsSchema,
  // Other souls with a quest in progress here. A count only, never who.
  diggers: z.number().int().min(0),
});

export const ClaimEventSchema = z.object({
  at: Timestamp,
  kind: ClaimEventKindSchema,
  text: z.string().max(200),
});

export const ForkSchema = z.object({ owner: z.string(), name: z.string() });

export const ClaimSchema = z.object({
  questId: z.number().int().positive(),
  status: ClaimStatusSchema,
  claimedAt: Timestamp,
  verifiedAt: Timestamp.nullable(),
  lastCheckAt: Timestamp.nullable(),
  fork: ForkSchema.nullable(),
  events: z.array(ClaimEventSchema).max(100),
});

export const PullRequestSchema = z.object({
  number: z.number().int().positive(),
  url: z.string(),
  state: z.enum(["open", "closed", "merged"]),
});

export const RisingSchema = z.object({
  kind: RisingKindSchema,
  pullRequest: z.object({ number: z.number().int().positive(), url: z.string() }).nullable(),
  tier: TierSchema,
  at: Timestamp,
});

/** What a signed-out visitor gets: the quests and the facts of the grave. */
export const QuestsPublicResponseSchema = z.object({
  upstream: z.string(),
  branch: z.string(),
  defaultBranch: z.string(),
  risen: z.boolean(),
  quests: z.array(QuestSchema).max(4),
});

/** A signed-in soul also gets their own claims, fork, pull request and ship state. */
export const QuestsSignedInResponseSchema = QuestsPublicResponseSchema.extend({
  claims: z.array(ClaimSchema),
  fork: ForkSchema.nullable(),
  pullRequest: PullRequestSchema.nullable(),
  shipState: ShipStateSchema,
  compareUrl: z.string().nullable(),
  rising: RisingSchema.nullable(),
  installUrl: z.string().nullable(),
});

/** The check route answers with the signed-in body plus whether every claim got a verdict. */
export const CheckResponseSchema = QuestsSignedInResponseSchema.extend({ complete: z.boolean() });

/** `fork` is the soul's own fork as `owner/name`; omitted means "look it up". */
export const ClaimBodySchema = z.object({
  fork: z
    .string()
    // A GitHub login (letters, digits, hyphens, at most 39) and a repo name (no "." or ".." on its own).
    .regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/)
    .optional(),
});

export type QuestType = z.infer<typeof QuestTypeSchema>;
export type QuestParams = z.infer<typeof QuestParamsSchema>;
export type ClaimStatus = z.infer<typeof ClaimStatusSchema>;
export type ClaimEventKind = z.infer<typeof ClaimEventKindSchema>;
export type ShipState = z.infer<typeof ShipStateSchema>;
export type Quest = z.infer<typeof QuestSchema>;
export type Claim = z.infer<typeof ClaimSchema>;
export type ClaimEvent = z.infer<typeof ClaimEventSchema>;
export type QuestsPublicResponse = z.infer<typeof QuestsPublicResponseSchema>;
export type QuestsSignedInResponse = z.infer<typeof QuestsSignedInResponseSchema>;
export type CheckResponse = z.infer<typeof CheckResponseSchema>;
export type ClaimBody = z.infer<typeof ClaimBodySchema>;
