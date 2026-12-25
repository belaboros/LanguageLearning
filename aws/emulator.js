// Imitates the parts of AWS around the app, for tests and for trying the AWS version locally.
// Like Lambda, every request starts from saved data only.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { readConfig } from '../server/config.js';
import { createAwsApp } from './app.js';
import { MemoryBlobs } from './blobs.js';

export function createEmulator(options) {
  const connections = new Map();
  const timers = new Set();
  const dataBlobs = new MemoryBlobs();
  const liveBlobs = new MemoryBlobs();
  const errors = [];
  const fail = (error) => (errors.push(error), console.error(error));
  const app = createAwsApp({
    dataBlobs,
    liveBlobs,
    sockets: {
      async send(id, message) {
        connections.get(id)?.send(JSON.stringify(message));
        return connections.has(id);
      },
      close: async (id) => connections.get(id)?.close(),
    },
    async startTimer(timer) {
      const run = app.timer(timer).catch(fail).finally(() => timers.delete(run));
      timers.add(run);
    },
    ...options,
  });

  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const url = new URL(req.url, 'http://localhost');
    const { cookie, ...headers } = req.headers;
    try {
      const answer = await app.http({
        rawPath: url.pathname,
        rawQueryString: url.search.slice(1),
        headers,
        cookies: cookie?.split('; '),
        body: Buffer.concat(chunks).toString('base64'),
        isBase64Encoded: true,
        requestContext: { http: { method: req.method } },
      });
      res.writeHead(answer.statusCode, { ...answer.headers, 'Set-Cookie': answer.cookies });
      res.end(answer.body);
    } catch (error) {
      fail(error);
      res.writeHead(500).end();
    }
  });

  // Like API Gateway, open a connection only once $connect has agreed to it.
  const sockets = new WebSocketServer({ noServer: true });
  server.on('upgrade', async (req, stream, head) => {
    const connectionId = randomBytes(8).toString('base64');
    const event = (routeKey, more) => app.socket({ requestContext: { routeKey, connectionId }, ...more }).catch(fail);
    stream.on('error', () => stream.destroy());
    const answer = await event('$connect', { headers: req.headers });
    if (answer?.statusCode !== 200) return stream.end(`HTTP/1.1 ${answer?.statusCode ?? 500} Refused\r\nConnection: close\r\n\r\n`);
    sockets.handleUpgrade(req, stream, head, (socket) => {
      connections.set(connectionId, socket);
      socket.on('message', (raw) => event('$default', { body: raw.toString() }));
      socket.on('close', () => {
        connections.delete(connectionId);
        event('$disconnect');
      });
    });
  });

  return { server, dataBlobs, liveBlobs, timers, errors, close: () => (sockets.clients.forEach((s) => s.terminate()), server.close()) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { port, auth } = readConfig({ testLogin: true });
  createEmulator({ auth }).server.listen(port, '127.0.0.1', () => {
    console.log(`AWS version with a test login: http://localhost:${port}\nNothing is saved after you stop it with Ctrl+C.`);
  });
}
