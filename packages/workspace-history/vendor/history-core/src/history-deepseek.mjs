import { createReadStream } from 'node:fs';
import { open, readdir, stat } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import { createZstdDecompress } from 'node:zlib';

const MAX_LINE = 8 * 1024 * 1024;
const SUPPORTED_FORMAT = 4;
const LOG_NAME = /^session(?:\.v([1-9]\d*))?\.jsonl(\.zstd)?$/;
const INJECTED = /^\s*(?:<environment_context>|# AGENTS\.md instructions for|<system-reminder>|<developer_instructions>)/i;

async function* lines(input, start) {
  let offset = start;
  let fragments = [];
  let length = 0;
  for await (const chunk of input) {
    let begin = 0;
    for (let end; (end = chunk.indexOf(10, begin)) !== -1; begin = end + 1) {
      const piece = chunk.subarray(begin, end);
      length += piece.length;
      offset += length + 1;
      if (length <= MAX_LINE) fragments.push(piece);
      yield { offset, text: length <= MAX_LINE ? Buffer.concat(fragments).toString('utf8') : null };
      fragments = [];
      length = 0;
    }
    length += chunk.length - begin;
    if (length <= MAX_LINE) fragments.push(chunk.subarray(begin));
  }
  if (length) yield { offset, partial: true, text: length <= MAX_LINE ? Buffer.concat(fragments).toString('utf8') : null };
}

function timestamp(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return '';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : '';
}

function textOf(message) {
  if (!Array.isArray(message?.content)) return '';
  return message.content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text).join('\n');
}

function messageOf(record, turn) {
  if (record?.type === 'user/message') {
    const message = record.data;
    if (message?.role !== 'user' || message.source?.kind !== 'user') return;
    const text = textOf(message);
    if (!text.trim() || INJECTED.test(text)) return;
    return { role: 'user', text, record: typeof message.id === 'string' ? message.id : undefined, timestamp: timestamp(record.time) || undefined, turn: turn === null ? null : String(turn) };
  }
  if (record?.type === 'assistant/message') {
    const message = record.data?.message;
    if (message?.role !== 'assistant') return;
    const text = textOf(message);
    if (!text.trim()) return;
    const value = typeof record.data?.turn === 'number' ? record.data.turn : turn;
    return { role: 'assistant', text, record: typeof message.id === 'string' ? message.id : undefined, timestamp: timestamp(record.time) || undefined, turn: value === null ? null : String(value) };
  }
}

function unsupported() {
  const error = new Error('Unsupported Harness session format');
  error.code = 'unsupported_format';
  return error;
}

function decodeSegment(name) {
  return name.replace(/~([0-9A-F]{4})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
}

async function directories(path, missingOk = true) {
  try {
    return (await readdir(path, { withFileTypes: true })).filter(entry => entry.isDirectory());
  } catch (error) {
    if (missingOk && error.code === 'ENOENT') return [];
    throw error;
  }
}

export function deepseekSource(root) {
  return {
    id: 'deepseek',
    async titles() {
      return new Map();
    },
    async discover() {
      const results = [];
      let rootEntries;
      try { rootEntries = await readdir(root, { withFileTypes: true }); }
      catch (error) {
        if (error.code === 'ENOENT') {
          const unavailable = new Error('Harness session source is unavailable');
          unavailable.code = 'source_unavailable';
          throw unavailable;
        }
        throw error;
      }
      const sqlitePresent = rootEntries.some(entry => entry.isFile() && entry.name === 'sessions.sqlite');
      for (const project of rootEntries.filter(entry => entry.isDirectory())) {
        const projectPath = join(root, project.name);
        for (const session of await directories(projectPath)) {
          const sessionPath = join(projectPath, session.name);
          let entries;
          try { entries = await readdir(sessionPath, { withFileTypes: true }); }
          catch (error) { if (error.code === 'ENOENT') continue; throw error; }
          const candidates = [];
          for (const entry of entries) {
            const match = entry.isFile() && LOG_NAME.exec(entry.name);
            if (!match) continue;
            const path = join(sessionPath, entry.name);
            const info = await stat(path).catch(error => {
              if (error.code === 'ENOENT') return null;
              throw error;
            });
            if (!info) continue;
            candidates.push({
              path, entry, info, generation: match[1] ? Number(match[1]) : 0, compression: match[2] ? 'zstd' : 'none',
            });
          }
          if (!candidates.length) continue;
          candidates.sort((left, right) => right.generation - left.generation
            || right.info.mtimeMs - left.info.mtimeMs || right.entry.name.localeCompare(left.entry.name));
          const selected = candidates[0];
          results.push({
            path: selected.path, location: relative(root, selected.path), size: selected.info.size,
            modified: selected.info.mtimeMs, appendable: selected.compression === 'none', hint: decodeSegment(basename(sessionPath)),
          });
        }
      }
      if (sqlitePresent) {
        const unsupported = new Error('Harness SQLite session storage is not supported by this adapter');
        unsupported.code = 'unsupported_store';
        throw unsupported;
      }
      return results;
    },
    async anchor(file, offset) {
      const handle = await open(file.path, 'r');
      try {
        const before = Buffer.alloc(Math.min(offset, 1024));
        const after = Buffer.alloc(Math.min(offset, 1024));
        const first = await handle.read(before, 0, before.length, 0);
        const last = await handle.read(after, 0, after.length, offset - after.length);
        return before.subarray(0, first.bytesRead).toString('base64') + ':' + after.subarray(0, last.bytesRead).toString('base64');
      } finally {
        await handle.close();
      }
    },
    async *read(file, checkpoint) {
      const append = checkpoint.offset > 0;
      if (!file.appendable && append) throw new Error('compressed source cannot resume');
      let format = append ? checkpoint.format : '';
      if (append && format !== `v${SUPPORTED_FORMAT}`) throw unsupported();
      let ordinal = checkpoint.ordinal;
      const previousTurn = checkpoint.turn === undefined || checkpoint.turn === null ? null : Number(checkpoint.turn);
      let turn = Number.isFinite(previousTurn) ? previousTurn : null;
      const source = createReadStream(file.path, { start: checkpoint.offset, end: file.size - 1 });
      const decoder = file.appendable ? source : createZstdDecompress();
      if (decoder !== source) {
        source.on('error', error => decoder.destroy(error));
        source.pipe(decoder);
      }
      try {
        for await (const line of lines(decoder, checkpoint.offset)) {
          if (line.partial) {
            yield { issue: 'partial_line' };
            break;
          }
          ordinal += 1;
          let record;
          try { record = line.text ? JSON.parse(line.text) : null; } catch { record = null; }
          if (!record || typeof record !== 'object' || Array.isArray(record)) {
            if (line.text?.trim() || line.text === null) yield { issue: 'unreadable_record' };
            yield { offset: line.offset, ordinal, turn: turn === null ? null : String(turn), format };
            continue;
          }
          if (!format) {
            if (record.type !== 'session' || record.version !== SUPPORTED_FORMAT
              || typeof record.id !== 'string' || !record.id || typeof record.createdAt !== 'number'
              || !Number.isFinite(record.createdAt) || (record.cwd !== undefined && typeof record.cwd !== 'string')) throw unsupported();
            format = `v${SUPPORTED_FORMAT}`;
            yield { meta: { session: record.id, cwd: record.cwd, timestamp: timestamp(record.createdAt), format } };
          } else {
            if (record.type === 'turn/start' && typeof record.data?.turn === 'number') turn = record.data.turn;
            if (record.type === 'session/title' && typeof record.data?.title === 'string') yield { title: record.data.title };
            const message = messageOf(record, turn);
            if (message) yield { message: { ...message, ordinal } };
          }
          yield { offset: line.offset, ordinal, turn: turn === null ? null : String(turn), format };
        }
      } finally {
        source.destroy();
        if (decoder !== source) decoder.destroy();
      }
    },
  };
}
