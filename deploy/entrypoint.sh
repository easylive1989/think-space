#!/bin/sh
# Starts the server under Litestream, which backs think.db up continuously
# (docs/superpowers/specs/2026-11-04-r2-backup-design.md). With no backup configured the server runs as before.
set -eu

if [ -n "${R2_BUCKET:-}" ]; then
  for name in R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY; do
    eval "value=\${$name:-}"
    [ -n "$value" ] || { echo "entrypoint: R2_BUCKET is set but $name is empty" >&2; exit 1; }
  done
  config=/etc/litestream/r2.yml
elif [ -n "${LITESTREAM_FILE_REPLICA:-}" ]; then
  config=/etc/litestream/file.yml
else
  echo "entrypoint: no backup configured (R2_BUCKET is empty)" >&2
  exec "$@"
fi

# the server checks the backup by restoring it with the same config (BackupService's daily check), and restores and
# checks another account's database (多帳號) with the one-account config beside it
export LITESTREAM_CONFIG="$config"
export LITESTREAM_ACCOUNT_CONFIG="${config%.yml}-account.yml"
# 多帳號: accounts.db and the other accounts' databases sit beside think.db, as the server puts them (boot.ts)
data_dir=$(dirname "$DB_PATH")
export ACCOUNTS_DB_PATH="$data_dir/accounts.db" ACCOUNTS_DIR="$data_dir/accounts"
# Litestream watches the folder, which must be there when it starts
mkdir -p "$ACCOUNTS_DIR"

# a lost database comes back from the backup; with no backup yet the server starts empty. The other accounts'
# databases are restored by the server as it opens them
for db in "$DB_PATH" "$ACCOUNTS_DB_PATH"; do
  had_db=no
  [ -e "$db" ] && had_db=yes
  litestream restore -config "$config" -if-db-not-exists -if-replica-exists "$db"
  if [ "$had_db" = no ] && [ -e "$db" ]; then
    echo "entrypoint: restored $db from the backup" >&2
  fi
done
exec litestream replicate -config "$config" -exec "$*"
