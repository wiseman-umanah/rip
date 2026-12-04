# Phase 5 — Launch: design record

Built directly from `brief.md` (no Kiro run).

| Area | Decision |
| --- | --- |
| Environments | `env.staging` in `wrangler.jsonc` (Worker `rip-staging`, own D1/KV/App, placeholder ids for the owner). Workers Builds: `main` → `rip`, `staging` → `rip-staging`. |
| Monitoring | Workers Logs (`observability.enabled`). Worker errors: `unhandled error <name> <method> <path>`. Browser errors → `POST /api/errors` (Zod, same-origin only, ≤ 4 KB, scrubbed) → `client error {…}`. No third-party service. `GET /api/health?deep=1` checks D1 and KV. Owner test: `POST /api/admin/test-error` (ADMIN_TOKEN). |
| Rate limits | Cloudflare rate limiting binding: `IP_LIMITER` 120/min per IP on `/api/*` (webhook and health exempt); `SOUL_LIMITER` 30/min per soul on signed-in writes (in `guard` and bury). Off in `development`; a failing limiter lets requests through. |
| Headers | API: Hono `secureHeaders` (`default-src 'none'`, DENY, HSTS, CORP same-site). Site: `public/_headers` CSP allowing only self (inline script/style needed by the static export and Motion). Checked in headless Chromium against `wrangler dev`: scripts, images and API calls load. |
| CSRF | Existing origin guard on every signed-in write, now shared as `worker/middleware/guard.ts`. |
| Legal | `/privacy`, `/terms` (static pages, site style), linked from landing, sign-in prompt and profile. Text describes the real data model; owner to review. |
| Account deletion | `DELETE /api/me` (guard) deletes the user; FK cascades remove everything else; buried graves keep, burier cleared. Two-step UI on the profile. |
| CI | `.github/workflows/ci.yml`: install, lint, tsc, tests, build on push to main/staging and PRs. |
| Domain | Documented owner steps (custom domain, `NEXT_PUBLIC_SITE_URL`, GitHub App URLs). |
| Performance | Reviewed: lightning skips hidden tabs, rAF loops pause when hidden, canvas DPR capped at 2, cursor off on coarse pointers, reduced motion honoured. Not profiled on real devices (owner step). |
