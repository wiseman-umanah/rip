import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { GRAVE_ID_MAX_LENGTH, GRAVE_ID_PATTERN } from "../../shared/grave-id";
import { getDb } from "../db/client";
import { installationLinks } from "../db/schema";
import { devFrontendOrigin, resolveCredentials, type AppEnv } from "../env";
import { signAppJwt } from "../github/app-client";
import { optionalSoul } from "../middleware/require-soul";

export const githubSetup = new Hono<AppEnv>();

const InstallationSchema = z.object({
  account: z.object({ id: z.number().int(), login: z.string(), type: z.string() }),
});

const validGrave = (state: string | undefined): string | null =>
  state && state.length <= GRAVE_ID_MAX_LENGTH && GRAVE_ID_PATTERN.test(state) ? state : null;

/** The path the setup flow ends on, plus the dev frontend's origin in development (as sign-in does). */
function landing(env: AppEnv["Bindings"], graveId: string | null, result: "linked" | "denied" | "unavailable"): string {
  const path = graveId ? `/graveyard?grave=${graveId}&install=${result}` : `/graveyard?install=${result}`;
  return `${devFrontendOrigin(env) ?? ""}${path}`;
}

/**
 * Where GitHub sends a soul after they install the app on their fork. The `installation_id` in the
 * address is never trusted by itself: GitHub is asked, as the app, who owns that installation, and it is
 * linked only when the owner is a user account and is the signed-in soul. Nothing is written before that.
 */
githubSetup.get("/github/setup", async (c) => {
  const id = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER).safeParse(c.req.query("installation_id"));
  if (!id.success) return c.text("Missing installation.", 400);
  const graveId = validGrave(c.req.query("state"));

  const soul = await optionalSoul(c);
  if (!soul) {
    // Sign in first, then come back here to finish (the return path validator allows exactly this shape).
    const back = `/api/github/setup?installation_id=${id.data}${graveId ? `&state=${graveId}` : ""}`;
    return c.redirect(`/api/auth/login?return=${encodeURIComponent(back)}`, 302);
  }

  const creds = resolveCredentials(c.env);
  if (!creds || creds.kind !== "app") return c.redirect(landing(c.env, graveId, "unavailable"), 302);

  const jwt = await signAppJwt(creds.appId, creds.privateKeyPem, () => new Date());
  if (!jwt.ok) return c.redirect(landing(c.env, graveId, "unavailable"), 302);
  let account: z.infer<typeof InstallationSchema>["account"];
  try {
    const res = await fetch(`https://api.github.com/app/installations/${id.data}`, {
      headers: {
        Authorization: `Bearer ${jwt.value}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "revenant",
      },
    });
    if (res.status === 404) return c.redirect(landing(c.env, graveId, "denied"), 302);
    if (!res.ok) return c.redirect(landing(c.env, graveId, "unavailable"), 302);
    const parsed = InstallationSchema.safeParse(await res.json());
    if (!parsed.success) return c.redirect(landing(c.env, graveId, "unavailable"), 302);
    account = parsed.data.account;
  } catch {
    return c.redirect(landing(c.env, graveId, "unavailable"), 302);
  }

  if (account.type !== "User" || account.id !== soul.githubId) {
    return c.redirect(landing(c.env, graveId, "denied"), 302);
  }

  const db = getDb(c.env.DB);
  const [existing] = await db.select().from(installationLinks).where(eq(installationLinks.installationId, id.data)).limit(1);
  if (existing && existing.userId !== soul.id) return c.redirect(landing(c.env, graveId, "denied"), 302);
  if (!existing) {
    await db
      .insert(installationLinks)
      .values({ installationId: id.data, userId: soul.id, accountLogin: account.login, linkedAt: new Date() })
      .onConflictDoNothing();
  }
  return c.redirect(landing(c.env, graveId, "linked"), 302);
});
