import { createReadStream } from 'node:fs';
import { open, readFile, readdir, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { createZstdDecompress } from 'node:zlib';

const MAX_LINE = 8 * 1024 * 1024;
const UUID = /[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/i;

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

const TEXT_TYPES = new Set(['input_text', 'output_text', 'text']);

function stringValue(value) {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return '';
  try { return JSON.stringify(value); } catch { return String(value); }
}

function summaryText(summary) {
  return (Array.isArray(summary) ? summary : [summary])
    .map(part => typeof part === 'string' ? part : part?.text)
    .filter(text => typeof text === 'string' && text !== '')
    .join('\n');
}

function message(record, current, ordinal, turn) {
  const item = current ? record.type === 'response_item' && record.payload : record;
  if (!item || typeof item !== 'object') return;
  const timestamp = record.timestamp ?? item.timestamp;
  const base = { ordinal, turn, timestamp };
  if (item.type === 'message') {
    if (!['user', 'assistant'].includes(item.role)) return;
    const content = Array.isArray(item.content) ? item.content : [{ type: 'text', text: item.content }];
    const blocks = [];
    for (const block of content) {
      if (TEXT_TYPES.has(block?.type) && typeof block.text === 'string') blocks.push({ kind: 'text', text: block.text });
      else if (typeof block?.type === 'string') blocks.push({ kind: 'unsupported', label: block.type });
    }
    const text = blocks.filter(block => block.kind === 'text').map(block => block.text).join('\n');
    if (blocks.length === 0 || /^\s*(?:<environment_context>|# AGENTS\.md instructions for|<system-reminder>|<developer_instructions>)/i.test(text)) return;
    return { ...base, role: item.role, text, blocks };
  }
  if (item.type === 'reasoning') {
    const text = summaryText(item.summary);
    if (text.trim() === '') return;
    return { ...base, role: 'assistant', text: '', blocks: [{ kind: 'reasoning', text, summary: true }] };
  }
  if (item.type === 'function_call' || item.type === 'custom_tool_call') {
    const callId = stringValue(item.call_id ?? item.id ?? ordinal);
    const name = stringValue(item.name);
    const args = stringValue(item.type === 'custom_tool_call' ? item.input : item.arguments);
    return { ...base, role: 'assistant', text: '', blocks: [{ kind: 'tool-call', callId, name, arguments: args }] };
  }
  if (item.type === 'function_call_output' || item.type === 'custom_tool_call_output') {
    const callId = stringValue(item.call_id ?? item.id ?? ordinal);
    return {
      ...base, role: 'assistant', text: '',
      blocks: [{ kind: 'tool-result', callId, ...(item.name ? { name: stringValue(item.name) } : {}), output: stringValue(item.output), isError: item.status === 'failed' || item.is_error === true }],
    };
  }
}

function turnEvent(record) {
  if (record.type !== 'event_msg' || !record.payload || typeof record.payload !== 'object') return;
  const p = record.payload;
  if (!['task_started', 'task_complete', 'task_aborted', 'task_interrupted', 'turn_aborted'].includes(p.type)) return;
  const turn = p.turn_id ?? record.turn_id;
  if (typeof turn !== 'string' || turn === '') return;
  const status = p.type === 'task_complete' ? 'completed'
    : p.type === 'task_aborted' || p.type === 'turn_aborted' ? 'stopped'
      : p.type === 'task_interrupted' ? 'failed' : 'open';
  return {
    turn,
    status,
    ...(typeof record.timestamp === 'string' && p.type === 'task_started' ? { startedAt: record.timestamp } : {}),
    ...(typeof record.timestamp === 'string' && p.type !== 'task_started' ? { completedAt: record.timestamp } : {}),
  };
}

export function codexSource(home) {
  return {
    id: 'codex',
    async titles() {
      let contents;
      try { contents = await readFile(join(home, 'session_index.jsonl'), 'utf8'); }
      catch (error) { if (error.code === 'ENOENT') return new Map(); throw error; }
      const rows = new Map();
      for (const line of contents.split(/\r?\n/)) {
        try {
          const item = JSON.parse(line);
          if (typeof item?.id === 'string') rows.set(item.id, item.thread_name ?? item.title ?? '');
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
        }
      }
      return rows;
    },
    async discover() {
      const results = [];
      for (const dir of ['sessions', 'archived_sessions']) {
        const folder = join(home, dir);
        let files;
        try {
          files = await readdir(folder, { recursive: true, withFileTypes: true });
        } catch (error) {
          if (dir === 'archived_sessions' && error.code === 'ENOENT') continue;
          throw error;
        }
        for (const entry of files) {
          if (!entry.isFile() || !/^rollout-.*\.jsonl(?:\.zst)?$/i.test(entry.name)) continue;
          const path = join(entry.parentPath, entry.name);
          const info = await stat(path).catch(error => {
            if (error.code !== 'ENOENT') throw error;
          });
          if (!info) continue;
          results.push({
            path, location: relative(home, path), size: info.size, modified: info.mtimeMs,
            appendable: !path.endsWith('.zst'), hint: entry.name.match(UUID)?.[0],
          });
        }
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
      const source = createReadStream(file.path, { start: checkpoint.offset, end: file.size - 1 });
      const decoder = file.appendable ? source : createZstdDecompress();
      if (decoder !== source) {
        source.on('error', error => decoder.destroy(error));
        source.pipe(decoder);
      }
      let ordinal = checkpoint.ordinal;
      let format = checkpoint.format;
      let turn = checkpoint.turn;
      try {
        for await (const line of lines(decoder, checkpoint.offset)) {
          if (line.partial && file.appendable) {
            yield { issue: 'partial_line' };
            break;
          }
          ordinal += 1;
          const compacted = /^\s*\{[^{}]*"type"\s*:\s*"compacted"/.test((line.text ?? '').slice(0, 512));
          if (format && compacted) {
            yield { offset: line.offset, ordinal, turn, format };
            continue;
          }
          let record;
          try { record = line.text ? JSON.parse(line.text) : null; } catch { record = null; }
          if (!record) {
            if (line.text?.trim() || line.text === null) yield { issue: 'unreadable_record' };
            yield { offset: line.offset, ordinal, turn, format };
            continue;
          }
          if (!format) {
            format = record.type === 'session_meta' ? 'current' : 'legacy';
            const meta = format === 'current' ? record.payload : record;
            const session = meta?.id ?? meta?.session_id ?? file.hint;
            if (!UUID.test(session ?? '')) throw new Error('unsupported_header');
            yield { meta: { session, cwd: meta.cwd, timestamp: meta.timestamp, format } };
          } else {
            if (record.type === 'turn_context') turn = record.payload?.turn_id ?? turn;
            if (record.type === 'event_msg' && record.payload?.type === 'task_started') turn = record.payload.turn_id ?? turn;
            const boundary = turnEvent(record);
            if (boundary) yield { turnBoundary: boundary };
            const value = message(record, format === 'current', ordinal, turn);
            if (value) yield { message: { ...value, ordinal, turn } };
          }
          yield { offset: line.offset, ordinal, turn, format };
        }
      } finally {
        source.destroy();
        if (decoder !== source) decoder.destroy();
      }
    },
  };
}
