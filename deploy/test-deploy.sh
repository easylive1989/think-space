#!/usr/bin/env bash
# Checks deploy.sh without touching any server: syntax, then the commands a dry run would run, in order.
set -euo pipefail
cd "$(dirname "$0")/.."

bash -n deploy/deploy.sh
if command -v shellcheck >/dev/null; then shellcheck deploy/deploy.sh deploy/test-image.sh deploy/test-deploy.sh deploy/test-deploy-failures.sh; fi

OUT=$(DRY_RUN=1 THINK_HOST=example THINK_URL=https://think.example.test bash deploy/deploy.sh deploy 2>&1)
SHA=$(git rev-parse --short HEAD)
# the version 設定 shows: the commit's date in Taipei and its short sha (web/vite-version.ts)
VERSION=$(TZ=Asia/Taipei git log -1 --format=%cd-%h --date=format-local:%Y.%m.%d)
case "$VERSION" in [0-9][0-9][0-9][0-9].[0-9][0-9].[0-9][0-9]-"$SHA") ;; *) echo "FAIL: version $VERSION"; exit 1 ;; esac
expect_in_order() {
  local rest="$OUT" pattern
  for pattern in "$@"; do
    case "$rest" in
      *"$pattern"*) rest="${rest#*"$pattern"}" ;;
      *) echo "FAIL: missing or out of order: $pattern"; echo "$OUT"; exit 1 ;;
    esac
  done
}
expect_in_order \
  "git status --porcelain" \
  "docker build --platform linux/arm64 --build-arg THINK_VERSION=$VERSION -t think-space:$SHA" \
  "docker save think-space:$SHA | gzip | ssh example" \
  "test -f /home/ubuntu/think-space/.env" \
  "scp deploy/compose.yml deploy/compose.instance.yml deploy/Caddyfile.think-space example:/home/ubuntu/think-space/" \
  "THINK_TAG=$SHA docker compose --env-file /dev/null up -d" \
  "docker inspect -f '{{.State.Health.Status}}' think-space" \
  "curl -fsS https://think.example.test/api/auth/me"

# THINK_BUILD=remote (GitHub Actions): ship the commit's source and build on the VPS instead of here
OUT=$(DRY_RUN=1 THINK_BUILD=remote THINK_HOST=example THINK_URL=https://think.example.test bash deploy/deploy.sh deploy 2>&1)
expect_in_order \
  "git status --porcelain" \
  "git archive --format=tar.gz HEAD | ssh example" \
  "/home/ubuntu/think-space/src" \
  "docker build --build-arg THINK_VERSION=$VERSION -t think-space:$SHA" \
  "THINK_TAG=$SHA docker compose --env-file /dev/null up -d" \
  "curl -fsS https://think.example.test/api/auth/me"
case "$OUT" in *"docker save"*|*"docker build --platform"*) echo "FAIL: remote build still builds or ships an image from here"; echo "$OUT"; exit 1 ;; esac

# secrets stay on the server: nothing copies or prints an env file
case "$OUT" in *"scp .env"*|*"scp deploy/.env"*|*"cat "*".env"*) echo "FAIL: deploy touches .env contents"; exit 1 ;; esac

ROLLBACK=$(DRY_RUN=1 THINK_HOST=example bash deploy/deploy.sh rollback 2>&1)
case "$ROLLBACK" in *".previous-tag"*"docker compose --env-file /dev/null up -d"*) ;; *) echo "FAIL: rollback"; echo "$ROLLBACK"; exit 1 ;; esac

# --- one container per person (docs/superpowers/specs/2026-12-10-instances-design.md) ---
# GITHUB_ACTIONS: empty unless a check asks for it (MASK), so these run the same on a laptop and in CI
dry() { GITHUB_ACTIONS=${MASK:-} DRY_RUN=1 THINK_HOST=example THINK_URL=https://think.example.test THINK_DOMAIN=example.test bash deploy/deploy.sh "$@" 2>&1; }
refuse() { echo "FAIL: $1"; echo "$OUT"; exit 1; }
I=/home/ubuntu/think-space/instances

# 1. with nobody else on the server a deploy runs what it always ran: nothing is done under instances/
OUT=$(dry deploy)
case "$OUT" in *"compose.instance.yml --project-directory"*|*"THINK_INSTANCE="*) refuse "a deploy with no instances touches one" ;; esac
case "$OUT" in *"scp deploy/compose.yml deploy/compose.instance.yml deploy/Caddyfile.think-space example:"*) ;; *) refuse "compose.instance.yml is not shipped" ;; esac

# 2. with two people: one build, Paul's site first, then each of them in turn, each with its own folder, project,
#    container and address
OUT=$(DRY_INSTANCES="alice bob" dry deploy)
expect_in_order \
  "docker build --platform linux/arm64 --build-arg THINK_VERSION=$VERSION -t think-space:$SHA" \
  "cd /home/ubuntu/think-space && THINK_TAG=$SHA docker compose --env-file /dev/null up -d" \
  "docker inspect -f '{{.State.Health.Status}}' think-space\"" \
  "curl -fsS https://think.example.test/api/auth/me" \
  "cd $I/alice && touch limits.env && THINK_INSTANCE=alice THINK_TAG=$SHA docker compose --env-file limits.env -p think-space-alice -f /home/ubuntu/think-space/compose.instance.yml --project-directory . up -d" \
  "docker inspect -f '{{.State.Health.Status}}' think-space-alice" \
  "curl -fsS https://alice.example.test/api/auth/me" \
  "cd $I/bob && touch limits.env && THINK_INSTANCE=bob THINK_TAG=$SHA docker compose --env-file limits.env -p think-space-bob -f /home/ubuntu/think-space/compose.instance.yml --project-directory . up -d" \
  "docker inspect -f '{{.State.Health.Status}}' think-space-bob" \
  "curl -fsS https://bob.example.test/api/auth/me" \
  "deployed think-space:$SHA"
[ "$(grep -c "docker build" <<<"$OUT")" = 1 ] || refuse "the image is built more than once"
# GitHub's logs are public: there, each name is masked before anything prints it
OUT=$(MASK=true DRY_INSTANCES="alice bob" dry deploy)
expect_in_order "::add-mask::alice" "::add-mask::bob" "instances/alice"
case "${OUT%%::add-mask::alice*}" in *alice*) refuse "a name is printed before it is masked" ;; esac
OUT=$(DRY_INSTANCES="alice bob" dry deploy)
case "$OUT" in *"::add-mask::"*) refuse "names are masked outside GitHub Actions" ;; esac
# 9. old images: run the clean-up command itself against a stand-in docker. The three newest stay, and so does one a
#    container still runs (someone rolled back) and one a rollback would go back to
PRUNE=$(sed -n 's/^+ ssh example "\(keep=.*\)"$/\1/p' <<<"$OUT")
[ -n "$PRUNE" ] || refuse "no clean-up of old images"
FAKE=$(mktemp -d)
mkdir -p "$FAKE/bin" "$FAKE/think-space/instances/alice"
echo t7 > "$FAKE/think-space/instances/alice/.previous-tag"
cat > "$FAKE/bin/docker" <<'STUB'
#!/usr/bin/env bash
case "$*" in
  "ps -a"*) printf '%s\n' think-space:t1 think-space:t5 caddy:2 ;;
  images*) printf '%s\n' t1 latest t2 t3 t4 t5 t6 t7 ;;
  rmi*) echo "$2" >> "$FAKE_DIR/removed" ;;
esac
STUB
chmod +x "$FAKE/bin/docker"
(cd "$FAKE" && PATH="$FAKE/bin:$PATH" FAKE_DIR="$FAKE" bash -c "${PRUNE//\/home\/ubuntu/$FAKE}")
[ "$(tr '\n' ' ' < "$FAKE/removed")" = "think-space:t4 think-space:t6 " ] || refuse "old images: removed $(tr '\n' ' ' < "$FAKE/removed")"
rm -rf "$FAKE"

# 3. add: the folder and its .env are made on the server, closed to others; the secret is made there (the command
#    carries the unexpanded $(openssl …)) and Google's client is copied there from Paul's .env, never through here
OUT=$(dry add alice --email alice@example.com --quota 2G)
# shellcheck disable=SC2016
for want in 'umask 077' "$I/alice" 'OWNER_EMAIL=alice@example.com' 'QUOTA_BYTES=2147483648' 'PRIMARY_HOSTS=alice.example.test' \
  'secret=$(openssl rand -hex 32)' 'SESSION_SECRET=$secret' 'grep -E "^GOOGLE_CLIENT_(ID|SECRET)=" "$main"' 'mv "$d/.env.new" "$d/.env"' 'R2_BUCKET='; do
  case "$OUT" in *"$want"*) ;; *) refuse "add: missing $want" ;; esac
done
case "$OUT" in *"docker compose"*) refuse "add starts a container" ;; esac
OUT=$(dry add carol --email carol@example.com --quota 500M); case "$OUT" in *"QUOTA_BYTES=524288000"*) ;; *) refuse "add: 500M" ;; esac
OUT=$(dry add carol --email carol@example.com --quota 1048576); case "$OUT" in *"QUOTA_BYTES=1048576"*) ;; *) refuse "add: bytes" ;; esac
# what is not a name, an email or a size is refused here, before anything reaches the server
refused() {
  if OUT=$(dry "$@"); then refuse "accepted: $*"; fi
  case "$OUT" in *"ssh "*) refuse "reached the server: $*" ;; esac
}
refused add Alice --email a@example.com --quota 1G
refused add -alice --email a@example.com --quota 1G
refused add a_b --email a@example.com --quota 1G
refused add ../x --email a@example.com --quota 1G
refused add "$(printf 'a%.0s' {1..31})" --email a@example.com --quota 1G
for reserved in paul try www admin invite; do refused add "$reserved" --email a@example.com --quota 1G; done
refused add alice --email 'a@example.com; rm -rf /' --quota 1G
refused add alice --email nobody --quota 1G
refused add alice --email a@example.com --quota 0
refused add alice --email a@example.com --quota 2T
refused add alice --email a@example.com --quota lots
# no --quota: 500M, the size every new site starts with
OUT=$(dry add dave --email dave@example.com); case "$OUT" in *"QUOTA_BYTES=524288000"*) ;; *) refuse "add: default 500M" ;; esac
refused add alice --quota 1G
# a flag with nothing after it is refused at once (it used to wait forever)
OUT=$(timeout 10 bash -c 'DRY_RUN=1 THINK_HOST=example bash deploy/deploy.sh add alice --quota 1G --email' 2>&1) && refuse "accepted --email without a value"
case "$OUT" in *"--email needs a value"*) ;; *) refuse "--email without a value: $OUT" ;; esac
refused up ../x
refused stop Paul
refused rollback 'a b'

# add for real, with this machine standing in for the server (ssh runs the command here, in a folder of its own): the
# .env is closed to others, holds a fresh secret and Paul's Google client, and nothing secret is printed
SERVER=$(mktemp -d)
trap 'rm -rf "$SERVER"' EXIT
mkdir -p "$SERVER/bin" "$SERVER/think-space"
# shellcheck disable=SC2016
printf '%s\n' 'OWNER_PASSWORD=pauls-password' 'SESSION_SECRET=pauls-session-secret' 'GOOGLE_CLIENT_ID=client-1' 'GOOGLE_CLIENT_SECRET=g$secret' 'R2_BUCKET=pauls-bucket' > "$SERVER/think-space/.env"
# shellcheck disable=SC2016
printf '#!/usr/bin/env bash\nexec bash -c "${*: -1}"\n' > "$SERVER/bin/ssh"
chmod +x "$SERVER/bin/ssh"
on_server() { GITHUB_ACTIONS="" PATH="$SERVER/bin:$PATH" THINK_HOST=example THINK_DIR="$SERVER/think-space" THINK_DOMAIN=example.test bash deploy/deploy.sh "$@" 2>&1; }
OUT=$(on_server add alice --email alice@example.com --quota 2G) || refuse "add failed"
MADE="$SERVER/think-space/instances/alice/.env"
# ls, not stat: the same on Linux and macOS
case "$(ls -ld "$MADE")" in -rw-------*) ;; *) refuse "add: the .env is open to others" ;; esac
case "$(ls -ld "$SERVER/think-space/instances/alice")" in drwx------*) ;; *) refuse "add: the folder is open to others" ;; esac
# shellcheck disable=SC2016
for want in 'OWNER_EMAIL=alice@example.com' 'OWNER_PASSWORD=' 'QUOTA_BYTES=2147483648' 'PRIMARY_HOSTS=alice.example.test' 'GOOGLE_CLIENT_ID=client-1' 'GOOGLE_CLIENT_SECRET=g$secret' 'R2_BUCKET='; do
  grep -qxF "$want" "$MADE" || refuse "add: the .env has no line $want"
done
grep -Eqx 'SESSION_SECRET=[0-9a-f]{64}' "$MADE" || refuse "add: no fresh session secret"
if grep -q 'pauls-' "$MADE"; then refuse "add: Paul's password, session secret or bucket was copied"; fi
SECRET=$(sed -n 's/^SESSION_SECRET=//p' "$MADE")
# shellcheck disable=SC2016
case "$OUT" in *"$SECRET"*|*'g$secret'*|*client-1*) refuse "add prints a secret" ;; esac
case "$OUT" in *"https://alice.example.test/api/auth/google/callback"*"up alice"*) ;; *) refuse "add does not say what is left to do" ;; esac
# a second add for the same name changes nothing; each site gets a secret of its own
if OUT=$(on_server add alice --email other@example.com --quota 1G); then refuse "add took a name that is already there"; fi
grep -qxF 'OWNER_EMAIL=alice@example.com' "$MADE" || refuse "a refused add changed the .env"
on_server add bob --email bob@example.com --quota 1G > /dev/null || refuse "add bob failed"
[ "$(sed -n 's/^SESSION_SECRET=//p' "$SERVER/think-space/instances/bob/.env")" != "$SECRET" ] || refuse "two sites share a session secret"
# without Google login on the server there is no way in to a site with only OWNER_EMAIL: nothing is made
printf '%s\n' 'OWNER_PASSWORD=pauls-password' > "$SERVER/think-space/.env"
if OUT=$(on_server add carol --email carol@example.com --quota 1G); then refuse "add went on without Google login"; fi
[ ! -e "$SERVER/think-space/instances/carol" ] || refuse "a refused add left a folder"
# half of Google's client is as good as none
printf '%s\n' 'GOOGLE_CLIENT_ID=client-1' > "$SERVER/think-space/.env"
if OUT=$(on_server add carol --email carol@example.com --quota 1G); then refuse "add went on with half of Google's client"; fi
[ ! -e "$SERVER/think-space/instances/carol" ] || refuse "a refused add left a folder"
# the limits are in a file of their own, with nothing secret in it
[ -f "$SERVER/think-space/instances/alice/limits.env" ] || refuse "add made no limits.env"
if grep -v '^#' "$SERVER/think-space/instances/alice/limits.env" | grep -q .; then refuse "limits.env sets something from the start"; fi

# 8. up, stop and rollback <name> touch that one site only; status lists every site
OUT=$(dry up alice)
expect_in_order "test -f $I/alice/.env" "rm -f $I/alice/.stopped" "cd $I/alice && touch limits.env && THINK_INSTANCE=alice THINK_TAG=" "up -d" "think-space-alice" "curl -fsS https://alice.example.test/api/auth/me"
OUT=$(dry stop alice)
expect_in_order "cd $I/alice && touch limits.env && THINK_INSTANCE=alice docker compose --env-file limits.env -p think-space-alice" "down" "touch $I/alice/.stopped"
case "$OUT" in *"down -v"*|*"volume rm"*) refuse "stop removes data" ;; esac
OUT=$(dry rollback alice)
expect_in_order "cat $I/alice/.previous-tag" "cd $I/alice && touch limits.env && THINK_INSTANCE=alice THINK_TAG=previous-tag docker compose --env-file limits.env -p think-space-alice" "think-space-alice" "curl -fsS https://alice.example.test/api/auth/me"
case "$OUT" in *"cd /home/ubuntu/think-space && THINK_TAG"*) refuse "rollback alice touches Paul's site" ;; esac
OUT=$(DRY_INSTANCES="alice bob" DRY_STOPPED="bob" dry status)
case "$OUT" in *"alice"*"bob (stopped)"*) ;; *) refuse "status does not list every site" ;; esac
# a stopped site is left alone by a deploy
OUT=$(DRY_INSTANCES="alice bob" DRY_STOPPED="bob" dry deploy)
case "$OUT" in *"THINK_INSTANCE=bob"*) refuse "a deploy starts a stopped site" ;; esac
case "$OUT" in *"THINK_INSTANCE=alice"*) ;; *) refuse "a deploy skips a running site" ;; esac

# 4. no command reads an env file back or copies one, and compose is never left to read a .env by itself (it prints
#    part of a value with a $ in it as a warning): every compose call names the file it fills ${…} from
for cmd in "deploy" "add alice --email alice@example.com --quota 2G" "up alice" "stop alice" "rollback alice" "status"; do
  # shellcheck disable=SC2086
  OUT=$(DRY_INSTANCES="alice" dry $cmd)
  # add copies Google's client from Paul's .env into the new file, on the server: the one read there is
  # shellcheck disable=SC2016
  READS=$(grep -vF 'grep -E "^GOOGLE_CLIENT_(ID|SECRET)=" "$main"' <<<"$OUT" | grep -vF 'grep -q "^$key=." "$main"' || true)
  if grep -Eq '(^|[^a-z])(scp|cat|grep|sed|awk|head|tail|less|more|source) [^|;&]*[/ ]\.env([^.a-z]|$)|compose[^|;&]* config|printenv|docker exec[^|;&]* env' <<<"$READS"; then refuse "$cmd reads or copies an env file"; fi
  if grep -E 'docker compose' <<<"$OUT" | grep -Evq 'docker compose --env-file (/dev/null|limits\.env) '; then refuse "$cmd lets compose read .env"; fi
done

# values in the server's .env reach the container exactly as written, even with $ in a password or token
if command -v docker >/dev/null; then
  ENV_FILE=deploy/.env
  [ -e "$ENV_FILE" ] && { echo "FAIL: $ENV_FILE exists; move it away first"; exit 1; }
  trap 'rm -rf "$SERVER" "$ENV_FILE"' EXIT
  # the $ is the point: it must reach the container literally
  # shellcheck disable=SC2016
  printf '%s\n' 'OWNER_PASSWORD=ab$cd12345678' 'SESSION_SECRET=x$y' 'TRUST_PROXY=false' > "$ENV_FILE"
  RENDERED=$(docker compose --env-file /dev/null -f deploy/compose.yml config --format json 2>"$SERVER/warnings")
  # compose printed part of a value with a $ in it when it was left to read the .env itself
  [ ! -s "$SERVER/warnings" ] || { echo "FAIL: compose has something to say about the .env:"; cat "$SERVER/warnings"; exit 1; }
  # compose writes a literal $ as $$ in its rendered model; anything else means the value was expanded
  # compose writes a literal dollar sign doubled
  # shellcheck disable=SC2016
  for want in 'ab$$cd12345678' 'x$$y'; do
    case "$RENDERED" in *"\"$want\""*) ;; *) echo "FAIL: compose changed a .env value (wanted $want)"; exit 1 ;; esac
  done
  # behind Caddy: without it every visitor is one address to the limits on guessing, whatever the .env says
  case "$RENDERED" in *'"TRUST_PROXY": "true"'*) ;; *) echo "FAIL: compose.yml does not set TRUST_PROXY"; exit 1 ;; esac
  # Paul's container also answers to think-space-paul, where Caddy sends paul.<domain>
  case "$RENDERED" in *'"think-space-paul"'*) ;; *) echo "FAIL: Paul's container has no think-space-paul alias"; exit 1 ;; esac
  # 10. someone else's site: its own project, container and volume, limits on memory and CPU, the same raw .env
  : > deploy/limits.env
  trap 'rm -rf "$SERVER" "$ENV_FILE" deploy/limits.env' EXIT
  RENDERED=$(cd deploy && THINK_INSTANCE=alice docker compose --env-file limits.env -p think-space-alice -f "$PWD/compose.instance.yml" --project-directory . config --format json 2>"$SERVER/warnings")
  [ ! -s "$SERVER/warnings" ] || { echo "FAIL: compose has something to say about someone's .env:"; cat "$SERVER/warnings"; exit 1; }
  # "think-space" on the edge network is Paul's container alone: nobody else's service may be called that
  case "$RENDERED" in *'"think-space": {'*) echo "FAIL: someone else's container answers to think-space"; exit 1 ;; esac
  # shellcheck disable=SC2016
  for want in '"name": "think-space-alice"' '"container_name": "think-space-alice"' '"think-space-alice_think-data"' '"mem_limit": "1073741824"' '"cpus": 1.5' '"ab$$cd12345678"' '"x$$y"' '"TRUST_PROXY": "true"'; do
    case "$RENDERED" in *"$want"*) ;; *) echo "FAIL: compose.instance.yml: wanted $want"; echo "$RENDERED"; exit 1 ;; esac
  done
  case "$RENDERED" in *'"think-space-paul"'*) echo "FAIL: someone else's container takes Paul's alias"; exit 1 ;; esac
  # the limits come from limits.env; the same names in the .env change nothing
  printf '%s\n' 'THINK_MEMORY=2g' 'THINK_CPUS=3' > deploy/limits.env
  printf '%s\n' 'THINK_MEMORY=8g' 'THINK_TAG=other' >> "$ENV_FILE"
  RENDERED=$(cd deploy && THINK_INSTANCE=alice docker compose --env-file limits.env -p think-space-alice -f "$PWD/compose.instance.yml" --project-directory . config --format json 2>/dev/null)
  case "$RENDERED" in *'"image": "think-space:latest"'*) ;; *) echo "FAIL: the .env decides which image runs"; exit 1 ;; esac
  case "$RENDERED" in *'"mem_limit": "2147483648"'*'"cpus": 3'*|*'"cpus": 3'*'"mem_limit": "2147483648"'*) ;; *) echo "FAIL: THINK_MEMORY and THINK_CPUS do not set the limits"; exit 1 ;; esac
fi

# CI runs every workspace's tests before it deploys (the CLI's tests are its only coverage)
for ws in shared server web cli; do
  grep -q "npm test -w $ws" .github/workflows/deploy.yml || { echo "FAIL: CI does not run the $ws tests"; exit 1; }
done

# every merge to main deploys, and a run by hand; nothing deploys on a schedule
! grep -q '^  schedule:' .github/workflows/deploy.yml || { echo "FAIL: CI still deploys on a schedule"; exit 1; }
grep -q '^  workflow_dispatch:' .github/workflows/deploy.yml || { echo "FAIL: CI cannot be run by hand"; exit 1; }
grep -q "vars.DEPLOY_ENABLED == 'true' && github.ref == 'refs/heads/main' && (github.event_name == 'push' || github.event_name == 'workflow_dispatch')" .github/workflows/deploy.yml \
  || { echo "FAIL: deploy is not limited to merges and manual runs on main of a repository that turned it on"; exit 1; }

echo "DEPLOY SCRIPT OK"
