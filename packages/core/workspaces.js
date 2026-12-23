import { platform } from 'node:os';

/**
 * Stable identity for a workspace owned by DSH. Kept in the catalog exporter
 * as well so an exact policy exclusion has the same meaning in both views.
 * @param id native workspace id
 */
export function dshWorkspaceKey(id) {
  if (typeof id !== 'string' || id === '') throw new Error('A native workspace needs an id');
  return `dsh:${id}`;
}

/**
 * Convert native registry rows into the shared location vocabulary. Titles and
 * registry order are presentation data and deliberately not part of the key.
 * @param rows native workspace rows
 */
export function nativeWorkspaceRecords(rows) {
  if (!Array.isArray(rows)) throw new Error('The workspace registry did not return a list');
  const ids = new Set();
  return rows.map(row => {
    const id = row?.id ?? row?.workspaceId;
    if (typeof id !== 'string' || id === '' || typeof row.path !== 'string' || row.path === '') {
      throw new Error('The workspace registry returned an invalid workspace');
    }
    const key = dshWorkspaceKey(id);
    if (ids.has(key)) throw new Error(`The workspace registry returned ${key} more than once`);
    ids.add(key);
    return {
      id: key,
      nativeId: id,
      name: typeof row.title === 'string' && row.title !== '' ? row.title : id,
      locations: [{ host: 'local', path: row.path, caseSensitive: platform !== 'win32' }],
      providers: [{ kind: 'dsh', id }],
    };
  });
}

/**
 * A catalog-shaped immutable scope is deliberately used by the history engine:
 * it already knows how to match the deepest unique workspace and reports IDs.
 * @param rows native registry rows
 */
export function historyScopeFromNative(rows) {
  return {
    version: 1,
    revision: 0,
    owners: { dsh: { workspaces: nativeWorkspaceRecords(rows) } },
  };
}

/** A stable on-disk namespace for one DSH profile without embedding its path. */
export function dshProfileNamespace(env = process.env, profileId) {
  const value = profileId || env.DSH_PROFILE_DIR || `${env.DSH_HOME ?? ''}|${env.DSH_PROFILE ?? ''}`;
  if (!value) throw new Error('The DSH profile has no stable identity for its history index');
  let hash = 2166136261;
  for (const character of value) {
    hash ^= character.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
