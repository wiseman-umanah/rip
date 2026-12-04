import { z } from "zod";
import { resolveCredentials as resolveFromEnv, type AppCredentials } from "../env";
import { failure, readJson, type Charge, type ScanResult } from "./result";

export type { AppCredentials };
export const resolveCredentials = resolveFromEnv;

const API = "https://api.github.com";
export const INSTALL_TOKEN_KEY = "gh:install-token";
// KV refuses a TTL under 60 seconds.
const MIN_KV_TTL = 60;
const EXPIRY_MARGIN_SECONDS = 5 * 60;

const InstallationTokenSchema = z.object({
  token: z.string().min(1),
  expires_at: z.string().min(1),
});

const base64Url = (bytes: Uint8Array | string): string => {
  const data = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  let binary = "";
  for (const byte of data) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\s+/g, "");
  const binary = atob(body);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Signs the short-lived App JWT (RS256 through Web Crypto). `iat` sits 60 s in the past to absorb clock
 * drift and `exp` is 10 minutes after `iat`, GitHub's maximum. A failure says nothing about the key.
 */
export async function signAppJwt(
  appId: string,
  privateKeyPem: string,
  now: () => Date,
): Promise<ScanResult<string>> {
  try {
    const key = await crypto.subtle.importKey(
      "pkcs8",
      pemToDer(privateKeyPem),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const iat = Math.floor(now().getTime() / 1000) - 60;
    const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const payload = base64Url(JSON.stringify({ iat, exp: iat + 600, iss: appId }));
    const signature = await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      key,
      new TextEncoder().encode(`${header}.${payload}`),
    );
    return { ok: true, value: `${header}.${payload}.${base64Url(new Uint8Array(signature))}` };
  } catch {
    return failure("github_error");
  }
}

export type TokenOptions = {
  fetch?: typeof fetch;
  /** Counts each KV and fetch operation against the run's subrequest budget. */
  charge?: Charge;
};

/**
 * The bearer token for scanner requests. The personal token is used as is. For the App, a cached
 * installation token is reused (no JWT signed); otherwise a new one is exchanged and cached until
 * 5 minutes before it expires. Token length is never checked: GitHub's token format changed.
 */
export async function getInstallationToken(
  cache: KVNamespace,
  creds: AppCredentials,
  now: () => Date,
  options: TokenOptions = {},
): Promise<ScanResult<string>> {
  if (creds.kind === "fallback") return { ok: true, value: creds.token };
  const charge = options.charge ?? (() => true);
  const send = options.fetch ?? ((input, init) => fetch(input, init));

  if (!charge()) return failure("budget");
  const cached = await cache.get(INSTALL_TOKEN_KEY).catch(() => null);
  if (cached) return { ok: true, value: cached };

  const jwt = await signAppJwt(creds.appId, creds.privateKeyPem, now);
  if (!jwt.ok) return jwt;

  if (!charge()) return failure("budget");
  let res: Response;
  try {
    res = await send(`${API}/app/installations/${creds.installationId}/access_tokens`, {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${jwt.value}`,
        "User-Agent": "revenant",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
  } catch {
    return failure("network");
  }
  if (!res.ok) return failure("http");
  const parsed = InstallationTokenSchema.safeParse(await readJson(res));
  if (!parsed.success) return failure("invalid_shape");

  const expiresAt = Date.parse(parsed.data.expires_at);
  if (Number.isFinite(expiresAt)) {
    const ttl = Math.floor((expiresAt - now().getTime()) / 1000) - EXPIRY_MARGIN_SECONDS;
    if (ttl >= MIN_KV_TTL && charge()) {
      await cache.put(INSTALL_TOKEN_KEY, parsed.data.token, { expirationTtl: ttl }).catch(() => {});
    }
  }
  return { ok: true, value: parsed.data.token };
}
