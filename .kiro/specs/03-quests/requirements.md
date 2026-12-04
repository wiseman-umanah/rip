# Requirements Document

## Introduction

Phase 3 ("Real quests") turns the simulated quests of the grave panel into real, verifiable fixes. A Soul claims a Quest on a real Grave, forks the repository on GitHub, pushes a fix to a `resurrect/<name>` branch, and Revenant verifies that fix by reading GitHub, the package registries and OSV.dev from the Worker. When the Soul's pull request is merged upstream, or the Soul's fork is revived, the Grave rises. Phase 1 (sign-in) and phase 2 (real graves, `/api/graves`) are live at `https://rip.wisemanumanah.workers.dev`, and this phase builds on them. The product decisions in `.kiro/steering/product.md` hold: the GitHub App is read-only, Revenant never writes to GitHub, and users fork and push themselves.

What exists today, from the code:

- `worker/index.ts` builds a Hono app (`health`, `me`, `auth`, `bury`, `graves`, `admin`) with `errorBody(code, message)` errors, a JSON 404 and a JSON 500 without stack. `worker/middleware/require-soul.ts` provides `requireSoul` and `jsonError`. `worker/lib/origin.ts` provides `originAllowed`, used by the bury route for POST requests.
- `worker/env.ts` holds `Bindings` and `resolveCredentials()`: the GitHub App set (`GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_INSTALLATION_ID`) wins over the optional `GITHUB_TOKEN` in every environment. `worker/github/app-client.ts` signs the App_JWT and caches the Installation_Token in the Cache. `worker/lib/github-access.ts` (`openGithub`) gives one HTTP request its own scan client and budget.
- `worker/github/scan-client.ts` reads repositories, commits, check runs, commit status, the 100 oldest open items (creation date and comment count only), file contents and trees, with ETag caching and a rate-limit record. `worker/github/registry-client.ts` reads npm, PyPI and OSV.dev. `worker/jobs/manifest-parser.ts` and `worker/jobs/dependencies.ts` parse `package.json`, `requirements.txt` and `pyproject.toml` and count outdated, deprecated and vulnerable dependencies (cap 25).
- `worker/jobs/budget.ts` and `WEIGHTS.subrequestBudget` (45, below the Workers Free limit of 50) count every fetch, KV and D1 operation. `worker/jobs/scheduled.ts` runs one scan batch per cron (`*/10 * * * *`, the only entry in `wrangler.jsonc` `triggers.crons`). The Free plan gives a cron run 10 ms of CPU.
- `worker/db/schema.ts` defines `users`, `sessions`, `graves` (status `pending | active | revived | removed`, stored `signals` JSON with `ciState`, `ecosystem`, `manifestPath`, `headSha` and dependency counts), `scan_slices` and `discovery_cycle`. Migrations are `0000_init.sql` and `0001_graves.sql`.
- `worker/routes/graves.ts` lists and shows only graves with status `active`, and returns `totals.risen: 0` with the comment "Risen is set in phase 3". `worker/jobs/rescan.ts` and `score-candidate.ts` set a grave to `revived` when a newer human commit appears on its default branch.
- `src/components/grave-panel/grave-panel.tsx` derives four sample quests from the tree with `src/lib/quest-derive.ts`, lets the visitor tick them with `toggleQuest`, simulates "Push & merge" with `resurrect()` from `src/lib/progress.ts`, and prints a scripted terminal. `progress.ts` keeps quests, risen graves and perks in memory and adds the invented `USER.pastQuests` baseline.
- `src/lib/api/client.ts` has `request(path, schema, init)` with `credentials: "include"` and Zod validation. `src/lib/start-sign-in.ts` exports `startSignIn(returnPath)` and `useStartSignIn()`. Shared Zod schemas live in `shared/` (`grave.ts`, `me.ts`, `tier.ts`, `grave-id.ts`).

Out of scope for this phase: the XP ledger, levels, perks, streaks and notifications as server features (phase 4), any write to GitHub, installations on organisation accounts, a command-line client, and a "resolve a TODO" quest (finding TODOs needs code search, which is rate-limited and may be unavailable to an installation token).

## Glossary

- **Worker**: the single Cloudflare Worker that serves the static site, `/api/*`, the Cron Triggers and the webhook.
- **API**: the Hono routes under `/api/*`.
- **Database**: the Cloudflare D1 database bound as `DB`, accessed through Drizzle ORM.
- **Cache**: the Cloudflare KV namespace bound as `CACHE`.
- **Panel**: the grave panel (`src/components/grave-panel/grave-panel.tsx`) and its child components.
- **Quests_Client**: the typed frontend functions in `src/lib/api/` that call the quest, claim, check and progress endpoints.
- **Progress_Store**: the frontend module `src/lib/progress.ts` that exposes quests fixed, graves risen and perks.
- **GitHub_App**: the read-only GitHub App registered by the Owner.
- **Owner**: the person who operates the deployment and performs the GitHub App, secret and migration steps.
- **Soul**: a signed-in user (`users` row). The Soul's GitHub login is `users.login` and the Soul's GitHub account id is `users.github_id`.
- **Grave**: an abandoned public GitHub repository stored in `graves`. The Grave's Upstream is the repository `owner/name` stored on the row.
- **Upstream**: the repository of a Grave, identified by its stored `owner` and `name`, and its stored default branch.
- **Fork**: the Soul's own GitHub fork of the Upstream. The Fork's owner login equals the Soul's login (compared without regard to case) and the Fork's parent repository is the Upstream.
- **Resurrect_Branch**: the branch `resurrect/<name>` in the Fork, where `<name>` is the Upstream repository name stored on the Grave.
- **Branch_Head**: the commit SHA at the tip of the Resurrect_Branch.
- **Ahead_Of_Upstream**: the state of a Resurrect_Branch that contains at least one commit that the Upstream default branch does not contain.
- **Quest**: one concrete fix on one Grave, stored in `quests`, with a Quest_Type, typed parameters, an XP value and a Quest_Identity.
- **Quest_Type**: one of `ci_green`, `dependency_bump`, `vulnerability_fix`, `issue_triage`.
- **Quest_Identity**: the string that identifies a Quest across regenerations: the Quest_Type plus the package name (`dependency_bump`), the package name and advisory id (`vulnerability_fix`), or the sorted issue numbers (`issue_triage`). A `ci_green` Quest has the Quest_Type alone.
- **Quest_Generator**: the Worker code that creates Quests for a Grave.
- **Claim**: the record that one Soul works on one Quest, stored in `claims`, with status `in_progress` or `verified`, the Fork, the claim time, the verification time and the verified commit SHA.
- **Claim_Event**: one line of a Claim's log, stored in `claim_events`, with a time, a kind (`command`, `pass`, `fail` or `info`) and a text.
- **Verifier**: a pure function, one per Quest_Type, that takes data already fetched from GitHub, a registry or OSV.dev and returns a Verdict.
- **Verdict**: the result of one Verifier: `passed`, `failed` or `pending`, with the Claim_Event lines that explain it.
- **Verification_Run**: one server-side pass that fetches the data needed for one Soul's Claims on one Grave, runs the Verifiers, stores the Verdicts and Claim_Events, and evaluates the Ship_State.
- **Check_My_Work**: the Soul-triggered Verification_Run behind `POST /api/graves/:id/quests/check`.
- **Verification_Poll**: the Cron-triggered Verification_Run over active Claims.
- **Poll_Window**: the 60 days after a Claim's claim time during which the Verification_Poll visits that Claim.
- **Due_Claim**: a Claim that a webhook marked for verification and that no Verification_Run has covered since.
- **Installation_Link**: the row that ties a GitHub App installation id to one Soul, created only by the Setup_Handler.
- **Setup_Handler**: the route `GET /api/github/setup`, the Setup URL of the GitHub_App.
- **Webhook_Handler**: the route `POST /api/github/webhook`.
- **Webhook_Secret**: the Worker secret `GITHUB_WEBHOOK_SECRET`, shared with the GitHub_App.
- **Delivery_Id**: the value of the `X-GitHub-Delivery` header.
- **Pull_Request**: a GitHub pull request from the Resurrect_Branch of a Soul's Fork to the Upstream default branch, created after the Soul's first Claim on that Grave.
- **Ship_State**: the state of one Soul's route to a rising on one Grave: `locked`, `ready`, `waiting`, `merged` or `fork_risen`.
- **Rising**: the record, stored in `risings`, that one Soul raised one Grave, with a kind (`merged` or `fork`), the Pull_Request number and URL when there is one, the Grave's tier at that time, and the time of the Rising. At most one Rising exists per Soul and Grave.
- **Risen_Grave**: a Grave that has at least one Rising.
- **Listed**: shown by `GET /api/graves` and `GET /api/graves/:id`. A Grave with status `active` is Listed. A Risen_Grave with status `revived` is also Listed.
- **Subrequest_Budget**: the number of subrequests (fetch, KV and D1 operations) one Worker invocation may spend, 45 by default (`WEIGHTS.subrequestBudget`).
- **Quest_Dependency_Cap**: the maximum number of dependencies the Quest_Generator inspects, 15 by default.
- **Throttle_Window**: 30 seconds, the minimum time between two Check_My_Work requests of one Soul.
- **Shared_Schemas**: the Zod schemas in `landing_page/shared/` imported by both the Worker and the frontend.
- **Test_Command**: the shell command the Panel shows for a language (`npm test`, `pytest`, `go test ./...`, `cargo test`, or `make test`).

## Requirements

### Requirement 1: Quest, claim, event, rising and delivery storage

**User Story:** As the Owner, I want quests, claims, their event logs and risings stored in D1, so that progress survives reloads and deploys.

#### Acceptance Criteria

1. THE Database SHALL contain, after one new drizzle-kit migration checked into `migrations/`, the tables `quests`, `claims`, `claim_events`, `risings`, `installation_links` and `webhook_deliveries`.
2. THE `quests` table SHALL store, per row, the Grave id, the Quest_Type, the Quest_Identity, the typed parameters as JSON text, the XP value, the creation time, and SHALL enforce uniqueness of the pair (Grave id, Quest_Identity).
3. THE `claims` table SHALL store, per row, the Quest id, the Soul id, the status, the Fork owner and name (nullable), the claim time, the last check time, the verification time (nullable), the verified commit SHA (nullable) and a due flag, and SHALL enforce uniqueness of the pair (Quest id, Soul id).
4. THE `claim_events` table SHALL store, per row, the Claim id, the time, the kind and the text, and SHALL delete its rows when the Claim is deleted.
5. THE `risings` table SHALL store, per row, the Grave id, the Soul id, the kind, the Pull_Request number and URL (nullable), the tier name at the time of the Rising, and the time of the Rising, and SHALL enforce uniqueness of the pair (Grave id, Soul id).
6. THE `installation_links` table SHALL store, per row, the installation id (unique), the Soul id, the GitHub account login and the link time.
7. THE `webhook_deliveries` table SHALL store, per row, the Delivery_Id (unique) and the receive time.
8. THE migration SQL SHALL enforce, with CHECK constraints, the allowed values of the Quest_Type, the Claim status, the Claim_Event kind and the Rising kind.
9. IF a Soul row is deleted, THEN THE Database SHALL delete that Soul's Claims, Risings and Installation_Links.
10. THE migration SHALL leave every phase 1 and phase 2 table and row unchanged.

### Requirement 2: Which Quests a Grave gets

**User Story:** As a Soul, I want each Grave to offer only fixes that match what actually killed it, so that every quest is real and checkable.

#### Acceptance Criteria

1. WHERE the stored `ciState` of the Grave is `failing` or `none`, THE Quest_Generator SHALL create one `ci_green` Quest titled "Fix the failing build".
2. WHERE the Grave's ecosystem is `npm` or `pypi` and the manifest read for the Grave declares at least one outdated or deprecated dependency, THE Quest_Generator SHALL create one `dependency_bump` Quest that names exactly one package and, for an outdated package, the registry's latest version as the target version.
3. WHERE the dependency chosen for the `dependency_bump` Quest is deprecated, THE Quest_Generator SHALL store in the Quest parameters that removing or replacing the package satisfies the Quest, and SHALL name that option in the Quest text.
4. WHERE several dependencies qualify for the `dependency_bump` Quest, THE Quest_Generator SHALL choose the one with the largest difference between the latest major version and the declared major version, and SHALL break ties by package name in ascending order.
5. WHERE the manifest read for the Grave declares an exact-pinned dependency for which OSV.dev returns at least one advisory, THE Quest_Generator SHALL create one `vulnerability_fix` Quest that names the package and one advisory id, and SHALL choose the package with the lowest name and the advisory id with the lowest sort order.
6. WHERE the Upstream has at least one open issue that is not a pull request, is at least 30 days old and has a comment count of 0, THE Quest_Generator SHALL create one `issue_triage` Quest that names the numbers of up to 3 such issues, taken oldest first.
7. THE Quest_Generator SHALL create at most one Quest per Quest_Type for one Grave, so a Grave has at most 4 Quests.
8. WHEN no Quest_Type applies to a Grave, THE Quest_Generator SHALL store no Quest and THE API SHALL return an empty quest list for that Grave.
9. THE Quest_Generator SHALL create no Quest of any other Quest_Type, and SHALL create no quest that requires a code search.
10. THE Quest_Generator SHALL give every Quest the XP value 24.

### Requirement 3: When Quests are generated, cached and regenerated

**User Story:** As the Owner, I want quest generation to be cheap and cached, so that opening graves cannot exhaust GitHub or the Subrequest_Budget.

#### Acceptance Criteria

1. WHEN `GET /api/graves/:id/quests` is requested for a Listed Grave that has no stored Quests and no generation record, THE API SHALL run the Quest_Generator once, store the result and the generation time, and return the stored Quests.
2. THE Quest_Generator SHALL read the manifest at the stored `manifestPath` once, inspect at most the Quest_Dependency_Cap dependencies, make one OSV.dev batch request and read the oldest open issues once, and SHALL keep the total of subrequests of one generation, including token, KV and D1 operations, within the Subrequest_Budget.
3. WHEN the Grave's `scanned_at` is later than the stored generation time and `GET /api/graves/:id/quests` is requested, THE API SHALL regenerate the Quests of that Grave before answering.
4. WHEN the Quest_Generator regenerates, THE Quest_Generator SHALL keep every stored Quest that has at least one Claim, with its stored parameters unchanged.
5. WHEN the Quest_Generator regenerates, THE Quest_Generator SHALL keep an unclaimed Quest whose Quest_Identity is produced again and SHALL delete an unclaimed Quest whose Quest_Identity is not produced again.
6. WHEN keeping Claimed Quests and adding new Quests would exceed 4 Quests for the Grave, THE Quest_Generator SHALL keep all Claimed Quests and add new Quests in the order `ci_green`, `vulnerability_fix`, `dependency_bump`, `issue_triage` until the total is 4.
7. WHILE a generation for a Grave is running, THE API SHALL answer a concurrent `GET /api/graves/:id/quests` for the same Grave from the stored state without starting a second generation.
8. IF GitHub, a registry or OSV.dev fails or the Subrequest_Budget is exhausted during a first generation, THEN THE API SHALL respond with status 503, store no partial Quest list and no generation record, and remember the failure in the Cache for 60 seconds so that repeated requests do not repeat the reads.
9. WHEN a Quest list has been generated, THE API SHALL answer later `GET /api/graves/:id/quests` requests with no GitHub, registry or OSV.dev request.
10. THE Quest_Generator SHALL read only public data with the Installation_Token or the `GITHUB_TOKEN` fallback, and SHALL use no token that belongs to a Soul.

### Requirement 4: Quest text, parameters and XP come from the server

**User Story:** As a Soul, I want each quest to name the exact package, version, advisory or issues, so that I know precisely what to fix.

#### Acceptance Criteria

1. THE API SHALL return for each Quest: the id, the Quest_Type, the title, a one-sentence summary, the file the fix touches (or null), the Test_Command, the XP value, and the typed parameters for its Quest_Type.
2. THE title of a `dependency_bump` Quest SHALL read "Bump `<package>` to `<version>`" for an outdated package, and SHALL name the package and the removal option for a deprecated package.
3. THE title of a `vulnerability_fix` Quest SHALL read "Patch `<package>` (`<advisory id>`)".
4. THE title of an `issue_triage` Quest SHALL read "Answer the stale issues" and its summary SHALL list the issue numbers as `#<number>`.
5. THE parameters SHALL be: `{}` for `ci_green`; `package`, `ecosystem`, `targetVersion` (nullable) and `allowRemoval` for `dependency_bump`; `package`, `ecosystem`, `advisoryId` and `declaredVersion` for `vulnerability_fix`; and `issueNumbers` (1 to 3 positive integers) for `issue_triage`.
6. THE API SHALL use the Test_Command table of `src/lib/quest-derive.ts`, moved to `shared/` so the Worker and the frontend read one table.
7. FOR ALL valid Quest parameter objects, serialising to the stored JSON text and parsing it with the Shared_Schemas SHALL produce an equal object (round-trip property).
8. IF a stored parameter text fails the Shared_Schemas, THEN THE API SHALL omit that Quest from the response and log the Quest id and no parameter value.

### Requirement 5: Claiming a Quest

**User Story:** As a Soul, I want to claim a quest, so that Revenant tracks my work on it separately from other souls.

#### Acceptance Criteria

1. WHEN a signed-in Soul sends `POST /api/graves/:id/quests/:questId/claim` for a Quest of a Listed Grave, THE API SHALL create a Claim with status `in_progress` and respond with status 201 and the Claim.
2. WHEN a Soul claims a Quest that the Soul has already claimed, THE API SHALL respond with status 200 and the existing Claim and SHALL create no second Claim.
3. THE API SHALL keep the Claims of different Souls on the same Quest separate, each with its own Fork, status, events and Ship_State.
4. IF the request has no valid session, THEN THE API SHALL respond with status 401 and the `unauthorized` error body.
5. IF the request carries an `Origin` header that `originAllowed` refuses, THEN THE API SHALL respond with status 403 and create no Claim.
6. IF the Grave is not Listed or the Quest does not belong to the Grave, THEN THE API SHALL respond with status 404.
7. IF the Soul already holds 20 Claims with status `in_progress`, THEN THE API SHALL respond with status 429, the code `rate_limited`, and create no Claim.
8. IF the path `:questId` is not a positive integer, THEN THE API SHALL respond with status 400.
9. WHEN a Claim is created, THE API SHALL append a Claim_Event of kind `info` that states the Quest title and the branch name `resurrect/<name>`.
10. THE API SHALL accept the claim of a Quest on a Grave that the Soul has not yet forked, and SHALL leave the Claim's Fork empty until a Fork is resolved.

### Requirement 6: Resolving the Fork

**User Story:** As a Soul, I want Revenant to find my fork, or accept its name, so that verification looks at the right repository.

#### Acceptance Criteria

1. WHEN a Verification_Run starts for a Claim whose Fork is empty, THE Verification_Run SHALL read `GET /repos/{soul login}/{Upstream name}` and accept the result as the Fork only when the repository has `fork: true` and its `parent.full_name` equals the Upstream's `owner/name` without regard to case.
2. WHERE the claim request body contains `{ "fork": "<owner>/<name>" }`, THE API SHALL validate the value with a Shared_Schema and, WHEN the owner equals the Soul's login without regard to case, SHALL read that repository and store it as the Fork only when its parent repository is the Upstream.
3. IF the `fork` value names an owner other than the Soul's login, THEN THE API SHALL respond with status 422 and the code `fork_not_yours`.
4. IF the named repository is not a fork of the Upstream or does not exist, THEN THE API SHALL respond with status 422 and the code `fork_not_found`, and SHALL leave the Claim's Fork unchanged.
5. WHEN a Fork is resolved for one Claim of a Soul on a Grave, THE API SHALL store the same Fork on every other Claim of that Soul on that Grave.
6. WHEN a stored Fork returns 404 during a Verification_Run, THE Verification_Run SHALL clear the Fork on the Soul's Claims of that Grave, append a Claim_Event of kind `fail` that says the fork cannot be found, and look it up again at the next run.
7. THE Verification_Run SHALL treat a Fork whose owner is an organisation, or whose name differs from the Upstream name, as valid only when the Soul supplied it explicitly under criterion 2.

### Requirement 7: Claim event log

**User Story:** As a Soul, I want a readable log of every verification step, so that I understand what passed and what still fails.

#### Acceptance Criteria

1. WHEN a Verifier returns a Verdict, THE Verification_Run SHALL append the Verdict's lines as Claim_Events of the Claim, each with a kind of `command`, `pass`, `fail` or `info`.
2. THE Claim_Event text SHALL be built only from fixed templates and validated values (Test_Command, branch name, package name, version, advisory id, issue number, check count), and SHALL contain no raw response body, header value, token or stack trace.
3. THE Claim_Event text SHALL be 200 characters or fewer, and THE Verification_Run SHALL cut a longer text to 200 characters.
4. WHEN a Verification_Poll or webhook-triggered Verification_Run produces the same Verdict state and the same lines as the previous run for a Claim, THE Verification_Run SHALL append no Claim_Event for that Claim.
5. WHEN Check_My_Work runs, THE Verification_Run SHALL append the Verdict lines even when they match the previous run.
6. WHEN a Claim has more than 200 Claim_Events, THE API SHALL delete the oldest events of that Claim so that 200 remain.
7. THE API SHALL return the Claim_Events of a Claim ordered by time ascending, with at most the latest 100.
8. THE Claim_Event lines SHALL follow the house voice, for example the `command` text `npm test`, the `pass` text `check runs green on resurrect/<name>` and the `fail` text `package.json still pins lodash 3.10.1`.

### Requirement 8: Verification run

**User Story:** As the Owner, I want verification to rely only on server-fetched facts, so that no browser claim can create progress.

#### Acceptance Criteria

1. THE Verification_Run SHALL set a Claim to `verified` only from data that the Worker fetched from GitHub, a package registry or OSV.dev during that run.
2. THE API SHALL accept no request body field, header or query parameter that marks a Claim as verified or a Grave as risen.
3. WHEN a Verification_Run covers a Soul's Claims on a Grave, THE Verification_Run SHALL resolve the Fork, read the Branch_Head of the Resurrect_Branch once, and share that Branch_Head, the manifest text and the comparison result among all Verifiers of that run.
4. IF the Resurrect_Branch does not exist in the Fork, THEN THE Verification_Run SHALL append a Claim_Event of kind `fail` that names the branch and SHALL give every unverified Claim of that Soul on that Grave the Verdict `failed`.
5. IF the Resurrect_Branch is not Ahead_Of_Upstream, THEN THE Verification_Run SHALL append a Claim_Event of kind `fail` that says the branch has no commits of its own and SHALL give every unverified Claim the Verdict `failed`.
6. WHEN a Verdict is `passed`, THE Verification_Run SHALL set the Claim status to `verified`, store the verification time and the Branch_Head as the verified commit SHA, and append a Claim_Event of kind `pass`.
7. WHILE a Claim has status `verified`, THE Verification_Run SHALL leave its status, verification time and verified commit SHA unchanged in every later run.
8. THE Verification_Run SHALL read only public data through the Installation_Token or the `GITHUB_TOKEN` fallback, and SHALL send no write request (POST, PUT, PATCH or DELETE) to api.github.com other than the installation token exchange.
9. THE Verification_Run SHALL keep its subrequests, including token, KV and D1 operations, within the Subrequest_Budget, and SHALL write the Verdicts of one Soul and Grave in one D1 batch.
10. IF the Subrequest_Budget is exhausted before every Claim of the Soul on the Grave has a Verdict, THEN THE Verification_Run SHALL leave the Claims without a Verdict unchanged and report the run as incomplete.
11. IF GitHub answers with a rate limit, THEN THE Verification_Run SHALL stop, store the rate-limit record that the scan client already keeps, and change no Claim.
12. IF a GitHub, registry or OSV.dev request fails with a network error, an HTTP error or an unexpected body shape, THEN THE Verification_Run SHALL give the affected Claims no Verdict, change no Claim status, and report the run as unavailable.
13. WHEN a Verification_Run ends, THE Verification_Run SHALL store the last check time on each Claim it covered and clear that Claim's due flag.

### Requirement 9: Verifier for `ci_green`

**User Story:** As a Soul, I want a green build on my branch to verify the build quest, so that fixing CI is rewarded only when GitHub says so.

#### Acceptance Criteria

1. WHEN the check runs and commit statuses of the Branch_Head contain at least one entry and every entry has succeeded, THE `ci_green` Verifier SHALL return `passed`.
2. THE `ci_green` Verifier SHALL count a check run conclusion of `success`, `neutral` or `skipped` as succeeded, and a commit status state of `success` as succeeded.
3. IF any check run or commit status of the Branch_Head has failed (a conclusion of `failure`, `timed_out`, `cancelled`, `startup_failure` or `action_required`, or a status state of `failure` or `error`), THEN THE `ci_green` Verifier SHALL return `failed` with a line that gives the number of failing entries.
4. IF the Branch_Head has no check run and no commit status, THEN THE `ci_green` Verifier SHALL return `failed` with a line that says no checks have run on the branch.
5. IF any check run is queued or in progress or a commit status is `pending`, and none has failed, THEN THE `ci_green` Verifier SHALL return `pending` and THE Verification_Run SHALL leave the Claim `in_progress`.
6. THE `ci_green` Verifier SHALL be a pure function of the Branch_Head's check runs and commit statuses, so that the same input produces the same Verdict.

### Requirement 10: Verifier for `dependency_bump`

**User Story:** As a Soul, I want the exact bump named in the quest to be checked against my manifest, so that I know when it counts.

#### Acceptance Criteria

1. THE `dependency_bump` Verifier SHALL read the manifest text at the Quest's file path on the Branch_Head, parsed with the existing manifest parser for the Quest's ecosystem.
2. WHEN the manifest on the Branch_Head declares the Quest's package with a lowest admitted version that is at least the Quest's target version, THE `dependency_bump` Verifier SHALL return `passed`.
3. WHERE the Quest parameters allow removal and the manifest on the Branch_Head no longer declares the package, THE `dependency_bump` Verifier SHALL return `passed`.
4. IF the manifest on the Branch_Head declares the package with a lowest admitted version below the target version, or declares no lower bound, THEN THE `dependency_bump` Verifier SHALL return `failed` with a line that names the package and the version the manifest still declares.
5. IF the manifest no longer declares the package and the Quest parameters do not allow removal, THEN THE `dependency_bump` Verifier SHALL return `failed` with a line that says the target version must be declared.
6. IF the manifest file does not exist on the Branch_Head, THEN THE `dependency_bump` Verifier SHALL return `failed` with a line that names the missing file.
7. THE `dependency_bump` Verifier SHALL derive the lowest admitted version of an npm range or a PyPI specifier from the manifest text alone (an exact version, a caret, tilde, `>=` or `~=` bound, or `==`), and SHALL treat `*`, `latest`, an empty spec and an upper-bound-only spec as having no lower bound.
8. THE `dependency_bump` Verifier SHALL send no registry request, because the target version is stored in the Quest.
9. FOR ALL package names and versions, raising the declared lower bound of a manifest entry SHALL NOT change a `passed` Verdict to `failed` (metamorphic property).
10. FOR ALL manifest texts, THE manifest parser used by the Verifier SHALL return without throwing, and every returned dependency name SHALL be a non-empty string (error-condition property).

### Requirement 11: Verifier for `vulnerability_fix`

**User Story:** As a Soul, I want the advisory quest checked against a fresh OSV.dev lookup, so that patching a vulnerable package is proven.

#### Acceptance Criteria

1. THE Verification_Run SHALL, for a `vulnerability_fix` Quest, read the manifest on the Branch_Head and send one OSV.dev batch query for the package at the lowest admitted version that the manifest declares.
2. WHEN OSV.dev returns no advisory for the package at that version, THE `vulnerability_fix` Verifier SHALL return `passed`.
3. WHEN the manifest on the Branch_Head no longer declares the package, THE `vulnerability_fix` Verifier SHALL return `passed` and SHALL send no OSV.dev query.
4. IF OSV.dev returns at least one advisory for the declared version, THEN THE `vulnerability_fix` Verifier SHALL return `failed` with a line that names the package, the version and up to 3 advisory ids.
5. IF the manifest declares the package with no lower bound, THEN THE `vulnerability_fix` Verifier SHALL return `failed` with a line that says the version must be pinned to a patched release.
6. THE registry client SHALL return the advisory ids per query, in addition to the existence flag that the scanner already uses, so that the Quest_Generator can name an advisory and the Verifier can list advisories.
7. IF the OSV.dev request fails, THEN THE Verification_Run SHALL report the run as unavailable under Requirement 8.12 and SHALL NOT return `failed` for that Quest.

### Requirement 12: Verifier for `issue_triage`

**User Story:** As a Soul, I want referencing the stale issues in my pull request or commits to count, so that triage work is recognised.

#### Acceptance Criteria

1. WHEN the pull request body or at least one commit message of the Resurrect_Branch refers to every issue number of the Quest, THE `issue_triage` Verifier SHALL return `passed`.
2. THE `issue_triage` Verifier SHALL count `#<number>`, `Fixes #<number>`, `Closes #<number>`, `Resolves #<number>` (each keyword case-insensitive, each also with the plural or past form) and `<Upstream owner>/<Upstream name>#<number>` as a reference.
3. THE `issue_triage` Verifier SHALL NOT count a reference to the same number in another repository (`other-owner/other-repo#<number>`) or a number that is part of a longer number.
4. IF some issue numbers of the Quest have no reference, THEN THE `issue_triage` Verifier SHALL return `failed` with a line that lists the unreferenced numbers.
5. THE Verification_Run SHALL read the commit messages of the Resurrect_Branch that are not in the Upstream default branch with one comparison request, and SHALL read the pull request body from the Pull_Request lookup of Requirement 18 when a Pull_Request exists.
6. FOR ALL texts and issue numbers, THE reference parser SHALL return without throwing, and a text that contains the reference `#<number>` for a number SHALL yield that number as referenced (error-condition and invariant property).

### Requirement 13: Check my work

**User Story:** As a Soul, I want a "Check my work" button, so that I get a verdict on demand without waiting for the cron.

#### Acceptance Criteria

1. WHEN a signed-in Soul sends `POST /api/graves/:id/quests/check`, THE API SHALL run one Verification_Run over the Soul's `in_progress` Claims on that Grave, evaluate the Ship_State, and respond with status 200 and the same body as `GET /api/graves/:id/quests` plus a boolean `complete`.
2. IF the Soul sent a Check_My_Work request less than the Throttle_Window ago, THEN THE API SHALL respond with status 429, the code `rate_limited`, a `Retry-After` header in whole seconds, and run no Verification_Run.
3. THE API SHALL apply the Throttle_Window per Soul across all Graves, and SHALL store the last request time in the Database.
4. IF the Soul has no Claim on the Grave, THEN THE API SHALL respond with status 409 and the code `no_claims`.
5. IF the request carries an `Origin` header that `originAllowed` refuses, THEN THE API SHALL respond with status 403 and run no Verification_Run.
6. IF the request has no valid session, THEN THE API SHALL respond with status 401.
7. IF GitHub credentials are missing or the run is unavailable under Requirement 8.12, THEN THE API SHALL respond with status 503 and the code `service_unavailable`, and SHALL NOT start the Throttle_Window.
8. WHEN the run is incomplete under Requirement 8.10, THE API SHALL respond with status 200 and `complete: false`.
9. THE API SHALL send `Cache-Control: no-store` with the response.

### Requirement 14: Cron verification polling

**User Story:** As a Soul, I want my work verified even when I am not watching, so that quests complete as soon as GitHub shows the fix.

#### Acceptance Criteria

1. THE `wrangler.jsonc` file SHALL list a second Cron schedule that fires 5 minutes after each scan schedule (`5-55/10 * * * *`), and THE Worker's `scheduled` handler SHALL run the Verification_Poll for that schedule and the scan batch for the existing `*/10 * * * *` schedule.
2. WHEN the Verification_Poll runs, THE Verification_Poll SHALL select Soul and Grave groups that have a Claim with status `in_progress` inside its Poll_Window, or a Due_Claim, ordered with Due_Claims first and then by the oldest last check time (never-checked first).
3. THE Verification_Poll SHALL visit a group whose Claims are all `verified` and that has no Rising at most once every 6 hours, inside the Poll_Window of its latest Claim, so that a merged Pull_Request is found.
4. THE Verification_Poll SHALL stop starting new groups when the remaining Subrequest_Budget is below the cost of the previous group plus the reserve of one D1 batch write, and SHALL leave the unvisited groups for the next run.
5. THE Verification_Poll SHALL treat each group in isolation, so that a failure in one group changes no Claim of another group.
6. IF GitHub is rate limited when the Verification_Poll starts, THEN THE Verification_Poll SHALL end without a GitHub request and log the stop reason `rate_limited` and the number of subrequests used.
7. WHEN the Verification_Poll ends, THE Verification_Poll SHALL log the stop reason (`budget`, `rate_limited`, `no_work` or `no_credentials`), the number of groups visited and the number of subrequests used, and SHALL log no secret, token, response body or Soul login.
8. THE Verification_Poll SHALL NOT visit a Claim after its Poll_Window ends, and a later Check_My_Work or webhook SHALL still verify that Claim.
9. THE Verification_Poll SHALL delete `webhook_deliveries` rows older than 7 days in each run, using at most one D1 statement.

### Requirement 15: Webhook endpoint and signature verification

**User Story:** As the Owner, I want only genuine GitHub deliveries accepted, so that no forged request can trigger work or change state.

#### Acceptance Criteria

1. THE Webhook_Handler SHALL read the raw request body and compute the HMAC-SHA256 of that body with the Webhook_Secret before it parses any JSON.
2. THE Webhook_Handler SHALL compare the computed value with the `X-Hub-Signature-256` header in constant time.
3. IF the `X-Hub-Signature-256` header is missing, malformed or does not match, THEN THE Webhook_Handler SHALL respond with status 401, do no database write and do no GitHub request.
4. IF the Webhook_Secret is not configured, THEN THE Webhook_Handler SHALL respond with status 503 and process no delivery.
5. IF the request body is larger than 1 MiB, THEN THE Webhook_Handler SHALL respond with status 413 before it computes the HMAC.
6. WHEN a delivery has a valid signature and a Delivery_Id that is already stored in `webhook_deliveries`, THE Webhook_Handler SHALL respond with status 200, mark no Claim and make no GitHub request.
7. WHEN a delivery has a valid signature and a new Delivery_Id, THE Webhook_Handler SHALL store the Delivery_Id before it acts on the delivery.
8. THE Webhook_Handler SHALL respond with status 2xx for a validly signed delivery whose event type it does not handle.
9. THE Webhook_Handler SHALL parse the body with Shared_Schemas that name only the fields it reads, and WHEN a handled event fails that parse, THE Webhook_Handler SHALL respond with status 400 and change no Claim.
10. THE Webhook_Handler SHALL log the event type and the Delivery_Id only, and SHALL log no payload, signature or Webhook_Secret value.
11. FOR ALL byte strings and secrets, a signature produced by the signing function SHALL verify true for the same body and secret, and SHALL verify false after any single-byte change to the body, the signature or the secret (round-trip and invariant property).
12. THE Webhook_Handler SHALL accept only `POST` on `/api/github/webhook` and respond with status 405 to other methods.

### Requirement 16: Webhook event handling

**User Story:** As a Soul who installed the app on my fork, I want pushes and check results to trigger verification quickly, so that I do not wait for the next poll.

#### Acceptance Criteria

1. WHEN a signed delivery of type `push`, `check_suite`, `check_run`, `workflow_run` or `pull_request` names a repository and an installation id, THE Webhook_Handler SHALL mark as Due_Claims the `in_progress` Claims whose Fork equals that repository (compared without regard to case) and whose Soul has an Installation_Link with that installation id.
2. WHEN a signed `pull_request` delivery names the Upstream of a Grave that has a Soul's Fork with Claims, THE Webhook_Handler SHALL mark that Soul's Claims on that Grave as Due_Claims.
3. WHEN a signed `installation` delivery has the action `deleted`, THE Webhook_Handler SHALL delete the Installation_Link with that installation id.
4. WHEN a signed `installation` delivery has the action `suspend`, `unsuspend` or `deleted`, or a signed `installation_repositories` delivery arrives, THE Webhook_Handler SHALL mark the Claims of the linked Soul as Due_Claims.
5. THE Webhook_Handler SHALL create an Installation_Link from no webhook, and SHALL create one only through the Setup_Handler.
6. WHEN the Webhook_Handler has marked Claims as Due_Claims and the Subrequest_Budget allows, THE Webhook_Handler SHALL run one Verification_Run for one Soul and Grave group through `ctx.waitUntil` after it has responded, and SHALL leave the remaining Due_Claims for the next Verification_Poll.
7. THE Webhook_Handler SHALL respond within the request, with a 2xx status, before any Verification_Run finishes.
8. IF a delivery names no Claim, THEN THE Webhook_Handler SHALL respond with status 200 and perform no GitHub request.
9. THE Webhook_Handler SHALL treat webhook content only as a reason to re-check, and SHALL derive every Claim status and Rising from a Verification_Run under Requirement 8.

### Requirement 17: GitHub App Setup URL and installation link

**User Story:** As a Soul, I want to install the app on my fork and have Revenant confirm it is mine, so that my fork's events reach my claims.

#### Acceptance Criteria

1. WHEN a browser requests `GET /api/github/setup?installation_id=<id>` with a valid session, THE Setup_Handler SHALL request the installation from GitHub with the App_JWT and compare the installation's account id and account type with the Soul's `github_id` and the type `User`.
2. WHEN the account id equals the Soul's `github_id` and the account type is `User`, THE Setup_Handler SHALL store or update the Installation_Link and redirect the browser with status 302 to `/graveyard` (with `?grave=<id>` when a valid `state` value names a Grave id) and the query `install=linked`.
3. IF the account id differs from the Soul's `github_id` or the account type is not `User`, THEN THE Setup_Handler SHALL store no Installation_Link and redirect with status 302 to `/graveyard` and the query `install=denied`.
4. IF the request has no valid session, THEN THE Setup_Handler SHALL redirect to the sign-in flow of phase 1 with the full setup address as the validated return path, so that the link completes after sign-in.
5. IF the `installation_id` is missing or is not a positive integer, THEN THE Setup_Handler SHALL respond with status 400.
6. IF the App credentials are not configured (only `GITHUB_TOKEN` is set) or GitHub does not answer the installation request, THEN THE Setup_Handler SHALL store no Installation_Link and redirect to `/graveyard` with the query `install=unavailable`.
7. WHEN the installation is already linked to a different Soul, THE Setup_Handler SHALL leave that link unchanged and redirect with the query `install=denied`.
8. THE Setup_Handler SHALL accept the `state` value only when it matches the Grave id pattern of `shared/grave-id.ts`, and SHALL ignore any other `state` value.
9. THE Setup_Handler SHALL trust no `installation_id` before it has confirmed the installation's account with GitHub, and SHALL log no App_JWT, token or key material.
10. THE API SHALL return, in the signed-in quest response, an install address of the form `https://github.com/apps/<GITHUB_APP_SLUG>/installations/new?state=<grave id>` WHERE the variable `GITHUB_APP_SLUG` is set, and null otherwise.
11. THE GitHub_App setting "Request user authorization (OAuth) during installation" SHALL stay off.

### Requirement 18: Pull request detection and Ship State

**User Story:** As a Soul, I want "Ship it" to follow my real pull request, so that I know what to do next and when the grave rises.

#### Acceptance Criteria

1. WHEN a Verification_Run covers a Soul's Claims on a Grave and the Fork is known, THE Verification_Run SHALL read the pull requests of the Upstream with `head=<fork owner>:<Resurrect_Branch>` and `state=all` once.
2. THE Verification_Run SHALL select as the Pull_Request the newest pull request whose base branch is the Upstream's stored default branch, whose head repository is the Soul's Fork, and that was created after the claim time of the Soul's first Claim on that Grave.
3. THE Ship_State SHALL be `locked` WHILE the Soul has no Claim on the Grave or at least one of the Soul's Claims on the Grave is `in_progress`.
4. THE Ship_State SHALL be `ready` WHEN the Soul has at least one Claim on the Grave, every one of the Soul's Claims on the Grave is `verified`, and no Pull_Request is open or merged.
5. THE Ship_State SHALL be `waiting` WHEN every Claim of the Soul on the Grave is `verified` and a Pull_Request is open.
6. THE Ship_State SHALL be `merged` WHEN the Soul has a Rising of kind `merged` on the Grave, and `fork_risen` WHEN the Soul has a Rising of kind `fork` and none of kind `merged`.
7. WHEN a Pull_Request was closed without merging, THE Verification_Run SHALL append a Claim_Event of kind `info` once and treat the Soul as having no Pull_Request for the Ship_State.
8. THE API SHALL return the compare address `https://github.com/<Upstream owner>/<Upstream name>/compare/<default branch>...<fork owner>:<Resurrect_Branch>` WHEN the Ship_State is `ready`.
9. THE API SHALL return the Pull_Request number, URL and state (`open`, `closed` or `merged`) WHEN a Pull_Request is selected.
10. FOR ALL sets of Claim statuses and Pull_Request states, THE Ship_State function SHALL return exactly one of the five states, and adding a `verified` Claim SHALL NOT move the Ship_State from `merged` or `fork_risen` to another state (invariant property).

### Requirement 19: Rising by merged pull request

**User Story:** As a Soul, I want my merged pull request to raise the grave, so that my work is rewarded in full.

#### Acceptance Criteria

1. WHEN a Verification_Run finds a Pull_Request that is merged and every one of the Soul's Claims on the Grave is `verified` and the Soul has at least one Claim on the Grave, THE Verification_Run SHALL record a Rising of kind `merged` with the Pull_Request number and URL, the Grave's tier name and the time of the Rising.
2. WHEN a Rising already exists for the Soul and the Grave, THE Verification_Run SHALL create no second Rising.
3. WHEN a Rising of kind `fork` exists and a merged Pull_Request is later found for the same Soul and Grave, THE Verification_Run SHALL update that Rising to kind `merged` with the Pull_Request number and URL and keep its time of the Rising.
4. WHEN a Pull_Request is merged and some of the Soul's Claims are not `verified` after the run, THE Verification_Run SHALL record no Rising and append a Claim_Event of kind `info` that names the unverified quests.
5. WHEN a Rising is recorded, THE Verification_Run SHALL append a Claim_Event of kind `pass` on each of the Soul's Claims on the Grave, and THE Verification_Run SHALL set the Grave's `next_scan_at` to null so that the Rescan_Job leaves the Grave alone.
6. THE Verification_Run SHALL record a Rising only from a pull request that GitHub reports with a non-null merge time.
7. WHEN a Rising is recorded for one Soul, THE API SHALL leave the Claims, Ship_State and Rising of every other Soul on the Grave unchanged.

### Requirement 20: Rising by revived fork

**User Story:** As a Soul, I want a fully fixed fork to count when nobody is left to merge, so that effort on dead projects is not wasted.

#### Acceptance Criteria

1. WHEN every one of the Soul's Claims on a Grave is `verified`, the check runs and commit statuses of the head of the Fork's default branch have at least one entry and have all succeeded, and the Fork has a release created after the claim time of the Soul's first Claim on the Grave, THE Verification_Run SHALL record a Rising of kind `fork` with no Pull_Request, the Grave's tier name and the time of the Rising.
2. WHERE the Fork has no release, THE Verification_Run SHALL accept the newest tag of the Fork whose commit date is after the claim time of the Soul's first Claim on the Grave, using one tag read and one commit read.
3. THE Verification_Run SHALL ignore draft releases and SHALL read the Fork's releases and tags only when every Claim of the Soul on the Grave is `verified` and no Rising of the Soul exists on the Grave.
4. THE Verification_Run SHALL record a Rising of kind `fork` only after the Fork's default branch contains the head of the Resurrect_Branch, using the comparison result.
5. IF the check state of the Fork's default branch is `pending`, THEN THE Verification_Run SHALL record no Rising and SHALL append a Claim_Event of kind `info` once.
6. THE Rising of kind `fork` SHALL carry the same Rising record shape as kind `merged`, so that phase 4 can reward the two kinds differently.

### Requirement 21: Risen graves stay listed (phase 2 interaction)

**User Story:** As a Soul, I want a risen grave to stay in the graveyard as RISEN, so that the merge of my pull request does not make it vanish.

#### Acceptance Criteria

1. THE API SHALL treat a Risen_Grave with status `active` or `revived` as Listed in `GET /api/graves`, `GET /api/graves/:id` and the quest endpoints.
2. THE Rescan_Job SHALL NOT change the status of a Risen_Grave to `revived`, and WHEN the Rescan_Job selects a Risen_Grave it SHALL leave the row unchanged.
3. THE Discovery_Job SHALL NOT change the status, signals or score of a Risen_Grave.
4. WHEN a Rising is recorded for a Grave whose status is `revived`, THE Verification_Run SHALL make the Grave Listed again without changing its stored `signals` or `score`.
5. WHEN a Risen_Grave has status `removed`, THE API SHALL NOT list it.
6. THE API SHALL include in each grave summary a boolean `risen`, true when the Grave has at least one Rising, and SHALL keep the summary's `tier` and `score` unchanged from the stored values.
7. THE API SHALL compute `totals.risen` of `GET /api/graves` as the number of distinct Risen_Graves that are Listed, independent of the search and filters.
8. WHERE a filter or search excludes a Risen_Grave, THE API SHALL exclude it from `matching` and `banshees` like any other Grave, and SHALL count a Risen_Grave with a banshee score in `banshees` only when it matches the filters.
9. THE API SHALL keep Claims, Quests and Risings for a Grave that later becomes `revived` or `removed`, and SHALL continue to run Verification_Runs for Claims on a `revived` Grave inside the Poll_Window.
10. THE mechanism that marks a Grave as risen SHALL need no change to the `graves.status` CHECK constraint that cannot be altered without rebuilding the table, unless the design documents that rebuild.

### Requirement 22: Quests endpoint contract

**User Story:** As a frontend developer, I want one typed endpoint for a grave's quests and the signed-in soul's state, so that the panel renders real data.

#### Acceptance Criteria

1. THE API SHALL answer `GET /api/graves/:id/quests` for a Listed Grave with status 200 and a body that lists the Quests, the Upstream `owner/name`, the branch name `resurrect/<name>`, the default branch and the boolean `risen` of the Grave.
2. WHILE the request carries a valid session, THE API SHALL add to the body the Soul's Claims (Quest id, status, claim time, verification time, last check time), the Fork (`owner`, `name`) or null, the selected Pull_Request or null, the Ship_State, the compare address or null, the Soul's Rising or null, the install address or null, and the Soul's Claim_Events per Claim.
3. WHILE the request carries no valid session, THE API SHALL return the Quest list and the Grave facts only and SHALL omit every Soul-specific field.
4. THE API SHALL answer 404 with the `not_found` error body for a Grave that is not Listed, and 400 for an invalid Grave id (the pattern of `shared/grave-id.ts`).
5. THE API SHALL accept only `GET` on that path, and respond with status 405 and an `Allow` header to other methods, except for the claim and check paths of Requirements 5 and 13.
6. THE API SHALL build the body through Shared_Schemas, so that no stored column (Soul id, installation id, Fork lookup state, due flag, raw payload) is present in any response.
7. THE API SHALL send `Cache-Control: no-store` with this response, because the body depends on the session.
8. FOR ALL valid response objects, parsing the serialised JSON with the Shared_Schemas SHALL produce an equal object (round-trip property).

### Requirement 23: Progress endpoint

**User Story:** As a Soul, I want my verified quests and risings to feed my profile and perks, so that progress is real until phase 4 owns the ledger.

#### Acceptance Criteria

1. WHEN a signed-in Soul sends `GET /api/me/progress`, THE API SHALL respond with status 200 and the Soul's verified Claims (Grave id, Quest id, XP value, verification time) and Risings (Grave id, kind, tier name, time of the Rising).
2. THE API SHALL add to the body the boolean `midnight`, true when at least one of the Soul's verified Claims has a verification time whose hour in the Soul's stored timezone is from 00:00 up to but not including 05:00.
3. IF the request has no valid session, THEN THE API SHALL respond with status 401.
4. THE API SHALL send `Cache-Control: no-store`.
5. THE API SHALL return only the Soul's own data, built through Shared_Schemas.
6. THE endpoint SHALL return no XP total, level, perk or notification, because phase 4 moves them to the server.

### Requirement 24: Security and endpoint conventions

**User Story:** As the Owner, I want the new surface to be read-only toward GitHub and safe by default, so that no write, secret or forged request can cause harm.

#### Acceptance Criteria

1. THE Worker SHALL send no write request to GitHub other than the installation access-token exchange, and the GitHub_App permissions that this phase documents SHALL all be read-only.
2. THE API SHALL answer errors of the new routes with `errorBody(code, message)` JSON, and on an unhandled error SHALL respond with status 500 and a body that contains no stack trace, secret, token or internal identifier.
3. THE API SHALL read the new secret `GITHUB_WEBHOOK_SECRET` and the new variable `GITHUB_APP_SLUG` as optional entries of `Bindings`, so that every phase 1 and phase 2 route keeps working when they are missing.
4. THE Worker SHALL read `GITHUB_WEBHOOK_SECRET` only from a Worker secret or `.dev.vars`, SHALL NOT write it to a tracked file, and SHALL NOT log or return it.
5. THE API SHALL check the `Origin` header with `originAllowed` on the claim and check routes, and SHALL NOT check it on the webhook route, which is protected by the signature.
6. WHERE the dev frontend origin is configured, THE API SHALL return the same CORS headers for the new routes as for phase 1 routes.
7. THE API SHALL validate every path parameter, query parameter and request body with Zod before use, and SHALL parse every GitHub, registry and OSV.dev response with a Zod schema that names only the fields it reads.
8. THE API SHALL return no `github_repo_id`, no `buried_by_user_id` and no token value in any response.
9. IF a request body for claim is not valid JSON or fails its schema, THEN THE API SHALL respond with status 400.
10. THE Worker SHALL apply the Soul's identity only from the session, and SHALL never take a Soul id from a request body, query string or webhook payload.

### Requirement 25: Subrequest budget and request cost

**User Story:** As the Owner, I want the Free-plan budget respected and documented, so that the Worker never fails with "too many subrequests".

#### Acceptance Criteria

1. THE Quest_Dependency_Cap, the Throttle_Window, the Poll_Window, the group revisit interval and the claim limit SHALL be constants in `WEIGHTS` (or a sibling constants module) that the README table reads.
2. THE Quest_Generator, the Verification_Run, the Verification_Poll and the Webhook_Handler SHALL each use a Budget from `worker/jobs/budget.ts` and SHALL call it for every fetch, KV and D1 operation.
3. THE README SHALL document, for the Free plan, the worst-case subrequests of one generation, one Check_My_Work for a Soul with four Claims, one Verification_Poll run, and one webhook delivery, and each documented total SHALL be at most 45.
4. THE README SHALL state that the Paid plan changes only the Subrequest_Budget constant, and that the Free plan allows 5 Cron Triggers, of which this phase uses 2.
5. THE README SHALL document the GitHub core request estimate per hour for the two cron schedules, and that estimate SHALL stay at or below 80 percent of the 5,000 request hourly limit for the installation, counting only non-304 requests.
6. THE Verification_Run SHALL reuse the existing ETag and rate-limit handling of the scan client, so that unchanged resources count as 304 answers.
7. THE Worker SHALL parse only the lean fields it uses from each response, so that one invocation stays within the CPU limit of the Free plan, and the README SHALL record that the Paid plan removes this constraint.

### Requirement 26: Quests client and shared types

**User Story:** As a frontend developer, I want small typed client functions, so that components never call `fetch` directly.

#### Acceptance Criteria

1. THE Quests_Client SHALL export `getQuests(graveId)`, `claimQuest(graveId, questId, fork?)`, `checkMyWork(graveId)` and `getProgress()`, each calling the endpoint of Requirements 5, 13, 22 and 23 through `request()`.
2. THE Quests_Client SHALL validate every response with the Shared_Schemas and raise `ApiError` for a non-2xx status, a network failure or an unexpected body shape.
3. THE Quests_Client SHALL surface the `Retry-After` value of a 429 answer to its caller as whole seconds.
4. THE Shared_Schemas for quests, claims, ship state, progress and the grave summary field `risen` SHALL live in `landing_page/shared/`, and the frontend and the Worker SHALL import the same definitions.
5. WHILE a quest response is loading, THE Quests_Client consumer SHALL be able to tell `loading`, `loaded` and `failed` apart without the Panel throwing.

### Requirement 27: Quest rows in the Panel

**User Story:** As a visitor, I want the quest rows to show real state, so that nothing can be ticked by hand.

#### Acceptance Criteria

1. THE Panel SHALL render the Quests from the API response and SHALL NOT call `deriveGrave()` for quest titles, files, commands or XP.
2. THE Panel SHALL render no control that lets the visitor mark a quest as fixed, and SHALL remove `toggleQuest` and the `role="checkbox"` row.
3. WHILE the Soul has no Claim on a Quest, THE Panel SHALL show the row with a "Start quest" action.
4. WHEN the Soul activates "Start quest", THE Panel SHALL call `claimQuest`, show the row as busy until the answer arrives, and then show the row as "In progress" with the instructions of Requirement 28.
5. WHILE a Claim is `in_progress`, THE Panel SHALL show the row as "In progress".
6. WHILE a Claim is `verified`, THE Panel SHALL show the row as "Verified ✓" with the existing green styling and the struck-through title.
7. WHEN a poll or a check changes a Claim from `in_progress` to `verified`, THE Panel SHALL play `playQuestChime()`, increase the flare, float the "+<xp>xp" pop and play the existing check-mark animation once for that row.
8. WHEN the Panel loads a Claim that is already `verified`, THE Panel SHALL render it as verified without the chime, the flare or the pop.
9. WHILE the Panel is open, a Claim is `in_progress` and the browser tab is visible, THE Panel SHALL fetch `getQuests` every 60 seconds and on focus, and SHALL stop while the tab is hidden.
10. IF `claimQuest` fails, THEN THE Panel SHALL show a themed inline message on that row, keep the row's previous state, and stay interactive.
11. IF the Quest list is empty, THEN THE Panel SHALL show a themed message that this grave has no quest yet.
12. THE Panel SHALL show the Quest's file and Test_Command in the style of the existing rows.

### Requirement 28: Claim instructions and Check my work in the Panel

**User Story:** As a visitor, I want step-by-step instructions and a "Check my work" button, so that I can do the fix and ask for the verdict.

#### Acceptance Criteria

1. WHILE the Soul has at least one Claim on the Grave, THE Panel SHALL show an instruction block in the house style with: a "Fork on GitHub" link to `https://github.com/<Upstream owner>/<Upstream name>/fork` (hidden once a Fork is known), the `git` commands that clone the Fork and create `resurrect/<name>`, and one line per claimed Quest that states what that Quest needs.
2. THE instruction block SHALL build every GitHub address and `git` command from the validated Upstream, Fork and branch fields of the response, and SHALL render them as text or `href` values without HTML injection.
3. WHERE the response carries an install address, THE Panel SHALL show a link "Install the app on your fork (optional, faster checks)" that opens it in a new tab with `rel="noopener noreferrer"`.
4. THE Panel SHALL show a "Check my work" button WHILE the Soul has at least one Claim `in_progress`.
5. WHEN the Soul activates "Check my work", THE Panel SHALL call `checkMyWork`, show a themed busy state ("the gravedigger is looking…") that keeps the existing animations running, and render the returned state when the answer arrives.
6. WHILE a Check_My_Work request is pending, THE Panel SHALL disable the button.
7. IF `checkMyWork` answers 429, THEN THE Panel SHALL disable the button and show the remaining seconds from `Retry-After` in a themed message.
8. IF `checkMyWork` answers 503 or fails with a network error, THEN THE Panel SHALL show a themed message that the gravedigger could not reach GitHub, append the same line to the terminal, and leave every Claim as it was.
9. WHEN a verdict returns with `complete: false`, THE Panel SHALL show a themed message that some quests were not checked and that another check will finish the work.
10. WHEN the install redirect returns with `install=linked`, `install=denied` or `install=unavailable` in the address, THE Panel SHALL show one matching themed message and SHALL remove the query value from the address with `history.replaceState`.

### Requirement 29: Terminal in the Panel

**User Story:** As a visitor, I want the terminal to read the real verification log, so that the `ghost --listen` view is truthful.

#### Acceptance Criteria

1. THE Panel's Terminal SHALL show the line `$ ghost --listen <name>` first, followed by the Soul's Claim_Events ordered by time, and SHALL show no scripted verification line.
2. THE Panel SHALL prefix each Claim_Event for display by its kind: `$ ` for `command`, `✓ ` for `pass`, `✗ ` for `fail` and nothing for `info`.
3. WHILE the Soul has no Claim on the Grave, THE Terminal SHALL show the line `…the candle flickers. something is watching.` and one hint line that names the first step.
4. WHEN new Claim_Events arrive, THE Terminal SHALL append them without re-rendering the earlier lines, and SHALL keep scrolling to the newest line as it does today.
5. WHILE the visitor is signed out, THE Terminal SHALL show the `ghost --listen` line and the hint line that a sign-in is needed.
6. THE Terminal SHALL show Claim_Event text as plain text and SHALL NOT interpret it as HTML.

### Requirement 30: Ship it in the Panel

**User Story:** As a visitor, I want "Ship it" to follow my real pull request, so that the grave rises when the work is merged.

#### Acceptance Criteria

1. WHILE the Ship_State is `locked`, THE Panel SHALL show the locked card with the count of verified Claims over claimed Quests and the message that all claimed quests must be verified.
2. WHILE the Ship_State is `ready`, THE Panel SHALL show an "Open a pull request" action that links to the compare address in a new tab with `rel="noopener noreferrer"`.
3. WHILE the Ship_State is `waiting`, THE Panel SHALL show "Waiting for the maintainers" with a link to the Pull_Request.
4. WHILE the Ship_State is `merged` or `fork_risen`, THE Panel SHALL show the risen card with the Grave name, and for `fork_risen` a note that the fork was revived.
5. WHEN a Panel that is open receives a response whose Ship_State changes to `merged` or `fork_risen` and that response is not the first load, THE Panel SHALL play the existing rising sequence once: `requestStrike(1)`, `playResurrection()`, the risen terminal lines, and the change of the spirit badge to RISEN.
6. WHEN the Panel first loads a Grave whose Ship_State is already `merged` or `fork_risen`, THE Panel SHALL show the risen state without replaying the rising sequence.
7. THE Panel SHALL render no "Push & merge" button and SHALL call no function that raises a Grave from the browser.
8. WHILE the Grave is a Risen_Grave for another Soul and not for the visitor, THE Panel SHALL show the RISEN spirit badge and the visitor's own Ship_State card.

### Requirement 31: Signed-out visitors

**User Story:** As a signed-out visitor, I want to read the quests and be invited to sign in, so that browsing stays free and starting is one click away.

#### Acceptance Criteria

1. WHILE the visitor is signed out, THE Panel SHALL show the Quests from the public response and a "Sign in to start" prompt on each row in place of "Start quest".
2. WHEN a signed-out visitor activates the prompt, THE Panel SHALL call `startSignIn` with the path `/graveyard?grave=<id>`, so that GitHub returns the visitor to the open Grave.
3. WHILE the visitor is signed out, THE Panel SHALL show no "Check my work" button and no instruction block, and SHALL show the Ship_State as `locked` with the message that sign-in is needed.
4. WHEN the Soul state is `loading`, THE Panel SHALL show the quest rows without Soul-specific actions and SHALL NOT flash a sign-in prompt for a signed-in visitor.
5. THE Panel SHALL show no sign-in prompt that blocks the view of the Grave, its tree or its Quests.

### Requirement 32: Progress from server data

**User Story:** As a Soul, I want my profile, graves-you're-tending list and perks to come from my real verified work, so that reloads do not lose them.

#### Acceptance Criteria

1. THE Progress_Store SHALL load `getProgress()` for a signed-in Soul and derive quests fixed, graves risen, graves risen that were banshees, and Midnight Shift from the response.
2. THE Progress_Store SHALL derive the perk list from the six rules of `.kiro/steering/product.md` (First Candle 1 quest, Grave Digger 3 quests, First Light 1 rising, Banshee Hushed one rising whose tier was banshee, Midnight Shift from `midnight`, Spirit Guide 3 risings), counting a Rising of kind `fork` as a rising.
3. THE Progress_Store SHALL include no invented baseline such as `USER.pastQuests` in the numbers it derives from server data.
4. THE Progress_Store SHALL remove `toggleQuest` and the browser-side `resurrect`, and SHALL keep the exported helpers that the profile and the graveyard use (`earnedPerks`, `questsFixed`, `useProgress`, and the risen list).
5. WHEN `getQuests` or `checkMyWork` returns a newly verified Claim or a new Rising, THE Progress_Store SHALL refresh its data from `getProgress()`.
6. WHEN a verification newly earns a perk, THE Panel SHALL show the existing perk toast once.
7. THE Graveyard status line SHALL take its risen count from `totals.risen` and SHALL NOT add a count of graves risen in the browser.
8. THE Graveyard cards and the profile's tending list SHALL show the RISEN spirit for a grave summary with `risen: true`.
9. WHILE the visitor is signed out, THE Progress_Store SHALL hold no quests, risings or perks.
10. IF `getProgress()` fails, THEN THE Progress_Store SHALL keep its last data and the Panel SHALL keep working.

### Requirement 33: Cinematic experience stays intact

**User Story:** As the Owner, I want the atmosphere untouched, so that real data does not cost the haunting.

#### Acceptance Criteria

1. THE Panel and the Graveyard SHALL keep the wall breach, the stone-crack sound, the ghostly laugh on open, the lightning and thunder, the quest chime, the rising sequence and all ambient sounds and animations that exist before this phase.
2. THE Experience SHALL switch scenes through `go()` and `openGrave()` without a full page load, with quests loading, loaded or failed.
3. WHEN a quest request is slow, THE Panel SHALL keep animating and SHALL show a themed loading state for the quest area.
4. IF the quest request fails, THEN THE Panel SHALL show the rest of the panel (story, haunt meter, file tree) and a themed error state for the quest area with a retry action.
5. WHILE the visitor has requested reduced motion, THE new busy, loading, error and rising elements SHALL appear without motion-based animation, and the existing reduced-motion handling SHALL stay.
6. THE Static_Site SHALL remain a static export (`output: "export"`) and SHALL use no Next.js feature that requires a server.
7. WHEN the sign-in or install redirect returns the visitor to `/graveyard?grave=<id>`, THE Experience SHALL open that Grave with its normal entrance.

### Requirement 34: Documentation and Owner actions

**User Story:** As the Owner, I want written steps for the new GitHub App settings, secrets and an end-to-end rehearsal, so that I can ship this phase without guessing.

#### Acceptance Criteria

1. THE README "Backend setup" section SHALL list the GitHub_App changes with the reason for each: the new read-only repository permissions Pull requests, Checks and Commit statuses (in addition to Metadata, Contents, Issues and Actions), the webhook URL `https://<host>/api/github/webhook`, the Webhook secret, the Setup URL `https://<host>/api/github/setup`, the events `push`, `pull_request`, `check_suite`, `check_run` and `workflow_run`, and the note that "Request user authorization (OAuth) during installation" stays off.
2. THE README SHALL list `GITHUB_WEBHOOK_SECRET` (secret) and `GITHUB_APP_SLUG` (variable) by name with a description and no real value, in the secrets table and in `.dev.vars.example`.
3. THE README SHALL give the commands to apply the new migration locally and remotely.
4. THE README SHALL state that changing the GitHub_App, setting the secret, applying the remote migration and the end-to-end test are Owner actions that no task performs.
5. THE README SHALL describe the end-to-end rehearsal on a real test repository: claim a quest, push a fix to `resurrect/<name>`, Check my work, open the pull request, merge it, and see the Grave stay Listed as RISEN.
6. THE README SHALL explain how to test the webhook locally and SHALL state that a tunnel is an Owner choice.
7. THE README SHALL state that the install link only speeds up verification, because the Verification_Poll finds work without it.

### Requirement 35: Automated tests

**User Story:** As a developer, I want tests around verifiers, webhooks, the setup check and the claim-to-rising flow, so that regressions are caught before deploy.

#### Acceptance Criteria

1. THE test suite SHALL cover each Verifier with recorded fixtures that include at least one passing case and one failing case, and the pending case for `ci_green`.
2. THE test suite SHALL cover the Quest_Generator: each eligibility rule of Requirement 2, the choice rules, the 4-quest cap, regeneration that keeps Claimed Quests, and the 503 path without stored partial data.
3. THE test suite SHALL cover the claim route (201, 200 repeat, 400, 401, 403, 404, 429), the Fork resolution rules (found, renamed, `fork_not_yours`, `fork_not_found`) and the separation of two Souls' Claims.
4. THE test suite SHALL cover the Webhook_Handler: valid signature, missing, malformed and wrong signature, a signature over a modified body, a missing secret, the oversize body, a repeated Delivery_Id, an unhandled event type, and each handled event type marking the right Claims.
5. THE test suite SHALL cover the Setup_Handler: matching account, mismatching account, an organisation account, an installation linked to another Soul, a missing session, a missing or invalid `installation_id`, and a GitHub failure.
6. THE test suite SHALL cover the flow claim, verify, open Pull_Request, merge and Rising with a mocked GitHub, and the flow for a revived Fork.
7. THE test suite SHALL cover the Check_My_Work throttle (429 with `Retry-After`, then success after the window with an injected clock) and the cron Verification_Poll ordering and budget stop.
8. THE test suite SHALL cover the phase 2 interaction: a merged Pull_Request leaves the Grave Listed as risen, the Rescan_Job and the Discovery_Job leave a Risen_Grave unchanged, `totals.risen` counts distinct Risen_Graves, and a `removed` Risen_Grave is not Listed.
9. THE test suite SHALL contain property tests for the round-trip and invariant properties named in Requirements 4, 10, 12, 15, 18 and 22, with at least 100 runs each.
10. THE test suite SHALL verify the frontend: the quest row states, the absence of any tick control, the chime on a transition and none on first load, "Check my work" busy, 429 and 503 states, the terminal lines, the Ship it states and the rising sequence once, the signed-out prompt with `startSignIn("/graveyard?grave=<id>")`, and the Progress_Store derivation.
11. THE test suite SHALL mock every GitHub, npm, PyPI and OSV.dev response and SHALL fail a test that sends a request to a URL without a mock, so that no test touches the network.
12. THE test suite SHALL keep the phase 1 and phase 2 tests passing, with the changes this phase makes to the grave summary shape and totals reflected in them.

### Requirement 36: Definition of done

**User Story:** As the Owner, I want a clear gate for this phase, so that I know when it is complete.

#### Acceptance Criteria

1. WHEN the phase is complete, THE repository SHALL pass `pnpm lint`, `npx tsc --noEmit`, `pnpm test` and `pnpm build` from `landing_page/`.
2. THE phase SHALL change no file outside `landing_page/`, `docs/roadmap.md` and `.kiro/specs/03-quests/`, except files that the task list names.
3. THE phase SHALL create no git commit and stage no file.
4. THE phase SHALL change no dependency version, and SHALL add a dependency only when the task list names it.
5. THE phase SHALL leave every secret and key out of tracked files, logs and responses.
6. WHERE real GitHub_App credentials, the Webhook_Secret and a test repository are available to the Owner, THE end-to-end rehearsal of Requirement 34.5 SHALL pass.

## Assumptions

Defaults chosen where the brief is silent. The Owner may change them.

1. **Second cron schedule.** The Verification_Poll runs on its own schedule (`5-55/10 * * * *`), offset from the scan, so that scanning and verification each get a whole Subrequest_Budget and one cannot starve the other. The Free plan allows 5 Cron Triggers.
2. **Fork owner.** A Fork must be owned by the Soul's own login. Forks under an organisation are out of scope (organisation installs are out of scope), so an explicit `fork` for another owner is refused.
3. **Fork parent.** A Fork is accepted when its direct `parent` is the Upstream, as the brief says. A fork of a fork is not accepted.
4. **Claim without a fork.** A Claim may exist before the Soul has forked. The first Verification_Run resolves the Fork and logs a `fail` line until it exists.
5. **"Soul's quests" for Ship it.** The "all the soul's quests" gate means every Claim the Soul holds on the Grave, with at least one Claim, not every Quest of the Grave. A Soul may therefore ship after claiming one Quest. The existing "Fix all 4 quests" copy changes accordingly.
6. **One Rising per Soul and Grave.** Two Souls may each raise the same Grave. Each gets a Rising, and a Risen_Grave stays one grave in `totals.risen`.
7. **Pull request match.** A Pull_Request counts only when its head repository is the recorded Fork, its base is the Upstream's stored default branch, and it was created after the Soul's first Claim on the Grave. This stops a pre-existing pull request from raising a Grave.
8. **Ahead check.** Every Verifier needs a Resurrect_Branch that is Ahead_Of_Upstream, so an untouched fork branch cannot pass `ci_green` or any other Quest. This is verified with one comparison request that also supplies the commit messages for `issue_triage`.
9. **Lower bound meaning.** "Satisfies the target version" means the lowest version that the declared npm range or PyPI specifier admits is at least the target. The check ignores lockfiles.
10. **Dependency quest choice.** One `dependency_bump` Quest and one `vulnerability_fix` Quest per Grave. Deprecated packages ask for removal or replacement because upgrading a deprecated package does not help. Only exact-pinned dependencies get a `vulnerability_fix` Quest, matching how phase 2 queries OSV.dev.
11. **Issue triage.** "No maintainer reply" is approximated as a comment count of 0, as in phase 2. Pull requests are excluded from the named issues. All named issue numbers must be referenced.
12. **CI success.** `neutral` and `skipped` check conclusions count as succeeded, `action_required` counts as failed, and an empty check list on a branch counts as failed, not pending.
13. **Revived-fork release.** A published, non-draft GitHub release created after the first Claim counts. Without any release, the newest tag whose commit date is after the first Claim counts. Both need one or two extra reads and run only when every Claim is `verified`.
14. **Reward.** Phase 3 stores the Rising kind and shows the XP value of each Quest. The smaller reward for `fork` Risings is decided in phase 4. Until then the Progress_Store counts both kinds as one rising.
15. **Poll window and cadence.** The Verification_Poll visits a Claim for 60 days after the claim time. Groups waiting on a merge are visited every 6 hours. Soul-triggered checks and webhooks work at any time.
16. **Webhook work.** A webhook only marks Claims due. At most one Soul and Grave group is verified inline after the 2xx response, within the Subrequest_Budget. The rest wait for the next poll. A pull request merged into an Upstream that has no installation is found only by the poll.
17. **Webhook size limit.** Deliveries above 1 MiB are refused with 413. The events this phase handles are far smaller.
18. **Missing webhook secret.** A deployment without `GITHUB_WEBHOOK_SECRET` answers the webhook with 503 and still verifies through Check_My_Work and the poll.
19. **Install state value.** The Grave id travels as the installation `state` so the browser can return to the open Grave. It is only used after it matches the Grave id pattern and never grants anything.
20. **Install link purpose.** The Installation_Link authorises which webhooks may mark which Soul's Claims. Verification itself reads public data with the scanner's token, so an installation is never required.
21. **Throttle.** The 30-second Check_My_Work limit is per Soul, stored in D1 (KV cannot hold a TTL under 60 seconds).
22. **Open claim limit.** A Soul may hold 20 `in_progress` Claims at once, to bound polling and storage.
23. **Rescan of risen graves.** Setting `next_scan_at` to null for a Risen_Grave stops rescans, so deletion of a risen repository is not noticed. Accepted for this phase.
24. **Panel refresh.** The Panel refreshes quests every 60 seconds only while a Claim is `in_progress` and the tab is visible. `GET /api/graves/:id/quests` makes no GitHub request for a Grave whose Quests exist.
25. **Progress source.** `GET /api/me/progress` is a thin, temporary view of verified Claims and Risings. Phase 4 replaces its content with the XP ledger and keeps the Progress_Store's helpers.
26. **Profile baselines.** Sample profile data that this phase does not touch (badges, the activity grid base, `USER.pastXp`) stays until phase 4. Only the numbers that the Progress_Store derives are free of sample baselines.
27. **Test command table.** The Test_Command table moves from `src/lib/quest-derive.ts` to `shared/`, and `quest-derive.ts` keeps only what the file tree and the haunt panel still use.

## Open questions

1. **Ship gate.** Should a Soul need to claim and verify every Quest of a Grave before "Ship it" unlocks, as the old "Fix all 4 quests" copy implied, or only the Quests the Soul claimed (the default here)? Product decisions do not cover it.
2. **Reward sizes.** What XP does a `merged` Rising earn, and how much smaller is a `fork` Rising? Phase 4 needs numbers. The sample profile uses 100 XP per rising.
3. **Organisation forks.** Should forks owned by an organisation that the Soul belongs to be accepted later? That needs organisation membership checks and is out of scope here.
4. **Releasing a claim.** Should a Soul be able to abandon a Claim so that it stops counting toward the 20-claim limit and the Ship gate? The brief has no release action.
5. **Several souls and one PR.** Should two Souls working on the same Quest be told about each other (a notification belongs to phase 4)? This phase keeps their Claims separate and silent.
6. **Revived Grave visibility for claimants.** When a maintainer returns, a Grave becomes `revived` and disappears for everyone except Souls who already raised it. Should claimants with open Claims still see it? The default here hides it.
7. **Webhook on the upstream.** Owners can install the app on their own abandoned repositories ("burying"). Should merges on those repositories raise Graves instantly through the `pull_request` event? The default relies on the poll for any Upstream the Owner of the Worker does not control.
