import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  githubId: integer("github_id").notNull().unique(),
  login: text("login").notNull(),
  name: text("name").notNull(),
  // 0 to 24, enforced by a CHECK in the migration SQL (drizzle can't emit it).
  avatarIndex: integer("avatar_index").notNull(),
  timezone: text("timezone").notNull().default("UTC"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  lastSeenAt: integer("last_seen_at", { mode: "timestamp" }).notNull(),
  // When this soul last ran "Check my work": the 30 second throttle window reads it.
  lastCheckAt: integer("last_check_at", { mode: "timestamp" }),
});

export const sessions = sqliteTable("sessions", {
  // sha256 hex of the session token, never the token itself.
  id: text("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
});

export const graves = sqliteTable(
  "graves",
  {
    // Grave_Id, e.g. "hollow-oak--vue-kanban". Stays the same for the life of the grave.
    id: text("id").primaryKey(),
    githubRepoId: integer("github_repo_id").notNull(),
    owner: text("owner").notNull(),
    name: text("name").notNull(),
    language: text("language").notNull(),
    description: text("description"),
    license: text("license"),
    defaultBranch: text("default_branch").notNull(),
    stars: integer("stars").notNull(),
    createdYear: integer("created_year").notNull(),
    pushedAt: integer("pushed_at", { mode: "timestamp" }).notNull(),
    openIssuesCount: integer("open_issues_count").notNull(),
    // pending | active | revived | removed, enforced by a CHECK in the migration SQL.
    status: text("status").notNull(),
    // JSON text of the scored signals, null until the grave is scored.
    signals: text("signals"),
    // null or 0 to 100, enforced by a CHECK in the migration SQL.
    score: integer("score"),
    causeOfDeath: text("cause_of_death"),
    // Deleting the user keeps the grave and clears who buried it.
    buriedByUserId: integer("buried_by_user_id").references(() => users.id, { onDelete: "set null" }),
    buriedAt: integer("buried_at", { mode: "timestamp" }),
    lastActivityAt: integer("last_activity_at", { mode: "timestamp" }).notNull(),
    discoveredAt: integer("discovered_at", { mode: "timestamp" }).notNull(),
    scannedAt: integer("scanned_at", { mode: "timestamp" }),
    nextScanAt: integer("next_scan_at", { mode: "timestamp" }),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  },
  (t) => [
    uniqueIndex("graves_github_repo_id_unique").on(t.githubRepoId),
    // Serves the list order: score desc, stars desc, id asc, among active rows.
    index("graves_active_order").on(t.status, sql`${t.score} DESC`, sql`${t.stars} DESC`, sql`${t.id} ASC`),
  ],
);

export const scanSlices = sqliteTable(
  "scan_slices",
  {
    // Deterministic slice key (date, star and language window).
    id: text("id").primaryKey(),
    // The literal GitHub search `q` string.
    query: text("query").notNull(),
    page: integer("page").notNull().default(1),
    // todo | running | done, enforced by a CHECK in the migration SQL.
    state: text("state").notNull().default("todo"),
    lastRunAt: integer("last_run_at", { mode: "timestamp" }),
  },
  (t) => [index("scan_slices_state").on(t.state, t.id)],
);

export const discoveryCycle = sqliteTable("discovery_cycle", {
  // Singleton row, enforced by a CHECK (id = 1) in the migration SQL.
  id: integer("id").primaryKey().default(1),
  startedAt: integer("started_at", { mode: "timestamp" }).notNull(),
});

export const quests = sqliteTable(
  "quests",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    graveId: text("grave_id")
      .notNull()
      .references(() => graves.id, { onDelete: "cascade" }),
    // ci_green | dependency_bump | vulnerability_fix | issue_triage, enforced by a CHECK in the migration SQL.
    type: text("type").notNull(),
    // Quest_Identity: stays the same when the quest is regenerated. Unique per grave.
    identity: text("identity").notNull(),
    // JSON text of the typed parameters (shared/quests.ts QuestParamsSchema).
    params: text("params").notNull(),
    xp: integer("xp").notNull().default(24),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    uniqueIndex("quests_grave_identity_unique").on(t.graveId, t.identity),
    index("quests_grave").on(t.graveId),
  ],
);

// One row per grave once its quests were generated, so a grave with no quest isn't regenerated on every read.
export const questGenerations = sqliteTable("quest_generations", {
  graveId: text("grave_id")
    .primaryKey()
    .references(() => graves.id, { onDelete: "cascade" }),
  generatedAt: integer("generated_at", { mode: "timestamp" }).notNull(),
});

export const claims = sqliteTable(
  "claims",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    questId: integer("quest_id")
      .notNull()
      .references(() => quests.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // in_progress | verified | abandoned, enforced by a CHECK in the migration SQL.
    status: text("status").notNull(),
    forkOwner: text("fork_owner"),
    forkName: text("fork_name"),
    claimedAt: integer("claimed_at", { mode: "timestamp" }).notNull(),
    lastCheckAt: integer("last_check_at", { mode: "timestamp" }),
    verifiedAt: integer("verified_at", { mode: "timestamp" }),
    verifiedSha: text("verified_sha"),
    // Set by a webhook; the next verification run clears it.
    due: integer("due", { mode: "boolean" }).notNull().default(false),
    // The soul's pull request from resurrect/<name>, as the last verification run saw it. Stored so a read of the
    // quests shows "waiting" or "merged" without calling GitHub. open | closed | merged (CHECK in the migration SQL).
    prNumber: integer("pr_number"),
    prUrl: text("pr_url"),
    prState: text("pr_state"),
  },
  (t) => [
    uniqueIndex("claims_quest_user_unique").on(t.questId, t.userId),
    index("claims_user_status").on(t.userId, t.status),
    index("claims_due").on(t.due, t.lastCheckAt),
  ],
);

export const claimEvents = sqliteTable(
  "claim_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    claimId: integer("claim_id")
      .notNull()
      .references(() => claims.id, { onDelete: "cascade" }),
    at: integer("at", { mode: "timestamp" }).notNull(),
    // command | pass | fail | info, enforced by a CHECK in the migration SQL.
    kind: text("kind").notNull(),
    // 200 characters or fewer, cut in code.
    text: text("text").notNull(),
  },
  (t) => [index("claim_events_claim_at").on(t.claimId, t.at)],
);

export const risings = sqliteTable(
  "risings",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    graveId: text("grave_id")
      .notNull()
      .references(() => graves.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // merged | fork, enforced by a CHECK in the migration SQL.
    kind: text("kind").notNull(),
    prNumber: integer("pr_number"),
    prUrl: text("pr_url"),
    // whisper | restless | poltergeist | banshee, at the time of the rising.
    tierAtRising: text("tier_at_rising").notNull(),
    risenAt: integer("risen_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    uniqueIndex("risings_grave_user_unique").on(t.graveId, t.userId),
    index("risings_grave").on(t.graveId),
  ],
);

export const installationLinks = sqliteTable("installation_links", {
  installationId: integer("installation_id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  accountLogin: text("account_login").notNull(),
  linkedAt: integer("linked_at", { mode: "timestamp" }).notNull(),
});

export const webhookDeliveries = sqliteTable(
  "webhook_deliveries",
  {
    // The X-GitHub-Delivery GUID.
    id: text("id").primaryKey(),
    receivedAt: integer("received_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [index("webhook_deliveries_received_at").on(t.receivedAt)],
);

// Phase 4: the XP ledger. The single source for XP, levels, quests fixed, graves risen, streaks and the activity grid.
// One row per thing earned, never edited. `source` names it (`quest:<questId>`, `rising:<graveId>`,
// `rising-merged:<graveId>`), so writing the same event twice is a no-op.
export const xpEvents = sqliteTable(
  "xp_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // quest | rising_fork | rising_merged | rising_upgrade, enforced by a CHECK in the migration SQL.
    kind: text("kind").notNull(),
    source: text("source").notNull(),
    // Kept when a grave is removed later, so XP already earned never disappears.
    graveId: text("grave_id").notNull(),
    questId: integer("quest_id"),
    // whisper | restless | poltergeist | banshee for a rising, null for a quest.
    tier: text("tier"),
    amount: integer("amount").notNull(),
    // When it was earned (the verification or rising time), not when the row was written.
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [uniqueIndex("xp_events_user_source_unique").on(t.userId, t.source), index("xp_events_user_created").on(t.userId, t.createdAt)],
);

export const perksEarned = sqliteTable(
  "perks_earned",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // One of the six PerkIds in shared/progression.ts, enforced by a CHECK in the migration SQL.
    perkId: text("perk_id").notNull(),
    earnedAt: integer("earned_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [uniqueIndex("perks_earned_user_perk_unique").on(t.userId, t.perkId)],
);

export const notifications = sqliteTable(
  "notifications",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // banshee | candle | merged | risen | perk | streak, enforced by a CHECK in the migration SQL.
    kind: text("kind").notNull(),
    // Stops the same notice being written twice (e.g. `perk:first-candle`, `streak:2026-12-04`).
    dedupeKey: text("dedupe_key").notNull(),
    graveId: text("grave_id"),
    title: text("title").notNull(),
    body: text("body").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    readAt: integer("read_at", { mode: "timestamp" }),
  },
  (t) => [
    uniqueIndex("notifications_user_dedupe_unique").on(t.userId, t.dedupeKey),
    index("notifications_user_created").on(t.userId, t.createdAt),
  ],
);
