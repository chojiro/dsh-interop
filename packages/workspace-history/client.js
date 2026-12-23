/**
 * Browser half of the AgentInterop workspace-history bundle. It registers a
 * read-only Codex conversation source with the Workspace browser and owns a
 * main panel that displays the indexed transcript.
 */
window.__ModuleLoader__.load({
  id: '@agent-interop/workspace-history',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { TranscriptTurnView } = require('@deepseek-ai/dsh-client-ui-primitives')
    const PANEL_ID = 'agent-interop-history'
    const SOURCE_ID = 'agent-interop:codex'
    const SOURCE_LABEL = 'Codex'
    const ROUTES = {
      list: '/api/agent-interop-history/sessions',
      transcript: '/api/agent-interop-history/transcript',
      refresh: '/api/agent-interop-history/refresh',
      settings: '/api/agent-interop-history/settings',
    }

    function createObservable(initial) {
      let value = initial
      const listeners = new Set()
      return {
        getSnapshot() { return value },
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        set(next) {
          if (next === value) return
          value = next
          for (const listener of [...listeners]) listener()
        },
      }
    }

    async function readJson(path, init) {
      const url = new URL(path, document.baseURI)
      const carrier = globalThis.__DSH_TRANSPORT__ && globalThis.__DSH_TRANSPORT__.fetch
      const response = carrier ? await carrier(url.href, init) : await fetch(url.href, init)
      let body
      try { body = await response.json() } catch { body = undefined }
      if (!response.ok) {
        const error = new Error(body && typeof body.error === 'string' ? body.error : 'History request failed (' + response.status + ')')
        error.status = response.status
        throw error
      }
      return body
    }

    function rowsFrom(payload) {
      const rows = []
      const seen = new Set()
      for (const row of payload && Array.isArray(payload.sessions) ? payload.sessions : []) {
        if (!row || typeof row.session !== 'string' || typeof row.workspacePath !== 'string' || row.workspacePath === '') continue
        if (row.state !== 'indexed' && row.state !== 'partial') continue
        if (seen.has(row.session)) continue
        seen.add(row.session)
        rows.push({
          id: row.session,
          title: typeof row.title === 'string' && row.title !== '' ? row.title : 'Untitled Codex conversation',
          workspacePath: row.workspacePath,
          ...(typeof row.updated_at === 'string' && row.updated_at !== '' ? { updatedAt: row.updated_at } : {}),
        })
      }
      return rows
    }

    function timeText(timestamp) {
      const date = new Date(timestamp)
      return Number.isNaN(date.getTime()) ? '' : date.toLocaleString()
    }

    const TRANSCRIPT_LABELS = {
      userHeading: 'User message',
      assistantHeading: 'Assistant message',
      userSender: 'You',
      assistantSender: SOURCE_LABEL,
      reasoning: 'Reasoning',
      reasoningSummary: 'Reasoning summary',
      toolCall: 'Tool call',
      toolResult: 'Tool result',
      toolError: 'Tool error',
      unsupported: 'Not included',
      markdown: {
        code: {
          copyLabel: 'Copy', copiedLabel: 'Copied',
          toolbarLabels: { codeLabel: 'Code', wrapLabel: 'Wrap', unwrapLabel: 'Unwrap' },
        },
        footnotes: 'Footnotes',
      },
    }

    function workedLabel(turn) {
      const start = Date.parse(turn.startedAt || '')
      const end = Date.parse(turn.completedAt || '')
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 'Worked'
      const seconds = Math.max(1, Math.round((end - start) / 1000))
      return seconds < 60 ? 'Worked for ' + seconds + 's' : 'Worked for ' + Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's'
    }

    const STYLE = `
      .aih-page { box-sizing: border-box; height: 100%; overflow: auto; padding: 28px 24px 60px; color: var(--dsw-alias-label-primary); }
      .aih-column { max-width: 860px; margin: 0 auto; }
      .aih-topline { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }
      .aih-badge { display: inline-flex; align-items: center; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-sm); padding: 1px 7px; font-size: 12px; line-height: 20px; color: var(--dsw-alias-label-secondary); }
      .aih-readonly { font-size: 12px; color: var(--dsw-alias-label-tertiary); }
      .aih-close { margin-left: auto; }
      .aih-heading { margin: 0 0 6px; font-size: 22px; line-height: 30px; font-weight: 600; overflow-wrap: anywhere; }
      .aih-notice { margin: 14px 0 22px; padding: 10px 12px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary); }
      .aih-turns { display: flex; flex-direction: column; gap: 8px; }
      .aih-tools { display: flex; gap: 8px; align-items: center; margin: 0 0 18px; }
      .aih-button { border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-sm); padding: 4px 10px; background: var(--dsw-alias-button-elevated-fill); color: inherit; font: inherit; font-size: 12px; line-height: 20px; cursor: pointer; }
      .aih-button:disabled { opacity: 0.55; cursor: default; }
      .aih-status { margin: 24px 0; color: var(--dsw-alias-label-secondary); font-size: 14px; }
      .aih-error { color: var(--dsw-alias-label-primary); }
    `

    function SettingsView(props) {
      if (props.view === 'summary') return h('span', null, 'Choose where to read external Codex conversations.')
      const [state, setState] = React.useState(null)
      const [roots, setRoots] = React.useState([])
      const [manual, setManual] = React.useState('')
      const [excluded, setExcluded] = React.useState([])
      const [message, setMessage] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const id = React.useId()
      const applyState = next => {
        setState(next)
        setRoots((next.sources || []).filter(source => source.enabled).map(source => source.root))
        setExcluded(next.excludedWorkspaceIds || [])
      }
      React.useEffect(() => {
        void readJson(ROUTES.settings).then(applyState).catch(error => setMessage(error.message))
      }, [])
      if (!state) return h('p', { role: 'status' }, message || 'Loading AgentInterop settings…')
      const toggleRoot = (path, checked) => setRoots(current => checked
        ? (current.includes(path) ? current : [...current, path]) : current.filter(value => value !== path))
      const toggleExcluded = (workspaceId, checked) => setExcluded(current => checked
        ? [...new Set([...current, workspaceId])] : current.filter(value => value !== workspaceId))
      return h('div', { className: 'signet-settings' },
        h('p', { className: 'signet-settings-note' }, 'Choose Codex sessions to read. Matching conversations appear only under workspaces already in DSH; no workspace map file is needed. Paths stay on this machine.'),
        state.migration && h('p', { role: 'status' }, state.migration),
        h('h3', null, 'Codex sessions locations'),
        (state.proposals || []).map(candidate => h('label', { key: candidate.path, style: { display: 'block' } },
          h('input', {
            type: 'checkbox', checked: roots.includes(candidate.path), disabled: busy || !candidate.available,
            onChange: event => toggleRoot(candidate.path, event.target.checked),
          }),
          ' ', candidate.path, ' — ', candidate.evidence, candidate.available ? '' : ' (not found)')),
        h('div', { className: 'signet-settings-field' },
          h('label', { htmlFor: id + 'manual' }, 'Another Codex sessions directory'),
          h('input', {
            id: id + 'manual', type: 'text', value: manual, disabled: busy,
            placeholder: 'Absolute directory path', onChange: event => setManual(event.target.value),
          }),
          h('button', {
            type: 'button', className: 'signet-settings-button', disabled: busy || manual.trim() === '',
            onClick: () => { toggleRoot(manual.trim(), true); setManual('') },
          }, 'Add'),
          h('button', {
            type: 'button', className: 'signet-settings-button', disabled: busy,
            onClick: async () => {
              setMessage('')
              try {
                const root = await props.pickDirectory()
                if (root) toggleRoot(root, true)
              } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
            },
          }, 'Choose folder…')),
        roots.length > 0 && h('ul', null, roots.map(root => h('li', { key: root },
          root, ' ', h('button', { type: 'button', disabled: busy, onClick: () => toggleRoot(root, false) }, 'Remove')))),
        h('h3', null, 'Current DSH workspaces'),
        state.registry?.available === false && h('p', { role: 'alert' }, 'DSH workspaces are unavailable: ' + state.registry.error + '. History will not be read or cleared.'),
        state.emptyRegistry && h('p', null, 'There are no DSH workspaces yet. You can save this location; nothing is indexed until a workspace exists.'),
        (state.workspaces || []).map(workspace => h('label', { key: workspace.id, style: { display: 'block' } },
          h('input', {
            type: 'checkbox', checked: excluded.includes(workspace.id), disabled: busy,
            onChange: event => toggleExcluded(workspace.id, event.target.checked),
          }),
          ' Do not read ', workspace.title || workspace.id, ' — ', workspace.path)),
        h('p', { className: 'signet-settings-hint' }, 'Adding a DSH workspace makes its matching conversations eligible. Removing a workspace or excluding it removes its indexed messages. Re-adding a directory creates a different workspace.'),
        h('div', { className: 'signet-settings-actions' },
          h('button', {
            type: 'button', className: 'signet-settings-button', disabled: busy || roots.length === 0,
            onClick: async () => {
              setBusy(true)
              setMessage('')
              try {
                applyState(await readJson(ROUTES.settings, {
                  method: 'POST', headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ roots, excludedWorkspaceIds: excluded }),
                }))
                setMessage('Saved. Matching conversations under current DSH workspaces will be read on the next refresh.')
                globalThis.dispatchEvent(new Event('agent-interop-history-settings-changed'))
              } catch (error) {
                setMessage(error.message)
              } finally {
                setBusy(false)
              }
            },
          }, busy ? 'Saving…' : 'Confirm and enable history'),
          h('span', { role: message ? 'status' : undefined, 'aria-live': 'polite' }, message)),
        h('p', { className: 'signet-settings-hint' }, state.configPath))
    }

    return {
      inject: ['slots', 'uiWorkspace', 'workspaces', 'layout', 'configForms', 'remote', 'remote.directoryPicker'],
      apply(ctx) {
        const sourceState = createObservable({ state: 'loading', items: [] })
        const chatSettings = ctx.configForms?.get?.('ui-chat')
        const foldedRepliesFromSettings = () =>
          chatSettings?.getSnapshot?.()?.value?.foldedReplies === 'final' ? 'final' : 'all'
        const viewerState = createObservable({ status: 'idle', foldedReplies: foldedRepliesFromSettings() })
        let refreshInFlight
        let viewerGeneration = 0
        let disposed = false
        let lastRefresh = 0
        let configured = false

        function isCurrent(generation) { return !disposed && generation === viewerGeneration }

        async function loadSessions() {
          try {
            const payload = await readJson(ROUTES.list)
            if (disposed) return
            configured = payload.configured === true
            const failures = Array.isArray(payload.failures) ? payload.failures : []
            sourceState.set({
              state: failures.length > 0 ? 'error' : 'ready',
              items: rowsFrom(payload),
              ...(failures.length > 0 ? { error: 'A confirmed session location is unavailable. History is not being refreshed.' } : {}),
            })
          } catch (error) {
            if (disposed) return
            const previous = sourceState.getSnapshot()
            sourceState.set({
              state: 'error', items: previous.items,
              error: error instanceof Error ? error.message : String(error),
            })
          }
        }

        async function refreshIndex() {
          if (refreshInFlight !== undefined) return refreshInFlight
          if (!configured) await loadSessions()
          if (!configured) return
          lastRefresh = Date.now()
          if (sourceState.getSnapshot().items.length === 0) sourceState.set({ state: 'loading', items: [] })
          refreshInFlight = (async () => {
            let refreshError
            try {
              await readJson(ROUTES.refresh, { method: 'POST' })
            } catch (error) {
              refreshError = error
              console.warn('agent-interop history refresh failed:', error)
            }
            await loadSessions()
            if (refreshError !== undefined && !disposed) {
              sourceState.set({
                state: 'error',
                items: sourceState.getSnapshot().items,
                error: refreshError instanceof Error ? refreshError.message : String(refreshError),
              })
            }
          })().finally(() => { refreshInFlight = undefined })
          return refreshInFlight
        }

        async function loadTranscript(session, before, generation) {
          const query = new URLSearchParams({ session, limit: '50' })
          if (before !== undefined) query.set('before', String(before))
          const path = ROUTES.transcript + '?' + query.toString()
          let data
          try {
            data = await readJson(path)
          } catch (error) {
            if (error.status !== 409) throw error
            await refreshIndex()
            data = await readJson(path)
          }
          if (!isCurrent(generation)) return
          const turns = Array.isArray(data.turns) ? data.turns : []
          viewerState.set({
            ...viewerState.getSnapshot(),
            status: 'ready',
            title: data.title || viewerState.getSnapshot().title,
            turns,
            hasMore: data.has_more === true,
            nextBefore: data.next_before,
            loadingEarlier: false,
            error: null,
          })
        }

        function openSession(sessionId) {
          const snapshot = sourceState.getSnapshot()
          const row = snapshot.items.find(item => item.id === sessionId)
          const generation = ++viewerGeneration
          viewerState.set({
            status: 'loading',
            sessionId,
            title: row ? row.title : 'Untitled Codex conversation',
            turns: [],
            hasMore: false,
            nextBefore: null,
            loadingEarlier: false,
            error: null,
          })
          ctx.layout.selectPanel(PANEL_ID)
          return loadTranscript(sessionId, undefined, generation).catch((error) => {
            if (isCurrent(generation)) {
              viewerState.set({
                ...viewerState.getSnapshot(),
                status: 'error',
                error: error instanceof Error ? error.message : String(error),
              })
            }
            throw error
          })
        }

        async function loadEarlier() {
          const current = viewerState.getSnapshot()
          if (!current.hasMore || current.loadingEarlier || current.nextBefore == null || current.sessionId === undefined) return
          const generation = viewerGeneration
          viewerState.set({ ...current, loadingEarlier: true, error: null })
          try {
            const query = new URLSearchParams({ session: current.sessionId, limit: '50', before: String(current.nextBefore) })
            const path = ROUTES.transcript + '?' + query.toString()
            let data
            try {
              data = await readJson(path)
            } catch (error) {
              if (error.status !== 409) throw error
              await refreshIndex()
              data = await readJson(path)
            }
            if (!isCurrent(generation)) return
            const older = Array.isArray(data.turns) ? data.turns : []
            viewerState.set({
              ...viewerState.getSnapshot(),
              turns: [...older, ...current.turns],
              hasMore: data.has_more === true,
              nextBefore: data.next_before,
              loadingEarlier: false,
            })
          } catch (error) {
            if (!isCurrent(generation)) return
            viewerState.set({
              ...viewerState.getSnapshot(), loadingEarlier: false,
              error: error instanceof Error ? error.message : String(error),
            })
          }
        }

        function refreshViewer() {
          const current = viewerState.getSnapshot()
          if (current.sessionId !== undefined) {
            void refreshIndex().then(() => openSession(current.sessionId)).catch((error) => {
              viewerState.set({
                ...viewerState.getSnapshot(),
                status: 'error',
                error: error instanceof Error ? error.message : String(error),
              })
            })
          }
        }

        function HistoryViewer() {
          const view = React.useSyncExternalStore(viewerState.subscribe, viewerState.getSnapshot)
          const turns = view.turns || []
          return h(React.Fragment, null,
            h('style', null, STYLE),
            h('div', { className: 'aih-page' },
              h('div', { className: 'aih-column' },
                h('div', { className: 'aih-topline' },
                  h('span', { className: 'aih-badge' }, SOURCE_LABEL),
                  h('span', { className: 'aih-readonly' }, 'Read-only'),
                  h('button', {
                    type: 'button', className: 'aih-button aih-close',
                    onClick: () => { ctx.layout.selectPanel(null) },
                  }, 'Back to conversation'),
                ),
                h('h1', { className: 'aih-heading' }, view.title || 'Codex conversation'),
                h('div', { className: 'aih-notice' },
                  'Indexed transcript — user and visible assistant messages, reasoning summaries, and tool activity. System/developer content, encrypted reasoning, and attachments are not included. The original Codex conversation is not changed.',
                ),
                view.status === 'idle' && h('div', { className: 'aih-status' }, 'Select a Codex conversation from a workspace.'),
                view.status === 'loading' && h('div', { className: 'aih-status', role: 'status' }, 'Loading conversation…'),
                view.status === 'error' && h(React.Fragment, null,
                  h('div', { className: 'aih-status aih-error', role: 'alert' }, 'Could not load conversation: ' + (view.error || 'Unknown error')),
                  h('div', { className: 'aih-tools' },
                    h('button', {
                      type: 'button', className: 'aih-button', onClick: refreshViewer,
                    }, 'Retry'),
                  ),
                ),
                view.status === 'ready' && h(React.Fragment, null,
                  h('div', { className: 'aih-tools' },
                    h('button', {
                      type: 'button', className: 'aih-button', onClick: refreshViewer,
                    }, 'Refresh'),
                    view.hasMore && h('button', {
                      type: 'button', className: 'aih-button', disabled: view.loadingEarlier,
                      onClick: () => { void loadEarlier() },
                    }, view.loadingEarlier ? 'Loading…' : 'Load earlier messages'),
                  ),
                  turns.length === 0 && h('div', { className: 'aih-status' }, 'This conversation has no indexed transcript messages.'),
                  h('div', { className: 'aih-turns' }, turns.map(turn => h(TranscriptTurnView, {
                    key: turn.id,
                    messages: Array.isArray(turn.messages) ? turn.messages : [],
                    answerId: turn.answerId,
                    status: turn.status,
                    foldedReplies: view.foldedReplies,
                    labels: TRANSCRIPT_LABELS,
                    processLabel: workedLabel(turn),
                  }))),
                  view.error && h('div', { className: 'aih-status aih-error', role: 'alert' }, 'Could not load earlier messages: ' + view.error),
                ),
              ),
            ),
          )
        }

        const source = {
          id: SOURCE_ID,
          label: SOURCE_LABEL,
          snapshot: sourceState,
          open: openSession,
        }

        ctx.effect(() => ctx.uiWorkspace.registerSessionSource(source), 'agent-interop-history: session source')
        const pickDirectory = async () => {
          const result = await ctx.remote.directoryPicker.pick()
          if (!result.ok) throw new Error(result.error?.message || 'The DSH directory picker could not open')
          return result.value
        }
        ctx.effect(() => ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: '@agent-interop/workspace-history#agent-interop-workspace-history',
        }, props => h(SettingsView, { ...props, pickDirectory }))), 'agent-interop-history: settings')
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: PANEL_ID,
        }, HistoryViewer))

        ctx.effect(() => {
          void loadSessions().then(() => refreshIndex())
          const syncFoldedReplies = () => {
            const foldedReplies = foldedRepliesFromSettings()
            const current = viewerState.getSnapshot()
            if (current.foldedReplies !== foldedReplies) viewerState.set({ ...current, foldedReplies })
          }
          syncFoldedReplies()
          const stopSettings = chatSettings?.subscribe?.(syncFoldedReplies)
          const stopWorkspaces = ctx.workspaces?.list?.subscribe?.(() => { void refreshIndex() })
          const timer = globalThis.setInterval(() => {
            if (document.visibilityState === 'visible') void refreshIndex()
          }, 300_000)
          const focus = () => {
            if (Date.now() - lastRefresh >= 30_000) void refreshIndex()
          }
          const settingsChanged = () => { void loadSessions().then(() => refreshIndex()) }
          globalThis.addEventListener('focus', focus)
          globalThis.addEventListener('agent-interop-history-settings-changed', settingsChanged)
          return () => {
            disposed = true
            viewerGeneration++
            stopSettings?.()
            stopWorkspaces?.()
            globalThis.clearInterval(timer)
            globalThis.removeEventListener('focus', focus)
            globalThis.removeEventListener('agent-interop-history-settings-changed', settingsChanged)
          }
        }, 'agent-interop-history: refresh loop')
      },
    }
  },
})
