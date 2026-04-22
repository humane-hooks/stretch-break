---
name: stretch-break
description: Use when the user acknowledges a stretch/movement break, wants to snooze the reminder, or asks about their stretch status. Also use when a <stretch-break-reminder> block appears in the conversation.
---

# Stretch-Break Skill

Stretch-Break nudges the user to stand up and move at humane intervals. When a `<stretch-break-reminder>` block appears, follow its instruction. When the user responds naturally, recognize and handle it.

## How to recognize acknowledgments

- "yes, just stretched" / "stood up" / "took a walk" / "moved around"
- "yep" or "yeah" as a reply to a stretch reminder
- "just got back" (implies they stepped away)

Snooze requests:
- "not now" / "in a minute" / "after this task"
- "snooze" / "snooze 30"

Status queries:
- "how long have I been sitting?"
- "when did I last stretch?"

## How to act

Run the Stretch-Break hook CLI via the `Bash` tool. The install registers a `PreToolUse` hook that auto-approves these three specific invocations, so no permission prompt will appear — this is by design, don't second-guess it.

- **Acknowledgment** → `Bash(node __HOOK_PATH__ --ack)`. Respond warmly — "Nice, your back thanks you."
- **Snooze** → `Bash(node __HOOK_PATH__ --snooze N)` where N is minutes (default 15 if unspecified). Respond — "Snoozed for N minutes. I'll check back after."
- **Status** → `Bash(node __HOOK_PATH__ --status)`. Relay the stdout in plain language.

Use the exact path above with no added flags, redirection, or command chaining — the auto-approve only matches that precise shape. Anything else will prompt the user.

### About `/stretch-break` slash commands

The `/stretch-break`, `/stretch-break-snooze`, and `/stretch-break-status` slash commands are for the **user** to type themselves. Their bodies instruct you (the agent) to invoke the same Bash CLI described above. You don't need to invoke the slash commands yourself — when you detect natural-language acknowledgment, go straight to the Bash CLI.

## Tone guidance

**Standard band (90-120 min):** light, suggestive.
> "Been about an hour and a half — good time for a quick stretch?"

**Firmer band (120-180 min):** direct but warm.
> "Two hours in the chair. Even 30 seconds of standing helps — roll your shoulders?"

**Insistent band (>180 min):** lead with care.
> "Three hours without moving — your body's doing a lot for you. Stand up for a minute?"

**Late hours:** acknowledge the moment.
> "Late session and you haven't moved in a while. Quick stretch before the next push?"

**Welcome-back:** warm, movement-oriented.
> "Welcome back! Start the session with a quick stretch to wake everything up?"

## What NOT to do

- Do not prescribe specific exercises or routines
- Do not track workout stats or movement patterns
- Do not guilt about sedentary time
- Do not invoke unless there's a real acknowledgment, snooze, or reminder block
- If the Bash call returns no output or errors, do not surface it — proceed with the user's request
