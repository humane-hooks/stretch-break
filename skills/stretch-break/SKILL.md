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

- **Acknowledgment** → invoke `/stretch-break`. Respond warmly — "Nice, your back thanks you."
- **Snooze** → invoke `/stretch-break-snooze`. Respond — "Snoozed. I'll check back in N minutes."
- **Status** → invoke `/stretch-break-status`. Relay in plain language.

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
- If a slash command errors, do not surface it — proceed with the user's request
