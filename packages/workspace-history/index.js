/**
 * Host half of the AgentInterop workspace-history bundle. It exposes the
 * shared, read-only history index to the browser half through Connection's
 * authenticated fetch routes. No source session or application store is
 * modified.
 */
import z from '@deepseek-ai/schemastery'
import { defaultConfigPath, readConfiguration, resolveConfiguration } from '@agent-interop/core'
import { historyRuntime, runHistory } from '@agent-interop/history-core'
import { configure } from '@agent-interop/setup'
import { detect } from '@agent-interop/setup/detect'

const ROUTES = {
  list: '/api/agent-interop-history/sessions',
  transcript: '/api/agent-interop-history/transcript',
  refresh: '/api/agent-interop-history/refresh',
  settings: '/api/agent-interop-history/settings',
}

export const name = 'agent-interop-workspace-history'
export const inject = ['connection']
export const Config = z.object({
  configPath: z.string().description('Optional absolute path to the shared AgentInterop configuration file.'),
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
  const status = error?.code === 'INTEROP_CONFIG_REQUIRED' ? 428
    : error?.code === 'INTEROP_CONFIG_INVALID' || error?.code === 'INTEROP_CATALOG_MISSING' ? 409
    : /Session unavailable/.test(message) ? 404
      : /^(Invalid |Copy |Expected an object|limit )/.test(message) ? 400
        : 500
  return response(status, { error: message, ...(error?.code ? { code: error.code } : {}), ...(error?.details?.missing ? { missing: error.details.missing } : {}) })
}

async function run(command, input, configPath) {
  const resolved = resolveConfiguration({ configPath, requirements: { history: true, workspaceCatalog: true } })
  return await runHistory(historyRuntime(resolved.config, resolved.configPath), command, input)
}

function settings(configPath) {
  const path = configPath ?? defaultConfigPath()
  return { configPath: path, config: readConfiguration(path) ?? null, proposals: detect() }
}

function refresh(configPath) {
  if (refreshing !== undefined) return refreshing
  const task = run('refresh', {}, configPath).finally(() => {
    if (refreshing === task) refreshing = undefined
  })
  refreshing = task
  return task
}

async function listSessions(configPath) {
  return await run('list_sessions', { provider: 'codex' }, configPath)
}

async function transcript(request, configPath) {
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
  return await run('get_transcript', input, configPath)
}

/**
 * Register the read-only routes for the current Connection lifetime.
 * @param ctx - Host plugin context.
 */
export function apply(ctx, config = {}) {
  ctx.effect(() => ctx.connection.fetch.register({
    path: ROUTES.list,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async () => {
      try { return response(200, await listSessions(config.configPath)) } catch (error) { return problem(error) }
    },
  }), 'agent-interop-history: list route')
  ctx.effect(() => ctx.connection.fetch.register({
    path: ROUTES.transcript,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async (request) => {
      try { return response(200, await transcript(request, config.configPath)) } catch (error) { return problem(error) }
    },
  }), 'agent-interop-history: transcript route')
  ctx.effect(() => ctx.connection.fetch.register({
    path: ROUTES.refresh,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async () => {
      try { return response(200, await refresh(config.configPath)) } catch (error) { return problem(error) }
    },
  }), 'agent-interop-history: refresh route')
  ctx.effect(() => ctx.connection.fetch.register({
    path: ROUTES.settings,
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async request => {
      try {
        const path = config.configPath ?? defaultConfigPath()
        if (request.method === 'GET') return response(200, settings(path))
        const input = await request.json()
        configure({ ...input, configPath: path })
        return response(200, settings(path))
      } catch (error) {
        return problem(error)
      }
    },
  }), 'agent-interop-history: settings route')
}
