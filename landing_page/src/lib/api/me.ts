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
