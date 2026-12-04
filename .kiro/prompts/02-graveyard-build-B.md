Implement **Phase 2 — A real graveyard**, tasks 4 through 8 (weights and scorer, cause of death, manifest parser, budget and revival logic, checkpoint) — include R1's WEIGHTS additions, from `.kiro/specs/02-graveyard/tasks.md`.

- Read `.kiro/specs/02-graveyard/requirements.md`, `design.md` and `tasks.md` first, including the **Review
  corrections (R1–R4)** at the top of `tasks.md`: they override the original task text where they differ.
- Do these tasks in order, including every test task. Do not start tasks outside this batch.
- Tick each finished task in `tasks.md` (`- [x]`). Leave a task unticked if it isn't fully done.
- Work in `landing_page/`. Use `pnpm`. Install only packages the tasks name. Tests never touch the real network.
- When the batch is done, run from `landing_page/`: `pnpm lint`, `npx tsc --noEmit`, `pnpm test`, `pnpm build`.
  Fix failures in files this phase touched and re-run until they pass or you are truly blocked.
- House rules (`.kiro/steering/rules.md`): never commit, stage, stash or discard changes; no AI attribution; keep the
  cinematic experience intact; no secrets in tracked files.
- End with: tasks completed, files created or changed, the exact result of each verification command, and anything
  unfinished or any question for the owner.
