#!/usr/bin/env sh
set -eu

REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
UNMERGE_SCRIPT="$REPO_DIR/scripts/unmerge-settings.js"
MARKER="stretch-break-hook-v1"

GLOBAL_SETTINGS="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json"
PROJECT_SETTINGS=".claude/settings.json"

echo "Uninstalling Stretch-Break..."

# Remove hook from both possible locations (no-op if absent).
[ -f "$GLOBAL_SETTINGS" ] && node "$UNMERGE_SCRIPT" "$GLOBAL_SETTINGS" "$MARKER" || true
[ -f "$PROJECT_SETTINGS" ] && node "$UNMERGE_SCRIPT" "$PROJECT_SETTINGS" "$MARKER" || true

# Remove skill and slash-command files from both possible locations.
for base in "${CLAUDE_CONFIG_DIR:-$HOME/.claude}" ".claude"; do
  rm -f "$base/skills/stretch-break/SKILL.md" 2>/dev/null || true
  rmdir "$base/skills/stretch-break" 2>/dev/null || true
  rm -f "$base/commands/stretch-break.md" "$base/commands/stretch-break-snooze.md" "$base/commands/stretch-break-status.md" 2>/dev/null || true
done

# Offer to delete state file.
STATE="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/stretch-break/state.json"
if [ -f "$STATE" ]; then
  printf "Delete state file at %s? [y/N]: " "$STATE"
  read ANS || true
  case "${ANS:-}" in
    y|Y) rm -f "$STATE"; rmdir "$(dirname "$STATE")" 2>/dev/null || true; echo "State deleted." ;;
    *) echo "Kept state file." ;;
  esac
fi

echo "Stretch-Break uninstalled."
