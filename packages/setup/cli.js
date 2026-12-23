#!/usr/bin/env node
import { createInterface } from 'node:readline/promises';
import { resolveConfiguration } from '@agent-interop/core';
import { detect } from './detect.js';
import { configure, migrateLegacy } from './setup.js';

function option(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const configPath = option('--config', process.env.AGENT_INTEROP_CONFIG);
const proposals = detect();
const json = process.argv.includes('--json');

if (process.argv[2] === 'migrate') {
  try {
    const result = migrateLegacy({
      legacyRoot: option('--legacy-root'),
      legacyPrivateRoot: option('--legacy-private-root'),
      configPath, stateDir: option('--state-dir'), catalog: option('--catalog'),
      codexRoot: option('--codex-root'), dshRoot: option('--dsh-root'),
      mailboxRoot: option('--mailbox-root'), privacyPolicy: option('--privacy-policy'),
    });
    process.stdout.write(JSON.stringify({
      configPath: result.configPath, catalog: result.catalog,
      imported: result.imported, excludedProjects: result.excludedProjects,
    }, null, 2) + '\n');
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
} else if (process.argv.includes('--detect')) {
  process.stdout.write(JSON.stringify(proposals, null, 2) + '\n');
} else if (process.argv.includes('--check')) {
  try {
    resolveConfiguration({ configPath, requirements: { history: true, workspaceCatalog: true } });
    process.stdout.write('AgentInterop history configuration is ready.\n');
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
} else {
  try {
    let codexRoot = option('--codex-root', proposals.codexRoot?.value);
    let dshRoot = option('--dsh-root', proposals.dshRoot?.value);
    let catalog = option('--catalog');
    let mailboxRoot = option('--mailbox-root');
    if (process.stdin.isTTY && !process.argv.includes('--yes')) {
      const prompt = createInterface({ input: process.stdin, output: process.stdout });
      const ask = async (label, value, optional = false) => {
        const answer = (await prompt.question(`${label}${value ? ` [${value}]` : optional ? ' (optional)' : ''}: `)).trim();
        return answer || value;
      };
      codexRoot = await ask('Codex sessions directory', codexRoot, true);
      dshRoot = await ask('DSH sessions directory', dshRoot, true);
      catalog = await ask('Workspace catalog file', catalog);
      mailboxRoot = await ask('Mailbox directory', mailboxRoot, true);
      prompt.close();
    }
    const result = configure({
      configPath, codexRoot, dshRoot, catalog, mailboxRoot,
      privacyPolicy: option('--privacy-policy'),
      stateDir: option('--state-dir'),
      caseSensitive: option('--case-sensitive') === 'true' ? true : option('--case-sensitive') === 'false' ? false : undefined,
      workspaces: [],
    });
    process.stdout.write(json ? JSON.stringify(result, null, 2) + '\n' : `Configuration saved to ${result.configPath}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
}
