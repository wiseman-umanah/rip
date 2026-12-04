import { Hono } from "hono";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { devFrontendOrigin, type AppEnv } from "./env";
import { admin } from "./routes/admin";
import { auth } from "./routes/auth";
import { bury } from "./routes/bury";
import { githubSetup } from "./routes/github-setup";
import { gravesRoutes } from "./routes/graves";
import { health } from "./routes/health";
import { me } from "./routes/me";
import { ops } from "./routes/ops";
import { ipRateLimit } from "./middleware/rate-limit";
import { webhook } from "./routes/webhook";
import { profileRoutes } from "./routes/profile";
import { questRoutes } from "./routes/quests";
import { scheduled } from "./jobs/scheduled";

export function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

/** Builds the app. Tests pass `extraRoutes` to add a route (for example one that throws). */
export function createApp(extraRoutes?: (app: Hono<AppEnv>) => void) {
  const app = new Hono<AppEnv>();

  // Only the Next dev server (a different origin from `wrangler dev`) needs CORS, and only in
  // development. In production the site and the API share one origin, so nothing is added.
  app.use("/api/*", async (c, next) => {
    const origin = devFrontendOrigin(c.env);
    if (!origin) return next();
    return cors({ origin, credentials: true })(c, next);
  });

  // Phase 5: security headers on every API answer, then the per-IP rate limit (webhook and health exempt).
  app.use(
    "/api/*",
    secureHeaders({
      contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      crossOriginResourcePolicy: "same-site",
      xFrameOptions: "DENY",
      referrerPolicy: "strict-origin-when-cross-origin",
      strictTransportSecurity: "max-age=31536000; includeSubDomains",
    }),
  );
  app.use("/api/*", ipRateLimit);

  app.route("/api", health);
  app.route("/api", ops);
  // /me/profile before /me so nothing shadows it; the quest routes before the graves routes for the same reason.
  app.route("/api", profileRoutes);
  app.route("/api", me);
  app.route("/api/auth", auth);
  // bury before graves: "/graves/bury" must not be read as a grave id.
  app.route("/api", bury);
  app.route("/api", questRoutes);
  app.route("/api", gravesRoutes);
  app.route("/api", admin);
  // Signed by GitHub, not by a cookie: no session or origin check on the webhook.
  app.route("/api", webhook);
  app.route("/api", githubSetup);

  app.notFound((c) => c.json(errorBody("not_found", "Not found."), 404));

  // Log the error name only: messages can carry user input, and stacks stay out of the response.
  app.onError((err, c) => {
    console.error("unhandled error", err instanceof Error ? err.name : "unknown", c.req.method, c.req.path);
    return c.json(errorBody("internal_error", "Something went wrong."), 500);
  });

  extraRoutes?.(app);
  return app;
}

// The Hono app answers `fetch`; the cron trigger calls `scheduled`. Same object, so tests keep using `app.request`.
export default Object.assign(createApp(), { scheduled });
