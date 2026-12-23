import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import {
  CONFIG_VERSION, defaultConfigPath, defaultStateDir, readConfiguration, writeConfiguration,
} from './config.js';

export const DSH_HISTORY_VERSION = 1;

/**
 * Candidate Codex session directories. Detection is read-only and never a
 * configuration choice; callers must show the evidence and obtain consent.
 * @param env environment to inspect
 * @returns candidates with their provenance
 */
export function detectCodexLocations(env = process.env) {
  const home = env.HOME || env.USERPROFILE || homedir();
  const candidates = [];
  if (env.AGENT_INTEROP_CODEX) {
    candidates.push({ path: env.AGENT_INTEROP_CODEX, evidence: 'AGENT_INTEROP_CODEX legacy override' });
  }
  if (env.CODEX_HOME) {
    candidates.push({ path: env.CODEX_HOME, evidence: 'CODEX_HOME' });
  }
  candidates.push({ path: join(home, '.codex'), evidence: 'conventional Codex location' });
  const seen = new Set();
  return candidates
    .filter(candidate => isAbsolute(candidate.path))
    .filter(candidate => !seen.has(candidate.path) && seen.add(candidate.path))
    .map(candidate => ({ ...candidate, available: existsSync(candidate.path) }));
}

/** @param document parsed configuration @returns validated DSH history section, if present */
export function dshHistorySettings(document) {
  const value = document?.integrations?.dsh?.workspaceHistory;
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object' || Array.isArray(value) || value.version !== DSH_HISTORY_VERSION
    || !Array.isArray(value.sources)) {
    throw new Error('integrations.dsh.workspaceHistory has an unsupported shape');
  }
  const ids = new Set();
  const sources = value.sources.map((source, index) => {
    if (!source || typeof source.id !== 'string' || source.id === '' || source.kind !== 'codex'
      || typeof source.root !== 'string' || !isAbsolute(source.root)
      || typeof source.enabled !== 'boolean') {
      throw new Error(`integrations.dsh.workspaceHistory.sources[${index}] is invalid`);
    }
    if (ids.has(source.id)) throw new Error(`integrations.dsh.workspaceHistory source ${source.id} is duplicated`);
    ids.add(source.id);
    return { id: source.id, kind: 'codex', root: source.root, enabled: source.enabled };
  });
  return { version: DSH_HISTORY_VERSION, sources };
}

/**
 * Save only DSH-owned settings and privacy exclusions. Standalone history,
 * catalogs, mailbox roots and environment overrides are left untouched.
 * @param input config path, explicitly confirmed roots and excluded native workspaces
 */
export function saveDshHistorySettings(input) {
  const configPath = resolve(input.configPath ?? defaultConfigPath(input));
  const existing = readConfiguration(configPath) ?? { version: CONFIG_VERSION };
  const old = dshHistorySettings(existing)?.sources ?? [];
  const roots = Array.isArray(input.roots) ? input.roots : [];
  if (roots.length === 0) throw new Error('Confirm at least one existing Codex sessions directory');
  const normalized = roots.map((value, index) => {
    if (typeof value !== 'string' || !isAbsolute(value)) throw new Error(`Root ${index + 1} must be an absolute path`);
    const root = resolve(value);
    if (!existsSync(root)) throw new Error(`Source directory does not exist: ${root}`);
    const prior = old.find(source => source.root === root);
    return { id: prior?.id ?? `codex-${index + 1}`, kind: 'codex', root, enabled: true };
  });
  if (new Set(normalized.map(source => source.id)).size !== normalized.length) {
    throw new Error('The confirmed source roots identify the same source');
  }
  const stateDir = existing.stateDir ?? defaultStateDir(input);
  const privacyPath = existing.history?.privacyPolicy ?? join(dirname(configPath), 'privacy.json');
  const document = structuredClone(existing);
  document.integrations = {
    ...document.integrations,
    dsh: {
      ...document.integrations?.dsh,
      workspaceHistory: { version: DSH_HISTORY_VERSION, sources: normalized },
    },
  };
  mkdirSync(stateDir, { recursive: true });
  writeConfiguration(configPath, document);
  if (!existsSync(privacyPath)) {
    mkdirSync(dirname(privacyPath), { recursive: true });
    writeFileSync(privacyPath, JSON.stringify({ version: 1, excludedProjects: [], excludedSessions: [] }, null, 2) + '\n',
      { flag: 'wx' });
  }
  if (Array.isArray(input.excludedWorkspaceIds)) {
    const policy = JSON.parse(readFileSync(privacyPath, 'utf8').replace(/^\uFEFF/, ''));
    if (!Array.isArray(policy.excludedProjects)) throw new Error('The shared privacy policy has no excludedProjects array');
    const excluded = new Set(policy.excludedProjects.filter(value => typeof value === 'string'));
    for (const id of input.excludedWorkspaceIds) {
      if (typeof id !== 'string' || id === '') throw new Error('An excluded workspace needs a native workspace id');
      excluded.add(`dsh:${id}`);
    }
    // exclusions not named by this form are retained; only native ids from the
    // current registry are removal candidates
    for (const id of input.currentWorkspaceIds ?? []) excluded.delete(`dsh:${id}`);
    for (const id of input.excludedWorkspaceIds) excluded.add(`dsh:${id}`);
    const next = { ...policy, excludedProjects: [...excluded].sort() };
    const temporary = `${privacyPath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(temporary, JSON.stringify(next, null, 2) + '\n', { flag: 'wx' });
    try { renameSync(temporary, privacyPath); }
    catch (error) {
      try { unlinkSync(temporary); } catch { /* the prior policy remains available */ }
      throw error;
    }
  }
  return { configPath, stateDir, privacyPath, sources: normalized };
}
