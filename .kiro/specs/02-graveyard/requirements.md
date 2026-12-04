# Requirements Document

## Introduction

Phase 2 ("A real graveyard") replaces the 10 invented graves in `src/lib/repos.ts` with real abandoned public GitHub repositories, scored and explained from real signals. Phase 1 (sign-in, Worker, D1, KV, Hono, Zod, Drizzle, Vitest) is live at `https://rip.wisemanumanah.workers.dev`, and this phase builds on it.

What exists today, from the code:

- `worker/index.ts` builds a Hono app with the routes `health`, `me` and `auth`, a JSON 404 and a JSON 500 that names no stack. Errors use `errorBody(code, message)`.
- `worker/env.ts` validates `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` lazily with Zod and exposes `Bindings` (`DB`, `CACHE`, `ENVIRONMENT`, `FRONTEND_ORIGIN`). A phase 1 route must keep working when the new secrets of this phase are missing.
- `worker/github/client.ts` holds the OAuth token exchange and the user fetch. It returns typed failures (`network`, `http`, `github_error`, `invalid_shape`) that carry no GitHub body or token.
- `worker/db/schema.ts` defines `users` and `sessions`. `migrations/0000_init.sql` is the only migration.
- `wrangler.jsonc` has the `DB` and `CACHE` bindings, `run_worker_first: ["/api/*"]` and no `triggers.crons`.
- `vitest.config.mts` runs a `worker` project (Workers runtime, migrations applied by `worker/test/apply-migrations.ts`, fake secrets) and a `frontend` project (jsdom).
- `src/lib/api/client.ts` has `request(path, schema, init)`, which sends `credentials: "include"`, validates the body with Zod and throws `ApiError`. Phase 1 put the shared `/api/me` schema in `shared/`.
- `src/lib/repos.ts` exports `GRAVES`, `findGrave()`, `graveDetails()`, `silentDays()`, `tierFor()`, `spiritFor()`, `LANGUAGE_STYLE` (typed `Record<Language, string>` for five languages), `SPIRIT_STYLE`, `TIERS`, the types `Grave`, `TreeNode`, `Quest`, and sample file trees and quests per language.
- `graveyard/graveyard.tsx` filters `GRAVES` on the client with the search `query` from `useScene()` and prints the status line `> showing X/Y spirits · N banshees · M risen`.
- `graveyard/grave-card.tsx` reads `grave.stone`, `grave.language` and the other `Grave` fields. `grave-panel/grave-panel.tsx` calls `findGrave`, `graveDetails` and `silentDays`. `profile/profile.tsx` filters `GRAVES` to build the "graves you're tending" list.
- `launch.tsx` shows the ghost loader until a fixed list of image assets and the fonts are ready (minimum 1.8 s, maximum 9 s) and runs once per page load (`launchedOnce`).

Out of scope for this phase: quests, claims and verification, and webhooks (phase 3). XP, perks and notifications (phase 4). Burying repos that belong to an organisation. A user interface for burying (the endpoint is delivered, the screen is not). Quests, progress, XP, perks and notifications stay on sample data.

## Glossary

- **Worker**: the single Cloudflare Worker from phase 1 that serves static assets and `/api/*`, and now also runs Cron Triggers.
- **API**: the Hono routes under `/api/*`.
- **Static_Site**: the Next.js static export built to `landing_page/out/`.
- **Database**: the Cloudflare D1 database bound as `DB`, accessed through Drizzle ORM.
- **Cache**: the Cloudflare KV namespace bound as `CACHE`.
- **GitHub_App**: the read-only GitHub App registered by the Owner in phase 1.
- **Installation**: the installation of the GitHub_App on the Owner's account, identified by `GITHUB_APP_INSTALLATION_ID`.
- **Installation_Token**: the short-lived GitHub access token obtained for the Installation.
- **App_JWT**: the short-lived JSON Web Token, signed with RS256 using the GitHub_App private key, that is exchanged for an Installation_Token.
- **Fallback_Token**: the optional `GITHUB_TOKEN` (fine-grained personal access token with public read only) used in Local_Dev when no GitHub_App key is configured.
- **GitHub_Client**: the module in `worker/github/` that sends every GitHub REST request of the Scanner.
- **Registry_Client**: the module that sends the npm registry, PyPI and OSV.dev requests.
- **Scanner**: the Worker code that discovers, scores and re-scans graves. It runs from the Cron Trigger and from the bury route.
- **Discovery_Job**: the Scanner job that finds new candidate repositories through GitHub search. It advances the Scan_Cursor in every cron run until all slices are covered, rests, and starts a new discovery cycle weekly.
- **Rescan_Job**: the Scanner job that re-scores known graves and detects revived or removed repositories.
- **Candidate**: a repository returned by search that has not yet been scored.
- **Bot_Commit**: a commit whose author is a GitHub account with a login that ends in `[bot]` or with the GitHub user type `Bot`. A commit with no linked GitHub account is not a Bot_Commit.
- **Last_Activity_At**: the date of the latest commit on the default branch that is not a Bot_Commit, read from the most recent 100 commits. WHERE all 100 commits are Bot_Commits, it is the date of the oldest of those 100 commits.
- **Abandonment_Criteria**: the criteria for discovered repositories, all of: Last_Activity_At at least 12 months before the scan, not archived, not a fork, not a template, public, a license is declared, at least 10 stars, and at least one open issue (`open_issues_count` greater than 0, which GitHub counts across issues and pull requests).
- **Burying_Criteria**: the criteria for a repository that its owner buries, all of: Last_Activity_At at least 6 months before the scan, not archived, not a fork, not a template, public, a license is declared, and at least one open issue. The Burying_Criteria set no star minimum.
- **Grave**: a repository that meets the Abandonment_Criteria (discovered) or the Burying_Criteria (buried) and has a completed scan, stored in the `graves` table.
- **Grave_Status**: one of `pending` (found, not yet scored), `active` (shown), `revived` (hidden because it received new pushes) and `removed` (hidden because it was deleted, archived or made private).
- **Grave_Id**: the stable URL-safe identifier of a Grave, the lower-case form `owner--name`, matching `^[a-z0-9._-]+--[a-z0-9._-]+$`.
- **Search_Slice**: one bounded GitHub search query (a pushed-date window, a star window, and optionally a language).
- **Scan_Cursor**: the progress of the Discovery_Job, stored in the Database: the slices still to run, the page reached in the current slice, and the start time of the current discovery cycle.
- **Signals**: the `GraveSignals` object holding the facts read for one Grave: days since the last push, the count of unanswered items, the CI state, the dependency state, the vulnerability state, and the ecosystem that was inspected.
- **Unanswered_Item**: an open issue or pull request created at least 30 days before the scan that has a comment count of 0.
- **CI_State**: one of `failing`, `none` and `passing`, read from the check runs and the combined commit status of the latest commit on the default branch.
- **Outdated_Dependency**: a declared npm or PyPI dependency whose major version is lower than the major version of the registry's latest release.
- **Deprecated_Dependency**: an npm dependency whose latest registry version carries a `deprecated` message, or a PyPI dependency whose latest release carries the classifier `Development Status :: 7 - Inactive`.
- **Vulnerable_Dependency**: a dependency with an exact declared version for which OSV.dev returns at least one advisory.
- **Haunt_Score**: the integer from 0 to 100 equal to the sum of five component scores: Silence (0 to 30), Unanswered (0 to 20), CI (0 to 20), Dependencies (0 to 15) and Vulnerabilities (0 to 15).
- **Tier**: Whisper, Restless, Poltergeist or Banshee, taken from the Haunt_Score in 25-point bands: 0 to 24, 25 to 49, 50 to 74, 75 to 100.
- **Cause_Of_Death**: one short epitaph phrase, chosen from the strongest Signal, that completes the sentence "Died of …".
- **Weights**: the constants that define the component maximums, saturation points and phrases, kept in one module.
- **Impact**: the star count of a Grave, used only for ordering.
- **Rate_Budget**: the documented maximum number of GitHub, registry and OSV requests per cron run and per hour.
- **Subrequest_Budget**: the single constant in the Weights module that sets the maximum number of subrequests that one cron run may use. Its default is 45, below the Cloudflare Workers Free limit of 50 subrequests per invocation. A Cloudflare Workers Paid plan changes only this constant.
- **Discovery_Reserve**: the constant in the Weights module that sets the number of subrequests of the Subrequest_Budget that rescanning and scoring leave unused for the Discovery_Job (default 6).
- **Bury_Route**: `POST /api/graves/bury`.
- **Scorer**: the pure function that turns Signals and Weights into the Haunt_Score and its five components.
- **Tier function**: the pure function that maps a Haunt_Score to a Tier. **Cause function**: the pure function that returns the Cause_Of_Death.
- **Manifest_Parser**: the pure functions that extract dependency names and versions from `package.json`, `requirements.txt` and `pyproject.toml` text.
- **Profile_Scene**, **Top_Bar** and **AuthBanner**: the profile scene, the shared header and the sign-in message from phase 1.
- **Soul**: a signed-in user, as in phase 1. **Soul_Hook**: the `useSoul()` hook from phase 1.
- **Graves_Client**: the typed client functions for `/api/graves*` in `src/lib/api/`.
- **Graves_Store**: the client module that holds the loaded graves, the totals, the paging cursor, the loading and error state, and the prefetched first page.
- **Graveyard_Scene**: the `/graveyard` scene rendered by `graveyard/graveyard.tsx`.
- **Grave_Card**: the card in `graveyard/grave-card.tsx`.
- **Grave_Panel**: the side panel in `grave-panel/grave-panel.tsx`.
- **Status_Line**: the typed line `> showing X/Y spirits · N banshees · M risen` in the Graveyard_Scene.
- **Loader**: the ghost loader in `launch.tsx`.
- **Experience**: the stage in `experience.tsx` that switches scenes without full page loads.
- **Owner**: the repository owner who configures the GitHub_App and the Cloudflare resources.
- **Production**: the deployed Cloudflare environment. **Local_Dev**: development on `localhost`.

## Requirements

### Requirement 1: Server-side GitHub access without stored user tokens

**User Story:** As the Owner, I want the Scanner to read GitHub as the GitHub_App Installation, so that no user token is ever needed or stored.

#### Acceptance Criteria

1. WHEN the GitHub_Client needs an Installation_Token and none is cached, THE GitHub_Client SHALL sign an App_JWT with RS256 through Web Crypto using the `GITHUB_APP_PRIVATE_KEY` PKCS#8 PEM, with the issuer `GITHUB_APP_ID`, an issued-at time 60 seconds in the past, and an expiry of at most 10 minutes after issue.
2. WHEN an App_JWT has been signed, THE GitHub_Client SHALL exchange the App_JWT for an Installation_Token for `GITHUB_APP_INSTALLATION_ID` and validate the response with Zod.
3. WHEN an Installation_Token is obtained, THE GitHub_Client SHALL store the token in the Cache with a time to live that ends 5 minutes before the token's expiry.
4. WHILE a cached Installation_Token is present in the Cache, THE GitHub_Client SHALL reuse the token and SHALL NOT sign a new App_JWT.
5. WHERE `GITHUB_APP_PRIVATE_KEY` is not configured and `GITHUB_TOKEN` is configured, THE GitHub_Client SHALL authenticate every request with the Fallback_Token.
6. WHERE both the GitHub_App settings and the Fallback_Token are configured, THE GitHub_Client SHALL use the GitHub_App settings.
7. THE Worker SHALL require either the full set (`GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_INSTALLATION_ID`) or `GITHUB_TOKEN`, and SHALL validate that requirement with Zod when the first Scanner operation starts, not when the Worker starts.
8. IF neither credential set is present or the set is malformed, THEN THE Scanner SHALL do no GitHub work, log an error that names no secret value, and the phase 1 routes SHALL keep working.
9. IF the private key cannot be imported or signing fails, THEN THE GitHub_Client SHALL return a typed failure that contains no key material.
10. THE GitHub_Client SHALL NOT write an Installation_Token, App_JWT, private key or Fallback_Token to any log, response body or Database column.
11. THE repository SHALL contain no GitHub_App private key, installation id or token in any tracked file, and `landing_page/.dev.vars.example` SHALL list the new keys with placeholder values.

### Requirement 2: GitHub client behaviour

**User Story:** As the Owner, I want one careful GitHub client, so that the Scanner stays inside GitHub's limits and trusts only validated data.

#### Acceptance Criteria

1. THE GitHub_Client SHALL send every request with the `Accept: application/vnd.github+json`, `User-Agent: revenant` and `X-GitHub-Api-Version: 2022-11-28` headers.
2. THE GitHub_Client SHALL validate every GitHub response body that the Scanner relies on with Zod and SHALL ignore fields that the schema does not name.
3. IF a response fails validation, THEN THE GitHub_Client SHALL return the typed failure `invalid_shape` and the Scanner SHALL NOT use any field of that response.
4. WHEN the GitHub_Client receives a 200 response with an `ETag` header for a cacheable GET, THE GitHub_Client SHALL store the ETag and the validated body in the Cache, keyed by request URL and credential-independent, with a time to live of 7 days.
5. WHEN the GitHub_Client sends a GET for which the Cache holds an ETag, THE GitHub_Client SHALL send `If-None-Match` with that ETag.
6. WHEN GitHub answers 304, THE GitHub_Client SHALL return the cached body and SHALL NOT count the request against the rate-limit budget of the current run.
7. WHEN a response carries `x-ratelimit-remaining` and `x-ratelimit-reset`, THE GitHub_Client SHALL record both values in the Cache.
8. WHEN the recorded remaining count is below the reserve of 10 percent of the limit, THE GitHub_Client SHALL refuse further requests in the current run and return the typed failure `rate_limited` with the reset time.
9. IF a run starts while the recorded reset time is in the future and the recorded remaining count is below the reserve, THEN THE Scanner SHALL end the run before sending any request.
10. IF GitHub answers 403 or 429 with a `Retry-After` header or an exhausted primary limit, THEN THE GitHub_Client SHALL return `rate_limited`, SHALL record the earliest retry time, and the Scanner SHALL end the current run.
11. IF a request fails with a network error, a 5xx status or a 4xx status other than 304, 403, 404 and 429, THEN THE GitHub_Client SHALL return a typed failure that contains no response body, token or header value.
12. WHEN GitHub answers 404 or 451 for a repository request, THE GitHub_Client SHALL return the typed failure `not_found` so that the Scanner can mark the Grave `removed`.
13. THE GitHub_Client SHALL accept all HTTP traffic through an injectable `fetch`, so that tests make no real network call.

### Requirement 3: Registry and advisory lookups

**User Story:** As the Owner, I want dependency age and vulnerabilities read from public registries, so that the score rests on checkable facts.

#### Acceptance Criteria

1. THE Registry_Client SHALL read the latest npm version document from `https://registry.npmjs.org/<package>/latest`, the PyPI document from `https://pypi.org/pypi/<package>/json`, and advisories from the OSV.dev batch query endpoint.
2. THE Registry_Client SHALL validate every npm, PyPI and OSV.dev response with Zod and SHALL ignore fields that the schema does not name.
3. THE Registry_Client SHALL send the OSV.dev queries for one Grave in one batch request that carries at most 100 queries.
4. THE Registry_Client SHALL inspect at most 25 dependencies per Grave and SHALL select them in the order they are declared in the manifest.
5. IF a registry request fails, returns a status other than 200, or fails validation, THEN THE Registry_Client SHALL return a typed failure and the Scanner SHALL leave the dependency component of that Grave unscored for the run and retry the Grave in a later run.
6. WHEN a package is not found in its registry (404), THE Registry_Client SHALL count that dependency as neither outdated nor deprecated.
7. THE Registry_Client SHALL send OSV.dev queries only for dependencies with an exact declared version, taken from an npm version without a range operator or the lowest version of an npm range, or from a PyPI `==` pin.
8. THE Registry_Client SHALL accept all HTTP traffic through an injectable `fetch`.

### Requirement 4: Database schema for graves and discovery progress

**User Story:** As a developer, I want a versioned schema for graves and the discovery cursor, so that scans are resumable and the API reads from stored data.

#### Acceptance Criteria

1. THE Database SHALL contain a `graves` table with at least the columns `id` (the Grave_Id, primary key), `github_repo_id` (unique), `owner`, `name`, `language`, `description`, `license`, `default_branch`, `stars`, `created_year`, `pushed_at`, `open_issues_count`, `status`, `signals` (JSON text), `score`, `cause_of_death`, `buried_by_user_id` (nullable, references `users.id`), `buried_at` (nullable), `last_activity_at`, `discovered_at`, `scanned_at`, `next_scan_at` and `consecutive_failures`.
2. THE Database SHALL enforce that `graves.status` is one of `pending`, `active`, `revived` and `removed`, and that `graves.score` is null or an integer from 0 to 100.
3. THE Database SHALL contain a `scan_slices` table that stores each Search_Slice, its page reached, its state (`todo`, `running`, `done`) and the time of its last run, and THE Database SHALL store the start time of the current discovery cycle.
4. THE Database SHALL provide indexes that serve the ordering by `score` descending, `stars` descending and `id` ascending among rows with the status `active`.
5. THE repository SHALL contain the schema as a Drizzle definition and the migration as a drizzle-kit SQL file `migrations/0001_*.sql`, and SHALL leave `0000_init.sql` unchanged.
6. WHEN the migration is applied to a Database that already holds the phase 1 tables and data, THE Database SHALL keep every `users` and `sessions` row unchanged.
7. WHEN a user row is deleted, THE Database SHALL set `graves.buried_by_user_id` of that user's graves to null and SHALL keep the graves.

### Requirement 5: Discovery of candidate repositories

**User Story:** As a visitor, I want the graveyard to fill itself with real abandoned repositories, so that there is always something to resurrect.

#### Acceptance Criteria

1. WHEN the Cron Trigger fires, THE Discovery_Job SHALL pick the next Search_Slice from the Scan_Cursor and request the next page of that slice from the GitHub search API.
2. THE Discovery_Job SHALL build each Search_Slice query to exclude archived repositories, forks and templates, to require at least 10 stars, and to require a last push (`pushed`) before the cutoff of 12 months before the scan.
3. WHEN a search result is received, THE Discovery_Job SHALL discard every item that does not meet the Abandonment_Criteria that the search query cannot express (license declared, `open_issues_count` greater than 0, public), using the fields in the search result. The Last_Activity_At criterion is checked when the Candidate is scored.
4. WHEN a search result item passes the checks of criterion 3, THE Discovery_Job SHALL insert the repository as a Grave with the status `pending`, or update the row that has the same `github_repo_id`.
5. WHEN the Discovery_Job writes a Candidate, THE Discovery_Job SHALL NOT change the `score`, `signals`, `cause_of_death` or `status` of a row that is already `active`.
6. WHEN the Discovery_Job slices queries, THE Discovery_Job SHALL combine pushed-date windows, star windows and, when needed, one language per slice, so that every slice reports a `total_count` of at most 1,000.
7. WHEN a slice reports a `total_count` above 1,000, THE Discovery_Job SHALL split that slice into narrower slices and store them in the Database before requesting any page.
8. IF a slice covers a single day and a single star value and still reports more than 1,000 results, THEN THE Discovery_Job SHALL read the first 1,000 results and mark the slice `done`.
9. THE Discovery_Job SHALL store the page reached after every successfully processed page, so that a later run resumes at the next page.
10. WHEN a run ends before a slice is finished, THE Discovery_Job SHALL leave the slice `todo` at the stored page.
11. WHEN every slice is `done`, THE Discovery_Job SHALL rest and SHALL start a new discovery cycle no sooner than 7 days after the previous cycle began.
12. WHILE the Discovery_Job rests, THE Scanner SHALL send no search request in a cron run.
13. WHILE at least one slice is not `done`, THE Discovery_Job SHALL process at least one search page in every cron run in which the Discovery_Reserve, the per-run request limit and the GitHub rate-limit reserve allow a search request, so that the Scan_Cursor advances continuously until all slices are covered.
14. THE Discovery_Job SHALL send at most 10 search requests per cron run and SHALL leave at least 2 seconds between two search requests, so that search usage stays below 30 requests per minute.
15. IF GitHub answers a search request with a secondary rate limit, THEN THE Discovery_Job SHALL end the run and leave the Scan_Cursor at the page before that request.
16. THE Discovery_Job SHALL accept any language name that GitHub reports, and SHALL store `Unknown` when GitHub reports none.
17. THE Discovery_Job SHALL be idempotent: WHEN the same search page is processed twice, THE Database SHALL contain the same `graves` rows as after one processing.

### Requirement 6: Scoring Candidates and bounded batches

**User Story:** As the Owner, I want each cron run to do a bounded amount of work, so that the Worker stays inside its limits and quota.

#### Acceptance Criteria

1. WHEN the Cron Trigger fires, THE Scanner SHALL run in this order: rescan Graves that are due, score `pending` Candidates, run the Discovery_Job, each only while budget remains, and THE Scanner SHALL keep the Discovery_Reserve free for the Discovery_Job, so that rescanning and scoring never use the last Discovery_Reserve subrequests of a run.
2. WHEN the Scanner scores a Candidate, THE Scanner SHALL read the repository, the latest commit and its check runs and combined status on the default branch, the latest 100 commits of the default branch (to compute Last_Activity_At), the open issues and pull requests, the dependency manifest, the registries and OSV.dev for that one repository.
3. WHEN all Signals of a Candidate have been read and validated, THE Scanner SHALL write `signals`, `score`, `cause_of_death`, `scanned_at` and `next_scan_at` and set the status to `active` in one Database write.
4. IF any Signal of a Candidate cannot be read because of a typed failure, THEN THE Scanner SHALL leave the Grave's status and stored values unchanged, increment `consecutive_failures`, and retry the Grave in a later run.
5. WHEN `consecutive_failures` of a Grave reaches 5, THE Scanner SHALL delay the next attempt for that Grave by 24 hours.
6. WHEN a Grave is scored successfully, THE Scanner SHALL set `consecutive_failures` to 0.
7. THE Scanner SHALL stop a run before the number of subrequests in that run exceeds the Subrequest_Budget, counting every subrequest that the Worker platform counts, including GitHub requests answered with 304.
8. WHILE the Scanner works through a run, THE Scanner SHALL finish or abandon the Grave in progress without writing partial results, and SHALL end the run when the per-run request limit, the GitHub rate-limit reserve or a rate-limit failure is reached.
9. THE Scanner SHALL process `pending` Candidates in order of stars descending, then `id` ascending.
10. WHEN a scan completes for a Grave that does not meet its criteria at scan time, THE Scanner SHALL NOT set the status `active`, where the criteria are the Burying_Criteria for a Grave with a non-null `buried_by_user_id` and the Abandonment_Criteria for every other Grave.
11. THE Worker SHALL define the cron schedule in `wrangler.jsonc` under `triggers.crons`, and THE Worker SHALL expose no HTTP route that starts a scan other than the Bury_Route.

### Requirement 7: Re-scanning, revival and removal

**User Story:** As a visitor, I want graves that came back to life to leave the graveyard, so that every grave I see is really abandoned.

#### Acceptance Criteria

1. WHEN a Grave's `next_scan_at` is in the past, THE Rescan_Job SHALL re-score that Grave, oldest `next_scan_at` first.
2. WHEN the Rescan_Job completes a scan, THE Rescan_Job SHALL set `next_scan_at` to 7 days after the scan.
3. WHEN the repository's `pushed_at` is later than the stored `pushed_at`, THE Rescan_Job SHALL read the latest 100 commits of the default branch and compute Last_Activity_At.
4. WHEN the computed Last_Activity_At is later than the stored `last_activity_at`, THE Rescan_Job SHALL set the Grave's status to `revived` and SHALL stop scoring that Grave.
5. WHEN the computed Last_Activity_At is not later than the stored `last_activity_at` (the new pushes are Bot_Commits only), THE Rescan_Job SHALL keep the status `active` and SHALL continue scoring that Grave.
6. WHEN GitHub reports a Grave's repository as not found, archived, private or unavailable for legal reasons, THE Rescan_Job SHALL set the status to `removed`.
7. WHEN a Grave is `revived` or `removed`, THE API SHALL stop listing that Grave and SHALL answer `GET /api/graves/:id` for it with status 404.
8. WHEN the Discovery_Job finds a `revived` or `removed` Grave again and the repository meets the Abandonment_Criteria, THE Discovery_Job SHALL set the status to `pending`.
9. WHEN a repository is renamed or transferred, THE Scanner SHALL update `owner` and `name` of the row with the same `github_repo_id` and SHALL keep the stored Grave_Id unchanged.
10. WHEN the Rescan_Job re-scores an `active` Grave, THE Rescan_Job SHALL write all new values in one Database write, and the API SHALL show either the old values or the new values, never a mixture.
11. THE Rescan_Job SHALL be idempotent: WHEN the same scan is run twice on unchanged repository data, THE Database SHALL contain the same score, signals and cause after the second run as after the first.

### Requirement 8: Haunt score

**User Story:** As a visitor, I want a score that reflects how abandoned a project really is, so that the haunt meter means something.

#### Acceptance Criteria

1. THE Scorer SHALL be a pure function of the Signals and the Weights, with no I/O and no clock reads, taking the number of silent days (days from Last_Activity_At to the scan) as an input.
2. THE Scorer SHALL compute the Silence component as 30 multiplied by the silent days divided by 1,460, limited to 30 and rounded to an integer.
3. THE Scorer SHALL compute the Unanswered component as 20 multiplied by the count of Unanswered_Items divided by 40, limited to 20 and rounded to an integer.
4. THE Scorer SHALL compute the CI component as 20 when the CI_State is `failing`, 8 when it is `none`, and 0 when it is `passing`.
5. THE Scorer SHALL compute the Dependencies component as 15 multiplied by the share of inspected dependencies that are Outdated_Dependencies or Deprecated_Dependencies, rounded to an integer, and 0 when no dependency was inspected.
6. THE Scorer SHALL compute the Vulnerabilities component as 3 points per Vulnerable_Dependency, limited to 15.
7. THE Scorer SHALL return the Haunt_Score as the sum of the five components, an integer from 0 to 100, together with the five component values.
8. THE Scorer SHALL give the same Haunt_Score for two Signals that differ only in star count.
9. THE Weights module SHALL hold every maximum, saturation point and divisor named in this requirement, so that tuning changes one file.
10. WHERE the Grave's language has no supported manifest (neither npm nor PyPI), THE Scanner SHALL record the Dependencies and Vulnerabilities components as 0 and record the ecosystem as `unsupported` in the Signals.
11. FOR ALL valid Signals, THE Scorer SHALL return an integer from 0 to 100 that equals the sum of its components (invariant property).
12. FOR ALL pairs of Signals that are equal except that the second has more silent days, THE Scorer SHALL return a Haunt_Score at least as high for the second (metamorphic property).

### Requirement 9: Tier

**User Story:** As a visitor, I want each grave placed in a spirit tier, so that I can tell the quiet ones from the screaming ones.

#### Acceptance Criteria

1. THE Tier function SHALL map a Haunt_Score from 0 to 24 to Whisper, from 25 to 49 to Restless, from 50 to 74 to Poltergeist and from 75 to 100 to Banshee.
2. THE API SHALL return the tier as one of the strings `whisper`, `restless`, `poltergeist` and `banshee`.
3. THE Tier function SHALL map the scores 0, 24, 25, 49, 50, 74, 75 and 100 as stated in criterion 1.
4. THE Tier function SHALL be a pure function with the same result in the Worker and in `src/lib/repos.ts` (`tierFor`), and both SHALL read the band size from one shared definition in `shared/`.
5. FOR ALL integer scores from 0 to 100, THE Tier function SHALL return a tier index equal to the integer part of the score divided by 25, limited to 3 (invariant property).

### Requirement 10: Cause of death

**User Story:** As a visitor, I want a short epitaph that names what killed the project, so that the story on the card is true.

#### Acceptance Criteria

1. THE Cause function SHALL be a pure function of the Signals and the Weights, with no I/O.
2. THE Cause function SHALL select the Signal whose component score is the highest share of that component's maximum, and SHALL break ties in this order: CI, Vulnerabilities, Dependencies (deprecated first), Unanswered, Silence.
3. WHEN the selected Signal is CI with the state `failing`, THE Cause function SHALL return "a build nobody fixed".
4. WHEN the selected Signal is CI with the state `none`, THE Cause function SHALL return "a build that never existed".
5. WHEN the selected Signal is Vulnerabilities, THE Cause function SHALL return a phrase of the form "N known vulnerabilities left to rot", with N the count of Vulnerable_Dependencies and the singular form for 1.
6. WHEN the selected Signal is Dependencies and at least one Deprecated_Dependency exists, THE Cause function SHALL return "a deprecated dependency".
7. WHEN the selected Signal is Dependencies and no Deprecated_Dependency exists, THE Cause function SHALL return "dependency hell".
8. WHEN the selected Signal is Unanswered, THE Cause function SHALL return a phrase of the form "silence after N unanswered issues", with N the count of Unanswered_Items and the singular form for 1.
9. WHEN the selected Signal is Silence, THE Cause function SHALL return a phrase of the form "N years of silence", with N the silent days divided by 365, rounded down and at least 1, and "1 year of silence" for 1.
10. THE Cause function SHALL return a phrase that is a non-empty string of at most 60 characters that reads correctly after "Died of ".
11. THE Weights module SHALL hold all phrases, so that wording changes touch one file.
12. FOR ALL valid Signals, THE Cause function SHALL return a phrase whose backing Signal is non-zero, or the Silence phrase when all components are 0 (invariant property).
13. FOR ALL valid Signals, calling the Cause function twice SHALL return the same phrase (idempotence property).

### Requirement 11: Dependency and unanswered-item reading

**User Story:** As the Owner, I want the manifests and issue lists read safely, so that malformed files in someone else's repository cannot break a scan.

#### Acceptance Criteria

1. WHEN the repository language is JavaScript or TypeScript, or the root contains `package.json`, THE Scanner SHALL read `package.json` from the repository root and extract the `dependencies` and `devDependencies` names and ranges.
2. WHEN the repository language is Python, or the root contains `requirements.txt` or `pyproject.toml`, THE Scanner SHALL read `requirements.txt` first and otherwise `pyproject.toml`, and extract the names and version specifiers declared in `requirements.txt` lines or in the `project.dependencies` array.
3. THE Manifest_Parser SHALL read the files as untrusted text and SHALL return an empty dependency list for a file that cannot be parsed, instead of failing the scan.
4. THE Manifest_Parser SHALL ignore comments, blank lines, options (lines that start with `-`), URLs, local paths and names that do not match the registry's package name syntax.
5. FOR ALL input texts, THE Manifest_Parser SHALL return without throwing, and SHALL return only names that match the registry's package name syntax and only versions that match a version pattern (error-condition property).
6. WHEN the Scanner reads open issues and pull requests, THE Scanner SHALL request the oldest open items, one page of up to 100, and count the Unanswered_Items on that page.
7. THE Scanner SHALL decide the CI_State as `failing` when any check run on the latest default-branch commit has the conclusion `failure`, `timed_out`, `cancelled` or `startup_failure`, or the combined status is `failure` or `error`.
8. THE Scanner SHALL decide the CI_State as `none` when the latest default-branch commit has no check runs and no commit statuses, and as `passing` in every other case.
9. THE Weights module SHALL define the 30-day threshold of the Unanswered_Item, the 12-month cutoff, the 25-dependency cap and the star minimum.
10. THE Scanner SHALL NOT clone repositories, run repository code or follow links found in repository files.

### Requirement 12: Burying a repository

**User Story:** As a Soul, I want to bury my own abandoned repository, so that others can help me bring it back.

#### Acceptance Criteria

1. WHEN `POST /api/graves/bury` is requested with a valid Session and a body `{ "repo": "owner/name" }`, THE API SHALL validate the body with Zod, requiring a string that matches `^[A-Za-z0-9._-]{1,100}/[A-Za-z0-9._-]{1,100}$`.
2. IF the body is missing, is not valid JSON, or fails validation, THEN THE API SHALL respond with status 400 and a JSON error body.
3. IF the request has no valid Session, THEN THE API SHALL respond with status 401 and a JSON error body.
4. WHEN the request carries an `Origin` header that is not the Worker's own origin, THE API SHALL respond with status 403 and SHALL NOT contact GitHub.
5. THE API SHALL accept only the `POST` method on the Bury_Route and respond with status 405 to other methods.
6. IF the owner part of `repo` differs from the Soul's `login` in a case-insensitive comparison, THEN THE API SHALL respond with status 403, a JSON error body with the code `not_owner`, and SHALL NOT contact GitHub.
7. WHEN the owner check passes, THE API SHALL run the same scan as the Scanner for that repository immediately, within the request.
8. IF GitHub reports the repository as not found or private, THEN THE API SHALL respond with status 404 and a JSON error body with the code `repo_not_found`.
9. IF the repository does not meet the Burying_Criteria, THEN THE API SHALL respond with status 422, a JSON error body with the code `still_breathes`, the list of failed Burying_Criteria, and a themed message that states the fact behind the first failed criterion (for example "this one still breathes: last human commit 3 weeks ago").
10. WHEN the repository meets the Burying_Criteria and the scan completes, THE API SHALL store the Grave with the status `active`, `buried_by_user_id` set to the Soul's id and `buried_at` set to the current time, and respond with status 201 and the Grave summary.
11. WHEN the repository is already an `active` Grave, THE API SHALL respond with status 200 and the Grave summary, and SHALL NOT change the Grave.
12. WHEN the repository is a `revived` or `removed` Grave, THE API SHALL re-scan it, and THE API SHALL apply criteria 9 and 10 with the Burying_Criteria.
13. IF the scan fails because of a typed GitHub failure or a rate-limit, THEN THE API SHALL respond with status 503 and a JSON error body, and SHALL store no `active` Grave.
14. IF the Soul has buried 10 repositories in the last 24 hours, THEN THE API SHALL respond with status 429 and a JSON error body without contacting GitHub.
15. IF the Scanner's GitHub credentials are not configured, THEN THE API SHALL respond to the Bury_Route with status 503 and a JSON error body that names no secret value.
16. THE API SHALL respond to the Bury_Route with the header `Cache-Control: no-store`.
17. THE Bury_Route SHALL NOT use or store a GitHub token that belongs to the Soul.
18. THE Static_Site SHALL NOT add a user interface for burying in this phase.

### Requirement 13: Listing graves

**User Story:** As a visitor, I want to browse and search the graveyard through the server, so that I see the whole graveyard and not just what the page loaded.

#### Acceptance Criteria

1. WHEN `GET /api/graves` is requested, THE API SHALL respond with status 200 and a JSON body that holds `graves`, `nextCursor` and `totals`, without requiring a Session.
2. THE API SHALL validate the query parameters `query`, `tier`, `language`, `cursor` and `limit` with Zod: `query` at most 100 characters, `tier` one of `whisper`, `restless`, `poltergeist` and `banshee`, `language` at most 40 characters, `cursor` at most 200 characters, and `limit` an integer from 1 to 50 with the default 20.
3. IF a query parameter fails validation, THEN THE API SHALL respond with status 400 and a JSON error body.
4. THE API SHALL list only Graves with the status `active`.
5. THE API SHALL order Graves by `score` descending, then `stars` descending, then Grave_Id ascending.
6. WHERE `query` is not empty, THE API SHALL return only Graves where the case-insensitive query text occurs in the name, owner, description, language or cause of death, and SHALL treat `%`, `_` and `\` in the query as literal characters.
7. WHERE `tier` or `language` is given, THE API SHALL return only Graves with that tier or that language (case-insensitive).
8. WHEN the number of matching Graves after the cursor is greater than `limit`, THE API SHALL return `limit` Graves and a `nextCursor`, and otherwise SHALL return `nextCursor` as null.
9. THE API SHALL encode the cursor as an opaque URL-safe string that carries the score, stars and Grave_Id of the last returned Grave, and SHALL return the Graves that follow that position in the ordering.
10. IF the cursor is not decodable, THEN THE API SHALL respond with status 400 and a JSON error body.
11. THE API SHALL return in `totals` the number of Graves that match the filters (`matching`), the number of all `active` Graves (`all`), the number of matching Graves in the Banshee tier (`banshees`), and the number of matching Graves that are risen (`risen`, which is 0 in this phase because risen state is set in phase 3).
12. THE API SHALL return, for each Grave, `id`, `name`, `owner`, `language`, `born` (year of creation), `died` (year of Last_Activity_At), `lastCommit` (ISO date of Last_Activity_At), `stars`, `causeOfDeath`, `score` and `tier`, and no other stored column.
13. THE API SHALL respond to `GET /api/graves` with the header `Cache-Control: public, max-age=60`.
14. THE API SHALL define the response shapes once in `shared/`, and both the Worker and the Graves_Client SHALL import them.
15. FOR ALL sets of stored Graves, the concatenation of all pages obtained by following `nextCursor` SHALL equal the full ordered result list without duplicates and without omissions (invariant property).
16. FOR ALL Grave positions, decoding the cursor encoded for that position SHALL return the same position (round-trip property).

### Requirement 14: Grave details

**User Story:** As a visitor, I want a grave's page to show its real story and files, so that I know what needs fixing.

#### Acceptance Criteria

1. WHEN `GET /api/graves/:id` is requested for an `active` Grave, THE API SHALL respond with status 200 and a JSON body, without requiring a Session.
2. IF the `id` does not match the Grave_Id pattern, THEN THE API SHALL respond with status 400 and a JSON error body.
3. IF no `active` Grave has the `id`, THEN THE API SHALL respond with status 404 and a JSON error body.
4. THE API SHALL return in the details body: `id`, `name`, `owner`, `language`, `stars`, `born`, `died`, `lastCommit`, `silentDays` (days from Last_Activity_At to the time of the response), `description` (or null), `license` (SPDX identifier), `defaultBranch`, `causeOfDeath`, `score`, `tier`, the five component scores, the signals summary, and the file tree.
5. THE signals summary SHALL contain the CI_State, the count of Unanswered_Items, the count of Outdated_Dependencies, the count of Deprecated_Dependencies, the count of Vulnerable_Dependencies, the number of inspected dependencies and the inspected ecosystem (`npm`, `pypi`, `none` or `unsupported`).
6. WHEN the details are requested, THE API SHALL read the repository's Git tree of the default branch through the GitHub_Client and cache the result in the Cache for 24 hours.
7. THE API SHALL return the tree as a list of nodes with the existing `TreeNode` shape (`path`, `depth`, `kind`, `needsFix`), limited to two display levels below the root, where the chain `.github/workflows/` is shown as one directory level, as in the sample trees.
8. THE API SHALL list directories before files within one directory, and SHALL sort names alphabetically within each group.
9. THE API SHALL return at most 200 tree nodes and SHALL set `treeTruncated` to true when more were available.
10. WHEN the CI_State is `failing`, THE API SHALL set `needsFix` on the workflow files under `.github/workflows/`.
11. WHEN the Signals show at least one Outdated_Dependency, Deprecated_Dependency or Vulnerable_Dependency, THE API SHALL set `needsFix` on the dependency manifest file that the Scanner read.
12. THE API SHALL set `needsFix` on no other node.
13. IF the tree cannot be read because of a typed GitHub failure, THEN THE API SHALL respond with status 200, an empty tree and `treeAvailable` set to false, and SHALL NOT fail the whole response.
14. THE API SHALL respond to `GET /api/graves/:id` with the header `Cache-Control: public, max-age=60`.
15. THE API SHALL define the details shape once in `shared/`, and both the Worker and the Graves_Client SHALL import it.
16. FOR ALL details payloads produced by the Worker, parsing the JSON text with the shared definition SHALL produce an equivalent object (round-trip property).

### Requirement 15: Stable, URL-safe grave identifiers

**User Story:** As a visitor, I want links to a grave to keep working, so that I can share `/graveyard?grave=<id>`.

#### Acceptance Criteria

1. THE Scanner SHALL form the Grave_Id by lower-casing `owner` and `name` and joining them with `--`.
2. THE Grave_Id SHALL stay the same for the life of the Grave, including after a rename.
3. IF two different `github_repo_id` values would produce the same Grave_Id, THEN THE Scanner SHALL keep the existing row and skip the newer repository.
4. THE Grave_Id SHALL match `^[a-z0-9._-]+--[a-z0-9._-]+$` and SHALL be usable as the `grave` query value that phase 1 allows (`^[A-Za-z0-9._-]{1,100}$`), with a length of at most 100 characters.
5. IF `owner` and `name` joined with `--` would exceed 100 characters, THEN THE Scanner SHALL skip that repository.
6. THE shared definition SHALL provide a function that splits a Grave_Id at its first `--` into owner and name, and a function that joins them.
7. FOR ALL valid GitHub owner and repository names, splitting the joined Grave_Id SHALL return the lower-cased owner and name (round-trip property).

### Requirement 16: Graves client and frontend data layer

**User Story:** As a developer, I want typed client functions and a store, so that components never call `fetch` directly and the `Grave` shape changes as little as possible.

#### Acceptance Criteria

1. THE Graves_Client SHALL provide typed functions for listing graves (query, tier, language, cursor, limit), for reading one grave's details, and for the bury call, all built on `request()` from `src/lib/api/client.ts`.
2. THE Graves_Client SHALL validate every response against the shared definition before returning it.
3. THE Static_Site SHALL widen the `Language` type in `src/lib/repos.ts` to `string`, and `LANGUAGE_STYLE` SHALL fall back to a default chip colour for a language that has no entry.
4. THE Static_Site SHALL keep the fields of the `Grave` type (`id`, `name`, `owner`, `language`, `born`, `died`, `lastCommit`, `stars`, `causeOfDeath`, `score`, `stone`) and the helper functions `tierFor`, `spiritFor` and `silentDays`.
5. THE Static_Site SHALL choose `stone` deterministically from the Grave_Id, so that a Grave always shows the same headstone, and both headstone styles SHALL occur across a set of ids.
6. THE Static_Site SHALL remove `GRAVES`, `findGrave` and the per-language sample trees from `src/lib/repos.ts`, and no component SHALL import them.
7. THE Graves_Store SHALL share one result between all components that read it, and SHALL keep every Grave summary it has loaded in a lookup by id for the rest of the visit.
8. WHEN the Graves_Store requests graves while an earlier request for different parameters is pending, THE Graves_Store SHALL discard the earlier response when it arrives, so that the latest request always wins.
9. IF a graves request fails, THEN THE Graves_Store SHALL keep the graves it already holds and report an error state that the UI can show and retry.

### Requirement 17: Loading the first page

**User Story:** As a visitor, I want the graves to be ready when the scene appears, so that the cards never wait on a blank page.

#### Acceptance Criteria

1. WHEN a visitor loads `/graveyard` or `/graveyard?grave=<id>` directly, THE Loader SHALL wait for the first page of graves in addition to its image assets and the fonts.
2. THE Loader SHALL keep its existing minimum of 1,800 ms and maximum of 9,000 ms.
3. IF the first page has not arrived or has failed when the maximum is reached, THEN THE Loader SHALL lift and THE Graveyard_Scene SHALL show its loading or error state.
4. WHEN a visitor loads `/` or `/profile` directly, THE Loader SHALL NOT wait for graves.
5. WHEN the Loader has lifted on `/`, THE Graves_Store SHALL start prefetching the first page of graves without blocking the landing animation.
6. WHEN a visitor moves from the landing scene to the Graveyard_Scene, THE Graveyard_Scene SHALL use the prefetched first page when it has arrived and otherwise SHALL show the loading state until it arrives.
7. WHEN a visitor moves between scenes, THE Experience SHALL switch scenes without a full page load.
8. WHILE any `/api/graves*` request is pending or has failed, THE Experience SHALL keep the lightning, thunder, hymn, creatures, cursor and scene animations running.

### Requirement 18: Graveyard scene

**User Story:** As a visitor, I want the graveyard to show real graves with search, paging and honest totals, so that I can find a project to save.

#### Acceptance Criteria

1. WHEN the first page is available, THE Graveyard_Scene SHALL render one Grave_Card per Grave with the existing rise-from-the-ground entrance.
2. WHEN the first page is loading, THE Graveyard_Scene SHALL show a themed loading state with placeholder headstones, and SHALL keep the title and subtitle animations.
3. IF the first page fails, THEN THE Graveyard_Scene SHALL show a themed error message and a retry action reachable by keyboard.
4. IF the Graveyard_Scene receives an empty first page and the search query is empty, THEN THE Graveyard_Scene SHALL show a themed message that no graves have been dug yet.
5. WHEN the search query changes, THE Graveyard_Scene SHALL wait 300 ms after the last change and then request the first page for that query from the server.
6. IF a search returns no Graves, THEN THE Graveyard_Scene SHALL show the existing message "No spirit answers to “<query>”. The dead keep their secrets."
7. WHILE the Graves_Store holds a `nextCursor`, THE Graveyard_Scene SHALL show a "Dig deeper" button below the grid in the existing visual style.
8. WHEN the visitor activates "Dig deeper", THE Graveyard_Scene SHALL request the next page, show a pending state on the button, and append the new Graves to the grid with the rise entrance.
9. WHEN the Graves_Store holds no `nextCursor`, THE Graveyard_Scene SHALL NOT show the "Dig deeper" button.
10. IF a "Dig deeper" request fails, THEN THE Graveyard_Scene SHALL keep the loaded cards and show a themed error on the button with a retry.
11. THE Status_Line SHALL read `> showing <matching>/<all> spirits · <banshees> banshee(s) · <risen> risen`, with the values from the API totals.
12. THE Status_Line SHALL add to `risen` the number of loaded Graves that the visitor's in-memory progress marks as risen, and SHALL show the singular "banshee" for 1.
13. WHEN the totals change, THE Status_Line SHALL retype from the point where the text differs, as it does today.
14. THE "Dig deeper" button, the retry action and the loading state SHALL be reachable by keyboard, have accessible names, and appear without motion-based animation WHERE the visitor has requested reduced motion.
15. THE Grave_Card SHALL show the Grave's real language, birth year, cause of death, tier and score through the existing layout.

### Requirement 19: Grave panel and the profile

**User Story:** As a visitor, I want the open grave to show its real data and files, and the profile to keep working without sample graves.

#### Acceptance Criteria

1. WHEN the Grave_Panel opens for a Grave_Id, THE Grave_Panel SHALL request `/api/graves/:id` and show the real stars, born year, died year, silent days, description, license, default branch, tier, score and Cause_Of_Death.
2. WHILE the details are loading, THE Grave_Panel SHALL show the wall breach and cover animation and a themed loading state, and SHALL keep its entrance timing.
3. IF the details request returns 404 or fails, THEN THE Grave_Panel SHALL show a themed "this grave is empty" or error message with a way to close the panel, and SHALL keep the scene animations running.
4. WHEN the browser loads `/graveyard?grave=<id>` directly, THE Experience SHALL open that grave through the existing direct-visit behaviour, using the details response and not the list.
5. THE Grave_Panel SHALL show the file tree from the details response with the existing markers for files that need fixing, and the counts of files and files needing a fix derived from that tree.
6. IF `treeAvailable` is false, THEN THE Grave_Panel SHALL show a themed note that the files could not be read, and SHALL keep the quests visible.
7. THE Grave_Panel SHALL keep the four sample quests and the progress, XP and perk behaviour of phase 1, unchanged in shape and storage.
8. THE Grave_Panel SHALL derive each sample quest's `file` from the real tree: the first node with `needsFix` that fits the quest, otherwise the dependency manifest, otherwise `README.md`, and otherwise the repository root, and SHALL NOT name a file that is not in the tree.
9. WHERE the Signals show the CI_State `passing`, THE Grave_Panel SHALL NOT present the quest "Fix the failing build" as a fix for a failing build, and SHALL use generic wording instead.
10. THE Grave_Panel SHALL derive the number in the "Close N stale issues" quest from the count of Unanswered_Items in the Signals, and SHALL use the wording "Triage the stale issues" when that count is 0.
11. THE Grave_Panel SHALL derive the test command from the language where the language is JavaScript, TypeScript, Python, Go or Rust, and SHALL use a generic command line for any other language.
12. THE Profile_Scene SHALL build its list of graves being tended from the Graves_Store's lookup of Graves loaded in this visit, filtered by the in-memory progress, and SHALL NOT import a sample list.
13. WHEN a Grave in the progress is not in the lookup, THE Profile_Scene SHALL omit it from the list without an error.

### Requirement 20: Cinematic experience stays intact

**User Story:** As the Owner, I want real data to add no seams to the experience, so that the product still feels like one continuous film.

#### Acceptance Criteria

1. THE Experience SHALL switch between scenes through `go()` and `openGrave()` without full page loads, with graves loading, loaded or failed.
2. THE Static_Site SHALL keep every existing sound, animation and reduced-motion handling that exists before this phase.
3. THE sign-in flow, the Top_Bar, the Soul_Hook, the AuthBanner and the candle-sign-in of phase 1 SHALL behave as before.
4. THE Static_Site SHALL stay a static export (`output: "export"`) and SHALL NOT use Next.js features that require a server.
5. WHEN the visitor browses `/graveyard` or a grave without signing in, THE Static_Site SHALL show no sign-in prompt that blocks the view.
6. WHILE the visitor has requested reduced motion, THE new loading, error, empty and "Dig deeper" elements SHALL appear without motion-based animation.

### Requirement 21: Public endpoint conventions

**User Story:** As a developer, I want the new endpoints to follow the phase 1 API conventions, so that clients treat errors the same way.

#### Acceptance Criteria

1. THE API SHALL answer the new routes with JSON bodies and, on error, with the `errorBody(code, message)` shape.
2. IF a new route raises an unhandled error, THEN THE API SHALL respond with status 500 and a JSON error body that contains no stack trace, secret value or internal identifier.
3. THE API SHALL accept only `GET` on `/api/graves` and `/api/graves/:id`, and respond with status 405 to other methods.
4. WHERE the dev frontend origin is configured, THE API SHALL return the same CORS headers for the new routes as for phase 1 routes.
5. THE API SHALL return no `github_repo_id`, `buried_by_user_id`, scan bookkeeping column or token value in any response.
6. THE API SHALL read Graves only from the Database and the Cache, and SHALL send no GitHub request for `GET /api/graves`.

### Requirement 22: Rate budget and cron schedule

**User Story:** As the Owner, I want a documented request budget, so that the Scanner never exhausts GitHub's limits.

#### Acceptance Criteria

1. THE `wrangler.jsonc` file SHALL define `triggers.crons` with one schedule that fires every 10 minutes (`*/10 * * * *`), and the README SHALL state that schedule and the Subrequest_Budget default of 45 for the Workers Free plan, and SHALL state that a Workers Paid plan changes only the Subrequest_Budget constant.
2. THE README SHALL document the Rate_Budget: the maximum requests per cron run for GitHub core, GitHub search, npm, PyPI and OSV.dev, the maximum per hour at the stated schedule, and the share of the GitHub hourly limit of 5,000 that this represents.
3. THE Rate_Budget SHALL keep the GitHub core usage per hour at or below 80 percent of the 5,000 request hourly limit, counting only requests that did not return 304.
4. THE Rate_Budget SHALL keep GitHub search usage at or below 10 requests per run, and below the limit of 30 requests per minute.
5. THE Rate_Budget values in the README SHALL match the constants in the Weights module.
6. WHEN the Scanner ends a run early, THE Scanner SHALL log the reason (`request_limit`, `rate_limited`, `reserve`, `no_work`, `no_credentials`) and the number of requests made, and SHALL log no secret, token or response body.

### Requirement 23: Local scanning and setup documentation

**User Story:** As the Owner, I want written steps and one command to fill a local graveyard, so that I can develop and deploy without guessing.

#### Acceptance Criteria

1. THE `package.json` SHALL provide a script `scan:local` that runs one scan batch against the local Database.
2. THE README SHALL document, as an alternative, starting `wrangler dev --test-scheduled` and triggering the scheduled handler with `curl` against `/__scheduled`.
3. THE "Backend setup" section of `landing_page/README.md` SHALL explain how to generate and download the GitHub_App private key, how to convert it from PKCS#1 to PKCS#8 with `openssl pkcs8 -topk8 -nocrypt`, how to install the GitHub_App on the Owner's account, how to find the installation id, and how to set `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` and `GITHUB_APP_INSTALLATION_ID` with `wrangler secret put`.
4. THE README SHALL list every new `.dev.vars` key (including the optional `GITHUB_TOKEN` and how to create a fine-grained token with public read only) by name with a description and no real value.
5. THE README SHALL list each read-only GitHub_App permission that the Scanner needs beyond phase 1, with the reason, after the design phase has checked GitHub's documentation for which endpoints need which permission on public repositories.
6. THE README SHALL give the commands to apply the new migration locally and remotely.
7. THE README SHALL state that installing the GitHub_App, creating the key and running `wrangler secret put` are Owner actions.
8. IF `scan:local` is run without credentials, THEN THE script SHALL print a message that names the missing keys and exit with a non-zero status.

### Requirement 24: Automated tests

**User Story:** As a developer, I want tests around scoring, scanning and the new routes, so that regressions are caught before deploy.

#### Acceptance Criteria

1. THE test suite SHALL cover the Scorer, the Tier function and the Cause function with fixture Signals, including the tier boundaries 0, 24, 25, 49, 50, 74, 75 and 100, and every Cause phrase branch.
2. THE test suite SHALL contain property tests for the invariants, metamorphic and idempotence properties named in Requirements 8, 9, 10 and 11.
3. THE test suite SHALL contain round-trip property tests for the cursor encoding (Requirement 13), the Grave_Id functions (Requirement 15) and the shared response shapes (Requirements 13 and 14).
4. THE test suite SHALL verify that the pagination property of Requirement 13 holds for a stored set larger than one page.
5. THE test suite SHALL verify the GitHub_Client: JWT claims, installation-token caching, Fallback_Token use, ETag storage and 304 reuse, rate-limit recording and early stop, 404 as `not_found`, and invalid-shape handling.
6. THE test suite SHALL verify the Registry_Client for npm, PyPI and OSV.dev responses, including a 404, a malformed body and a batch limit.
7. THE test suite SHALL verify Discovery_Job batching: slice splitting above 1,000 results, resuming at the stored page, the search request cap per run, continuous advancement of the Scan_Cursor across consecutive runs, the rest period of 7 days after all slices are `done`, the Discovery_Reserve, and idempotence when a page is processed twice.
8. THE test suite SHALL verify the Rescan_Job: revival on a newer human commit, no revival when the newer pushes are Bot_Commits only (login ending in `[bot]` and user type `Bot`), removal on 404 and on archive, rename without changing the Grave_Id, and atomic update.
9. THE test suite SHALL verify the Bury_Route: 400, 401, 403 (not owner and cross-origin), 404, 422 with a reason, acceptance of a repository with fewer than 10 stars and 7 months of silence, refusal of a repository with 5 months of silence, 201, 200 for an existing Grave, 429 and 503.
10. THE test suite SHALL verify the graves list and details routes: filters, search with literal wildcards, cursor errors, 404 for `revived` and `removed` Graves, headers, and the absence of internal columns in the body.
11. THE test suite SHALL verify the frontend: Graves_Store latest-wins, the debounced search, "Dig deeper" append and error, the Status_Line text, the Loader waiting for the first page on a direct graveyard visit, the deterministic `stone`, the language chip fallback, and the quest file derivation from a tree.
12. THE test suite SHALL mock every GitHub, npm, PyPI and OSV.dev response and SHALL fail a test that sends a request to a URL without a mock.
13. THE test suite SHALL keep the phase 1 tests passing.

### Requirement 25: Definition of done

**User Story:** As the Owner, I want a clear gate for this phase, so that I know when it is complete.

#### Acceptance Criteria

1. WHEN the phase is complete, THE repository SHALL pass `pnpm lint`, `npx tsc --noEmit` (covering the frontend and the Worker), `pnpm test` and `pnpm build` from `landing_page/`.
2. WHERE real GitHub_App credentials are in `.dev.vars` and a scan has run, THE Graveyard_Scene SHALL show real repositories, search and paging SHALL request the server, and `/graveyard?grave=<id>` links SHALL open the right grave.
3. THE phase SHALL change no file outside `landing_page/`, `docs/roadmap.md` and `.kiro/specs/02-graveyard/`, except files that the task list names.
4. THE phase SHALL create no git commit and stage no file.
5. THE phase SHALL change no dependency version, and SHALL add a dependency only when the task list names it.

## Assumptions

Assumptions (defaults chosen where the brief is silent; the Owner may change them):

1. **Plan and request limit.** The Worker runs on Cloudflare Workers Free (50 subrequests per invocation). The Subrequest_Budget is one constant in the Weights module with the default 45, and a Paid plan changes only that number. With about 11 requests to score one Grave (including the commit page), a Free run scores roughly three graves. Design confirms which operations (fetch, KV, D1) the platform counts as subrequests and sets the constant so the counted total stays below 50.
2. **Cron schedule.** One schedule, every 10 minutes, runs rescan, scoring and discovery in that priority, with the Discovery_Reserve held back for discovery. Six runs per hour at 45 subrequests each use at most 270 requests per hour, far below 80 percent of 5,000.
3. **Installation Token on public data.** An Installation_Token can read public repositories and search results of other owners with read-only access, and the rate limit that applies is the Installation's limit. `design.md` verifies this against GitHub's documentation, together with which endpoints (search, commits, check runs, commit statuses, issues, contents, trees) need which GitHub_App permission for public repositories, and lists any read-only permission the Owner must add. Requirement 23.5 records the result in the README.
4. **Search filters.** GitHub repository search has no qualifier for "has a license" or "has open issues". Those two criteria are applied to the search result fields after the search. `template:false`, `archived:false`, `fork:false`, `stars:>=10` and `pushed:<date` are applied in the query.
5. **Unanswered items.** Exact maintainer replies cost too much quota. An Unanswered_Item is an open issue or pull request at least 30 days old with a comment count of 0, from one page of the 100 oldest open items, saturating at 40 items. Items by the repository's own maintainers are not excluded.
6. **Revival test.** Bot pushes do not revive a Grave. `pushed_at` is a cheap pre-check: only when it is later than the stored value does the Rescan_Job read the latest 100 commits, ignore Bot_Commits (login ending in `[bot]` or user type `Bot`), and compare the latest non-bot commit date with the stored `last_activity_at`. Pushes to any branch still trigger the pre-check, and a human commit on a non-default branch does not revive a Grave. A repository whose search `pushed` date is recent only because of bot pushes is not found by discovery, which is accepted. A commit with no linked GitHub account counts as human.
7. **Dependency scope.** Only npm (`package.json` at the root) and PyPI (`requirements.txt`, otherwise PEP 621 `project.dependencies` in `pyproject.toml`) are inspected. Poetry tables, monorepo sub-folders, Go and Rust are skipped and give 0 for the two dependency components (the brief allows "best effort or skip").
8. **Deprecation.** npm: the `deprecated` field on the latest version. PyPI: the "Inactive" development status classifier. Both are checkable claims.
9. **Parsers.** The manifest parser only reads third-party formats and has no printer, so the round-trip property does not apply. The error-condition property (never throws, only valid names) is used instead. Round-trip properties are required for the cursor, the Grave_Id functions and the shared response shapes.
10. **Rename handling.** The Grave_Id stays at its first value after a rename or transfer, so shared links keep working. Fields `owner` and `name` follow the repository.
11. **Statuses.** Graves appear in the API only after a complete scan (`active`). `pending` Candidates are invisible.
12. **Risen in the totals.** Risen state is set in phase 3, so the API's `risen` total is 0 in this phase. The Status_Line adds the visitor's in-memory risen Graves that are loaded so the existing "rise a grave" flow still shows in the line.
13. **`shown/total`.** `shown` is the number of Graves matching the current search and filters, `total` is the number of all active Graves. The grid itself may hold fewer cards until the visitor digs deeper.
14. **Page size.** The default page is 20 Graves and the maximum is 50. The first page therefore fills four rows of the five-column grid.
15. **Caching.** List and details responses use `Cache-Control: public, max-age=60`. The file tree is cached in the Cache for 24 hours. ETag bodies are cached for 7 days.
16. **Bury criteria and limits.** The Burying_Criteria differ from discovery in two ways: the silence threshold is 6 months and there is no star minimum. Not archived, not a fork, not a template, public, licensed and at least one open issue still apply (the template and open-issue checks are defaults the Owner may relax). A Soul may bury at most 10 repositories per 24 hours. The Bury_Route checks the `Origin` header like the logout route of phase 1. There is no screen for burying in this phase.
17. **Deleted users.** Deleting a user keeps the graves that the user buried.
18. **Language.** A repository with no reported language gets the language `Unknown` and the default chip colour.
19. **Stone art.** `stone` is chosen from a hash of the Grave_Id, so it is stable across visits and devices.
20. **Continuous discovery.** Each cron run advances the Scan_Cursor by at least one search page while slices remain. After all slices are covered the Discovery_Job rests, and a new cycle starts no sooner than 7 days after the previous cycle began.
21. **Profile list.** "Graves you're tending" uses the Graves loaded in the current visit. After a reload the list is empty until the visitor opens the graves again, because progress is in memory only until phase 3.
