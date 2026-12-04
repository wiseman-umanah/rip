Answers from the owner's side, so continue with the design and then the task list:

1. Timezone: yes, capture it on the login redirect (`tz`), validate it, store it on the user; `UTC` fallback.
2. Sessions: yes, 30 days, renewed when fewer than 15 days remain.
3. Yes, a short themed message on `auth=failed` / `auth=denied` is in scope (Requirement 12.7).
4. Sign-in only this phase. The app becomes installable in phase 3 (webhooks). Configure "Request user
   authorization (OAuth) during installation" accordingly and document it.

Also: sessions use random tokens stored as SHA-256 hashes, so no separate session signing key is needed unless the
design uses one for something specific (e.g. signing the state cookie); drop it from Requirement 15.1 otherwise.

Now write `design.md`, then `tasks.md`, exactly as the original instructions describe (`.kiro/prompts/01-auth-spec.md`).
No implementation code, no installs, no changes outside `.kiro/specs/01-auth/`. Don't commit or stage anything.
If spec mode asks for approval between design and tasks, treat this message as approval and continue to tasks.
