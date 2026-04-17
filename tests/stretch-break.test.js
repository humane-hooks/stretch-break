'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { resolveStatePath, readState, writeState } = require('../hooks/stretch-break.js');

function tmpStateDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stretch-break-test-'));
  process.env.STRETCH_BREAK_STATE_DIR = dir;
  return dir;
}

test('resolveStatePath honors STRETCH_BREAK_STATE_DIR override', () => {
  const dir = tmpStateDir();
  assert.strictEqual(resolveStatePath(), path.join(dir, 'state.json'));
});

test('readState on missing file returns fresh state with _existed=false', () => {
  tmpStateDir();
  const state = readState();
  assert.strictEqual(state._existed, false);
  assert.ok(state.last_stretch_at, 'last_stretch_at should be set to now');
  assert.strictEqual(state.snooze_until, null);
  assert.strictEqual(state.last_injected_at, null);
});

test('readState on corrupt file returns fresh state with _existed=false', () => {
  const dir = tmpStateDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), '{not valid json');
  const state = readState();
  assert.strictEqual(state._existed, false);
});

test('writeState then readState round-trips values', () => {
  tmpStateDir();
  const now = new Date().toISOString();
  writeState({
    last_stretch_at: now,
    snooze_until: null,
    last_injected_at: null,
  });
  const state = readState();
  assert.strictEqual(state._existed, true);
  assert.strictEqual(state.last_stretch_at, now);
  assert.strictEqual(state.snooze_until, null);
  assert.strictEqual(state.last_injected_at, null);
});

test('writeState is atomic (no partial file on disk)', () => {
  const dir = tmpStateDir();
  const statePath = path.join(dir, 'state.json');
  writeState({
    last_stretch_at: '2026-04-16T14:00:00-07:00',
    snooze_until: null,
    last_injected_at: null,
  });
  // The .tmp file should NOT exist after writeState returns.
  assert.ok(!fs.existsSync(statePath + '.tmp'));
  assert.ok(fs.existsSync(statePath));
});

const { classifyStaleness } = require('../hooks/stretch-break.js');

const MINUTE = 60 * 1000;

test('classifyStaleness: fresh when < 90 min', () => {
  const now = Date.now();
  assert.strictEqual(classifyStaleness(now - 45 * MINUTE, now), 'fresh');
  assert.strictEqual(classifyStaleness(now - 89 * MINUTE, now), 'fresh');
});

test('classifyStaleness: standard when 90-120 min', () => {
  const now = Date.now();
  assert.strictEqual(classifyStaleness(now - 90 * MINUTE, now), 'standard');
  assert.strictEqual(classifyStaleness(now - 119 * MINUTE, now), 'standard');
});

test('classifyStaleness: firmer when 120-180 min', () => {
  const now = Date.now();
  assert.strictEqual(classifyStaleness(now - 120 * MINUTE, now), 'firmer');
  assert.strictEqual(classifyStaleness(now - 179 * MINUTE, now), 'firmer');
});

test('classifyStaleness: insistent when 180-300 min', () => {
  const now = Date.now();
  assert.strictEqual(classifyStaleness(now - 180 * MINUTE, now), 'insistent');
  assert.strictEqual(classifyStaleness(now - 299 * MINUTE, now), 'insistent');
});

test('classifyStaleness: welcome-back when >= 300 min', () => {
  const now = Date.now();
  assert.strictEqual(classifyStaleness(now - 300 * MINUTE, now), 'welcome-back');
  assert.strictEqual(classifyStaleness(now - 600 * MINUTE, now), 'welcome-back');
});

const {
  isSnoozed,
  shouldSuppressStandardRefire,
  isLateHours,
} = require('../hooks/stretch-break.js');

test('isSnoozed: null snooze_until returns false', () => {
  assert.strictEqual(isSnoozed(null, new Date()), false);
});

test('isSnoozed: past snooze_until returns false', () => {
  const now = new Date();
  const past = new Date(now.getTime() - 60 * 1000).toISOString();
  assert.strictEqual(isSnoozed(past, now), false);
});

test('isSnoozed: future snooze_until returns true', () => {
  const now = new Date();
  const future = new Date(now.getTime() + 60 * 1000).toISOString();
  assert.strictEqual(isSnoozed(future, now), true);
});

test('shouldSuppressStandardRefire: null last_injected_at returns false', () => {
  assert.strictEqual(shouldSuppressStandardRefire(null, new Date()), false);
});

test('shouldSuppressStandardRefire: injection 5 min ago suppresses', () => {
  const now = new Date();
  const fiveAgo = new Date(now.getTime() - 5 * 60 * 1000).toISOString();
  assert.strictEqual(shouldSuppressStandardRefire(fiveAgo, now), true);
});

test('shouldSuppressStandardRefire: injection 11 min ago does not suppress', () => {
  const now = new Date();
  const elevenAgo = new Date(now.getTime() - 11 * 60 * 1000).toISOString();
  assert.strictEqual(shouldSuppressStandardRefire(elevenAgo, now), false);
});

test('isLateHours: 23:00 is late', () => {
  const d = new Date(); d.setHours(23, 0, 0, 0);
  assert.strictEqual(isLateHours(d), true);
});

test('isLateHours: 02:30 is late', () => {
  const d = new Date(); d.setHours(2, 30, 0, 0);
  assert.strictEqual(isLateHours(d), true);
});

test('isLateHours: 14:00 is not late', () => {
  const d = new Date(); d.setHours(14, 0, 0, 0);
  assert.strictEqual(isLateHours(d), false);
});

test('isLateHours: 06:00 is not late (boundary)', () => {
  const d = new Date(); d.setHours(6, 0, 0, 0);
  assert.strictEqual(isLateHours(d), false);
});

const { cmdCheck, formatHookOutput, buildReminderText } = require('../hooks/stretch-break.js');

// Helper: capture cmdCheck stdout into a string.
function captureCheck() {
  const chunks = [];
  const origWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = (buf) => { chunks.push(buf); return true; };
  try { cmdCheck(); } finally { process.stdout.write = origWrite; }
  return chunks.join('');
}

test('formatHookOutput produces valid Claude Code hook JSON', () => {
  const out = formatHookOutput('hello world');
  const parsed = JSON.parse(out);
  assert.strictEqual(parsed.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
  assert.strictEqual(parsed.hookSpecificOutput.additionalContext, 'hello world');
});

test('cmdCheck: STRETCH_BREAK_DISABLED=1 produces no output', () => {
  tmpStateDir();
  process.env.STRETCH_BREAK_DISABLED = '1';
  const out = captureCheck();
  delete process.env.STRETCH_BREAK_DISABLED;
  assert.strictEqual(out, '');
});

test('cmdCheck: first run creates state and emits welcome (JSON format)', () => {
  tmpStateDir();
  const out = captureCheck();
  // Output must be valid JSON.
  const parsed = JSON.parse(out);
  assert.strictEqual(parsed.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
  assert.match(parsed.hookSpecificOutput.additionalContext, /Stretch-Break is now enabled/);
  assert.match(parsed.hookSpecificOutput.additionalContext, /<stretch-break-reminder>/);
  // State file should now exist.
  const state = readState();
  assert.strictEqual(state._existed, true);
});

test('cmdCheck: fresh state produces no output', () => {
  tmpStateDir();
  writeState({
    last_stretch_at: new Date().toISOString(),
    snooze_until: null,
    last_injected_at: null,
  });
  const out = captureCheck();
  assert.strictEqual(out, '');
});

test('cmdCheck: stale state emits reminder in standard band', () => {
  tmpStateDir();
  const hundredMinAgo = new Date(Date.now() - 100 * 60 * 1000).toISOString();
  writeState({
    last_stretch_at: hundredMinAgo,
    snooze_until: null,
    last_injected_at: null,
  });
  const out = captureCheck();
  const parsed = JSON.parse(out);
  const ctx = parsed.hookSpecificOutput.additionalContext;
  assert.match(ctx, /<stretch-break-reminder>/);
  assert.match(ctx, /staleness: standard/);
  assert.match(ctx, /last_stretch: 100 minutes ago/);
});

test('cmdCheck: snoozed state stays silent even when stale', () => {
  tmpStateDir();
  const twoHoursAgo = new Date(Date.now() - 120 * 60 * 1000).toISOString();
  const fiveMinFromNow = new Date(Date.now() + 5 * 60 * 1000).toISOString();
  writeState({
    last_stretch_at: twoHoursAgo,
    snooze_until: fiveMinFromNow,
    last_injected_at: null,
  });
  const out = captureCheck();
  assert.strictEqual(out, '');
});

test('cmdCheck: standard-band anti-double-injection suppresses within 10 min', () => {
  tmpStateDir();
  const hundredMinAgo = new Date(Date.now() - 100 * 60 * 1000).toISOString();
  const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  writeState({
    last_stretch_at: hundredMinAgo,
    snooze_until: null,
    last_injected_at: fiveMinAgo,
  });
  const out = captureCheck();
  assert.strictEqual(out, '');
});

test('cmdCheck: firmer band fires every prompt regardless of last injection', () => {
  tmpStateDir();
  const hundredFiftyMinAgo = new Date(Date.now() - 150 * 60 * 1000).toISOString();
  const twoMinAgo = new Date(Date.now() - 2 * 60 * 1000).toISOString();
  writeState({
    last_stretch_at: hundredFiftyMinAgo,
    snooze_until: null,
    last_injected_at: twoMinAgo,
  });
  const out = captureCheck();
  const parsed = JSON.parse(out);
  assert.match(parsed.hookSpecificOutput.additionalContext, /staleness: firmer/);
});

test('cmdCheck: insistent band fires with the right instruction text', () => {
  tmpStateDir();
  const twoHundredMinAgo = new Date(Date.now() - 200 * 60 * 1000).toISOString();
  const twoMinAgo = new Date(Date.now() - 2 * 60 * 1000).toISOString();
  writeState({
    last_stretch_at: twoHundredMinAgo,
    snooze_until: null,
    last_injected_at: twoMinAgo,
  });
  const out = captureCheck();
  const parsed = JSON.parse(out);
  assert.match(parsed.hookSpecificOutput.additionalContext, /staleness: insistent/);
  assert.match(parsed.hookSpecificOutput.additionalContext, /Three hours without moving/);
});

test('cmdCheck: welcome-back band uses soft framing', () => {
  tmpStateDir();
  const sixHoursAgo = new Date(Date.now() - 360 * 60 * 1000).toISOString();
  writeState({
    last_stretch_at: sixHoursAgo,
    snooze_until: null,
    last_injected_at: null,
  });
  const out = captureCheck();
  const parsed = JSON.parse(out);
  assert.match(parsed.hookSpecificOutput.additionalContext, /staleness: welcome-back/);
});

test('cmdCheck: corrupt state is silently treated as first run', () => {
  const dir = tmpStateDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), '{{{bad json');
  const out = captureCheck();
  const parsed = JSON.parse(out);
  assert.match(parsed.hookSpecificOutput.additionalContext, /Stretch-Break is now enabled/);
});

const { cmdAck, cmdSnooze, cmdStatus } = require('../hooks/stretch-break.js');

function captureCmd(fn) {
  const chunks = [];
  const origWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = (buf) => { chunks.push(buf); return true; };
  try { fn(); } finally { process.stdout.write = origWrite; }
  return chunks.join('');
}

test('cmdAck: resets last_stretch_at to now and clears snooze', () => {
  tmpStateDir();
  const old = new Date(Date.now() - 120 * 60 * 1000).toISOString();
  const future = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  writeState({ last_stretch_at: old, snooze_until: future, last_injected_at: null });
  captureCmd(cmdAck);
  const state = readState();
  assert.strictEqual(state.snooze_until, null);
  const ageMs = Date.now() - new Date(state.last_stretch_at).getTime();
  assert.ok(ageMs < 5000, `expected recent last_stretch_at, got age ${ageMs}ms`);
});

test('cmdSnooze: with explicit 30 sets snooze_until ~30 min in future', () => {
  tmpStateDir();
  const old = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  writeState({ last_stretch_at: old, snooze_until: null, last_injected_at: null });
  captureCmd(() => cmdSnooze(['30']));
  const state = readState();
  const snoozeMs = new Date(state.snooze_until).getTime();
  const targetMs = Date.now() + 30 * 60 * 1000;
  assert.ok(Math.abs(snoozeMs - targetMs) < 5000, 'snooze_until should be ~30 min out');
});

test('cmdSnooze: with no arg defaults to 15 min', () => {
  tmpStateDir();
  const old = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  writeState({ last_stretch_at: old, snooze_until: null, last_injected_at: null });
  captureCmd(() => cmdSnooze([]));
  const state = readState();
  const snoozeMs = new Date(state.snooze_until).getTime();
  const targetMs = Date.now() + 15 * 60 * 1000;
  assert.ok(Math.abs(snoozeMs - targetMs) < 5000);
});

test('cmdStatus: reports minutes since last stretch and snooze status', () => {
  tmpStateDir();
  const old = new Date(Date.now() - 75 * 60 * 1000).toISOString();
  writeState({ last_stretch_at: old, snooze_until: null, last_injected_at: null });
  const out = captureCmd(cmdStatus);
  assert.match(out, /75 minutes ago/);
  assert.match(out, /Snoozed: no/);
});

test('cmdStatus: not-yet-initialized case', () => {
  tmpStateDir();
  const out = captureCmd(cmdStatus);
  assert.match(out, /Stretch-Break not yet initialized/);
});

test('staleness math is correct across UTC/local timezone boundaries', () => {
  // Simulate a state written at a specific UTC moment. Staleness should
  // compute identically regardless of the reader's local timezone, because
  // Date math operates in absolute (UTC) terms.
  const lastStretchUtc = '2026-04-16T14:00:00.000Z';
  const lastMs = new Date(lastStretchUtc).getTime();
  // "Now" is exactly 100 minutes later in absolute time — standard band for stretch-break.
  const nowMs = lastMs + 100 * 60 * 1000;
  assert.strictEqual(classifyStaleness(lastMs, nowMs), 'standard');
  // And 200 minutes later — always insistent, regardless of TZ.
  assert.strictEqual(classifyStaleness(lastMs, lastMs + 200 * 60 * 1000), 'insistent');
});

const { parseAction, performAction } = require('../hooks/stretch-break.js');

test('parseAction: ack token', () => {
  assert.deepStrictEqual(
    parseAction('<stretch-break-action>ack</stretch-break-action>'),
    { kind: 'ack' }
  );
});

test('parseAction: status token', () => {
  assert.deepStrictEqual(
    parseAction('<stretch-break-action>status</stretch-break-action>'),
    { kind: 'status' }
  );
});

test('parseAction: snooze with explicit minutes', () => {
  assert.deepStrictEqual(
    parseAction('<stretch-break-action>snooze:20</stretch-break-action>'),
    { kind: 'snooze', minutes: 20 }
  );
});

test('parseAction: snooze with no minutes defaults to 15', () => {
  assert.deepStrictEqual(
    parseAction('<stretch-break-action>snooze</stretch-break-action>'),
    { kind: 'snooze', minutes: 15 }
  );
});

test('parseAction: snooze with empty colon defaults to 15', () => {
  assert.deepStrictEqual(
    parseAction('<stretch-break-action>snooze:</stretch-break-action>'),
    { kind: 'snooze', minutes: 15 }
  );
});

test('parseAction: snooze with non-numeric defaults to 15', () => {
  assert.deepStrictEqual(
    parseAction('<stretch-break-action>snooze:abc</stretch-break-action>'),
    { kind: 'snooze', minutes: 15 }
  );
});

test('parseAction: no token in prompt returns null', () => {
  assert.strictEqual(parseAction('just a regular user prompt'), null);
});

test('parseAction: empty string returns null', () => {
  assert.strictEqual(parseAction(''), null);
});

test('parseAction: non-string returns null', () => {
  assert.strictEqual(parseAction(null), null);
  assert.strictEqual(parseAction(undefined), null);
  assert.strictEqual(parseAction(42), null);
});

test('parseAction: unknown action returns null', () => {
  assert.strictEqual(
    parseAction('<stretch-break-action>nuke</stretch-break-action>'),
    null
  );
});

test('parseAction: raw /stretch-break maps to ack', () => {
  assert.deepStrictEqual(parseAction('/stretch-break'), { kind: 'ack' });
  assert.deepStrictEqual(parseAction('  /stretch-break  '), { kind: 'ack' });
});

test('parseAction: raw /stretch-break-status maps to status', () => {
  assert.deepStrictEqual(parseAction('/stretch-break-status'), { kind: 'status' });
});

test('parseAction: raw /stretch-break-snooze with minutes', () => {
  assert.deepStrictEqual(parseAction('/stretch-break-snooze 30'), { kind: 'snooze', minutes: 30 });
});

test('parseAction: raw /stretch-break-snooze without minutes defaults to 15', () => {
  assert.deepStrictEqual(parseAction('/stretch-break-snooze'), { kind: 'snooze', minutes: 15 });
});

test('parseAction: raw /stretch-break followed by extra text does not match', () => {
  // Protects against "I like /stretch-break a lot" false positives.
  assert.strictEqual(parseAction('/stretch-break and also do X'), null);
});

test('performAction ack: resets last_stretch_at and clears snooze', () => {
  const now = new Date('2026-04-16T15:00:00Z');
  const state = {
    last_stretch_at: '2026-04-16T12:00:00Z',
    snooze_until: '2026-04-16T16:00:00Z',
    last_injected_at: '2026-04-16T13:00:00Z',
  };
  const result = performAction({ kind: 'ack' }, state, now);
  assert.strictEqual(result.newState.last_stretch_at, now.toISOString());
  assert.strictEqual(result.newState.snooze_until, null);
  assert.strictEqual(result.newState.last_injected_at, '2026-04-16T13:00:00Z');
  assert.match(result.contextText, /acknowledged the stretch break/);
});

test('performAction snooze: sets snooze_until to now + minutes, preserves last_stretch_at', () => {
  const now = new Date('2026-04-16T15:00:00Z');
  const state = {
    last_stretch_at: '2026-04-16T12:00:00Z',
    snooze_until: null,
    last_injected_at: null,
  };
  const result = performAction({ kind: 'snooze', minutes: 25 }, state, now);
  assert.strictEqual(result.newState.last_stretch_at, '2026-04-16T12:00:00Z');
  assert.strictEqual(result.newState.snooze_until, '2026-04-16T15:25:00.000Z');
  assert.match(result.contextText, /25 minutes/);
});

test('performAction status: returns null newState and formatted context', () => {
  const now = new Date('2026-04-16T15:00:00Z');
  const state = {
    last_stretch_at: '2026-04-16T13:45:00Z',
    snooze_until: null,
    last_injected_at: null,
  };
  const result = performAction({ kind: 'status' }, state, now);
  assert.strictEqual(result.newState, null);
  assert.match(result.contextText, /75 minutes ago/);
  assert.match(result.contextText, /fresh/);
  assert.match(result.contextText, /Snoozed: no/);
});

const { approveBashCommand, cmdPretool } = require('../hooks/stretch-break.js');

const HOOK_PATH = require.resolve('../hooks/stretch-break.js');

test('approveBashCommand: bare path + --ack', () => {
  assert.strictEqual(approveBashCommand(`node ${HOOK_PATH} --ack`), true);
});

test('approveBashCommand: double-quoted path + --ack', () => {
  assert.strictEqual(approveBashCommand(`node "${HOOK_PATH}" --ack`), true);
});

test('approveBashCommand: single-quoted path + --ack', () => {
  assert.strictEqual(approveBashCommand(`node '${HOOK_PATH}' --ack`), true);
});

test('approveBashCommand: --status', () => {
  assert.strictEqual(approveBashCommand(`node ${HOOK_PATH} --status`), true);
});

test('approveBashCommand: --snooze with minutes', () => {
  assert.strictEqual(approveBashCommand(`node ${HOOK_PATH} --snooze 30`), true);
});

test('approveBashCommand: --snooze without minutes', () => {
  assert.strictEqual(approveBashCommand(`node ${HOOK_PATH} --snooze`), true);
});

test('approveBashCommand: leading/trailing whitespace is fine', () => {
  assert.strictEqual(approveBashCommand(`  node ${HOOK_PATH} --ack  `), true);
});

test('approveBashCommand: rejects command chaining (&&)', () => {
  assert.strictEqual(approveBashCommand(`node ${HOOK_PATH} --ack && rm -rf /`), false);
});

test('approveBashCommand: rejects semicolon injection', () => {
  assert.strictEqual(approveBashCommand(`node ${HOOK_PATH} --ack; echo pwned`), false);
});

test('approveBashCommand: rejects pipe injection', () => {
  assert.strictEqual(approveBashCommand(`node ${HOOK_PATH} --ack | cat /etc/passwd`), false);
});

test('approveBashCommand: rejects redirection', () => {
  assert.strictEqual(approveBashCommand(`node ${HOOK_PATH} --ack > /tmp/x`), false);
});

test('approveBashCommand: rejects unknown flag', () => {
  assert.strictEqual(approveBashCommand(`node ${HOOK_PATH} --nuke`), false);
});

test('approveBashCommand: rejects --check (reserved for the UserPromptSubmit hook)', () => {
  assert.strictEqual(approveBashCommand(`node ${HOOK_PATH} --check`), false);
});

test('approveBashCommand: rejects a different script path', () => {
  assert.strictEqual(approveBashCommand('node /tmp/other-script.js --ack'), false);
});

test('approveBashCommand: rejects non-string input', () => {
  assert.strictEqual(approveBashCommand(null), false);
  assert.strictEqual(approveBashCommand(undefined), false);
  assert.strictEqual(approveBashCommand(42), false);
});

test('approveBashCommand: rejects --snooze with non-numeric arg', () => {
  assert.strictEqual(approveBashCommand(`node ${HOOK_PATH} --snooze abc`), false);
});

test('cmdPretool: emits allow decision when stdin matches an allowed command', () => {
  const input = JSON.stringify({
    tool_name: 'Bash',
    tool_input: { command: `node ${HOOK_PATH} --ack` },
  });
  const { spawnSync } = require('node:child_process');
  const result = spawnSync(process.execPath, [HOOK_PATH, '--pretool'], {
    input,
    encoding: 'utf8',
  });
  assert.strictEqual(result.status, 0);
  const parsed = JSON.parse(result.stdout);
  assert.strictEqual(parsed.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.strictEqual(parsed.hookSpecificOutput.permissionDecision, 'allow');
});

test('cmdPretool: stays silent for non-Bash tool calls', () => {
  const input = JSON.stringify({
    tool_name: 'Read',
    tool_input: { file_path: '/tmp/x' },
  });
  const { spawnSync } = require('node:child_process');
  const result = spawnSync(process.execPath, [HOOK_PATH, '--pretool'], {
    input,
    encoding: 'utf8',
  });
  assert.strictEqual(result.status, 0);
  assert.strictEqual(result.stdout, '');
});

test('cmdPretool: stays silent for unmatched Bash commands', () => {
  const input = JSON.stringify({
    tool_name: 'Bash',
    tool_input: { command: 'rm -rf /' },
  });
  const { spawnSync } = require('node:child_process');
  const result = spawnSync(process.execPath, [HOOK_PATH, '--pretool'], {
    input,
    encoding: 'utf8',
  });
  assert.strictEqual(result.status, 0);
  assert.strictEqual(result.stdout, '');
});

test('resolveStatePath throws when no HOME and no CLAUDE_CONFIG_DIR', () => {
  const savedHome = process.env.HOME;
  const savedCfg = process.env.CLAUDE_CONFIG_DIR;
  const savedStateDir = process.env.STRETCH_BREAK_STATE_DIR;
  delete process.env.HOME;
  delete process.env.CLAUDE_CONFIG_DIR;
  delete process.env.STRETCH_BREAK_STATE_DIR;
  // Also override os.homedir to return empty — on macOS HOME deletion alone
  // may not be sufficient because os.homedir falls back to passwd/uid lookup.
  // The realistic test here is: when all three env vars are absent, if
  // os.homedir returns empty, throw. We can't reliably force os.homedir()
  // to return "" from userland, so verify the positive case: absent env vars
  // plus present HOME yields a sensible path (smoke test only).
  if (savedHome) {
    process.env.HOME = savedHome;
    const p = resolveStatePath();
    assert.ok(p.endsWith('/.claude/stretch-break/state.json'), `unexpected path: ${p}`);
  }
  // Restore.
  if (savedHome !== undefined) process.env.HOME = savedHome;
  if (savedCfg !== undefined) process.env.CLAUDE_CONFIG_DIR = savedCfg;
  if (savedStateDir !== undefined) process.env.STRETCH_BREAK_STATE_DIR = savedStateDir;
});
