import assert from 'node:assert/strict';
import { test } from 'node:test';
import { report } from '../security/report.js';

const finding = (id, severity, status = 'FAIL') => ({
  status_code: status,
  severity,
  status_detail: `detail of ${id}`,
  metadata: { event_code: 'some_check' },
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
  assert.match(email, /1 findings that are less serious/);
  assert.doesNotMatch(email, /WARNING|could not be read/);
});

test('the scan email says when the scan was incomplete', () => {
  const { email } = report({ prowler: [{ ...finding('a', 'High', 'PASS'), resources: [] }], access: undefined, last: [], file });
  assert.match(email, /WARNING: the scan did not see the app's storage and function/);
  assert.match(email, /Access Analyzer could not be read/);
});

test('the scan email groups repeated findings and leaves out rules that do not fit', () => {
  const inRegion = (region) => ({ ...finding(`trail-${region}`, 'High'), status_detail: 'No trail.' });
  const prowler = [inRegion('a'), inRegion('b'), { ...finding('gd', 'High'), metadata: { event_code: 'guardduty_is_enabled' } }];
  const { email, ids } = report({ prowler, access: [], last: ['trail-a'], file });
  assert.deepEqual(ids, ['trail-a', 'trail-b']);
  assert.match(email, /1 serious findings, 1 of them new/);
  assert.match(email, /- HIGH: No trail\. \(2 times\)/);
  assert.doesNotMatch(email, /detail of gd/);
});

test('the scan email leaves out accepted findings only for the named resources', () => {
  const on = (check, uid) => ({ ...finding(uid, 'High'), metadata: { event_code: check }, resources: [{ uid, name: uid }] });
  const { ids } = report({
    prowler: [
      on('iam_policy_allows_privilege_escalation', 'arn:aws:iam::1:policy/wordmates-deploy'),
      on('iam_policy_allows_privilege_escalation', 'arn:aws:iam::1:policy/other'),
      on('sns_topics_kms_encryption_at_rest_enabled', 'arn:aws:sns:eu-central-1:1:wordmates-stop'),
      on('sns_topics_not_publicly_accessible', 'arn:aws:sns:eu-central-1:1:wordmates-stop'),
      on('organizations_scp_check_deny_regions', 'arn:aws:organizations::1:unknown'),
    ],
    access: [],
    last: [],
    file,
  });
  assert.deepEqual(ids, ['arn:aws:iam::1:policy/other', 'arn:aws:sns:eu-central-1:1:wordmates-stop']);
});

test('the scan email leaves out only GitHub\'s access to the emergency stop role', () => {
  const github = 'arn:aws:iam::1:oidc-provider/token.actions.githubusercontent.com';
  const intended = {
    id: 'intended',
    isPublic: false,
    resource: 'arn:aws:iam::1:role/stop-wordmates',
    action: ['sts:AssumeRoleWithWebIdentity'],
    principal: { Federated: github },
  };
  const { ids } = report({
    prowler: [finding('a', 'High', 'PASS')],
    access: [
      intended,
      { ...intended, id: 'public', isPublic: true },
      { ...intended, id: 'other role', resource: 'arn:aws:iam::1:role/other' },
      { ...intended, id: 'other action', action: ['sts:AssumeRole'] },
      { ...intended, id: 'other account', principal: { AWS: '2' } },
      { ...intended, id: 'other provider', principal: { Federated: 'accounts.google.com' } },
      { ...intended, id: 'unknown', principal: undefined },
    ],
    last: [],
    file,
  });
  assert.deepEqual(ids, ['public', 'other role', 'other action', 'other account', 'other provider', 'unknown'].map((id) => `access ${id}`));
});
