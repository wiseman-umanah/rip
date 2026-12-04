# Phase 3 — Real quests

## Goal

Quests are real, verifiable fixes on real graves. A soul claims a quest, forks the repo, pushes a fix to a
`resurrect/<name>` branch, and Revenant verifies it against GitHub — never the browser. When the soul's pull request
is merged upstream (or the fork itself is revived), the grave **rises**. Phases 1 (sign-in) and 2 (real graves from the
scanner, `graves` table, `/api/graves`) are live at `https://rip.wisemanumanah.workers.dev`.

The product decisions in `.kiro/steering/product.md` hold: read-only GitHub App, we never write to GitHub, users fork
and push themselves; "risen" = PR merged upstream (full reward) or revived fork (reduced reward).

## Scope

### 1. Quest generation (server-side, per grave, up to 4)
Generated from the grave's stored signals plus a fresh look at its manifest/issues when the first soul opens the
quests (cache the result; regenerate on rescan). Quest types — each must be verifiable read-only:
- **`ci_green` — "Fix the failing build"** (when CI is failing or missing): verified when the soul's branch head has
  at least one check run / commit status and all of them succeeded.
- **`dependency_bump` — "Bump `<package>` to `<version>`"** (outdated or deprecated npm/PyPI dependency; name the exact
  package and the target version): verified when the manifest on the soul's branch declares a version that satisfies
  the target (or the package was removed/replaced, if the quest says so).
- **`vulnerability_fix` — "Patch `<package>` (`<advisory id>`)"** (from OSV): verified when the manifest on the branch
  no longer resolves to a vulnerable version (re-query OSV for the new version).
- **`issue_triage` — "Answer the stale issues"** (name up to 3 specific open issue numbers with no maintainer reply):
  verified when the soul's PR body or commits reference them (`Fixes #12`, `#12`).
- **No "resolve a TODO" quest**: finding TODOs needs code search, which is rate-limited and may not be available to
  an installation token. Drop it.
Store quests in D1 with their type, parameters (package, target version, advisory, issue numbers), the XP they're
worth (default 24) and how they are verified. Quest text on the panel comes from the server.

### 2. Claiming and the fork
- `POST /api/graves/:id/quests/:questId/claim` (signed in). Several souls may work the same grave; each soul's
  claims are separate.
- Find the soul's fork: `GET /repos/{soul.login}/{grave.name}` with `fork: true` and `parent.full_name` equal to the
  grave; if not found (not forked yet, or renamed), the soul can give the fork's `owner/name` and we verify its parent.
- The panel shows step-by-step instructions in the house style: a "Fork on GitHub" link
  (`https://github.com/<owner>/<name>/fork`), `git` commands to create `resurrect/<name>`, and what each quest needs.

### 3. Verification (never trust the browser)
- A **verifier per quest type** (pure functions over fetched GitHub/registry/OSV data, unit-tested with recorded
  fixtures) and a **verification run** that fetches what's needed for one soul's claims on one grave.
- Triggers: **"Check my work"** (signed in, rate-limited per soul, e.g. once per 30 s), a **cron poll** of active
  claims (bounded per run, oldest-checked first, within the Free-plan budget), and **webhooks** (below).
- Every verification step appends to a per-claim **event log** (D1) that the panel's terminal shows, in the existing
  voice ("$ npm test", "✓ check runs green on resurrect/my-first-api", "✗ package.json still pins lodash 3.10.1").
- A completed quest stays completed (store verified_at and the commit SHA it was verified at); it can't be "unverified".

### 4. Webhooks and installing the app on a fork (optional speed-up)
- The soul can install the GitHub App on their fork (link to `https://github.com/apps/<app-slug>/installations/new`).
  Set the app's **Setup URL** to `https://<host>/api/github/setup`: it receives `installation_id`, confirms (with the
  app JWT) that the installation's account is the signed-in soul's login, and links installation ↔ soul. "Request user
  authorization (OAuth) during installation" stays **off**.
- `POST /api/github/webhook`: verify `X-Hub-Signature-256` (HMAC-SHA256 with `GITHUB_WEBHOOK_SECRET`, constant-time),
  dedupe by `X-GitHub-Delivery`, handle `push`, `check_suite`/`check_run`, `workflow_run`, `pull_request`,
  `installation`, `installation_repositories` by queueing a verification for the affected claims. Respond fast (2xx)
  and do the work within the request's budget, or mark the claim "due" for the next cron poll.
- New app permissions (all read-only): Pull requests, Checks, Commit statuses (plus the existing Metadata, Contents,
  Issues, Actions). Events: push, pull request, check suite, check run, workflow run. Document exactly.

### 5. Ship it: pull request and rising
- Detect the soul's PR from `<soul>:resurrect/<name>` to the upstream default branch
  (`GET /repos/{owner}/{repo}/pulls?head=<soul>:<branch>&state=all`). The panel's "Ship it" shows: locked until all the
  soul's quests on this grave are verified → "Open a pull request" (link to GitHub's compare page) → "Waiting for the
  maintainers" → merged.
- **Merged** → the grave **rises** for that soul (full reward) — the existing lightning + choir cinematic plays.
- **Revived fork** (no one left to merge): all the soul's quests verified + CI green on the fork's default branch + a
  release/tag on the fork after the claim → risen with a reduced reward.
- Store risings in D1 (grave, soul, kind = merged | fork, PR number/URL, risen_at).
- **Important interaction with phase 2**: a merged resurrection PR is a new push upstream, which the rescan would treat
  as "revived" and hide. A grave with a rising must **stay listed** with the RISEN spirit (status or flag), and the
  status line's "risen" count must come from risings.

### 6. API and frontend
- `GET /api/graves/:id/quests` (public: quest list; signed in: plus the soul's claims, statuses, fork, PR, event log).
- The panel replaces the sample quest data from `src/lib/progress.ts` / `quest-derive.ts`: quest rows show
  "Start quest" → "In progress" → "Verified ✓" (no checkbox the user can tick), "Check my work" with a themed busy
  state, the terminal reads the real event log, and "Ship it" follows the states above. Signed-out visitors see the
  quests and a sign-in prompt (via `startSignIn` with the grave as the return path).
- `src/lib/progress.ts` keeps working for XP/perks/profile from **server** data (verified quests and risings per soul,
  via a small `GET /api/me/progress`); the full XP ledger, perks and notifications move server-side in phase 4.
- Keep every cinematic: the wall breach, the laugh, the quest chime when a quest verifies, the rising sequence.

## Out of scope
XP ledger, levels, perks and notifications as server features (phase 4); writing to GitHub; organisation installs;
a CLI.

## Acceptance criteria
- Each verifier has unit tests with recorded fixtures (passing and failing cases); webhook signature checking,
  delivery dedupe, the setup-URL ownership check and the claim/verify/ship flow have tests; no test touches the network.
- A quest can only become verified from GitHub/registry/OSV state fetched by the server.
- A risen grave stays visible as RISEN after its upstream receives the merged PR.
- End-to-end on a real test repo (owner action, documented): claim → push fix to `resurrect/<name>` → "Check my work"
  verifies → open PR → merge → risen.
- `pnpm lint`, `npx tsc --noEmit`, `pnpm test`, `pnpm build` pass; Free-plan subrequest budget respected and documented.
