import { MeResponseSchema, type Me } from "../../../shared/me";
import { ApiError, request } from "./client";

/** The signed-in soul, or null when there is no valid session (401). Other failures throw. */
export async function getMe(): Promise<Me | null> {
  try {
    return await request("/api/me", MeResponseSchema);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return null;
    throw e;
  }
}

/** Deletes the account and everything tied to it on the server (204). Throws on any failure. */
export function deleteMe(): Promise<void> {
  return request("/api/me", null, { method: "DELETE" });
}
