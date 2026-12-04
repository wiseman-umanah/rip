# Phase 4 — Progression

## Goal

XP, levels, perks, streaks, the activity grid and notifications are real and persistent.

## Scope

1. **XP ledger** (`xp_events`: user, kind, grave, quest, amount, created_at) — the single source for XP, levels,
   "quests fixed", "graves risen", the activity grid and streaks.
2. **Levels & ranks**: Wandering Soul → Restless Spirit → … (thresholds defined in one place, shared with frontend).
3. **Perks** computed server-side from the six rules in `product.md` (Midnight Shift uses the soul's timezone); stored
   in `perks_earned` with the time earned. "Perk unlocked" toast fires from real events.
4. **Streaks**: consecutive nights (soul's timezone) with ≥ 1 verified quest.
5. **Notifications** (`notifications` table + cron/webhook producers): new issues on a watched grave ("a banshee
   wails"), another soul started a quest on your grave ("a candle was lit"), your PR merged, perk earned, streak
   at risk. `GET /api/notifications`, mark read; bell shows the real unread count.
6. **Profile API** and frontend wiring: stats, activity grid (365 days), perks, graves you're tending, badges.

## Acceptance criteria

- Perk, streak and level rules have unit tests (including timezone edges).
- Profile and bell show only real data; nothing in memory-only stores remains.
