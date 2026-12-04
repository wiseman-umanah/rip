Implement **Phase 2 — A real graveyard**, tasks 13 and 14 (API routes, checkpoint) — include R2 (admin scan route) and R4 (burying), from `.kiro/specs/02-graveyard/tasks.md`.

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

## Owner answers to batch C
- Discovery order: yes, spend the first runs on the high-star bands (1000+ first), as implemented.
- Batch C's deviations (npm `/<pkg>/latest`, manifest chosen by language, rescan short-circuit, date/star slicing
  without language slices, rate-limit state written once per run) are accepted.
- **Apply R4 now**: remove the open-issue requirement for burying in `worker/jobs/criteria.ts` and its test.
- The search query was checked live against GitHub: `archived:false template:false is:public` and
  `pushed:A..B` / `stars:A..B` work. `fork:false` is undocumented but harmless; replace it with `mirror:false`
  (documented) — forks are excluded from search by default.
