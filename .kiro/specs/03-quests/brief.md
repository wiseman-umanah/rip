# Phase 3 — Real quests

## Goal

Quests are real, verifiable fixes. Completing them and getting a PR merged raises the grave.

## Scope

1. **Quest generation** per grave from its signals (up to 4): fix the failing build (CI red), bump an outdated
   dependency (named package + target version), resolve a TODO/FIXME (named file), triage stale issues (named issue
   numbers). Each quest stores how it will be verified.
2. **Claiming**: signed-in soul starts a quest → `quest_claims` row; panel shows the fork + `resurrect/<name>` branch
   instructions (with a "Fork on GitHub" link). Several souls may work the same grave.
3. **Verification** (read-only, never trust the browser):
   - CI → check runs on the soul's branch are green.
   - Dependency → manifest on the branch has the bumped version.
   - TODO → the marker is gone from that file on the branch.
   - Issues → the soul's PR references them.
   Triggered by GitHub App webhooks when the app is installed on the fork (push, check_suite, pull_request), and by a
   "Check my work" button + periodic cron otherwise. Results stream into the panel's terminal as a real log.
4. **Push & merge**: detect the soul's PR to upstream; when merged → grave **risen** (full reward). Revived-fork rule:
   all quests verified + CI green + a release tag on the fork → risen (reduced reward). Lightning/choir cinematic stays.
5. **Frontend**: quest list, claim state, verification status, terminal log and "Ship it" read from the API; the
   checkbox becomes "Start quest" / "Check my work" / "Verified".

## Acceptance criteria

- Each verifier has unit tests with recorded GitHub API fixtures; webhook signatures are verified.
- A completion can only come from verified GitHub state.
- End-to-end on a real test repo: claim → push fix → verified → PR merged → risen.
