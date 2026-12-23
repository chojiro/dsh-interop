#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { resolveConfiguration } from '@agent-interop/core';
import { mailbox } from './mailbox.js';

try {
  const { config } = resolveConfiguration({ requirements: { mailbox: true } });
  const service = mailbox(config.mailbox.root);
  const [command, id, path] = process.argv.slice(2);
  const load = async file => JSON.parse(await readFile(file, 'utf8'));
  const result = command === 'init' ? await service.init(await load(id))
    : command === 'show' ? await service.show(id)
      : command === 'post' ? await service.post(id, await load(path))
        : (() => { throw new Error('Use init <manifest>, show <task-id>, or post <task-id> <message-file>') })();
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.code === 'INTEROP_CONFIG_REQUIRED'
    ? 'AgentInterop mailbox is not configured. Run agent-interop-setup and set mailbox.root.'
    : error.code ?? error.message);
  process.exitCode = 1;
}
