import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.join(import.meta.dirname, "migrations"));

  return {
    test: {
      // The Workers runtime and jsdom start slowly on a busy machine; 5 s made a few route tests flaky.
      testTimeout: 20_000,
      hookTimeout: 20_000,
      projects: [
        {
          // Worker code runs inside the real Workers runtime with the bindings from wrangler.jsonc.
          extends: true,
          plugins: [
            cloudflareTest({
              wrangler: { configPath: "./wrangler.jsonc" },
              miniflare: {
                bindings: {
                  TEST_MIGRATIONS: migrations,
                  // Fake values so tests never need a real .dev.vars.
                  GITHUB_CLIENT_ID: "test-client-id",
                  GITHUB_CLIENT_SECRET: "test-client-secret",
                  ENVIRONMENT: "development",
                  // Simulates `pnpm dev` (Next on :3000); tests for the single-origin case unset it.
                  FRONTEND_ORIGIN: "http://localhost:3000",
                },
              },
            }),
          ],
          test: {
            name: "worker",
            include: ["worker/**/*.test.ts"],
            setupFiles: ["./worker/test/apply-migrations.ts", "./worker/test/fetch-guard.ts"],
          },
        },
        {
          // Frontend hook and component tests.
          extends: true,
          resolve: { alias: { "@": path.join(import.meta.dirname, "src") } },
          test: {
            name: "frontend",
            environment: "jsdom",
            include: ["src/**/*.test.{ts,tsx}", "shared/**/*.test.ts"],
          },
        },
      ],
    },
  };
});
