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
