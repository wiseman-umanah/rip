Create the spec for **Phase 3 — Real quests**.

Input: `.kiro/specs/03-quests/brief.md` (the owner's brief) plus the steering files. Phases 1 and 2 are done and live;
read their specs in `.kiro/specs/01-auth/` and `.kiro/specs/02-graveyard/` (including their review corrections and
follow-ups) and reuse their patterns. Before writing, read the code this phase touches: `landing_page/worker/`
(index.ts, env.ts, github/app-client.ts, github/scan-client.ts, github/registry-client.ts, jobs/scheduled.ts,
jobs/rescan.ts, jobs/signals.ts, jobs/budget.ts, db/schema.ts, routes/, middleware/, test/),
`landing_page/wrangler.jsonc`, `landing_page/shared/`, `landing_page/src/lib/api/`, `landing_page/src/lib/progress.ts`,
`landing_page/src/lib/quest-derive.ts`, `landing_page/src/components/grave-panel/grave-panel.tsx`,
`landing_page/src/lib/start-sign-in.ts`.

Check current facts rather than assuming them, and cite what you checked in `design.md`: GitHub webhook delivery
headers and signature verification, the GitHub App "Setup URL" flow and its query parameters, `GET /app/installations/{id}`,
the pulls `head=` filter, check runs vs commit statuses vs workflow runs for a commit, comparing/reading a file at a
branch, and the permissions each needs.

Write `requirements.md` (EARS, numbered), `design.md` (architecture, D1 schema + migration for quests, claims, claim
events, installations, risings and webhook deliveries; quest generation; each verifier; the verification run and its
subrequest budget; webhooks and the setup URL; PR detection and rising; the fix for the phase-2 "revived" interaction;
API contract; frontend states for the quest rows, "Check my work", terminal and "Ship it"; error handling; testing
strategy with correctness properties where they fit), and `tasks.md` (ordered, small, verifiable tasks referencing
requirements; test tasks required, not optional; checkpoints; owner-only steps as documentation tasks; a final
verification task) in `.kiro/specs/03-quests/`. Leave `brief.md` untouched.

Do not stop after requirements to wait for approval: where something is unclear, choose the default that best fits
the brief and steering, record it as an assumption, and continue through design and tasks. List assumptions and open
questions in your final message.

Spec only: no implementation code, no installs, no changes outside `.kiro/specs/03-quests/`. Do not commit or stage.
