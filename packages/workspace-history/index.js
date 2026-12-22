/**
 * Host half of the AgentInterop workspace-history bundle. It exposes the
 * shared, read-only history index to the browser half through Connection's
 * authenticated fetch routes. No source session or application store is
 * modified.
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

const runFile = promisify(execFile)
const ROOT = fileURLToPath(new URL('.', import.meta.url))
const HISTORY = fileURLToPath(new URL('./runtime/history.mjs', import.meta.url))
const ROUTES = {
  list: '/api/agent-interop-history/sessions',
  transcript: '/api/agent-interop-history/transcript',
  refresh: '/api/agent-interop-history/refresh',
}

export const name = 'agent-interop-workspace-history'
export const inject = ['connection']

let refreshing

function response(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

function problem(error) {
  const lines = String(error?.stderr ?? error?.message ?? error).trim().split(/\r?\n/).filter(Boolean)
  const message = lines.at(-1) ?? 'History operation failed'
  const status = /Privacy or workspace policy/.test(message) ? 409
    : /Session unavailable/.test(message) ? 404
      : /^(Invalid |Copy |Expected an object|limit )/.test(message) ? 400
        : 500
  return response(status, { error: message })
}

async function runHistory(command, input) {
  if (!existsSync(HISTORY)) throw new Error('AgentInterop history engine is unavailable')
  const args = ['--no-warnings', HISTORY, command]
  if (input !== undefined) args.push(JSON.stringify(input))
  const { stdout } = await runFile(process.execPath, args, {
    cwd: ROOT,
    env: process.env,
    timeout: command === 'refresh' ? 3_600_000 : 120_000,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  })
  return JSON.parse(stdout)
}

function refresh() {
  if (refreshing !== undefined) return refreshing
  const task = runHistory('refresh', {}).finally(() => {
    if (refreshing === task) refreshing = undefined
  })
  refreshing = task
  return task
}

async function listSessions() {
  return await runHistory('list_sessions', { provider: 'codex' })
}

async function transcript(request) {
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
  return await runHistory('get_transcript', input)
}

/**
 * Register the read-only routes for the current Connection lifetime.
 * @param ctx - Host plugin context.
 */
export function apply(ctx) {
  ctx.effect(() => ctx.connection.fetch.register({
    path: ROUTES.list,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async () => {
      try { return response(200, await listSessions()) } catch (error) { return problem(error) }
    },
  }), 'agent-interop-history: list route')
  ctx.effect(() => ctx.connection.fetch.register({
    path: ROUTES.transcript,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async (request) => {
      try { return response(200, await transcript(request)) } catch (error) { return problem(error) }
    },
  }), 'agent-interop-history: transcript route')
  ctx.effect(() => ctx.connection.fetch.register({
    path: ROUTES.refresh,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async () => {
      try { return response(200, await refresh()) } catch (error) { return problem(error) }
    },
  }), 'agent-interop-history: refresh route')
}
