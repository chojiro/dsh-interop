# Agent workspace history

This bundle lets DSH display Codex conversations under the DSH workspace whose
canonical directory contains their recorded working directory. It also provides
opt-in history search tools to DSH. Workspace identity comes from the running
DSH registry, not from a file that has to be kept synchronized.

## Setup and verification

Opening the bundle's settings shows automatically detected Codex session
folders. Detection uses read-only existence checks and writes nothing. Confirm a
detected folder or choose another with DSH's directory picker. Before
confirmation, the page explains that DSH will read and index locally the user
and assistant messages, reasoning summaries, and tool activity from the selected
Codex rollout files. Only conversations whose recorded working folder matches a
current DSH workspace enter the private local index. System and developer
content, encrypted reasoning, and attachments are not included. The original
Codex files are not changed and nothing is uploaded.

After confirmation, DSH refreshes the local index and reports the current
evidence separately:

- **No Codex conversations found** in the selected folder.
- **No matching DSH workspace**, with each recorded working folder offered for
  addition through the existing DSH workspace service. DSH adds that folder or
  reuses the existing workspace for the path, then refreshes the status. No
  separate workspace map or file is created.
- **Excluded by settings**, when conversations match workspaces the user chose
  to skip.
- **Eligible conversations**, with a read-only transcript preview. Setup becomes
  **Ready** only after the transcript read succeeds and the host confirms that
  verification. A failed read shows a focused error heading with Retry and
  Choose another folder.

The Plugins page readiness reflects the same host evidence: `needs-setup`,
`starting`, `indexing`, `ready`, `unavailable`, or `misconfigured`. Reopening
the settings refreshes the evidence and re-verifies a preview; loading or
indexing alone never presents the feature as ready.

## What it shows

- DSH conversations stay in their normal places and workspaces.
- Each Codex conversation appears with its title, latest activity, and a
  provider badge under a matching existing workspace.
- Selecting a Codex conversation opens a read-only view containing the indexed
  user and assistant text, reasoning summaries, and tool activity. Text renders
  through the same Markdown component and message-heading semantics as native
  DSH chat. A failed transcript read has a focused heading with Retry and
  Choose another conversation.
- The settings preview uses the same read-only transcript rendering and does not
  add editing, resuming, or any other write action for Codex conversations.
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
