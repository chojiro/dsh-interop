import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { findWorkspace } from '../../core/index.js';
import { codexSource } from './history-codex.mjs';
import { deepseekSource } from './history-deepseek.mjs';

let request;
try { request = JSON.parse(readFileSync(0, 'utf8')); }
catch { throw new Error('History requires one JSON request on standard input'); }
if (request?.version !== 2 || typeof request.command !== 'string') throw new Error('Unsupported history request');
const runtime = request.target;
if (!runtime || runtime.version !== 2 || !isAbsolute(runtime.stateDir)) {
  throw new Error('History target must contain an absolute state directory');
}
if (!Array.isArray(runtime.sources) || runtime.sources.length === 0) throw new Error('History requires a configured source');
if (!runtime.workspaceScope || !runtime.privacy) throw new Error('History requires a resolved workspace scope and privacy policy');

const engineRevision = createHash('sha256')
  .update(readFileSync(new URL('./history.mjs', import.meta.url)))
  .update(readFileSync(new URL('./history-codex.mjs', import.meta.url)))
  .update(readFileSync(new URL('./history-deepseek.mjs', import.meta.url)))
  .digest('hex').slice(0, 16);

const privateRoot = runtime.stateDir;
const catalog = runtime.workspaceScope;
const adapters = runtime.sources.map(source => {
  if (isAbsolute(source.root) === false) throw new Error('History source roots must be absolute');
  if (source.kind === 'codex') return codexSource(source.root);
  if (source.kind === 'dsh') return deepseekSource(source.root);
  throw new Error('Unknown history source kind');
});

if (request.command === 'status') {
  let text;
  let code = 0;
  try {
    const path = join(privateRoot, 'transcripts.sqlite');
    if (!existsSync(path)) {
      text = JSON.stringify({
        engine_revision: engineRevision, last_refresh: null, last_result: null, sources: [], entries: 0,
      }, null, 2);
    } else {
      const database = new DatabaseSync(path, { readOnly: true });
      try {
        database.exec('PRAGMA busy_timeout = 1500');
        text = JSON.stringify(statusOf(database), null, 2);
      } finally {
        database.close();
      }
    }
  } catch (error) {
    text = safeError(error);
    code = 1;
  }
  await new Promise(resolve => (code ? process.stderr : process.stdout).write(text + '\n', resolve));
  process.exit(code);
}

const hash = value => createHash('sha256').update(value).digest('hex');
const normalize = value => String(value ?? '').replace(/^\\\\\?\\UNC\\/i, '\\\\')
  .replace(/^\\\\\?\\/, '').replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
const iso = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value))
  ? new Date(value).toISOString() : '';
const cwdCache = new Map();
function canonicalCwd(value) {
  if (typeof value !== 'string' || value === '') return '';
  if (cwdCache.has(value)) return cwdCache.get(value);
  let result = value;
  try { result = realpathSync.native(value); } catch { /* the directory may be gone; keep its recorded spelling */ }
  cwdCache.set(value, result);
  return result;
}

function filter(value) {
  if (typeof value !== 'string') return '';
  if (/-----BEGIN [^-]+PRIVATE KEY-----|(?:^|\n)\s*(?:cookie|set-cookie|authorization)\s*[:=]|(?:auth\.json|\.credentials\.ya?ml).{0,80}(?:contents|token)/i.test(value)) return '';
  return value
    .replace(/\b(?:sk-[\w-]{10,}|gh[pousr]_[\w]{12,}|github_pat_[\w]{12,}|xox[baprs]-[\w-]{10,}|AKIA[A-Z0-9]{16}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/g, '[redacted]')
    .replace(/((?:["']?(?:[\w.-]*(?:token|secret|password)|api[_-]?key|credential|cookie|authorization)["']?)\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|(?:bearer\s+)?[^\s,;}]+)/gi, '$1[redacted]')
    .replace(/(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1[redacted]@')
    .replace(/(https?:\/\/[^\s?#<>]+)\?[^\s<>]+/gi, '$1?[redacted]')
    .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, '[email redacted]')
    .replace(/\b[A-Za-z0-9_+/=-]{48,}\b/g, '[long value redacted]')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .trim();
}

const databasePath = join(privateRoot, 'transcripts.sqlite');
await mkdir(privateRoot, { recursive: true });

function initializedIndex(path) {
  if (!existsSync(path)) return false;
  let probe;
  try {
    probe = new DatabaseSync(path, { readOnly: true });
    const objects = probe.prepare("SELECT name, type FROM sqlite_master WHERE type IN ('table','trigger','index')").all();
    const has = (name, type) => objects.some(object => object.name === name && object.type === type);
    const journal = probe.prepare('PRAGMA journal_mode').get()?.journal_mode;
    return String(journal).toLowerCase() === 'wal'
      && ['metadata', 'sources', 'entries', 'fts', 'transcript_items', 'transcript_turns'].every(name => has(name, 'table'))
      && ['entries_after_insert', 'entries_after_delete'].every(name => has(name, 'trigger'))
      && has('entries_record', 'index')
      && probe.prepare('PRAGMA table_info(entries)').all().some(column => column.name === 'record_id')
      && has('transcript_items_record', 'index')
      && probe.prepare('PRAGMA table_info(transcript_items)').all().some(column => column.name === 'record_id')
      && probe.prepare('PRAGMA table_info(sources)').all().some(column => column.name === 'cwd');
  } catch {
    return false;
  } finally {
    probe?.close();
  }
}

let database;
if (initializedIndex(databasePath)) {
  const readOnly = ['get_excerpt', 'list_sessions', 'get_transcript'].includes(request.command);
  database = new DatabaseSync(databasePath, { readOnly });
  database.exec(`PRAGMA busy_timeout = 1500;${readOnly ? '' : ' PRAGMA secure_delete = ON;'}`);
} else {
  database = new DatabaseSync(databasePath);
  database.exec(`
    PRAGMA busy_timeout = 1500;
    PRAGMA journal_mode = WAL;
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sources (
      provider TEXT NOT NULL, session TEXT NOT NULL, location TEXT NOT NULL,
      project TEXT NOT NULL, title TEXT NOT NULL, started TEXT NOT NULL, format TEXT NOT NULL,
      size INTEGER NOT NULL, modified REAL NOT NULL, offset INTEGER NOT NULL, anchor TEXT NOT NULL,
      ordinal INTEGER NOT NULL, turn TEXT, issues INTEGER NOT NULL, state TEXT NOT NULL, cwd TEXT NOT NULL DEFAULT '',
      PRIMARY KEY(provider, session), UNIQUE(provider, location)
    );
    CREATE TABLE IF NOT EXISTS entries (
      id INTEGER PRIMARY KEY, provider TEXT NOT NULL, session TEXT NOT NULL,
      ordinal INTEGER NOT NULL, part INTEGER NOT NULL, turn TEXT, timestamp TEXT NOT NULL,
      role TEXT NOT NULL, text TEXT NOT NULL, record_id TEXT,
      UNIQUE(provider, session, ordinal, part)
    );
    CREATE TABLE IF NOT EXISTS transcript_items (
      provider TEXT NOT NULL, session TEXT NOT NULL, ordinal INTEGER NOT NULL, part INTEGER NOT NULL,
      turn TEXT, timestamp TEXT NOT NULL, role TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL,
      record_id TEXT,
      PRIMARY KEY(provider, session, ordinal, part)
    );
    CREATE TABLE IF NOT EXISTS transcript_turns (
      provider TEXT NOT NULL, session TEXT NOT NULL, turn TEXT NOT NULL,
      started_at TEXT, completed_at TEXT, status TEXT NOT NULL,
      PRIMARY KEY(provider, session, turn)
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(text, content='entries', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
    CREATE TRIGGER IF NOT EXISTS entries_after_insert AFTER INSERT ON entries BEGIN
      INSERT INTO fts(rowid,text) VALUES (new.id,new.text);
    END;
    CREATE TRIGGER IF NOT EXISTS entries_after_delete AFTER DELETE ON entries BEGIN
      INSERT INTO fts(fts,rowid,text) VALUES ('delete',old.id,old.text);
    END;
    INSERT INTO fts(fts,rank) VALUES('secure-delete',1);
  `);
  if (!database.prepare('PRAGMA table_info(entries)').all().some(column => column.name === 'record_id')) {
    database.exec('ALTER TABLE entries ADD COLUMN record_id TEXT');
  }
  if (!database.prepare('PRAGMA table_info(sources)').all().some(column => column.name === 'cwd')) {
    database.exec("ALTER TABLE sources ADD COLUMN cwd TEXT NOT NULL DEFAULT ''");
  }
  if (!database.prepare('PRAGMA table_info(transcript_items)').all().some(column => column.name === 'record_id')) {
    database.exec('ALTER TABLE transcript_items ADD COLUMN record_id TEXT');
  }
  database.exec('CREATE UNIQUE INDEX IF NOT EXISTS entries_record ON entries(provider,session,record_id,part) WHERE record_id IS NOT NULL');
  database.exec('CREATE UNIQUE INDEX IF NOT EXISTS transcript_items_record ON transcript_items(provider,session,record_id,part) WHERE record_id IS NOT NULL');
}

function projectFor(cwd) {
  if (typeof cwd !== 'string' || cwd === '') return 'unmapped';
  return findWorkspace(catalog, { path: cwd })?.id ?? 'unmapped';
}

function splitText(text) {
  const parts = [];
  while (text.length > 2400) {
    const boundary = Math.max(text.lastIndexOf('\n', 2400), text.lastIndexOf(' ', 2400));
    const end = boundary > 1700 ? boundary : 2400;
    parts.push(text.slice(0, end));
    text = text.slice(end).trimStart();
  }
  if (text) parts.push(text);
  return parts;
}

const MAX_TOOL_BLOCK_CHARS = 8 * 1024;

function boundedToolText(value) {
  const text = typeof value === 'string' ? value : String(value ?? '');
  return text.length <= MAX_TOOL_BLOCK_CHARS
    ? text : text.slice(0, MAX_TOOL_BLOCK_CHARS) + `\n[truncated: ${text.length - MAX_TOOL_BLOCK_CHARS} characters omitted]`;
}

function sanitizedToolText(value) {
  return boundedToolText(filter(typeof value === 'string' ? value : String(value ?? '')));
}

function remove(provider, session) {
  database.prepare('DELETE FROM entries WHERE provider=? AND session=?').run(provider, session);
  database.prepare('DELETE FROM transcript_items WHERE provider=? AND session=?').run(provider, session);
  database.prepare('DELETE FROM transcript_turns WHERE provider=? AND session=?').run(provider, session);
  database.prepare('DELETE FROM sources WHERE provider=? AND session=?').run(provider, session);
}

function removeProvider(provider) {
  database.prepare('DELETE FROM entries WHERE provider=?').run(provider);
  database.prepare('DELETE FROM transcript_items WHERE provider=?').run(provider);
  database.prepare('DELETE FROM transcript_turns WHERE provider=?').run(provider);
  database.prepare('DELETE FROM sources WHERE provider=?').run(provider);
}

function refreshIncomplete(provider) {
  const error = new Error(`History refresh is incomplete because the ${provider} source could not be read`);
  error.code = 'refresh_incomplete';
  return error;
}

async function ingest(adapter, file, old, map, policy, titles, unmatchedCwds) {
  const append = old && file.appendable && old.offset > 0 && file.size > old.size
    && hash(await adapter.anchor(file, old.offset)) === old.anchor;
  let checkpoint = append
    ? { offset: old.offset, ordinal: old.ordinal, format: old.format, turn: old.turn }
    : { offset: 0, ordinal: 0, format: '', turn: null };
  let meta = append ? {
    session: old.session, project: old.project, started: old.started, format: old.format, cwd: old.cwd,
  } : null;
  let title = append ? old.title : '';
  let issues = append ? old.issues - Number(old.state === 'partial') : 0;
  let state = 'indexed';
  let eligible = runtime.scopeMode !== 'dsh' || (meta !== null && meta.project !== 'unmapped');
  const stage = database.prepare('INSERT INTO incoming VALUES (?,?,?,?,?,?,?)');
  const insertItem = database.prepare(`INSERT OR IGNORE INTO transcript_items
    (provider,session,ordinal,part,turn,timestamp,role,kind,data,record_id) VALUES (?,?,?,?,?,?,?,?,?,?)`);
  database.exec('DELETE FROM incoming');
  const transcriptTurns = [];
  let cleared = false;
  for await (const event of adapter.read(file, checkpoint)) {
    if (event.meta) {
      meta = { ...event.meta, project: projectFor(event.meta.cwd, map.projects), started: iso(event.meta.timestamp) };
      eligible = runtime.scopeMode !== 'dsh' || meta.project !== 'unmapped';
      if (!append && !cleared) {
        remove(adapter.id, meta.session);
        cleared = true;
      }
    }
    if (event.title !== undefined) title = filter(event.title).slice(0, 256);
    if (event.issue) {
      issues++;
      if (event.issue === 'partial_line') state = 'partial';
    }
    if (event.turnBoundary) transcriptTurns.push(event.turnBoundary);
    if (event.message && meta && eligible && !isExcluded(meta, policy, adapter.id)) {
      const message = event.message;
      const text = filter(message.text);
      splitText(text).forEach((part, index) => {
        stage.run(message.ordinal, index, message.turn ?? null, iso(message.timestamp) || meta.started, message.role, part, message.record ?? null);
      });
      const blocks = Array.isArray(message.blocks) && message.blocks.length > 0
        ? message.blocks : text ? [{ kind: 'text', text }] : [];
      const timestamp = iso(message.timestamp) || meta.started;
      for (const [index, block] of blocks.entries()) {
        let sanitized;
        if (block.kind === 'text' || block.kind === 'reasoning') sanitized = { ...block, text: filter(block.text) };
        else if (block.kind === 'tool-call') sanitized = { ...block, name: filter(block.name), arguments: sanitizedToolText(block.arguments) };
        else if (block.kind === 'tool-result') sanitized = { ...block, ...(block.name === undefined ? {} : { name: filter(block.name) }), output: sanitizedToolText(block.output) };
        else sanitized = { kind: 'unsupported', label: filter(typeof block.label === 'string' ? block.label : 'unknown') };
        if (sanitized.kind === 'text' && sanitized.text === '') continue;
        insertItem.run(adapter.id, meta.session, message.ordinal, index, message.turn ?? null, timestamp, message.role,
          sanitized.kind, JSON.stringify(sanitized), message.record ?? null);
      }
    }
    if (event.offset !== undefined) checkpoint = event;
  }
  if (!meta) throw new Error('unsupported_header');
  if (!eligible) {
    if (typeof meta.cwd === 'string' && meta.cwd !== '') {
      const cwd = canonicalCwd(meta.cwd);
      unmatchedCwds.set(cwd, (unmatchedCwds.get(cwd) ?? 0) + 1);
    }
    remove(adapter.id, meta.session);
    return false;
  }
  if (isExcluded(meta, policy, adapter.id)) {
    remove(adapter.id, meta.session);
    state = 'excluded';
  }
  if (!append && !cleared) remove(adapter.id, meta.session);
  if (old && old.session !== meta.session) remove(adapter.id, old.session);
  const anchor = file.appendable ? hash(await adapter.anchor(file, checkpoint.offset)) : '';
  database.prepare(`INSERT OR REPLACE INTO sources
    (provider,session,location,project,title,started,format,size,modified,offset,anchor,ordinal,turn,issues,state,cwd)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    adapter.id, meta.session, file.location, meta.project, titles.get(meta.session) || title, meta.started, meta.format,
    file.size, file.modified, checkpoint.offset, anchor, checkpoint.ordinal, checkpoint.turn ?? null, issues, state,
    canonicalCwd(meta.cwd));
  if (state !== 'excluded') database.prepare(`INSERT OR IGNORE INTO entries
    (provider,session,ordinal,part,turn,timestamp,role,text,record_id)
    SELECT ?,?,ordinal,part,turn,timestamp,role,text,record_id FROM incoming`).run(adapter.id, meta.session);
  if (state !== 'excluded') {
    const insertTurn = database.prepare(`INSERT INTO transcript_turns
      (provider,session,turn,started_at,completed_at,status) VALUES (?,?,?,?,?,?)
      ON CONFLICT(provider,session,turn) DO UPDATE SET
        started_at=COALESCE(excluded.started_at,transcript_turns.started_at),
        completed_at=COALESCE(excluded.completed_at,transcript_turns.completed_at),
        status=CASE WHEN excluded.status='open' THEN transcript_turns.status ELSE excluded.status END`);
    for (const turn of transcriptTurns) {
      insertTurn.run(adapter.id, meta.session, turn.turn, turn.startedAt ?? null, turn.completedAt ?? null, turn.status);
    }
  }
  return true;
}

function isExcluded(meta, policy, source) {
  return policy.excludedProjects.includes(meta.project)
    || policy.excludedSessions.includes(meta.session)
    || policy.excludedSessions.includes(source + ':' + meta.session);
}

async function refresh() {
  const map = catalog;
  const policy = runtime.privacy;
  if (!Array.isArray(policy.excludedProjects) || !Array.isArray(policy.excludedSessions)) throw new Error('Invalid privacy policy');
  const fingerprint = hash(JSON.stringify([4, map, policy, runtime.scopeMode, engineRevision]));
  const result = { changed: 0, unchanged: 0, removed: 0, discovered: 0, unmatched: [], failures: [] };
  const unmatchedCwds = new Map();
  database.exec('BEGIN IMMEDIATE');
  database.exec('CREATE TEMP TABLE IF NOT EXISTS incoming(ordinal INTEGER, part INTEGER, turn TEXT, timestamp TEXT, role TEXT, text TEXT, record_id TEXT)');
  try {
    const oldFingerprint = database.prepare("SELECT value FROM metadata WHERE key='fingerprint'").get()?.value;
    const rebuild = oldFingerprint !== fingerprint;
    if (rebuild) {
      // A policy or scope change must take effect even when a source cannot be
      // read. Remove first, then discover what is still eligible.
      for (const adapter of adapters) removeProvider(adapter.id);
    }
    for (const adapter of adapters) {
      const sourceRows = database.prepare('SELECT * FROM sources WHERE provider=?').all(adapter.id);
      let titles;
      let files;
      try {
        titles = await adapter.titles();
        files = await adapter.discover();
      } catch (error) {
        database.prepare("UPDATE sources SET state='stale' WHERE provider=? AND state IN ('indexed','partial')").run(adapter.id);
        result.failures.push({ provider: adapter.id, session: null, issue: error.code ?? 'discovery_failed' });
        continue;
      }
      for (const [session, title] of titles) titles.set(session, filter(title).slice(0, 256));
      const locations = new Set(files.map(file => file.location));
      const known = new Map(sourceRows.map(row => [row.location, row]));
      const winner = new Map();
      for (const file of files) {
        const key = file.hint ?? file.location;
        const previous = winner.get(key);
        if (!previous || file.modified > previous.modified) winner.set(key, file);
      }
      result.discovered += winner.size;
      for (const file of winner.values()) {
        const old = known.get(file.location);
        if (old?.modified === file.modified && old.size === file.size && old.state !== 'stale') {
          const title = titles.get(old.session);
          if (title !== undefined && title !== old.title) database.prepare('UPDATE sources SET title=? WHERE provider=? AND session=?').run(title, adapter.id, old.session);
          result.unchanged++;
          continue;
        }
        database.exec('SAVEPOINT source_update');
        try {
          const stored = await ingest(adapter, file, old, map, policy, titles, unmatchedCwds);
          database.exec('RELEASE source_update');
          if (stored) result.changed++;
          else result.removed++;
        } catch (error) {
          database.exec('ROLLBACK TO source_update; RELEASE source_update');
          const session = old?.session ?? file.hint;
          if (session) database.prepare("UPDATE sources SET state='stale' WHERE provider=? AND session=?").run(adapter.id, session);
          result.failures.push({ provider: adapter.id, session, issue: error.code ?? (error.message === 'unsupported_header' ? error.message : 'read_failed') });
        }
      }
      for (const row of sourceRows) {
        if (!locations.has(row.location) && !winner.has(row.session)) {
          remove(adapter.id, row.session);
          result.removed++;
        }
      }
    }
    result.unmatched = [...unmatchedCwds]
      .map(([cwd, count]) => ({ cwd, count }))
      .sort((left, right) => right.count - left.count || left.cwd.localeCompare(right.cwd));
    const save = database.prepare('INSERT OR REPLACE INTO metadata VALUES (?,?)');
    save.run('fingerprint', fingerprint);
    save.run('last_refresh', new Date().toISOString());
    save.run('last_result', JSON.stringify(result));
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
  if (fingerprint !== database.prepare("SELECT value FROM metadata WHERE key='fingerprint'").get()?.value) {
    throw new Error('History fingerprint was not committed');
  }
  try { database.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* SQLite may be read-only for this operation */ }
  return result;
}

const selected = 'e.provider,e.session,e.ordinal,e.part,e.timestamp,e.turn,e.role,s.project,s.title,s.location,s.state,s.started';
const related = ' JOIN sources s ON s.provider=e.provider AND s.session=e.session';
const MAX_LIMIT = 12;

function criteria(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Expected an object');
  for (const key of ['query', 'project', 'from', 'to', 'session', 'provider']) {
    if (input[key] !== undefined && (typeof input[key] !== 'string' || input[key].length > 512)) throw new Error('Invalid ' + key);
  }
  for (const key of ['from', 'to']) {
    if (input[key] && (!/^\d{4}-\d\d-\d\d$/.test(input[key]) || iso(input[key] + 'T00:00:00Z').slice(0, 10) !== input[key])) {
      throw new Error('Dates use YYYY-MM-DD');
    }
  }
  if (input.from && input.to && input.from > input.to) throw new Error('Date range is reversed');
  const values = [];
  const conditions = [];
  for (const key of ['project', 'provider']) {
    if (input[key]) { conditions.push('s.' + key + '=?'); values.push(input[key]); }
  }
  if (input.from) { conditions.push('substr(e.timestamp,1,10)>=?'); values.push(input.from); }
  if (input.to) { conditions.push('substr(e.timestamp,1,10)<=?'); values.push(input.to); }
  if (input.session) {
    conditions.push('(e.session=? OR instr(lower(s.title),lower(?))>0)');
    values.push(input.session, input.session);
  }
  return { values, conditions };
}

function verifyPrivacy() {
  const indexed = database.prepare("SELECT value FROM metadata WHERE key='fingerprint'").get()?.value;
  if (indexed !== hash(JSON.stringify([4, catalog, runtime.privacy, runtime.scopeMode, engineRevision]))) {
    throw new Error('Privacy or workspace policy or history code changed. Refresh the index before retrieving excerpts.');
  }
}

async function search(input) {
  const { values, conditions } = criteria(input);
  let freshness = 'refreshed';
  let failures = [];
  try {
    const result = await refresh();
    failures = result.failures;
    if (failures.length) freshness = 'degraded';
  }
  catch (error) {
    if (error.errcode !== 5) throw error;
    freshness = 'refresh_in_progress';
  }
  await verifyPrivacy();
  const terms = (input.query ?? '').match(/"[^"]+"|[^\s"]+/gu) ?? [];
  const fts = terms.map(term => term.replaceAll('"', '').match(/[\p{L}\p{N}_]+/gu)?.join(' '))
    .filter(Boolean).map(term => '"' + term + '"').join(' AND ');
  if (input.query?.trim() && !fts) throw new Error('Enter searchable words');
  if (fts) { conditions.unshift('fts MATCH ?'); values.unshift(fts); }
  const limit = input.limit ?? 8;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) throw new Error('limit must be 1–12');
  const table = fts ? 'fts JOIN entries e ON e.id=fts.rowid' : 'entries e';
  const text = fts ? "snippet(fts,0,'[',']',' … ',26)" : 'substr(e.text,1,260)';
  const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
  const order = fts ? 'rank,e.timestamp DESC' : 'e.timestamp DESC,e.id DESC';
  const results = database.prepare(`SELECT ${selected}, ${text} AS snippet FROM ${table}${related}${where} ORDER BY ${order} LIMIT ?`)
    .all(...values, limit).map(row => ({ ...row, snippet: filter(row.snippet).slice(0, 360) }));
  return { freshness, last_refresh: status().last_refresh, historical_context: true, refresh_failures: failures, results };
}

async function excerpt(input) {
  await verifyPrivacy();
  const { provider, session, ordinal, part } = input ?? {};
  if (typeof provider !== 'string' || typeof session !== 'string' || !Number.isSafeInteger(ordinal) || !Number.isSafeInteger(part)) {
    throw new Error('Copy provider, session, ordinal, and part from a search result');
  }
  const result = database.prepare(`SELECT ${selected}, e.text FROM entries e${related}
    WHERE e.provider=? AND e.session=? AND e.ordinal=? AND e.part=?`).get(provider, session, ordinal, part);
  if (!result) throw new Error('Excerpt unavailable. Search again.');
  return { ...result, text: filter(result.text), quoted_history: true, historical_context: true };
}

function listSessions(input = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new Error('Expected an object');
  const provider = input.provider;
  if (provider !== undefined && (typeof provider !== 'string' || provider === '' || provider.length > 64)) throw new Error('Invalid provider');
  const providerClause = provider === undefined ? '' : ' AND s.provider=?';
  const rows = database.prepare(`
    SELECT s.provider, s.session, s.title, s.cwd, s.project, s.started, s.state, s.issues,
           COALESCE(MAX(e.timestamp), s.started) AS updated_at
    FROM sources s LEFT JOIN entries e ON e.provider=s.provider AND e.session=s.session
    WHERE s.state IN ('indexed','partial')${providerClause}
    GROUP BY s.provider, s.session, s.title, s.cwd, s.project, s.started, s.state, s.issues
    ORDER BY updated_at DESC, s.provider, s.session
  `).all(...(provider === undefined ? [] : [provider]));
  const info = statusOf(database);
  const lastResult = info.last_result;
  return {
    last_refresh: info.last_refresh,
    failures: lastResult?.failures ?? [],
    discovered: typeof lastResult?.discovered === 'number' ? lastResult.discovered : null,
    unmatched: Array.isArray(lastResult?.unmatched) ? lastResult.unmatched : [],
    sources: info.sources,
    sessions: rows.map(row => ({ ...row })),
  };
}

async function transcript(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new Error('Expected an object');
  const { provider, session, limit = 50, before } = input;
  if (typeof provider !== 'string' || provider === '' || typeof session !== 'string' || session === '') {
    throw new Error('Copy provider and session from a list_sessions result');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('limit must be 1–100');
  if (before !== undefined && (!Number.isSafeInteger(before) || before < 0)) throw new Error('Invalid before');
  await verifyPrivacy();
  const metadata = database.prepare(`
    SELECT provider, session, title, cwd, started, state FROM sources WHERE provider=? AND session=?
  `).get(provider, session);
  if (!metadata || !['indexed', 'partial'].includes(metadata.state)) throw new Error('Session unavailable. Refresh the index.');
  const groupRows = database.prepare(`
    WITH grouped AS (
      SELECT CASE WHEN turn IS NULL THEN 'unturned:' || ordinal ELSE turn END AS group_key,
             turn, MIN(ordinal) AS first_ordinal, MAX(ordinal) AS last_ordinal,
             COUNT(DISTINCT ordinal) AS message_count
      FROM transcript_items WHERE provider=? AND session=?
      GROUP BY group_key, turn
    )
    SELECT group_key AS key, turn, first_ordinal, last_ordinal, message_count
    FROM grouped ORDER BY first_ordinal
  `).all(provider, session);
  const eligibleGroups = before === undefined
    ? groupRows : groupRows.filter(group => group.last_ordinal < before);
  let first = eligibleGroups.length;
  let count = 0;
  for (let index = eligibleGroups.length - 1; index >= 0; index--) {
    count += eligibleGroups[index].message_count;
    first = index;
    if (count >= limit) break;
  }
  const selectedGroups = first < eligibleGroups.length ? eligibleGroups.slice(first) : [];
  const messagesByGroup = new Map(selectedGroups.map(group => [group.key, []]));
  if (selectedGroups.length > 0) {
    const placeholders = selectedGroups.map(() => '?').join(',');
    const rows = database.prepare(`
      SELECT ordinal, part, turn, timestamp, role, kind, data FROM transcript_items
      WHERE provider=? AND session=?
        AND (CASE WHEN turn IS NULL THEN 'unturned:' || ordinal ELSE turn END) IN (${placeholders})
      ORDER BY ordinal, part
    `).all(provider, session, ...selectedGroups.map(group => group.key));
    for (const row of rows) {
      const key = row.turn === null ? `unturned:${row.ordinal}` : row.turn;
      const group = messagesByGroup.get(key);
      if (group === undefined) continue;
      let message = group.at(-1);
      if (message === undefined || message.ordinal !== row.ordinal) {
        message = { id: String(row.ordinal), ordinal: row.ordinal, turn: row.turn, timestamp: row.timestamp, role: row.role, blocks: [] };
        group.push(message);
      }
      try { message.blocks.push(JSON.parse(row.data)); }
      catch { message.blocks.push({ kind: 'unsupported', label: row.kind }); }
    }
  }
  const turnRows = database.prepare(`
    SELECT turn, started_at, completed_at, status FROM transcript_turns WHERE provider=? AND session=?
  `).all(provider, session);
  const turnState = new Map(turnRows.map(row => [row.turn, row]));
  const groups = selectedGroups.map(group => ({
    id: group.key,
    turn: group.turn,
    messages: messagesByGroup.get(group.key),
  }));
  for (const group of groups) {
    const track = group.turn === null ? undefined : turnState.get(group.turn);
    const status = ['open', 'completed', 'stopped', 'failed'].includes(track?.status) ? track.status : 'open';
    let answerId = null;
    if (status === 'completed') {
      for (let index = group.messages.length - 1; index >= 0; index--) {
        const message = group.messages[index];
        if (message.blocks.some(block => block.kind === 'tool-call' || block.kind === 'tool-result')) break;
        if (message.role === 'assistant' && message.blocks.some(block => block.kind === 'text' && block.text.trim() !== '')) {
          answerId = message.id;
          break;
        }
      }
    }
    group.status = status;
    group.startedAt = track?.started_at ?? undefined;
    group.completedAt = track?.completed_at ?? undefined;
    group.answerId = answerId;
    delete group.turn;
    for (const message of group.messages) delete message.turn;
  }
  const selectedTurns = groups;
  const selected = selectedTurns.flatMap(group => group.messages);
  return {
    ...metadata,
    last_refresh: status().last_refresh,
    messages: selected.flatMap((message) => {
      const text = message.blocks.filter(block => block.kind === 'text').map(block => block.text).join('\n');
      return text === '' ? [] : [{ ordinal: message.ordinal, timestamp: message.timestamp, role: message.role, text }];
    }),
    turns: selectedTurns,
    has_more: first > 0,
    next_before: first > 0 ? selectedTurns[0].messages[0].ordinal : null,
  };
}

function statusOf(database) {
  return {
    engine_revision: engineRevision,
    last_refresh: database.prepare("SELECT value FROM metadata WHERE key='last_refresh'").get()?.value ?? null,
    last_result: JSON.parse(database.prepare("SELECT value FROM metadata WHERE key='last_result'").get()?.value ?? 'null'),
    sources: database.prepare('SELECT provider,state,count(*) AS sessions,sum(issues) AS issues FROM sources GROUP BY provider,state').all(),
    entries: database.prepare('SELECT count(*) AS entries FROM entries').get().entries,
  };
}

function status() {
  return statusOf(database);
}

const operations = { search, get_excerpt: excerpt, status, list_sessions: listSessions, get_transcript: transcript };

function safeError(error) {
  if (/^History refresh is incomplete/.test(error.message)) return error.message;
  if (error.code || error.errcode || error instanceof SyntaxError) return 'History operation failed (' + (error.code ?? 'invalid data') + ')';
  return /^(Invalid |Enter |Dates |Date range|Expected an object|Session unavailable|limit |Copy |Excerpt unavailable|Privacy or workspace|History refresh is incomplete|Unknown )/.test(error.message)
    ? error.message : 'History operation failed';
}

try {
  const { command, input = {} } = request;
  const operation = command === 'refresh' ? refresh : Object.hasOwn(operations, command) && operations[command];
  if (!operation) throw new Error('Unknown command. Use refresh, search, get_excerpt, list_sessions, get_transcript, or status.');
  console.log(JSON.stringify(await operation(input), null, 2));
} catch (error) {
  console.error(safeError(error));
  process.exitCode = 1;
} finally {
  database.close();
}
