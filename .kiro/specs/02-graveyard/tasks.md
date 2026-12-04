# Implementation Plan: A real graveyard (phase 2)

## Overview

TypeScript throughout, matching the existing Worker and Next.js code. All paths are relative to `landing_page/` unless stated. The plan builds from the bottom up: shared schemas, then the D1 schema, then pure functions with property tests, then the GitHub and registry clients, then the jobs and cron, then the API routes, then the frontend store and scene wiring, then documentation. Every test task is required. Property tests use fast-check (already in `package.json`) with at least 100 runs each and a comment tag `Feature: 02-graveyard, Property N`. Tests live next to the code they test, following the existing test layout. All HTTP in tests goes through an injectable `fetch` that fails on an unmocked URL.

House rules apply to every task: no git operations, no dependency version changes, no AI attribution, no secrets in tracked files, and the cinematic experience (sounds, animations, reduced motion, no full page loads) stays intact. Owner-only steps (private key, app permissions, install, `wrangler secret put`, `.dev.vars`, remote migration, live smoke check) are written as README instructions only. Nothing in this plan performs them.

## Review corrections (owner side, apply while implementing; they override the task text where they differ)

- **R1 — CPU on the Free plan (10 ms per cron run).** A 100-result search page is ~600 KB of JSON; parsing and
  validating it can exceed 10 ms on its own. Add `searchPerPage` (default 30) and `searchPagesPerRun` (default 1) to
  `WEIGHTS`, validate only the fields the scanner uses (Zod `pick`/lean schemas, no `.passthrough()` of whole repo
  objects), and keep per-run JSON work small. Note in the README that the Paid plan removes this constraint.
- **R2 — Seeding the graveyard.** Add an owner-only `POST /api/admin/scan` that runs exactly one scan batch (the
  same entry point the cron calls) and returns `{ requestsUsed, stop, gravesScored }`. It requires
  `Authorization: Bearer <ADMIN_TOKEN>` (new optional secret; if unset, the route returns 404); compare in constant
  time; never log the token. Each call is its own invocation with its own budget, so the owner can fill the
  graveyard quickly after the first deploy. Document it in the README with a short loop example. Tests: 404 without
  the secret configured, 401 on a wrong token, 200 runs one batch.
- **R3 — Personal-token fallback in production.** `GITHUB_TOKEN` (fine-grained, public read-only) is accepted in
  every environment, not only development: use the installation token when the app credentials are set, otherwise
  `GITHUB_TOKEN`. The README's live smoke check tells the owner which one works for search + other owners' public
  repos.
- **R4 — Burying.** Do not refuse a repo for having no open issues. Keep refusing templates, forks, archived,
  private and unlicensed repos, and the 6-month silence rule.

## Tasks

- [x] 1. Shared schemas and pure shared functions
  - [x] 1.1 Create `shared/grave-id.ts` and `shared/tier.ts`
    - `joinGraveId(owner, name)` lower-cases and joins with `--`, returns null above 100 characters; `splitGraveId(id)` splits at the first `--`
    - `TIER_BANDS`, the 25-point band size and `tierFor(score)` as the one shared definition
    - _Requirements: 9.1, 9.4, 15.1, 15.4, 15.5, 15.6_
  - [x] 1.2 Create `shared/grave.ts`
    - Zod `TierSchema`, `GraveSummarySchema`, `GraveListResponseSchema`, `TreeNodeSchema`, `GraveDetailsSchema`, `ListGravesQuerySchema`, `GraveIdParamSchema`, `BuryBodySchema`
    - `encodeCursor` and `decodeCursor` (base64url JSON of `{score, stars, id}`, null on bad input)
    - Schemas name only allowed fields, so no internal column can leak
    - _Requirements: 9.2, 12.1, 13.2, 13.9, 13.10, 13.12, 13.14, 14.2, 14.4, 14.5, 14.15, 21.5_
  - [x] 1.3 Write property test for Grave_Id round trip
    - **Property 11: Grave_Id join and split round-trip** using fast-check over valid owner/name strings
    - **Validates: Requirements 15.7**
  - [x] 1.4 Write property test and boundary unit tests for the tier function
    - **Property 4: Tier index matches the score band** over integers 0 to 100
    - Unit test the scores 0, 24, 25, 49, 50, 74, 75, 100
    - **Validates: Requirements 9.3, 9.5**
  - [x] 1.5 Write property test for the cursor codec
    - **Property 9: Cursor encoding round-trips**; unit tests that undecodable cursors return null
    - **Validates: Requirements 13.10, 13.16**
  - [x] 1.6 Write property test for the shared details shape
    - **Property 12: The shared grave-details shape round-trips through JSON**
    - Unit test that the schema key sets contain no `github_repo_id`, `buried_by_user_id` or bookkeeping column
    - **Validates: Requirements 14.16, 21.5**

- [x] 2. D1 schema and migration
  - [x] 2.1 Extend `worker/db/schema.ts`
    - Add `graves`, `scanSlices` and `discoveryCycle` tables as designed, with `buriedByUserId` referencing `users.id` with `onDelete: "set null"`
    - _Requirements: 4.1, 4.3, 4.7_
  - [x] 2.2 Generate `migrations/0001_graves.sql` with drizzle-kit
    - Add hand-written CHECK constraints for `status`, `score` (null or 0 to 100), slice `state` and the singleton `discovery_cycle.id = 1`, and the three indexes including `(status, score DESC, stars DESC, id ASC)`
    - Leave `0000_init.sql` unchanged; update `migrations/meta`
    - _Requirements: 4.2, 4.4, 4.5, 4.6_
  - [x] 2.3 Write migration tests
    - Apply `0001` on top of `0000` with seeded `users` and `sessions` rows and assert they are unchanged
    - Assert CHECK rejection of a bad status and a score of 101, and that deleting a user sets `buried_by_user_id` to null and keeps the grave
    - Make sure `worker/test/apply-migrations.ts` applies the new file
    - _Requirements: 4.2, 4.5, 4.6, 4.7_

- [x] 3. Checkpoint - shared code and schema
  - Ensure `pnpm lint`, `npx tsc --noEmit`, `pnpm build` and `pnpm test` pass; ask the user if questions arise.

- [x] 4. Weights module and Scorer
  - [x] 4.1 Create `worker/jobs/weights.ts`
    - One `WEIGHTS` constant: component maximums, saturation points, 30-day stale threshold, 12-month and 6-month cutoffs, star minimum, 25-dependency cap, `subrequestBudget` 45, `discoveryReserve` 6, search cap 10 per run, and every cause phrase template
    - _Requirements: 8.9, 10.11, 11.9, 22.5_
  - [x] 4.2 Create `worker/jobs/scorer.ts`
    - `GraveSignals`, `ScoreResult` and a pure `score()` with the five component formulas; no I/O, no clock
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.10_
  - [x] 4.3 Write property test for score validity
    - **Property 1: Score is always a valid total**
    - **Validates: Requirements 8.11**
  - [x] 4.4 Write property test for silence monotonicity
    - **Property 2: More silent days never lowers the score**
    - **Validates: Requirements 8.12**
  - [x] 4.5 Write property test that stars do not affect the score
    - **Property 3: Score ignores star count** (assert `score` takes no star input and equal signals give equal results when wrapped with different stars)
    - **Validates: Requirements 8.8**
  - [x] 4.6 Write unit tests for the Scorer
    - Each component at 0, at saturation and above; CI three states; zero dependencies inspected; `unsupported` ecosystem scores 0 for the two dependency components
    - _Requirements: 8.2, 8.3, 8.4, 8.5, 8.6, 8.10_

- [x] 5. Cause of death
  - [x] 5.1 Create `worker/jobs/cause.ts`
    - Pure `causeOfDeath(signals, weights)` choosing the highest share of component maximum with the tie order CI, Vulnerabilities, Dependencies (deprecated first), Unanswered, Silence; singular and plural forms
    - Re-export or reuse the tier function from `shared/tier.ts` where the Worker needs it
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9_
  - [x] 5.2 Write property test for non-zero backing signal
    - **Property 5: The selected cause of death is never a zero-valued signal**
    - **Validates: Requirements 10.12**
  - [x] 5.3 Write property test for idempotence
    - **Property 6: Cause of death is idempotent**
    - **Validates: Requirements 10.13**
  - [x] 5.4 Write property test for phrase length
    - **Property 7: Cause of death phrase always fits the epitaph** (non-empty, at most 60 characters)
    - **Validates: Requirements 10.10**
  - [x] 5.5 Write unit tests for every cause branch
    - One fixture per phrase, singular and plural cases, and the documented tie-break order
    - _Requirements: 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9_

- [x] 6. Manifest parser
  - [x] 6.1 Create `worker/jobs/manifest-parser.ts`
    - `parsePackageJson`, `parseRequirementsTxt`, `parsePyprojectDependencies`, `pickExactVersion`, de-duplication by name and the 25-dependency cap in declaration order
    - Ignore comments, blanks, options, URLs, local paths and invalid names; never throw
    - _Requirements: 3.4, 3.7, 11.1, 11.2, 11.3, 11.4_
  - [x] 6.2 Write property test for parser safety
    - **Property 8: Manifest parsers never throw and only return well-formed entries** over arbitrary strings
    - **Validates: Requirements 11.5**
  - [x] 6.3 Write unit tests for the parsers
    - Well-formed fixtures for each format, ignored-line cases, malformed JSON and TOML, npm range versus exact version, PyPI `==` pin
    - _Requirements: 3.7, 11.1, 11.2, 11.3, 11.4_

- [x] 7. Budget tracker and revival logic
  - [x] 7.1 Create `worker/jobs/budget.ts`
    - `createBudget`, `canSpend` (with reserve), `spend`; counts every fetch, KV and D1 call, including 304s
    - _Requirements: 6.1, 6.7, 22.4_
  - [x] 7.2 Write property test for the budget tracker
    - **Property 13: The request-budget tracker never authorizes exceeding its limit**
    - **Validates: Requirements 6.1, 6.7**
  - [x] 7.3 Create pure revival helpers in `worker/jobs/revival.ts`
    - `isBotCommit` (login ends `[bot]` or user type `Bot`; no linked account is human), `computeLastActivityAt` (oldest of the 100 when all are bots), `decideRevival`
    - _Requirements: 7.3, 7.4, 7.5_
  - [x] 7.4 Write property test for bot-only pushes
    - **Property 14: Bot-only pushes never revive a grave**
    - **Validates: Requirements 7.4, 7.5**
  - [x] 7.5 Write unit tests for revival helpers
    - Human commit revives, bot login suffix, bot user type, unlinked author counts as human, all 100 are bots
    - _Requirements: 7.3, 7.4, 7.5_

- [x] 8. Checkpoint - pure logic
  - Ensure `pnpm lint`, `npx tsc --noEmit`, `pnpm build` and `pnpm test` pass; ask the user if questions arise.

- [x] 9. GitHub clients
  - [x] 9.1 Extend `worker/env.ts` and add the test fetch harness
    - Lazy Zod validation of the credential set (`GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_INSTALLATION_ID`, or `GITHUB_TOKEN`) at the first Scanner operation; phase 1 routes stay unaffected when missing
    - A shared test helper that routes mocked `fetch` calls by URL and fails the test on an unmocked URL
    - _Requirements: 1.5, 1.6, 1.7, 1.8, 24.12_
  - [x] 9.2 Create `worker/github/app-client.ts`
    - `resolveCredentials`, `signAppJwt` (RS256 via Web Crypto, `iat` 60 s back, `exp` at most 10 min), `getInstallationToken` (exchange, Zod validation, KV cache `gh:install-token` with TTL ending 5 min before expiry, reuse without re-signing)
    - Typed failures with no key material or token in errors, logs, responses or the Database
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.8, 1.9, 1.10_
  - [x] 9.3 Write tests for the app client
    - Generate a test key with Web Crypto; assert JWT claims, token caching and reuse, fallback token use, app settings win when both are set, import failure returns a typed failure with no key text
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.9, 1.10_
  - [x] 9.4 Create the core of `worker/github/scan-client.ts`
    - Fixed headers, injectable `fetch`, Zod validation ignoring unknown fields, `invalid_shape`, ETag and body cache in KV (7 days, credential-independent key), `If-None-Match`, 304 reuse
    - Rate-limit header recording, 10 percent reserve early stop, `rate_limited` with retry time for 403/429, `not_found` for 404/451, other failures with no body or token
    - Every call goes through the budget tracker
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 2.11, 2.12, 2.13, 6.7_
  - [x] 9.5 Add endpoint functions to `worker/github/scan-client.ts`
    - Repo, default-branch head, check runs plus combined status (CI state rules), latest 100 commits with author type, oldest 100 open issues and PRs, file content (null on 404), git tree, repository search
    - _Requirements: 6.2, 11.6, 11.7, 11.8, 11.10, 14.6_
  - [x] 9.6 Write tests for the scan client
    - ETag store and 304 reuse, rate-limit recording and early stop, run start while limited, 403 with `Retry-After`, 404 as `not_found`, invalid shape, no secret in failures, CI state decision table, unanswered-item count at 30 days
    - _Requirements: 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 2.11, 2.12, 11.6, 11.7, 11.8_

- [x] 10. Registry and OSV client
  - [x] 10.1 Create `worker/github/registry-client.ts`
    - npm abbreviated document lookup with scoped-name encoding, PyPI JSON lookup, OSV.dev batch of at most 100 queries; Zod validation; 404 means neither outdated nor deprecated; outdated by major version, npm `deprecated` message, PyPI Inactive classifier
    - _Requirements: 3.1, 3.2, 3.3, 3.5, 3.6, 3.8, 8.5_
  - [x] 10.2 Write tests for the registry client
    - npm, PyPI and OSV 200 responses, 404, malformed body, non-200, 100-query batch limit, de-duplicated requests
    - _Requirements: 3.1, 3.2, 3.3, 3.5, 3.6, 24.6_

- [x] 11. Scanner jobs and cron
  - [x] 11.1 Create `worker/jobs/score-candidate.ts`
    - Read all Signals, apply the Abandonment or Burying criteria at scan time, compute score and cause, write `signals`, `score`, `cause_of_death`, `scanned_at`, `next_scan_at` and `status` in one D1 write
    - On a typed failure leave the row unchanged, increment `consecutive_failures`, delay 24 hours at 5, reset to 0 on success; abandon without a partial write when budget runs out
    - Grave_Id collisions keep the existing row; skip ids over 100 characters
    - _Requirements: 5.16, 6.2, 6.3, 6.4, 6.5, 6.6, 6.8, 6.10, 7.9, 8.10, 15.2, 15.3, 15.5_
  - [x] 11.2 Write tests for scoring a candidate
    - Success writes everything at once, failure leaves the row and counts failures, 5 failures delay 24 hours, criteria failure stays non-active, Burying versus Abandonment criteria, rename keeps the id
    - _Requirements: 6.3, 6.4, 6.5, 6.6, 6.10, 7.9, 15.2, 15.3_
  - [x] 11.3 Create `worker/jobs/rescan.ts`
    - Oldest `next_scan_at` first, `pushed_at` pre-check, revived on newer human activity, removed on not found, archived, private or 451, rediscovery sets `pending` again, 7-day next scan, one atomic write
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.8, 7.10, 7.11_
  - [x] 11.4 Write tests for the Rescan_Job
    - Revival on human commit, no revival on bot-only pushes (suffix and user type), removal on 404 and on archive, rename keeps the Grave_Id, atomic update, same scan twice gives the same row
    - _Requirements: 7.4, 7.5, 7.6, 7.9, 7.10, 7.11, 24.8_
  - [x] 11.5 Create `worker/jobs/discovery.ts`
    - Initial slices (pushed-date windows, star windows, optional language), search query excluding archived, forks, templates, under 10 stars and recent pushes, result filtering (license, open issues, public), upsert that never touches an `active` row's score, signals, cause or status
    - Slice splitting above 1,000, single-day-single-star cap, page stored after each page, resume, at most 10 searches per run with 2 s spacing, rest 7 days after all slices are done, Discovery_Reserve, secondary rate limit ends the run, language `Unknown`
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 5.11, 5.12, 5.13, 5.14, 5.15, 5.16, 5.17_
  - [x] 11.6 Write tests for the Discovery_Job
    - Slice splitting, resume at the stored page, search cap per run, continuous advance across consecutive runs, 7-day rest, reserve respected, same page processed twice gives the same rows, active rows untouched, revived or removed rows return to `pending`
    - _Requirements: 5.5, 5.7, 5.9, 5.11, 5.12, 5.13, 5.14, 5.17, 7.8, 24.7_
  - [x] 11.7 Create `worker/jobs/scheduled.ts`, export `scheduled` from `worker/index.ts` and add the cron to `wrangler.jsonc`
    - Order: rescan, score pending (stars descending, id ascending), discovery, with the reserve kept for discovery
    - Log the stop reason (`request_limit`, `rate_limited`, `reserve`, `no_work`, `no_credentials`) and request count, with no secret or body; no HTTP route starts a scan
    - `triggers.crons: ["*/10 * * * *"]`
    - _Requirements: 1.8, 6.1, 6.8, 6.9, 6.11, 22.1, 22.6_
  - [x] 11.8 Write tests for the scheduled handler
    - Phase order, reserve held back, no credentials ends the run with no GitHub request, early end on rate limit, cron string present in `wrangler.jsonc`
    - _Requirements: 6.1, 6.9, 6.11, 22.1, 22.6_
  - [x] 11.9 Add the `scan:local` script
    - A script in `scripts/` plus the `package.json` entry that runs one scan batch against the local Database; without credentials it prints the missing key names and exits non-zero
    - _Requirements: 23.1, 23.8_

- [x] 12. Checkpoint - scanner
  - Ensure `pnpm lint`, `npx tsc --noEmit`, `pnpm build` and `pnpm test` pass; ask the user if questions arise.

- [x] 13. API routes
  - [x] 13.1 Create `worker/routes/graves.ts` list route
    - `GET /api/graves` with Zod query validation, `active` only, order score desc, stars desc, id asc, keyset cursor, `limit` plus one, escaped LIKE search over name, owner, description, language and cause, tier and language filters, totals, `Cache-Control: public, max-age=60`, no GitHub call
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 13.10, 13.11, 13.12, 13.13, 21.6_
  - [x] 13.2 Write tests for the list route
    - Filters, literal `%`, `_` and `\`, bad parameters and bad cursor give 400, no internal columns, headers, no GitHub request
    - _Requirements: 13.3, 13.6, 13.7, 13.10, 13.12, 13.13, 21.5, 21.6, 24.10_
  - [x] 13.3 Add the details route to `worker/routes/graves.ts` and a tree builder `worker/jobs/tree.ts`
    - `GET /api/graves/:id` with 400 on a bad id and 404 for non-active, signals summary, components, KV-cached tree (24 hours), two display levels, `.github/workflows/` as one level, directories first then alphabetical, 200-node cap with `treeTruncated`, `needsFix` rules, `treeAvailable: false` on a typed failure, `silentDays` from now
    - _Requirements: 7.7, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 14.9, 14.10, 14.11, 14.12, 14.13, 14.14_
  - [x] 13.4 Write tests for the details route and tree builder
    - 200, 400, 404 for `revived` and `removed`, tree ordering and cap, `needsFix` only on workflows and the manifest, tree failure still 200, cache header
    - _Requirements: 7.7, 14.3, 14.7, 14.8, 14.9, 14.10, 14.11, 14.12, 14.13, 14.14, 24.10_
  - [x] 13.5 Create `worker/routes/bury.ts`
    - `POST /api/graves/bury`: session (401), Origin check (403), Zod body (400), owner check (403 `not_owner`), 10 per 24 hours (429), missing credentials (503), run the shared scoring path with the Burying criteria, 404 `repo_not_found`, 422 `still_breathes` with failed criteria and themed message, 201 new, 200 existing active, re-scan for `revived` or `removed`, 503 on GitHub failure, `Cache-Control: no-store`, no user token used
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.6, 12.7, 12.8, 12.9, 12.10, 12.11, 12.12, 12.13, 12.14, 12.15, 12.16, 12.17_
  - [x] 13.6 Write tests for the Bury_Route
    - 400, 401, 403 (not owner and cross-origin, no GitHub call), 404, 422 with reason, accepts under 10 stars with 7 months of silence, refuses 5 months, 201, 200, 429, 503
    - _Requirements: 12.2, 12.3, 12.4, 12.6, 12.8, 12.9, 12.10, 12.11, 12.13, 12.14, 12.15, 24.9_
  - [x] 13.7 Mount the routes in `worker/index.ts`
    - 405 for other methods on the new routes, same CORS and `errorBody` conventions, unhandled errors give the existing 500 body
    - Test: 405s, CORS headers on the new routes, 500 body without a stack, phase 1 routes still pass
    - _Requirements: 12.5, 21.1, 21.2, 21.3, 21.4, 24.13_

- [x] 14. Checkpoint - API
  - Ensure `pnpm lint`, `npx tsc --noEmit`, `pnpm build` and `pnpm test` pass; ask the user if questions arise.

- [x] 15. Frontend data layer
  - [x] 15.1 Create `src/lib/api/graves.ts`
    - `listGraves`, `getGrave`, `buryGrave` built on `request()` and validated with the shared schemas; no component calls `fetch` directly
    - _Requirements: 16.1, 16.2, 12.18_
  - [x] 15.2 Create `src/lib/graves-store.ts`
    - Module-level shared store: graves, totals, `nextCursor`, status, `byId` lookup kept for the visit, latest request wins by sequence number, errors keep held graves, `search`, `loadMore`, `prefetchFirstPage` sharing one in-flight promise
    - _Requirements: 16.7, 16.8, 16.9, 17.5, 17.6_
  - [x] 15.3 Write tests for the Graves_Store
    - Latest-wins under overlapping requests, append on `loadMore`, error keeps loaded graves, prefetch is reused, lookup survives a new search
    - _Requirements: 16.7, 16.8, 16.9, 17.6, 24.11_
  - [x] 15.4 Update `src/lib/repos.ts`
    - Widen `Language` to `string`, default chip colour fallback in `LANGUAGE_STYLE`, deterministic `stone` from a hash of the Grave_Id, `tierFor` re-exported from `shared/tier.ts`
    - Remove `GRAVES`, `findGrave`, sample trees and sample tree helpers; keep `Grave` fields, `spiritFor`, `silentDays`, `TIERS`, `SPIRIT_STYLE`, `TreeNode`, `Quest`
    - Replace every component import of the removed exports in the later wiring tasks
    - _Requirements: 9.4, 16.3, 16.4, 16.5, 16.6_
  - [x] 15.5 Write tests for `repos.ts`
    - `stone` is stable per id and both styles occur across many ids, chip fallback for an unlisted language, `tierFor` matches the shared function
    - _Requirements: 9.4, 16.3, 16.5, 24.11_
  - [x] 15.6 Create quest derivation helpers in `src/lib/quest-derive.ts`
    - Quest `file` from the real tree (first `needsFix` fit, else manifest, else `README.md`, else root, never a file not in the tree), generic wording when CI is `passing`, stale-issue count from signals or "Triage the stale issues" at 0, test command per language with a generic fallback
    - Keep the four sample quests and progress, XP and perk behaviour unchanged
    - _Requirements: 19.7, 19.8, 19.9, 19.10, 19.11_
  - [x] 15.7 Write tests for quest derivation
    - File fallback chain, no file outside the tree, passing CI wording, zero stale count wording, command per language
    - _Requirements: 19.8, 19.9, 19.10, 19.11, 24.11_

- [x] 16. Scene wiring
  - [x] 16.1 Update `src/components/launch.tsx`
    - On a direct `/graveyard` or `/graveyard?grave=<id>` visit, wait for the first page in addition to assets and fonts; keep the 1,800 ms minimum and 9,000 ms maximum; lift on failure or timeout; do not wait on `/` or `/profile`
    - _Requirements: 17.1, 17.2, 17.3, 17.4_
  - [x] 16.2 Update `src/components/experience.tsx`
    - Start `prefetchFirstPage()` after the loader lifts on `/` without blocking the landing animation; scene switches stay on `go()` and `openGrave()`; ambient effects keep running while requests are pending or failed
    - _Requirements: 17.5, 17.6, 17.7, 17.8, 20.1, 20.2, 20.3, 20.4_
  - [x] 16.3 Update `src/components/graveyard/graveyard.tsx`
    - Store-backed cards with the rise entrance, themed loading placeholders, error with keyboard retry, empty-graveyard message, 300 ms debounced server search, existing no-match message, "Dig deeper" with pending, error and retry states, Status_Line from totals plus in-memory risen, singular "banshee", retype from the differing point
    - All new elements appear without motion under reduced motion; no sign-in prompt blocks browsing
    - _Requirements: 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7, 18.8, 18.9, 18.10, 18.11, 18.12, 18.13, 18.14, 20.5, 20.6_
  - [x] 16.4 Update `src/components/graveyard/grave-card.tsx`
    - Show real language, born year, cause of death, tier and score through the existing layout; deterministic stone
    - _Requirements: 16.5, 18.15_
  - [x] 16.5 Update `src/components/grave-panel/grave-panel.tsx`
    - Request `/api/graves/:id`, keep the breach and cover animation and entrance timing while loading, themed "this grave is empty" or error with a close action, real stats and tree with `needsFix` markers and derived counts, themed note when `treeAvailable` is false with quests still visible, quest derivation, direct visits open through the details response
    - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.5, 19.6, 19.7, 19.8, 19.9, 19.10, 19.11, 20.6_
  - [x] 16.6 Update `src/components/profile/profile.tsx`
    - Build "graves you're tending" from the store lookup filtered by in-memory progress; skip ids not in the lookup without error; no sample import
    - _Requirements: 16.6, 19.12, 19.13_
  - [x] 16.7 Write component tests for the scenes
    - Status_Line text and singular banshee, debounced search, "Dig deeper" append and error with retry, loading, error and empty states, panel loading, 404 and `treeAvailable: false`, profile omits unknown ids, reduced-motion rendering
    - _Requirements: 18.2, 18.3, 18.4, 18.5, 18.7, 18.8, 18.10, 18.11, 18.12, 19.3, 19.6, 19.13, 20.6, 24.11_
  - [x] 16.8 Write tests for the Loader
    - Waits for the first page on a direct graveyard visit only, 1,800 ms minimum and 9,000 ms maximum, lifts on failure
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 24.11_

- [x] 17. Checkpoint - frontend
  - Ensure `pnpm lint`, `npx tsc --noEmit`, `pnpm build` and `pnpm test` pass; ask the user if questions arise.

- [x] 18. Documentation
  - [x] 18.1 Write the Owner setup instructions in `landing_page/README.md` ("Backend setup")
    - Instructions only, nothing is performed by a task: generate and download the App private key, convert PKCS#1 to PKCS#8 with `openssl pkcs8 -topk8 -nocrypt`, add read-only permissions (Metadata, Contents, Issues, Actions) with the reason for each, install the app on the Owner's account and find the installation id, `wrangler secret put` for `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` and `GITHUB_APP_INSTALLATION_ID`, `.dev.vars` keys including optional `GITHUB_TOKEN` (fine-grained, public read only) with no real values
    - State that these are Owner actions
    - _Requirements: 1.11, 23.3, 23.4, 23.5, 23.7_
  - [x] 18.2 Document operations in `landing_page/README.md`
    - Live smoke check the Owner runs (an installation token reading another owner's public repo and calling search) and the documented fallback to `GITHUB_TOKEN` if it fails; migration commands locally and with `wrangler d1 migrations apply --remote`; `scan:local`; `wrangler dev --test-scheduled` with the `curl` to `/__scheduled`
    - The `*/10 * * * *` schedule, Subrequest_Budget 45 on Workers Free and that Paid changes only that constant, and the Rate_Budget table (per run and per hour for GitHub core, search, npm, PyPI, OSV.dev, share of 5,000) matching `weights.ts`
    - _Requirements: 22.1, 22.2, 22.3, 22.4, 22.5, 23.1, 23.2, 23.6, 23.7_
  - [x] 18.3 Update `landing_page/.dev.vars.example`
    - Add the new keys with placeholder values only
    - _Requirements: 1.11, 23.4_
  - [x] 18.4 Update `docs/roadmap.md`
    - Mark phase 2 status; change no other file outside `landing_page/` and this spec
    - _Requirements: 25.3_

- [x] 19. Final verification
  - From `landing_page/`, run `pnpm lint`, `npx tsc --noEmit` (frontend and Worker), `pnpm test` and `pnpm build`; fix failures; report the real result of each command, the files created or changed, and anything unfinished
  - Confirm no git operation was run, no dependency version changed and phase 1 tests still pass
  - _Requirements: 24.13, 25.1, 25.3, 25.4, 25.5_

## Notes

- Every test and property-test task is required; none is optional.
- Each property test cites its design property number and the requirement it validates.
- Checkpoints follow each major group. Task 19 is the final gate.
- Owner-only actions (key generation, app permissions and install, secrets, `.dev.vars`, remote migration, live smoke check) appear only as README instructions in tasks 18.1 and 18.2.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "1.4"] },
    { "id": 2, "tasks": ["1.5", "1.6", "2.1"] },
    { "id": 3, "tasks": ["2.2"] },
    { "id": 4, "tasks": ["2.3"] },
    { "id": 5, "tasks": ["3"] },
    { "id": 6, "tasks": ["4.1"] },
    { "id": 7, "tasks": ["4.2", "6.1", "7.1"] },
    { "id": 8, "tasks": ["4.3", "4.4", "4.5", "4.6", "5.1", "6.2", "6.3", "7.2", "7.3"] },
    { "id": 9, "tasks": ["5.2", "5.3", "5.4", "5.5", "7.4", "7.5"] },
    { "id": 10, "tasks": ["8"] },
    { "id": 11, "tasks": ["9.1"] },
    { "id": 12, "tasks": ["9.2"] },
    { "id": 13, "tasks": ["9.3", "9.4"] },
    { "id": 14, "tasks": ["9.5", "10.1"] },
    { "id": 15, "tasks": ["9.6", "10.2"] },
    { "id": 16, "tasks": ["11.1"] },
    { "id": 17, "tasks": ["11.2", "11.3", "11.5"] },
    { "id": 18, "tasks": ["11.4", "11.6", "11.7"] },
    { "id": 19, "tasks": ["11.8", "11.9"] },
    { "id": 20, "tasks": ["12"] },
    { "id": 21, "tasks": ["13.1", "13.5"] },
    { "id": 22, "tasks": ["13.2", "13.3", "13.6"] },
    { "id": 23, "tasks": ["13.7"] },
    { "id": 24, "tasks": ["13.4"] },
    { "id": 25, "tasks": ["14"] },
    { "id": 26, "tasks": ["15.1", "15.4"] },
    { "id": 27, "tasks": ["15.2", "15.5", "15.6"] },
    { "id": 28, "tasks": ["15.3", "15.7"] },
    { "id": 29, "tasks": ["16.1", "16.2", "16.3"] },
    { "id": 30, "tasks": ["16.4", "16.5", "16.6"] },
    { "id": 31, "tasks": ["16.7", "16.8"] },
    { "id": 32, "tasks": ["17"] },
    { "id": 33, "tasks": ["18.1", "18.3", "18.4"] },
    { "id": 34, "tasks": ["18.2"] },
    { "id": 35, "tasks": ["19"] }
  ]
}
```

## Follow-up tasks (first production runs)

Production evidence (2026-12-04): cron runs at 15:30 and 15:40 UTC searched the slices `1000-* 2008` and `1000-* 2009`
and found nothing — GitHub has no 1000+-star repos whose last push was in 2008/2009 — while `1000-* 2023` and
`1000-* 2024` each return thousands, ~20 of every 30 passing `qualifiesAsCandidate`. Slices are taken oldest-first, so
the first runs search empty decades.

- [x] 20. Newest-first discovery
  - [x] 20.1 Take slices **newest date window first** within each star band (high-star bands first, as now). Change the
    ordering where the next slice is chosen (`nextSlice` / its SQL `ORDER BY`), not the stored ids, so the slices
    already in production keep working without a migration.
  - [x] 20.2 Tests: with slices for several years in one band, the newest `todo` window is chosen first; band order is
    unchanged; a finished slice is never picked again.
  - [x] 20.3 Verification: `pnpm lint`, `npx tsc --noEmit`, `pnpm test`, `pnpm build` from `landing_page/`.
