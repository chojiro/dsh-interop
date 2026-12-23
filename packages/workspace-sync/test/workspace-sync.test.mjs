import assert from 'node:assert/strict';
import test from 'node:test';
import { recordsFromRegistry } from '../index.js';

test('registry records keep native DSH identity separate from catalog identity', () => {
  const [record] = recordsFromRegistry([{ workspaceId: 'native-id', title: 'Example', path: '/example' }]);
  assert.equal(record.id, 'dsh:native-id');
  assert.equal(record.providers[0].id, 'native-id');
  assert.equal(record.locations[0].path, '/example');
});
