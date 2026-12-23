import z from '@deepseek-ai/schemastery';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { dshWorkspaceKey, resolveConfiguration, replaceCatalogOwner } from '@agent-interop/core';

export const name = 'agent-interop-workspaces';
export const inject = ['workspaceRegistry', 'workspaceController', 'sessionPersistence'];
export const Config = z.object({
  configPath: z.string().description('Optional absolute path to the shared AgentInterop configuration file.'),
  createWorkspaces: z.boolean().default(false).description('Create missing DSH workspaces from the AgentInterop catalog.'),
  backfillSessions: z.boolean().default(false).description('One-time attachment of stored DSH sessions to matching workspaces.'),
});

function nativeId(workspace) {
  return workspace.workspaceId ?? workspace.id;
}

/**
 * Export live DSH workspace identity into the owner section reserved for DSH.
 * @param workspaces DSH registry rows
 * @returns catalog records with stable local IDs and native references
 */
export function recordsFromRegistry(workspaces) {
  return workspaces.map(workspace => ({
    id: dshWorkspaceKey(nativeId(workspace)),
    name: workspace.title ?? nativeId(workspace),
    locations: [{
      host: 'local', path: workspace.path, caseSensitive: process.platform !== 'win32',
    }],
    providers: [{ kind: 'dsh', id: nativeId(workspace) }],
  }));
}

/**
 * Perform the explicitly selected DSH-side operations. Catalog export is read-only.
 * @param ctx DSH host services
 * @param options resolved catalog path and opt-in mutations
 */
export async function syncWorkspaces(ctx, options) {
  const rows = ctx.workspaceRegistry.list();
  replaceCatalogOwner(options.catalog, 'dsh', recordsFromRegistry(rows));
  if (options.createWorkspaces) {
    for (const row of rows) await ctx.workspaceController.create({ path: row.path });
  }
  if (options.backfillSessions) await backfill(ctx, options.marker);
}

async function backfill(ctx, markerPath) {
  let marker = { version: 1, handled: [], complete: false };
  try { marker = JSON.parse(await readFile(markerPath, 'utf8')); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (marker.version !== 1 || marker.complete) return;
  const handled = new Set(marker.handled);
  const accounted = new Set(ctx.workspaceRegistry.list().flatMap(workspace => workspace.sessionIds ?? []));
  for (const snapshot of await ctx.sessionPersistence.list()) {
    const header = snapshot.header;
    if (typeof header.cwd !== 'string' || accounted.has(header.id) || handled.has(header.id)) continue;
    const workspace = await ctx.workspaceRegistry.resolveByPath(header.cwd);
    if (workspace !== undefined) await workspace.attachSession(header.id);
    handled.add(header.id);
  }
  await mkdir(dirname(markerPath), { recursive: true });
  const temporary = markerPath + '.' + randomUUID() + '.tmp';
  await writeFile(temporary, JSON.stringify({ version: 1, handled: [...handled], complete: true }, null, 2) + '\n');
  await rename(temporary, markerPath);
}

/** @param ctx DSH host context @param config plugin configuration */
export function apply(ctx, config = {}) {
  ctx.effect(() => {
    const resolved = resolveConfiguration({ configPath: config.configPath });
    const catalog = resolved.config.history?.catalog;
    if (!catalog) {
      ctx.logger.warn('AgentInterop workspace export skipped: no workspace catalog is configured');
      return () => {};
    }
    const task = syncWorkspaces(ctx, {
      catalog,
      createWorkspaces: config.createWorkspaces === true,
      backfillSessions: config.backfillSessions === true,
      marker: join(resolved.config.stateDir, 'workspace-backfill-v1.json'),
    }).catch(error => ctx.logger.warn('AgentInterop workspace export failed: %s', error.message));
    return () => { void task };
  }, 'agent-interop-workspace-sync');
}
