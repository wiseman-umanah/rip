---
inclusion: always
---

# Revenant — product

**A haunted graveyard for abandoned open-source code.** Every dead repo has unfinished business: visitors read
its epitaph, take on quests that fix what killed it, and bring it back to life ("raise" it). Built for the
Kiroween hackathon.

## The experience (already built, frontend only)

One continuous, cinematic experience. Pages never "load"; they transition like camera moves.

| Scene | URL | What it is |
| --- | --- | --- |
| The gates | `/` | Landing: graveyard hero, lightning, "Light the Candle and Enter the Graveyard" |
| The Public Graveyard | `/graveyard` | Grid of grave cards (abandoned repos), search, status line |
| An open grave | `/graveyard?grave=<id>` | Side panel that cracks out of the wall: story, haunt meter, file tree, 4 quests, push & merge, terminal |
| Profile | `/profile` | Cover, avatar, badges, "Graveyard shifts" activity grid, stats, 6 perks, graves you're tending |

Atmosphere that must be preserved everywhere: lightning (with `--flash` reactions), thunder and a hymn that play
for the whole visit, bats/ghost moans/witch cackles, spiders, floating ghosts, the will-o'-wisp cursor, and the
ghostly laugh when a grave opens.

## What is simulated today (the job is to make it real)

- User: hard-coded "Grave Digger / ada-demo", random avatar per page load (`src/lib/user.ts`).
- Graves: 10 invented repos (`src/lib/repos.ts`), invented scores, template file trees and quests.
- Progress, XP, perks, streak, activity grid: in memory, lost on reload (`src/lib/progress.ts`).
- Notifications: 4 fixed messages (`src/lib/notifications.ts`).

## Vocabulary

- **Grave**: an abandoned public GitHub repo. **Spirit / tier** from its haunt score (0–100, 25 per tier):
  Whisper, Restless, Poltergeist, Banshee. **Risen**: brought back.
- **Quest**: one concrete, verifiable fix on a grave (fix the failing build, bump an outdated dependency, resolve a
  TODO, triage stale issues). Worth XP.
- **Perks**: First Candle (1 quest), Grave Digger (3 quests), First Light (1 project risen), Banshee Hushed (raise a
  Banshee-tier grave), Midnight Shift (finish a quest between 00:00 and 05:00 in the user's timezone), Spirit Guide
  (3 projects risen).
- **Soul**: a signed-in user. Rank starts at "Wandering Soul".

## Product decisions (defaults; the owner may change them — ask before contradicting)

1. **Risen** = a pull request from the user's `resurrect/<name>` branch is merged upstream (full reward). A revived
   fork (all quests verified, CI green, a release tagged) also counts as risen, with a smaller reward, because many
   abandoned repos have no one left to merge.
2. **"Light the Candle" is the sign-in.** (Owner decision, changed 2026-12-04.) On the landing page, a signed-out visitor
   who lights the candle goes straight to GitHub sign-in after the lightning strike and the start of the camera push;
   GitHub returns them to `/graveyard` with its normal entrance. Signed-in visitors get the usual in-app transition.
   If the backend can't be reached, fall back to entering the graveyard so the site never dead-ends. The top bar's
   "Sign in with GitHub" pill and the profile prompt remain for anyone who reaches other scenes signed out.
3. **Graves come from** automatic discovery (a scheduled scanner over GitHub search) plus owners "burying" their own
   repos to ask for help.
4. **Read-only GitHub App.** We never write to anyone's GitHub. Users fork and push themselves; we verify through the
   GitHub API and (optionally) webhooks from the app installed on their fork.
5. The `ghost --listen` terminal is a live log of quest verification for launch (a real CLI may come later).
6. Every soul gets one of the 25 avatars (`src/assets/avatars/`) assigned once at sign-up and stored.
