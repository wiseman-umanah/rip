# Phase 5 — Launch

## Goal

Safe, observable, legally covered, fast on real devices.

## Scope

1. **Environments**: staging and production Workers (separate D1/KV, separate GitHub Apps), `wrangler.jsonc` envs,
   deploy steps documented for the Cloudflare dashboard + GitHub flow.
2. **Monitoring**: Workers logs/observability on; error reporting for Worker and frontend; a health check.
3. **Abuse & limits**: rate limiting on `/api` (per IP and per soul), input validation everywhere (Zod), webhook
   signature checks, CSRF protection for state-changing routes, secure headers (`public/_headers`).
4. **Legal**: privacy policy and terms pages in the site's style (what GitHub data is stored and why, deletion on
   request), account deletion endpoint.
5. **Quality**: test suite in CI (GitHub Actions: lint, type check, build, tests), accessibility pass, performance pass
   on a mid-range phone and laptop (animations, lightning, wall breach).
6. **Domain**: custom domain on the Worker; update `NEXT_PUBLIC_SITE_URL`, GitHub App URLs, OG image URL.

## Acceptance criteria

- Staging deploy from a branch, production from main, both documented.
- CI green; error reporting verified with a test error; privacy/terms live; account deletion works.
