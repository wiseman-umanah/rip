# Revenant

**A haunted graveyard for abandoned open-source code.**

Every dead repo has unfinished business. Read their epitaphs, finish their quests, and watch them rise.

## What's in this repo

| Folder | What it is | Stack |
| --- | --- | --- |
| [`landing_page/`](landing_page/README.md) | The site: landing page, The Public Graveyard, grave panel, profile | Next.js 16 (static export), Tailwind CSS 4, TypeScript, Motion |

Each folder is its own project with its own dependencies. Run commands from inside the folder.

The files at the root are the latest design sources:

| File | What it is |
| --- | --- |
| `side.png` | The open grave's side panel |
| `topbar.png` | Top bar with the notification bell and user pill |
| `profile.png` | The profile (header designed; the body box was left open) |
| `cover.png`, `cover_profile.png` | Grave cover art; profile cover |
| `avatars.jpg` | 5×5 avatar sheet (cropped into 25 avatars) |
| `perk_row.png` | The six perks and what earns them |
| `candle.png`, `axe.png`, `skull.png`, `witch_hat.png`, `asteroid.png`, `raven.png` | Perk art |

The site uses WebP copies of all artwork, in `landing_page/src/assets/`.

## The site

Three scenes, one continuous experience: `/` (the gates), `/graveyard` (The Public Graveyard, with each grave at
`/graveyard?grave=<id>`) and `/profile`. Moving between them is always an animated transition, never a page load. The hymn,
thunder and haunting sounds play throughout.

### The gates (`/`)

- **Ghost loader:** the ghost floats while the scene's images and fonts load, with a real progress counter. Then it
  flies into its place in the `{Revenant}` logo.
- **Animated entrance:** the ground rises, the tree slides in, the hand claws out of the grave, the pumpkins light up
  and the logo assembles letter by letter.
- **Storm:** canvas lightning strikes behind the hill every few seconds. Each strike lights up the scene and makes the
  ghost's eyes flare.
- **Haunting:** bat flocks cross the sky, a ghost moans, a witch cackles.
- **Sound:** thunder, wind, moans, cackles, bats and a heartbeat on the loader, synthesised in the browser. The one
  exception is the grave laugh, a public-domain recording (`landing_page/public/sounds/CREDITS.md`). Sound is on by default and starts with the visitor's first click, tap or key press, as
  browsers require. The button at the bottom right mutes it. Recordings can replace any effect; see
  `landing_page/src/lib/sound-files.ts`.
- **Accessibility:** with reduced motion turned on, there are no lightning flashes or ambient animation.

### The transition

"Light the Candle and Enter the Graveyard" is a camera move, not a page load. Lightning strikes overhead, the copy
falls away, the hand sinks back into its grave and the scene pushes into the dark. Meanwhile the `{Revenant}` logo
flies up and shrinks into the graveyard's top bar. The URL changes to `/graveyard` without a reload, and Back plays
the move in reverse. The storm, bats and sound keep going throughout.

### The Public Graveyard (`/graveyard`)

- **Assembles around the logo:** the top-bar rule draws across, the search bar unrolls, the title rises letter by
  letter, the status line types itself, and the grave cards rise out of the ground in waves.
- **Cobweb and spiders:** the web opens from the corner and a spider lowers itself on a thread, then walks the web,
  climbing back up and dropping again now and then. Small spiders crawl over the page and scatter from the cursor.
- **Ghosts:** they float at the bottom corners and lean toward the cursor. They shy away if it comes too close, and a
  click makes them moan, whirl and vanish for a moment.
- **Grave cards:** each tilts toward the cursor with a candle-coloured light following the mouse, the candles
  flicker, and the rims catch the lightning. "Open Grave" shakes the headstone loose, lets a spirit out, flashes
  blood-red at the edges of the screen and plays a deep man's laugh.
- **Search:** "Search the dead" filters by name, language, cause of death or spirit, and the status line retypes.
- **Sound:** a choir's hymn hums under the thunder for the whole visit.
- **Data:** the graves are sample data in `landing_page/src/lib/repos.ts`, ready to be swapped for real repos.

### An open grave (`/graveyard?grave=<id>`)

"Open Grave" makes the headstone judder. Then glowing cracks spread across the right-hand wall, the wall breaks open
along a jagged edge (the screen shakes, stone shards fly out, the edges flash blood-red), and a ghostly man's laugh rolls
out of the dark. The side panel assembles: cover art, cause of death, how long it's been silent, the haunt meter, the
repository tree and four quests. Fixing a quest plays a chime and floats up its XP. The terminal logs the work and files
flip from "Needs Fix" to "Fixed". Fix all four and "Push & merge" unlocks: lightning, a choir swell, and the grave
**rises**. Its card turns green and the status line counts it. Esc, the ✕ or clicking outside seals the grave again.

### The top bar and profile (`/profile`)

The top bar now has the user pill from `topbar.png`. The bell tolls and swings, and opens "Whispers from the dark",
whose notifications lead to graves. Clicking the avatar moves to the profile: the graves sink, the cover lowers like a
curtain, and the avatar flies out of the pill into place. Then the name, badges and earned perks arrive, along with a
year of **graveyard shifts** (an activity grid, filling the box left open in `profile.png`), stats, all six perks
(earned ones glow, locked ones wait in the dark) and the graves you're tending. Every page load draws a new avatar
from the 25 until the backend binds one to the account.

### The cursor

On a mouse or trackpad the cursor is a bone-white arrow, and a skeletal finger over anything clickable. The browser
draws it, so it never lags. A will-o'-wisp trails behind it: it stretches when you move fast, circles you when you
stop, swells over buttons, sparks on click and blazes when lightning strikes. On touch screens every tap leaves a
burst of ghost-light. With reduced motion turned on there's no wisp and no bursts.

### Sample data

Graves (`src/lib/repos.ts`), the user (`src/lib/user.ts`), notifications (`src/lib/notifications.ts`) and quest
progress (`src/lib/progress.ts`, in memory, resets on reload) are all stand-ins for the backend.

## Quick start

```bash
cd landing_page
pnpm install
pnpm dev          # http://localhost:3000
```

```bash
pnpm build        # static site in landing_page/out
pnpm start        # serve that build locally
```

## Deploying

The landing page deploys to Cloudflare Pages from GitHub:

| Setting | Value |
| --- | --- |
| Root directory | `landing_page` |
| Build command | `pnpm build` |
| Build output directory | `out` |
| Environment variables | `NEXT_PUBLIC_SITE_URL` (live address) |

Full steps, including the Workers option, are in [`landing_page/README.md`](landing_page/README.md#deploying-to-cloudflare-dashboard--github).
