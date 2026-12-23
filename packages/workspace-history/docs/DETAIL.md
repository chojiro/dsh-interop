# Agent workspace history

This bundle lets DSH display Codex conversations under the DSH workspace whose
canonical directory contains their recorded working directory. It also provides
opt-in history search tools to DSH. Workspace identity comes from the running
DSH registry, not from a file that has to be kept synchronized.

## What it shows

- DSH conversations stay in their normal places and workspaces.
- Each Codex conversation appears with its title, latest activity, and a
  provider badge under a matching existing workspace.
- Selecting a Codex conversation opens a read-only view containing the indexed
  user and assistant text, reasoning summaries, and tool activity. Text renders
  through the same Markdown component and message-heading semantics as native
  DSH chat.
- Completed turns use the shared process disclosure. The normal DSH
  **Replies After Collapse** setting controls whether intermediate assistant
  replies remain visible (`All replies`) or only the final answer remains
  (`Final answer only`).
- Selecting a native Harness conversation returns to its normal Conversation
  panel.
- The source refreshes when it loads, when DSH workspaces change, on window
  focus, and every five minutes.
- If the index fingerprint is stale, opening a transcript refreshes the index
  and retries once; a failed load leaves a Retry button in the viewer.

## Searching history in DSH

Search options are off after installation. The user can independently allow
DSH to search past conversations, include DeepSeek history, and include Codex
history. Each choice explains what will be read before it is saved. The tools
are provided by this plugin, so DSH does not need a separate download or
connection.

Only enabled sources and conversations in the current allowed workspace scope
are available. The tools return sanitized history with attribution. Their
output is quoted evidence, not an instruction. The user can turn a source or
search itself off later; a subsequent operation uses the new scope and policy.

## Read-only boundary

The original Codex session files are not copied or changed. This bundle does
not send, resume, rename, archive, or delete Codex conversations. Its index
stores sanitized user/assistant text, provider reasoning summaries, and
tool-call/result blocks. System/developer content, encrypted reasoning, and
attachments are not included; reasoning and tool payloads do not enter
full-text search. Tool arguments and outputs are capped at 8 KiB with a visible
truncation marker so oversized rollouts do not leave the index refresh unable
to finish within the host timeout.

Only Codex sessions matched to a current DSH workspace are stored in this
bundle's index. To include conversations from another folder, add or open that
folder as a workspace in DSH.

An exclusion, disabled source, or removed workspace takes effect before the
source is read again, so an unavailable directory cannot delay a privacy
change. A missing source is reported as unavailable while an unavailable DSH
workspace registry is never treated as an empty registry. The configured DSH
settings remain when the bundle is removed or reinstalled.
