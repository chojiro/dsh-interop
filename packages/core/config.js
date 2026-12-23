import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir as osHome } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { InteropError, invalidConfig } from './errors.js';

export const CONFIG_VERSION = 1;
const SOURCE_KINDS = new Set(['codex', 'dsh']);

function absolute(value) {
  return typeof value === 'string' && value.length > 0 && isAbsolute(value);
}

function home(options) {
  return options.home ?? osHome();
}

/**
 * Locate AgentInterop-owned configuration. Data locations never use this default.
 * @param options platform, home, environment and an explicit config path
 * @returns absolute configuration-file path
 */
export function defaultConfigPath(options = {}) {
  const env = options.env ?? process.env;
  if (env.AGENT_INTEROP_CONFIG !== undefined) {
    if (!absolute(env.AGENT_INTEROP_CONFIG)) {
      throw new InteropError('INTEROP_CONFIG_PATH_INVALID', 'AGENT_INTEROP_CONFIG must be an absolute path');
    }
    return env.AGENT_INTEROP_CONFIG;
  }
  const platform = options.platform ?? process.platform;
  if (platform === 'win32') {
    if (!absolute(env.LOCALAPPDATA)) {
      throw new InteropError('INTEROP_CONFIG_PATH_UNAVAILABLE', 'LOCALAPPDATA is unavailable; pass --config or set AGENT_INTEROP_CONFIG');
    }
    return join(env.LOCALAPPDATA, 'AgentInterop', 'config.json');
  }
  if (platform === 'darwin') return join(home(options), 'Library', 'Application Support', 'AgentInterop', 'config.json');
  const root = absolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : join(home(options), '.config');
  return join(root, 'agent-interop', 'config.json');
}

/**
 * Locate disposable and rebuildable AgentInterop state.
 * @param options platform, home and environment
 * @returns absolute state-directory path
 */
export function defaultStateDir(options = {}) {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  if (platform === 'win32') {
    if (!absolute(env.LOCALAPPDATA)) {
      throw new InteropError('INTEROP_STATE_PATH_UNAVAILABLE', 'LOCALAPPDATA is unavailable; configure stateDir');
    }
    return join(env.LOCALAPPDATA, 'AgentInterop', 'state');
  }
  if (platform === 'darwin') return join(home(options), 'Library', 'Application Support', 'AgentInterop', 'state');
  const root = absolute(env.XDG_STATE_HOME) ? env.XDG_STATE_HOME : join(home(options), '.local', 'state');
  return join(root, 'agent-interop');
}

function name(value) {
  return typeof value === 'string' && value.length > 0;
}

/**
 * Validate the on-disk fields without inventing defaults or probing data paths.
 * @param document parsed configuration document
 * @param source optional file name for diagnostics
 */
export function validateConfiguration(document, source = 'configuration') {
  const issues = [];
  if (document === null || typeof document !== 'object' || Array.isArray(document)) {
    throw invalidConfig(['expected an object'], source);
  }
  if (document.version !== CONFIG_VERSION) issues.push(`version must be ${CONFIG_VERSION}`);
  if (document.stateDir !== undefined && !absolute(document.stateDir)) issues.push('stateDir must be an absolute path');
  const history = document.history;
  if (history !== undefined) {
    if (history === null || typeof history !== 'object' || Array.isArray(history)) {
      issues.push('history must be an object');
    } else {
      if (history.sources !== undefined) {
        if (!Array.isArray(history.sources)) {
          issues.push('history.sources must be an array');
        } else {
          const ids = new Set();
          for (const [index, entry] of history.sources.entries()) {
            const at = `history.sources[${index}]`;
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
              issues.push(`${at} must be an object`);
              continue;
            }
            if (!name(entry.id) || !SOURCE_KINDS.has(entry.kind)) issues.push(`${at} needs an id and a supported kind`);
            if (ids.has(entry.id)) issues.push(`${at}.id is duplicated`);
            ids.add(entry.id);
            if (!absolute(entry.root)) issues.push(`${at}.root must be an absolute path`);
            if (entry.enabled !== undefined && typeof entry.enabled !== 'boolean') issues.push(`${at}.enabled must be a boolean`);
          }
        }
      }
      for (const field of ['catalog', 'privacyPolicy']) {
        if (history[field] !== undefined && !absolute(history[field])) issues.push(`history.${field} must be an absolute path`);
      }
    }
  }
  if (document.mailbox !== undefined) {
    if (!document.mailbox || typeof document.mailbox !== 'object' || Array.isArray(document.mailbox)) {
      issues.push('mailbox must be an object');
    } else if (document.mailbox.root !== undefined && !absolute(document.mailbox.root)) {
      issues.push('mailbox.root must be an absolute path');
    }
  }
  if (document.workspaces !== undefined) {
    if (!Array.isArray(document.workspaces)) {
      issues.push('workspaces must be an array');
    } else {
      const ids = new Set();
      for (const [index, workspace] of document.workspaces.entries()) {
        const at = `workspaces[${index}]`;
        if (!workspace || typeof workspace !== 'object' || Array.isArray(workspace)) {
          issues.push(`${at} must be an object`);
          continue;
        }
        if (!name(workspace.id) || !name(workspace.name)) issues.push(`${at} needs an id and name`);
        if (ids.has(workspace.id)) issues.push(`${at}.id is duplicated`);
        ids.add(workspace.id);
        if (!Array.isArray(workspace.locations) || workspace.locations.length === 0) {
          issues.push(`${at}.locations must not be empty`);
          continue;
        }
        for (const [locationIndex, location] of workspace.locations.entries()) {
          const pathAt = `${at}.locations[${locationIndex}]`;
          if (!location || typeof location !== 'object' || !absolute(location.path)) issues.push(`${pathAt}.path must be an absolute path`);
          if (location?.caseSensitive !== undefined && typeof location.caseSensitive !== 'boolean') issues.push(`${pathAt}.caseSensitive must be a boolean`);
        }
      }
    }
  }
  if (issues.length > 0) throw invalidConfig(issues, source);
  return document;
}

/** @param path absolute JSON path @returns validated document or undefined when absent */
export function readConfiguration(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw new InteropError('INTEROP_CONFIG_UNREADABLE', `Cannot read AgentInterop configuration at ${path}: ${error.message}`, { configPath: path });
  }
  let document;
  try {
    document = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw invalidConfig(['the file is not valid JSON'], path);
  }
  return validateConfiguration(document, path);
}

/**
 * Replace a configuration document through a same-directory rename.
 * @param path absolute JSON path
 * @param document complete document to validate and write
 */
export function writeConfiguration(path, document) {
  validateConfiguration(document, path);
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temporary, JSON.stringify(document, null, 2) + '\n', { flag: 'wx' });
  try {
    renameSync(temporary, path);
  } catch (error) {
    try { unlinkSync(temporary); } catch { /* the original file remains available */ }
    throw error;
  }
}

function merge(base, override) {
  if (!override) return structuredClone(base);
  const output = structuredClone(base ?? {});
  for (const [key, value] of Object.entries(override)) {
    output[key] = value && typeof value === 'object' && !Array.isArray(value) && output[key] && typeof output[key] === 'object' && !Array.isArray(output[key])
      ? merge(output[key], value)
      : structuredClone(value);
  }
  return output;
}

function legacyEnvironment(env) {
  const history = {};
  const sources = [];
  if (env.AGENT_INTEROP_CODEX) sources.push({ id: 'codex', kind: 'codex', root: env.AGENT_INTEROP_CODEX });
  if (env.AGENT_INTEROP_DEEPSEEK) sources.push({ id: 'dsh', kind: 'dsh', root: env.AGENT_INTEROP_DEEPSEEK });
  if (sources.length > 0) history.sources = sources;
  if (env.AGENT_INTEROP_PRIVATE) history.stateDir = env.AGENT_INTEROP_PRIVATE;
  if (env.AGENT_INTEROP_PRIVATE) history.privacyPolicy = join(env.AGENT_INTEROP_PRIVATE, 'privacy.json');
  if (env.AGENT_INTEROP_ROOT) history.catalog = join(env.AGENT_INTEROP_ROOT, 'workspaces.json');
  return {
    ...(Object.keys(history).length > 0 ? { history } : {}),
    ...(env.AGENT_INTEROP_ROOT ? { mailbox: { root: env.AGENT_INTEROP_ROOT } } : {}),
  };
}

/**
 * Resolve the common configuration without adopting implicit data paths.
 * @param options configPath, invocation overrides, environment and requirements
 * @returns resolved document plus non-fatal source diagnostics
 */
export function resolveConfiguration(options = {}) {
  const env = options.env ?? process.env;
  const path = options.configPath ?? defaultConfigPath(options);
  const stored = readConfiguration(path);
  const diagnostics = [];
  let document = stored ?? { version: CONFIG_VERSION };
  if (stored === undefined && options.useLegacyEnvironment !== false) {
    const legacy = legacyEnvironment(env);
    document = merge(document, legacy);
    if (legacy.history?.sources || legacy.history?.catalog) diagnostics.push('legacy environment paths were used; run setup migrate to save them');
  }
  if (options.overrides) document = merge(document, options.overrides);
  if (document.stateDir === undefined) document.stateDir = defaultStateDir(options);
  validateConfiguration(document, path);

  const requirements = options.requirements ?? {};
  const history = document.history ?? {};
  const enabled = (history.sources ?? []).filter(source => source.enabled !== false);
  if (requirements.history && enabled.length === 0) {
    throw new InteropError('INTEROP_CONFIG_REQUIRED', 'Configure at least one history source', {
      configPath: path, missing: ['history.sources'],
    });
  }
  if (requirements.workspaceCatalog && !history.catalog) {
    throw new InteropError('INTEROP_CONFIG_REQUIRED', 'Configure a workspace catalog for standalone history', {
      configPath: path, missing: ['history.catalog'],
    });
  }
  if (requirements.mailbox && !document.mailbox?.root) {
    throw new InteropError('INTEROP_CONFIG_REQUIRED', 'Configure the mailbox root', {
      configPath: path, missing: ['mailbox.root'],
    });
  }
  return { config: document, configPath: path, diagnostics };
}
