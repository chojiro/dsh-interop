import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { InteropError, readCatalog } from '@agent-interop/core';

const engine = fileURLToPath(new URL('./src/history.mjs', import.meta.url));

/** A worker failure whose message is safe to show as an operation diagnostic. */
export class HistoryOperationError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'HistoryOperationError';
    this.code = details.code ?? 'HISTORY_OPERATION_FAILED';
    this.details = details;
  }
}

/**
 * Turn resolved common configuration into the explicit worker input.
 * @param config resolved AgentInterop configuration
 * @returns paths and enabled sources for history-core
 */
export function historyRuntime(config, configPath = join(config.stateDir, 'config.json')) {
  const history = config.history ?? {};
  if (typeof history.catalog !== 'string') {
    throw new InteropError('INTEROP_CONFIG_REQUIRED', 'History requires a workspace catalog', {
      missing: ['history.catalog'],
    });
  }
  return {
    stateDir: join(config.stateDir, 'history'),
    catalog: history.catalog,
    privacyPolicy: history.privacyPolicy ?? join(dirname(config.stateDir), 'privacy.json'),
    sources: (history.sources ?? [])
      .filter(source => source.enabled !== false)
      .map(source => ({ kind: source.kind, root: source.root })),
  };
}

/**
 * Run one history operation out of process so SQLite cannot block the caller's event loop.
 * @param runtime explicit historyRuntime result
 * @param command refresh, search, get_excerpt, get_transcript, list_sessions or status
 * @param input operation input
 * @param options timeout override
 * @returns parsed worker result
 */
export async function runHistory(runtime, command, input = {}, options = {}) {
  const target = historyTarget(runtime);
  const payload = JSON.stringify({ version: 2, command, input, target });
  return await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--no-warnings', engine], {
      env: process.env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    });
    const chunks = [];
    const errors = [];
    let size = 0;
    const timer = setTimeout(() => child.kill(), options.timeout ?? (command === 'refresh' ? 3_600_000 : 120_000));
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > 64 * 1024 * 1024) child.kill();
      else chunks.push(chunk);
    });
    child.stderr.on('data', chunk => errors.push(chunk));
    child.on('error', error => { clearTimeout(timer); reject(new HistoryOperationError('History operation failed', { cause: error })); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) {
        const lines = String(Buffer.concat(errors).toString()).trim().split(/\r?\n/).filter(Boolean);
        reject(new HistoryOperationError(lines.at(-1) ?? 'History operation failed', { code: 'HISTORY_OPERATION_FAILED' }));
        return;
      }
      try { resolve(JSON.parse(Buffer.concat(chunks).toString())); }
      catch { reject(new HistoryOperationError('History operation failed', { code: 'HISTORY_RESULT_INVALID' })); }
    });
    child.stdin.end(payload);
  });
}

/**
 * Resolve file inputs once in the parent. The worker receives values, not
 * handles to DSH or configuration files. Callers with a native scope pass
 * `workspaceScope` and `privacy` already read by the owning adapter.
 */
function historyTarget(runtime) {
  const scope = runtime.workspaceScope ?? readCatalog(runtime.catalog);
  let privacy = runtime.privacy;
  if (privacy === undefined) {
    privacy = { excludedProjects: [], excludedSessions: [] };
    if (typeof runtime.privacyPolicy === 'string' && existsSync(runtime.privacyPolicy)) {
      privacy = JSON.parse(readFileSync(runtime.privacyPolicy, 'utf8').replace(/^\uFEFF/, ''));
    }
  }
  if (!privacy || !Array.isArray(privacy.excludedProjects) || !Array.isArray(privacy.excludedSessions)) {
    throw new InteropError('INTEROP_POLICY_INVALID', 'The privacy policy must contain excluded project and session lists');
  }
  return {
    version: 2,
    stateDir: runtime.stateDir,
    sources: runtime.sources,
    workspaceScope: scope,
    privacy,
    scopeMode: runtime.scopeMode === 'dsh' ? 'dsh' : 'catalog',
  };
}
