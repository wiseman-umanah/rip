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

## Quests setup (phase 3)

Quests are made from a grave's real signals and checked against GitHub. Nothing on this list is done by code; each
step is an Owner action. `<host>` is `rip.wisemanumanah.workers.dev` (or your own domain later).

### 1. GitHub App changes

In **GitHub → Settings → Developer settings → GitHub Apps → Revenant → Edit**:

| Setting | Value | Why |
| ------- | ----- | --- |
| Repository permission **Pull requests** | Read-only | Finds the soul's pull request from `resurrect/<name>` and sees when it is merged |
| Repository permission **Checks** | Read-only | "Fix the failing build" reads check runs on the soul's branch |
| Repository permission **Commit statuses** | Read-only | Older CI services report through statuses, not checks |
| Metadata, Contents, Issues, Actions | Read-only (unchanged) | Already set in phase 2 |
| **Webhook → Active** | On | Pushes and pull requests mark claims for checking at once |
| **Webhook URL** | `https://<host>/api/github/webhook` | The route that verifies the signature and marks claims |
| **Webhook secret** | A long random string (`openssl rand -hex 32`) | Every delivery is checked against it; deliveries without it are refused |
| **Setup URL** | `https://<host>/api/github/setup` | After a soul installs the App on their fork, GitHub sends them back here so the install is linked to them |
| **Redirect on update** | On | The same link happens when they change the install later |
| **Request user authorization (OAuth) during installation** | **Off** | Sign-in already happens with "Light the Candle"; turning this on breaks the Setup URL flow |
| **Subscribe to events** | `push`, `pull_request`, `check_suite`, `check_run`, `workflow_run` | The events the webhook acts on; anything else is answered 202 and ignored |

Every permission stays read-only. Revenant never writes to anyone's repository.

After saving, GitHub asks every installation to accept the new permissions. Accept it on your own install
(**Settings → Applications → Installed GitHub Apps → Revenant**), or the scanner keeps the old permissions.

### 2. Secret and variable

```bash
pnpm wrangler secret put GITHUB_WEBHOOK_SECRET   # paste the same string as the App's Webhook secret
```

`GITHUB_APP_SLUG` is the App's name in its public address (`https://github.com/apps/<slug>`), here `revenantrip`.
It is not secret, so it is already set in `vars` in `wrangler.jsonc`; change it there if the App is renamed:

```jsonc
"vars": { "ENVIRONMENT": "production", "GITHUB_APP_SLUG": "revenantrip" }
```

Without the slug the panel hides the optional "install on your fork" link. Without the webhook secret the webhook
route answers 503; quests still work, the poll just finds the work up to 10 minutes later.

### 3. Migration and deploy

```bash
pnpm db:migrate:local             # applies migrations/0002_quests.sql to the local D1
pnpm db:migrate:remote            # the same on production
pnpm build && pnpm wrangler deploy
```

Apply the remote migration **before** deploying: the new code reads the new tables.

`wrangler.jsonc` now has two crons:

- `*/10 * * * *`: the scanner (phase 2).
- `5-55/10 * * * *`: the Verification_Poll, offset by 5 minutes so the two never share a minute.

The Free plan allows 5 cron triggers per account; Revenant uses 2. Check **Workers → rip → Settings → Triggers** after
deploying: both should be listed.

### 4. Testing the webhook locally (optional)

GitHub can't reach `localhost`, so a local webhook needs a tunnel (for example `cloudflared tunnel --url
http://localhost:8787`). That is your choice and not required: the install link and the webhook only make checks
faster. The poll finds every claim without them. To test without a tunnel, use **App settings → Advanced → Recent
Deliveries → Redeliver** against the deployed Worker, or the Worker tests (`worker/routes/webhook.test.ts`).

### 5. End-to-end rehearsal (Owner)

Do this once on a real repository you own, made to look like a grave (or on a real grave with a small fix):

1. Sign in, open the grave, **Start quest** on one quest.
2. Fork the repository, then `git switch -c resurrect/<name>`, make the fix and push the branch to your fork.
3. Press **Check my work**. The ghost terminal shows the command and a `✓` or `✗` line. A `✗` names what is missing.
4. When every claimed quest is verified, the ship card offers **Open a pull request**. Open it against upstream.
5. Merge the pull request (you own the upstream in this rehearsal). Within 10 minutes (sooner with the webhook) the
   grave shows **RISEN**, you get the 100 XP, and the profile lists it.
6. Check **Workers → rip → Logs** for `verify poll: stop=… groups=… requests=…` lines.

### 6. Request budget

Each invocation (cron run, request or webhook) has its own cap of **45** subrequests (`subrequestBudget` in
`worker/jobs/weights.ts`, below the Free limit of 50). GitHub, npm, PyPI, OSV, KV and D1 calls all count. The budget
code refuses any call past the cap, so no row below can exceed 45.

| Work | Typical | Worst case | Notes |
| ---- | ------- | ---------- | ----- |
| Generating a grave's quests (first open) | a few | 45 | Once per grave; reads stored scan signals first |
| **Check my work**, four claims | ~16 | 45 | One verification group; at most once every 30 s per soul |
| One Verification_Poll run | ~32 (2 groups) | 45 | Stops before a group that wouldn't fit; due claims first |
| One webhook delivery | 2–4 | 45 | Marks claims due in D1, then at most one verification group after the response |

GitHub core requests per hour, from the two crons at their caps: scanner 6 × 45 = 270, poll 6 × 45 = 270, so at
most **540** an hour, about 11% of the 5,000-an-hour App limit (the target is under 80%, 4,000). Check my work and
webhooks add to this, but each is throttled (30 s per soul) or capped, and conditional requests answered 304 don't
count against GitHub's limit.

On **Workers Paid**, the only change is raising `subrequestBudget`; the CPU limit no longer applies. Nothing else
needs to change.

## Progression (phase 4)

XP, levels, perks, streaks, the activity grid and notifications are real and stored. Nothing about progress lives
only in the browser.

- **XP ledger** (`xp_events`): one row per thing earned, never edited: a verified quest (24 XP), a rising (merged
  100, revived fork 50, and the other 50 if a revived fork is later merged). It is the single source for XP, level,
  quests fixed, graves risen, streaks and the activity grid. Rows are written by `settleProgress`
  (`worker/lib/progression.ts`) right after a verification run records something new, and again on every profile
  read, so the ledger can never fall behind. Writing the same event twice is a no-op.
- **Levels and ranks** (`shared/progression.ts`): level *n* needs 50·n·(n−1) XP (0, 100, 300, 600, 1000, …).
  Ranks: Wandering Soul (1), Restless Spirit (2), Lantern Bearer (3), Grave Warden (5), Bone Whisperer (8),
  Revenant (12).
- **Perks**: the six rules from `product.md`, computed on the server from the ledger and stored with the time they
  were earned (`perks_earned`). Midnight Shift uses the soul's timezone (sent by the browser at sign-in).
- **Streaks**: consecutive days, on the soul's own clock, with at least one verified quest. A streak whose last day
  was yesterday is still alive but at risk.
- **Notifications** (`notifications`, kept 90 days): a banshee wails (a rescan found more open issues on a grave
  you're working on), a candle was lit (another soul took a quest on a grave you buried or are working on), your
  pull request merged, a grave rose in your fork, a perk unlocked, your streak is at risk (sent once, after 18:00 on
  your clock). `GET /api/notifications`, `POST /api/notifications/read`.
- **Profile API**: `GET /api/me/profile` returns XP, level, streak, the year of activity, perks, the graves you're
  tending and your risings.

**Owner steps:** apply the migration (`pnpm db:migrate:remote`, which now includes `0003_progression.sql`) before
deploying. Existing verified quests and risings are added to the ledger the first time each soul's profile is read
or their next verification runs; nothing else is needed.

**Budget:** a verification run that records something new spends 2 more subrequests settling the ledger (still
inside the 45 cap; skipped and caught up on the next profile read if the run is out of budget). The banshee notice
costs a rescan 2 more, and the poll's hourly housekeeping (prune old notifications, streak warnings) keeps 3 back.

## Launch (phase 5)

### What is in place

- **Rate limits** (Cloudflare's rate limiting binding, `ratelimits` in `wrangler.jsonc`): every `/api` request is
  limited to 120 a minute per IP; signed-in writes (claims, checks, bury, mark read, delete account) to 30 a minute
  per soul. Over the limit: 429 with `Retry-After: 60`. The GitHub webhook and `/api/health` are never limited.
  Limits apply in every environment except `development` (`wrangler dev`, tests). If the limiter fails, requests
  go through.
- **Validation**: every request body and parameter is parsed with Zod before use; webhooks are checked against
  their HMAC signature; every signed-in write refuses a cross-origin request (CSRF).
- **Security headers**: the API sets them in `worker/index.ts` (`default-src 'none'`, `X-Frame-Options: DENY`,
  HSTS, nosniff). The static site's are in `public/_headers`, including a Content-Security-Policy that only allows
  this origin.
- **Monitoring**: Workers Logs is on (`observability` in `wrangler.jsonc`). Unhandled Worker errors are logged as
  `unhandled error <name> <method> <path>`. Browser errors (uncaught errors, rejected promises, a scene that fails
  to render) are sent to `POST /api/errors` and logged as `client error {…}`, with links, emails and tokens
  scrubbed. No third-party service is involved. `GET /api/health?deep=1` checks D1 and KV and answers 503 if either
  fails; point any uptime monitor at it.
- **Legal**: `/privacy` and `/terms`, linked from the landing page, the sign-in prompt and the profile.
  **Read both and change anything you don't agree with before launch** (`src/app/privacy/page.tsx`,
  `src/app/terms/page.tsx`). The contact link (`SITE.contact` in `src/lib/site.ts`) points at this repository's
  issue tracker; change it if the repository is private or you prefer an email.
- **Account deletion**: "Delete my account" at the bottom of the profile calls `DELETE /api/me`, which deletes the
  soul and, through `ON DELETE CASCADE`, their sessions, claims, logs, risings, XP, perks, notifications and install
  links. Graves they buried stay listed without their name.
- **CI**: `.github/workflows/ci.yml` runs lint, type check, tests and build on every push to `main` or `staging`
  and on pull requests.

### Check error reporting once (Owner)

```bash
curl -s -X POST -H "Authorization: Bearer $ADMIN_TOKEN" https://<host>/api/admin/test-error   # answers 500
```

Then open **Workers → rip → Logs**: a line `unhandled error TestError POST /api/admin/test-error` should be there.
For the browser side, run this in the site's console and look for `client error`:

```js
fetch("/api/errors", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "test", message: "hello from the console", path: "/" }) })
```

### Staging and production (Owner)

Production deploys from `main`, staging from a `staging` branch. Both use Cloudflare Workers Builds (the
dashboard's GitHub integration), with separate databases, KV namespaces and GitHub Apps.

1. Create the staging resources and put their ids into `env.staging` in `wrangler.jsonc` (replacing the
   zero placeholders):

   ```bash
   pnpm wrangler d1 create revenant-staging
   pnpm wrangler kv namespace create CACHE --env staging
   pnpm wrangler d1 migrations apply revenant-staging --remote --env staging
   ```

2. Create a second GitHub App, `revenantrip-staging` (same settings as production, every URL on the staging
   host `https://rip-staging.<your-subdomain>.workers.dev`). Then set its secrets on the staging Worker:

   ```bash
   pnpm wrangler secret put GITHUB_CLIENT_ID --env staging
   pnpm wrangler secret put GITHUB_CLIENT_SECRET --env staging
   pnpm wrangler secret put GITHUB_APP_ID --env staging
   pnpm wrangler secret put GITHUB_APP_PRIVATE_KEY --env staging
   pnpm wrangler secret put GITHUB_APP_INSTALLATION_ID --env staging
   pnpm wrangler secret put GITHUB_WEBHOOK_SECRET --env staging
   ```

3. In the Cloudflare dashboard, connect each Worker to the repository (**Workers → <worker> → Settings → Build**):

   | Setting | Production (`rip`) | Staging (`rip-staging`) |
   | ------- | ------------------ | ----------------------- |
   | Git branch | `main` | `staging` |
   | Root directory | `landing_page` | `landing_page` |
   | Build command | `pnpm build` | `pnpm build` |
   | Deploy command | `npx wrangler deploy` | `npx wrangler deploy --env staging` |
   | Build variable `NEXT_PUBLIC_SITE_URL` | the production URL | the staging URL |

   Turn off "non-production branch builds" on both, so each Worker only deploys its own branch.

4. Apply migrations before merging a change that adds one: staging with `--env staging`, production with
   `pnpm db:migrate:remote`.

### Custom domain (Owner)

1. Add the domain to Cloudflare, then **Workers → rip → Settings → Domains & Routes → Add → Custom domain**.
2. Set the build variable `NEXT_PUBLIC_SITE_URL` to `https://<domain>` and rebuild (it makes the OG image URL
   absolute).
3. In the GitHub App: change the Homepage URL, add `https://<domain>/api/auth/callback` as a callback URL (keep the
   workers.dev one until the switch is done), and change the Setup URL and Webhook URL to the new host.
4. Optionally turn off the `workers.dev` route afterwards (**Domains & Routes**).

### Before you announce it

- Read `/privacy` and `/terms` and adjust them.
- Try the site on a phone and a mid-range laptop. The animation code pauses when the tab is hidden, caps the
  canvas at 2× pixel density, drops the custom cursor on touch screens and honours reduced motion, but it has not
  been profiled on real devices.
- Run the end-to-end rehearsal from phase 3.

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
  shards) and `grave-panel.tsx` (contents, quests, ship card, ghost terminal).
- `components/profile/profile.tsx`: the profile, including the avatar's flight from the top bar and the activity grid.
- `components/cursor.tsx`: the will-o'-wisp. The arrow and finger cursors are SVGs in `public/cursors/`, set in `globals.css`.
- `lib/progress.ts` (the profile from `/api/me/profile`), `lib/notifications.ts` (the bell, from `/api/notifications`),
  `lib/perks.ts` (perk art and names), `lib/avatars.ts`.
- `components/graveyard/`: The Public Graveyard. `graveyard.tsx` (layout and entrance timeline `T`),
  `grave-card.tsx` (tilt, candle, Open Grave), `spiders.tsx` (web, web spider, crawlers),
  `floating-ghosts.tsx` (cursor-aware ghosts).
- `lib/repos.ts`: the frontend grave type and spirit styles; graves come from `/api/graves`.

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

`public/_headers` sets long caching on hashed assets and the security headers (including the Content-Security-Policy);
both options honour it. For staging and production from two branches, see "Launch (phase 5)" above.
