import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { writeConfiguration } from '../core/index.js'
import { apply as applyHost } from './index.js'

let definition
globalThis.window = { __ModuleLoader__: { load(value) { definition = value } } }
await import(pathToFileURL(join(import.meta.dirname, 'client.js')).href + '?client-test')
assert.ok(definition, 'the client module was not registered')

function createReactHarness() {
  let current
  const React = {
    Fragment: Symbol('Fragment'),
    createElement,
    useId: () => 'aih-test-id',
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
    useState(initial) {
      const ctx = current
      const index = ctx.cursor++
      if (!(index in ctx.hooks)) ctx.hooks[index] = typeof initial === 'function' ? initial() : initial
      const set = value => {
        if (!ctx.mounted) return
        const next = typeof value === 'function' ? value(ctx.hooks[index]) : value
        if (Object.is(ctx.hooks[index], next)) return
        ctx.hooks[index] = next
        ctx.schedule()
      }
      return [ctx.hooks[index], set]
    },
    useRef(initial) {
      const ctx = current
      const index = ctx.cursor++
      if (!(index in ctx.hooks)) ctx.hooks[index] = { current: initial }
      return ctx.hooks[index]
    },
    useEffect(effect, deps) {
      const ctx = current
      const index = ctx.cursor++
      const previous = ctx.hooks[index]
      const changed = !previous || !deps || !previous.deps
        || deps.length !== previous.deps.length || deps.some((value, at) => !Object.is(value, previous.deps[at]))
      if (changed) ctx.pending.push({ index, effect, deps })
    },
  }

  function createElement(type, props, ...children) {
    return {
      type,
      props: {
        ...(props || {}),
        children: children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false && child !== true),
      },
    }
  }

  function renderElement(node, ctx) {
    if (Array.isArray(node)) return node.map(child => renderElement(child, ctx))
    if (node === null || node === undefined || typeof node !== 'object') return node
    if (node.type === React.Fragment) return renderElement(node.props.children, ctx)
    if (typeof node.type === 'function') return renderElement(node.type(node.props), ctx)
    const out = { type: node.type, props: { ...node.props, children: renderElement(node.props.children, ctx) } }
    out.focus = () => { ctx.focusLog.push(out) }
    if (node.props && node.props.ref && typeof node.props.ref === 'object') node.props.ref.current = out
    return out
  }

  function mount(Component, props) {
    let flushing = false
    let needsRender = true
    const ctx = {
      hooks: [], cursor: 0, pending: [], focusLog: [], tree: null, mounted: true,
    }
    const flush = () => {
      if (flushing || !ctx.mounted) return
      flushing = true
      try {
        while (needsRender && ctx.mounted) {
          needsRender = false
          current = ctx
          ctx.cursor = 0
          ctx.pending = []
          ctx.tree = renderElement(createElement(Component, props), ctx)
          for (const item of ctx.pending) {
            const previous = ctx.hooks[item.index]
            if (previous && typeof previous.cleanup === 'function') previous.cleanup()
            const cleanup = item.effect()
            ctx.hooks[item.index] = { deps: item.deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined }
          }
        }
      } finally {
        current = undefined
        flushing = false
      }
    }
    ctx.schedule = () => { needsRender = true; if (!flushing) flush() }
    flush()
    return {
      get tree() { return ctx.tree },
      get focusLog() { return ctx.focusLog },
      unmount() {
        ctx.mounted = false
        for (const hook of ctx.hooks) {
          if (hook && typeof hook.cleanup === 'function') hook.cleanup()
        }
      },
    }
  }

  return { React, mount }
}

function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node !== 'object') return ''
  if (node.type === 'style') return ''
  return textOf(node.props && node.props.children)
}

function walk(node, visit) {
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit)
    return
  }
  if (!node || typeof node !== 'object') return
  visit(node)
  if (node.type === 'style') return
  walk(node.props && node.props.children, visit)
}

function findButton(tree, text) {
  let found
  walk(tree, node => {
    if (found || node.type !== 'button') return
    if (textOf(node).replace(/\s+/g, ' ').trim() === text) found = node
  })
  return found
}

function findButtonWithLabelPart(tree, part) {
  let found
  walk(tree, node => {
    if (found || node.type !== 'button' || typeof node.props['aria-label'] !== 'string') return
    if (node.props['aria-label'].includes(part)) found = node
  })
  return found
}

function click(node) {
  assert.ok(node, 'button not found')
  assert.notEqual(node.props.disabled, true, 'button is disabled')
  node.props.onClick()
}

async function waitFor(harness, condition, description, timeout = 20_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (condition()) return
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  throw new Error('Timed out waiting for ' + description + ': ' + textOf(harness.tree).slice(0, 1200))
}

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

test('guided setup distinguishes empty and unmatched history, adds a real workspace, and verifies a preview by transcript read', async t => {
  const root = mkdtempSync(join(tmpdir(), 'agent-interop-client-guided-'))
  const project = join(root, 'project')
  const outside = join(root, 'outside')
  const codex = join(root, 'codex')
  for (const path of [project, outside, join(codex, 'sessions')]) mkdirSync(path, { recursive: true })
  const configPath = join(root, 'config.json')
  writeConfiguration(configPath, { version: 1, stateDir: join(root, 'private') })

  const savedEnvironment = {
    codexHome: process.env.CODEX_HOME,
    legacy: process.env.AGENT_INTEROP_CODEX,
    document: globalThis.document,
    transport: globalThis.__DSH_TRANSPORT__,
    addEventListener: globalThis.addEventListener,
    removeEventListener: globalThis.removeEventListener,
    dispatchEvent: globalThis.dispatchEvent,
  }
  t.after(() => {
    for (const [name, value] of [['CODEX_HOME', savedEnvironment.codexHome], ['AGENT_INTEROP_CODEX', savedEnvironment.legacy]]) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    if (savedEnvironment.document === undefined) delete globalThis.document
    else globalThis.document = savedEnvironment.document
    if (savedEnvironment.transport === undefined) delete globalThis.__DSH_TRANSPORT__
    else globalThis.__DSH_TRANSPORT__ = savedEnvironment.transport
    globalThis.addEventListener = savedEnvironment.addEventListener
    globalThis.removeEventListener = savedEnvironment.removeEventListener
    globalThis.dispatchEvent = savedEnvironment.dispatchEvent
    rmSync(root, { recursive: true, force: true })
  })
  process.env.CODEX_HOME = codex
  process.env.AGENT_INTEROP_CODEX = ''

  let workspaces = []
  const routes = new Map()
  const hostDisposers = []
  const readiness = []
  const manager = {
    registerFeatureReadiness(_name, state) {
      readiness.push(state)
      return { update(next) { readiness.push(next) }, dispose() {} }
    },
  }
  const hostCtx = {
    connection: { fetch: { register(route) { routes.set(route.path, route); return () => {} } } },
    workspaceRegistry: { list: () => workspaces },
    get(name) { return name === 'pluginManager' ? manager : undefined },
    effect(callback) {
      const dispose = callback()
      if (typeof dispose === 'function') hostDisposers.push(dispose)
      return dispose
    },
  }
  applyHost(hostCtx, { configPath, profileId: 'client-guided' })
  t.after(() => { for (const dispose of hostDisposers) dispose() })

  const requests = []
  let failNextTranscript = false
  globalThis.document = { baseURI: 'http://host/' }
  globalThis.__DSH_TRANSPORT__ = {
    async fetch(url, init) {
      const requestUrl = new URL(url)
      const method = (init && init.method) || 'GET'
      requests.push(method + ' ' + requestUrl.pathname)
      if (failNextTranscript && requestUrl.pathname.endsWith('/transcript')) {
        failNextTranscript = false
        return new Response(JSON.stringify({ error: 'Simulated read failure' }), {
          status: 500, headers: { 'content-type': 'application/json' },
        })
      }
      const route = routes.get(requestUrl.pathname)
      if (!route) throw new Error('No host route for ' + requestUrl.pathname)
      return route.fetch(new Request(requestUrl.href, init))
    },
  }
  globalThis.addEventListener = () => {}
  globalThis.removeEventListener = () => {}
  globalThis.dispatchEvent = () => true

  const harness = createReactHarness()
  const plugin = definition.factory(name => {
    if (name === 'react') return harness.React
    if (name === '@deepseek-ai/dsh-client-ui-primitives') {
      return {
        TranscriptTurnView: props => harness.React.createElement('div', { 'data-transcript-turn': true },
          'Transcript messages: ' + (Array.isArray(props.messages) ? props.messages.length : 0)),
      }
    }
    throw new Error('Unexpected client require: ' + name)
  })

  const registrations = new Map()
  const createCalls = []
  const pickedFolders = [outside]
  let selectedPanel = 'initial'
  const clientCtx = {
    slots: {
      inject(_name, callback) { return callback() },
      register(meta, component) { registrations.set(meta.name + '|' + meta.key, component); return () => {} },
    },
    uiWorkspace: { registerSessionSource() { return () => {} } },
    layout: { selectPanel(value) { selectedPanel = value } },
    configForms: { get: () => undefined },
    remote: { directoryPicker: { pick: async () => ({ ok: true, value: pickedFolders.shift() ?? null }) } },
    workspaces: {
      list: { subscribe: () => () => {}, getSnapshot: () => ({ items: workspaces.slice() }) },
      create: async input => {
        createCalls.push(input)
        const existing = workspaces.find(item => item.path === input.path)
        if (existing) return existing
        const view = {
          workspaceId: 'native-one', path: input.path, title: 'Project',
          sessionIds: [], createdAt: timestamp, updatedAt: timestamp,
        }
        workspaces = [...workspaces, view]
        return view
      },
    },
    effect(callback, label) {
      if (label === 'agent-interop-history: refresh loop') return () => {}
      const dispose = callback()
      return typeof dispose === 'function' ? dispose : () => {}
    },
  }
  plugin.apply(clientCtx)
  const Settings = registrations.get('plugins.row.config|@agent-interop/workspace-history#agent-interop-workspace-history')
  assert.ok(Settings, 'the guided settings component was not registered')
  const mounted = harness.mount(Settings, { view: 'page' })
  t.after(() => mounted.unmount())

  const text = () => textOf(mounted.tree).replace(/\s+/g, ' ')
  await waitFor(mounted, () => text().includes('Set up Codex history'), 'initial setup')
  assert.ok(text().includes('What DSH will read and index locally'))
  assert.ok(text().includes('Nothing is read or indexed until you confirm'))
  assert.ok(text().includes('Found') || text().includes(codex), 'the detected Codex location should be shown')
  assert.equal(requests.some(request => request.includes('/refresh') || request.includes('/transcript')), false)
  click(findButton(mounted.tree, 'Confirm and check history'))

  await waitFor(mounted, () => text().includes('No Codex conversations found'), 'the no-history result')
  assert.equal(text().includes('Ready to view history'), false)
  assert.equal(textOf(mounted.focusLog.at(-1)).trim(), 'No Codex conversations found')
  assert.ok(readiness.includes('needs-setup'))

  click(findButton(mounted.tree, 'Choose another folder'))
  await waitFor(mounted, () => text().includes('Change the Codex folder'), 'choosing another folder')
  assert.ok(text().includes('Selected folders'))
  click(findButton(mounted.tree, 'Cancel'))
  await waitFor(mounted, () => text().includes('No Codex conversations found'), 'returning from folder change')

  const session = '11111111-1111-4111-8111-111111111111'
  writeSession(codex, session, outside, 'Outside history')
  const sourcePath = join(codex, 'sessions', 'rollout-' + session + '.jsonl')
  const before = readFileSync(sourcePath)
  click(findButton(mounted.tree, 'Check again'))
  await waitFor(mounted, () => text().includes('No matching DSH workspace yet'), 'the unmatched workspace result')
  assert.ok(text().includes('1 Codex conversation found'))
  assert.equal(textOf(mounted.focusLog.at(-1)).trim(), 'No matching DSH workspace yet')
  const addButton = findButtonWithLabelPart(mounted.tree, ' as a DSH workspace')
  assert.ok(addButton, 'the unmatched folder needs an explicit add-workspace action')
  assert.ok(addButton.props['aria-label'].includes('outside'))
  click(addButton)

  await waitFor(mounted, () => text().includes('Ready to view history'), 'the transcript-verified ready result')
  assert.equal(createCalls.length, 1)
  assert.equal(createCalls[0].path, realpathSync.native(outside))
  assert.equal(basename(createCalls[0].path), 'outside')
  assert.ok(text().includes('Read-only preview'))
  assert.ok(text().includes('Transcript messages: 1') || text().includes('Transcript messages: 2'))
  assert.equal(textOf(mounted.focusLog.at(-1)).trim(), 'Ready to view history')
  assert.equal(readFileSync(sourcePath).equals(before), true)
  assert.equal(readiness.at(-1), 'ready')
  assert.equal(selectedPanel, 'initial')

  failNextTranscript = true
  click(findButton(mounted.tree, 'Check again'))
  await waitFor(mounted, () => text().includes('Could not open the preview'), 'the transcript failure result')
  assert.ok(text().includes('Simulated read failure'))
  assert.equal(textOf(mounted.focusLog.at(-1)).trim(), 'Could not open the preview')
  assert.ok(findButton(mounted.tree, 'Retry'), 'a failed preview offers Retry')
  assert.ok(findButton(mounted.tree, 'Choose another folder'), 'a failed preview offers another folder')
  assert.equal(text().includes('Ready to view history'), false)
  click(findButton(mounted.tree, 'Retry'))
  await waitFor(mounted, () => text().includes('Ready to view history'), 'retrying the preview')
  assert.equal(textOf(mounted.focusLog.at(-1)).trim(), 'Ready to view history')
  assert.equal(readiness.at(-1), 'ready')
})
