export const MINIMUM_NODE = [24, 24, 0];

export function supportsHistoryRuntime(version = process.versions.node) {
  const running = String(version).split('.').map(part => Number.parseInt(part, 10));
  return running.length >= 3 && running.every(Number.isFinite)
    && (running[0] > MINIMUM_NODE[0]
      || running[0] === MINIMUM_NODE[0] && (running[1] > MINIMUM_NODE[1]
        || running[1] === MINIMUM_NODE[1] && running[2] >= MINIMUM_NODE[2]));
}

export function requireHistoryRuntime(version = process.versions.node) {
  if (supportsHistoryRuntime(version)) return;
  console.error(`AgentInterop history requires Node.js ${MINIMUM_NODE.join('.')} or newer (found v${version}). Upgrade Node.js and retry.`);
  process.exit(1);
}
