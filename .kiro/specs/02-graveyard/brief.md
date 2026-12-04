# Phase 2 — A real graveyard

## Goal

Fill The Public Graveyard with real abandoned public repos, scored and explained from real signals.

## Scope

1. **Discovery job** (Cron Trigger): GitHub search for candidates — last push ≥ 12 months ago, OSI license, not
   archived, not a fork, ≥ 10 stars, has open issues. Store/refresh in `graves` (+ `grave_signals` snapshots). Respect
   search rate limits; cache in KV; resumable cursor.
2. **Haunt score (0–100)** as a pure, tested function of: days silent, unanswered issues/PRs, CI state on the default
   branch (failing / missing / passing), outdated or deprecated dependencies, known vulnerability alerts where
   readable, stars (impact). Tier = score / 25 (Whisper, Restless, Poltergeist, Banshee).
3. **Cause of death** heuristics → one short epitaph phrase (e.g. "a build nobody fixed", "dependency hell",
   "silence after 40 unanswered issues"). Pure + tested.
4. **Burying** (owner submission): signed-in owners can submit their own repo (`POST /api/graves/bury`), verified via
   GitHub that they own/admin it.
5. **API**: `GET /api/graves?query=&tier=&language=&cursor=` (server search, pagination), `GET /api/graves/:id`
   (details: real stars, born/died dates, silent days, file tree via Git Trees API — top levels only, cached — with
   "needs fix" markers derived from signals).
6. **Frontend**: graveyard + grave panel read from the API with the same `Grave` shape where possible; themed loading
   and empty states; infinite scroll or "dig deeper" paging; the status line counts real numbers. Card art (rip /
   cracked stone) chosen deterministically per grave.

## Acceptance criteria

- Scoring and cause-of-death functions have unit tests with fixtures.
- Discovery is idempotent and stays inside GitHub rate limits (documented budget).
- Graveyard shows real repos with real data; search hits the server; transitions unchanged.
