#!/usr/bin/env sh
# Stretch-Break installer — interactive global/project choice, safe merge into settings.json.
set -eu

REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
HOOK_PATH="$REPO_DIR/hooks/stretch-break.js"
MERGE_SCRIPT="$REPO_DIR/scripts/merge-settings.js"

echo ""
echo "Stretch-Break helps you stay on track while coding with Claude Code."
echo ""

CHOICE=""
if [ "${1:-}" = "--global" ]; then
  CHOICE="G"
elif [ "${1:-}" = "--project" ]; then
  CHOICE="P"
else
  echo "Where should Stretch-Break install?"
  echo ""
  echo "  [G] Global  — ~/.claude/settings.json"
  echo "              Tracks you across every project. Recommended."
  echo "              One source of truth; switching repos won't reset your clock."
  echo ""
  echo "  [P] Project — .claude/settings.json (current directory only)"
  echo "              Portable in the repo; state resets per-project."
  echo ""
  printf "Choice [G/P] (default G): "
  read CHOICE || true
  [ -z "$CHOICE" ] && CHOICE="G"
fi

case "$CHOICE" in
  G|g) SETTINGS="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json" ;;
  P|p) SETTINGS=".claude/settings.json" ;;
  *) echo "Invalid choice: $CHOICE" >&2; exit 1 ;;
esac

echo ""
echo "Installing into: $SETTINGS"

# UserPromptSubmit — fires on every prompt, injects reminders based on staleness.
# install-hook dedups any prior entries pointing at this hook path, so re-runs
# converge on exactly one entry.
node "$MERGE_SCRIPT" "$SETTINGS" install-hook "$HOOK_PATH" "UserPromptSubmit" "--check"

# Migration: earlier installs registered a PreToolUse auto-approve hook for the
# Bash CLI. That mechanism is bypassed by an explicit `permissions.ask:["Bash"]`
# rule (documented behavior — hook allow decisions don't override ask rules),
# so we use permissions.allow instead. Safe no-op if no prior PreToolUse entry.
node "$MERGE_SCRIPT" "$SETTINGS" remove-hook "$HOOK_PATH" "PreToolUse"

# Allow Bash invocations of our own CLI without permission prompts. Three
# tight rules — --ack and --status are exact, --snooze:* covers `--snooze`
# and `--snooze N`. Note: these only help users without a broader
# `permissions.ask:["Bash"]` rule (which evaluates before allow); the
# slash-command path in the UserPromptSubmit hook bypasses Bash entirely.
node "$MERGE_SCRIPT" "$SETTINGS" install-permission "Bash(node $HOOK_PATH --ack)"
node "$MERGE_SCRIPT" "$SETTINGS" install-permission "Bash(node $HOOK_PATH --status)"
node "$MERGE_SCRIPT" "$SETTINGS" install-permission "Bash(node $HOOK_PATH --snooze:*)"

# Install skill and commands.
SKILLS_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/stretch-break"
COMMANDS_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/commands"
if [ "$CHOICE" = "P" ] || [ "$CHOICE" = "p" ]; then
  SKILLS_DIR=".claude/skills/stretch-break"
  COMMANDS_DIR=".claude/commands"
fi

mkdir -p "$SKILLS_DIR" "$COMMANDS_DIR"
if [ -f "$REPO_DIR/skills/stretch-break/SKILL.md" ]; then
  sed "s|__HOOK_PATH__|$HOOK_PATH|g" "$REPO_DIR/skills/stretch-break/SKILL.md" > "$SKILLS_DIR/SKILL.md"
fi
for cmd in stretch-break stretch-break-snooze stretch-break-status; do
  if [ -f "$REPO_DIR/commands/$cmd.md" ]; then
    sed "s|__HOOK_PATH__|$HOOK_PATH|g" "$REPO_DIR/commands/$cmd.md" > "$COMMANDS_DIR/$cmd.md"
  fi
done

echo ""
echo "Stretch-Break is installed."
echo "  Skill:    $SKILLS_DIR/SKILL.md"
echo "  Commands: $COMMANDS_DIR/stretch-break.md, stretch-break-snooze.md, stretch-break-status.md"
echo "  Settings: $SETTINGS"
echo ""
echo "You'll see a confirmation message on your next prompt in Claude Code."
echo "To uninstall: $REPO_DIR/uninstall.sh"
echo "To suppress while hacking on Stretch-Break: export STRETCH_BREAK_DISABLED=1"
