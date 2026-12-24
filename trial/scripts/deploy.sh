#!/usr/bin/env bash
# Puts the 本機試用版 on Cloudflare Pages (try.thinkspace.page) from your own computer, by hand: nothing builds or
# deploys it on its own (docs/deploy.md「本機試用版」). It writes trial-feeds.json (the fixed RSS) afresh, keeping
# what a feed that cannot be read has on the live site, builds the site from the commit you are on, checks it, and
# uploads it with wrangler (`npx wrangler login` once; nothing is kept in the repository or on GitHub).
#   npm run deploy -w trial
set -euo pipefail
cd "$(dirname "$0")/../.."

if [ -n "$(git status --porcelain)" ]; then
  echo "note: there are changes not committed; the trial is built with them" >&2
fi
[ -d node_modules ] || npm ci

site="${TRIAL_SITE:-https://try.thinkspace.page}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
curl -fsS --max-time 30 "$site/trial-feeds.json" -o "$work/previous.json" || rm -f "$work/previous.json"
npm run feeds -w trial -- "$work/trial-feeds.json" "$work/previous.json"

TRIAL_BUILD="trial-$(git rev-parse --short=7 HEAD)" TRIAL_FEEDS_FILE="$work/trial-feeds.json" npm run build:site -w trial
node trial/scripts/check-site.mjs

if [ "${TRIAL_NO_UPLOAD:-}" = "1" ]; then
  echo "built trial/dist/site (not uploaded)"
  exit 0
fi
npx --yes wrangler@4.42.0 pages deploy trial/dist/site --project-name think-space-trial --branch main --commit-dirty=true
