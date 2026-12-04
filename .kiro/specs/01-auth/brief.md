# Phase 1 — Souls: sign-in & real users

## Goal

Replace the hard-coded user with real GitHub sign-in, and stand up the backend foundation every later phase builds
on: one Cloudflare Worker that serves the static site and an `/api`, a D1 database, and sessions.

## Scope

1. **Worker foundation** (`landing_page/worker/`): Hono app; `wrangler.jsonc` with static assets from `./out`,
   `main` pointing at the Worker, `assets.run_worker_first: ["/api/*"]`, D1 binding `DB`, KV binding `CACHE`.
   `GET /api/health` returns `{ ok: true }`. Local dev works with `wrangler dev` (and `next dev` can reach `/api`).
2. **Database**: Drizzle schema + first migration: `users` (id, github_id unique, login, name, avatar_index 0–24,
   timezone, created_at, last_seen_at) and `sessions` (id = random token hash, user_id, created_at, expires_at).
3. **GitHub App sign-in** (user-to-server OAuth): `GET /api/auth/login` (redirect to GitHub with a `state` cookie,
   optional `?return=` path limited to our own scenes), `GET /api/auth/callback` (verify state, exchange code, fetch
   the GitHub user, upsert user, create session, set an httpOnly Secure SameSite=Lax cookie, redirect back to the
   return scene), `POST /api/auth/logout`, `GET /api/me` (user or 401).
   On first sign-in assign a random `avatar_index` (0–24) and store it; it never changes after that.
4. **Frontend**: `src/lib/api/` client; replace `src/lib/user.ts` with a `useSoul()` hook backed by `/api/me` with a
   signed-out state. Top bar pill shows the real login/name/stored avatar; signed out it shows a themed
   "Sign in with GitHub" pill instead (bell hidden). Profile header uses the real user; signed-out `/profile` shows a
   themed prompt to sign in. Returning from GitHub lands on the scene the user left, with the normal entrance
   animations (no broken transition).
5. **Docs**: `landing_page/README.md` section "Backend setup": creating the GitHub App (exact settings: callback URL,
   read-only permissions, no webhook yet), `.dev.vars` keys, `wrangler d1 create`, migrations, deploy.

## Out of scope

Graves, quests, progress, perks and notifications stay on sample data this phase (phases 2–4). No webhooks yet.

## Acceptance criteria

- `pnpm lint`, `npx tsc --noEmit`, `pnpm build` pass; Worker type-checks; a test covers the auth callback state check
  and session cookie handling.
- With real GitHub App credentials in `.dev.vars`: sign in → top bar shows my GitHub login and a stored avatar that
  survives reloads; sign out → signed-out pill; `/api/me` returns 401 when signed out.
- No secrets in the repo. Cookies are httpOnly, Secure (in production), SameSite=Lax. `state` is verified.
- All cinematic transitions, sounds and the loader still work, signed in or out.
