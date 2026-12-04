# Design Document

## Overview

Phase 3 turns the four sample quests of the grave panel into real, server-verified fixes. Inside the
one existing Worker it adds:

- a **Quest_Generator** (`worker/jobs/quest-generator.ts`, new) that derives up to 4 Quests per Grave
  from the stored signals plus one fresh, cached look at the manifest and open issues;
- four **Verifiers** (`worker/jobs/verifiers/`, new), one pure function per Quest_Type, each taking data
  the Worker already fetched and returning a Verdict;
- a **Verification_Run** (`worker/jobs/verify.ts`, new) that resolves a Soul's Fork, shares one
  Branch_Head/manifest/comparison read across every Verifier, writes Claim_Events and Claim/Rising
  state in one D1 batch, and stays inside the existing `Subrequest_Budget`;
- a **Webhook_Handler** (`worker/routes/webhook.ts`, new) that verifies `X-Hub-Signature-256`, dedupes by
  `X-GitHub-Delivery`, and marks Claims `due` for the next Verification_Run;
- a **Setup_Handler** (`worker/routes/github-setup.ts`, new) behind the GitHub App's Setup URL, confirming
  an installation belongs to the signed-in Soul before linking it;
- a second Cron schedule that runs the **Verification_Poll** (`worker/jobs/verify-poll.ts`, new) over
  active Claims, offset from the existing scan schedule;
- six new D1 tables (`quests`, `claims`, `claim_events`, `risings`, `installation_links`,
  `webhook_deliveries`), added by migration `0002_quests.sql`;
- new routes: `GET /api/graves/:id/quests`, `POST /api/graves/:id/quests/:questId/claim`,
  `POST /api/graves/:id/quests/check`, `GET /api/me/progress`, `GET /api/github/setup`,
  `POST /api/github/webhook`;
- a typed `Quests_Client` (`src/lib/api/quests.ts`, new) and the Panel's quest rows, instructions,
  "Check my work" and "Ship it" wired to real state, replacing `toggleQuest`/`resurrect` in
  `src/lib/progress.ts` with server-derived data behind the same exported helpers.

Nothing in this phase writes to GitHub. Every GitHub, registry and OSV.dev read reuses the scanner's
credentials (`openGithub`, `resolveCredentials`) from phase 2 — never a Soul's own token, because none is
ever requested or stored. The design keeps phase 1 and phase 2's conventions: Hono routes, Zod validation
of every request and every external response, Drizzle for D1, `errorBody()`/`jsonError()` JSON errors,
`shared/` as the one place response and parameter shapes live for both the Worker and the frontend, an
injectable `fetch`/`now`/budget `charge` for tests, and lean Zod schemas that name only the fields read.

## Verified facts and sources

All verified today (2026-12-05) specifically for this phase; phase 2's design already recorded the GitHub
rate-limit, installation-token, ETag and ScanClient facts this phase reuses unchanged — see
`.kiro/specs/02-graveyard/design.md` ("Verified facts and sources"). Not re-verified here; only new facts
needed for phase 3 are below.

- **Webhook delivery headers** — every delivery carries `X-GitHub-Hook-ID`, `X-GitHub-Event`,
  `X-GitHub-Delivery` (a GUID), `X-Hub-Signature` (SHA-1, legacy), `X-Hub-Signature-256` (HMAC-SHA256 hex
  digest of the raw request body, prefixed `sha256=`, present only when a secret is configured on the
  webhook), `User-Agent: GitHub-Hookshot/...`, `X-GitHub-Hook-Installation-Target-Type` and
  `X-GitHub-Hook-Installation-Target-ID`. Payloads are capped at 25 MB (Requirement 15.5's 1 MiB cap in
  this design is stricter, by choice). `sender` can be the placeholder `ghost` user when GitHub can't
  resolve an actor (e.g. some `check_run`/`check_suite` deliveries) — the design never keys off `sender`.
  https://docs.github.com/en/webhooks/webhook-events-and-payloads (Delivery headers section)
- **Validating webhook deliveries** — compute the HMAC-SHA256 hex digest of the *raw* body (never the
  parsed/re-serialized body) with the webhook secret, prefix `sha256=`, and compare against
  `X-Hub-Signature-256` in constant time (`crypto.subtle.verify` or `crypto.timingSafeEqual`, never `===`).
  The header is absent entirely when no secret is configured. GitHub publishes a fixed test vector:
  secret `It's a Secret to Everybody`, payload `Hello, World!`, expected signature
  `sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17e`. The Worker verifies with
  `crypto.subtle.importKey("raw", ..., {name:"HMAC", hash:"SHA-256"}, false, ["verify"])` then
  `crypto.subtle.verify(...)`, which runs in constant time and needs no manual byte comparison.
  https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries
- **Setup URL** — after a user installs (or, with "Redirect on update" on, updates) the App, GitHub
  redirects the browser to the configured Setup URL with `installation_id` and `setup_action` (`install`
  or `update`) as query parameters. GitHub's own docs warn: *"you should not rely on the validity of the
  installation_id parameter"* — a bad actor can hit the Setup URL with a spoofed id — so the handler must
  independently confirm ownership by calling the installations API with the App's own JWT, not by trusting
  the query value. This is exactly Requirement 17's design: `GET /app/installations/{id}` with the App_JWT,
  then compare the installation's account against the signed-in Soul server-side.
  https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/about-the-setup-url
  (community discussions confirm the `state` query parameter set on the installation URL is *not*
  reliably preserved through the Setup URL redirect on every GitHub flow — see
  https://github.com/orgs/community/discussions/61291 and discussions #53626, #171046 — so this design
  treats `state` as advisory only: it is read if present and valid, defaulting to `/graveyard` with no
  grave pre-opened when absent or invalid, matching Requirement 17.8's "ignore any other value" and never
  gating linking itself on it.)
- **Get an installation for the authenticated app** — `GET /app/installations/{installation_id}`, auth
  with a JWT (never an installation token), returns the installation including `account` (a Simple User,
  with `login`, `id`, `type`) and `app_slug`. 404 when the installation does not exist (e.g. it was
  deleted). No special permission beyond being the App itself.
  https://docs.github.com/en/rest/apps/apps#get-an-installation-for-the-authenticated-app
- **List pull requests** — `GET /repos/{owner}/{repo}/pulls?head=<user>:<branch>&state=all` filters by
  head user/org and branch in the exact `user:ref-name` format (case folding is not documented, so the
  design compares case-insensitively itself before trusting a match); `base` filters by base branch name;
  response items include `head.repo` (full Repository, so its owner/full_name can be checked),
  `merged_at` (string date-time or null — the authoritative "is it merged" signal), `created_at`, `state`
  (`open`/`closed`), and `body`/`body_text` depending on the `Accept` media type requested (default
  `application/vnd.github.raw+json` returns `body`, used here so the markdown body is available for
  `issue_triage` reference scanning without a second request).
  https://docs.github.com/en/rest/pulls/pulls#list-pull-requests
- **Compare two commits** — `GET /repos/{owner}/{repo}/compare/{basehead}` where `basehead` is
  `BASE...HEAD`; to compare a fork branch against the Upstream default branch in the same network, the
  format is `BASE...USERNAME:HEAD` (fork owner on the head side only — the design always compares
  `<upstream-default-branch>...<fork-owner>:<resurrect-branch>` against the Upstream repository). The
  response's `status` is one of `diverged | ahead | behind | identical` and `ahead_by`/`behind_by` give
  exact counts; `commits` lists only the commits on head not on base, in chronological order (used for
  `issue_triage`'s commit-message scan); without a paging parameter the list is capped at 250 commits.
  `status !== "identical"` together with `ahead_by > 0` is this design's Ahead_Of_Upstream test.
  https://docs.github.com/en/rest/commits/commits#compare-two-commits
- **List check runs for a Git reference** / **Get the combined status for a specific reference** — unchanged
  from phase 2 (`decideCiState` already combines both). This phase reuses `scan.getCheckRunsAndStatus`
  verbatim against the Fork's Branch_Head and, for Requirement 20's revived-fork check, against the Fork's
  default-branch head, with no new endpoint.
  https://docs.github.com/en/rest/checks/runs#list-check-runs-for-a-git-reference
  https://docs.github.com/en/rest/commits/statuses#get-the-combined-status-for-a-specific-reference
- **Get repository content** — `GET /repos/{owner}/{repo}/contents/{path}?ref=<branch>` reads a file at a
  specific ref (default: the repository's default branch when `ref` is omitted); phase 2's
  `scan.getFileContent` already supports an implicit ref via the request path only for the default branch,
  so this phase extends the scan client with an explicit `ref` parameter to read the manifest at the
  Resurrect_Branch's head instead of the Upstream's default branch.
  https://docs.github.com/en/rest/repos/contents#get-repository-content
- **List repository tags** / **List releases** — `GET /repos/{owner}/{repo}/tags` (name + commit sha, no
  dates — a second commit read is needed for the tag's date) and `GET /repos/{owner}/{repo}/releases`
  (each release has `draft`, `prerelease`, `created_at`, `published_at`, `tag_name`; published releases are
  visible to everyone, drafts only to users with push access — an installation token from the Owner's own
  installation on a Soul's fork would see drafts only if that fork is also within the App's installation,
  which this design does not assume, so draft releases are filtered defensively anyway per Requirement 20.3).
  https://docs.github.com/en/rest/releases/releases#list-releases
  https://docs.github.com/en/rest/repos/repos#list-repository-tags
- **Permissions required for GitHub Apps** — confirms the read endpoints this phase adds map to read-only
  permissions: `GET .../pulls` and `GET .../pulls/{n}` need "Pull requests: read"; `GET .../commits/{ref}/status`
  and `.../check-runs` need "Commit statuses: read" and "Checks: read" respectively (both already granted in
  phase 2); `GET .../compare/{basehead}` and `GET .../contents/{path}` need "Contents: read" (already
  granted); `GET .../releases` and `.../tags` fall under "Contents: read" (releases/tags are Git-adjacent
  metadata, not a separate permission). No endpoint this phase calls needs a write permission. The only new
  permission to add to the GitHub App's declared permissions is "Pull requests: read" (Checks and Commit
  statuses were already added in phase 2 for CI scoring, matching the brief's instruction to add them "in
  addition to the existing Metadata, Contents, Issues, Actions" — this design confirms Actions/Checks/Commit
  statuses were already present from phase 2, so the only net-new permission this phase needs is Pull
  requests: read).
  https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps
- **Cloudflare Workers subrequests** — confirmed unchanged from phase 2: 50 subrequests per invocation on
  the Free plan (fetch, KV, D1 each count; redirect hops count separately), 10,000 on Paid. D1 is explicitly
  included ("to Cloudflare services like R2, KV, or D1" counts as a subrequest).
  https://developers.cloudflare.com/workers/platform/limits/#subrequests
- **D1 limits** — confirmed: 50 queries per Worker invocation on Free (1,000 on Paid), but a single
  `db.batch()` call counts as **one** query against that limit regardless of how many statements it holds
  ("a batch containing 2,000 statements executes in a single Worker invocation"). This is why the
  Verification_Run writes every Claim/Claim_Event/Rising change for one Soul-and-Grave group in one
  `db.batch()`: it costs one subrequest no matter how many Claims are covered. Max 100 bound parameters per
  statement inside a batch, and max 100,000-byte SQL text per statement — both comfortably above this
  phase's per-statement needs (at most ~10 bound values per claim-event insert).
  https://developers.cloudflare.com/d1/platform/limits/
- **D1 `batch()` semantics** — runs every statement in one SQLite transaction; if any statement fails, none
  of the batch's changes commit. Statements execute in array order. This underlies Requirement 8.9's "write
  the Verdicts of one Soul and Grave in one D1 batch" and Requirement 1.9's cascade-on-delete guarantees
  (enforced by SQLite foreign keys with `ON DELETE CASCADE`, not by application code).
  https://developers.cloudflare.com/d1/worker-api/d1-database/#batch
- **`scheduled()` handler and multiple Cron Triggers** — `controller.cron` holds the exact cron expression
  string that fired the invocation (character-for-character), letting one `scheduled()` export dispatch to
  different logic per schedule, exactly as `worker/jobs/scheduled.ts` already structures things for the
  single existing schedule; adding a second `triggers.crons` entry requires no new export, only a `switch`
  on `controller.cron` inside the existing handler. Free plan allows 5 Cron Triggers per account (phase 2
  already verified this); 2 are used after this phase (`*/10 * * * *` for scanning,
  `5-55/10 * * * *` for the Verification_Poll).
  https://developers.cloudflare.com/workers/runtime-apis/handlers/scheduled/

## Architecture

### One Verification_Run, reused by three triggers

```mermaid
flowchart TB
    subgraph Triggers
      CMW["Check_My_Work\nPOST /quests/check"]
      Poll["Verification_Poll\ncron 5-55/10 * * * *"]
      WH["Webhook_Handler\nPOST /github/webhook"]
    end
    CMW --> VR
    Poll --> VR
    WH -->|ctx.waitUntil, budget allowing| VR
    VR["Verification_Run\n(one Soul, one Grave)"]
    VR --> Fork["resolve Fork\n(scan.getRepo or stored)"]
    VR --> Branch["read Branch_Head,\ncompare, manifest\n(shared across verifiers)"]
    Branch --> V1["ci_green verifier"]
    Branch --> V2["dependency_bump verifier"]
    Branch --> V3["vulnerability_fix verifier\n(+ OSV batch)"]
    Branch --> V4["issue_triage verifier"]
    V1 & V2 & V3 & V4 --> Ship["Ship_State + Rising decision"]
    Ship --> Write["one db.batch():\nclaims, claim_events, risings"]
```

The Verification_Run is one function, `runVerification(deps, { soulId, graveId })`, called identically by
all three triggers with the same `GithubAccess` shape `openGithub()` already provides (scan client,
registry client, shared `Budget`, `db`). It:

1. Loads the Soul's Claims on the Grave plus their Quests (one `db` read).
2. Resolves the Fork (Requirement 6): reuses the stored Fork if present and not marked stale, otherwise
   calls `scan.getRepo({ owner: soulLogin, name: upstreamName })` and accepts it only when `fork === true`
   and `parent.full_name` matches the Upstream, case-insensitively.
3. If a Fork is known: reads the Branch_Head of `resurrect/<name>` (one `GET /repos/{fork}/commits?per_page=1`
   call is wasteful; instead the compare call below gives the head SHA for free as `commits[-1].sha when
   ahead_by > 0`, so this design reads only the **compare** result, not a separate branch lookup) and the
   comparison `<upstreamDefault>...<forkOwner>:<branch>` against the Upstream (Requirement 8.3, 8.8's
   "Ahead_Of_Upstream" check, and Requirement 12.5's commit-message source, all from one request).
4. Reads the manifest at `manifestPath` on the Resurrect_Branch head once (`scan.getFileContent` extended
   with a `ref` parameter), shared by `dependency_bump` and `vulnerability_fix`.
5. Runs each Quest_Type's Verifier that has an `in_progress` Claim, as a pure function of the data gathered
   above (plus one OSV.dev batch call for `vulnerability_fix` when needed).
6. Computes the Ship_State (Requirement 18) and decides whether to record a Rising (Requirements 19–20),
   reading pull requests, and — only when every Claim is verified and no Rising exists yet — releases/tags
   and the Fork default-branch CI state.
7. Writes every change (Claim status/verifiedAt/sha, new Claim_Events, Rising, `lastCheckAt`/`due` flags)
   in one `db.batch()`.

This mirrors phase 2's `scoreCandidate`: one function, one write, nothing partial on failure, an injected
`now`/`fetch`/budget for tests, and typed outcomes (`"ok" | "incomplete" | "unavailable" | "rate_limited"`)
instead of throwing.

### Why generation, verification and polling share one Subrequest_Budget shape

Exactly as `worker/jobs/budget.ts` already works: `createBudget(WEIGHTS.subrequestBudget, reserve)`,
`tryCharge`/`canSpend`/`spend`. Quest generation and a Check_My_Work run each get their own budget (one
HTTP invocation = one budget, like `openGithub`). The Verification_Poll gets one budget per cron
invocation and spends it across as many Soul-and-Grave groups as fit, stopping before the next group would
risk going over — the same "stop early, leave the rest for next run" shape as `runScan`.

### GitHub client extensions, not a new client

`worker/github/scan-client.ts` gains three methods rather than a parallel client, keeping ETag caching,
budget charging and rate-limit bookkeeping in one place:

- `getFileContent(ref, path, { branch? })` — extended to accept an optional `branch`/ref so the manifest
  can be read at the Resurrect_Branch head, not only the Upstream default branch. (Internally this calls
  the Contents API with `?ref=<branch>`; the existing call site in `routes/graves.ts` passes no `branch`
  and keeps reading the default branch, unaffected.)
- `compareCommits(ref, base, headRef)` — `GET /repos/{owner}/{repo}/compare/{base}...{headRef}`, returning
  `{ status, aheadBy, commits: { sha, message }[] }`. `headRef` is `<forkOwner>:<branch>` when the Fork
  differs from the Upstream (the typical case: every Resurrect_Branch lives in a fork).
- `getPullRequests(ref, { head, state })` — `GET /repos/{owner}/{repo}/pulls?head=...&state=all`, returning
  the lean fields Requirement 18 needs: `number`, `htmlUrl`, `state`, `mergedAt`, `createdAt`, `body`,
  `headRepoFullName`, `baseRef`.
- `getReleasesAndTags(ref)` — two calls (`/releases`, `/tags`) used only by the revived-fork check
  (Requirement 20), and only when every Claim is already verified and no Rising exists, so the cost is
  paid at most once per Soul-and-Grave.

`worker/github/registry-client.ts` gains `queryOsvBatch` returning advisory ids per query (Requirement
11.6), not just the boolean the scanner uses; the scanner's existing call site maps the new return shape
back to a boolean so phase 2 behavior is unchanged.

### Webhooks: verify first, act later, never block the response

```mermaid
sequenceDiagram
    participant GH as GitHub
    participant WH as Webhook_Handler
    participant DB as D1
    GH->>WH: POST /api/github/webhook (raw body, X-Hub-Signature-256)
    WH->>WH: read raw body, size check (<=1 MiB)
    WH->>WH: HMAC-SHA256(body, secret), constant-time compare
    alt signature invalid or secret missing
      WH-->>GH: 401 / 503
    else signature valid
      WH->>DB: insert webhook_deliveries (unique Delivery_Id)
      alt already seen
        WH-->>GH: 200 (no-op)
      else new delivery
        WH->>DB: mark matching Claims due
        WH-->>GH: 2xx (response sent)
        WH->>WH: ctx.waitUntil(one Verification_Run, budget allowing)
      end
    end
```

Signature verification happens on the raw `ArrayBuffer`/text of the body before any `JSON.parse`, per the
"Validating webhook deliveries" guidance above; Hono's `c.req.text()` gives the raw body, and the parsed
JSON is produced only after the signature passes. `crypto.subtle.verify` with an HMAC `CryptoKey` performs
the constant-time comparison directly, so the design needs no manual timing-safe compare function.

### Setup URL: the installation_id is never trusted by itself

Per the verified fact above, the handler always re-asks GitHub (with the App's own JWT, via
`worker/github/app-client.ts`'s existing `signAppJwt`) who owns the installation, and only links it when
that account is a `User` whose id matches the signed-in Soul's `github_id`. The query's `installation_id`
is used only as a lookup key into that confirming call, never written to the database before confirmation.

### Frontend: states, not booleans

The Panel's quest area becomes a small state machine driven by `getQuests()`'s response, mirroring the
existing `loading | loaded | failed` shape of `useGraveDetails`:

```mermaid
stateDiagram-v2
    [*] --> loading
    loading --> loaded
    loading --> failed
    loaded --> loaded: poll / focus refresh
    state loaded {
      [*] --> rows
      rows --> busyChecking: Check my work
      busyChecking --> rows
    }
```

Each quest row is independently one of `unclaimed | claiming | in_progress | verified`; the Ship_State is
one of `locked | ready | waiting | merged | fork_risen`, taken verbatim from the API response, never
computed in the browser (Requirement 30.7 forbids a client-side rising).

## Components and Interfaces

### New Worker modules

```
worker/
  jobs/
    quest-generator.ts   — generateQuests(deps, grave) -> Quest[] (pure selection, I/O via deps)
    verify.ts            — runVerification(deps, {soulId, graveId}) -> RunOutcome
    verify-poll.ts        — runVerificationPoll(env, options) -> PollSummary (cron)
    ship-state.ts          — pure: computeShipState(claims, pr, rising) -> ShipState
    rising.ts               — pure: decideRising(facts) -> RisingDecision
    verifiers/
      ci-green.ts
      dependency-bump.ts
      vulnerability-fix.ts
      issue-triage.ts
      reference-parser.ts  — pure: referencedIssues(text, repoFullName) -> Set<number>
  routes/
    quests.ts              — GET /graves/:id/quests, POST .../claim, POST .../quests/check
    progress.ts             — GET /api/me/progress
    github-setup.ts          — GET /api/github/setup
    webhook.ts                — POST /api/github/webhook
  github/
    scan-client.ts (extended) — getFileContent(ref,{branch}), compareCommits, getPullRequests, getReleasesAndTags
    registry-client.ts (extended) — queryOsvBatch returns advisory ids
    webhook-signature.ts        — pure: verifySignature(body, secret, header) -> boolean; sign(body, secret) -> string
  lib/
    webhook-events.ts          — Zod payload schemas naming only read fields, per event type
  db/schema.ts (extended)      — quests, claims, claimEvents, risings, installationLinks, webhookDeliveries
```

### Quest_Generator (`worker/jobs/quest-generator.ts`)

```ts
export type QuestParams =
  | { type: "ci_green" }
  | { type: "dependency_bump"; package: string; ecosystem: "npm" | "pypi"; targetVersion: string | null; allowRemoval: boolean }
  | { type: "vulnerability_fix"; package: string; ecosystem: "npm" | "pypi"; advisoryId: string; declaredVersion: string }
  | { type: "issue_triage"; issueNumbers: number[] }; // 1..3, sorted ascending

export type GeneratedQuest = { identity: string; params: QuestParams; title: string; summary: string; file: string | null; xp: 24 };

/** Pure selection given already-fetched inputs; the caller (generateQuests) does the fetching. */
export function selectQuests(input: {
  ciState: "failing" | "none" | "passing";
  dependencies: Array<{ name: string; ecosystem: "npm" | "pypi"; declaredMajor: number | null; latestMajor: number | null; deprecated: boolean; exactVersion: string | null }>;
  osvAdvisoriesByExactVersionDep: Map<string, string[]>; // key: `${name}@${exactVersion}`
  staleIssues: Array<{ number: number; createdAt: Date }>; // already filtered: open, not a PR, age>=30d, comments===0
}): GeneratedQuest[];

/** I/O orchestration: reads the manifest/issues once, calls selectQuests, caps at 4, stores + caches. */
export async function generateQuests(deps: VerifyDeps, grave: GraveRow): Promise<GenerateOutcome>;

/** Regeneration merge rule (pure): keeps every claimed quest unchanged; fills remaining slots from
 *  freshly generated unclaimed quests in priority order ci_green, vulnerability_fix, dependency_bump,
 *  issue_triage, until 4 total. */
export function mergeQuests(existing: Array<{ identity: string; claimed: boolean; params: QuestParams }>, fresh: GeneratedQuest[]): GeneratedQuest[] & { kept: string[] };
```

`Quest_Identity` strings: `ci_green`, `dependency_bump:<package>`, `vulnerability_fix:<package>:<advisoryId>`,
`issue_triage:<sorted-issue-numbers-joined-by-comma>`. Title/summary text is built once, from the same
table used by `GET /quests` so stored and served text never diverges:

| Quest_Type | Title | Summary |
|---|---|---|
| `ci_green` | "Fix the failing build" | "Get the check runs on `resurrect/<name>` passing." |
| `dependency_bump` (outdated) | "Bump `<package>` to `<version>`" | "`<package>` is behind. Update it to `<version>` or later." |
| `dependency_bump` (deprecated) | "Replace `<package>`" | "`<package>` is deprecated. Remove it or swap it for a replacement." |
| `vulnerability_fix` | "Patch `<package>` (`<advisoryId>`)" | "`<package>` at `<declaredVersion>` has a known advisory. Upgrade past it." |
| `issue_triage` | "Answer the stale issues" | "Reference `#<n1>`, `#<n2>`, `#<n3>` in your commits or pull request." |

### Verifiers (`worker/jobs/verifiers/*.ts`)

Every Verifier has the identical pure shape, taking only data the Verification_Run already fetched:

```ts
export type Verdict = { outcome: "passed" | "failed" | "pending"; lines: string[] }; // lines: Claim_Event text, <=200 chars each

export function verifyCiGreen(input: { checkRuns: { conclusion: string | null }[]; status: { state: string; totalCount?: number } }): Verdict;

export function verifyDependencyBump(input: {
  manifestText: string | null; // null = file missing
  ecosystem: "npm" | "pypi";
  package: string;
  targetVersion: string | null; // null means removal-only
  allowRemoval: boolean;
}): Verdict;

export function verifyVulnerabilityFix(input: {
  manifestText: string | null;
  ecosystem: "npm" | "pypi";
  package: string;
  advisoryIds: string[] | null; // null = package no longer declared, verifier never called OSV
}): Verdict;

export function verifyIssueTriage(input: {
  issueNumbers: number[];
  prBody: string | null;
  commitMessages: string[];
  upstream: { owner: string; name: string };
}): Verdict;
```

`verifyCiGreen` reuses `decideCiState`'s exact classification from phase 2 (success/neutral/skipped count
as succeeded, `action_required` etc. count as failed, empty counts as failed, queued/in_progress/pending
with nothing failed counts as pending) rather than re-deriving the rule — it is passed the raw check-run
conclusions and status state and calls the existing exported function.

`verifyDependencyBump` and `verifyVulnerabilityFix` reuse `parsePackageJson` / `parseRequirementsTxt` /
`parsePyprojectDependencies` and `lowestNpmVersion`/`pickExactVersion`-style comparison from
`worker/jobs/manifest-parser.ts` (extended with a `satisfiesAtLeast(lowestAdmitted, target)` triple
comparator, exported for the property tests below) rather than re-parsing manifests with new logic.

`verifyIssueTriage` uses a new pure `referencedIssues(text, repoFullName)` in `reference-parser.ts`:

```ts
/** Issue numbers referenced in `text` for `repoFullName` ("owner/name"). Recognizes bare "#N", the
 *  keyword forms (Fixes/Closes/Resolves, case-insensitive, singular or plural/past), and
 *  "owner/name#N" only when owner/name matches repoFullName case-insensitively. A longer digit run
 *  ("#123" inside "#1234") never matches a shorter number, and a cross-repo "other/repo#N" is ignored
 *  even when N matches. */
export function referencedIssues(text: string, repoFullName: string): Set<number>;
```

### Verification_Run (`worker/jobs/verify.ts`)

```ts
export type RunOutcome =
  | { outcome: "ok"; shipState: ShipState }
  | { outcome: "incomplete"; shipState: ShipState } // budget ran out mid-way (R8.10)
  | { outcome: "unavailable" } // network/http/shape failure (R8.12), no Claim changed
  | { outcome: "rate_limited" }; // R8.11, no Claim changed

export async function runVerification(deps: VerifyDeps, target: { soulId: number; graveId: string }, options: { force?: boolean }): Promise<RunOutcome>;
```

`options.force` is set only by Check_My_Work (Requirement 7.5: always append lines, even when unchanged).
`VerifyDeps` is the same shape as phase 2's `ScoreDeps` family: `{ db, scan, registry, budget, now }`.

### Ship_State and Rising decisions (pure, `ship-state.ts` / `rising.ts`)

```ts
export type ShipState = "locked" | "ready" | "waiting" | "merged" | "fork_risen";

export function computeShipState(input: {
  claimStatuses: Array<"in_progress" | "verified">; // empty array => no claims
  pullRequest: { state: "open" | "closed" | "merged" } | null;
  rising: { kind: "merged" | "fork" } | null;
}): ShipState;

export type RisingDecision =
  | { record: false }
  | { record: true; kind: "merged"; pr: { number: number; url: string } }
  | { record: true; kind: "fork" };

export function decideRising(input: {
  allClaimsVerified: boolean;
  hasAtLeastOneClaim: boolean;
  existingRising: { kind: "merged" | "fork" } | null;
  pullRequest: { mergedAt: Date | null } | null;
  forkDefaultBranchCi: "failing" | "none" | "passing" | null; // null = not checked (not needed yet)
  forkHasQualifyingReleaseOrTag: boolean; // release/tag after first-claim time, non-draft
  resurrectBranchContainedInForkDefault: boolean;
}): RisingDecision;
```

### API routes

All new routes live under `/api` via the existing `createApp()` composition in `worker/index.ts`, added
alongside `me`/`bury`/`gravesRoutes`/`admin` in the same order rule the bury route already documents
(more specific paths registered before a route that could shadow them).

```
GET  /api/graves/:id/quests
POST /api/graves/:id/quests/:questId/claim      (requireSoul)
POST /api/graves/:id/quests/check               (requireSoul)
GET  /api/me/progress                            (requireSoul)
GET  /api/github/setup
POST /api/github/webhook
```

`GET /api/graves/:id/quests` — public body (no session) built with `QuestsPublicResponseSchema`; with a
valid session, extended fields are added via `QuestsSignedInResponseSchema` (a superset, so the frontend
can always parse with the richer schema and treat the signed-in-only fields as optional). `Cache-Control:
no-store` always (the body is per-session even when it happens to omit Soul fields, since a signed-out
visitor and a signed-in Soul hit the same path).

`POST /.../claim` — body `{ fork?: "<owner>/<name>" }` validated by `ClaimBodySchema` (optional). Returns
201 (new Claim) or 200 (existing Claim), both with the same `ClaimSchema` body.

`POST /.../quests/check` — no body. Applies the Throttle_Window (30 s per Soul, stored in D1 on `users` as
a new nullable `lastCheckAt` column — simplest fit with the existing `users` row, avoiding a new
single-row-per-soul table). Runs `runVerification(..., { force: true })` over the Soul's Claims on that
Grave and returns the same shape as `GET /quests` plus `complete: boolean`.

`GET /api/me/progress` — `requireSoul`, `Cache-Control: no-store`, returns verified Claims and Risings
plus the `midnight` boolean.

`GET /api/github/setup` — query `installation_id` (required, positive integer), `setup_action` (ignored:
both `install` and `update` are handled identically, since "Redirect on update" is not enabled per
product.md's read-only/no-OAuth stance, but the handler tolerates it being present), `state` (optional,
validated against `GRAVE_ID_PATTERN`). Requires a valid session (Requirement 17.4: redirects to sign-in
with the full setup address as the return path when signed out, so the link completes after sign-in
exactly like the existing `validateReturnPath`/`startSignIn` flow — the setup path is added to
`STATIC_PATHS`-equivalent validation in `return-path.ts` as a new allowed prefix `/api/github/setup?`, kept
server-side only since it is never a frontend scene path).

`POST /api/github/webhook` — no `requireSoul` (Requirement 24.5: protected by signature, not cookies/origin).
Reads the raw body via `c.req.text()` before any parsing; `originAllowed` is explicitly not applied here.

### Frontend data layer

```
src/lib/api/quests.ts
  getQuests(graveId): Promise<QuestsResponse>
  claimQuest(graveId, questId, fork?): Promise<Claim>
  checkMyWork(graveId): Promise<QuestsResponse & { complete: boolean }>   // throws ApiError with retryAfterSeconds on 429
  getProgress(): Promise<Progress>

src/lib/progress.ts (rewritten, same exported names where used elsewhere)
  useProgress(): ProgressState            // was in-memory; now backed by getProgress() + quest/claim responses
  earnedPerks(state): PerkId[]            // same six rules, reading from server data
  questsFixed(state): number
  // toggleQuest and resurrect removed; nothing in the browser can mark a Claim verified or a Grave risen.
```

`shared/quests.ts` (new) holds every Zod schema both sides import: `QuestSchema`, `ClaimSchema`,
`ClaimEventSchema`, `ShipStateSchema`, `QuestsPublicResponseSchema`, `QuestsSignedInResponseSchema`,
`ClaimBodySchema`, `ProgressResponseSchema`. `shared/grave.ts`'s `GraveSummarySchema` gains `risen:
z.boolean()` and `GraveListResponseSchema`'s `totals` already has `risen` (phase 2 already defined the
field name; this phase makes it real instead of hard-coded `0`). The Test_Command table moves from
`src/lib/quest-derive.ts` into `shared/test-command.ts` (`testCommandFor(language)`), imported by both the
Worker (quest title/summary building needs no command, but the API response's `testCommand` field does)
and the frontend's remaining tree/file-list derivation.

## Data Models

### New tables (Drizzle, `worker/db/schema.ts`)

```ts
export const quests = sqliteTable(
  "quests",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    graveId: text("grave_id").notNull().references(() => graves.id, { onDelete: "cascade" }),
    type: text("type").notNull(), // ci_green | dependency_bump | vulnerability_fix | issue_triage
    identity: text("identity").notNull(), // Quest_Identity, unique per grave
    params: text("params").notNull(), // JSON text, shared/quests.ts QuestParamsSchema
    xp: integer("xp").notNull().default(24),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [uniqueIndex("quests_grave_identity_unique").on(t.graveId, t.identity), index("quests_grave").on(t.graveId)],
);

export const claims = sqliteTable(
  "claims",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    questId: integer("quest_id").notNull().references(() => quests.id, { onDelete: "cascade" }),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    status: text("status").notNull(), // in_progress | verified
    forkOwner: text("fork_owner"),
    forkName: text("fork_name"),
    claimedAt: integer("claimed_at", { mode: "timestamp" }).notNull(),
    lastCheckAt: integer("last_check_at", { mode: "timestamp" }),
    verifiedAt: integer("verified_at", { mode: "timestamp" }),
    verifiedSha: text("verified_sha"),
    due: integer("due", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [
    uniqueIndex("claims_quest_user_unique").on(t.questId, t.userId),
    index("claims_user_status").on(t.userId, t.status),
    index("claims_due").on(t.due, t.lastCheckAt),
  ],
);

export const claimEvents = sqliteTable(
  "claim_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    claimId: integer("claim_id").notNull().references(() => claims.id, { onDelete: "cascade" }),
    at: integer("at", { mode: "timestamp" }).notNull(),
    kind: text("kind").notNull(), // command | pass | fail | info
    text: text("text").notNull(), // <=200 chars, enforced in code, not SQL
  },
  (t) => [index("claim_events_claim_at").on(t.claimId, t.at)],
);

export const risings = sqliteTable(
  "risings",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    graveId: text("grave_id").notNull().references(() => graves.id, { onDelete: "cascade" }),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // merged | fork
    prNumber: integer("pr_number"),
    prUrl: text("pr_url"),
    tierAtRising: text("tier_at_rising").notNull(), // whisper | restless | poltergeist | banshee
    risenAt: integer("risen_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [uniqueIndex("risings_grave_user_unique").on(t.graveId, t.userId), index("risings_grave").on(t.graveId)],
);

export const installationLinks = sqliteTable("installation_links", {
  installationId: integer("installation_id").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  accountLogin: text("account_login").notNull(),
  linkedAt: integer("linked_at", { mode: "timestamp" }).notNull(),
});

export const webhookDeliveries = sqliteTable(
  "webhook_deliveries",
  {
    id: text("id").primaryKey(), // X-GitHub-Delivery GUID
    receivedAt: integer("received_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [index("webhook_deliveries_received_at").on(t.receivedAt)],
);
```

`users` gains one nullable column, `lastCheckAt` (`integer("last_check_at", {mode:"timestamp"})`), for the
Throttle_Window — the smallest change that avoids a new one-row-per-soul table, since no other field is
needed alongside it.

### Migration `0002_quests.sql`

Generated by `drizzle-kit generate` from the schema above, then hand-edited (as `0001_graves.sql` was) to
add CHECK constraints drizzle-kit cannot emit:

```sql
ALTER TABLE `users` ADD `last_check_at` integer;
--> statement-breakpoint
CREATE TABLE `quests` ( ... );
--> statement-breakpoint
CREATE UNIQUE INDEX `quests_grave_identity_unique` ON `quests` (`grave_id`,`identity`);
--> statement-breakpoint
CREATE INDEX `quests_grave` ON `quests` (`grave_id`);
--> statement-breakpoint
ALTER TABLE `quests` ADD CONSTRAINT `quests_type_values`
  CHECK (`type` IN ('ci_green','dependency_bump','vulnerability_fix','issue_triage'));
--> statement-breakpoint
CREATE TABLE `claims` ( ... );
--> statement-breakpoint
CREATE UNIQUE INDEX `claims_quest_user_unique` ON `claims` (`quest_id`,`user_id`);
--> statement-breakpoint
CREATE INDEX `claims_user_status` ON `claims` (`user_id`,`status`);
--> statement-breakpoint
CREATE INDEX `claims_due` ON `claims` (`due`,`last_check_at`);
--> statement-breakpoint
ALTER TABLE `claims` ADD CONSTRAINT `claims_status_values` CHECK (`status` IN ('in_progress','verified'));
--> statement-breakpoint
CREATE TABLE `claim_events` ( ... ON DELETE CASCADE ... );
--> statement-breakpoint
CREATE INDEX `claim_events_claim_at` ON `claim_events` (`claim_id`,`at`);
--> statement-breakpoint
ALTER TABLE `claim_events` ADD CONSTRAINT `claim_events_kind_values`
  CHECK (`kind` IN ('command','pass','fail','info'));
--> statement-breakpoint
CREATE TABLE `risings` ( ... );
--> statement-breakpoint
CREATE UNIQUE INDEX `risings_grave_user_unique` ON `risings` (`grave_id`,`user_id`);
--> statement-breakpoint
CREATE INDEX `risings_grave` ON `risings` (`grave_id`);
--> statement-breakpoint
ALTER TABLE `risings` ADD CONSTRAINT `risings_kind_values` CHECK (`kind` IN ('merged','fork'));
--> statement-breakpoint
CREATE TABLE `installation_links` ( ... );
--> statement-breakpoint
CREATE TABLE `webhook_deliveries` ( ... );
--> statement-breakpoint
CREATE INDEX `webhook_deliveries_received_at` ON `webhook_deliveries` (`received_at`);
```

Numbered `0002_quests` in `migrations/meta/_journal.json`, following `0000_init`/`0001_graves`. SQLite's
`ALTER TABLE ... ADD CONSTRAINT ... CHECK` is not real SQLite syntax for adding a CHECK after table
creation; as `0001_graves.sql` did, every CHECK is written inline in the `CREATE TABLE` statement itself
(drizzle-kit emits the table first, and the hand-edit inserts the CHECK into the column list before
generation is accepted — this design follows the same hand-edit step the phase 2 migration already used,
not a separate `ALTER`).

Requirement 1.9 (deleting a Soul cascades Claims, Risings, Installation_Links) and Requirement 1.4
(deleting a Claim cascades its Claim_Events) are both satisfied by the `ON DELETE CASCADE` foreign keys
above — no application-level delete logic is needed; phase 2's `graves.buriedByUserId` uses `SET NULL`
deliberately (a grave outlives its buryer) while `claims.userId`/`risings.userId` use `CASCADE`
deliberately (a Claim/Rising has no meaning without its Soul). Requirement 1.10 (phase 1/2 tables
untouched) holds because the migration only adds the `users.last_check_at` column and new tables; no
existing column, index or CHECK is dropped or altered.

### Shared response shapes (`shared/quests.ts`)

```ts
export const QuestParamsSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ci_green") }),
  z.object({ type: z.literal("dependency_bump"), package: z.string(), ecosystem: z.enum(["npm", "pypi"]), targetVersion: z.string().nullable(), allowRemoval: z.boolean() }),
  z.object({ type: z.literal("vulnerability_fix"), package: z.string(), ecosystem: z.enum(["npm", "pypi"]), advisoryId: z.string(), declaredVersion: z.string() }),
  z.object({ type: z.literal("issue_triage"), issueNumbers: z.array(z.number().int().positive()).min(1).max(3) }),
]);

export const QuestSchema = z.object({
  id: z.number().int(),
  type: QuestParamsSchema.shape.type extends never ? never : z.enum(["ci_green", "dependency_bump", "vulnerability_fix", "issue_triage"]),
  title: z.string(),
  summary: z.string(),
  file: z.string().nullable(),
  testCommand: z.string(),
  xp: z.literal(24),
  params: QuestParamsSchema,
});

export const ShipStateSchema = z.enum(["locked", "ready", "waiting", "merged", "fork_risen"]);

export const ClaimSchema = z.object({
  questId: z.number().int(),
  status: z.enum(["in_progress", "verified"]),
  claimedAt: z.string(), // ISO
  verifiedAt: z.string().nullable(),
  lastCheckAt: z.string().nullable(),
});

export const ClaimEventSchema = z.object({ claimId: z.number().int(), at: z.string(), kind: z.enum(["command", "pass", "fail", "info"]), text: z.string().max(200) });

export const QuestsPublicResponseSchema = z.object({
  quests: z.array(QuestSchema),
  upstream: z.object({ owner: z.string(), name: z.string() }),
  branch: z.string(),
  defaultBranch: z.string(),
  risen: z.boolean(),
});

export const QuestsSignedInResponseSchema = QuestsPublicResponseSchema.extend({
  claims: z.array(ClaimSchema),
  fork: z.object({ owner: z.string(), name: z.string() }).nullable(),
  pullRequest: z.object({ number: z.number().int(), url: z.string(), state: z.enum(["open", "closed", "merged"]) }).nullable(),
  shipState: ShipStateSchema,
  compareUrl: z.string().nullable(),
  rising: z.object({ kind: z.enum(["merged", "fork"]), tier: z.string(), at: z.string() }).nullable(),
  installUrl: z.string().nullable(),
  events: z.array(ClaimEventSchema),
});

export const ClaimBodySchema = z.object({ fork: z.string().regex(/^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/).optional() });

export const ProgressResponseSchema = z.object({
  claims: z.array(z.object({ graveId: z.string(), questId: z.number().int(), xp: z.number().int(), verifiedAt: z.string() })),
  risings: z.array(z.object({ graveId: z.string(), kind: z.enum(["merged", "fork"]), tier: z.string(), at: z.string() })),
  midnight: z.boolean(),
});
```

Every stored column not named above (Soul id in a Claim response, installation id, the raw fork-lookup
"stale" flag, `due`, raw GitHub payload text) never reaches a response, because every route builds its
body by calling `Schema.parse(...)` on a plain object the route constructs field-by-field from the DB
rows — the same discipline `lib/grave-view.ts`'s `toSummary`/`toDetails` already use.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a
system — essentially, a formal statement about what the system should do. Properties serve as the bridge
between human-readable specifications and machine-verifiable correctness guarantees.*

### Redundancy reflection

Before finalizing, the properties below were checked for overlap:

- The `ci_green` classification property and the general "Verifier is a pure function of its inputs"
  criterion (9.6) are the same property stated once: determinism is tested implicitly by asserting the
  same output for the same generated input twice, folded into Property 3 rather than a separate property.
- The dependency-bump "satisfies target" property and the metamorphic "raising the lower bound never
  flips passed→failed" property (10.9) are related but distinct: the first is a direct correctness
  statement, the second is a robustness statement about monotonicity. Both are kept, since the second does
  not follow mechanically from the first without also fixing the comparator's transitivity, which is worth
  checking independently.
- Requirement 4.7's round-trip and Requirement 22.8's round-trip are the same *shape* of property (JSON
  round-trip through a Shared_Schema) applied to two different schemas (`QuestParamsSchema` vs the full
  response schemas). Kept as two properties because they exercise different schemas and different parts of
  the code (quest storage vs. API response building), matching how phase 2 kept its cursor round-trip
  (Property 9) and details-shape round-trip (Property 12) separate despite both being "JSON round-trip"
  properties.
- The fork-acceptance predicate (Requirement 6) and the Ship_State exhaustiveness property (Requirement
  18.10) are independent pure functions over disjoint input spaces; no overlap.
- The webhook signature round-trip (15.11) and the reference-parser invariant (12.6) are both
  "round-trip/invariant" properties but over unrelated domains (HMAC bytes vs. issue-reference text); both
  kept.
- Quest selection (Property 1) and quest regeneration merge (Property 2) look similar but test different
  functions: selection decides *which* quests exist from signals; merge decides which *survive*
  regeneration given a prior list plus claims. Kept separate, as in the example given in the workflow
  guidance for "same action across different preconditions" collapsing only when the invariant is
  literally the same statement — here the preconditions and the function under test differ.

### Property 1: Quest selection never exceeds the cap or an unlisted type

*For any* combination of CI state, a list of dependencies (name, declared major version, latest major
version, deprecated flag, exact pinned version), an OSV advisory map, and a list of stale issues, the
Quest_Generator's selection SHALL produce at most 4 quests, SHALL produce at most one quest of each
Quest_Type, SHALL produce no Quest_Type other than `ci_green`, `dependency_bump`, `vulnerability_fix` or
`issue_triage`, and, when it produces a `dependency_bump` quest among several qualifying dependencies,
SHALL choose the dependency with the largest difference between latest and declared major version,
breaking ties by ascending package name; when it produces an `issue_triage` quest among several qualifying
issues, SHALL choose up to 3 of the oldest by creation date.

**Validates: Requirements 2.2, 2.4, 2.5, 2.6, 2.7, 2.9, 2.10**

### Property 2: Regeneration keeps every claimed quest and fills by priority order

*For any* existing quest list (each entry marked claimed or unclaimed, with its stored parameters) and any
freshly generated unclaimed-candidate quest list, merging them SHALL keep every claimed quest with its
parameters unchanged, SHALL keep an unclaimed quest only when its Quest_Identity appears again in the
fresh list, SHALL add new quests only in the order `ci_green`, `vulnerability_fix`, `dependency_bump`,
`issue_triage` when the combined total would exceed 4, and SHALL never produce more than 4 quests in
total.

**Validates: Requirements 3.4, 3.5, 3.6**

### Property 3: Verifiers are pure, deterministic classifiers over their inputs

*For any* set of check-run conclusions and a commit-status state, the `ci_green` verifier's outcome SHALL
be `failed` whenever at least one entry is a recognized failing conclusion or state, else `pending` when
any entry is queued, in-progress or pending and none has failed, else `failed` when there is no check run
and no commit status at all, else `passed`; and calling the verifier twice with the same input SHALL
always produce the same outcome.

**Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.5, 9.6**

### Property 4: Dependency-bump verdict matches the lowest-admitted-version comparison

*For any* manifest text, package name, and target version, the `dependency_bump` verifier SHALL return
`passed` exactly when the manifest declares the package with a lowest admitted version at least the
target version, or when the package is no longer declared and removal is allowed; SHALL return `failed`
naming the still-declared version when the lowest admitted version is below the target or there is no
lower bound; and SHALL return `failed` naming the missing file when the manifest file does not exist.

**Validates: Requirements 10.2, 10.3, 10.4, 10.5, 10.6, 10.7**

### Property 5: Raising a manifest's declared lower bound never turns a passed dependency-bump verdict into failed (metamorphic)

*For any* manifest text, package, and target version for which the verifier returns `passed`, replacing
the package's declared version specifier with one whose lowest admitted version is equal or higher SHALL
NOT change the verdict to `failed`.

**Validates: Requirements 10.9**

### Property 6: Manifest parsers never throw and only return well-formed dependency entries

*For all* strings given to `parsePackageJson`, `parseRequirementsTxt` or `parsePyprojectDependencies`, the
parser SHALL return without throwing, and every returned dependency's name SHALL be a non-empty string.

**Validates: Requirements 10.10**

### Property 7: Vulnerability-fix verdict matches the OSV advisory presence for the declared version

*For any* manifest state (package declared with a pinned version, declared with no lower bound, or not
declared) and any list of OSV advisory ids for that version, the `vulnerability_fix` verifier SHALL return
`passed` when the package is not declared or the advisory list is empty, SHALL return `failed` naming up
to 3 advisory ids when the list is non-empty, and SHALL return `failed` saying the version must be pinned
when the package is declared with no lower bound.

**Validates: Requirements 11.2, 11.3, 11.4, 11.5**

### Property 8: The issue-reference parser never throws and always finds a direct reference, never a cross-repository one

*For any* text and any issue number, embedding `#<number>` in the text SHALL cause the parser to include
that number in the returned set for the Quest's own repository; embedding `<other-owner>/<other-repo>#<number>`
for a different repository SHALL NOT cause that number to be included; and the parser SHALL return without
throwing for any input text.

**Validates: Requirements 12.2, 12.3, 12.6**

### Property 9: Quest parameters round-trip through their stored JSON text

*For all* valid `QuestParams` objects, serializing to the stored JSON text and parsing it back with the
Shared_Schema SHALL produce an object equal to the original.

**Validates: Requirements 4.7**

### Property 10: The claim-event text truncation never exceeds 200 characters and is the identity function below that length

*For all* strings, truncating to the Claim_Event limit SHALL produce a string of at most 200 characters,
and SHALL leave a string of 200 characters or fewer unchanged.

**Validates: Requirements 7.3**

### Property 11: A webhook signature verifies only against the exact body and secret that produced it

*For all* byte strings used as a request body and all byte strings used as a secret, the signature
produced by signing the body with the secret SHALL verify as valid against that same body and secret, and
SHALL verify as invalid after changing a single byte of the body, the signature, or the secret.

**Validates: Requirements 15.11**

### Property 12: The Ship_State function is total and never regresses out of a risen state

*For any* set of Claim statuses, any pull-request state (none, open, closed, merged), and any existing
Rising kind, `computeShipState` SHALL return exactly one of `locked`, `ready`, `waiting`, `merged` or
`fork_risen`, and, when the current Rising kind is `merged` or `fork`, changing an `in_progress` Claim to
`verified` SHALL NOT change the computed Ship_State away from `merged` or `fork_risen` respectively.

**Validates: Requirements 18.3, 18.4, 18.5, 18.6, 18.10**

### Property 13: The Rising decision matches exactly the merged-PR or revived-fork criteria

*For any* combination of "all claims verified", "a Rising already exists (and its kind)", "a pull request
exists with a given merge time", "the fork's default-branch CI state", and "the fork has a qualifying
release or tag after the first claim time", `decideRising` SHALL record a Rising of kind `merged` exactly
when all claims are verified, at least one claim exists, and a pull request has a non-null merge time;
SHALL record a Rising of kind `fork` exactly when all claims are verified, no Rising exists yet, no merged
pull request exists, the fork's default-branch CI is `passing`, the Resurrect_Branch head is contained in
the fork's default branch, and a qualifying release or tag exists; and SHALL record no Rising, and SHALL
NOT downgrade an existing `merged` Rising, in every other combination.

**Validates: Requirements 19.1, 19.2, 19.3, 19.6, 20.1, 20.3, 20.4**

### Property 14: A response built through the quests Shared_Schemas round-trips through JSON

*For all* valid `QuestsSignedInResponseSchema` objects, serializing to JSON and parsing the result with
the same schema SHALL produce an object equal to the original.

**Validates: Requirements 22.8**

## Error Handling

Every new failure path follows the existing `errorBody(code, message)` / `jsonError(code, message)` shape
and the existing status-code conventions (400 bad input, 401 no session, 403 forbidden origin or ownership,
404 not found, 409 conflicting state, 422 unprocessable fork, 429 rate-limited with `Retry-After`, 500
unhandled with no stack, 503 service unavailable). New codes: `fork_not_yours`, `fork_not_found`,
`no_claims`, `service_unavailable` (reused from phase 2's bury route), `rate_limited` (reused).

- **GitHub/registry/OSV failure during first quest generation** (Requirement 3.8): the route answers 503,
  stores nothing, and caches the failure in KV for 60 seconds under a per-grave key so a burst of opens
  doesn't repeat the same failing reads; a later successful generation overwrites the cache entry.
- **GitHub/registry/OSV failure during a Verification_Run** (Requirement 8.12): the run returns
  `"unavailable"`; the route layer (`POST /quests/check`) maps that to 503 `service_unavailable` and does
  not start the Throttle_Window (Requirement 13.7); the Verification_Poll logs the stop reason and moves
  on to the next group (Requirement 14.5's isolation — one group's failure never touches another's Claims).
- **Rate limit hit mid-run** (Requirement 8.11): the run stops immediately, stores the rate-limit record
  the scan client already keeps (reused from phase 2, no new bookkeeping), and changes no Claim; the poll
  logs `rate_limited` and ends without further GitHub requests this cron run.
- **Budget exhausted mid-run** (Requirement 8.10): Claims without a Verdict yet are left exactly as they
  were (no partial write — the one `db.batch()` only ever contains writes for Claims that did get a
  Verdict this run), and the run returns `"incomplete"`; Check_My_Work reports `complete: false` rather
  than an error, since partial progress is still useful progress.
- **Fork lookup 404s on a previously-known Fork** (Requirement 6.6): the run clears the stored Fork on all
  of that Soul's Claims on the Grave, appends one `fail` Claim_Event, and leaves everything else about the
  Claims unchanged; the next run (poll, check, or webhook-triggered) looks the Fork up again from scratch.
- **Claim body fails validation or isn't JSON** (Requirement 24.9): 400, same `jsonError` shape as every
  other Zod-validated body in the Worker (`bury.ts` is the existing template for this).
- **Stored Quest parameters fail the Shared_Schema on read** (Requirement 4.8): that Quest is silently
  omitted from the response (never a 500 for the whole list) and the Quest id (never the parameter value)
  is logged with `console.error`, matching the existing `app.onError`'s "log the name, not the body" rule.
- **Webhook signature missing, malformed, or mismatched** (Requirement 15.3): 401, no database write, no
  GitHub request — checked before any JSON parsing, so a forged or corrupted body costs nothing beyond the
  HMAC computation itself.
- **Webhook secret not configured** (Requirement 15.4): 503, and — critically — this never blocks
  verification altogether, because Check_My_Work and the poll still work without any webhook at all
  (Requirement 34.7); the README documents this explicitly as an acceptable degraded mode, not an outage.
- **Webhook body over 1 MiB** (Requirement 15.5): 413, checked via `Content-Length` before reading the
  body into memory, so an oversized delivery never reaches the HMAC computation either.
- **Setup_Handler: installation already linked elsewhere, account mismatch, or GitHub unavailable**
  (Requirements 17.3, 17.6, 17.7): each redirects to `/graveyard` with a distinct `install=<reason>` query
  value and stores no Installation_Link; the Panel (Requirement 28.10) shows one themed message per reason
  and immediately strips the query value with `history.replaceState`, so a reload or share of the URL
  never repeats the message.
- **`claimQuest` or `checkMyWork` network failure in the browser**: `ApiError` with `status: 0`
  (`src/lib/api/client.ts`'s existing convention); the Panel keeps the row's/button's previous state and
  stays interactive (Requirements 27.10, 28.8) rather than freezing on a spinner.

## Testing Strategy

**Unit tests** cover specific examples, edge cases and integration points, following the existing
`worker/**/*.test.ts` and `src/**/*.test.{ts,tsx}` layout, with every GitHub/registry/OSV call going
through the project's existing `createMockFetch`/`fetch-guard.ts` convention (a test that hits an unmocked
URL fails). Representative unit/integration coverage, matching Requirement 35:

- Each Verifier: one recorded-fixture passing case and one failing case, plus the `pending` case for
  `ci_green` (Requirement 35.1).
- Quest_Generator: each eligibility rule from Requirement 2 as a concrete example, the 4-quest cap, a
  regeneration scenario that keeps a claimed quest exactly as stored, and the 503-with-no-partial-write
  path on an injected registry failure (Requirement 35.2).
- The claim route: 201 on first claim, 200 on repeat, 400 on a non-numeric `questId`, 401 signed-out, 403
  on a disallowed Origin, 404 on an unlisted grave or foreign quest id, 429 at the 20-claim limit; the Fork
  resolution branches (found via lookup, found via explicit body, `fork_not_yours`, `fork_not_found`); two
  Souls claiming the same Quest end up with two independent Claims (Requirement 35.3).
- Webhook_Handler: valid signature, missing header, malformed header, wrong signature, a signature
  computed over a body that is then modified by one byte, a missing secret, an oversize body, a repeated
  `Delivery_Id`, an event type with no handler (still 2xx), and one example per handled event type
  confirming it marks the right Claims due (Requirement 35.4).
- Setup_Handler: matching account, mismatched account, an organisation-type account, an installation
  already linked to a different Soul, a request with no session, a missing or non-numeric
  `installation_id`, and a GitHub 404/network failure on the installation lookup (Requirement 35.5).
- End-to-end with a fully mocked GitHub: claim → Verification_Run finds the branch ahead and CI green →
  verified → a merged pull request is found → Rising recorded; and the parallel flow for a revived fork
  (no pull request, CI green on the fork's default branch, a release after the claim time) → Rising of
  kind `fork` (Requirement 35.6).
- Check_My_Work throttle: 429 with a `Retry-After` header inside the window using an injected clock, then
  success once the window has passed; the Verification_Poll's group ordering (due first, then oldest
  `lastCheckAt` first) and its budget stop, using the same injected-budget style as `rescan.test.ts`
  (Requirement 35.7).
- Phase 2 interaction: a merged pull request leaves the Grave Listed with `risen: true`; the Rescan_Job and
  Discovery_Job leave a row with an existing Rising completely unchanged; `totals.risen` counts distinct
  Risen_Graves regardless of filters; a Risen_Grave with status `removed` is not Listed (Requirement 35.8).
- Frontend: quest row states (`unclaimed`/`claiming`/`in_progress`/`verified`), no checkbox/tick control
  anywhere in the DOM, the chime firing only on a live transition to `verified` and not on first load with
  an already-verified Claim, "Check my work" busy/429/503 states, the terminal's event-to-line mapping,
  each Ship_State card, the rising sequence playing exactly once, the signed-out prompt calling
  `startSignIn("/graveyard?grave=<id>")`, and the Progress_Store's perk derivation from a mocked
  `getProgress()` response (Requirement 35.10).

**Property tests** use `fast-check` (already a dependency), at least 100 runs each, tagged
`Feature: 03-quests, Property N: <text>` as a comment above each test, implementing the 14 properties
above as a single property test each. Pure functions under test take only already-fetched data as input
(check-run/status objects, manifest text, OSV advisory lists, claim-status arrays, pull-request/rising
facts, byte strings for the HMAC property), so no property test performs network I/O — the
Quest_Generator's and Verification_Run's own I/O orchestration is covered by the unit/integration tests
above instead, consistent with the "pure logic gets properties, I/O orchestration gets examples" split used
throughout phase 2's design and tests.

## Requirement-to-section traceability

| Requirement | Design section |
|---|---|
| 1 (storage) | Data Models: new tables, migration |
| 2 (which quests) | Components: Quest_Generator; Property 1 |
| 3 (generation caching/regeneration) | Architecture: budget; Components: Quest_Generator; Property 2; Error Handling |
| 4 (quest text/params/XP) | Components: Quest_Generator table; Shared schemas; Property 9 |
| 5 (claiming) | API routes: claim; Error Handling |
| 6 (fork resolution) | Architecture: Verification_Run step 2; Error Handling |
| 7 (claim event log) | Components: Verifiers (`Verdict.lines`); Property 10 |
| 8 (verification run) | Architecture: Verification_Run; Verified facts: D1 batch; Error Handling |
| 9 (ci_green) | Components: Verifiers; Property 3 |
| 10 (dependency_bump) | Components: Verifiers; Properties 4, 5, 6 |
| 11 (vulnerability_fix) | Components: Verifiers, registry client extension; Property 7 |
| 12 (issue_triage) | Components: reference-parser; Property 8 |
| 13 (check my work) | API routes; Error Handling |
| 14 (cron polling) | Architecture; Verified facts: scheduled handler |
| 15 (webhook signature) | Architecture: webhook sequence; Verified facts; Property 11 |
| 16 (webhook event handling) | Architecture: webhook sequence; Error Handling |
| 17 (setup URL) | Architecture: Setup URL; Verified facts; Error Handling |
| 18 (PR detection, Ship_State) | Components: ship-state.ts; Verified facts: list pull requests, compare; Property 12 |
| 19 (rising by merge) | Components: rising.ts; Property 13 |
| 20 (rising by revived fork) | Components: rising.ts; Verified facts: tags/releases; Property 13 |
| 21 (risen graves stay listed) | Data Models: `graves.signals`/`score` untouched; Testing Strategy |
| 22 (quests endpoint contract) | API routes; Shared schemas; Property 14 |
| 23 (progress endpoint) | API routes: progress |
| 24 (security conventions) | Architecture; Error Handling; API routes |
| 25 (subrequest budget) | Architecture: budget reuse |
| 26 (quests client) | Components: frontend data layer |
| 27–33 (frontend) | Components: frontend data layer, Ship_State machine; Testing Strategy |
| 34 (docs/owner actions) | Verified facts (permissions table); out of scope for code, covered by README tasks |
| 35 (automated tests) | Testing Strategy |
| 36 (definition of done) | Testing Strategy; Error Handling (no secrets in responses) |

## Decisions and assumptions added in this design

1. **`users.lastCheckAt` over a new table.** The Throttle_Window needs exactly one timestamp per Soul; a
   new column on the existing row is simpler than a new table with a foreign key, and matches how
   `sessions`/`users` already mix concerns on a small schema.
2. **Compare-based Ahead_Of_Upstream and Branch_Head, not a separate branch-head read.** The compare
   endpoint's `ahead_by`/`status`/`commits` gives everything Requirement 8.3–8.5 and 8.8 need in one call;
   a separate `GET .../branches/{branch}` call would cost an extra subrequest for no new information.
3. **Manifest read at the Resurrect_Branch head via an extended `getFileContent(ref, path, {branch})`**
   rather than a new endpoint wrapper, keeping ETag caching and ScanClient conventions in one place; the
   phase 2 call site is unaffected since it passes no `branch`.
4. **One migration file for the whole phase** (`0002_quests.sql`), matching the one-file-per-phase pattern
   of `0000_init.sql`/`0001_graves.sql`.
5. **`installUrl` is computed, not stored.** `https://github.com/apps/<slug>/installations/new?state=<id>`
   needs only the configured `GITHUB_APP_SLUG` and the Grave id; storing it would just be a derived
   duplicate.
6. **The webhook route is registered outside `requireSoul` and outside the dev-only CORS middleware**,
   since GitHub never sends cookies or a browser `Origin` header worth checking — its only trust mechanism
   is the signature.
7. **`GET /api/graves/:id/quests` is always `Cache-Control: no-store`**, even though the public (signed-out)
   body does not vary by Soul, because the route cannot cheaply distinguish "truly public" from "signed-in
   Soul with nothing claimed yet" at the cache-header-setting point without adding complexity for a route
   that is not performance-critical (quest lists are small and already budget-cheap to regenerate rarely).
8. **Open question carried over from requirements.md, not resolved here**: whether "Ship it" should gate on
   every Quest of a Grave or only the Quests a Soul claimed. This design implements the default stated in
   requirements.md's Assumption 5 (gate on the Soul's own Claims) in `computeShipState`, but the function's
   pure signature (`claimStatuses: Array<...>`) makes switching to "all Quests of the Grave" a call-site
   change only, not a redesign, if the Owner decides otherwise.
