---
inclusion: always
---

# Revenant — tech

## Frontend (exists)

- Next.js 16 (App Router, Turbopack) as a **static export** (`output: "export"`, built to `landing_page/out/`).
  This Next.js has breaking changes from older versions: read `landing_page/node_modules/next/dist/docs/` before
  using an API you're unsure about.
- React 19, TypeScript (strict), Tailwind CSS 4 (`@theme` tokens in `src/app/globals.css`), Motion 14
  (`motion/react`) for all animation.
- Sound is synthesised with Web Audio in `src/lib/sound.ts`; recordings are optional overrides in
  `src/lib/sound-files.ts`.
- Package manager: **pnpm**. Node 22 (`.node-version`).

## Backend (to build) — all on Cloudflare

- **One Cloudflare Worker** serves both the static site (Workers static assets from `./out`) and the API under
  `/api/*` (same origin → simple cookies, one deploy). Configure `assets.run_worker_first: ["/api/*"]` so only API
  paths hit the Worker code.
- **Hono** for routing in the Worker. **Zod** for validating every request body and every GitHub response we rely on.
- **Cloudflare D1** (SQLite) with **Drizzle ORM** + drizzle-kit migrations checked into the repo.
- **Cloudflare KV** for caching GitHub API responses (rate limits: 5,000 req/h per user token, search 30 req/min).
- **Cron Triggers** for scheduled jobs (grave discovery and re-scoring, quest verification polling, notifications).
- **GitHub App** (read-only) for sign-in (user-to-server OAuth flow) and webhooks from installations.
- Secrets (GitHub App id, client id/secret, private key, webhook secret, session signing key) come from Worker
  secrets (`wrangler secret put …`) and `.dev.vars` locally. Never hard-code or commit them.

## Frontend ↔ backend

- The static frontend fetches from `/api/*` with `credentials: "include"`. Keep data access behind small typed
  client functions in `src/lib/api/` so components don't call `fetch` directly.
- The current sample-data modules (`repos.ts`, `user.ts`, `progress.ts`, `notifications.ts`) are replaced by API-backed
  versions **with the same shapes where possible**, so components change as little as possible.
- Local development: a static export can't proxy, so `pnpm dev` (Next on :3000) calls the Worker on :8787 directly
  (`NEXT_PUBLIC_API_ORIGIN`, dev-only CORS with credentials, `FRONTEND_ORIGIN` for redirects back to :3000).
  `pnpm build && pnpm wrangler dev` is the single-origin rehearsal of production.

## Commands

Run from `landing_page/`:

| Task | Command |
| --- | --- |
| Frontend dev | `pnpm dev` |
| Lint | `pnpm lint` |
| Type check | `npx tsc --noEmit` |
| Build static site | `pnpm build` |
| Worker dev (once it exists) | `pnpm wrangler dev` |
| Tests (once they exist) | `pnpm test` (Vitest; Workers tests via `@cloudflare/vitest-plugin`, the renamed `vitest-pool-workers`) |

A change is not done until `pnpm lint`, `npx tsc --noEmit` and `pnpm build` all pass (and tests, once present).
