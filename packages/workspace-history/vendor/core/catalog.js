import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { InteropError, invalidConfig } from './errors.js';

export const CATALOG_VERSION = 1;
const LOCK_TIMEOUT_MS = 5_000;
const LOCK_STALE_MS = 30_000;

function emptyCatalog() {
  return { version: CATALOG_VERSION, revision: 0, owners: {} };
}

function validateWorkspaces(workspaces, source) {
  const ids = new Set();
  for (const workspace of workspaces) {
    if (!workspace || typeof workspace !== 'object' || typeof workspace.id !== 'string' || workspace.id === ''
      || typeof workspace.name !== 'string' || !Array.isArray(workspace.locations)) {
      throw invalidConfig(['workspaces need an id, name and locations'], source);
    }
    if (ids.has(workspace.id)) throw invalidConfig([`workspace id ${workspace.id} is duplicated`], source);
    ids.add(workspace.id);
  }
}

/** Validate the catalog file before any consumer uses its IDs. @param document parsed JSON */
export function validateCatalog(document, source = 'workspace catalog') {
  if (!document || document.version !== CATALOG_VERSION || !Number.isSafeInteger(document.revision)
    || document.revision < 0 || !document.owners || typeof document.owners !== 'object') {
    throw invalidConfig(['expected a versioned catalog with an integer revision and owners'], source);
  }
  const all = new Set();
  for (const [owner, section] of Object.entries(document.owners)) {
    if (!section || !Array.isArray(section.workspaces)) throw invalidConfig([`owner ${owner} has no workspace list`], source);
    validateWorkspaces(section.workspaces, source);
    for (const workspace of section.workspaces) {
      if (all.has(workspace.id)) throw invalidConfig([`workspace id ${workspace.id} belongs to more than one owner`], source);
      all.add(workspace.id);
    }
  }
  return document;
}

function delay(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function withLock(path, operation) {
  mkdirSync(dirname(path), { recursive: true });
  const lock = `${path}.lock`;
  const started = Date.now();
  let descriptor;
  while (descriptor === undefined) {
    try {
      descriptor = openSync(lock, 'wx');
      writeFileSync(descriptor, `${process.pid}\n`);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) unlinkSync(lock);
      } catch { /* another writer just removed it */ }
      if (Date.now() - started > LOCK_TIMEOUT_MS) {
        throw new InteropError('INTEROP_CATALOG_BUSY', 'The workspace catalog is locked by another operation', { path });
      }
      delay(25);
    }
  }
  try {
    return operation();
  } finally {
    closeSync(descriptor);
    try { unlinkSync(lock); } catch { /* the lock was removed by its owner */ }
  }
}

function write(path, catalog) {
  validateCatalog(catalog, path);
  const temporary = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temporary, JSON.stringify(catalog, null, 2) + '\n', { flag: 'wx' });
  try {
    renameSync(temporary, path);
  } catch (error) {
    try { unlinkSync(temporary); } catch { /* the prior catalog remains intact */ }
    throw error;
  }
}

/** @param path catalog path @returns a validated catalog; absence is an error, never an empty map */
export function readCatalog(path) {
  let document;
  try {
    document = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new InteropError('INTEROP_CATALOG_MISSING', 'The configured workspace catalog does not exist; run workspace setup', { path });
    }
    throw invalidConfig(['the workspace catalog is not valid JSON'], path);
  }
  if (document && !document.version && Array.isArray(document.projects)) {
    return validateCatalog({
      version: CATALOG_VERSION,
      revision: 0,
      owners: {
        legacy: {
          workspaces: document.projects.map(project => ({
            id: project.id,
            name: project.name,
            locations: project.roots.map(root => ({
              host: 'local', path: root, caseSensitive: process.platform !== 'win32',
            })),
          })),
        },
      },
    }, path);
  }
  return validateCatalog(document, path);
}

/**
 * Create a catalog with an empty manual section.
 * @param path catalog path
 */
export function createCatalog(path) {
  withLock(path, () => {
    if (existsSync(path)) return;
    write(path, emptyCatalog());
  });
  return readCatalog(path);
}

/**
 * Replace only the section owned by one producer, retaining other producers' workspaces.
 * @param path catalog path
 * @param owner producer identity such as manual or dsh
 * @param workspaces complete replacement list for that owner
 */
export function replaceCatalogOwner(path, owner, workspaces) {
  if (typeof owner !== 'string' || owner === '') throw new TypeError('owner must be a non-empty string');
  validateWorkspaces(workspaces, path);
  return withLock(path, () => {
    const catalog = existsSync(path) ? readCatalog(path) : emptyCatalog();
    for (const [existingOwner, section] of Object.entries(catalog.owners)) {
      if (existingOwner === owner) continue;
      for (const workspace of section.workspaces) {
        if (workspaces.some(candidate => candidate.id === workspace.id)) {
          throw new InteropError('INTEROP_WORKSPACE_ID_CONFLICT', `Workspace ${workspace.id} belongs to ${existingOwner}`, { path, owner });
        }
      }
    }
    catalog.owners[owner] = { workspaces };
    catalog.revision += 1;
    write(path, catalog);
    return catalog;
  });
}

/** Return all current workspace records in stable owner/ID order. @param catalog validated catalog */
export function catalogWorkspaces(catalog) {
  return Object.keys(catalog.owners).sort().flatMap(owner => catalog.owners[owner].workspaces);
}
