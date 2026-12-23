import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { mailbox } from '../mailbox.js';

test('a task is written and read under its explicitly configured mailbox root', async () => {
  const root = mkdtempSync(join(tmpdir(), 'interop-mailbox-'));
  try {
    const service = mailbox(root);
    const task = await service.init({
      task_id: 'task-one', owner: 'codex', reviewer: 'deepseek',
      workspace: 'example', scope: 'Check the example',
    });
    assert.equal(task.max_review_rounds, 3);
    const snapshot = await service.show('task-one');
    assert.equal(snapshot.task.task_id, 'task-one');
    assert.equal(snapshot.state, 'open');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
