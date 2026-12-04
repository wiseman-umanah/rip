import type { ZodType } from "zod";

/** A failed API call. `status` is 0 for a network error and 200 when the body had the wrong shape. */
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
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
  if (!res.ok) throw new ApiError(res.status, `Request failed with status ${res.status}`);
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
