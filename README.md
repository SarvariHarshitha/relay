# Relay — AI Context Bridge

Move a task between Cline, Claude Code and Codex in desktop VS Code. Relay uses the status bar and a temporary Markdown editor for review. You keep chatting in the provider's own panel.

## Install the 0.4.0 preview

Download the VSIX from [GitHub Releases](https://github.com/SarvariHarshitha/relay/releases) when available, or follow the development instructions below to build it from source.

In desktop VS Code 1.95 or later, run **Extensions: Install from VSIX...** and select the Relay VSIX. Reload the window if asked. Open a trusted local folder. Install and sign in to the assistants you plan to use. Relay is an independent extension and has no account of its own.

Click **⇄ Relay** in the status bar or press **⌘⌥⇧R** on macOS or **Ctrl+Alt+Shift+R** on Windows and Linux.

## Usage dashboard

Open **Relay: Usage Dashboard** from the Command Palette or the Relay status menu. Use ↑ and ↓ to set the fallback order. Set each provider’s **Switch at** value from 50% to 100%. The default is 90%. Preferences stay in the current VS Code profile and take effect when you start a new watch.

A watch checks the highest usage across active quota windows. A five-hour reading of 70% and a weekly reading of 92% trigger a 90% watch. Reset timers count down locally. The dashboard refreshes readings every ten seconds while visible. After reset, the window shows no reading until the provider reports again. Readings without a reset expire after 15 minutes.

- **Codex** uses recent local session logs. For the dashboard, Relay checks the final 1 MiB of up to eight recent logs across projects from a bounded set of 40 files. A watch checks the chosen conversation. If you switch accounts, check the reported time and account before relying on these numbers.
- **Claude Code** can supply percentages through the optional [CLI status line](https://code.claude.com/docs/en/statusline). Open **Relay: Connect Usage Data** for the exact local command. The native VS Code chat may not run the CLI status line. Relay never changes Claude settings automatically.
- **Cline** uses different providers. A local exporter can supply percentages through the numeric JSON format shown in **Relay: Connect Usage Data**. Without a reading, usage is unknown.

Optional adapters store numeric readings in VS Code extension storage. No login tokens are required. Account-level readings can span projects. Relay does not match credentials to specific sessions. Do not connect readings from a different account.

## Watch for a limit

1. Start a conversation in your usual assistant. Choose **Relay: Watch Session for Failover**.
2. Pick the source and its local session. Select a specific destination or **Use provider priority**. The first installed fallback below its own switch point wins. Unknown readings remain eligible in priority order. Relay checks again before switching. If all selected destinations are unavailable or at their switch point, the watch stops and you can switch manually. Choose earlier work only if it belongs to the same task.
3. Choose **Review first** to edit the handoff when a limit appears. For Codex or Claude Code destinations, **Auto-attach once** lets Relay save a snapshot and ask the extension to open a new chat and attach the file without another review. Cline destinations always require review.
4. Verify the selected conversation and attachment, then send “Continue from the Relay handoff.” Relay never presses Send.

The status bar shows the watched route. Click it to switch early or stop. One session per window is monitored every four seconds. A valid reading already at the switch point can trigger immediately. Limit errors must arrive after watching starts. Detection waits for window focus before opening the draft or destination. The watch ends after one trigger, stopping, closing the folder or reloading VS Code. Start a new watch after switching.

| Source | What can trigger a handoff |
| --- | --- |
| Codex | Recorded usage at or above your switch point in an active primary or secondary window, a recorded spending limit, or a matching error event |
| Claude Code | An optional threshold reading or a recorded API rate-limit or usage error, including HTTP 429 |
| Cline | An optional threshold reading or a matching structured error in local task metadata or the last message, when available |

Detection is experimental. A temporary rate limit can trigger a switch even when you have quota left. Some versions show limits only in the chat UI. Events from before monitoring, incomplete log lines or bursts over 1 MiB between checks can be missed. Use a manual handoff if the signal is absent. Relay cannot verify that the destination has remaining quota or that its composer accepted the file.

## Carry work across assistants

For example, hand off Claude Code → Codex. When moving Codex → Cline, select that earlier handoff when prompted. Relay adds excerpts from up to four linked snapshots in chronological order. Choose **Use only this session** to start fresh. Editing a draft starts a new link chain so removed material is not pulled back from earlier snapshots. **Relay: Handoff History** opens saved handoffs for the selected project.

While watching, Relay refreshes the selected conversation in memory as its file changes. The live conversation stays in memory. Saved handoffs, dashboard preferences and optional meter files persist locally. Live chats stay separate.

## First manual handoff

1. Open a trusted local project folder. Install and sign in to the assistants you use in VS Code.
2. Click **⇄ Relay** in the status bar or run **Relay: Continue in Codex**, **Relay: Continue in Claude Code** or **Relay: Continue in Cline** from the Command Palette.
3. Choose the source assistant and session. If history is unavailable, copy the conversation first and choose the clipboard option, or choose a local JSONL transcript.
4. Review the draft and remove sensitive or irrelevant text. Add the next step if needed. For Cline, choose **Add to Cline input**. For other assistants, choose **New chat** or **Current chat** in the notification. If it disappears, check the notification center. Cancel discards the action. You can close the untitled draft without saving it.
5. Check the destination chat and attachment before sending **Continue from the Relay handoff.** If the file is missing, blocked by workspace permissions, or in the wrong chat, choose **Copy full handoff** from the notification and paste it into the correct chat.

## Cline 4.1.30

Open Cline first and choose the desired task or start a new one. Relay uses Cline’s Add to Chat command with the selected text of the approved Markdown file. It leaves the current task open. If the input stays empty, use **Copy full handoff** and paste it into Cline.

Relay finds paired task metadata and .messages.json files under ~/.cline/data/sessions. You can override **Relay › Cline Sessions**. Choose the .messages.json file for manual imports and keep the matching metadata file alongside it. Cline transcripts over 32 MiB require the clipboard option. The JSONL limits below apply to Claude Code and Codex.

## What crosses the bridge

Relay reads local files when you choose a session and during an active watch. It matches the recorded working directory to the selected folder. Set **Relay › Claude Projects** or **Relay › Codex Sessions** to override the local paths. Only the first 128 KiB is inspected for session matching. The default directories are ~/.claude/projects and ~/.codex/sessions.

The draft includes user and assistant text, up to 80 Git change paths, and a continuation instruction. Disable **Relay › Include Files** to omit paths. Relay skips tool records, hidden reasoning blocks, and system and developer roles. It keeps up to 60 recent messages within roughly 24,000 characters, with an earlier goal and up to six explicitly labelled decisions, constraints or blockers when available. Linked history adds up to four short excerpts. For logs over 4 MiB, it samples the beginning and end. It can omit intermediate work or include abandoned branches. Clipboard input is treated as plain text.

Relay does not recreate provider-native history or submit prompts. File formats and extension command behavior may change. Remote and cloud-only chats may require copying text. The destination receives a snapshot, not a live synchronized session.

## Privacy and storage

Relay makes no model requests. Redaction covers some common keys and passwords and can miss secrets. Review all text and paths. VS Code may retain unsaved drafts in backups. Relay stores Markdown snapshots and route metadata in VS Code global storage, separated by project. Auto-attach allows unreviewed chat text, selected history and enabled Git paths to reach the destination extension. Use Review first for sensitive projects. Only manually approved drafts update latest.md for MCP. Attachments may be sent to the destination provider when you continue. Snapshots persist until **Relay: Clear Saved Handoffs**. Clearing removes Relay files for the selected project, including attachments that might still be needed. It cannot retract sent messages, clipboard contents or editor backups.

## Optional read-only MCP server

Run **Relay: Show MCP Setup** for project-specific snippets. Merge the relevant sections into your local configuration only if you want a client to be able to read the most recent approved handoff via relay_get_context. Requires Node.js 20+ on PATH. Keep machine-specific paths out of version control. Refresh the snippets after upgrading Relay. Relay does not edit client settings.

See [Claude Code MCP](https://code.claude.com/docs/en/mcp) and [Codex MCP](https://developers.openai.com/codex/mcp/).

## Development

Use Node.js 22 and npm. Run `npm ci`, `npm run build`, `npm test`, then `npm run package`. In VS Code use **Extensions: Install from VSIX...** to install the resulting file. The main extension uses built-in modules and the VS Code API. The optional MCP server is bundled separately.
