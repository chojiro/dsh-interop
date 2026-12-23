import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

const agents = ['codex', 'deepseek', 'human'];
const kinds = ['plan', 'migration_report', 'review_request', 'findings', 'correction', 'status', 'escalation'];
const idPattern = /^[a-z0-9][a-z0-9-]{0,63}$/;
const finished = ['blocked', 'completed', 'cancelled'];

async function load(path) {
  return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
}

async function publish(path, value) {
  const temp = path + '.' + randomUUID() + '.tmp';
  const file = await open(temp, 'wx');
  try {
    try { await file.writeFile(JSON.stringify(value, null, 2) + '\n'); await file.sync(); } finally { await file.close(); }
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

function validManifest(task) {
  if (!idPattern.test(task?.task_id ?? '') || !agents.slice(0, 2).includes(task.owner)
    || !agents.slice(0, 2).includes(task.reviewer) || task.owner === task.reviewer
    || typeof task.workspace !== 'string' || !task.workspace.trim()
    || typeof task.scope !== 'string' || !task.scope.trim()
    || !Number.isSafeInteger(task.max_review_rounds) || task.max_review_rounds < 1) {
    throw new Error('Invalid task manifest');
  }
}

/**
 * Operate one task/review mailbox rooted at a configured directory.
 * @param root configured mailbox directory
 */
export function mailbox(root) {
  if (typeof root !== 'string' || root === '') throw new Error('Mailbox requires a configured root');

  async function readTask(directory) {
    const task = await load(join(directory, 'task.json'));
    validManifest(task);
    const files = (await readdir(directory)).filter(name => /^\d{8}-[a-f0-9-]+\.json$/.test(name)).sort();
    const messages = [];
    for (const name of files) messages.push(await load(join(directory, name)));
    const last = messages.at(-1);
    const requests = messages.filter(message => message.kind === 'review_request');
    const pending = requests.at(-1);
    const finding = pending && messages.find(message => message.kind === 'findings' && message.reply_to === pending.message_id);
    return { task, messages, state: last?.status ?? 'open', pending, finding, rounds: requests.length };
  }

  function validate(input, snapshot) {
    const { task, messages, state, pending, finding, rounds } = snapshot;
    const allowedSenders = [task.owner, task.reviewer, 'human'];
    if (!kinds.includes(input.kind) || !allowedSenders.includes(input.from) || !allowedSenders.includes(input.to)
      || input.from === input.to || typeof input.body !== 'string' || !input.body.trim() || input.body.length > 16000
      || !['open', 'in_progress', ...finished].includes(input.status)
      || typeof input.response_required !== 'boolean') throw new Error('Invalid message');
    if (finished.includes(state)) throw new Error('Task is terminal');
    const parent = input.reply_to && messages.find(message => message.message_id === input.reply_to);
    if (input.reply_to && (!parent || input.from !== parent.to || input.to !== parent.from)) throw new Error('Invalid reply target');
    if (input.kind === 'review_request') {
      if (input.from !== task.owner || input.to !== task.reviewer || !input.response_required
        || input.status !== 'in_progress' || rounds >= task.max_review_rounds || (pending && !finding)
        || (finding && finding.verdict !== 'changes_requested')) throw new Error('Review request is not allowed');
      input.round = rounds + 1;
    }
    if (input.kind === 'findings') {
      if (input.from !== task.reviewer || input.to !== task.owner || input.response_required
        || !pending || finding || input.reply_to !== pending.message_id
        || !['pass', 'changes_requested'].includes(input.verdict) || input.status !== 'in_progress') throw new Error('Invalid findings');
      input.round = pending.round;
    }
    if (input.kind === 'correction') {
      if (input.from !== task.owner || input.to !== task.reviewer || input.response_required
        || finding?.verdict !== 'changes_requested' || input.reply_to !== finding.message_id
        || input.status !== 'in_progress') throw new Error('Invalid correction');
      input.round = pending.round;
    }
    if (input.kind === 'review_request' && finding && !messages.some(message =>
      message.kind === 'correction' && message.reply_to === finding.message_id)) throw new Error('Record the correction before requesting another round');
    if (input.status === 'completed' && (input.kind !== 'status' || input.from !== task.owner || finding?.verdict !== 'pass'
      || input.reply_to === undefined || messages.find(message => message.message_id === input.reply_to)?.message_id !== finding.message_id)) {
      throw new Error('Completion requires the owner to cite a passing review');
    }
    if (input.kind === 'escalation' || input.status === 'blocked') {
      if (input.kind !== 'escalation' || input.status !== 'blocked' || input.to !== 'human' || !input.response_required
        || !['disagreement', 'blocked', 'no_progress', 'round_limit'].includes(input.reason)) throw new Error('Invalid escalation');
    } else if (finished.includes(input.status) && input.response_required) throw new Error('Terminal messages cannot request a reply');
    if (input.status === 'cancelled' && input.from !== 'human') throw new Error('Only the human can cancel a task');
  }

  return {
    async init(input) {
      const task = { ...input, schema_version: 1, activation: 'manual', max_review_rounds: input?.max_review_rounds ?? 3 };
      validManifest(task);
      const directory = join(root, 'tasks', task.task_id);
      await mkdir(join(root, 'tasks'), { recursive: true });
      await mkdir(directory);
      await publish(join(directory, 'task.json'), task);
      return task;
    },
    async show(id) {
      if (!idPattern.test(id ?? '')) throw new Error('Invalid task ID');
      return await readTask(join(root, 'tasks', id));
    },
    async post(id, input) {
      if (!idPattern.test(id ?? '')) throw new Error('Invalid task ID');
      const directory = join(root, 'tasks', id);
      const lockPath = join(directory, 'post.lock');
      const lock = await open(lockPath, 'wx');
      try {
        const snapshot = await readTask(directory);
        if (input.task_id !== snapshot.task.task_id) throw new Error('Task ID mismatch');
        const message = {
          schema_version: 1, ...input, created_at: new Date().toISOString(),
          message_id: input.message_id ?? randomUUID(),
        };
        if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(message.message_id)) throw new Error('Invalid message ID');
        const duplicate = snapshot.messages.find(item => item.message_id === message.message_id);
        if (duplicate) {
          const { created_at: oldTime, round: oldRound, ...prior } = duplicate;
          const { created_at: newTime, round: newRound, ...next } = message;
          if (JSON.stringify(prior) !== JSON.stringify(next)) throw new Error('Message ID already used');
          return duplicate;
        }
        if (Object.hasOwn(input, 'round') || Object.hasOwn(input, 'schema_version') || Object.hasOwn(input, 'created_at')) {
          throw new Error('Protocol-owned fields must be omitted when posting');
        }
        validate(message, snapshot);
        const sequence = String(snapshot.messages.length + 1).padStart(8, '0');
        await publish(join(directory, sequence + '-' + message.message_id + '.json'), message);
        return message;
      } finally {
        await lock.close();
        await rm(lockPath);
      }
    },
  };
}
