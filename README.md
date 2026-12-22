# DSH Interop plugins

Optional plugins for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).
They are separate from DSH and are not installed or enabled by default.

This repository is maintained by the AgentInterop project, not by DeepSeek. The names and descriptions identify the plugins; they do not imply endorsement.

## Packages

### `@agent-interop/workspace-history`

Adds read-only Codex conversations to matching workspace nodes in DSH. Its Host and browser code and its history engine are contained in one installable package.

The browser integration requires the external-session source API present in the [chojiro DSH fork baseline](https://github.com/chojiro/deepseek-harness/tree/main). DSH 0.3.0-rc.4 from upstream does not contain that API, so this package appears in the fork's plugin catalog rather than a generic DSH catalog until the API is upstreamed.

## Install

You choose whether to install it. Adding or browsing a catalog does not download a package: DSH asks for confirmation and shows the exact Git commit and package directory before installation. Installing a bundle normally enables it; disabling it does not remove its files.

Enable the shipped **Custom plugin indexes** bundle in DSH, add `https://chojiro.github.io/dsh-plugin-index/fork/index.json`, and select `@agent-interop/workspace-history`. For a local checkout, use **Plugins → Add plugin** with `packages/workspace-history` instead.

Other optional plugins, including `@agent-interop/signet-memory`, are listed in the generic catalog at `https://chojiro.github.io/dsh-plugin-index/index.json`.

The workspace-history bundle reads locally stored Codex sessions and their existing history index. It does not resume or modify Codex conversations. It does not install another application or start a service.

## Development

The history package has no build step or package dependencies. Run its tests with:

```powershell
cd packages/workspace-history
npm test
```

## License

[MIT](LICENSE)
