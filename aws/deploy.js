// Puts the app on AWS, or updates it: npm run aws:deploy
// Needs the AWS CLI, signed in to your account. "-- --with-data" also copies your local players,
// lists and points, the first time only.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const STACK = 'wordmates';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ENV_FILE = join(ROOT, '.env');
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
const { env } = process;
const region = env.AWS_REGION || 'eu-central-1';
const budgetEmail = env.BUDGET_EMAIL?.trim() || (env.ADMIN_EMAILS ?? '').split(',')[0].trim();

function stop(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

/** Run an AWS command. Quiet commands return their output and throw if they fail. */
const quietly = (...args) =>
  execFileSync('aws', [...args, '--region', region, '--output', 'text'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const run = (...args) => execFileSync('aws', [...args, '--region', region], { stdio: ['ignore', 'inherit', 'inherit'] });

if (!env.ADMIN_EMAILS?.trim()) stop('ADMIN_EMAILS is missing in .env.');
if (!existsSync(join(ROOT, 'node_modules/ws'))) stop('Run "npm install" first.');

let account;
let user;
try {
  [account, user] = quietly('sts', 'get-caller-identity', '--query', '[Account,Arn]').split(/\s+/);
} catch (error) {
  stop(error.code === 'ENOENT' ? 'The AWS CLI is not installed. See the README.' : `The AWS CLI is not signed in to your account. See the README.\n${error.stderr}`);
}
if (user.endsWith(':root')) {
  stop('You are signed in as the root user, which should not be used for this.\nCreate a separate user as the README describes, then run "aws logout" and "aws login".');
}
console.log(`Deploying to AWS account ${account}, region ${region}, as ${user.split('/').at(-1)}.`);

/** The AWS CLI prints "None" for a stack that was never completed. */
const readOutput = (name) => {
  const value = quietly('cloudformation', 'describe-stacks', '--stack-name', STACK, '--query', `Stacks[0].Outputs[?OutputKey=='${name}'].OutputValue`);
  return value === 'None' ? '' : value;
};
const output = (name) => readOutput(name) || stop(`AWS did not report the ${name}. Look at the stack "${STACK}" in the CloudFormation console.`);

function currentUrl() {
  try {
    return readOutput('AppUrl');
  } catch (error) {
    if (String(error.stderr).includes('does not exist')) return '';
    throw error;
  }
}

const temp = mkdtempSync(join(tmpdir(), 'wordmates-'));
try {
  const code = join(temp, 'code');
  for (const path of ['server', 'aws', 'public/shared', 'node_modules/ws', 'package.json']) {
    mkdirSync(join(code, path, '..'), { recursive: true });
    cpSync(join(ROOT, path), join(code, path), { recursive: true });
  }
  cpSync(join(ROOT, 'aws/template.yaml'), join(temp, 'template.yaml'));

  const codeBucket = `${STACK}-code-${account}-${region}`;
  try {
    quietly('s3api', 'head-bucket', '--bucket', codeBucket);
  } catch {
    run('s3', 'mb', `s3://${codeBucket}`);
  }
  const packaged = join(temp, 'packaged.yaml');
  quietly('cloudformation', 'package', '--template-file', join(temp, 'template.yaml'), '--s3-bucket', codeBucket, '--output-template-file', packaged);

  const deploy = (publicUrl) => {
    // In a private temporary file rather than on the command line, where other programs could see the secret.
    const values = {
      ...(publicUrl && { PublicUrl: publicUrl }),
      AdminEmails: env.ADMIN_EMAILS,
      GoogleClientId: env.GOOGLE_CLIENT_ID ?? '',
      GoogleClientSecret: env.GOOGLE_CLIENT_SECRET ?? '',
      TimeZone: env.TIME_ZONE || Intl.DateTimeFormat().resolvedOptions().timeZone,
      BudgetEmail: budgetEmail,
    };
    const parameters = join(temp, 'parameters.json');
    writeFileSync(parameters, JSON.stringify(Object.entries(values).map(([key, value]) => `${key}=${value}`)), { mode: 0o600 });
    run('cloudformation', 'deploy', '--stack-name', STACK, '--template-file', packaged, '--capabilities', 'CAPABILITY_IAM', '--no-fail-on-empty-changeset', '--parameter-overrides', `file://${parameters}`);
  };

  const before = currentUrl();
  deploy(before);
  const url = output('AppUrl');
  if (url !== before) deploy(url); // the first time, the address is only known now

  if (process.argv.includes('--with-data')) {
    const file = env.DATA_FILE || join(ROOT, 'data/db.json');
    if (!existsSync(file)) stop(`There is no saved data at ${file}.`);
    try {
      quietly('s3api', 'put-object', '--bucket', output('DataBucket'), '--key', 'db.json', '--body', file, '--content-type', 'application/json', '--if-none-match', '*');
      console.log('Copied your local players, lists and points.');
    } catch (error) {
      if (!String(error.stderr).includes('PreconditionFailed')) throw error;
      console.log('The hosted app already has data, so your local data was not copied.');
    }
  }
  run('s3', 'sync', join(ROOT, 'public'), `s3://${output('SiteBucket')}`, '--delete', '--cache-control', 'no-cache');

  console.log(`\nThe app is at ${url}`);
  console.log(`Cost warnings at 1, 5 and 10 dollars a month go to ${budgetEmail}.`);
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) console.log('Nobody can sign in yet: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are missing in .env.');
  console.log(`Your Google client needs this redirect URI:\n  ${url}/auth/google/callback\n`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
