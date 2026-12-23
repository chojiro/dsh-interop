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
        if (!row || typeof row.session !== 'string' || typeof row.cwd !== 'string' || row.cwd === '') continue
        if (row.state !== 'indexed' && row.state !== 'partial') continue
        if (seen.has(row.session)) continue
        seen.add(row.session)
        rows.push({
          id: row.session,
          title: typeof row.title === 'string' && row.title !== '' ? row.title : 'Untitled Codex conversation',
          workspacePath: row.cwd,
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
      if (props.view === 'summary') return h('span', null, 'Configure the shared AgentInterop history locations.')
      const [state, setState] = React.useState(null)
      const [draft, setDraft] = React.useState({ codexRoot: '', dshRoot: '', catalog: '', mailboxRoot: '' })
      const [message, setMessage] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const id = React.useId()
      const applyState = next => {
        setState(next)
        const sources = next.config?.history?.sources ?? []
        setDraft({
          codexRoot: sources.find(source => source.kind === 'codex')?.root ?? '',
          dshRoot: sources.find(source => source.kind === 'dsh')?.root ?? '',
          catalog: next.config?.history?.catalog ?? '',
          mailboxRoot: next.config?.mailbox?.root ?? '',
        })
      }
      React.useEffect(() => {
        void readJson(ROUTES.settings).then(applyState).catch(error => setMessage(error.message))
      }, [])
      if (!state) return h('p', { role: 'status' }, message || 'Loading AgentInterop settings…')
      const field = (name, label, optional) => h('div', { className: 'signet-settings-field' },
        h('label', { htmlFor: id + name }, label),
        h('input', {
          id: id + name, type: 'text', value: draft[name], disabled: busy,
          placeholder: state.proposals?.[name === 'codexRoot' ? 'codexRoot' : name === 'dshRoot' ? 'dshRoot' : '']?.value ?? '',
          onChange: event => setDraft(current => ({ ...current, [name]: event.target.value })),
        }))
      return h('div', { className: 'signet-settings' },
        h('p', { className: 'signet-settings-note' }, 'These locations are shared with the setup CLI, history MCP and mailbox. Paths stay on this machine.'),
        h('div', { className: 'signet-settings-grid' },
          field('codexRoot', 'Codex sessions directory', true),
          field('dshRoot', 'DSH sessions directory', true),
          field('catalog', 'Workspace catalog file'),
          field('mailboxRoot', 'Mailbox directory', true)),
        h('div', { className: 'signet-settings-actions' },
          h('button', {
            type: 'button', className: 'signet-settings-button', disabled: busy,
            onClick: async () => {
              setBusy(true)
              setMessage('')
              try {
                applyState(await readJson(ROUTES.settings, {
                  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(draft),
                }))
                setMessage('Saved. History will use the new locations on the next operation.')
              } catch (error) {
                setMessage(error.message)
              } finally {
                setBusy(false)
              }
            },
          }, busy ? 'Saving…' : 'Save locations'),
          h('span', { role: message ? 'status' : undefined, 'aria-live': 'polite' }, message)),
        h('p', { className: 'signet-settings-hint' }, state.configPath))
    }

    return {
      inject: ['slots', 'uiWorkspace', 'layout', 'configForms'],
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

        function isCurrent(generation) { return !disposed && generation === viewerGeneration }

        async function loadSessions() {
          try {
            const payload = await readJson(ROUTES.list)
            if (disposed) return
            sourceState.set({ state: 'ready', items: rowsFrom(payload) })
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
        ctx.effect(() => ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: '@agent-interop/workspace-history#agent-interop-workspace-history',
        }, SettingsView)), 'agent-interop-history: settings')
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
          const timer = globalThis.setInterval(() => {
            if (document.visibilityState === 'visible') void refreshIndex()
          }, 300_000)
          const focus = () => {
            if (Date.now() - lastRefresh >= 30_000) void refreshIndex()
          }
          globalThis.addEventListener('focus', focus)
          return () => {
            disposed = true
            viewerGeneration++
            stopSettings?.()
            globalThis.clearInterval(timer)
            globalThis.removeEventListener('focus', focus)
          }
        }, 'agent-interop-history: refresh loop')
      },
    }
  },
})
