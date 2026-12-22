# @agent-interop/workspace-history

Optional DSH bundle that shows read-only Codex conversations under matching workspace nodes.

The bundle reads local Codex sessions through its bundled history engine. It does not change Codex data or install a service. The browser integration requires the external-session source API in the [chojiro DSH fork baseline](https://github.com/chojiro/deepseek-harness/tree/main); upstream DSH 0.3.0-rc.4 does not include that API.

Install it from the fork plugin catalog at `https://chojiro.github.io/dsh-plugin-index/fork/index.json`, or install this directory directly with **Plugins → Add plugin**. DSH displays the exact Git source before installation. Installing normally enables the bundle; disabling it leaves its files installed.

Tests: `npm test`.
License: [MIT](LICENSE).
