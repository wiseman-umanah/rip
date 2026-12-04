# Revenant — landing page

A haunted graveyard for abandoned open-source code.

Next.js 16 (App Router, Turbopack) · Tailwind CSS 4 · TypeScript · Motion

```bash
pnpm install
pnpm dev          # http://localhost:3000
pnpm build && pnpm start   # serves the static export in out/
```

## Environment

| Variable               | Purpose                                                                 |
| ---------------------- | ----------------------------------------------------------------------- |
| `NEXT_PUBLIC_SITE_URL` | Public origin, used to make the OG image URL absolute                   |

## Backend setup

The API is a Cloudflare Worker (`worker/`, Hono + D1 + KV) that also serves the static site. Everything in this
section is an **Owner action**: creating the GitHub App, `wrangler login` and `wrangler d1 create` are done by you,
not by Kiro. No real secret goes in any tracked file.

### 1. Create the GitHub App

GitHub → Settings → Developer settings → GitHub Apps → New GitHub App:

- **Name:** Revenant (or any free name). **Homepage URL:** your production URL.
- **Callback URLs:** register **every** deployment's callback: `http://localhost:8787/api/auth/callback` and
  `https://<production-host>/api/auth/callback`. The Worker sends `redirect_uri` (its own origin + `/api/auth/callback`)
  on every sign-in, and GitHub rejects one that is not registered.
- **Request user authorization (OAuth) during installation:** leave it **off** until phase 3. An install-initiated
  callback carries no `state`, so the Worker would reject it.
- **Webhook:** inactive for this phase.
- **Permissions:** read-only only (no write access to anything). The scanner's permissions are listed in
  [Scanner setup](#scanner-setup-phase-2).
- Create the app, then **Generate a new client secret** and copy the client id and secret.

### 2. Cloudflare resources

```bash
pnpm wrangler login
pnpm wrangler d1 create revenant            # copy database_id into wrangler.jsonc
pnpm wrangler kv namespace create CACHE     # copy id into wrangler.jsonc
pnpm db:generate                            # only when worker/db/schema.ts changes
pnpm db:migrate:local                       # local D1 (state in .wrangler/, git-ignored)
pnpm db:migrate:remote                      # production D1
pnpm wrangler secret put GITHUB_CLIENT_ID
pnpm wrangler secret put GITHUB_CLIENT_SECRET
```

### 3. Local variables (`.dev.vars`, git-ignored)

Copy `.dev.vars.example` to `.dev.vars`:

| Key                    | Purpose                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------- |
| `GITHUB_CLIENT_ID`     | Client id of the GitHub App                                                                       |
| `GITHUB_CLIENT_SECRET` | Client secret of the GitHub App                                                                   |
| `ENVIRONMENT`          | `development` for local cookies and CORS. Anything else (the `production` default) is production |
| `FRONTEND_ORIGIN`      | Optional, development only, `http://localhost:<port>`. Set it only when you run `pnpm dev` (:3000) against `wrangler dev` |

`FRONTEND_ORIGIN` is used only when it is set. With it, sign-in returns to that origin and CORS allows it. Without
it, the Worker redirects same-origin and sends no CORS allow-origin, which is what you want for `wrangler dev` alone.
In `.dev.vars.example` it is commented out: uncomment it only for the `pnpm dev` + `wrangler dev` pair.

### 4. Run and deploy

```bash
pnpm dev                          # Next on :3000; run `pnpm wrangler dev` too and set FRONTEND_ORIGIN
pnpm build && pnpm wrangler dev   # single-origin rehearsal of production on :8787 (leave FRONTEND_ORIGIN unset)
pnpm wrangler deploy              # deploy
```

For `pnpm dev`, set `NEXT_PUBLIC_API_ORIGIN=http://localhost:8787` (see `.env.example`).

## Scanner setup (phase 2)

The scanner finds abandoned repos and scores them. Like everything above, **these are Owner actions**: Kiro never
creates the key, installs the app, runs `wrangler secret put`, applies a remote migration or runs the live check.
No real value goes in a tracked file.

### 1. Permissions to add to the GitHub App

GitHub App settings → Permissions & events → Repository permissions. All are **Read-only**:

| Permission | Why the scanner needs it |
| ---------- | ------------------------ |
| Metadata   | Repository facts (stars, license, archived, fork, language). GitHub grants it to every app. |
| Contents   | File trees, the latest commits (last human activity) and the dependency manifest (`package.json`, `requirements.txt`, `pyproject.toml`). |
| Issues     | The oldest open issues and pull requests, to count the ones nobody answered. |
| Actions    | Build state of the default branch. |

If the build state still comes back empty after the live check below, also add read-only **Checks** and
**Commit statuses**. Saving new permissions asks the installation's owner to accept them.

### 2. Private key and install

1. In the App settings, **Generate a private key**. GitHub downloads a `.pem` file in PKCS#1 form
   (`-----BEGIN RSA PRIVATE KEY-----`).
2. The Worker reads PKCS#8, so convert it:
   ```bash
   openssl pkcs8 -topk8 -nocrypt -in downloaded-key.pem -out revenant-key-pkcs8.pem
   ```
   The result starts with `-----BEGIN PRIVATE KEY-----`. Keep it outside the repo.
3. **Install App** (left menu of the App settings) → install it on your own account. All repositories is fine, the
   scanner only reads public data.
4. The installation id is the number at the end of the URL of the installation's settings page,
   `https://github.com/settings/installations/<installation id>`. The App id is on the App's settings page ("About").
5. Store them as Worker secrets (each command asks for the value):
   ```bash
   pnpm wrangler secret put GITHUB_APP_ID
   pnpm wrangler secret put GITHUB_APP_INSTALLATION_ID
   pnpm wrangler secret put GITHUB_APP_PRIVATE_KEY < revenant-key-pkcs8.pem
   ```
   Optional: `pnpm wrangler secret put ADMIN_TOKEN` (see "Seeding the graveyard").

### 3. New `.dev.vars` keys

Names and meaning only. Copy the commented lines from `.dev.vars.example` and fill them in.

| Key                          | Purpose |
| ---------------------------- | ------- |
| `GITHUB_APP_ID`              | Id of the GitHub App |
| `GITHUB_APP_PRIVATE_KEY`     | The PKCS#8 key. On one line, write line breaks as `\n` |
| `GITHUB_APP_INSTALLATION_ID` | Id of the App's installation on your account |
| `GITHUB_TOKEN`               | Optional fallback, accepted in every environment. Used only when the App set above is incomplete |
| `ADMIN_TOKEN`                | Optional. Enables `POST /api/admin/scan`. Unset means that route answers 404 |

Creating `GITHUB_TOKEN`: GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** →
Generate. Resource owner: you. Repository access: **Public repositories** (read-only). Add no other permission.

### 4. Live smoke check (Owner)

Phase 2 assumes that an installation token can read **other owners' public repos** and call **search**. GitHub's docs
do not state it, so check it once with real credentials:

```bash
pnpm db:migrate:local
pnpm build
pnpm scan:local
```

Read the last log line, `scan run: stop=<reason> requests=<n> scored=<n>`:

- `requests` above 0 and no `rate_limited` or `no_credentials`: the credentials work for search and public repos.
- `stop=no_credentials`: the keys are missing or malformed (the PEM must be PKCS#8).
- `stop=rate_limited` or `scored=0` on every run, or 403/404 in the log: the installation token cannot do it. Remove
  the three `GITHUB_APP_*` keys, set `GITHUB_TOKEN` instead and run it again. The same applies in production:
  `pnpm wrangler secret put GITHUB_TOKEN`, then delete the App secrets, so the token is the one in use.

### 5. Database

```bash
pnpm db:migrate:local             # applies migrations/0001_graves.sql (and 0000) to the local D1
pnpm db:migrate:remote            # the same on production: wrangler d1 migrations apply revenant --remote
```

### 6. Running a scan

```bash
pnpm scan:local                   # one scan batch against the local D1 (needs `pnpm build` once)
```

`scan:local` starts `wrangler dev --test-scheduled`, fires the scheduled handler once and stops. With no credentials
it prints the missing key names and exits with a non-zero status. To drive it by hand instead:

```bash
pnpm wrangler dev --test-scheduled
curl "http://localhost:8787/__scheduled?cron=*%2F10+*+*+*+*"
```

### 7. Seeding the graveyard (`POST /api/admin/scan`)

After the first deploy the cron fills the graveyard slowly. To go faster, set `ADMIN_TOKEN` and call the route. Each
call runs exactly one scan batch (the cron's entry point) with its own budget and answers
`{ "requestsUsed": n, "stop": "...", "gravesScored": n }`. Without `ADMIN_TOKEN` the route answers 404; a wrong token
answers 401. The token is compared in constant time and never logged.

```bash
for i in $(seq 1 20); do
  curl -s -X POST -H "Authorization: Bearer $ADMIN_TOKEN" https://<production-host>/api/admin/scan
  echo
  sleep 5
done
```

Stop when `stop` is `rate_limited`, or when it is `no_work` for several calls in a row.

### 8. Schedule and request budget

`wrangler.jsonc` sets one cron, `*/10 * * * *` (6 runs an hour). Each run order: rescan graves that are due, score
pending candidates, then one discovery search page.

- **Workers Free:** 50 subrequests per invocation (fetch, KV and D1 calls all count). `subrequestBudget` in
  `worker/jobs/weights.ts` is **45**, and **6** of them are kept for discovery (`discoveryReserve`). A Free cron run
  has 10 ms of CPU, so the search asks for `searchPerPage` 30 results and `searchPagesPerRun` 1 page, and only the
  fields the scanner uses are validated.
- **Workers Paid:** removes the CPU limit and raises the subrequest limit. Raising `subrequestBudget` is the only
  change needed; `searchPerPage` and `searchPagesPerRun` can go up too if you want faster discovery.

Rate budget, from the constants in `weights.ts`. The 45 subrequests are shared by every source, so each row is its
own worst case, and the rows cannot all reach their maximum in the same run.

| Source | Max per run | Max per hour (6 runs) | Share of the limit |
| ------ | ----------- | --------------------- | ------------------ |
| GitHub core (repo, commits, checks, issues, contents) | 45 | 270 | 5.4% of 5,000 per hour (limit 80% = 4,000) |
| GitHub search | 1 (`searchPagesPerRun`, never above `searchRequestsPerRun` 10) | 6 | at most 1 request a minute, limit 30 per minute |
| npm registry | 39 (45 minus the 6 reserved) | 234 | no documented limit |
| PyPI | 39 (same pool as npm) | 234 | no documented limit |
| OSV.dev | 1 per scored grave, at most 39 | 234 | no documented limit |

In practice a scored grave costs about 16 subrequests, so a run scores 2 or 3 graves. `POST /api/admin/scan` and the
bury route use their own invocations, with the same 45 cap each.

### Tests

`pnpm test` runs Vitest. The Worker tests use `@cloudflare/vitest-plugin` (renamed from
`@cloudflare/vitest-pool-workers`).

## How it fits together

`/`, `/graveyard` and `/profile` render the same `Experience` (`components/experience.tsx`) with a different starting scene.
It owns the backdrop (sky, lightning, bats) and switches scenes with `AnimatePresence`. The URL changes with
`history.pushState`, so the move between pages is one continuous animation. The `{Revenant}` logo has a shared
`layoutId`, which lets Motion fly it from the hero into the top bar.

- `components/hero.tsx`: the landing scene, with its entrance and its exit (the camera push).
- `components/underworld/`: what stays on screen past the gates. `underworld.tsx` (web, spiders, ghosts, and
  swapping graveyard ⇄ profile) and `topbar.tsx` (logo, search, user pill, notifications).
- `components/grave-panel/`: the open grave. `wall-breach.tsx` (cracks, jagged clip-path, seam of light,
  shards) and `grave-panel.tsx` (contents, quests, push & merge).
- `components/profile/profile.tsx`: the profile, including the avatar's flight from the top bar and the activity grid.
- `components/cursor.tsx`: the will-o'-wisp. The arrow and finger cursors are SVGs in `public/cursors/`, set in `globals.css`.
- `lib/progress.ts`, `lib/perks.ts`, `lib/user.ts`, `lib/avatars.ts`, `lib/notifications.ts`: sample state and data.
- `components/graveyard/`: The Public Graveyard. `graveyard.tsx` (layout and entrance timeline `T`),
  `grave-card.tsx` (tilt, candle, Open Grave), `spiders.tsx` (web, web spider, crawlers),
  `floating-ghosts.tsx` (cursor-aware ghosts).
- `lib/repos.ts`: sample graves; swap for real data.

- `components/launch.tsx`: the ghost loading screen. Preloads the scene images and fonts with a real
  progress counter, then the ghost flies into the `{Revenant}` logo (shared `layoutId`).
- `components/revenant-logo.tsx`: the wordmark from `{Revenant}.txt`, each letter its own path, plus the ghost.
- `components/ghost.tsx`: the ghost artwork with an SVG face. Blinks; eyes flare red on a strike.
- `components/lightning.tsx`: canvas lightning, sky flash, and the `--flash` CSS variable (0..1) that
  the tree, ground, hand, pumpkins and logo use to light up.
- `lib/strike.ts`: strike event bus. `onStrike(fn)` to react, `requestStrike()` to call one down.
- `lib/sound.ts`: every sound, synthesised with Web Audio (no files): thunder, wind, ghost moans, a
  witch's cackle, bats, the loader's heartbeat + drone, the hymn (playing throughout the visit), the wall cracking, the bell, the quest chime and the resurrection swell. The
  laugh is a real recording: see `public/sounds/CREDITS.md`. Sound is on by default; browsers only allow
  audio after a first click/tap/key press, so until then the bottom-right sound button pulses.
- `lib/sound-files.ts`: drop recordings in `public/sounds/` and list them here to replace any synthesised effect.
- `components/haunting.tsx`: every 10–20s a flock of bats crosses the sky, a ghost moans (the logo ghost
  fades) or a witch cackles (the pumpkins flare). Big strikes can scare bats out too.

Images live in `src/assets` as WebP; the OG image is `public/og-image.webp`.
With `prefers-reduced-motion`, lightning does not flash (strikes only rumble) and ambient loops stop.

## Deploying to Cloudflare (dashboard + GitHub)

The site is a static export (`output: "export"`): `pnpm build` writes plain files to `out/`.

**Cloudflare Pages:** Workers & Pages → Create → Pages → Connect to Git → pick the repo, then:

| Setting                | Value                                         |
| ---------------------- | --------------------------------------------- |
| Framework preset       | None (or "Next.js (Static HTML Export)")       |
| Root directory         | `landing_page` (if the repo root is `rip/`)    |
| Build command          | `pnpm build`                                  |
| Build output directory | `out`                                         |
| Env vars (build)       | `NEXT_PUBLIC_SITE_URL`                        |

Node comes from `.node-version` (22), pnpm from `packageManager` in package.json. If the build log
shows the wrong pnpm, add the env var `PNPM_VERSION=12.15.0`.

**Or as a Worker:** Workers & Pages → Create → Import a repository → same root directory, build command
`pnpm build`, deploy command `npx wrangler deploy` (reads `wrangler.jsonc`, which serves `out/`).

`public/_headers` sets long caching on hashed assets and basic security headers; both options honour it.
