import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import test from 'node:test'
import { writeConfiguration } from '../core/index.js'
import { apply } from './index.js'

const timestamp = '2026-12-20T12:00:00Z'
const message = (role, text) => ({
  type: 'response_item', timestamp,
  payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] },
})

function writeSession(codex, id, cwd, text) {
  writeFileSync(join(codex, 'sessions', `rollout-${id}.jsonl`), [
    { type: 'session_meta', timestamp, payload: { id, cwd, timestamp } },
    message('user', 'Question'),
    message('assistant', text),
    '',
  ].map(row => typeof row === 'string' ? row : JSON.stringify(row)).join('\n'))
  writeFileSync(join(codex, 'session_index.jsonl'), JSON.stringify({ id, thread_name: text }) + '\n')
}

test('guided setup reports discovery, unmatched folders, exclusions, and transcript-verified readiness', async t => {
  const root = mkdtempSync(join(tmpdir(), 'agent-interop-guided-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const project = join(root, 'project')
  const outside = join(root, 'outside')
  const codex = join(root, 'codex')
  for (const path of [project, outside, join(codex, 'sessions')]) mkdirSync(path, { recursive: true })
  const configPath = join(root, 'config.json')
  writeConfiguration(configPath, { version: 1, stateDir: join(root, 'private') })
  const matched = '11111111-1111-4111-8111-111111111111'
  const unmatched = '22222222-2222-4222-8222-222222222222'
  let workspaces = []
  const routes = new Map()
  const disposers = []
  const readiness = []
  let handleDisposed = false
  const manager = {
    registerFeatureReadiness(name, state) {
      readiness.push([name, state])
      return {
        update(next) { readiness.push([name, next]) },
        dispose() { handleDisposed = true; readiness.push([name, 'disposed']) },
      }
    },
  }
  const ctx = {
    connection: { fetch: { register(route) { routes.set(route.path, route); return () => {} } } },
    workspaceRegistry: { list: () => workspaces },
    get(name) { return name === 'pluginManager' ? manager : undefined },
    effect(callback) { const dispose = callback(); if (typeof dispose === 'function') disposers.push(dispose); return dispose },
  }
  apply(ctx, { configPath, profileId: 'guided-test' })
  t.after(() => { for (const dispose of disposers) dispose() })
  assert.deepEqual(readiness[0], ['@agent-interop/workspace-history', 'needs-setup'])

  const call = async (path, init) => {
    const response = await routes.get(path.split('?')[0]).fetch(new Request('http://host' + path, init))
    return { status: response.status, body: await response.json() }
  }

  const empty = await call('/api/agent-interop-history/sessions')
  assert.equal(empty.body.discovered, null)
  assert.equal(empty.body.readiness, 'needs-setup')
  const saved = await call('/api/agent-interop-history/settings', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ roots: [codex] }),
  })
  assert.equal(saved.body.readiness, 'starting')
  assert.equal(readiness.at(-1)[1], 'starting')

  const firstRefresh = await call('/api/agent-interop-history/refresh', { method: 'POST' })
  assert.equal(firstRefresh.body.discovered, 0)
  const emptyCheck = await call('/api/agent-interop-history/sessions')
  assert.equal(emptyCheck.body.readiness, 'needs-setup')
  assert.equal(emptyCheck.body.discovered, 0)
  assert.deepEqual(emptyCheck.body.unmatched, [])
  assert.equal(emptyCheck.body.sessions.length, 0)

  writeSession(codex, unmatched, outside, 'Unmatched conversation')
  const unmatchedRefresh = await call('/api/agent-interop-history/refresh', { method: 'POST' })
  assert.equal(unmatchedRefresh.body.discovered, 1)
  assert.equal(unmatchedRefresh.body.unmatched.length, 1)
  assert.equal(basename(unmatchedRefresh.body.unmatched[0].cwd), 'outside')
  assert.equal(unmatchedRefresh.body.unmatched[0].count, 1)
  const unmatchedCheck = await call('/api/agent-interop-history/sessions')
  assert.equal(unmatchedCheck.body.readiness, 'needs-setup')
  assert.equal(unmatchedCheck.body.sessions.length, 0)
  assert.equal(unmatchedCheck.body.verification.verified, false)

  const before = readFileSync(join(codex, 'sessions', `rollout-${unmatched}.jsonl`))
  writeSession(codex, matched, project, 'Eligible conversation')
  workspaces = [{ id: 'native-one', title: 'Project', path: project }]
  const eligibleRefresh = await call('/api/agent-interop-history/refresh', { method: 'POST' })
  assert.equal(eligibleRefresh.body.discovered, 2)
  assert.equal(eligibleRefresh.body.unmatched.length, 1)
  const eligibleCheck = await call('/api/agent-interop-history/sessions')
  assert.equal(eligibleCheck.body.readiness, 'starting')
  assert.equal(eligibleCheck.body.sessions.length, 1)
  assert.equal(eligibleCheck.body.sessions[0].workspacePath, project)
  assert.equal(eligibleCheck.body.verification.verified, false)

  const transcript = await call('/api/agent-interop-history/transcript?session=' + matched + '&limit=10')
  assert.equal(transcript.status, 200)
  assert.equal(transcript.body.session, matched)
  const verifiedCheck = await call('/api/agent-interop-history/sessions')
  assert.equal(verifiedCheck.body.readiness, 'ready')
  assert.equal(verifiedCheck.body.verification.verified, true)
  assert.equal(verifiedCheck.body.verification.session, matched)
  assert.equal(readiness.at(-1)[1], 'ready')
  assert.equal(readFileSync(join(codex, 'sessions', `rollout-${unmatched}.jsonl`)).equals(before), true)

  workspaces = []
  await call('/api/agent-interop-history/refresh', { method: 'POST' })
  const lost = await call('/api/agent-interop-history/sessions')
  assert.equal(lost.body.sessions.length, 0)
  assert.equal(lost.body.discovered, 2)
  assert.equal(lost.body.unmatched.length, 2)
  assert.equal(lost.body.readiness, 'needs-setup')
  assert.equal(lost.body.verification.verified, false)

  workspaces = [{ id: 'native-one', title: 'Project', path: project }]
  await call('/api/agent-interop-history/refresh', { method: 'POST' })
  const waiting = await call('/api/agent-interop-history/sessions')
  assert.equal(waiting.body.readiness, 'starting')
  assert.equal(waiting.body.verification.verified, false)

  const missing = await call('/api/agent-interop-history/transcript?session=' + unmatched)
  assert.equal(missing.status, 404)
  const failed = await call('/api/agent-interop-history/sessions')
  assert.equal(failed.body.readiness, 'unavailable')
  assert.equal(failed.body.verification.verified, false)
  assert.equal(readiness.at(-1)[1], 'unavailable')
  await call('/api/agent-interop-history/transcript?session=' + matched + '&limit=10')
  assert.equal((await call('/api/agent-interop-history/sessions')).body.readiness, 'ready')

  await call('/api/agent-interop-history/settings', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ roots: [codex], excludedWorkspaceIds: ['native-one'] }),
  })
  await call('/api/agent-interop-history/refresh', { method: 'POST' })
  const excluded = await call('/api/agent-interop-history/sessions')
  assert.equal(excluded.body.sessions.length, 0)
  assert.equal(excluded.body.discovered, 2)
  assert.equal(excluded.body.unmatched.length, 1)
  assert.equal(excluded.body.sources.find(row => row.state === 'excluded').sessions, 1)
  assert.equal(excluded.body.readiness, 'needs-setup')
  assert.equal(excluded.body.verification.verified, false)

  await call('/api/agent-interop-history/settings', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ roots: [codex], excludedWorkspaceIds: [] }),
  })
  for (const dispose of disposers) dispose()
  assert.equal(handleDisposed, true)
})
