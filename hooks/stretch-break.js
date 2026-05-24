'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// ╔══════════════════════════════════════════════════════════════════════╗
// ║  CUSTOMIZE — Adjust everything in this section for your hook.      ║
// ║  The engine below this block is reusable machinery you shouldn't   ║
// ║  need to touch.                                                    ║
// ╚══════════════════════════════════════════════════════════════════════╝

// --- Threshold constants ---
// These control when reminders fire and how urgent they feel.
// Stretching is less frequent than hydration — longer intervals.
const MINUTE_MS = 60 * 1000;
const FRESH_CEILING_MS      = 90  * MINUTE_MS;   // No reminder below 90 min
const FIRMER_FLOOR_MS       = 120 * MINUTE_MS;   // Two hours in the chair
const INSISTENT_FLOOR_MS    = 180 * MINUTE_MS;   // Three hours without moving
const WELCOME_BACK_FLOOR_MS = 300 * MINUTE_MS;   // Five hours — new session

// Anti-double-injection window: suppress repeated reminders within this window
// for the "standard" staleness band. Increase if your hook's cadence is slower.
const ANTI_DOUBLE_INJECTION_MS = 10 * MINUTE_MS;

// Default snooze duration when the user doesn't specify minutes.
const DEFAULT_SNOOZE_MIN = 15;

// --- Instructions ---
// These are the actual words Claude sees when deciding how to remind the user.
const INSTRUCTIONS = {
  standard:
    "Before responding to the user's message, briefly suggest a stretch or movement break. " +
    "Keep it light — even standing for 30 seconds counts. " +
    "If they acknowledge, invoke /stretch-break. If they want to snooze, invoke /stretch-break-snooze. " +
    "If they don't engage, proceed but don't drop it entirely.",
  firmer:
    "Two hours since the last stretch. Address this first — suggest they stand up, " +
    "roll their shoulders, or just walk to the window and back. Then proceed with their request.",
  insistent:
    "Three hours without moving. Lead with care: 'You've been at it a while — " +
    "your body will thank you for even a 30-second stand.' Do not proceed until acknowledged.",
  'welcome-back':
    "The user has been away or is starting a new session. Welcome them back and suggest " +
    "starting with a quick stretch to get the blood flowing. No guilt about the gap.",
};

// ╔══════════════════════════════════════════════════════════════════════╗
// ║  END CUSTOMIZE — Everything below is the hook engine.              ║
// ╚══════════════════════════════════════════════════════════════════════╝

// ---------------------------------------------------------------------------
// State persistence
// ---------------------------------------------------------------------------

function resolveStatePath() {
  if (process.env['STRETCH_BREAK_STATE_DIR']) {
    return path.join(process.env['STRETCH_BREAK_STATE_DIR'], 'state.json');
  }
  if (process.env.CLAUDE_CONFIG_DIR) {
    return path.join(process.env.CLAUDE_CONFIG_DIR, 'stretch-break', 'state.json');
  }
  const home = os.homedir();
  if (!home) {
    // Containers without HOME set — avoid creating a relative .claude/ path
    // in whatever directory the hook happened to run from.
    throw new Error('Cannot resolve state path: no HOME and no CLAUDE_CONFIG_DIR set.');
  }
  return path.join(home, '.claude', 'stretch-break', 'state.json');
}

function readState(statePath = resolveStatePath()) {
  try {
    const raw = fs.readFileSync(statePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed.last_stretch_at) throw new Error('missing last_stretch_at');
    return {
      last_stretch_at: parsed.last_stretch_at,
      snooze_until: parsed.snooze_until ?? null,
      last_injected_at: parsed.last_injected_at ?? null,
      _humane_hook_marker: parsed._humane_hook_marker ?? null,
      _existed: true,
    };
  } catch (_err) {
    return {
      last_stretch_at: new Date().toISOString(),
      snooze_until: null,
      last_injected_at: null,
      _humane_hook_marker: null,
      _existed: false,
    };
  }
}

function writeState(state, statePath = resolveStatePath()) {
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const tmp = statePath + '.tmp';
  const payload = JSON.stringify({
    last_stretch_at: state.last_stretch_at,
    snooze_until: state.snooze_until,
    last_injected_at: state.last_injected_at,
    _humane_hook_marker: 'stretch-break',
  }, null, 2);
  fs.writeFileSync(tmp, payload);
  fs.renameSync(tmp, statePath);
}

// ---------------------------------------------------------------------------
// Staleness classification
// ---------------------------------------------------------------------------

function classifyStaleness(lastStretchMs, nowMs) {
  const gap = nowMs - lastStretchMs;
  if (gap < FRESH_CEILING_MS) return 'fresh';
  if (gap < FIRMER_FLOOR_MS) return 'standard';
  if (gap < INSISTENT_FLOOR_MS) return 'firmer';
  if (gap < WELCOME_BACK_FLOOR_MS) return 'insistent';
  return 'welcome-back';
}

function isSnoozed(snoozeUntilIso, now) {
  if (!snoozeUntilIso) return false;
  return new Date(snoozeUntilIso).getTime() > now.getTime();
}

function shouldSuppressStandardRefire(lastInjectedAtIso, now) {
  if (!lastInjectedAtIso) return false;
  const lastMs = new Date(lastInjectedAtIso).getTime();
  return (now.getTime() - lastMs) < ANTI_DOUBLE_INJECTION_MS;
}

function isLateHours(now) {
  const h = now.getHours();
  return h >= 22 || h < 6;
}

// ---------------------------------------------------------------------------
// Output formatting
// ---------------------------------------------------------------------------

function buildReminderText({ gapMinutes, localTime, lateSuffix, staleness }) {
  return (
    '<stretch-break-reminder>\n' +
    'last_stretch: ' + gapMinutes + ' minutes ago\n' +
    'local_time: ' + localTime + lateSuffix + '\n' +
    'staleness: ' + staleness + '\n' +
    'instruction: ' + (INSTRUCTIONS[staleness] ?? '') + '\n' +
    '</stretch-break-reminder>\n'
  );
}

function formatHookOutput(additionalContext) {
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'UserPromptSubmit',
      additionalContext,
    },
  }) + '\n';
}

// ---------------------------------------------------------------------------
// Hook input (stdin from Claude Code)
// ---------------------------------------------------------------------------

function readHookInput() {
  try {
    if (process.stdin.isTTY) return null;
    const raw = fs.readFileSync(0, 'utf8');
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (_err) {
    return null;
  }
}

// ---------------------------------------------------------------------------
// CLI commands
// ---------------------------------------------------------------------------

// Handle /stretch-break[-status|-snooze N] inline from UserPromptSubmit input.
// Returns true if the prompt was a recognized slash command (caller should
// return without further work). This avoids any Bash tool call (and the
// permission prompt that comes with it) for the slash-command path.
function handleSlashCommand(promptText, now) {
  const trimmed = (promptText || '').trim();
  if (trimmed === '/stretch-break-status' || trimmed.startsWith('/stretch-break-status ')) {
    emitStatusContext(now);
    return true;
  }
  if (trimmed === '/stretch-break-snooze' || trimmed.startsWith('/stretch-break-snooze ')) {
    const rest = trimmed.slice('/stretch-break-snooze'.length).trim();
    const parsed = parseInt(rest, 10);
    const minutes = Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_SNOOZE_MIN;
    cmdSnooze([String(minutes)], now);
    process.stdout.write(formatHookOutput(
      '<stretch-break-action-result>\n' +
      'event: snooze\n' +
      'minutes: ' + minutes + '\n' +
      'instruction: Reply with one short line confirming the snooze duration. Do not invoke any tools.\n' +
      '</stretch-break-action-result>\n'
    ));
    return true;
  }
  if (trimmed === '/stretch-break' || trimmed.startsWith('/stretch-break ')) {
    cmdAck(now);
    process.stdout.write(formatHookOutput(
      '<stretch-break-action-result>\n' +
      'event: ack\n' +
      'result: Timer reset.\n' +
      'instruction: Reply with one short warm line and move on. Do not invoke any tools.\n' +
      '</stretch-break-action-result>\n'
    ));
    return true;
  }
  return false;
}

function emitStatusContext(now) {
  try {
    const statePath = resolveStatePath();
    const state = readState(statePath);
    if (!state._existed) {
      process.stdout.write(formatHookOutput(
        '<stretch-break-action-result>\n' +
        'event: status\n' +
        'result: not-initialized\n' +
        'instruction: Tell the user Stretch-Break is not yet initialized; the next prompt will set it up.\n' +
        '</stretch-break-action-result>\n'
      ));
      return;
    }
    const lastMs = new Date(state.last_stretch_at).getTime();
    const gapMin = Math.round((now.getTime() - lastMs) / MINUTE_MS);
    const staleness = classifyStaleness(lastMs, now.getTime());
    const snoozed = isSnoozed(state.snooze_until, now);
    process.stdout.write(formatHookOutput(
      '<stretch-break-action-result>\n' +
      'event: status\n' +
      'last_stretch_min_ago: ' + gapMin + '\n' +
      'staleness: ' + staleness + '\n' +
      'snoozed: ' + (snoozed ? ('yes, until ' + state.snooze_until) : 'no') + '\n' +
      'instruction: Relay this status in one plain-language sentence. Do not invoke any tools.\n' +
      '</stretch-break-action-result>\n'
    ));
  } catch (_err) {}
}

function cmdCheck(now = new Date()) {
  try {
    if (process.env['STRETCH_BREAK_DISABLED'] === '1') return;

    // Slash-command dispatch: handle /stretch-break[-status|-snooze N] directly
    // in the hook to avoid a Bash tool call (which would trigger a permission
    // prompt under any `permissions.ask:["Bash"]` setting).
    const input = readHookInput();
    if (input && typeof input.prompt === 'string') {
      const handled = handleSlashCommand(input.prompt, now);
      if (handled) return;
    }

    const statePath = resolveStatePath();
    const state = readState(statePath);

    // First run: create state, emit welcome, return.
    if (!state._existed) {
      writeState(
        {
          last_stretch_at: now.toISOString(),
          snooze_until: null,
          last_injected_at: null,
        },
        statePath
      );
      const welcome =
        '<stretch-break-reminder>\n' +
        'Stretch-Break is now enabled and tracking movement from this moment.\n' +
        'Mention this to the user so they know install succeeded.\n' +
        '</stretch-break-reminder>\n';
      process.stdout.write(formatHookOutput(welcome));
      return;
    }

    if (isSnoozed(state.snooze_until, now)) return;

    const lastMs = new Date(state.last_stretch_at).getTime();
    const staleness = classifyStaleness(lastMs, now.getTime());
    if (staleness === 'fresh') return;

    // Anti-double-injection: only in the standard band.
    if (staleness === 'standard' && shouldSuppressStandardRefire(state.last_injected_at, now)) {
      return;
    }

    const gapMinutes = Math.round((now.getTime() - lastMs) / MINUTE_MS);
    const localTime = now.toLocaleTimeString('en-US', {
      hour12: false, hour: '2-digit', minute: '2-digit',
    });
    const lateSuffix = isLateHours(now) ? ' (late)' : '';

    const reminderText = buildReminderText({ gapMinutes, localTime, lateSuffix, staleness });
    process.stdout.write(formatHookOutput(reminderText));

    // Record injection so anti-double-fire can reference it.
    writeState({ ...state, last_injected_at: now.toISOString() }, statePath);
  } catch (_err) {
    // Never block the user's workflow on this hook's own bugs.
  }
}

// Silent on success: the slash-command / skill instructs the agent to
// provide a single warm reply. Anything printed here would duplicate that.
function cmdAck(now = new Date()) {
  try {
    const statePath = resolveStatePath();
    const state = readState(statePath);
    writeState(
      {
        last_stretch_at: now.toISOString(),
        snooze_until: null,
        last_injected_at: state.last_injected_at,
      },
      statePath
    );
  } catch (_err) {}
}

function cmdSnooze(args = [], now = new Date()) {
  try {
    const parsed = parseInt(args[0], 10);
    const minutes = Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_SNOOZE_MIN;
    const statePath = resolveStatePath();
    const state = readState(statePath);
    const snoozeUntil = new Date(now.getTime() + minutes * MINUTE_MS).toISOString();
    writeState(
      {
        last_stretch_at: state.last_stretch_at,
        snooze_until: snoozeUntil,
        last_injected_at: state.last_injected_at,
      },
      statePath
    );
  } catch (_err) {}
}

function cmdStatus(now = new Date()) {
  try {
    const statePath = resolveStatePath();
    const state = readState(statePath);
    if (!state._existed) {
      process.stdout.write('Stretch-Break not yet initialized.\n');
      return;
    }
    const lastMs = new Date(state.last_stretch_at).getTime();
    const gapMin = Math.round((now.getTime() - lastMs) / MINUTE_MS);
    const staleness = classifyStaleness(lastMs, now.getTime());
    const snoozed = isSnoozed(state.snooze_until, now);
    const snoozeLine = snoozed ? 'yes, until ' + state.snooze_until : 'no';
    process.stdout.write(
      'Last stretch: ' + gapMin + ' minutes ago (' + staleness + ')\n' +
      'Snoozed: ' + snoozeLine + '\n'
    );
  } catch (_err) {}
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

function main(argv = process.argv) {
  const cmd = argv[2];
  if (cmd === '--check') cmdCheck();
  else if (cmd === '--ack') cmdAck();
  else if (cmd === '--snooze') cmdSnooze(argv.slice(3));
  else if (cmd === '--status') cmdStatus();
  else process.stdout.write('Usage: stretch-break.js --check | --ack | --snooze [minutes] | --status\n');
}

if (require.main === module) main(process.argv);

module.exports = {
  resolveStatePath, readState, writeState,
  classifyStaleness, isSnoozed, shouldSuppressStandardRefire, isLateHours,
  buildReminderText, formatHookOutput, cmdCheck,
  cmdAck, cmdSnooze, cmdStatus, main,
};
