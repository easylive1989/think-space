#!/usr/bin/env bash
# Builds think, installs it as a global command, and links the Think Space skills into Claude Code and Codex.
set -euo pipefail
cd "$(dirname "$0")/../.."

npm run build -w cli
npm install -g ./cli
echo "installed: $(command -v think)"

bash cli/scripts/link-skills.sh

echo
echo "next: think login --url https://<your Think Space> --token-stdin   (paste the token, then Ctrl-D)"
