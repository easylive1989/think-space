#!/usr/bin/env bash
# Runs pick-commit.sh against a stand-in gh: main is c4 c3 c2 c1 (newest first), PASSED are the ones whose tests passed.
set -euo pipefail
cd "$(dirname "$0")/.."
STUBS=$(mktemp -d)
trap 'rm -rf "$STUBS"' EXIT
cat > "$STUBS/gh" <<'STUB'
#!/usr/bin/env bash
[ -z "${DOWN:-}" ] || exit 1
case "$2" in
  *"/commits?"*) printf '%s\n' c4 c3 c2 c1 ;;
  *"/check-runs"*) c=${2#*commits/}; c=${c%%/*}; case " $PASSED " in *" $c "*) echo 1 ;; *) echo 0 ;; esac ;;
  *"/compare/"*) pair=${2##*/}; a=${pair%%...*}; b=${pair##*...}; [[ "$a" == c* ]] || exit 1
    if [ "${a#c}" -gt "${b#c}" ]; then echo behind; else echo ahead; fi ;;
esac
STUB
chmod +x "$STUBS/gh"
FAILS=0
# name, expected answer, then the environment
check() {
  local name=$1 want=$2 got; shift 2
  got=$(env PATH="$STUBS:$PATH" GITHUB_REPOSITORY=o/r GITHUB_EVENT_NAME=push PASSED="" "$@" bash deploy/pick-commit.sh 2>/dev/null | tr '\n' ' ') || got="failed "
  [ "$got" = "$want " ] || { echo "FAIL: $name: got '$got'"; FAILS=$((FAILS + 1)); }
}
check "the newest commit deploys itself" "sha=c4 skip=no" GITHUB_SHA=c4 RUNNING=c3
check "an older commit's run deploys the newer one that passed" "sha=c3 skip=no" GITHUB_SHA=c2 RUNNING=c1 PASSED="c3 c2"
check "a newer commit whose tests did not pass is not deployed" "sha=c2 skip=no" GITHUB_SHA=c2 RUNNING=c1 PASSED="c1"
check "nothing to do when the site runs the newest" "sha=c3 skip=yes" GITHUB_SHA=c2 RUNNING=c3 PASSED="c3"
check "an older commit never goes over a newer one" "sha=c2 skip=yes" GITHUB_SHA=c2 RUNNING=c4
check "by hand the same commit goes again" "sha=c4 skip=no" GITHUB_SHA=c4 RUNNING=c4 GITHUB_EVENT_NAME=workflow_dispatch
check "a first deploy" "sha=c4 skip=no" GITHUB_SHA=c4 RUNNING=
check "an image started by hand" "sha=c4 skip=no" GITHUB_SHA=c4 RUNNING=latest
check "a version main does not know" "sha=c4 skip=no" GITHUB_SHA=c4 RUNNING=x9
check "a commit that is not on main" "failed" GITHUB_SHA=c9 RUNNING=c1
check "GitHub does not answer" "failed" GITHUB_SHA=c4 RUNNING=c1 DOWN=1
[ "$FAILS" -eq 0 ] || exit 1
echo "PICK COMMIT OK"
