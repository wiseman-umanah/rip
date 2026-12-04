# Requirements Document

## Introduction

Phase 1 ("Souls") replaces the hard-coded user in `src/lib/user.ts` with real GitHub sign-in, and builds the backend foundation that later phases depend on: one Cloudflare Worker that serves the static site from `out/` and an API under `/api/*`, a D1 database, a KV namespace, and cookie sessions.

Current state, from the code:

- `wrangler.jsonc` configures static assets only (`./out`, `not_found_handling: "404-page"`). It has no `main`, no bindings, and no `run_worker_first`.
- `next.config.ts` uses `output: "export"`. Next.js static export does not support rewrites, redirects, headers, cookies or route handlers that read the request, so no Next.js server feature can provide `/api`.
- `package.json` has no Worker, Hono, Zod, Drizzle or test dependencies and no `test` script.
- `src/lib/user.ts` exports the sample `USER` and `userAvatar()`, which draws a random avatar on every page load. The top bar pill (`underworld/topbar.tsx`) and the profile header (`profile/profile.tsx`) read it. The profile avatar animation flies from the element `#topbar-avatar`.
- Scenes switch inside `Experience` through `go()` and `openGrave()` from `components/scene.tsx`. Scenes live at `/`, `/graveyard`, `/graveyard?grave=<id>` and `/profile`.

Only identity changes in this phase. Graves, quests, progress, XP, streak, perks, rank and notifications stay on sample data (phases 2 to 4). No webhooks are handled.

Decisions made by the owner for this phase:

- A session lasts 30 days from its last renewal, and renews when fewer than 15 days remain.
- The user's IANA timezone is captured from the browser on the login redirect as the `tz` query value, validated, stored on the user, with `UTC` as the fallback.
- A short themed message for `auth=failed` and `auth=denied` is in scope (Requirement 12.7).
- This phase delivers sign-in only. The GitHub_App becomes installable in phase 3 (webhooks), so "Request user authorization (OAuth) during installation" is configured and documented for that later installation flow (Requirement 16.2).
- Session tokens are random values stored as SHA-256 hashes, and the OAuth `state` is kept in a short-lived HttpOnly cookie that is compared with the query value. No signing key is needed.
- Sign-in state is cleared by the server-side session record, so logout takes effect even if a copy of the cookie remains elsewhere.

## Glossary

- **Worker**: the single Cloudflare Worker that serves static assets and the `/api/*` routes.
- **API**: the Hono routes the Worker exposes under `/api/*`.
- **Static_Site**: the Next.js static export built to `landing_page/out/`.
- **Database**: the Cloudflare D1 database bound as `DB`, accessed through Drizzle ORM.
- **Cache**: the Cloudflare KV namespace bound as `CACHE`.
- **GitHub_App**: the read-only GitHub App the owner registers, used for the user-to-server OAuth flow.
- **Soul**: a signed-in user, stored as a row in the `users` table.
- **Session**: a row in the `sessions` table that links a session token to a Soul.
- **Session_Token**: the random secret value stored in the session cookie. Only its hash is stored in the Database.
- **Session_Cookie**: the httpOnly cookie that carries the Session_Token.
- **State_Cookie**: the short-lived cookie that carries the OAuth `state` value, the validated return path and the validated timezone between `/api/auth/login` and `/api/auth/callback`.
- **Return_Path**: the optional `return` query value on `/api/auth/login`, naming the scene to come back to after sign-in.
- **Allowed_Scene_Path**: one of `/`, `/graveyard` and `/profile`, optionally with a `grave` query parameter on `/graveyard` whose value matches `^[A-Za-z0-9._-]{1,100}$`.
- **Avatar_Index**: an integer from 0 to 24 that selects one of the 25 avatars in `src/assets/avatars/`.
- **Soul_Hook**: the `useSoul()` React hook that exposes the current Soul and its state to components.
- **API_Client**: the typed client functions in `src/lib/api/` that call `/api/*` with `credentials: "include"`.
- **Top_Bar**: the shared header in `underworld/topbar.tsx`, containing the user pill.
- **Profile_Scene**: the `/profile` scene rendered by `profile/profile.tsx`.
- **Experience**: the stage in `experience.tsx` that switches scenes without full page loads.
- **Owner**: the repository owner who creates the GitHub_App and the Cloudflare resources.
- **Production**: the deployed Cloudflare environment served over HTTPS.
- **Local_Dev**: development with `pnpm dev` and `pnpm wrangler dev` on `localhost` over HTTP.

## Requirements

### Requirement 1: One Worker serves the site and the API

**User Story:** As the Owner, I want one Worker that serves the static site and `/api/*`, so that cookies stay same-origin and there is a single deployment.

#### Acceptance Criteria

1. THE Worker SHALL serve the files in `./out` as Workers static assets.
2. THE Worker SHALL run its code only for requests whose path starts with `/api/`.
3. WHEN a request path does not start with `/api/`, THE Worker SHALL answer from the static assets without running Worker code.
4. WHEN `GET /api/health` is requested, THE API SHALL respond with status 200 and the JSON body `{"ok":true}`.
5. THE Worker SHALL bind the Database as `DB` and the Cache as `CACHE`.
6. WHEN a request under `/api/` matches no route, THE API SHALL respond with status 404 and a JSON error body.
7. IF a request under `/api/` raises an unhandled error, THEN THE API SHALL respond with status 500 and a JSON error body that contains no stack trace, secret value or internal identifier.
8. THE Worker source SHALL live in `landing_page/worker/` and the types shared with the frontend SHALL live in `landing_page/shared/`.
9. THE Worker SHALL pass TypeScript strict type-checking with no `any`.

### Requirement 2: Local development reaches the API

**User Story:** As a developer, I want to run the frontend and the Worker locally, so that I can test sign-in without deploying.

#### Acceptance Criteria

1. WHILE running Local_Dev, THE API_Client SHALL reach the Worker's `/api/*` routes from the Next.js development server origin.
2. WHEN `pnpm wrangler dev` is started with a valid `.dev.vars`, THE Worker SHALL serve both the API and the Static_Site on one origin.
3. WHILE running Local_Dev over HTTP, THE API SHALL issue cookies without the `Secure` attribute so that browsers accept them on `localhost`.
4. WHILE running in Production, THE API SHALL issue every cookie with the `Secure` attribute.
5. THE repository SHALL keep `.dev.vars` out of version control and SHALL provide `landing_page/.dev.vars.example` listing every required key with placeholder values.

### Requirement 3: Database schema and migration

**User Story:** As a developer, I want a versioned schema for users and sessions, so that later phases can build on stored souls.

#### Acceptance Criteria

1. THE Database SHALL contain a `users` table with the columns `id`, `github_id`, `login`, `name`, `avatar_index`, `timezone`, `created_at` and `last_seen_at`.
2. THE Database SHALL enforce a unique constraint on `users.github_id`.
3. THE Database SHALL enforce that `users.avatar_index` is an integer from 0 to 24.
4. THE Database SHALL contain a `sessions` table with the columns `id`, `user_id`, `created_at` and `expires_at`, where `id` holds the hash of the Session_Token.
5. THE Database SHALL enforce that `sessions.user_id` references `users.id` and that deleting a user deletes the user's sessions.
6. THE repository SHALL contain the schema as a Drizzle definition and the first migration as a drizzle-kit SQL file in `landing_page/migrations/`.
7. WHEN the migration is applied to an empty D1 database, THE Database SHALL contain both tables with the constraints in this requirement.
8. THE repository SHALL provide scripts for generating and for applying migrations locally and remotely.

### Requirement 4: Starting sign-in

**User Story:** As a visitor, I want to sign in with GitHub from the top bar or from Start quest, so that my work is tied to my account.

#### Acceptance Criteria

1. WHEN `GET /api/auth/login` is requested, THE API SHALL generate a random `state` value of at least 128 bits, store it in the State_Cookie, and respond with a redirect to the GitHub_App authorization URL that carries the same `state` value and the GitHub_App client id.
2. THE API SHALL issue the State_Cookie with the `HttpOnly` and `SameSite=Lax` attributes, a `Path` that covers `/api/auth/callback`, and a lifetime of at most 10 minutes.
3. WHEN `GET /api/auth/login` carries a Return_Path that is an Allowed_Scene_Path, THE API SHALL remember that path for the callback in the State_Cookie.
4. IF `GET /api/auth/login` carries a Return_Path that is not an Allowed_Scene_Path, THEN THE API SHALL ignore it and use `/graveyard` as the return path.
5. IF `GET /api/auth/login` carries no Return_Path, THEN THE API SHALL use `/graveyard` as the return path.
6. WHERE the Return_Path is absolute (for example `https://evil.example/`), protocol-relative (`//evil.example`), contains a backslash, a control character or a percent-encoded form of any of these, or has a path that is not an Allowed_Scene_Path, THE API SHALL treat the Return_Path as not allowed.
7. WHEN `GET /api/auth/login` carries a `tz` query value that is a valid IANA timezone name, THE API SHALL remember it for the callback in the State_Cookie.
8. IF `GET /api/auth/login` carries a `tz` query value that is not a valid IANA timezone name, or carries no `tz` query value, THEN THE API SHALL store an empty timezone in the State_Cookie, so that the callback keeps a returning Soul's stored timezone and gives a new Soul `UTC`.
9. THE API SHALL compare the `state` value of the callback with the State_Cookie value and SHALL NOT use a signing key for the State_Cookie.
10. IF a required GitHub_App setting is missing from the Worker's environment, THEN THE API SHALL respond to `GET /api/auth/login` with status 500 and a JSON error body that names no secret value.

### Requirement 5: Completing sign-in

**User Story:** As a visitor, I want GitHub to send me back signed in, so that I land where I left off.

#### Acceptance Criteria

1. WHEN `GET /api/auth/callback` is requested with a `code` and a `state` that equals the State_Cookie value, THE API SHALL exchange the `code` with GitHub for a user access token.
2. IF the `state` query value is missing, the State_Cookie is missing, or the two values differ, THEN THE API SHALL reject the request without contacting GitHub, clear the State_Cookie, and redirect to `/graveyard` with the query value `auth=failed`.
3. WHEN the State_Cookie has been used once, THE API SHALL clear it so that the same `state` cannot be replayed.
4. WHEN GitHub returns an access token, THE API SHALL fetch the authenticated GitHub user and validate the response with Zod before using any field.
5. IF the GitHub token exchange or the user fetch fails, returns an error, or returns a body that fails validation, THEN THE API SHALL create no Session and redirect to `/graveyard` with the query value `auth=failed`.
6. IF the callback request carries an `error` query value (for example `access_denied`), THEN THE API SHALL create no Session and redirect to the return path with the query value `auth=denied`.
7. WHEN the GitHub user is valid and no `users` row has the same `github_id`, THE API SHALL insert a `users` row with the GitHub login, the GitHub display name (or the login when the name is empty), a random Avatar_Index from 0 to 24, the remembered timezone validated again as an IANA timezone name (or `UTC` when it is missing or invalid), and the current time for `created_at` and `last_seen_at`.
8. WHEN the GitHub user is valid and a `users` row has the same `github_id`, THE API SHALL update `login`, `name`, `last_seen_at` and, when the remembered timezone is a valid IANA timezone name, `timezone`, and leave `avatar_index` and `created_at` unchanged.
9. THE API SHALL NOT store the GitHub user access token after the callback finishes.
10. WHEN the user row is written, THE API SHALL create a Session, set the Session_Cookie, and redirect to the remembered return path.
11. IF the remembered return path is missing or not an Allowed_Scene_Path when the callback runs, THEN THE API SHALL redirect to `/graveyard`.
12. THE API SHALL validate every GitHub response it relies on with Zod and SHALL ignore fields that the schema does not name.

### Requirement 6: Sessions and cookies

**User Story:** As a Soul, I want a session that survives reloads and cannot be stolen by page scripts, so that I stay signed in safely.

#### Acceptance Criteria

1. WHEN a Session is created, THE API SHALL generate a Session_Token of at least 256 bits from a cryptographically secure random source.
2. THE API SHALL store only a SHA-256 hash of the Session_Token in `sessions.id` and SHALL NOT store the Session_Token itself.
3. THE API SHALL issue the Session_Cookie with `HttpOnly`, `SameSite=Lax` and `Path=/`, and with `Secure` in Production.
4. THE API SHALL set `sessions.expires_at` to 30 days after the Session's creation or last renewal, and set the Session_Cookie `Max-Age` to the same lifetime.
5. WHEN a request carries a Session_Cookie whose hash matches a Session with `expires_at` in the future, THE API SHALL treat the request as made by the Session's Soul.
6. IF a request carries a Session_Cookie whose hash matches no Session, or matches a Session with `expires_at` in the past, THEN THE API SHALL treat the request as signed out and clear the Session_Cookie.
7. WHEN an authenticated request is served and the Session has less than 15 days left, THE API SHALL extend `expires_at` to 30 days from now, refresh the Session_Cookie, and update `users.last_seen_at`.
8. WHERE the Session_Cookie name is chosen, THE API SHALL use the `__Host-` prefix in Production so that the browser rejects cookies with a `Domain` attribute.
9. THE API SHALL NOT place the Session_Token, a Session hash or a secret in any URL, response body or log line.

### Requirement 7: Signing out

**User Story:** As a Soul, I want to sign out, so that nobody else on this browser can act as me.

#### Acceptance Criteria

1. WHEN `POST /api/auth/logout` is requested with a valid Session_Cookie, THE API SHALL delete the matching Session row, clear the Session_Cookie, and respond with status 204.
2. WHEN `POST /api/auth/logout` is requested without a valid Session_Cookie, THE API SHALL clear the Session_Cookie and respond with status 204.
3. WHEN a request to `POST /api/auth/logout` carries an `Origin` header that is not the Worker's own origin, THE API SHALL respond with status 403 and keep the Session unchanged.
4. WHEN a Session has been deleted by logout, THE API SHALL treat later requests that carry the old Session_Cookie as signed out.
5. THE API SHALL accept only the `POST` method on `/api/auth/logout` and respond with status 405 to other methods.

### Requirement 8: Reading the current Soul

**User Story:** As the frontend, I want one endpoint that tells me who is signed in, so that every scene can show the real user.

#### Acceptance Criteria

1. WHEN `GET /api/me` is requested with a valid Session, THE API SHALL respond with status 200 and a JSON body containing `id`, `login`, `name` and `avatarIndex` of the Soul.
2. THE API SHALL return `avatarIndex` as an integer from 0 to 24 that equals the stored `avatar_index`.
3. IF `GET /api/me` is requested without a valid Session, THEN THE API SHALL respond with status 401 and a JSON error body.
4. THE API SHALL respond to `GET /api/me` with the header `Cache-Control: no-store`.
5. THE API SHALL NOT include `github_id`, token values or Session data in the `GET /api/me` body.
6. THE API SHALL define the `GET /api/me` response shape once in `landing_page/shared/` and both the Worker and the API_Client SHALL import that definition.

### Requirement 9: Stable avatar

**User Story:** As a Soul, I want one avatar that is mine for good, so that my identity is recognisable across visits and devices.

#### Acceptance Criteria

1. THE API SHALL assign an Avatar_Index only when the Soul's `users` row is first created.
2. WHEN the same GitHub account signs in again, on any browser or device, THE API SHALL return the same `avatarIndex` as before.
3. WHEN the frontend renders a Soul, THE Static_Site SHALL display `AVATARS[avatarIndex]` from `src/assets/avatars/` and SHALL NOT draw a random avatar.
4. IF `avatarIndex` is outside 0 to 24 in a response, THEN THE API_Client SHALL treat the response as invalid and the Soul_Hook SHALL report the signed-out state with an error.
5. THE Static_Site SHALL remove the per-page-load random avatar behaviour of `userAvatar()`.

### Requirement 10: Frontend data layer

**User Story:** As a developer, I want a typed client and one hook, so that components never call `fetch` directly and later phases reuse the pattern.

#### Acceptance Criteria

1. THE API_Client SHALL provide typed functions for reading `/api/me`, for building the login URL, and for calling `POST /api/auth/logout`.
2. THE API_Client SHALL send every request with `credentials: "include"`.
3. THE API_Client SHALL validate the `/api/me` response against the shared definition before returning it.
4. THE Soul_Hook SHALL expose one of three states: `loading`, `signed-out` and `signed-in`, and SHALL expose the Soul only in the `signed-in` state.
5. WHEN the page loads, THE Soul_Hook SHALL request `/api/me` once and share the result with every component that uses the hook.
6. WHEN the `/api/me` response has status 401, THE Soul_Hook SHALL report `signed-out`.
7. IF the `/api/me` request fails because of a network error or a status of 500 or above, THEN THE Soul_Hook SHALL report `signed-out` with an error flag, and the UI SHALL stay usable.
8. WHEN the Soul calls the logout function, THE Soul_Hook SHALL change to `signed-out` after the API responds, and SHALL change to `signed-out` even if the request fails.
9. THE Static_Site SHALL remove the sample `USER.title` and `USER.handle` identity from `src/lib/user.ts`, and no component SHALL read a hard-coded identity.
10. WHILE the sample modules `progress.ts`, `repos.ts` and `notifications.ts` and the remaining sample fields of `USER` (rank, next rank, streak, past quests, past XP) stay in use, THE Static_Site SHALL keep their current shapes and behaviour.

### Requirement 11: Top bar, signed in

**User Story:** As a Soul, I want the top bar to show my GitHub identity, so that I can see I am signed in.

#### Acceptance Criteria

1. WHILE the Soul_Hook reports `signed-in`, THE Top_Bar SHALL show the Soul's stored avatar, the Soul's display name and the Soul's GitHub login in the user pill.
2. WHILE the Soul_Hook reports `signed-in`, THE Top_Bar SHALL show the notification bell as it does today.
3. WHILE the Soul_Hook reports `signed-in`, THE Top_Bar SHALL provide a sign-out control that is reachable by keyboard and has an accessible name.
4. WHEN the Soul activates the sign-out control, THE Top_Bar SHALL call the logout function and then show the signed-out pill with the same entrance animation as the rest of the bar.
5. THE Top_Bar SHALL keep the element `id="topbar-avatar"` on the avatar while signed in, so that the profile avatar animation keeps its source.
6. WHEN the Soul's display name or login is longer than the space available, THE Top_Bar SHALL truncate the text and keep the pill within one line.

### Requirement 12: Top bar, signed out and loading

**User Story:** As a visitor, I want a clear but non-blocking way to sign in, so that browsing stays public.

#### Acceptance Criteria

1. WHILE the Soul_Hook reports `signed-out`, THE Top_Bar SHALL show a themed "Sign in with GitHub" pill in place of the user pill and SHALL hide the notification bell.
2. WHEN the visitor activates the "Sign in with GitHub" pill, THE Top_Bar SHALL send the browser to `/api/auth/login` with the Return_Path set to the current scene path (including the open `grave` id when a grave is open) and with the browser's IANA timezone as `tz`.
3. WHILE the Soul_Hook reports `loading`, THE Top_Bar SHALL keep the pill's place reserved and animate it in with the existing entrance timing, so that the bar does not shift when the state resolves.
4. WHILE the Soul_Hook reports `loading`, THE Top_Bar SHALL NOT show the signed-out pill or the signed-in pill content.
5. THE "Sign in with GitHub" pill SHALL be reachable by keyboard, have an accessible name, and play the same entrance animation timing as the user pill (`TOPBAR_T.pill`).
6. WHEN the visitor sends the browser to `/api/auth/login`, THE Top_Bar SHALL play a themed transition before leaving the page, WHERE the visitor has not requested reduced motion.
7. WHEN the URL carries `auth=failed` or `auth=denied` after returning from GitHub, THE Static_Site SHALL show a short themed message that sign-in did not complete, and SHALL remove the `auth` query value from the address bar without a page reload.

### Requirement 13: Profile scene

**User Story:** As a Soul, I want my profile to show who I really am, and as a visitor I want to be invited to sign in, so that the profile is never empty or broken.

#### Acceptance Criteria

1. WHILE the Soul_Hook reports `signed-in`, THE Profile_Scene SHALL show the Soul's display name as the heading, the Soul's GitHub login as the handle, and the Soul's stored avatar in the large avatar.
2. WHILE the Soul_Hook reports `signed-in`, THE Profile_Scene SHALL keep the existing avatar fly-in from `#topbar-avatar`, the cover animation and the staggered entrance.
3. WHILE the Soul_Hook reports `signed-out`, THE Profile_Scene SHALL show a themed prompt with a "Sign in with GitHub" action instead of the stats, perks, activity grid and tended graves.
4. WHEN the visitor activates the prompt's sign-in action, THE Profile_Scene SHALL start sign-in with the Return_Path `/profile`.
5. WHILE the Soul_Hook reports `loading`, THE Profile_Scene SHALL show the cover lowering and a themed loading state, and SHALL continue its animations.
6. WHEN the Soul_Hook changes from `loading` to `signed-in`, THE Profile_Scene SHALL show the profile content without reloading the page.
7. WHILE the Profile_Scene shows a signed-in Soul, THE Profile_Scene SHALL keep showing rank, streak, XP, perks and tended graves from the sample modules.

### Requirement 14: Cinematic experience stays intact

**User Story:** As the Owner, I want sign-in to add no seams to the experience, so that the product still feels like one continuous film.

#### Acceptance Criteria

1. THE Experience SHALL switch between scenes through `go()` and `openGrave()` without full page loads, whether the Soul is signed in, signed out or loading.
2. WHEN GitHub redirects the browser back to the return path, THE Experience SHALL run the normal launch and entrance animations for that scene.
3. WHEN the browser returns to `/graveyard?grave=<id>` after sign-in, THE Experience SHALL open that grave through the existing direct-visit behaviour.
4. WHILE any `/api/*` request is pending or has failed, THE Experience SHALL keep the lightning, thunder, hymn, creatures, cursor and scene animations running.
5. THE Static_Site SHALL keep every existing sound, animation and reduced-motion handling that exists before this phase.
6. WHILE the visitor has requested reduced motion, THE new sign-in elements SHALL appear without motion-based animation, as the existing elements do.
7. THE Static_Site SHALL stay a static export (`output: "export"`) and SHALL NOT use Next.js features that require a server.
8. WHEN the visitor browses `/graveyard` or a grave without signing in, THE Static_Site SHALL show no sign-in prompt that blocks the view.
9. WHEN a signed-out visitor lights the candle on `/`, THE Experience SHALL play the strike and the whoosh, start the camera push, and then start GitHub sign-in with return path `/graveyard`; GitHub SHALL return the visitor to `/graveyard` with its normal entrance.
10. WHEN a signed-in visitor lights the candle, THE Experience SHALL enter the graveyard exactly as before, without starting sign-in.
11. WHILE the Soul_Hook reports `loading` when the candle is lit, THE Experience SHALL wait at most 1.5 seconds for the state; IF the state is still unknown, or the Soul_Hook reports `signed-out` with an error flag, THEN THE Experience SHALL enter the graveyard without sign-in.
12. WHEN the browser restores the page from the back/forward cache after leaving for GitHub, THE Static_Site SHALL remove the sign-in veil and allow sign-in to be started again.

### Requirement 15: Secrets and configuration

**User Story:** As the Owner, I want secrets kept out of the repository, so that the deployment is safe.

#### Acceptance Criteria

1. THE Worker SHALL read the GitHub_App client id and client secret from Worker secrets (or `.dev.vars` in Local_Dev).
2. THE repository SHALL contain no GitHub_App secret, private key or client secret in any tracked file, including `wrangler.jsonc`, tests and documentation.
3. THE Worker SHALL validate the presence and shape of required environment values with Zod when handling the first request that needs them.
4. THE Worker SHALL NOT write a secret, access token or Session_Token to any log.
5. THE repository SHALL list `.dev.vars` in `.gitignore`.
6. THE GitHub_App SHALL be configured by the Owner with read-only permissions and no active webhook in this phase.
7. THE Worker SHALL NOT require a session signing key, and `landing_page/.dev.vars.example` SHALL list no session signing key.

### Requirement 16: Backend setup documentation

**User Story:** As the Owner, I want written setup steps, so that I can create the GitHub App and Cloudflare resources myself.

#### Acceptance Criteria

1. THE `landing_page/README.md` SHALL contain a section titled "Backend setup".
2. THE "Backend setup" section SHALL give the exact GitHub_App settings: app name, homepage URL, callback URLs for Local_Dev and Production, "Request user authorization (OAuth) during installation" enabled (so that the phase 3 installation flow signs the user in as well), webhook inactive for this phase (the webhook is activated in phase 3, when the GitHub_App becomes installable), the read-only permissions required for sign-in, and the instruction to generate a client secret.
3. THE "Backend setup" section SHALL list every `.dev.vars` key by name with a description and no real value.
4. THE "Backend setup" section SHALL give the commands to log in to Wrangler, create the D1 database and the KV namespace, copy their ids into `wrangler.jsonc`, generate and apply migrations locally and remotely, and set Worker secrets with `wrangler secret put`.
5. THE "Backend setup" section SHALL give the commands to run Local_Dev and to deploy.
6. THE "Backend setup" section SHALL state that creating the GitHub_App, running `wrangler login` and running `wrangler d1 create` are Owner actions.

### Requirement 17: Automated tests

**User Story:** As a developer, I want tests around the security-critical parts, so that regressions are caught before deploy.

#### Acceptance Criteria

1. THE repository SHALL provide `pnpm test` that runs Vitest once without watch mode, with Worker tests running through `@cloudflare/vitest-pool-workers`.
2. THE test suite SHALL verify that the callback rejects a missing State_Cookie, a missing `state` query value and a mismatched `state` without contacting GitHub.
3. THE test suite SHALL verify that a successful callback sets a Session_Cookie with `HttpOnly`, `SameSite=Lax` and `Path=/`, and with `Secure` when the environment is Production.
4. THE test suite SHALL verify that a state value cannot be used twice.
5. FOR ALL candidate Return_Path strings, THE return-path validator SHALL return either an Allowed_Scene_Path or the default `/graveyard`, and SHALL never return a value that is absolute, protocol-relative, contains a backslash or contains a control character (invariant property).
6. FOR ALL valid Return_Path values `p`, validating `p` and then validating the result SHALL return the same value (idempotence property).
7. THE test suite SHALL verify that the stored `sessions.id` is the hash of the cookie value and not the cookie value.
8. THE test suite SHALL verify expiry, renewal, and rejection of expired and unknown tokens.
9. THE test suite SHALL verify that `GET /api/me` returns 401 when signed out and the Soul's fields when signed in.
10. THE test suite SHALL verify that a returning GitHub account keeps its `avatar_index` and that a new account receives an index from 0 to 24.
11. THE test suite SHALL verify that logout deletes the Session and rejects a cross-origin `Origin` header.
12. THE test suite SHALL mock GitHub's HTTP responses and SHALL make no real network call.
13. FOR ALL `/api/me` payloads produced by the Worker, parsing the JSON text with the shared definition SHALL produce an equivalent object (round-trip property).

### Requirement 18: Definition of done

**User Story:** As the Owner, I want a clear gate for this phase, so that I know when it is complete.

#### Acceptance Criteria

1. WHEN the phase is complete, THE repository SHALL pass `pnpm lint`, `npx tsc --noEmit` (covering the frontend and the Worker), `pnpm build` and `pnpm test` from `landing_page/`.
2. WHERE real GitHub_App credentials are in `.dev.vars`, signing in SHALL show the Soul's GitHub login and stored avatar in the Top_Bar, and the same avatar SHALL show after a reload.
3. WHERE real GitHub_App credentials are in `.dev.vars`, signing out SHALL show the signed-out pill and make `GET /api/me` return 401.
4. THE phase SHALL change no file outside `landing_page/`, `docs/roadmap.md` and `.kiro/specs/01-auth/`, except files that the task list names.
5. THE phase SHALL create no git commit and stage no file.
