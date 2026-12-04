# Phase 4 — tasks (record)

- [x] 1. Migration `0003_progression.sql` with CHECK constraints; Drizzle schema
- [x] 2. `shared/progression.ts`: levels, ranks, local dates, streaks, perks, response schemas; property and timezone-edge tests
- [x] 3. `worker/lib/progression.ts`: `settleProgress`, `buildProfile`, notifications list/mark read, producers; tests
- [x] 4. Hook the ledger into verification; banshee into rescan; candle into the claim route; streak warnings and pruning into the poll's hourly run; tests
- [x] 5. Routes `GET /api/me/profile`, `GET /api/notifications`, `POST /api/notifications/read`; remove `/api/me/progress`; tests
- [x] 6. Frontend: profile store, profile page (grid, streak, rank, level, tending), bell with real notifications, perk toast from server perks; remove sample `lib/user.ts`; tests
- [x] 7. README section, roadmap status; `scripts/verify.sh` green

Owner: apply migration 0003 remotely before deploying.
