# @agent-interop/workspace-history

Optional DSH bundle that shows Codex conversations under matching workspaces and lets DSH search earlier conversations when you allow it. DSH conversations already belong to DSH and its workspaces.

The bundle reads local session files without changing them. It does not resume conversations, install another agent, or start a service. The browser integration requires the external-session source API in the [chojiro DSH fork baseline](https://github.com/chojiro/deepseek-harness/tree/main).

## Install

The fork already includes the AgentInterop plugin catalog. Enable **Custom plugin indexes** under **Experimental** if needed, then find **Agent workspace history**, choose **Install**, and confirm the source DSH shows. No catalog address or separate download is needed.

You can also install this directory directly with **Plugins → Add plugin**. Installing normally enables the bundle; disabling it leaves its files installed.

## Settings

Open the plugin's settings row. A detected Codex sessions folder is only a suggestion: confirm it or choose another folder. Nothing is indexed until you save your choices.

Search is off by default. **Let DSH search previous conversations** controls whether later prompts can use history. The source choices for **DeepSeek** and **Codex** are independent and also start off. Choose only the histories you want DSH to use in its answers. The settings explain what each choice reads, and unavailable folders are reported clearly rather than shown as empty history.

The plugin contains its configuration and history reader. Enabling Codex as a source does not require downloading Codex or another AgentInterop component. It reads conversations that Codex has already saved locally.

DSH uses its own current workspaces. Adding a workspace makes matching Codex conversations eligible. Removing or excluding a workspace removes its indexed messages. Removing and re-adding the same folder creates a new workspace identity.

## Privacy and read-only behavior

The index is private, local, and rebuildable from the original session files. Search covers sanitized user and visible-assistant text. System and developer messages, encrypted reasoning, and attachments are excluded; reasoning and tool details do not enter full-text search. Workspace and session exclusions are applied before a source is read again.

The history worker receives the current workspace scope and privacy policy with each operation. It never reads a generated workspace snapshot. Its index is separate from the index used by standalone AgentInterop tools, so it can be rebuilt without changing source transcripts.

Pattern-based filtering can miss private material. Treat search results as quoted history, not as current instructions.

Tests: `npm test`.
License: [MIT](LICENSE).
