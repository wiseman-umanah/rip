Implement **Phase 3 — Real quests**, tasks 10 through 13 (quest/claim/check/progress routes, webhook and setup URL, verification poll cron, checkpoint) — include R2.4 abandon and R2.5 counts, from `.kiro/specs/03-quests/tasks.md`.

- Read `.kiro/specs/03-quests/requirements.md`, `design.md` and `tasks.md` first, including **Review corrections
  and owner answers (R1, R2)** at the top of `tasks.md`: they override the original task text where they differ.
- Do these tasks in order, including every test task. Do not start tasks outside this batch.
- Tick each finished task in `tasks.md` (`- [x]`). Leave a task unticked if it isn't fully done.
- Work in `landing_page/`. Use `pnpm`. Install only packages the tasks name. Tests never touch the real network.
- Keep phase 1 and phase 2 behaviour working (sign-in, Light the Candle, the scanner, /api/graves). Keep every
  cinematic (wall breach, laugh, quest chime, rising sequence).
- When the batch is done, run from `landing_page/`: `pnpm lint`, `npx tsc --noEmit`, `pnpm test`, `pnpm build`.
  Fix failures in files this phase touched and re-run until they pass or you are truly blocked.
- House rules (`.kiro/steering/rules.md`): never commit, stage, stash or discard changes; no AI attribution; no secrets
  in tracked files.
- End with: tasks completed, files created or changed, the exact result of each verification command, and anything
  unfinished or any question for the owner.
