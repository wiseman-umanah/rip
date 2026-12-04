import { apiOrigin, request } from "./client";

/** The address that starts GitHub sign-in and, afterwards, brings the visitor back to `returnPath`. */
export function loginUrl(returnPath = "/graveyard", tz?: string): string {
  const params = new URLSearchParams({ return: returnPath });
  if (tz) params.set("tz", tz);
  return `${apiOrigin()}/api/auth/login?${params.toString()}`;
}

/** Ends the session on the server (204, no body). */
export function logout(): Promise<void> {
  return request("/api/auth/logout", null, { method: "POST" });
}
