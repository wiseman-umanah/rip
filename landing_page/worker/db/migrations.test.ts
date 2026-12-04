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
