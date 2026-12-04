# Design Document

## Overview

Phase 1 turns the static Revenant frontend into a full-stack app that knows who its visitors really
are. It adds exactly one Cloudflare Worker that serves the static export from `landing_page/out/`
*and* a small Hono API under `/api/*`, backed by a D1 database (Drizzle ORM) and a KV namespace. The
only new user-facing behaviour is GitHub sign-in: a visitor can sign in from the top bar or from the
profile prompt, the top bar and profile show their real GitHub login, name and a stable stored
avatar, and they can sign out. Everything else — graves, quests, progress, perks, notifications — is
untouched sample data.

The design has four moving parts:

1. **One Worker** (`landing_page/worker/`) that Cloudflare routes every request through only when the
   path starts with `/api/`; every other path is answered directly from static assets.
2. **A GitHub App user-to-server OAuth dance** (`/api/auth/login` → GitHub → `/api/auth/callback`)
   that upserts a `users` row and creates a `sessions` row.
3. **A session-cookie model** with hashed tokens, 30-day expiry and renewal under 15 days.
4. **A frontend data layer** (`src/lib/api/`, `useSoul()`) that the top bar and profile scene consume
   instead of the hard-coded `USER`/`userAvatar()` from `src/lib/user.ts`.

## Architecture

### Request routing

```mermaid
flowchart LR
    Browser -->|"GET /, /graveyard, /profile, assets"| CF[Cloudflare edge]
    Browser -->|"GET/POST /api/*"| CF
    CF -->|"run_worker_first: /api/*"| Worker[Worker: Hono app]
    CF -->|"everything else"| Assets["Static assets (./out)"]
    Worker --> D1[(D1: DB)]
    Worker --> KV[(KV: CACHE)]
    Worker -->|"OAuth + REST"| GitHub[GitHub API]
```

`wrangler.jsonc` currently configures static assets only, with no `main`, no bindings and no
`run_worker_first` (`landing_page/wrangler.jsonc`). This phase adds:

```jsonc
{
  "main": "worker/index.ts",
  "assets": {
    "directory": "./out",
    "not_found_handling": "404-page",
    "run_worker_first": ["/api/*"]
  },
  "d1_databases": [{ "binding": "DB", "database_name": "revenant", "database_id": "<owner fills in>" }],
  "kv_namespaces": [{ "binding": "CACHE", "id": "<owner fills in>" }]
}
```

`run_worker_first: ["/api/*"]` is the one setting that satisfies Requirement 1.2/1.3: Cloudflare
only invokes the Worker's `fetch` for paths matching that pattern, so every other request (the
HTML, JS, CSS, images, sounds in `./out`) is served straight from the assets binding with zero
Worker code running — no latency added to the cinematic experience, and the Worker never needs an
`ASSETS` fallback for non-API paths. This is the officially documented mechanism for "run my Worker
code only for some paths, serve static assets for the rest" (Cloudflare Workers Static Assets with
`run_worker_first`).

### Worker internals

```
landing_page/worker/
  index.ts            Hono app: builds routers, registers error handler, exports default { fetch }
  env.ts               Zod schema for required bindings/vars; parsed once, memoized (Req 15.3)
  lib/
    cookies.ts         get/set/clear helpers for State_Cookie and Session_Cookie, env-aware flags
    crypto.ts           randomToken(), sha256Hex()
    return-path.ts      validateReturnPath() — the open-redirect guard (Req 4.6, 17.5, 17.6)
    timezone.ts         isValidTimeZone()
  db/
    schema.ts           Drizzle table definitions (users, sessions)
    client.ts            drizzle(env.DB) factory
  github/
    client.ts            exchangeCode(), fetchGitHubUser() — fetch wrappers + Zod schemas
  routes/
    health.ts            GET /api/health
    auth.ts               /api/auth/login, /api/auth/callback, /api/auth/logout
    me.ts                 GET /api/me
```

`landing_page/shared/` holds types imported by both the Worker and the frontend:

```
landing_page/shared/
  me.ts    MeResponseSchema (Zod) + Me type — the GET /api/me contract (Req 8.6)
```

### Local development

Static export disables every Next.js server feature that could proxy `/api` (rewrites, redirects,
headers, cookies, route handlers) — confirmed by
`node_modules/next/dist/docs/01-app/02-guides/static-exports.md`, which lists Cookies, Rewrites and
Redirects under "Unsupported Features" for `output: "export"`. So `next.config.ts` cannot forward
`/api/*` to the Worker; there is no Next dev-server rewrite available (Requirement 14.7 keeps
`output: "export"`, ruling out switching to a Next server to get one).

**Chosen mechanism: the frontend calls the Worker's own origin directly in dev, not `next dev`'s
origin.** Concretely:

- `pnpm wrangler dev` runs the Worker (serving both `./out` statically and `/api/*`) on its own port,
  e.g. `http://localhost:8787`. This is Requirement 2.2's "one origin" mode and is what the Owner
  uses to test full sign-in end to end (`pnpm build && pnpm wrangler dev`).
- For day-to-day frontend iteration, `pnpm dev` (`next dev`, Turbopack, hot reload) keeps running on
  `http://localhost:3000`. The API_Client reads the Worker origin from
  `NEXT_PUBLIC_API_ORIGIN` (defaulted to `http://localhost:8787` in dev, and to `""` — meaning
  same-origin — in the production build) and issues requests like
  `fetch(`${API_ORIGIN}/api/me`, { credentials: "include" })`.
- The Worker's CORS handling (Hono's `cors()` middleware, mounted only ahead of `/api/*`) allows the
  exact origin `http://localhost:3000` with `credentials: true` when `env.ENVIRONMENT === "development"`,
  and is a no-op in production because the frontend and API already share an origin there.

**Cookie implication of this choice:** a cookie set by the Worker on `localhost:8787` is not sent
automatically to a page served from `localhost:3000` — they are different origins even though both
are `localhost`. Two consequences, both acceptable for local-only dev and explicitly scoped by
Requirement 2:

1. `SameSite=Lax` cookies still attach on top-level navigations (the OAuth redirect flow itself:
   `/api/auth/login` → GitHub → `/api/auth/callback` → redirect to `http://localhost:8787/graveyard`
   or whatever return path) because that whole dance already happens on the Worker's origin — the
   browser is redirected *to* `localhost:8787`, not asked to read `http://localhost:3000` with a
   `localhost:8787` cookie. So sign-in itself works correctly even split across two ports: the
   `State_Cookie` and `Session_Cookie` round-trip entirely within the Worker's origin.
2. The gap is only `fetch("/api/me")` calls made *from* a page rendered by `next dev` at
   `localhost:3000` — those need `credentials: "include"` plus the Worker's CORS allow-origin to
   carry the `Session_Cookie` cross-origin. This is why `GET /api/health`, `GET /api/me`, and
   `POST /api/auth/logout` all go through the CORS-enabled `/api/*` router with
   `Access-Control-Allow-Credentials: true` and a literal (non-wildcard) `Access-Control-Allow-Origin`
   in development only.

This keeps `next dev`'s hot reload for everyday UI work (Requirement 2.1) while
`pnpm wrangler dev` alone is the faithful, single-origin rehearsal of production (Requirement 2.2),
and avoids inventing a bespoke dev proxy server that would have to be maintained and kept in sync
with `wrangler.jsonc`. In Production the Worker and the site are the same origin, so CORS plays no
role there and `SameSite=Lax` cookies work the ordinary way (Req 2.3/2.4 govern the `Secure` flag,
not CORS).

`landing_page/.dev.vars.example` lists every `.dev.vars` key (Requirement 2.5, 15.7):

```
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
ENVIRONMENT=development
```

`.dev.vars` is already covered by the root `env*` ignore rule in `landing_page/.gitignore`; the design
keeps that rule as-is (Requirement 2.5 is already satisfied by existing `.gitignore` content).

## Components and Interfaces

### Database schema (Drizzle)

```ts
// worker/db/schema.ts
export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  githubId: integer("github_id").notNull().unique(),
  login: text("login").notNull(),
  name: text("name").notNull(),
  avatarIndex: integer("avatar_index").notNull(), // CHECK 0–24, enforced in migration SQL
  timezone: text("timezone").notNull().default("UTC"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  lastSeenAt: integer("last_seen_at", { mode: "timestamp" }).notNull(),
});

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(), // sha256 hex of the session token — never the token itself
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
});
```

The generated migration SQL additionally declares
`CHECK (avatar_index >= 0 AND avatar_index <= 24)` on `users` (Requirement 3.3) and
`ON DELETE CASCADE` on the `sessions.user_id` foreign key (Requirement 3.5), since Drizzle's SQLite
builder does not emit a `CHECK` constraint by itself. Migration file:
`landing_page/migrations/0000_init.sql`, generated with `drizzle-kit generate` and applied with
`wrangler d1 migrations apply`.

### GitHub App OAuth sequence

```mermaid
sequenceDiagram
    participant B as Browser
    participant W as Worker (/api/auth/*)
    participant G as GitHub

    B->>W: GET /api/auth/login?return=/profile&tz=Europe/Lisbon
    W->>W: state = random(128+ bits)<br/>validate return & tz, default if invalid
    W->>B: Set-Cookie State_Cookie{state, return, tz}<br/>302 -> github.com/login/oauth/authorize?client_id&state
    B->>G: GET authorize?...
    G->>B: 302 -> /api/auth/callback?code=...&state=...
    B->>W: GET /api/auth/callback?code&state (cookie: State_Cookie)
    W->>W: compare state to State_Cookie; mismatch/missing -> redirect auth=failed, clear cookie, no GitHub call
    W->>W: clear State_Cookie (one-time use)
    W->>G: POST /login/oauth/access_token {client_id, client_secret, code}
    G->>W: {access_token} or {error}
    W->>G: GET /user  Authorization: Bearer <token>
    G->>W: user JSON
    W->>W: validate with Zod; discard token
    W->>W: upsert users row by github_id (insert: random avatarIndex 0-24; update: login/name/last_seen_at/timezone)
    W->>W: create sessions row; token = random(256+ bits); id = sha256(token)
    W->>B: Set-Cookie Session_Cookie{token}<br/>302 -> remembered return path
```

Each step maps directly onto Requirements 4 and 5:

- `GET /api/auth/login` (Req 4.1–4.10): generates `state`, validates `return` with the return-path
  validator (`worker/lib/return-path.ts`), validates `tz` with `isValidTimeZone()`, stores all three
  in one `HttpOnly`, `SameSite=Lax`, `Path=/api/auth/callback`, ≤10-minute State_Cookie, and 302s to
  `https://github.com/login/oauth/authorize?client_id=…&state=…`. No PKCE/signing key is used
  (Req 4.9) — the state comparison alone is the CSRF defense, which is sufficient because the value
  travels only in an `HttpOnly` cookie an attacker cannot read or forge.
- `GET /api/auth/callback` (Req 5.1–5.12): compares `state` to the cookie *before* making any
  outbound call; clears the cookie unconditionally on first use so it cannot be replayed (Req 5.3);
  on an `error` query param (e.g. `access_denied`) redirects with `auth=denied` to the *return* path
  rather than `/graveyard` (Req 5.6, which names the return path, distinct from 5.2's hard-coded
  `/graveyard` on a state mismatch); validates both the token-exchange response and the `GET /user`
  response with Zod and discards unrecognized fields and the token itself once used (Req 5.4, 5.9,
  5.12).
- Upsert logic (Req 5.7, 5.8) lives in `worker/routes/auth.ts` as a single Drizzle
  `insert ... onConflictDoUpdate` keyed on `github_id`, so the "assign avatar only once" guarantee
  falls out of the SQL rather than needing a read-then-branch race.

### Session model

- **Token**: `crypto.getRandomValues` into 32 bytes (256 bits), hex-encoded → the cookie value.
- **Storage**: `sessions.id = sha256Hex(token)`; the raw token is never written anywhere (Req 6.1, 6.2, 6.9).
- **Expiry**: `expires_at = now + 30d` at creation. On any authenticated request, if
  `expires_at - now < 15d`, the Worker extends `expires_at` to `now + 30d`, reissues the
  Session_Cookie with a refreshed `Max-Age`, and updates `users.last_seen_at` (Req 6.7). This check
  runs in the shared `requireSoul()` middleware used by `/api/me` and (in later phases) every other
  authenticated route.
- **Cookie name**: `__Host-revenant_session` in Production (requires `Secure`, `Path=/`, no `Domain`
  — exactly what `__Host-` enforces, Req 6.8) and plain `revenant_session` in Local_Dev, since
  `__Host-` cookies are rejected over plain HTTP.
- **Cookie flags**: `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` in Production only (Req 6.3, 2.3,
  2.4), `Max-Age` = seconds until `expires_at`.
- **Sign-out semantics**: because validity is re-checked against the `sessions` table on every
  request (Req 6.5/6.6), deleting the row on logout immediately invalidates every copy of that
  cookie anywhere, satisfying "logout takes effect even if a copy of the cookie remains elsewhere"
  from `requirements.md`'s introduction.

### API contract

All responses are JSON; errors use `{"error": {"code": string, "message": string}}` and never
include a stack trace, secret or internal id (Req 1.7, 15.4). All schemas are Zod; the Worker parses
every GitHub response and every request body it reads.

| Endpoint | Method | Request | Success | Errors |
|---|---|---|---|---|
| `/api/health` | GET | — | `200 {"ok":true}` | — |
| `/api/auth/login` | GET | query `return?`, `tz?` | `302` to GitHub, sets State_Cookie | `500` JSON error if `GITHUB_CLIENT_ID`/secret missing (Req 4.10) |
| `/api/auth/callback` | GET | query `code?`, `state?`, `error?`; State_Cookie | `302` to return path, sets Session_Cookie, clears State_Cookie | `302` to `/graveyard?auth=failed` (state mismatch/missing, exchange or user-fetch failure) or to `<return>?auth=denied` (GitHub `error` param) |
| `/api/auth/logout` | POST | Session_Cookie (optional); `Origin` header | `204`, clears Session_Cookie | `403` JSON if `Origin` is set and not the Worker's own origin (Req 7.3); `405` JSON for non-POST |
| `/api/me` | GET | Session_Cookie | `200 {"id","login","name","avatarIndex"}`, header `Cache-Control: no-store` | `401` JSON if no valid Session |
| `/api/*` (no match) | any | — | — | `404` JSON error |
| `/api/*` (unhandled throw) | any | — | — | `500` JSON error, no internals |

`shared/me.ts`:

```ts
export const MeResponseSchema = z.object({
  id: z.number().int(),
  login: z.string(),
  name: z.string(),
  avatarIndex: z.number().int().min(0).max(24),
});
export type Me = z.infer<typeof MeResponseSchema>;
```

Both `worker/routes/me.ts` (to build the response) and `src/lib/api/me.ts` (to validate the response)
import this one definition, satisfying Req 8.6.

### Frontend data layer

```
src/lib/api/
  client.ts     request<T>(path, schema, init?) — adds credentials:"include", parses with Zod, throws typed ApiError
  me.ts          getMe(): Promise<Me | null>  (null on 401)
  auth.ts         loginUrl(returnPath?: string, tz?: string): string; logout(): Promise<void>
  use-soul.ts     useSoul() hook
```

`useSoul()` state machine (Req 10.4–10.8):

```ts
type SoulState =
  | { status: "loading" }
  | { status: "signed-out"; error?: true }
  | { status: "signed-in"; soul: Me };
```

It fetches `/api/me` once on mount via a module-level cache/subscription (not once per component) so
every consumer (top bar, profile) shares one request and one result (Req 10.5). A `401` resolves to
`signed-out`; a network error or `>=500` resolves to `signed-out` with `error: true` but never throws
into the render tree, so the cinematic shell (lightning, hymn, cursor) keeps running per
Requirement 14.4. `logout()` optimistically flips to `signed-out` immediately after the API call
settles, even on failure (Req 10.8), because the session cookie-clearing on the server is the source
of truth and a stuck "signed-in" UI with a dead session is worse than a premature "signed-out" UI.

`src/lib/user.ts` is reduced to exactly the fields Requirement 10.10 keeps on sample data
(`rank`, `nextRank`, `streak`, `pastQuests`, `pastXp`); `title`, `handle` and `userAvatar()` are
removed (Req 9.5, 9.3, 10.9). `AVATARS[avatarIndex]` (from `src/lib/avatars.ts`, already indexed
0–24 — confirmed by reading that file) replaces every `userAvatar()` call.

### UI states

**Top bar** (`src/components/underworld/topbar.tsx`): `UserPill` currently always renders the bell
and the avatar/title/handle block from `USER`/`userAvatar()`. It becomes a small state switch driven
by `useSoul()`, keeping the *same* outer `motion.div` (so the entrance animation, delay and
`AnimatePresence` for notifications are unaffected — Req 11.4, 12.5):

- `loading`: render the pill shell (same border/background/size) with no bell and no identity text,
  so the bar never reflows when the state resolves (Req 12.3, 12.4).
- `signed-out`: a "Sign in with GitHub" pill, same height/animation timing (`TOPBAR_T.pill`), bell
  hidden (Req 12.1, 12.5). `onClick` builds
  `loginUrl(currentScenePathWithGraveId, Intl.DateTimeFormat().resolvedOptions().timeZone)` — scene
  path comes from `useScene()`'s `scene`/`grave`, mapped through the existing `SCENE_PATH`/`urlFor`
  pattern already in `experience.tsx` (Req 12.2) — plays the existing whoosh-and-themed-transition
  (reduced-motion aware, Req 12.6, 14.6) before `window.location.assign(url)`.
- `signed-in`: the existing bell + avatar + name/login markup, but the two text lines read
  `soul.name` / `soul.login` instead of `USER.title` / `USER.handle`, with `truncate` added for
  long values (Req 11.6), and the avatar keeps `id="topbar-avatar"` (Req 11.5) sourcing
  `AVATARS[soul.avatarIndex]`. A new keyboard-reachable sign-out control (icon button with
  `aria-label="Sign out"`) sits in the pill; activating it calls `logout()` and, once `useSoul()`
  flips to `signed-out`, the same pill-mount entrance animation plays for the signed-out pill
  (Req 11.3, 11.4).

**Profile** (`src/components/profile/profile.tsx`): `Avatar` and the heading/handle block read from
`useSoul()` instead of `USER`/`userAvatar()` while `signed-in`; the `#topbar-avatar` fly-in, cover
animation and staggered entrance are unchanged (Req 13.1, 13.2). While `loading`, the existing cover
lower/entrance plays, with the identity text replaced by a themed skeleton (shimmering bar) instead
of real text, so no layout jump happens on resolve (Req 13.5, 13.6). While `signed-out`, the stats,
perks, activity grid and tended-graves sections are replaced by one themed panel with a "Sign in
with GitHub" button that calls `loginUrl("/profile", tz)` (Req 13.3, 13.4); the cover, avatar socket
and heading area keep rendering so the scene never looks broken. When `useSoul()` moves from
`loading` to `signed-in` the real sections mount in place, inside the same `AnimatePresence`-less
tree Profile already uses, so no page reload or scene change happens (Req 13.6).

**Auth result banner**: a small top-of-viewport banner mounted once in `Experience` (not per-scene)
reads `auth` from `window.location.search` on mount, shows "Sign-in didn't go through — try again"
(`auth=failed`) or "Sign-in was cancelled" (`auth=denied`) for a few seconds, and removes the `auth`
param with `window.history.replaceState` so the message does not reappear on refresh and no
navigation/reload occurs (Req 12.7).

## Data Models

```mermaid
erDiagram
    USERS {
        integer id PK
        integer github_id "unique"
        text login
        text name
        integer avatar_index "0-24"
        text timezone
        integer created_at
        integer last_seen_at
    }
    SESSIONS {
        text id PK "sha256(token)"
        integer user_id FK
        integer created_at
        integer expires_at
    }
    USERS ||--o{ SESSIONS : "has"
```

- `users.github_id` unique (Req 3.2); `avatar_index` CHECK 0–24 (Req 3.3); `created_at`/`last_seen_at`
  stored as Unix-epoch integers (Drizzle `mode: "timestamp"` maps `Date` ↔ integer).
- `sessions.id` is the lookup key (the hash), so a session lookup is a primary-key read — no table
  scan over hashes.
- `sessions.user_id` references `users.id` `ON DELETE CASCADE` (Req 3.5); not used by any route in
  this phase (there is no "delete account" endpoint yet) but required by the schema itself.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a
system — essentially, a formal statement about what the system should do. Properties serve as the
bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Two pieces of this feature are pure functions with a wide input space and clear invariants: the
return-path validator (Requirement 17.5, 17.6) and the `/api/me` shared schema's round trip
(Requirement 17.13). Prework below (via the `prework` tool) covers every acceptance criterion in
`requirements.md`; the rest of the requirements describe side-effecting HTTP/OAuth/session flows or
UI rendering, which are covered as integration and example tests in the Testing Strategy instead.

### Property 1: Return-path validator always yields an allowed path

*For any* candidate string passed as the `return` query value, `validateReturnPath()` SHALL return
either one of the three Allowed_Scene_Paths (`/`, `/graveyard`, `/graveyard?grave=<id>` with
`id` matching `^[A-Za-z0-9._-]{1,100}$`, or `/profile`) or the literal default `/graveyard`, and
SHALL NEVER return a value that is absolute, protocol-relative, contains a backslash, or contains a
control character.

**Validates: Requirements 4.3, 4.4, 4.6, 17.5**

### Property 2: Return-path validation is idempotent

*For any* string `p` that `validateReturnPath()` accepts as already-allowed, calling
`validateReturnPath(validateReturnPath(p))` SHALL equal `validateReturnPath(p)`.

**Validates: Requirements 17.6**

### Property 3: `/api/me` response round-trips through its shared schema

*For any* value accepted by `MeResponseSchema` (any `login`/`name` string, any integer `id`, any
`avatarIndex` from 0 to 24), serializing it to JSON and parsing that JSON text back with
`MeResponseSchema` SHALL produce a value deeply equal to the original.

**Validates: Requirements 8.6, 17.13**

### Property 4: Session token hash is a deterministic, one-way function of the token

*For any* randomly generated session token, hashing it twice with `sha256Hex()` SHALL produce the
same hash both times, and the stored `sessions.id` SHALL never equal the raw token for any
non-empty token.

**Validates: Requirements 6.1, 6.2, 17.7**

### Property 5: Avatar index is always in range and stable per account

*For any* sequence of sign-ins by the same `github_id`, the `avatarIndex` returned on the first
sign-in SHALL be an integer from 0 to 24, and every subsequent sign-in by that same `github_id`
SHALL return that identical `avatarIndex`.

**Validates: Requirements 5.7, 9.1, 9.2, 17.10**

## Error Handling

- **Zod validation failures** (GitHub token response, GitHub user response, request query params):
  caught at the boundary where parsing happens; the auth routes treat any parse failure the same as
  a failed exchange — no session created, redirect with `auth=failed` (Req 5.4, 5.5). No Zod error
  detail reaches the browser.
- **Unhandled exceptions** anywhere under `/api/*`: a single Hono `app.onError` handler logs a
  minimal server-side message (no secret, no token, no stack to the client) and returns
  `500 {"error":{"code":"internal_error","message":"Something went wrong."}}` (Req 1.7, 15.4).
- **Unmatched `/api/*` routes**: Hono's `app.notFound` returns
  `404 {"error":{"code":"not_found","message":"Not found."}}` (Req 1.6).
- **Missing environment values**: `worker/env.ts` parses `env` with Zod on first use inside a
  request; a failure surfaces as `500` from `/api/auth/login` specifically (Req 4.10) without naming
  which variable was missing, and is cached so later requests in the same isolate fail fast.
- **Cross-origin logout**: a `POST /api/auth/logout` whose `Origin` header is present and does not
  equal the Worker's own origin gets `403` and the session is left untouched (Req 7.3); logout
  called same-origin or with no `Origin` header (non-browser clients) proceeds normally.
- **Frontend network/5xx on `/api/me`**: `useSoul()` catches the error, sets `signed-out` with
  `error: true`, and the shell keeps animating; no error boundary interrupts the scene (Req 10.7,
  14.4).
- **Invalid `avatarIndex` from the API**: the API_Client validates every `/api/me` response against
  `MeResponseSchema`, whose `avatarIndex` field is bounded 0–24; a response failing that bound fails
  Zod parsing, which `useSoul()` treats as the network-error branch — `signed-out` with `error: true`
  (Req 9.4).

## Testing Strategy

**Tooling**: Vitest 5 with `@cloudflare/vitest-plugin` (the current name for what
`wrangler`/Cloudflare docs historically called `@cloudflare/vitest-pool-workers` — that package is
deprecated in favor of `@cloudflare/vitest-plugin`, which supports Vitest `^4.1.0 || ^5.0.0`) to run
Worker tests inside the real Workers runtime (Miniflare) with the actual `wrangler.jsonc` bindings.
Frontend unit tests (the `useSoul()` hook, API client) run under the same Vitest config without the
Workers plugin, or in a separate `vitest.config.ts` project if the two environments conflict.
Property-based tests use **fast-check**, run through Vitest with `fc.assert(fc.property(...))`, each
configured for a minimum of 100 runs (`{ numRuns: 100 }`).

**Dual approach**:

- **Unit/integration tests** (Vitest + `@cloudflare/vitest-plugin`, GitHub HTTP mocked, e.g. with
  `vi.stubGlobal("fetch", ...)` or `msw`) cover the stateful, example-shaped acceptance criteria:
  missing/mismatched `state` rejected without contacting GitHub (Req 17.2), session cookie flags
  correct per environment (Req 17.3), a `state` cannot be replayed (Req 17.4), expiry/renewal/
  rejection of expired or unknown tokens (Req 17.8), `GET /api/me` 401 vs 200 (Req 17.9), returning
  vs. new GitHub account avatar behaviour as a concrete example (Req 17.10, complementing Property 5),
  logout deletes the session and rejects cross-origin `Origin` (Req 17.11), and the `/api/health`
  and 404/500 JSON error shapes.
- **Property-based tests** (fast-check) cover Properties 1–5 above: generate arbitrary strings for
  the return-path validator (including crafted absolute/protocol-relative/backslash/control-character
  payloads as part of the generator's shrink space, not just curated examples), arbitrary
  `MeResponseSchema`-shaped objects for the round-trip test, and arbitrary byte strings for the token
  hash test. Each test is tagged with a comment naming the design property, e.g.:

  ```ts
  // Feature: 01-auth, Property 1: Return-path validator always yields an allowed path
  it("never returns an unsafe path", () => {
    fc.assert(
      fc.property(fc.string(), (candidate) => {
        const result = validateReturnPath(candidate);
        expect(ALLOWED_PATHS_OR_DEFAULT(result)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });
  ```

- **Frontend tests**: `useSoul()` tested with mocked `fetch` for the three states and the error-flag
  branch (Req 10.4, 10.6, 10.7, 10.8); top bar and profile UI-state rendering tested with a small
  number of concrete unit tests per state (loading/signed-in/signed-out), not property tests —
  rendering a fixed set of UI states is an enumerable example space, not a universal property, so PBT
  does not add value there (per the "UI rendering" exclusion in this workflow's PBT guidance).
- **No test makes a real network call to GitHub** (Req 17.12); all GitHub interaction is mocked at
  the `fetch` boundary in `worker/github/client.ts`.
- `pnpm test` runs Vitest once, no watch mode (`vitest run`), satisfying Req 17.1.

**Packages to add** (names only; no install performed in this phase):

- Worker runtime: `hono`, `zod`, `drizzle-orm`
- Worker dev/build: `drizzle-kit`, `wrangler`, `@cloudflare/workers-types`
- Testing: `vitest`, `@cloudflare/vitest-plugin`, `fast-check`

## Local dev and owner-only setup

This section is operational detail the Owner carries out by hand (documented fully in the
`landing_page/README.md` "Backend setup" section the tasks will add — Requirement 16):

1. **GitHub App** (Owner, via github.com/settings/apps): app name, homepage URL, callback URLs for
   both `http://localhost:8787/api/auth/callback` (Local_Dev) and
   `https://<production-host>/api/auth/callback` (Production); permissions read-only (no write
   scopes); **webhook left inactive** this phase (it is turned on in phase 3); **"Request user
   authorization (OAuth) during installation" enabled now**, even though installation itself ships
   in phase 3, so that flow is ready to sign users in too; generate a client secret and store it only
   in `.dev.vars` / Worker secrets, never in the repo.
2. **Wrangler auth and resources** (Owner): `wrangler login`; `wrangler d1 create revenant`; create a
   KV namespace (`wrangler kv namespace create CACHE`); copy the resulting `database_id`/`id` values
   into `wrangler.jsonc`.
3. **Migrations**: `drizzle-kit generate` to produce the SQL in `landing_page/migrations/`, then
   `wrangler d1 migrations apply revenant --local` for Local_Dev and
   `wrangler d1 migrations apply revenant --remote` for Production.
4. **Secrets**: `wrangler secret put GITHUB_CLIENT_ID`, `wrangler secret put GITHUB_CLIENT_SECRET`
   for Production; the same two keys plus `ENVIRONMENT=development` go in `.dev.vars` locally, named
   exactly in `landing_page/.dev.vars.example`.
5. **Running and deploying**: `pnpm build && pnpm wrangler dev` for the single-origin rehearsal (or
   `pnpm dev` alongside `pnpm wrangler dev` for day-to-day UI work, per the Local Development section
   above); `pnpm build && pnpm wrangler deploy` to ship.

These steps are documentation only — later tasks write them into the README; this agent run performs
none of them.
