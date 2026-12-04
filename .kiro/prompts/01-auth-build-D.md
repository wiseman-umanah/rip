Implement **Phase 1 — Souls**, tasks 13 and 14 (README backend setup, roadmap, final verification), from `.kiro/specs/01-auth/tasks.md`.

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

## Also in this batch

**R6 — Requirement 4.8 wording.** Batch B stores an empty `tz` in the state cookie when the `tz` query value is missing
or invalid, so a returning Soul's stored timezone is kept (new Souls get `UTC`). Reword Requirement 4.8 in
`requirements.md` to say exactly that, add R6 under "Review corrections" in `tasks.md`, and tick it.

**R7 — `FRONTEND_ORIGIN` only when set.** In development, `devFrontendOrigin()` currently defaults to
`http://localhost:3000` when the variable is absent, so testing with `wrangler dev` alone (single origin) redirects to a
port where nothing runs. Use `FRONTEND_ORIGIN` only when it is explicitly set; otherwise redirect same-origin and use no
CORS allow-origin. Update the tests and the README.

**R8 — month labels overlap in the profile's activity grid.** In `src/components/profile/profile.tsx` (`Shifts`), the
first two month labels can sit one column apart and overlap ("NovDec"). Skip a month label when it would start fewer
than 3 columns after the previous one.

**R9 — example env files tracked.** `landing_page/.gitignore` ignores `.env*`, which also hides `.env.example`. Add
`!.env.example` so the example is tracked (real `.env*` files stay ignored), and make sure `.wrangler/` (local D1 state)
is ignored.

Add R7–R9 under "Review corrections" in `tasks.md` and tick them when done.
