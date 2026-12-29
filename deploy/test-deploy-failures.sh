#!/usr/bin/env bash
# Runs deploy.sh for real against stand-in ssh/scp/docker/curl/git, to check the paths a dry run cannot reach:
# failed health checks, rollbacks, first deploys. Nothing leaves this machine.
set -euo pipefail
cd "$(dirname "$0")/.."

STUBS=$(mktemp -d)
trap 'rm -rf "$STUBS"' EXIT
REAL_GIT=$(command -v git)

# the "server": state files stand in for the running container and .previous-tag
cat > "$STUBS/ssh" <<'STUB'
#!/usr/bin/env bash
cmd="${*: -1}"
echo "ssh $cmd" >> "$STUB_DIR/log"
# whose site a command is about: "" is Paul's, otherwise the name of someone else's (think-space-<name>, instances/<name>/)
who=""
if [[ "$cmd" =~ instances/([a-z0-9-]+)([/\ ]|$) ]] || [[ "$cmd" =~ think-space-([a-z0-9-]+)$ ]]; then who="-${BASH_REMATCH[1]}"; fi
case "$cmd" in
  *"docker load"*|*"tar -xz"*) cat > /dev/null ;;
  # add: the folder is already there
  *"umask 077"*) [ -z "${STUB_EXISTS:-}" ] || { echo "already there" >&2; exit 3; } ;;
  # which sites there are, and which of them are stopped: names, then the dot that says the list is whole
  *"for f in */.env"*) [ -z "${STUB_NO_LIST:-}" ] || exit 255; for n in ${STUB_INSTANCES:-}; do echo "$n"; done; echo . ;;
  *"for f in */.stopped"*) for n in ${STUB_STOPPED:-}; do echo "$n"; done; echo . ;;
  *"test -f"*".env"*) echo yes ;;
  *"test -f"*".stopped"*) case " ${STUB_STOPPED:-} " in *" ${who#-} "*) echo yes ;; *) echo no ;; esac ;;
  # like the real "docker inspect … | cut -d: -f2": just the tag, empty (and still exit 0) without a container
  *"{{.Config.Image}}"*) [ -z "${STUB_NO_INSPECT:-}" ] || exit 255; who=""; [[ "$cmd" =~ think-space-([a-z0-9-]+)\ 2 ]] && who="-${BASH_REMATCH[1]}"; [ -s "$STUB_DIR/running$who" ] && cut -d: -f2 "$STUB_DIR/running$who" ;;
  # which version the image called "latest" is
  *"{{.ID}} {{.Tag}}"*) echo "${STUB_LATEST_IS:-}" ;;
  # the server's shell runs the whole command, "|| true" included
  *"cat "*".previous-tag"*"|| true"*) [ -s "$STUB_DIR/previous$who" ] && cat "$STUB_DIR/previous$who" ;;
  *"cat "*".previous-tag"*) [ -s "$STUB_DIR/previous$who" ] && cat "$STUB_DIR/previous$who" || { echo "cat: .previous-tag: No such file" >&2; exit 1; } ;;
  *"> "*".previous-tag"*) echo "$cmd" | sed -E 's/.*echo ([^ ]+) >.*/\1/' > "$STUB_DIR/previous$who" ;;
  *"THINK_TAG="*"docker compose"*"up -d"*)
    # compose itself fails for one site and version (a bad compose file, a full disk): nothing is started
    if [ -n "$who" ] && [ "$who" = "-${STUB_UP_FAIL_INSTANCE:-}" ] && [[ "$cmd" == *"THINK_TAG=${STUB_UP_FAIL_TAG:-none} "* ]]; then echo "compose: cannot start" >&2; exit 1; fi
    if [ -z "$who" ] && [[ "$cmd" == *"THINK_TAG=${STUB_UP_FAIL_MAIN:-none} "* ]]; then echo "compose: cannot start" >&2; exit 1; fi
    echo "$cmd" | sed -E 's/.*THINK_TAG=([^ ]+) .*/\1/' > "$STUB_DIR/up$who" ;;
  *"{{.State.Health.Status}}"*)
    bad="${STUB_BAD_TAG:-}"; [ -n "$who" ] && { bad=""; [ "$who" = "-${STUB_BAD_INSTANCE:-}" ] && bad="${STUB_BAD_INSTANCE_TAG:-}"; }
    [ -n "$bad" ] && [ "$(cat "$STUB_DIR/up$who" 2>/dev/null)" = "$bad" ] && echo unhealthy || echo healthy ;;
esac
exit 0
STUB
# the stubs' own $ variables must stay unexpanded until the stubs run
# shellcheck disable=SC2016
for c in scp docker; do printf '#!/usr/bin/env bash\necho "%s $*" >> "$STUB_DIR/log"\n' "$c" > "$STUBS/$c"; done
# shellcheck disable=SC2016
printf '#!/usr/bin/env bash\necho "curl $*" >> "$STUB_DIR/log"\n[ -z "${STUB_CURL_FAIL:-}" ] || exit 1\n[ -z "${STUB_CURL_FAIL_HOST:-}" ] || case "$*" in *"//$STUB_CURL_FAIL_HOST."*) exit 1 ;; esac\n' > "$STUBS/curl"
# shellcheck disable=SC2016
printf '#!/usr/bin/env bash\n[ "$1 $2" = "status --porcelain" ] && exit 0\nexec %s "$@"\n' "$REAL_GIT" > "$STUBS/git"
chmod +x "$STUBS"/*

SHA=$(git rev-parse --short HEAD)
scenario() {
  rm -f "$STUBS"/log "$STUBS"/running* "$STUBS"/previous* "$STUBS"/up*
  touch "$STUBS/log"
}
deploy() { GITHUB_ACTIONS="${ON_GITHUB:-}" PATH="$STUBS:$PATH" STUB_DIR="$STUBS" THINK_HOST=example THINK_DOMAIN=example.test THINK_HEALTH_WAIT=2 SKIP_URL_CHECK=${SKIP_URL_CHECK-1} bash deploy/deploy.sh "$@" 2>&1; }
FAILS=0
fail() { echo "FAIL: $*"; echo "--- output"; echo "$OUT"; echo "--- remote commands"; cat "$STUBS/log"; FAILS=$((FAILS + 1)); return 1; }

# 1. rollback with nothing recorded says so instead of dying on cat
s1() {
  scenario
  OUT=$(deploy rollback) && { fail "rollback without history should fail"; return; }
  case "$OUT" in *"no previous deploy recorded"*) ;; *) fail "rollback without history: no friendly message" ;; esac
}
s1 || true

# 2. a deploy that never gets healthy goes back to the previous image and waits until that one is healthy
s2() {
  scenario
  echo "think-space:old1234" > "$STUBS/running"
  OUT=$(STUB_BAD_TAG=$SHA deploy deploy) && { fail "unhealthy deploy should fail"; return; }
  [ "$(cat "$STUBS/up")" = old1234 ] || { fail "did not roll back to old1234"; return; }
  tail -n +"$(grep -n "THINK_TAG=old1234" "$STUBS/log" | cut -d: -f1)" "$STUBS/log" | grep -q "{{.State.Health.Status}}" \
    || { fail "rollback did not wait for health"; return; }
  case "$OUT" in *"rolled back to think-space:old1234"*) ;; *) fail "rollback outcome not reported" ;; esac
}
s2 || true

# 2b. what the container wrote is shown on one's own machine, and never in GitHub's public log
s2b() {
  scenario
  echo "think-space:old1234" > "$STUBS/running"
  OUT=$(STUB_BAD_TAG=$SHA deploy deploy) && { fail "unhealthy deploy should fail"; return; }
  grep -q "logs --tail 80" "$STUBS/log" || { fail "the container's log is not shown"; return; }
  scenario
  echo "think-space:old1234" > "$STUBS/running"
  OUT=$(ON_GITHUB=true STUB_BAD_TAG=$SHA deploy deploy) && { fail "unhealthy deploy should fail"; return; }
  ! grep -q "logs --tail" "$STUBS/log" || { fail "the container's log is printed in GitHub's public log"; return; }
  scenario
  echo "think-space-alice:old1234" > "$STUBS/running-alice"
  OUT=$(ON_GITHUB=true STUB_INSTANCES=alice STUB_BAD_INSTANCE=alice STUB_BAD_INSTANCE_TAG=$SHA deploy deploy) && { fail "a site that fails should fail the deploy"; return; }
  ! grep -q "logs --tail" "$STUBS/log" || fail "someone else's log is printed in GitHub's public log"
}
export STUB_INSTANCES STUB_BAD_INSTANCE STUB_BAD_INSTANCE_TAG
s2b || true

# 3. a failing first deploy (nothing to go back to) stops the container instead of leaving it restarting
s3() {
  scenario
  OUT=$(STUB_BAD_TAG=$SHA deploy deploy) && { fail "unhealthy first deploy should fail"; return; }
  grep -q "docker compose --env-file /dev/null down" "$STUBS/log" || fail "first failed deploy left the container running"
}
s3 || true

# 4. an image started by hand as "latest" is not a version to roll back to
s4() {
  scenario
  echo "think-space:latest" > "$STUBS/running"
  OUT=$(deploy deploy) || { fail "healthy deploy failed"; return; }
  [ ! -s "$STUBS/previous" ] || fail "recorded $(cat "$STUBS/previous") as the previous version"
}
s4 || true

# 4b. … unless its image is one that was deployed: that version is what it goes back to
s4b() {
  scenario
  echo "think-space:latest" > "$STUBS/running"
  OUT=$(STUB_LATEST_IS=old1234 STUB_BAD_TAG=$SHA deploy deploy) && { fail "unhealthy deploy should fail"; return; }
  [ "$(cat "$STUBS/up")" = old1234 ] || fail "did not go back to the version that ran as latest"
}
export STUB_LATEST_IS STUB_UP_FAIL_MAIN
s4b || true

# 4c. compose cannot start the new version: back to the one before, not a site left down
s4c() {
  scenario
  echo "think-space:old1234" > "$STUBS/running"
  OUT=$(STUB_UP_FAIL_MAIN=$SHA deploy deploy) && { fail "a deploy compose could not start should fail"; return; }
  [ "$(cat "$STUBS/up" 2>/dev/null)" = old1234 ] || { fail "the site was not put back on old1234"; return; }
  case "$OUT" in *"rolled back to think-space:old1234"*) ;; *) fail "rollback outcome not reported" ;; esac
}
s4c || true

# 4c'. … and when that is the version already running (deployed again), it is left running
s4c2() {
  scenario
  echo "think-space:$SHA" > "$STUBS/running"
  OUT=$(STUB_UP_FAIL_MAIN=$SHA deploy deploy) && { fail "a deploy compose could not start should fail"; return; }
  if grep -q "compose.* down" "$STUBS/log"; then fail "the running site was taken down"; return; fi
}
s4c2 || true

# 4d. a deploy that failed does not become, or change, what "rollback" goes back to; one that worked does
s4d() {
  scenario
  echo "think-space:old1234" > "$STUBS/running"; echo old0001 > "$STUBS/previous"
  OUT=$(STUB_BAD_TAG=$SHA deploy deploy) && { fail "unhealthy deploy should fail"; return; }
  [ "$(cat "$STUBS/previous")" = old0001 ] || { fail "a failed deploy changed what rollback goes back to"; return; }
  OUT=$(deploy deploy) || { fail "healthy deploy failed"; return; }
  [ "$(cat "$STUBS/previous")" = old1234 ] || fail "the version before was not recorded"
}
s4d || true

# 4e. restart starts the running version again under its own name, also when it was started by hand as latest
s4e() {
  scenario
  OUT=$(deploy restart) && { fail "restart without a container should fail"; return; }
  if grep -q "up -d" "$STUBS/log"; then fail "restart without a container started something"; return; fi
  echo "think-space:latest" > "$STUBS/running"; echo "think-space:old1234" > "$STUBS/running-alice"
  OUT=$(STUB_LATEST_IS=old5678 deploy restart) || { fail "restart failed"; return; }
  grep -q "THINK_TAG=old5678 .*up -d --force-recreate" "$STUBS/log" || { fail "not restarted with its own version"; return; }
  if grep -q "THINK_INSTANCE=" "$STUBS/log"; then fail "restart touched someone else's site"; return; fi
  scenario; echo "think-space:old1234" > "$STUBS/running-alice"
  OUT=$(deploy restart alice) || { fail "restart alice failed"; return; }
  grep -q "THINK_INSTANCE=alice THINK_TAG=old1234 .*up -d --force-recreate" "$STUBS/log" || { fail "alice was not restarted"; return; }
  [ ! -e "$STUBS/up" ] || { fail "restart alice restarted Paul's"; return; }
  OUT=$(STUB_STOPPED=alice deploy restart alice) && fail "restart started a stopped site"
  return 0
}
export STUB_STOPPED
s4e || true

# 5. healthy on the server but the site does not answer (PRIMARY_HOSTS without this host): back to the version before
s5() {
  scenario
  echo "think-space:old1234" > "$STUBS/running"
  OUT=$(SKIP_URL_CHECK="" STUB_CURL_FAIL=1 deploy deploy) && { fail "a deploy the site does not answer should fail"; return; }
  [ "$(cat "$STUBS/up")" = old1234 ] || { fail "did not roll back to old1234 when the URL check failed"; return; }
  case "$OUT" in *"PRIMARY_HOSTS"*"rolled back to think-space:old1234"*) ;; *) fail "URL check failure not explained" ;; esac
}
s5 || true

# --- one container per person (docs/superpowers/specs/2026-12-10-instances-design.md) ---
export STUB_INSTANCES STUB_STOPPED STUB_BAD_INSTANCE STUB_BAD_INSTANCE_TAG STUB_CURL_FAIL_HOST STUB_EXISTS STUB_UP_FAIL_INSTANCE STUB_UP_FAIL_TAG STUB_NO_LIST STUB_NO_INSPECT
three() {
  scenario
  STUB_INSTANCES="alice bob carol"
  for who in "" -alice -bob -carol; do echo "think-space:old1234" > "$STUBS/running$who"; done
}
unset_stubs() { STUB_INSTANCES="" STUB_STOPPED="" STUB_BAD_INSTANCE="" STUB_BAD_INSTANCE_TAG="" STUB_CURL_FAIL_HOST="" STUB_EXISTS="" STUB_UP_FAIL_INSTANCE="" STUB_UP_FAIL_TAG="" STUB_NO_LIST="" STUB_NO_INSPECT=""; }

# 6. one person's container never gets healthy: only that one goes back, the others get the new version, and the
#    deploy fails naming it
s6() {
  three; echo old0001 > "$STUBS/previous-bob"
  OUT=$(STUB_BAD_INSTANCE=bob STUB_BAD_INSTANCE_TAG=$SHA deploy deploy) && { fail "a deploy with an unhealthy site should fail"; return; }
  [ "$(cat "$STUBS/up")" = "$SHA" ] || { fail "Paul's site was not left on the new version"; return; }
  [ "$(cat "$STUBS/up-alice")" = "$SHA" ] || { fail "alice did not get the new version"; return; }
  [ "$(cat "$STUBS/up-bob")" = old1234 ] || { fail "bob was not rolled back"; return; }
  [ "$(cat "$STUBS/previous-bob")" = old0001 ] || { fail "bob's failed deploy changed what his rollback goes back to"; return; }
  [ "$(cat "$STUBS/previous-alice")" = old1234 ] || { fail "alice's previous version was not recorded in her folder"; return; }
  [ "$(cat "$STUBS/up-carol")" = "$SHA" ] || { fail "carol, after bob, did not get the new version"; return; }
  case "$OUT" in *"not for: bob"*) ;; *) fail "the site that failed is not named" ;; esac
  case "$OUT" in *"not for:"*alice*|*"not for:"*carol*) fail "a site that deployed is named as failed" ;; esac
}
s6 || true; unset_stubs

# 7. one person's site is healthy on the server but its address does not answer: the same
s7() {
  three
  OUT=$(SKIP_URL_CHECK="" STUB_CURL_FAIL_HOST=alice deploy deploy) && { fail "a deploy whose site does not answer should fail"; return; }
  [ "$(cat "$STUBS/up-alice")" = old1234 ] || { fail "alice was not rolled back when her address did not answer"; return; }
  if ! { [ "$(cat "$STUBS/up-bob")" = "$SHA" ] && [ "$(cat "$STUBS/up-carol")" = "$SHA" ]; }; then fail "the others did not get the new version"; return; fi
  case "$OUT" in *"not for: alice"*) ;; *) fail "the site that failed is not named" ;; esac
}
s7 || true; unset_stubs

# 8. Paul's container never gets healthy: his goes back, and nobody else's site is touched
s8() {
  three
  OUT=$(STUB_BAD_TAG=$SHA deploy deploy) && { fail "unhealthy deploy should fail"; return; }
  [ "$(cat "$STUBS/up")" = old1234 ] || { fail "did not roll back to old1234"; return; }
  if grep -q "THINK_INSTANCE=" "$STUBS/log"; then fail "someone else's site was touched after Paul's failed"; fi
}
s8 || true; unset_stubs

# 9. a site new to this version (nothing to go back to) that never gets healthy is stopped, not left restarting
s9() {
  three; rm -f "$STUBS/running-carol"
  OUT=$(STUB_BAD_INSTANCE=carol STUB_BAD_INSTANCE_TAG=$SHA deploy deploy) && { fail "should fail"; return; }
  grep -q "THINK_INSTANCE=carol docker compose .*-p think-space-carol .* down" "$STUBS/log" || { fail "carol's failed first start left the container running"; return; }
  if grep "down" "$STUBS/log" | grep -qv "carol"; then fail "another site was stopped"; fi
}
s9 || true; unset_stubs

# 10. a stopped site is not started by a deploy; everything healthy: the deploy succeeds
s10() {
  three; STUB_STOPPED="bob"
  OUT=$(deploy deploy) || { fail "healthy deploy failed"; return; }
  [ ! -e "$STUBS/up-bob" ] || { fail "a deploy started a stopped site"; return; }
  if ! { [ "$(cat "$STUBS/up-alice")" = "$SHA" ] && [ "$(cat "$STUBS/up-carol")" = "$SHA" ]; }; then fail "the running sites did not get the new version"; fi
}
s10 || true; unset_stubs

# 11. add for a name that is already there fails and says so
s11() {
  scenario
  OUT=$(STUB_EXISTS=1 deploy add alice --email alice@example.com --quota 1G) && { fail "adding an existing name should fail"; return; }
  if grep -q "docker compose" "$STUBS/log"; then fail "a refused add started something"; fi
}
s11 || true; unset_stubs

# 12. rollback <name> with nothing recorded says so; with a version recorded it moves that site only
s12() {
  three
  OUT=$(deploy rollback alice) && { fail "rollback without history should fail"; return; }
  case "$OUT" in *"no previous deploy recorded"*) ;; *) fail "rollback alice without history: no friendly message"; return ;; esac
  echo old0001 > "$STUBS/previous-alice"
  OUT=$(deploy rollback alice) || { fail "rollback alice failed"; return; }
  [ "$(cat "$STUBS/up-alice")" = old0001 ] || { fail "alice was not rolled back"; return; }
  if ! { [ ! -e "$STUBS/up" ] && [ ! -e "$STUBS/up-bob" ]; }; then fail "rollback alice moved another site"; fi
}
s12 || true; unset_stubs

# 13. compose itself fails for one site while its old container goes on healthy: that is a failure, not a deploy
s13() {
  three
  OUT=$(STUB_UP_FAIL_INSTANCE=bob STUB_UP_FAIL_TAG=$SHA deploy deploy) && { fail "a site compose could not start should fail the deploy"; return; }
  case "$OUT" in *"not for: bob"*) ;; *) fail "the site compose could not start is not named"; return ;; esac
  [ "$(cat "$STUBS/up-bob")" = old1234 ] || { fail "bob was not put back on the old version"; return; }
  [ "$(cat "$STUBS/up-carol")" = "$SHA" ] || fail "carol, after bob, did not get the new version"
}
s13 || true; unset_stubs

# 14. up again on a site that already runs this version, whose address does not answer: it is healthy, so it stays up
s14() {
  three; echo "think-space:$SHA" > "$STUBS/running"; echo "think-space:$SHA" > "$STUBS/running-alice"
  OUT=$(SKIP_URL_CHECK="" STUB_CURL_FAIL_HOST=alice deploy up alice) && { fail "up should fail when the address does not answer"; return; }
  if grep -q " down" "$STUBS/log"; then fail "a healthy container was taken down because its address did not answer"; return; fi
  case "$OUT" in *"left as it is"*) ;; *) fail "not told that the site was left running" ;; esac
}
s14 || true; unset_stubs

# 15. a site that ran this version and stops being healthy is not taken down either: only a first start is
s15() {
  three; echo "think-space:$SHA" > "$STUBS/running"; echo "think-space:$SHA" > "$STUBS/running-alice"
  OUT=$(STUB_BAD_INSTANCE=alice STUB_BAD_INSTANCE_TAG=$SHA deploy up alice) && { fail "should fail"; return; }
  if grep -q " down" "$STUBS/log"; then fail "a site that ran before was taken down"; fi
}
s15 || true; unset_stubs

# 16. the server does not answer when asked who is there: that is not "nobody", the deploy fails and says so
s16() {
  three
  OUT=$(STUB_NO_LIST=1 deploy deploy) && { fail "a deploy that could not list the sites should fail"; return; }
  case "$OUT" in *"could not list the sites"*"nobody else's site was touched"*) ;; *) fail "not told that the sites could not be listed" ;; esac
}
s16 || true; unset_stubs

# 17. the server does not answer when asked what a site runs: nothing is started or stopped for it
s17() {
  three; echo "think-space:$SHA" > "$STUBS/running"
  OUT=$(STUB_NO_INSPECT=1 deploy up alice) && { fail "should fail"; return; }
  if grep -Eq "THINK_INSTANCE=alice.*(up -d| down)" "$STUBS/log"; then fail "a site was started or stopped without knowing what it ran"; fi
}
s17 || true; unset_stubs

# 18. rollback <name> on a stopped site does not start it behind the .stopped mark
s18() {
  three; STUB_STOPPED="alice"; echo old0001 > "$STUBS/previous-alice"
  OUT=$(deploy rollback alice) && { fail "rollback of a stopped site should fail"; return; }
  [ ! -e "$STUBS/up-alice" ] || fail "rollback started a stopped site"
  case "$OUT" in *"up alice"*) ;; *) fail "not told how to start it" ;; esac
}
s18 || true; unset_stubs

# 19. old images that cannot be removed do not hide which sites failed
s19() {
  three
  # shellcheck disable=SC2016
  printf '#!/usr/bin/env bash\necho "ssh ${*: -1}" >> "$STUB_DIR/log"\ncase "${*: -1}" in *"docker rmi"*) exit 1 ;; esac\nexec "$STUB_DIR/ssh.real" "$@"\n' > "$STUBS/ssh.wrap"
  mv "$STUBS/ssh" "$STUBS/ssh.real"; mv "$STUBS/ssh.wrap" "$STUBS/ssh"; chmod +x "$STUBS/ssh"
  OUT=$(STUB_BAD_INSTANCE=bob STUB_BAD_INSTANCE_TAG=$SHA deploy deploy) && { fail "should fail"; mv "$STUBS/ssh.real" "$STUBS/ssh"; return; }
  mv "$STUBS/ssh.real" "$STUBS/ssh"
  case "$OUT" in *"old images were not removed"*"not for: bob"*) ;; *) fail "a failed clean-up hid the site that failed" ;; esac
}
s19 || true; unset_stubs

[ "$FAILS" -eq 0 ] || { echo "$FAILS scenario(s) failed"; exit 1; }
echo "DEPLOY FAILURE PATHS OK"
