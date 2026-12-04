#!/usr/bin/env bash
# Run one Kiro CLI job for a phase of the roadmap, headless, and keep a log of it.
#
#   scripts/kiro.sh <phase> <step> <prompt-file> [default|spec]
#
#   phase        spec folder name, e.g. 01-auth
#   step         short label for the log, e.g. spec, task-1, fix-lint
#   prompt-file  markdown file with the instructions for this run
#   mode         Kiro mode (default: "default")
#
#   KIRO_RESUME=1 scripts/kiro.sh …   continues the most recent Kiro conversation in this folder
#                                      (e.g. to answer a spec-mode question and move to the next stage).
#
# Writes the full event stream to .kiro/runs/<time>-<phase>-<step>.jsonl and prints Kiro's final message
# and the credits used. Afterwards it checks that Kiro didn't commit or stage anything (house rule #1).
set -euo pipefail

phase=${1:?phase}
step=${2:?step}
prompt_file=${3:?prompt file}
mode=${4:-default}

root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
mkdir -p .kiro/runs
log=".kiro/runs/$(date +%Y%m%d-%H%M%S)-${phase}-${step}.jsonl"

head_before=$(git rev-parse HEAD 2>/dev/null || echo none)

prompt=$(cat "$prompt_file")
resume=()
[[ "${KIRO_RESUME:-0}" == "1" ]] && resume=(--resume)

# Kiro's server sometimes drops long runs ("TRANSIENT" errors). Resume the same session up to 3 times.
attempt=0
while :; do
  set +e
  kiro-cli chat "${resume[@]}" \
    --no-interactive \
    --trust-workspace \
    --trust-all-tools \
    --mode "$mode" \
    --output-format stream-json \
    "$prompt" >>"$log" 2>>"${log%.jsonl}.err"
  status=$?
  set -e
  transient=$(jq -r 'select(.type=="runError") | .data.retryErrorType' "$log" 2>/dev/null | tail -1)
  finished=$(jq -r 'select(.type=="runFinished") | .data.status' "$log" 2>/dev/null | tail -1)
  if [[ -n "$finished" || "$transient" != "TRANSIENT" || $attempt -ge 3 ]]; then break; fi
  attempt=$((attempt + 1))
  echo "── connection dropped; resuming the session (attempt $attempt/3)…" >&2
  echo '{"type":"runnerNote","data":"resumed after transient error"}' >>"$log"
  sleep 20
  resume=(--resume)
  prompt="The connection dropped mid-run. Continue exactly where you left off with the same instructions. Check what is already done (files on disk, ticked tasks) before redoing anything."
done

echo "── Kiro run: $phase / $step (mode: $mode, exit: $status)"
echo "── log: $log"
jq -r 'select(.type=="runFinished") | .data.finalText' "$log" 2>/dev/null | tail -c 6000 || true
jq -r 'select(.type=="metadata" and .data.meteringUsage) | .data.meteringUsage[] | .value' "$log" 2>/dev/null \
  | awk '{s+=$1} END {if (NR) printf "── credits used: %.2f\n", s}'

head_after=$(git rev-parse HEAD 2>/dev/null || echo none)
if [[ "$head_before" != "$head_after" ]]; then
  echo "!! WARNING: HEAD moved ($head_before → $head_after). Kiro created a commit, which breaks house rule #1." >&2
fi
if ! git diff --cached --quiet 2>/dev/null; then
  echo "!! WARNING: files are staged. Kiro ran git add, which breaks house rule #1." >&2
fi
exit $status
