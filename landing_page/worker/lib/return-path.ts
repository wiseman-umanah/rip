export const DEFAULT_RETURN_PATH = "/graveyard";

const STATIC_PATHS = new Set(["/", "/graveyard", "/profile"]);
const GRAVE_ID = /^[A-Za-z0-9._-]{1,100}$/;
const GRAVE_PREFIX = "/graveyard?grave=";
// After signing in, the GitHub App setup flow finishes here (worker/routes/github-setup.ts). Exact shape only.
const SETUP_PATH = /^\/api\/github\/setup\?installation_id=[1-9][0-9]{0,15}(?:&state=[a-z0-9._-]{1,48}--[a-z0-9._-]{1,48})?$/;

/**
 * Turns the untrusted `return` query value into a scene path we are willing to redirect to.
 * It is an exact allow-list match, so absolute URLs, `//host`, backslashes, control characters
 * and percent-encoded tricks all fall through to the default: none of them can equal an
 * allowed string (the grave id pattern has no `%`).
 */
export function validateReturnPath(
  candidate: string | null | undefined,
): string {
  if (typeof candidate !== "string") return DEFAULT_RETURN_PATH;
  if (STATIC_PATHS.has(candidate)) return candidate;
  if (
    candidate.startsWith(GRAVE_PREFIX) &&
    GRAVE_ID.test(candidate.slice(GRAVE_PREFIX.length))
  ) {
    return candidate;
  }
  if (SETUP_PATH.test(candidate)) return candidate;
  return DEFAULT_RETURN_PATH;
}
