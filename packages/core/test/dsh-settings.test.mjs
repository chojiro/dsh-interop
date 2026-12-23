import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  detectCodexLocations, readConfiguration, saveDshHistorySettings, writeConfiguration,
} from '../index.js'

test('DSH confirmations are explicit, preserve standalone settings, and manage exact native exclusions', t => {
  const root = mkdtempSync(join(tmpdir(), 'interop-dsh-settings-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const sessions = join(root, 'codex')
  mkdirSync(sessions)
  const configPath = join(root, 'config.json')
  const standaloneCatalog = join(root, 'standalone.json')
  const privacy = join(root, 'privacy.json')
  writeConfiguration(configPath, {
    version: 1, stateDir: join(root, 'state'),
    history: { catalog: standaloneCatalog, privacyPolicy: privacy, sources: [{ id: 'codex', kind: 'codex', root: sessions }] },
    mailbox: { root: join(root, 'mail') },
  })
  writeFileSync(privacy, JSON.stringify({ version: 1, excludedProjects: ['manual-one'], excludedSessions: ['codex:old'] }))

  const before = readFileSync(configPath, 'utf8')
  assert.equal(detectCodexLocations({ CODEX_HOME: sessions }).some(candidate => candidate.path === sessions), true)
  assert.equal(readFileSync(configPath, 'utf8'), before)
  assert.equal(readConfiguration(configPath).integrations, undefined)

  saveDshHistorySettings({ configPath, roots: [sessions], excludedWorkspaceIds: ['native-one'], currentWorkspaceIds: ['native-one'] })
  let saved = readConfiguration(configPath)
  assert.equal(saved.history.catalog, standaloneCatalog)
  assert.deepEqual(saved.mailbox, { root: join(root, 'mail') })
  assert.equal(saved.integrations.dsh.workspaceHistory.sources[0].root, sessions)
  assert.equal(saved.integrations.dsh.workspaceHistory.sources[0].id, 'codex-1')
  assert.deepEqual(JSON.parse(readFileSync(privacy, 'utf8')).excludedProjects, ['dsh:native-one', 'manual-one'])

  saveDshHistorySettings({ configPath, roots: [sessions], excludedWorkspaceIds: [], currentWorkspaceIds: ['native-one'] })
  assert.deepEqual(JSON.parse(readFileSync(privacy, 'utf8')).excludedProjects, ['manual-one'])
  saved = readConfiguration(configPath)
  assert.equal(saved.integrations.dsh.workspaceHistory.sources[0].id, 'codex-1')
})
