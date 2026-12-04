# Implementation Plan: Phase 1 — Souls (sign-in and real users)

## Overview

The plan builds the backend from the bottom up (shared contract, pure helpers, database, environment and cookies, GitHub client, Hono app, sessions, auth routes). It then builds the frontend data layer and swaps the hard-coded user for real data in the top bar and profile, and finishes with documentation and the final verification gate. Each task ends in a state that can be checked with `pnpm lint`, `npx tsc --noEmit`, `pnpm build` or `pnpm test` (run from `landing_page/`). Test sub-tasks sit next to the code they test.

Language: TypeScript (strict, no `any`), as used by the design.

## Review corrections (owner side, apply while implementing)

- **R1 — logout in local dev.** Requirement 7.3 compares `Origin` with the Worker's own origin. In development the page
  is served by `next dev` on `http://localhost:3000` and calls the Worker on `http://localhost:8787`, so logout would
  always get 403. When `ENVIRONMENT` is `development`, also accept the configured `FRONTEND_ORIGIN`
  (default `http://localhost:3000`). Production behaviour is unchanged. Cover both cases in 9.6.
- **R2 — return to the dev frontend.** After the callback in development, redirect to `FRONTEND_ORIGIN` + the
  validated return path (when `FRONTEND_ORIGIN` is set), so sign-in from `pnpm dev` lands back on `pnpm dev`, not on
  the static build served by `wrangler dev`. Production always redirects to a same-origin path. Add `FRONTEND_ORIGIN`
  to `env.ts` (optional, development only, must be an `http://localhost:<port>` origin) and `.dev.vars.example`.
  Use the same value for the development CORS allow-origin in 6.1.
- **R3 — tests are required.** Do every task, including the ones marked `*`. The brief's acceptance criteria need them.
- [x] **R5 — fail safe on `ENVIRONMENT`.** `isProduction(env)` is true for anything that is not exactly `"development"`; `wrangler.jsonc` sets `vars.ENVIRONMENT` to `production` and `.dev.vars` overrides it locally. A test covers a missing or unexpected value (Secure, `__Host-`).
- **R4 — timezone.** Updating a returning user's timezone on each sign-in (5.8) is correct; keep it.
- [x] **R6 — Requirement 4.8 wording.** Batch B stores an empty `tz` in the state cookie when the `tz` query value is missing or invalid, so a returning Soul's stored timezone is kept (new Souls get `UTC`). Requirement 4.8 now says exactly that.
- [x] **R7 — `FRONTEND_ORIGIN` only when set.** `devFrontendOrigin()` returns a value only in development and only when `FRONTEND_ORIGIN` is set (and valid). Otherwise redirects are same-origin and CORS adds no allow-origin, so plain `wrangler dev` works. Tests and README updated; this overrides the default in R1 and R2.
- [x] **R8 — month labels in the activity grid.** `Shifts` in `profile.tsx` skips a month label that would start fewer than 3 columns after the previous one.
- [x] **R9 — example env files tracked.** `landing_page/.gitignore` has `!.env.example` after `.env*`, and ignores `.wrangler/`.

## Tasks

- [x] 1. Tooling and shared contract
  - [x] 1.1 Declare dependencies and scripts in `landing_page/package.json`
    - Add runtime packages `hono`, `zod`, `drizzle-orm`. Add dev packages `drizzle-kit`, `wrangler`, `@cloudflare/workers-types`, `vitest`, `@cloudflare/vitest-plugin`, `fast-check`, plus `jsdom` and `@testing-library/react` for the frontend hook and UI tests.
    - Add scripts: `test` (`vitest run`, no watch), `db:generate` (drizzle-kit generate), `db:migrate:local` and `db:migrate:remote` (`wrangler d1 migrations apply revenant --local` / `--remote`), and `cf-typegen` if used for binding types.
    - The package is `@cloudflare/vitest-plugin`. It was renamed from `@cloudflare/vitest-pool-workers`; Requirement 17.1 and the steering file `.kiro/steering/tech.md` still use the old name, so treat the old name as meaning this package.
    - Do not run any upgrade of existing dependencies. Install only what is listed here.
    - Done when `pnpm install` succeeds and the lockfile lists the new packages.
    - _Requirements: 3.8, 17.1_

  - [x] 1.2 Add TypeScript and Vitest configuration for the Worker and frontend tests
    - Add a Worker tsconfig (or extend the existing one) so `npx tsc --noEmit` covers `worker/`, `shared/` and `src/`, with strict mode and Worker types.
    - Add `vitest.config.ts` with two projects: a Workers project using `@cloudflare/vitest-plugin` (reads `wrangler.jsonc`, applies migrations from `migrations/`) for `worker/**/*.test.ts`, and a jsdom project for `src/**/*.test.{ts,tsx}`.
    - Add a tiny passing smoke test per project so `pnpm test` runs.
    - Done when `npx tsc --noEmit` and `pnpm test` pass.
    - _Requirements: 1.9, 17.1, 18.1_

  - [x] 1.3 Create the shared `/api/me` contract in `landing_page/shared/me.ts`
    - Export `MeResponseSchema` (Zod: integer `id`, string `login`, string `name`, integer `avatarIndex` 0 to 24) and the `Me` type.
    - Done when the file type-checks and is importable from both `worker/` and `src/` paths.
    - _Requirements: 8.1, 8.2, 8.6_

  - [x]* 1.4 Write property test for the `/api/me` schema round trip
    - **Property 3: `/api/me` response round-trips through its shared schema**
    - Use fast-check with `numRuns: 100`; include a unit test that `avatarIndex` 25 and -1 fail parsing.
    - **Validates: Requirements 8.6, 17.13**

- [x] 2. Pure Worker helpers
  - [x] 2.1 Implement `worker/lib/crypto.ts`
    - `randomToken()` returns 32 random bytes from `crypto.getRandomValues`, hex-encoded. `sha256Hex()` returns the SHA-256 hex digest through Web Crypto.
    - Done when the module type-checks.
    - _Requirements: 4.1, 6.1, 6.2_

  - [x] 2.2 Implement `worker/lib/return-path.ts`
    - `validateReturnPath(candidate)` returns an Allowed_Scene_Path (`/`, `/graveyard`, `/graveyard?grave=<id>` with id matching `^[A-Za-z0-9._-]{1,100}$`, `/profile`) or the default `/graveyard`.
    - Reject absolute URLs, protocol-relative values, backslashes, control characters and percent-encoded forms of these; also handle a missing value.
    - Done when the module type-checks.
    - _Requirements: 4.3, 4.4, 4.5, 4.6, 5.11_

  - [x] 2.3 Implement `worker/lib/timezone.ts`
    - `isValidTimeZone(value)` validates an IANA name (for example with `Intl.DateTimeFormat`) and returns false for empty or malformed input. Export a helper that falls back to `UTC`.
    - Done when the module type-checks.
    - _Requirements: 4.7, 4.8, 5.7_

  - [x]* 2.4 Write tests for `crypto.ts`
    - **Property 4: Session token hash is a deterministic, one-way function of the token**
    - Property test (fast-check, `numRuns: 100`): hashing twice gives the same value and the hash never equals the non-empty token. Unit tests: token length is 64 hex characters, two tokens differ, known SHA-256 vector.
    - **Validates: Requirements 6.1, 6.2, 17.7**

  - [x]* 2.5 Write property tests for `return-path.ts`
    - **Property 1: Return-path validator always yields an allowed path**
    - **Property 2: Return-path validation is idempotent**
    - Generators must include crafted payloads: `https://evil.example/`, `//evil.example`, backslashes, control characters, encoded variants. Add unit examples for each allowed path and an over-long grave id.
    - **Validates: Requirements 4.3, 4.4, 4.6, 17.5, 17.6**

  - [x]* 2.6 Write unit tests for `timezone.ts`
    - Cover `Europe/Lisbon`, `UTC`, an invalid name, an empty string and the fallback helper.
    - _Requirements: 4.7, 4.8, 5.7_

- [x] 3. Database schema and migration
  - [x] 3.1 Define the Drizzle schema in `worker/db/schema.ts` and the client factory in `worker/db/client.ts`
    - Tables `users` (id, github_id unique, login, name, avatar_index, timezone default `UTC`, created_at, last_seen_at) and `sessions` (id = hash, user_id references users with cascade, created_at, expires_at).
    - `client.ts` exports a factory `drizzle(env.DB)`.
    - Done when both files type-check.
    - _Requirements: 3.1, 3.2, 3.4, 3.5, 3.6_

  - [x] 3.2 Add `drizzle.config.ts` and the first migration `migrations/0000_init.sql`
    - Generate the migration with drizzle-kit, then edit the SQL (checked in) to add `CHECK (avatar_index >= 0 AND avatar_index <= 24)` and `ON DELETE CASCADE` on `sessions.user_id` if the generator omits them.
    - Done when the migration file exists and matches the schema.
    - _Requirements: 3.3, 3.5, 3.6, 3.7, 3.8_

  - [x]* 3.3 Write migration tests (Workers project)
    - Apply migrations to the test D1 database; assert both tables exist, `github_id` is unique, `avatar_index` 25 and -1 are rejected, and deleting a user deletes its sessions.
    - _Requirements: 3.2, 3.3, 3.5, 3.7_

- [x] 4. Environment and cookies
  - [x] 4.1 Add `worker/env.ts`, `landing_page/.dev.vars.example` and check `.gitignore`
    - Zod schema for `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `ENVIRONMENT`, plus the `DB` and `CACHE` binding types. Parse lazily on the first request that needs the values and memoize the result; a failure never names a secret value.
    - `.dev.vars.example` lists every key with placeholders and no session signing key.
    - Confirm `.dev.vars` is ignored by `landing_page/.gitignore` (add an explicit entry only if the existing rule does not cover it).
    - Done when `git check-ignore landing_page/.dev.vars` confirms the ignore rule, and the code type-checks.
    - _Requirements: 1.5, 2.5, 15.1, 15.3, 15.5, 15.7_

  - [x] 4.2 Implement `worker/lib/cookies.ts`
    - Helpers to read, set and clear the State_Cookie (HttpOnly, SameSite=Lax, `Path=/api/auth/callback`, max 10 minutes, holds state, return path and tz) and the Session_Cookie (HttpOnly, SameSite=Lax, `Path=/`, Max-Age of 30 days).
    - `Secure` only when `ENVIRONMENT` is production. Use the `__Host-` prefix on the Session_Cookie name in production and a plain name in Local_Dev.
    - Done when the module type-checks.
    - _Requirements: 2.3, 2.4, 4.2, 6.3, 6.4, 6.8_

  - [x]* 4.3 Write unit tests for `cookies.ts`
    - Assert flags and names for production and development, State_Cookie path and lifetime, and that clear helpers expire the cookie.
    - _Requirements: 2.3, 2.4, 4.2, 6.3, 6.8, 17.3_

- [x] 5. GitHub client
  - [x] 5.1 Implement `worker/github/client.ts`
    - `exchangeCode()` posts to GitHub's access-token endpoint and `fetchGitHubUser()` calls `GET /user` with the token. Both validate responses with Zod schemas that name only the fields used and ignore the rest. Failures, GitHub error bodies and invalid shapes return a typed failure result.
    - The token is passed in memory only. Nothing is stored or logged.
    - Done when the module type-checks.
    - _Requirements: 5.1, 5.4, 5.5, 5.9, 5.12, 15.4_

  - [x]* 5.2 Write unit tests with mocked `fetch`
    - Cover success, GitHub error body, non-200 status, malformed JSON, missing fields, and extra fields ignored. No real network call.
    - _Requirements: 5.4, 5.5, 5.12, 17.12_

- [x] 6. Hono app and Worker configuration
  - [x] 6.1 Create `worker/index.ts` with `GET /api/health`, `app.notFound`, `app.onError` and development-only CORS
    - Health route in `worker/routes/health.ts` returns `{"ok":true}`.
    - `notFound` returns 404 and `onError` returns 500, both with the JSON error shape `{"error":{"code","message"}}` and no stack, secret or internal id.
    - CORS allows exactly `http://localhost:3000` with credentials only when `ENVIRONMENT` is `development`.
    - Export the app as the default Worker `fetch` handler.
    - Done when the module type-checks.
    - _Requirements: 1.2, 1.4, 1.6, 1.7, 1.8, 1.9, 2.1_

  - [x] 6.2 Update `landing_page/wrangler.jsonc`
    - Add `main: "worker/index.ts"`, `assets.run_worker_first: ["/api/*"]` (keep `directory` `./out` and `not_found_handling`), a D1 binding `DB` (database name `revenant`) and a KV binding `CACHE`. Use clearly marked placeholder ids that the Owner replaces; keep `migrations_dir` pointing to `migrations`.
    - No secret appears in the file.
    - Done when the JSON parses and `npx tsc --noEmit` still passes.
    - _Requirements: 1.1, 1.2, 1.3, 1.5, 15.2_

  - [x]* 6.3 Write Worker tests for health, 404 and 500
    - `GET /api/health` returns 200 `{"ok":true}`; unknown `/api/*` path returns 404 JSON; a route that throws returns 500 JSON with no stack or secret text.
    - _Requirements: 1.4, 1.6, 1.7_

- [x] 7. Checkpoint - Ensure all tests pass
  - Run `pnpm test` and `npx tsc --noEmit`. Ensure all tests pass, ask the user if questions arise.

- [x] 8. Sessions and `GET /api/me`
  - [x] 8.1 Implement the session service in `worker/lib/sessions.ts`
    - `createSession(userId)` makes a 256-bit token, stores `sha256Hex(token)` as `sessions.id`, sets `expires_at` to now plus 30 days, and returns the token.
    - `findSession(token)` looks up by hash and returns the Soul only when `expires_at` is in the future. `renewIfNeeded()` extends `expires_at` to 30 days from now when fewer than 15 days remain and updates `users.last_seen_at`. `deleteSession(token)` removes the row.
    - Done when the module type-checks.
    - _Requirements: 6.1, 6.2, 6.4, 6.5, 6.6, 6.7, 6.9_

  - [x] 8.2 Add the `requireSoul` middleware and `worker/routes/me.ts`, and mount the router in `worker/index.ts`
    - Middleware reads the Session_Cookie, resolves the Soul, clears the cookie on unknown or expired tokens, and refreshes the cookie when the session is renewed.
    - `GET /api/me` returns `{id, login, name, avatarIndex}` built with the shared schema, with `Cache-Control: no-store`; no `github_id`, token or session data. Without a valid session it returns 401 JSON.
    - Done when the module type-checks.
    - _Requirements: 6.5, 6.6, 6.7, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6_

  - [x]* 8.3 Write session tests (Workers project)
    - Assert the stored `sessions.id` is the hash of the cookie value and not the value; a valid session is accepted; expired and unknown tokens are rejected and the cookie cleared; renewal happens under 15 days remaining and not above it; the cookie `Max-Age` matches `expires_at`.
    - _Requirements: 6.2, 6.4, 6.5, 6.6, 6.7, 17.7, 17.8_

  - [x]* 8.4 Write `/api/me` tests (Workers project)
    - 401 JSON when signed out; 200 with exactly `id`, `login`, `name`, `avatarIndex` when signed in; `Cache-Control: no-store`; the body parses with `MeResponseSchema`.
    - **Property 3 (Worker side): `/api/me` response round-trips through its shared schema**
    - **Validates: Requirements 8.1, 8.3, 8.4, 8.5, 8.6, 17.9, 17.13**

- [x] 9. Auth routes
  - [x] 9.1 Implement `GET /api/auth/login` in `worker/routes/auth.ts` and mount it in `worker/index.ts`
    - Validate environment values (500 JSON error naming no secret when missing). Generate a 128-bit-or-longer `state`, validate `return` with `validateReturnPath()` and `tz` with `isValidTimeZone()` (fallback `UTC`), store all three in the State_Cookie, and redirect to the GitHub authorization URL with the client id and `state`.
    - Done when the module type-checks.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 15.3_

  - [x] 9.2 Implement `GET /api/auth/callback` in `worker/routes/auth.ts`
    - Compare the `state` query value with the State_Cookie before any outbound call. On a missing or mismatched value, clear the cookie and redirect to `/graveyard?auth=failed`. Always clear the State_Cookie after first use.
    - On an `error` query value, create no session and redirect to the return path with `auth=denied`.
    - Otherwise exchange the code, fetch the user, validate both with Zod, upsert the `users` row by `github_id` (insert: random `avatar_index` 0 to 24, validated tz or `UTC`; update: login, name, `last_seen_at`, and tz when valid; never touch `avatar_index` or `created_at`), create the session, set the Session_Cookie and redirect to the revalidated return path. Any exchange, fetch or validation failure redirects to `/graveyard?auth=failed` with no session. Do not store the GitHub token.
    - Done when the module type-checks.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 5.11, 5.12, 9.1, 9.2, 15.4_

  - [x] 9.3 Implement `POST /api/auth/logout` in `worker/routes/auth.ts`
    - Respond 403 JSON when an `Origin` header is present and is not the Worker's own origin (session unchanged). Otherwise delete the matching session if any, clear the Session_Cookie and respond 204. Other methods get 405 JSON.
    - Done when the module type-checks.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5_

  - [x]* 9.4 Write login and callback tests (Workers project, GitHub `fetch` mocked)
    - Missing State_Cookie, missing `state` and mismatched `state` are rejected and the mocked GitHub is never called; a state cannot be used twice; a successful callback sets the Session_Cookie with HttpOnly, SameSite=Lax, Path=/ and Secure in production; `error=access_denied` gives `auth=denied` on the return path; exchange failure and invalid user shape give `auth=failed` with no session; login with a hostile `return` falls back to `/graveyard`; login with missing env returns 500 JSON; a stored session id is the hash and the GitHub token is not stored.
    - _Requirements: 4.1, 4.2, 4.4, 4.10, 5.2, 5.3, 5.5, 5.6, 5.9, 5.10, 17.2, 17.3, 17.4, 17.7, 17.12_

  - [x]* 9.5 Write user upsert and avatar tests (Workers project)
    - A new GitHub account gets an `avatar_index` from 0 to 24; a returning account keeps `avatar_index` and `created_at` while `login`, `name`, `last_seen_at` and a valid timezone update; an invalid timezone falls back to `UTC` on insert and keeps the stored value on update.
    - **Property 5: Avatar index is always in range and stable per account**
    - Property test (fast-check, `numRuns: 100`) over a sequence of sign-ins for the same `github_id`.
    - **Validates: Requirements 5.7, 5.8, 9.1, 9.2, 17.10**

  - [x]* 9.6 Write logout tests (Workers project)
    - Logout with a valid session deletes the row, clears the cookie and returns 204; without a session it still returns 204; a cross-origin `Origin` gets 403 and the session remains; the old cookie is signed out afterwards; `GET` on the logout path gets 405.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 17.11_

- [x] 10. Checkpoint - Ensure all tests pass
  - Run `pnpm test`, `npx tsc --noEmit` and `pnpm lint`. Ensure all tests pass, ask the user if questions arise.

- [x] 11. Frontend data layer
  - [x] 11.1 Create the typed API client in `src/lib/api/`
    - `client.ts`: `request()` adds `credentials: "include"`, prefixes `NEXT_PUBLIC_API_ORIGIN` (empty means same origin), parses with Zod and throws a typed `ApiError`.
    - `me.ts`: `getMe()` validates with the shared `MeResponseSchema` and returns `null` on 401. `auth.ts`: `loginUrl(returnPath, tz)` and `logout()`.
    - Components must not call `fetch` directly.
    - Done when the files type-check.
    - _Requirements: 8.6, 9.4, 10.1, 10.2, 10.3_

  - [x] 11.2 Implement `useSoul()` in `src/lib/api/use-soul.ts`
    - States `loading`, `signed-out` (optional error flag) and `signed-in` (with the Soul). One module-level request on first use, shared by all consumers. 401 gives `signed-out`; network error, status 500 or above, or an invalid payload (including `avatarIndex` outside 0 to 24) gives `signed-out` with the error flag and never throws into the render tree. `logout()` ends in `signed-out` even if the request fails.
    - Done when the hook type-checks.
    - _Requirements: 9.4, 10.4, 10.5, 10.6, 10.7, 10.8, 14.4_

  - [x] 11.3 Configure the API origin for local development
    - Document `NEXT_PUBLIC_API_ORIGIN` in `landing_page/.env.example` (default `http://localhost:8787` for `pnpm dev`, empty for the production build) and make sure `pnpm build` still produces the static export.
    - Done when `pnpm build` passes and `.env.example` lists the key.
    - _Requirements: 2.1, 2.2, 14.7_

  - [x]* 11.4 Write tests for the client and `useSoul()` (jsdom project, mocked `fetch`)
    - Cover 401, success, 500, network error, invalid `avatarIndex`, a single `/api/me` request across several consumers, logout success and logout failure, and `credentials: "include"` on each request.
    - _Requirements: 9.4, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8_

- [x] 12. UI: top bar, profile, banner
  - [x] 12.1 Add the sign-in starter in `src/lib/start-sign-in.ts`
    - Builds the current scene path (including the open grave id) from `useScene()` state and the browser timezone, plays the existing whoosh and themed transition unless reduced motion is requested, then calls `window.location.assign(loginUrl(...))`. Accepts an explicit return path (used by the profile prompt).
    - Done when the file type-checks.
    - _Requirements: 12.2, 12.6, 13.4, 14.6_

  - [x] 12.2 Update `underworld/topbar.tsx` to use `useSoul()`
    - Keep the outer pill `motion.div` and the `TOPBAR_T.pill` timing. `loading`: reserved pill shell with no identity and no bell. `signed-out`: themed "Sign in with GitHub" pill (keyboard reachable, accessible name), bell hidden. `signed-in`: bell, `AVATARS[avatarIndex]` with `id="topbar-avatar"`, truncated name and login on one line, and a keyboard-reachable sign-out control with an accessible name that, after logout, shows the signed-out pill with the same entrance animation.
    - Done when the file type-checks and `pnpm lint` passes.
    - _Requirements: 9.3, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 14.1, 14.6, 14.8_

  - [x] 12.3 Update `profile/profile.tsx` to use `useSoul()`
    - `signed-in`: Soul display name as heading, login as handle, stored avatar in the large avatar; keep the fly-in from `#topbar-avatar`, the cover animation and the staggered entrance; keep rank, streak, XP, perks and tended graves from the sample modules.
    - `signed-out`: themed prompt with a "Sign in with GitHub" action using return path `/profile`, in place of stats, perks, activity grid and tended graves.
    - `loading`: cover lowering and a themed skeleton for identity text, content mounts in place when the state resolves.
    - Done when the file type-checks and `pnpm lint` passes.
    - _Requirements: 9.3, 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 14.1, 14.5, 14.6_

  - [x] 12.4 Reduce `src/lib/user.ts` and remove every use of the hard-coded identity
    - Remove `USER.title`, `USER.handle` and `userAvatar()`; keep rank, next rank, streak, past quests and past XP with their current shapes. Replace remaining imports so no component reads a hard-coded identity.
    - Done when `npx tsc --noEmit` and `pnpm lint` pass and a search finds no `userAvatar` or `USER.handle` use.
    - _Requirements: 9.5, 10.9, 10.10_

  - [x] 12.5 Add the sign-in result banner to `components/experience.tsx`
    - On mount, read `auth` from the URL. For `auth=failed` or `auth=denied` show a short themed message for a few seconds (no motion when reduced motion is requested). Remove the `auth` value with `window.history.replaceState`, with no reload and no scene change.
    - A returning visit to `/graveyard?grave=<id>` still opens that grave through the existing direct-visit behaviour, and the launch animation still plays.
    - Done when the file type-checks and `pnpm lint` passes.
    - _Requirements: 12.7, 14.1, 14.2, 14.3, 14.6_

  - [x]* 12.6 Write UI state tests (jsdom project, mocked `useSoul`)
    - Top bar: loading shows no identity and no sign-in pill; signed-out shows the sign-in pill and no bell; signed-in shows name, login, bell, `#topbar-avatar` and the sign-out control. Profile: signed-in, signed-out prompt and loading states. Banner: shows for `failed` and `denied` and removes the query value.
    - _Requirements: 11.1, 11.3, 11.5, 12.1, 12.3, 12.4, 12.7, 13.1, 13.3, 13.5_

- [x] 13. Documentation and roadmap
  - [x] 13.1 Add a "Backend setup" section to `landing_page/README.md`
    - These are Owner actions. The agent writes the instructions and does not run them.
    - GitHub App settings: app name, homepage URL, callback URLs `http://localhost:8787/api/auth/callback` and `https://<production-host>/api/auth/callback`, "Request user authorization (OAuth) during installation" enabled (used by the phase 3 installation flow), webhook inactive for this phase, read-only permissions only, and generating a client secret.
    - Every `.dev.vars` key by name with a description and no real value.
    - Commands: `wrangler login`, `wrangler d1 create revenant`, `wrangler kv namespace create CACHE`, copying the ids into `wrangler.jsonc`, `pnpm db:generate`, `pnpm db:migrate:local`, `pnpm db:migrate:remote`, and `wrangler secret put GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`.
    - Local_Dev commands (`pnpm dev`, and `pnpm build && pnpm wrangler dev` for the single-origin run) and the deploy command.
    - A note that the test tooling package is `@cloudflare/vitest-plugin` (renamed from `@cloudflare/vitest-pool-workers`).
    - An explicit statement that creating the GitHub App, `wrangler login` and `wrangler d1 create` are Owner actions.
    - Done when the section exists and contains no real secret value.
    - _Requirements: 15.2, 15.6, 16.1, 16.2, 16.3, 16.4, 16.5, 16.6_

  - [x] 13.2 Update `docs/roadmap.md` for phase 1
    - Mark the phase as implemented and awaiting the Owner's setup steps. Change no other content.
    - Done when the file reflects the phase status.
    - _Requirements: 18.4_

- [x] 14. Final verification
  - From `landing_page/`, run `pnpm lint`, `npx tsc --noEmit`, `pnpm build` and `pnpm test`, and fix every failure in the files this phase touched. Report the real results.
  - Confirm that no file outside `landing_page/`, `docs/roadmap.md` and `.kiro/specs/01-auth/` changed (apart from files named in these tasks), that no secret is in any tracked file, and that nothing was committed or staged.
  - Manual sign-in checks with real credentials (login shown in the top bar, same avatar after reload, sign-out gives 401 on `/api/me`) are Owner steps after setup.
  - _Requirements: 18.1, 18.4, 18.5, 15.2, 17.1_

## Notes

- Tasks marked with `*` are test sub-tasks. They are **required** for this project (see R3). They map to Requirement 17 and to the five design properties.
- Owner-only steps are documentation tasks (13.1). The agent does not create the GitHub App, run `wrangler login`, `wrangler d1 create`, create the KV namespace, or run `wrangler secret put`.
- Package naming: the design and these tasks use `@cloudflare/vitest-plugin`. The steering file `.kiro/steering/tech.md` and Requirement 17.1 still say `@cloudflare/vitest-pool-workers`, which is the older name of the same tool.
- Never run `git commit`, `git add` or any other git write command. Leave all changes uncommitted.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3", "2.1", "2.2", "2.3", "3.1", "4.1", "5.1"] },
    { "id": 3, "tasks": ["1.4", "2.4", "2.5", "2.6", "3.2", "4.2", "5.2"] },
    { "id": 4, "tasks": ["3.3", "4.3", "6.1"] },
    { "id": 5, "tasks": ["6.2"] },
    { "id": 6, "tasks": ["6.3"] },
    { "id": 7, "tasks": ["7"] },
    { "id": 8, "tasks": ["8.1"] },
    { "id": 9, "tasks": ["8.2", "8.3"] },
    { "id": 10, "tasks": ["8.4", "9.1"] },
    { "id": 11, "tasks": ["9.2"] },
    { "id": 12, "tasks": ["9.3"] },
    { "id": 13, "tasks": ["9.4", "9.5", "9.6"] },
    { "id": 14, "tasks": ["10"] },
    { "id": 15, "tasks": ["11.1", "11.3"] },
    { "id": 16, "tasks": ["11.2"] },
    { "id": 17, "tasks": ["11.4", "12.1", "12.5"] },
    { "id": 18, "tasks": ["12.2", "12.3"] },
    { "id": 19, "tasks": ["12.4"] },
    { "id": 20, "tasks": ["12.6"] },
    { "id": 21, "tasks": ["13.1", "13.2"] },
    { "id": 22, "tasks": ["14"] }
  ]
}
```


## Follow-up tasks (owner feedback after the first real sign-in)

- [x] 15. "Light the Candle" starts GitHub sign-in (steering `product.md`, decision 2)
  - [x] 15.1 In `src/components/hero.tsx` (`Cta`), read `useSoul()`. **Signed in:** keep today's flow exactly (strike,
    whoosh, `go("graveyard")`). **Signed out:** play the strike and whoosh, let the hero's camera push begin, then call
    `startSignIn("/graveyard")` so the browser leaves for GitHub under the ember veil. **Loading:** wait for the soul
    state (at most ~1.5 s), then decide; if it is still unknown or `/api/me` errored, fall back to `go("graveyard")`.
  - [x] 15.2 `startSignIn` must not get stuck: reset its "leaving" flag (and remove the veil) on `pageshow` when the
    page is restored from the back/forward cache, so pressing Back from GitHub leaves a working page.
  - [x] 15.3 Tests (jsdom, mocked `useSoul`/`startSignIn`/`go`): signed in → `go("graveyard")` and no sign-in;
    signed out → `startSignIn("/graveyard")`; error → `go("graveyard")`. Keep reduced-motion behaviour.
  - [x] 15.4 Update `requirements.md` (Requirement 14.8 and the signed-out notes) to match the new decision.

- [x] 16. Always tell GitHub which callback to use
  - [x] 16.1 `/api/auth/login` adds `redirect_uri` = `<request origin>/api/auth/callback` to the authorize URL, and
    `exchangeCode()` sends the same `redirect_uri`. Without it GitHub falls back to the app's *first* registered
    callback (localhost), which sent a production sign-in to localhost.
  - [x] 16.2 Tests: the authorize URL carries the request-origin callback (for both a production host and
    `localhost:8787`); the token exchange body includes the same `redirect_uri`.
  - [x] 16.3 README "Backend setup": every deployment's callback URL must be registered in the GitHub App (local and
    production), and "Request user authorization (OAuth) during installation" stays **off** until phase 3 (an
    install-initiated callback has no `state` and would be rejected). Fix the README where it says otherwise.

- [x] 17. Local dev defaults
  - [x] 17.1 In `.dev.vars.example`, comment out `FRONTEND_ORIGIN` and explain: set it only when running `pnpm dev`
    on :3000 against `wrangler dev`; with `wrangler dev` alone, leave it unset. Mirror this in the README.

- [x] 18. Verification: `pnpm lint`, `npx tsc --noEmit`, `pnpm test`, `pnpm build` from `landing_page/`.
