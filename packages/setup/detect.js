import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Return candidate data locations and the evidence for each. This function does not write.
 * @param env environment to inspect
 */
export function detect(env = process.env) {
  const home = env.HOME || env.USERPROFILE || homedir();
  const proposals = {};
  const codex = env.AGENT_INTEROP_CODEX || (env.CODEX_HOME ? join(env.CODEX_HOME, 'sessions') : join(home, '.codex', 'sessions'));
  const dsh = env.AGENT_INTEROP_DEEPSEEK || join(env.DSH_HOME || join(home, '.dsh'), 'sessions');
  if (existsSync(codex)) proposals.codexRoot = { value: codex, evidence: 'configured or conventional Codex location' };
  if (existsSync(dsh)) proposals.dshRoot = { value: dsh, evidence: 'configured or conventional DSH location' };
  return proposals;
}
