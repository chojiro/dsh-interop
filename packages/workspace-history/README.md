# @agent-interop/workspace-history

Optional DSH bundle that shows read-only Codex conversations under matching workspace nodes.

The bundle reads local Codex and DSH sessions through the shared AgentInterop history package. It does not change source data or install a service. The browser integration requires the external-session source API in the [chojiro DSH fork baseline](https://github.com/chojiro/deepseek-harness/tree/main); upstream DSH 0.3.0-rc.4 does not include that API.

Open the plugin's settings row to enter the Codex and DSH session directories and the workspace catalog. These values are stored in the shared AgentInterop configuration so setup and the standalone MCP use the same locations. Unsaved values proposed by detection are only placeholders.

Install it from the fork plugin catalog at `https://chojiro.github.io/dsh-plugin-index/fork/index.json`, or install this directory directly with **Plugins → Add plugin**. DSH displays the exact Git source before installation. Installing normally enables the bundle; disabling it leaves its files installed.

Tests: `npm test`.
License: [MIT](LICENSE).
