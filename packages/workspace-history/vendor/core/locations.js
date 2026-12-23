import { existsSync, realpathSync } from 'node:fs';
import { normalize } from 'node:path';
import { InteropError } from './errors.js';

function comparable(path) {
  return normalize(path).replaceAll('\\', '/').replace(/\/+$/, '');
}

/**
 * Preserve the addressable spelling while resolving an existing directory.
 * @param path absolute native path
 * @returns the filesystem's spelling when accessible, otherwise the input spelling
 */
export function canonicalPath(path) {
  if (typeof path !== 'string' || path.length === 0) return '';
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

/**
 * Build a lookup key only for a declared filesystem behavior.
 * @param location host, native path and known case sensitivity
 * @returns a key valid only within that host
 */
export function locationKey(location) {
  const host = location.host ?? 'local';
  const path = comparable(canonicalPath(location.path));
  const text = location.caseSensitive === false ? path.toLowerCase() : path;
  return `${host}\0${text}`;
}

/**
 * Compare two locations without guessing that different path spellings are aliases.
 * @param left declared location
 * @param right declared location
 */
export function sameLocation(left, right) {
  return locationKey(left) === locationKey(right);
}

/**
 * Attach a catalog workspace to a session directory. An ambiguous match fails closed.
 * @param catalog validated catalog document
 * @param location discovered session location
 * @returns the unique workspace, or undefined when absent
 */
export function findWorkspace(catalog, location) {
  const host = location.host ?? 'local';
  const directory = comparable(canonicalPath(location.path));
  const matches = [];
  for (const owner of Object.values(catalog.owners)) {
    for (const workspace of owner.workspaces) {
      for (const candidate of workspace.locations) {
        if ((candidate.host ?? 'local') !== host) continue;
        let root = comparable(canonicalPath(candidate.path));
        let child = directory;
        if (candidate.caseSensitive === false) {
          root = root.toLowerCase();
          child = child.toLowerCase();
        }
        if (child === root || child.startsWith(root + '/')) matches.push({ workspace, depth: root.length });
      }
    }
  }
  if (matches.length === 0) return undefined;
  matches.sort((left, right) => right.depth - left.depth);
  const strongest = matches.filter(match => match.depth === matches[0].depth);
  const ids = new Set(strongest.map(match => match.workspace.id));
  if (ids.size > 1) {
    throw new InteropError('INTEROP_LOCATION_AMBIGUOUS', 'A session directory matches more than one workspace', { path: directory });
  }
  return strongest[0].workspace;
}

/** @param path a configured directory @returns whether it exists and can be resolved */
export function locationAvailable(path) {
  if (!existsSync(path)) return false;
  try {
    realpathSync.native(path);
    return true;
  } catch {
    return false;
  }
}
