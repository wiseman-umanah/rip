Implement **Phase 1 — Souls**, tasks 1 through 7 (tooling, shared contract, pure helpers, database, env and cookies, GitHub client, Hono app and wrangler config, checkpoint), from `.kiro/specs/01-auth/tasks.md`.

- Read `.kiro/specs/01-auth/requirements.md`, `design.md` and `tasks.md` first, including the **Review corrections
  (R1–R4)** at the top of `tasks.md`: they override the original task text where they differ.
- Do these tasks in order, including the test sub-tasks marked `*` (they are required). Do not start tasks outside
  this batch.
- Tick each finished task in `tasks.md` (`- [x]`). Leave a task unticked if it isn't fully done.
- Work in `landing_page/`. Use `pnpm`. Install only the packages the tasks name.
- When the batch is done, run from `landing_page/`: `pnpm lint`, `npx tsc --noEmit`, `pnpm test` (once it exists)
  and `pnpm build`. Fix failures in files this phase touched, and re-run until they pass or you are truly blocked.
- Follow the house rules in `.kiro/steering/rules.md`: never commit, stage, stash or discard changes; no AI
  attribution; keep the cinematic experience intact; no secrets in tracked files.
- End with: the tasks completed, the files created or changed, the exact results of each verification command, and
  anything left unfinished or any question for the owner.
