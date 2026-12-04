# Design Document

## Overview

Phase 2 turns the invented graves in `src/lib/repos.ts` into real, scored, abandoned public GitHub
repositories. It adds, inside the one Worker from phase 1:

- a **GitHub App client** (`worker/github/app-client.ts`, new) that signs a JWT and exchanges it for a
  cached installation token, alongside the existing OAuth client (`worker/github/client.ts`, unchanged);
- a **Registry client** (`worker/github/registry-client.ts`, new) for npm, PyPI and OSV.dev;
- a **Scanner** (`worker/jobs/`, new) driven by one Cron Trigger every 10 minutes, doing rescan → score
  pending → discovery, each bounded by one `Subrequest_Budget` constant (default 45);
- two new D1 tables (`graves`, `scan_slices`) plus a `discovery_cycle` singleton row, added by migration
  `0001_graves.sql`;
- two new public routes, `GET /api/graves` and `GET /api/graves/:id`, and one signed-in route,
  `POST /api/graves/bury`;
- a typed `Graves_Client` and `Graves_Store` in the frontend, replacing `GRAVES`/`findGrave` with
  server data while keeping the `Grave` shape and the cinematic loading rules.

No user GitHub token is ever stored: the Scanner reads as the GitHub App installation (or, in
Local_Dev, an optional fine-grained `GITHUB_TOKEN`). The design keeps phase 1's conventions: Hono routes,
Zod validation of every request and every external response, Drizzle for D1, `errorBody()` JSON errors,
and `shared/` as the one place response shapes live for both the Worker and the frontend.

## Verified facts and sources

All verified today (2026-12-04); cited here because no further web lookups were done while writing
this design.

- **Workers limits** — Free plan: 10 ms CPU time/invocation, 50 subrequests/invocation, 6 simultaneous
  connections waiting on response headers, 128 MB memory, 100,000 requests/day; Paid: 5 min CPU time,
  10,000 subrequests/invocation (and `limits.cpu_ms`/subrequest ceilings are configurable in `wrangler`).
  A **subrequest** is any `fetch()` call *or* any KV/R2/D1 operation; each HTTP redirect hop counts
  separately; Cache API calls share the same quota. Cron Triggers get 15 minutes of wall time regardless
  of plan. Free accounts get 5 Cron Triggers, Paid 1,000.
  https://developers.cloudflare.com/workers/platform/limits/ (modified 2026-11-25)
- **Cron Triggers** are declared in `wrangler.jsonc` under `triggers.crons`; a deploy replaces the
  previous schedule outright; the dashboard shows the last 100 invocations.
  https://developers.cloudflare.com/workers/configuration/cron-triggers/
- **GitHub search** — authenticated REST search (repositories, issues, etc.) is rate-limited to
  30 requests/minute (code search is 10/minute and requires auth); unauthenticated search is
  10/minute. Search returns at most 1,000 results for any one query, `per_page` maxes at 100, a query
  has at most 256 characters and 5 `AND`/`OR`/`NOT` operators, and a search scans at most 4,000
  repositories server-side, with `incomplete_results: true` on a server-side timeout. This is why
  Search_Slices exist: they keep every slice's `total_count` at or under 1,000.
  https://docs.github.com/en/rest/search/search
- **GitHub REST rate limits** — an installation access token's primary limit is at least 5,000
  requests/hour, +50/hour for each repository beyond 20 the installation can access, capped at 12,500
  (15,000 on GHEC); a user-to-server token is a flat 5,000/hour. Secondary limits: no more than 100
  concurrent requests, no more than 900 points/minute per REST endpoint (a GET costs 1 point), and no
  more than 90 seconds of total CPU time per 60 seconds of wall time. Rate state is reported on every
  response via `x-ratelimit-limit/remaining/used/reset/resource`. On 403/429, GitHub says: honor
  `Retry-After` if present; otherwise if `x-ratelimit-remaining` is `0`, wait until `x-ratelimit-reset`;
  otherwise wait at least one minute with exponential backoff. `GET /rate_limit` itself does not count
  against the primary limit.
  https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
- **Conditional requests** — send a stored `ETag` back as `If-None-Match`; a `304` returned to a request
  carrying a valid `Authorization` header does **not** count against the primary rate limit (it still
  counts as one Cloudflare subrequest, since the fetch happened). Getting 304s reliably requires sending
  identical parameters and a stable sort on list endpoints. GitHub's guidance is to make requests
  serially and to follow redirects (a permanent 301 on a repository means it was renamed or transferred —
  update the stored URL/owner); it also says not to repeatedly poll a URL that returns 404.
  https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api
- **Installation tokens** — sign a JWT with the app's private key, then `POST
  /app/installations/{id}/access_tokens`; the returned token expires one hour after issuance. Since
  2026-04-27 these tokens use a new stateless format (`ghs_<app-id>_<...>`) and are not a fixed 40
  characters, so the client must never validate a token by length. Phase 1's `worker/github/client.ts`
  already sends `X-GitHub-Api-Version: 2022-11-28`; this design keeps that same pinned version for every
  GitHub request (GitHub's current docs show `2026-03-10` as the latest version, but pinning phase 1's
  value keeps both GitHub clients on one version and avoids an unreviewed behavior change).
  https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app
- **Permissions** — repository metadata endpoints (`GET /repos/{owner}/{repo}`, `/languages`,
  `/contributors`, `/license`, `/stats/*`) need only "Metadata: read", which every GitHub App is granted
  automatically. `GET /repos/{owner}/{repo}/issues` needs "Issues: read". Contents, trees and commit
  endpoints need "Contents: read". Check runs and workflow runs need "Actions: read". GitHub's docs did
  **not** confirm, and this run did not verify, whether an installation token scoped to the Owner's own
  installation can read arbitrary *other* owners' public repositories, or call the search API at all.
  This is recorded as Assumption 3 below, with a required live smoke check and a documented fallback.
  https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps
- **OSV.dev** — `POST https://api.osv.dev/v1/querybatch` with
  `{"queries":[{"package":{"name","ecosystem"},"version"}]}` returns one result per query, in the same
  order, each only carrying vulnerability ids and a `modified` timestamp (a second call per id is needed
  for full detail, which this design does not need). Pagination (`next_page_token`) only applies when a
  single query has over 1,000 vulnerabilities or the batch's total exceeds 3,000 — far above what one
  grave's 25 dependencies produce. No rate limit is currently documented. The response is capped at
  32 MiB over HTTP/1.1. Ecosystem names are `"npm"` and `"PyPI"`. One batch call per grave scan is one
  Cloudflare subrequest.
  https://google.github.io/osv.dev/post-v1-querybatch/ and https://google.github.io/osv.dev/api/
- **npm registry** — `GET https://registry.npmjs.org/{package}` with
  `Accept: application/vnd.npm.install-v1+json` returns the small "abbreviated" document, with
  `dist-tags.latest` and the per-version `deprecated` string; the full (non-abbreviated) document can
  exceed 10 MB per package and must not be requested. Scoped package names (`@scope/name`) must be
  URL-encoded as `@scope%2fname`.
  https://github.com/npm/registry/blob/main/docs/responses/package-metadata.md
- **PyPI JSON API** — `GET https://pypi.org/pypi/{project}/json` returns `info.version` (the latest
  release) and a `vulnerabilities` array scoped to the latest release (unused here, since OSV.dev is the
  single source of vulnerability truth); the `releases` map is deprecated and this design never reads it.
  https://docs.pypi.org/api/json/

## Architecture

### One cron run, three phases, one budget

```mermaid
flowchart TD
    A[Cron Trigger fires, */10 * * * *] --> B[acquireRunBudget: Subrequest_Budget=45, Discovery_Reserve=6]
    B --> C{GitHub credentials configured?}
    C -- no --> Z[log no_credentials, exit]
    C -- yes --> D[Rescan_Job: graves with next_scan_at in the past]
    D --> E[Score pending Candidates, stars desc then id asc]
    E --> F{budget left > Discovery_Reserve?}
    F -- no --> Y[log reserve, exit]
    F -- yes --> G[Discovery_Job: next Search_Slice page]
    G --> H[log requests used and the stop reason]
```

Rescan and scoring share one request-budget counter; the Discovery_Job never starts a search request
once fewer than `Discovery_Reserve` (6) subrequests remain, so a worst case of zero graves to
rescan/score always leaves room for at least one search page. Every phase ends the run outright — never
just that phase — on a rate-limit failure, so a half-finished phase never leaves partial writes (see
Requirement 6.8 and Error Handling below).

### Why the budget, concretely

Per Verified Facts, a subrequest is any `fetch`, KV op or D1 op. Scoring one Candidate needs (Requirement
6.2): 1 repository GET, 1 latest-commit GET, 1 check-runs GET, 1 combined-status GET, 1 commits page (100,
for Last_Activity_At), 1 issues/PRs page, 1 manifest file GET, 1 npm/PyPI call per unique dependency (up
to 25, batched down — see below), 1 OSV.dev batch call, plus 1 KV read (ETag/installation-token cache)
and 1 D1 write. Registry lookups are the one place the raw count could run away, so the design caches each
distinct package's registry lookup in KV for the run's lifetime is unnecessary (KV itself costs a
subrequest); instead the Scorer takes an already-deduplicated dependency list and the Registry_Client
issues one npm/PyPI request per **unique** package name actually found (typically far fewer than 25 in
practice, and capped at 25 by Requirement 3.4). The worked budget below assumes the common case of a
small JS/TS manifest with ~6 unique dependencies:

| step | subrequests |
| --- | --- |
| installation token (cached in KV, ~1/hour) | 0 (amortized) |
| repo GET (ETag'd, often a 304) | 1 |
| latest commit + check-runs + combined-status | 3 |
| commits page ×1 | 1 |
| issues/PRs page ×1 | 1 |
| manifest file GET | 1 |
| npm/PyPI GETs (deduplicated, ≈6) | 6 |
| OSV.dev batch (1 call for all deps) | 1 |
| KV read (rate-limit/ETag bookkeeping) | 1 |
| D1 write (grave + signals) | 1 |
| **total per graded grave** | **≈16** |

With `Subrequest_Budget` 45 and `Discovery_Reserve` 6, rescanning/scoring may use up to 39, which fits
**2 fully-scored graves** per run with slack, or more when manifests are smaller or ETags return 304s
(304s still cost a subrequest but skip the dependency/OSV calls entirely when `pushed_at` is unchanged —
see the Rescan_Job short-circuit below). At 6 runs/hour that is roughly 12–20 graves/hour scored on Free,
comfortably inside the 80%-of-5,000/hour GitHub budget (Requirement 22.3) since GitHub-only requests
(repo, commit, checks, status, commits page, issues page, manifest ≈ 7 of the 16) dominate. The
Discovery_Job's reserved 6 subrequests cover 1 search request, 1 KV rate-limit read, 1–2 D1 writes for
new/updated Candidates and slack for a slice-split write — see Requirement 5's worked example in
Components and Interfaces.

Moving to Paid only changes the `SUBREQUEST_BUDGET` constant (plus, optionally, `limits.cpu_ms` in
`wrangler.jsonc` if a run ever needs more than 10 ms of CPU, which registry/GitHub-bound I/O rarely does
since waiting on `fetch` is not CPU time).

### GitHub client layering

```mermaid
flowchart LR
    S[Scanner / Bury route] --> AC[app-client.ts: getInstallationToken]
    S --> GC[github-scan-client.ts: typed GitHub REST calls]
    S --> RC[registry-client.ts: npm/PyPI/OSV]
    AC -->|cached token| KV[(CACHE: KV)]
    GC -->|ETag + body cache| KV
    GC -->|rate-limit bookkeeping| KV
    GC --> GH[(api.github.com)]
    RC --> NPM[(registry.npmjs.org)]
    RC --> PYPI[(pypi.org)]
    RC --> OSV[(api.osv.dev)]
    S --> DB[(D1: graves, scan_slices)]
```

`worker/github/client.ts` (phase 1's OAuth sign-in client) is untouched. The new
`worker/github/app-client.ts` owns JWT signing and installation-token caching; the new
`worker/github/scan-client.ts` owns every REST call the Scanner needs (repo, commits, checks, issues,
contents, trees, search) built on top of `app-client.ts`'s token, sharing the same typed-failure shape
(`network | http | github_error | invalid_shape | not_found | rate_limited`) so callers branch once.

### KV (Cache) vs D1 (Database) usage

Every KV and D1 operation is a counted subrequest, so each is used only where its properties (TTL,
single-key reads) are needed:

| data | store | key | TTL | why |
| --- | --- | --- | --- | --- |
| Installation_Token | KV | `gh:install-token` | token expiry − 5 min (≈55 min) | short-lived secret, must not touch D1 |
| Rate-limit remaining/reset | KV | `gh:ratelimit` | until next reset (bounded) | read once per run before any request |
| ETag + validated body | KV | `gh:etag:<url-hash>` | 7 days | avoids re-validating in D1; 304s still cost 1 subrequest but skip downstream calls |
| Git tree for a grave | KV | `gh:tree:<grave-id>` | 24 hours | Requirement 14.6; read on every details request otherwise |
| Scan_Cursor / scan_slices / discovery_cycle | D1 | `scan_slices`, `discovery_cycle` tables | durable | must survive restarts and be queryable/orderable |
| Grave rows + signals | D1 | `graves` table | durable | source of truth for the API |

KV is never used for anything the API must query, filter or sort (that is D1's job); D1 is never used for
short-lived, single-key, expiring data (that is KV's job and would need manual expiry housekeeping).

### Local development

`pnpm scan:local` (new script) runs one in-process scan batch against the local D1 started by
`wrangler dev`/`vitest`, using the same Scanner entry point the cron handler calls, with credentials
read from `.dev.vars`. The alternative path, `wrangler dev --test-scheduled` plus
`curl "http://localhost:8787/__scheduled?cron=*/10+*+*+*+*"`, exercises the real `scheduled()` export.
Both are documented in the README (Requirement 23).

## Components and Interfaces

### New Worker modules

```
worker/
  github/
    app-client.ts       # JWT signing, installation-token cache, Fallback_Token selection
    scan-client.ts       # repo/commits/checks/issues/contents/trees/search, ETag + rate-limit aware
    registry-client.ts   # npm, PyPI, OSV.dev
  jobs/
    budget.ts            # pure request-budget tracker (see Correctness Properties)
    weights.ts            # Weights module: every constant and phrase named in Requirement 8-11, 22
    scorer.ts              # pure: Signals + Weights -> { score, components }
    tier.ts                 # pure: score -> Tier (re-exported by shared/tier.ts, see below)
    cause.ts                # pure: Signals + Weights -> epitaph string
    manifest-parser.ts       # pure: package.json / requirements.txt / pyproject.toml text -> deps[]
    grave-id.ts               # pure: join/split Grave_Id (re-exported by shared/grave-id.ts)
    discovery.ts               # Discovery_Job: slice selection, search, candidate insert
    rescan.ts                   # Rescan_Job: due graves, revival/removal detection
    score-candidate.ts           # orchestrates one grave's full scan (signals -> write)
    scheduled.ts                  # the Worker's `scheduled()` export; phase order + budget wiring
  routes/
    graves.ts                     # GET /api/graves, GET /api/graves/:id
    bury.ts                        # POST /api/graves/bury
  db/
    schema.ts (extended)           # + graves, scanSlices, discoveryCycle tables
shared/
  grave.ts                          # GraveSummarySchema, GraveDetailsSchema, cursor codec
  grave-id.ts                        # joinGraveId / splitGraveId (imported by Worker and src/lib/repos.ts)
  tier.ts                             # TIER_BANDS, tierFor (imported by Worker and src/lib/repos.ts)
src/lib/api/
  graves.ts                           # listGraves(), getGrave(), buryGrave() — typed, built on request()
src/lib/
  graves-store.ts                      # Graves_Store: latest-wins cache, lookup-by-id, prefetch
```

### GitHub App client (`worker/github/app-client.ts`)

```ts
export type AppCredentials =
  | { kind: "app"; appId: string; privateKeyPem: string; installationId: string }
  | { kind: "fallback"; token: string };

export function resolveCredentials(env: Bindings): AppCredentials | null; // R1.5-1.7, validated with Zod

export async function signAppJwt(
  appId: string,
  privateKeyPem: string,
  now: () => Date,
): Promise<GitHubResult<string>>; // RS256 via Web Crypto, iat = now-60s, exp <= iat+600s (R1.1)

export async function getInstallationToken(
  cache: KVNamespace,
  creds: AppCredentials,
  now: () => Date,
): Promise<GitHubResult<string>>; // reads/writes `gh:install-token` in KV, TTL = expiry - 5min (R1.3, R1.4)
```

`signAppJwt` and `getInstallationToken` never place key material, the JWT or the token in a thrown error,
a log line or a Database column (R1.9, R1.10); failures use the same typed-failure union as
`worker/github/client.ts`, extended with `rate_limited` and `not_found` (R2.8, R2.12).

### Scan GitHub client (`worker/github/scan-client.ts`)

```ts
export type ScanFailure = GitHubFailure | { ok: false; reason: "rate_limited"; retryAt: Date } | { ok: false; reason: "not_found" };

export async function getRepo(repo: RepoRef): Promise<GitHubResult<RepoInfo>>;
export async function getDefaultBranchHead(repo: RepoRef): Promise<GitHubResult<CommitRef>>;
export async function getCheckRunsAndStatus(repo: RepoRef, sha: string): Promise<GitHubResult<CiState>>;
export async function getRecentCommits(repo: RepoRef, perPage: 100): Promise<GitHubResult<CommitSummary[]>>;
export async function getOldestOpenItems(repo: RepoRef, perPage: 100): Promise<GitHubResult<IssueOrPrSummary[]>>;
export async function getFileContent(repo: RepoRef, path: string): Promise<GitHubResult<string | null>>; // null = 404
export async function getTree(repo: RepoRef, branch: string): Promise<GitHubResult<TreeEntry[]>>;
export async function searchRepositories(slice: SearchSliceQuery, page: number): Promise<GitHubResult<SearchPage>>;
export function readRateLimit(res: Response): RateLimitSnapshot; // x-ratelimit-remaining/reset (R2.7)
```

Every function sends the three fixed headers from Requirement 2.1 (`Accept: application/vnd.github+json`,
`User-Agent: revenant`, `X-GitHub-Api-Version: 2022-11-28`, matching the existing OAuth client), validates
its response with Zod, ignores unknown fields, and accepts an injectable `fetch` (R2.13, tested with no
real network call per R24.12). ETag storage/reuse (R2.4-R2.6) and the pre-flight reserve check (R2.9) live
in one shared `withEtagAndRateLimit()` wrapper used by every GET.

### Registry client (`worker/github/registry-client.ts`)

```ts
export async function getNpmLatest(pkg: string): Promise<RegistryResult<NpmLatest>>; // abbreviated doc only
export async function getPyPiLatest(pkg: string): Promise<RegistryResult<PyPiLatest>>;
export async function queryOsvBatch(
  deps: Array<{ name: string; ecosystem: "npm" | "PyPI"; version: string }>,
): Promise<RegistryResult<OsvBatchResult>>; // <=100 queries per call (R3.3), one call per grave
```

`RegistryResult<T>` mirrors `GitHubResult<T>`. A 404 from npm/PyPI resolves to "neither outdated nor
deprecated" (R3.6) rather than a failure; a network error, non-200 or invalid shape is a typed failure
that leaves the Dependencies/Vulnerabilities components unscored for this run (R3.5).

### Pure scoring modules

```ts
// worker/jobs/weights.ts — the one file every constant and phrase lives in (R8.9, R10.11, R11.9)
export const WEIGHTS = {
  silence: { max: 30, saturationDays: 1460 },
  unanswered: { max: 20, saturationCount: 40, staleDays: 30 },
  ci: { failing: 20, none: 8, passing: 0 },
  dependencies: { max: 15 },
  vulnerabilities: { max: 15, perVulnerability: 3 },
  abandonment: { silentMonthsCutoff: 12, minStars: 10 },
  burying: { silentMonthsCutoff: 6 },
  dependencyCap: 25,
  subrequestBudget: 45,
  discoveryReserve: 6,
  causePhrases: { /* every template string from R10.3-R10.9 */ },
} as const;

// worker/jobs/scorer.ts
export type CiState = "failing" | "none" | "passing";
export type GraveSignals = {
  silentDays: number;
  unansweredCount: number;
  ciState: CiState;
  dependenciesInspected: number;
  outdatedOrDeprecatedCount: number;
  vulnerableCount: number;
  ecosystem: "npm" | "pypi" | "none" | "unsupported";
};
export type ScoreResult = {
  score: number; // 0-100
  components: { silence: number; unanswered: number; ci: number; dependencies: number; vulnerabilities: number };
};
export function score(signals: GraveSignals): ScoreResult; // pure, no I/O, no clock read (R8.1)

// worker/jobs/tier.ts (re-exported as shared/tier.ts so the Worker and src/lib/repos.ts import one definition, R9.4)
export const TIER_BANDS = ["whisper", "restless", "poltergeist", "banshee"] as const;
export function tierFor(score: number): (typeof TIER_BANDS)[number];

// worker/jobs/cause.ts
export function causeOfDeath(signals: GraveSignals, weights: typeof WEIGHTS): string; // pure (R10.1)
```

The Scorer's formulas follow Requirement 8 exactly:

- Silence = `min(30, round(30 * silentDays / 1460))`
- Unanswered = `min(20, round(20 * unansweredCount / 40))`
- CI = `20` if `failing`, `8` if `none`, `0` if `passing`
- Dependencies = `0` if `dependenciesInspected === 0`, else
  `round(15 * outdatedOrDeprecatedCount / dependenciesInspected)`
- Vulnerabilities = `min(15, 3 * vulnerableCount)`
- `score = silence + unanswered + ci + dependencies + vulnerabilities`, always `0..100` by construction
  of the five caps.

### Manifest parser (`worker/jobs/manifest-parser.ts`)

```ts
export type Dependency = { name: string; versionSpec: string };
export function parsePackageJson(text: string): Dependency[]; // dependencies + devDependencies
export function parseRequirementsTxt(text: string): Dependency[];
export function parsePyprojectDependencies(text: string): Dependency[]; // project.dependencies (PEP 621)
export function pickExactVersion(dep: Dependency, ecosystem: "npm" | "PyPI"): string | null; // R3.7
```

Each parser is handed untrusted text and never throws (R11.3, R11.5): a file that is not valid JSON/TOML,
or a line that does not match the registry's name/version syntax, is skipped rather than failing the
scan. `pickExactVersion` returns `null` (meaning "don't query OSV.dev for this one") for any npm range
with an operator other than none, and selects the lowest version for a plain range per Requirement 3.7's
"lowest version of an npm range" rule; for PyPI, only an exact `==` pin yields a version.

### Request budget tracker (`worker/jobs/budget.ts`)

```ts
export type Budget = { readonly limit: number; readonly reserve: number; used: number };
export function createBudget(limit: number, reserve: number): Budget;
export function canSpend(budget: Budget, cost: number, keepReserve: boolean): boolean;
export function spend(budget: Budget, cost: number): Budget; // throws if it would exceed limit
```

This pure tracker is what `scheduled.ts` consults before every GitHub/registry/D1/KV call, and what the
Discovery_Job checks against `discoveryReserve` before issuing a search request (R6.1, R6.7).

### Discovery_Job (`worker/jobs/discovery.ts`)

```ts
export type SearchSlice = { id: string; query: string; page: number; state: "todo" | "running" | "done" };
export function buildInitialSlices(now: Date): SearchSlice[]; // date/star windows, see worked example below
export function nextSlice(slices: SearchSlice[]): SearchSlice | null; // oldest `todo` by id order
export function splitSlice(slice: SearchSlice, totalCount: number): SearchSlice[]; // R5.6-R5.8
export async function runDiscoveryStep(deps: {
  db: Db; scanClient: ScanClient; budget: Budget; now: () => Date;
}): Promise<{ requestsUsed: number; stop: "done_for_run" | "rest" | "rate_limited" }>;
```

**Worked slicing example** (Requirement 5.6-5.8): GitHub search caps any one query at 1,000 results and
4,000 server-scanned repositories. The initial slice set partitions by `pushed` date in rolling 30-day
windows going back from "12 months ago", crossed with star-count windows (`10..49`, `50..199`, `200..999`,
`1000..*`) only for windows whose unsliced `total_count` first query reports as over 1,000; most 30-day/
star-window pairs for repositories with ≥10 stars report well under 1,000, so the common case needs no
language split. When a slice still reports over 1,000 after date+star slicing, it is split further by
GitHub's top ~10 reported languages plus one `Unknown`-catchall slice (R5.6); if a single-day,
single-star-value slice still exceeds 1,000 (R5.8), the Discovery_Job reads only the first 1,000 results
(10 pages of 100) and marks it `done` rather than splitting infinitely. All slices and their `page`/`state`
live in the `scan_slices` table so a run that stops mid-slice resumes at the stored page (R5.9, R5.10).

### Rescan_Job (`worker/jobs/rescan.ts`)

```ts
export async function runRescanStep(deps: {
  db: Db; scanClient: ScanClient; budget: Budget; now: () => Date;
}): Promise<{ graveId: string; outcome: "scored" | "revived" | "removed" | "failed" } | null>;

export function computeLastActivityAt(commits: CommitSummary[]): Date; // ignores Bot_Commit (R-glossary)
export function isBotCommit(commit: CommitSummary): boolean; // login ends "[bot]" or githubUserType === "Bot"
export function decideRevival(stored: { pushedAt: Date; lastActivityAt: Date }, fresh: { pushedAt: Date; commits: CommitSummary[] }):
  | { revived: false; lastActivityAt: Date }
  | { revived: true; lastActivityAt: Date };
```

`decideRevival` is the pure core of Requirement 7.3-7.5: it is only ever asked to recompute
Last_Activity_At (which itself costs a commits-page subrequest) when `fresh.pushedAt` is strictly later
than `stored.pushedAt` — the cheap pre-check from Assumption 6 — and it reports `revived` only when the
recomputed, bot-filtered Last_Activity_At is strictly later than the stored value.

### score-candidate orchestration (`worker/jobs/score-candidate.ts`)

```ts
export async function scoreCandidate(deps: {
  db: Db; scanClient: ScanClient; registryClient: RegistryClient; budget: Budget; grave: GraveRow; now: () => Date;
}): Promise<"scored" | "failed" | "insufficient_budget">;
```

Reads every Signal named in Requirement 6.2, computes `score`/`causeOfDeath` with the pure functions
above, and writes `signals`, `score`, `causeOfDeath`, `scannedAt`, `nextScanAt`, `status` in one D1
statement (R6.3) — never a partial write (R6.8). On any typed failure it leaves the row untouched,
increments `consecutiveFailures`, and (R6.5) sets `nextScanAt` 24 hours out once `consecutiveFailures`
reaches 5.

### API routes

```ts
// worker/routes/graves.ts
graves.get("/graves", zValidator("query", ListGravesQuerySchema), handler);          // R13
graves.get("/graves/:id", zValidator("param", GraveIdParamSchema), handler);          // R14

// worker/routes/bury.ts
bury.post("/graves/bury", requireSoul, zValidator("json", BuryBodySchema), handler);  // R12
```

`ListGravesQuerySchema`, `GraveIdParamSchema` and `BuryBodySchema` live in `shared/grave.ts` next to the
response schemas, mirroring `shared/me.ts`'s pattern of one schema the Worker builds its response with
and the frontend validates against (R13.14, R14.15).

**Cursor codec** (R13.9, R13.16): the opaque cursor is `base64url(JSON.stringify({ score, stars, id }))`
of the last row returned; decoding rejects anything that is not valid base64url JSON matching
`{ score: number, stars: number, id: string }` (R13.10). `shared/grave.ts` exports `encodeCursor` and
`decodeCursor` so both the route and its tests use the same codec.

**List query** (R13):
```sql
SELECT * FROM graves
WHERE status = 'active'
  AND (:query IS NULL OR (name LIKE '%'||:escapedQuery||'%' ESCAPE '\' OR owner LIKE ... OR description LIKE ... OR language LIKE ... OR cause_of_death LIKE ...))
  AND (:tier IS NULL OR tier derived from score matches :tier)
  AND (:language IS NULL OR language = :language COLLATE NOCASE)
  AND (score, stars, id) < (:cursorScore, :cursorStars, :cursorId)  -- lexicographic, descending/ascending per column
ORDER BY score DESC, stars DESC, id ASC
LIMIT :limit + 1
```
`%`, `_` and `\` in the user's query are escaped with `\` before being placed in the `LIKE` pattern, with
`ESCAPE '\'` declared (R13.6). An index on `(status, score DESC, stars DESC, id ASC)` (R4.4) serves both
the ordering and the keyset predicate without a full scan.

**Details response** builds the file tree from the KV-cached `getTree()` result, limited to two display
levels with `.github/workflows/` collapsed to one level (R14.7), sorted directories-before-files then
alphabetically (R14.8), capped at 200 nodes with `treeTruncated` (R14.9), and `needsFix` set only on
workflow files (when `ciState === "failing"`) or the one manifest file the Scanner read (when any
dependency signal is non-zero) — never elsewhere (R14.10-R14.12).

**Bury route** (R12): validates the body and Origin before any GitHub call (R12.2, R12.4), checks
`repo`'s owner against the signed-in Soul's `login` case-insensitively (R12.6), then runs the same
`scoreCandidate` pipeline synchronously within the request against the Burying_Criteria
(6-month silence, no star minimum). A simple per-user D1 count of `graves` rows with `buriedAt` in the
last 24 hours enforces the 10/day limit (R12.14) before any GitHub request is sent.

### Frontend data layer

```ts
// src/lib/api/graves.ts
export async function listGraves(params: ListGravesParams): Promise<GraveListResponse>;
export async function getGrave(id: string): Promise<GraveDetails>;
export async function buryGrave(repo: string): Promise<GraveSummary>; // not wired to any UI this phase (R12.18)

// src/lib/graves-store.ts
export function useGravesStore(): {
  graves: GraveSummary[]; totals: Totals; nextCursor: string | null;
  status: "idle" | "loading" | "loaded" | "error";
  byId: ReadonlyMap<string, GraveSummary>;
  search(params: Partial<ListGravesParams>): void;   // debounced 300ms by the caller (Graveyard_Scene)
  loadMore(): void;
  prefetchFirstPage(): void;
};
```

`Graves_Store` keeps one in-memory result shared by every component that calls `useGravesStore()` (a
module-level store, matching the existing `useProgress()`/`useSoul()` pattern), tags each outbound
request with a sequence number, and discards a response whose sequence number is not the latest issued
(R16.8 — "latest request always wins"). Every summary it has ever loaded is kept in `byId` for the rest
of the visit, feeding the Profile_Scene's "graves you're tending" list without a second fetch (R16.7,
R19.12-13) and without importing a sample list (R16.6).

**Loader integration** (R17): `LaunchProvider`'s `assets` list is joined by one more awaited promise —
`prefetchFirstPage()`'s result — only when `initial === "graveyard"` (direct `/graveyard` or
`/graveyard?grave=<id>` visit). On `/` and `/profile`, `LaunchProvider` is unchanged, and once the
landing loader lifts, `Experience` calls `prefetchFirstPage()` without blocking the landing animation
(R17.5); the Graveyard_Scene then uses that in-flight/completed promise instead of issuing a second
request when the visitor navigates there (R17.6).

**Search and paging**: `Graveyard` calls `search({ query })` on a 300 ms debounce after the query changes
(R18.5) and `loadMore()` when "Dig deeper" is activated (R18.8), both going through `Graves_Store` so
`byId` and `totals` always reflect the latest server answer. The Status_Line's existing retype-from-diff
behavior (R18.13) is unchanged — only its source string moves from a client-side `GRAVES.length` count
to `totals.matching/totals.all` etc.

**`src/lib/repos.ts` after this phase** keeps `Grave`, `TreeNode`, `Quest`, `tierFor`, `spiritFor`,
`silentDays`, `TIERS`, `LANGUAGE_STYLE` (now `Record<string, string>` with a default fallback entry) and
`SPIRIT_STYLE`; it drops `GRAVES`, `findGrave`, `graveDetails`, `TREES`, `MAIN_FILE` and `TEST_CMD` (moved
server-side: the API now derives quest `file`/`command` fields, see R19.8-R19.11), and `Language` widens
from the five-way union to `string` (R16.3-R16.6). `tierFor` moves to `shared/tier.ts` and is re-exported
from `src/lib/repos.ts` for existing imports to keep working unchanged.

## Data Models

### `graves` table (Drizzle, `worker/db/schema.ts`, extended)

```ts
export const graves = sqliteTable("graves", {
  id: text("id").primaryKey(),                              // Grave_Id, e.g. "hollow-oak--vue-kanban"
  githubRepoId: integer("github_repo_id").notNull().unique(),
  owner: text("owner").notNull(),
  name: text("name").notNull(),
  language: text("language").notNull(),
  description: text("description"),
  license: text("license"),
  defaultBranch: text("default_branch").notNull(),
  stars: integer("stars").notNull(),
  createdYear: integer("created_year").notNull(),
  pushedAt: integer("pushed_at", { mode: "timestamp" }).notNull(),
  openIssuesCount: integer("open_issues_count").notNull(),
  status: text("status").notNull(),                           // CHECK IN ('pending','active','revived','removed')
  signals: text("signals"),                                    // JSON text of GraveSignals, nullable until scored
  score: integer("score"),                                      // CHECK (score IS NULL OR score BETWEEN 0 AND 100)
  causeOfDeath: text("cause_of_death"),
  buriedByUserId: integer("buried_by_user_id").references(() => users.id, { onDelete: "set null" }),
  buriedAt: integer("buried_at", { mode: "timestamp" }),
  lastActivityAt: integer("last_activity_at", { mode: "timestamp" }).notNull(),
  discoveredAt: integer("discovered_at", { mode: "timestamp" }).notNull(),
  scannedAt: integer("scanned_at", { mode: "timestamp" }),
  nextScanAt: integer("next_scan_at", { mode: "timestamp" }),
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
});
```

`onDelete: "set null"` on `buriedByUserId` implements R4.7 (deleting a user keeps the grave, clears the
attribution). CHECK constraints for `status` and `score` are added in the raw migration SQL, matching how
`users.avatar_index` does it today (Drizzle cannot emit multi-value CHECKs itself, per the existing
`0000_init.sql` comment).

### `scan_slices` and `discovery_cycle` tables

```ts
export const scanSlices = sqliteTable("scan_slices", {
  id: text("id").primaryKey(),             // deterministic slice key, e.g. date+star+lang window
  query: text("query").notNull(),           // the literal GitHub search `q` string
  page: integer("page").notNull().default(1),
  state: text("state").notNull().default("todo"),   // CHECK IN ('todo','running','done')
  lastRunAt: integer("last_run_at", { mode: "timestamp" }),
});

export const discoveryCycle = sqliteTable("discovery_cycle", {
  id: integer("id").primaryKey().default(1),  // singleton row, CHECK (id = 1)
  startedAt: integer("started_at", { mode: "timestamp" }).notNull(),
});
```

### Indexes (`migrations/0001_graves.sql`)

```sql
CREATE INDEX graves_active_order ON graves (status, score DESC, stars DESC, id ASC);
CREATE UNIQUE INDEX graves_github_repo_id_unique ON graves (github_repo_id);
CREATE INDEX scan_slices_state ON scan_slices (state, id);
```

The migration is additive-only: it creates the three new tables/indexes and touches no existing row,
satisfying R4.6 (existing `users`/`sessions` rows untouched) by construction. `0000_init.sql` is left
unchanged (R4.5); the new file is `migrations/0001_graves.sql`, generated by `drizzle-kit generate` from
the extended `schema.ts`, with the two CHECK constraints hand-added the same way `0000_init.sql` already
does for `avatar_index`.

### Shared response shapes (`shared/grave.ts`)

```ts
export const TierSchema = z.enum(["whisper", "restless", "poltergeist", "banshee"]);

export const GraveSummarySchema = z.object({
  id: z.string(), name: z.string(), owner: z.string(), language: z.string(),
  born: z.number().int(), died: z.number().int(), lastCommit: z.string(),
  stars: z.number().int(), causeOfDeath: z.string(), score: z.number().int().min(0).max(100),
  tier: TierSchema,
});

export const GraveListResponseSchema = z.object({
  graves: z.array(GraveSummarySchema),
  nextCursor: z.string().nullable(),
  totals: z.object({ matching: z.number().int(), all: z.number().int(), banshees: z.number().int(), risen: z.number().int() }),
});

export const TreeNodeSchema = z.object({
  path: z.string(), depth: z.number().int(), kind: z.enum(["dir", "file"]), needsFix: z.boolean().optional(),
});

export const GraveDetailsSchema = GraveSummarySchema.extend({
  silentDays: z.number().int(), description: z.string().nullable(), license: z.string().nullable(),
  defaultBranch: z.string(),
  components: z.object({ silence: z.number().int(), unanswered: z.number().int(), ci: z.number().int(), dependencies: z.number().int(), vulnerabilities: z.number().int() }),
  signalsSummary: z.object({
    ciState: z.enum(["failing", "none", "passing"]),
    unansweredCount: z.number().int(), outdatedCount: z.number().int(), deprecatedCount: z.number().int(),
    vulnerableCount: z.number().int(), dependenciesInspected: z.number().int(),
    ecosystem: z.enum(["npm", "pypi", "none", "unsupported"]),
  }),
  tree: z.array(TreeNodeSchema), treeAvailable: z.boolean(), treeTruncated: z.boolean(),
});

export const ListGravesQuerySchema = z.object({
  query: z.string().max(100).optional(), tier: TierSchema.optional(), language: z.string().max(40).optional(),
  cursor: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const GraveIdParamSchema = z.object({ id: z.string().regex(/^[a-z0-9._-]+--[a-z0-9._-]+$/) });
export const BuryBodySchema = z.object({ repo: z.string().regex(/^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/) });

export function joinGraveId(owner: string, name: string): string | null;  // null if > 100 chars (R15.5)
export function splitGraveId(id: string): { owner: string; name: string } | null;
export function encodeCursor(pos: { score: number; stars: number; id: string }): string;
export function decodeCursor(raw: string): { score: number; stars: number; id: string } | null;
```

`GraveSummarySchema`/`GraveDetailsSchema` enumerate every allowed field by name, so `github_repo_id`,
`buried_by_user_id` and the scan bookkeeping columns can never reach a response (R21.5) — they simply are
not in the schema the handler builds its JSON with, the same pattern `shared/me.ts` already uses.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a
system — essentially, a formal statement about what the system should do. Properties serve as the bridge
between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Score is always a valid total

For all valid `GraveSignals`, `score(signals)` returns an integer from 0 to 100 that equals the sum of
its five returned components.

**Validates: Requirements 8.11**

### Property 2: More silent days never lowers the score

For all `GraveSignals` pairs that are identical except that the second has a greater `silentDays` value,
`score(second).score` is greater than or equal to `score(first).score`.

**Validates: Requirements 8.12**

### Property 3: Score ignores star count

For all `GraveSignals`, wrapping the same signals with two different star counts before scoring produces
the same `score` and the same components (stars is not a parameter of `score` at all; this property
guards the function's signature against regression).

**Validates: Requirements 8.8**

### Property 4: Tier index matches the score band

For all integers from 0 to 100, `tierFor(score)` returns the tier whose index equals
`min(3, floor(score / 25))`.

**Validates: Requirements 9.5**

### Property 5: The selected cause of death is never a zero-valued signal

For all valid `GraveSignals`, `causeOfDeath(signals)` is backed by a component whose value is greater
than zero, or — only when every component is zero — the Silence phrase.

**Validates: Requirements 10.12**

### Property 6: Cause of death is idempotent

For all valid `GraveSignals`, calling `causeOfDeath(signals)` twice returns the same string both times.

**Validates: Requirements 10.13**

### Property 7: Cause of death phrase always fits the epitaph

For all valid `GraveSignals`, `causeOfDeath(signals)` returns a non-empty string of at most 60 characters.

**Validates: Requirements 10.10**

### Property 8: Manifest parsers never throw and only return well-formed entries

For all input strings (including empty, binary-looking, or malformed text), `parsePackageJson`,
`parseRequirementsTxt` and `parsePyprojectDependencies` return (never throw), and every returned
dependency's `name` matches the target registry's package-name syntax and every returned `versionSpec`
matches a recognized version-specifier pattern.

**Validates: Requirements 11.5**

### Property 9: Cursor encoding round-trips

For all `{ score, stars, id }` positions where `id` matches the Grave_Id pattern, `decodeCursor(encodeCursor(position))` equals `position`.

**Validates: Requirements 13.16**

### Property 10: Paging through `nextCursor` covers every grave exactly once

For all generated sets of `active` graves and all page sizes from 1 to 50, concatenating every page
obtained by repeatedly calling the list query with the previous page's `nextCursor` yields the same graves,
in the same order, as one unpaged query — with no grave missing and no grave repeated.

**Validates: Requirements 13.15**

### Property 11: Grave_Id join and split round-trip

For all valid GitHub owner and repository name strings (letters, digits, `.`, `_`, `-`, 1 to 100
characters joined), `splitGraveId(joinGraveId(owner, name))` returns `{ owner: owner.toLowerCase(), name:
name.toLowerCase() }`.

**Validates: Requirements 15.7**

### Property 12: The shared grave-details shape round-trips through JSON

For all valid `GraveDetails` objects, parsing `JSON.stringify(details)` with `GraveDetailsSchema` returns
an object deeply equal to `details`.

**Validates: Requirements 14.16**

### Property 13: The request-budget tracker never authorizes exceeding its limit

For all sequences of positive integer request costs and any `(limit, reserve)` pair, repeatedly calling
`canSpend`/`spend` never allows the cumulative spent amount to exceed `limit`, and never allows a
non-reserve spend once fewer than `reserve` remain when `keepReserve` is `true`.

**Validates: Requirements 6.1, 6.7**

### Property 14: Bot-only pushes never revive a grave

For all commit lists where every commit newer than the stored `lastActivityAt` is a Bot_Commit (login
ends in `[bot]` or GitHub user type is `Bot`), `decideRevival` reports `revived: false` and returns a
`lastActivityAt` that is not later than the stored value.

**Validates: Requirements 7.4, 7.5**

### Reflection on redundancy

The initial pass identified 14 candidate properties. Reflection folds and drops several:

- A separate property for "score is in 0..100" was folded into Property 1 (the sum-equals-total property
  already implies the bound, since each component's own cap guarantees the sum cannot exceed 100 or be
  negative).
- A separate "Dependencies/Vulnerabilities component formulas are correct" property was dropped in favor
  of unit tests at the documented boundary values (0 dependencies, saturation point, above saturation):
  the formulas are the specification itself, better pinned down by concrete fixtures than by a
  universally-quantified statement that would just restate the formula.
- Tier boundary values (0, 24, 25, 49, 50, 74, 75, 100) are covered by unit tests, not a second property,
  since Property 4 already covers the general mapping for every integer in range including those exact
  boundaries.
- "Cause selection picks the highest component share with the documented tie-break order" was considered
  but not added as its own property: Property 5 (never a zero-valued signal) combined with per-branch
  unit tests for the exact tie-break order and phrase text gives equivalent coverage without duplicating
  the selection logic in a second, harder-to-write property.
- Idempotence of Discovery_Job page processing (R5.17) and of the Rescan_Job's repeated scan (R7.11) are
  **not** written as fast-check properties: both require real D1 state across two calls, behavior does
  not vary meaningfully with input shape once GitHub responses are mocked identically, and 100 random
  iterations would not find more bugs than 2-3 concrete mocked-repository examples. These become
  integration tests (Testing Strategy, below) instead.
- The "no internal column leaves the API" requirement (R21.5) is not a separate property: it is enforced
  by `GraveSummarySchema`/`GraveDetailsSchema` naming every allowed field, and Property 12 already proves
  the schema round-trips consistently; a dedicated unit test asserts the schema's key set directly.

14 initial candidates reduced to 14 numbered properties above once duplicates were folded — the
reductions removed would-have-been-redundant properties before they were written, rather than adding and
then removing numbered entries.

## Error Handling

| situation | response |
| --- | --- |
| No GitHub credentials configured (R1.7, R1.8) | Scanner logs `no_credentials` and exits the run; phase 1 routes (`/api/health`, `/api/me`, `/api/auth/*`) are unaffected since they share no code path; `POST /api/graves/bury` answers 503 with `errorBody("service_unavailable", ...)` naming no secret (R12.15) |
| GitHub rate-limited (403/429, or pre-flight reserve check) | Typed failure `rate_limited` with `retryAt`; the current phase (rescan, scoring or discovery) ends the run immediately (R2.9, R2.10, R6.8); the run logs `rate_limited` and the request count used (R22.6) |
| GitHub 404/451 on a repository | Typed failure `not_found`; Rescan_Job sets the grave `removed` (R7.6); Discovery_Job simply skips the candidate |
| GitHub/registry response fails Zod validation | Typed failure `invalid_shape`; the Scanner uses none of that response's fields (R2.3); for a Candidate scan this becomes `"failed"` (R6.4) |
| Registry (npm/PyPI/OSV) request fails or is malformed | Typed failure; the Dependencies/Vulnerabilities components are left unscored for this run, and the grave is retried in a later run (R3.5) rather than the whole scan failing |
| Manifest file is malformed or absent | `manifest-parser.ts` returns an empty dependency list, never throws (R11.3); Dependencies/Vulnerabilities components become 0 with `ecosystem: "unsupported"` when no manifest exists at all (R8.10) |
| A grave fails scoring 5 times in a row | `consecutiveFailures` reaches 5; `nextScanAt` is pushed out 24 hours (R6.5) so one broken grave cannot monopolize every run |
| Subrequest budget would be exceeded mid-grave | The in-progress grave is finished or abandoned without a partial write (never a half-written `signals`/`score`); the run ends (R6.8) |
| Bury: body missing/invalid JSON/fails Zod | 400 + `errorBody` (R12.2) |
| Bury: no valid session | 401 + `errorBody` (R12.3) |
| Bury: cross-origin `Origin` header | 403, no GitHub call (R12.4) |
| Bury: owner mismatch | 403 + `errorBody("not_owner", ...)`, no GitHub call (R12.6) |
| Bury: repo not found/private | 404 + `errorBody("repo_not_found", ...)` (R12.8) |
| Bury: doesn't meet Burying_Criteria | 422 + `errorBody("still_breathes", ...)` naming the first failed criterion with a themed message (R12.9) |
| Bury: scan fails (typed GitHub failure/rate limit) | 503 + `errorBody`, no `active` grave stored (R12.13) |
| Bury: 10/24h limit reached | 429 + `errorBody`, no GitHub call (R12.14) |
| List/details: invalid query param or cursor | 400 + `errorBody` (R13.3, R13.10); invalid `:id` pattern on details is 400 (R14.2) |
| List/details: grave not `active` | Details route answers 404 (R7.7, R14.3); list route simply excludes it |
| Details: tree unreadable | 200 response with `tree: []`, `treeAvailable: false` — the rest of the response still succeeds (R14.13) |
| Any new route throws unhandled | Caught by the existing `app.onError` in `worker/index.ts`; 500 + `errorBody("internal_error", ...)`, logging only the error name, no stack/secret (R21.2, matching phase 1's existing handler — no change needed there) |
| Frontend: graves request fails | `Graves_Store` keeps whatever it already holds and exposes an `"error"` status the Graveyard_Scene/GravePanel render as a themed message with a keyboard-reachable retry, while all ambient animation keeps running (R16.9, R17.8, R18.3, R18.10, R19.3) |

## Testing Strategy

**Dual approach.** Unit and integration tests cover concrete examples, boundary values, and
infrastructure wiring; property tests (fast-check, already a dev dependency at `^4.11.0` — no package
change needed) cover the fourteen universal properties above with a minimum of 100 runs each. Each
property test is tagged in a comment with **Feature: 02-graveyard, Property N: <text>** and references
the design property it implements.

**Unit tests (examples/boundaries):**
- Scorer: each component at 0, at its saturation point, and above saturation (e.g. `silentDays = 0`,
  `1460`, `3000`); CI branch values `failing`/`none`/`passing`; Dependencies with 0 inspected.
- Tier: the eight boundary scores named in Requirement 9.3 (0, 24, 25, 49, 50, 74, 75, 100).
- Cause of death: one fixture per branch (R10.3-R10.9), including the singular/plural wording for 1 vs. N,
  and the documented tie-break order (CI > Vulnerabilities > Dependencies(deprecated-first) > Unanswered
  > Silence).
- Manifest parser: a well-formed `package.json`, a well-formed `requirements.txt`, a well-formed PEP 621
  `pyproject.toml`, and one fixture each for "ignores comments/blank lines/options/URLs/local paths".
- `app-client.ts`: JWT claims (`iss`, `iat` 60s in the past, `exp` <= 10 minutes), installation-token
  caching and reuse, Fallback_Token selection when the app key is absent, both-configured precedence
  (R1.6).
- `scan-client.ts`: ETag storage and 304 reuse not counted against the budget's GitHub-call tally, 404 as
  `not_found`, rate-limit header recording and the pre-flight early stop, invalid-shape handling.
- `registry-client.ts`: npm/PyPI 200 and 404 (404 = "neither outdated nor deprecated"), a malformed body,
  the 100-query OSV batch limit.
- Discovery_Job (integration, mocked GitHub + real local D1): slice splitting above 1,000 results,
  resuming at a stored page, the 10-requests-per-run cap, continuous advancement across two consecutive
  simulated runs, the 7-day rest period once all slices are `done`, the Discovery_Reserve being respected
  when rescanning/scoring have used the rest of the budget, and processing the same page twice yielding
  the same stored rows (idempotence, R5.17 — covered here as an integration test per the property
  reflection above, not as a fast-check property).
- Rescan_Job (integration): revival on a newer human commit; no revival when the only newer pushes are
  Bot_Commits (concrete example, complementing Property 14's general case); removal on 404 and on
  archived; rename updates `owner`/`name` but keeps the Grave_Id; running the same scan twice on unchanged
  mocked data yields the same stored score/signals/cause (idempotence, R7.11).
- Bury route (integration): 400, 401, 403 (not-owner and cross-origin), 404, 422 with the themed reason,
  acceptance of a repository with fewer than 10 stars and 7 months of silence (Burying_Criteria, no star
  minimum), refusal of a repository with 5 months of silence, 201, 200 for an already-`active` grave, 429,
  503.
- List/details routes (integration): each filter, search with literal `%`/`_`/`\`, a bad cursor, 404 for
  `revived`/`removed` graves, the `Cache-Control` headers, and that the serialized body's keys are exactly
  `GraveSummarySchema`'s/`GraveDetailsSchema`'s keys (closing the gap noted in the property reflection).
- Frontend: `Graves_Store` latest-request-wins under two overlapping requests; the 300ms debounce firing
  once per settled query; "Dig deeper" appending and its error/retry path; the Status_Line text formula
  (singular "banshee" at 1); the Loader waiting for the first page only on a direct `/graveyard` visit and
  not on `/` or `/profile`; `stone` being a deterministic function of the Grave_Id across repeated calls;
  the `LANGUAGE_STYLE` fallback for an unlisted language; quest `file` derivation picking the first
  `needsFix` node, then the manifest, then `README.md`, then the repo root.
- Regression: the full phase 1 test suite keeps passing unchanged (R24.13).

**Property tests (fast-check, >=100 runs each):** implement Properties 1-14 above as one fast-check test
per property, generating `GraveSignals` (bounded-but-wide integer ranges for `silentDays`,
`unansweredCount`, `vulnerableCount`, `dependenciesInspected`/`outdatedOrDeprecatedCount` pairs, and the
three `CiState` values), arbitrary strings for the manifest-parser property, arbitrary GitHub-legal
owner/name strings for the Grave_Id property, and arbitrary small sets of `{score, stars, id}` triples for
the pagination and cursor properties.

**Mocking discipline (R24.12):** every GitHub, npm, PyPI and OSV.dev call goes through the injectable
`fetch` parameter already established by the phase 1 client; the test setup fails any test whose mock
`fetch` receives a URL it has no registered response for, so an un-mocked network call is a hard test
failure, not a silent skip.

## Requirement-to-section traceability

| Requirement | Design section(s) |
| --- | --- |
| 1 (App auth, no stored user token) | GitHub App client; Error Handling (no-credentials row) |
| 2 (GitHub client behaviour) | Scan GitHub client; KV vs D1 table; Error Handling |
| 3 (Registry/OSV lookups) | Registry client; Error Handling |
| 4 (D1 schema) | Data Models |
| 5 (Discovery) | Discovery_Job; worked slicing example; Property 10 |
| 6 (Scoring budget) | Architecture (budget table); Request budget tracker; Property 13 |
| 7 (Re-scan/revival/removal) | Rescan_Job; Property 14; Error Handling |
| 8 (Haunt score) | Pure scoring modules; Properties 1-3 |
| 9 (Tier) | `tier.ts`; Property 4 |
| 10 (Cause of death) | `cause.ts`; Properties 5-7 |
| 11 (Manifest/unanswered-item reading) | Manifest parser; Property 8 |
| 12 (Bury route) | API routes (Bury route); Error Handling |
| 13 (Listing graves) | API routes (list query, cursor codec); Data Models (shared schemas); Properties 9-10 |
| 14 (Grave details) | API routes (details); Data Models; Property 12 |
| 15 (Stable Grave_Id) | Data Models (`grave-id.ts`); Property 11 |
| 16 (Graves client/store) | Frontend data layer |
| 17 (Loader/prefetch) | Frontend data layer (Loader integration) |
| 18 (Graveyard scene) | Frontend data layer (Search and paging) |
| 19 (Grave panel/profile) | Frontend data layer; API routes (details, quest derivation) |
| 20 (Cinematic experience intact) | Frontend data layer (unchanged `Experience`/`LaunchProvider` wiring) |
| 21 (API conventions) | Error Handling; Data Models (schema field allow-lists) |
| 22 (Rate budget/cron schedule) | Architecture (budget worked example); Verified facts |
| 23 (Local scanning/docs) | Architecture (Local development) |
| 24 (Automated tests) | Testing Strategy |
| 25 (Definition of done) | Testing Strategy; Error Handling (regression row) |

## Decisions and assumptions added in this design

1. **GitHub API version pinned at `2022-11-28`** (the value phase 1's `worker/github/client.ts` already
   sends), not the newer `2026-03-10` shown in GitHub's current docs, so the new scan client matches the
   existing OAuth client with no unreviewed behavior change. Flag for the Owner to confirm, or to bump
   both clients together later.
2. **Installation token reading other owners' public repos and calling search is unverified.** Per the
   brief's own instruction, this is recorded as an assumption, not a verified fact: Requirement 23.5 and
   the task list must include a one-time live smoke check (an Owner-run script against the real
   installation) before relying on it in production, with the documented fallback of the optional
   Fallback_Token (`GITHUB_TOKEN`) already specified by Requirement 1.5 if the installation token turns
   out to be scoped only to repositories the installation was granted.
3. **Dependency registry calls are deduplicated by package name before counting against the budget.**
   Requirement 3.4 caps inspection at 25 dependencies; this design additionally dedupes identical names
   (e.g. a package appearing in both `dependencies` and `devDependencies`) before issuing registry
   requests, since that reduction is "free" correctness that keeps the worked per-run budget realistic
   without changing any requirement's behavior.
4. **`scoreCandidate` reads KV/D1 operations as 2 of the ≈16 subrequests per grave** in the worked budget
   table; this is an estimate for planning the `Subrequest_Budget`/`Discovery_Reserve` defaults, not a
   hard contract — the actual constant (45/6) is set by the requirements and Weights module, and this
   design's worked numbers exist only to justify that those defaults are workable on the Free plan.
5. **`tierFor` and the Grave_Id join/split move into `shared/`** (`shared/tier.ts`, `shared/grave-id.ts`)
   and `src/lib/repos.ts` re-exports them, so Requirement 9.4 and 15.6's "one shared definition" are
   satisfied without any existing import path in the frontend breaking.
6. **Idempotence requirements for the Discovery_Job and Rescan_Job (5.17, 7.11) are tested as integration
   tests, not fast-check properties** — documented in the Property Reflection — because they depend on
   durable D1 state across two calls rather than on input-shape variation.
