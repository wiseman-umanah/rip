import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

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
    const tables = ["discovery_cycle", "scan_slices", "graves", "sessions", "users"];
    for (const t of tables) await db.exec(`DROP TABLE IF EXISTS ${t}`);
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
