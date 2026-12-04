import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import app, { createApp } from "./index";

describe("Worker app", () => {
  it("GET /api/health returns 200 {ok:true}", async () => {
    const res = await app.request("/api/health", {}, env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("answers an unknown /api path with a JSON 404", async () => {
    const res = await app.request("/api/nope", {}, env);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      error: { code: "not_found", message: "Not found." },
    });
  });

  it("answers an unhandled throw with a JSON 500 that leaks nothing", async () => {
    // A throwing route on a fresh app, so the real onError handler is what answers.
    const boomApp = createApp((a) =>
      a.get("/api/boom", () => {
        throw new Error("secret-token-123 at /home/knox/stack");
      }),
    );
    const res = await boomApp.request("/api/boom", {}, env);
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({
      error: { code: "internal_error", message: "Something went wrong." },
    });
    expect(text).not.toContain("secret-token-123");
    expect(text).not.toContain("/home/knox");
  });

  it("allows the dev frontend origin with credentials in development only", async () => {
    const dev = await app.request(
      "/api/health",
      { headers: { Origin: "http://localhost:3000" } },
      { ...env, ENVIRONMENT: "development" },
    );
    expect(dev.headers.get("access-control-allow-origin")).toBe(
      "http://localhost:3000",
    );
    expect(dev.headers.get("access-control-allow-credentials")).toBe("true");

    const prod = await app.request(
      "/api/health",
      { headers: { Origin: "http://localhost:3000" } },
      { ...env, ENVIRONMENT: "production" },
    );
    expect(prod.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("uses FRONTEND_ORIGIN for CORS in development", async () => {
    const res = await app.request(
      "/api/health",
      { headers: { Origin: "http://localhost:4000" } },
      {
        ...env,
        ENVIRONMENT: "development",
        FRONTEND_ORIGIN: "http://localhost:4000",
      },
    );
    expect(res.headers.get("access-control-allow-origin")).toBe(
      "http://localhost:4000",
    );
  });

  it("R7: adds no CORS allow-origin in development when FRONTEND_ORIGIN is unset", async () => {
    for (const unset of [undefined, ""]) {
      const res = await app.request(
        "/api/health",
        { headers: { Origin: "http://localhost:3000" } },
        { ...env, ENVIRONMENT: "development", FRONTEND_ORIGIN: unset },
      );
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
    }
  });
});
