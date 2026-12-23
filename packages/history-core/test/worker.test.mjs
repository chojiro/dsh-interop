import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { replaceCatalogOwner } from '@agent-interop/core';
import { historyRuntime, runHistory } from '../index.js';

test('the worker receives explicit paths and does not need common configuration', async () => {
  const root = mkdtempSync(join(tmpdir(), 'interop-history-'));
  try {
    const sessions = join(root, 'sessions');
    const catalogPath = join(root, 'workspaces.json');
    mkdirSync(sessions);
    replaceCatalogOwner(catalogPath, 'manual', []);
    const runtime = historyRuntime({
      stateDir: join(root, 'state'),
      history: {
        catalog: catalogPath,
        privacyPolicy: join(root, 'privacy.json'),
        sources: [{ id: 'dsh', kind: 'dsh', root: sessions }],
      },
    }, join(root, 'config.json'));
    const status = await runHistory(runtime, 'status');
    assert.equal(status.entries, 0);
    const refreshed = await runHistory(runtime, 'refresh');
    assert.deepEqual(refreshed.failures, []);
    assert.equal(refreshed.changed, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
