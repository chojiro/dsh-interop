import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  CONFIG_VERSION, defaultConfigPath, locationKey, readConfiguration,
  replaceCatalogOwner, resolveConfiguration, writeConfiguration,
  readCatalog,
} from '../index.js';

function temporary() {
  const root = mkdtempSync(join(tmpdir(), 'interop-core-'));
  test.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

const linux = { platform: 'linux', home: '/home/example', env: {} };

test('infrastructure follows platform conventions but no data provider is guessed', () => {
  assert.equal(defaultConfigPath(linux), join('/home/example', '.config', 'agent-interop', 'config.json'));
  const { config } = resolveConfiguration({
    ...linux, configPath: join(temporary(), 'missing.json'),
    requirements: {},
  });
  assert.equal(config.history, undefined);
  assert.equal(config.mailbox, undefined);
});

test('missing required history and workspace locations identify the fields', () => {
  assert.throws(
    () => resolveConfiguration({ ...linux, configPath: join(temporary(), 'missing.json'), requirements: { history: true } }),
    error => error.code === 'INTEROP_CONFIG_REQUIRED' && error.details.missing[0] === 'history.sources',
  );
});

test('stored fields outrank the legacy environment and a call override outranks both', () => {
  const root = temporary();
  const path = join(root, 'config.json');
  const fromConfig = join(root, 'from-config');
  const fromEnvironment = join(root, 'from-environment');
  const fromCall = join(root, 'from-call');
  writeConfiguration(path, {
    version: CONFIG_VERSION,
    history: { sources: [{ id: 'codex', kind: 'codex', root: fromConfig }] },
  });
  const environment = {
    AGENT_INTEROP_CODEX: fromEnvironment, AGENT_INTEROP_CONFIG: path,
    LOCALAPPDATA: root, HOME: root, USERPROFILE: root,
  };
  assert.equal(resolveConfiguration({ configPath: path, env: environment }).config.history.sources[0].root, fromConfig);
  assert.equal(resolveConfiguration({
    configPath: path, env: environment,
    overrides: { history: { sources: [{ id: 'codex', kind: 'codex', root: fromCall }] } },
  }).config.history.sources[0].root, fromCall);
});

test('case folding requires an explicitly insensitive location', () => {
  const root = temporary();
  const left = { host: 'local', path: join(root, 'Project') };
  const right = { host: 'local', path: join(root, 'project') };
  assert.notEqual(locationKey(left), locationKey(right));
  assert.notEqual(
    locationKey({ ...left, caseSensitive: true }),
    locationKey({ ...right, caseSensitive: true }),
  );
  assert.equal(
    locationKey({ ...left, caseSensitive: false }),
    locationKey({ ...right, caseSensitive: false }),
  );
  assert.notEqual(locationKey(left), locationKey({ ...right, host: 'other' }));
});

test('a catalog preserves unrelated owner records', () => {
  const root = temporary();
  const path = join(root, 'catalog.json');
  const workspace = (id, name) => ({ id, name, locations: [{ host: 'local', path: join(root, name) }] });
  replaceCatalogOwner(path, 'manual', [workspace('one', 'one')]);
  replaceCatalogOwner(path, 'dsh', [workspace('two', 'two')]);
  const result = replaceCatalogOwner(path, 'manual', [workspace('three', 'three')]);
  assert.equal(result.owners.dsh.workspaces[0].id, 'two');
  assert.equal(result.owners.manual.workspaces[0].id, 'three');
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).revision, 3);
});

test('an explicitly selected legacy map remains readable without becoming the new catalog format', () => {
  const root = temporary();
  const path = join(root, 'workspaces.json');
  const project = join(root, 'project');
  writeFileSync(path, JSON.stringify({ projects: [{ id: 'legacy-project', name: 'Legacy project', roots: [project] }] }));
  const catalog = readCatalog(path);
  assert.equal(catalog.owners.legacy.workspaces[0].id, 'legacy-project');
  assert.equal(catalog.owners.legacy.workspaces[0].locations[0].path, project);
});
