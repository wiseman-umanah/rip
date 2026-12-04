import { env } from "cloudflare:workers";
import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import { MeResponseSchema } from "../../shared/me";
import app from "../index";
import { resetTables, signedInToken } from "../test/helpers";

beforeEach(resetTables);

const get = (token?: string) =>
  app.request(
    "/api/me",
    { headers: token ? { cookie: `revenant_session=${token}` } : {} },
    env,
  );

describe("GET /api/me", () => {
  it("is 401 JSON when signed out, and not cacheable", async () => {
    const res = await get();
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((await res.json()) as { error: { code: string } }).toMatchObject({
      error: { code: "unauthorized" },
    });
  });

  it("returns exactly id, login, name and avatarIndex when signed in", async () => {
    const { user, token } = await signedInToken();
    const res = await get(token);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body).toEqual({
      id: user.id,
      login: "ada-demo",
      name: "Ada Demo",
      avatarIndex: 7,
    });
    expect(MeResponseSchema.safeParse(body).success).toBe(true);
  });

  // Property 3 (Worker side)
  it("round-trips through the shared schema for any stored Soul", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 24 }),
        fc.string({ minLength: 1, maxLength: 30 }),
        fc.string({ minLength: 1, maxLength: 30 }),
        async (avatarIndex, login, name) => {
          await resetTables();
          const { user, token } = await signedInToken({
            avatarIndex,
            login,
            name,
          });
          const body = MeResponseSchema.parse(await (await get(token)).json());
          expect(body).toEqual({ id: user.id, login, name, avatarIndex });
        },
      ),
      { numRuns: 100 },
    );
  });
});
