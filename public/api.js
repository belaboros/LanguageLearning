// Talking to the server, plus the shared state that every screen reads.

// `offline` is true in the downloaded local copy, which has no server.
export const state = { me: null, decks: [], courses: [], offline: false };

let local = null;
/** Let a function answer all requests instead of the server. */
export const answerLocally = (answer) => (local = answer);

export async function api(method, path, body) {
  if (local) return local(method, path, body);
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error('The server is not answering. Is it still running?');
  }
  const result = await response.json();
  // AWS itself refuses a flood of requests, without a message for people.
  if (!response.ok) throw Object.assign(new Error(result.error ?? 'Too many people are using the app right now. Try again in a minute.'), { status: response.status });
  return result;
}

export async function refresh() {
  Object.assign(state, await api('GET', '/state'));
}

/** The language pair the player is learning; falls back to the first one that exists. */
export const currentCourse = () => (state.courses.includes(state.me?.course) ? state.me.course : state.courses[0]);

export const courseDecks = () => state.decks.filter((d) => `${d.foreignLang}|${d.nativeLang}` === currentCourse());
