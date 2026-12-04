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
