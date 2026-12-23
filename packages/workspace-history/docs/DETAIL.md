# Agent workspace history

This bundle reads the shared AgentInterop history engine and lists Codex
conversations under the DSH workspace whose canonical directory contains their
recorded working directory. Workspace identity comes from the running DSH
registry, not an AgentInterop map file.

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
- The source refreshes when it loads, when DSH workspaces change, on window
  focus, and every five minutes.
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

Only Codex sessions matched to a current DSH workspace are stored in this
bundle's index. Unmatched conversations remain searchable through standalone
AgentInterop tools when those are configured with their own catalog.

An exclusion, disabled source, or removed workspace takes effect before the
source is read again, so an unavailable directory cannot delay a privacy
change. A missing source is reported as unavailable while an unavailable DSH
workspace registry is never treated as an empty registry. The configured DSH
settings remain when the bundle is removed or reinstalled.
