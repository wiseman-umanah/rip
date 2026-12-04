import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

type Migration = { name: string; queries: string[] };
const migrationFiles = () => env.TEST_MIGRATIONS as Migration[];
const TABLES_NEWEST_FIRST = [
  "notifications",
  "perks_earned",
  "xp_events",
  "claim_events",
  "claims",
  "quests",
  "quest_generations",
  "risings",
  "installation_links",
  "webhook_deliveries",
  "discovery_cycle",
  "scan_slices",
  "graves",
  "sessions",
  "users",
];
/** Starts from an empty database and applies the first `count` migrations, in order. */
async function resetAndApply(count: number) {
  for (const t of TABLES_NEWEST_FIRST) await env.DB.exec(`DROP TABLE IF EXISTS ${t}`);
  for (const m of migrationFiles().slice(0, count)) for (const q of m.queries) await env.DB.prepare(q).run();
}

const insertUser = (githubId: number, avatarIndex: number) =>
  env.DB.prepare(
    "INSERT INTO users (github_id, login, name, avatar_index, timezone, created_at, last_seen_at) VALUES (?, 'ada', 'Ada', ?, 'UTC', 1, 1)",
  )
    .bind(githubId, avatarIndex)
    .run();

describe("0000_init migration", () => {
  it("creates users and sessions", async () => {
    const { results } = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('users', 'sessions') ORDER BY name",
    ).all<{ name: string }>();
    expect(results.map((r) => r.name)).toEqual(["sessions", "users"]);
  });

  it("enforces a unique github_id", async () => {
    await insertUser(1001, 3);
    await expect(insertUser(1001, 4)).rejects.toThrow();
  });

  it("rejects avatar_index outside 0..24 and accepts the bounds", async () => {
    await expect(insertUser(2001, 25)).rejects.toThrow();
    await expect(insertUser(2002, -1)).rejects.toThrow();
    await insertUser(2003, 0);
    await insertUser(2004, 24);
  });

  it("deletes a user's sessions with the user", async () => {
    await insertUser(3001, 5);
    const user = await env.DB.prepare(
      "SELECT id FROM users WHERE github_id = 3001",
    ).first<{ id: number }>();
    await env.DB.prepare(
      "INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES ('h1', ?, 1, 2)",
    )
      .bind(user!.id)
      .run();
    await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(user!.id).run();
    const left = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM sessions WHERE id = 'h1'",
    ).first<{ n: number }>();
    expect(left?.n).toBe(0);
  });
});

describe("0001_graves migration", () => {
  const insertGrave = (id: string, repoId: number, status: string, score: number | null, buriedBy: number | null = null) =>
    env.DB.prepare(
      "INSERT INTO graves (id, github_repo_id, owner, name, language, default_branch, stars, created_year, pushed_at, open_issues_count, status, score, buried_by_user_id, last_activity_at, discovered_at) VALUES (?, ?, 'o', 'n', 'Go', 'main', 10, 2020, 1, 1, ?, ?, ?, 1, 1)",
    )
      .bind(id, repoId, status, score, buriedBy)
      .run();

  it("creates the three tables and the indexes", async () => {
    const { results } = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE name IN ('graves','scan_slices','discovery_cycle','graves_active_order','graves_github_repo_id_unique','scan_slices_state') ORDER BY name",
    ).all<{ name: string }>();
    expect(results.map((r) => r.name)).toEqual([
      "discovery_cycle",
      "graves",
      "graves_active_order",
      "graves_github_repo_id_unique",
      "scan_slices",
      "scan_slices_state",
    ]);
  });

  it("keeps users and sessions rows unchanged when applied on top of 0000", async () => {
    // Fresh in-memory DB: apply 0000 alone, seed, then apply the rest and compare.
    const { env: e } = await import("cloudflare:workers");
    const all = e.TEST_MIGRATIONS as { name: string; queries: string[] }[];
    const db = e.DB;
    for (const t of TABLES_NEWEST_FIRST) await db.exec(`DROP TABLE IF EXISTS ${t}`);
    const run = async (m: { queries: string[] }) => {
      for (const q of m.queries) await db.prepare(q).run();
    };
    await run(all.find((m) => m.name.startsWith("0000"))!);
    await insertUser(9001, 7);
    await db.exec("INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES ('keep', 1, 5, 6)");
    const snapshot = async () => ({
      users: (await db.prepare("SELECT * FROM users ORDER BY id").all()).results,
      sessions: (await db.prepare("SELECT * FROM sessions ORDER BY id").all()).results,
    });
    const before = await snapshot();
    expect(before.users).toHaveLength(1);
    await run(all.find((m) => m.name.startsWith("0001"))!);
    expect(await snapshot()).toEqual(before);
  });

  it("rejects a bad status and scores outside 0..100", async () => {
    await expect(insertGrave("a--bad", 1, "haunted", 10)).rejects.toThrow();
    await expect(insertGrave("a--high", 2, "active", 101)).rejects.toThrow();
    await expect(insertGrave("a--low", 3, "active", -1)).rejects.toThrow();
    await insertGrave("a--null", 4, "pending", null);
    await insertGrave("a--zero", 5, "active", 0);
    await insertGrave("a--top", 6, "revived", 100);
  });

  it("enforces a unique github_repo_id", async () => {
    await insertGrave("u--one", 777, "active", 10);
    await expect(insertGrave("u--two", 777, "active", 10)).rejects.toThrow();
  });

  it("rejects a bad slice state and a second discovery_cycle row", async () => {
    await expect(
      env.DB.prepare("INSERT INTO scan_slices (id, query, state) VALUES ('s1', 'q', 'paused')").run(),
    ).rejects.toThrow();
    await env.DB.prepare("INSERT INTO scan_slices (id, query) VALUES ('s2', 'q')").run();
    const slice = await env.DB.prepare("SELECT page, state FROM scan_slices WHERE id = 's2'").first();
    expect(slice).toEqual({ page: 1, state: "todo" });
    await env.DB.prepare("INSERT INTO discovery_cycle (id, started_at) VALUES (1, 1)").run();
    await expect(env.DB.prepare("INSERT INTO discovery_cycle (id, started_at) VALUES (2, 1)").run()).rejects.toThrow();
  });

  it("keeps the grave and clears buried_by_user_id when the user is deleted", async () => {
    await insertUser(8001, 1);
    const user = await env.DB.prepare("SELECT id FROM users WHERE github_id = 8001").first<{ id: number }>();
    await insertGrave("b--buried", 8001, "active", 50, user!.id);
    await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(user!.id).run();
    const grave = await env.DB.prepare("SELECT id, buried_by_user_id FROM graves WHERE id = 'b--buried'").first();
    expect(grave).toEqual({ id: "b--buried", buried_by_user_id: null });
  });
});

describe("0002_quests migration", () => {
  const run = (sql: string, ...binds: unknown[]) => env.DB.prepare(sql).bind(...binds).run();
  const first = <T>(sql: string, ...binds: unknown[]) => env.DB.prepare(sql).bind(...binds).first<T>();
  const count = async (sql: string, ...binds: unknown[]) => (await first<{ n: number }>(sql, ...binds))!.n;

  const addUser = async (githubId: number) => {
    await run(
      "INSERT INTO users (github_id, login, name, avatar_index, timezone, created_at, last_seen_at) VALUES (?, 'ada', 'Ada', 1, 'UTC', 1, 1)",
      githubId,
    );
    return (await first<{ id: number }>("SELECT id FROM users WHERE github_id = ?", githubId))!.id;
  };
  const addGrave = (id: string, repoId: number) =>
    run(
      "INSERT INTO graves (id, github_repo_id, owner, name, language, default_branch, stars, created_year, pushed_at, open_issues_count, status, last_activity_at, discovered_at) VALUES (?, ?, 'o', 'n', 'Go', 'main', 1, 2020, 1, 1, 'active', 1, 1)",
      id,
      repoId,
    );
  const addQuest = async (graveId: string, identity: string, type = "ci_green") => {
    await run("INSERT INTO quests (grave_id, type, identity, params, created_at) VALUES (?, ?, ?, '{}', 1)", graveId, type, identity);
    return (await first<{ id: number }>("SELECT id FROM quests WHERE grave_id = ? AND identity = ?", graveId, identity))!.id;
  };
  const addClaim = async (questId: number, userId: number, status = "in_progress") => {
    await run("INSERT INTO claims (quest_id, user_id, status, claimed_at) VALUES (?, ?, ?, 1)", questId, userId, status);
    return (await first<{ id: number }>("SELECT id FROM claims WHERE quest_id = ? AND user_id = ?", questId, userId))!.id;
  };

  it("keeps existing users, sessions and graves unchanged when applied on top of 0000 and 0001", async () => {
    await resetAndApply(2);
    const userId = await addUser(5001);
    await run("INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES ('keep', ?, 5, 6)", userId);
    await addGrave("k--grave", 5002);
    const snapshot = async () => ({
      users: (await env.DB.prepare("SELECT id, github_id, login, name, avatar_index, timezone, created_at, last_seen_at FROM users").all()).results,
      sessions: (await env.DB.prepare("SELECT * FROM sessions").all()).results,
      graves: (await env.DB.prepare("SELECT * FROM graves").all()).results,
    });
    const before = await snapshot();
    expect(before.graves).toHaveLength(1);
    const m = migrationFiles().find((f) => f.name.startsWith("0002"))!;
    for (const q of m.queries) await env.DB.prepare(q).run();
    expect(await snapshot()).toEqual(before);
    expect(await first("SELECT last_check_at FROM users WHERE id = ?", userId)).toEqual({ last_check_at: null });
  });

  it("creates the six tables, the generation table and their indexes", async () => {
    await resetAndApply(3);
    const { results } = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('quests','quest_generations','claims','claim_events','risings','installation_links','webhook_deliveries') ORDER BY name",
    ).all<{ name: string }>();
    expect(results.map((r) => r.name)).toEqual([
      "claim_events",
      "claims",
      "installation_links",
      "quest_generations",
      "quests",
      "risings",
      "webhook_deliveries",
    ]);
  });

  it("rejects a bad quest type, claim status, event kind and rising kind", async () => {
    await resetAndApply(3);
    const userId = await addUser(6001);
    await addGrave("c--grave", 6002);
    await expect(addQuest("c--grave", "code_search", "code_search")).rejects.toThrow();
    const questId = await addQuest("c--grave", "ci_green");
    await expect(addClaim(questId, userId, "done")).rejects.toThrow();
    for (const status of ["in_progress", "verified", "abandoned"]) {
      await run("DELETE FROM claims");
      await addClaim(questId, userId, status);
    }
    const claimId = (await first<{ id: number }>("SELECT id FROM claims"))!.id;
    await expect(run("INSERT INTO claim_events (claim_id, at, kind, text) VALUES (?, 1, 'shout', 'x')", claimId)).rejects.toThrow();
    for (const kind of ["command", "pass", "fail", "info"]) {
      await run("INSERT INTO claim_events (claim_id, at, kind, text) VALUES (?, 1, ?, 'x')", claimId, kind);
    }
    await expect(
      run("INSERT INTO risings (grave_id, user_id, kind, tier_at_rising, risen_at) VALUES ('c--grave', ?, 'ghost', 'banshee', 1)", userId),
    ).rejects.toThrow();
    await run("INSERT INTO risings (grave_id, user_id, kind, tier_at_rising, risen_at) VALUES ('c--grave', ?, 'fork', 'banshee', 1)", userId);
  });

  it("enforces the unique pairs, installation id and delivery id", async () => {
    await resetAndApply(3);
    const ada = await addUser(7001);
    const bob = await addUser(7002);
    await addGrave("u--grave", 7003);
    const questId = await addQuest("u--grave", "ci_green");
    await expect(addQuest("u--grave", "ci_green")).rejects.toThrow();
    await addClaim(questId, ada);
    await expect(addClaim(questId, ada)).rejects.toThrow();
    await addClaim(questId, bob);

    const rise = (userId: number) =>
      run("INSERT INTO risings (grave_id, user_id, kind, tier_at_rising, risen_at) VALUES ('u--grave', ?, 'merged', 'whisper', 1)", userId);
    await rise(ada);
    await expect(rise(ada)).rejects.toThrow();
    await rise(bob);

    const link = (id: number, userId: number) =>
      run("INSERT INTO installation_links (installation_id, user_id, account_login, linked_at) VALUES (?, ?, 'ada', 1)", id, userId);
    await link(11, ada);
    await expect(link(11, bob)).rejects.toThrow();

    await run("INSERT INTO webhook_deliveries (id, received_at) VALUES ('guid-1', 1)");
    await expect(run("INSERT INTO webhook_deliveries (id, received_at) VALUES ('guid-1', 2)")).rejects.toThrow();
  });

  it("deletes a user's claims, risings and installation links with the user, and leaves other souls alone", async () => {
    await resetAndApply(3);
    const ada = await addUser(8101);
    const bob = await addUser(8102);
    await addGrave("d--grave", 8103);
    const questId = await addQuest("d--grave", "ci_green");
    const adaClaim = await addClaim(questId, ada);
    await addClaim(questId, bob);
    await run("INSERT INTO claim_events (claim_id, at, kind, text) VALUES (?, 1, 'info', 'x')", adaClaim);
    await run("INSERT INTO risings (grave_id, user_id, kind, tier_at_rising, risen_at) VALUES ('d--grave', ?, 'merged', 'whisper', 1)", ada);
    await run("INSERT INTO installation_links (installation_id, user_id, account_login, linked_at) VALUES (21, ?, 'ada', 1)", ada);

    await run("DELETE FROM users WHERE id = ?", ada);
    expect(await count("SELECT COUNT(*) AS n FROM claims WHERE user_id = ?", ada)).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM claim_events")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM risings")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM installation_links")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM claims WHERE user_id = ?", bob)).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM quests")).toBe(1);
  });

  it("deletes a claim's events with the claim, and a grave's quests, generation record and risings with the grave", async () => {
    await resetAndApply(3);
    const ada = await addUser(8201);
    await addGrave("g--grave", 8202);
    const questId = await addQuest("g--grave", "ci_green");
    const claimId = await addClaim(questId, ada);
    await run("INSERT INTO claim_events (claim_id, at, kind, text) VALUES (?, 1, 'info', 'x')", claimId);
    await run("DELETE FROM claims WHERE id = ?", claimId);
    expect(await count("SELECT COUNT(*) AS n FROM claim_events")).toBe(0);

    await addClaim(questId, ada);
    await run("INSERT INTO quest_generations (grave_id, generated_at) VALUES ('g--grave', 1)");
    await run("INSERT INTO risings (grave_id, user_id, kind, tier_at_rising, risen_at) VALUES ('g--grave', ?, 'merged', 'whisper', 1)", ada);
    await run("DELETE FROM graves WHERE id = 'g--grave'");
    expect(await count("SELECT COUNT(*) AS n FROM quests")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM claims")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM quest_generations")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM risings")).toBe(0);
  });
});
