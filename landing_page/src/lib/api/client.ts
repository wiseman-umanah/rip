import type { ZodType } from "zod";

/** A failed API call. `status` is 0 for a network error and 200 when the body had the wrong shape. */
export class ApiError extends Error {
  readonly status: number;
  /** For a 429: whole seconds until the server will listen again (from Retry-After), else null. */
  readonly retryAfterSeconds: number | null;
  /** The server's error code (`fork_not_yours`, `no_claims`…), when the body carried one. */
  readonly code: string | null;

  constructor(status: number, message: string, extra: { retryAfterSeconds?: number | null; code?: string | null } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.retryAfterSeconds = extra.retryAfterSeconds ?? null;
    this.code = extra.code ?? null;
  }
}

async function errorFrom(res: Response): Promise<ApiError> {
  const after = Number.parseInt(res.headers.get("Retry-After") ?? "", 10);
  let code: string | null = null;
  try {
    const body = (await res.json()) as { error?: { code?: unknown } };
    code = typeof body?.error?.code === "string" ? body.error.code : null;
  } catch {
    code = null;
  }
  return new ApiError(res.status, `Request failed with status ${res.status}`, {
    retryAfterSeconds: Number.isFinite(after) && after >= 0 ? after : null,
    code,
  });
}

/**
 * Where the API lives. Empty means the same origin as the page (production, `wrangler dev`).
 * `pnpm dev` points it at the Worker on :8787. Read on every call so tests can change it.
 */
export function apiOrigin(): string {
  return (process.env.NEXT_PUBLIC_API_ORIGIN ?? "").replace(/\/+$/, "");
}

/**
 * The one place that calls `fetch`. Cookies always travel with the request, a body is only
 * returned after Zod has checked it, and every failure becomes an ApiError.
 */
export async function request<T>(path: string, schema: ZodType<T>, init?: RequestInit): Promise<T>;
export async function request(path: string, schema: null, init?: RequestInit): Promise<void>;
export async function request<T>(path: string, schema: ZodType<T> | null, init?: RequestInit): Promise<T | void> {
  let res: Response;
  try {
    res = await fetch(`${apiOrigin()}${path}`, { ...init, credentials: "include" });
  } catch {
    throw new ApiError(0, "Network error");
  }
  if (!res.ok) throw await errorFrom(res);
  if (!schema) return;

  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new ApiError(res.status, "Response was not valid JSON");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ApiError(res.status, "Response had an unexpected shape");
  return parsed.data;
}
