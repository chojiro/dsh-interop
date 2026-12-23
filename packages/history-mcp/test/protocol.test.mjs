import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';

test('protocol initialization works while a missing configuration makes tool calls actionable', () => {
  const cli = fileURLToPath(new URL('../cli.js', import.meta.url));
  const requests = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'status', arguments: {} } },
  ].map(request => JSON.stringify(request)).join('\n') + '\n';
  const result = spawnSync(process.execPath, [cli], {
    input: requests,
    encoding: 'utf8',
    env: {
      ...process.env,
      AGENT_INTEROP_CONFIG: join(tmpdir(), 'missing-agent-interop-config.json'),
    },
    timeout: 10_000,
  });
  assert.equal(result.status, 0, result.stderr);
  const replies = result.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.equal(replies[0].result.serverInfo.name, 'agent-interop-history');
  assert.ok(replies[1].result.tools.some(tool => tool.name === 'get_excerpt'));
  assert.match(replies[2].result.content[0].text, /not configured/);
  assert.equal(replies[2].result.isError, true);
});
