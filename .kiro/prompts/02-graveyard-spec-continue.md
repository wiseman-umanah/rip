The previous run of this spec was cut off by network errors after `requirements.md` was written. Continue the
**Phase 2 spec** (instructions: `.kiro/prompts/02-graveyard-spec.md`), with these answers to your four questions:

1. Plan: assume **Cloudflare Workers Free** (50 subrequests per invocation). Design small batches on a frequent cron
   (e.g. every 10 minutes); make the per-run budget a single constant so a Paid plan only changes that number.
2. Burying: **no star minimum** for an owner's own repo, and the silence threshold for burying is **6 months**
   (discovery keeps 12 months and ≥ 10 stars). Other criteria (not archived, not a fork, public, licensed) still apply.
3. Revival: **bot pushes do not count** (ignore commits whose author is a bot account, e.g. login ending in `[bot]`).
4. Discovery: run continuously until all slices are covered, then rest and start a new cycle weekly.

Update `requirements.md` to match these answers (and remove the questions from it), then write `design.md` and
`tasks.md` exactly as the original instructions describe. Don't stop for approval between documents. No implementation
code, no installs, no changes outside `.kiro/specs/02-graveyard/`. Do not commit or stage anything. End with a short
summary and any remaining assumptions.
