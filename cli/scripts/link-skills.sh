#!/usr/bin/env bash
# Links (or with --remove, unlinks) this repo's skills/ into the skill folders of the local AI tools:
# Claude Code reads ~/.claude/skills, Codex reads ~/.agents/skills. Only links into this repo are touched.
# .claude/skills/ (think-space-ui, think-space-web) are for working on this repository; Claude Code finds them here, so they are not linked.
# Links into this repo whose skill is gone (the figure skills taken out on 2026-12-11) are removed either way.
set -euo pipefail
shopt -s nullglob
cd "$(dirname "$0")/../.."
ROOT=$(pwd)
MODE=${1:-link}

for dir in "$HOME/.claude/skills" "$HOME/.agents/skills"; do
  for dest in "$dir"/*; do
    if [ -L "$dest" ] && [ ! -e "$dest" ]; then
      case "$(readlink "$dest")" in "$ROOT"/*) rm "$dest" && echo "removed $dest (its skill is gone)" ;; esac
    fi
  done
  for src in "$ROOT"/skills/*/; do
    name=$(basename "$src")
    dest="$dir/$name"
    if [ "$MODE" = "--remove" ]; then
      if [ -L "$dest" ] && [ "$(readlink "$dest")" = "${src%/}" ]; then rm "$dest" && echo "removed $dest"; fi
    elif [ -L "$dest" ] && [ "$(readlink "$dest")" = "${src%/}" ]; then
      echo "skill $name ($dir): already linked"
    elif [ -e "$dest" ] || [ -L "$dest" ]; then
      echo "skill $name ($dir): $dest exists and is not this repo's skill; left alone" >&2
    else
      mkdir -p "$dir"
      ln -s "${src%/}" "$dest"
      echo "skill $name ($dir): linked"
    fi
  done
done
