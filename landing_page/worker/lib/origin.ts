import { devFrontendOrigin, type Bindings } from "../env";

/**
 * False when the request names an Origin that is neither this Worker's own nor (in development) the
 * Next dev server. A request with no Origin header passes, as sign-out does: browsers always send one
 * on a cross-site POST, so the check still stops a forged form or fetch.
 */
export function originAllowed(req: { url: string; header(name: string): string | undefined }, env: Bindings): boolean {
  const origin = req.header("Origin");
  if (!origin) return true;
  const allowed = new Set([new URL(req.url).origin]);
  const dev = devFrontendOrigin(env);
  if (dev) allowed.add(dev);
  return allowed.has(origin);
}
