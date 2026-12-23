import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readConfiguration } from '@agent-interop/core';
import { configure, migrateLegacy } from '../setup.js';

test('setup saves accepted paths and creates only the selected catalog and default empty policy', () => {
  const root = mkdtempSync(join(tmpdir(), 'interop-setup-'));
  try {
    const source = join(root, 'sessions');
    mkdirSync(source);
    const configPath = join(root, 'config', 'config.json');
    const result = configure({ configPath, dshRoot: source, catalog: join(root, 'catalog.json') });
    const saved = readConfiguration(configPath);
    assert.equal(saved.history.sources[0].root, source);
    assert.equal(saved.mailbox, undefined);
    assert.deepEqual(JSON.parse(readFileSync(join(root, 'config', 'privacy.json'), 'utf8')), {
      version: 1, excludedProjects: [], excludedSessions: [],
    });
    assert.ok(result.catalog.endsWith('catalog.json'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('migration translates project-name exclusions and leaves index data out of the new model', () => {
  const root = mkdtempSync(join(tmpdir(), 'interop-migrate-'));
  try {
    const source = join(root, 'sessions');
    const legacy = join(root, 'legacy');
    const oldPrivate = join(root, 'old-private');
    mkdirSync(source); mkdirSync(legacy); mkdirSync(oldPrivate);
    const project = join(root, 'project');
    writeFileSync(join(legacy, 'workspaces.json'), JSON.stringify({
      projects: [{ id: 'stable-project', name: 'Old name', roots: [project] }],
    }));
    writeFileSync(join(oldPrivate, 'privacy.json'), JSON.stringify({
      excludedProjects: ['Old name'], excludedSessions: ['codex:old-session'],
    }));
    const result = migrateLegacy({
      legacyRoot: legacy, legacyPrivateRoot: oldPrivate,
      configPath: join(root, 'new', 'config.json'), stateDir: join(root, 'new', 'state'),
      catalog: join(root, 'new', 'catalog.json'), dshRoot: source,
    });
    assert.equal(result.excludedProjects[0], 'stable-project');
    assert.deepEqual(JSON.parse(readFileSync(result.privacyPolicy, 'utf8')).excludedSessions, ['codex:old-session']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
