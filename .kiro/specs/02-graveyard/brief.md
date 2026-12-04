# Phase 2 — A real graveyard

## Goal

Fill The Public Graveyard with real abandoned public GitHub repos, scored and explained from real signals, replacing
the 10 invented graves in `landing_page/src/lib/repos.ts`. Phase 1 (sign-in, Worker, D1, KV) is live in production at
`https://rip.wisemanumanah.workers.dev`.

## Scope

### 1. GitHub access for the server (no user tokens are stored)
- The scanner authenticates as the **GitHub App installation** on the owner's account: sign a JWT with the app's
  private key (RS256 via Web Crypto), exchange it for an installation access token, cache that token in KV until
  shortly before it expires. New secrets: `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` (PKCS#8 PEM — document the
  `openssl pkcs8 -topk8 -nocrypt` conversion, because GitHub hands out PKCS#1), `GITHUB_APP_INSTALLATION_ID`.
- For local development without the app key, allow an optional `GITHUB_TOKEN` (fine-grained PAT, public read only)
  as a fallback. Never both required.
- One small GitHub REST client (`worker/github/`) with: Zod-validated responses, ETag/`If-None-Match` caching in KV
  (304s don't count against the rate limit), and reading `x-ratelimit-remaining`/`reset` so jobs stop early instead of
  failing. Verify against GitHub's docs which endpoints need which app permissions for **public** repos, and list any
  read-only permission the owner must add to the app.

### 2. Discovery job (Cron Trigger)
- Candidates from the search API: last push ≥ 12 months ago, not archived, not a fork, not a template, has a license,
  ≥ 10 stars, has open issues. Search returns at most 1,000 results per query, so slice queries (by language and
  pushed-date / star windows) and keep a resumable cursor in D1. Stay under 30 search requests/minute.
- Languages: anything GitHub reports; card styling falls back gracefully for languages outside the current five.
- Each cron invocation processes a bounded batch (Workers CPU/time limits) and is idempotent.
- Re-scan known graves on a slower cadence (e.g. weekly); mark a grave **revived** (hide it) if it receives new
  pushes, and **removed** if the repo is deleted, archived or made private.

### 3. Signals → haunt score (0–100) → tier
Pure, unit-tested functions over a `GraveSignals` object. Starting weights (tune with fixtures, keep in one place):
- **Silence** (0–30): days since last push, saturating around 4 years.
- **Unanswered issues & PRs** (0–20): open issues/PRs older than 30 days with no maintainer reply (approximate via
  comment counts and author association if exact data costs too much quota).
- **CI** (0–20): failing on the default branch 20, no CI at all 8, passing 0. Read the latest default-branch commit's
  check runs / combined status.
- **Dependencies** (0–15): for npm (`package.json`) and PyPI (`requirements.txt` / `pyproject.toml`), how far behind
  the registries the pinned/declared versions are, and whether any are deprecated. Go/Rust: best effort or skip.
- **Vulnerabilities** (0–15): look up declared dependency versions on **OSV.dev** (free, no key). We cannot read other
  people's Dependabot alerts.
Tier = Whisper / Restless / Poltergeist / Banshee by 25-point bands (as the UI already does). Stars do not raise the
score; they rank graves within the list ("impact").

### 4. Cause of death
A pure, unit-tested function that picks one short epitaph phrase from the strongest signal, in the voice of the
current sample data ("a build nobody fixed", "dependency hell", "silence after 40 unanswered issues",
"a deprecated dependency", "an expired API key" is out — only claims we can back with a signal).

### 5. Burying (owner submissions)
`POST /api/graves/bury { repo: "owner/name" }`, signed-in only. Phase 1 does not keep user tokens, so verify ownership
as: the repo's owner login equals the Soul's login (personal repos). Organisation repos are out of scope this phase.
Run the same signal scan immediately; accept only repos that meet the abandonment criteria, otherwise return a themed
explanation ("this one still breathes: last push 3 weeks ago").

### 6. API
- `GET /api/graves?query=&tier=&language=&cursor=&limit=` — server-side search (name, owner, description, language,
  cause), stable sort (score desc, stars desc), cursor pagination, plus totals for the status line
  (`shown/total spirits · N banshees · M risen`).
- `GET /api/graves/:id` — full details: real stars, born (created year), died (last push year), last push date, silent
  days, description, license, default branch, signals summary, cause, score, tier, and the top-level file tree (Git
  Trees API, depth ≤ 2, cached in KV for 24 h) with **needs-fix markers derived from signals** (CI workflow files when
  CI fails, the manifest when dependencies are outdated/vulnerable).
- Public endpoints (no sign-in), cacheable (`Cache-Control` with a short max-age), JSON errors as in phase 1.
- Grave ids are stable and URL-safe (e.g. `owner--name`, lower-case), since `/graveyard?grave=<id>` links must work.

### 7. Frontend
- Replace `GRAVES` with API data through `src/lib/api/` (same `Grave` shape where possible; widen `Language` to string
  with a default chip colour). Card stone art chosen deterministically from the id.
- The loader waits for the first page of graves on a direct visit to `/graveyard`; on the landing → graveyard
  transition, prefetch graves right after launch so the cards never wait. Themed loading, error and empty states.
- "Dig deeper" (load the next page) at the bottom of the grid, in the existing style; search queries the server
  (debounced); the status line uses the API totals.
- The grave panel reads `/api/graves/:id`: real stats, real tree and markers. **Quests stay sample data in this phase**
  (phase 3), but they must not claim fixes for files that don't exist — derive the sample quest text from the real
  tree/signals where trivial, otherwise keep it generic.
- Sign-in, the cinematic transitions, sounds and reduced-motion handling all stay intact.

### 8. Ops
- `pnpm scan:local` (or a documented `wrangler dev --test-scheduled` + curl) to fill a local D1 for development.
- A documented rate-limit budget (requests per cron run, per hour) and the cron schedule in `wrangler.jsonc`.
- README "Backend setup": app private key + installation steps, new secrets, permissions to add.

## Out of scope
Quests, claims, verification, webhooks (phase 3); XP/perks/notifications (phase 4); org-repo burying.

## Acceptance criteria
- Scoring, tiering and cause-of-death have unit tests with fixtures; the GitHub client, discovery batching and the
  bury route have tests with mocked GitHub/npm/PyPI/OSV responses (no real network in tests).
- Discovery is idempotent, resumable, and stays inside GitHub's limits (documented budget).
- With the app key configured, the graveyard shows real repos with real data; search and paging hit the server;
  `/graveyard?grave=<id>` deep links work; all transitions unchanged.
- `pnpm lint`, `npx tsc --noEmit`, `pnpm test`, `pnpm build` pass.
