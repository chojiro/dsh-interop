# Agent workspace history

This local bundle reads the shared AgentInterop history index and lists indexed
Codex conversations under the workspace whose canonical directory matches the
conversation's recorded working directory.

## What it shows

- Each Codex conversation appears with its title, latest activity, and a
  provider badge under its existing workspace node.
- Selecting a conversation opens a read-only view containing the indexed user
  and assistant text, reasoning summaries, and tool activity. Text renders
  through the same Markdown component and message-heading semantics as native
  DSH chat.
- Completed turns use the shared process disclosure. The normal DSH
  **Replies After Collapse** setting controls whether intermediate assistant
  replies remain visible (`All replies`) or only the final answer remains
  (`Final answer only`).
- Selecting any native Harness conversation returns to its normal Conversation
  panel.
- The source refreshes when it loads, on window focus, and every five minutes.
- If the shared index fingerprint is stale, opening a transcript refreshes the
  index and retries once; a failed load leaves a Retry button in the viewer.

## Read-only boundary

The original Codex session files are not copied or changed. This bundle does
not send, resume, rename, archive, or delete Codex conversations. Its view uses
the agent-neutral shared index. The index stores sanitized user/assistant text,
provider reasoning summaries, and tool-call/result blocks. System/developer
content, encrypted reasoning, and attachments are not included; reasoning and
tool payloads do not enter full-text search. Tool arguments and outputs are
capped at 8 KiB with a visible truncation marker so oversized rollouts do not
leave the index refresh unable to finish within the host timeout.

Only indexed Codex sessions with a recorded working directory that exactly
matches a registered workspace are shown. Unmatched conversations remain
searchable through the separate AgentInterop history tools.
