// The app as a set of short calls instead of a running server. The routes, login and games are the
// same code as in server/. Only loading, saving and sending differ.
import { createHandler } from '../server/app.js';
import { Auth } from '../server/auth.js';
import { Store } from '../server/store.js';
import { update } from './blobs.js';
import { Live } from './live.js';

const DB = 'db.json';

const lowerCaseKeys = (headers = {}) => Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));

/** A database of one JSON object, loaded for each request and saved if the request changed it. */
class Database {
  constructor(blobs, { auth, today }) {
    Object.assign(this, { blobs, auth, today });
  }

  open(data, fetch = this.auth.fetch) {
    const store = new Store(null, { data, today: this.today });
    return { store, auth: new Auth(store, { ...this.auth, fetch }) };
  }

  async read() {
    return this.open((await this.blobs.get(DB))?.value);
  }

  /** `change` runs again from the latest data if someone else saved at the same moment. */
  write(change, fetch) {
    return update(this.blobs, DB, async (data) => {
      const db = this.open(data, fetch);
      const result = await change(db);
      return { save: db.store.dirty ? db.store.data : undefined, result };
    });
  }
}

/** One line in the function's log. Names and email addresses are left out. */
const writeLog = (event, details) => console.log(JSON.stringify({ event, ...details }));

/** The addresses that a request came through, as CloudFront and API Gateway saw them. */
const senderOf = (headers) => String(headers['x-forwarded-for'] ?? '').slice(-100);

/** Google accepts each login code once, so a repeated attempt must reuse the first answer. */
function fetchOnce(fetch = globalThis.fetch) {
  const answers = new Map();
  return (url, options) => {
    if (!answers.has(url)) {
      answers.set(url, fetch(url, options).then(async (res) => ({ ok: res.ok, status: res.status, body: await res.json() })));
    }
    return answers.get(url).then(({ body, ...res }) => ({ ...res, json: async () => body }));
  };
}

/**
 * @param dataBlobs players, word lists and points
 * @param liveBlobs open rooms and connections
 */
export function createAwsApp({ dataBlobs, liveBlobs, sockets, startTimer, auth, today, roomOptions, log = writeLog }) {
  const db = new Database(dataBlobs, { auth, today });
  const live = new Live({ blobs: liveBlobs, db, sockets, startTimer, roomOptions });

  /** An HTTP request, in API Gateway's payload format 2.0. */
  async function http(event) {
    const body = Buffer.from(event.body ?? '', event.isBase64Encoded ? 'base64' : 'utf8');
    const request = {
      method: event.requestContext.http.method,
      url: event.rawPath + (event.rawQueryString ? `?${event.rawQueryString}` : ''),
      headers: { ...lowerCaseKeys(event.headers), cookie: (event.cookies ?? []).join('; ') },
    };
    const { response, leaving, events } = await db.write(async ({ store, auth }) => {
      const leaving = [];
      const events = []; // logged once, even if this has to run again
      const response = { statusCode: 200, headers: {}, cookies: [], body: '' };
      const res = {
        writeHead(status, { 'Set-Cookie': cookies = [], ...headers }) {
          Object.assign(response, { statusCode: status, headers, cookies });
        },
        end: (content = '') => (response.body = content.toString()),
      };
      const req = { ...request, [Symbol.asyncIterator]: async function* () { yield body; } };
      await createHandler(store, { auth, disconnect: (id) => leaving.push(id), log: (...event) => events.push(event) })(req, res);
      return { response, leaving, events };
    }, fetchOnce(auth.fetch));
    for (const [event, details] of events) log(event, { ...details, from: senderOf(request.headers) });
    for (const id of leaving) await live.disconnectPlayer(id);
    return response;
  }

  /** A live connection opening, sending or closing, in API Gateway's WebSocket format. */
  async function socket(event) {
    const { routeKey, connectionId } = event.requestContext;
    if (routeKey === '$connect') {
      const headers = lowerCaseKeys(event.headers);
      const welcome = await live.connect(connectionId, { headers });
      if (!welcome) log('refused', { path: '/live', from: senderOf(headers) });
      return { statusCode: welcome ? 200 : 401 }; // API Gateway opens no connection after 401
    }
    if (routeKey === '$disconnect') await live.disconnected(connectionId);
    else await live.message(connectionId, event.body);
    return { statusCode: 200 };
  }

  return { http, socket, timer: (timer) => live.runTimer(timer) };
}
