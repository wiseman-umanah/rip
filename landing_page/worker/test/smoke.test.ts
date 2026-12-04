import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

describe("worker test project", () => {
  it("runs inside the Workers runtime with the D1 and KV bindings", async () => {
    expect(env.DB).toBeDefined();
    expect(env.CACHE).toBeDefined();
    const row = await env.DB.prepare("SELECT 1 AS one").first<{
      one: number;
    }>();
    expect(row?.one).toBe(1);
  });
});
