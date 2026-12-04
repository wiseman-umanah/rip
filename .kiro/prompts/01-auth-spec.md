Create the spec for **Phase 1 — Souls: sign-in & real users**.

Input: `.kiro/specs/01-auth/brief.md` (the owner's brief) plus the steering files. Before writing, read the code it
touches: `landing_page/wrangler.jsonc`, `landing_page/next.config.ts`, `landing_page/package.json`,
`landing_page/src/lib/user.ts`, `landing_page/src/components/underworld/topbar.tsx`,
`landing_page/src/components/profile/profile.tsx`, `landing_page/src/components/experience.tsx`,
`landing_page/src/components/scene.tsx`, and `landing_page/node_modules/next/dist/docs/01-app/02-guides/static-exports.md`.

Write these three files in `.kiro/specs/01-auth/` (leave `brief.md` untouched):

1. `requirements.md` — user stories with acceptance criteria in EARS notation ("WHEN … THE SYSTEM SHALL …"),
   numbered so tasks can reference them. Cover every item in the brief's scope and acceptance criteria, including
   security (state check, cookie flags, open-redirect protection on `?return=`), the signed-out experience, and
   keeping the cinematic transitions intact.
2. `design.md` — architecture (one Worker: static assets + Hono `/api`, `run_worker_first`), local dev setup
   (how `next dev` and `wrangler dev` work together), Drizzle schema and migration, the GitHub App user-to-server
   OAuth sequence (step by step), session model (token, hashing, expiry, renewal), API contract for each endpoint
   (request, response, errors), the frontend data layer (`src/lib/api/`, `useSoul()`), UI states (signed in /
   signed out / loading) in the top bar and profile, error handling, and the testing strategy (Vitest +
   `@cloudflare/vitest-pool-workers`). Name the exact packages to add.
3. `tasks.md` — an ordered checklist (`- [ ] 1. …`, sub-tasks `- [ ] 1.1 …`) of small, incremental coding tasks,
   each ending in a verifiable state and referencing the requirement numbers it satisfies. Include test tasks next
   to the code they test, and a final verification task (lint, type check, build, tests). The owner-only steps
   (creating the GitHub App, `wrangler login`, `wrangler d1 create`) are documentation tasks, not things you run.

This run writes the spec only: no implementation code, no package installs, no changes outside `.kiro/specs/01-auth/`.
Do not commit or stage anything. Finish with a short summary and any open questions for the owner.
