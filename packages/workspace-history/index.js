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

function problem(error) {
  const message = String(error?.message ?? error)
  const status = error?.code === 'DSH_WORKSPACE_REGISTRY_UNAVAILABLE' ? 503
    : error?.code === 'INTEROP_CONFIG_REQUIRED' || /Confirm at least one/.test(message) ? 428
      : error?.code === 'INTEROP_CONFIG_INVALID' || error?.code === 'INTEROP_CATALOG_MISSING' ? 409
        : /Session unavailable/.test(message) ? 404
          : /^(Invalid |Copy |Expected an object|limit )/.test(message) ? 400
            : 500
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
      migration: 'Standalone history configuration and its workspace catalog remain unchanged for MCP and the setup CLI. DSH matches its own live workspaces; confirm any Codex locations below to use them here.',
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
  const namespace = dshProfileNamespace(process.env, ctx.profile?.id ?? ctx.get?.('profile')?.id)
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
    return { configured: false, sessions: [], last_refresh: null }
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
  const route = (path, method, fetch) => ctx.effect(() => ctx.connection.fetch.register({
    path, methods: [method], requestBody: 'buffered',
    fetch: async request => {
      try { return response(200, await fetch(request)) } catch (error) { return problem(error) }
    },
  }), `agent-interop-history: ${path}`)

  route(ROUTES.list, 'GET', () => listSessions(ctx, config.configPath))
  route(ROUTES.transcript, 'GET', request => transcript(ctx, config.configPath, request))
  route(ROUTES.refresh, 'POST', () => refresh(ctx, config.configPath))
  ctx.effect(() => ctx.connection.fetch.register({
    path: ROUTES.settings, methods: ['GET', 'POST'], requestBody: 'buffered',
    fetch: async request => {
      try {
        if (request.method === 'GET') return response(200, settingsView(ctx, config.configPath))
        const input = await request.json()
        let currentWorkspaceIds = []
        try { currentWorkspaceIds = registry(ctx).map(row => row.id ?? row.workspaceId) } catch { /* keep none: never infer removal */ }
        saveDshHistorySettings({
          configPath: config.configPath,
          roots: input.roots,
          ...(Array.isArray(input.excludedWorkspaceIds)
            ? { excludedWorkspaceIds: input.excludedWorkspaceIds, currentWorkspaceIds } : {}),
        })
        refreshing = undefined
        return response(200, settingsView(ctx, config.configPath))
      } catch (error) { return problem(error) }
    },
  }), 'agent-interop-history: settings')
}
