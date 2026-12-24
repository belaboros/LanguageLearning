/**
 * Browsers name the site a request comes from. Refuse other sites, so they can't act in the name
 * of someone who is signed in here. Requests without an origin don't come from another site's page.
 */
export function sameOrigin(req, publicUrl) {
  const { origin, host } = req.headers;
  if (!origin) return true;
  if (origin === publicUrl) return true;
  return URL.canParse(origin) && new URL(origin).host === host;
}
