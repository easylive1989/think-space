#!/usr/bin/env bash
# Removes the global think command and the skill links install.sh made (only links into this repo).
set -euo pipefail
cd "$(dirname "$0")/../.."

npm uninstall -g @think/cli || true
bash cli/scripts/link-skills.sh --remove
echo "the config file (~/.config/think-space/config.json) is kept; delete it yourself to forget the token"
