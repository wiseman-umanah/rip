import { z } from "zod";

const TOKEN_URL = "https://github.com/login/oauth/access_token";
const USER_URL = "https://api.github.com/user";

// Only the fields we use are named; Zod drops the rest.
const TokenResponseSchema = z.object({ access_token: z.string().min(1) });
const GitHubUserSchema = z.object({
  id: z.number().int().positive(),
  login: z.string().min(1),
  name: z.string().nullable().optional(),
});

export type GitHubUser = z.infer<typeof GitHubUserSchema>;

// A typed failure with no GitHub body or token in it, so nothing sensitive can be logged by accident.
export type GitHubFailure = {
  ok: false;
  reason: "network" | "http" | "github_error" | "invalid_shape";
};
export type GitHubResult<T> = { ok: true; value: T } | GitHubFailure;

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return undefined;
  }
}

/** Swaps the one-time `code` for a user access token. The token lives in memory only. */
export async function exchangeCode(params: {
  clientId: string;
  clientSecret: string;
  code: string;
  /** Must equal the `redirect_uri` sent to the authorize URL. */
  redirectUri: string;
}): Promise<GitHubResult<string>> {
  let res: Response;
  try {
    res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        client_id: params.clientId,
        client_secret: params.clientSecret,
        code: params.code,
        redirect_uri: params.redirectUri,
      }),
    });
  } catch {
    return { ok: false, reason: "network" };
  }
  if (!res.ok) return { ok: false, reason: "http" };
  const body = await readJson(res);
  // GitHub answers 200 with {"error": "..."} for a bad or reused code.
  if (typeof body === "object" && body !== null && "error" in body) {
    return { ok: false, reason: "github_error" };
  }
  const parsed = TokenResponseSchema.safeParse(body);
  return parsed.success
    ? { ok: true, value: parsed.data.access_token }
    : { ok: false, reason: "invalid_shape" };
}

export async function fetchGitHubUser(
  accessToken: string,
): Promise<GitHubResult<GitHubUser>> {
  let res: Response;
  try {
    res = await fetch(USER_URL, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${accessToken}`,
        "User-Agent": "revenant",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
  } catch {
    return { ok: false, reason: "network" };
  }
  if (!res.ok) return { ok: false, reason: "http" };
  const parsed = GitHubUserSchema.safeParse(await readJson(res));
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, reason: "invalid_shape" };
}
