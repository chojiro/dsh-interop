import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { runHistory } from '../index.js'

function catalog(project) {
  return {
    version: 1, revision: 0, owners: {
      dsh: { workspaces: [{
        id: 'dsh:native-one', name: 'Synthetic workspace',
        locations: [{ host: 'local', path: project, caseSensitive: process.platform !== 'win32' }],
      }] },
    },
  }
}

function writeSession(root, id, cwd, text) {
  const timestamp = '2026-12-20T12:00:00Z'
  const session = (role) => ({
    type: 'response_item', timestamp,
    payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] },
  })
  writeFileSync(join(root, 'sessions', `rollout-${id}.jsonl`), [
    { type: 'session_meta', timestamp, payload: { id, cwd, timestamp } },
    session('user'), session('assistant'), '',
  ].map(row => typeof row === 'string' ? row : JSON.stringify(row)).join('\n'))
}

test('a DSH scope stores matched sessions only and removes them when privacy or scope revokes eligibility', async t => {
  const root = mkdtempSync(join(tmpdir(), 'interop-dsh-scope-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const project = join(root, 'project')
  const outside = join(root, 'outside')
  const codex = join(root, 'codex')
  for (const path of [project, outside, join(codex, 'sessions')]) mkdirSync(path, { recursive: true })
  const matched = '11111111-1111-4111-8111-111111111111'
  const unmatched = '22222222-2222-4222-8222-222222222222'
  writeSession(codex, matched, project, 'eligible synthetic marker')
  writeSession(codex, unmatched, outside, 'unmatched private marker')
  writeFileSync(join(codex, 'session_index.jsonl'), [
    { id: matched, thread_name: 'Matched' }, { id: unmatched, thread_name: 'Unmatched' },
  ].map(row => JSON.stringify(row)).join('\n') + '\n')
  const target = {
    stateDir: join(root, 'state'), sources: [{ kind: 'codex', root: codex }],
    workspaceScope: catalog(project), privacy: { excludedProjects: [], excludedSessions: [] }, scopeMode: 'dsh',
  }

  const first = await runHistory(target, 'refresh')
  assert.equal(first.changed, 1)
  assert.equal(first.discovered, 2)
  assert.equal(first.unmatched.length, 1)
  assert.equal(basename(first.unmatched[0].cwd), 'outside')
  assert.equal(first.unmatched[0].count, 1)
  const listed = await runHistory(target, 'list_sessions', { provider: 'codex' })
  assert.deepEqual(listed.sessions.map(row => row.session), [matched])
  assert.equal(listed.discovered, 2)
  assert.deepEqual(listed.unmatched, first.unmatched)
  assert.deepEqual(listed.sources, [{ provider: 'codex', state: 'indexed', sessions: 1, issues: 0 }])
  let database = new DatabaseSync(join(target.stateDir, 'transcripts.sqlite'), { readOnly: true })
  assert.equal(database.prepare('SELECT count(*) AS n FROM entries').get().n > 0, true)
  assert.equal(database.prepare('SELECT count(*) AS n FROM entries WHERE text LIKE ?').get('%unmatched private marker%').n, 0)
  database.close()

  const excluded = { ...target, privacy: { excludedProjects: ['dsh:native-one'], excludedSessions: [] } }
  await runHistory(excluded, 'refresh')
  const excludedList = await runHistory(excluded, 'list_sessions', { provider: 'codex' })
  assert.equal(excludedList.sessions.length, 0)
  assert.equal(excludedList.sources.find(row => row.provider === 'codex' && row.state === 'excluded').sessions, 1)
  assert.deepEqual(excludedList.unmatched, first.unmatched)
  database = new DatabaseSync(join(target.stateDir, 'transcripts.sqlite'), { readOnly: true })
  assert.equal(database.prepare('SELECT count(*) AS n FROM entries').get().n, 0)
  database.close()

  const noWorkspaces = { ...target, workspaceScope: { version: 1, revision: 0, owners: { dsh: { workspaces: [] } } } }
  await runHistory(noWorkspaces, 'refresh')
  const none = await runHistory(noWorkspaces, 'list_sessions', { provider: 'codex' })
  assert.equal(none.sessions.length, 0)
  assert.equal(none.discovered, 2)
  assert.deepEqual(none.unmatched.map(row => basename(row.cwd)).sort(), ['outside', 'project'])
  await runHistory(target, 'refresh')
  assert.deepEqual((await runHistory(target, 'list_sessions', { provider: 'codex' })).sessions.map(row => row.session), [matched])
})
