import { networkInterfaces } from 'node:os';
import { createApp } from './app.js';
import { readConfig } from './config.js';
import { Store } from './store.js';

const { port, file, auth, problems } = readConfig({ testLogin: process.argv.includes('--test-login') });
if (problems.length) {
  console.error(`\nThe app can't start yet:\n${problems.map((p) => `- ${p}`).join('\n')}`);
  console.error('\nCopy .env.example to .env and fill it in. The README explains each value.\n');
  process.exit(1);
}

const store = new Store(file);
const app = createApp(store, { auth });

app.server.on('error', (error) => {
  if (error.code !== 'EADDRINUSE') throw error;
  console.error(`Port ${port} is already in use. Try another one: PORT=${port + 1} npm start`);
  process.exit(1);
});

app.server.listen(port, () => {
  console.log(`\nOn this computer:      http://localhost:${port}`);
  const lan = Object.values(networkInterfaces())
    .flat()
    .filter((a) => a.family === 'IPv4' && !a.internal);
  if (auth.testLogin) {
    for (const { address } of lan) console.log(`On the same network:   http://${address}:${port}`);
    console.log('\nTEST LOGIN: anyone who can open these addresses can sign in as anyone.');
  } else {
    console.log(`Google sign-in is for: ${auth.publicUrl}`);
  }
  console.log('\nPress Ctrl+C to stop.\n');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    store.flush();
    process.exit(0);
  });
}
