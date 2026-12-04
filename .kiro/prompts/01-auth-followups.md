Implement the **Follow-up tasks 15–18** at the end of `.kiro/specs/01-auth/tasks.md` (owner feedback after the first
real sign-in). Read the updated decision 2 in `.kiro/steering/product.md` first.

- Do the tasks in order, including the tests, and tick each finished sub-task in `tasks.md`.
- Keep the landing page's cinematic flow intact: the strike, the whoosh and the hero exit must still play before the
  browser leaves for GitHub, and the signed-in path must behave exactly as before.
- Work in `landing_page/`, use `pnpm`, install nothing new.
- Verify from `landing_page/`: `pnpm lint`, `npx tsc --noEmit`, `pnpm test`, `pnpm build`. Fix failures and re-run.
- House rules in `.kiro/steering/rules.md` apply: never commit, stage, stash or discard; no AI attribution; no secrets.
- End with the tasks completed, files changed, the exact verification results, and any question for the owner.
