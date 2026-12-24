// Talking to the server, plus the shared state that every screen reads.

const TOKEN_KEY = 'wordmates-token';
export const session = {
  get token() {
    return localStorage.getItem(TOKEN_KEY);
  },
  set token(value) {
    if (value) localStorage.setItem(TOKEN_KEY, value);
    else localStorage.removeItem(TOKEN_KEY);
  },
};

export const state = { me: null, decks: [], courses: [] };

export async function api(method, path, body) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token ?? ''}` },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error('The server is not answering. Is it still running?');
  }
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}

export async function refresh() {
  Object.assign(state, await api('GET', '/state'));
}

/** The language pair the player is learning; falls back to the first one that exists. */
export const currentCourse = () => (state.courses.includes(state.me?.course) ? state.me.course : state.courses[0]);

export const courseDecks = () => state.decks.filter((d) => `${d.foreignLang}|${d.nativeLang}` === currentCourse());
