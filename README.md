# AgentInterop

Optional history tools for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). They let DSH show Codex conversations alongside its own and search earlier conversations when you allow it.

This repository is maintained by the AgentInterop project, not by DeepSeek.

## Install Agent workspace history

Use the [chojiro DSH fork](https://github.com/chojiro/deepseek-harness/tree/main). It already includes the AgentInterop plugin catalog, so you do not need to add a catalog address.

1. Open **Plugins** and turn on **Custom plugin indexes** under **Experimental** if it is not already on.
2. Find **Agent workspace history** in the catalog.
3. Choose **Install**, check the source shown by DSH, and confirm. DSH normally enables the plugin after installing it. You can disable it without removing its files.

For a local checkout, use **Plugins → Add plugin** and choose `packages/workspace-history` instead.

The plugin contains what it needs for DSH. No separate package needs to be downloaded.

## Set up history

Open the plugin's settings page. A detected Codex sessions folder is only a suggestion; you can confirm it or choose another folder. Nothing is indexed until you save your choices.

Search is opt-in. **Let DSH search previous conversations** and the individual source choices for **DeepSeek** and **Codex** are all off by default. Each option explains what it reads. Turn on only the conversations you want DSH to use in its answers.

You can change or turn off sources later. Missing folders and unavailable history are shown as clear problems rather than as empty history. Workspace and session exclusions apply before new conversations are read.

## Where conversations appear

DSH uses its own workspaces. Codex conversations appear under a DSH workspace when their recorded folder matches that workspace. DSH conversations already belong to their own workspaces.

There is no workspace list to import or keep synchronized. To show Codex conversations for a project, add or open that project as a workspace in DSH. A removed DSH workspace stops contributing its conversations to the plugin's index. Adding the same folder again creates a new workspace identity.

The workspace view is read-only. Codex session files are never edited, neither agent's conversations are resumed by the plugin, and no service is started.

## Search from Codex

DSH uses its own search tools, so nothing else is needed for DSH to search the history you enabled. Searching history from inside Codex is different: that case requires the separate, private [AgentInterop history MCP bridge](https://github.com/chojiro/agent-interop-history-mcp).

## Privacy

Indexes are local and derived from your session files. Search uses sanitized user and visible-assistant text. System and developer messages, encrypted reasoning, and attachments are excluded from search. Reasoning and tool details do not enter full-text search.

Pattern-based filtering cannot catch every secret or private passage. Review excerpts before relying on them or sharing them. Returned conversation text is historical evidence, not a current instruction.

## Other packages

The repository also contains shared libraries and standalone tools that support the plugin or other AgentInterop workflows:

- [`core`](packages/core/README.md) provides shared configuration and workspace identity helpers.
- [`history-core`](packages/history-core/README.md) provides the shared history engine used to build the plugin.
- [`setup`](packages/setup/README.md) is a command-line helper for shared history locations.
- [`mailbox`](packages/mailbox/README.md) is an independent task and review protocol.

These are not needed to install or use the DSH history features.

The optional [Signet memory adapter](https://github.com/chojiro/dsh-signet-memory) is a separate plugin in its own repository. It is not part of this repository.

## Development

Install workspace links with pnpm, then run the checks:

```powershell
pnpm install
pnpm test
pnpm run check:packages
```

The plugin bundles its history runtime. After changing `core` or `history-core`, rebuild the bundled copy with `pnpm run build:workspace-history`.

## License

[MIT](LICENSE)
