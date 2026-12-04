# Phase 4 — Progression: design record

Built directly from `brief.md` (no Kiro run). This file records the decisions; the code is the source of truth.

## Data (migration `0003_progression.sql`)

| Table | Purpose | Key |
| --- | --- | --- |
| `xp_events` | The XP ledger: one row per thing earned, never edited | unique `(user_id, source)`; `source` = `quest:<questId>`, `rising:<graveId>`, `rising-merged:<graveId>` |
| `perks_earned` | Perks with the time of the event that earned them | unique `(user_id, perk_id)` |
| `notifications` | The bell | unique `(user_id, dedupe_key)`; pruned after 90 days |

All three cascade on user delete. `xp_events.grave_id` has no foreign key, so XP survives a removed grave.

## Rules (`shared/progression.ts`, pure, shared with the frontend)

- XP: quest 24, merged rising 100, fork rising 50, fork later merged +50 (`rising_upgrade`).
- Level *n* needs `50·n·(n−1)` XP. Ranks at levels 1, 2, 3, 5, 8, 12: Wandering Soul, Restless Spirit, Lantern
  Bearer, Grave Warden, Bone Whisperer, Revenant.
- Perks (product.md), with `earnedAt` = the event that crossed the threshold. A rising is counted once per grave
  (an upgrade is not a second rising). Midnight Shift: local hour < 5 in the soul's timezone.
- Streak: consecutive local dates with ≥ 1 verified quest, ending today or yesterday (`atRisk` when only yesterday).

## Writing the ledger

`settleProgress(db, userId, tz, now)` reads verified claims, risings, the ledger and held perks in one batch, works
out what is missing, and writes ledger rows, new perks and their notifications in one batch. Idempotent. Called:

- at the end of a verification run that verified a quest or recorded a rising (2 subrequests, charged to the run's
  budget; skipped when the budget can't spare them);
- at the start of every `GET /api/me/profile`, so the ledger is never behind (and existing data back-fills).

## Notification producers

| Notice | Producer | Dedupe |
| --- | --- | --- |
| banshee (more open issues) | rescan step after a successful score, to in-progress claimants and the burier | grave + day |
| candle (another soul started) | claim route on a new claim, to the burier and other in-progress claimants | grave + newcomer |
| merged / risen | `settleProgress` on a new rising ledger row | grave |
| perk | `settleProgress` on a new perk | perk |
| streak at risk | verification poll, hourly run, after 18:00 local | local date |

## API

- `GET /api/me/profile` → `ProfileResponseSchema` (replaces phase 3's `/api/me/progress`).
- `GET /api/notifications` → newest 30 + unread count. `POST /api/notifications/read` `{ids}` or `{upTo}` (origin
  guard), only the soul's own rows.

## Frontend

`lib/progress.ts` holds the profile response (no derived numbers). `lib/notifications.ts` polls every 2 minutes
while visible and on focus; opening the bell marks everything shown as read. The profile's grid, streak chip, rank,
level bar, stats and tending list read the profile; `lib/user.ts` (sample data) is gone.
