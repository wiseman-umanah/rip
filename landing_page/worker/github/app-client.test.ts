import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { resolveCredentials, type Bindings } from "../env";
import { createMockFetch, headerOf, json } from "../test/mock-fetch";
import { getInstallationToken, INSTALL_TOKEN_KEY, signAppJwt } from "./app-client";

const NOW = new Date("2026-12-04T12:00:00Z");
const now = () => NOW;

async function testKey() {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const b64 = btoa(String.fromCharCode(...der)).match(/.{1,64}/g)!.join("\n");
  return { pem: `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----`, publicKey: pair.publicKey };
}

const fromB64Url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

beforeEach(async () => {
  await env.CACHE.delete(INSTALL_TOKEN_KEY);
});

describe("signAppJwt", () => {
  it("signs RS256 with iat 60 s back and exp within 10 minutes of iat", async () => {
    const { pem, publicKey } = await testKey();
    const jwt = await signAppJwt("12345", pem, now);
    expect(jwt.ok).toBe(true);
    if (!jwt.ok) return;
    const [h, p, s] = jwt.value.split(".") as [string, string, string];
    expect(JSON.parse(new TextDecoder().decode(fromB64Url(h)))).toEqual({ alg: "RS256", typ: "JWT" });
    const claims = JSON.parse(new TextDecoder().decode(fromB64Url(p)));
    const nowSec = Math.floor(NOW.getTime() / 1000);
    expect(claims.iss).toBe("12345");
    expect(claims.iat).toBe(nowSec - 60);
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
    const valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      publicKey,
      fromB64Url(s),
      new TextEncoder().encode(`${h}.${p}`),
    );
    expect(valid).toBe(true);
  });

  it("returns a typed failure with no key text when the key cannot be imported", async () => {
    const bad = "-----BEGIN PRIVATE KEY-----\nbm90LWEta2V5\n-----END PRIVATE KEY-----";
    const jwt = await signAppJwt("1", bad, now);
    expect(jwt).toEqual({ ok: false, reason: "github_error" });
    expect(JSON.stringify(jwt)).not.toContain("bm90LWEta2V5");
  });
});

describe("getInstallationToken", () => {
  it("exchanges the JWT, caches the token and reuses it without signing again", async () => {
    const { pem } = await testKey();
    const creds = { kind: "app" as const, appId: "1", privateKeyPem: pem, installationId: "99" };
    const expiresAt = new Date(NOW.getTime() + 3600_000).toISOString();
    const mock = createMockFetch([
      { match: "/app/installations/99/access_tokens", respond: json({ token: "ghs_1_abc", expires_at: expiresAt }, 201) },
    ]);
    const first = await getInstallationToken(env.CACHE, creds, now, { fetch: mock });
    expect(first).toEqual({ ok: true, value: "ghs_1_abc" });
    expect(headerOf(mock.calls[0]!.init, "authorization")).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    expect(await env.CACHE.get(INSTALL_TOKEN_KEY)).toBe("ghs_1_abc");

    const second = await getInstallationToken(env.CACHE, creds, now, { fetch: mock });
    expect(second).toEqual({ ok: true, value: "ghs_1_abc" });
    expect(mock.calls).toHaveLength(1);
  });

  it("uses the personal token as is, with no request", async () => {
    const mock = createMockFetch([]);
    const result = await getInstallationToken(env.CACHE, { kind: "fallback", token: "pat" }, now, { fetch: mock });
    expect(result).toEqual({ ok: true, value: "pat" });
    expect(mock.calls).toHaveLength(0);
  });

  it("fails typed on a bad exchange without the body", async () => {
    const { pem } = await testKey();
    const creds = { kind: "app" as const, appId: "1", privateKeyPem: pem, installationId: "99" };
    const mock = createMockFetch([{ match: "access_tokens", respond: json({ message: "secret-detail" }, 401) }]);
    const result = await getInstallationToken(env.CACHE, creds, now, { fetch: mock });
    expect(result).toEqual({ ok: false, reason: "http" });
  });

  it("reports budget exhaustion", async () => {
    const result = await getInstallationToken(
      env.CACHE,
      { kind: "app", appId: "1", privateKeyPem: "x", installationId: "1" },
      now,
      { charge: () => false },
    );
    expect(result).toEqual({ ok: false, reason: "budget" });
  });
});

describe("resolveCredentials", () => {
  const base = { DB: env.DB, CACHE: env.CACHE, GITHUB_CLIENT_ID: "a", GITHUB_CLIENT_SECRET: "b" } as Bindings;
  const app = {
    GITHUB_APP_ID: "1",
    GITHUB_APP_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----",
    GITHUB_APP_INSTALLATION_ID: "42",
  };

  it("prefers the app set over the personal token", () => {
    expect(resolveCredentials({ ...base, ...app, GITHUB_TOKEN: "pat" })?.kind).toBe("app");
  });
  it("falls back to the personal token, in any environment", () => {
    expect(resolveCredentials({ ...base, GITHUB_TOKEN: "pat", ENVIRONMENT: "production" })).toEqual({
      kind: "fallback",
      token: "pat",
    });
  });
  it("returns null with nothing, or with a PKCS#1 key and no token", () => {
    expect(resolveCredentials(base)).toBeNull();
    expect(
      resolveCredentials({ ...base, ...app, GITHUB_APP_PRIVATE_KEY: "-----BEGIN RSA PRIVATE KEY-----\nx" }),
    ).toBeNull();
  });
  it("accepts a key whose newlines arrive as a literal backslash-n", () => {
    const creds = resolveCredentials({ ...base, ...app, GITHUB_APP_PRIVATE_KEY: app.GITHUB_APP_PRIVATE_KEY.replace(/\n/g, "\\n") });
    expect(creds?.kind === "app" && creds.privateKeyPem.includes("\n")).toBe(true);
  });
});
