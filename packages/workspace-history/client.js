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
      .aih-subheading { margin: 0 0 4px; font-size: 15px; line-height: 22px; font-weight: 600; outline-offset: 4px; }
      .aih-settings { max-width: 760px; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); }
      .aih-settings h3 { margin: 22px 0 8px; font-size: 15px; line-height: 22px; font-weight: 600; }
      .aih-settings h3:first-child { margin-top: 0; }
      .aih-settings h4 { margin: 14px 0 6px; font-size: 13px; line-height: 20px; font-weight: 600; }
      .aih-settings p { margin: 6px 0; }
      .aih-settings-detail { color: var(--dsw-alias-label-secondary); }
      .aih-settings-hint { color: var(--dsw-alias-label-tertiary); font-size: 12px; }
      .aih-settings-panel { border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); padding: 14px 16px; margin: 12px 0; }
      .aih-settings-field { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 10px 0; }
      .aih-settings-field input[type="text"] { flex: 1 1 240px; min-width: 0; padding: 4px 8px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-button-elevated-fill); color: inherit; font: inherit; font-size: 13px; }
      .aih-check-row { display: flex; align-items: flex-start; gap: 8px; padding: 4px 0; }
      .aih-check-row input { margin: 3px 0 0; }
      .aih-check-row span { overflow-wrap: anywhere; }
      .aih-consent { margin: 10px 0 4px; padding: 10px 12px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); }
      .aih-consent ul { margin: 4px 0 0; padding-left: 20px; }
      .aih-consent li { margin: 2px 0; }
      .aih-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
      .aih-settings-list { list-style: none; margin: 6px 0; padding: 0; }
      .aih-settings-list li { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; justify-content: space-between; padding: 3px 0; }
      .aih-unmatched { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
      .aih-unmatched li { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; justify-content: space-between; }
      .aih-path { overflow-wrap: anywhere; }
      .aih-preview { margin-top: 14px; }
      .aih-preview .aih-turns { border-top: 0.5px solid var(--dsw-alias-border-l4); margin-top: 8px; padding-top: 10px; }
      .aih-details { margin-top: 12px; }
      .aih-details > summary { cursor: pointer; font-weight: 500; }
      .aih-details-body { padding: 8px 0 0; }
    `

    function messageOf(error) {
      return error instanceof Error ? error.message : String(error)
    }

    function unmatchedFolders(payload) {
      const seen = new Set()
      const rows = []
      for (const item of Array.isArray(payload && payload.unmatched) ? payload.unmatched : []) {
        if (!item || typeof item.cwd !== 'string' || item.cwd === '' || seen.has(item.cwd)) continue
        seen.add(item.cwd)
        rows.push({ cwd: item.cwd, count: Number.isFinite(item.count) ? item.count : 0 })
      }
      return rows
    }

    function excludedConversationCount(payload) {
      return (Array.isArray(payload && payload.sources) ? payload.sources : [])
        .filter(source => source && source.state === 'excluded')
        .reduce((count, source) => count + (Number(source.sessions) || 0), 0)
    }

    async function fetchTranscript(sessionId) {
      const query = new URLSearchParams({ session: sessionId, limit: '10' })
      const path = ROUTES.transcript + '?' + query.toString()
      try {
        return await readJson(path)
      } catch (error) {
        if (error.status !== 409) throw error
        await readJson(ROUTES.refresh, { method: 'POST' })
        return await readJson(path)
      }
    }

    function SettingsView(props) {
      if (props.view === 'summary') return h('span', null, 'Choose a local Codex folder, preview a conversation, and confirm that history opens.')
      const [state, setState] = React.useState(null)
      const [loadError, setLoadError] = React.useState('')
      const [roots, setRoots] = React.useState([])
      const [manual, setManual] = React.useState('')
      const [excluded, setExcluded] = React.useState([])
      const [editing, setEditing] = React.useState(false)
      const [saving, setSaving] = React.useState(false)
      const [adding, setAdding] = React.useState(null)
      const [notice, setNotice] = React.useState('')
      const [check, setCheck] = React.useState({ phase: 'idle' })
      const [showOptions, setShowOptions] = React.useState(false)
      const id = React.useId()
      const outcomeRef = React.useRef(null)
      const generation = React.useRef(0)
      const alive = React.useRef(true)

      React.useEffect(() => () => {
        alive.current = false
        generation.current += 1
      }, [])
      React.useEffect(() => {
        if (outcomeRef.current && check.phase !== 'idle' && check.phase !== 'checking') outcomeRef.current.focus()
      }, [check])

      const busy = saving || adding !== null || check.phase === 'checking'
        || (check.phase === 'eligible' && check.preview && check.preview.phase === 'loading')

      function initialRoots(next) {
        const saved = (next.sources || []).filter(source => source.enabled).map(source => source.root)
        if (next.configured) return saved
        if (saved.length > 0) return saved
        const detected = (next.proposals || []).find(candidate => candidate.available)
        return detected ? [detected.path] : []
      }

      async function loadSettings() {
        setLoadError('')
        try {
          const next = await readJson(ROUTES.settings)
          if (!alive.current) return
          setState(next)
          setRoots(initialRoots(next))
          setExcluded(next.excludedWorkspaceIds || [])
          setEditing(false)
          setCheck({ phase: 'idle' })
          if (next.configured) await runCheck()
        } catch (error) {
          if (alive.current) setLoadError(messageOf(error))
        }
      }

      async function runCheck() {
        const ticket = ++generation.current
        setNotice('')
        setCheck({ phase: 'checking' })
        try {
          await readJson(ROUTES.refresh, { method: 'POST' })
          const payload = await readJson(ROUTES.list)
          if (!alive.current || generation.current !== ticket) return
          const failures = Array.isArray(payload.failures) ? payload.failures : []
          const sessions = rowsFrom(payload)
          const discovered = typeof payload.discovered === 'number' ? payload.discovered : null
          const unmatched = unmatchedFolders(payload)
          const excludedCount = excludedConversationCount(payload)
          if (payload.configured !== true) {
            setCheck({ phase: 'empty', discovered: 0 })
            return
          }
          if (failures.length > 0) {
            setCheck({
              phase: 'error', heading: 'Some Codex history could not be read',
              message: 'At least one Codex conversation or its folder could not be read. Check that the folder still exists, then retry or choose another folder.',
            })
            return
          }
          if (sessions.length === 0) {
            if (discovered === 0) { setCheck({ phase: 'empty', discovered }); return }
            if (unmatched.length > 0) { setCheck({ phase: 'unmatched', discovered, unmatched }); return }
            if (excludedCount > 0) { setCheck({ phase: 'excluded', excluded: excludedCount }); return }
            if (discovered === null) {
              setCheck({
                phase: 'error', heading: 'History status was unavailable',
                message: 'The local index did not report what it found. Retry to check again.',
              })
              return
            }
            setCheck({ phase: 'unmatched', discovered, unmatched: [] })
            return
          }
          const verifiedId = payload.verification && payload.verification.verified === true
            ? payload.verification.session : undefined
          const target = sessions.find(row => row.id === verifiedId) || sessions[0]
          setCheck({ phase: 'eligible', sessions, preview: { phase: 'loading', session: target } })
          let data
          try {
            data = await fetchTranscript(target.id)
          } catch (error) {
            if (!alive.current || generation.current !== ticket) return
            setCheck({ phase: 'eligible', sessions, preview: { phase: 'error', session: target, error: messageOf(error) } })
            return
          }
          if (!alive.current || generation.current !== ticket) return
          let confirmed
          try {
            confirmed = await readJson(ROUTES.list)
          } catch (error) {
            if (!alive.current || generation.current !== ticket) return
            setCheck({ phase: 'eligible', sessions, preview: { phase: 'error', session: target, error: messageOf(error) } })
            return
          }
          if (!alive.current || generation.current !== ticket) return
          const confirmedSessions = rowsFrom(confirmed)
          const evidence = confirmed.verification
          if (confirmed.readiness !== 'ready' || !evidence || evidence.verified !== true
            || !confirmedSessions.some(row => row.id === target.id)) {
            setCheck({
              phase: 'eligible', sessions,
              preview: {
                phase: 'error', session: target,
                error: 'DSH did not confirm that the transcript could be opened. Retry to check the setup again.',
              },
            })
            return
          }
          setCheck({ phase: 'eligible', sessions: confirmedSessions, preview: { phase: 'ready', session: target, data } })
        } catch (error) {
          if (!alive.current || generation.current !== ticket) return
          setCheck({ phase: 'error', heading: 'Could not check Codex history', message: messageOf(error) })
        }
      }

      async function confirm() {
        setNotice('')
        setSaving(true)
        try {
          const next = await readJson(ROUTES.settings, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ roots, excludedWorkspaceIds: excluded }),
          })
          if (!alive.current) return
          setState(next)
          setRoots((next.sources || []).filter(source => source.enabled).map(source => source.root))
          setExcluded(next.excludedWorkspaceIds || [])
          setEditing(false)
          globalThis.dispatchEvent(new Event('agent-interop-history-settings-changed'))
          await runCheck()
          if (alive.current) setSaving(false)
        } catch (error) {
          if (!alive.current) return
          setSaving(false)
          setNotice(messageOf(error))
        }
      }

      async function pickFolder(replace) {
        setNotice('')
        try {
          const root = await props.pickDirectory()
          if (!alive.current || !root) return
          if (replace) setRoots([root])
          else setRoots(current => current.includes(root) ? current : [...current, root])
          setManual('')
        } catch (error) {
          if (alive.current) setNotice(messageOf(error))
        }
      }

      async function chooseAnother() {
        setNotice('')
        try {
          const root = await props.pickDirectory()
          if (!alive.current || !root) return
          setRoots([root])
          setManual('')
          setEditing(true)
          setCheck({ phase: 'idle' })
          setShowOptions(false)
        } catch (error) {
          if (alive.current) setNotice(messageOf(error))
        }
      }

      async function addWorkspace(path) {
        setNotice('')
        setAdding(path)
        try {
          await props.createWorkspace(path)
        } catch (error) {
          if (!alive.current) return
          setAdding(null)
          setCheck({
            phase: 'error', heading: 'Could not add the DSH workspace',
            message: error && error.rpcError && typeof error.rpcError.message === 'string'
              ? error.rpcError.message : messageOf(error),
            retryWorkspace: path,
          })
          return
        }
        if (!alive.current) return
        setAdding(null)
        await runCheck()
      }

      const toggleRoot = (path, checked) => setRoots(current => checked
        ? (current.includes(path) ? current : [...current, path]) : current.filter(value => value !== path))
      const toggleExcluded = (workspaceId, checked) => setExcluded(current => checked
        ? [...new Set([...current, workspaceId])] : current.filter(value => value !== workspaceId))
      const addManual = () => {
        const value = manual.trim()
        if (value === '') return
        setRoots(current => current.includes(value) ? current : [...current, value])
        setManual('')
      }

      function renderOptions() {
        return h('details', {
          className: 'aih-details', open: showOptions,
          onToggle: event => setShowOptions(event.currentTarget.open),
        },
          h('summary', null, 'More options'),
          h('div', { className: 'aih-details-body' },
            h('h4', null, 'Workspaces to skip'),
            state.emptyRegistry && h('p', { className: 'aih-settings-hint' }, 'There are no DSH workspaces yet.'),
            (state.workspaces || []).map(workspace => h('label', { key: workspace.id, className: 'aih-check-row' },
              h('input', {
                type: 'checkbox', checked: excluded.includes(workspace.id), disabled: busy,
                onChange: event => toggleExcluded(workspace.id, event.target.checked),
              }),
              h('span', null, 'Do not read ', workspace.title || workspace.id, ' — ', workspace.path))),
            h('p', { className: 'aih-settings-hint' }, 'Excluding a workspace or removing it from DSH removes its indexed messages. Re-adding a directory creates a different workspace. Adding a working folder from the setup results uses the normal DSH workspace registry.'),
            h('p', { className: 'aih-settings-hint' }, state.configPath)))
      }

      function renderSetup() {
        return h('div', null,
          h('h3', null, state.configured ? 'Change the Codex folder' : 'Set up Codex history'),
          h('p', { className: 'aih-settings-detail' }, 'Show read-only Codex conversations under workspaces you already use. Choose where Codex stores sessions; nothing is read or indexed before you confirm.'),
          h('h4', null, 'Codex sessions folder'),
          (state.proposals || []).length > 0
            ? h('div', null, state.proposals.map(candidate => h('label', { key: candidate.path, className: 'aih-check-row' },
              h('input', {
                type: 'checkbox', checked: roots.includes(candidate.path), disabled: busy || !candidate.available,
                onChange: event => toggleRoot(candidate.path, event.target.checked),
              }),
              h('span', null,
                h('code', { className: 'aih-path' }, candidate.path),
                ' · ', candidate.evidence,
                candidate.available ? ' · found' : ' · not found'))))
            : h('p', { className: 'aih-settings-hint' }, 'No Codex sessions folder was detected automatically. Choose a folder or enter a path.'),
          h('div', { className: 'aih-settings-field' },
            h('label', { htmlFor: id + 'manual' }, 'Another folder'),
            h('input', {
              id: id + 'manual', type: 'text', value: manual, disabled: busy,
              placeholder: 'Absolute folder path', onChange: event => setManual(event.target.value),
            }),
            h('button', { type: 'button', className: 'aih-button', disabled: busy || manual.trim() === '', onClick: addManual }, 'Add path'),
            h('button', { type: 'button', className: 'aih-button', disabled: busy, onClick: () => { void pickFolder(true) } }, 'Choose another folder…')),
          roots.length > 0 && h('div', null,
            h('h4', null, 'Selected folders'),
            h('ul', { className: 'aih-settings-list' }, roots.map(root => h('li', { key: root },
              h('code', { className: 'aih-path' }, root),
              h('button', { type: 'button', className: 'aih-button', disabled: busy, onClick: () => toggleRoot(root, false) }, 'Remove'))))),
          h('h4', null, 'What DSH will read and index locally'),
          h('div', { className: 'aih-consent' },
            h('p', null, 'Nothing is read or indexed until you confirm. DSH will then:'),
            h('ul', null,
              h('li', null, 'Read user and assistant messages, reasoning summaries, and tool activity from the selected Codex rollout files on this computer.'),
              h('li', null, 'Build a private local history index containing only conversations whose recorded working folder matches a current DSH workspace.'),
              h('li', null, 'Leave out system and developer content, encrypted reasoning, and attachments. It does not change the original Codex files or upload anything.')),
            h('p', { className: 'aih-settings-hint' }, 'After saving, DSH refreshes the local index and opens a read-only preview of one eligible conversation. Setup is ready only after that transcript loads.')),
          h('div', { className: 'aih-actions' },
            h('button', { type: 'button', className: 'aih-button', disabled: busy || roots.length === 0, onClick: () => { void confirm() } },
              saving ? 'Saving and checking…' : 'Confirm and check history'),
            state.configured && h('button', { type: 'button', className: 'aih-button', disabled: busy, onClick: () => {
              setRoots((state.sources || []).filter(source => source.enabled).map(source => source.root))
              setExcluded(state.excludedWorkspaceIds || [])
              setEditing(false)
              setNotice('')
              void runCheck()
            } }, 'Cancel')),
          notice && h('p', { className: 'aih-error', role: 'alert' }, notice))
      }

      function renderPreview(preview) {
        const data = preview.data || {}
        const turns = Array.isArray(data.turns) ? data.turns : []
        const title = preview.session.title || data.title || 'Codex conversation'
        return h('section', { className: 'aih-preview', 'aria-label': 'Read-only preview of ' + title },
          h('p', { className: 'aih-readonly' }, 'Read-only preview — the original Codex conversation is not changed.'),
          h('p', { className: 'aih-settings-hint' }, data.has_more === true
            ? 'Showing the latest indexed messages. Older messages are available in the conversation in your workspace.'
            : 'Showing the indexed messages for "' + title + '".'),
          turns.length === 0 && h('p', null, 'This conversation has no indexed transcript messages.'),
          turns.length > 0 && h('div', { className: 'aih-turns' }, turns.map(turn => h(TranscriptTurnView, {
            key: turn.id,
            messages: Array.isArray(turn.messages) ? turn.messages : [],
            answerId: turn.answerId,
            status: turn.status,
            foldedReplies: props.foldedReplies || 'all',
            labels: TRANSCRIPT_LABELS,
            processLabel: workedLabel(turn),
          }))))
      }

      function renderOutcome() {
        if (check.phase === 'checking') return h('p', { role: 'status', className: 'aih-settings-detail' }, 'Checking Codex history…')
        if (check.phase === 'idle') return h('div', { className: 'aih-settings-panel' },
          h('h4', null, 'History has not been checked yet'),
          h('div', { className: 'aih-actions' },
            h('button', { type: 'button', className: 'aih-button', disabled: busy, onClick: () => { void runCheck() } }, 'Check history')))
        const heading = text => h('h4', { ref: outcomeRef, tabIndex: -1 }, text)
        const retry = () => { if (check.retryWorkspace) void addWorkspace(check.retryWorkspace); else void runCheck() }
        const choose = () => { void chooseAnother() }
        const resetActions = [
          h('button', { key: 'retry', type: 'button', className: 'aih-button', disabled: busy, onClick: retry },
            check.phase === 'error' || check.phase === 'eligible' ? 'Retry' : 'Check again'),
          h('button', { key: 'choose', type: 'button', className: 'aih-button', disabled: busy, onClick: choose }, 'Choose another folder'),
        ]
        if (check.phase === 'error') return h('div', { className: 'aih-settings-panel' },
          heading(check.heading),
          h('p', { className: 'aih-error' }, check.message),
          h('div', { className: 'aih-actions' }, ...resetActions))
        if (check.phase === 'empty') return h('div', { className: 'aih-settings-panel' },
          heading('No Codex conversations found'),
          h('p', null, 'The selected Codex folder contains no conversations yet. Check that this is where Codex stores sessions, or choose another folder.'),
          h('p', { className: 'aih-settings-hint' }, 'Checked: ' + roots.join('; ')),
          h('div', { className: 'aih-actions' }, ...resetActions))
        if (check.phase === 'excluded') return h('div', { className: 'aih-settings-panel' },
          heading('Conversations are skipped by your settings'),
          h('p', null, check.excluded + ' Codex conversation' + (check.excluded === 1 ? ' is' : 's are') + ' in workspaces you chose to skip. Clear a workspace exclusion to include them, or choose another folder.'),
          h('div', { className: 'aih-actions' },
            h('button', { type: 'button', className: 'aih-button', disabled: busy, onClick: () => setShowOptions(true) }, 'Show workspace exclusions'),
            ...resetActions))
        if (check.phase === 'unmatched') {
          const count = check.discovered === 1 ? '1 Codex conversation' : check.discovered + ' Codex conversations'
          const detail = check.unmatched.length > 0
            ? count + ' found, but none are inside a current DSH workspace. DSH matches a conversation by its recorded working folder. Add that folder as a DSH workspace; DSH adds it or reuses an existing workspace for that path.'
            : count + ' found, but none recorded a working folder inside a current DSH workspace. Choose a different Codex sessions folder or check the source conversations.'
          return h('div', { className: 'aih-settings-panel' },
            heading('No matching DSH workspace yet'),
            h('p', null, detail),
            check.unmatched.length > 0 && h('ul', { className: 'aih-unmatched' }, check.unmatched.map(item => h('li', { key: item.cwd },
              h('code', { className: 'aih-path' }, item.cwd),
              h('span', { className: 'aih-settings-hint' }, item.count + (item.count === 1 ? ' conversation' : ' conversations')),
              h('button', {
                type: 'button', className: 'aih-button', disabled: busy,
                'aria-label': 'Add ' + item.cwd + ' as a DSH workspace',
                onClick: () => { void addWorkspace(item.cwd) },
              }, adding === item.cwd ? 'Adding…' : 'Add as DSH workspace')))),
            h('div', { className: 'aih-actions' }, ...resetActions))
        }
        const preview = check.preview || { phase: 'loading', session: check.sessions[0] || {} }
        const count = check.sessions.length === 1 ? '1 Codex conversation' : check.sessions.length + ' Codex conversations'
        if (preview.phase === 'error') return h('div', { className: 'aih-settings-panel' },
          heading('Could not open the preview'),
          h('p', { className: 'aih-error' }, preview.error || 'The preview could not be loaded.'),
          h('p', { className: 'aih-settings-hint' }, 'Setup is not verified until a transcript loads. Retry, or choose another folder.'),
          h('div', { className: 'aih-actions' }, ...resetActions))
        if (preview.phase !== 'ready') return h('div', { className: 'aih-settings-panel', 'aria-busy': true },
          heading('Conversations found'),
          h('p', null, count + ' match your current DSH workspaces. Opening a read-only preview to confirm the local index can be read.'),
          h('p', { className: 'aih-settings-hint' }, 'Previewing: ' + (preview.session.title || 'Codex conversation')),
          h('div', { className: 'aih-actions' },
            h('button', { type: 'button', className: 'aih-button', disabled: true }, 'Checking transcript…')))
        return h('div', { className: 'aih-settings-panel' },
          heading('Ready to view history'),
          h('p', null, 'The read-only preview loaded. ' + count + ' can be opened under the matching DSH workspace.'),
          renderPreview(preview),
          h('div', { className: 'aih-actions' },
            h('button', { type: 'button', className: 'aih-button', disabled: busy, onClick: () => { if (props.openSession) props.openSession(preview.session.id) } }, 'Open conversation'),
            h('button', { type: 'button', className: 'aih-button', disabled: busy, onClick: retry }, 'Check again'),
            h('button', { type: 'button', className: 'aih-button', disabled: busy, onClick: choose }, 'Choose another folder')))
      }

      React.useEffect(() => { void loadSettings() }, [])
      if (!state) {
        return h('div', { className: 'aih-settings' },
          h('style', null, STYLE),
          loadError
            ? h('div', { role: 'alert' },
              h('p', { className: 'aih-error' }, 'Could not load AgentInterop settings: ' + loadError),
              h('button', { type: 'button', className: 'aih-button', onClick: () => { void loadSettings() } }, 'Retry'))
            : h('p', { role: 'status' }, 'Loading AgentInterop settings…'))
      }
      const showSetup = state.configured !== true || editing
      return h('div', { className: 'aih-settings' },
        h('style', null, STYLE),
        showSetup && state.registry?.available === false && h('p', { role: 'alert', className: 'aih-error' },
          'DSH workspaces are unavailable: ' + state.registry.error + '. History cannot be checked until DSH workspaces are available.'),
        state.migration && h('p', { className: 'aih-settings-detail' }, state.migration),
        showSetup
          ? renderSetup()
          : h('div', null,
            h('h3', null, 'Codex history'),
            h('p', { className: 'aih-settings-detail' }, 'Codex folder: ', h('code', { className: 'aih-path' }, roots.join('; '))),
            h('div', { className: 'aih-actions' },
              h('button', { type: 'button', className: 'aih-button', disabled: busy, onClick: () => {
                setEditing(true)
                setNotice('')
                setCheck({ phase: 'idle' })
              } }, 'Change folder')),
            renderOutcome()),
        notice && !showSetup && h('p', { className: 'aih-error', role: 'alert' }, notice),
        renderOptions())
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
          const errorRef = React.useRef(null)
          React.useEffect(() => {
            if ((view.status === 'error' || (view.status === 'ready' && view.error)) && errorRef.current) {
              errorRef.current.focus()
            }
          }, [view.status, view.error])
          const chooseAnother = () => {
            viewerState.set({ status: 'idle', foldedReplies: viewerState.getSnapshot().foldedReplies })
            ctx.layout.selectPanel(null)
          }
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
                  h('div', { className: 'aih-status' },
                    h('h2', { ref: errorRef, tabIndex: -1, className: 'aih-subheading' }, 'Could not load conversation'),
                    h('p', { className: 'aih-error' }, view.error || 'Unknown error'),
                  ),
                  h('div', { className: 'aih-tools' },
                    h('button', {
                      type: 'button', className: 'aih-button', onClick: refreshViewer,
                    }, 'Retry'),
                    h('button', {
                      type: 'button', className: 'aih-button', onClick: chooseAnother,
                    }, 'Choose another conversation'),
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
                  view.error && h('div', { className: 'aih-status' },
                    h('h2', { ref: errorRef, tabIndex: -1, className: 'aih-subheading' }, 'Could not load earlier messages'),
                    h('p', { className: 'aih-error' }, view.error),
                    h('div', { className: 'aih-tools' },
                      h('button', {
                        type: 'button', className: 'aih-button', onClick: () => { void loadEarlier() },
                      }, 'Retry'),
                    ),
                  ),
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
        const createWorkspace = path => {
          if (typeof ctx.workspaces?.create !== 'function') {
            return Promise.reject(new Error('This DSH installation cannot add a workspace'))
          }
          return ctx.workspaces.create({ path })
        }
        ctx.effect(() => ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: '@agent-interop/workspace-history#agent-interop-workspace-history',
        }, props => h(SettingsView, {
          ...props, pickDirectory, createWorkspace,
          openSession: sessionId => { void openSession(sessionId).catch(() => {}) },
          foldedReplies: foldedRepliesFromSettings(),
        }))), 'agent-interop-history: settings')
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
