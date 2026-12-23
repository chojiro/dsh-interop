# @agent-interop/workspace-history

Optional DSH bundle that shows read-only Codex conversations under matching workspace nodes.

The bundle reads local Codex sessions through the shared AgentInterop history package. It does not change source data or install a service. The browser integration requires the external-session source API in the [chojiro DSH fork baseline](https://github.com/chojiro/deepseek-harness/tree/main); upstream DSH 0.3.0-rc.4 does not include that API.

The installed bundle contains its configuration and history runtime. It has no package-registry dependencies, so installing it from the catalog does not require separately publishing or downloading AgentInterop libraries. The shared packages remain the source for standalone tools; the bundle is built from them with `pnpm run build:workspace-history`.

Open the plugin's settings row and confirm a detected Codex sessions directory or choose another one. Detection is only a proposal and writes nothing. DSH supplies its current workspaces directly; there is no workspace-map file to configure. Adding a DSH workspace makes its matching conversations eligible. Workspace exclusions and removals remove their indexed messages, and a workspace removed and re-added is a new identity.

DSH settings are stored separately from standalone `setup` and `history-mcp` settings. Existing environment overrides, maps, privacy exclusions and indexes remain usable by those tools. DSH shows such settings as migration evidence instead of adopting them silently. A shared session exclusion and an exact `dsh:<workspace-id>` workspace exclusion apply across both views.

The history worker receives a frozen workspace scope and privacy policy on each operation. It never reads a generated workspace snapshot. Its index is separate from the standalone index; it can be rebuilt without changing source transcripts.

Install it from the fork plugin catalog at `https://chojiro.github.io/dsh-plugin-index/fork/index.json`, or install this directory directly with **Plugins → Add plugin**. DSH displays the exact Git source before installation. Installing normally enables the bundle; disabling it leaves its files installed.

Tests: `npm test`.
License: [MIT](LICENSE).
