import assert from 'node:assert/strict';
import { test } from 'node:test';
import { report } from '../security/report.js';

const finding = (id, severity, status = 'FAIL') => ({
  status_code: status,
  severity,
  status_detail: `detail of ${id}`,
  finding_info: { uid: id, title: id },
  resources: [{ uid: 'arn:aws:s3:::wordmates-data-1', name: 'wordmates-data-1' }, { uid: 'x', name: 'wordmates-app' }],
});
const file = 's3://bucket/report.html';

test('the scan email lists serious findings and marks new ones', () => {
  const { email, ids } = report({
    prowler: [finding('a', 'High'), finding('b', 'Critical'), finding('c', 'Low'), finding('d', 'High', 'PASS')],
    access: [{ id: '1', isPublic: true, resource: 'arn:aws:s3:::open', action: ['s3:GetObject'] }],
    last: ['a'],
    file,
  });
  assert.deepEqual(ids, ['access 1', 'b', 'a']);
  assert.match(email, /3 serious findings, 2 of them new/);
  assert.match(email, /NEW \(2\)\n- PUBLIC: arn:aws:s3:::open \(s3:GetObject\)\n- CRITICAL: detail of b\n\nSTILL OPEN \(1\)\n- HIGH: detail of a/);
  assert.match(email, /1 less serious findings/);
  assert.doesNotMatch(email, /WARNING|could not be read/);
});

test('the scan email says when the scan was incomplete', () => {
  const { email } = report({ prowler: [{ ...finding('a', 'High', 'PASS'), resources: [] }], access: undefined, last: [], file });
  assert.match(email, /WARNING: the scan did not see the app's storage and function/);
  assert.match(email, /Access Analyzer could not be read/);
});
