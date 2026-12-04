# Revenant — roadmap to live

Goal: nothing simulated. Real souls (GitHub sign-in), real graves (abandoned repos), real quests verified against
GitHub, real progress, perks and notifications. The frontend experience stays exactly as cinematic as it is.

## How each phase is built (with Kiro)

1. **Brief** — the phase goals, scope and acceptance criteria: `.kiro/specs/NN-<phase>/brief.md`.
2. **Spec** — Kiro (spec mode) turns the brief into `requirements.md` (EARS), `design.md` and `tasks.md`.
3. **Review** — the spec is checked against the brief and the codebase, and corrected before any code is written.
4. **Build** — Kiro implements the tasks, a few at a time (`scripts/kiro.sh <phase> task-N …`).
5. **Verify** — after each batch: lint, type check, build, tests, a read of the diff, and a check that nothing was
   committed. Problems go back to Kiro as a fix run.
6. **Owner checkpoint** — the owner tries it, then commits.

> From phase 3 task 10 on, the Owner moved the build from Kiro to Claude Code (Kiro was too slow). Phases 4 and 5
> were built the same way, from their briefs, with a short design and task record in `.kiro/specs/`. The specs stay
> in `.kiro/` as the record, and the same verify gate (`scripts/verify.sh`) runs after every batch.

Kiro reads `.kiro/steering/` (product, tech, structure, house rules) on every run. Every run is logged in
`.kiro/runs/` (git-ignored).

## Phases

| # | Phase | Delivers | Status |
| --- | --- | --- | --- |
| 1 | [Souls: sign-in & real users](../.kiro/specs/01-auth/brief.md) | Worker + `/api`, D1, GitHub App sign-in, sessions, stored avatar, real top bar & profile header, signed-out state | Implemented, awaiting Owner setup (GitHub App, D1, KV, secrets) |
| 2 | [A real graveyard](../.kiro/specs/02-graveyard/brief.md) | Scanner cron, haunt scoring, cause of death, graves API, real file trees, server search | Implemented, awaiting Owner setup (App permissions, key, install, secrets, remote migration, live smoke check) |
| 3 | [Real quests](../.kiro/specs/03-quests/brief.md) | Quest generation, claims, verification (API + webhooks), PR detection, rising | Implemented, awaiting Owner setup (App permissions, webhook + secret, Setup URL, remote migration 0002, end-to-end rehearsal) |
| 4 | [Progression](../.kiro/specs/04-progression/brief.md) | XP ledger, levels, perks, streaks, activity grid, notifications | Implemented, awaiting Owner setup (remote migration 0003) |
| 5 | [Launch](../.kiro/specs/05-launch/brief.md) | Staging/prod, monitoring, rate limits, privacy & terms, tests, performance, domain | Implemented, awaiting Owner steps (staging resources and App, Workers Builds branches, legal text review, error-report check, device test, domain) |

## Owner-only actions

- Create the GitHub App (settings provided in phase 1) and share its ids/keys as Worker secrets.
- `wrangler login`; create the D1 database and KV namespace on your Cloudflare account.
- Pick the domain. Approve privacy policy & terms text.
- Commit after each phase checkpoint.
