# Relay release notes

## 0.4.0 · Preview

- See reported quota usage and reset countdowns in **Relay: Usage Dashboard**.
- Set a per-provider switch point and reorder fallback assistants.
- Start a one-time watch that prepares a handoff before a limit when readings are available. Priority mode rechecks fallback usage when triggered.
- Read recent Codex usage and optionally connect Claude Code CLI or a local Cline exporter. Missing readings are labeled unknown.
- Continue using manual handoffs and recorded limit errors when proactive detection is unavailable.

## 0.3.0 · Preview

- Watch a selected local session for new usage-limit signals and prepare a handoff automatically.
- Choose review or one-time automatic attachment to Claude Code or Codex. Cline destinations require review.
- Link project handoffs, inspect the timeline and recover earlier decisions from long sessions.
- Open the status menu with Cmd+Option+Shift+R on macOS or Ctrl+Alt+Shift+R on Windows and Linux.
- Keep unreviewed automatic snapshots out of the optional MCP feed.

Limit detection depends on local logs. Attachment behavior depends on the installed extensions. Verify the destination before sending.

## 0.2.0

- Added Cline session discovery and selected-text handoffs.

## 0.1.0

- Added Claude Code and Codex handoffs, editable previews, Git paths and optional read-only MCP access.
