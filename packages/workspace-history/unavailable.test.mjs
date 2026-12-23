import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { readConfiguration, saveDshHistorySettings } from '../core/index.js'
import { apply } from './index.js'

test('an unavailable native registry is not treated as an empty or removable history scope', async t => {
  const root = mkdtempSync(join(tmpdir(), 'interop-plugin-unavailable-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const sessions = join(root, 'codex')
  mkdirSync(sessions)
  const configPath = join(root, 'config.json')
  saveDshHistorySettings({ configPath, roots: [sessions] })
  const routes = new Map()
  const ctx = {
    connection: { fetch: { register(route) { routes.set(route.path, route); return () => {} } } },
    effect(callback) { return callback() },
  }
  apply(ctx, { configPath, profileId: 'unavailable-test' })
  const call = path => routes.get(path).fetch(new Request('http://host' + path))
  const view = await (await call('/api/agent-interop-history/settings')).json()
  assert.equal(view.registry.available, false)
  assert.match(view.registry.error, /workspace registry/)
  assert.equal(view.configured, true)
  assert.equal(view.sources[0].root, sessions)
  const history = await call('/api/agent-interop-history/sessions')
  assert.equal(history.status, 503)
  assert.equal((await history.json()).code, 'DSH_WORKSPACE_REGISTRY_UNAVAILABLE')
  assert.equal(readConfiguration(configPath).integrations.dsh.workspaceHistory.sources[0].root, sessions)
})
