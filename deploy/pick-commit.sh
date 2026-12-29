#!/usr/bin/env bash
# Which commit a deploy that got its turn should put on the site: the newest one on main whose tests passed. Tests take
# different times, and only one deploy waits for its turn (GitHub cancels the one that waited before): the run that gets
# it may be an older commit's, or the only one left after a newer commit's was cancelled.
#   GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_EVENT_NAME, RUNNING (the tag of the image the site runs, or empty)
# Writes sha=… and skip=yes|no. Fails when GitHub does not answer: guessing could put an older version on the site.
set -euo pipefail

sha=""
commits=$(gh api "repos/$GITHUB_REPOSITORY/commits?sha=main&per_page=50" --jq '.[].sha')
for commit in $commits; do
  if [ "$commit" = "$GITHUB_SHA" ]; then sha=$commit; break; fi # this run's own tests passed (needs: test)
  passed=$(gh api "repos/$GITHUB_REPOSITORY/commits/$commit/check-runs?check_name=test" \
    --jq '[.check_runs[] | select(.app.slug == "github-actions" and .conclusion == "success")] | length')
  if [ "$passed" -gt 0 ]; then sha=$commit; break; fi
done
[ -n "$sha" ] || { echo "$GITHUB_SHA is not among the newest commits of main" >&2; exit 1; }

skip=no
# run by hand: always deploys, so it can also put the same commit there again
if [ "$GITHUB_EVENT_NAME" = push ] && [ -n "${RUNNING:-}" ] && [ "$RUNNING" != latest ]; then
  if [[ "$sha" == "$RUNNING"* ]]; then skip=yes
  # deployed from someone's own machine: the site may run a commit main does not know, which is no reason to skip
  elif [ "$(gh api "repos/$GITHUB_REPOSITORY/compare/$RUNNING...$sha" --jq .status 2>/dev/null || true)" = behind ]; then skip=yes
  fi
fi
echo "sha=$sha"
echo "skip=$skip"
