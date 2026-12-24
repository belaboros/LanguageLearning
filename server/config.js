// Settings come from the environment, or from a local .env file that is never committed.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ENV_FILE = fileURLToPath(new URL('../.env', import.meta.url));

export function readConfig({ testLogin }) {
  if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
  const { env } = process;
  const port = Number(env.PORT) || 3000;
  const auth = {
    testLogin,
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    publicUrl: (env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/+$/, ''),
    adminEmails: (env.ADMIN_EMAILS ?? '').split(',').filter((e) => e.trim()),
  };

  const problems = [];
  if (!auth.adminEmails.length) problems.push('ADMIN_EMAILS is empty, so nobody could invite anyone.');
  if (testLogin && env.NODE_ENV === 'production') problems.push('The test login lets anyone in and must not run in production.');
  if (!testLogin && !(auth.clientId && auth.clientSecret)) {
    problems.push('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are missing. To try the app without Google, use: npm run dev');
  }
  return {
    port,
    file: env.DATA_FILE || fileURLToPath(new URL('../data/db.json', import.meta.url)),
    auth,
    problems,
  };
}
