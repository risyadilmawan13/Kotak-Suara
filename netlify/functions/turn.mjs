// Netlify Function: hands the TURN relay settings to the app.
// The username/password live in Netlify environment variables, not in the code or the GitHub repo.
//
// Environment variables (Netlify → Project configuration → Environment variables):
//   TURN_USERNAME    your relay username      (required)
//   TURN_CREDENTIAL  your relay password      (required)
//   TURN_HOST        relay host name         (optional, default: global.relay.metered.ca)
//   ALLOWED_ORIGINS  comma-separated sites allowed to ask, e.g. https://kotaksuara.netlify.app
//                    (optional; if empty, only same-site requests are answered)

export default async (req) => {
  const username = process.env.TURN_USERNAME;
  const credential = process.env.TURN_CREDENTIAL;
  const host = process.env.TURN_HOST || 'global.relay.metered.ca';

  // Basic gate: only answer pages served from this site (or listed origins).
  const origin = req.headers.get('origin');
  const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const self = new URL(req.url).origin;
  if (origin && origin !== self && !allowed.includes(origin)) {
    return new Response('Forbidden', { status: 403 });
  }

  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  if (origin) headers['Access-Control-Allow-Origin'] = origin;

  // Not configured yet: return an empty list, and the app falls back to its free relay.
  if (!username || !credential) return new Response('[]', { status: 200, headers });

  const servers = [
    { urls: `stun:stun.relay.metered.ca:80` },
    { urls: `turn:${host}:80`, username, credential },
    { urls: `turn:${host}:80?transport=tcp`, username, credential },
    { urls: `turn:${host}:443`, username, credential },
    { urls: `turns:${host}:443?transport=tcp`, username, credential },
  ];
  return new Response(JSON.stringify(servers), { status: 200, headers });
};
