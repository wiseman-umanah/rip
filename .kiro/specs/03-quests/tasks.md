# Implementation Plan: Real quests (phase 3)

## Overview

TypeScript throughout, matching the existing Worker and Next.js code. All paths are relative to `landing_page/` unless stated. The plan builds from the bottom up: shared schemas, then the D1 schema and migration, then pure functions and the four Verifiers with property tests, then the GitHub and registry client extensions and the Quest_Generator, then the Verification_Run, then the API routes, the webhook and Setup handlers and the Verification_Poll cron, then the frontend data layer and the Panel, then documentation. Every test task is required (none is optional). Property tests use fast-check (already in `package.json`) with at least 100 runs each and a comment tag `Feature: 03-quests, Property N`. Tests live next to the code they test, following the existing layout. All HTTP in tests goes through an injectable `fetch` that fails on an unmocked URL (the existing `createMockFetch` / `fetch-guard.ts` convention). Time and the subrequest budget are injected so tests need no real clock.

House rules apply to every task: no git operations, no dependency version changes (no new dependency unless a task names it; none is named), no AI attribution, no secrets in tracked files, no write request to GitHub, and the cinematic experience (sounds, animations, reduced motion, no full page loads between scenes) stays intact. Owner-only steps (changing the GitHub App permissions, webhook URL, Setup URL and events, `wrangler secret put GITHUB_WEBHOOK_SECRET`, setting `GITHUB_APP_SLUG`, applying the remote migration, the second cron deploy, the end-to-end rehearsal) are written as README instructions only in task 17. Nothing in this plan performs them.

## Tasks

## Review corrections and owner answers (apply while implementing; they override the task text where they differ)

- **R1 — `ci_green` can't be gamed by replacing CI.** When the upstream had failing checks, the quest passes only when
  the check runs/statuses **with the same names** that failed upstream now succeed on the branch head (other checks
  may exist and must not fail). "Any green CI" counts only when the upstream had **no** CI at all. Store the failing
  check names with the quest's parameters at generation time. Add tests for: renamed/removed failing check → not
  verified; same names green → verified; no upstream CI + new passing check → verified.
- **R2 — Answers to the open questions.**
  1. "Ship it" unlocks when every quest the soul has **claimed** on that grave is verified (at least one). Update the
     panel copy ("Finish your quests to unlock push & merge").
  2. XP: 24 per verified quest (already in the quest row), **100** for a merged rising, **50** for a revived-fork rising.
     Keep these in one constants module shared with the frontend; phase 4 builds the ledger on them.
  3. Organisation-owned forks: not in this phase.
  4. Abandoning a claim: **yes** — `DELETE`/"Let it rest" sets the claim to `abandoned` (event log kept, re-claim allowed).
  5. Other souls: show only a count on each quest ("2 other souls are digging here"); no notifications (phase 4).
  6. Grave revived by its maintainer: leaves the public list, but souls with claims can still open it and see a
     themed "This one woke on its own" state; their claims stop.
  7. Process `pull_request` webhooks whenever they arrive (installs on the upstream are rare); otherwise the poll.

- [x] 1. Shared schemas
  - [x] 1.1 Create `shared/quests.ts` and `shared/test-command.ts`, and add `risen` to `shared/grave.ts`
    - `QuestParamsSchema` (discriminated union on `type`), `QuestSchema`, `ClaimSchema`, `ClaimEventSchema` (text max 200), `ShipStateSchema`, `QuestsPublicResponseSchema`, `QuestsSignedInResponseSchema`, `ClaimBodySchema` (optional `fork` as `owner/name`), `ProgressResponseSchema`; schemas name only allowed fields, so no Soul id, installation id, due flag or raw payload can leak
    - Move the Test_Command table out of `src/lib/quest-derive.ts` into `shared/test-command.ts` (`testCommandFor(language)`, generic `make test` fallback) and re-point the existing import in `src/lib/quest-derive.ts` so the build stays green
    - Add `risen: z.boolean()` to `GraveSummarySchema`; keep `tier` and `score` unchanged; update any existing fixture or builder that constructs a summary so type checks pass
    - _Requirements: 4.1, 4.5, 4.6, 21.6, 22.6, 24.8, 26.4, 27.27_
  - [x] 1.2 Write property test for Quest parameter round-trip
    - **Property 9: Quest parameters round-trip through their stored JSON text** with fast-check generators for each `type`
    - **Validates: Requirements 4.7**
  - [x] 1.3 Write property test for the quests response round-trip
    - **Property 14: A response built through the quests Shared_Schemas round-trips through JSON**
    - Unit test that the schema key sets contain no `userId`, `installationId`, `due`, `github_repo_id` or `buried_by_user_id`
    - **Validates: Requirements 22.8, 22.6, 24.8**

- [x] 2. D1 schema and migration
  - [x] 2.1 Extend `worker/db/schema.ts`
    - Add `quests`, `claims`, `claimEvents`, `risings`, `installationLinks` and `webhookDeliveries` as designed, with cascade foreign keys (claims and risings and installation links to `users`, claim events to `claims`, quests and risings to `graves`) and the unique indexes; add the nullable `lastCheckAt` column to `users`
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.9, 13.3_
  - [x] 2.2 Generate `migrations/0002_quests.sql` with drizzle-kit
    - Hand-write the CHECK constraints inline in the `CREATE TABLE` statements (as `0001_graves.sql` did): quest type, claim status, claim event kind, rising kind; update `migrations/meta`; leave `0000` and `0001` unchanged; the `graves.status` CHECK stays as it is
    - Make sure `worker/test/apply-migrations.ts` applies the new file
    - _Requirements: 1.1, 1.8, 1.10, 21.10_
  - [x] 2.3 Write migration tests
    - Apply `0002` on top of `0000` and `0001` with seeded users, sessions and graves and assert they are unchanged
    - Assert CHECK rejection of a bad quest type, claim status, event kind and rising kind; assert uniqueness of (grave, identity), (quest, user), (grave, user), installation id and delivery id
    - Assert deleting a user deletes that user's claims, risings and installation links, and deleting a claim deletes its events
    - _Requirements: 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10_

- [x] 3. Checkpoint - shared code and schema
  - Ensure `pnpm lint`, `npx tsc --noEmit`, `pnpm build` and `pnpm test` pass; ask the user if questions arise.

- [x] 4. Constants, environment and pure functions
  - [x] 4.1 Add phase 3 constants and optional bindings
    - In `worker/jobs/weights.ts` (or a sibling constants module that the README table reads): `questDependencyCap` 15, `throttleWindowSeconds` 30, `pollWindowDays` 60, `groupRevisitHours` 6, `claimLimit` 20, `questXp` 24, `staleIssueDays` 30, `eventTextMax` 200, `eventsPerClaim` 200, `eventsReturned` 100, `webhookMaxBytes` 1048576, `deliveryRetentionDays` 7, `generationFailureCacheSeconds` 60
    - In `worker/env.ts` add `GITHUB_WEBHOOK_SECRET` and `GITHUB_APP_SLUG` as optional `Bindings` entries; phase 1 and 2 routes keep working when they are missing
    - _Requirements: 2.10, 3.2, 3.8, 5.7, 7.3, 7.6, 7.7, 13.2, 14.3, 14.9, 15.5, 24.3, 25.1_
  - [x] 4.2 Create `worker/lib/event-text.ts`
    - `clipEventText(text)` cuts to 200 characters; `ClaimEventKind` type; helper that builds a line from a fixed template plus validated values only
    - _Requirements: 7.1, 7.2, 7.3_
  - [x] 4.3 Write property test for event text truncation
    - **Property 10: The claim-event text truncation never exceeds 200 characters and is the identity function below that length**
    - **Validates: Requirements 7.3**
  - [x] 4.4 Create `worker/jobs/ship-state.ts` and `worker/jobs/rising.ts`
    - Pure `computeShipState` (claims empty or any in progress gives `locked`; all verified and no open or merged pull request gives `ready`; all verified and open pull request gives `waiting`; Rising kind gives `merged` or `fork_risen`; a closed unmerged pull request counts as none) and pure `decideRising` as designed (merged pull request with non-null merge time wins; a `fork` Rising upgrades to `merged`; no duplicate; never downgrades)
    - _Requirements: 18.3, 18.4, 18.5, 18.6, 18.7, 18.10, 19.1, 19.2, 19.3, 19.6, 20.1, 20.3, 20.4, 20.5, 20.6_
  - [x] 4.5 Write property test for the Ship_State function
    - **Property 12: The Ship_State function is total and never regresses out of a risen state**
    - **Validates: Requirements 18.3, 18.4, 18.5, 18.6, 18.10**
  - [x] 4.6 Write property test for the Rising decision
    - **Property 13: The Rising decision matches exactly the merged-PR or revived-fork criteria**
    - Unit tests: a merged pull request with unverified claims records nothing; a pending fork CI records nothing; an existing `merged` Rising is never downgraded
    - **Validates: Requirements 19.1, 19.2, 19.3, 19.6, 20.1, 20.3, 20.4**
  - [x] 4.7 Create `worker/github/webhook-signature.ts`
    - `signBody(body, secret)` returns `sha256=<hex>`; `verifySignature(rawBody, secret, header)` imports an HMAC key and uses `crypto.subtle.verify` (constant time); returns false for a missing, malformed or non-hex header; never throws
    - _Requirements: 15.1, 15.2, 15.3, 15.11_
  - [x] 4.8 Write property test and vector test for webhook signatures
    - **Property 11: A webhook signature verifies only against the exact body and secret that produced it** (round trip true; false after changing one byte of body, signature or secret)
    - Unit test with the GitHub test vector: secret `It's a Secret to Everybody`, payload `Hello, World!`
    - **Validates: Requirements 15.11, 15.2**
  - [x] 4.9 Create `worker/jobs/verifiers/reference-parser.ts`
    - `referencedIssues(text, repoFullName)`: bare `#N`, keyword forms (fix/fixes/fixed, close/closes/closed, resolve/resolves/resolved, case-insensitive), `owner/name#N` only for the Quest's own repository (case-insensitive); ignores other repositories; a longer digit run never matches a shorter number; never throws
    - _Requirements: 12.2, 12.3, 12.6_
  - [x] 4.10 Write property test for the reference parser
    - **Property 8: The issue-reference parser never throws and always finds a direct reference, never a cross-repository one**
    - Unit tests: `#12` inside `#123` is not `12`, `Fixes #7`, `closes #7`, `owner/name#7`, `other/repo#7` ignored
    - **Validates: Requirements 12.2, 12.3, 12.6**
  - [x] 4.11 Extend `worker/jobs/manifest-parser.ts`
    - Export `lowestAdmittedVersion(spec, ecosystem)` (exact, caret, tilde, `>=`, `~=`, `==`; `*`, `latest`, empty and upper-bound-only give null) and `satisfiesAtLeast(lowest, target)` (numeric segment comparison); reuse the existing parsers; the phase 2 callers keep their behaviour
    - _Requirements: 10.1, 10.7, 10.10_
  - [x] 4.12 Write tests for the manifest extension
    - **Property 6: Manifest parsers never throw and only return well-formed dependency entries** over arbitrary strings for all three parsers
    - Unit tests for `lowestAdmittedVersion` on each spec form and the no-lower-bound forms, and for `satisfiesAtLeast` ordering (`1.10.0` above `1.9.0`)
    - **Validates: Requirements 10.7, 10.10**

- [x] 5. Verifiers
  - [x] 5.1 Create `worker/jobs/verifiers/ci-green.ts`
    - `verifyCiGreen` reusing the exported phase 2 CI classification (success, neutral, skipped succeed; failure, timed_out, cancelled, startup_failure, action_required and status failure or error fail; empty fails; queued, in progress or pending without failure is pending); lines use fixed templates (`check runs green on resurrect/<name>`, failing count, no checks ran)
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 7.8_
  - [x] 5.2 Write property test for the ci_green verifier
    - **Property 3: Verifiers are pure, deterministic classifiers over their inputs**
    - **Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.5, 9.6**
  - [x] 5.3 Create `worker/jobs/verifiers/dependency-bump.ts`
    - `verifyDependencyBump` using the manifest parser and `lowestAdmittedVersion`; passes at or above target, or on removal when allowed; fails with the still-declared version, the missing target, or the missing file; no registry request
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8_
  - [x] 5.4 Write property test for the dependency_bump verdict
    - **Property 4: Dependency-bump verdict matches the lowest-admitted-version comparison**
    - **Validates: Requirements 10.2, 10.3, 10.4, 10.5, 10.6, 10.7**
  - [x] 5.5 Write metamorphic property test for dependency_bump
    - **Property 5: Raising a manifest's declared lower bound never turns a passed dependency-bump verdict into failed**
    - **Validates: Requirements 10.9**
  - [x] 5.6 Create `worker/jobs/verifiers/vulnerability-fix.ts`
    - `verifyVulnerabilityFix` over the manifest state and the advisory ids already fetched; not declared passes with no OSV query; no lower bound fails with the pin-a-patched-release line; non-empty advisories fail naming up to 3 ids; an unavailable OSV answer is reported by the caller, never as `failed`
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.7_
  - [x] 5.7 Write property test for the vulnerability_fix verdict
    - **Property 7: Vulnerability-fix verdict matches the OSV advisory presence for the declared version**
    - **Validates: Requirements 11.2, 11.3, 11.4, 11.5**
  - [x] 5.8 Create `worker/jobs/verifiers/issue-triage.ts`
    - `verifyIssueTriage` over the pull request body and commit messages with `referencedIssues`; passes when every Quest issue number is referenced; fails listing the unreferenced numbers
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5_
  - [x] 5.9 Write verifier fixture tests
    - Recorded-style fixtures per Verifier: one passing and one failing case each, the `pending` case for `ci_green`, a deprecated-package removal pass, a missing manifest, an OSV hit with more than 3 ids (only 3 named), and an issue referenced only in the pull request body
    - Assert every produced line is at most 200 characters after clipping and contains no URL body, token or stack text
    - _Requirements: 7.2, 7.8, 9.1, 9.4, 9.5, 10.2, 10.3, 10.6, 11.4, 12.1, 12.4, 35.1_

- [x] 6. Checkpoint - pure logic and verifiers
  - Ensure `pnpm lint`, `npx tsc --noEmit`, `pnpm build` and `pnpm test` pass; ask the user if questions arise.

- [x] 7. GitHub clients and the Quest_Generator
  - [x] 7.1 Extend `worker/github/registry-client.ts`
    - Add `queryOsvBatch` returning advisory ids per query; keep the scanner call site working by mapping to the existing boolean so phase 2 behaviour and tests are unchanged
    - _Requirements: 11.1, 11.6_
  - [x] 7.2 Write tests for the OSV extension
    - Advisory ids returned per query, empty list, malformed body, non-200, 100-query batch limit, and the phase 2 boolean mapping unchanged
    - _Requirements: 11.6, 11.7, 24.7_
  - [x] 7.3 Extend `worker/github/scan-client.ts`
    - `getFileContent` with an optional `branch` (the phase 2 call site passes none); `compareCommits` (`<default>...<forkOwner>:<branch>`, returns status, ahead count, head sha and commit messages); `getPullRequests` (`head`, `state=all`, lean fields: number, url, state, merged_at, created_at, body, head repo full name, base ref); `getReleasesAndTags` and a tag commit-date read; `getRepo` for Fork lookup with `parent.full_name`
    - Zod lean schemas naming only the fields read; every call goes through the budget, ETag cache and rate-limit record; GET only
    - _Requirements: 6.1, 8.3, 8.8, 12.5, 18.1, 20.2, 24.1, 24.7, 25.6, 25.7_
  - [x] 7.4 Write tests for the scan client extensions
    - Branch ref in the contents path, compare range string, 304 reuse for each new call, rate-limit recording, invalid shape, 404 as `not_found`, and that no request uses a method other than GET
    - _Requirements: 8.8, 24.1, 24.7, 25.6_
  - [x] 7.5 Create `worker/jobs/quest-generator.ts` pure selection
    - `selectQuests` (ci_green for `failing` or `none`; one dependency_bump with the largest major gap, ties by name, deprecated gives the removal option; one vulnerability_fix for the lowest-named exact-pinned package and lowest advisory id; one issue_triage of up to 3 oldest stale issues; at most 4 quests; XP 24) and `mergeQuests` (keep claimed, keep re-produced unclaimed, drop others, add in the order ci_green, vulnerability_fix, dependency_bump, issue_triage up to 4)
    - Quest identity, title, summary and file path built from one text table
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 3.4, 3.5, 3.6, 4.2, 4.3, 4.4_
  - [x] 7.6 Write property test for quest selection
    - **Property 1: Quest selection never exceeds the cap or an unlisted type**
    - **Validates: Requirements 2.2, 2.4, 2.5, 2.6, 2.7, 2.9, 2.10**
  - [x] 7.7 Write property test for regeneration merging
    - **Property 2: Regeneration keeps every claimed quest and fills by priority order**
    - **Validates: Requirements 3.4, 3.5, 3.6**
  - [x] 7.8 Add `generateQuests` orchestration to `worker/jobs/quest-generator.ts`
    - Read the manifest once, inspect at most 15 dependencies, one OSV batch, oldest open issues once, within the Subrequest_Budget (counting token, KV and D1); store quests and the generation time; regenerate when `scanned_at` is later than the generation time; a per-grave in-flight guard answers concurrent requests from stored state; on any failure store nothing and remember the failure in KV for 60 seconds; public data only, via the installation token or `GITHUB_TOKEN`
    - _Requirements: 3.1, 3.2, 3.3, 3.7, 3.8, 3.9, 3.10, 25.2_
  - [x] 7.9 Write tests for the Quest_Generator
    - Each eligibility rule as a concrete example, the 4-quest cap, regeneration that keeps a claimed quest unchanged, no GitHub request on a later read, one generation at a time per grave, subrequests within 45 with a counting budget, and the 503 path leaving no partial quests or generation record and caching the failure for 60 seconds
    - _Requirements: 2.1, 2.2, 2.5, 2.6, 2.7, 2.8, 3.1, 3.2, 3.3, 3.4, 3.7, 3.8, 3.9, 35.2_

- [x] 8. Verification_Run and risen graves
  - [x] 8.1 Create `worker/jobs/verify.ts` core
    - `runVerification(deps, target, { force })`: load the Soul's claims and quests; resolve the Fork (stored, or lookup `GET /repos/{login}/{name}` accepted only when `fork: true` and `parent.full_name` equals the Upstream, case-insensitive; explicit value only for non-matching names; a 404 clears the Fork on the Soul's claims of that grave and appends one `fail` event); one compare read gives the Branch_Head, Ahead_Of_Upstream and commit messages; read the manifest once on the branch; run the Verifiers; one OSV batch only when needed
    - Missing branch or not ahead gives `fail` events and `failed` verdicts; `verified` claims are never changed; writes events (clipped, de-duplicated against the previous run unless `force`, trimmed to 200 per claim), status, verified time and sha, last check time and cleared due flag in one `db.batch()` per Soul and grave; typed outcomes `ok`, `incomplete`, `unavailable`, `rate_limited` with no Claim change on the last two; public data only, no write request
    - _Requirements: 6.1, 6.5, 6.6, 6.7, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.9, 8.10, 8.11, 8.12, 8.13, 11.1, 11.7, 25.2, 25.6_
  - [x] 8.2 Add Pull_Request detection, Ship_State and Rising to `worker/jobs/verify.ts`
    - Read pull requests once with `head=<fork owner>:<branch>` and `state=all`; select the newest whose base is the stored default branch, head repo is the Fork and creation is after the first claim; record `merged` Rising only when every claim is verified and merge time is non-null; add a `closed` info event once; add the unverified-quests info event when merged but not all verified; read releases, tags, fork CI and containment only when every claim is verified and no Rising exists; record a `fork` Rising only under the Requirement 20 conditions; upgrade `fork` to `merged` keeping the time; on a Rising append `pass` events, set the grave `next_scan_at` to null and keep a `revived` grave Listed without touching `signals` or `score`; other Souls are untouched
    - Return the Ship_State with the outcome
    - _Requirements: 18.1, 18.2, 18.7, 18.8, 18.9, 19.1, 19.2, 19.3, 19.4, 19.5, 19.6, 19.7, 20.1, 20.2, 20.3, 20.4, 20.5, 20.6, 21.4, 21.9_
  - [x] 8.3 Write tests for the Verification_Run behaviour
    - Fork resolution: found by lookup, wrong parent rejected, explicit fork accepted for the Soul's own login, a stale fork cleared on 404, claim without a fork logs `fail` and stays in progress
    - Branch missing, branch not ahead, `verified` claims untouched in later runs, no event appended when the verdict and lines repeat (but appended with `force`), event cap of 200, budget exhausted gives `incomplete` with unverified claims unchanged, rate limit and network or shape failure give no change, one `db.batch()` per group, only GET requests, and a subrequest count within 45 for four claims
    - _Requirements: 6.1, 6.5, 6.6, 6.7, 7.4, 7.5, 7.6, 8.4, 8.5, 8.7, 8.8, 8.9, 8.10, 8.11, 8.12, 25.3, 35.3_
  - [x] 8.4 Write flow tests with a mocked GitHub
    - Claim, verify, open pull request (`waiting`), merge, Rising `merged`, grave stays Listed and `risen`; a merged pull request with an unverified claim records no Rising; a pull request that predates the claim is ignored; a closed pull request gives `ready` again; two Souls on one quest verify independently and one Rising leaves the other's state unchanged
    - Revived fork: all verified, fork default branch CI green, a release after the first claim gives a `fork` Rising; tag fallback; pending fork CI records nothing; a later merged pull request upgrades the Rising
    - _Requirements: 18.2, 18.7, 19.1, 19.3, 19.4, 19.7, 20.1, 20.2, 20.5, 5.3, 35.6_
  - [x] 8.5 Keep risen graves listed and untouched (phase 2 interaction)
    - In `worker/routes/graves.ts` and `worker/lib/grave-view.ts`: list and show graves that are `active`, or `revived` with at least one Rising; never list `removed`; add `risen` to each summary; compute `totals.risen` as the distinct Listed risen graves independent of search and filters; filters and search still decide `matching` and `banshees`
    - In `worker/jobs/rescan.ts`, `worker/jobs/score-candidate.ts` and `worker/jobs/discovery.ts`: leave a grave that has a Rising unchanged (status, signals, score, cause)
    - _Requirements: 21.1, 21.2, 21.3, 21.5, 21.6, 21.7, 21.8, 21.9_
  - [x] 8.6 Write tests for the phase 2 interaction
    - A merged pull request leaves the grave Listed with `risen: true`; Rescan_Job and Discovery_Job leave a risen row unchanged; `totals.risen` counts distinct Listed risen graves regardless of filters; a `removed` risen grave is not Listed; a `revived` risen grave is Listed; updated phase 2 route and fixture tests pass with the new `risen` field and totals
    - _Requirements: 21.1, 21.2, 21.3, 21.5, 21.6, 21.7, 21.8, 35.8, 35.12_

- [x] 9. Checkpoint - generator and verification
  - Ensure `pnpm lint`, `npx tsc --noEmit`, `pnpm build` and `pnpm test` pass; ask the user if questions arise.

- [x] 10. Quest, claim, check and progress routes
  - [x] 10.1 Create `worker/routes/quests.ts` read route
    - `GET /api/graves/:id/quests`: Zod-validated id (400), Listed grave only (404), generate on first request, public body for signed-out visitors, signed-in extension (claims, fork, pull request, ship state, compare address when `ready`, Rising, install address from `GITHUB_APP_SLUG` or null, claim events oldest first up to the latest 100); omit a quest whose stored parameters fail the schema and log only its id; 503 on first-generation failure; body built field by field and parsed through the Shared_Schemas; `Cache-Control: no-store`
    - _Requirements: 3.1, 3.8, 3.9, 4.1, 4.8, 7.7, 17.10, 18.8, 18.9, 22.1, 22.2, 22.3, 22.4, 22.6, 22.7, 24.2_
  - [x] 10.2 Add the claim route to `worker/routes/quests.ts`
    - `POST /api/graves/:id/quests/:questId/claim`: `requireSoul` (401), `originAllowed` (403), positive-integer `questId` (400), invalid JSON or schema (400), Listed grave and matching quest (404), 429 `rate_limited` at 20 in-progress claims, 201 new or 200 existing claim, first `info` event naming the title and `resurrect/<name>`; optional explicit `fork` validated and checked against GitHub (422 `fork_not_yours` for another owner, 422 `fork_not_found` when missing or not a fork of the Upstream) and stored on all the Soul's claims on that grave; Soul id only from the session
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 6.2, 6.3, 6.4, 6.5, 24.5, 24.9, 24.10_
  - [x] 10.3 Add the check route to `worker/routes/quests.ts`
    - `POST /api/graves/:id/quests/check`: 401, 403 on a refused origin, 409 `no_claims`, 429 with `Retry-After` inside the 30-second window stored in `users.last_check_at` (injected clock), run `runVerification` with `force`, 200 with the quests body plus `complete`, `complete: false` when incomplete, 503 `service_unavailable` when credentials are missing or the run is unavailable (and the window is not started), `Cache-Control: no-store`
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9_
  - [x] 10.4 Create `worker/routes/progress.ts`
    - `GET /api/me/progress`: `requireSoul`, verified claims (grave id, quest id, XP, verification time), risings (grave id, kind, tier, time), `midnight` from the Soul's stored timezone (00:00 up to but not including 05:00), no XP total, level, perk or notification, `Cache-Control: no-store`, only the Soul's own data
    - _Requirements: 23.1, 23.2, 23.3, 23.4, 23.5, 23.6_
  - [x] 10.5 Mount the quest and progress routes in `worker/index.ts` and test the read route
    - Register before any route that could shadow them; 405 with `Allow` for other methods on the read path; same CORS and `errorBody` conventions; unhandled errors keep the existing 500 body
    - Tests: 200 public and signed-in shapes, 400 bad id, 404 not Listed, 503 failure, no internal columns, `Cache-Control: no-store`, a bad stored parameter omitted, a repeat read makes no GitHub request
    - _Requirements: 22.1, 22.2, 22.3, 22.4, 22.5, 22.6, 22.7, 24.2, 24.6_
  - [x] 10.6 Write tests for the claim route
    - 201, 200 repeat, 400 (bad questId, bad JSON, bad fork string), 401, 403 (cross-origin, no claim created), 404 (unlisted grave, foreign quest), 429 at 20, `fork_not_yours`, `fork_not_found`, fork found and shared across claims, two Souls' claims kept separate, first event text
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 6.2, 6.3, 6.4, 6.5, 24.9, 35.3_
  - [x] 10.7 Write tests for the check route
    - 200 with `complete`, 429 with `Retry-After` then success after the window with an injected clock, 409 `no_claims`, 403, 401, 503 not starting the window, incomplete run gives `complete: false`, `no-store` header
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 35.7_
  - [x] 10.8 Write tests for the progress route
    - 401 signed out, own data only, midnight true at 04:59 and false at 05:00 and at 23:59 in a non-UTC timezone, no XP total, level or perk field, `no-store` header
    - _Requirements: 23.1, 23.2, 23.3, 23.4, 23.5, 23.6_

- [x] 11. Webhook and Setup URL
  - [x] 11.1 Create `worker/lib/webhook-events.ts` and `worker/routes/webhook.ts`
    - Lean Zod payload schemas per handled event (`push`, `check_suite`, `check_run`, `workflow_run`, `pull_request`, `installation`, `installation_repositories`); `POST /api/github/webhook`: 413 on an oversize `Content-Length` before reading, 503 when the secret is missing, raw body read and HMAC verified before any JSON parse (401 on a missing, malformed or wrong signature, with no database write and no GitHub request), the Delivery_Id inserted before acting (repeat gives 200 and no work), 2xx for unhandled events, 400 on a handled event failing its schema
    - Mark due the `in_progress` claims whose Fork equals the repository and whose Soul has an Installation_Link with that installation id; mark claims on the Upstream for `pull_request`; delete the link on `installation` `deleted`; mark the linked Soul's claims on `suspend`, `unsuspend`, `deleted` and `installation_repositories`; create no link; respond before running one Verification_Run for one group through `ctx.waitUntil` when the budget allows; log the event type and delivery id only; no origin check
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 15.9, 15.10, 15.12, 16.1, 16.2, 16.3, 16.4, 16.5, 16.6, 16.7, 16.8, 16.9, 24.5, 25.2_
  - [x] 11.2 Write tests for the Webhook_Handler
    - Valid signature, missing, malformed and wrong header, a signature over a body then modified, a missing secret (503), oversize body (413), repeated delivery id, unhandled event type (2xx), 400 on a bad handled payload, each handled event type marking exactly the right claims, `installation` deleted removing the link, no link created from a webhook, response sent before verification finishes, nothing logged beyond event type and delivery id, 405 for non-POST
    - _Requirements: 15.1, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 15.9, 15.10, 15.12, 16.1, 16.2, 16.3, 16.4, 16.5, 16.6, 16.7, 16.8, 16.9, 35.4_
  - [x] 11.3 Create `worker/routes/github-setup.ts` and allow the setup return path
    - `GET /api/github/setup`: 400 on a missing or non-positive `installation_id`; no session redirects to sign-in with the full setup address as the validated return path (extend `return-path.ts` server-side only); confirm the installation with the App_JWT (`GET /app/installations/{id}`) before trusting it; link only when the account id equals the Soul's `github_id` and the type is `User`; 302 to `/graveyard` (with `?grave=<id>` only when `state` matches the grave id pattern) plus `install=linked`, `install=denied` (mismatch, organisation, or linked to another Soul) or `install=unavailable` (only `GITHUB_TOKEN`, or GitHub fails); no key, JWT or token logged
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7, 17.8, 17.9, 24.2_
  - [x] 11.4 Write tests for the Setup_Handler
    - Matching account, mismatching account, organisation account, installation linked to another Soul (link unchanged), missing session with the return path, missing and invalid `installation_id`, GitHub failure, only `GITHUB_TOKEN` configured, `state` accepted only with a valid grave id, installation id never stored before confirmation
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7, 17.8, 17.9, 35.5_
  - [x] 11.5 Mount the webhook and setup routes in `worker/index.ts`
    - Webhook registered outside `requireSoul` and the origin check; 405 for other methods; same dev-only CORS headers as phase 1 routes; unhandled errors keep the 500 body
    - Tests: 405s, CORS headers on the new routes, 500 body without a stack, phase 1 and phase 2 routes still pass with the secret and slug unset
    - _Requirements: 15.12, 24.2, 24.3, 24.5, 24.6_

- [x] 12. Verification_Poll cron
  - [x] 12.1 Create `worker/jobs/verify-poll.ts`
    - `runVerificationPoll(env, options)`: select Soul and grave groups with an in-progress claim inside the 60-day window or a due claim, due first then oldest last check (never-checked first); visit all-verified groups without a Rising at most every 6 hours inside the window of the latest claim; stop starting groups when the remaining budget is below the previous group's cost plus one D1 batch reserve; isolate each group; end with no GitHub request when rate limited; delete `webhook_deliveries` older than 7 days with one statement; log stop reason (`budget`, `rate_limited`, `no_work`, `no_credentials`), groups visited and requests used, with no secret, token, body or login
    - _Requirements: 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 14.9, 25.2_
  - [x] 12.2 Dispatch the poll from `worker/jobs/scheduled.ts` and add the second cron
    - Branch on `controller.cron`: `*/10 * * * *` runs the existing scan batch, `5-55/10 * * * *` runs the Verification_Poll; add the second entry to `triggers.crons` in `wrangler.jsonc`; an unknown cron string logs and does nothing
    - _Requirements: 14.1, 25.4_
  - [x] 12.3 Write tests for the Verification_Poll and the dispatch
    - Group ordering (due first, then oldest check, never-checked first), the 6-hour revisit rule, claims past 60 days skipped (and still verifiable by a check), budget stop leaving later groups for the next run, one group failing leaves another untouched, rate-limited start makes no request, delivery cleanup deletes only rows older than 7 days, no-credentials stop, both cron strings present in `wrangler.jsonc`, dispatch by `controller.cron`
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 14.9, 35.7_

- [x] 13. Checkpoint - backend
  - Ensure `pnpm lint`, `npx tsc --noEmit`, `pnpm build` and `pnpm test` pass; ask the user if questions arise.

- [x] 14. Frontend data layer
  - [x] 14.1 Create `src/lib/api/quests.ts`
    - `getQuests`, `claimQuest(graveId, questId, fork?)`, `checkMyWork` and `getProgress` on `request()` with the Shared_Schemas; `ApiError` for non-2xx, network failure or bad shape; surface `Retry-After` of a 429 as whole seconds; no component calls `fetch` directly
    - _Requirements: 26.1, 26.2, 26.3, 26.4_
  - [x] 14.2 Write tests for the Quests_Client
    - Each function's path, method, body and credentials; schema validation failure raises `ApiError`; 429 exposes whole seconds; 503 and network failure raise `ApiError`
    - _Requirements: 26.1, 26.2, 26.3, 35.10_
  - [x] 14.3 Rewrite `src/lib/progress.ts` to use server data
    - Load `getProgress()` for a signed-in Soul; derive quests fixed, graves risen, risen banshees and Midnight Shift; the six perk rules from `product.md` counting a `fork` Rising as a rising; no `USER.pastQuests` baseline in derived numbers; remove `toggleQuest` and the browser-side `resurrect`; keep `earnedPerks`, `questsFixed`, `useProgress` and the risen list exports; refresh after a newly verified claim or new Rising; hold nothing while signed out; keep the last data when `getProgress()` fails
    - _Requirements: 32.1, 32.2, 32.3, 32.4, 32.5, 32.9, 32.10_
  - [x] 14.4 Write tests for the Progress_Store
    - Perk derivation for each of the six rules with a mocked `getProgress()`, `fork` counted as rising, no baseline, signed-out empty state, refresh on a new verified claim, failure keeps the last data, removed exports absent
    - _Requirements: 32.1, 32.2, 32.3, 32.4, 32.5, 32.9, 32.10, 35.10_
  - [x] 14.5 Trim `src/lib/quest-derive.ts` and add `risen` to the frontend grave type
    - Keep only what the file tree and haunt panel still use; remove quest title, file, command and XP derivation; add `risen` to the `Grave` type in `src/lib/repos.ts` and make the RISEN spirit follow it
    - _Requirements: 27.1, 27.27, 32.8_

- [x] 15. Panel, graveyard and profile
  - [x] 15.1 Create `src/lib/use-quests.ts`
    - Hook returning `loading | loaded | failed` plus the response; refresh every 60 seconds and on focus only while a claim is `in_progress` and the tab is visible; detect live `in_progress` to `verified` transitions and a new Rising, not on first load; expose `claim`, `check` (busy flag, 429 seconds, 503 and `complete: false` states) and `retry`
    - _Requirements: 26.5, 27.7, 27.8, 27.9, 28.5, 28.6, 28.7, 28.8, 28.9, 30.5, 30.6, 32.5, 33.3_
  - [x] 15.2 Create `src/components/grave-panel/quest-row.tsx`
    - Row states unclaimed, claiming (busy), in progress and verified; "Start quest" or "Sign in to start" for signed-out; no checkbox and no `role="checkbox"`; verified styling with strike-through, chime, flare, "+xp" pop and check-mark animation only on a live transition; inline themed error that keeps the previous state; file and Test_Command shown in the existing style; under reduced motion the new states appear without motion animation
    - _Requirements: 27.1, 27.2, 27.3, 27.4, 27.5, 27.6, 27.7, 27.8, 27.10, 27.12, 31.1, 33.5_
  - [x] 15.3 Create `src/components/grave-panel/claim-instructions.tsx`
    - Instruction block: "Fork on GitHub" link (hidden once a Fork is known), the clone and `resurrect/<name>` branch commands, one line per claimed quest, optional install link opening in a new tab with `rel="noopener noreferrer"`, "Check my work" button (shown while a claim is in progress, disabled while pending), themed busy, 429 countdown, 503 and incomplete messages; all addresses and commands built from validated response fields and rendered as text or `href`, never as HTML
    - _Requirements: 28.1, 28.2, 28.3, 28.4, 28.5, 28.6, 28.7, 28.8, 28.9, 31.3, 33.5_
  - [x] 15.4 Create `src/components/grave-panel/ghost-terminal.tsx`
    - First line `$ ghost --listen <name>`, then the Soul's claim events by time with prefixes (`$ `, `✓ `, `✗ `, none), the flicker line and a first-step hint when there is no claim, the sign-in hint when signed out, new events appended without re-rendering earlier lines, scroll to the newest line, text rendered as plain text, no scripted verification line
    - _Requirements: 29.1, 29.2, 29.3, 29.4, 29.5, 29.6_
  - [x] 15.5 Create `src/components/grave-panel/ship-card.tsx`
    - States from the API Ship_State: `locked` (verified over claimed count, or the sign-in message), `ready` (open-a-pull-request link to the compare address in a new tab with `rel="noopener noreferrer"`), `waiting` (link to the pull request), `merged` and `fork_risen` (risen card, fork note); no "Push & merge" button
    - _Requirements: 30.1, 30.2, 30.3, 30.4, 30.7, 31.3_
  - [x] 15.6 Wire the Panel in `src/components/grave-panel/grave-panel.tsx`
    - Use the hook and the new components; remove `toggleQuest`, `resurrect`, `deriveGrave` quest use and the "Push & merge" action; themed loading state and an error state with retry for the quest area while story, haunt meter and tree still show; empty-quest message; signed-out prompt calling `startSignIn("/graveyard?grave=<id>")` without blocking the view; `loading` Soul state shows no prompt; chime, flare, pop on a live verification; rising sequence (`requestStrike(1)`, `playResurrection()`, risen terminal lines, RISEN badge) once on a live change and not on first load; perk toast once when a verification earns a perk; RISEN badge for a grave risen by another Soul with the visitor's own ship card; read `install=` from the address, show one themed message and remove it with `history.replaceState`; the breach, laugh and all ambient effects unchanged
    - _Requirements: 27.1, 27.2, 27.4, 27.9, 27.11, 28.10, 30.5, 30.6, 30.7, 30.8, 31.1, 31.2, 31.3, 31.4, 31.5, 32.6, 33.1, 33.2, 33.3, 33.4, 33.7_
  - [x] 15.7 Update the Graveyard and Profile for `risen`
    - Status line takes its risen count from `totals.risen` and adds no browser-side count; grave cards and the profile's tending list show the RISEN spirit for `risen: true`; remove any use of the removed progress exports
    - _Requirements: 32.7, 32.8, 33.1_
  - [x] 15.8 Write tests for the quest hook, rows and instructions
    - Row states and the absence of any tick control or `role="checkbox"`, chime and pop on a live transition and none on first load, claim busy and failure keeping the row interactive, Start quest versus Sign in to start, polling only while in progress and visible, instruction block links and commands (no HTML injection from hostile names), install link attributes, Check my work busy, 429 seconds, 503 message with the terminal line, `complete: false` message
    - _Requirements: 27.2, 27.3, 27.4, 27.5, 27.6, 27.7, 27.8, 27.9, 27.10, 28.1, 28.2, 28.3, 28.5, 28.6, 28.7, 28.8, 28.9, 35.10_
  - [x] 15.9 Write tests for the terminal, ship card and Panel
    - Terminal lines and prefixes, empty and signed-out lines, plain-text rendering of an HTML-looking event, each Ship_State card, the rising sequence exactly once on a live change and never on first load, signed-out prompt calling `startSignIn("/graveyard?grave=<id>")`, no flash of the prompt while the Soul state loads, themed loading and error with retry while the rest of the panel shows, `install=` messages and `history.replaceState`, reduced-motion rendering of the new elements
    - _Requirements: 28.10, 29.1, 29.2, 29.3, 29.5, 29.6, 30.1, 30.2, 30.3, 30.4, 30.5, 30.6, 30.7, 31.2, 31.4, 33.3, 33.4, 33.5, 35.10_
  - [x] 15.10 Write tests for the Graveyard and Profile
    - Status line risen count from `totals.risen`, RISEN spirit on cards and in the tending list for `risen: true`, no sample baseline in the profile numbers, existing graveyard and profile tests updated and passing
    - _Requirements: 32.3, 32.7, 32.8, 35.10, 35.12_

- [x] 16. Checkpoint - frontend
  - Ensure `pnpm lint`, `npx tsc --noEmit`, `pnpm build` and `pnpm test` pass; ask the user if questions arise.

- [x] 17. Documentation
  - [x] 17.1 Write the Owner instructions in `landing_page/README.md` ("Backend setup")
    - Instructions only, nothing is performed by a task: the GitHub App changes with the reason for each (new read-only permissions Pull requests, Checks and Commit statuses in addition to Metadata, Contents, Issues and Actions; webhook URL `https://<host>/api/github/webhook`; the Webhook secret; Setup URL `https://<host>/api/github/setup`; events `push`, `pull_request`, `check_suite`, `check_run`, `workflow_run`; "Request user authorization (OAuth) during installation" stays off); `wrangler secret put GITHUB_WEBHOOK_SECRET`; setting the `GITHUB_APP_SLUG` variable; the note that changing the App, setting the secret, applying the remote migration, deploying the second cron and the end-to-end test are Owner actions no task performs
    - How to test the webhook locally, stating a tunnel is the Owner's choice, and that the install link only speeds up verification because the Verification_Poll finds work without it
    - The end-to-end rehearsal on a real test repository: claim a quest, push a fix to `resurrect/<name>`, Check my work, open the pull request, merge it, see the grave stay Listed as RISEN
    - _Requirements: 34.1, 34.4, 34.5, 34.6, 34.7, 17.11, 24.1_
  - [x] 17.2 Document operations and budgets in `landing_page/README.md`
    - Commands to apply the new migration locally and with `wrangler d1 migrations apply --remote`; the second cron schedule `5-55/10 * * * *` and that the Free plan allows 5 cron triggers of which phase 3 uses 2; a table of worst-case subrequests (one generation, one Check my work with four claims, one Verification_Poll run, one webhook delivery), each at most 45, matching the constants; that the Paid plan changes only the Subrequest_Budget constant and removes the CPU constraint; the GitHub core request estimate per hour for both schedules, at or below 80 percent of 5,000 counting only non-304 requests
    - _Requirements: 25.3, 25.4, 25.5, 25.7, 34.3_
  - [x] 17.3 Update `landing_page/.dev.vars.example`
    - Add `GITHUB_WEBHOOK_SECRET` and `GITHUB_APP_SLUG` with placeholder values only, each with a one-line description
    - _Requirements: 34.2, 24.4_
  - [x] 17.4 Update `docs/roadmap.md`
    - Mark phase 3 status; change no other file outside `landing_page/` and this spec
    - _Requirements: 36.2_

- [x] 18. Final verification
  - From `landing_page/`, run `pnpm lint`, `npx tsc --noEmit`, `pnpm test` and `pnpm build`; fix failures; report the real result of each command, the files created or changed, and anything unfinished (including every Owner-only step still to do)
  - Confirm no git operation was run, no dependency version changed, no file outside `landing_page/`, `docs/roadmap.md` and `.kiro/specs/03-quests/` changed, no secret appears in a tracked file, and phase 1 and phase 2 tests still pass
  - _Requirements: 36.1, 36.2, 36.3, 36.4, 36.5, 35.12_

## Notes

- Every test and property-test task is required; none is optional.
- Each property test cites its design property number and the requirement clauses it validates; all 14 design properties are covered (1 in 7.6, 2 in 7.7, 3 in 5.2, 4 in 5.4, 5 in 5.5, 6 in 4.12, 7 in 5.7, 8 in 4.10, 9 in 1.2, 10 in 4.3, 11 in 4.8, 12 in 4.5, 13 in 4.6, 14 in 1.3).
- Checkpoints follow each major group. Task 18 is the final gate.
- Owner-only actions (GitHub App permissions, webhook and Setup URL, `GITHUB_WEBHOOK_SECRET`, `GITHUB_APP_SLUG`, remote migration, second cron deploy, end-to-end rehearsal, Requirement 36.6) appear only as README instructions in tasks 17.1 and 17.2.
- Open questions in `requirements.md` (ship gate, reward sizes, organisation forks, releasing a claim) keep the stated defaults; this plan does not change them.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "2.1"] },
    { "id": 2, "tasks": ["2.2"] },
    { "id": 3, "tasks": ["2.3"] },
    { "id": 4, "tasks": ["3"] },
    { "id": 5, "tasks": ["4.1", "4.2", "4.4", "4.7", "4.9", "4.11"] },
    { "id": 6, "tasks": ["4.3", "4.5", "4.6", "4.8", "4.10", "4.12", "5.1", "5.3", "5.6", "5.8"] },
    { "id": 7, "tasks": ["5.2", "5.4", "5.5", "5.7", "5.9"] },
    { "id": 8, "tasks": ["6"] },
    { "id": 9, "tasks": ["7.1", "7.3", "7.5"] },
    { "id": 10, "tasks": ["7.2", "7.4", "7.6", "7.7", "7.8", "8.1", "8.5"] },
    { "id": 11, "tasks": ["7.9", "8.2", "8.6"] },
    { "id": 12, "tasks": ["8.3", "8.4"] },
    { "id": 13, "tasks": ["9"] },
    { "id": 14, "tasks": ["10.1", "10.4", "11.1", "11.3", "12.1"] },
    { "id": 15, "tasks": ["10.2", "11.2", "11.4", "12.2"] },
    { "id": 16, "tasks": ["10.3", "12.3"] },
    { "id": 17, "tasks": ["10.5"] },
    { "id": 18, "tasks": ["10.6", "10.7", "10.8", "11.5"] },
    { "id": 19, "tasks": ["13"] },
    { "id": 20, "tasks": ["14.1", "14.5"] },
    { "id": 21, "tasks": ["14.2", "14.3", "15.1", "15.2", "15.3", "15.4", "15.5"] },
    { "id": 22, "tasks": ["14.4", "15.6", "15.7"] },
    { "id": 23, "tasks": ["15.8", "15.9", "15.10"] },
    { "id": 24, "tasks": ["16"] },
    { "id": 25, "tasks": ["17.1", "17.3", "17.4"] },
    { "id": 26, "tasks": ["17.2"] },
    { "id": 27, "tasks": ["18"] }
  ]
}
```
