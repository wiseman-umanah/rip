# Revenant

**A haunted graveyard for abandoned open-source code.**

Every dead repo has unfinished business. Read their epitaphs, finish their quests, and watch them rise.

## What's in this repo

| Folder | What it is | Stack |
| --- | --- | --- |
| [`landing_page/`](landing_page/README.md) | The landing page | Next.js 16 (static export), Tailwind CSS 4, TypeScript, Motion |

Each folder is its own project with its own dependencies. Run commands from inside the folder.

The files at the root are design sources:

| File | What it is |
| --- | --- |
| `landing page.png` | The landing page design (1440×1024) |
| `og-image.png` | Social share image (shipped as `landing_page/public/og-image.webp`) |
| `design.md` | Fonts (Delius Swash Caps, DM Mono) and the background colour `#040618` |
| `{Revenant}.txt` | SVG for the `{Revenant}` wordmark |
| `Isolation_Mode.png`, `-1`, `-2` | Landing page artwork: tree, graveyard with pumpkins, zombie hand |
| `Pasted image.png` | The ghost used in the logo and loader |
| `Pasted image (2).png` | Design for "The Public Graveyard" screen (not built yet) |
| `Pasted image (3)`–`(8).png` | Artwork for that screen: ghosts, cobweb, tombstones, candle |

## The landing page

- **Ghost loader:** the ghost floats while the scene's images and fonts load, with a real progress counter. Then it
  flies into its place in the `{Revenant}` logo.
- **Animated entrance:** the ground rises, the tree slides in, the hand claws out of the grave, the pumpkins light up
  and the logo assembles letter by letter.
- **Storm:** canvas lightning strikes behind the hill every few seconds. Each strike lights up the scene and makes the
  ghost's eyes flare.
- **Haunting:** bat flocks cross the sky, a ghost moans, a witch cackles.
- **Sound:** thunder, wind, moans, cackles, bats and a heartbeat on the loader, all synthesised in the browser (no
  audio files to download). Sound is on by default and starts with the visitor's first click, tap or key press, as
  browsers require. The button at the bottom right mutes it. Recordings can replace any effect; see
  `landing_page/src/lib/sound-files.ts`.
- **Accessibility:** with reduced motion turned on, there are no lightning flashes or ambient animation.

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
| Environment variables | `NEXT_PUBLIC_SITE_URL` (live address), `NEXT_PUBLIC_APP_URL` (where the CTA goes) |

Full steps, including the Workers option, are in [`landing_page/README.md`](landing_page/README.md#deploying-to-cloudflare-dashboard--github).
