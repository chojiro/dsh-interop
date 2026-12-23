# AgentInterop

Optional plugins for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).
They are separate from DSH and are not installed or enabled by default.

This repository is maintained by the AgentInterop project, not by DeepSeek. The names and descriptions identify the plugins; they do not imply endorsement.

## Packages

The repository contains independently installable libraries, command-line tools and DSH integrations. [`core`](packages/core/README.md) owns the shared configuration, platform location rules and workspace catalog. The history engine is not duplicated into consumers.

- `@agent-interop/history-mcp` exposes read-only history search through MCP.
- `@agent-interop/workspace-history` shows that history in a supported DSH workspace view.
- `@agent-interop/setup` detects and saves shared locations.
- `@agent-interop/mailbox` implements the independent task and review protocol.
- `@agent-interop/workspace-sync` optionally exports DSH workspace identities into the catalog.

### DSH workspace history

Adds read-only Codex conversations to matching workspace nodes in DSH. Its Host, browser settings and history integration are contained in one installable package; the engine is supplied by `@agent-interop/history-core`.

The browser integration requires the external-session source API present in the [chojiro DSH fork baseline](https://github.com/chojiro/deepseek-harness/tree/main). DSH 0.3.0-rc.4 from upstream does not contain that API, so this package appears in the fork's plugin catalog rather than a generic DSH catalog until the API is upstreamed.

## Install

You choose whether to install it. Adding or browsing a catalog does not download a package: DSH asks for confirmation and shows the exact Git commit and package directory before installation. Installing a bundle normally enables it; disabling it does not remove its files.

Enable the shipped **Custom plugin indexes** bundle in DSH, add `https://chojiro.github.io/dsh-plugin-index/fork/index.json`, and select `@agent-interop/workspace-history`. For a local checkout, use **Plugins → Add plugin** with `packages/workspace-history` instead.

Other optional plugins, including `@agent-interop/signet-memory`, are listed in the generic catalog at `https://chojiro.github.io/dsh-plugin-index/index.json`.

The workspace-history bundle reads locally stored Codex and DSH sessions. It does not resume or modify source conversations or install another agent. It does not install another application or start a service. Before its first history operation, save the paths in its settings page or run `agent-interop-setup`. Missing configuration produces an actionable status; it is not treated as an empty history.

## Development

The packages are plain ESM and have no build step. Install workspace links with pnpm, then run the tests:

```powershell
pnpm install
pnpm test
```

## License

[MIT](LICENSE)
