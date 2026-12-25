// The most requests that the whole app answers in a minute, counted for everyone together.
import { update } from './blobs.js';

const KEY = 'requests.json';
const MINUTE = 60000;

/**
 * Count one request, unless the last minute was already full. Refused requests don't count.
 * All copies of the app share the count, so it is saved with the open rooms.
 * @returns 0 if the request may go on, otherwise how many seconds until the next one may
 */
export function secondsToWait(blobs, limit) {
  return update(blobs, KEY, (times) => {
    const now = Date.now();
    const recent = (times ?? []).filter((time) => time > now - MINUTE);
    if (recent.length < limit) return { save: [...recent, now], result: 0 };
    return { result: Math.max(1, Math.ceil((recent.at(-limit) + MINUTE - now) / 1000)) };
  });
}
