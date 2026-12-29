#!/usr/bin/env bash
# Builds Think Space here (arm64, like the VPS), ships the image over ssh and restarts it there.
#   deploy/deploy.sh [deploy]   build, upload, restart, wait for health, roll back on failure
#   deploy/deploy.sh rollback   go back to the image that ran before the last deploy
#   deploy/deploy.sh restart    start the running version again, after .env was changed (never "docker compose up" by hand:
#                               it starts "latest", which says nothing about which version that is)
#   deploy/deploy.sh status     container state, counts and how the backup to R2 is doing
# Other people's sites, one container each beside Paul's (docs/superpowers/specs/2026-12-10-instances-design.md); a deploy
# moves every running one to the new version after Paul's, and takes back only the ones that fail:
#   deploy/deploy.sh add <name> --email <owner's Google email> [--quota <500M|2G|bytes>]   make its folder and .env on the server (500M unless --quota)
#   deploy/deploy.sh up <name>         start it (or bring it to the version Paul's site runs)
#   deploy/deploy.sh stop <name>       stop it and keep its data; deploys leave it alone until the next up
#   deploy/deploy.sh restart <name>    the version it runs once more, after its .env was changed
#   deploy/deploy.sh rollback <name>   that site back to the version before its last deploy
# DRY_RUN=1 prints the commands instead of running them. SKIP_URL_CHECK=1 skips the public URL check
# (before Caddy and the Cloudflare Tunnel know the site). THINK_BUILD=remote ships the commit's source and builds on the VPS
# (GitHub Actions: its free machines are x86, the VPS is arm64).
# Remote commands are built here on purpose: $DIR, $tag and friends expand locally before ssh sends them.
# shellcheck disable=SC2029
set -euo pipefail
# the same letters in every locale: a name is checked against [a-z0-9-]
export LC_ALL=C
cd "$(dirname "$0")/.."

HOST=${THINK_HOST:-oracle-arm}
DIR=${THINK_DIR:-/home/ubuntu/think-space}
URL=${THINK_URL:-https://paul.thinkspace.page}
# other people's sites are <name>.$DOMAIN, each in $INSTANCES/<name> on the server
DOMAIN=${THINK_DOMAIN:-thinkspace.page}
INSTANCES=$DIR/instances
DRY=${DRY_RUN:-}

run() { if [ -n "$DRY" ]; then echo "+ $1"; else bash -c "$1"; fi; }
remote() { run "ssh $HOST \"$1\""; }
# remote commands whose output decides what happens next; a dry run assumes the happy answer
ask() { if [ -n "$DRY" ]; then echo "+ ssh $HOST \"$1\"" >&2; echo "${2:-}"; else ssh "$HOST" "$1"; fi; }
# a command the server's shell gets exactly as written here (remote goes through one more shell on this machine)
on_host() { if [ -n "$DRY" ]; then echo "+ ssh $HOST \"$1\""; else ssh "$HOST" "$1"; fi; }
# --env-file /dev/null: compose would otherwise read the folder's .env to fill in ${…} in the compose file, and warn about
# every $ in a password or token there, printing part of the value into the log. The container still gets .env (env_file).
COMPOSE="docker compose --env-file /dev/null"

# The last lines a container that failed wrote. GitHub's logs are public and these may hold the owner's words or the
# backup's bucket: there, it only says where to read them. $1: the container, $2: the command that prints them
show_logs() {
  if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "its log is not printed here (this log is public): on the server, docker logs --tail 80 $1"
  else remote "$2"; fi
}

# the container to wait for: Paul's, or think-space-<name>
wait_healthy() {
  local status="" container=${1:-think-space}
  for _ in $(seq 1 "${THINK_HEALTH_WAIT:-90}"); do
    status=$(ask "docker inspect -f '{{.State.Health.Status}}' $container" healthy || true)
    [ "$status" = healthy ] && return 0
    sleep 1
  done
  echo "container is $status after ${THINK_HEALTH_WAIT:-90}s"
  return 1
}

up() { remote "cd $DIR && THINK_TAG=$1 $COMPOSE up -d && docker tag think-space:$1 think-space:latest"; }

# The version a container runs ($1), or nothing when there is no container; $2: what a dry run pretends. One started by
# hand runs "latest", which names no version: the image itself says which one that is. Nothing when no tag says.
# Fails when the server does not answer.
running_tag() {
  local tag
  tag=$(ask "docker inspect -f '{{.Config.Image}}' $1 2>/dev/null | cut -d: -f2" "$2") || return 1
  # shellcheck disable=SC2016
  [ "$tag" != latest ] || tag=$(ask 'id=$(docker inspect -f "{{.Image}}" '"$1"'); docker images --no-trunc think-space --format "{{.ID}} {{.Tag}}" | grep -v " latest$" | grep -F "$id " | head -n 1 | cut -d" " -f2' "") || return 1
  echo "$tag"
}

# --- other people's sites ---
# a name is a DNS label and a folder: nothing else gets into a command or a path
valid_name() {
  [[ "$1" =~ ^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?$ ]] || return 1
  case "$1" in paul|try|www|admin|invite) return 1 ;; esac
}
need_name() {
  valid_name "${1:-}" || { echo "not a site's name: '${1:-}' (lowercase letters, digits and -, at most 30; paul, try, www, admin and invite are taken)"; exit 2; }
}
# the names under $INSTANCES whose folder holds a file called $1, one a line. The server prints names and then a line
# with a dot: without the dot the answer is not a list (ssh failed), and that is not the same as "nobody".
named_with() {
  local out name
  # $2: what a dry run pretends is there
  out=$(ask "cd $INSTANCES 2>/dev/null && for f in */$1; do [ -e \"\$f\" ] && echo \"\${f%/*}\"; done; echo ." "$2") || out=""
  case "$out" in *.) ;; *) echo "could not list the sites on $HOST" >&2; return 1 ;; esac
  while IFS= read -r name; do
    if valid_name "$name"; then echo "$name"; fi
  done <<<"$out"
}
dry_names() { local n; for n in $1; do echo "$n"; done; echo .; }
all_sites() { named_with .env "$(dry_names "${DRY_INSTANCES:-}")"; }
stopped_sites() { named_with .stopped "$(dry_names "${DRY_STOPPED:-}")"; }
# the sites a deploy moves: every one with a .env that was not stopped by hand
running_sites() {
  local stopped all name
  stopped=$(stopped_sites) || return 1
  all=$(all_sites) || return 1
  stopped=" $(tr '\n' ' ' <<<"$stopped") "
  for name in $all; do case "$stopped" in *" $name "*) ;; *) echo "$name" ;; esac; done
}
# GitHub's logs are public: a name printed after this line shows there as ***
hide_name() { if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::add-mask::$1"; fi; }
# limits.env (THINK_MEMORY, THINK_CPUS) is the only file compose fills the compose file's ${…} from: never the .env, see COMPOSE
site_compose() { echo "docker compose --env-file limits.env -p think-space-$1 -f $DIR/compose.instance.yml --project-directory ."; }
site_at() { echo "cd $INSTANCES/$1 && touch limits.env && THINK_INSTANCE=$1"; }
site_up() { remote "$(site_at "$1") THINK_TAG=$2 $(site_compose "$1") up -d"; }
site_down() { remote "$(site_at "$1") $(site_compose "$1") down"; }
site_reachable() {
  [ -z "${SKIP_URL_CHECK:-}" ] || return 0
  run "curl -fsS https://$1.$DOMAIN/api/auth/me" || { echo "healthy on the server but https://$1.$DOMAIN does not answer: check PRIMARY_HOSTS in its .env and Caddy"; return 1; }
  echo
}
# Moves one site to a version. 1 when it failed: then it is back on the version it ran before, when that is another one.
# Without one to go back to, a first start that never gets healthy is stopped (clearer than restarting forever), and
# anything else is left as it is: a container that is healthy, or that ran before, is not taken away from its owner.
roll_out() {
  local name=$1 tag=$2 ran previous why
  ran=$(running_tag "think-space-$name" "") \
    || { echo "$name: the server did not answer: nothing was changed"; return 1; }
  previous=$ran
  if [ "$previous" = "$tag" ]; then previous=""; fi
  if ! site_up "$name" "$tag"; then why=start
  elif ! wait_healthy "think-space-$name"; then why=health
  elif ! site_reachable "$name"; then why=url
  else
    # only a version that was left for a better one is one to go back to
    if [ -n "$previous" ]; then remote "echo $previous > $INSTANCES/$name/.previous-tag" || true; fi
    return 0
  fi
  show_logs "think-space-$name" "$(site_at "$name") $(site_compose "$name") logs --tail 80" || true
  if [ -n "$previous" ]; then
    echo "rolling $name back to $previous"
    site_up "$name" "$previous" || true
    if wait_healthy "think-space-$name"; then echo "rolled $name back to think-space:$previous"; else echo "$name: the previous version is not healthy either"; fi
  elif [ "$why" = health ] && [ -z "$ran" ]; then
    site_down "$name" || true
    echo "$name: nothing to roll back to: the container is stopped"
  else
    echo "$name: nothing to roll back to: left as it is"
  fi
  return 1
}

deploy() {
  if [ -n "$DRY" ]; then
    echo "+ git status --porcelain"
  elif [ -n "$(git status --porcelain)" ]; then
    echo "uncommitted changes: commit first, so the deployed image matches a commit"; exit 1
  fi
  local tag; tag=$(git rev-parse --short HEAD)
  # the version 設定 shows (web/vite-version.ts): the commit's date in Taipei and its short sha. The image is built
  # without .git, so it is worked out here and passed in.
  local version; version=$(TZ=Asia/Taipei git log -1 --format=%cd-%h --date=format-local:%Y.%m.%d)

  remote "mkdir -p $DIR"
  if [ "${THINK_BUILD:-local}" = remote ]; then
    # exactly the committed tree, unpacked fresh; the VPS keeps Docker's build cache between deploys
    run "git archive --format=tar.gz HEAD | ssh $HOST 'rm -rf $DIR/src && mkdir -p $DIR/src && tar -xz -C $DIR/src'"
    remote "cd $DIR/src && docker build --build-arg THINK_VERSION=$version -t think-space:$tag ."
  else
    run "docker build --platform linux/arm64 --build-arg THINK_VERSION=$version -t think-space:$tag ."
    run "docker save think-space:$tag | gzip | ssh $HOST 'gunzip | docker load'"
  fi
  if [ "$(ask "test -f $DIR/.env && echo yes || echo no" yes)" != yes ]; then
    echo "$HOST:$DIR/.env is missing: create it from deploy/env.example (by hand, on the server)"; exit 1
  fi
  run "scp deploy/compose.yml deploy/compose.instance.yml deploy/Caddyfile.think-space $HOST:$DIR/"

  local previous; previous=$(running_tag think-space "")

  # back to the version before; stop: when there is none, a stopped container is clearer than one restarting forever
  roll_back() {
    if [ -n "$previous" ] && [ "$previous" != "$tag" ]; then
      echo "rolling back to $previous"
      up "$previous" || true
      if wait_healthy; then echo "rolled back to think-space:$previous"; else echo "the previous version is not healthy either"; fi
    elif [ "${1:-}" = stop ]; then
      remote "cd $DIR && $COMPOSE down"
      echo "nothing to roll back to: the container is stopped"
    else
      echo "nothing to roll back to"
    fi
  }

  # compose itself can fail after it took the old container away (a bad compose file, a full disk): back too
  if ! up "$tag"; then
    echo "think-space:$tag could not be started"
    # nothing to go back to: what runs, if anything (this same version, deployed again), is left as it is
    roll_back
    exit 1
  fi
  if ! wait_healthy; then
    show_logs think-space "cd $DIR && $COMPOSE logs --tail 80"
    roll_back stop
    exit 1
  fi

  if [ -z "${SKIP_URL_CHECK:-}" ]; then
    # /api/auth/me goes through the account the host belongs to (多帳號), unlike /api/health, which answers on any host:
    # a PRIMARY_HOSTS that does not name this host fails here, and the version before is put back (the .env stays as
    # it is: fix it there)
    if ! run "curl -fsS $URL/api/auth/me"; then
      echo "healthy on the server but $URL does not answer: check Caddy, cloudflared and PRIMARY_HOSTS in .env"
      roll_back
      exit 1
    fi
    echo
  fi
  # only a version that was left for a better one is one to go back to
  if [ -n "$previous" ] && [ "$previous" != "$tag" ]; then remote "echo $previous > $DIR/.previous-tag"; fi
  # Paul's site runs the new version: now everyone else's, one at a time. One that fails goes back alone.
  local failed="" name sites
  sites=$(running_sites) || { echo "deployed think-space:$tag for $URL, but nobody else's site was touched"; exit 1; }
  for name in $sites; do hide_name "$name"; done
  for name in $sites; do
    if ! roll_out "$name" "$tag"; then failed="$failed $name"; fi
  done
  # Keep the three newest images, any a container still runs (a site that was rolled back) and any a rollback would
  # go back to. Cleaning up is not the deploy: when it fails, say so and go on.
  # shellcheck disable=SC2016
  on_host 'keep=$(docker ps -a --format "{{.Image}}" | sed -n "s/^think-space://p"; cat '"$DIR/.previous-tag $INSTANCES"'/*/.previous-tag 2>/dev/null); docker images think-space --format "{{.Tag}}" | grep -v "^latest$" | tail -n +4 | grep -vxF -e "$keep" | xargs -r -I{} docker rmi think-space:{}' \
    || echo "old images were not removed"
  # build cache older than two weeks goes, so remote builds stay fast without filling the disk
  if [ "${THINK_BUILD:-local}" = remote ]; then remote "docker builder prune -f --filter until=336h >/dev/null" || echo "the build cache was not pruned"; fi
  if [ -n "$failed" ]; then echo "deployed think-space:$tag, but not for:$failed"; exit 1; fi
  echo "deployed think-space:$tag"
}

# a size as bytes: 500M, 2G or a number of bytes, from 1 to 2^40 (QUOTA_BYTES, server/src/config.ts)
bytes_of() {
  local n
  case "$1" in
    *[!0-9MG]*|"") return 1 ;;
    *M) n=${1%M}; [[ "$n" =~ ^[0-9]{1,7}$ ]] || return 1; n=$((10#$n * 1048576)) ;;
    *G) n=${1%G}; [[ "$n" =~ ^[0-9]{1,4}$ ]] || return 1; n=$((10#$n * 1073741824)) ;;
    *) [[ "$1" =~ ^[0-9]{1,13}$ ]] || return 1; n=$((10#$1)) ;;
  esac
  [ "$n" -ge 1 ] && [ "$n" -le 1099511627776 ] || return 1
  echo "$n"
}

add() {
  local name=${1:-} email="" quota=500M bytes
  need_name "$name"
  shift
  while [ $# -gt 0 ]; do
    case "$1" in
      --email|--quota)
        [ $# -ge 2 ] || { echo "$1 needs a value"; exit 2; }
        if [ "$1" = --email ]; then email=$2; else quota=$2; fi
        shift 2 ;;
      *) echo "usage: deploy/deploy.sh add <name> --email <email> [--quota <500M|2G|bytes>]"; exit 2 ;;
    esac
  done
  # only what an address is made of: it goes into a command the server's shell runs
  [[ "$email" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$ ]] || { echo "--email: not an email address: '$email'"; exit 2; }
  bytes=$(bytes_of "$quota") || { echo "--quota: 500M, 2G or a number of bytes, up to 1024G: '$quota'"; exit 2; }
  # Everything secret is made or copied on the server, into the file: the session secret by openssl there, Google's
  # client from Paul's .env by grep. Single quotes: the server's shell expands $d and $(…), not this one.
  # shellcheck disable=SC2016
  local make='set -eu; umask 077; d='"$INSTANCES/$name"'; main='"$DIR/.env"'
[ ! -e "$d" ] || { echo "'"$name"' is already there: $d" >&2; exit 3; }
for key in GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET; do
  grep -q "^$key=." "$main" || { echo "Google login ($key) is not set in $main: a site with OWNER_EMAIL needs it" >&2; exit 4; }
done
secret=$(openssl rand -hex 32)
mkdir -p "$d"
trap "[ -e \"$d/.env\" ] || rm -rf \"$d\"" EXIT
{ printf "%s\n" "OWNER_EMAIL='"$email"'" "OWNER_PASSWORD=" "QUOTA_BYTES='"$bytes"'" "SESSION_SECRET=$secret" "THINK_API_TOKEN=" "PRIMARY_HOSTS='"$name.$DOMAIN"'"
  grep -E "^GOOGLE_CLIENT_(ID|SECRET)=" "$main"
  printf "%s\n" "R2_ACCOUNT_ID=" "R2_ACCESS_KEY_ID=" "R2_SECRET_ACCESS_KEY=" "R2_BUCKET="; } > "$d/.env.new"
printf "%s\n" "# THINK_MEMORY=1g and THINK_CPUS=1.5 unless set here. Nothing secret: compose reads this file to fill in the compose file." > "$d/limits.env"
mv "$d/.env.new" "$d/.env"'
  if [ -n "$DRY" ]; then echo "+ ssh $HOST '$make'"; else ssh "$HOST" "$make"; fi
  cat <<NEXT
made $HOST:$INSTANCES/$name/.env. Before it starts (docs/deploy.md「幫別人開一個網站」):
  1. Google Cloud: add the redirect URI https://$name.$DOMAIN/api/auth/google/callback
  2. R2: a bucket and a token of its own, then fill R2_* in that .env on the server (empty: no backup)
  3. deploy/deploy.sh up $name
NEXT
}

site() {
  local name=${2:-}
  need_name "$name"
  case "$1" in
    up)
      if [ "$(ask "test -f $INSTANCES/$name/.env && echo yes || echo no" yes)" != yes ]; then
        echo "$HOST:$INSTANCES/$name/.env is missing: deploy/deploy.sh add $name … first"; exit 1
      fi
      # the version Paul's site runs: every site runs the same one
      local tag; tag=$(running_tag think-space running-tag)
      if [ -z "$tag" ]; then echo "Paul's site runs no deployed version to start $name with: deploy first"; exit 1; fi
      remote "rm -f $INSTANCES/$name/.stopped"
      roll_out "$name" "$tag" || exit 1
      echo "$name runs think-space:$tag at https://$name.$DOMAIN"
      ;;
    stop)
      site_down "$name"
      remote "touch $INSTANCES/$name/.stopped"
      echo "$name is stopped; its data is kept"
      ;;
  esac
}

rollback() {
  if [ -n "${1:-}" ]; then
    need_name "$1"
    local was; was=$(ask "cat $INSTANCES/$1/.previous-tag 2>/dev/null || true" previous-tag)
    [ -n "$was" ] || { echo "no previous deploy recorded for $1"; exit 1; }
    if [ "$(ask "test -f $INSTANCES/$1/.stopped && echo yes || echo no" no)" = yes ]; then
      echo "$1 is stopped: deploy/deploy.sh up $1 starts it"; exit 1
    fi
    site_up "$1" "$was"
    wait_healthy "think-space-$1"
    site_reachable "$1"
    echo "rolled $1 back to think-space:$was"
    return
  fi
  local previous; previous=$(ask "cat $DIR/.previous-tag 2>/dev/null || true" previous-tag)
  [ -n "$previous" ] || { echo "no previous deploy recorded"; exit 1; }
  up "$previous"
  wait_healthy
  echo "rolled back to think-space:$previous"
}

# The same version once more, with the .env as it is now
restart() {
  local name=${1:-} container=think-space tag
  if [ -n "$name" ]; then need_name "$name"; container=think-space-$name; fi
  tag=$(running_tag "$container" running-tag) || { echo "$HOST did not answer: nothing was changed"; exit 1; }
  [ -n "$tag" ] || { echo "$container runs no deployed version: deploy first"; exit 1; }
  if [ -n "$name" ]; then
    if [ "$(ask "test -f $INSTANCES/$name/.stopped && echo yes || echo no" no)" = yes ]; then
      echo "$name is stopped: deploy/deploy.sh up $name starts it"; exit 1
    fi
    remote "$(site_at "$name") THINK_TAG=$tag $(site_compose "$name") up -d --force-recreate"
  else
    remote "cd $DIR && THINK_TAG=$tag $COMPOSE up -d --force-recreate"
  fi
  wait_healthy "$container" || { echo "not healthy with the .env as it is now: docker logs --tail 80 $container on the server says why"; exit 1; }
  if [ -n "$name" ]; then site_reachable "$name"
  elif [ -z "${SKIP_URL_CHECK:-}" ]; then
    run "curl -fsS $URL/api/auth/me" || { echo "healthy on the server but $URL does not answer: check PRIMARY_HOSTS in .env"; exit 1; }
    echo
  fi
  echo "restarted $container with think-space:$tag"
}

status() {
  remote "docker ps --filter name=think-space --format '{{.Names}} {{.Image}} {{.Status}}'"
  remote "docker exec think-space node --import tsx src/cli/status.ts"
  local stopped all name
  stopped=$(stopped_sites); all=$(all_sites)
  stopped=" $(tr '\n' ' ' <<<"$stopped") "
  for name in $all; do
    case "$stopped" in *" $name "*) echo "$name (stopped)" ;; *) echo "$name https://$name.$DOMAIN" ;; esac
  done
}

case "${1:-deploy}" in
  deploy) deploy ;;
  rollback) rollback "${2:-}" ;;
  restart) restart "${2:-}" ;;
  status) status ;;
  add) shift; add "$@" ;;
  up|stop) site "$1" "${2:-}" ;;
  *) echo "usage: deploy/deploy.sh [deploy|rollback [<name>]|restart [<name>]|status|add <name> --email <email> [--quota <size>]|up <name>|stop <name>]"; exit 2 ;;
esac
