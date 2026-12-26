import test from 'node:test';
import assert from 'node:assert/strict';
import { roleNames } from '../src/dashboard/metrics.mjs';

test('Role list comes from runs and sessions only, deduplicated and sorted', () => {
  const names = roleNames(
    [{ agent: 'backend-developer' }, { agent: 'devops-engineer' }],
    [{ role: 'test-engineer' }, { role: 'backend-developer' }],
    ['human'],
  );
  assert.deepEqual(names, ['backend-developer', 'devops-engineer', 'human', 'test-engineer']);
  assert.deepEqual(roleNames([], [{ role: '' }], ['human']), ['human']);
});
