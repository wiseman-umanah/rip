import { z } from "zod";

// Dev only: the Next dev server origin that sign-in returns to and CORS allows (R1, R2).
const DevFrontendOrigin = z
  .string()
  .regex(
    /^http:\/\/localhost:\d{1,5}$/,
    "must look like http://localhost:<port>",
  );

const VarsSchema = z.object({
  GITHUB_CLIENT_ID: z.string().min(1),
  GITHUB_CLIENT_SECRET: z.string().min(1),
  // Anything but "development" is treated as production (see isProduction), so any string is fine.
  ENVIRONMENT: z.string().optional(),
  FRONTEND_ORIGIN: DevFrontendOrigin.optional(),
});

export type AppVars = z.infer<typeof VarsSchema>;

/** Everything the Worker reads from Cloudflare: bindings plus variables. */
export interface Bindings {
  DB: D1Database;
  CACHE: KVNamespace;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  ENVIRONMENT?: string;
  FRONTEND_ORIGIN?: string;
  // Scanner credentials (phase 2). All optional: phase 1 routes never read them.
  GITHUB_APP_ID?: string;
  GITHUB_APP_PRIVATE_KEY?: string;
  GITHUB_APP_INSTALLATION_ID?: string;
  GITHUB_TOKEN?: string;
  /** Owner-only secret for POST /api/admin/scan. Unset means that route answers 404. */
  ADMIN_TOKEN?: string;
  // Quests (phase 3). Optional: without them the webhook route answers 404 and the install link is hidden.
  GITHUB_WEBHOOK_SECRET?: string;
  GITHUB_APP_SLUG?: string;
  // Launch (phase 5). Cloudflare rate limiting bindings; absent (tests, older configs) means no limit is applied.
  IP_LIMITER?: RateLimiter;
  SOUL_LIMITER?: RateLimiter;
}

/** The part of Cloudflare's rate limiting binding the Worker uses. */
export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export type AppEnv = {
  Bindings: Bindings;
};

export type ParsedEnv = { ok: true; vars: AppVars } | { ok: false };

// Parsed on first use, then remembered per env object. The failure case carries no detail
// on purpose: a message could end up naming (or hinting at) a secret value.
const memo = new WeakMap<object, ParsedEnv>();

export function parseEnv(env: Bindings): ParsedEnv {
  const cached = memo.get(env);
  if (cached) return cached;
  const result = VarsSchema.safeParse({
    GITHUB_CLIENT_ID: env.GITHUB_CLIENT_ID,
    GITHUB_CLIENT_SECRET: env.GITHUB_CLIENT_SECRET,
    ENVIRONMENT: env.ENVIRONMENT,
    // An empty string in .dev.vars means "not set".
    FRONTEND_ORIGIN: env.FRONTEND_ORIGIN || undefined,
  });
  const parsed: ParsedEnv = result.success
    ? { ok: true, vars: result.data }
    : { ok: false };
  memo.set(env, parsed);
  return parsed;
}

// Fail safe: a deploy that forgets or mistypes ENVIRONMENT still gets Secure, __Host- cookies.
// Only the exact value "development" (set in .dev.vars) turns the production behaviour off.
export const isProduction = (env: Pick<Bindings, "ENVIRONMENT">): boolean =>
  env.ENVIRONMENT !== "development";

export const isDevelopment = (env: Pick<Bindings, "ENVIRONMENT">): boolean =>
  env.ENVIRONMENT === "development";

/**
 * The dev frontend origin, only in development and only when FRONTEND_ORIGIN is explicitly set (R7).
 * Otherwise undefined: redirects stay same-origin and CORS adds nothing (plain `wrangler dev`).
 */
export function devFrontendOrigin(env: Bindings): string | undefined {
  if (!isDevelopment(env) || !env.FRONTEND_ORIGIN) return undefined;
  const parsed = DevFrontendOrigin.safeParse(env.FRONTEND_ORIGIN);
  return parsed.success ? parsed.data : undefined;
}

// ---- Scanner credentials (R1.5-R1.8) ----
// Checked when the first scanner operation starts, never when the Worker starts, so phase 1
// routes keep working with none of these set.

export type AppCredentials =
  | { kind: "app"; appId: string; privateKeyPem: string; installationId: string }
  | { kind: "fallback"; token: string };

const PKCS8_HEADER = "-----BEGIN PRIVATE KEY-----";

// A key pasted into .dev.vars or `wrangler secret put` often arrives with literal "\n" instead of newlines.
const normalizePem = (raw: string): string => (raw.includes("\n") ? raw : raw.replace(/\\n/g, "\n"));

const AppSetSchema = z.object({
  appId: z.string().trim().min(1),
  privateKeyPem: z.string().transform(normalizePem).pipe(z.string().includes(PKCS8_HEADER)),
  installationId: z.string().trim().regex(/^\d+$/),
});
const TokenSchema = z.string().trim().min(1);

/**
 * The GitHub App when its full set is present and well formed, otherwise the personal token
 * (accepted in every environment), otherwise null. App credentials win when both exist.
 */
export function resolveCredentials(env: Bindings): AppCredentials | null {
  const app = AppSetSchema.safeParse({
    appId: env.GITHUB_APP_ID,
    privateKeyPem: env.GITHUB_APP_PRIVATE_KEY,
    installationId: env.GITHUB_APP_INSTALLATION_ID,
  });
  if (app.success) return { kind: "app", ...app.data };
  const token = TokenSchema.safeParse(env.GITHUB_TOKEN);
  return token.success ? { kind: "fallback", token: token.data } : null;
}

/** Names only, never values: what to tell the owner to set when no credentials work. */
export function missingCredentialKeys(env: Partial<Bindings>): string[] {
  const appKeys = ["GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY", "GITHUB_APP_INSTALLATION_ID"] as const;
  if (env.GITHUB_TOKEN) return [];
  const missing = appKeys.filter((key) => !env[key]);
  return missing.length === 0 ? [] : [...missing, "or GITHUB_TOKEN"];
}
