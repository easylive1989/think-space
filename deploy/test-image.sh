#!/usr/bin/env bash
# Builds the image and checks it the way the VPS will run it: health, web build, login, image upload
# (sharp on linux/arm64), graceful stop, data kept across restarts, restore from the Litestream backup, size.
# The backup goes to a local folder (Litestream's file replica) instead of R2, so this never touches R2.
set -euo pipefail
cd "$(dirname "$0")/.."

TAG=think-space:test
NAME=think-space-test-$$
VOLUME=think-space-test-$$
WORK=$(mktemp -d)
BACKUP="$WORK/backup"
mkdir -p "$BACKUP" && chmod 777 "$BACKUP"
cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; docker volume rm "$VOLUME" >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT
ok() { echo "ok: $*"; }
fail() { echo "FAIL: $*"; docker logs --tail 40 "$NAME" 2>&1 || true; exit 1; }

docker build -q -t "$TAG" . >/dev/null
ok "image builds"

PASSWORD=$(openssl rand -hex 12)
SECRET=$(openssl rand -hex 32)
start() {
  docker run -d --name "$NAME" -p 127.0.0.1::8787 -v "$VOLUME:/data" \
    -v "$BACKUP:/backup" -e LITESTREAM_FILE_REPLICA=/backup \
    -e OWNER_PASSWORD="$PASSWORD" -e SESSION_SECRET="$SECRET" -e COOKIE_SECURE=false \
    "$TAG" >/dev/null
  for _ in $(seq 1 60); do
    [ "$(docker inspect -f '{{.State.Health.Status}}' "$NAME")" = healthy ] && break
    sleep 1
  done
  [ "$(docker inspect -f '{{.State.Health.Status}}' "$NAME")" = healthy ] || fail "container did not become healthy"
  URL="http://$(docker port "$NAME" 8787 | head -1)"
}
start
ok "healthy"

curl -fsS "$URL/" | grep -q '<div id="root">' || fail "web build not served"
ok "web build served"

curl -fsS -c "$WORK/jar" -H 'content-type: application/json' -d "{\"password\":\"$PASSWORD\"}" "$URL/api/auth/login" >/dev/null || fail "login"
SPACE=$(curl -fsS -b "$WORK/jar" -H 'content-type: application/json' -d '{"name":"映像測試"}' "$URL/api/spaces" | node -pe 'JSON.parse(require("fs").readFileSync(0)).id')
ok "login and create space"

(cd server && node --input-type=module -e "
  import sharp from 'sharp';
  await sharp({ create: { width: 640, height: 480, channels: 3, background: '#4488cc' } }).jpeg().toFile('$WORK/photo.jpg');")
STATUS=$(curl -sS -o "$WORK/upload.json" -w '%{http_code}' -b "$WORK/jar" -H 'content-type: image/jpeg' --data-binary "@$WORK/photo.jpg" "$URL/api/files")
[ "$STATUS" = 201 ] || fail "image upload answered $STATUS: $(cat "$WORK/upload.json")"
FILE=$(node -pe 'JSON.parse(require("fs").readFileSync(0)).id' < "$WORK/upload.json")
TYPE=$(curl -fsS -o /dev/null -w '%{content_type}' -b "$WORK/jar" "$URL/api/files/$FILE/display")
[ "$TYPE" = image/webp ] || fail "display file is $TYPE"
ok "image upload works (sharp on linux/arm64)"

SECONDS=0
docker stop "$NAME" >/dev/null
[ "$SECONDS" -lt 10 ] || fail "docker stop took ${SECONDS}s (SIGTERM not handled)"
[ "$(docker inspect -f '{{.State.ExitCode}}' "$NAME")" = 0 ] || fail "exit code $(docker inspect -f '{{.State.ExitCode}}' "$NAME") after SIGTERM"
ok "stops cleanly on SIGTERM in ${SECONDS}s"

docker rm "$NAME" >/dev/null
start
curl -fsS "$URL/api/spaces" -b "$WORK/jar" | grep -q "$SPACE" || fail "space lost across restart"
ok "data kept across restarts"

# the whole volume is lost: the database comes back from the backup
docker exec "$NAME" sh -c 'cat /proc/[0-9]*/cmdline 2>/dev/null' | tr '\0' ' ' | grep -q 'litestream replicate' || fail "Litestream is not running"
docker stop "$NAME" >/dev/null && docker rm "$NAME" >/dev/null
docker volume rm "$VOLUME" >/dev/null
[ -n "$(ls -A "$BACKUP")" ] || fail "nothing was backed up"
start
curl -fsS "$URL/api/spaces" -b "$WORK/jar" | grep -q "$SPACE" || fail "space not restored from the backup"
ok "database restored from the Litestream backup"

# SVG text (an AI's diagram) needs fonts in the image: Chinese and Latin must not come out as empty boxes
[ "$(docker exec "$NAME" sh -c 'fc-list :lang=zh-tw 2>/dev/null | wc -l')" -gt 0 ] || fail "no Traditional Chinese font in the image"
docker exec -i "$NAME" node --input-type=module - <<'JS' || fail "SVG text renders as empty boxes"
import sharp from "sharp";
const svg = (text) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="480" height="80"><rect width="480" height="80" fill="#fff"/><text x="10" y="55" font-size="40" font-family="sans-serif">${text}</text></svg>`);
const pixels = async (text) => (await sharp(svg(text)).greyscale().raw().toBuffer());
const real = await pixels("非理性繁榮 ABC 123");
// characters no font has: these always render as boxes, so real text must look different
const boxes = await pixels("\uE000\uE001\uE002\uE003\uE004 \uE005\uE006\uE007 \uE008\uE009\uE00A");
let differ = 0;
for (let i = 0; i < real.length; i++) if (Math.abs(real[i] - boxes[i]) > 64) differ++;
if (differ < 500) { console.error(`only ${differ} pixels differ from boxes`); process.exit(1); }
JS
ok "SVG text renders with real fonts"

docker exec "$NAME" node --import tsx src/cli/status.ts | grep -q '"spaces": 1' || fail "status command"
ok "status command reads the database"

SIZE=$(docker image inspect -f '{{.Size}}' "$TAG")
# 850MB: about 770MB before Litestream (2026-11-04), whose static binary adds about 36MB
[ "$SIZE" -lt 850000000 ] || fail "image is $((SIZE / 1000000))MB (limit 850MB)"
ok "image size $((SIZE / 1000000))MB"

echo "IMAGE OK"
