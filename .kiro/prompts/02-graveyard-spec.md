Create the spec for **Phase 2 — A real graveyard**.

Input: `.kiro/specs/02-graveyard/brief.md` (the owner's brief) plus the steering files. Phase 1 is done and live; read
its spec in `.kiro/specs/01-auth/` to reuse its patterns. Before writing, read the code this phase touches:
`landing_page/worker/` (index.ts, env.ts, github/client.ts, db/schema.ts, routes/, test/), `landing_page/wrangler.jsonc`,
`landing_page/vitest.config.mts`, `landing_page/src/lib/repos.ts`, `landing_page/src/lib/api/`,
`landing_page/src/components/graveyard/graveyard.tsx`, `graveyard/grave-card.tsx`, `grave-panel/grave-panel.tsx`,
`landing_page/src/components/launch.tsx`, `landing_page/src/components/experience.tsx`.

Check current facts rather than assuming them, and cite what you checked in `design.md`: GitHub REST endpoints and the
GitHub App permissions they need for public repos, search API limits, installation-token lifetime, Workers Cron
Trigger and CPU limits, the OSV.dev query API, and the npm and PyPI registry endpoints.

Write these three files in `.kiro/specs/02-graveyard/` (leave `brief.md` untouched):

1. `requirements.md` — user stories with EARS acceptance criteria, numbered, covering every item in the brief.
2. `design.md` — architecture (cron jobs, GitHub client with app auth + ETag caching + rate-limit awareness, KV and
   D1 usage), D1 schema and migration (graves, grave signals, scan cursor), the scoring and cause-of-death functions
   with their weights, the discovery and re-scan algorithms with a rate-limit budget, the API contract, the frontend
   data flow (loader wait, prefetch, paging, search), error handling, and the testing strategy (with correctness
   properties where they fit, e.g. score is always 0–100 and monotonic in silence). Name exact packages to add (if any).
3. `tasks.md` — ordered, small, incremental tasks (`- [ ] 1.`, `- [ ] 1.1`), each verifiable and referencing
   requirements; tests next to the code they test (test tasks are required, don't mark them optional); checkpoints;
   a final verification task. Owner-only steps (app private key, installing the app, setting secrets) are
   documentation tasks.

Do not stop after requirements to wait for approval: if something is unclear, choose the sensible default that fits
the brief and steering, record the assumption, and continue through design and tasks. List all assumptions and open
questions in your final message.

This run writes the spec only: no implementation code, no installs, no changes outside `.kiro/specs/02-graveyard/`.
Do not commit or stage anything.
