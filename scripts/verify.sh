#!/usr/bin/env bash
# Independent check after each Kiro batch: lint, types, tests, build, and house rule #1 (nothing committed or staged).
#   scripts/verify.sh [expected-HEAD]
set -uo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root/landing_page"
fail=0
step() { printf '── %-10s ' "$1"; shift; if out=$("$@" 2>&1); then echo ok; else echo FAILED; echo "$out" | tail -25; fail=1; fi; }
step lint pnpm lint
step types npx tsc --noEmit
step tests pnpm test
step build pnpm build
rm -rf out
pnpm test 2>&1 | grep -E "^ +Tests " | sed 's/^ */── /'
cd "$root"
if [[ -n "${1:-}" && "$(git rev-parse HEAD)" != "$1" ]]; then echo "!! HEAD moved: something committed"; fail=1; fi
if ! git diff --cached --quiet; then echo "!! files are staged"; fail=1; fi
exit $fail
