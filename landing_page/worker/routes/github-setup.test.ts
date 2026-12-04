import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installationLinks } from "../db/schema";
import type { Bindings } from "../env";
import app from "../index";
import { sessionCookieName } from "../lib/cookies";
import { validateReturnPath } from "../lib/return-path";
import { createSession } from "../lib/sessions";
import { createMockFetch, json } from "../test/mock-fetch";
import { NOW, db, resetScanTables } from "../test/scan-fixtures";
import { soul } from "../test/verify-fixtures";

let appEnv: Bindings;

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const der = new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer);
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----`;
  appEnv = Object.create(env, {
    GITHUB_APP_ID: { value: "123" },
    GITHUB_APP_PRIVATE_KEY: { value: pem },
    GITHUB_APP_INSTALLATION_ID: { value: "1" },
  }) as Bindings;
});

beforeEach(async () => {
  await resetScanTables();
  await env.DB.exec("DELETE FROM installation_links");
});
afterEach(() => vi.unstubAllGlobals());

async function signedIn(githubId = 1001) {
  const user = await soul("ada-demo", githubId);
  return { user, cookie: `${sessionCookieName(env)}=${await createSession(db(), user.id)}` };
}

function githubSays(account: unknown, status = 200) {
  const mock = createMockFetch([{ match: "/app/installations/", respond: () => json({ account }, status) }]);
  vi.stubGlobal("fetch", mock);
  return mock;
}

const setup = (qs: string, cookie?: string, bindings: Bindings = appEnv) =>
  app.request(`/api/github/setup${qs}`, { headers: cookie ? { Cookie: cookie } : {} }, bindings);
const location = (res: Response) => res.headers.get("Location") ?? "";

describe("GET /api/github/setup", () => {
  it("links the installation when GitHub says the signed-in soul's own user account owns it", async () => {
    const { user, cookie } = await signedIn();
    const mock = githubSays({ id: 1001, login: "ada-demo", type: "User" });
    const res = await setup("?installation_id=555&setup_action=install&state=hollow-oak--kanban", cookie);
    expect(res.status).toBe(302);
    expect(location(res)).toBe("http://localhost:3000/graveyard?grave=hollow-oak--kanban&install=linked");
    const links = await db().select().from(installationLinks);
    expect(links).toEqual([expect.objectContaining({ installationId: 555, userId: user.id })]);
    // GitHub was asked as the app, with a JWT.
    expect(String(mock.calls[0]?.url)).toContain("/app/installations/555");
  });

  it("refuses another account's installation, and an organisation's, linking nothing", async () => {
    const { cookie } = await signedIn();
    githubSays({ id: 9999, login: "mallory", type: "User" });
    expect(location(await setup("?installation_id=555", cookie))).toContain("install=denied");
    githubSays({ id: 1001, login: "ada-demo", type: "Organization" });
    expect(location(await setup("?installation_id=555", cookie))).toContain("install=denied");
    expect(await db().select().from(installationLinks)).toHaveLength(0);
  });

  it("won't move an installation already linked to another soul", async () => {
    const other = await soul("other", 2002);
    await db().insert(installationLinks).values({ installationId: 555, userId: other.id, accountLogin: "other", linkedAt: NOW });
    const { cookie } = await signedIn();
    githubSays({ id: 1001, login: "ada-demo", type: "User" });
    expect(location(await setup("?installation_id=555", cookie))).toContain("install=denied");
    const [link] = await db().select().from(installationLinks);
    expect(link!.userId).toBe(other.id);
  });

  it("sends a signed-out visitor to sign in, with the setup address as a return path that validates", async () => {
    const res = await setup("?installation_id=555&state=hollow-oak--kanban");
    expect(res.status).toBe(302);
    const target = new URL(location(res), "http://localhost");
    expect(target.pathname).toBe("/api/auth/login");
    const back = target.searchParams.get("return")!;
    expect(back).toBe("/api/github/setup?installation_id=555&state=hollow-oak--kanban");
    expect(validateReturnPath(back)).toBe(back);
  });

  it("answers 400 for a missing or invalid installation id", async () => {
    expect((await setup("")).status).toBe(400);
    expect((await setup("?installation_id=-3")).status).toBe(400);
    expect((await setup("?installation_id=abc")).status).toBe(400);
  });

  it("drops a state that isn't a grave id", async () => {
    const { cookie } = await signedIn();
    githubSays({ id: 1001, login: "ada-demo", type: "User" });
    expect(location(await setup("?installation_id=555&state=//evil.example", cookie))).toBe("http://localhost:3000/graveyard?install=linked");
  });

  it("reports unavailable when GitHub fails, or when only GITHUB_TOKEN is configured", async () => {
    const { cookie } = await signedIn();
    githubSays({}, 500);
    expect(location(await setup("?installation_id=555", cookie))).toContain("install=unavailable");
    const tokenOnly = Object.create(env, { GITHUB_TOKEN: { value: "pat" } }) as Bindings;
    expect(location(await setup("?installation_id=555", cookie, tokenOnly))).toContain("install=unavailable");
    expect(await db().select().from(installationLinks)).toHaveLength(0);
  });
});

describe("return path for the setup flow", () => {
  it("accepts only the exact setup shape", () => {
    expect(validateReturnPath("/api/github/setup?installation_id=12")).toBe("/api/github/setup?installation_id=12");
    for (const bad of [
      "/api/github/setup?installation_id=0",
      "/api/github/setup?installation_id=12&state=//evil",
      "/api/github/setup?installation_id=12&next=https://evil.example",
      "/api/github/setupx?installation_id=12",
      "https://evil.example/api/github/setup?installation_id=12",
    ]) {
      expect(validateReturnPath(bad)).toBe("/graveyard");
    }
  });
});
