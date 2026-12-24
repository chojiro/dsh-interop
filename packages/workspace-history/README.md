# @agent-interop/workspace-history

Optional DSH bundle that shows read-only Codex conversations under matching workspace nodes.

The bundle reads local Codex sessions through the shared AgentInterop history package. It does not change source data or install a service. The browser integration requires the external-session source API in the [chojiro DSH fork baseline](https://github.com/chojiro/deepseek-harness/tree/main); upstream DSH 0.3.0-rc.4 does not include that API.

The installed bundle contains its configuration and history runtime. It has no package-registry dependencies, so installing it from the catalog does not require separately publishing or downloading AgentInterop libraries. The shared packages remain the source for standalone tools; the bundle is built from them with `pnpm run build:workspace-history`.

## First use

Open the plugin's settings row. DSH detects Codex session folders automatically with read-only existence checks. Confirm a detected folder, or use the existing directory picker to choose another. Before you confirm, the page states what DSH will read and index locally: user and assistant messages, reasoning summaries, and tool activity from the selected Codex rollout files, restricted to conversations whose recorded working folder lies inside a current DSH workspace. System and developer content, encrypted reasoning, and attachments are not included. The original Codex files are not changed and nothing is uploaded.

After you confirm, DSH refreshes the local index and distinguishes:

- **No Codex conversations found** in the selected folder.
- **No matching DSH workspace** — conversations exist, but none are inside a current DSH workspace. Each recorded working folder has an explicit **Add as DSH workspace** action. It uses the existing DSH workspace service, which adds the folder or reuses the existing workspace for that path, and then refreshes the status. The normal DSH workspace registration owns the result; this bundle keeps no separate workspace map or file.
- **Eligible conversations** — the page opens a read-only preview of one conversation. Setup becomes **Ready** only after that transcript read succeeds and the host reports the successful verification. If a read fails, the page shows a focused error heading with Retry and Choose another folder.

The Plugins page shows the same evidence through the host readiness service: `needs-setup` until a usable source is chosen, `starting` or `indexing` while checking, `unavailable` after a read failure, and `ready` only after a transcript read succeeds.

DSH settings are stored separately from standalone `setup` and `history-mcp` settings. Existing environment overrides, maps, privacy exclusions and indexes remain usable by those tools. DSH shows such settings as migration evidence instead of adopting them silently. A shared session exclusion and an exact `dsh:<workspace-id>` workspace exclusion apply across both views. Workspace exclusions and removals remove their indexed messages; a workspace removed and re-added is a new identity.

The history worker receives a frozen workspace scope and privacy policy on each operation. It never reads a generated workspace snapshot. Its index is separate from the standalone index; it can be rebuilt without changing source transcripts.

Install it from the fork plugin catalog at `https://chojiro.github.io/dsh-plugin-index/fork/index.json`, or install this directory directly with **Plugins → Add plugin**. DSH displays the exact Git source before installation. Installing normally enables the bundle; disabling it leaves its files installed.

Tests: `npm test`.
License: [MIT](LICENSE).
