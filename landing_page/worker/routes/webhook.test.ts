import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claims, installationLinks, webhookDeliveries } from "../db/schema";
import type { Bindings } from "../env";
import { signBody } from "../github/webhook-signature";
import app from "../index";
import { createMockFetch } from "../test/mock-fetch";
import { NOW, db, resetScanTables } from "../test/scan-fixtures";
import { claimQuests, seedGraveWithQuests, soul } from "../test/verify-fixtures";

const SECRET = "test-webhook-secret";
const withSecret = Object.create(env, { GITHUB_WEBHOOK_SECRET: { value: SECRET } }) as Bindings;
const FORK = { owner: "ada-demo", name: "kanban" };

beforeEach(async () => {
  await resetScanTables();
  await env.DB.exec("DELETE FROM webhook_deliveries");
  await env.DB.exec("DELETE FROM installation_links");
  // No credentials in these bindings, so the after-response verification ends at once without fetching.
  vi.stubGlobal("fetch", createMockFetch([]));
});
afterEach(() => vi.unstubAllGlobals());

let n = 0;
async function deliver(event: string, payload: unknown, opts: { secret?: string; signature?: string | null; delivery?: string; bindings?: Bindings; tamper?: boolean } = {}) {
  n += 1;
  const body = JSON.stringify(payload);
  const sig = opts.signature === null ? undefined : (opts.signature ?? (await signBody(body, opts.secret ?? SECRET)));
  const headers: Record<string, string> = { "X-GitHub-Event": event, "X-GitHub-Delivery": opts.delivery ?? `d-${n}`, "Content-Type": "application/json" };
  if (sig) headers["X-Hub-Signature-256"] = sig;
  return app.request("/api/github/webhook", { method: "POST", headers, body: opts.tamper ? body.replace("ada", "eve") : body }, opts.bindings ?? withSecret);
}

async function setup(link = true) {
  const { grave, ids } = await seedGraveWithQuests(["ci", "bump"]);
  const user = await soul();
  const rows = await claimQuests(user.id, [ids.ci!, ids.bump!], FORK);
  if (link) await db().insert(installationLinks).values({ installationId: 555, userId: user.id, accountLogin: "ada-demo", linkedAt: NOW });
  return { grave, user, rows };
}

const push = (owner = "ada-demo", name = "kanban", installation: number | null = 555) => ({
  ref: "refs/heads/resurrect/kanban",
  repository: { name, owner: { login: owner } },
  ...(installation ? { installation: { id: installation } } : {}),
});
const dueFlags = async () => (await db().select().from(claims).orderBy(claims.id)).map((c) => c.due);

describe("POST /api/github/webhook: signature", () => {
  it("accepts a correctly signed delivery and marks the linked soul's fork claims due", async () => {
    await setup();
    const res = await deliver("push", push());
    expect(res.status).toBe(200);
    expect(await dueFlags()).toEqual([true, true]);
  });

  it("refuses a missing, malformed or wrong signature with 401 and writes nothing", async () => {
    await setup();
    expect((await deliver("push", push(), { signature: null })).status).toBe(401);
    expect((await deliver("push", push(), { signature: "sha256=zz" })).status).toBe(401);
    expect((await deliver("push", push(), { secret: "another-secret" })).status).toBe(401);
    expect((await deliver("push", push(), { tamper: true })).status).toBe(401);
    expect(await db().select().from(webhookDeliveries)).toHaveLength(0);
    expect(await dueFlags()).toEqual([false, false]);
  });

  it("answers 503 when no secret is configured, and 413 for an oversized delivery", async () => {
    expect((await deliver("push", push(), { bindings: env })).status).toBe(503);
    const res = await app.request(
      "/api/github/webhook",
      { method: "POST", headers: { "Content-Length": String(2 * 1024 * 1024), "X-GitHub-Event": "push" }, body: "{}" },
      withSecret,
    );
    expect(res.status).toBe(413);
  });

  it("does nothing for a delivery id it has already seen", async () => {
    await setup();
    await deliver("push", push(), { delivery: "same" });
    await db().update(claims).set({ due: false });
    const again = await deliver("push", push(), { delivery: "same" });
    expect(again.status).toBe(200);
    expect(((await again.json()) as { duplicate?: boolean }).duplicate).toBe(true);
    expect(await dueFlags()).toEqual([false, false]);
  });

  it("answers 405 to anything but POST", async () => {
    expect((await app.request("/api/github/webhook", {}, withSecret)).status).toBe(405);
  });
});

describe("POST /api/github/webhook: events", () => {
  it("ignores activity on a fork whose soul never linked that installation", async () => {
    await setup(false);
    await deliver("push", push());
    expect(await dueFlags()).toEqual([false, false]);
  });

  it("ignores activity on another repository, and an unhandled event gets 202", async () => {
    await setup();
    await deliver("check_suite", push("ada-demo", "other-repo"));
    expect(await dueFlags()).toEqual([false, false]);
    expect((await deliver("star", { action: "created" })).status).toBe(202);
  });

  it("marks claims due for check_suite, check_run and workflow_run on the fork", async () => {
    for (const event of ["check_suite", "check_run", "workflow_run"]) {
      await resetScanTables();
      await env.DB.exec("DELETE FROM installation_links");
      await setup();
      await deliver(event, push());
      expect(await dueFlags()).toEqual([true, true]);
    }
  });

  it("marks the soul's claims due on a pull request from their fork to the upstream, verified ones too", async () => {
    const { rows } = await setup(false);
    await db().update(claims).set({ status: "verified", verifiedAt: NOW }).where(eq(claims.id, rows[0]!.id));
    await deliver("pull_request", {
      action: "closed",
      repository: { name: "kanban", owner: { login: "hollow-oak" } },
      pull_request: { head: { repo: { full_name: "ada-demo/kanban" } } },
    });
    expect(await dueFlags()).toEqual([true, true]);
  });

  it("forgets a deleted installation and never creates a link from a webhook", async () => {
    await setup();
    await deliver("installation", { action: "deleted", installation: { id: 555 } });
    expect(await db().select().from(installationLinks)).toHaveLength(0);
    await deliver("installation", { action: "created", installation: { id: 777 } });
    expect(await db().select().from(installationLinks)).toHaveLength(0);
  });

  it("marks the linked soul's claims due when the installation changes", async () => {
    await setup();
    await deliver("installation_repositories", { action: "added", installation: { id: 555 } });
    expect(await dueFlags()).toEqual([true, true]);
  });

  it("answers 400 for a handled event with an unexpected payload", async () => {
    expect((await deliver("push", { nope: true })).status).toBe(400);
  });
});
