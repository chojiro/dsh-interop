/**
 * Host half of workspace history. Workspace identity comes from the running
 * DSH registry on each operation; no exported catalog is involved.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import z from './vendor/dsh/schemastery/lib/index.mjs'
import {
  defaultConfigPath, detectCodexLocations, dshHistorySettings, dshProfileNamespace,
  historyScopeFromNative, nativeWorkspaceRecords, readConfiguration, resolveConfiguration, saveDshHistorySettings,
} from './vendor/core/index.js'
import { runHistory } from './vendor/history-core/index.js'

const ROUTES = {
  list: '/api/agent-interop-history/sessions',
  transcript: '/api/agent-interop-history/transcript',
  refresh: '/api/agent-interop-history/refresh',
  settings: '/api/agent-interop-history/settings',
}
const PACKAGE_NAME = '@agent-interop/workspace-history'

export const name = 'agent-interop-workspace-history'
export const inject = { connection: { required: true }, workspaceRegistry: { required: false } }
export const Config = z.object({
  configPath: z.string().description('Optional absolute path to the shared AgentInterop configuration file.'),
  profileId: z.string().description('Stable DSH profile identity for the disposable history index. Usually supplied by DSH.'),
})

let refreshing

function response(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

function problemStatus(error) {
  const message = String(error?.message ?? error)
  return error?.code === 'DSH_WORKSPACE_REGISTRY_UNAVAILABLE' ? 503
    : error?.code === 'INTEROP_CONFIG_REQUIRED' || /Confirm at least one/.test(message) ? 428
      : error?.code === 'INTEROP_CONFIG_INVALID' || error?.code === 'INTEROP_CATALOG_MISSING' ? 409
        : /^Privacy or workspace policy|^History fingerprint was not committed/.test(message) ? 409
          : /Session unavailable/.test(message) ? 404
            : /^(Invalid |Copy |Expected an object|limit )/.test(message) ? 400
              : 500
}

function problem(error) {
  const status = problemStatus(error)
  const message = String(error?.message ?? error)
  return response(status, {
    error: message, ...(error?.code ? { code: error.code } : {}),
    ...(error?.details?.missing ? { missing: error.details.missing } : {}),
  })
}

function registry(ctx) {
  const service = ctx.workspaceRegistry ?? ctx.get?.('workspaceRegistry')
  if (!service || typeof service.list !== 'function') {
    const error = new Error('The running DSH installation does not provide its workspace registry')
    error.code = 'DSH_WORKSPACE_REGISTRY_UNAVAILABLE'
    throw error
  }
  try {
    const rows = service.list()
    if (!Array.isArray(rows)) throw new Error('did not return a list')
    return rows
  } catch (error) {
    if (error?.code === 'DSH_WORKSPACE_REGISTRY_UNAVAILABLE') throw error
    const unavailable = new Error(`The DSH workspace registry is unavailable: ${error?.message ?? error}`)
    unavailable.code = 'DSH_WORKSPACE_REGISTRY_UNAVAILABLE'
    throw unavailable
  }
}

function policy(config, configPath) {
  const path = config.history?.privacyPolicy ?? join(join(configPath, '..'), 'privacy.json')
  if (!existsSync(path)) return { excludedProjects: [], excludedSessions: [] }
  const value = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
  if (!Array.isArray(value.excludedProjects) || !Array.isArray(value.excludedSessions)) {
    throw new Error('The shared privacy policy must contain excluded project and session lists')
  }
  return value
}

function settings(configPath) {
  const path = configPath ?? defaultConfigPath()
  const config = readConfiguration(path) ?? { version: 1 }
  const saved = dshHistorySettings(config)
  return { config, configPath: path, saved: saved ?? { version: 1, sources: [] } }
}

function settingsView(ctx, configPath) {
  const state = settings(configPath)
  let workspaces = []
  let unavailable
  try {
    workspaces = registry(ctx).map(row => ({
      id: row.id ?? row.workspaceId,
      title: row.title,
      path: row.path,
      status: row.status?.directory ?? row.status?.path ?? undefined,
    }))
  } catch (error) {
    unavailable = String(error.message ?? error)
  }
  const nativeIds = new Set(workspaces.map(row => `dsh:${row.id}`))
  const proposals = detectCodexLocations()
  for (const source of state.config.history?.sources ?? []) {
    if (source.kind !== 'codex' || proposals.some(candidate => candidate.path === source.root)) continue
    proposals.push({
      path: source.root,
      evidence: 'standalone AgentInterop setting (not used automatically by DSH)',
      available: existsSync(source.root),
    })
  }
  const hasLegacy = Boolean(state.config.history?.catalog
    || (state.config.history?.sources ?? []).some(source => source.kind === 'codex'))
  return {
    configPath: state.configPath,
    configured: state.saved.sources.some(source => source.enabled),
    sources: state.saved.sources,
    proposals,
    ...(hasLegacy ? {
      migration: 'Standalone history configuration and its workspace catalog remain unchanged for other AgentInterop tools. DSH matches its own live workspaces; confirm any Codex locations below to use them here.',
    } : {}),
    workspaces,
    excludedWorkspaceIds: workspaces.filter(row => policy(state.config, state.configPath)
      .excludedProjects.includes(`dsh:${row.id}`)).map(row => row.id),
    ...(unavailable ? { registry: { available: false, error: unavailable } } : { registry: { available: true } }),
    ...(nativeIds.size === 0 && unavailable === undefined ? { emptyRegistry: true } : {}),
  }
}

function target(ctx, configPath, config) {
  const rows = registry(ctx)
  const options = resolveConfiguration({ configPath, useLegacyEnvironment: false })
  const privateState = config.stateDir ?? options.config.stateDir
  const namespace = dshProfileNamespace(process.env, config.profileId)
  const saved = dshHistorySettings(config)?.sources ?? []
  return {
    stateDir: join(privateState, 'history', 'dsh', namespace),
    sources: saved.filter(source => source.enabled),
    workspaceScope: historyScopeFromNative(rows),
    privacy: policy(config, configPath ?? defaultConfigPath()),
    scopeMode: 'dsh',
  }
}

async function run(ctx, configPath, command, input = {}) {
  const { config, configPath: path } = settings(configPath)
  const saved = dshHistorySettings(config)
  if (!saved?.sources.some(source => source.enabled)) {
    const error = new Error('Confirm at least one Codex sessions location in the plugin settings')
    error.code = 'INTEROP_CONFIG_REQUIRED'
    throw error
  }
  return await runHistory(target(ctx, path, config), command, input)
}

function refresh(ctx, configPath) {
  if (refreshing !== undefined) return refreshing
  const task = run(ctx, configPath, 'refresh').finally(() => { if (refreshing === task) refreshing = undefined })
  refreshing = task
  return task
}

async function listSessions(ctx, configPath) {
  const state = settings(configPath)
  if (!dshHistorySettings(state.config)?.sources.some(source => source.enabled)) {
    return {
      configured: false, sessions: [], last_refresh: null,
      failures: [], discovered: null, unmatched: [], sources: [],
    }
  }
  const result = await run(ctx, state.configPath, 'list_sessions', { provider: 'codex' })
  const byId = new Map(nativeWorkspaceRecords(registry(ctx)).map(row => [row.id, row]))
  return {
    configured: true,
    ...result,
    sessions: result.sessions.map(row => ({
      ...row,
      workspacePath: byId.get(row.project)?.locations[0]?.path ?? '',
    })),
  }
}

async function transcript(ctx, configPath, request) {
  const url = new URL(request.url, 'http://host')
  const session = url.searchParams.get('session') ?? ''
  if (session === '' || session.length > 128) throw new Error('Copy a session from the Codex list')
  const beforeText = url.searchParams.get('before')
  const limitText = url.searchParams.get('limit')
  const input = { provider: 'codex', session }
  if (beforeText !== null) {
    const before = Number(beforeText)
    if (!Number.isSafeInteger(before) || before < 0) throw new Error('Invalid before')
    input.before = before
  }
  if (limitText !== null) {
    const limit = Number(limitText)
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('limit must be 1–100')
    input.limit = limit
  }
  return await run(ctx, configPath, 'get_transcript', input)
}

/**
 * Register authenticated routes for this Connection lifetime.
 * @param ctx Host plugin context
 * @param config optional config path and stable profile id
 */
export function apply(ctx, config = {}) {
  let readiness
  let readinessState
  try {
    const state = settings(config.configPath)
    readinessState = dshHistorySettings(state.config)?.sources.some(source => source.enabled)
      ? 'starting' : 'needs-setup'
  } catch {
    readinessState = 'misconfigured'
  }
  let verified
  let transcriptFailed = false
  let lastPayload

  const updateReadiness = next => {
    if (next === readinessState) return
    readinessState = next
    try { readiness?.update(next) } catch (error) {
      console.warn('agent-interop history could not update feature readiness:', error)
    }
  }
  const readinessForError = error => {
    const status = problemStatus(error)
    if (status === 400) return undefined
    if (status === 428) return 'needs-setup'
    if (status === 409) return 'misconfigured'
    return 'unavailable'
  }
  const eligibleRows = payload => (Array.isArray(payload.sessions) ? payload.sessions : [])
    .filter(row => typeof row.workspacePath === 'string' && row.workspacePath !== '')
  const excludedSessions = payload => (Array.isArray(payload.sources) ? payload.sources : [])
    .filter(row => row.state === 'excluded')
    .reduce((count, row) => count + (Number(row.sessions) || 0), 0)
  const computeReadiness = payload => {
    if (payload.configured !== true) return 'needs-setup'
    const failures = Array.isArray(payload.failures) ? payload.failures : []
    if (failures.length > 0) return 'unavailable'
    if (transcriptFailed) return 'unavailable'
    const eligible = eligibleRows(payload)
    if (verified && !eligible.some(row => row.session === verified.session)) verified = undefined
    if (eligible.length > 0) return verified ? 'ready' : 'starting'
    if (payload.discovered === 0) return 'needs-setup'
    if (Array.isArray(payload.unmatched) && payload.unmatched.length > 0) return 'needs-setup'
    if (excludedSessions(payload) > 0) return 'needs-setup'
    return typeof payload.discovered === 'number' ? 'needs-setup' : 'starting'
  }
  const decorate = payload => {
    lastPayload = payload
    const next = computeReadiness(payload)
    updateReadiness(next)
    return {
      ...payload,
      readiness: next,
      verification: verified
        ? { verified: true, session: verified.session, at: verified.at }
        : { verified: false },
    }
  }

  ctx.effect(() => {
    try {
      const manager = ctx.get?.('pluginManager')
      if (typeof manager?.registerFeatureReadiness === 'function') {
        readiness = manager.registerFeatureReadiness(PACKAGE_NAME, readinessState)
      }
    } catch (error) {
      console.warn('agent-interop history could not register feature readiness:', error)
    }
    return () => {
      try { readiness?.dispose() } catch (error) {
        console.warn('agent-interop history could not dispose feature readiness:', error)
      }
      readiness = undefined
    }
  }, 'agent-interop-history: readiness')

  const route = (path, method, fetch) => ctx.effect(() => ctx.connection.fetch.register({
    path, methods: [method], requestBody: 'buffered',
    fetch: async request => {
      try { return response(200, await fetch(request)) } catch (error) { return problem(error) }
    },
  }), `agent-interop-history: ${path}`)

  route(ROUTES.list, 'GET', async () => {
    try {
      return decorate(await listSessions(ctx, config.configPath))
    } catch (error) {
      const next = readinessForError(error)
      if (next) updateReadiness(next)
      throw error
    }
  })
  route(ROUTES.transcript, 'GET', async request => {
    try {
      const result = await transcript(ctx, config.configPath, request)
      if (typeof result?.session === 'string' && result.session !== '') {
        verified = { session: result.session, at: new Date().toISOString() }
        transcriptFailed = false
        const failures = Array.isArray(lastPayload?.failures) ? lastPayload.failures : []
        updateReadiness(failures.length > 0 ? 'unavailable' : 'ready')
      }
      return result
    } catch (error) {
      if (problemStatus(error) !== 400) {
        verified = undefined
        transcriptFailed = true
        updateReadiness(problemStatus(error) === 428 ? 'needs-setup' : 'unavailable')
      }
      throw error
    }
  })
  route(ROUTES.refresh, 'POST', async () => {
    updateReadiness('indexing')
    transcriptFailed = false
    try {
      const result = await refresh(ctx, config.configPath)
      decorate(await listSessions(ctx, config.configPath))
      return result
    } catch (error) {
      const next = readinessForError(error)
      if (next) updateReadiness(next)
      throw error
    }
  })
  ctx.effect(() => ctx.connection.fetch.register({
    path: ROUTES.settings, methods: ['GET', 'POST'], requestBody: 'buffered',
    fetch: async request => {
      try {
        if (request.method === 'GET') {
          return response(200, { ...settingsView(ctx, config.configPath), readiness: readinessState })
        }
        const input = await request.json()
        let currentWorkspaceIds = []
        try { currentWorkspaceIds = registry(ctx).map(row => row.id ?? row.workspaceId) } catch { /* keep none: never infer removal */ }
        saveDshHistorySettings({
          configPath: config.configPath,
          roots: input.roots,
          ...(Array.isArray(input.excludedWorkspaceIds)
            ? { excludedWorkspaceIds: input.excludedWorkspaceIds, currentWorkspaceIds } : {}),
        })
        verified = undefined
        transcriptFailed = false
        lastPayload = undefined
        updateReadiness('starting')
        refreshing = undefined
        return response(200, { ...settingsView(ctx, config.configPath), readiness: readinessState })
      } catch (error) {
        const next = readinessForError(error)
        if (next) updateReadiness(next)
        return problem(error)
      }
    },
  }), 'agent-interop-history: settings')
}
