Implement **Phase 1 — Souls**, tasks 8 through 10 (sessions, GET /api/me, auth routes, checkpoint), from `.kiro/specs/01-auth/tasks.md`.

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

## Review finding from batch A (fix first, before task 8)

**R5 — fail safe on `ENVIRONMENT`.** `isProduction()` in `worker/env.ts` is true only when `ENVIRONMENT === "production"`,
so a production deploy that forgets the variable would issue cookies without `Secure` and without the `__Host-` prefix.
Make it fail safe:
- `isProduction(env)` returns true for anything that is not exactly `"development"`.
- Add `"vars": { "ENVIRONMENT": "production" }` to `wrangler.jsonc`, so deploys are production by default;
  `.dev.vars` (`ENVIRONMENT=development`) overrides it locally. Keep `.dev.vars.example` in step.
- Add a test: with `ENVIRONMENT` missing or unexpected, the session cookie is `Secure` and uses the `__Host-` name.
Add R5 under "Review corrections" in `tasks.md` and tick it when done.
