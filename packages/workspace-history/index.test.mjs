import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { writeConfiguration, replaceCatalogOwner } from '@agent-interop/core'

const scratch = mkdtempSync(join(tmpdir(), 'agent-interop-plugin-'))
const project = join(scratch, 'project')
const codex = join(scratch, 'codex')
const deepseek = join(scratch, 'deepseek')
const privateRoot = join(scratch, 'private')
const exchange = join(scratch, 'AgentInterop')
for (const path of [project, join(codex, 'sessions'), deepseek, privateRoot, exchange]) mkdirSync(path, { recursive: true })

const session = '11225500-1000-4000-8000-000000000001'
const timestamp = '2026-12-20T12:00:00Z'
const message = (role, text) => ({
  type: 'response_item', timestamp,
  payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] },
})
const rollout = join(codex, 'sessions', 'rollout-plugin-' + session + '.jsonl')
writeFileSync(rollout, [
  { type: 'session_meta', timestamp, payload: { id: session, cwd: project, timestamp } },
  message('user', 'Question with secret sk-plugin-secret123456789'),
  message('assistant', 'Read-only plugin answer.'),
  '',
].map(row => typeof row === 'string' ? row : JSON.stringify(row)).join('\n'))
writeFileSync(join(codex, 'session_index.jsonl'), JSON.stringify({ id: session, thread_name: 'Plugin history' }) + '\n')
const catalog = join(exchange, 'catalog.json')
replaceCatalogOwner(catalog, 'manual', [{
  id: 'plugin-fixture', name: 'Plugin fixture',
  locations: [{ host: 'local', path: project, caseSensitive: process.platform !== 'win32' }],
}])
const configPath = join(scratch, 'config.json')
writeConfiguration(configPath, {
  version: 1,
  stateDir: privateRoot,
  history: {
    catalog,
    privacyPolicy: join(scratch, 'privacy.json'),
    sources: [
      { id: 'codex', kind: 'codex', root: codex },
      { id: 'dsh', kind: 'dsh', root: deepseek },
    ],
  },
})
const { apply } = await import('./index.js')

after(() => {
  rmSync(scratch, { recursive: true, force: true })
})

test('the host bundle refreshes, lists, and pages the indexed Codex transcript', async (t) => {
  const routes = new Map()
  const disposers = []
  const ctx = {
    connection: { fetch: { register(route) { routes.set(route.path, route); return () => {} } } },
    effect(callback) { const dispose = callback(); if (typeof dispose === 'function') disposers.push(dispose); return dispose },
  }
  const dispose = apply(ctx, { configPath })
  t.after(() => {
    for (const fn of disposers) fn()
    if (typeof dispose === 'function') dispose()
  })
  assert.deepEqual([...routes.keys()].sort(), [
    '/api/agent-interop-history/refresh',
    '/api/agent-interop-history/sessions',
    '/api/agent-interop-history/settings',
    '/api/agent-interop-history/transcript',
  ])

  const call = async (path, init) => routes.get(path.split('?')[0]).fetch(new Request('http://host' + path, init))
  const before = readFileSync(rollout)
  assert.equal((await call('/api/agent-interop-history/refresh', { method: 'POST' })).status, 200)
  assert.equal(readFileSync(rollout).equals(before), true)
  assert.equal(statSync(rollout).size, before.length)

  const listed = await (await call('/api/agent-interop-history/sessions')).json()
  assert.equal(listed.sessions.length, 1)
  assert.equal(listed.sessions[0].session, session)
  assert.equal(listed.sessions[0].title, 'Plugin history')
  assert.equal(listed.sessions[0].cwd, project)

  const settings = await (await call('/api/agent-interop-history/settings')).json()
  assert.equal(settings.config.history.catalog, catalog)

  const newest = await (await call('/api/agent-interop-history/transcript?session=' + session + '&limit=1')).json()
  assert.equal(newest.messages.length, 1)
  assert.equal(newest.messages[0].role, 'assistant')
  assert.equal(newest.has_more, true)
  assert.equal(newest.messages[0].text, 'Read-only plugin answer.')
  assert.equal(newest.turns.length, 1)
  assert.equal(newest.turns[0].messages[0].blocks[0].kind, 'text')
  const older = await (await call('/api/agent-interop-history/transcript?session=' + session + '&limit=1&before=' + newest.next_before)).json()
  assert.equal(older.messages[0].role, 'user')
  assert.match(older.messages[0].text, /\[redacted\]/)
  assert.doesNotMatch(older.messages[0].text, /sk-plugin/)
  assert.equal(older.has_more, false)

  assert.equal((await call('/api/agent-interop-history/transcript?session=' + session + '&limit=0')).status, 400)
  assert.equal((await call('/api/agent-interop-history/transcript')).status, 400)
})
