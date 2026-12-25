// Turns the results of aws-scan.sh into an email, and marks what is new since the last scan.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_LINES = 60;
// If the scan can't see these, "no problems" would mean nothing.
const EXPECTED = { storage: 'wordmates-data-', function: 'wordmates-app' };

const shorten = (text) => (text.length > 300 ? `${text.slice(0, 300)}...` : text);

export function report({ prowler, access, last, file }) {
  const failed = prowler.filter((f) => f.status_code === 'FAIL');
  const serious = failed.filter((f) => ['Critical', 'High'].includes(f.severity));
  const resources = prowler.flatMap((f) => f.resources ?? []).map((r) => `${r.uid} ${r.name}`);
  const missing = Object.entries(EXPECTED)
    .filter(([, name]) => !resources.some((r) => r.includes(name)))
    .map(([what]) => what);

  const items = [
    ...(access ?? []).map((f) => ({
      id: `access ${f.id}`,
      text: `${f.isPublic ? 'PUBLIC' : 'OUTSIDE ACCESS'}: ${f.resource} (${(f.action ?? []).join(', ')})`,
    })),
    ...serious
      .sort((a, b) => a.severity.localeCompare(b.severity)) // Critical before High
      .map((f) => ({
        id: f.finding_info.uid,
        text: `${f.severity.toUpperCase()}: ${shorten(f.status_detail)}`,
      })),
  ];
  const known = new Set(last);
  const fresh = items.filter((i) => !known.has(i.id));
  const old = items.filter((i) => known.has(i.id));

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
    `Prowler made ${prowler.length} checks. ${failed.length - serious.length} less serious findings are only in the full report.`,
    '',
    'To get the full report, sign in as wordmates-deployer:',
    '  aws login',
    `  aws s3 cp ${file} .`,
  ];
  return { email: `${lines.join('\n')}\n`, ids: items.map((i) => i.id) };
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
