# Revenant — landing page

A haunted graveyard for abandoned open-source code.

Next.js 16 (App Router, Turbopack) · Tailwind CSS 4 · TypeScript · Motion

```bash
pnpm install
pnpm dev          # http://localhost:3000
pnpm build && pnpm start   # serves the static export in out/
```

## Environment

| Variable               | Purpose                                                                 |
| ---------------------- | ----------------------------------------------------------------------- |
| `NEXT_PUBLIC_APP_URL`  | Where "Light the Candle and Enter the Graveyard" goes (empty: stays put) |
| `NEXT_PUBLIC_SITE_URL` | Public origin, used to make the OG image URL absolute                   |

## How it fits together

- `components/launch.tsx`: the ghost loading screen. Preloads the scene images and fonts with a real
  progress counter, then the ghost flies into the `{Revenant}` logo (shared `layoutId`).
- `components/revenant-logo.tsx`: the wordmark from `{Revenant}.txt`, each letter its own path, plus the ghost.
- `components/ghost.tsx`: the ghost artwork with an SVG face. Blinks; eyes flare red on a strike.
- `components/lightning.tsx`: canvas lightning, sky flash, and the `--flash` CSS variable (0..1) that
  the tree, ground, hand, pumpkins and logo use to light up.
- `lib/strike.ts`: strike event bus. `onStrike(fn)` to react, `requestStrike()` to call one down.
- `lib/sound.ts`: every sound, synthesised with Web Audio (no files): thunder, wind, ghost moans, a
  witch's cackle, bats, and the loader's heartbeat + drone. Sound is on by default; browsers only allow
  audio after a first click/tap/key press, so until then the bottom-right sound button pulses.
- `lib/sound-files.ts`: drop recordings in `public/sounds/` and list them here to replace any synthesised effect.
- `components/haunting.tsx`: every 10–20s a flock of bats crosses the sky, a ghost moans (the logo ghost
  fades) or a witch cackles (the pumpkins flare). Big strikes can scare bats out too.

Images live in `src/assets` as WebP; the OG image is `public/og-image.webp`.
With `prefers-reduced-motion`, lightning does not flash (strikes only rumble) and ambient loops stop.

## Deploying to Cloudflare (dashboard + GitHub)

The site is a static export (`output: "export"`): `pnpm build` writes plain files to `out/`.

**Cloudflare Pages:** Workers & Pages → Create → Pages → Connect to Git → pick the repo, then:

| Setting                | Value                                         |
| ---------------------- | --------------------------------------------- |
| Framework preset       | None (or "Next.js (Static HTML Export)")       |
| Root directory         | `landing_page` (if the repo root is `rip/`)    |
| Build command          | `pnpm build`                                  |
| Build output directory | `out`                                         |
| Env vars (build)       | `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_APP_URL` |

Node comes from `.node-version` (22), pnpm from `packageManager` in package.json. If the build log
shows the wrong pnpm, add the env var `PNPM_VERSION=12.15.0`.

**Or as a Worker:** Workers & Pages → Create → Import a repository → same root directory, build command
`pnpm build`, deploy command `npx wrangler deploy` (reads `wrangler.jsonc`, which serves `out/`).

`public/_headers` sets long caching on hashed assets and basic security headers; both options honour it.
