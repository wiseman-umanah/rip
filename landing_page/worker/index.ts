import { Hono } from "hono";
import { cors } from "hono/cors";
import { devFrontendOrigin, type AppEnv } from "./env";
import { admin } from "./routes/admin";
import { auth } from "./routes/auth";
import { bury } from "./routes/bury";
import { gravesRoutes } from "./routes/graves";
import { health } from "./routes/health";
import { me } from "./routes/me";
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

  app.route("/api", health);
  app.route("/api", me);
  app.route("/api/auth", auth);
  // bury before graves: "/graves/bury" must not be read as a grave id.
  app.route("/api", bury);
  app.route("/api", gravesRoutes);
  app.route("/api", admin);

  app.notFound((c) => c.json(errorBody("not_found", "Not found."), 404));

  // Log the error name only: messages can carry user input, and stacks stay out of the response.
  app.onError((err, c) => {
    console.error(
      "unhandled error",
      err instanceof Error ? err.name : "unknown",
    );
    return c.json(errorBody("internal_error", "Something went wrong."), 500);
  });

  extraRoutes?.(app);
  return app;
}

// The Hono app answers `fetch`; the cron trigger calls `scheduled`. Same object, so tests keep using `app.request`.
export default Object.assign(createApp(), { scheduled });
