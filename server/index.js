import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { Store } from './store.js';

const port = Number(process.env.PORT) || 3000;
const file = process.env.DATA_FILE || fileURLToPath(new URL('../data/db.json', import.meta.url));

const store = new Store(file);
const app = createApp(store);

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
  for (const { address } of lan) console.log(`On the same network:   http://${address}:${port}`);
  console.log('\nPress Ctrl+C to stop.\n');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    store.flush();
    process.exit(0);
  });
}
