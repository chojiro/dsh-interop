import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import {
  CONFIG_VERSION, createCatalog, defaultConfigPath, defaultStateDir,
  readConfiguration, replaceCatalogOwner, writeConfiguration,
} from '@agent-interop/core';

/**
 * Create or update the shared configuration from accepted values.
 * @param input explicit accepted locations
 * @returns paths written and the saved document
 */
export function configure(input) {
  const configPath = resolve(input.configPath ?? defaultConfigPath(input));
  const existing = readConfiguration(configPath) ?? { version: CONFIG_VERSION };
  const sources = [];
  if (input.codexRoot) sources.push({ id: 'codex', kind: 'codex', root: resolve(input.codexRoot) });
  if (input.dshRoot) sources.push({ id: 'dsh', kind: 'dsh', root: resolve(input.dshRoot) });
  if (sources.length === 0) throw new Error('Choose at least one existing history source');
  for (const source of sources) if (!existsSync(source.root)) throw new Error(`Source directory does not exist: ${source.root}`);
  const stateDir = resolve(input.stateDir ?? existing.stateDir ?? defaultStateDir(input));
  const catalog = resolve(input.catalog ?? existing.history?.catalog ?? join(stateDir, 'workspaces.json'));
  const privacyPolicy = resolve(input.privacyPolicy ?? existing.history?.privacyPolicy ?? join(dirname(configPath), 'privacy.json'));
  mkdirSync(stateDir, { recursive: true });
  createCatalog(catalog);
  const document = {
    ...existing,
    version: CONFIG_VERSION,
    stateDir,
    history: { ...existing.history, sources, catalog, privacyPolicy },
    ...(input.mailboxRoot ? { mailbox: { root: resolve(input.mailboxRoot) } } : {}),
  };
  writeConfiguration(configPath, document);
  if (input.workspaces?.length) {
    replaceCatalogOwner(catalog, 'manual', input.workspaces.map((workspace, index) => ({
      id: workspace.id ?? `manual-${index + 1}`,
      name: workspace.name,
      locations: [{ host: 'local', path: resolve(workspace.path), caseSensitive: input.caseSensitive ?? process.platform !== 'win32' }],
    })));
  }
  if (!existsSync(privacyPolicy)) {
    mkdirSync(dirname(privacyPolicy), { recursive: true });
    const temporary = `${privacyPolicy}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify({ version: 1, excludedProjects: [], excludedSessions: [] }, null, 2) + '\n', { flag: 'wx' });
    renameSync(temporary, privacyPolicy);
  }
  return { configPath, catalog, privacyPolicy, document };
}

/**
 * Import the old project-name map into an explicitly selected new catalog.
 * The operation leaves the legacy map and old index untouched.
 * @param input legacy map path and destination
 */
export function importLegacyWorkspaceMap(input) {
  if (!isAbsolute(input.legacyMap)) throw new Error('The legacy map path must be absolute');
  const old = input.document;
  if (!old || !Array.isArray(old.projects)) throw new Error('The legacy map has no projects array');
  const catalog = createCatalog(input.catalog);
  const workspaces = old.projects.map(project => ({
    id: project.id,
    name: project.name,
    locations: project.roots.map(path => ({ host: 'local', path: resolve(path), caseSensitive: process.platform !== 'win32' })),
  }));
  replaceCatalogOwner(input.catalog, 'legacy', workspaces);
  return { catalog, imported: workspaces.length, destinations: catalog.owners };
}

/**
 * Import a selected old map and privacy policy, translating project-name exclusions to stable IDs.
 * The old files and index remain untouched. Ambiguous policy is rejected before configuration is written.
 * @param input explicit legacy root, source paths and new catalog location
 */
export function migrateLegacy(input) {
  const mapPath = join(input.legacyRoot, 'workspaces.json');
  const old = JSON.parse(readFileSync(mapPath, 'utf8').replace(/^\uFEFF/, ''));
  if (!Array.isArray(old.projects)) throw new Error('The legacy map has no projects array');
  const byName = new Map(old.projects.map(project => [project.name, project.id]));
  const oldPolicyPath = join(input.legacyPrivateRoot ?? input.stateDir, 'privacy.json');
  let oldPolicy = { excludedProjects: [], excludedSessions: [] };
  if (existsSync(oldPolicyPath)) oldPolicy = JSON.parse(readFileSync(oldPolicyPath, 'utf8').replace(/^\uFEFF/, ''));
  const excludedProjects = (oldPolicy.excludedProjects ?? []).map(name => {
    const id = old.projects.some(project => project.id === name) ? name : byName.get(name);
    if (!id) throw new Error(`Legacy exclusion does not identify one project: ${name}`);
    return id;
  });
  if (!Array.isArray(oldPolicy.excludedSessions ?? [])) throw new Error('Invalid legacy privacy policy');
  const result = configure({
    configPath: input.configPath, stateDir: input.stateDir, catalog: input.catalog,
    codexRoot: input.codexRoot, dshRoot: input.dshRoot,
    mailboxRoot: input.mailboxRoot, privacyPolicy: input.privacyPolicy,
  });
  replaceCatalogOwner(input.catalog, 'legacy', old.projects.map(project => ({
    id: project.id, name: project.name,
    locations: project.roots.map(path => ({
      host: 'local', path: resolve(path), caseSensitive: process.platform !== 'win32',
    })),
  })));
  const privacyPath = result.privacyPolicy;
  const temporary = `${privacyPath}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify({
    version: 1, excludedProjects, excludedSessions: oldPolicy.excludedSessions ?? [],
  }, null, 2) + '\n', { flag: 'wx' });
  renameSync(temporary, privacyPath);
  return { ...result, imported: old.projects.length, excludedProjects };
}
