#!/usr/bin/env bash
# Checks every TypeScript file with a proof (a `//@` spec, docs/pdd-kit.md) with the pdd-kit on PATH: the Lean files are
# the ones its code gives today (`trust` alone does not see that), every function is proven, and the code is written in
# what LemmaScript is known to translate faithfully.
set -uo pipefail
cd "$(git rev-parse --show-toplevel)" || exit 1
export NODE_NO_WARNINGS=1
out=$(mktemp -d); trap 'rm -rf "$out"' EXIT

# the proven files of one workspace, in one go
check() {
  local workspace=$1 files file report problems failed=0; shift; files=("$@")
  # the workspace's own .lake settings, which git does not hold; the verifier is downloaded once a computer
  (cd "$workspace" && pdd-kit tool lemmascript install >/dev/null) || return 1
  # (each report only reads, so all at once)
  for file in "${files[@]}"; do
    pdd-kit tool lemmascript report "$file" >"$out/${file//\//_}.report" 2>&1 &
  done
  wait
  for file in "${files[@]}"; do
    report=$(cat "$out/${file//\//_}.report")
    problems=$(grep -E '^(UNFAITHFUL|DIFFERS|NO PROOF)' <<<"$report")
    # (a report that could not be made says neither this nor anything else to go by)
    grep -q '^The generated files are what the project holds' <<<"$report" || problems+=$'\nits Lean files are not what its code gives (run lsc gen), or it could not be read:\n'$(tail -5 <<<"$report")
    [ -z "$problems" ] || { printf 'FAIL %s\n%s\n' "$file" "$problems"; failed=1; }
  done
  pdd-kit tool lemmascript trust "${files[@]}" 2>&1 | tee "$out/$workspace.trust" || failed=1
  grep -q '^trust account: justified' "$out/$workspace.trust" || failed=1
  return $failed
}

files=$(git grep --untracked -lE '^ *//@ (requires|ensures|invariant)' -- 'server/src/*.ts' 'shared/src/*.ts' 'web/src/*.ts' 'cli/src/*.ts')
[ -n "$files" ] || { echo "no file with a proof was found"; exit 1; }
pids=(); names=()
for workspace in $(cut -d/ -f1 <<<"$files" | sort -u); do
  # (paths have no spaces) shellcheck disable=SC2046
  check "$workspace" $(grep "^$workspace/" <<<"$files") >"$out/$workspace.log" 2>&1 &
  pids+=($!); names+=("$workspace")
done
failed=0
for i in "${!pids[@]}"; do
  if wait "${pids[$i]}"; then state=PASS; else state=FAIL; failed=1; fi
  echo "== $state ${names[$i]}"; cat "$out/${names[$i]}.log"
done
exit $failed
