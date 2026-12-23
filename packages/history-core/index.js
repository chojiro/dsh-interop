import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { InteropError } from '@agent-interop/core';

const execute = promisify(execFile);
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
  const stdin = [command, JSON.stringify(input), JSON.stringify(runtime)];
  try {
    const { stdout } = await execute(process.execPath, ['--no-warnings', engine, ...stdin], {
      env: process.env,
      timeout: options.timeout ?? (command === 'refresh' ? 3_600_000 : 120_000),
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
    });
    return JSON.parse(stdout);
  } catch (error) {
    const line = String(error.stderr ?? '').trim().split(/\r?\n/).filter(Boolean).at(-1);
    throw new HistoryOperationError(line ?? 'History operation failed', { cause: error });
  }
}
