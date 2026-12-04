import { env } from "cloudflare:workers";
import { applyD1Migrations } from "cloudflare:test";

// Runs before each test file so every file starts with the real schema from migrations/.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
