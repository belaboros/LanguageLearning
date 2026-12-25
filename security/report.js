// Turns the results of aws-scan.sh into an email, and marks what is new since the last scan.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_LINES = 60;
// Rules of Prowler that don't fit one small app. Their findings are only in the full report.
export const NOT_FOR_US = {
  'needs AWS Organizations, which is for several accounts': [
    'config_delegated_admin_and_org_aggregator_all_regions',
    'guardduty_delegated_admin_enabled_all_regions',
    'iam_root_credentials_management_enabled',
    'securityhub_delegated_admin_enabled_all_regions',
  ],
  'a paid service that costs more than it helps here': [
    'cloudwatch_log_group_data_protection_policy_configured',
    'guardduty_is_enabled',
    'securityhub_enabled',
  ],
  'an authenticator app or passkey is enough': ['iam_root_hardware_mfa_enabled', 'iam_user_hardware_mfa_enabled'],
};
const ignored = new Set(Object.values(NOT_FOR_US).flat());
// If the scan can't see these, "no problems" would mean nothing.
const EXPECTED = { storage: 'wordmates-data-', function: 'wordmates-app' };

const shorten = (text) => (text.length > 300 ? `${text.slice(0, 300)}...` : text);

export function report({ prowler, access, last, file }) {
  const failed = prowler.filter((f) => f.status_code === 'FAIL');
  const serious = failed.filter((f) => ['Critical', 'High'].includes(f.severity) && !ignored.has(f.metadata.event_code));
  const resources = prowler.flatMap((f) => f.resources ?? []).map((r) => `${r.uid} ${r.name}`);
  const missing = Object.entries(EXPECTED)
    .filter(([, name]) => !resources.some((r) => r.includes(name)))
    .map(([what]) => what);

  const findings = [
    ...(access ?? []).map((f) => ({
      id: `access ${f.id}`,
      text: `${f.isPublic ? 'PUBLIC' : 'OUTSIDE ACCESS'}: ${f.resource} (${(f.action ?? []).join(', ')})`,
    })),
    ...serious
      .sort((a, b) => a.severity.localeCompare(b.severity)) // Critical before High
      .map((f) => ({ id: f.finding_info.uid, text: `${f.severity.toUpperCase()}: ${shorten(f.status_detail)}` })),
  ];
  // The same problem in every region is one item.
  const known = new Set(last);
  const items = [...new Set(findings.map((f) => f.text))].map((text) => {
    const same = findings.filter((f) => f.text === text);
    return {
      text: same.length > 1 ? `${text} (${same.length} times)` : text,
      isNew: same.some((f) => !known.has(f.id)),
    };
  });
  const fresh = items.filter((i) => i.isNew);
  const old = items.filter((i) => !i.isNew);

  const list = (title, entries) =>
    entries.length
      ? [
          '',
          `${title} (${entries.length})`,
          ...entries.slice(0, MAX_LINES).map((i) => `- ${i.text}`),
          ...(entries.length > MAX_LINES ? [`- and ${entries.length - MAX_LINES} more in the full report`] : []),
        ]
      : [];

  const lines = [
    items.length
      ? `${items.length} serious findings, ${fresh.length} of them new since the last scan.`
      : 'No serious findings.',
    ...(missing.length
      ? ['', `WARNING: the scan did not see the app's ${missing.join(' and ')}, so this result is incomplete. Is the app deployed?`]
      : []),
    ...(access ? [] : ['', 'Access Analyzer could not be read, so only Prowler was used.']),
    ...list('NEW', fresh),
    ...list('STILL OPEN', old),
    '',
    `Prowler made ${prowler.length} checks. ${failed.length - serious.length} findings that are less serious, or from rules that don't fit a small app, are only in the full report.`,
    '',
    'To get the full report, sign in as wordmates-deployer:',
    '  aws login',
    `  aws s3 cp ${file} .`,
  ];
  return { email: `${lines.join('\n')}\n`, ids: findings.map((f) => f.id) };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2];
  const read = (name) => (existsSync(join(dir, name)) ? JSON.parse(readFileSync(join(dir, name), 'utf8')) : undefined);
  const prowler = read('out/prowler.ocsf.json');
  if (!prowler?.length) throw new Error('Prowler reported nothing at all');
  const { email, ids } = report({
    prowler,
    access: read('access.json')?.findings,
    last: read('last.json') ?? [],
    file: process.env.REPORT,
  });
  writeFileSync(join(dir, 'email.txt'), email);
  writeFileSync(join(dir, 'next.json'), JSON.stringify(ids));
}
