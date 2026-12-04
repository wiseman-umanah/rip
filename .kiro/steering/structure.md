---
inclusion: always
---

# Revenant — structure

```
rip/                         repo root
├─ .kiro/
│  ├─ steering/              product.md, tech.md, structure.md, rules.md (always loaded)
│  └─ specs/NN-<phase>/      brief.md (from the owner), requirements.md, design.md, tasks.md (from Kiro)
├─ docs/roadmap.md           phase status board
├─ scripts/kiro.sh           how Kiro is invoked; run logs go to .kiro/runs/ (git-ignored)
└─ landing_page/             the whole app (name kept: Cloudflare's root directory points here)
   ├─ src/app/               routes: / , /graveyard , /profile (each renders <Experience initial=…/>)
   ├─ src/components/        UI. Scenes: hero.tsx, underworld/, graveyard/, grave-panel/, profile/
   │                         Shared: experience.tsx (stage + scene state), lightning.tsx, haunting.tsx,
   │                         cursor.tsx, launch.tsx (loader), revenant-logo.tsx, ghost.tsx
   ├─ src/lib/               client logic & data. sound.ts, strike.ts, haunt.ts, perks.ts, assets.ts …
   │  └─ api/                (new) typed client functions for /api/*
   ├─ worker/                (new) Cloudflare Worker: index.ts (Hono app), routes/, db/ (Drizzle schema),
   │                         github/ (GitHub App client), jobs/ (cron), lib/
   ├─ migrations/            (new) drizzle-kit SQL migrations for D1
   ├─ public/                static files (sounds/, cursors/, og-image.webp, _headers)
   └─ wrangler.jsonc         Worker config: assets ./out + main worker/index.ts, D1/KV bindings, crons
```

## Conventions

- TypeScript strict; no `any`. Shared types between Worker and frontend live in `landing_page/shared/` (new) and are
  imported by both.
- Components are client components (`"use client"`) as today; keep the cinematic structure: scenes switch inside
  `Experience` via `go()` / `openGrave()` from `components/scene.tsx`, never with full page navigations.
- Comments explain *why* in plain words, as the existing code does. Keep file and function names descriptive.
- One feature per folder; don't grow giant files. Reuse existing helpers (`cn`, `useScene`, sound functions).
